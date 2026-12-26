//! Dataset commands: `dataset_list`, `dataset_get`, `dataset_preview`, `dataset_delete`,
//! `dataset_versions`, `dataset_apply_recipe`, `dataset_derive`, `dataset_rename`, `dataset_export`, `dataset_profile` and
//! `dataset_profile_run`. `dataset_apply_recipe`, `dataset_export` and `dataset_profile_run` run in a job.

use datara_application::datasets::{
    DERIVE_OPERATION, DatasetService, EXPORT_OPERATION, PROFILE_OPERATION, TRANSFORM_OPERATION,
};
use datara_domain::dataset::catalog::{Catalog, PersonalColumn};
use datara_domain::dataset::quality::{self, QualityIssue};
use datara_domain::dataset::rules::{QualityRule, RuleResult};
use datara_domain::dataset::transform::{Step, StepInputs};
use datara_domain::dataset::{
    Dataset, DatasetDetail, DatasetProfile, DatasetVersion, ExportFormat, PageRequest, Sort,
    TablePage,
};
use datara_domain::import::ReadOptions;
use datara_infrastructure::polars::PolarsDatasetReader;
use datara_shared::ids::{DatasetId, DatasetVersionId, ProjectId};
use datara_storage::local::LocalStorageProvider;
use datara_storage::sqlite::SqliteDatasetRepository;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::commands::imports::ColumnDto;
use crate::commands::jobs::{JobDto, Jobs};
use crate::error::IpcError;

/// The dataset service that the app keeps in its state.
pub type Datasets =
    DatasetService<SqliteDatasetRepository, LocalStorageProvider, PolarsDatasetReader>;

/// A dataset as the frontend receives it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DatasetDto {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub row_count: Option<u64>,
    pub column_count: u32,
    pub created_at: String,
}

impl From<Dataset> for DatasetDto {
    fn from(dataset: Dataset) -> Self {
        Self {
            id: dataset.id.to_string(),
            project_id: dataset.project_id.to_string(),
            name: dataset.name,
            row_count: dataset.row_count,
            column_count: dataset.column_count,
            created_at: dataset.created_at.to_string(),
        }
    }
}

/// The origin of a dataset. `original_path` is the file that the user imported.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SourceDto {
    pub source_type: String,
    pub original_name: String,
    pub original_path: Option<String>,
    pub content_hash: Option<String>,
    pub imported_at: String,
    /// `true` if a refresh reads only the new rows.
    pub incremental: bool,
}

/// A dataset with its source, current version and schema.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DatasetDetailDto {
    #[serde(flatten)]
    pub dataset: DatasetDto,
    pub version_number: u32,
    pub content_hash: String,
    pub schema_hash: String,
    pub source: SourceDto,
    pub columns: Vec<ColumnDto>,
}

impl From<DatasetDetail> for DatasetDetailDto {
    fn from(detail: DatasetDetail) -> Self {
        Self {
            version_number: detail.version.version_number,
            content_hash: detail.version.content_hash,
            schema_hash: detail.dataset.schema_hash.clone(),
            source: SourceDto {
                source_type: detail.source.source_type.as_str().to_owned(),
                incremental: matches!(
                    detail.source.read_options,
                    Some(ReadOptions::Database {
                        incremental: Some(_),
                        ..
                    })
                ),
                original_name: detail.source.original_name,
                original_path: detail.source.original_path,
                content_hash: detail.source.content_hash,
                imported_at: detail.source.imported_at.to_string(),
            },
            columns: detail.columns.into_iter().map(ColumnDto::from).collect(),
            dataset: detail.dataset.into(),
        }
    }
}

/// The page that the Data Explorer asks for.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageRequestDto {
    pub offset: u64,
    pub limit: u32,
    #[serde(default)]
    pub sort_column: Option<String>,
    #[serde(default)]
    pub sort_descending: bool,
    #[serde(default)]
    pub search: Option<String>,
    /// The transformation recipe to preview. The stored dataset does not change.
    #[serde(default)]
    pub steps: Vec<Step>,
    /// The version to read. `None` reads the current version.
    #[serde(default)]
    pub version_id: Option<DatasetVersionId>,
}

impl From<PageRequestDto> for PageRequest {
    fn from(dto: PageRequestDto) -> Self {
        Self {
            offset: dto.offset,
            limit: dto.limit,
            sort: dto.sort_column.map(|column| Sort {
                column,
                descending: dto.sort_descending,
            }),
            search: dto.search,
            steps: dto.steps,
            inputs: StepInputs::new(),
        }
    }
}

