//! The profile of a dataset version: statistics for each column (spec 11.12).

use serde::{Deserialize, Serialize};

use super::transform::SplitMode;

/// Changes when a profile gets new facts.
pub const PROFILE_VERSION: u32 = 2;

/// The maximum number of columns in a profile. Wider datasets get a profile of their first columns.
pub const MAX_PROFILE_COLUMNS: usize = 200;

/// The maximum number of frequent values in a column profile.
pub const TOP_VALUES: usize = 10;

/// A text column with more different values than this is not a list of categories.
pub const MAX_CATEGORIES: u64 = 1_000;

/// The maximum number of spelling mistakes in a column profile.
pub const MAX_TYPOS: usize = 50;

/// The number of bins in the histogram of a numeric column.
pub const HISTOGRAM_BINS: usize = 20;

/// The maximum number of number columns in the correlation matrix.
pub const MAX_CORRELATION_COLUMNS: usize = 20;

/// The statistics of one dataset version. A version does not change, so its profile stays valid.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DatasetProfile {
    /// [`PROFILE_VERSION`] of the Datara that made the profile. Datara makes an older one again.
    #[serde(default)]
    pub version: u32,
    pub row_count: u64,
    /// The number of rows that are equal to an earlier row in all columns.
    pub duplicate_rows: u64,
    /// The profiles of the first [`MAX_PROFILE_COLUMNS`] columns, in schema order.
    pub columns: Vec<ColumnProfile>,
    /// The Pearson correlation of each pair of the first [`MAX_CORRELATION_COLUMNS`] number columns.
    /// Each pair occurs one time, in schema order.
    pub correlations: Vec<Correlation>,
}

/// The Pearson correlation of two number columns, from the rows where both values are finite.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Correlation {
    pub left: String,
    pub right: String,
    /// `None` if a column has no variance or there are fewer than two rows.
    pub value: Option<f64>,
}

/// The statistics of one column. Null values are not in the counts of values.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ColumnProfile {
    pub name: String,
    pub data_type: String,
    pub null_count: u64,
    /// The number of different values that are not null.
    pub distinct_count: u64,
    /// The smallest value as text. `None` for a column with no values or no order.
    pub min: Option<String>,
    /// The largest value as text. `None` for a column with no values or no order.
    pub max: Option<String>,
    /// The number of text values that start or end with white space. 0 for other types.
    pub whitespace_count: u64,
    /// The number of text values that differ from another value only in case, accents and white
    /// space. 0 for other types and for columns with many different values.
    #[serde(default)]
    pub variant_count: u64,
    /// The number of text values that start with a word for a total. 0 for other types.
    #[serde(default)]
    pub total_count: u64,
    /// The number of finite values outside the IQR fences: below Q1 - 1.5 IQR or above Q3 + 1.5 IQR.
    /// 0 for other types.
    pub outlier_count: u64,
    /// The statistics of a numeric column. `None` for other types.
    pub numeric: Option<NumericStats>,
    /// The most frequent values, most frequent first. Equal counts are in value order.
    pub top_values: Vec<ValueCount>,
    /// The histogram of a numeric column. Empty for other types and for columns with no values.
    pub histogram: Vec<HistogramBin>,
    /// The type that the text values of a text column have. `None` for other columns and for a
    /// profile of an older version of Datara.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hint: Option<TextHint>,
    /// The texts of the column that mean a blank, for example `N/A`, with their number of rows.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub placeholders: Vec<ValueCount>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub typos: Vec<Typo>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub split: Option<SplitHint>,
}

/// How to read the text values of a column that holds dates or numbers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum TextHint {
    /// Dates in a strftime format.
    Date {
        format: String,
        /// The format that also fits when the day and the month can change places.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        other: Option<String>,
    },
    /// Numbers with currency symbols, separators, a percent sign or a unit.
    Number {
        decimal_comma: bool,
        /// The unit after each number, for example `kg`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        unit: Option<String>,
        /// The number of values that are not numbers.
        #[serde(default)]
        misfits: u64,
        /// Some of the values that are not numbers.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        examples: Vec<String>,
    },
}

/// How to divide the values of a text column that holds more than one fact.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum SplitHint {
    /// The text has the same parts in almost all rows, for example `Cali - Valle`, or it is the
    /// name of a person.
    Columns {
        separator: String,
        mode: SplitMode,
        /// The names of the new columns.
        names: Vec<String>,
        /// A text of the column and its parts.
        example: String,
        example_parts: Vec<String>,
    },
    /// The text is a list with a different length in each row, for example `Action, Comedy`.
    Rows { separator: String, example: String },
}

/// A text that is probably a spelling mistake of a more frequent text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Typo {
    pub from: String,
    pub to: String,
    /// The number of rows with the mistake.
    pub count: u64,
}

/// The statistics of the finite values of a numeric column. A field is `None` if there are no finite values.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NumericStats {
    pub mean: Option<f64>,
    /// The sample standard deviation. `None` for fewer than two values.
    pub std: Option<f64>,
    pub q1: Option<f64>,
    pub median: Option<f64>,
    pub q3: Option<f64>,
}

/// A value and the number of rows that have it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ValueCount {
    pub value: String,
    pub count: u64,
}

/// The number of values from `start` to `end`. The last bin includes `end`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HistogramBin {
    pub start: f64,
    pub end: f64,
    pub count: u64,
}
