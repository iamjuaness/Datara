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

use std::path::Path;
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
fn storage_error(err: &dyn std::fmt::Display) -> DomainError {
    DomainError::new(
        ErrorCode::StorageError,
        "The application data could not be read or saved.",
    )
    .with_detail(err.to_string())
}

/// Formats a timestamp in UTC with 6 fraction digits, so that text order is time order.
fn format_timestamp(value: Timestamp) -> String {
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
