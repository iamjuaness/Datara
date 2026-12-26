//! Dataset use cases: list, get, delete (spec 11.4), read pages (spec 11.6)
//! apply recipes as new versions (spec 11.11), profile versions (spec 11.12) and check quality rules.

mod rules;

use datara_domain::dataset::catalog::{Catalog, ColumnFacts, PersonalColumn};
use datara_domain::dataset::profile::MAX_PROFILE_COLUMNS;
use datara_domain::dataset::rules::{self as domain_rules, QualityRule, RuleResult};
use datara_domain::dataset::transform::{self, Step, StepInputs};
use std::path::PathBuf;

use datara_domain::dataset::{
    DataSource, Dataset, DatasetDetail, DatasetProfile, DatasetReader, DatasetRepository,
    DatasetVersion, ExportFormat, PageRequest, SourceType, TablePage,
};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::import::{ColumnInfo, ImportSummary, ReadOptions};
use datara_domain::kaggle::SubmissionCheck;
use datara_domain::storage::StorageProvider;
use datara_shared::ids::{DatasetId, DatasetVersionId, ProjectId, SourceId};

use crate::jobs::JobContext;

/// The job operation of a recipe that makes a new version.
pub const TRANSFORM_OPERATION: &str = "dataset.transform";

/// The job operation of a new dataset that a recipe makes from another dataset.
pub const DERIVE_OPERATION: &str = "dataset.derive";

/// The maximum number of characters in the name of a dataset.
const MAX_NAME_CHARS: usize = 100;

/// The job operation of an export.
pub const EXPORT_OPERATION: &str = "dataset.export";

/// The job operation of a profile.
pub const PROFILE_OPERATION: &str = "dataset.profile";

/// The maximum number of rows in one page. A scatter chart reads 5 000 rows (spec 11.13).
pub const MAX_PAGE_ROWS: u32 = 5_000;

/// The maximum number of columns in one page. Wider datasets show their first columns.
pub const MAX_PAGE_COLUMNS: usize = 200;

/// Runs the dataset use cases on a [`DatasetRepository`], a [`StorageProvider`] and a [`DatasetReader`].
#[derive(Debug, Clone)]
pub struct DatasetService<D, S, R> {
    datasets: D,
    storage: S,
    reader: R,
}

impl<D: DatasetRepository, S: StorageProvider, R: DatasetReader> DatasetService<D, S, R> {
    #[must_use]
    pub fn new(datasets: D, storage: S, reader: R) -> Self {
        Self {
            datasets,
            storage,
            reader,
        }
    }

