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
    /// Sorts the rows on one or more columns. Nulls go last. Rows with equal values keep their order.
    Sort {
        column: String,
        descending: bool,
        /// The next columns, for the rows with equal values in the columns before.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        then: Vec<SortKey>,
    },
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
        /// The datasets can have different columns. A column that only one of them has is null in
        /// the rows of the other. The new columns go after the columns of this dataset.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        fill: bool,
        /// A text column that tells the origin of each row.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        source: Option<RowSource>,
    },
    /// Replaces the null values of a column (spec 11.12). The column keeps its type.
    FillNull {
        column: String,
        strategy: FillStrategy,
        /// A mean or a median of a whole-number column goes to the nearest whole number.
        /// A half goes away from zero. Without it, Datara removes the decimals.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        round: bool,
        /// The new value of the `value` strategy. The other strategies do not use it.
        #[serde(default)]
        value: Option<String>,
        /// The rows with equal values in these columns are a group. Each null cell gets the value
        /// of its group. The `value` strategy ignores the groups.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        by: Vec<String>,
        /// More groups: the ranges of number columns.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        bands: Vec<Band>,
        /// What a group without a value gets. No value is `overall`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fallback: Option<Fallback>,
        /// The name of a new Boolean column that is true where the step filled a cell.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        flag: Option<String>,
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
    /// Finds the finite values of a number column that are far from the others, and removes their
    /// rows or does another `action`. Null, NaN and infinity are not outliers.
    RemoveOutliers {
        column: String,
        /// No value is `iqr`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        method: Option<OutlierMethod>,
        /// The distance from which a value is an outlier, see [`OutlierMethod::limit`].
        #[serde(default, skip_serializing_if = "Option::is_none")]
        limit: Option<String>,
        /// No value is `remove`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        action: Option<OutlierAction>,
        /// The limits come from the rows with equal values in these columns.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        by: Vec<String>,
        /// The name of the new column of the action `flag`. No value is `<column>_outlier`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
    },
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
    /// Keeps at most `rows` rows. Without a seed, there is an equal distance between them. With a
    /// seed, they are random, and the same seed always gives the same rows.
    Sample {
        rows: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        seed: Option<u32>,
        /// Each group of equal values in these columns keeps its share of the rows.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        by: Vec<String>,
    },
    /// Keeps a random part of the rows: the positions from `from` to `to`, in percent, of a random
    /// order that the seed gives. The rows keep their order in the table. Parts with the same seed
    /// and the same `by` never share a row, and the parts from 0 to 100 are the complete table.
    Partition {
        from: u32,
        to: u32,
        seed: u32,
        /// Each group of equal values in these columns has the same share of the part.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        by: Vec<String>,
    },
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
    /// Makes one row for each group of the `rows` columns, and one column for each of the `values`
    /// of `column`. Each cell has the summary of `value`. A value that is not in the list has no
    /// column, so the columns of the result do not depend on the data.
    Pivot {
        rows: Vec<String>,
        column: String,
        values: Vec<String>,
        /// The column to summarize. `count` does not use it.
        #[serde(default)]
        value: String,
        function: AggregateFunction,
    },
    /// Adds a column with a calculation on the near rows or on the rows of a group. The rows keep
    /// their order in the table.
    Window {
        name: String,
        function: WindowFunction,
        /// The column of the calculation. `row_number` does not use it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        column: Option<String>,
        /// The rows with equal values in these columns are a group.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        by: Vec<String>,
        /// The column that gives the order of the rows for the calculation. No value is the order
        /// of the table. `rank`, `dense_rank` and `share_of_total` do not use it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        order_by: Option<String>,
        /// The largest value is the first one, in `order_by` or in the values of a rank.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        descending: bool,
        /// The distance in rows of `lag`, `lead`, `difference` and `percent_change` (1 if it is not
        /// there), or the number of rows of `moving_average` and `moving_sum` (3).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        size: Option<u32>,
    },
    /// Adds a text column with the range of each number, for example `18-30`. An edge belongs to
    /// the upper range.
    Bin {
        column: String,
        name: String,
        method: BinMethod,
        /// The number of ranges of `width` and `quantile`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        count: Option<u32>,
        /// The numbers between the ranges of `edges`, from small to large. There is also a range
        /// under the first one and a range over the last one.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        edges: Vec<String>,
        /// The names of the ranges. With no names, Datara writes the numbers.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        labels: Vec<String>,
    },
    /// Changes categories to numbers for a model. The list has the known categories, so new data
    /// give the same columns.
    Encode {
        column: String,
        how: EncodeMode,
        values: Vec<String>,
        /// Removes the column. The new columns take its position.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        remove: bool,
    },
    /// Changes the scale of a number column. With a `name`, the result is a new column.
    Scale {
        column: String,
        how: ScaleMode,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
    },
    /// Adds a column with the part of a text that fits a regular expression: its first group, or
    /// the complete match. A text that does not fit gives null.
    Extract {
        column: String,
        pattern: String,
        name: String,
    },
    /// Changes each part of a text that fits a regular expression. `$1` in `to` is the first group.
    ReplacePattern {
        column: String,
        pattern: String,
        #[serde(default)]
        to: String,
    },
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

/// The maximum number of columns that a pivot or an encode step makes.
pub const MAX_VALUE_COLUMNS: usize = 200;

/// The maximum number of characters in a regular expression.
pub const MAX_PATTERN_CHARS: usize = 1_000;

/// The maximum number of columns after the first one in a sort.
pub const MAX_SORT_KEYS: usize = 20;

/// The maximum number of ranges of a bin step.
pub const MAX_BINS: u32 = 100;

/// The maximum number of rows of a calculation on near rows.
pub const MAX_WINDOW: u32 = 100_000;

/// The next column of a sort.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SortKey {
    pub column: String,
    #[serde(default)]
    pub descending: bool,
}

