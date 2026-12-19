//! Transformation recipes: an ordered list of steps on the columns and rows of a dataset (spec 11.11).
//!
//! A recipe does not change the stored file. The reader applies it before it reads a page.

use std::collections::HashMap;
use std::path::PathBuf;

use datara_shared::ids::{DatasetId, DatasetVersionId};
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
    /// Adds the columns of another dataset of the project to the rows with equal key values.
    /// The key columns of the other dataset are not added. Other columns with a name that
    /// already exists get the suffix `_right`.
    Join {
        dataset_id: DatasetId,
        /// The version to read. The service sets the current version when the recipe has none,
        /// so a stored recipe always names the version that it read.
        #[serde(default)]
        version_id: Option<DatasetVersionId>,
        how: JoinKind,
        on: Vec<JoinKey>,
    },
    /// Adds the rows of another dataset of the project. The two datasets must have the same
    /// column names. The result keeps the column order of this dataset.
    Union {
        dataset_id: DatasetId,
        #[serde(default)]
        version_id: Option<DatasetVersionId>,
    },
    /// Replaces the null values of a column (spec 11.12). The column keeps its type.
    FillNull {
        column: String,
        strategy: FillStrategy,
        /// The new value of the `value` strategy. The other strategies do not use it.
        #[serde(default)]
        value: Option<String>,
    },
    /// Removes the rows with a null value in one or more of these columns.
    /// With no columns, it checks all columns.
    DropNulls {
        #[serde(default)]
        columns: Vec<String>,
    },
    /// Removes the white space at the start and at the end of the text values of a column.
    Trim { column: String },
    /// Changes the text values of a column to lowercase or uppercase.
    ChangeCase { column: String, case: TextCase },
    /// Replaces the cells of a column that are equal to `from` with `to`. A `None` `to` makes them null.
    Replace {
        column: String,
        from: String,
        #[serde(default)]
        to: Option<String>,
    },
    /// Removes the rows with a finite value outside the IQR fences of a number column:
    /// below Q1 - 1.5 IQR or above Q3 + 1.5 IQR. Rows with null, NaN or infinity stay.
    RemoveOutliers { column: String },
    /// Runs one SQL `SELECT` query on the rows (spec 11.14). The query reads the rows of the
    /// previous steps as the table `data`. The query cannot read files.
    Sql { query: String },
}

/// The maximum number of characters in the query of a SQL step.
pub const MAX_SQL_CHARS: usize = 20_000;

/// How a fill step finds the new value of the null cells.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FillStrategy {
    /// The value of the step.
    Value,
    /// The mean of the column. A number column only. An integer column gets the mean rounded toward zero.
    Mean,
    /// The median of the column. A number column only.
    Median,
    /// The most frequent value of the column.
    Mode,
}

/// The case of a change case step.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TextCase {
    Lower,
    Upper,
}

impl Step {
    /// The other dataset that the step reads, with the version if the recipe names one.
    #[must_use]
    pub fn input(&self) -> Option<(DatasetId, Option<DatasetVersionId>)> {
        match self {
            Self::Join {
                dataset_id,
                version_id,
                ..
            }
            | Self::Union {
                dataset_id,
                version_id,
            } => Some((*dataset_id, *version_id)),
            _ => None,
        }
    }

    /// Sets the version of the other dataset that the step reads.
    pub fn set_input_version(&mut self, version: DatasetVersionId) {
        if let Self::Join { version_id, .. } | Self::Union { version_id, .. } = self {
            *version_id = Some(version);
        }
    }
}

/// The Parquet files of the other datasets that a recipe reads, by version.
pub type StepInputs = HashMap<DatasetVersionId, PathBuf>;

/// The rows that a join keeps.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum JoinKind {
    /// Only the rows with a match in the other dataset.
    Inner,
    /// All the rows of this dataset. A row without a match gets nulls.
    Left,
}

/// A pair of key columns: one in this dataset, one in the other dataset.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JoinKey {
    pub left: String,
    pub right: String,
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
            Step::FillNull {
                strategy: FillStrategy::Value,
                value: None,
                ..
            } => {
                return Err(invalid(format!("Step {number}: the fill needs a value.")));
            }
            Step::Join { on, .. } if on.is_empty() => {
                return Err(invalid(format!(
                    "Step {number}: add one or more key columns."
                )));
            }
            Step::Sql { query } if query.trim().is_empty() => {
                return Err(invalid(format!("Step {number}: enter a SQL query.")));
            }
            Step::Sql { query } if query.chars().count() > MAX_SQL_CHARS => {
                return Err(invalid(format!(
                    "Step {number}: the SQL query has more than {MAX_SQL_CHARS} characters."
                )));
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

        let fill: Step =
            serde_json::from_str(r#"{"op": "fill_null", "column": "a", "strategy": "value"}"#)
                .unwrap();
        assert_eq!(
            validate(&[fill]).unwrap_err().message(),
            "Step 1: the fill needs a value."
        );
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
    fn join_and_union_name_their_input() {
        let dataset = DatasetId::new();
        let mut join: Step = serde_json::from_str(&format!(
            r#"{{"op": "join", "dataset_id": "{dataset}", "how": "left",
                "on": [{{"left": "id", "right": "customer_id"}}]}}"#
        ))
        .unwrap();
        assert_eq!(join.input(), Some((dataset, None)));
        assert!(validate(std::slice::from_ref(&join)).is_ok());
        let version = DatasetVersionId::new();
        join.set_input_version(version);
        assert_eq!(join.input(), Some((dataset, Some(version))));

        let union = Step::Union {
            dataset_id: dataset,
            version_id: None,
        };
        assert_eq!(union.input(), Some((dataset, None)));
        assert_eq!(Step::Dedupe { columns: vec![] }.input(), None);

        let no_keys = Step::Join {
            dataset_id: dataset,
            version_id: None,
            how: JoinKind::Inner,
            on: vec![],
        };
        let err = validate(&[no_keys]).unwrap_err();
        assert_eq!(err.message(), "Step 1: add one or more key columns.");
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
