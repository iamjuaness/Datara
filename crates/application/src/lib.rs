//! Use cases and orchestration of the Datara application.

pub mod ai;
pub mod connections;
pub mod datasets;
pub mod flow;
pub mod imports;
pub mod jobs;
pub mod kaggle;
pub mod models;
pub mod notebook;
pub mod projects;
pub mod refresh;
pub mod statistics;
pub mod visuals;

use std::path::Path;

use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::storage::StorageProvider;
use jiff::Timestamp;

/// Calculates the hash of a file on the blocking thread pool.
async fn hash<S: StorageProvider + Clone + 'static>(
    storage: &S,
    path: &Path,
) -> Result<String, DomainError> {
    let storage = storage.clone();
    let path = path.to_owned();
    tokio::task::spawn_blocking(move || storage.calculate_hash(&path))
        .await
        .map_err(|e| {
            DomainError::new(
                ErrorCode::InternalError,
                "The file hash could not be calculated.",
            )
            .with_detail(e.to_string())
        })?
}

/// The current time in microseconds, the precision that storage keeps.
/// A value that a command returns is then equal to the value that a later read returns.
fn now() -> Timestamp {
    let now = Timestamp::now();
    Timestamp::from_microsecond(now.as_microsecond()).unwrap_or(now)
}