/// The column of a union with the origin of each row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RowSource {
    /// The name of the new column.
    pub name: String,
    /// The text for the rows of this dataset.
    pub this: String,
    /// The text for the rows of the other dataset.
    pub other: String,
}

/// A number column that a step cuts into ranges. An edge belongs to the upper range. The values
/// under the first edge, the values over the last edge and the null cells are groups too.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Band {
    pub column: String,
    /// Numbers from small to large.
    pub edges: Vec<String>,
}

/// What a group without a value gets.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Fallback {
    /// The value that the complete column gives.
    Overall,
    /// Nothing: the cells stay null.
    Blank,
}

/// How a step finds the values that are far from the others.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OutlierMethod {
    /// More than `limit` interquartile ranges below the first quartile or above the third one.
    #[default]
    Iqr,
    /// More than `limit` standard deviations from the mean.
    #[serde(rename = "zscore")]
    ZScore,
    /// The modified z-score: the distance from the median, measured with the median of the
    /// distances. A few very large values do not change it. If more than half of the values are
    /// equal, that median is 0 and the column has no outliers.
    Mad,
    /// The `limit` percent of the smallest values and the `limit` percent of the largest values.
    Percentile,
}

impl OutlierMethod {
    /// The usual limit.
    #[must_use]
    pub const fn limit(self) -> f64 {
        match self {
            Self::Iqr => 1.5,
            Self::ZScore => 3.0,
            Self::Mad => 3.5,
            Self::Percentile => 1.0,
        }
    }
}

/// What a step does with an outlier.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OutlierAction {
    /// Removes the row.
    #[default]
    Remove,
    /// Changes the value to the nearest limit.
    Cap,
    /// Makes the cell null.
    Blank,
    /// Adds a Boolean column that is true for an outlier.
    Flag,
}

/// A calculation on the near rows or on the rows of a group.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WindowFunction {
    /// The position of the value. Equal values have the same position, and the next one skips.
    Rank,
    /// Like `rank`, but the next position does not skip.
    DenseRank,
    /// The number of the row, from 1.
    RowNumber,
    /// The value of a row before.
    Lag,
    /// The value of a row after.
    Lead,
    /// The value minus the value of a row before. Dates give days.
    Difference,
    /// The change from the value of a row before: 0.25 is 25% more. A division by zero gives null.
    PercentChange,
    /// The sum from the first row to this one. A null cell adds nothing.
    RunningTotal,
    /// The mean of this row and the rows before it. The first rows use the rows that they have.
    MovingAverage,
    /// The sum of this row and the rows before it.
    MovingSum,
    /// The value divided by the sum of the group.
    ShareOfTotal,
}

