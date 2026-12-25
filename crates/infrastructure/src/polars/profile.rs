//! Computes the profile of a stored Parquet dataset with Polars lazy scans (spec 11.12).

use std::path::Path;

use datara_domain::dataset::DatasetProfile;
use datara_domain::dataset::profile::{
    ColumnProfile, Correlation, HISTOGRAM_BINS, HistogramBin, MAX_CATEGORIES,
    MAX_CORRELATION_COLUMNS, NumericStats, TOP_VALUES, ValueCount,
};
use datara_domain::error::DomainError;
use polars::prelude::*;

use super::explorer::{read_error, scan};
use super::{cell, detect, type_name};

/// The number of different values that the check for dates and numbers in text reads.
const HINT_VALUES: IdxSize = 20_000;

/// Computes the statistics of the first `max_columns` columns. Each column uses its own scans,
/// and a scan reads only that column.
pub(super) fn profile(path: &Path, max_columns: usize) -> Result<DatasetProfile, DomainError> {
    let error = |e: PolarsError| read_error(path, &e.to_string());
    let mut frame = scan(path)?;
    let schema = frame.collect_schema().map_err(error)?;
    let rows = frame
        .clone()
        .select([len().alias("rows")])
        .collect()
        .map_err(error)?;
    let unique = frame
        .clone()
        .unique_generic(None, UniqueKeepStrategy::Any)
        .select([len().alias("rows")])
        .collect()
        .map_err(error)?;
    let columns = schema
        .iter()
        .take(max_columns)
        .map(|(name, dtype)| column(&frame, name, dtype))
        .collect::<PolarsResult<_>>()
        .map_err(error)?;
    let row_count = count(&rows, "rows").map_err(error)?;
    let numbers: Vec<&PlSmallStr> = schema
        .iter()
        .filter(|(_, dtype)| dtype.is_primitive_numeric())
        .map(|(name, _)| name)
        .take(MAX_CORRELATION_COLUMNS)
        .collect();
    Ok(DatasetProfile {
        row_count,
        duplicate_rows: row_count.saturating_sub(count(&unique, "rows").map_err(error)?),
        columns,
        correlations: correlations(&frame, &numbers).map_err(error)?,
    })
}

/// The Pearson correlation of each pair of `names`, in one scan.
fn correlations(frame: &LazyFrame, names: &[&PlSmallStr]) -> PolarsResult<Vec<Correlation>> {
    let pairs: Vec<(&PlSmallStr, &PlSmallStr)> = names
        .iter()
        .enumerate()
        .flat_map(|(i, &left)| names.iter().skip(i + 1).map(move |&right| (left, right)))
        .collect();
    if pairs.is_empty() {
        return Ok(vec![]);
    }
    let exprs = pairs.iter().enumerate().map(|(i, (left, right))| {
        let x = col((*left).clone()).cast(DataType::Float64);
        let y = col((*right).clone()).cast(DataType::Float64);
        // Only the rows where both values are finite count. Null fails the filter.
        let both = x.clone().is_finite().and(y.clone().is_finite());
        pearson_corr(x.filter(both.clone()), y.filter(both)).alias(format!("c{i}"))
    });
    let df = frame.clone().select(exprs.collect::<Vec<_>>()).collect()?;
    pairs
        .iter()
        .enumerate()
        .map(|(i, (left, right))| {
            Ok(Correlation {
                left: left.to_string(),
                right: right.to_string(),
                value: float(&df, &format!("c{i}"))?,
            })
        })
        .collect()
}

