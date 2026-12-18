//! The error that every IPC command returns to the frontend.

use datara_domain::error::{DomainError, ErrorCode};
use datara_shared::ids::TraceId;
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
    fn from(err: DomainError) -> Self {
        // shortcut: the trace_id is not logged yet. Log it with the error in S0.5.
        let message = match err.code() {
            ErrorCode::InternalError => INTERNAL_MESSAGE.to_owned(),
            _ => err.message().to_owned(),
        };
        Self {
            code: err.code(),
            message,
            trace_id: TraceId::new(),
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
    fn hides_internal_messages() {
        let err = IpcError::from(DomainError::new(
            ErrorCode::InternalError,
            r"C:\Users\secret\db.sqlite is locked",
        ));
        assert_eq!(err.message, INTERNAL_MESSAGE);
    }
}
