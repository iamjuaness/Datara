use datara_shared::ids::{DatasetId, DatasetVersionId, ProjectId, SourceId};
use jiff::Timestamp;

use crate::dataset::transform::Step;
use crate::import::ColumnInfo;

/// The format of a data source. The text form goes to storage, for example `local.csv`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceType {
    LocalCsv,
    LocalTsv,
    LocalXlsx,
    LocalXls,
    LocalParquet,
    LocalSqlite,
    /// JSON, or one JSON value on each line.
    LocalJson,
    /// A local file that a plugin reads.
    Plugin,
    /// Another dataset of the project with a recipe.
    Derived,
    /// A query of a database server.
    Database,
    /// A file at a web address.
    Web,
}

impl SourceType {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::LocalCsv => "local.csv",
            Self::LocalTsv => "local.tsv",
            Self::LocalXlsx => "local.xlsx",
            Self::LocalXls => "local.xls",
            Self::LocalParquet => "local.parquet",
            Self::LocalSqlite => "local.sqlite",
            Self::LocalJson => "local.json",
            Self::Plugin => "plugin",
            Self::Derived => "derived",
            Self::Database => "database",
            Self::Web => "web",
        }
    }

    /// Parses the text form that [`Self::as_str`] returns.
    #[must_use]
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "local.csv" => Some(Self::LocalCsv),
            "local.tsv" => Some(Self::LocalTsv),
            "local.xlsx" => Some(Self::LocalXlsx),
            "local.xls" => Some(Self::LocalXls),
            "local.parquet" => Some(Self::LocalParquet),
            "local.sqlite" => Some(Self::LocalSqlite),
            "local.json" => Some(Self::LocalJson),
            "plugin" => Some(Self::Plugin),
            "derived" => Some(Self::Derived),
            "database" => Some(Self::Database),
            "web" => Some(Self::Web),
            _ => None,
        }
    }
}

/// The origin of an imported dataset. The original file is not changed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DataSource {
    pub id: SourceId,
    pub project_id: ProjectId,
    pub source_type: SourceType,
    pub original_name: String,
    pub original_path: Option<String>,
    pub content_hash: Option<String>,
    pub imported_at: Timestamp,
    /// How the file was read. `None` for a source of an older version of Datara.
    pub read_options: Option<crate::import::ReadOptions>,
}

/// The logical identity of a dataset in a project. It refers to its data, it does not hold it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Dataset {
    pub id: DatasetId,
    pub project_id: ProjectId,
    pub source_id: SourceId,
    pub name: String,
    pub row_count: Option<u64>,
    pub column_count: u32,
    pub schema_hash: String,
    pub current_version_id: Option<DatasetVersionId>,
    pub created_at: Timestamp,
}

/// One concrete state of the data of a dataset, kept as a Parquet file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DatasetVersion {
    pub id: DatasetVersionId,
    pub dataset_id: DatasetId,
    pub version_number: u32,
    pub content_hash: String,
    /// The path of the Parquet file, relative to the project folder, with `/` separators.
    pub storage_uri: String,
    pub row_count: Option<u64>,
    /// The version that the recipe read. An imported version has no parent.
    pub parent_version_id: Option<DatasetVersionId>,
    /// The recipe that made this version from its parent. An imported version has no steps.
    pub steps: Vec<Step>,
    /// `true` if the steps cannot make this version again, for example with a column of predictions.
    pub opaque: bool,
    pub created_at: Timestamp,
}

/// A dataset with its source, its current version and the schema of that version.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DatasetDetail {
    pub dataset: Dataset,
    pub source: DataSource,
    pub version: DatasetVersion,
    /// The columns in file order.
    pub columns: Vec<ColumnInfo>,
}
