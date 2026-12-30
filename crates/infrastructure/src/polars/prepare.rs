//! The preparation steps with options: groups, outliers, pivots, calculations on near rows, ranges,
//! codes, scales, patterns and random parts. An error is a text without the step number.

use std::collections::HashMap;

use datara_domain::dataset::transform::{
    AggregateFunction, Band, BinMethod, EncodeMode, Fallback, FillStrategy, OutlierAction,
    OutlierMethod, ScaleMode, WindowFunction, number, numbers,
};
use polars::prelude::*;

use super::transform::literal;

/// The temporary columns of the steps that select random rows.
const ROW: &str = "__datara_row";
const KEY: &str = "__datara_key";
const PLACE: &str = "__datara_place";

pub(super) fn dtype(schema: &Schema, name: &str) -> Result<DataType, String> {
    schema
        .get(name)
        .cloned()
        .ok_or_else(|| format!("the column `{name}` does not exist."))
}

pub(super) fn is_number(schema: &Schema, name: &str) -> Result<DataType, String> {
    let column_type = dtype(schema, name)?;
    if column_type.is_primitive_numeric() {
        Ok(column_type)
    } else {
        Err(format!("the column `{name}` is not a number column."))
    }
}

pub(super) fn is_text(schema: &Schema, name: &str) -> Result<(), String> {
    match dtype(schema, name)? {
        DataType::String => Ok(()),
        _ => Err(format!("the column `{name}` is not a text column.")),
    }
}

pub(super) fn is_free(schema: &Schema, name: &str) -> Result<(), String> {
    if schema.contains(name) {
        Err(format!("the column `{name}` already exists."))
    } else {
        Ok(())
    }
}

/// The value as a filter reads it, with the type of the column.
fn typed(value: &str, column_type: &DataType) -> Result<Expr, String> {
    literal(value, column_type)
        .ok_or_else(|| format!("the value `{value}` is not a valid {column_type:?}."))
}

/// The columns that make the groups.
fn keys(schema: &Schema, by: &[String]) -> Result<Vec<Expr>, String> {
    by.iter()
        .map(|name| dtype(schema, name).map(|_| col(name.as_str())))
        .collect()
}

/// Calculates a value in each group. With no groups, it uses the complete column.
fn within(value: Expr, groups: &[Expr]) -> Result<Expr, String> {
    if groups.is_empty() {
        Ok(value)
    } else {
        value.over(groups).map_err(|e| e.to_string())
    }
}

/// The finite values of a number column. A summary of them is not NaN or infinity.
fn finite(x: &Expr) -> Expr {
    x.clone().filter(x.clone().is_finite())
}

fn quantile(values: &Expr, share: f64) -> Expr {
    values.clone().quantile(lit(share), QuantileMethod::Linear)
}

/// The options of the step `fill_null`.
pub(super) struct Fill<'a> {
    pub column: &'a str,
    pub strategy: FillStrategy,
    pub round: bool,
    pub value: Option<&'a str>,
    pub by: &'a [String],
    pub bands: &'a [Band],
    pub fallback: Option<Fallback>,
    pub flag: Option<&'a str>,
}

