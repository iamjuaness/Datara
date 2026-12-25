//! Finds dates and numbers in the text values of a column (spec 11.5, 11.12).

use datara_domain::dataset::profile::TextHint;
use polars::prelude::*;

/// The number of values that a fast check reads before the check of all values.
const SAMPLE: usize = 200;

/// The date formats, most exact first. The formats of one pair differ in the order of the day
/// and the month. `%y` formats come last: `%Y` also reads `16` as the year 16, see [`fits`].
const DATE_FORMATS: [&str; 16] = [
    "%Y-%m-%d",
    "%Y/%m/%d",
    "%d/%m/%Y",
    "%m/%d/%Y",
    "%d-%m-%Y",
    "%m-%d-%Y",
    "%d.%m.%Y",
    "%d/%m/%y",
    "%m/%d/%y",
    "%d-%m-%y",
    "%m-%d-%y",
    "%B %d, %Y",
    "%b %d, %Y",
    "%d %B %Y",
    "%d %b %Y",
    "%d-%b-%Y",
];

/// The time parts that can follow a date.
const TIME_FORMATS: [&str; 6] = [
    " %H:%M:%S",
    " %H:%M",
    "T%H:%M:%S",
    "T%H:%M:%SZ",
    " %I:%M:%S %p",
    " %I:%M %p",
];

/// The start of a text that names a total, for example `Total`, `Subtotal North` or `Gran total:`.
const TOTAL: &str = r"(?i)^\s*(grand |gran |sub-?)?(total|totals|totales)\b";

/// Tells if a text names a total. A null value gives `false`.
pub(super) fn is_total(text: Expr) -> Expr {
    text.str().contains(lit(TOTAL), true).fill_null(lit(false))
}

/// The text without the differences that are not a different category: case, accents and white space.
pub(super) fn spelling(text: Expr) -> Expr {
    let clean = text.str().to_lowercase().str().strip_chars(lit(NULL));
    [
        (r"\s+", " "),
        ("[áàâä]", "a"),
        ("[éèêë]", "e"),
        ("[íìîï]", "i"),
        ("[óòôö]", "o"),
        ("[úùûü]", "u"),
    ]
    .into_iter()
    .fold(clean, |text, (pattern, new)| {
        text.str().replace_all(lit(pattern), lit(new), false)
    })
}

/// Reads text as dates. A format with hours makes a `Datetime`. A value that does not fit is null.
pub(super) fn parse_date(text: Expr, format: &str) -> Expr {
    let options = StrptimeOptions {
        format: Some(format.into()),
        strict: false,
        ..StrptimeOptions::default()
    };
    if format.contains("%H") || format.contains("%I") {
        text.str()
            .to_datetime(Some(TimeUnit::Microseconds), None, options, lit("raise"))
    } else {
        text.str().to_date(options)
    }
}

/// Reads text as numbers without currency symbols and thousands separators.
/// `45%` is 0.45 and `(12)` is -12. Other text is null.
pub(super) fn parse_number(text: Expr, decimal_comma: bool) -> Expr {
    let clean = text.str().strip_chars(lit(NULL));
    let negative = clean.clone().str().starts_with(lit("("));
    let percent = clean.clone().str().ends_with(lit("%"));
    let digits = clean
        .str()
        .replace_all(lit(r"[\s\u{00a0}$€£¥₹%()']"), lit(""), false);
    let digits = if decimal_comma {
        digits
            .str()
            .replace_all(lit("."), lit(""), true)
            .str()
            .replace_all(lit(","), lit("."), true)
    } else {
        digits.str().replace_all(lit(","), lit(""), true)
    };
    let number = digits.cast(DataType::Float64);
    let number = when(percent)
        .then(number.clone() / lit(100.0))
        .otherwise(number);
    when(negative).then(-number.clone()).otherwise(number)
}

/// The type of the text values of a column. `None` if some values are not dates and not numbers.
pub(super) fn hint(values: &Series) -> PolarsResult<Option<TextHint>> {
    let values = values.drop_nulls();
    if values.is_empty() {
        return Ok(None);
    }
    let sample = values.head(Some(SAMPLE));
    if let Some(format) = date_format(&values, &sample)? {
        return Ok(Some(format));
    }
    for decimal_comma in [false, true] {
        if number_shape(&sample, decimal_comma)? && number_shape(&values, decimal_comma)? {
            return Ok(Some(TextHint::Number { decimal_comma }));
        }
    }
    Ok(None)
}

