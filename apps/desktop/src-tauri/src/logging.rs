//! Structured logging with `tracing`.
//!
//! The file log is JSON lines in the app log folder: timestamp, level, module,
//! fields (for example `trace_id`) and message. Debug builds also log to stderr.
//! Set the `DATARA_LOG` variable to change the filter, for example `DATARA_LOG=debug`.

use std::path::Path;

use tracing_appender::rolling::{RollingFileAppender, Rotation};
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::{EnvFilter, Layer, fmt};

/// The number of daily log files to keep.
const MAX_LOG_FILES: usize = 7;

/// Starts the global logger. If the log folder is not available, logs go only to stderr.
pub fn init(log_dir: Option<&Path>) {
    let filter = EnvFilter::try_from_env("DATARA_LOG").unwrap_or_else(|_| EnvFilter::new("info"));

    let file_error;
    let file_layer = match log_dir.map(file_appender) {
        Some(Ok(appender)) => {
            file_error = None;
            Some(fmt::layer().json().with_writer(appender).with_ansi(false))
        }
        Some(Err(err)) => {
            file_error = Some(err.to_string());
            None
        }
        None => {
            file_error = Some("the log folder is not available".to_owned());
            None
        }
    };
    let stderr_layer =
        cfg!(debug_assertions).then(|| fmt::layer().with_writer(std::io::stderr).boxed());

    let result = tracing_subscriber::registry()
        .with(filter)
        .with(file_layer)
        .with(stderr_layer)
        .try_init();

    if result.is_err() {
        // A logger already exists, for example in tests. Keep it.
        return;
    }
    if let Some(err) = file_error {
        tracing::warn!(error = %err, "file logging is off");
    }
}

fn file_appender(dir: &Path) -> Result<RollingFileAppender, tracing_appender::rolling::InitError> {
    RollingFileAppender::builder()
        .rotation(Rotation::DAILY)
        .filename_prefix("datara")
        .filename_suffix("log")
        .max_log_files(MAX_LOG_FILES)
        .build(dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_the_log_file_appender_in_a_new_folder() {
        let dir = std::env::temp_dir().join(format!("datara-log-test-{}", std::process::id()));
        let result = file_appender(&dir);
        assert!(result.is_ok());
        assert!(dir.is_dir());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