pub(super) fn fill(frame: LazyFrame, schema: &Schema, options: &Fill) -> Result<LazyFrame, String> {
    let column_type = dtype(schema, options.column)?;
    let cell = col(options.column);
    let mut groups = keys(schema, options.by)?;
    for band in options.bands {
        is_number(schema, &band.column)?;
        let x = col(band.column.as_str());
        // The number of edges that are not larger than the value. A null value stays null.
        let range = numbers(&band.edges)?
            .into_iter()
            .map(|edge| x.clone().gt_eq(lit(edge)).cast(DataType::Int32))
            .reduce(|a, b| a + b);
        groups.extend(range);
    }
    // The value of each row for its null cell, before the type of the column.
    let candidate = match options.strategy {
        FillStrategy::Value => {
            groups.clear();
            typed(options.value.unwrap_or_default(), &column_type)?
        }
        FillStrategy::Mean => {
            is_number(schema, options.column)?;
            cell.clone().mean()
        }
        FillStrategy::Median => {
            is_number(schema, options.column)?;
            cell.clone().median()
        }
        FillStrategy::Mode => cell.clone().drop_nulls().mode(true).first(),
        FillStrategy::Forward => cell
            .clone()
            .fill_null_with_strategy(FillNullStrategy::Forward(None)),
        FillStrategy::Backward => cell
            .clone()
            .fill_null_with_strategy(FillNullStrategy::Backward(None)),
        FillStrategy::Interpolate => {
            let line = cell.clone().interpolate(InterpolationMethod::Linear);
            if column_type.is_integer() {
                line.round(0, RoundMode::HalfAwayFromZero)
            } else if column_type.is_float() || column_type.is_temporal() {
                line
            } else {
                return Err(format!(
                    "the column `{}` is not a number or date column.",
                    options.column
                ));
            }
        }
    };
    let average = matches!(options.strategy, FillStrategy::Mean | FillStrategy::Median);
    // The cast to a whole-number type removes the decimals, so round before it.
    let candidate = if options.round && average && column_type.is_integer() {
        candidate.round(0, RoundMode::HalfAwayFromZero)
    } else {
        candidate
    };
    let mut new = within(candidate.clone(), &groups)?;
    if !groups.is_empty() && options.fallback != Some(Fallback::Blank) {
        let empty = within(cell.clone().count(), &groups)?.eq(lit(0));
        new = when(empty).then(candidate).otherwise(new);
    }
    let filled = cell.clone().fill_null(new.cast(column_type));
    let mut columns = vec![filled.clone()];
    if let Some(flag) = options.flag {
        is_free(schema, flag)?;
        columns.push(cell.is_null().and(filled.is_not_null()).alias(flag));
    }
    Ok(frame.with_columns(columns))
}

/// The options of the step `remove_outliers`.
pub(super) struct Outliers<'a> {
    pub column: &'a str,
    pub method: OutlierMethod,
    pub limit: Option<&'a str>,
    pub action: OutlierAction,
    pub by: &'a [String],
    pub name: Option<&'a str>,
}

pub(super) fn outliers(
    frame: LazyFrame,
    schema: &Schema,
    options: &Outliers,
) -> Result<LazyFrame, String> {
    let column_type = is_number(schema, options.column)?;
    let limit = match options.limit {
        Some(text) => number(text).ok_or_else(|| format!("`{text}` is not a number."))?,
        None => options.method.limit(),
    };
    let x = col(options.column).cast(DataType::Float64);
    let values = finite(&x);
    // Values that are all equal have a spread of 0, and none of them is an outlier.
    let spread = |spread: Expr| {
        when(spread.clone().gt(lit(0.0)))
            .then(spread)
            .otherwise(lit(NULL))
    };
    let (low, high) = match options.method {
        // Keep the same rule as the outlier count of the profile.
        OutlierMethod::Iqr => {
            let (q1, q3) = (quantile(&values, 0.25), quantile(&values, 0.75));
            let iqr = q3.clone() - q1.clone();
            (q1 - lit(limit) * iqr.clone(), q3 + lit(limit) * iqr)
        }
        OutlierMethod::ZScore => {
            let distance = lit(limit) * spread(values.clone().std(1));
            let mean = values.mean();
            (mean.clone() - distance.clone(), mean + distance)
        }
        OutlierMethod::Mad => {
            let median = values.clone().median();
            let mad = (values - median.clone()).abs().median();
            // 0.6745 makes the measure equal to the standard deviation of normal data.
            let distance = lit(limit / 0.6745) * spread(mad);
            (median.clone() - distance.clone(), median + distance)
        }
        OutlierMethod::Percentile => (
            quantile(&values, limit / 100.0),
            quantile(&values, 1.0 - limit / 100.0),
        ),
    };
    let groups = keys(schema, options.by)?;
    let (low, high) = (within(low, &groups)?, within(high, &groups)?);
    let under = x.clone().lt(low.clone());
    let over = x.clone().gt(high.clone());
    let outlier = under
        .clone()
        .or(over)
        .and(x.is_finite())
        .fill_null(lit(false));
    let cell = col(options.column);
    let change = |new: Expr| {
        when(outlier.clone())
            .then(new.cast(column_type.clone()))
            .otherwise(cell.clone())
            .alias(options.column)
    };
    Ok(match options.action {
        OutlierAction::Remove => frame.filter(outlier.not()),
        OutlierAction::Blank => frame.with_column(change(lit(NULL))),
        OutlierAction::Cap => {
            // The nearest integer inside the limits, so the same step finds no more outliers.
            let (low, high) = if column_type.is_integer() {
                (low.ceil(), high.floor())
            } else {
                (low, high)
            };
            frame.with_column(change(when(under).then(low).otherwise(high)))
        }
        OutlierAction::Flag => {
            let name = options
                .name
                .map_or_else(|| format!("{}_outlier", options.column), str::to_owned);
            is_free(schema, &name)?;
            frame.with_column(outlier.alias(name))
        }
    })
}