    /// Reads one page of a dataset version. `None` reads the current version.
    /// The UI never receives the full dataset.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND` for an unknown dataset or version, `VALIDATION_FAILED` for a bad
    /// limit, sort column or recipe, or `STORAGE_ERROR`.
    pub async fn page(
        &self,
        id: DatasetId,
        version: Option<DatasetVersionId>,
        request: &PageRequest,
    ) -> Result<TablePage, DomainError> {
        if !(1..=MAX_PAGE_ROWS).contains(&request.limit) {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                format!("The page size must be from 1 to {MAX_PAGE_ROWS} rows."),
            ));
        }
        transform::validate(&request.steps)?;
        let (detail, version) = self.version(id, version).await?;
        let path = self
            .storage
            .project_root(detail.dataset.project_id)
            .join(version.storage_uri);
        let (steps, inputs) = self
            .resolve(detail.dataset.project_id, &request.steps)
            .await?;
        let request = PageRequest {
            steps,
            inputs,
            ..request.clone()
        };
        self.reader.page(&path, &request, MAX_PAGE_COLUMNS).await
    }

    /// Returns a dataset and one of its versions. `None` gives the current version.
    async fn version(
        &self,
        id: DatasetId,
        version: Option<DatasetVersionId>,
    ) -> Result<(DatasetDetail, DatasetVersion), DomainError> {
        let detail = self.get(id).await?;
        let version = match version {
            None => detail.version.clone(),
            Some(version) => self
                .datasets
                .versions(id)
                .await?
                .into_iter()
                .find(|v| v.id == version)
                .ok_or_else(|| {
                    DomainError::new(ErrorCode::DatasetNotFound, "The version does not exist.")
                })?,
        };
        Ok((detail, version))
    }

    /// Checks an export before its job starts. `None` exports the current version.
    /// `target` is the file that the user selected. Its extension must match the format.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for a bad target, `DATASET_NOT_FOUND`, or `STORAGE_ERROR`.
    pub async fn prepare_export(
        &self,
        id: DatasetId,
        version: Option<DatasetVersionId>,
        format: ExportFormat,
        target: PathBuf,
    ) -> Result<PreparedExport, DomainError> {
        let extension = format.extension();
        let matches = target
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case(extension));
        if !target.is_absolute() || !matches {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                format!("Select a full file path that ends with .{extension}."),
            ));
        }
        let (detail, version) = self.version(id, version).await?;
        let source = self
            .storage
            .project_root(detail.dataset.project_id)
            .join(&version.storage_uri);
        Ok(PreparedExport {
            project_id: detail.dataset.project_id,
            label: format!(
                "Export {} version {} as {}",
                detail.dataset.name,
                version.version_number,
                match format {
                    ExportFormat::Csv => "CSV",
                    ExportFormat::Parquet => "Parquet",
                    ExportFormat::Xlsx => "XLSX",
                }
            ),
            source,
            format,
            target,
        })
    }

    /// Writes the export file and returns the number of rows. Runs in a job.
    /// A failed export leaves no new file and does not change an existing file.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` if the data does not fit the format, `JOB_CANCELLED`, or `STORAGE_ERROR`.
    pub async fn export(
        &self,
        request: PreparedExport,
        job: &JobContext,
    ) -> Result<u64, DomainError> {
        job.check_cancelled()?;
        job.report(0.1, "Writing the file");
        self.reader
            .export(&request.source, request.format, &request.target)
            .await
    }

    /// Compares the current version of a table with the sample file of a competition, which is also a
    /// table. With `target`, it writes the CSV file to send if there is no problem.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for a bad target, `DATASET_NOT_FOUND`, or `STORAGE_ERROR`.
    pub async fn submission(
        &self,
        id: DatasetId,
        sample: DatasetId,
        target: Option<&std::path::Path>,
    ) -> Result<SubmissionCheck, DomainError> {
        let csv = |t: &std::path::Path| {
            t.is_absolute() && t.extension().is_some_and(|e| e.eq_ignore_ascii_case("csv"))
        };
        if target.is_some_and(|t| !csv(t)) {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "Select a full file path that ends with .csv.",
            ));
        }
        if id == sample {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "Select the sample file of the competition, not the same table.",
            ));
        }
        let file = async |id| {
            let (detail, version) = self.version(id, None).await?;
            let root = self.storage.project_root(detail.dataset.project_id);
            Ok::<_, DomainError>(root.join(version.storage_uri))
        };
        let (source, sample) = (file(id).await?, file(sample).await?);
        self.reader.submission(&source, &sample, target).await
    }

    /// Returns the saved profile of a version, or `None` if no job made it. `None` reads the current version.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND` or `STORAGE_ERROR`.
    pub async fn profile(
        &self,
        id: DatasetId,
        version: Option<DatasetVersionId>,
    ) -> Result<Option<DatasetProfile>, DomainError> {
        let (_, version) = self.version(id, version).await?;
        self.datasets.profile(version.id).await
    }

    /// Checks a profile before its job starts. `None` profiles the current version.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND` or `STORAGE_ERROR`.
    pub async fn prepare_profile(
        &self,
        id: DatasetId,
        version: Option<DatasetVersionId>,
    ) -> Result<PreparedProfile, DomainError> {
        let (detail, version) = self.version(id, version).await?;
        Ok(PreparedProfile {
            project_id: detail.dataset.project_id,
            label: format!(
                "Profile {} version {}",
                detail.dataset.name, version.version_number
            ),
            source: self
                .storage
                .project_root(detail.dataset.project_id)
                .join(&version.storage_uri),
            version_id: version.id,
        })
    }

    /// Computes the profile of a version and saves it. Runs in a job.
    /// A failed or cancelled job saves no profile.
    ///
    /// # Errors
    ///
    /// `JOB_CANCELLED` or `STORAGE_ERROR`.
    pub async fn build_profile(
        &self,
        request: PreparedProfile,
        job: &JobContext,
    ) -> Result<DatasetProfile, DomainError> {
        job.check_cancelled()?;
        job.report(0.1, "Computing the statistics");
        let profile = self
            .reader
            .profile(&request.source, MAX_PROFILE_COLUMNS)
            .await?;
        job.check_cancelled()?;
        job.report(0.9, "Saving the profile");
        self.datasets
            .save_profile(request.version_id, &profile)
            .await?;
        Ok(profile)
    }

    /// Returns the versions of a dataset, newest first.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND` or `STORAGE_ERROR`.
    pub async fn versions(&self, id: DatasetId) -> Result<Vec<DatasetVersion>, DomainError> {
        self.get(id).await?;
        self.datasets.versions(id).await
    }

    /// Checks a recipe before its job starts. The recipe applies to the version `base`, or to the
    /// current version without a `base`. An empty recipe with a `base` goes back to that version.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for an empty or bad recipe, `DATASET_NOT_FOUND`, or `STORAGE_ERROR`.
    pub async fn prepare_recipe(
        &self,
        id: DatasetId,
        base: Option<DatasetVersionId>,
        steps: Vec<Step>,
    ) -> Result<PreparedRecipe, DomainError> {
        if steps.is_empty() && base.is_none() {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "Add one or more steps to the recipe.",
            ));
        }
        transform::validate(&steps)?;
        let (detail, base) = self.version(id, base).await?;
        let (steps, inputs) = self.resolve(detail.dataset.project_id, &steps).await?;
        Ok(PreparedRecipe {
            detail,
            base,
            steps,
            inputs,
        })
    }

    /// Finds the file of each other dataset that a step reads. A step with no version gets
    /// the current version, so a saved recipe names the exact version that it read.
    async fn resolve(
        &self,
        project_id: ProjectId,
        steps: &[Step],
    ) -> Result<(Vec<Step>, StepInputs), DomainError> {
        let root = self.storage.project_root(project_id);
        let mut steps = steps.to_vec();
        let mut inputs = StepInputs::new();
        for (index, step) in steps.iter_mut().enumerate() {
            let number = index + 1;
            // The ID of a project is random, and no export contains it. All the tables of the
            // project use it, so the hidden columns can still join.
            if let Step::Mask { key, .. } = step {
                key.get_or_insert_with(|| project_id.to_string());
            }
            for (dataset_id, version_id) in step.inputs() {
                let not_found = |what: &str| {
                    DomainError::new(
                        ErrorCode::DatasetNotFound,
                        format!("Step {number}: the {what} does not exist."),
                    )
                };
                let other = self
                    .datasets
                    .get(dataset_id)
                    .await?
                    .ok_or_else(|| not_found("other dataset"))?;
                if other.dataset.project_id != project_id {
                    return Err(DomainError::new(
                        ErrorCode::ValidationFailed,
                        format!("Step {number}: the other dataset is in another project."),
                    ));
                }
                let version = match *version_id {
                    None => other.version,
                    Some(version_id) => self
                        .datasets
                        .versions(dataset_id)
                        .await?
                        .into_iter()
                        .find(|v| v.id == version_id)
                        .ok_or_else(|| not_found("version of the other dataset"))?,
                };
                *version_id = Some(version.id);
                inputs.insert(version.id, root.join(&version.storage_uri));
            }
        }
        Ok((steps, inputs))
    }

    /// Applies a recipe to its parent version and saves the result as the new current version.
    /// Runs in a job. A failed or cancelled job leaves no new file and no new record.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for a step that does not match the schema, `JOB_CANCELLED`, or a storage error code.
    pub async fn apply_recipe(
        &self,
        request: PreparedRecipe,
        job: &JobContext,
    ) -> Result<DatasetVersion, DomainError>
    where
        S: Clone + 'static,
    {
        let PreparedRecipe {
            detail,
            base,
            steps,
            inputs,
        } = request;
        let root = self.storage.project_root(detail.dataset.project_id);
        let source = root.join(&base.storage_uri);
        let parent = Some(base.id);
        self.save_version(
            &detail,
            parent,
            &source,
            &steps,
            &inputs,
            steps.clone(),
            false,
            job,
        )
        .await
    }

    /// Applies `apply` to `source` and saves the result as the new current version of the
    /// dataset, with `recorded` as its recipe and `parent` as its parent version. A failure leaves no new file and no new record.
    #[expect(
        clippy::too_many_arguments,
        reason = "a private helper with two callers"
    )]
    async fn save_version(
        &self,
        detail: &DatasetDetail,
        parent: Option<DatasetVersionId>,
        source: &std::path::Path,
        apply: &[Step],
        inputs: &StepInputs,
        recorded: Vec<Step>,
        opaque: bool,
        job: &JobContext,
    ) -> Result<DatasetVersion, DomainError>
    where
        S: Clone + 'static,
    {
        let dataset_id = detail.dataset.id;
        let root = self.storage.project_root(detail.dataset.project_id);
        job.report(0.0, "Reading the dataset versions");
        let number = self
            .datasets
            .versions(dataset_id)
            .await?
            .first()
            .map_or(1, |v| v.version_number + 1);
        job.check_cancelled()?;

        job.report(0.1, "Applying the recipe");
        let id = DatasetVersionId::new();
        // The file name uses the version ID: two jobs on one dataset never write the same file.
        let storage_uri = format!("datasets/{dataset_id}/{id}.parquet");
        let target = root.join(&storage_uri);
        let summary = self
            .reader
            .write_version(source, apply, inputs, &target)
            .await?;
        let result = async {
            job.check_cancelled()?;
            job.report(0.8, "Checking the result");
            let version = DatasetVersion {
                id,
                dataset_id,
                version_number: number,
                content_hash: crate::hash(&self.storage, &target).await?,
                storage_uri,
                row_count: Some(summary.row_count),
                parent_version_id: parent,
                steps: recorded,
                opaque,
                created_at: crate::now(),
            };
            job.check_cancelled()?;
            job.report(0.9, "Saving the version");
            self.datasets
                .add_version(&version, &summary.columns, &summary.schema_hash)
                .await?;
            Ok(version)
        }
        .await;
        if result.is_err() {
            let _ = self.storage.delete_file(&target);
        }
        result
    }

    /// Checks a recipe on a version before another engine reads the result.
    /// `None` uses the current version.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for a bad recipe, `DATASET_NOT_FOUND`, or `STORAGE_ERROR`.
    pub async fn prepare_extract(
        &self,
        id: DatasetId,
        version: Option<DatasetVersionId>,
        steps: &[Step],
    ) -> Result<PreparedExtract, DomainError> {
        transform::validate(steps)?;
        let (detail, version) = self.version(id, version).await?;
        let project_id = detail.dataset.project_id;
        let (steps, inputs) = self.resolve(project_id, steps).await?;
        Ok(PreparedExtract {
            project_id,
            dataset_id: id,
            dataset_name: detail.dataset.name,
            version_id: version.id,
            version_number: version.version_number,
            source: self
                .storage
                .project_root(project_id)
                .join(version.storage_uri),
            steps,
            inputs,
        })
    }

    /// Writes the result of the extract and the `extra` steps to `tmp/<name>.parquet` in the
    /// project folder and returns the path. Remove the file with [`Self::remove_file`].
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` if a step does not match the schema, or `STORAGE_ERROR`.
    pub async fn write_extract(
        &self,
        extract: &PreparedExtract,
        extra: &[Step],
        name: &str,
    ) -> Result<PathBuf, DomainError> {
        let target = self
            .storage
            .project_root(extract.project_id)
            .join("tmp")
            .join(format!("{name}.parquet"));
        let steps: Vec<Step> = extract.steps.iter().chain(extra).cloned().collect();
        self.reader
            .write_version(&extract.source, &steps, &extract.inputs, &target)
            .await?;
        Ok(target)
    }

    /// The folder of a project.
    #[must_use]
    pub fn project_root(&self, project_id: ProjectId) -> PathBuf {
        self.storage.project_root(project_id)
    }

    /// Removes a temporary or derived file, for example a file of [`Self::write_extract`].
    /// A failure goes to the log only.
    pub fn remove_file(&self, path: &std::path::Path) {
        if let Err(err) = self.storage.delete_file(path) {
            let detail = err.detail().unwrap_or_else(|| err.message());
            tracing::warn!(%detail, "a temporary file could not be removed");
        }
    }

    /// Saves a Parquet file that another engine made from an extract as the new current
    /// version of the extract dataset. The version records the recipe of the extract, and is opaque.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND`, `JOB_CANCELLED`, or a storage error code.
    pub async fn save_extract_result(
        &self,
        extract: &PreparedExtract,
        file: &std::path::Path,
        job: &JobContext,
    ) -> Result<DatasetVersion, DomainError>
    where
        S: Clone + 'static,
    {
        let detail = self.get(extract.dataset_id).await?;
        self.save_version(
            &detail,
            Some(extract.version_id),
            file,
            &[],
            &StepInputs::new(),
            extract.steps.clone(),
            true,
            job,
        )
        .await
    }

    /// Saves a new read of the source file as a version without a parent. Then it applies the
    /// recipe of the current version, and saves the result as the new current version (spec 11.18).
    /// The steps read the current versions of the other datasets.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND`, `VALIDATION_FAILED` if a step does not fit the new data or a rule that
    /// blocks fails, `JOB_CANCELLED`, or a storage error code.
    pub async fn save_refresh(
        &self,
        dataset_id: DatasetId,
        file: &std::path::Path,
        job: &JobContext,
    ) -> Result<Option<DatasetVersion>, DomainError>
    where
        S: Clone + 'static,
    {
        let detail = self.get(dataset_id).await?;
        let chain = self.chain(&detail).await?;
        let base = chain.last().unwrap_or(&detail.version).clone();
        let saved = self
            .project_root(detail.dataset.project_id)
            .join(&base.storage_uri);
        let same = file == saved || self.reader.same_data(file, &saved).await?;
        let recorded: Vec<Step> = chain.into_iter().rev().flat_map(|v| v.steps).collect();
        let mut lineage = recorded.clone();
        for (_, version) in lineage.iter_mut().flat_map(Step::inputs) {
            *version = None;
        }
        let (steps, inputs) = self.resolve(detail.dataset.project_id, &lineage).await?;
        // The steps have the version of each table that they read, so equal steps read equal rows.
        if same && steps == recorded {
            return Ok(None);
        }
        let none = StepInputs::new();
        if steps.is_empty() {
            self.check_blocking_rules(dataset_id, file).await?;
            return self
                .save_version(&detail, None, file, &[], &none, vec![], false, job)
                .await
                .map(Some);
        }
        // Apply the recipe before the first save: a step that does not fit the new data must
        // leave the dataset as it was.
        let changed = file.with_extension("changed.parquet");
        let result = async {
            self.reader
                .write_version(file, &steps, &inputs, &changed)
                .await?;
            self.check_blocking_rules(dataset_id, &changed).await?;
            let parent = if same {
                base.id
            } else {
                self.save_version(&detail, None, file, &[], &none, vec![], false, job)
                    .await?
                    .id
            };
            self.save_version(
                &detail,
                Some(parent),
                &changed,
                &[],
                &none,
                steps,
                false,
                job,
            )
            .await
        }
        .await;
        self.remove_file(&changed);
        result.map(Some)
    }

    /// The columns of a Parquet file of a project.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    pub async fn columns(&self, file: &std::path::Path) -> Result<Vec<ColumnInfo>, DomainError> {
        let page = self
            .reader
            .page(file, &PageRequest::default(), usize::MAX)
            .await?;
        Ok(page.columns)
    }

    /// The other tables that a dataset reads: the table that it comes from, and the tables of its steps.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    pub async fn inputs(&self, detail: &DatasetDetail) -> Result<Vec<DatasetId>, DomainError> {
        let mut steps: Vec<Step> = self
            .chain(detail)
            .await?
            .into_iter()
            .flat_map(|v| v.steps)
            .collect();
        let mut inputs = Vec::new();
        if let Some(ReadOptions::Derived {
            dataset_id,
            steps: first,
        }) = &detail.source.read_options
        {
            inputs.push(*dataset_id);
            steps.extend(first.iter().cloned());
        }
        for (id, _) in steps.iter_mut().flat_map(Step::inputs) {
            if !inputs.contains(&id) && id != detail.dataset.id {
                inputs.push(id);
            }
        }
        Ok(inputs)
    }

    /// Returns the data dictionary of a dataset, and the columns of its current version with
    /// personal data. Without a profile, Datara finds them only from their names.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND` or `STORAGE_ERROR`.
    pub async fn catalog(
        &self,
        id: DatasetId,
    ) -> Result<(Catalog, Vec<PersonalColumn>), DomainError> {
        let detail = self.get(id).await?;
        let catalog = self.datasets.catalog(id).await?;
        let personal = if let Some(profile) = self.datasets.profile(detail.version.id).await? {
            catalog.personal(profile.columns.iter().map(ColumnFacts::from))
        } else {
            let hidden = |name: &str| {
                detail
                    .version
                    .steps
                    .iter()
                    .any(|s| matches!(s, Step::Mask { column, .. } if column == name))
            };
            let columns = detail.columns.iter().filter(|c| !hidden(&c.name));
            catalog.personal(columns.map(|c| ColumnFacts {
                name: &c.name,
                data_type: &c.data_type,
                values: &[],
                person: false,
            }))
        };
        Ok((catalog, personal))
    }

    /// Replaces the data dictionary of a dataset.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND`, `VALIDATION_FAILED` for a text that is too long, or `STORAGE_ERROR`.
    pub async fn save_catalog(&self, id: DatasetId, catalog: &Catalog) -> Result<(), DomainError> {
        self.get(id).await?;
        catalog.validate()?;
        self.datasets.save_catalog(id, catalog).await
    }

    /// Returns the quality rules of a dataset.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    pub async fn rules(&self, id: DatasetId) -> Result<Vec<QualityRule>, DomainError> {
        self.datasets.rules(id).await
    }

    /// Replaces the quality rules of a dataset.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND`, `VALIDATION_FAILED` for a rule without its values, or `STORAGE_ERROR`.
    pub async fn save_rules(
        &self,
        id: DatasetId,
        rules: &[QualityRule],
    ) -> Result<(), DomainError> {
        self.get(id).await?;
        domain_rules::validate(rules)?;
        self.datasets.save_rules(id, rules).await
    }

    /// Runs the quality rules on the current version. The results have the order of the rules.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND` or `STORAGE_ERROR`.
    pub async fn check_rules(&self, id: DatasetId) -> Result<Vec<RuleResult>, DomainError> {
        let detail = self.get(id).await?;
        let path = self
            .storage
            .project_root(detail.dataset.project_id)
            .join(&detail.version.storage_uri);
        rules::check(&self.reader, &path, &self.datasets.rules(id).await?).await
    }

    /// Runs the rules that stop a refresh on its result, before Datara saves it.
    async fn check_blocking_rules(
        &self,
        id: DatasetId,
        file: &std::path::Path,
    ) -> Result<(), DomainError> {
        let mut blocking = self.datasets.rules(id).await?;
        blocking.retain(|rule| rule.blocks);
        let results = rules::check(&self.reader, file, &blocking).await?;
        let failed: Vec<&str> = results
            .iter()
            .filter(|r| !r.passed)
            .map(|r| r.message.as_str())
            .collect();
        if failed.is_empty() {
            return Ok(());
        }
        Err(DomainError::new(
            ErrorCode::ValidationFailed,
            format!(
                "A quality rule stopped the refresh, and the table keeps its last data. {}",
                failed.join(" ")
            ),
        ))
    }

    /// The versions from the current one to the first one, which has no parent.
    async fn chain(&self, detail: &DatasetDetail) -> Result<Vec<DatasetVersion>, DomainError> {
        let versions = self.datasets.versions(detail.dataset.id).await?;
        let mut chain: Vec<DatasetVersion> = Vec::new();
        let mut next = Some(detail.version.id);
        while let Some(id) = next {
            if chain.len() > versions.len() {
                return Err(DomainError::new(
                    ErrorCode::StorageError,
                    "The versions have a loop.",
                ));
            }
            let version = versions.iter().find(|v| v.id == id).ok_or_else(|| {
                DomainError::new(ErrorCode::StorageError, "A parent version is missing.")
            })?;
            chain.push(version.clone());
            next = version.parent_version_id;
        }
        Ok(chain)
    }

    /// The file with the rows of the source as Datara read them, before all the steps.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    pub async fn source_file(&self, detail: &DatasetDetail) -> Result<PathBuf, DomainError> {
        let chain = self.chain(detail).await?;
        let first = chain.last().unwrap_or(&detail.version);
        Ok(self
            .storage
            .project_root(detail.dataset.project_id)
            .join(&first.storage_uri))
    }

    /// Checks a new dataset that a recipe makes from the current version of another dataset
    /// (spec 11.20). An empty recipe makes a copy.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for a bad name or recipe, `DATASET_NOT_FOUND`, or `STORAGE_ERROR`.
    pub async fn prepare_derive(
        &self,
        id: DatasetId,
        name: &str,
        steps: Vec<Step>,
    ) -> Result<PreparedDerive, DomainError> {
        transform::validate(&steps)?;
        let detail = self.get(id).await?;
        let project_id = detail.dataset.project_id;
        self.resolve(project_id, &steps).await?;
        let name = parse_name(name)?;
        Ok(PreparedDerive {
            project_id,
            dataset_id: id,
            name: free_name(&self.list(project_id).await?, &name),
            steps,
        })
    }

    /// Makes the file of a derived dataset from the current versions of its inputs.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND`, `VALIDATION_FAILED` for a step that does not fit, or a storage error code.
    pub async fn write_derived(
        &self,
        id: DatasetId,
        steps: &[Step],
        target: &std::path::Path,
    ) -> Result<ImportSummary, DomainError> {
        let detail = self.get(id).await?;
        let project_id = detail.dataset.project_id;
        let (steps, inputs) = self.resolve(project_id, steps).await?;
        let source = self
            .project_root(project_id)
            .join(detail.version.storage_uri);
        self.reader
            .write_version(&source, &steps, &inputs, target)
            .await
    }

    /// Makes a derived dataset. Runs in a job. A failed or cancelled job leaves no file and no record.
    ///
    /// # Errors
    ///
    /// The errors of [`Self::write_derived`], or `JOB_CANCELLED`.
    pub async fn derive(
        &self,
        request: PreparedDerive,
        job: &JobContext,
    ) -> Result<Dataset, DomainError>
    where
        S: Clone + 'static,
    {
        let (dataset_id, now) = (DatasetId::new(), crate::now());
        let storage_uri = format!("datasets/{dataset_id}/v1.parquet");
        let target = self.project_root(request.project_id).join(&storage_uri);
        let result = async {
            job.report(0.1, "Applying the recipe");
            let summary = self
                .write_derived(request.dataset_id, &request.steps, &target)
                .await?;
            job.check_cancelled()?;
            job.report(0.8, "Saving the dataset");
            let source = DataSource {
                id: SourceId::new(),
                project_id: request.project_id,
                source_type: SourceType::Derived,
                original_name: self.get(request.dataset_id).await?.dataset.name,
                original_path: None,
                content_hash: None,
                imported_at: now,
                read_options: Some(ReadOptions::Derived {
                    dataset_id: request.dataset_id,
                    steps: request.steps,
                }),
            };
            let version = DatasetVersion {
                id: DatasetVersionId::new(),
                dataset_id,
                version_number: 1,
                content_hash: crate::hash(&self.storage, &target).await?,
                storage_uri,
                row_count: Some(summary.row_count),
                parent_version_id: None,
                steps: vec![],
                opaque: false,
                created_at: now,
            };
            let dataset = Dataset {
                id: dataset_id,
                project_id: request.project_id,
                source_id: source.id,
                name: request.name,
                row_count: Some(summary.row_count),
                column_count: u32::try_from(summary.columns.len()).unwrap_or(u32::MAX),
                schema_hash: summary.schema_hash,
                current_version_id: Some(version.id),
                created_at: now,
            };
            self.datasets
                .register(&source, &dataset, &version, &summary.columns)
                .await?;
            Ok(dataset)
        }
        .await;
        if result.is_err()
            && let Some(folder) = target.parent()
        {
            let _ = self.storage.delete_directory(folder);
        }
        result
    }

    /// Gives a dataset a new name. The names of the datasets of a project are different, because
    /// a formula uses them.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for a bad name, `DATASET_NOT_FOUND`, or `STORAGE_ERROR`.
    pub async fn rename(&self, id: DatasetId, name: &str) -> Result<(), DomainError> {
        let name = parse_name(name)?;
        let detail = self.get(id).await?;
        let list = self.list(detail.dataset.project_id).await?;
        if list
            .iter()
            .any(|d| d.id != id && d.name.eq_ignore_ascii_case(&name))
        {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                format!("The project already has a table with the name {name}."),
            ));
        }
        self.datasets.rename(id, &name).await
    }

    /// Returns the datasets of a project, newest first.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR` if the read fails.
    pub async fn list(&self, project_id: ProjectId) -> Result<Vec<Dataset>, DomainError> {
        self.datasets.list(project_id).await
    }

    /// Returns a dataset with its source, current version and schema.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND` or `STORAGE_ERROR`.
    pub async fn get(&self, id: DatasetId) -> Result<DatasetDetail, DomainError> {
        self.datasets.get(id).await?.ok_or_else(|| {
            DomainError::new(ErrorCode::DatasetNotFound, "The dataset does not exist.")
        })
    }

    /// Deletes the dataset records, then the dataset folder with its Parquet files.
    /// The original source file is not changed.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND`, or a storage error code. If only the folder removal
    /// fails, the dataset is already deleted and the error says so.
    pub async fn delete(&self, id: DatasetId) -> Result<(), DomainError> {
        let detail = self.get(id).await?;
        self.datasets.delete(id).await?;
        let folder = self
            .storage
            .project_root(detail.dataset.project_id)
            .join("datasets")
            .join(id.to_string());
        self.storage.delete_directory(&folder).map_err(|err| {
            let detail = err.detail().unwrap_or(err.message()).to_owned();
            DomainError::new(
                err.code(),
                "The dataset was deleted, but some of its files could not be removed.",
            )
            .with_detail(detail)
        })
    }
}