impl WindowFunction {
    /// Tells if the function uses the field `size`.
    #[must_use]
    pub const fn has_size(self) -> bool {
        matches!(
            self,
            Self::Lag
                | Self::Lead
                | Self::Difference
                | Self::PercentChange
                | Self::MovingAverage
                | Self::MovingSum
        )
    }
}

/// How a bin step finds the edges of its ranges.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BinMethod {
    /// Ranges with the same width, from the smallest to the largest value.
    Width,
    /// Ranges with the same number of rows. Equal values are always in the same range.
    Quantile,
    /// The edges of the step.
    Edges,
}

/// How an encode step writes the categories.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EncodeMode {
    /// One column for each value, `<column>_<value>`, with 1 or 0.
    OneHot,
    /// One column, `<column>_code`, with the position of the value in the list, from 0. A value
    /// that is not in the list gives null.
    Ordinal,
}

/// The new scale of a number column.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ScaleMode {
    /// Minus the mean, divided by the standard deviation.
    Standard,
    /// From 0 to 1.
    MinMax,
    /// Minus the median, divided by the interquartile range.
    Robust,
    /// The natural logarithm. A value that is not larger than 0 gives null.
    Log,
}

/// Reads the edges of ranges: numbers from small to large.
pub fn numbers(edges: &[String]) -> Result<Vec<f64>, String> {
    let read: Vec<f64> = edges
        .iter()
        .map(|e| number(e).ok_or_else(|| format!("`{e}` is not a number.")))
        .collect::<Result<_, _>>()?;
    if read.is_empty() {
        return Err("enter one or more limits between the ranges.".to_owned());
    }
    if read.windows(2).any(|pair| pair[0] >= pair[1]) {
        return Err("write the limits from small to large.".to_owned());
    }
    Ok(read)
}

/// Reads a finite number.
#[must_use]
pub fn number(text: &str) -> Option<f64> {
    text.trim().parse().ok().filter(|n: &f64| n.is_finite())
}

