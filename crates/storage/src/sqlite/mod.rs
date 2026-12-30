//! The SQLite metadata database.
//!
//! The database uses foreign keys, WAL journal mode and versioned migrations
//! from `crates/storage/migrations`.

mod analysis_repository;
mod connection_repository;
mod dataset_repository;
mod flow_repository;
mod job_repository;
mod model_repository;
mod project_repository;
mod visual_repository;

use std::path::{Path, PathBuf};
use std::str::FromStr;

use datara_domain::error::{DomainError, ErrorCode};
use jiff::Timestamp;
use jiff::fmt::temporal::DateTimePrinter;
use sqlx::migrate::Migrator;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};

pub use analysis_repository::SqliteAnalysisRepository;
pub use connection_repository::SqliteConnectionRepository;
pub use dataset_repository::SqliteDatasetRepository;
pub use flow_repository::SqliteFlowRepository;
pub use job_repository::SqliteJobRepository;
pub use model_repository::SqliteModelRepository;
pub use project_repository::SqliteProjectRepository;
pub use sqlx::SqlitePool;
pub use visual_repository::SqliteVisualRepository;

static MIGRATOR: Migrator = sqlx::migrate!("./migrations");

/// The maximum number of open connections to the database file.
const MAX_CONNECTIONS: u32 = 4;

/// Opens (or creates) the database file at `path` and applies all migrations.
///
/// # Errors
///
/// Returns `STORAGE_ERROR` if the folder, the file or a migration fails.
pub async fn open(path: &Path) -> Result<SqlitePool, DomainError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| storage_error(&e))?;
    }
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .foreign_keys(true)
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Normal);
    connect(options, MAX_CONNECTIONS).await
}

/// The number of daily copies that stay.
const MAX_COPIES: usize = 7;

/// Opens the database file like [`open`], and keeps a copy of it for each day of use. If the file
/// is damaged, the last copy takes its place and the damaged file stays next to it.
///
/// Returns the date of the copy that took the place of a damaged file.
///
/// # Errors
///
/// Like [`open`]. A damaged file without a copy is also an error.
pub async fn open_with_copies(path: &Path) -> Result<(SqlitePool, Option<String>), DomainError> {
    let folder = path.with_file_name("copies");
    let (pool, restored) = match open(path).await {
        Ok(pool) => (pool, None),
        Err(error) => {
            let Some(copy) = copies(&folder).pop().filter(|_| is_damaged(&error)) else {
                return Err(error);
            };
            let date = copy
                .file_stem()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_default();
            replace_damaged(path, &copy).map_err(|e| storage_error(&e))?;
            (open(path).await?, Some(date))
        }
    };
    if let Err(error) = copy_of_today(&pool, &folder).await {
        // The application works without the copy. The next start tries again.
        tracing::warn!(
            detail = error.detail(),
            "the metadata database was not copied"
        );
    }
    Ok((pool, restored))
}

/// The copies in date order.
fn copies(folder: &Path) -> Vec<PathBuf> {
    let files = std::fs::read_dir(folder).into_iter().flatten().flatten();
    let mut copies: Vec<PathBuf> = files
        .map(|file| file.path())
        .filter(|path| path.extension().is_some_and(|e| e == "db"))
        .collect();
    copies.sort();
    copies
}

/// SQLite gives 11 for a damaged file and 26 for a file that is not a database.
fn is_damaged(error: &DomainError) -> bool {
    error
        .detail()
        .is_some_and(|d| d.contains("(code: 11)") || d.contains("(code: 26)"))
}

fn replace_damaged(path: &Path, copy: &Path) -> std::io::Result<()> {
    let time = Timestamp::now().as_second();
    for end in ["", "-wal", "-shm"] {
        let with_end = |path: &Path| PathBuf::from(format!("{}{end}", path.display()));
        let file = with_end(path);
        if file.exists() {
            let kept = path.with_file_name(format!("damaged-{time}.db"));
            std::fs::rename(&file, with_end(&kept))?;
        }
    }
    std::fs::copy(copy, path).map(|_| ())
}

async fn copy_of_today(pool: &SqlitePool, folder: &Path) -> Result<(), DomainError> {
    let target = folder.join(format!("{}.db", jiff::ZonedDateTime::now().date()));
    if target.exists() {
        return Ok(());
    }
    std::fs::create_dir_all(folder).map_err(|e| storage_error(&e))?;
    // A copy of a damaged file must not take the place of a good copy.
    let state: String = sqlx::query_scalar("PRAGMA quick_check(1)")
        .fetch_one(pool)
        .await
        .map_err(|e| storage_error(&e))?;
    if state != "ok" {
        return Err(storage_error(&state));
    }
    let temporary = target.with_extension("tmp");
    let _ = std::fs::remove_file(&temporary);
    sqlx::query("VACUUM INTO ?")
        .bind(temporary.display().to_string())
        .execute(pool)
        .await
        .map_err(|e| storage_error(&e))?;
    std::fs::rename(&temporary, &target).map_err(|e| storage_error(&e))?;
    let mut copies = copies(folder);
    let extra = copies.len().saturating_sub(MAX_COPIES);
    for old in copies.drain(..extra) {
        let _ = std::fs::remove_file(old);
    }
    Ok(())
}

/// Opens an empty in-memory database with all migrations. Use it in tests.
///
/// # Errors
///
/// Returns `STORAGE_ERROR` if a migration fails.
pub async fn open_in_memory() -> Result<SqlitePool, DomainError> {
    let options = SqliteConnectOptions::from_str("sqlite::memory:")
        .map_err(|e| storage_error(&e))?
        .foreign_keys(true);
    // Each in-memory connection has its own database. Use one connection.
    connect(options, 1).await
}