/// The data of a recipe on a version, for another engine. See [`DatasetService::prepare_extract`].
#[derive(Debug, Clone)]
pub struct PreparedExtract {
    pub project_id: ProjectId,
    pub dataset_id: DatasetId,
    pub dataset_name: String,
    pub version_id: DatasetVersionId,
    pub version_number: u32,
    source: PathBuf,
    /// The steps with the version of each other dataset that they read.
    pub steps: Vec<Step>,
    inputs: StepInputs,
}

/// A recipe that [`DatasetService::prepare_recipe`] checked.
#[derive(Debug, Clone)]
pub struct PreparedRecipe {
    /// The version that the recipe reads.
    base: DatasetVersion,
    detail: DatasetDetail,
    /// The steps with the version of each other dataset that they read.
    steps: Vec<Step>,
    inputs: StepInputs,
}

/// A derived dataset that [`DatasetService::prepare_derive`] checked.
#[derive(Debug, Clone)]
pub struct PreparedDerive {
    project_id: ProjectId,
    dataset_id: DatasetId,
    name: String,
    steps: Vec<Step>,
}

impl PreparedDerive {
    #[must_use]
    pub fn project_id(&self) -> ProjectId {
        self.project_id
    }

    #[must_use]
    pub fn name(&self) -> &str {
        &self.name
    }
}