/// How a fill step finds the new value of the null cells.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FillStrategy {
    /// The value of the step.
    Value,
    /// The mean of the column. A number column only. An integer column gets the mean without its decimals, or the nearest integer with `round`.
    Mean,
    /// The median of the column. A number column only.
    Median,
    /// The most frequent value of the column.
    Mode,
    /// The last value above the cell that is not null.
    Forward,
    /// The first value below the cell that is not null.
    Backward,
    /// The value on the straight line between the near values above and below. A number or a date
    /// column only. The null cells before the first value and after the last value stay null. An
    /// integer column gets the nearest integer.
    Interpolate,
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
                ..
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
    /// All the rows of the two datasets. A row without a match gets nulls.
    Full,
    /// Only the rows of this dataset with a match. The step adds no columns and repeats no rows.
    Semi,
    /// Only the rows of this dataset without a match. The step adds no columns.
    Anti,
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
            Step::Limit { rows: 0 } | Step::Sample { rows: 0, .. } => {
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
            Step::FillNull { bands, flag, .. } => {
                for band in bands {
                    numbers(&band.edges).map_err(|e| invalid(format!("Step {number}: {e}")))?;
                }
                named(number, flag.as_deref())?;
            }
            Step::Sort { then, .. } if then.len() > MAX_SORT_KEYS => {
                return Err(invalid(format!(
                    "Step {number}: a sort can have a maximum of {MAX_SORT_KEYS} more columns."
                )));
            }
            Step::Union {
                source: Some(source),
                ..
            } => named(number, Some(&source.name))?,
            Step::RemoveOutliers {
                method,
                limit: Some(limit),
                ..
            } if !limit_is_valid(method.unwrap_or_default(), limit) => {
                return Err(invalid(format!(
                    "Step {number}: the limit is a number larger than 0. For the percentiles, it is less than 50."
                )));
            }
            Step::RemoveOutliers { name, .. } | Step::Scale { name, .. } => {
                named(number, name.as_deref())?;
            }
            Step::Partition { from, to, .. } if from >= to || *to > 100 => {
                return Err(invalid(format!(
                    "Step {number}: a part goes from a smaller to a larger percent, from 0 to 100."
                )));
            }
            Step::Pivot { rows, .. } if rows.is_empty() => {
                return Err(invalid(format!(
                    "Step {number}: select one or more columns for the rows."
                )));
            }
            Step::Pivot {
                function: AggregateFunction::Measure,
                ..
            } => {
                return Err(invalid(format!(
                    "Step {number}: a pivot cannot use a measure."
                )));
            }
            Step::Pivot { values, .. }
            | Step::Encode {
                values,
                how: EncodeMode::OneHot,
                ..
            } if values.is_empty() || values.len() > MAX_VALUE_COLUMNS => {
                return Err(invalid(format!(
                    "Step {number}: select from 1 to {MAX_VALUE_COLUMNS} values."
                )));
            }
            Step::Encode { values, .. }
                if values.is_empty() || values.len() > MAX_MAPPED_VALUES =>
            {
                return Err(invalid(format!(
                    "Step {number}: select from 1 to {MAX_MAPPED_VALUES} values."
                )));
            }
            Step::Window {
                name,
                function,
                column,
                size,
                ..
            } => {
                named(number, Some(name))?;
                if column.is_none() && *function != WindowFunction::RowNumber {
                    return Err(invalid(format!(
                        "Step {number}: select the column of the calculation."
                    )));
                }
                if size.is_some_and(|size| size == 0 || size > MAX_WINDOW) {
                    return Err(invalid(format!(
                        "Step {number}: the number of rows is from 1 to {MAX_WINDOW}."
                    )));
                }
            }
            Step::Bin {
                name,
                method,
                count,
                edges,
                labels,
                ..
            } => {
                named(number, Some(name))?;
                let ranges = if *method == BinMethod::Edges {
                    numbers(edges)
                        .map_err(|e| invalid(format!("Step {number}: {e}")))?
                        .len()
                        + 1
                } else {
                    let count = count.unwrap_or(0);
                    if !(2..=MAX_BINS).contains(&count) {
                        return Err(invalid(format!(
                            "Step {number}: make from 2 to {MAX_BINS} ranges."
                        )));
                    }
                    count as usize
                };
                if !labels.is_empty() && labels.len() != ranges {
                    return Err(invalid(format!(
                        "Step {number}: the step makes {ranges} ranges. Write a name for each one."
                    )));
                }
            }
            Step::Extract { name, pattern, .. } => {
                named(number, Some(name))?;
                patterned(number, pattern)?;
            }
            Step::ReplacePattern { pattern, .. } => patterned(number, pattern)?,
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

/// Checks the name of a new column.
fn named(step: usize, name: Option<&str>) -> Result<(), DomainError> {
    if name.is_some_and(|n| n.trim().is_empty()) {
        return Err(invalid(format!("Step {step}: the new name is empty.")));
    }
    Ok(())
}

fn patterned(step: usize, pattern: &str) -> Result<(), DomainError> {
    if pattern.is_empty() || pattern.chars().count() > MAX_PATTERN_CHARS {
        return Err(invalid(format!(
            "Step {step}: enter a pattern with a maximum of {MAX_PATTERN_CHARS} characters."
        )));
    }
    Ok(())
}

fn limit_is_valid(method: OutlierMethod, limit: &str) -> bool {
    let most = if method == OutlierMethod::Percentile {
        50.0
    } else {
        f64::INFINITY
    };
    number(limit).is_some_and(|n| n > 0.0 && n < most)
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
            fill: false,
            source: None,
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

    #[test]
    fn a_recipe_of_an_older_version_keeps_its_text() {
        let dataset = DatasetId::new();
        for old in [
            r#"{"op":"sort","column":"a","descending":true}"#.to_owned(),
            r#"{"op":"sample","rows":10}"#.to_owned(),
            r#"{"op":"remove_outliers","column":"a"}"#.to_owned(),
            r#"{"op":"fill_null","column":"a","strategy":"mean","value":null}"#.to_owned(),
            format!(r#"{{"op":"union","dataset_id":"{dataset}","version_id":null}}"#),
        ] {
            let step: Step = serde_json::from_str(&old).unwrap();
            assert!(validate(std::slice::from_ref(&step)).is_ok(), "{old}");
            assert_eq!(serde_json::to_string(&step).unwrap(), old);
        }
    }

    #[test]
    fn the_options_of_the_preparation_steps_are_checked() {
        let check = |text: &str| {
            let step: Step = serde_json::from_str(text).unwrap();
            // The text of a step must not lose an option.
            let written = serde_json::to_value(&step).unwrap();
            let read: serde_json::Value = serde_json::from_str(text).unwrap();
            for (key, value) in read.as_object().unwrap() {
                assert_eq!(&written[key], value, "{text}");
            }
            validate(&[step]).map_err(|e| e.message().to_owned())
        };
        for good in [
            r#"{"op":"fill_null","column":"a","strategy":"interpolate","by":["g"],"bands":[{"column":"age","edges":["0","18"]}],"fallback":"blank","flag":"filled"}"#,
            r#"{"op":"remove_outliers","column":"a","method":"zscore","limit":"2.5","action":"cap","by":["g"]}"#,
            r#"{"op":"remove_outliers","column":"a","method":"percentile","limit":"5","action":"flag","name":"far"}"#,
            r#"{"op":"sort","column":"a","descending":false,"then":[{"column":"b","descending":true}]}"#,
            r#"{"op":"pivot","rows":["a"],"column":"b","values":["x"],"value":"c","function":"sum"}"#,
            r#"{"op":"window","name":"n","function":"lag","column":"a","by":["g"],"order_by":"d","descending":true,"size":2}"#,
            r#"{"op":"window","name":"n","function":"row_number"}"#,
            r#"{"op":"bin","column":"a","name":"n","method":"edges","edges":["18","30"],"labels":["x","y","z"]}"#,
            r#"{"op":"bin","column":"a","name":"n","method":"quantile","count":4}"#,
            r#"{"op":"encode","column":"a","how":"one_hot","values":["x"],"remove":true}"#,
            r#"{"op":"scale","column":"a","how":"min_max","name":"n"}"#,
            r#"{"op":"extract","column":"a","pattern":"\\d+","name":"n"}"#,
            r#"{"op":"replace_pattern","column":"a","pattern":"\\s+","to":" "}"#,
            r#"{"op":"sample","rows":5,"seed":7,"by":["g"]}"#,
            r#"{"op":"partition","from":0,"to":80,"seed":42,"by":["g"]}"#,
        ] {
            assert_eq!(check(good), Ok(()), "{good}");
        }
        for (bad, message) in [
            (
                r#"{"op":"fill_null","column":"a","strategy":"mean","bands":[{"column":"age","edges":["18","0"]}]}"#,
                "write the limits from small to large.",
            ),
            (
                r#"{"op":"fill_null","column":"a","strategy":"mean","flag":" "}"#,
                "the new name is empty.",
            ),
            (
                r#"{"op":"remove_outliers","column":"a","method":"percentile","limit":"50"}"#,
                "the limit is a number larger than 0. For the percentiles, it is less than 50.",
            ),
            (
                r#"{"op":"pivot","rows":["a"],"column":"b","values":[],"value":"c","function":"sum"}"#,
                "select from 1 to 200 values.",
            ),
            (
                r#"{"op":"window","name":"n","function":"rank"}"#,
                "select the column of the calculation.",
            ),
            (
                r#"{"op":"bin","column":"a","name":"n","method":"width","count":3,"labels":["x"]}"#,
                "the step makes 3 ranges. Write a name for each one.",
            ),
            (
                r#"{"op":"bin","column":"a","name":"n","method":"edges","edges":["x"]}"#,
                "`x` is not a number.",
            ),
            (
                r#"{"op":"extract","column":"a","pattern":"","name":"n"}"#,
                "enter a pattern with a maximum of 1000 characters.",
            ),
            (
                r#"{"op":"partition","from":80,"to":80,"seed":1}"#,
                "a part goes from a smaller to a larger percent, from 0 to 100.",
            ),
        ] {
            assert_eq!(check(bad), Err(format!("Step 1: {message}")), "{bad}");
        }
    }
}
