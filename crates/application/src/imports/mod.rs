//! Import use cases: list sheets, preview a file, import it as a dataset (spec 5.5, 11.5).

use std::path::{Path, PathBuf};

use datara_domain::connection::{Incremental, RemoteRead, check_query};
use datara_domain::dataset::{DataSource, Dataset, DatasetRepository, DatasetVersion, SourceType};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::import::{
    Area, CsvOptions, ExcelOptions, Layout, ReadOptions, TablePreview, TabularReader, ZipEntry,
};
use datara_domain::project::ProjectRepository;
use datara_domain::storage::StorageProvider;
use datara_shared::ids::{ConnectionId, DatasetId, DatasetVersionId, ProjectId, SourceId};

use crate::connections::RemoteSource;
use crate::datasets::{free_name, parse_name};
use crate::jobs::{JobContext, cancelled_error};

/// The job operation of an import.
pub const IMPORT_OPERATION: &str = "dataset.import";

/// Made orders of a shop, with blanks, copies of rows, spelling variants and dates as text.
const SAMPLE: &[u8] = include_bytes!("sample.csv");

/// The first message of a job that reads a database server.
pub const READING: &str = "Reading the database. The first time, Datara prepares Python";

/// The number of rows in a preview.
pub const PREVIEW_ROWS: usize = 100;

/// The import options that the user sets (spec 5.5). The service validates them.
/// The file extension selects the format. Options for another format are ignored.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ImportInput {
    /// CSV: one ASCII character. `None` finds the delimiter in the file.
    pub delimiter: Option<String>,
    pub has_header: bool,
    /// CSV: `true` reads `1,5` as one and a half.
    pub decimal_comma: bool,
    /// CSV: text values to read as null.
    pub null_values: Vec<String>,
    /// Excel: the sheet to read. SQLite: the table to read. `None` reads the first one.
    pub sheet_name: Option<String>,
    /// CSV and Excel: the table to read. `None` reads the whole sheet or file.
    pub area: Option<Area>,
    /// The web address of the file. A refresh reads the address again.
    pub address: Option<String>,
}

/// An import request with checked options. [`ImportService::prepare`] makes it and
/// [`ImportService::run`] runs it, usually in a job.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PreparedImport {
    project_id: ProjectId,
    path: PathBuf,
    source_type: SourceType,
    options: ReadOptions,
    address: Option<String>,
}

impl PreparedImport {
    /// Returns the name of the file to import, for example `ventas.csv`.
    #[must_use]
    pub fn file_name(&self) -> String {
        self.path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default()
    }
}

/// A query of a database server to import as a dataset.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteImport {
    pub project_id: ProjectId,
    pub connection_id: ConnectionId,
    /// The name of the new table.
    pub name: String,
    pub query: String,
    pub incremental: Option<Incremental>,
}

/// Runs the import use cases.
#[derive(Debug, Clone)]
pub struct ImportService<P, D, S, T> {
    projects: P,
    datasets: D,
    storage: S,
    reader: T,
}

