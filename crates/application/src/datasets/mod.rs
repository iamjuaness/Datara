//! Dataset use cases: list, get, delete (spec 11.4), read pages (spec 11.6)
//! apply recipes as new versions (spec 11.11) and profile versions (spec 11.12).

use datara_domain::dataset::profile::MAX_PROFILE_COLUMNS;
use datara_domain::dataset::transform::{self, Step, StepInputs};
use std::path::PathBuf;

use datara_domain::dataset::{
    Dataset, DatasetDetail, DatasetProfile, DatasetReader, DatasetRepository, DatasetVersion,
    ExportFormat, PageRequest, TablePage,
};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::storage::StorageProvider;
use datara_shared::ids::{DatasetId, DatasetVersionId, ProjectId};

use crate::jobs::JobContext;

/// The job operation of a recipe that makes a new version.
pub const TRANSFORM_OPERATION: &str = "dataset.transform";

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

    /// Checks a recipe before its job starts. The recipe applies to the current version.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for an empty or bad recipe, `DATASET_NOT_FOUND`, or `STORAGE_ERROR`.
    pub async fn prepare_recipe(
        &self,
        id: DatasetId,
        steps: Vec<Step>,
    ) -> Result<PreparedRecipe, DomainError> {
        if steps.is_empty() {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "Add one or more steps to the recipe.",
            ));
        }
        transform::validate(&steps)?;
        let detail = self.get(id).await?;
        let (steps, inputs) = self.resolve(detail.dataset.project_id, &steps).await?;
        Ok(PreparedRecipe {
            detail,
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
            let Some((dataset_id, version_id)) = step.input() else {
                continue;
            };
            let number = index + 1;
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
            let version = match version_id {
                None => other.version,
                Some(version_id) => self
                    .datasets
                    .versions(dataset_id)
                    .await?
                    .into_iter()
                    .find(|v| v.id == version_id)
                    .ok_or_else(|| not_found("version of the other dataset"))?,
            };
            step.set_input_version(version.id);
            inputs.insert(version.id, root.join(&version.storage_uri));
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
            steps,
            inputs,
        } = request;
        let root = self.storage.project_root(detail.dataset.project_id);
        let source = root.join(&detail.version.storage_uri);
        let parent = Some(detail.version.id);
        self.save_version(
            &detail,
            parent,
            &source,
            &steps,
            &inputs,
            steps.clone(),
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
    /// version of the extract dataset. The version records the recipe of the extract.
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
            job,
        )
        .await
    }

    /// Applies the recipe of the current version to a new read of the source file, and saves the
    /// result as the new current version (spec 11.18). The new version has no parent: its steps
    /// apply to the source file.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND`, `VALIDATION_FAILED` if a step does not fit the new data,
    /// `JOB_CANCELLED`, or a storage error code.
    pub async fn save_refresh(
        &self,
        dataset_id: DatasetId,
        file: &std::path::Path,
        job: &JobContext,
    ) -> Result<DatasetVersion, DomainError>
    where
        S: Clone + 'static,
    {
        let detail = self.get(dataset_id).await?;
        let versions = self.datasets.versions(dataset_id).await?;
        // Walk from the current version to the first version without a parent.
        let mut chain = Vec::new();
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
            chain.push(version.steps.clone());
            next = version.parent_version_id;
        }
        let lineage: Vec<Step> = chain.into_iter().rev().flatten().collect();
        let (steps, inputs) = self.resolve(detail.dataset.project_id, &lineage).await?;
        self.save_version(&detail, None, file, &steps, &inputs, steps.clone(), job)
            .await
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
    detail: DatasetDetail,
    /// The steps with the version of each other dataset that they read.
    steps: Vec<Step>,
    inputs: StepInputs,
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
