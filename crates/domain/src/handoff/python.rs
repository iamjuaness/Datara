//! Writes the steps of a table as pandas code.
//!
//! Each step gives the same rows as the engine. A case that pandas does not do in the same way is an
//! error with its reason, so the script stops there and never continues with other numbers.

use crate::dataset::transform::{
    AggregateFunction, ColumnType, Condition, FillStrategy, JoinKind, Step, TextCase, split_names,
};
use crate::formula::BinaryOp;

use super::script::{HIDDEN, Place, SQL, check_join, comparison, from_end, literal, number_text};
use super::term::{self, DatePart, Kind, Math, Reason, Result, Statistic, Term, TextFunction};

/// The functions that a script can use, with their names. A script gets only the ones that it calls.
pub(super) const HELPERS: &[(&str, &str)] = &[
    ("read_table", include_str!("python/read_table.py")),
    ("is_true", include_str!("python/is_true.py")),
    ("is_blank", include_str!("python/is_blank.py")),
    ("choose", include_str!("python/choose.py")),
    ("coalesce", include_str!("python/coalesce.py")),
    ("divide", include_str!("python/divide.py")),
    ("power", include_str!("python/power.py")),
    ("negate", include_str!("python/negate.py")),
    ("calculate", include_str!("python/calculate.py")),
    ("round_half", include_str!("python/round_half.py")),
    ("round_up", include_str!("python/round_up.py")),
    ("whole", include_str!("python/whole.py")),
    ("each_text", include_str!("python/each_text.py")),
    ("texts", include_str!("python/texts.py")),
    ("number_text", include_str!("python/number_text.py")),
    ("read_whole", include_str!("python/read_whole.py")),
    ("read_decimal", include_str!("python/read_decimal.py")),
    ("read_numbers", include_str!("python/read_numbers.py")),
    ("read_dates", include_str!("python/read_dates.py")),
    ("fill", include_str!("python/fill.py")),
    ("most_frequent", include_str!("python/most_frequent.py")),
    ("outliers", include_str!("python/outliers.py")),
    ("one_spelling", include_str!("python/one_spelling.py")),
    ("is_total", include_str!("python/is_total.py")),
    ("split_text", include_str!("python/split_text.py")),
    ("split_rows", include_str!("python/split_rows.py")),
    ("by_group", include_str!("python/by_group.py")),
    ("join", include_str!("python/join.py")),
    ("check", include_str!("python/check.py")),
    ("save", include_str!("python/save.py")),
];

/// The code of the letters that `strptime` of Python reads like the engine.
const DATE_CODES: [char; 11] = ['Y', 'y', 'm', 'd', 'B', 'b', 'H', 'I', 'M', 'S', 'p'];