/// Returns the trimmed name of a dataset. Formulas write a name as `'Name'[Column]`.
pub(crate) fn parse_name(value: &str) -> Result<String, DomainError> {
    let name = value.trim();
    let valid = (1..=MAX_NAME_CHARS).contains(&name.chars().count());
    if !valid || name.contains(['[', ']', '\'', '"']) {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            format!(
                "The name must have 1 to {MAX_NAME_CHARS} characters, without brackets and quotes."
            ),
        ));
    }
    Ok(name.to_owned())
}

/// The name, or the name with a number if the project already has it, for example `sales (2)`.
pub(crate) fn free_name(datasets: &[Dataset], name: &str) -> String {
    let taken = |name: &str| datasets.iter().any(|d| d.name.eq_ignore_ascii_case(name));
    if !taken(name) {
        return name.to_owned();
    }
    (2..)
        .map(|n| format!("{name} ({n})"))
        .find(|name| !taken(name))
        .unwrap_or_default()
}

/// An export that [`DatasetService::prepare_export`] checked.
#[derive(Debug, Clone)]
pub struct PreparedExport {
    project_id: ProjectId,
    label: String,
    source: PathBuf,
    format: ExportFormat,
    target: PathBuf,
}

/// A profile that [`DatasetService::prepare_profile`] checked.
#[derive(Debug, Clone)]
pub struct PreparedProfile {
    project_id: ProjectId,
    label: String,
    source: PathBuf,
    version_id: DatasetVersionId,
}

impl PreparedProfile {
    #[must_use]
    pub fn project_id(&self) -> ProjectId {
        self.project_id
    }

    /// The job label, for example "Profile sales version 2".
    #[must_use]
    pub fn label(&self) -> &str {
        &self.label
    }

    /// The version that the job profiles.
    #[must_use]
    pub fn version_id(&self) -> DatasetVersionId {
        self.version_id
    }
}

impl PreparedExport {
    #[must_use]
    pub fn project_id(&self) -> ProjectId {
        self.project_id
    }

    /// The job label, for example "Export sales version 2 as CSV".
    #[must_use]
    pub fn label(&self) -> &str {
        &self.label
    }
}

impl PreparedRecipe {
    #[must_use]
    pub fn project_id(&self) -> ProjectId {
        self.detail.dataset.project_id
    }

    #[must_use]
    pub fn dataset_name(&self) -> &str {
        &self.detail.dataset.name
    }
}