/// Checks that a summary can read the column.
pub(super) fn can_summarize(
    schema: &Schema,
    function: AggregateFunction,
    column: &str,
) -> Result<(), String> {
    let column_type = dtype(schema, column)?;
    match function {
        AggregateFunction::Count
        | AggregateFunction::Min
        | AggregateFunction::Max
        | AggregateFunction::Distinct => Ok(()),
        _ if column_type.is_primitive_numeric() => Ok(()),
        _ => Err(format!(
            "`{}` needs a number column. `{column}` is {column_type:?}.",
            function.as_str()
        )),
    }
}

/// The summary of the values. Nulls do not count, except in `count`.
pub(super) fn summarize(values: Expr, function: AggregateFunction) -> Expr {
    match function {
        // The row count is UInt32 in Polars. Int64 matches the other integer columns.
        AggregateFunction::Count => values.len().cast(DataType::Int64),
        AggregateFunction::Sum => values.sum(),
        AggregateFunction::Mean => values.mean(),
        AggregateFunction::Median => values.median(),
        AggregateFunction::Std => values.std(1),
        AggregateFunction::Q1 => quantile(&values, 0.25),
        AggregateFunction::Q3 => quantile(&values, 0.75),
        AggregateFunction::Distinct => values.drop_nulls().n_unique().cast(DataType::Int64),
        AggregateFunction::Min => values.min(),
        // `validate` refuses a measure in a pivot, and `aggregate` has its own code for it.
        AggregateFunction::Max | AggregateFunction::Measure => values.max(),
    }
}

pub(super) fn pivot(
    frame: LazyFrame,
    schema: &Schema,
    (rows, column, values): (&[String], &str, &[String]),
    value: &str,
    function: AggregateFunction,
) -> Result<LazyFrame, String> {
    let column_type = dtype(schema, column)?;
    let groups = keys(schema, rows)?;
    // `count` counts the rows, so it can read any column.
    let value = if function == AggregateFunction::Count {
        column
    } else {
        value
    };
    can_summarize(schema, function, value)?;
    let mut cells = Vec::with_capacity(values.len());
    for (i, name) in values.iter().enumerate() {
        if rows.contains(name) || values[..i].contains(name) {
            return Err(format!("the column `{name}` appears twice."));
        }
        let own = col(value).filter(col(column).eq(typed(name, &column_type)?));
        cells.push(summarize(own, function).alias(name.as_str()));
    }
    Ok(frame.group_by_stable(groups).agg(cells))
}

/// The options of the step `window`.
pub(super) struct Window<'a> {
    pub name: &'a str,
    pub function: WindowFunction,
    pub column: Option<&'a str>,
    pub by: &'a [String],
    pub order_by: Option<&'a str>,
    pub descending: bool,
    pub size: Option<u32>,
}