impl<P, D, S, T> ImportService<P, D, S, T>
where
    P: ProjectRepository,
    D: DatasetRepository,
    S: StorageProvider,
    T: TabularReader,
{
    #[must_use]
    pub fn new(projects: P, datasets: D, storage: S, reader: T) -> Self {
        Self {
            projects,
            datasets,
            storage,
            reader,
        }
    }

    /// Returns the sheet names of an XLSX or XLS workbook, the tables of a SQLite database, or the
    /// lists of a JSON file.
    ///
    /// # Errors
    ///
    /// `INVALID_FILE_FORMAT` for other files or a damaged workbook, `IMPORT_FAILED` if the read fails.
    pub async fn list_sheets(&self, path: &Path) -> Result<Vec<String>, DomainError> {
        match self.source_type(path).await? {
            SourceType::LocalXlsx
            | SourceType::LocalXls
            | SourceType::LocalSqlite
            | SourceType::LocalJson => self.reader.sheet_names(path).await,
            SourceType::Plugin => Ok(Vec::new()),
            _ => Err(DomainError::new(
                ErrorCode::InvalidFileFormat,
                "Only Excel workbooks and SQLite databases have sheets.",
            )),
        }
    }

    /// Reads the file at a web address into the project, so the user can see it before the import.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED`, `PROJECT_NOT_FOUND` or `IMPORT_FAILED` with the cause.
    pub async fn download(
        &self,
        project_id: ProjectId,
        address: &str,
    ) -> Result<PathBuf, DomainError> {
        let folder = self.download_folder(project_id).await?;
        self.reader.download(address, &folder).await
    }

    /// A new folder of the project for a file that Datara reads from the web.
    ///
    /// # Errors
    ///
    /// `PROJECT_NOT_FOUND` or `STORAGE_ERROR`.
    pub async fn download_folder(&self, project_id: ProjectId) -> Result<PathBuf, DomainError> {
        self.check_project(project_id).await?;
        Ok(self.web_folder(project_id))
    }

    /// Returns the files of a ZIP file that Datara can import.
    ///
    /// # Errors
    ///
    /// `IMPORT_FAILED` if the file is damaged, has a password or has no data files.
    pub async fn zip_files(&self, path: &Path) -> Result<Vec<ZipEntry>, DomainError> {
        let mut files = Vec::new();
        for file in self.reader.zip_files(path).await? {
            if self.source_type(Path::new(&file.name)).await.is_ok() {
                files.push(file);
            }
        }
        if files.is_empty() {
            return Err(DomainError::new(
                ErrorCode::ImportFailed,
                "The ZIP file has no files that Datara can import.",
            ));
        }
        Ok(files)
    }

    /// Extracts files of a ZIP file into the project, and returns their paths for the import. The
    /// project keeps them, so a refresh can read them again.
    ///
    /// # Errors
    ///
    /// `PROJECT_NOT_FOUND` or `IMPORT_FAILED`. Then no file stays in the project.
    pub async fn unzip(
        &self,
        project_id: ProjectId,
        path: &Path,
        names: Vec<String>,
    ) -> Result<Vec<PathBuf>, DomainError> {
        self.check_project(project_id).await?;
        let folder = self
            .storage
            .project_root(project_id)
            .join("files")
            .join(SourceId::new().to_string());
        let paths = self.reader.unzip(path, names, &folder).await;
        if paths.is_err() {
            // The error of the extraction is the error to report.
            let _ = self.storage.delete_directory(&folder);
        }
        paths
    }

    /// Writes a small table with usual problems to the project, and returns its path for the import.
    ///
    /// # Errors
    ///
    /// `PROJECT_NOT_FOUND`, `FILE_ACCESS_DENIED` or `STORAGE_ERROR`.
    pub async fn sample(&self, project_id: ProjectId) -> Result<PathBuf, DomainError> {
        self.check_project(project_id).await?;
        let path = self
            .storage
            .project_root(project_id)
            .join("files")
            .join(SourceId::new().to_string())
            .join("shop_orders.csv");
        self.storage.write_atomic(&path, SAMPLE)?;
        Ok(path)
    }

    /// Reads the first [`PREVIEW_ROWS`] rows of a sheet or of a text file as they are, and finds
    /// the tables in it (spec 11.21).
    ///
    /// # Errors
    ///
    /// `INVALID_FILE_FORMAT`, `VALIDATION_FAILED` or `IMPORT_FAILED`.
    pub async fn layout(&self, path: &Path, input: &ImportInput) -> Result<Layout, DomainError> {
        let source_type = self.source_type(path).await?;
        let options = self.read_options(path, source_type, input).await?;
        self.reader.layout(path, &options, PREVIEW_ROWS).await
    }

    /// Reads the first [`PREVIEW_ROWS`] data rows of a file.
    ///
    /// # Errors
    ///
    /// `INVALID_FILE_FORMAT`, `VALIDATION_FAILED` or `IMPORT_FAILED`.
    pub async fn preview(
        &self,
        path: &Path,
        input: &ImportInput,
    ) -> Result<TablePreview, DomainError> {
        let source_type = self.source_type(path).await?;
        let options = self.read_options(path, source_type, input).await?;
        self.reader.preview(path, &options, PREVIEW_ROWS).await
    }

    /// Checks an import request: the file type, the options and the project.
    /// It reads only the sheet names of a workbook, not the data.
    ///
    /// # Errors
    ///
    /// `INVALID_FILE_FORMAT`, `VALIDATION_FAILED`, `PROJECT_NOT_FOUND` or `IMPORT_FAILED`.
    pub async fn prepare(
        &self,
        project_id: ProjectId,
        path: &Path,
        input: &ImportInput,
    ) -> Result<PreparedImport, DomainError> {
        let source_type = self.source_type(path).await?;
        let options = self.read_options(path, source_type, input).await?;
        self.check_project(project_id).await?;
        Ok(PreparedImport {
            project_id,
            path: path.to_owned(),
            source_type: if input.address.is_some() {
                SourceType::Web
            } else {
                source_type
            },
            options,
            address: input.address.clone(),
        })
    }

    /// Converts the file to Parquet in the project folder and registers the dataset.
    /// The original file is not changed. If a step fails or the job is cancelled,
    /// the dataset folder is removed.
    ///
    /// # Errors
    ///
    /// `IMPORT_FAILED`, `JOB_CANCELLED` or a storage error code.
    pub async fn run(
        &self,
        request: PreparedImport,
        job: &JobContext,
    ) -> Result<Dataset, DomainError>
    where
        S: Clone + 'static,
    {
        let name = dataset_name(&request.path);
        let source = DataSource {
            id: SourceId::new(),
            project_id: request.project_id,
            source_type: request.source_type,
            original_name: request.file_name(),
            original_path: Some(
                request
                    .address
                    .clone()
                    .unwrap_or_else(|| request.path.display().to_string()),
            ),
            content_hash: None,
            imported_at: crate::now(),
            read_options: Some(request.options.clone()),
        };
        self.save(source, &name, &request.path, &request.options, job)
            .await
    }

    /// Checks the import of a query before its job starts.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED`, `PROJECT_NOT_FOUND` or `STORAGE_ERROR`.
    pub async fn prepare_remote(
        &self,
        mut request: RemoteImport,
    ) -> Result<RemoteImport, DomainError> {
        check_query(&request.query)?;
        request.name = parse_name(&request.name)?;
        self.check_project(request.project_id).await?;
        Ok(request)
    }

    /// Reads a query of a database server and registers the result as a dataset. Runs in a job. A
    /// cancel stops the read.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` with the message of the server, `WORKER_UNAVAILABLE`, `JOB_CANCELLED`
    /// or a storage error code.
    pub async fn run_remote(
        &self,
        remote: &impl RemoteSource,
        request: RemoteImport,
        job: &JobContext,
    ) -> Result<Dataset, DomainError>
    where
        S: Clone + 'static,
    {
        job.report(0.0, READING);
        let file = self.temporary_file(request.project_id);
        let result = async {
            let read = RemoteRead {
                query: &request.query,
                limit: None,
                sync: request.incremental.as_ref(),
                previous: None,
                output: &file,
            };
            let connection = tokio::select! {
                name = remote.fetch(request.connection_id, None, read) => name?,
                () = job.cancelled() => return Err(cancelled_error()),
            };
            let source = DataSource {
                id: SourceId::new(),
                project_id: request.project_id,
                source_type: SourceType::Database,
                original_name: connection,
                original_path: None,
                content_hash: None,
                imported_at: crate::now(),
                read_options: Some(ReadOptions::Database {
                    connection_id: request.connection_id,
                    query: request.query,
                    incremental: request.incremental,
                }),
            };
            self.save(source, &request.name, &file, &ReadOptions::Parquet, job)
                .await
        }
        .await;
        let _ = self.storage.delete_file(&file);
        result
    }

    /// Reads the first [`PREVIEW_ROWS`] rows of a query of a database server.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` with the message of the server, `WORKER_UNAVAILABLE` or a storage error
    /// code.
    pub async fn preview_remote(
        &self,
        remote: &impl RemoteSource,
        project_id: ProjectId,
        connection_id: ConnectionId,
        query: &str,
    ) -> Result<TablePreview, DomainError> {
        self.check_project(project_id).await?;
        let file = self.temporary_file(project_id);
        let result = async {
            let read = RemoteRead {
                query,
                limit: Some(PREVIEW_ROWS),
                sync: None,
                previous: None,
                output: &file,
            };
            remote.fetch(connection_id, None, read).await?;
            self.reader
                .preview(&file, &ReadOptions::Parquet, PREVIEW_ROWS)
                .await
        }
        .await;
        let _ = self.storage.delete_file(&file);
        result
    }

    fn temporary_file(&self, project_id: ProjectId) -> PathBuf {
        self.storage
            .project_root(project_id)
            .join("tmp")
            .join(format!("{}-database.parquet", DatasetVersionId::new()))
    }

    /// A new folder for a file from the web.
    fn web_folder(&self, project_id: ProjectId) -> PathBuf {
        self.storage
            .project_root(project_id)
            .join("tmp")
            .join(format!("web-{}", DatasetVersionId::new()))
    }

    async fn check_project(&self, project_id: ProjectId) -> Result<(), DomainError> {
        match self.projects.get(project_id).await? {
            Some(_) => Ok(()),
            None => Err(DomainError::new(
                ErrorCode::ProjectNotFound,
                "The project does not exist.",
            )),
        }
    }

    /// Converts a file to Parquet in the project folder and registers it with its source.
    async fn save(
        &self,
        source: DataSource,
        name: &str,
        path: &Path,
        options: &ReadOptions,
        job: &JobContext,
    ) -> Result<Dataset, DomainError>
    where
        S: Clone + 'static,
    {
        let dataset_id = DatasetId::new();
        let dataset_dir = self
            .storage
            .project_root(source.project_id)
            .join("datasets")
            .join(dataset_id.to_string());
        let result = self
            .import_into(source, dataset_id, name, (path, options), &dataset_dir, job)
            .await;
        if result.is_err() {
            // Ignore a failed cleanup: the import error is the error to report.
            let _ = self.storage.delete_directory(&dataset_dir);
        }
        result
    }

    async fn import_into(
        &self,
        mut source: DataSource,
        dataset_id: DatasetId,
        name: &str,
        (path, options): (&Path, &ReadOptions),
        dataset_dir: &Path,
        job: &JobContext,
    ) -> Result<Dataset, DomainError>
    where
        S: Clone + 'static,
    {
        job.report(0.05, "Reading the source file");
        source.content_hash = Some(self.hash(path).await?);
        job.check_cancelled()?;

        job.report(0.1, "Converting to Parquet");
        let target = dataset_dir.join("v1.parquet");
        // shortcut: the conversion cannot stop halfway. A cancel takes effect after it.
        let summary = self.reader.to_parquet(path, options, &target).await?;
        job.check_cancelled()?;

        job.report(0.8, "Checking the result");
        let version = DatasetVersion {
            id: DatasetVersionId::new(),
            dataset_id,
            version_number: 1,
            content_hash: self.hash(&target).await?,
            storage_uri: format!("datasets/{dataset_id}/v1.parquet"),
            row_count: Some(summary.row_count),
            parent_version_id: None,
            steps: Vec::new(),
            opaque: false,
            created_at: source.imported_at,
        };
        let dataset = Dataset {
            id: dataset_id,
            project_id: source.project_id,
            source_id: source.id,
            name: free_name(&self.datasets.list(source.project_id).await?, name),
            row_count: Some(summary.row_count),
            column_count: u32::try_from(summary.columns.len()).unwrap_or(u32::MAX),
            schema_hash: summary.schema_hash.clone(),
            current_version_id: Some(version.id),
            created_at: source.imported_at,
        };
        job.check_cancelled()?;

        job.report(0.9, "Saving the dataset");
        self.datasets
            .register(&source, &dataset, &version, &summary.columns)
            .await?;
        Ok(dataset)
    }

    /// Reads the source file of a dataset again, with its import options, into `target`.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` if the source has no file or no options, `IMPORT_FAILED`, or a
    /// storage error code.
    pub async fn read_again(&self, source: &DataSource, target: &Path) -> Result<(), DomainError> {
        let (Some(path), Some(options)) = (&source.original_path, &source.read_options) else {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "Datara does not know how to read this source again. Import the file again.",
            ));
        };
        if source.source_type == SourceType::Web {
            let folder = self.web_folder(source.project_id);
            let result = async {
                let file = self.reader.download(path, &folder).await?;
                self.reader.to_parquet(&file, options, target).await
            }
            .await;
            let _ = self.storage.delete_directory(&folder);
            return result.map(|_| ());
        }
        let path = Path::new(path);
        if !path.is_file() {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                format!("The source file {} is not there.", path.display()),
            ));
        }
        self.reader
            .to_parquet(path, options, target)
            .await
            .map(|_| ())
    }

    /// Calculates a file hash on a blocking thread.
    async fn hash(&self, path: &Path) -> Result<String, DomainError>
    where
        S: Clone + 'static,
    {
        crate::hash(&self.storage, path).await
    }

    async fn read_options(
        &self,
        path: &Path,
        source_type: SourceType,
        input: &ImportInput,
    ) -> Result<ReadOptions, DomainError> {
        if let Some(area) = &input.area {
            check_area(area)?;
        }
        match source_type {
            SourceType::LocalCsv | SourceType::LocalTsv => {
                let mut options = csv_options(input, source_type)?;
                if input.delimiter.as_deref().is_none_or(str::is_empty)
                    && let Some(delimiter) = self.reader.detect_delimiter(path).await?
                {
                    options.delimiter = delimiter;
                }
                Ok(ReadOptions::Csv(options))
            }
            SourceType::LocalXlsx | SourceType::LocalXls => Ok(ReadOptions::Excel(ExcelOptions {
                sheet: self.sheet(path, input).await?,
                has_header: input.has_header,
                area: input.area,
            })),
            SourceType::LocalParquet => Ok(ReadOptions::Parquet),
            SourceType::LocalSqlite => Ok(ReadOptions::Sqlite {
                table: self.sheet(path, input).await?,
            }),
            SourceType::LocalJson => Ok(ReadOptions::Json {
                list: self.sheet(path, input).await?,
            }),
            SourceType::Plugin => Ok(ReadOptions::Plugin {
                id: self.plugin(path).await?.ok_or_else(unknown_format)?,
            }),
            SourceType::Derived | SourceType::Database | SourceType::Web => Err(unknown_format()),
        }
    }

    /// The selected sheet or table, or the first one of the file.
    async fn sheet(&self, path: &Path, input: &ImportInput) -> Result<String, DomainError> {
        if let Some(sheet) = &input.sheet_name {
            return Ok(sheet.clone());
        }
        let sheets = self.reader.sheet_names(path).await?;
        sheets.into_iter().next().ok_or_else(|| {
            DomainError::new(
                ErrorCode::ImportFailed,
                "The file has no sheets and no tables.",
            )
        })
    }

    /// The type of a file from its extension. An installed plugin can add an extension, and it goes
    /// before the types of [`open_type`].
    async fn source_type(&self, path: &Path) -> Result<SourceType, DomainError> {
        if let Some(source_type) = built_in_type(path) {
            return Ok(source_type);
        }
        match self.plugin(path).await? {
            Some(_) => Ok(SourceType::Plugin),
            None => open_type(path).ok_or_else(unknown_format),
        }
    }

    async fn plugin(&self, path: &Path) -> Result<Option<String>, DomainError> {
        self.reader.plugin_for(&extension(path)).await
    }
}

