//! Transformation recipes: an ordered list of steps on the columns and rows of a dataset (spec 11.11).
//!
//! A recipe does not change the stored file. The reader applies it before it reads a page.

use std::collections::HashMap;
use std::path::PathBuf;

use datara_shared::ids::{DatasetId, DatasetVersionId};
use serde::{Deserialize, Serialize};

use crate::error::{DomainError, ErrorCode};

/// The maximum number of steps in one recipe.
pub const MAX_STEPS: usize = 200;

/// One step of a recipe. The engine applies the steps in order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Step {
    /// Keeps these columns, in this order.
    Select { columns: Vec<String> },
    /// Removes these columns. A new column of the source stays after a refresh, unlike with `select`.
    Drop { columns: Vec<String> },
    /// Gives a column a new name.
    Rename { from: String, to: String },
    /// Changes the type of a column. A value that does not convert becomes null.
    Cast { column: String, to: ColumnType },
    /// Reads the text values of a column as dates with a strftime format, for example `%d/%m/%Y`.
    /// A format with hours makes a `Datetime` column. A value that does not fit becomes null.
    ParseDate { column: String, format: String },
    /// Reads the text values of a column as numbers. It ignores currency symbols, spaces and
    /// thousands separators. `45%` becomes 0.45 and `(12)` becomes -12. Other text becomes null.
    ParseNumber {
        column: String,
        /// `true` reads `1.234,5` as 1234.5.
        #[serde(default)]
        decimal_comma: bool,
        /// The unit after each number, for example `kg`. The step removes it. A value with another
        /// unit becomes null, because it is not the same quantity.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        unit: Option<String>,
    },
    /// Keeps the rows that meet the condition. A null cell does not meet a comparison.
    Filter {
        column: String,
        condition: Condition,
        /// The value to compare with. The conditions `is_null`, `is_not_null`, `in` and `not_in`
        /// do not use it.
        #[serde(default)]
        value: Option<String>,
        /// The list of the conditions `in` and `not_in`. A `None` value matches the null cells.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        values: Vec<Option<String>>,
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
        /// The formulas that an aggregation with the function `measure` can use. A measure can
        /// refer to the other measures of the list.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        measures: Vec<Measure>,
    },
    /// Calculates a column with a formula, one row at a time (spec 11.20). A column with the same
    /// name gets the new values and keeps its position.
    AddColumn { name: String, formula: String },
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
        /// With a prefix, each added column gets the name `<prefix><column>`, and the key columns
        /// of the other dataset are added too.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        prefix: Option<String>,
        /// The steps that change the other dataset before the join. They cannot read a third
        /// dataset. A preview uses them for corrections that are not saved yet.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        steps: Vec<Self>,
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
    /// Hides the values of a column, for example the names of persons. The result is text, and a
    /// null value stays null.
    Mask {
        column: String,
        how: MaskMode,
        /// The secret of the codes. The service sets it, so all the tables of a project make the
        /// same code for the same value.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        key: Option<String>,
    },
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
    /// Splits the text values of a column into new columns, without the white space around each part.
    Split {
        column: String,
        /// The text between two parts. A space is one or more spaces. The modes for the names of
        /// persons do not use it.
        #[serde(default)]
        separator: String,
        parts: u32,
        #[serde(default, skip_serializing_if = "SplitMode::is_first")]
        mode: SplitMode,
        /// The names of the new columns. With no names, they are `<column>_1`, `<column>_2` and so on.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        names: Vec<String>,
        /// Removes the column after the split. The new columns take its position.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        remove: bool,
    },
    /// Makes one row for each part of a text, for example for `Action, Comedy`. The other cells
    /// of the row repeat, so a sum of another column counts them more than one time.
    SplitRows { column: String, separator: String },
    /// Turns columns into rows: one row for each cell of `columns`, with the column name in `name`
    /// and the cell in `value`. The other columns repeat.
    Unpivot {
        columns: Vec<String>,
        name: String,
        value: String,
    },
    /// Adds a column with the row number, from 1, before the other columns.
    AddIndex { name: String },
    /// Keeps the first rows.
    Limit { rows: u32 },
    /// Keeps at most `rows` rows with an equal distance between them. The result is always the same.
    Sample { rows: u32 },
    /// Removes the rows at these positions. The first row has the position 1.
    RemoveRows { rows: Vec<u32> },
    /// Removes some rows at the start and at the end, for example titles and totals.
    SkipRows {
        #[serde(default)]
        first: u32,
        #[serde(default)]
        last: u32,
    },
    /// Uses the values of the first row as the column names and removes the row.
    PromoteHeader,
    /// Gives one spelling to the text values that differ only in case, accents and white space.
    /// The most frequent spelling stays.
    Unify { column: String },
    /// Makes the cells with one of these texts null, for example `N/A` or `?`. Case and the white
    /// space around the text are ignored.
    BlankValues { column: String, values: Vec<String> },
    /// Changes some texts of a column to other texts, for example the spelling mistakes of a city.
    MapValues {
        column: String,
        pairs: Vec<ValuePair>,
    },
    /// Removes the rows with a word for a total at the start of the text, for example `Total` or
    /// `Subtotal North`. A sum counts the values of these rows two times.
    RemoveTotals { column: String },
    /// Runs one SQL `SELECT` query on the rows (spec 11.14). The query reads the rows of the
    /// previous steps as the table `data`, and other datasets of the project with the names in
    /// `tables`. The query cannot read files.
    Sql {
        query: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        tables: Vec<SqlTable>,
    },
}

