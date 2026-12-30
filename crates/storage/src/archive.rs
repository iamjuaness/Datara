//! A complete project in one file: a zip with the rows of the project and its Parquet files.
//!
//! The file can come from another person, so nothing in it is trusted. Datara writes only the files
//! that a version names, checks their hashes, and gives a new id to each row. A trained model is not
//! in the file, because a saved model can run code when it opens.

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::{Component, Path, PathBuf};

use datara_domain::dataset::DatasetRepository;
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::project::{MAX_NAME_CHARS, Project, ProjectRepository};
use datara_domain::storage::StorageProvider;
use datara_shared::ids::ProjectId;
use datara_shared::redact::redact_home;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sqlx::{AssertSqlSafe, SqlitePool};
use uuid::Uuid;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::local::LocalStorageProvider;
use crate::sqlite::{
    SqliteDatasetRepository, SqliteProjectRepository, format_timestamp, storage_error,
};

/// The extension of a project file.
pub const EXTENSION: &str = "dtr";

/// The entry with the rows.
const ROWS: &str = "project.json";

/// The version of the form of the file. Change it only when an older Datara cannot read a new file.
const FORMAT: u32 = 1;

/// The most bytes of the entry with the rows.
const MAX_ROWS_BYTES: u64 = 1024 * 1024 * 1024;

const OF_PROJECT: &str = "project_id = ?1";
const OF_DATASET: &str = "dataset_id IN (SELECT id FROM datasets WHERE project_id = ?1)";
const OF_VERSION: &str = "dataset_version_id IN (SELECT v.id FROM dataset_versions v \
     JOIN datasets d ON d.id = v.dataset_id WHERE d.project_id = ?1)";

/// The tables of a project and their rows, in the order of their foreign keys. The jobs and the
/// schedule belong to the computer, not to the project.
const TABLES: [(&str, &str); 14] = [
    ("projects", "id = ?1"),
    ("data_sources", OF_PROJECT),
    ("datasets", OF_PROJECT),
    ("dataset_versions", OF_DATASET),
    ("dataset_columns", OF_VERSION),
    ("dataset_profiles", OF_VERSION),
    ("quality_rules", OF_DATASET),
    ("dataset_catalogs", OF_DATASET),
    ("charts", OF_PROJECT),
    ("dashboards", OF_PROJECT),
    ("analyses", OF_PROJECT),
    ("models", OF_PROJECT),
    ("project_documents", OF_PROJECT),
    ("refresh_runs", OF_PROJECT),
];

/// The columns that hold an id of a row.
const ID_COLUMNS: [&str; 8] = [
    "id",
    "project_id",
    "source_id",
    "dataset_id",
    "dataset_version_id",
    "version_id",
    "parent_version_id",
    "current_version_id",
];

type Row = Map<String, Value>;

#[derive(Serialize, Deserialize)]
struct Contents {
    format: u32,
    /// The last migration of the database that wrote the file.
    schema: i64,
    /// The version of Datara, for a person who examines the file.
    version: String,
    tables: HashMap<String, Vec<Row>>,
}

/// Saves projects to files and opens them.
#[derive(Debug, Clone)]
pub struct ProjectArchive {
    pool: SqlitePool,
    storage: LocalStorageProvider,
    home: Option<PathBuf>,
}

impl ProjectArchive {
    #[must_use]
    pub fn new(pool: SqlitePool, storage: LocalStorageProvider) -> Self {
        Self {
            pool,
            storage,
            home: std::env::home_dir(),
        }
    }

