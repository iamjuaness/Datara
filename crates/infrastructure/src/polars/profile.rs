//! Computes the profile of a stored Parquet dataset (spec 11.12).

use std::path::Path;

use datara_domain::dataset::DatasetProfile;
use datara_domain::dataset::profile::{
    ColumnProfile, Correlation, HISTOGRAM_BINS, HistogramBin, MAX_CATEGORIES,
    MAX_CORRELATION_COLUMNS, NumericStats, PROFILE_VERSION, TOP_VALUES, Typo, ValueCount,
};
use datara_domain::error::DomainError;
use polars::prelude::*;

use super::explorer::{read_error, scan};
use super::{cell, detect, in_parallel, split, type_name};

/// The number of different values that the checks for the meaning of a text read.
const HINT_VALUES: usize = 20_000;

/// Computes the statistics of the first `max_columns` columns. Datara reads one column at a time
/// for each worker, so a wide file does not need its full size in memory.
pub(super) fn profile(path: &Path, max_columns: usize) -> Result<DatasetProfile, DomainError> {
    let error = |e: PolarsError| read_error(path, &e.to_string());
    let mut frame = scan(path)?;
    let schema = frame.collect_schema().map_err(error)?;
    let rows = frame.clone().select([len().alias("rows")]).collect();
    let row_count = count(&rows.map_err(error)?, "rows").map_err(error)?;
    let fields: Vec<(&PlSmallStr, &DataType)> = schema.iter().take(max_columns).collect();
    let columns =
        in_parallel(&fields, |(name, dtype)| column(&frame, name, dtype)).map_err(error)?;
    // A column with a different value in each row makes each row different.
    let unique = columns
        .iter()
        .any(|c| c.distinct_count + c.null_count.min(1) == row_count);
    let duplicate_rows = if unique {
        0
    } else {
        let rows = frame
            .clone()
            .unique_generic(None, UniqueKeepStrategy::Any)
            .select([len().alias("rows")])
            .collect()
            .map_err(error)?;
        row_count.saturating_sub(count(&rows, "rows").map_err(error)?)
    };
    let numbers: Vec<&PlSmallStr> = schema
        .iter()
        .filter(|(_, dtype)| dtype.is_primitive_numeric())
        .map(|(name, _)| name)
        .take(MAX_CORRELATION_COLUMNS)
        .collect();
    Ok(DatasetProfile {
        version: PROFILE_VERSION,
        row_count,
        duplicate_rows,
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
    let data = frame
        .clone()
        .select([col(name.clone()).alias("value")])
        .collect()?;
    let series = data.column("value")?.as_materialized_series();
    let null_count = series.null_count() as u64;
    let mut found = ColumnProfile {
        name: name.to_string(),
        data_type: type_name(dtype),
        null_count,
        distinct_count: 0,
        min: None,
        max: None,
        whitespace_count: 0,
        variant_count: 0,
        total_count: 0,
        outlier_count: 0,
        numeric: None,
        top_values: vec![],
        histogram: vec![],
        hint: None,
        placeholders: vec![],
        typos: vec![],
        split: None,
    };
    if dtype.is_nested() {
        found.distinct_count = series.drop_nulls().n_unique()? as u64;
        return Ok(found);
    }
    // All facts of a text come from its different values, so a check runs one time for each.
    let counts = data
        .clone()
        .lazy()
        .filter(col("value").is_not_null())
        .group_by([col("value")])
        .agg([len().cast(DataType::UInt64).alias("count")])
        .collect()?;
    found.distinct_count = counts.height() as u64;
    if dtype.is_primitive_numeric()
        || dtype.is_temporal()
        || matches!(dtype, DataType::String | DataType::Boolean)
    {
        let range = counts
            .clone()
            .lazy()
            .select([
                col("value").min().alias("min"),
                col("value").max().alias("max"),
            ])
            .collect()?;
        found.min = cell(&range.column("min")?.get(0)?);
        found.max = cell(&range.column("max")?.get(0)?);
    }
    found.top_values = top_values(&counts)?;
    if dtype.is_primitive_numeric() {
        numbers(series, &mut found)?;
    } else if matches!(dtype, DataType::String) {
        texts(&counts, &mut found)?;
    }
    Ok(found)
}

/// Adds the statistics, the outliers and the histogram of the finite values.
fn numbers(series: &Series, found: &mut ColumnProfile) -> PolarsResult<()> {
    let x = series.cast(&DataType::Float64)?;
    let x = x.f64()?;
    // NaN and infinity have no place in a mean or a histogram.
    let finite = x.filter(&x.is_finite())?;
    let sorted = finite.sort(false);
    let sorted = sorted.rechunk();
    let values = sorted.cont_slice()?;
    let quantile = |q: f64| -> Option<f64> {
        let last = values.len().checked_sub(1)?;
        #[expect(
            clippy::cast_precision_loss,
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "a position in a list fits"
        )]
        let (at, part) = {
            let position = q * last as f64;
            (position as usize, position.fract())
        };
        let low = values[at];
        Some(low + (values[(at + 1).min(last)] - low) * part)
    };
    let (q1, median, q3) = (quantile(0.25), quantile(0.5), quantile(0.75));
    if let (Some(q1), Some(q3)) = (q1, q3) {
        let (low, high) = (q1 - 1.5 * (q3 - q1), q3 + 1.5 * (q3 - q1));
        let inside = values.partition_point(|v| *v <= high) - values.partition_point(|v| *v < low);
        found.outlier_count = (values.len() - inside) as u64;
        found.histogram = histogram(values);
    }
    let known = |value: Option<f64>| value.filter(|v| v.is_finite());
    found.numeric = Some(NumericStats {
        mean: known(finite.mean()),
        std: known(finite.std(1)),
        q1: known(q1),
        median: known(median),
        q3: known(q3),
    });
    Ok(())
}