pub(super) fn window(
    frame: LazyFrame,
    schema: &Schema,
    options: &Window,
) -> Result<LazyFrame, String> {
    is_free(schema, options.name)?;
    let groups = keys(schema, options.by)?;
    let mut ordered = true;
    let value = if options.function == WindowFunction::RowNumber {
        col(ROW).cum_count(false).cast(DataType::Int64)
    } else {
        let column = options
            .column
            .ok_or("select the column of the calculation.")?;
        let column_type = dtype(schema, column)?;
        let cell = col(column);
        // Integers get 64 bits with a sign, so a difference can be negative and a sum is large.
        let numeric = || {
            is_number(schema, column).map(|_| {
                if column_type.is_integer() {
                    cell.clone().cast(DataType::Int64)
                } else {
                    cell.clone()
                }
            })
        };
        let decimal = || is_number(schema, column).map(|_| cell.clone().cast(DataType::Float64));
        let not_zero = |x: Expr| when(x.clone().neq(lit(0.0))).then(x).otherwise(lit(NULL));
        let distance = lit(i64::from(options.size.unwrap_or(1)));
        let near = RollingOptionsFixedWindow {
            window_size: options.size.unwrap_or(3) as usize,
            min_periods: 1,
            ..Default::default()
        };
        let rank = |method| {
            let options = RankOptions {
                method,
                descending: options.descending,
            };
            cell.clone().rank(options, None).cast(DataType::Int64)
        };
        match options.function {
            WindowFunction::Rank | WindowFunction::DenseRank | WindowFunction::ShareOfTotal => {
                ordered = false;
                match options.function {
                    WindowFunction::Rank => rank(RankMethod::Min),
                    WindowFunction::DenseRank => rank(RankMethod::Dense),
                    _ => decimal()? / not_zero(decimal()?.sum()),
                }
            }
            WindowFunction::Lag => cell.shift(distance),
            WindowFunction::Lead => cell.shift(lit(0_i64) - distance),
            WindowFunction::Difference => {
                let x = match column_type {
                    DataType::Date => cell.cast(DataType::Int64),
                    DataType::Datetime(..) => {
                        let milliseconds = DataType::Datetime(TimeUnit::Milliseconds, None);
                        cell.cast(milliseconds).cast(DataType::Int64) / lit(86_400_000.0)
                    }
                    _ => numeric()?,
                };
                x.clone() - x.shift(distance)
            }
            WindowFunction::PercentChange => {
                decimal()? / not_zero(decimal()?.shift(distance)) - lit(1.0)
            }
            WindowFunction::MovingAverage => decimal()?.rolling_mean(near),
            WindowFunction::MovingSum => numeric()?.rolling_sum(near),
            WindowFunction::RunningTotal | WindowFunction::RowNumber => {
                numeric()?.fill_null(lit(0)).cum_sum(false)
            }
        }
    };
    let order = match options.order_by.filter(|_| ordered) {
        Some(name) => {
            dtype(schema, name)?;
            let options = SortOptions {
                descending: options.descending,
                nulls_last: true,
                maintain_order: true,
                ..Default::default()
            };
            Some((vec![col(name)], options))
        }
        None => None,
    };
    let value = if order.is_none() && groups.is_empty() {
        value
    } else {
        value
            .over_with_options(
                (!groups.is_empty()).then_some(groups),
                order,
                WindowMapping::GroupsToRows,
            )
            .map_err(|e| e.to_string())?
    };
    let value = value.alias(options.name);
    Ok(if options.function == WindowFunction::RowNumber {
        frame
            .with_row_index(ROW, None)
            .with_columns([value])
            .drop(by_name([ROW], true, false))
    } else {
        frame.with_columns([value])
    })
}

/// The options of the step `bin`.
pub(super) struct Bins<'a> {
    pub method: BinMethod,
    pub count: Option<u32>,
    pub edges: &'a [String],
    pub labels: &'a [String],
}

pub(super) fn bin(
    frame: LazyFrame,
    schema: &Schema,
    (column, name): (&str, &str),
    options: &Bins,
) -> Result<LazyFrame, String> {
    let column_type = is_number(schema, column)?;
    is_free(schema, name)?;
    let edges = if options.method == BinMethod::Edges {
        numbers(options.edges)?
    } else {
        vec![]
    };
    let (method, count, labels) = (
        options.method,
        options.count.unwrap_or(2) as usize,
        options.labels.to_vec(),
    );
    let whole = column_type.is_integer();
    let label = move |values: Column| {
        let values = values.f64()?;
        let ranges = Ranges::new(values, method, count, &edges, whole);
        let texts: Vec<String> = if labels.is_empty() {
            (0..=ranges.edges.len()).map(|i| ranges.label(i)).collect()
        } else {
            labels.clone()
        };
        let found: StringChunked = values
            .iter()
            .map(|x| {
                let x = x.filter(|x| !x.is_nan())?;
                texts
                    .get(ranges.edges.partition_point(|edge| *edge <= x))
                    .map(String::as_str)
            })
            .collect_ca(values.name().clone());
        Ok(found.into_column())
    };
    let text = |_: &Schema, field: &Field| Ok(Field::new(field.name().clone(), DataType::String));
    // `apply` gives the complete column to the function. `map` can give it one part at a time.
    let ranges = col(column).cast(DataType::Float64).apply(label, text);
    Ok(frame.with_columns([ranges.alias(name)]))
}