    /// Writes a project to the file `target`. An old file stays complete until the new file is ready.
    ///
    /// # Errors
    ///
    /// `PROJECT_NOT_FOUND`, `VALIDATION_FAILED` for a path without the extension, or a storage error
    /// code.
    pub async fn save(&self, id: ProjectId, target: &Path) -> Result<(), DomainError> {
        let has_parent = target.components().any(|c| c == Component::ParentDir);
        if has_parent || !target.is_absolute() || !is_project_file(target) {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "Select a full path that ends with .dtr.",
            ));
        }
        let contents = self.contents(id).await?;
        let root = self.storage.project_root(id);
        let target = target.to_path_buf();
        run_blocking(move || {
            let temporary = target.with_extension(format!("{}.tmp", Uuid::now_v7()));
            let result = write(&contents, &root, &temporary).and_then(|()| {
                fs::rename(&temporary, &target).map_err(|e| file_error(&target, &e))
            });
            if result.is_err() {
                // The write error is the error to report.
                let _ = fs::remove_file(&temporary);
            }
            result
        })
        .await
    }

    /// Writes each project to its own file in `folder`. The name of a file has the date, and a file
    /// that is there does not change. Returns the paths.
    ///
    /// # Errors
    ///
    /// Like [`Self::save`]. The files of the projects before the error stay.
    pub async fn save_all(&self, folder: &Path) -> Result<Vec<PathBuf>, DomainError> {
        let date = jiff::ZonedDateTime::now().date();
        let mut saved = Vec::new();
        for project in SqliteProjectRepository::new(self.pool.clone())
            .list()
            .await?
        {
            let name = file_name(project.name.as_str());
            let path = (1..)
                .map(|n| match n {
                    1 => folder.join(format!("{name} {date}.{EXTENSION}")),
                    n => folder.join(format!("{name} {date} ({n}).{EXTENSION}")),
                })
                .find(|path| !path.exists())
                .unwrap_or_default();
            self.save(project.id, &path).await?;
            saved.push(path);
        }
        Ok(saved)
    }

    /// Makes a new project from a file. If a step fails, nothing of the project stays.
    ///
    /// # Errors
    ///
    /// `INVALID_FILE_FORMAT` for a file that is damaged or is not a project, `VALIDATION_FAILED` for
    /// a file of a newer Datara, or a storage error code.
    pub async fn open(&self, source: &Path) -> Result<Project, DomainError> {
        if !is_project_file(source) {
            return Err(DomainError::new(
                ErrorCode::InvalidFileFormat,
                "Select a project file. Its name ends with .dtr.",
            ));
        }
        let schema = self.schema().await?;
        let id = ProjectId::new();
        let result = async {
            let (source, root, home) = (
                source.to_path_buf(),
                self.storage.create_project_directory(id)?,
                self.home.clone(),
            );
            let mut tables =
                run_blocking(move || read(&source, id, schema, &root, home.as_deref())).await?;
            self.set_name_and_dates(&mut tables).await?;
            self.insert(&tables).await?;
            self.check(id).await
        }
        .await;
        if result.is_err() {
            // The first error is the error to report. The project can be there or not.
            let _ = SqliteProjectRepository::new(self.pool.clone())
                .delete(id)
                .await;
            let _ = self.storage.delete_project_directory(id);
        }
        result
    }

    async fn schema(&self) -> Result<i64, DomainError> {
        sqlx::query_scalar("SELECT max(version) FROM _sqlx_migrations")
            .fetch_one(&self.pool)
            .await
            .map_err(|e| storage_error(&e))
    }

    async fn columns(&self, table: &str) -> Result<Vec<String>, DomainError> {
        sqlx::query_scalar("SELECT name FROM pragma_table_info(?) ORDER BY cid")
            .bind(table)
            .fetch_all(&self.pool)
            .await
            .map_err(|e| storage_error(&e))
    }

    async fn contents(&self, id: ProjectId) -> Result<Contents, DomainError> {
        let mut columns = Vec::new();
        for (table, _) in TABLES {
            columns.push(self.columns(table).await?);
        }
        let schema = self.schema().await?;
        let mut tables = HashMap::new();
        // One transaction reads one state of the project, also while a job writes.
        let mut tx = self.pool.begin().await.map_err(|e| storage_error(&e))?;
        for ((table, condition), columns) in TABLES.into_iter().zip(columns) {
            let fields: Vec<String> = columns
                .iter()
                // The number of a run belongs to the database.
                .filter(|c| table != "refresh_runs" || *c != "id")
                .map(|c| format!("'{c}', \"{c}\""))
                .collect();
            // The names come from the schema of Datara.
            let sql = format!(
                "SELECT json_object({}) FROM {table} WHERE {condition}",
                fields.join(", ")
            );
            let rows: Vec<String> = sqlx::query_scalar(AssertSqlSafe(sql))
                .bind(id.to_string())
                .fetch_all(&mut *tx)
                .await
                .map_err(|e| storage_error(&e))?;
            let mut rows = rows
                .iter()
                .map(|row| serde_json::from_str(row).map_err(|e| storage_error(&e)))
                .collect::<Result<Vec<Row>, _>>()?;
            for row in &mut rows {
                for column in ["original_path", "message"] {
                    // The path of the user folder has the name of the user.
                    if let Some(Value::String(text)) = row.get_mut(column) {
                        *text = redact_home(text, self.home.as_deref());
                    }
                }
            }
            tables.insert(table.to_owned(), rows);
        }
        if tables.get("projects").is_none_or(Vec::is_empty) {
            return Err(DomainError::new(
                ErrorCode::ProjectNotFound,
                "The project does not exist.",
            ));
        }
        Ok(Contents {
            format: FORMAT,
            schema,
            version: env!("CARGO_PKG_VERSION").to_owned(),
            tables,
        })
    }

    /// The new project is the first of the list, and its name is different from the others.
    async fn set_name_and_dates(
        &self,
        tables: &mut HashMap<String, Vec<Row>>,
    ) -> Result<(), DomainError> {
        let project = tables
            .get_mut("projects")
            .and_then(|rows| rows.first_mut())
            .ok_or_else(damaged)?;
        let names: Vec<String> = sqlx::query_scalar("SELECT name FROM projects")
            .fetch_all(&self.pool)
            .await
            .map_err(|e| storage_error(&e))?;
        if let Some(Value::String(name)) = project.get_mut("name") {
            let base: String = name.chars().take(MAX_NAME_CHARS - 6).collect();
            let mut number = 2;
            while names.contains(name) {
                *name = format!("{base} ({number})");
                number += 1;
            }
        }
        let now = Value::String(format_timestamp(jiff::Timestamp::now()));
        project.insert("created_at".to_owned(), now.clone());
        project.insert("updated_at".to_owned(), now);
        Ok(())
    }

    async fn insert(&self, tables: &HashMap<String, Vec<Row>>) -> Result<(), DomainError> {
        let mut known = Vec::new();
        for (table, _) in TABLES {
            known.push(self.columns(table).await?);
        }
        let mut tx = self.pool.begin().await.map_err(|e| storage_error(&e))?;
        // A version can come before its parent.
        sqlx::query("PRAGMA defer_foreign_keys = ON")
            .execute(&mut *tx)
            .await
            .map_err(|e| storage_error(&e))?;
        for ((table, _), known) in TABLES.into_iter().zip(known) {
            for row in tables.get(table).into_iter().flatten() {
                // An older file does not have the new columns. They get their default values.
                let columns: Vec<&String> = known.iter().filter(|c| row.contains_key(*c)).collect();
                let names: Vec<String> = columns.iter().map(|c| format!("\"{c}\"")).collect();
                let values: Vec<String> = columns
                    .iter()
                    .map(|c| format!("json_extract(?1, '$.{c}')"))
                    .collect();
                // The names come from the schema of Datara, not from the file.
                let sql = format!(
                    "INSERT INTO {table} ({}) VALUES ({})",
                    names.join(", "),
                    values.join(", ")
                );
                let row = serde_json::to_string(row).map_err(|e| storage_error(&e))?;
                sqlx::query(AssertSqlSafe(sql))
                    .bind(row)
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| damaged().with_detail(format!("{table}: {e}")))?;
            }
        }
        tx.commit()
            .await
            .map_err(|e| damaged().with_detail(e.to_string()))
    }

    /// Reads the new project like the application does, so a bad value does not stop it later.
    async fn check(&self, id: ProjectId) -> Result<Project, DomainError> {
        let read = async {
            let project = SqliteProjectRepository::new(self.pool.clone())
                .get(id)
                .await?;
            let datasets = SqliteDatasetRepository::new(self.pool.clone());
            for dataset in datasets.list(id).await? {
                datasets.get(dataset.id).await?;
                datasets.versions(dataset.id).await?;
                datasets.rules(dataset.id).await?;
                datasets.catalog(dataset.id).await?;
            }
            Ok::<_, DomainError>(project)
        };
        let detail = |e: DomainError| {
            let detail = e.detail().unwrap_or(e.message()).to_owned();
            damaged().with_detail(detail)
        };
        read.await.map_err(detail)?.ok_or_else(damaged)
    }
}