/// The maximum number of characters in the query of a SQL step.
pub const MAX_SQL_CHARS: usize = 20_000;

/// The maximum number of columns that a split step makes.
pub const MAX_SPLIT_PARTS: u32 = 20;

/// The names of a split into title, given names and surnames have this number of columns or fewer.
pub const MAX_NAME_PARTS: u32 = 3;

/// The maximum number of texts in a step that changes or removes some values.
pub const MAX_MAPPED_VALUES: usize = 1_000;

/// How a split step finds the parts.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SplitMode {
    /// From the start. The last column holds the rest of the text.
    #[default]
    First,
    /// From the end. The first column holds the rest of the text.
    Last,
    /// The name of a person with one surname: `Mary Ann Smith` has the surname `Smith`. Two parts
    /// are the given names and the surname. Three parts start with the title, for example `Dr.`.
    OneSurname,
    /// The name of a person with two surnames, as in Spanish: `Ana López Pérez` has the surnames
    /// `López Pérez`. A name with two words has one surname.
    TwoSurnames,
}

impl SplitMode {
    #[must_use]
    pub const fn is_first(&self) -> bool {
        matches!(self, Self::First)
    }

    /// Tells if the text is the name of a person.
    #[must_use]
    pub const fn is_name(self) -> bool {
        matches!(self, Self::OneSurname | Self::TwoSurnames)
    }
}

/// A text and the text that replaces it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ValuePair {
    pub from: String,
    pub to: String,
}

/// The names of the columns that a split step makes.
#[must_use]
pub fn split_names(column: &str, parts: u32, names: &[String]) -> Vec<String> {
    if names.is_empty() {
        (1..=parts).map(|n| format!("{column}_{n}")).collect()
    } else {
        names.iter().map(|n| n.trim().to_owned()).collect()
    }
}

/// The maximum number of positions in a step that removes rows.
pub const MAX_REMOVED_ROWS: usize = 10_000;

/// The maximum number of values in the list of a filter.
pub const MAX_FILTER_VALUES: usize = 5_000;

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
    /// The last value above the cell that is not null.
    Forward,
    /// The first value below the cell that is not null.
    Backward,
}

/// The case of a change case step.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TextCase {
    Lower,
    Upper,
}

/// Another dataset of the project that a SQL step reads as a table.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SqlTable {
    pub name: String,
    pub dataset_id: DatasetId,
    /// The version to read, see the field of the join step.
    #[serde(default)]
    pub version_id: Option<DatasetVersionId>,
}

