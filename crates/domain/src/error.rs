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
    /// The Python Worker cannot run, for example because `uv` is not installed.
    WorkerUnavailable,
    /// The AI provider refused the request or cannot be reached, for example because of a wrong API key.
    AiProviderError,
    /// The server of a connection does not answer now. A later attempt can succeed.
    SourceUnavailable,
}

impl ErrorCode {
    const ALL: [Self; 14] = [
        Self::ProjectNotFound,
        Self::DatasetNotFound,
        Self::InvalidFileFormat,
        Self::FileAccessDenied,
        Self::ImportFailed,
        Self::SchemaInvalid,
        Self::StorageError,
        Self::JobNotFound,
        Self::JobCancelled,
        Self::ValidationFailed,
        Self::InternalError,
        Self::WorkerUnavailable,
        Self::AiProviderError,
        Self::SourceUnavailable,
    ];

    /// Returns the text form, the same text as the serialized code.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::ProjectNotFound => "PROJECT_NOT_FOUND",
            Self::DatasetNotFound => "DATASET_NOT_FOUND",
            Self::InvalidFileFormat => "INVALID_FILE_FORMAT",
            Self::FileAccessDenied => "FILE_ACCESS_DENIED",
            Self::ImportFailed => "IMPORT_FAILED",
            Self::SchemaInvalid => "SCHEMA_INVALID",
            Self::StorageError => "STORAGE_ERROR",
            Self::JobNotFound => "JOB_NOT_FOUND",
            Self::JobCancelled => "JOB_CANCELLED",
            Self::ValidationFailed => "VALIDATION_FAILED",
            Self::InternalError => "INTERNAL_ERROR",
            Self::WorkerUnavailable => "WORKER_UNAVAILABLE",
            Self::AiProviderError => "AI_PROVIDER_ERROR",
            Self::SourceUnavailable => "SOURCE_UNAVAILABLE",
        }
    }

    /// Parses the text form that [`Self::as_str`] returns.
    #[must_use]
    pub fn parse(value: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|code| code.as_str() == value)
    }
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
    fn text_form_matches_the_serialized_code() {
        for code in ErrorCode::ALL {
            let json = serde_json::to_string(&code).unwrap();
            assert_eq!(json, format!("\"{}\"", code.as_str()));
            assert_eq!(ErrorCode::parse(code.as_str()), Some(code));
        }
        assert_eq!(ErrorCode::parse("UNKNOWN"), None);
    }

    #[test]
    fn keeps_code_and_message() {
        let err = DomainError::new(ErrorCode::ProjectNotFound, "The project does not exist.");
        assert_eq!(err.code(), ErrorCode::ProjectNotFound);
        assert_eq!(err.message(), "The project does not exist.");
    }
}