/// One page of rows. A `null` cell is a null value. `total_rows` counts the rows that match the search.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PageDto {
    pub columns: Vec<ColumnDto>,
    pub rows: Vec<Vec<Option<String>>>,
    pub total_rows: u64,
}

impl From<TablePage> for PageDto {
    fn from(page: TablePage) -> Self {
        Self {
            columns: page.columns.into_iter().map(ColumnDto::from).collect(),
            rows: page.rows,
            total_rows: page.total_rows,
        }
    }
}

#[tauri::command]
pub async fn dataset_list(
    datasets: State<'_, Datasets>,
    project_id: ProjectId,
) -> Result<Vec<DatasetDto>, IpcError> {
    let list = datasets.list(project_id).await?;
    Ok(list.into_iter().map(DatasetDto::from).collect())
}

#[tauri::command]
pub async fn dataset_get(
    datasets: State<'_, Datasets>,
    dataset_id: DatasetId,
) -> Result<DatasetDetailDto, IpcError> {
    Ok(datasets.get(dataset_id).await?.into())
}

/// Reads one page of a dataset for the Data Explorer.
#[tauri::command]
pub async fn dataset_preview(
    datasets: State<'_, Datasets>,
    dataset_id: DatasetId,
    page: PageRequestDto,
) -> Result<PageDto, IpcError> {
    let version = page.version_id;
    Ok(datasets
        .page(dataset_id, version, &page.into())
        .await?
        .into())
}

/// One version of a dataset. An imported version has no parent and no steps.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct VersionDto {
    pub id: String,
    pub version_number: u32,
    pub row_count: Option<u64>,
    pub parent_version_id: Option<String>,
    /// `true` if the steps cannot make this version again.
    pub opaque: bool,
    pub steps: Vec<Step>,
    pub content_hash: String,
    pub created_at: String,
}

impl From<DatasetVersion> for VersionDto {
    fn from(version: DatasetVersion) -> Self {
        Self {
            id: version.id.to_string(),
            version_number: version.version_number,
            row_count: version.row_count,
            parent_version_id: version.parent_version_id.map(|id| id.to_string()),
            opaque: version.opaque,
            steps: version.steps,
            content_hash: version.content_hash,
            created_at: version.created_at.to_string(),
        }
    }
}

/// Returns the versions of a dataset, newest first. The first version is the current version.
#[tauri::command]
pub async fn dataset_versions(
    datasets: State<'_, Datasets>,
    dataset_id: DatasetId,
) -> Result<Vec<VersionDto>, IpcError> {
    let versions = datasets.versions(dataset_id).await?;
    Ok(versions.into_iter().map(VersionDto::from).collect())
}

/// Checks a recipe, then starts a job that saves its result as a new version. The recipe reads the
/// version `base_version_id`, or the current version. The job result is the version ID.
#[tauri::command]
pub async fn dataset_apply_recipe(
    datasets: State<'_, Datasets>,
    jobs: State<'_, Jobs>,
    dataset_id: DatasetId,
    base_version_id: Option<DatasetVersionId>,
    steps: Vec<Step>,
) -> Result<JobDto, IpcError> {
    let request = datasets
        .prepare_recipe(dataset_id, base_version_id, steps)
        .await?;
    let label = format!("Transform {}", request.dataset_name());
    let project_id = request.project_id();
    let service = datasets.inner().clone();
    let job = jobs
        .submit(
            project_id,
            TRANSFORM_OPERATION,
            &label,
            move |job| async move {
                let version = service.apply_recipe(request, &job).await?;
                Ok(Some(version.id.to_string()))
            },
        )
        .await?;
    Ok(job.into())
}

/// Starts a job that makes a new dataset from another dataset and a recipe.
/// The job result is the dataset ID.
#[tauri::command]
pub async fn dataset_derive(
    datasets: State<'_, Datasets>,
    jobs: State<'_, Jobs>,
    dataset_id: DatasetId,
    name: String,
    steps: Vec<Step>,
) -> Result<JobDto, IpcError> {
    let request = datasets.prepare_derive(dataset_id, &name, steps).await?;
    let label = format!("Make {}", request.name());
    let project_id = request.project_id();
    let service = datasets.inner().clone();
    let job = jobs
        .submit(
            project_id,
            DERIVE_OPERATION,
            &label,
            move |job| async move {
                let dataset = service.derive(request, &job).await?;
                Ok(Some(dataset.id.to_string()))
            },
        )
        .await?;
    Ok(job.into())
}

#[tauri::command]
pub async fn dataset_rename(
    datasets: State<'_, Datasets>,
    dataset_id: DatasetId,
    name: String,
) -> Result<(), IpcError> {
    Ok(datasets.rename(dataset_id, &name).await?)
}

