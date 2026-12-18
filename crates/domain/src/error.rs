//! Domain errors with stable codes.
//!
//! The frontend receives only the code and a safe message. Technical details
//! stay in the backend.

use serde::{Deserialize, Serialize};

/// Stable error codes. The frontend uses these codes. Do not rename a code.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    ProjectNotFound,
    DatasetNotFound,
    InvalidFileFormat,
    FileAccessDenied,
    ImportFailed,
    SchemaInvalid,
    StorageError,
    JobNotFound,
    JobCancelled,
    ValidationFailed,
    InternalError,
}

/// An error that a use case returns.
///
/// `message` is safe to show to the user. Do not put paths, credentials or
/// backtraces in it. `detail` is for the log only. It never goes to the frontend.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{code:?}: {message}")]
pub struct DomainError {
    code: ErrorCode,
    message: String,
    detail: Option<String>,
}

impl DomainError {
    /// Creates an error with a code and a user-safe message.
    #[must_use]
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            detail: None,
        }
    }

    /// Adds a technical detail for the log, for example the text of a database error.
    #[must_use]
    pub fn with_detail(mut self, detail: impl Into<String>) -> Self {
        self.detail = Some(detail.into());
        self
    }

    /// Returns the stable code.
    #[must_use]
    pub const fn code(&self) -> ErrorCode {
        self.code
    }

    /// Returns the user-safe message.
    #[must_use]
    pub fn message(&self) -> &str {
        &self.message
    }

    /// Returns the technical detail for the log, if any.
    #[must_use]
    pub fn detail(&self) -> Option<&str> {
        self.detail.as_deref()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_serialize_as_screaming_snake_case() {
        let json = serde_json::to_string(&ErrorCode::InvalidFileFormat).unwrap();
        assert_eq!(json, "\"INVALID_FILE_FORMAT\"");
    }

    #[test]
    fn keeps_code_and_message() {
        let err = DomainError::new(ErrorCode::ProjectNotFound, "The project does not exist.");
        assert_eq!(err.code(), ErrorCode::ProjectNotFound);
        assert_eq!(err.message(), "The project does not exist.");
    }
}