fn column(frame: &LazyFrame, name: &PlSmallStr, dtype: &DataType) -> PolarsResult<ColumnProfile> {
    let value = || col(name.clone());
    let numeric = dtype.is_primitive_numeric();
    let ordered =
        numeric || dtype.is_temporal() || matches!(dtype, DataType::String | DataType::Boolean);
    // NaN and infinity have no place in a mean or a histogram.
    let finite = || {
        let x = value().cast(DataType::Float64);
        x.clone().filter(x.is_finite())
    };
    let mut exprs = vec![
        value().null_count().alias("nulls"),
        value().drop_nulls().n_unique().alias("distinct"),
    ];
    if ordered {
        exprs.extend([value().min().alias("min"), value().max().alias("max")]);
    }
    if matches!(dtype, DataType::String) {
        let padded = value().str().contains(lit(r"^\s|\s$"), true);
        exprs.push(value().filter(padded).count().alias("whitespace"));
        exprs.push(detect::is_total(value()).sum().alias("totals"));
    }
    if numeric {
        let quartile = |q: f64| finite().quantile(lit(q), QuantileMethod::Linear);
        let iqr = quartile(0.75) - quartile(0.25);
        let low = quartile(0.25) - lit(1.5) * iqr.clone();
        let high = quartile(0.75) + lit(1.5) * iqr;
        let x = finite();
        exprs.push(
            x.clone()
                .filter(x.clone().lt(low).or(x.gt(high)))
                .count()
                .alias("outliers"),
        );
        exprs.extend([
            finite().count().alias("finite"),
            finite().min().alias("low"),
            finite().max().alias("high"),
            finite().mean().alias("mean"),
            finite().std(1).alias("std"),
            finite()
                .quantile(lit(0.25), QuantileMethod::Linear)
                .alias("q1"),
            finite().median().alias("median"),
            finite()
                .quantile(lit(0.75), QuantileMethod::Linear)
                .alias("q3"),
        ]);
    }
    let stats = frame.clone().select(exprs).collect()?;
    let text = |field: &str| -> PolarsResult<Option<String>> {
        Ok(if ordered {
            cell(&stats.column(field)?.get(0)?)
        } else {
            None
        })
    };

    let (numeric_stats, histogram) = if numeric {
        let range = float(&stats, "low")?.zip(float(&stats, "high")?);
        let histogram = match range {
            Some((low, high)) => histogram(frame, name, low, high, count(&stats, "finite")?)?,
            None => vec![],
        };
        let stats = NumericStats {
            mean: float(&stats, "mean")?,
            std: float(&stats, "std")?,
            q1: float(&stats, "q1")?,
            median: float(&stats, "median")?,
            q3: float(&stats, "q3")?,
        };
        (Some(stats), histogram)
    } else {
        (None, vec![])
    };

    let distinct_count = count(&stats, "distinct")?;
    let categories = matches!(dtype, DataType::String) && distinct_count <= MAX_CATEGORIES;
    let variant_count = if categories {
        let spellings = detect::spelling(value()).drop_nulls().n_unique();
        let df = frame
            .clone()
            .select([spellings.alias("spellings")])
            .collect()?;
        distinct_count.saturating_sub(count(&df, "spellings")?)
    } else {
        0
    };

    Ok(ColumnProfile {
        name: name.to_string(),
        data_type: type_name(dtype),
        null_count: count(&stats, "nulls")?,
        whitespace_count: optional_count(&stats, "whitespace")?,
        outlier_count: optional_count(&stats, "outliers")?,
        variant_count,
        total_count: optional_count(&stats, "totals")?,
        distinct_count,
        min: text("min")?,
        max: text("max")?,
        numeric: numeric_stats,
        top_values: if dtype.is_nested() {
            vec![]
        } else {
            top_values(frame, name)?
        },
        histogram,
        hint: if matches!(dtype, DataType::String) {
            let values = frame
                .clone()
                .select([value().unique()])
                .limit(HINT_VALUES)
                .collect()?;
            detect::hint(values.column(name)?.as_materialized_series())?
        } else {
            None
        },
    })
}

/// The most frequent values that are not null. Equal counts are in value order.
fn top_values(frame: &LazyFrame, name: &PlSmallStr) -> PolarsResult<Vec<ValueCount>> {
    let df = frame
        .clone()
        .select([col(name.clone()).alias("value")])
        .filter(col("value").is_not_null())
        .group_by([col("value")])
        .agg([len().alias("count")])
        .sort(
            ["count", "value"],
            SortMultipleOptions::default().with_order_descending_multi([true, false]),
        )
        .limit(IdxSize::try_from(TOP_VALUES).unwrap_or(IdxSize::MAX))
        .collect()?;
    let (values, counts) = (df.column("value")?, df.column("count")?);
    (0..df.height())
        .map(|row| {
            Ok(ValueCount {
                value: cell(&values.get(row)?).unwrap_or_default(),
                count: counts.get(row)?.extract::<u64>().unwrap_or(0),
            })
        })
        .collect()
}