/// Checks an export, then starts a job that writes a version to `path` in `format`.
/// `None` exports the current version. The job has no result reference.
#[tauri::command]
pub async fn dataset_export(
    datasets: State<'_, Datasets>,
    jobs: State<'_, Jobs>,
    dataset_id: DatasetId,
    version_id: Option<DatasetVersionId>,
    format: ExportFormat,
    path: String,
) -> Result<JobDto, IpcError> {
    let request = datasets
        .prepare_export(dataset_id, version_id, format, path.into())
        .await?;
    let label = request.label().to_owned();
    let project_id = request.project_id();
    let service = datasets.inner().clone();
    let job = jobs
        .submit(
            project_id,
            EXPORT_OPERATION,
            &label,
            move |job| async move {
                service.export(request, &job).await?;
                Ok(None)
            },
        )
        .await?;
    Ok(job.into())
}

/// A profile with the quality issues that the rules find in it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ProfileDto {
    #[serde(flatten)]
    pub profile: DatasetProfile,
    pub issues: Vec<QualityIssue>,
}

/// Returns the saved profile of a version with its quality issues, or `null` if no job made it.
/// `None` reads the current version.
#[tauri::command]
pub async fn dataset_profile(
    datasets: State<'_, Datasets>,
    dataset_id: DatasetId,
    version_id: Option<DatasetVersionId>,
) -> Result<Option<ProfileDto>, IpcError> {
    let profile = datasets.profile(dataset_id, version_id).await?;
    Ok(profile.map(|profile| ProfileDto {
        issues: quality::issues(&profile),
        profile,
    }))
}

/// The data dictionary of a dataset, and the columns with personal data.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DictionaryDto {
    pub catalog: Catalog,
    pub personal: Vec<PersonalColumn>,
}

#[tauri::command]
pub async fn dataset_catalog(
    datasets: State<'_, Datasets>,
    dataset_id: DatasetId,
) -> Result<DictionaryDto, IpcError> {
    let (catalog, personal) = datasets.catalog(dataset_id).await?;
    Ok(DictionaryDto { catalog, personal })
}

/// Replaces the data dictionary of a dataset.
#[tauri::command]
pub async fn dataset_save_catalog(
    datasets: State<'_, Datasets>,
    dataset_id: DatasetId,
    catalog: Catalog,
) -> Result<(), IpcError> {
    Ok(datasets.save_catalog(dataset_id, &catalog).await?)
}

/// Returns the quality rules of a dataset.
#[tauri::command]
pub async fn dataset_rules(
    datasets: State<'_, Datasets>,
    dataset_id: DatasetId,
) -> Result<Vec<QualityRule>, IpcError> {
    Ok(datasets.rules(dataset_id).await?)
}

/// Replaces the quality rules of a dataset.
#[tauri::command]
pub async fn dataset_save_rules(
    datasets: State<'_, Datasets>,
    dataset_id: DatasetId,
    rules: Vec<QualityRule>,
) -> Result<(), IpcError> {
    Ok(datasets.save_rules(dataset_id, &rules).await?)
}

/// Runs the quality rules on the current version. The results have the order of the rules.
#[tauri::command]
pub async fn dataset_check_rules(
    datasets: State<'_, Datasets>,
    dataset_id: DatasetId,
) -> Result<Vec<RuleResult>, IpcError> {
    Ok(datasets.check_rules(dataset_id).await?)
}

/// Starts a job that computes and saves the profile of a version.
/// `None` profiles the current version. The job result is the version ID.
#[tauri::command]
pub async fn dataset_profile_run(
    datasets: State<'_, Datasets>,
    jobs: State<'_, Jobs>,
    dataset_id: DatasetId,
    version_id: Option<DatasetVersionId>,
) -> Result<JobDto, IpcError> {
    let request = datasets.prepare_profile(dataset_id, version_id).await?;
    let label = request.label().to_owned();
    let project_id = request.project_id();
    let version_id = request.version_id().to_string();
    let service = datasets.inner().clone();
    let job = jobs
        .submit(
            project_id,
            PROFILE_OPERATION,
            &label,
            move |job| async move {
                service.build_profile(request, &job).await?;
                Ok(Some(version_id))
            },
        )
        .await?;
    Ok(job.into())
}

/// Deletes the dataset records and its Parquet files. The original file is not changed.
#[tauri::command]
pub async fn dataset_delete(
    datasets: State<'_, Datasets>,
    dataset_id: DatasetId,
) -> Result<(), IpcError> {
    Ok(datasets.delete(dataset_id).await?)
}
