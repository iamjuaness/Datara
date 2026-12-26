//! Quality rules that the user sets for a dataset (`professional-evolution.md`, stage 14).
//! The issues of `quality.rs` are what Datara finds. A rule is what the user expects.

use serde::{Deserialize, Serialize};

use crate::error::{DomainError, ErrorCode};

/// The maximum number of rules of one dataset.
const MAX_RULES: usize = 100;

/// The maximum number of characters of the values in one rule.
const MAX_CHARS: usize = 20_000;

/// What the data of a dataset must meet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "check", rename_all = "snake_case")]
pub enum Check {
    /// Each row has a value that is not empty text.
    NotBlank { column: String },
    /// No two rows have the same values in the columns. A row with a null value is not compared.
    Unique { columns: Vec<String> },
    /// The values are from `min` to `max`. A date uses `YYYY-MM-DD`. A null value is correct.
    Range {
        column: String,
        min: Option<String>,
        max: Option<String>,
    },
    /// The values are in the list. A null value is correct.
    OneOf { column: String, values: Vec<String> },
    /// The values, as text, match a regular expression. A null value is correct.
    Pattern { column: String, pattern: String },
    /// The dataset has this number of rows or more.
    MinRows { rows: u64 },
    /// The dataset has these columns and no others. The order can change.
    Columns { columns: Vec<String> },
    /// The newest date is not older than this number of days.
    Recent { column: String, days: u32 },
}

impl Check {
    /// The columns that must be in the dataset before the check runs.
    #[must_use]
    pub fn needs(&self) -> &[String] {
        match self {
            Self::NotBlank { column }
            | Self::Range { column, .. }
            | Self::OneOf { column, .. }
            | Self::Pattern { column, .. }
            | Self::Recent { column, .. } => std::slice::from_ref(column),
            Self::Unique { columns } => columns,
            Self::MinRows { .. } | Self::Columns { .. } => &[],
        }
    }
}

/// A check and what occurs when it fails.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QualityRule {
    #[serde(flatten)]
    pub check: Check,
    /// `true` stops a refresh when the check fails. The dataset then keeps its last version.
    pub blocks: bool,
}

/// The result of a rule on the data of one version.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RuleResult {
    pub passed: bool,
    pub message: String,
    /// Some of the values or rows that fail.
    pub examples: Vec<String>,
}

/// Checks the rules before they are saved.
///
/// # Errors
///
/// `VALIDATION_FAILED` for a rule without its values, or too many rules.
pub fn validate(rules: &[QualityRule]) -> Result<(), DomainError> {
    if rules.len() > MAX_RULES {
        return Err(invalid(format!(
            "A table can have a maximum of {MAX_RULES} rules."
        )));
    }
    for rule in rules {
        let (complete, chars) = match &rule.check {
            Check::NotBlank { .. } | Check::MinRows { .. } | Check::Recent { .. } => (true, 0),
            Check::Unique { columns } | Check::Columns { columns } => {
                (!columns.is_empty(), length(columns))
            }
            Check::Range { min, max, .. } => {
                let text = |v: &Option<String>| v.as_ref().map_or(0, String::len);
                (min.is_some() || max.is_some(), text(min) + text(max))
            }
            Check::OneOf { values, .. } => (!values.is_empty(), length(values)),
            Check::Pattern { pattern, .. } => (!pattern.is_empty(), pattern.len()),
        };
        if !complete || rule.check.needs().iter().any(String::is_empty) {
            return Err(invalid("Complete the values of the rule.".to_owned()));
        }
        if chars > MAX_CHARS {
            return Err(invalid("The rule has too many values.".to_owned()));
        }
    }
    Ok(())
}

fn length(texts: &[String]) -> usize {
    texts.iter().map(String::len).sum()
}

fn invalid(message: String) -> DomainError {
    DomainError::new(ErrorCode::ValidationFailed, message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_rule_reads_from_json_and_needs_its_values() {
        let parse = |text: &str| serde_json::from_str::<QualityRule>(text).unwrap();
        let good = parse(r#"{"check":"unique","columns":["id"],"blocks":true}"#);
        assert_eq!(good.check.needs(), ["id"]);
        assert!(validate(&[good]).is_ok());
        for text in [
            r#"{"check":"not_blank","column":"","blocks":false}"#,
            r#"{"check":"unique","columns":[],"blocks":false}"#,
            r#"{"check":"range","column":"a","min":null,"max":null,"blocks":false}"#,
            r#"{"check":"one_of","column":"a","values":[],"blocks":false}"#,
            r#"{"check":"pattern","column":"a","pattern":"","blocks":false}"#,
        ] {
            assert!(validate(&[parse(text)]).is_err(), "{text}");
        }
    }
}