async fn connect(
    options: SqliteConnectOptions,
    max_connections: u32,
) -> Result<SqlitePool, DomainError> {
    let pool = SqlitePoolOptions::new()
        .max_connections(max_connections)
        .connect_with(options)
        .await
        .map_err(|e| storage_error(&e))?;
    MIGRATOR.run(&pool).await.map_err(|e| storage_error(&e))?;
    Ok(pool)
}

/// Converts a technical storage error into a user-safe `STORAGE_ERROR`.
pub(crate) fn storage_error(err: &dyn std::fmt::Display) -> DomainError {
    DomainError::new(
        ErrorCode::StorageError,
        "The application data could not be read or saved.",
    )
    .with_detail(err.to_string())
}

/// Formats a timestamp in UTC with 6 fraction digits, so that text order is time order.
pub(crate) fn format_timestamp(value: Timestamp) -> String {
    DateTimePrinter::new()
        .precision(Some(6))
        .timestamp_to_string(&value)
}

fn parse_timestamp(value: &str) -> Result<Timestamp, DomainError> {
    value.parse().map_err(|e| storage_error(&e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timestamps_have_a_fixed_width_and_round_trip() {
        let value: Timestamp = "2026-12-18T10:00:00Z".parse().unwrap();
        let text = format_timestamp(value);
        assert_eq!(text, "2026-12-18T10:00:00.000000Z");
        assert_eq!(parse_timestamp(&text).unwrap(), value);
    }

    #[tokio::test]
    async fn a_damaged_database_opens_from_its_last_copy() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("app").join("metadata.db");
        let add = |pool: SqlitePool, name: &'static str| async move {
            let sql = "INSERT INTO projects VALUES (?1, ?1, NULL, 'x', 'x', 0)";
            sqlx::query(sql).bind(name).execute(&pool).await.unwrap();
            pool.close().await;
        };
        let (pool, restored) = open_with_copies(&path).await.unwrap();
        assert_eq!(restored, None);
        add(pool, "a").await;
        // Tomorrow, the copy of today has the first project.
        let folder = path.with_file_name("copies");
        std::fs::remove_file(&copies(&folder)[0]).unwrap();
        for day in 10..=17 {
            std::fs::write(folder.join(format!("2020-01-{day}.db")), "old").unwrap();
        }
        let (pool, _) = open_with_copies(&path).await.unwrap();
        assert_eq!(copies(&folder).len(), MAX_COPIES);
        add(pool, "b").await;

        std::fs::write(
            &path,
            "this is not a database, it is a text of a broken disk",
        )
        .unwrap();
        let (pool, restored) = open_with_copies(&path).await.unwrap();
        assert!(restored.unwrap().starts_with("20"));
        let names: Vec<String> = sqlx::query_scalar("SELECT name FROM projects")
            .fetch_all(&pool)
            .await
            .unwrap();
        assert_eq!(names, ["a"]);
        pool.close().await;
        let app = std::fs::read_dir(dir.path().join("app")).unwrap().flatten();
        let damaged = app.filter(|f| f.file_name().to_string_lossy().starts_with("damaged-"));
        assert_eq!(damaged.count(), 1);

        // Without a copy, Datara does not make an empty database.
        std::fs::remove_dir_all(&folder).unwrap();
        std::fs::write(
            &path,
            "this is not a database, it is a text of a broken disk",
        )
        .unwrap();
        assert!(open_with_copies(&path).await.is_err());
        assert!(
            std::fs::read_to_string(&path)
                .unwrap()
                .starts_with("this is not")
        );
    }

    /// Migration 0019 makes the table of the documents again, so it must keep the old rows.
    #[tokio::test]
    async fn an_older_database_keeps_its_documents() {
        let options = SqliteConnectOptions::from_str("sqlite::memory:")
            .unwrap()
            .foreign_keys(true);
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(options)
            .await
            .unwrap();
        MIGRATOR.run_to(18, &pool).await.unwrap();
        sqlx::raw_sql(
            "INSERT INTO projects VALUES ('p', 'p', NULL, 'x', 'x', 0);
             INSERT INTO project_documents VALUES ('p', 'report', '{}', 'x'),
             ('p', 'experiments', '[1]', 'y');",
        )
        .execute(&pool)
        .await
        .unwrap();

        MIGRATOR.run(&pool).await.unwrap();

        let rows = "SELECT group_concat(kind || body || updated_at, ' ') FROM \
             (SELECT * FROM project_documents ORDER BY kind)";
        let kept: String = sqlx::query_scalar(rows).fetch_one(&pool).await.unwrap();
        assert_eq!(kept, "experiments[1]y report{}x");
        sqlx::raw_sql(
            "INSERT INTO project_documents VALUES ('p', 'lab', '{}', 'z'); DELETE FROM projects;",
        )
        .execute(&pool)
        .await
        .unwrap();
        let left: i64 = sqlx::query_scalar("SELECT count(*) FROM project_documents")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(left, 0);
    }

    #[tokio::test]
    async fn file_database_uses_wal_and_keeps_migrations() {
        let dir = std::env::temp_dir().join(format!("datara-db-test-{}", std::process::id()));
        let path = dir.join("app").join("metadata.db");

        let pool = open(&path).await.unwrap();
        let mode: String = sqlx::query_scalar("PRAGMA journal_mode")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(mode, "wal");
        let fk: i64 = sqlx::query_scalar("PRAGMA foreign_keys")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(fk, 1);
        pool.close().await;

        // A second open applies no migration twice.
        let pool = open(&path).await.unwrap();
        pool.close().await;
        let _ = std::fs::remove_dir_all(&dir);
    }
}