fn date_format(values: &Series, sample: &Series) -> PolarsResult<Option<TextHint>> {
    // A date has a digit and a separator. This check is much faster than all formats.
    let first = sample.str()?.get(0).unwrap_or_default().trim();
    if first.len() < 6 || !first.contains(|c: char| c.is_ascii_digit()) {
        return Ok(None);
    }
    let mut found: Vec<String> = Vec::new();
    for date in DATE_FORMATS {
        let times = std::iter::once("").chain(TIME_FORMATS);
        for time in times {
            let format = format!("{date}{time}");
            if fits(sample, &format)? && fits(values, &format)? {
                found.push(format);
                break;
            }
        }
        // The other order of the day and the month is the next format of the list.
        if found.len() == 2 || (found.len() == 1 && !has_pair(date)) {
            break;
        }
    }
    let mut found = found.into_iter();
    Ok(found.next().map(|format| TextHint::Date {
        format,
        other: found.next(),
    }))
}

/// Tells if the day and the month of a numeric format can change places.
fn has_pair(format: &str) -> bool {
    format.starts_with("%d") && format.contains("%m") && !format.contains('.')
}

/// Tells if all values are dates of the format after the year 999.
fn fits(values: &Series, format: &str) -> PolarsResult<bool> {
    let dates = eval(values, parse_date(col("x"), format).dt().year())?;
    Ok(dates.null_count() == 0 && dates.min::<i32>()?.is_some_and(|year| year > 999))
}

/// Tells if all values are numbers in text form, and one or more need [`parse_number`].
fn number_shape(values: &Series, decimal_comma: bool) -> PolarsResult<bool> {
    let (group, point) = if decimal_comma {
        (r"\.", ",")
    } else {
        (",", r"\.")
    };
    let symbol = r"[$€£¥₹]?";
    let pattern = format!(
        r"^\s*\(?\s*[-+]?\s*{symbol}\s*[-+]?(\d{{1,3}}({group}\d{{3}})+|\d+)({point}\d+)?\s*[$€£¥₹%]?\s*\)?\s*$"
    );
    let matches = eval(
        values,
        col("x").str().contains(lit(pattern), true).all(true),
    )?;
    Ok(matches.bool()?.get(0).unwrap_or(false))
}

fn eval(values: &Series, expr: Expr) -> PolarsResult<Series> {
    let frame = DataFrame::new(
        values.len(),
        vec![values.clone().with_name("x".into()).into_column()],
    )?;
    let out = frame.lazy().select([expr.alias("y")]).collect()?;
    Ok(out.column("y")?.as_materialized_series().clone())
}

/// Tells if a text column certainly has numbers, and if they use a decimal comma. The result is
/// `None` for codes (`00123`), for digits without a separator or a symbol, and if `1,234` can be
/// 1234 or 1.234. A user that selects the decimal comma removes that doubt.
fn sure_number(
    values: &Series,
    sample: &Series,
    decimal_comma: bool,
) -> PolarsResult<Option<bool>> {
    let fits = |comma| -> PolarsResult<bool> {
        Ok(number_shape(sample, comma)? && number_shape(values, comma)?)
    };
    let (point, comma) = (fits(false)?, fits(true)?);
    if !point && !comma {
        return Ok(None);
    }
    let matching = |pattern: &str| -> PolarsResult<usize> {
        let found = eval(values, col("x").str().contains(lit(pattern), true).sum())?;
        Ok(found.u32()?.get(0).unwrap_or(0) as usize)
    };
    if matching(r"^\s*0\d")? > 0 || matching(r"^\d+$")? == values.len() {
        return Ok(None);
    }
    if point != comma {
        return Ok(Some(comma));
    }
    // Both readings fit, so each separator has three digits after it.
    let (commas, points) = (matching(",")?, matching(r"\.")?);
    Ok(if decimal_comma {
        Some(true)
    } else if commas + points < values.len() {
        // A small number has no separator, so the separator is for the thousands.
        Some(points > 0)
    } else {
        None
    })
}

