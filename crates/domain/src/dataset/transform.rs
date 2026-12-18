//! Transformation recipes: an ordered list of steps on the columns and rows of a dataset (spec 11.11).
//!
//! A recipe does not change the stored file. The reader applies it before it reads a page.

use serde::{Deserialize, Serialize};

use crate::error::{DomainError, ErrorCode};

/// The maximum number of steps in one recipe.
pub const MAX_STEPS: usize = 50;

/// One step of a recipe. The engine applies the steps in order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Step {
    /// Keeps these columns, in this order.
    Select { columns: Vec<String> },
    /// Gives a column a new name.
    Rename { from: String, to: String },
    /// Changes the type of a column. A value that does not convert becomes null.
    Cast { column: String, to: ColumnType },
    /// Keeps the rows that meet the condition. A null cell does not meet a comparison.
    Filter {
        column: String,
        condition: Condition,
        /// The value to compare with. The conditions `is_null` and `is_not_null` do not use it.
        #[serde(default)]
        value: Option<String>,
    },
    /// Sorts the rows on one column. Nulls go last. Rows with equal values keep their order.
    Sort { column: String, descending: bool },
    /// Removes duplicate rows and keeps the first one. With no columns, it compares all columns.
    Dedupe {
        #[serde(default)]
        columns: Vec<String>,
    },
    /// Groups the rows by the `by` columns and makes one row for each group, with one column
    /// for each aggregation. With no `by` columns, it makes one row for all rows.
    /// The groups keep the order of their first row.
    Aggregate {
        #[serde(default)]
        by: Vec<String>,
        aggregations: Vec<Aggregation>,
    },
}

/// One result column of an aggregate step.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Aggregation {
    pub function: AggregateFunction,
    /// The column to aggregate. `count` does not use a column.
    #[serde(default)]
    pub column: Option<String>,
}

impl Aggregation {
    /// The name of the result column: `count`, or the column and the function, for example `price_sum`.
    #[must_use]
    pub fn output_name(&self) -> String {
        match (&self.column, self.function) {
            (Some(column), function) if function != AggregateFunction::Count => {
                format!("{column}_{}", function.as_str())
            }
            _ => "count".to_owned(),
        }
    }
}

/// The function of an aggregation. Nulls do not count in `sum`, `mean`, `min` and `max`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AggregateFunction {
    /// The number of rows in the group.
    Count,
    Sum,
    Mean,
    Min,
    Max,
}

impl AggregateFunction {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Count => "count",
            Self::Sum => "sum",
            Self::Mean => "mean",
            Self::Min => "min",
            Self::Max => "max",
        }
    }
}

/// The column types that a cast can make. The names are the type names that the UI shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ColumnType {
    String,
    Int64,
    Float64,
    Boolean,
    Date,
    Datetime,
}

/// The condition of a filter step.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Condition {
    Equals,
    NotEquals,
    Greater,
    GreaterOrEqual,
    Less,
    LessOrEqual,
    /// The cell, as text, contains the value. Case is ignored.
    Contains,
    IsNull,
    IsNotNull,
}

impl Condition {
    /// Tells if the condition compares the cell with a value.
    #[must_use]
    pub fn needs_value(self) -> bool {
        !matches!(self, Self::IsNull | Self::IsNotNull)
    }
}