/// Adds the faults and the meaning of the texts. `counts` has each different text one time.
fn texts(counts: &DataFrame, found: &mut ColumnProfile) -> PolarsResult<()> {
    let value = || col("value");
    let rows = |fits: Expr| col("count").filter(fits).sum();
    let faults = counts
        .clone()
        .lazy()
        .select([
            rows(value().str().contains(lit(r"^\s|\s$"), true)).alias("whitespace"),
            rows(detect::is_total(value())).alias("totals"),
        ])
        .collect()?;
    found.whitespace_count = count(&faults, "whitespace")?;
    found.total_count = count(&faults, "totals")?;

    let values = counts.column("value")?.as_materialized_series();
    let sizes: Vec<u64> = counts
        .column("count")?
        .u64()?
        .iter()
        .map(Option::unwrap_or_default)
        .collect();
    let texts: Vec<(&str, u64)> = values
        .str()?
        .iter()
        .zip(&sizes)
        .filter_map(|(text, size)| text.map(|t| (t, *size)))
        .collect();
    found.placeholders = detect::placeholders(&texts);

    if found.distinct_count <= MAX_CATEGORIES {
        let groups = spellings(counts)?;
        found.variant_count = found.distinct_count - groups.len() as u64;
        found.typos = typos(&groups, found);
    }
    let real: Vec<(&str, u64)> = texts
        .into_iter()
        .filter(|(text, _)| found.placeholders.iter().all(|p| p.value != *text))
        .take(HINT_VALUES)
        .collect();
    let (texts, sizes): (Vec<&str>, Vec<u64>) = real.into_iter().unzip();
    found.hint = detect::hint(&Series::new("value".into(), &texts), &sizes)?;
    if found.hint.is_none() {
        found.split = split::hint(&found.name, &texts);
    }
    Ok(())
}

