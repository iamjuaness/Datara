//! Writes the steps of a table as pandas code.
//!
//! Each step gives the same rows as the engine. A case that pandas does not do in the same way is an
//! error with its reason, so the script stops there and never continues with other numbers.

use crate::dataset::transform::{
    AggregateFunction, Band, BinMethod, ColumnType, Condition, EncodeMode, Fallback, FillStrategy,
    JoinKind, OutlierAction, OutlierMethod, ScaleMode, Step, TextCase, WindowFunction, number,
    numbers, split_names,
};
use crate::formula::BinaryOp;

use super::pattern::{self, Part};
use super::script::{
    HIDDEN, Place, RANDOM, SQL, check_join, comparison, edges, from_end, literal, number_text,
    range_names,
};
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
    ("interpolate", include_str!("python/interpolate.py")),
    ("fill_groups", include_str!("python/fill_groups.py")),
    ("group_numbers", include_str!("python/group_numbers.py")),
    ("most_frequent", include_str!("python/most_frequent.py")),
    ("outlier_limits", include_str!("python/outlier_limits.py")),
    ("is_outlier", include_str!("python/is_outlier.py")),
    ("cap", include_str!("python/cap.py")),
    ("one_spelling", include_str!("python/one_spelling.py")),
    ("is_total", include_str!("python/is_total.py")),
    ("split_text", include_str!("python/split_text.py")),
    ("split_rows", include_str!("python/split_rows.py")),
    ("by_group", include_str!("python/by_group.py")),
    ("window", include_str!("python/window.py")),
    ("days_between", include_str!("python/days_between.py")),
    ("cut_points", include_str!("python/cut_points.py")),
    ("range_names", include_str!("python/range_names.py")),
    ("ranges", include_str!("python/ranges.py")),
    ("scale", include_str!("python/scale.py")),
    ("join", include_str!("python/join.py")),
    ("has_match", include_str!("python/has_match.py")),
    ("add_rows", include_str!("python/add_rows.py")),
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
            c if c.is_control()
                || matches!(c, '\u{2028}'..='\u{202E}' | '\u{2066}'..='\u{2069}') =>
            {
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
            let codes: Vec<char> = format
                .split('%')
                .skip(1)
                .filter_map(|p| p.chars().next())
                .collect();
            if codes.iter().any(|c| !DATE_CODES.contains(c)) {
                return Err(format!(
                    "the date format {format} has a code that is different in Python"
                ));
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
                Condition::Contains => {
                    format!("is_true({lower}.str.contains({part}, regex=False))")
                }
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
                    let found =
                        format!("(({x}.isin([{}]) & {x}.notna()){blank})", known.join(", "));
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
        Step::Sort {
            column,
            descending,
            then,
        } => {
            let columns: Vec<&str> = std::iter::once(column.as_str())
                .chain(then.iter().map(|k| k.column.as_str()))
                .collect();
            let ascending: Vec<&str> = std::iter::once(*descending)
                .chain(then.iter().map(|k| k.descending))
                .map(|descending| if descending { "False" } else { "True" })
                .collect();
            vec![format!(
                "df = df.sort_values({}, ascending=[{}], kind=\"stable\", na_position=\"last\", ignore_index=True)",
                list(&columns),
                ascending.join(", ")
            )]
        }
        Step::Dedupe { columns } => {
            let subset = if columns.is_empty() {
                String::new()
            } else {
                format!("subset={}, ", list(columns))
            };
            vec![format!(
                "df = df.drop_duplicates({subset}ignore_index=True)"
            )]
        }
        Step::Aggregate {
            by, aggregations, ..
        } => {
            let mut results = Vec::new();
            let measures = aggregations
                .iter()
                .any(|a| a.function == AggregateFunction::Measure);
            let rows = if by.is_empty() || measures {
                "g"
            } else {
                "groups"
            };
            for aggregation in aggregations {
                let name = text(&aggregation.output_name());
                let column = aggregation.column.as_deref().unwrap_or_default();
                let x = format!("{rows}[{}]", text(column));
                let result = match aggregation.function {
                    AggregateFunction::Count if rows == "g" => "len(g)".to_owned(),
                    AggregateFunction::Count => "groups.size()".to_owned(),
                    AggregateFunction::Measure => {
                        self::term(&at.measure(step, column)?, "g", false)?
                    }
                    function => summary(function, &x),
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
            let on = on.join(", ");
            let prefix = prefix
                .as_ref()
                .map(|p| format!(", prefix={}", text(p)))
                .unwrap_or_default();
            let joined = |how: &str| {
                vec![format!(
                    "df = join(df, other, \"{how}\", on=[{on}]{prefix})"
                )]
            };
            let mut lines = vec![format!("other = read_table({})", text(&other.file))];
            lines.extend(match how {
                JoinKind::Inner => joined("inner"),
                JoinKind::Left => joined("left"),
                JoinKind::Full => joined("full"),
                JoinKind::Semi => keep(&format!("has_match(df, other, on=[{on}])")),
                JoinKind::Anti => keep(&format!("~has_match(df, other, on=[{on}])")),
            });
            lines
        }
        Step::Union {
            version_id, source, ..
        } => {
            let other = at.input(*version_id)?;
            at.same_kinds(other)?;
            let mut lines = vec![format!("other = read_table({})", text(&other.file))];
            if source.is_some() {
                lines.push("rows = len(df)".to_owned());
            }
            lines.push("df = add_rows(df, other)".to_owned());
            if let Some(source) = source {
                lines.extend(set(
                    &source.name,
                    &format!(
                        "pd.array([{}] * rows + [{}] * len(other), dtype=\"large_string[pyarrow]\")",
                        text(&source.this),
                        text(&source.other)
                    ),
                ));
            }
            lines
        }
        Step::FillNull {
            column,
            strategy,
            round,
            value: new,
            by,
            bands,
            fallback,
            flag,
        } => {
            let kind = kind(column)?;
            let x = cell(column);
            let whole = if kind == Kind::Int {
                ", whole_number=True"
            } else {
                ""
            };
            let nearest = if *round && kind == Kind::Int {
                ", nearest=True"
            } else {
                ""
            };
            let filled = |x: &str| {
                Ok::<_, Reason>(match strategy {
                    FillStrategy::Value => {
                        let new = value(new.as_deref().unwrap_or_default(), kind)?;
                        format!("{x}.fillna({new})")
                    }
                    FillStrategy::Mean => format!("fill({x}, {x}.mean(){whole}{nearest})"),
                    FillStrategy::Median => format!("fill({x}, {x}.median(){whole}{nearest})"),
                    FillStrategy::Mode => format!("fill({x}, most_frequent({x}))"),
                    FillStrategy::Forward => format!("{x}.ffill()"),
                    FillStrategy::Backward => format!("{x}.bfill()"),
                    FillStrategy::Interpolate if !kind.is_number() => return Err(LINE.to_owned()),
                    FillStrategy::Interpolate => format!("interpolate({x}{whole})"),
                })
            };
            let grouped = *strategy != FillStrategy::Value && !(by.is_empty() && bands.is_empty());
            let mut lines = Vec::new();
            if flag.is_some() {
                lines.push(format!("blank = {x}.isna()"));
            }
            lines.extend(set(
                column,
                &if grouped {
                    format!(
                        "fill_groups(df, {}, lambda x: {}{}{}{})",
                        text(column),
                        filled("x")?,
                        by_option(by),
                        bands_option(bands)?,
                        if *fallback == Some(Fallback::Blank) {
                            ", overall=False"
                        } else {
                            ""
                        }
                    )
                } else {
                    filled(&x)?
                },
            ));
            if let Some(flag) = flag {
                lines.extend(set(flag, &format!("blank & {x}.notna()")));
            }
            lines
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
        Step::RemoveOutliers {
            column,
            method,
            limit,
            action,
            by,
            name,
        } => {
            let x = cell(column);
            let method = method.unwrap_or_default();
            let limit = limit
                .as_deref()
                .and_then(number)
                .unwrap_or_else(|| method.limit());
            let method = match method {
                OutlierMethod::Iqr => "iqr",
                OutlierMethod::ZScore => "zscore",
                OutlierMethod::Mad => "mad",
                OutlierMethod::Percentile => "percentile",
            };
            let mut lines = vec![format!(
                "low, high = outlier_limits(df, {}, \"{method}\", {}{})",
                text(column),
                number_text(limit),
                by_option(by)
            )];
            let found = format!("is_outlier({x}, low, high)");
            lines.extend(match action.unwrap_or_default() {
                OutlierAction::Remove => keep(&format!("~{found}")),
                OutlierAction::Blank => set(column, &format!("choose({found}, pd.NA, {x})")),
                OutlierAction::Cap => set(column, &format!("cap({x}, low, high)")),
                OutlierAction::Flag => {
                    let name = name.clone().unwrap_or_else(|| format!("{column}_outlier"));
                    set(&name, &found)
                }
            });
            lines
        }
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
        // The rows of a random step come from a file.
        Step::Partition { .. } => return Err(RANDOM.to_owned()),
        Step::Sample { rows, .. } => vec![format!(
            "df = df.iloc[:: max(1, (len(df) + {}) // {rows})].reset_index(drop=True)",
            rows.saturating_sub(1)
        )],
        Step::RemoveRows { rows } => {
            let rows: Vec<String> = rows
                .iter()
                .map(|r| r.saturating_sub(1).to_string())
                .collect();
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
        Step::Pivot {
            rows,
            column,
            values,
            value: summarized,
            function,
        } => {
            let column_kind = kind(column)?;
            let mut lines = vec![format!("df = by_group(df, {}, {{", list(rows))];
            for name in values {
                let same = format!(
                    "is_true(g[{}] == {})",
                    text(column),
                    value(name, column_kind)?
                );
                let result = if *function == AggregateFunction::Count {
                    format!("int({same}.sum())")
                } else {
                    summary(*function, &format!("g.loc[{same}, {}]", text(summarized)))
                };
                lines.push(format!("    {}: lambda g: {result},", text(name)));
            }
            lines.push("})".to_owned());
            lines
        }
        Step::Window {
            name,
            function,
            column,
            by,
            order_by,
            descending,
            size,
        } => {
            let column = column.as_deref().unwrap_or_default();
            let x = format!("g[{}]", text(column));
            let near = |usual: u32| size.unwrap_or(usual);
            let before = format!("{x}.shift({})", near(1));
            let mut ordered = true;
            let mut rank = |method: &str| {
                ordered = false;
                format!(
                    "whole({x}.rank(method=\"{method}\", ascending={}))",
                    if *descending { "False" } else { "True" }
                )
            };
            let rolling =
                |function: &str| format!("{x}.rolling({}, min_periods=1).{function}()", near(3));
            let result = match function {
                WindowFunction::Rank => rank("min"),
                WindowFunction::DenseRank => rank("dense"),
                WindowFunction::RowNumber => "np.arange(len(g)) + 1".to_owned(),
                WindowFunction::Lag => before,
                WindowFunction::Lead => format!("{x}.shift(-{})", near(1)),
                WindowFunction::Difference if kind(column)?.is_time() => {
                    format!("days_between({x}, {before})")
                }
                WindowFunction::Difference => format!("{x} - {before}"),
                WindowFunction::PercentChange => format!("divide({x}, {before}) - 1"),
                WindowFunction::RunningTotal => format!("{x}.fillna(0).cumsum()"),
                WindowFunction::MovingAverage => rolling("mean"),
                WindowFunction::MovingSum if kind(column)? == Kind::Int => {
                    format!("whole({})", rolling("sum"))
                }
                WindowFunction::MovingSum => rolling("sum"),
                WindowFunction::ShareOfTotal => {
                    ordered = false;
                    format!("divide({x}, {x}.sum())")
                }
            };
            let order = match order_by.as_ref().filter(|_| ordered) {
                Some(column) => format!(
                    ", order_by={}{}",
                    text(column),
                    if *descending { ", descending=True" } else { "" }
                ),
                None => String::new(),
            };
            set(
                name,
                &format!("window(df, lambda g: {result}{}{order})", by_option(by)),
            )
        }
        Step::Bin {
            column,
            name,
            method,
            count,
            edges: limits,
            labels,
        } => {
            let x = cell(column);
            let (points, names) = if *method == BinMethod::Edges {
                let limits = numbers(limits)?;
                let names = if labels.is_empty() {
                    range_names(&limits)
                } else {
                    labels.clone()
                };
                (format!("[{}]", edges(&limits)), list(&names))
            } else {
                let points = format!(
                    "cut_points({x}, {}, equal_width={}{})",
                    count.unwrap_or(2),
                    if *method == BinMethod::Width {
                        "True"
                    } else {
                        "False"
                    },
                    if kind(column)? == Kind::Int {
                        ", whole_number=True"
                    } else {
                        ""
                    }
                );
                let names = if labels.is_empty() {
                    format!("range_names({x}, points)")
                } else {
                    list(labels)
                };
                (points, names)
            };
            let mut lines = vec![format!("points = {points}")];
            lines.extend(set(name, &format!("ranges({x}, points, {names})")));
            lines
        }
        Step::Encode {
            column,
            how,
            values,
            remove,
        } => {
            let kind = kind(column)?;
            let x = cell(column);
            let known: Vec<String> = values
                .iter()
                .map(|v| value(v, kind))
                .collect::<Result<_>>()?;
            let new: Vec<(String, String)> = match how {
                EncodeMode::OneHot => values
                    .iter()
                    .zip(&known)
                    .map(|(name, value)| {
                        let same = format!("is_true({x} == {value}).astype(\"int64[pyarrow]\")");
                        (format!("{column}_{name}"), same)
                    })
                    .collect(),
                EncodeMode::Ordinal => vec![(
                    format!("{column}_code"),
                    format!(
                        "each_text({x}, {{v: i for i, v in enumerate([{}])}}.get, \"int64\")",
                        known.join(", ")
                    ),
                )],
            };
            if *remove {
                let mut lines = vec![
                    format!("place = df.columns.get_loc({})", text(column)),
                    "new = pd.DataFrame({".to_owned(),
                ];
                lines.extend(
                    new.iter()
                        .map(|(name, code)| format!("    {}: {code},", text(name))),
                );
                lines.push("})".to_owned());
                lines.push(
                    "df = pd.concat([df.iloc[:, :place], new, df.iloc[:, place + 1 :]], axis=1)"
                        .to_owned(),
                );
                lines
            } else {
                new.iter()
                    .flat_map(|(name, code)| set(name, code))
                    .collect()
            }
        }
        Step::Scale { column, how, name } => {
            let how = match how {
                ScaleMode::Standard => "standard",
                ScaleMode::MinMax => "min_max",
                ScaleMode::Robust => "robust",
                ScaleMode::Log => "log",
            };
            set(
                name.as_ref().unwrap_or(column),
                &format!("scale({}, \"{how}\")", cell(column)),
            )
        }
        Step::Extract {
            column,
            pattern,
            name,
        } => {
            let pattern = pattern::read(pattern)?;
            let mut lines = vec![compiled(&pattern)];
            lines.extend(set(
                name,
                &format!(
                    "each_text({}, lambda t: (m := pattern.search(t)) and m[{}])",
                    cell(column),
                    u32::from(pattern.groups > 0)
                ),
            ));
            lines
        }
        Step::ReplacePattern {
            column,
            pattern,
            to,
        } => {
            let pattern = pattern::read(pattern)?;
            if pattern.empty {
                return Err(EMPTY.to_owned());
            }
            let to: String = pattern::replacement(to, pattern.groups)?
                .into_iter()
                .map(|part| match part {
                    Part::Text(text) => text.replace('\\', "\\\\"),
                    Part::Group(group) => format!("\\g<{group}>"),
                })
                .collect();
            let mut lines = vec![compiled(&pattern)];
            lines.extend(set(
                column,
                &format!(
                    "each_text({}, lambda t: pattern.sub({}, t))",
                    cell(column),
                    text(&to)
                ),
            ));
            lines
        }
        Step::Sql { .. } => return Err(SQL.to_owned()),
    })
}

/// Why a script does not fill dates on a straight line.
pub(super) const LINE: &str = "Datara rounds the dates between two dates in its own way";
/// Why a script does not use some patterns.
pub(super) const EMPTY: &str =
    "the pattern fits an empty text, and each tool changes it in its own way";

fn compiled(pattern: &pattern::Pattern) -> String {
    format!("pattern = re.compile({})", text(&pattern.text("\\Z")))
}

fn by_option(by: &[String]) -> String {
    if by.is_empty() {
        String::new()
    } else {
        format!(", by={}", list(by))
    }
}

fn bands_option(bands: &[Band]) -> Result<String> {
    if bands.is_empty() {
        return Ok(String::new());
    }
    let bands: Vec<String> = bands
        .iter()
        .map(|band| {
            let limits = edges(&numbers(&band.edges)?);
            Ok(format!("({}, [{limits}])", text(&band.column)))
        })
        .collect::<Result<_>>()?;
    Ok(format!(", bands=[{}]", bands.join(", ")))
}

/// The summary of a column or of a group. `Count` and `Measure` have their own code.
fn summary(function: AggregateFunction, x: &str) -> String {
    let code = match function {
        AggregateFunction::Sum => "sum()",
        AggregateFunction::Mean => "mean()",
        AggregateFunction::Min => "min()",
        AggregateFunction::Max => "max()",
        AggregateFunction::Median => "median()",
        AggregateFunction::Std => "std()",
        AggregateFunction::Q1 => "quantile(0.25)",
        AggregateFunction::Q3 => "quantile(0.75)",
        AggregateFunction::Distinct => "nunique()",
        AggregateFunction::Count | AggregateFunction::Measure => "size",
    };
    format!("{x}.{code}")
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
        _ => {
            return Err(format!(
                "the change of {column} to {to:?} is different in pandas"
            ));
        }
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
