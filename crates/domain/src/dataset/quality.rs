//! Data quality issues that the rules find in a profile (spec 11.12).

use serde::{Deserialize, Serialize};

use super::profile::{ColumnProfile, DatasetProfile, SplitHint, TextHint, ValueCount};

/// The share of null values from which a null issue has medium severity.
const MEDIUM_NULLS: f64 = 0.05;

/// The share of null values from which a null issue has high severity.
const HIGH_NULLS: f64 = 0.5;

/// The type of a quality issue.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum IssueKind {
    /// The column has null values.
    Nulls,
    /// Some rows are equal to an earlier row in all columns.
    DuplicateRows,
    /// Some text values start or end with white space.
    Whitespace,
    /// All values that are not null are equal.
    Constant,
    /// Some values are outside the IQR fences.
    Outliers,
    /// Some text values differ only in case, accents and white space.
    Variants,
    /// Some rows are totals of other rows.
    Totals,
    /// The text values are dates.
    TextDate,
    /// The text values are numbers.
    TextNumber,
    /// Some text values mean a blank, for example `N/A`.
    Placeholders,
    /// Some text values are probably spelling mistakes of a more frequent value.
    Typos,
    /// The text values hold more than one fact in each row.
    Split,
}

/// How much an issue can change an analysis. The order is from low to high.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Severity {
    Low,
    Medium,
    High,
}

/// One quality issue of a dataset version.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QualityIssue {
    pub kind: IssueKind,
    pub severity: Severity,
    /// The column of the issue. `None` for an issue of all rows.
    pub column: Option<String>,
    /// The number of rows or values with the issue.
    pub count: u64,
    pub message: String,
    /// How to read the text of a `text_date` or `text_number` issue.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hint: Option<TextHint>,
}

/// Finds the quality issues of a profile. High severity is first. Equal severities keep the column order.
#[must_use]
pub fn issues(profile: &DatasetProfile) -> Vec<QualityIssue> {
    let mut found = Vec::new();
    if profile.duplicate_rows > 0 {
        found.push(QualityIssue {
            kind: IssueKind::DuplicateRows,
            severity: Severity::Medium,
            column: None,
            count: profile.duplicate_rows,
            message: format!(
                "{} {} equal to an earlier row.",
                profile.duplicate_rows,
                if profile.duplicate_rows == 1 {
                    "row is"
                } else {
                    "rows are"
                }
            ),
            hint: None,
        });
    }
    for column in &profile.columns {
        column_issues(column, profile.row_count, &mut found);
    }
    // A stable sort keeps the column order in each severity.
    found.sort_by_key(|issue| std::cmp::Reverse(issue.severity));
    found
}

fn column_issues(column: &ColumnProfile, rows: u64, found: &mut Vec<QualityIssue>) {
    let issue = |kind, severity, count, message: String| QualityIssue {
        kind,
        severity,
        column: Some(column.name.clone()),
        count,
        message,
        hint: None,
    };
    text_issues(column, &issue, found);
    if let Some(hint) = &column.hint {
        let mut severity = Severity::High;
        let (kind, message) = match hint {
            TextHint::Date { other: None, .. } => (
                IssueKind::TextDate,
                "The text values are dates. Change them to a date column.".to_owned(),
            ),
            TextHint::Date { .. } => (
                IssueKind::TextDate,
                "The text values are dates. Select the order of the day and the month.".to_owned(),
            ),
            TextHint::Number {
                misfits: 0, unit, ..
            } => (
                IssueKind::TextNumber,
                match unit {
                    Some(unit) => format!(
                        "The text values are numbers with the unit {unit}. Change them to a number column."
                    ),
                    None => {
                        "The text values are numbers. Change them to a number column.".to_owned()
                    }
                },
            ),
            TextHint::Number {
                misfits, examples, ..
            } => {
                severity = Severity::Medium;
                (
                    IssueKind::TextNumber,
                    format!(
                        "Almost all values are numbers. {misfits} {} not, for example {}.",
                        if *misfits == 1 {
                            "value is"
                        } else {
                            "values are"
                        },
                        list(examples.iter())
                    ),
                )
            }
        };
        found.push(QualityIssue {
            hint: Some(hint.clone()),
            ..issue(kind, severity, rows - column.null_count, message)
        });
    }
    if column.null_count > 0 {
        #[expect(clippy::cast_precision_loss, reason = "a share needs no exact count")]
        let share = column.null_count as f64 / rows.max(1) as f64;
        let severity = if share >= HIGH_NULLS {
            Severity::High
        } else if share >= MEDIUM_NULLS {
            Severity::Medium
        } else {
            Severity::Low
        };
        let message = if column.null_count == rows {
            "All values are blank.".to_owned()
        } else {
            format!(
                "{} {} blank ({:.1}%).",
                column.null_count,
                if column.null_count == 1 {
                    "value is"
                } else {
                    "values are"
                },
                share * 100.0
            )
        };
        found.push(issue(
            IssueKind::Nulls,
            severity,
            column.null_count,
            message,
        ));
    }
    if column.distinct_count == 1 && rows > 1 {
        let value = column.min.as_deref().unwrap_or("?");
        found.push(issue(
            IssueKind::Constant,
            Severity::Medium,
            rows - column.null_count,
            format!("All values are \"{value}\"."),
        ));
    }
    if column.whitespace_count > 0 {
        found.push(issue(
            IssueKind::Whitespace,
            Severity::Medium,
            column.whitespace_count,
            format!(
                "{} text {} with white space.",
                column.whitespace_count,
                if column.whitespace_count == 1 {
                    "value starts or ends"
                } else {
                    "values start or end"
                }
            ),
        ));
    }
    if column.variant_count > 0 {
        found.push(issue(
            IssueKind::Variants,
            Severity::High,
            column.variant_count,
            format!(
                "{} {} only in case, accents or white space. A chart shows them as different groups.",
                column.variant_count,
                if column.variant_count == 1 {
                    "value differs from another value"
                } else {
                    "values differ from other values"
                }
            ),
        ));
    }
    if column.total_count > 0 {
        found.push(issue(
            IssueKind::Totals,
            Severity::High,
            column.total_count,
            format!(
                "{} {} of other rows. A sum counts their values two times.",
                column.total_count,
                if column.total_count == 1 {
                    "row is a total"
                } else {
                    "rows are totals"
                }
            ),
        ));
    }
    if column.outlier_count > 0 {
        found.push(issue(
            IssueKind::Outliers,
            Severity::Low,
            column.outlier_count,
            format!(
                "{} {} outside the IQR fences.",
                column.outlier_count,
                if column.outlier_count == 1 {
                    "value is"
                } else {
                    "values are"
                }
            ),
        ));
    }
}