/// The most frequent spelling of each text, and the number of rows of all its spellings.
fn spellings(counts: &DataFrame) -> PolarsResult<Vec<(String, u64)>> {
    let largest = SortMultipleOptions::default().with_order_descending_multi([true, false]);
    let groups = counts
        .clone()
        .lazy()
        .sort(["count", "value"], largest)
        .group_by_stable([detect::spelling(col("value")).alias("spelling")])
        .agg([col("value").first(), col("count").sum()])
        .collect()?;
    Ok(groups
        .column("value")?
        .str()?
        .iter()
        .zip(groups.column("count")?.u64()?.iter())
        .filter_map(|(text, count)| Some((text?.trim().to_owned(), count?)))
        .collect())
}

/// The spelling mistakes, but not in a column with dates or numbers.
fn typos(groups: &[(String, u64)], found: &ColumnProfile) -> Vec<Typo> {
    let real: Vec<(String, u64)> = groups
        .iter()
        .filter(|(text, _)| found.placeholders.iter().all(|p| p.value.trim() != text))
        .cloned()
        .collect();
    detect::typos(&real)
}

/// The most frequent values. Equal counts are in value order.
fn top_values(counts: &DataFrame) -> PolarsResult<Vec<ValueCount>> {
    let top = counts
        .clone()
        .lazy()
        .sort(
            ["count", "value"],
            SortMultipleOptions::default().with_order_descending_multi([true, false]),
        )
        .limit(IdxSize::try_from(TOP_VALUES).unwrap_or(IdxSize::MAX))
        .collect()?;
    let (values, counts) = (top.column("value")?, top.column("count")?);
    (0..top.height())
        .map(|row| {
            Ok(ValueCount {
                value: cell(&values.get(row)?).unwrap_or_default(),
                count: counts.get(row)?.extract::<u64>().unwrap_or(0),
            })
        })
        .collect()
}

/// Puts sorted values into [`HISTOGRAM_BINS`] bins of equal width.
fn histogram(sorted: &[f64]) -> Vec<HistogramBin> {
    let (Some(&low), Some(&high)) = (sorted.first(), sorted.last()) else {
        return vec![];
    };
    if low >= high {
        return vec![HistogramBin {
            start: low,
            end: high,
            count: sorted.len() as u64,
        }];
    }
    #[expect(clippy::cast_precision_loss, reason = "the bin count is small")]
    let width = (high - low) / HISTOGRAM_BINS as f64;
    let mut counts = [0_u64; HISTOGRAM_BINS];
    for value in sorted {
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "the bin index is small and positive"
        )]
        let bin = ((value - low) / width) as usize;
        // The largest value is at the end of the last bin.
        counts[bin.min(HISTOGRAM_BINS - 1)] += 1;
    }
    #[expect(clippy::cast_precision_loss, reason = "the bin index is small")]
    let edge = |i: usize| low + width * i as f64;
    counts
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
        .collect()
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

    use datara_domain::dataset::profile::{SplitHint, TextHint};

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

    #[test]
    fn a_text_column_shows_its_blanks_its_mistakes_and_its_parts() {
        let dir = tempfile::tempdir().unwrap();
        let mut ages: Vec<Option<String>> = (20..60).map(|n| Some(n.to_string())).collect();
        ages.extend([Some("?".into()), Some(" ? ".into())]);
        let mut cities = vec!["Medellín"; 41];
        cities.push("Medelín");
        let names: Vec<String> = (0..42)
            .map(|n| format!("Ana{} López", "a".repeat(n)))
            .collect();
        let df = df!("age" => ages, "city" => cities, "Nombre" => names).unwrap();
        let columns = profile_of(&dir, df);
        let [age, city, name] = columns.as_slice() else {
            panic!("three columns");
        };
        assert_eq!(age.placeholders.iter().map(|p| p.count).sum::<u64>(), 2);
        assert!(
            matches!(age.hint, Some(TextHint::Number { misfits: 0, .. })),
            "a blank text does not hide the numbers"
        );
        assert_eq!(city.typos[0].to, "Medellín");
        assert!(matches!(name.split, Some(SplitHint::Columns { .. })));
        assert_eq!((city.split.clone(), name.typos.len()), (None, 0));
    }
}