impl Step {
    /// The other datasets that the step reads, with the version that each one uses.
    /// A caller can change the version.
    pub fn inputs(&mut self) -> Vec<(DatasetId, &mut Option<DatasetVersionId>)> {
        match self {
            Self::Join {
                dataset_id,
                version_id,
                ..
            }
            | Self::Union {
                dataset_id,
                version_id,
            } => vec![(*dataset_id, version_id)],
            Self::Sql { tables, .. } => tables
                .iter_mut()
                .map(|t| (t.dataset_id, &mut t.version_id))
                .collect(),
            _ => vec![],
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

/// A named formula that makes one value for a group of rows, for example `SUM([Sales])`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Measure {
    pub name: String,
    pub formula: String,
}

/// One result column of an aggregate step.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Aggregation {
    pub function: AggregateFunction,
    /// The column to aggregate, or the name of the measure. `count` does not use a column.
    #[serde(default)]
    pub column: Option<String>,
}

impl Aggregation {
    /// The name of the result column: `count`, the name of the measure, or the column and the
    /// function, for example `price_sum`.
    #[must_use]
    pub fn output_name(&self) -> String {
        match (&self.column, self.function) {
            (Some(measure), AggregateFunction::Measure) => measure.clone(),
            (Some(column), function) if function != AggregateFunction::Count => {
                format!("{column}_{}", function.as_str())
            }
            _ => "count".to_owned(),
        }
    }
}

/// The function of an aggregation. Nulls do not count, except in `count`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AggregateFunction {
    /// The number of rows in the group.
    Count,
    Sum,
    Mean,
    Min,
    Max,
    Median,
    /// The sample standard deviation.
    Std,
    /// The first quartile.
    Q1,
    /// The third quartile.
    Q3,
    /// The number of different values.
    Distinct,
    /// The formula of a measure.
    Measure,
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
            Self::Median => "median",
            Self::Std => "std",
            Self::Q1 => "q1",
            Self::Q3 => "q3",
            Self::Distinct => "distinct",
            Self::Measure => "measure",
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

/// How a step hides a value.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MaskMode {
    /// A code. Equal values get equal codes, so the column can still join and count.
    Code,
    /// Asterisks. The last characters stay, and an email keeps its first character and its host.
    Partial,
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
    /// The cell, as text, does not contain the value. A null cell meets this condition.
    NotContains,
    /// The cell, as text, starts with the value. Case is ignored.
    StartsWith,
    /// The cell, as text, ends with the value. Case is ignored.
    EndsWith,
    /// The cell is in the list of values.
    In,
    /// The cell is not in the list of values. A null cell meets it if the list has no null.
    NotIn,
    IsNull,
    IsNotNull,
}