/// The ranges of a number column.
struct Ranges {
    /// The numbers between the ranges.
    edges: Vec<f64>,
    /// The smallest and the largest value. `None` if the user writes the edges.
    ends: Option<(f64, f64)>,
}

impl Ranges {
    fn new(
        values: &Float64Chunked,
        method: BinMethod,
        count: usize,
        edges: &[f64],
        whole: bool,
    ) -> Self {
        let mut found: Vec<f64> = match method {
            BinMethod::Edges => {
                return Self {
                    edges: edges.to_vec(),
                    ends: None,
                };
            }
            _ => values.iter().flatten().filter(|x| x.is_finite()).collect(),
        };
        found.sort_unstable_by(f64::total_cmp);
        let (Some(&low), Some(&high)) = (found.first(), found.last()) else {
            return Self {
                edges: vec![],
                ends: None,
            };
        };
        let edges = (1..count)
            .map(|i| {
                if method == BinMethod::Quantile {
                    // An edge is a real value of the column, so its text is exact.
                    return found[i * found.len() / count];
                }
                #[expect(clippy::cast_precision_loss, reason = "a count is at most 100")]
                let (i, count) = (i as f64, count as f64);
                let edge = low + (high - low) * (i / count);
                if whole {
                    // The same integers are in the range, and the text has no decimals.
                    return edge.ceil();
                }
                // Three significant digits of the width. The text and the edge are equal.
                let digits = (2.0 - ((high - low) / count).log10().floor()).clamp(0.0, 12.0);
                let scale = 10_f64.powf(digits);
                let round = (edge * scale).round() / scale;
                if round.is_finite() { round } else { edge }
            })
            .collect();
        Self {
            edges,
            ends: Some((low, high)),
        }
    }

    /// The name of a range, for example `18-30`, `Under 18` or `60 or more`.
    fn label(&self, index: usize) -> String {
        let after = self.edges.get(index).copied();
        let before = index.checked_sub(1).map(|i| self.edges[i]);
        let low = before.or(self.ends.map(|e| e.0));
        let high = after.or(self.ends.map(|e| e.1));
        match (low, high) {
            #[expect(clippy::float_cmp, reason = "the two limits are the same value")]
            (Some(low), Some(high)) if low == high => low.to_string(),
            (Some(low), Some(high)) if low < 0.0 || high < 0.0 => format!("{low} to {high}"),
            (Some(low), Some(high)) => format!("{low}-{high}"),
            (None, Some(high)) => format!("Under {high}"),
            (Some(low), None) => format!("{low} or more"),
            (None, None) => "All".to_owned(),
        }
    }
}

/// Adds the columns after the last one. With `remove`, they take the position of `column`.
pub(super) fn put(
    frame: LazyFrame,
    schema: &Schema,
    column: &str,
    new: Vec<Expr>,
    remove: bool,
) -> LazyFrame {
    if !remove {
        return frame.with_columns(new);
    }
    let at = schema.index_of(column).unwrap_or(0);
    let old = |n: PlSmallStr| col(n);
    let mut all: Vec<Expr> = schema.iter_names_cloned().map(old).collect();
    all.splice(at..=at, new);
    frame.select(all)
}

/// Checks the names of new columns. The name of a removed column is free.
pub(super) fn are_free(
    schema: &Schema,
    names: &[String],
    removed: Option<&str>,
) -> Result<(), String> {
    for (i, name) in names.iter().enumerate() {
        if removed != Some(name) {
            is_free(schema, name)?;
        }
        if names[..i].contains(name) {
            return Err(format!("two new columns have the name `{name}`."));
        }
    }
    Ok(())
}