/// The lowercase extension of a file, without the dot.
fn extension(path: &Path) -> String {
    path.extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default()
}

fn unknown_format() -> DomainError {
    DomainError::new(
        ErrorCode::InvalidFileFormat,
        "Select a CSV, TSV, TXT, XLSX, XLS, JSON, Parquet or SQLite file, or install a plugin for this file type.",
    )
}

/// The type of a file that Datara reads without a plugin.
fn built_in_type(path: &Path) -> Option<SourceType> {
    match extension(path).as_str() {
        "csv" => Some(SourceType::LocalCsv),
        "tsv" => Some(SourceType::LocalTsv),
        "xlsx" => Some(SourceType::LocalXlsx),
        "xls" => Some(SourceType::LocalXls),
        "parquet" => Some(SourceType::LocalParquet),
        "sqlite" | "sqlite3" | "db" => Some(SourceType::LocalSqlite),
        _ => None,
    }
}

/// The type of a file that Datara reads when no plugin reads its extension.
fn open_type(path: &Path) -> Option<SourceType> {
    match extension(path).as_str() {
        "txt" | "data" | "dat" | "test" => Some(SourceType::LocalCsv),
        "json" | "jsonl" | "ndjson" | "geojson" => Some(SourceType::LocalJson),
        _ => None,
    }
}