fn is_project_file(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case(EXTENSION))
}

fn write(contents: &Contents, root: &Path, target: &Path) -> Result<(), DomainError> {
    let failed = |e: &dyn std::fmt::Display| {
        DomainError::new(
            ErrorCode::StorageError,
            "The project file could not be saved.",
        )
        .with_detail(e.to_string())
    };
    let file = File::create(target).map_err(|e| file_error(target, &e))?;
    let mut zip = ZipWriter::new(BufWriter::new(file));
    let options = SimpleFileOptions::default().large_file(true);
    zip.start_file(
        ROWS,
        options.compression_method(CompressionMethod::Deflated),
    )
    .map_err(|e| failed(&e))?;
    serde_json::to_writer(&mut zip, contents).map_err(|e| failed(&e))?;
    for version in contents
        .tables
        .get("dataset_versions")
        .into_iter()
        .flatten()
    {
        let name = text(version, "storage_uri").ok_or_else(|| failed(&"a version has no file"))?;
        let path = root.join(name);
        let mut file = File::open(&path).map_err(|e| file_error(&path, &e))?;
        // Parquet is compressed.
        zip.start_file(name, options.compression_method(CompressionMethod::Stored))
            .map_err(|e| failed(&e))?;
        io::copy(&mut file, &mut zip).map_err(|e| failed(&e))?;
    }
    let mut file = zip.finish().map_err(|e| failed(&e))?;
    file.flush()
        .and_then(|()| file.get_ref().sync_all())
        .map_err(|e| failed(&e))
}