pub(super) fn encode(
    frame: LazyFrame,
    schema: &Schema,
    column: &str,
    how: EncodeMode,
    values: &[String],
    remove: bool,
) -> Result<LazyFrame, String> {
    let column_type = dtype(schema, column)?;
    let names: Vec<String> = match how {
        EncodeMode::OneHot => values.iter().map(|v| format!("{column}_{v}")).collect(),
        EncodeMode::Ordinal => vec![format!("{column}_code")],
    };
    are_free(schema, &names, remove.then_some(column))?;
    let new = match how {
        EncodeMode::OneHot => values
            .iter()
            .zip(names)
            .map(|(value, name)| {
                let same = col(column).eq(typed(value, &column_type)?);
                Ok(same.fill_null(lit(false)).cast(DataType::Int64).alias(name))
            })
            .collect::<Result<_, String>>()?,
        EncodeMode::Ordinal => {
            // The engine writes the values and the cells in the same way, so their texts compare.
            let texts = Series::new(PlSmallStr::EMPTY, values);
            let texts = if column_type == DataType::Boolean {
                texts
            } else {
                texts
                    .strict_cast(&column_type)
                    .and_then(|s| s.cast(&DataType::String))
                    .map_err(|_| format!("a value of the list is not a valid {column_type:?}."))?
            };
            let mut codes: HashMap<String, i64> = HashMap::new();
            for (code, text) in (0_i64..).zip(texts.str().map_err(|e| e.to_string())?.iter()) {
                let text = text.unwrap_or_default().to_owned();
                if codes.insert(text, code).is_some() {
                    return Err("a value is two times in the list.".to_owned());
                }
            }
            let code = move |cells: Column| {
                let cells = cells.str()?;
                let found: Int64Chunked = cells
                    .iter()
                    .map(|cell| codes.get(cell?).copied())
                    .collect_ca(cells.name().clone());
                Ok(found.into_column())
            };
            let integer =
                |_: &Schema, field: &Field| Ok(Field::new(field.name().clone(), DataType::Int64));
            vec![
                col(column)
                    .cast(DataType::String)
                    .map(code, integer)
                    .alias(names[0].as_str()),
            ]
        }
    };
    Ok(put(frame, schema, column, new, remove))
}

pub(super) fn scale(
    frame: LazyFrame,
    schema: &Schema,
    column: &str,
    how: ScaleMode,
    name: Option<&str>,
) -> Result<LazyFrame, String> {
    is_number(schema, column)?;
    if let Some(name) = name.filter(|name| *name != column) {
        is_free(schema, name)?;
    }
    let x = col(column).cast(DataType::Float64);
    let values = finite(&x);
    let (center, spread) = match how {
        ScaleMode::Standard => (values.clone().mean(), values.std(1)),
        ScaleMode::MinMax => (values.clone().min(), values.clone().max() - values.min()),
        ScaleMode::Robust => (
            values.clone().median(),
            quantile(&values, 0.75) - quantile(&values, 0.25),
        ),
        ScaleMode::Log => {
            let positive = when(x.clone().gt(lit(0.0))).then(x).otherwise(lit(NULL));
            let log = positive.log(lit(std::f64::consts::E));
            return Ok(frame.with_columns([log.alias(name.unwrap_or(column))]));
        }
    };
    // Values that are all equal have no spread, so they become 0.
    let spread = when(spread.clone().gt(lit(0.0)))
        .then(spread)
        .otherwise(lit(1.0));
    let scaled = (x - center) / spread;
    Ok(frame.with_columns([scaled.alias(name.unwrap_or(column))]))
}

/// Compiles a regular expression before the engine reads the data.
fn check_pattern(pattern: &str) -> Result<(), String> {
    StringChunked::new(PlSmallStr::EMPTY, [""])
        .contains(pattern, true)
        .map(|_| ())
        .map_err(|e| {
            let text = e.to_string();
            let cause = text.lines().last().unwrap_or_default();
            let cause = cause.trim().trim_start_matches("error: ");
            format!("the pattern `{pattern}` is not correct: {cause}.")
        })
}

/// Tells if a correct regular expression has a group that keeps its text.
fn has_group(pattern: &str) -> bool {
    let (mut letters, mut class) = (pattern.chars().peekable(), false);
    while let Some(letter) = letters.next() {
        match letter {
            '\\' => {
                letters.next();
            }
            '[' => class = true,
            ']' => class = false,
            '(' if !class => {
                let rest: String = letters.clone().take(3).collect();
                if !rest.starts_with('?') || rest.starts_with("?P<") || rest.starts_with("?<") {
                    return true;
                }
            }
            _ => {}
        }
    }
    false
}