impl Condition {
    /// Tells if the condition compares the cell with one value.
    #[must_use]
    pub fn needs_value(self) -> bool {
        !matches!(
            self,
            Self::IsNull | Self::IsNotNull | Self::In | Self::NotIn
        )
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
            Step::Drop { columns } | Step::Unpivot { columns, .. } if columns.is_empty() => {
                return Err(invalid(format!(
                    "Step {number}: select one or more columns."
                )));
            }
            Step::Unpivot { name, value, .. }
                if name.trim().is_empty() || value.trim().is_empty() || name == value =>
            {
                return Err(invalid(format!(
                    "Step {number}: enter two different names for the new columns."
                )));
            }
            Step::ParseDate { format, .. } if !format.contains('%') => {
                return Err(invalid(format!(
                    "Step {number}: enter a date format, for example %d/%m/%Y."
                )));
            }
            Step::Split {
                separator,
                parts,
                mode,
                names,
                ..
            } => {
                if separator.is_empty() && !mode.is_name() {
                    return Err(invalid(format!("Step {number}: enter a separator.")));
                }
                let most = if mode.is_name() {
                    MAX_NAME_PARTS
                } else {
                    MAX_SPLIT_PARTS
                };
                if !(2..=most).contains(parts) {
                    return Err(invalid(format!(
                        "Step {number}: this split makes from 2 to {most} columns."
                    )));
                }
                let blank = names.iter().any(|n| n.trim().is_empty());
                if !names.is_empty() && (names.len() != *parts as usize || blank) {
                    return Err(invalid(format!(
                        "Step {number}: enter a name for each new column."
                    )));
                }
            }
            Step::SplitRows { separator, .. } if separator.is_empty() => {
                return Err(invalid(format!("Step {number}: enter a separator.")));
            }
            Step::ParseNumber {
                unit: Some(unit), ..
            } if unit.trim().is_empty() || unit.contains(|c: char| c.is_ascii_digit()) => {
                return Err(invalid(format!(
                    "Step {number}: the unit is a text without digits."
                )));
            }
            Step::BlankValues { values, .. }
                if values.is_empty() || values.len() > MAX_MAPPED_VALUES =>
            {
                return Err(invalid(format!(
                    "Step {number}: enter from 1 to {MAX_MAPPED_VALUES} values."
                )));
            }
            Step::MapValues { pairs, .. }
                if pairs.is_empty() || pairs.len() > MAX_MAPPED_VALUES =>
            {
                return Err(invalid(format!(
                    "Step {number}: enter from 1 to {MAX_MAPPED_VALUES} values."
                )));
            }
            Step::AddIndex { name } if name.trim().is_empty() => {
                return Err(invalid(format!("Step {number}: the new name is empty.")));
            }
            Step::Limit { rows: 0 } | Step::Sample { rows: 0 } => {
                return Err(invalid(format!("Step {number}: keep one or more rows.")));
            }
            Step::RemoveRows { rows } if rows.is_empty() || rows.contains(&0) => {
                return Err(invalid(format!(
                    "Step {number}: enter one or more row numbers, from 1."
                )));
            }
            Step::RemoveRows { rows } if rows.len() > MAX_REMOVED_ROWS => {
                return Err(invalid(format!(
                    "Step {number}: one step can remove a maximum of {MAX_REMOVED_ROWS} rows. Use a filter."
                )));
            }
            Step::SkipRows { first: 0, last: 0 } => {
                return Err(invalid(format!("Step {number}: remove one or more rows.")));
            }
            Step::Filter { values, .. } if values.len() > MAX_FILTER_VALUES => {
                return Err(invalid(format!(
                    "Step {number}: a filter list can have a maximum of {MAX_FILTER_VALUES} values."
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
            Step::Join { steps, .. } if !steps.is_empty() => {
                if steps
                    .iter()
                    .any(|s| matches!(s, Step::Join { .. } | Step::Union { .. } | Step::Sql { .. }))
                {
                    return Err(invalid(format!(
                        "Step {number}: the steps of the other dataset cannot read a third dataset."
                    )));
                }
                validate(steps)?;
            }
            Step::Sql { query, .. } if query.trim().is_empty() => {
                return Err(invalid(format!("Step {number}: enter a SQL query.")));
            }
            Step::Sql { query, .. } if query.chars().count() > MAX_SQL_CHARS => {
                return Err(invalid(format!(
                    "Step {number}: the SQL query has more than {MAX_SQL_CHARS} characters."
                )));
            }
            Step::Aggregate { aggregations, .. } if aggregations.is_empty() => {
                return Err(invalid(format!(
                    "Step {number}: add one or more aggregations."
                )));
            }
            Step::AddColumn { name, .. } if name.trim().is_empty() => {
                return Err(invalid(format!("Step {number}: the new name is empty.")));
            }
            Step::Aggregate {
                aggregations,
                measures,
                ..
            } => {
                for aggregation in aggregations {
                    if aggregation.function == AggregateFunction::Measure
                        && !measures
                            .iter()
                            .any(|m| Some(&m.name) == aggregation.column.as_ref())
                    {
                        let name = aggregation.column.as_deref().unwrap_or_default();
                        return Err(invalid(format!(
                            "Step {number}: the measure `{name}` does not exist."
                        )));
                    }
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
                {"op": "dedupe"},
                {"op": "skip_rows", "last": 1},
                {"op": "promote_header"}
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
        assert_eq!(steps[5], Step::SkipRows { first: 0, last: 1 });
        assert_eq!(steps[6], Step::PromoteHeader);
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
            measures: vec![],
        };
        let err = validate(&[aggregate(AggregateFunction::Mean, None)]).unwrap_err();
        assert_eq!(err.message(), "Step 1: `mean` needs a column.");
        let err = validate(&[aggregate(AggregateFunction::Count, Some("a"))]).unwrap_err();
        assert_eq!(err.message(), "Step 1: `count` does not use a column.");
        let empty = Step::Aggregate {
            by: vec!["a".into()],
            aggregations: vec![],
            measures: vec![],
        };
        assert!(validate(&[empty]).is_err());
        let err = validate(&[aggregate(AggregateFunction::Measure, Some("Total"))]).unwrap_err();
        assert_eq!(err.message(), "Step 1: the measure `Total` does not exist.");
    }

    #[test]
    fn join_and_union_name_their_input() {
        let dataset = DatasetId::new();
        let mut join: Step = serde_json::from_str(&format!(
            r#"{{"op": "join", "dataset_id": "{dataset}", "how": "left",
                "on": [{{"left": "id", "right": "customer_id"}}]}}"#
        ))
        .unwrap();
        assert!(validate(std::slice::from_ref(&join)).is_ok());
        let version = DatasetVersionId::new();
        for (id, input) in join.inputs() {
            assert_eq!((id, *input), (dataset, None));
            *input = Some(version);
        }
        assert_eq!(join.inputs(), [(dataset, &mut Some(version))]);

        let mut union = Step::Union {
            dataset_id: dataset,
            version_id: None,
        };
        assert_eq!(union.inputs().len(), 1);
        assert!(Step::Dedupe { columns: vec![] }.inputs().is_empty());

        let no_keys = Step::Join {
            dataset_id: dataset,
            version_id: None,
            how: JoinKind::Inner,
            on: vec![],
            prefix: None,
            steps: vec![],
        };
        let err = validate(&[no_keys]).unwrap_err();
        assert_eq!(err.message(), "Step 1: add one or more key columns.");

        let nested = Step::Join {
            dataset_id: dataset,
            version_id: None,
            how: JoinKind::Inner,
            on: vec![JoinKey {
                left: "a".into(),
                right: "a".into(),
            }],
            prefix: None,
            steps: vec![union],
        };
        let err = validate(&[nested]).unwrap_err();
        assert_eq!(
            err.message(),
            "Step 1: the steps of the other dataset cannot read a third dataset."
        );
    }

    #[test]
    fn validation_names_the_wrong_step() {
        let filter = Step::Filter {
            column: "a".into(),
            condition: Condition::Equals,
            value: None,
            values: vec![],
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
        assert!(validate(&[Step::RemoveRows { rows: vec![] }]).is_err());
        assert!(validate(&[Step::RemoveRows { rows: vec![2, 0] }]).is_err());
        assert!(validate(&[Step::SkipRows { first: 0, last: 0 }]).is_err());
        let many = vec![Step::Dedupe { columns: vec![] }; MAX_STEPS + 1];
        assert!(validate(&many).is_err());
    }

    #[test]
    fn a_split_checks_its_mode_and_its_names() {
        let old: Step = serde_json::from_str(
            r#"{"op": "split", "column": "code", "separator": "-", "parts": 2}"#,
        )
        .unwrap();
        assert!(validate(std::slice::from_ref(&old)).is_ok());
        assert_eq!(
            serde_json::to_string(&old).unwrap(),
            r#"{"op":"split","column":"code","separator":"-","parts":2}"#,
            "a recipe of an older version keeps its text"
        );
        let split = |separator: &str, parts, mode, names: &[&str]| {
            validate(&[Step::Split {
                column: "name".into(),
                separator: separator.into(),
                parts,
                mode,
                names: names.iter().map(|n| (*n).to_owned()).collect(),
                remove: false,
            }])
        };
        assert!(split("", 2, SplitMode::TwoSurnames, &["Name", "Surname"]).is_ok());
        assert!(split("", 2, SplitMode::First, &[]).is_err());
        assert!(split("", 4, SplitMode::OneSurname, &[]).is_err());
        assert!(split(",", 2, SplitMode::Last, &["Only one"]).is_err());
        assert!(split(",", 2, SplitMode::Last, &["a", " "]).is_err());
        assert_eq!(split_names("name", 2, &[]), ["name_1", "name_2"]);
        assert_eq!(split_names("name", 1, &[" Name ".to_owned()]), ["Name"]);
        for step in [
            Step::SplitRows {
                column: "a".into(),
                separator: String::new(),
            },
            Step::BlankValues {
                column: "a".into(),
                values: vec![],
            },
            Step::MapValues {
                column: "a".into(),
                pairs: vec![],
            },
            Step::ParseNumber {
                column: "a".into(),
                decimal_comma: false,
                unit: Some(" ".into()),
            },
        ] {
            assert!(validate(&[step]).is_err());
        }
    }
}