/// The issues of the meaning of the texts: blanks, spelling mistakes and more than one fact.
fn text_issues(
    column: &ColumnProfile,
    issue: &impl Fn(IssueKind, Severity, u64, String) -> QualityIssue,
    found: &mut Vec<QualityIssue>,
) {
    if !column.placeholders.is_empty() {
        let count = column.placeholders.iter().map(|p| p.count).sum();
        let sure = column.hint.is_some() || column.placeholders.iter().any(is_sure);
        let values = list(column.placeholders.iter().map(|p| &p.value));
        found.push(issue(
            IssueKind::Placeholders,
            if sure { Severity::High } else { Severity::Low },
            count,
            format!(
                "{count} {} text for a blank: {values}.",
                if count == 1 {
                    "value is a"
                } else {
                    "values are"
                }
            ),
        ));
    }
    if !column.typos.is_empty() {
        let pairs: Vec<String> = column
            .typos
            .iter()
            .map(|t| format!("{} → {}", t.from, t.to))
            .collect();
        found.push(issue(
            IssueKind::Typos,
            Severity::Medium,
            column.typos.iter().map(|t| t.count).sum(),
            format!("Possible spelling mistakes: {}.", list(pairs.iter())),
        ));
    }
    let (message, count) = match &column.split {
        // An e-mail address is one fact for most analyses. The form of the step still knows its parts.
        Some(SplitHint::Columns { separator, .. }) if separator == "@" => return,
        Some(SplitHint::Columns {
            names,
            example,
            example_parts,
            mode,
            ..
        }) => (
            format!(
                "{} \"{example}\" can be {}.",
                if mode.is_name() {
                    "The values are full names."
                } else {
                    "Each value has the same parts."
                },
                names
                    .iter()
                    .zip(example_parts)
                    .map(|(name, part)| format!("{name}: {part}"))
                    .collect::<Vec<_>>()
                    .join(" · ")
            ),
            column.distinct_count,
        ),
        Some(SplitHint::Rows { separator, example }) => (
            format!(
                "Each value is a list with the separator \"{separator}\", for example \"{example}\". A chart cannot count its parts."
            ),
            column.distinct_count,
        ),
        None => return,
    };
    found.push(issue(IssueKind::Split, Severity::Low, count, message));
}

/// Tells if a text always means a blank. The engine finds the texts, and one rule here tells the
/// ones that can also be a category.
fn is_sure(placeholder: &ValueCount) -> bool {
    !matches!(
        placeholder.value.trim().to_lowercase().as_str(),
        "na" | "nd"
            | "none"
            | "unknown"
            | "desconocido"
            | "no aplica"
            | "not applicable"
            | "ninguno"
    )
}

/// The first texts of a list in one line.
fn list<'a>(texts: impl ExactSizeIterator<Item = &'a String>) -> String {
    let more = texts.len().saturating_sub(3);
    let mut line = texts
        .take(3)
        .map(|t| {
            if t.trim().is_empty() {
                "(empty text)".to_owned()
            } else {
                t.clone()
            }
        })
        .collect::<Vec<_>>()
        .join(", ");
    if more > 0 {
        line.push_str(&format!(" and {more} more"));
    }
    line
}

#[cfg(test)]
mod tests {
    use super::*;

