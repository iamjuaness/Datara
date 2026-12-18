//! The error that every IPC command returns to the frontend.

use datara_domain::error::{DomainError, ErrorCode};
use datara_shared::ids::TraceId;
use datara_shared::redact::redact_home;
use serde::Serialize;

/// The message for internal errors. Internal details never go to the frontend.
const INTERNAL_MESSAGE: &str = "An internal error occurred.";

/// Normalized IPC error: `{ "code", "message", "trace_id" }`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct IpcError {
    pub code: ErrorCode,
    pub message: String,
    pub trace_id: TraceId,
}

impl From<DomainError> for IpcError {
    /// Logs the full error with a new `trace_id`, then keeps only the safe part for the frontend.
    fn from(err: DomainError) -> Self {
        let trace_id = TraceId::new();
        let code = err.code();
        let logged = redact_home(
            err.detail().unwrap_or_else(|| err.message()),
            std::env::home_dir().as_deref(),
        );
        let message = match code {
            ErrorCode::InternalError => {
                tracing::error!(%trace_id, ?code, detail = %logged, "IPC command failed");
                INTERNAL_MESSAGE.to_owned()
            }
            _ => {
                tracing::warn!(%trace_id, ?code, detail = %logged, "IPC command failed");
                err.message().to_owned()
            }
        };
        Self {
            code,
            message,
            trace_id,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_to_the_contract_shape() {
        let err = IpcError::from(DomainError::new(
            ErrorCode::InvalidFileFormat,
            "The selected file format is not supported.",
        ));
        let json = serde_json::to_value(&err).unwrap();
        assert_eq!(json["code"], "INVALID_FILE_FORMAT");
        assert_eq!(
            json["message"],
            "The selected file format is not supported."
        );
        assert_eq!(json["trace_id"], err.trace_id.to_string());
        assert_eq!(json.as_object().unwrap().len(), 3);
    }

    #[test]
    fn logs_the_error_with_its_trace_id() {
        let logs = std::sync::Arc::new(std::sync::Mutex::new(Vec::<u8>::new()));
        let writer = logs.clone();
        let subscriber = tracing_subscriber::fmt()
            .json()
            .with_writer(move || TestWriter(writer.clone()))
            .finish();

        let err = tracing::subscriber::with_default(subscriber, || {
            IpcError::from(DomainError::new(ErrorCode::StorageError, "disk is full"))
        });

        let output = String::from_utf8(logs.lock().unwrap().clone()).unwrap();
        assert!(output.contains(&err.trace_id.to_string()));
        assert!(output.contains("StorageError"));
        assert!(output.contains("disk is full"));
    }

    #[test]
    fn logs_the_detail_and_sends_only_the_message() {
        let logs = std::sync::Arc::new(std::sync::Mutex::new(Vec::<u8>::new()));
        let writer = logs.clone();
        let subscriber = tracing_subscriber::fmt()
            .json()
            .with_writer(move || TestWriter(writer.clone()))
            .finish();

        let err = tracing::subscriber::with_default(subscriber, || {
            IpcError::from(
                DomainError::new(ErrorCode::StorageError, "The data could not be saved.")
                    .with_detail("database is locked"),
            )
        });

        let output = String::from_utf8(logs.lock().unwrap().clone()).unwrap();
        assert!(output.contains("database is locked"));
        assert_eq!(err.message, "The data could not be saved.");
    }

    struct TestWriter(std::sync::Arc<std::sync::Mutex<Vec<u8>>>);

    impl std::io::Write for TestWriter {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(buf);
            Ok(buf.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn hides_internal_messages() {
        let err = IpcError::from(DomainError::new(
            ErrorCode::InternalError,
            r"C:\Users\secret\db.sqlite is locked",
        ));
        assert_eq!(err.message, INTERNAL_MESSAGE);
    }
}
