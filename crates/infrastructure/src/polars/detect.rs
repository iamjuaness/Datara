//! Finds dates and numbers in the text values of a column (spec 11.5, 11.12).

use std::collections::HashMap;

use datara_domain::dataset::profile::{MAX_TYPOS, TextHint, Typo, ValueCount};
use polars::prelude::*;

use super::in_parallel;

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

/// The texts that mean a blank in all columns.
const BLANKS: [&str; 31] = [
    "",
    "?",
    "??",
    "-",
    "--",
    "---",
    "—",
    ".",
    "..",
    "n/a",
    "#n/a",
    "#n/d",
    "n.a.",
    "n.d.",
    "nan",
    "null",
    "(null)",
    "<null>",
    "<na>",
    "s/d",
    "s/i",
    "sin dato",
    "sin datos",
    "not available",
    "no disponible",
    "missing",
    "undefined",
    "#null!",
    "#ref!",
    "#value!",
    "#div/0!",
];

/// The texts that mean a blank, but that can also be a category: `None` can be a type of cover.
const DOUBTFUL_BLANKS: [&str; 8] = [
    "na",
    "nd",
    "none",
    "unknown",
    "desconocido",
    "no aplica",
    "not applicable",
    "ninguno",
];

/// Tells if a text means a blank. `Some(false)` is a text that can also be a category.
pub(super) fn blank(text: &str) -> Option<bool> {
    let text = text.trim();
    if text.len() > 16 {
        return None;
    }
    let text = text.to_lowercase();
    if BLANKS.contains(&text.as_str()) {
        Some(true)
    } else {
        DOUBTFUL_BLANKS.contains(&text.as_str()).then_some(false)
    }
}

/// A pattern that finds exactly this text.
pub(super) fn escape(text: &str) -> String {
    text.chars()
        .flat_map(|c| {
            c.is_ascii_punctuation()
                .then_some('\\')
                .into_iter()
                .chain([c])
        })
        .collect()
}

/// Reads text as numbers without currency symbols and thousands separators.
/// `45%` is 0.45 and `(12)` is -12. Other text is null. A `unit` after the number is removed.
pub(super) fn parse_number(text: Expr, decimal_comma: bool, unit: Option<&str>) -> Expr {
    let mut clean = text.str().strip_chars(lit(NULL));
    if let Some(unit) = unit {
        let pattern = format!(r"(?i)\s*{}\s*$", escape(unit.trim()));
        clean = clean.str().replace(lit(pattern), lit(""), false);
    }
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

/// The type of the text values of a column. `values` are different texts without blanks, and
/// `counts` has their number of rows. `None` if the values are not dates and not numbers.
pub(super) fn hint(values: &Series, counts: &[u64]) -> PolarsResult<Option<TextHint>> {
    if values.is_empty() {
        return Ok(None);
    }
    let sample = values.head(Some(SAMPLE));
    if let Some(format) = date_format(values, &sample)? {
        return Ok(Some(format));
    }
    number_hint(values, counts, &sample)
}

/// The unit that is after the number in most texts, for example `kg` in `12 kg`.
fn unit_of(sample: &Series) -> PolarsResult<Option<String>> {
    let mut units: HashMap<&str, usize> = HashMap::new();
    for text in sample.str()?.iter().flatten() {
        let text = text.trim();
        let unit = text
            .trim_start_matches(|c: char| c.is_ascii_digit() || "+-., ".contains(c))
            .trim_end();
        let short = !unit.is_empty() && unit.len() < text.len() && unit.chars().count() <= 10;
        if short
            && unit
                .chars()
                .all(|c| c.is_alphabetic() || "°²³/. ".contains(c))
        {
            *units.entry(unit).or_default() += 1;
        }
    }
    let best = units
        .iter()
        .max_by_key(|(unit, count)| (**count, std::cmp::Reverse(**unit)))
        .map(|(unit, _)| *unit);
    // `KG` and `kg` are one unit.
    let same = |unit: &str| -> usize {
        let spellings = units
            .iter()
            .filter(|(u, _)| u.to_lowercase() == unit.to_lowercase());
        spellings.map(|(_, count)| count).sum()
    };
    Ok(best
        .filter(|unit| same(unit) * 10 >= sample.len() * 9)
        .map(ToOwned::to_owned))
}

/// Finds numbers in the texts. One value of ten can have another shape, because one bad value
/// makes a text column from a number column.
fn number_hint(values: &Series, counts: &[u64], sample: &Series) -> PolarsResult<Option<TextHint>> {
    let unit = unit_of(sample)?;
    let rows: u64 = counts.iter().sum();
    let mut best: Option<TextHint> = None;
    for decimal_comma in [false, true] {
        let pattern = number_pattern(decimal_comma, unit.as_deref());
        let fits =
            |values: &Series| eval(values, col("x").str().contains(lit(pattern.clone()), true));
        let first = fits(sample)?;
        if first.bool()?.sum().unwrap_or(0) as usize * 10 < sample.len() * 9 {
            continue;
        }
        let mask = fits(values)?;
        let (mut misfits, mut examples) = (0, Vec::new());
        for ((fits, count), text) in mask.bool()?.iter().zip(counts).zip(values.str()?.iter()) {
            if fits != Some(true) {
                misfits += count;
                if examples.len() < 3 {
                    examples.extend(text.map(ToOwned::to_owned));
                }
            }
        }
        let fewer = match &best {
            Some(TextHint::Number { misfits: found, .. }) => misfits < *found,
            _ => true,
        };
        if misfits * 10 <= rows && fewer {
            best = Some(TextHint::Number {
                decimal_comma,
                unit: unit.clone(),
                misfits,
                examples,
            });
        }
    }
    // `00123` is a code. As a number, it loses its zeros.
    if best.is_some() && unit.is_none() {
        let code = eval(
            values,
            col("x")
                .str()
                .contains(lit(r"^\s*0\d+\s*$"), true)
                .any(true),
        )?;
        if code.bool()?.get(0) == Some(true) {
            return Ok(None);
        }
    }
    Ok(best)
}

/// Finds the texts that are probably spelling mistakes of a more frequent text. `texts` has one
/// spelling of each text and its number of rows.
pub(super) fn typos(texts: &[(String, u64)]) -> Vec<Typo> {
    let mut found = Vec::new();
    let split: Vec<Vec<Vec<char>>> = texts
        .iter()
        .map(|(text, _)| {
            text.to_lowercase()
                .split_whitespace()
                .map(|word| word.chars().collect())
                .collect()
        })
        .collect();
    for (index, (text, count)) in texts.iter().enumerate() {
        let target = texts
            .iter()
            .enumerate()
            // A mistake is rare. Two frequent texts are two categories.
            .filter(|(other, (_, frequent))| *other != index && *frequent >= count * 10)
            .filter(|(other, _)| one_mistake(&split[index], &split[*other]))
            .max_by_key(|(other, (_, frequent))| (*frequent, std::cmp::Reverse(*other)));
        if let Some((_, (to, _))) = target {
            found.push(Typo {
                from: text.clone(),
                to: to.clone(),
                count: *count,
            });
        }
    }
    found.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.from.cmp(&b.from)));
    found.truncate(MAX_TYPOS);
    found
}