    fn column(name: &str) -> ColumnProfile {
        ColumnProfile {
            name: name.into(),
            data_type: "String".into(),
            null_count: 0,
            distinct_count: 10,
            whitespace_count: 0,
            variant_count: 0,
            total_count: 0,
            outlier_count: 0,
            min: Some("a".into()),
            max: Some("z".into()),
            numeric: None,
            top_values: vec![],
            histogram: vec![],
            hint: None,
            placeholders: vec![],
            typos: vec![],
            split: None,
        }
    }

    fn profile(duplicate_rows: u64, columns: Vec<ColumnProfile>) -> DatasetProfile {
        DatasetProfile {
            version: 0,
            row_count: 100,
            duplicate_rows,
            correlations: vec![],
            columns,
        }
    }

    #[test]
    fn a_clean_profile_has_no_issues() {
        assert!(issues(&profile(0, vec![column("a")])).is_empty());
    }

    #[test]
    fn issues_are_sorted_by_severity_then_column() {
        let found = issues(&profile(
            1,
            vec![
                ColumnProfile {
                    null_count: 3,
                    whitespace_count: 1,
                    ..column("name")
                },
                ColumnProfile {
                    null_count: 60,
                    outlier_count: 2,
                    variant_count: 1,
                    total_count: 3,
                    ..column("price")
                },
                ColumnProfile {
                    null_count: 5,
                    distinct_count: 1,
                    min: Some("EUR".into()),
                    ..column("currency")
                },
            ],
        ));
        let summary: Vec<_> = found
            .iter()
            .map(|i| (i.severity, i.kind, i.column.as_deref(), i.count))
            .collect();
        assert_eq!(
            summary,
            [
                (Severity::High, IssueKind::Nulls, Some("price"), 60),
                (Severity::High, IssueKind::Variants, Some("price"), 1),
                (Severity::High, IssueKind::Totals, Some("price"), 3),
                (Severity::Medium, IssueKind::DuplicateRows, None, 1),
                (Severity::Medium, IssueKind::Whitespace, Some("name"), 1),
                (Severity::Medium, IssueKind::Nulls, Some("currency"), 5),
                (Severity::Medium, IssueKind::Constant, Some("currency"), 95),
                (Severity::Low, IssueKind::Nulls, Some("name"), 3),
                (Severity::Low, IssueKind::Outliers, Some("price"), 2),
            ]
        );
        assert_eq!(found[3].message, "1 row is equal to an earlier row.");
        assert_eq!(found[0].message, "60 values are blank (60.0%).");
        assert_eq!(found[6].message, "All values are \"EUR\".");
    }

    #[test]
    fn an_all_null_column_is_one_high_issue() {
        let found = issues(&profile(
            0,
            vec![ColumnProfile {
                null_count: 100,
                distinct_count: 0,
                min: None,
                ..column("empty")
            }],
        ));
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].severity, Severity::High);
        assert_eq!(found[0].message, "All values are blank.");
    }

    #[test]
    fn the_meaning_of_the_texts_makes_issues() {
        use crate::dataset::profile::Typo;
        use crate::dataset::transform::SplitMode;
        let value = |value: &str, count| ValueCount {
            value: value.into(),
            count,
        };
        let split = |separator: &str| {
            Some(SplitHint::Columns {
                separator: separator.into(),
                mode: SplitMode::TwoSurnames,
                names: vec!["Nombre".into(), "Apellido".into()],
                example: "Ana López".into(),
                example_parts: vec!["Ana".into(), "López".into()],
            })
        };
        let found = issues(&profile(
            0,
            vec![
                ColumnProfile {
                    placeholders: vec![value("N/A", 3), value("", 1)],
                    hint: Some(TextHint::Number {
                        decimal_comma: false,
                        unit: None,
                        misfits: 2,
                        examples: vec!["12O".into(), "x".into()],
                    }),
                    ..column("age")
                },
                ColumnProfile {
                    placeholders: vec![value("None", 9)],
                    typos: vec![Typo {
                        from: "Calli".into(),
                        to: "Cali".into(),
                        count: 2,
                    }],
                    ..column("city")
                },
                ColumnProfile {
                    split: split(""),
                    ..column("Nombre")
                },
                ColumnProfile {
                    split: split("@"),
                    ..column("email")
                },
            ],
        ));
        let lines: Vec<_> = found
            .iter()
            .map(|i| (i.kind, i.severity, i.message.as_str()))
            .collect();
        assert_eq!(
            lines,
            [
                (
                    IssueKind::Placeholders,
                    Severity::High,
                    "4 values are text for a blank: N/A, (empty text)."
                ),
                (
                    IssueKind::TextNumber,
                    Severity::Medium,
                    "Almost all values are numbers. 2 values are not, for example 12O, x."
                ),
                (
                    IssueKind::Typos,
                    Severity::Medium,
                    "Possible spelling mistakes: Calli → Cali."
                ),
                (
                    IssueKind::Placeholders,
                    Severity::Low,
                    "9 values are text for a blank: None."
                ),
                (
                    IssueKind::Split,
                    Severity::Low,
                    "The values are full names. \"Ana López\" can be Nombre: Ana · Apellido: López."
                ),
            ]
        );
    }
}