/// Checks the rules of a recipe that do not depend on the data.
/// The engine checks the column names against the schema.
pub fn validate(steps: &[Step]) -> Result<(), DomainError> {
    if steps.len() > MAX_STEPS {
        return Err(invalid(format!(
            "A recipe can have a maximum of {MAX_STEPS} steps."
        )));
    }
    for (index, step) in steps.iter().enumerate() {
        let number = index + 1;
        match step {
            Step::Select { columns } if columns.is_empty() => {
                return Err(invalid(format!(
                    "Step {number}: select one or more columns."
                )));
            }
            Step::Rename { to, .. } if to.trim().is_empty() => {
                return Err(invalid(format!("Step {number}: the new name is empty.")));
            }
            Step::Filter {
                condition, value, ..
            } if condition.needs_value() && value.is_none() => {
                return Err(invalid(format!("Step {number}: the filter needs a value.")));
            }
            Step::Aggregate { aggregations, .. } if aggregations.is_empty() => {
                return Err(invalid(format!(
                    "Step {number}: add one or more aggregations."
                )));
            }
            Step::Aggregate { aggregations, .. } => {
                for aggregation in aggregations {
                    let is_count = aggregation.function == AggregateFunction::Count;
                    if is_count != aggregation.column.is_none() {
                        let function = aggregation.function.as_str();
                        let rule = if is_count {
                            "does not use a column"
                        } else {
                            "needs a column"
                        };
                        return Err(invalid(format!("Step {number}: `{function}` {rule}.")));
                    }
                }
            }
            _ => {}
        }
    }
    Ok(())
}

fn invalid(message: String) -> DomainError {
    DomainError::new(ErrorCode::ValidationFailed, message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steps_use_a_tagged_json_shape() {
        let steps: Vec<Step> = serde_json::from_str(
            r#"[
                {"op": "select", "columns": ["a", "b"]},
                {"op": "cast", "column": "a", "to": "Int64"},
                {"op": "filter", "column": "a", "condition": "greater_or_equal", "value": "3"},
                {"op": "filter", "column": "b", "condition": "is_null"},
                {"op": "dedupe"}
            ]"#,
        )
        .unwrap();
        assert_eq!(
            steps[1],
            Step::Cast {
                column: "a".into(),
                to: ColumnType::Int64
            }
        );
        assert_eq!(steps[4], Step::Dedupe { columns: vec![] });
        assert!(validate(&steps).is_ok());
    }

    #[test]
    fn aggregations_name_their_columns_and_check_the_column_rule() {
        let step: Step = serde_json::from_str(
            r#"{"op": "aggregate", "by": ["product"], "aggregations": [
                {"function": "count"}, {"function": "sum", "column": "price"}]}"#,
        )
        .unwrap();
        let Step::Aggregate { aggregations, .. } = &step else {
            panic!("not an aggregate step");
        };
        let names: Vec<String> = aggregations.iter().map(Aggregation::output_name).collect();
        assert_eq!(names, ["count", "price_sum"]);
        assert!(validate(&[step]).is_ok());

        let aggregate = |function, column: Option<&str>| Step::Aggregate {
            by: vec![],
            aggregations: vec![Aggregation {
                function,
                column: column.map(Into::into),
            }],
        };
        let err = validate(&[aggregate(AggregateFunction::Mean, None)]).unwrap_err();
        assert_eq!(err.message(), "Step 1: `mean` needs a column.");
        let err = validate(&[aggregate(AggregateFunction::Count, Some("a"))]).unwrap_err();
        assert_eq!(err.message(), "Step 1: `count` does not use a column.");
        let empty = Step::Aggregate {
            by: vec!["a".into()],
            aggregations: vec![],
        };
        assert!(validate(&[empty]).is_err());
    }

    #[test]
    fn validation_names_the_wrong_step() {
        let filter = Step::Filter {
            column: "a".into(),
            condition: Condition::Equals,
            value: None,
        };
        let err = validate(&[Step::Dedupe { columns: vec![] }, filter]).unwrap_err();
        assert_eq!(err.code(), ErrorCode::ValidationFailed);
        assert_eq!(err.message(), "Step 2: the filter needs a value.");

        let rename = Step::Rename {
            from: "a".into(),
            to: " ".into(),
        };
        assert!(validate(&[rename]).is_err());
        assert!(validate(&[Step::Select { columns: vec![] }]).is_err());
        let many = vec![Step::Dedupe { columns: vec![] }; MAX_STEPS + 1];
        assert!(validate(&many).is_err());
    }
}