/// Tells if two texts are equal except for a small mistake in one long word. `Type 1` and
/// `Type 2` differ in a short word, so they are not a mistake.
fn one_mistake(a: &[Vec<char>], b: &[Vec<char>]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut different = a.iter().zip(b).filter(|(a, b)| a != b);
    let (Some((a, b)), None) = (different.next(), different.next()) else {
        return false;
    };
    let shortest = a.len().min(b.len());
    let letters = a.iter().chain(b).all(|c| c.is_alphabetic());
    let most = if shortest >= 9 { 2 } else { 1 };
    letters
        && shortest >= 5
        && a.len().abs_diff(b.len()) <= most
        // A person who writes fast forgets the accents too, so they are not one more mistake.
        && distance(&without_accents(a), &without_accents(b)) <= most
}

fn without_accents(word: &[char]) -> Vec<char> {
    word.iter()
        .map(|c| match c {
            'á' | 'à' | 'â' | 'ä' | 'ã' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'ô' | 'ö' | 'õ' => 'o',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            'ç' => 'c',
            other => *other,
        })
        .collect()
}

/// The number of letters to add, remove, change or swap to make `b` from `a`.
fn distance(a: &[char], b: &[char]) -> usize {
    let mut rows = vec![vec![0; b.len() + 1]; a.len() + 1];
    for (i, row) in rows.iter_mut().enumerate() {
        row[0] = i;
    }
    for (j, cell) in rows[0].iter_mut().enumerate() {
        *cell = j;
    }
    for i in 1..=a.len() {
        for j in 1..=b.len() {
            let change = usize::from(a[i - 1] != b[j - 1]);
            let mut best = (rows[i - 1][j] + 1)
                .min(rows[i][j - 1] + 1)
                .min(rows[i - 1][j - 1] + change);
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                best = best.min(rows[i - 2][j - 2] + 1);
            }
            rows[i][j] = best;
        }
    }
    rows[a.len()][b.len()]
}

/// The texts of a column that mean a blank or can mean one, most frequent first.
pub(super) fn placeholders(texts: &[(&str, u64)]) -> Vec<ValueCount> {
    let mut found: Vec<ValueCount> = texts
        .iter()
        .filter(|(text, _)| blank(text).is_some())
        .map(|(text, count)| ValueCount {
            value: (*text).to_owned(),
            count: *count,
        })
        .collect();
    found.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.value.cmp(&b.value)));
    found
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