/// A text in quotes.
pub(super) fn text(value: &str) -> String {
    let mut out = String::from("\"");
    for c in value.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            // The marks that change the direction of the text can hide code.
            c if c.is_control() || matches!(c, '\u{2028}'..='\u{202E}' | '\u{2066}'..='\u{2069}') => {
                out.push_str(&format!("\\u{:04x}", c as u32));
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn list<S: AsRef<str>>(values: &[S]) -> String {
    let values: Vec<String> = values.iter().map(|v| text(v.as_ref())).collect();
    format!("[{}]", values.join(", "))
}

fn cell(column: &str) -> String {
    format!("df[{}]", text(column))
}

/// A value of a filter as the type of its column.
fn value(value: &str, kind: Kind) -> Result<String> {
    term(&literal(value, kind)?, "df", true)
}

/// The column as text, as the engine writes it.
fn as_text(column: &str, kind: Kind) -> String {
    let cell = cell(column);
    match kind {
        Kind::Text => cell,
        Kind::Float => format!("number_text({cell})"),
        _ => format!("{cell}.astype(\"large_string[pyarrow]\")"),
    }
}

fn keep(condition: &str) -> Vec<String> {
    vec![format!("df = df[{condition}].reset_index(drop=True)")]
}

fn set(column: &str, value: &str) -> Vec<String> {
    vec![format!("{} = {value}", cell(column))]
}

/// The code of a step.
#[expect(clippy::too_many_lines, reason = "one block for each step")]
pub(super) fn step(step: &Step, at: &Place<'_>) -> Result<Vec<String>> {
    let kind = |name: &str| at.kind(name);
    Ok(match step {
        Step::Select { columns } => vec![format!("df = df[{}]", list(columns))],
        Step::Drop { columns } => vec![format!("df = df.drop(columns={})", list(columns))],
        Step::Rename { from, to } => vec![format!(
            "df = df.rename(columns={{{}: {}}})",
            text(from),
            text(to)
        )],
        Step::Cast { column, to } => cast(column, kind(column)?, *to)?,
        Step::ParseDate { column, format } => {
            let codes: Vec<char> = format.split('%').skip(1).filter_map(|p| p.chars().next()).collect();
            if codes.iter().any(|c| !DATE_CODES.contains(c)) {
                return Err(format!("the date format {format} has a code that is different in Python"));
            }
            let time = if format.contains("%H") || format.contains("%I") {
                ", time=True"
            } else {
                ""
            };
            set(
                column,
                &format!("read_dates({}, {}{time})", cell(column), text(format)),
            )
        }
        Step::ParseNumber {
            column,
            decimal_comma,
            unit,
        } => {
            let mut options = String::new();
            if *decimal_comma {
                options.push_str(", decimal_comma=True");
            }
            if let Some(unit) = unit {
                options.push_str(&format!(", unit={}", text(unit.trim())));
            }
            set(column, &format!("read_numbers({}{options})", cell(column)))
        }
        Step::Filter {
            column,
            condition,
            value: compared,
            values,
        } => {
            let kind = kind(column)?;
            let compared = compared.as_deref().unwrap_or_default();
            let x = cell(column);
            let lower = format!("{}.str.lower()", as_text(column, kind));
            let part = text(&compared.to_lowercase());
            keep(&match condition {
                Condition::IsNull => format!("{x}.isna()"),
                Condition::IsNotNull => format!("{x}.notna()"),
                Condition::Contains => format!("is_true({lower}.str.contains({part}, regex=False))"),
                Condition::NotContains => {
                    format!("~is_true({lower}.str.contains({part}, regex=False))")
                }
                Condition::StartsWith => format!("is_true({lower}.str.startswith({part}))"),
                Condition::EndsWith => format!("is_true({lower}.str.endswith({part}))"),
                Condition::In | Condition::NotIn => {
                    let known: Vec<String> = values
                        .iter()
                        .flatten()
                        .map(|v| value(v, kind))
                        .collect::<Result<_>>()?;
                    let blank = if values.contains(&None) {
                        format!(" | {x}.isna()")
                    } else {
                        String::new()
                    };
                    let found = format!("(({x}.isin([{}]) & {x}.notna()){blank})", known.join(", "));
                    if *condition == Condition::In {
                        found
                    } else {
                        format!("~{found}")
                    }
                }
                compare => {
                    let sign = match compare {
                        Condition::Equals => "==",
                        Condition::NotEquals => "!=",
                        Condition::Greater => ">",
                        Condition::GreaterOrEqual => ">=",
                        Condition::Less => "<",
                        _ => "<=",
                    };
                    format!("is_true({x} {sign} {})", value(compared, kind)?)
                }
            })
        }
        Step::Sort { column, descending } => vec![format!(
            "df = df.sort_values({}, ascending={}, kind=\"stable\", na_position=\"last\", ignore_index=True)",
            text(column),
            if *descending { "False" } else { "True" }
        )],
        Step::Dedupe { columns } => {
            let subset = if columns.is_empty() {
                String::new()
            } else {
                format!("subset={}, ", list(columns))
            };
            vec![format!("df = df.drop_duplicates({subset}ignore_index=True)")]
        }
        Step::Aggregate { by, aggregations, .. } => {
            let mut results = Vec::new();
            let measures = aggregations
                .iter()
                .any(|a| a.function == AggregateFunction::Measure);
            let rows = if by.is_empty() || measures { "g" } else { "groups" };
            for aggregation in aggregations {
                let name = text(&aggregation.output_name());
                let column = aggregation.column.as_deref().unwrap_or_default();
                let x = format!("{rows}[{}]", text(column));
                let result = match aggregation.function {
                    AggregateFunction::Count if rows == "g" => "len(g)".to_owned(),
                    AggregateFunction::Count => "groups.size()".to_owned(),
                    AggregateFunction::Sum => format!("{x}.sum()"),
                    AggregateFunction::Mean => format!("{x}.mean()"),
                    AggregateFunction::Min => format!("{x}.min()"),
                    AggregateFunction::Max => format!("{x}.max()"),
                    AggregateFunction::Median => format!("{x}.median()"),
                    AggregateFunction::Std => format!("{x}.std()"),
                    AggregateFunction::Q1 => format!("{x}.quantile(0.25)"),
                    AggregateFunction::Q3 => format!("{x}.quantile(0.75)"),
                    AggregateFunction::Distinct => format!("{x}.nunique()"),
                    AggregateFunction::Measure => {
                        self::term(&at.measure(step, column)?, "g", false)?
                    }
                };
                results.push(if rows == "g" {
                    format!("    {name}: lambda g: {result},")
                } else {
                    format!("    {name}: {result},")
                });
            }
            let mut lines = Vec::new();
            if rows == "g" {
                lines.push(format!("df = by_group(df, {}, {{", list(by)));
                lines.extend(results);
                lines.push("})".to_owned());
            } else {
                lines.push(format!(
                    "groups = df.groupby({}, sort=False, dropna=False)",
                    list(by)
                ));
                lines.push("df = pd.DataFrame({".to_owned());
                lines.extend(results);
                lines.push("}).reset_index()".to_owned());
            }
            lines
        }
        Step::AddColumn { name, formula } => {
            set(name, &term(&term::column(formula, at)?, "df", true)?)
        }
        Step::Join {
            version_id,
            how,
            on,
            prefix,
            steps,
            ..
        } => {
            check_join(steps)?;
            let other = at.input(*version_id)?;
            let on: Vec<String> = on
                .iter()
                .map(|k| format!("({}, {})", text(&k.left), text(&k.right)))
                .collect();
            let how = match how {
                JoinKind::Inner => "inner",
                JoinKind::Left => "left",
            };
            let prefix = prefix
                .as_ref()
                .map(|p| format!(", prefix={}", text(p)))
                .unwrap_or_default();
            vec![
                format!("other = read_table({})", text(&other.file)),
                format!("df = join(df, other, \"{how}\", on=[{}]{prefix})", on.join(", ")),
            ]
        }
        Step::Union { version_id, .. } => {
            let other = at.input(*version_id)?;
            at.same_kinds(other)?;
            vec![
                format!("other = read_table({})", text(&other.file)),
                "df = pd.concat([df, other[df.columns]], ignore_index=True)".to_owned(),
            ]
        }
        Step::FillNull {
            column,
            strategy,
            value: new,
        } => {
            let kind = kind(column)?;
            let x = cell(column);
            let whole = if kind == Kind::Int { ", whole_number=True" } else { "" };
            let filled = match strategy {
                FillStrategy::Value => {
                    format!("{x}.fillna({})", value(new.as_deref().unwrap_or_default(), kind)?)
                }
                FillStrategy::Mean => format!("fill({x}, {x}.mean(){whole})"),
                FillStrategy::Median => format!("fill({x}, {x}.median(){whole})"),
                FillStrategy::Mode => format!("fill({x}, most_frequent({x}))"),
                FillStrategy::Forward => format!("{x}.ffill()"),
                FillStrategy::Backward => format!("{x}.bfill()"),
            };
            set(column, &filled)
        }
        Step::DropNulls { columns } => {
            let subset = if columns.is_empty() {
                String::new()
            } else {
                format!("subset={}, ", list(columns))
            };
            vec![format!("df = df.dropna({subset}ignore_index=True)")]
        }
        Step::Trim { column } => set(column, &format!("{}.str.strip()", cell(column))),
        Step::ChangeCase { column, case } => {
            let function = match case {
                TextCase::Lower => "lower",
                TextCase::Upper => "upper",
            };
            set(column, &format!("{}.str.{function}()", cell(column)))
        }
        Step::Mask { .. } => return Err(HIDDEN.to_owned()),
        Step::Replace { column, from, to } => {
            let kind = kind(column)?;
            let x = cell(column);
            let to = match to {
                Some(to) => value(to, kind)?,
                None => "pd.NA".to_owned(),
            };
            set(
                column,
                &format!("choose({x} == {}, {to}, {x})", value(from, kind)?),
            )
        }
        Step::RemoveOutliers { column } => keep(&format!("~outliers({})", cell(column))),
        Step::Split {
            column,
            separator,
            parts,
            mode,
            names,
            remove,
        } => {
            let last = from_end(*mode)?;
            let names = split_names(column, *parts, names);
            let mut lines = vec![format!(
                "parts = split_text({}, {}, {parts}{})",
                cell(column),
                text(separator),
                if last { ", from_end=True" } else { "" }
            )];
            if *remove {
                lines.push(format!("place = df.columns.get_loc({})", text(column)));
                lines.push(format!("df = df.drop(columns=[{}])", text(column)));
            }
            for (index, name) in names.iter().enumerate() {
                lines.push(if *remove {
                    format!("df.insert(place + {index}, {}, parts[{index}])", text(name))
                } else {
                    format!("{} = parts[{index}]", cell(name))
                });
            }
            lines
        }
        Step::SplitRows { column, separator } => vec![format!(
            "df = split_rows(df, {}, {})",
            text(column),
            text(separator)
        )],
        Step::Unpivot {
            columns,
            name,
            value,
        } => {
            at.one_kind(columns)?;
            vec![format!(
                "df = df.melt(id_vars=[c for c in df.columns if c not in {columns}], value_vars={columns}, var_name={}, value_name={})",
                text(name),
                text(value),
                columns = list(columns),
            )]
        }
        Step::AddIndex { name } => vec![format!(
            "df.insert(0, {}, range(1, len(df) + 1))",
            text(name)
        )],
        Step::Limit { rows } => vec![format!("df = df.head({rows})")],
        Step::Sample { rows } => vec![format!(
            "df = df.iloc[:: max(1, (len(df) + {}) // {rows})].reset_index(drop=True)",
            rows.saturating_sub(1)
        )],
        Step::RemoveRows { rows } => {
            let rows: Vec<String> = rows.iter().map(|r| r.saturating_sub(1).to_string()).collect();
            vec![format!(
                "df = df[~df.reset_index(drop=True).index.isin([{}])].reset_index(drop=True)",
                rows.join(", ")
            )]
        }
        Step::SkipRows { first, last } => vec![format!(
            "df = df.iloc[{first} : max({first}, len(df) - {last})].reset_index(drop=True)"
        )],
        Step::PromoteHeader => {
            let names: Vec<&str> = at.after.iter().map(|c| c.name.as_str()).collect();
            vec![
                "df = df.iloc[1:].reset_index(drop=True)".to_owned(),
                format!("df.columns = {}", list(&names)),
            ]
        }
        Step::Unify { column } => set(column, &format!("one_spelling({})", cell(column))),
        Step::BlankValues { column, values } => {
            let mut blanks: Vec<String> = values.iter().map(|v| v.trim().to_lowercase()).collect();
            blanks.sort_unstable();
            blanks.dedup();
            let mut lines = vec![format!("blanks = set({})", list(&blanks))];
            lines.extend(set(
                column,
                &format!(
                    "each_text({}, lambda t: None if t.strip().lower() in blanks else t)",
                    cell(column)
                ),
            ));
            lines
        }
        Step::MapValues { column, pairs } => {
            let pairs: Vec<String> = pairs
                .iter()
                .map(|p| format!("{}: {}", text(&p.from), text(&p.to)))
                .collect();
            let mut lines = vec![format!("new_texts = {{{}}}", pairs.join(", "))];
            lines.extend(set(
                column,
                &format!("each_text({}, lambda t: new_texts.get(t, t))", cell(column)),
            ));
            lines
        }
        Step::RemoveTotals { column } => keep(&format!("~is_total({})", cell(column))),
        Step::Sql { .. } => return Err(SQL.to_owned()),
    })
}

fn cast(column: &str, from: Kind, to: ColumnType) -> Result<Vec<String>> {
    let x = cell(column);
    let arrow = |name: &str| format!("{x}.astype(\"{name}[pyarrow]\")");
    let value = match (from, to) {
        (Kind::Text, ColumnType::String)
        | (Kind::Int, ColumnType::Int64)
        | (Kind::Float, ColumnType::Float64)
        | (Kind::Bool, ColumnType::Boolean)
        | (Kind::Date, ColumnType::Date)
        | (Kind::Datetime, ColumnType::Datetime) => x,
        (_, ColumnType::String) => as_text(column, from),
        (Kind::Text, ColumnType::Int64) => format!("read_whole({x})"),
        (Kind::Text, ColumnType::Float64) => format!("read_decimal({x})"),
        (Kind::Text, ColumnType::Date) => format!("read_dates({x}, \"%Y-%m-%d\")"),
        (Kind::Float, ColumnType::Int64) => format!("whole({x})"),
        (Kind::Bool, ColumnType::Int64) => arrow("int64"),
        (Kind::Int | Kind::Bool, ColumnType::Float64) => arrow("float64"),
        (Kind::Int | Kind::Float, ColumnType::Boolean) => format!("({x} != 0)"),
        (Kind::Date, ColumnType::Datetime) => arrow("timestamp[us]"),
        (Kind::Datetime, ColumnType::Date) => arrow("date32"),
        _ => return Err(format!("the change of {column} to {to:?} is different in pandas")),
    };
    Ok(set(column, &value))
}

/// The code of a formula. `rows` is the name of the table. With `each`, the formula has a value for
/// each row. Without it, the formula has one value for the table.
pub(super) fn term(value: &Term, rows: &str, each: bool) -> Result<String> {
    let inner = |value: &Term| term(value, rows, each);
    let needs_rows = |value: &Term| {
        if each && value.has_column() && !matches!(value, Term::Aggregate { .. }) {
            Ok(())
        } else {
            Err("a function of text or dates reads one value and not a column".to_owned())
        }
    };
    Ok(match value {
        Term::Number(n) if *n < 0.0 => format!("({})", number_text(*n)),
        Term::Number(n) => number_text(*n),
        Term::Text(value) => text(value),
        Term::Bool(true) => "True".to_owned(),
        Term::Bool(false) => "False".to_owned(),
        Term::Date(value) => format!("dt.date.fromisoformat(\"{value}\")"),
        Term::Datetime(value) => format!("dt.datetime.fromisoformat(\"{value}\")"),
        Term::Blank => "pd.NA".to_owned(),
        Term::Column { name, .. } => format!("{rows}[{}]", text(name)),
        Term::Measure(_, value) => inner(value)?,
        Term::Arithmetic(op, a, b) => {
            let (a, b) = (inner(a)?, inner(b)?);
            match op {
                BinaryOp::Add => format!("({a} + {b})"),
                BinaryOp::Subtract => format!("({a} - {b})"),
                BinaryOp::Power => format!("power({a}, {b})"),
                _ => format!("({a} * {b})"),
            }
        }
        Term::Divide(a, b) => format!("divide({}, {})", inner(a)?, inner(b)?),
        Term::Negative(value) => format!("(-{})", inner(value)?),
        Term::Compare(op, a, b) => {
            let sign = match comparison(*op) {
                "=" => "==",
                "<>" => "!=",
                sign => sign,
            };
            format!("({} {sign} {})", inner(a)?, inner(b)?)
        }
        Term::IsBlank(value) => format!("is_blank({})", inner(value)?),
        Term::And(a, b) => format!("({} & {})", inner(a)?, inner(b)?),
        Term::Or(a, b) => format!("({} | {})", inner(a)?, inner(b)?),
        Term::Not(value) => format!("negate({})", inner(value)?),
        Term::If(condition, yes, no) => format!(
            "choose({}, {}, {})",
            inner(condition)?,
            inner(yes)?,
            inner(no)?
        ),
        Term::Coalesce(values) => {
            let values: Vec<String> = values.iter().map(inner).collect::<Result<_>>()?;
            format!("coalesce({})", values.join(", "))
        }
        Term::Join(values) => {
            let values: Vec<String> = values
                .iter()
                .map(|v| {
                    Ok::<_, Reason>(match v {
                        Term::Text(value) => text(value),
                        v => format!("texts({})", inner(v)?),
                    })
                })
                .collect::<Result<_>>()?;
            format!("({})", values.join(" + "))
        }
        Term::Math(function, value) => {
            let x = inner(value)?;
            match function {
                Math::Abs => format!("abs({x})"),
                Math::Round(digits) => format!("calculate(lambda v: round_half(v, {digits}), {x})"),
                Math::RoundUp(digits) => format!("calculate(lambda v: round_up(v, {digits}), {x})"),
                Math::RoundDown(digits) => format!(
                    "calculate(lambda v: np.trunc(v * 10.0**{digits}) / 10.0**{digits}, {x})"
                ),
                Math::Floor => format!("whole(calculate(np.floor, {x}))"),
                Math::Sign => format!("whole(calculate(np.sign, {x}))"),
                Math::Sqrt => format!("calculate(np.sqrt, {x})"),
                Math::Exp => format!("calculate(np.exp, {x})"),
                Math::Ln => format!("calculate(np.log, {x})"),
                Math::Log10 => format!("calculate(np.log10, {x})"),
            }
        }
        Term::TextFunction(function, value) => {
            needs_rows(value)?;
            let x = format!("texts({})", inner(value)?);
            match function {
                TextFunction::Upper => format!("{x}.str.upper()"),
                TextFunction::Lower => format!("{x}.str.lower()"),
                TextFunction::Trim => {
                    format!("each_text({x}, lambda t: re.sub(r\"\\s+\", \" \", t.strip()))")
                }
                TextFunction::Length => format!("{x}.str.len()"),
                TextFunction::Left(count) => format!("{x}.str[:{count}]"),
                TextFunction::Right(0) => format!("{x}.str[:0]"),
                TextFunction::Right(count) => format!("{x}.str[-{count}:]"),
            }
        }
        Term::DatePart(part, value) => {
            needs_rows(value)?;
            let part = match part {
                DatePart::Year => "year",
                DatePart::Quarter => "quarter",
                DatePart::Month => "month",
                DatePart::Day => "day",
            };
            format!("{}.dt.{part}", inner(value)?)
        }
        Term::Aggregate {
            function,
            value,
            rows: filter,
        } => {
            let mut x = term(value, rows, true)?;
            if let Some(filter) = filter {
                x = format!("{x}[is_true({})]", term(filter, rows, true)?);
            }
            match function {
                Statistic::Sum => format!("{x}.sum()"),
                Statistic::Mean => format!("{x}.mean()"),
                Statistic::Min => format!("{x}.min()"),
                Statistic::Max => format!("{x}.max()"),
                Statistic::Median => format!("{x}.median()"),
                Statistic::Count => format!("{x}.count()"),
                Statistic::Distinct => format!("{x}.nunique()"),
                Statistic::StdSample => format!("{x}.std()"),
                Statistic::StdPopulation => format!("{x}.std(ddof=0)"),
                Statistic::VarSample => format!("{x}.var()"),
                Statistic::VarPopulation => format!("{x}.var(ddof=0)"),
            }
        }
        Term::Rows(None) => format!("len({rows})"),
        Term::Rows(Some(filter)) => format!("int(is_true({}).sum())", term(filter, rows, true)?),
    })
}

/// The first lines of the script, without the helpers.
pub(super) const START: &str = "\
import datetime as dt
import re
from collections import Counter
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.compute as pc

FOLDER = Path(__file__).resolve().parent
";

/// The line that stops the script at a step without a translation.
pub(super) fn stop(message: &str) -> String {
    format!("raise NotImplementedError({})", text(message))
}

pub(super) fn read(file: &str) -> String {
    format!("df = read_table({})", text(file))
}

/// The lines that compare the table with the table of Datara and save it.
pub(super) fn end(expected: &str, result: &str, ordered: bool) -> Vec<String> {
    let ordered = if ordered { "" } else { ", ordered=False" };
    vec![
        format!("check(df, {}{ordered})", text(expected)),
        format!("save(df, {})", text(result)),
    ]
}