fn csv_options(input: &ImportInput, source_type: SourceType) -> Result<CsvOptions, DomainError> {
    let delimiter = match input.delimiter.as_deref() {
        None | Some("") if source_type == SourceType::LocalTsv => b'\t',
        None | Some("") => b',',
        Some(text) => match text.as_bytes() {
            [byte] if byte.is_ascii() && !matches!(byte, b'"' | b'\r' | b'\n') => *byte,
            _ => {
                return Err(DomainError::new(
                    ErrorCode::ValidationFailed,
                    "The delimiter must be one character, for example a comma or a semicolon.",
                ));
            }
        },
    };
    Ok(CsvOptions {
        delimiter,
        has_header: input.has_header,
        decimal_comma: input.decimal_comma,
        null_values: input
            .null_values
            .iter()
            .filter(|v| !v.is_empty())
            .cloned()
            .collect(),
        area: input.area,
    })
}

/// The maximum number of rows with column names.
const MAX_HEADER_ROWS: u32 = 5;

fn check_area(area: &Area) -> Result<(), DomainError> {
    let ordered = |first: u32, last: Option<u32>| first > 0 && last.is_none_or(|l| l >= first);
    if ordered(area.first_row, area.last_row)
        && ordered(area.first_column, area.last_column)
        && area.header_rows <= MAX_HEADER_ROWS
    {
        return Ok(());
    }
    Err(DomainError::new(
        ErrorCode::ValidationFailed,
        format!(
            "Select rows and columns that start at 1 and end after they start, with a maximum of {MAX_HEADER_ROWS} rows of names."
        ),
    ))
}