/// Reads the rows of a file and writes its Parquet files to `root`. All the ids are new.
fn read(
    source: &Path,
    project: ProjectId,
    schema: i64,
    root: &Path,
    home: Option<&Path>,
) -> Result<HashMap<String, Vec<Row>>, DomainError> {
    let bad = |e: &dyn std::fmt::Display| damaged().with_detail(e.to_string());
    let file = File::open(source).map_err(|e| file_error(source, &e))?;
    let mut zip = ZipArchive::new(BufReader::new(file)).map_err(|e| bad(&e))?;
    let entry = zip.by_name(ROWS).map_err(|e| bad(&e))?;
    let contents: Contents =
        serde_json::from_reader(BufReader::new(entry.take(MAX_ROWS_BYTES))).map_err(|e| bad(&e))?;
    if contents.format > FORMAT || contents.schema > schema {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            "A newer version of Datara made this file. Install that version to open it.",
        ));
    }
    let mut tables = contents.tables;
    let old_project = match tables.get("projects").map(Vec::as_slice) {
        Some([row]) => uuid(row, "id")?.ok_or_else(damaged)?,
        _ => return Err(damaged()),
    };

    // New ids for all the rows. Then a file can open two times, and it cannot name a row of
    // another project.
    let mut ids = HashMap::from([(old_project, project.to_string())]);
    for row in tables.values().flatten() {
        for column in ID_COLUMNS {
            if let Some(id) = uuid(row, column)? {
                ids.entry(id).or_insert_with(|| Uuid::now_v7().to_string());
            }
        }
    }
    let files: Vec<String> = tables
        .get("dataset_versions")
        .into_iter()
        .flatten()
        .map(|row| version_file(row).ok_or_else(damaged))
        .collect::<Result<_, _>>()?;
    for value in tables.values_mut().flatten().flat_map(Map::values_mut) {
        if let Value::String(text) = value {
            *text = with_new_ids(text, &ids);
        }
    }
    for row in tables.get_mut("data_sources").into_iter().flatten() {
        if let (Some(Value::String(path)), Some(home)) = (row.get_mut("original_path"), home)
            && let Some(rest) = path
                .strip_prefix(['~'])
                .filter(|r| r.starts_with(['\\', '/']))
        {
            *path = format!("{}{rest}", home.display());
        }
    }

    let versions = tables.get("dataset_versions").into_iter().flatten();
    for (name, version) in files.iter().zip(versions) {
        let mut entry = zip.by_name(name).map_err(|e| bad(&e))?;
        // A small file cannot become a very large one.
        if entry.compression() != CompressionMethod::Stored {
            return Err(damaged());
        }
        let path = root.join(with_new_ids(name, &ids));
        let folder = path.parent().unwrap_or(root);
        fs::create_dir_all(folder).map_err(|e| file_error(folder, &e))?;
        let mut file = File::create(&path).map_err(|e| file_error(&path, &e))?;
        io::copy(&mut entry, &mut file).map_err(|e| bad(&e))?;
        drop(file);
        if text(version, "content_hash") != Some(crate::local::hash(&path)?.as_str()) {
            return Err(damaged().with_detail(format!("{name} is not the original file")));
        }
    }
    Ok(tables)
}