pub(super) fn extract(
    frame: LazyFrame,
    schema: &Schema,
    column: &str,
    pattern: &str,
    name: &str,
) -> Result<LazyFrame, String> {
    is_text(schema, column)?;
    is_free(schema, name)?;
    check_pattern(pattern)?;
    let part = col(column)
        .str()
        .extract(lit(pattern), usize::from(has_group(pattern)));
    Ok(frame.with_columns([part.alias(name)]))
}

pub(super) fn replace_pattern(
    frame: LazyFrame,
    schema: &Schema,
    column: &str,
    pattern: &str,
    to: &str,
) -> Result<LazyFrame, String> {
    is_text(schema, column)?;
    check_pattern(pattern)?;
    let changed = col(column).str().replace_all(lit(pattern), lit(to), false);
    Ok(frame.with_columns([changed]))
}

/// A number for each row that depends only on its position and on the seed (`SplitMix64`). It is
/// different for each row. Datara calculates it, so a new version of Polars gives the same rows.
fn mix(seed: u32, row: u64) -> u64 {
    let mut z = ((u64::from(seed) << 32) ^ row)
        .wrapping_add(1)
        .wrapping_mul(0x9E37_79B9_7F4A_7C15);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

/// Adds the position of each row as `ROW` and its random number as `KEY`.
fn shuffled(frame: LazyFrame, seed: u32) -> LazyFrame {
    let random = col(ROW).cast(DataType::UInt64).map(
        move |rows| Ok(rows.u64()?.apply_values(|row| mix(seed, row)).into_column()),
        |_, field| Ok(field.clone()),
    );
    frame
        .with_row_index(ROW, None)
        .with_columns([random.alias(KEY)])
}

/// Keeps `rows` rows, with the same share of each group.
pub(super) fn sample(
    frame: LazyFrame,
    schema: &Schema,
    rows: u32,
    seed: Option<u32>,
    by: &[String],
) -> Result<LazyFrame, String> {
    let mut order = keys(schema, by)?;
    let frame = match seed {
        Some(seed) => shuffled(frame, seed),
        None => frame
            .with_row_index(ROW, None)
            .with_columns([col(ROW).alias(KEY)]),
    };
    order.push(col(KEY));
    // The rows of a group are together, so rows with an equal distance give each group its share.
    let place = || col(PLACE).cast(DataType::Int64);
    let taken = |place: Expr| (place * lit(i64::from(rows))).floor_div(len().cast(DataType::Int64));
    let sorted = SortMultipleOptions::default();
    Ok(frame
        .sort_by_exprs(order, sorted.clone())
        .with_row_index(PLACE, None)
        .filter(taken(place() + lit(1)).gt(taken(place())))
        .sort([ROW], sorted)
        .drop(by_name([ROW, KEY, PLACE], true, false)))
}

/// Keeps the rows at the positions from `from` to `to`, in percent, of the random order.
pub(super) fn partition(
    frame: LazyFrame,
    schema: &Schema,
    (from, to): (u32, u32),
    seed: u32,
    by: &[String],
) -> Result<LazyFrame, String> {
    const UNIT: i64 = 1000;
    let groups = keys(schema, by)?;
    let long = |value: Expr| value.cast(DataType::Int64);
    let ordinal = RankOptions {
        method: RankMethod::Ordinal,
        descending: false,
    };
    let place = long(within(col(KEY).rank(ordinal, None), &groups)?) - lit(1);
    let rows = long(within(len(), &groups)?) * lit(UNIT);
    // Each group starts at another position. If they all started at 0, the last part would never
    // get a row of the small groups.
    let start = if groups.is_empty() {
        lit(0_i64)
    } else {
        long(within(col(KEY).min(), &groups)? % lit(1000_u64))
    };
    let position = (place * lit(UNIT) + start) * lit(100);
    let after = position.clone().gt_eq(rows.clone() * lit(i64::from(from)));
    let before = position.lt(rows * lit(i64::from(to)));
    Ok(shuffled(frame, seed)
        .filter(after.and(before))
        .drop(by_name([ROW, KEY], true, false)))
}