/// Changes the text columns that hold dates or numbers to date and number columns. A column stays
/// text if one value does not fit, or if the text has two readings: the day and the month can
/// change places, or a separator can be for the thousands or for the decimals (spec 11.5).
pub(crate) fn convert_text(df: DataFrame, decimal_comma: bool) -> PolarsResult<DataFrame> {
    let mut changes = Vec::new();
    for column in df.columns() {
        if column.dtype() != &DataType::String {
            continue;
        }
        let values = column.as_materialized_series().drop_nulls();
        if values.is_empty() {
            continue;
        }
        let sample = values.head(Some(SAMPLE));
        let text = col(column.name().clone());
        let change = match date_format(&values, &sample)? {
            Some(TextHint::Date { format, other }) => {
                other.is_none().then(|| parse_date(text, &format))
            }
            _ => {
                sure_number(&values, &sample, decimal_comma)?.map(|comma| parse_number(text, comma))
            }
        };
        changes.extend(change.map(|c| c.alias(column.name().clone())));
    }
    if changes.is_empty() {
        return Ok(df);
    }
    df.lazy().with_columns(changes).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn guess(values: &[Option<&str>]) -> Option<TextHint> {
        hint(&Series::new("x".into(), values)).unwrap()
    }

    fn date(format: &str, other: Option<&str>) -> Option<TextHint> {
        Some(TextHint::Date {
            format: format.into(),
            other: other.map(Into::into),
        })
    }

    #[test]
    fn dates_are_found_and_the_order_of_day_and_month_is_not_guessed() {
        assert_eq!(guess(&[Some("2026-02-01"), None]), date("%Y-%m-%d", None));
        assert_eq!(
            guess(&[Some("01/02/2026"), Some("03/04/2026")]),
            date("%d/%m/%Y", Some("%m/%d/%Y"))
        );
        assert_eq!(
            guess(&[Some("11/8/2016"), Some("6/12/2016"), Some("10/31/2016")]),
            date("%m/%d/%Y", None)
        );
        assert_eq!(
            guess(&[Some("31/12/16"), Some("01/02/17")]),
            date("%d/%m/%y", None)
        );
        assert_eq!(
            guess(&[Some("2010-12-01 08:26:00")]),
            date("%Y-%m-%d %H:%M:%S", None)
        );
        assert_eq!(
            guess(&[Some("12/13/2010 8:26")]),
            date("%m/%d/%Y %H:%M", None)
        );
        assert_eq!(guess(&[Some("January 5, 2020")]), date("%B %d, %Y", None));
        assert_eq!(guess(&[Some("2026-02-01"), Some("bad")]), None);
        assert_eq!(guess(&[Some("Coffee")]), None);
        assert_eq!(guess(&[None]), None);
    }

    #[test]
    fn a_text_column_becomes_numbers_only_without_a_doubt() {
        let sure = |values: &[&str], decimal_comma| {
            let series = Series::new("x".into(), values);
            sure_number(&series, &series, decimal_comma).unwrap()
        };
        assert_eq!(sure(&["7.346,07", "850,5"], false), Some(true));
        assert_eq!(sure(&["$1,234.50", "$2"], false), Some(false));
        // 950 has no separator, so 1,234 is not a decimal number.
        assert_eq!(sure(&["1,234", "950"], false), Some(false));
        assert_eq!(sure(&["$ 12.500", "$ 850"], false), Some(true));
        assert_eq!(sure(&["1,234", "2,345"], false), None);
        assert_eq!(sure(&["12.500", "13.750"], true), Some(true));
        assert_eq!(sure(&["00123", "1,234"], false), None);
        assert_eq!(sure(&["123", "4567"], false), None);
        assert_eq!(sure(&["A-1", "2"], false), None);
    }

    #[test]
    fn numbers_with_symbols_are_found_and_read() {
        let number = |decimal_comma| Some(TextHint::Number { decimal_comma });
        assert_eq!(guess(&[Some("$1,234.50"), Some("$2")]), number(false));
        assert_eq!(guess(&[Some("45%"), Some("3.5 %")]), number(false));
        assert_eq!(guess(&[Some("1.234,5"), Some("2,75")]), number(true));
        assert_eq!(guess(&[Some("A-12"), Some("12")]), None);

        let read = |values: &[&str], decimal_comma| -> Vec<Option<f64>> {
            let series = Series::new("x".into(), values);
            let out = eval(&series, parse_number(col("x"), decimal_comma)).unwrap();
            out.f64().unwrap().iter().collect()
        };
        assert_eq!(
            read(&["$1,234.50", "45%", "(12)", " -3 ", "none"], false),
            [Some(1234.5), Some(0.45), Some(-12.0), Some(-3.0), None]
        );
        assert_eq!(read(&["1.234,5 €"], true), [Some(1234.5)]);
    }
}