fn text<'a>(row: &'a Row, column: &str) -> Option<&'a str> {
    row.get(column).and_then(Value::as_str)
}

fn uuid(row: &Row, column: &str) -> Result<Option<String>, DomainError> {
    match row.get(column) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(id)) if id.len() == 36 && Uuid::parse_str(id).is_ok() => {
            Ok(Some(id.clone()))
        }
        Some(_) => Err(damaged()),
    }
}

/// The file of a version, if it is in the folder of its dataset.
fn version_file(row: &Row) -> Option<String> {
    let name = text(row, "storage_uri")?;
    let file = name
        .strip_prefix("datasets/")?
        .strip_prefix(text(row, "dataset_id")?)?
        .strip_prefix('/')?;
    let stem = file.strip_suffix(".parquet")?;
    let plain = !stem.is_empty() && stem.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    plain.then(|| name.to_owned())
}

/// Replaces each id of `ids` in a text. The documents of a project are JSON texts with ids.
fn with_new_ids(text: &str, ids: &HashMap<String, String>) -> String {
    let mut result = String::with_capacity(text.len());
    let (mut copied, mut at) = (0, 0);
    let bytes = text.as_bytes();
    while at + 36 <= bytes.len() {
        let id = [8, 13, 18, 23]
            .iter()
            .all(|n| bytes[at + n] == b'-')
            .then(|| text.get(at..at + 36))
            .flatten()
            .and_then(|id| ids.get(id));
        if let Some(id) = id {
            result.push_str(&text[copied..at]);
            result.push_str(id);
            at += 36;
            copied = at;
        } else {
            at += 1;
        }
    }
    result.push_str(&text[copied..]);
    result
}

