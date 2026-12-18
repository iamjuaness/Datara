//! Validated values of a project.

use crate::error::{DomainError, ErrorCode};

/// The maximum number of characters in a project name.
pub const MAX_NAME_CHARS: usize = 100;

/// The maximum number of characters in a project description.
pub const MAX_DESCRIPTION_CHARS: usize = 2000;

/// A valid project name: not empty, trimmed, at most [`MAX_NAME_CHARS`] characters, no control characters.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectName(String);

impl ProjectName {
    /// Validates and trims a name.
    ///
    /// # Errors
    ///
    /// Returns `VALIDATION_FAILED` if the name is empty, too long or contains control characters.
    pub fn parse(value: &str) -> Result<Self, DomainError> {
        let name = value.trim();
        if name.is_empty() {
            return Err(invalid("The project name is required."));
        }
        if name.chars().count() > MAX_NAME_CHARS {
            return Err(invalid(format!(
                "The project name must have {MAX_NAME_CHARS} characters or fewer."
            )));
        }
        if name.chars().any(char::is_control) {
            return Err(invalid(
                "The project name contains characters that are not permitted.",
            ));
        }
        Ok(Self(name.to_owned()))
    }

    /// Returns the name as text.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// A valid project description: trimmed, not empty, at most [`MAX_DESCRIPTION_CHARS`] characters.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectDescription(String);

impl ProjectDescription {
    /// Validates and trims a description. An empty description gives `None`.
    ///
    /// # Errors
    ///
    /// Returns `VALIDATION_FAILED` if the description is too long or contains control
    /// characters other than line breaks and tabs.
    pub fn parse(value: &str) -> Result<Option<Self>, DomainError> {
        let description = value.trim();
        if description.is_empty() {
            return Ok(None);
        }
        if description.chars().count() > MAX_DESCRIPTION_CHARS {
            return Err(invalid(format!(
                "The project description must have {MAX_DESCRIPTION_CHARS} characters or fewer."
            )));
        }
        if description
            .chars()
            .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
        {
            return Err(invalid(
                "The project description contains characters that are not permitted.",
            ));
        }
        Ok(Some(Self(description.to_owned())))
    }

    /// Returns the description as text.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

fn invalid(message: impl Into<String>) -> DomainError {
    DomainError::new(ErrorCode::ValidationFailed, message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trims_a_valid_name() {
        assert_eq!(
            ProjectName::parse("  Sales 2026 ").unwrap().as_str(),
            "Sales 2026"
        );
    }

    #[test]
    fn rejects_empty_long_and_control_names() {
        for value in ["", "   ", "a\u{0007}b", &"x".repeat(MAX_NAME_CHARS + 1)] {
            let err = ProjectName::parse(value).unwrap_err();
            assert_eq!(err.code(), ErrorCode::ValidationFailed, "value: {value:?}");
        }
    }

    #[test]
    fn counts_characters_not_bytes() {
        assert!(ProjectName::parse(&"é".repeat(MAX_NAME_CHARS)).is_ok());
    }

    #[test]
    fn description_is_optional() {
        assert_eq!(ProjectDescription::parse("  ").unwrap(), None);
        let description = ProjectDescription::parse("line 1\nline 2")
            .unwrap()
            .unwrap();
        assert_eq!(description.as_str(), "line 1\nline 2");
    }

    #[test]
    fn rejects_long_descriptions() {
        let value = "x".repeat(MAX_DESCRIPTION_CHARS + 1);
        assert!(ProjectDescription::parse(&value).is_err());
    }
}