/// Puts the finite values from `low` to `high` into [`HISTOGRAM_BINS`] bins of equal width.
fn histogram(
    frame: &LazyFrame,
    name: &PlSmallStr,
    low: f64,
    high: f64,
    finite: u64,
) -> PolarsResult<Vec<HistogramBin>> {
    if low >= high {
        return Ok(vec![HistogramBin {
            start: low,
            end: high,
            count: finite,
        }]);
    }
    #[expect(clippy::cast_precision_loss, reason = "the bin count is small")]
    let width = (high - low) / HISTOGRAM_BINS as f64;
    let last = i64::try_from(HISTOGRAM_BINS - 1).unwrap_or(0);
    let bin = ((col("x") - lit(low)) / lit(width)).cast(DataType::Int64);
    // The largest value is at the end of the last bin.
    let bin = when(bin.clone().gt_eq(lit(last)))
        .then(lit(last))
        .otherwise(bin);
    let df = frame
        .clone()
        .select([col(name.clone()).cast(DataType::Float64).alias("x")])
        .filter(col("x").is_finite())
        .group_by([bin.alias("bin")])
        .agg([len().alias("count")])
        .collect()?;
    let mut counts = [0_u64; HISTOGRAM_BINS];
    let (bins, sizes) = (df.column("bin")?, df.column("count")?);
    for row in 0..df.height() {
        let index = bins.get(row)?.extract::<usize>();
        let size = sizes.get(row)?.extract::<u64>();
        if let (Some(slot), Some(size)) = (index.and_then(|i| counts.get_mut(i)), size) {
            *slot += size;
        }
    }
    #[expect(clippy::cast_precision_loss, reason = "the bin index is small")]
    let edge = |i: usize| low + width * i as f64;
    Ok(counts
        .iter()
        .enumerate()
        .map(|(i, &count)| HistogramBin {
            start: edge(i),
            end: if i + 1 == HISTOGRAM_BINS {
                high
            } else {
                edge(i + 1)
            },
            count,
        })
        .collect())
}

/// A count that only some column types have. 0 if the column type has no such count.
fn optional_count(df: &DataFrame, field: &str) -> PolarsResult<u64> {
    if df.schema().contains(field) {
        count(df, field)
    } else {
        Ok(0)
    }
}

fn count(df: &DataFrame, field: &str) -> PolarsResult<u64> {
    Ok(df.column(field)?.get(0)?.extract::<u64>().unwrap_or(0))
}

/// A finite number, or `None` for null, NaN and infinity.
fn float(df: &DataFrame, field: &str) -> PolarsResult<Option<f64>> {
    Ok(df
        .column(field)?
        .get(0)?
        .extract::<f64>()
        .filter(|f| f.is_finite()))
}

#[cfg(test)]
mod tests {
    use std::fs::File;

    use super::*;

    fn write(dir: &tempfile::TempDir, mut df: DataFrame) -> std::path::PathBuf {
        let path = dir.path().join("v1.parquet");
        ParquetWriter::new(File::create(&path).unwrap())
            .finish(&mut df)
            .unwrap();
        path
    }

    #[test]
    fn different_spellings_and_totals_are_counted() {
        let dir = tempfile::tempdir().unwrap();
        let df = df!("city" => [
            Some("Bogotá"), Some("bogota"), Some(" BOGOTÁ"), Some("Cali"), Some("Totalgaz"),
            Some("Total"), Some("Subtotal: Cali"), None,
        ])
        .unwrap();
        let profile = profile(&write(&dir, df), 10).unwrap();
        assert_eq!(profile.columns[0].variant_count, 2);
        assert_eq!(profile.columns[0].total_count, 2);
    }