/// The shape of the numbers in text form that [`parse_number`] reads.
fn number_pattern(decimal_comma: bool, unit: Option<&str>) -> String {
    let (group, point) = if decimal_comma {
        (r"\.", ",")
    } else {
        (",", r"\.")
    };
    let symbol = r"[$€£¥₹]?";
    let unit = unit
        .map(|u| format!(r"({}\s*)?", escape(u)))
        .unwrap_or_default();
    format!(
        r"(?i)^\s*\(?\s*[-+]?\s*{symbol}\s*[-+]?(\d{{1,3}}({group}\d{{3}})+|\d+)({point}\d+)?\s*[$€£¥₹%]?\s*{unit}\)?\s*$"
    )
}

/// Tells if all values are numbers in text form.
fn number_shape(values: &Series, decimal_comma: bool) -> PolarsResult<bool> {
    let pattern = number_pattern(decimal_comma, None);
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
pub(crate) fn convert_text(df: &DataFrame, decimal_comma: bool) -> PolarsResult<DataFrame> {
    read_columns(df, |text| converted(text, decimal_comma))
}

/// Gives each text column of a text file its type. All rows decide it, because a column can have
/// its first decimal or text after many rows.
pub(super) fn read_types(df: &DataFrame, decimal_comma: bool) -> PolarsResult<DataFrame> {
    read_columns(df, |text| match plain(text, decimal_comma)? {
        Some(values) => Ok(Some(values)),
        None => converted(text, decimal_comma),
    })
}

/// Replaces the text columns that `read` can change to another type.
fn read_columns(
    df: &DataFrame,
    read: impl Fn(&Series) -> PolarsResult<Option<Series>> + Sync,
) -> PolarsResult<DataFrame> {
    let columns = in_parallel(df.columns(), |column| {
        if column.dtype() != &DataType::String || column.null_count() == column.len() {
            return Ok(column.clone());
        }
        let values = read(column.as_materialized_series())?;
        Ok(values.map_or_else(
            || column.clone(),
            |values| values.with_name(column.name().clone()).into(),
        ))
    })?;
    DataFrame::new(df.height(), columns)
}

/// Reads whole numbers, decimal numbers and true/false. `None` is another type.
fn plain(text: &Series, decimal_comma: bool) -> PolarsResult<Option<Series>> {
    // The first rows are sufficient for most of the text columns.
    if plain_values(&text.head(Some(SAMPLE)), decimal_comma)?.is_none() {
        return Ok(None);
    }
    plain_values(text, decimal_comma)
}

fn plain_values(text: &Series, decimal_comma: bool) -> PolarsResult<Option<Series>> {
    let text = eval(text, col("x").str().strip_chars(lit(NULL)))?;
    // A value that does not convert becomes null.
    let read = |text: &Series, to: DataType| -> PolarsResult<Option<Series>> {
        let values = text.cast(&to)?;
        Ok((values.null_count() == text.null_count()).then_some(values))
    };
    if let Some(whole) = read(&text, DataType::Int64)? {
        // `05001` is a code. As a number, it loses its zero.
        let code = text
            .str()?
            .iter()
            .flatten()
            .any(|t| t.len() > 1 && t.starts_with('0'));
        return Ok((!code).then_some(whole));
    }
    let numbers = if decimal_comma {
        let comma = lit(",");
        // With a decimal comma, a point is a thousands separator. `parse_number` reads it.
        let no_point = when(col("x").str().contains_literal(lit(".")))
            .then(lit("."))
            .otherwise(col("x"));
        eval(&text, no_point.str().replace(comma, lit("."), true))?
    } else {
        text.clone()
    };
    if let Some(values) = read(&numbers, DataType::Float64)? {
        // A decimal number holds 15 digits. A longer key loses the others.
        let key = |t: &str| t.len() > 18 && t.bytes().all(|b| b.is_ascii_digit());
        if text.str()?.iter().flatten().any(key) {
            return Ok(None);
        }
        // Other programs write `nan` for a blank.
        return eval(&values, col("x").fill_nan(lit(NULL))).map(Some);
    }
    let lower = eval(&text, col("x").str().to_lowercase())?;
    let flags = lower.str()?;
    let known = flags.iter().flatten().all(|t| t == "true" || t == "false");
    Ok(known.then(|| flags.iter().map(|t| t.map(|t| t == "true")).collect()))
}

/// Reads the dates and the numbers with symbols, if their meaning is sure.
fn converted(text: &Series, decimal_comma: bool) -> PolarsResult<Option<Series>> {
    let values = text.drop_nulls();
    let sample = values.head(Some(SAMPLE));
    let change = match date_format(&values, &sample)? {
        Some(TextHint::Date { format, other }) => {
            other.is_none().then(|| parse_date(col("x"), &format))
        }
        _ => sure_number(&values, &sample, decimal_comma)?
            .map(|comma| parse_number(col("x"), comma, None)),
    };
    change.map(|change| eval(text, change)).transpose()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn guess(values: &[Option<&str>]) -> Option<TextHint> {
        let values = Series::new("x".into(), values).drop_nulls();
        hint(&values, &vec![1; values.len()]).unwrap()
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
        let number = |decimal_comma| {
            Some(TextHint::Number {
                decimal_comma,
                unit: None,
                misfits: 0,
                examples: vec![],
            })
        };
        assert_eq!(guess(&[Some("$1,234.50"), Some("$2")]), number(false));
        assert_eq!(guess(&[Some("45%"), Some("3.5 %")]), number(false));
        assert_eq!(guess(&[Some("1.234,5"), Some("2,75")]), number(true));
        assert_eq!(guess(&[Some("A-12"), Some("12")]), None);

        let read = |values: &[&str], decimal_comma| -> Vec<Option<f64>> {
            let series = Series::new("x".into(), values);
            let out = eval(&series, parse_number(col("x"), decimal_comma, None)).unwrap();
            out.f64().unwrap().iter().collect()
        };
        assert_eq!(guess(&[Some("00123"), Some("4567")]), None, "a code");
        assert_eq!(
            read(&["$1,234.50", "45%", "(12)", " -3 ", "none"], false),
            [Some(1234.5), Some(0.45), Some(-12.0), Some(-3.0), None]
        );
        assert_eq!(read(&["1.234,5 €"], true), [Some(1234.5)]);
    }

    #[test]
    fn one_bad_value_does_not_hide_the_numbers_and_the_unit_is_found() {
        let mut values: Vec<Option<&str>> = vec![Some("1,250 kg"); 1];
        values.extend([
            Some("12 kg"),
            Some("13.5kg"),
            Some("9 KG"),
            Some("7 kg"),
            Some("8 kg"),
        ]);
        let unit = |hint| match hint {
            Some(TextHint::Number { unit, misfits, .. }) => (unit, misfits),
            other => panic!("{other:?}"),
        };
        // `KG` is another text for the check of the most frequent unit.
        values.extend([Some("1 kg"), Some("2 kg"), Some("3 kg"), Some("4 kg")]);
        assert_eq!(unit(guess(&values)), (Some("kg".into()), 0));
        values.push(Some("5 lb"));
        assert_eq!(unit(guess(&values)), (Some("kg".into()), 1));
        let series = Series::new("x".into(), ["1,250 kg", "9 KG", "5 lb", "7"]);
        let out = eval(&series, parse_number(col("x"), false, Some("kg"))).unwrap();
        assert_eq!(
            out.f64().unwrap().iter().collect::<Vec<_>>(),
            [Some(1250.0), Some(9.0), None, Some(7.0)]
        );

        let mut plain: Vec<String> = (0..19).map(|n| n.to_string()).collect();
        plain.push("12O".into());
        let plain: Vec<Option<&str>> = plain.iter().map(|t| Some(t.as_str())).collect();
        let Some(TextHint::Number {
            misfits, examples, ..
        }) = guess(&plain)
        else {
            panic!("numbers");
        };
        assert_eq!((misfits, examples), (1, vec!["12O".to_owned()]));
        assert_eq!(guess(&[Some("A-12"), Some("12"), Some("13")]), None);
    }

    #[test]
    fn blanks_and_spelling_mistakes_are_found() {
        assert_eq!(
            (blank(" N/A "), blank("None"), blank("Cali")),
            (Some(true), Some(false), None)
        );
        let texts = |list: &[(&str, u64)]| -> Vec<(String, u64)> {
            list.iter().map(|(t, n)| ((*t).to_owned(), *n)).collect()
        };
        let found = typos(&texts(&[
            ("Bogotá", 500),
            ("Bogtoá", 2),
            ("Medellín", 300),
            ("Medelín", 20),
            ("Medelin", 8),
            ("Bogota", 5),
            ("Type 1", 400),
            ("Type 2", 3),
            ("Iran", 100),
            ("Iraq", 1),
            ("Austria", 90),
            ("Australia", 2),
            ("North Korea", 80),
            ("South Korea", 1),
        ]));
        let pairs: Vec<_> = found
            .iter()
            .map(|t| (t.from.as_str(), t.to.as_str()))
            .collect();
        assert_eq!(
            pairs,
            [
                ("Medelín", "Medellín"),
                ("Medelin", "Medellín"),
                ("Bogota", "Bogotá"),
                ("Bogtoá", "Bogotá")
            ]
        );
        // The two texts are frequent, so they are two categories.
        assert!(typos(&texts(&[("Marina", 50), ("Marino", 40)])).is_empty());
    }
}