/// A name of a project as the name of a file.
fn file_name(name: &str) -> String {
    let name: String = name
        .chars()
        .map(|c| if r#"\/:*?"<>|"#.contains(c) { '_' } else { c })
        .collect();
    name.trim_matches(['.', ' ']).to_owned()
}

fn damaged() -> DomainError {
    DomainError::new(
        ErrorCode::InvalidFileFormat,
        "The file is not a Datara project, or it is damaged.",
    )
}

fn file_error(path: &Path, err: &io::Error) -> DomainError {
    crate::local::io_error(path, err)
}

async fn run_blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, DomainError> + Send + 'static,
) -> Result<T, DomainError> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|e| storage_error(&e))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sqlite::open_in_memory;

    struct App {
        archive: ProjectArchive,
        folder: tempfile::TempDir,
    }

    async fn app() -> App {
        let folder = tempfile::tempdir().unwrap();
        let storage = LocalStorageProvider::new(folder.path().join("data"));
        let mut archive = ProjectArchive::new(open_in_memory().await.unwrap(), storage);
        archive.home = Some(PathBuf::from("C:\\Users\\ana"));
        App { archive, folder }
    }

    impl App {
        async fn sql(&self, sql: &str) {
            sqlx::raw_sql(AssertSqlSafe(sql.to_owned()))
                .execute(&self.archive.pool)
                .await
                .unwrap();
        }

        async fn text(&self, sql: &str) -> String {
            sqlx::query_scalar(AssertSqlSafe(sql.to_owned()))
                .fetch_one(&self.archive.pool)
                .await
                .unwrap()
        }

        /// A project with one table of two versions, a report and a model.
        async fn project(&self) -> ProjectId {
            let id = ProjectId::new();
            let (source, table) = (Uuid::now_v7(), Uuid::now_v7());
            let (first, second, model) = (Uuid::now_v7(), Uuid::now_v7(), Uuid::now_v7());
            let folder = self.archive.storage.create_project_directory(id).unwrap();
            let folder = folder.join(format!("datasets/{table}"));
            fs::create_dir_all(&folder).unwrap();
            fs::write(folder.join("v1.parquet"), "first").unwrap();
            fs::write(folder.join(format!("{second}.parquet")), "second").unwrap();
            let hash = |name: String| crate::local::hash(&folder.join(name)).unwrap();
            let (hash1, hash2) = (hash("v1.parquet".into()), hash(format!("{second}.parquet")));
            let now = "2026-12-26T10:00:00.000000Z";
            self.sql(&format!(
                "INSERT INTO projects VALUES ('{id}', 'Ventas: ''2024''', NULL, '{now}', '{now}', 1);
                 INSERT INTO data_sources VALUES ('{source}', '{id}', 'local.csv', 'v.csv',
                   'C:\\Users\\ana\\v.csv', NULL, '{now}', NULL);
                 INSERT INTO datasets VALUES ('{table}', '{id}', '{source}', 'v', 7, 1, 'h', '{second}', '{now}');
                 INSERT INTO dataset_versions (id, dataset_id, version_number, content_hash, storage_uri,
                   created_at, parent_version_id, recipe, row_count) VALUES
                   ('{second}', '{table}', 2, '{hash2}', 'datasets/{table}/{second}.parquet', '{now}', '{first}', '[]', 7),
                   ('{first}', '{table}', 1, '{hash1}', 'datasets/{table}/v1.parquet', '{now}', NULL, '[]', 9);
                 INSERT INTO dataset_columns VALUES ('{second}', 0, 'a', 'Int64');
                 INSERT INTO project_documents VALUES ('{id}', 'report', '{{\"field\":\"{table}\",\"ñ\":1.5}}', '{now}');
                 INSERT INTO models VALUES ('{model}', '{id}', '{table}', '{first}', 'm', '{{}}', '[]', '{{}}', '{now}');
                 INSERT INTO refresh_runs (project_id, dataset_id, scheduled, status, attempts, message,
                   changes, started_at, finished_at) VALUES ('{id}', '{table}', 0, 'failed', 1,
                   'The source file C:\\Users\\ana\\v.csv is not there.', '[]', '{now}', '{now}');"

            ))
            .await;
            id
        }

        fn file(&self, name: &str) -> PathBuf {
            self.folder.path().join(name)
        }

        async fn counts(&self) -> (String, usize) {
            let mut counts = Vec::new();
            for (table, _) in TABLES {
                let sql = format!("SELECT CAST(count(*) AS TEXT) FROM {table}");
                counts.push(self.text(&sql).await);
            }
            let projects = self.folder.path().join("data").join("projects");
            (counts.join(" "), fs::read_dir(projects).unwrap().count())
        }
    }

    /// Writes the zip again. `change` gets the rows and the files.
    fn change(file: &Path, change: impl Fn(&mut Value, &mut Vec<(String, Vec<u8>)>)) {
        let mut zip = ZipArchive::new(File::open(file).unwrap()).unwrap();
        let mut rows = Value::Null;
        let mut files = Vec::new();
        for index in 0..zip.len() {
            let mut entry = zip.by_index(index).unwrap();
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes).unwrap();
            let name = entry.name().unwrap().into_owned();
            if name == ROWS {
                rows = serde_json::from_slice(&bytes).unwrap();
            } else {
                files.push((name, bytes));
            }
        }
        change(&mut rows, &mut files);
        let mut zip = ZipWriter::new(File::create(file).unwrap());
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        files.push((ROWS.to_owned(), serde_json::to_vec(&rows).unwrap()));
        for (name, bytes) in files {
            zip.start_file(name, options).unwrap();
            zip.write_all(&bytes).unwrap();
        }
        zip.finish().unwrap();
    }

    #[tokio::test]
    async fn a_project_opens_again_as_a_new_project() {
        let app = app().await;
        let id = app.project().await;
        let file = app.file("ventas.dtr");
        app.archive.save(id, &file).await.unwrap();
        let bytes = fs::read(&file).unwrap();
        assert_eq!(fs::read_dir(app.folder.path()).unwrap().count(), 2);

        let copy = app.archive.open(&file).await.unwrap();
        let other = app.archive.open(&file).await.unwrap();
        assert_ne!(copy.id, id);
        assert_eq!(copy.name.as_str(), "Ventas: '2024' (2)");
        assert_eq!(other.name.as_str(), "Ventas: '2024' (3)");

        let one = |sql: &str| format!("{sql} WHERE project_id = '{}'", copy.id);
        let table = app.text(&one("SELECT id FROM datasets")).await;
        let report = app.text(&one("SELECT body FROM project_documents")).await;
        assert_eq!(report, format!(r#"{{"field":"{table}","ñ":1.5}}"#));
        let version = app
            .text(&one("SELECT current_version_id FROM datasets"))
            .await;
        let path = app.archive.storage.project_root(copy.id);
        let path = path.join(format!("datasets/{table}/{version}.parquet"));
        assert_eq!(fs::read_to_string(path).unwrap(), "second");
        let parent = format!(
            "SELECT p.content_hash FROM dataset_versions v JOIN dataset_versions p \
             ON p.id = v.parent_version_id WHERE v.id = '{version}'"
        );
        assert!(app.text(&parent).await.starts_with("sha256:"));
        assert_eq!(app.text(&one("SELECT dataset_id FROM models")).await, table);

        // The name of the user is not in the file, and the path is complete again after the open.
        let mut rows = String::new();
        let mut zip = ZipArchive::new(io::Cursor::new(bytes)).unwrap();
        zip.by_name(ROWS)
            .unwrap()
            .read_to_string(&mut rows)
            .unwrap();
        assert!(!rows.contains("Users") && rows.contains(r"~\\v.csv"));
        let source = app
            .text(&one("SELECT original_path FROM data_sources"))
            .await;
        assert_eq!(source, r"C:\Users\ana\v.csv");
    }

    #[tokio::test]
    async fn the_lab_goes_with_the_project_and_an_older_file_has_none() {
        let app = app().await;
        let id = app.project().await;
        let table = app.text("SELECT id FROM datasets").await;
        app.sql(&format!(
            "INSERT INTO project_documents VALUES ('{id}', 'lab',
             '{{\"journal\":[{{\"title\":\"Nota\"}}],\"drafts\":{{\"{table}\":[]}}}}', '2026-12-26T10:00:00.000000Z')"
        ))
        .await;
        let file = app.file("lab.dtr");
        app.archive.save(id, &file).await.unwrap();
        let copy = app.archive.open(&file).await.unwrap().id;
        let table = app
            .text(&format!(
                "SELECT id FROM datasets WHERE project_id = '{copy}'"
            ))
            .await;
        let lab = app
            .text(&format!(
                "SELECT body FROM project_documents WHERE project_id = '{copy}' AND kind = 'lab'"
            ))
            .await;
        // The steps belong to the new table.
        assert_eq!(
            lab,
            format!(r#"{{"journal":[{{"title":"Nota"}}],"drafts":{{"{table}":[]}}}}"#)
        );

        change(&file, |rows, _| {
            rows["schema"] = 18.into();
            let documents = rows["tables"]["project_documents"].as_array_mut().unwrap();
            documents.retain(|d| d["kind"] != "lab");
        });
        let old = app.archive.open(&file).await.unwrap().id;
        let kinds =
            format!("SELECT group_concat(kind) FROM project_documents WHERE project_id = '{old}'");
        assert_eq!(app.text(&kinds).await, "report");
    }

    #[tokio::test]
    async fn a_damaged_file_leaves_nothing() {
        let app = app().await;
        let id = app.project().await;
        let before = app.counts().await;
        let good = app.file("good.dtr");
        app.archive.save(id, &good).await.unwrap();
        let version = |rows: &mut Value, uri: &str| {
            rows["tables"]["dataset_versions"][0]["storage_uri"] = uri.into();
        };

        type Change<'a> = &'a dyn Fn(&mut Value, &mut Vec<(String, Vec<u8>)>);
        let changes: [(&str, Change, ErrorCode); 7] = [
            (
                "another content",
                &|_, files| files[0].1 = b"other".to_vec(),
                ErrorCode::InvalidFileFormat,
            ),
            (
                "no table",
                &|_, files| files.clear(),
                ErrorCode::InvalidFileFormat,
            ),
            (
                "a path outside",
                &|rows, files| {
                    files[0].0 = "../../x.parquet".to_owned();
                    version(rows, "../../x.parquet");
                },
                ErrorCode::InvalidFileFormat,
            ),
            (
                "a row of another project",
                &|rows, _| {
                    rows["tables"]["datasets"][0]["project_id"] = Uuid::now_v7().to_string().into();
                },
                ErrorCode::InvalidFileFormat,
            ),
            (
                "an unknown type of source",
                &|rows, _| rows["tables"]["data_sources"][0]["source_type"] = "x".into(),
                ErrorCode::InvalidFileFormat,
            ),
            (
                "an id that is not an id",
                &|rows, _| rows["tables"]["projects"][0]["id"] = "..".into(),
                ErrorCode::InvalidFileFormat,
            ),
            (
                "a newer database",
                &|rows, _| rows["schema"] = 9999.into(),
                ErrorCode::ValidationFailed,
            ),
        ];
        for (name, edit, code) in changes {
            let file = app.file("bad.dtr");
            fs::copy(&good, &file).unwrap();
            change(&file, edit);
            let error = app.archive.open(&file).await.unwrap_err();
            assert_eq!(error.code(), code, "{name}: {error:?}");
            assert_eq!(app.counts().await, before, "{name}");
        }
        let bytes = fs::read(&good).unwrap();
        fs::write(app.file("cut.dtr"), &bytes[..bytes.len() / 2]).unwrap();
        fs::write(app.file("good.zip"), &bytes).unwrap();
        for name in ["cut.dtr", "good.zip"] {
            let error = app.archive.open(&app.file(name)).await.unwrap_err();
            assert_eq!(error.code(), ErrorCode::InvalidFileFormat, "{name}");
        }
        assert_eq!(app.counts().await, before);
        for name in ["project.zip", "../x.dtr"] {
            let error = app.archive.save(id, &app.file(name)).await.unwrap_err();
            assert_eq!(error.code(), ErrorCode::ValidationFailed, "{name}");
        }
    }

    #[tokio::test]
    async fn an_older_file_gets_the_default_values() {
        let app = app().await;
        let id = app.project().await;
        let file = app.file("old.dtr");
        app.archive.save(id, &file).await.unwrap();
        change(&file, |rows, _| {
            rows["schema"] = 10.into();
            for version in rows["tables"]["dataset_versions"].as_array_mut().unwrap() {
                version.as_object_mut().unwrap().remove("opaque");
            }
            rows["tables"]
                .as_object_mut()
                .unwrap()
                .remove("refresh_runs");
        });
        assert!(app.archive.open(&file).await.is_ok());
    }

    #[tokio::test]
    async fn a_copy_of_all_the_projects_makes_a_file_for_each_one() {
        let app = app().await;
        app.project().await;
        app.project().await;
        let folder = app.file("copies");
        fs::create_dir(&folder).unwrap();
        assert_eq!(app.archive.save_all(&folder).await.unwrap().len(), 2);
        // A second copy on the same day keeps the first.
        let saved = app.archive.save_all(&folder).await.unwrap();
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 4);
        let name = saved[1].file_name().unwrap().to_string_lossy();
        assert!(
            name.starts_with("Ventas_ '2024' 20") && name.ends_with(" (4).dtr"),
            "{name}"
        );
    }
}