    #[test]
    fn profile_counts_nulls_values_and_numbers() {
        let dir = tempfile::tempdir().unwrap();
        let df = df!(
            "city" => [Some("Lima"), Some("Quito"), Some("Lima"), None, Some("Bogota")],
            "amount" => [Some(1.0), Some(2.0), Some(3.0), Some(f64::NAN), None],
            "flag" => [true, false, true, true, true],
        )
        .unwrap();
        let profile = profile(&write(&dir, df), 10).unwrap();
        assert_eq!(profile.row_count, 5);
        let [city, amount, flag] = profile.columns.as_slice() else {
            panic!("three columns");
        };

        assert_eq!((city.null_count, city.distinct_count), (1, 3));
        assert_eq!(city.min.as_deref(), Some("Bogota"));
        assert_eq!(city.max.as_deref(), Some("Quito"));
        assert_eq!(city.numeric, None);
        assert_eq!(
            city.top_values[..2],
            [
                ValueCount {
                    value: "Lima".into(),
                    count: 2
                },
                ValueCount {
                    value: "Bogota".into(),
                    count: 1
                },
            ]
        );

        // NaN is a value, but not a finite number.
        assert_eq!((amount.null_count, amount.distinct_count), (1, 4));
        let stats = amount.numeric.as_ref().unwrap();
        assert_eq!(stats.mean, Some(2.0));
        assert_eq!(stats.median, Some(2.0));
        assert_eq!((stats.q1, stats.q3), (Some(1.5), Some(2.5)));
        assert_eq!(stats.std, Some(1.0));
        assert_eq!(amount.histogram.len(), HISTOGRAM_BINS);
        assert_eq!(amount.histogram.iter().map(|b| b.count).sum::<u64>(), 3);
        assert_eq!(amount.histogram[0].start, 1.0);
        assert_eq!(amount.histogram[HISTOGRAM_BINS - 1].end, 3.0);
        assert_eq!(amount.histogram[HISTOGRAM_BINS - 1].count, 1);

        assert_eq!(flag.data_type, "Boolean");
        assert_eq!(flag.top_values[0].value, "true");
        assert_eq!(flag.top_values[0].count, 4);
        assert!(flag.histogram.is_empty());
    }

    #[test]
    fn profile_counts_duplicates_padded_text_and_outliers() {
        let dir = tempfile::tempdir().unwrap();
        let df = df!(
            "name" => ["a", " b", "c ", "a", "d", "e"],
            "amount" => [1.0, 2.0, 3.0, 1.0, 2.0, 100.0],
        )
        .unwrap();
        let profile = profile(&write(&dir, df), 10).unwrap();
        // Row 4 is equal to row 1.
        assert_eq!(profile.duplicate_rows, 1);
        let [name, amount] = profile.columns.as_slice() else {
            panic!("two columns");
        };
        assert_eq!((name.whitespace_count, name.outlier_count), (2, 0));
        // Q1 = 1.25 and Q3 = 2.75, so the fences are -1 and 5.
        assert_eq!((amount.whitespace_count, amount.outlier_count), (0, 1));
    }

    #[test]
    fn correlations_use_the_rows_where_both_numbers_are_finite() {
        let dir = tempfile::tempdir().unwrap();
        let df = df!(
            "x" => [Some(1.0), Some(2.0), Some(3.0), None],
            "name" => ["a", "b", "c", "d"],
            "up" => [Some(2_i64), Some(4), Some(6), Some(100)],
            "down" => [Some(3.0), Some(2.0), Some(1.0), Some(f64::NAN)],
        )
        .unwrap();
        let profile = profile(&write(&dir, df), 10).unwrap();
        let pairs: Vec<_> = profile
            .correlations
            .iter()
            .map(|c| {
                (
                    c.left.as_str(),
                    c.right.as_str(),
                    c.value.map(|v| v.round()),
                )
            })
            .collect();
        // Row 4 has a null x and a NaN down, so x pairs use rows 1 to 3.
        assert_eq!(
            pairs,
            [
                ("x", "up", Some(1.0)),
                ("x", "down", Some(-1.0)),
                ("up", "down", Some(-1.0)),
            ]
        );
    }

    #[test]
    fn constant_and_empty_columns_have_no_range() {
        let dir = tempfile::tempdir().unwrap();
        let df = df!(
            "same" => [Some(7_i64), Some(7), Some(7)],
            "empty" => [None::<i64>, None, None],
        )
        .unwrap();
        let profile = profile(&write(&dir, df), 1).unwrap();
        // `max_columns` limits the profile to the first column.
        assert_eq!(profile.columns.len(), 1);
        let same = &profile.columns[0];
        assert_eq!(
            same.histogram,
            [HistogramBin {
                start: 7.0,
                end: 7.0,
                count: 3
            }]
        );

        let df = df!("empty" => [None::<i64>, None]).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let empty = &profile_of(&dir, df)[0];
        assert_eq!((empty.null_count, empty.distinct_count), (2, 0));
        assert_eq!((empty.min.clone(), empty.histogram.len()), (None, 0));
        assert_eq!(empty.numeric.as_ref().unwrap().mean, None);
        assert!(empty.top_values.is_empty());
    }

    fn profile_of(dir: &tempfile::TempDir, df: DataFrame) -> Vec<ColumnProfile> {
        profile(&write(dir, df), 10).unwrap().columns
    }
}