/// The file name without its extension, at most 100 characters.
fn dataset_name(path: &Path) -> String {
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().trim().to_owned())
        .unwrap_or_default();
    // A formula writes the name as `'Name'[Column]`.
    let name: String = stem
        .replace(['[', ']', '\'', '"'], " ")
        .chars()
        .take(100)
        .collect();
    if name.trim().is_empty() {
        "dataset".to_owned()
    } else {
        name
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(delimiter: Option<&str>) -> ImportInput {
        ImportInput {
            delimiter: delimiter.map(str::to_owned),
            has_header: true,
            null_values: vec![String::new(), "NA".into()],
            ..ImportInput::default()
        }
    }

    #[test]
    fn source_type_comes_from_the_extension() {
        for (name, expected) in [
            ("a/Sales.CSV", Some(SourceType::LocalCsv)),
            ("a.tsv", Some(SourceType::LocalTsv)),
            ("a.XLSX", Some(SourceType::LocalXlsx)),
            ("a.xls", Some(SourceType::LocalXls)),
            ("a.parquet", Some(SourceType::LocalParquet)),
            ("a.db", Some(SourceType::LocalSqlite)),
            ("a.txt", None),
            ("a", None),
        ] {
            assert_eq!(built_in_type(Path::new(name)), expected, "{name}");
        }
        assert_eq!(open_type(Path::new("a.TXT")), Some(SourceType::LocalCsv));
        assert_eq!(open_type(Path::new("a.json")), Some(SourceType::LocalJson));
        // Each built-in extension of the domain has a type, so a plugin cannot take it.
        for extension in datara_domain::plugin::BUILT_IN_EXTENSIONS {
            assert!(built_in_type(&Path::new("a").with_extension(extension)).is_some());
        }
    }

    #[test]
    fn default_delimiter_depends_on_the_type() {
        let csv = csv_options(&input(None), SourceType::LocalCsv).unwrap();
        let tsv = csv_options(&input(Some("")), SourceType::LocalTsv).unwrap();
        let semicolon = csv_options(&input(Some(";")), SourceType::LocalCsv).unwrap();
        assert_eq!(
            (csv.delimiter, tsv.delimiter, semicolon.delimiter),
            (b',', b'\t', b';')
        );
    }

    #[test]
    fn invalid_delimiters_are_rejected() {
        for bad in [";;", "\"", "\n", "é"] {
            let err = csv_options(&input(Some(bad)), SourceType::LocalCsv).unwrap_err();
            assert_eq!(err.code(), ErrorCode::ValidationFailed, "{bad:?}");
        }
    }

    #[test]
    fn empty_null_values_are_dropped() {
        let options = csv_options(&input(None), SourceType::LocalCsv).unwrap();
        assert_eq!(options.null_values, vec!["NA".to_owned()]);
    }

    #[test]
    fn dataset_name_is_the_file_stem() {
        assert_eq!(
            dataset_name(Path::new("C:/data/Ventas 2026.csv")),
            "Ventas 2026"
        );
        let long = Path::new("x").join(format!("{}.csv", "a".repeat(150)));
        assert_eq!(dataset_name(&long).chars().count(), 100);
        assert_eq!(dataset_name(Path::new("C:/data/top [1].csv")), "top  1 ");
    }
}
