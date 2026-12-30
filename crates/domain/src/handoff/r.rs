//! Writes the steps of a table as R code, with dplyr and arrow.
//!
//! The rules are the ones of [`super::python`]. R has no 64-bit whole numbers, so all the numbers are
//! decimal numbers, and the script stops if a number has more than 15 digits.

use crate::dataset::transform::{
    AggregateFunction, Aggregation, Band, BinMethod, ColumnType, Condition, EncodeMode, Fallback,
    FillStrategy, JoinKind, OutlierAction, OutlierMethod, ScaleMode, Step, TextCase,
    WindowFunction, number, numbers, split_names,
};
use crate::formula::BinaryOp;

use super::pattern::{self, Part};
use super::python::{EMPTY, LINE, text};
use super::script::{
    HIDDEN, Place, RANDOM, SQL, check_join, comparison, edges, from_end, literal, number_text,
    range_names,
};
use super::term::{self, DatePart, Kind, Math, Result, Statistic, Term, TextFunction};

/// The functions that a script can use, with their names. A script gets only the ones that it calls.
pub(super) const HELPERS: &[(&str, &str)] = &[
    ("read_table", include_str!("r/read_table.R")),
    ("is_true", include_str!("r/is_true.R")),
    ("choose_value", include_str!("r/choose_value.R")),
    ("divide", include_str!("r/divide.R")),
    ("power", include_str!("r/power.R")),
    ("round_half", include_str!("r/round_half.R")),
    ("round_up", include_str!("r/round_up.R")),
    ("known", include_str!("r/known.R")),
    ("first_text", include_str!("r/first_text.R")),
    ("texts", include_str!("r/texts.R")),
    ("whole_text", include_str!("r/whole_text.R")),
    ("strip", include_str!("r/strip.R")),
    ("read_whole", include_str!("r/read_whole.R")),
    ("read_decimal", include_str!("r/read_decimal.R")),
    ("read_numbers", include_str!("r/read_numbers.R")),
    ("read_dates", include_str!("r/read_dates.R")),
    ("fill", include_str!("r/fill.R")),
    ("fill_down", include_str!("r/fill_down.R")),
    ("interpolate", include_str!("r/interpolate.R")),
    ("group_numbers", include_str!("r/group_numbers.R")),
    ("fill_groups", include_str!("r/fill_groups.R")),
    ("most_frequent", include_str!("r/most_frequent.R")),
    ("outlier_limits", include_str!("r/outlier_limits.R")),
    ("is_outlier", include_str!("r/is_outlier.R")),
    ("cap", include_str!("r/cap.R")),
    ("one_spelling", include_str!("r/one_spelling.R")),
    ("is_total", include_str!("r/is_total.R")),
    ("split_text", include_str!("r/split_text.R")),
    ("split_rows", include_str!("r/split_rows.R")),
    ("unpivot", include_str!("r/unpivot.R")),
    ("window_values", include_str!("r/window_values.R")),
    ("rank_values", include_str!("r/rank_values.R")),
    ("days_between", include_str!("r/days_between.R")),
    ("moving", include_str!("r/moving.R")),
    ("cut_points", include_str!("r/cut_points.R")),
    ("scale_values", include_str!("r/scale_values.R")),
    ("extract_text", include_str!("r/extract_text.R")),
    ("join_table", include_str!("r/join_table.R")),
    ("check", include_str!("r/check.R")),
    ("save_table", include_str!("r/save_table.R")),
];

fn list<S: AsRef<str>>(values: &[S]) -> String {
    let values: Vec<String> = values.iter().map(|v| text(v.as_ref())).collect();
    format!("c({})", values.join(", "))
}

fn cell(column: &str) -> String {
    format!("df[[{}]]", text(column))
}

fn value(value: &str, kind: Kind) -> Result<String> {
    term(&literal(value, kind)?)
}

/// The column as text, as the engine writes it.
fn as_text(column: &str, kind: Kind) -> Result<String> {
    let x = cell(column);
    Ok(match kind {
        Kind::Text => x,
        Kind::Int => format!("whole_text({x})"),
        Kind::Bool => format!("tolower(as.character({x}))"),
        Kind::Date => format!("format({x})"),
        Kind::Float | Kind::Datetime => {
            return Err(format!(
                "R writes the values of {column} as text in another way"
            ));
        }
    })
}

fn keep(condition: &str) -> Vec<String> {
    vec![format!("df <- df[{condition}, ]")]
}

fn set(column: &str, value: &str) -> Vec<String> {
    vec![format!("{} <- {value}", cell(column))]
}

/// The code of a step.
#[expect(clippy::too_many_lines, reason = "one block for each step")]
pub(super) fn step(step: &Step, at: &Place<'_>) -> Result<Vec<String>> {
    let kind = |name: &str| at.kind(name);
    Ok(match step {
        Step::Select { columns } => vec![format!("df <- df[{}]", list(columns))],
        Step::Drop { columns } => {
            vec![format!("df <- df[setdiff(names(df), {})]", list(columns))]
        }
        Step::Rename { from, to } => vec![format!(
            "names(df)[names(df) == {}] <- {}",
            text(from),
            text(to)
        )],
        Step::Cast { column, to } => cast(column, kind(column)?, *to)?,
        Step::ParseDate { column, format } => {
            let time = if format.contains("%H") {
                ", time = TRUE"
            } else {
                ""
            };
            set(
                column,
                &format!(
                    "read_dates({}, {}, {}{time})",
                    cell(column),
                    text(format),
                    text(&date_shape(format)?)
                ),
            )
        }
        Step::ParseNumber {
            column,
            decimal_comma,
            unit,
        } => {
            let mut options = String::new();
            if *decimal_comma {
                options.push_str(", decimal_comma = TRUE");
            }
            if let Some(unit) = unit {
                options.push_str(&format!(", unit = {}", text(unit.trim())));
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
            let part = text(&compared.to_lowercase());
            keep(&match condition {
                Condition::IsNull => format!("is.na({x})"),
                Condition::IsNotNull => format!("!is.na({x})"),
                Condition::Contains => {
                    format!(
                        "grepl({part}, tolower({}), fixed = TRUE)",
                        as_text(column, kind)?
                    )
                }
                Condition::NotContains => {
                    format!(
                        "!grepl({part}, tolower({}), fixed = TRUE)",
                        as_text(column, kind)?
                    )
                }
                Condition::StartsWith => {
                    format!(
                        "is_true(startsWith(tolower({}), {part}))",
                        as_text(column, kind)?
                    )
                }
                Condition::EndsWith => {
                    format!(
                        "is_true(endsWith(tolower({}), {part}))",
                        as_text(column, kind)?
                    )
                }
                Condition::In | Condition::NotIn => {
                    let mut known: Vec<String> = values
                        .iter()
                        .flatten()
                        .map(|v| value(v, kind))
                        .collect::<Result<_>>()?;
                    if values.contains(&None) {
                        known.push("NA".to_owned());
                    }
                    let not = if *condition == Condition::In { "" } else { "!" };
                    format!("{not}({x} %in% c({}))", known.join(", "))
                }
                compare => {
                    let sign = match compare {
                        Condition::Equals => "==",
                        Condition::NotEquals => "!=",
                        _ if kind == Kind::Text => return Err(text_order()),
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
            let columns: Vec<String> = std::iter::once(column)
                .chain(then.iter().map(|k| &k.column))
                .map(|c| cell(c))
                .collect();
            let decreasing: Vec<&str> = std::iter::once(*descending)
                .chain(then.iter().map(|k| k.descending))
                .map(logical)
                .collect();
            vec![format!(
                "df <- df[order({}, decreasing = c({}), na.last = TRUE, method = \"radix\"), ]",
                columns.join(", "),
                decreasing.join(", ")
            )]
        }
        Step::Dedupe { columns } if columns.is_empty() => vec!["df <- distinct(df)".to_owned()],
        Step::Dedupe { columns } => vec![format!(
            "df <- distinct(df, pick(all_of({})), .keep_all = TRUE)",
            list(columns)
        )],
        Step::Aggregate {
            by, aggregations, ..
        } => {
            // A result can have the name of a column that a later result reads. So the results get
            // their names at the end.
            let mut lines = vec!["df <- df |>".to_owned(), "  summarise(".to_owned()];
            for (index, aggregation) in aggregations.iter().enumerate() {
                let result = aggregate(step, aggregation, at)?;
                lines.push(format!("    .result_{} = {result},", index + 1));
            }
            lines.push(format!(
                "    .by = all_of({})",
                if by.is_empty() {
                    "character(0)".to_owned()
                } else {
                    list(by)
                }
            ));
            lines.push("  ) |>".to_owned());
            let names: Vec<String> = by
                .iter()
                .cloned()
                .chain(aggregations.iter().map(Aggregation::output_name))
                .collect();
            lines.push(format!("  setNames({})", list(&names)));
            lines
        }
        Step::AddColumn { name, formula } => vec![format!(
            "df <- mutate(df, {} = {})",
            text(name),
            term(&term::column(formula, at)?)?
        )],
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
            let left: Vec<&str> = on.iter().map(|k| k.left.as_str()).collect();
            let right: Vec<&str> = on.iter().map(|k| k.right.as_str()).collect();
            let prefix = prefix
                .as_ref()
                .map(|p| format!(", prefix = {}", text(p)))
                .unwrap_or_default();
            let joined = |how: &str| {
                format!(
                    "df <- join_table(df, other, {how}, left = {}, right = {}{prefix})",
                    list(&left),
                    list(&right)
                )
            };
            let matched = |how: &str| {
                format!(
                    "df <- {how}(df, other, by = setNames({}, {}), na_matches = \"never\")",
                    list(&right),
                    list(&left)
                )
            };
            vec![
                format!("other <- read_table({})", text(&other.file)),
                match how {
                    JoinKind::Inner => joined("inner_join"),
                    JoinKind::Left => joined("left_join"),
                    JoinKind::Full => joined("full_join"),
                    JoinKind::Semi => matched("semi_join"),
                    JoinKind::Anti => matched("anti_join"),
                },
            ]
        }
        Step::Union {
            version_id, source, ..
        } => {
            let other = at.input(*version_id)?;
            at.same_kinds(other)?;
            let mut lines = vec![format!("other <- read_table({})", text(&other.file))];
            if source.is_some() {
                lines.push("rows <- nrow(df)".to_owned());
            }
            lines.push("df <- bind_rows(df, other)".to_owned());
            if let Some(source) = source {
                lines.extend(set(
                    &source.name,
                    &format!(
                        "rep(c({}, {}), c(rows, nrow(other)))",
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
            let whole = |code: String| {
                if kind == Kind::Int && *round {
                    format!("round_half({code}, 0)")
                } else if kind == Kind::Int {
                    format!("trunc({code})")
                } else {
                    code
                }
            };
            let filled = |x: &str| {
                Ok::<_, String>(match strategy {
                    FillStrategy::Value => {
                        let new = value(new.as_deref().unwrap_or_default(), kind)?;
                        format!("fill({x}, {new})")
                    }
                    FillStrategy::Mean => {
                        format!("fill({x}, {})", whole(format!("known(mean, {x})")))
                    }
                    FillStrategy::Median => {
                        format!("fill({x}, {})", whole(format!("known(median, {x})")))
                    }
                    FillStrategy::Mode => format!("fill({x}, most_frequent({x}))"),
                    FillStrategy::Forward => format!("fill_down({x})"),
                    FillStrategy::Backward => format!("rev(fill_down(rev({x})))"),
                    FillStrategy::Interpolate if !kind.is_number() => return Err(LINE.to_owned()),
                    FillStrategy::Interpolate if kind == Kind::Int => {
                        format!("interpolate({x}, whole_number = TRUE)")
                    }
                    FillStrategy::Interpolate => format!("interpolate({x})"),
                })
            };
            let grouped = *strategy != FillStrategy::Value && !(by.is_empty() && bands.is_empty());
            let mut lines = Vec::new();
            if flag.is_some() {
                lines.push(format!("blank <- is.na({x})"));
            }
            lines.extend(set(
                column,
                &if grouped {
                    format!(
                        "fill_groups(df, {}, \\(x) {}{}{}{})",
                        text(column),
                        filled("x")?,
                        by_option(by),
                        bands_option(bands)?,
                        if *fallback == Some(Fallback::Blank) {
                            ", overall = FALSE"
                        } else {
                            ""
                        }
                    )
                } else {
                    filled(&x)?
                },
            ));
            if let Some(flag) = flag {
                lines.extend(set(flag, &format!("blank & !is.na({x})")));
            }
            lines
        }
        Step::DropNulls { columns } if columns.is_empty() => keep("complete.cases(df)"),
        Step::DropNulls { columns } => keep(&format!("complete.cases(df[{}])", list(columns))),
        Step::Trim { column } => set(column, &format!("strip({})", cell(column))),
        Step::ChangeCase { column, case } => {
            let function = match case {
                TextCase::Lower => "tolower",
                TextCase::Upper => "toupper",
            };
            set(column, &format!("{function}({})", cell(column)))
        }
        Step::Mask { .. } => return Err(HIDDEN.to_owned()),
        Step::Replace { column, from, to } => {
            let kind = kind(column)?;
            let x = cell(column);
            let to = match to {
                Some(to) => value(to, kind)?,
                None => "NA".to_owned(),
            };
            vec![format!(
                "{x}[is_true({x} == {})] <- {to}",
                value(from, kind)?
            )]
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
                "limits <- outlier_limits(df, {}, \"{method}\", {}{})",
                text(column),
                number_text(limit),
                by_option(by)
            )];
            let found = format!("is_outlier({x}, limits)");
            lines.extend(match action.unwrap_or_default() {
                OutlierAction::Remove => keep(&format!("!{found}")),
                OutlierAction::Blank => vec![format!("{x}[{found}] <- NA")],
                OutlierAction::Cap if kind(column)? == Kind::Int => {
                    set(column, &format!("cap({x}, limits, whole_number = TRUE)"))
                }
                OutlierAction::Cap => set(column, &format!("cap({x}, limits)")),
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
            let mut lines = vec![
                format!(
                    "parts <- split_text({}, {}, {parts}{})",
                    cell(column),
                    text(separator),
                    if last { ", from_end = TRUE" } else { "" }
                ),
                format!("names(parts) <- {}", list(&names)),
            ];
            if *remove {
                lines.push(format!("place <- match({}, names(df))", text(column)));
                lines.push(
                    "df <- bind_cols(df[seq_len(place - 1)], parts, df[-seq_len(place)])"
                        .to_owned(),
                );
            } else {
                lines.push("df <- bind_cols(df, parts)".to_owned());
            }
            lines
        }
        Step::SplitRows { column, separator } => vec![format!(
            "df <- split_rows(df, {}, {})",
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
                "df <- unpivot(df, {}, {}, {})",
                list(columns),
                text(name),
                text(value)
            )]
        }
        Step::AddIndex { name } => vec![format!(
            "df <- mutate(df, {} = as.numeric(row_number()), .before = 1)",
            text(name)
        )],
        Step::Limit { rows } => vec![format!("df <- head(df, {rows})")],
        // The rows of a random step come from a file.
        Step::Partition { .. } => return Err(RANDOM.to_owned()),
        Step::Sample { rows, .. } => vec![
            format!(
                "distance <- max(1, (nrow(df) + {}) %/% {rows})",
                rows.saturating_sub(1)
            ),
            "df <- df[(seq_len(nrow(df)) - 1) %% distance == 0, ]".to_owned(),
        ],
        Step::RemoveRows { rows } => {
            let rows: Vec<String> = rows.iter().map(ToString::to_string).collect();
            keep(&format!("!(seq_len(nrow(df)) %in% c({}))", rows.join(", ")))
        }
        Step::SkipRows { first, last } => keep(&format!(
            "seq_len(nrow(df)) > {first} & seq_len(nrow(df)) <= nrow(df) - {last}"
        )),
        Step::PromoteHeader => {
            let names: Vec<&str> = at.after.iter().map(|c| c.name.as_str()).collect();
            vec![format!("df <- setNames(df[-1, ], {})", list(&names))]
        }
        Step::Unify { column } => set(column, &format!("one_spelling({})", cell(column))),
        Step::BlankValues { column, values } => {
            let mut blanks: Vec<String> = values.iter().map(|v| v.trim().to_lowercase()).collect();
            blanks.sort_unstable();
            blanks.dedup();
            let x = cell(column);
            vec![format!(
                "{x}[tolower(strip({x})) %in% {}] <- NA",
                list(&blanks)
            )]
        }
        Step::MapValues { column, pairs } => {
            // The last pair of a text counts, as in the engine.
            let from: Vec<&str> = pairs.iter().rev().map(|p| p.from.as_str()).collect();
            let to: Vec<&str> = pairs.iter().rev().map(|p| p.to.as_str()).collect();
            let x = cell(column);
            vec![
                format!("place <- match({x}, {})", list(&from)),
                format!("{x} <- ifelse(is.na(place), {x}, {}[place])", list(&to)),
            ]
        }
        Step::RemoveTotals { column } => keep(&format!("!is_total({})", cell(column))),
        Step::Pivot {
            rows,
            column,
            values,
            value: summarized,
            function,
        } => {
            let column_kind = kind(column)?;
            let mut lines = vec!["df <- df |>".to_owned(), "  summarise(".to_owned()];
            for (index, name) in values.iter().enumerate() {
                let same = format!(
                    "is_true(.data[[{}]] == {})",
                    text(column),
                    value(name, column_kind)?
                );
                let result = if *function == AggregateFunction::Count {
                    format!("sum({same})")
                } else {
                    let x = format!(".data[[{}]][{same}]", text(summarized));
                    summary(*function, kind(summarized)?, &x)?
                };
                lines.push(format!("    .result_{} = {result},", index + 1));
            }
            lines.push(format!("    .by = all_of({})", list(rows)));
            lines.push("  ) |>".to_owned());
            let names: Vec<&String> = rows.iter().chain(values).collect();
            lines.push(format!("  setNames({})", list(&names)));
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
            let x = format!("g[[{}]]", text(column));
            let near = |usual: u32| size.unwrap_or(usual);
            let before = format!("lag({x}, {})", near(1));
            let mut ordered = true;
            let mut rank = |options: &str| {
                ordered = false;
                format!("rank_values({x}, {}{options})", logical(*descending))
            };
            let result = match function {
                WindowFunction::Rank => rank(""),
                WindowFunction::DenseRank => rank(", dense = TRUE"),
                WindowFunction::RowNumber => "as.numeric(seq_len(nrow(g)))".to_owned(),
                WindowFunction::Lag => before,
                WindowFunction::Lead => format!("lead({x}, {})", near(1)),
                WindowFunction::Difference if kind(column)?.is_time() => {
                    format!("days_between({x}, {before})")
                }
                WindowFunction::Difference => format!("{x} - {before}"),
                WindowFunction::PercentChange => format!("divide({x}, {before}) - 1"),
                WindowFunction::RunningTotal => format!("cumsum(coalesce({x}, 0))"),
                WindowFunction::MovingAverage => format!("moving({x}, {}, mean)", near(3)),
                WindowFunction::MovingSum => format!("moving({x}, {}, sum)", near(3)),
                WindowFunction::ShareOfTotal => {
                    ordered = false;
                    format!("divide({x}, sum({x}, na.rm = TRUE))")
                }
            };
            let order = match order_by.as_ref().filter(|_| ordered) {
                Some(column) => format!(
                    ", order_by = {}{}",
                    text(column),
                    if *descending {
                        ", descending = TRUE"
                    } else {
                        ""
                    }
                ),
                None => String::new(),
            };
            set(
                name,
                &format!("window_values(df, \\(g) {result}{}{order})", by_option(by)),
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
                (format!("c({})", edges(&limits)), names)
            } else if labels.is_empty() {
                return Err(
                    "R writes the numbers in the names of the ranges in another way".to_owned(),
                );
            } else {
                let points = format!(
                    "cut_points({x}, {}, equal_width = {}{})",
                    count.unwrap_or(2),
                    logical(*method == BinMethod::Width),
                    if kind(column)? == Kind::Int {
                        ", whole_number = TRUE"
                    } else {
                        ""
                    }
                );
                (points, labels.clone())
            };
            let mut lines = vec![format!("points <- {points}")];
            lines.extend(set(
                name,
                &format!("{}[findInterval({x}, points) + 1]", list(&names)),
            ));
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
                        let same = format!("as.numeric(is_true({x} == {value}))");
                        (format!("{column}_{name}"), same)
                    })
                    .collect(),
                EncodeMode::Ordinal => vec![(
                    format!("{column}_code"),
                    format!("match({x}, c({})) - 1", known.join(", ")),
                )],
            };
            if *remove {
                let mut lines = vec![
                    format!("place <- match({}, names(df))", text(column)),
                    "new <- list(".to_owned(),
                ];
                let last = new.len() - 1;
                lines.extend(new.iter().enumerate().map(|(i, (name, code))| {
                    format!(
                        "  {} = {code}{}",
                        text(name),
                        if i == last { "" } else { "," }
                    )
                }));
                lines.push(")".to_owned());
                lines.push(
                    "df <- bind_cols(df[seq_len(place - 1)], new, df[-seq_len(place)])".to_owned(),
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
                &format!("scale_values({}, \"{how}\")", cell(column)),
            )
        }
        Step::Extract {
            column,
            pattern,
            name,
        } => {
            let pattern = pattern::read(pattern)?;
            set(
                name,
                &format!(
                    "extract_text({}, {}, {})",
                    cell(column),
                    perl(&pattern),
                    logical(pattern.groups > 0)
                ),
            )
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
            let mut new = String::new();
            for part in pattern::replacement(to, pattern.groups)? {
                match part {
                    Part::Text(text) => new.push_str(&text.replace('\\', "\\\\")),
                    Part::Group(group) if group < 10 => new.push_str(&format!("\\{group}")),
                    Part::Group(_) => return Err("R reads only nine groups".to_owned()),
                }
            }
            set(
                column,
                &format!(
                    "gsub({}, {}, {}, perl = TRUE)",
                    perl(&pattern),
                    text(&new),
                    cell(column)
                ),
            )
        }
        Step::Sql { .. } => return Err(SQL.to_owned()),
    })
}

fn logical(value: bool) -> &'static str {
    if value { "TRUE" } else { "FALSE" }
}

/// A pattern that reads the letters and digits of all languages.
fn perl(pattern: &pattern::Pattern) -> String {
    text(&format!("(*UCP){}", pattern.text("\\z")))
}

fn by_option(by: &[String]) -> String {
    if by.is_empty() {
        String::new()
    } else {
        format!(", by = {}", list(by))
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
            Ok(format!("list({}, c({limits}))", text(&band.column)))
        })
        .collect::<Result<_>>()?;
    Ok(format!(", bands = list({})", bands.join(", ")))
}

fn text_order() -> String {
    "the order of texts depends on the language of the computer in R".to_owned()
}

/// A pattern that a text with this date format has. `strptime` of R also reads a text that has more
/// characters after the date.
fn date_shape(format: &str) -> Result<String> {
    let mut shape = String::from("^");
    let mut chars = format.chars();
    while let Some(c) = chars.next() {
        if c != '%' {
            if c.is_ascii_punctuation() {
                shape.push('\\');
            }
            shape.push(c);
            continue;
        }
        shape.push_str(match chars.next() {
            Some('Y') => "[0-9]{4}",
            Some('y' | 'm' | 'd' | 'H' | 'M' | 'S') => "[0-9]{1,2}",
            _ => {
                return Err(format!(
                    "the date format {format} depends on the language of the computer in R"
                ));
            }
        });
    }
    shape.push('$');
    Ok(shape)
}

fn aggregate(step: &Step, aggregation: &Aggregation, at: &Place<'_>) -> Result<String> {
    let column = aggregation.column.as_deref().unwrap_or_default();
    match aggregation.function {
        AggregateFunction::Count => Ok("n()".to_owned()),
        AggregateFunction::Measure => term(&at.measure(step, column)?),
        function => summary(
            function,
            at.kind(column)?,
            &format!(".data[[{}]]", text(column)),
        ),
    }
}

/// The summary of a column or of a part of it.
fn summary(function: AggregateFunction, kind: Kind, x: &str) -> Result<String> {
    let share = |share: &str| {
        Ok(format!(
            "known(\\(x) quantile(x, {share}, names = FALSE), {x})"
        ))
    };
    let function = match function {
        AggregateFunction::Sum => Statistic::Sum,
        AggregateFunction::Mean => Statistic::Mean,
        AggregateFunction::Min => Statistic::Min,
        AggregateFunction::Max => Statistic::Max,
        AggregateFunction::Median => Statistic::Median,
        AggregateFunction::Std => Statistic::StdSample,
        AggregateFunction::Distinct => Statistic::Distinct,
        AggregateFunction::Q1 => return share("0.25"),
        AggregateFunction::Q3 => return share("0.75"),
        AggregateFunction::Count | AggregateFunction::Measure => {
            return Err("the summary reads no column".to_owned());
        }
    };
    statistic(function, kind, x)
}

fn statistic(function: Statistic, kind: Kind, x: &str) -> Result<String> {
    Ok(match function {
        Statistic::Sum => format!("sum({x}, na.rm = TRUE)"),
        Statistic::Mean => format!("known(mean, {x})"),
        Statistic::Median => format!("known(median, {x})"),
        Statistic::Min | Statistic::Max if kind == Kind::Bool => {
            return Err("R changes the smallest true or false value to a number".to_owned());
        }
        Statistic::Min if kind == Kind::Text => format!("first_text({x})"),
        Statistic::Max if kind == Kind::Text => format!("first_text({x}, last = TRUE)"),
        Statistic::Min => format!("known(min, {x})"),
        Statistic::Max => format!("known(max, {x})"),
        Statistic::Count => format!("sum(!is.na({x}))"),
        Statistic::Distinct => format!("n_distinct({x}, na.rm = TRUE)"),
        Statistic::StdSample => format!("known(sd, {x})"),
        Statistic::VarSample => format!("known(var, {x})"),
        Statistic::StdPopulation => format!("known(\\(x) sqrt(mean((x - mean(x))^2)), {x})"),
        Statistic::VarPopulation => format!("known(\\(x) mean((x - mean(x))^2), {x})"),
    })
}

fn cast(column: &str, from: Kind, to: ColumnType) -> Result<Vec<String>> {
    let x = cell(column);
    let value = match (from, to) {
        (Kind::Text, ColumnType::String)
        | (Kind::Int, ColumnType::Int64 | ColumnType::Float64)
        | (Kind::Float, ColumnType::Float64)
        | (Kind::Bool, ColumnType::Boolean)
        | (Kind::Date, ColumnType::Date)
        | (Kind::Datetime, ColumnType::Datetime) => x,
        (_, ColumnType::String) => as_text(column, from)?,
        (Kind::Text, ColumnType::Int64) => format!("read_whole({x})"),
        (Kind::Text, ColumnType::Float64) => format!("read_decimal({x})"),
        (Kind::Text, ColumnType::Date) => format!(
            "read_dates({x}, \"%Y-%m-%d\", {})",
            text(&date_shape("%Y-%m-%d")?)
        ),
        (Kind::Float, ColumnType::Int64) => format!("trunc({x})"),
        (Kind::Bool, ColumnType::Int64 | ColumnType::Float64) => format!("as.numeric({x})"),
        (Kind::Int | Kind::Float, ColumnType::Boolean) => format!("({x} != 0)"),
        (Kind::Date, ColumnType::Datetime) => format!("as.POSIXct(format({x}), tz = \"UTC\")"),
        (Kind::Datetime, ColumnType::Date) => format!("as.Date({x}, tz = \"UTC\")"),
        _ => {
            return Err(format!(
                "the change of {column} to {to:?} is different in R"
            ));
        }
    };
    Ok(set(column, &value))
}

/// The code of a formula, for the functions `mutate` and `summarise` of dplyr.
fn term(value: &Term) -> Result<String> {
    Ok(match value {
        Term::Number(n) if *n < 0.0 => format!("({})", number_text(*n)),
        Term::Number(n) => number_text(*n),
        Term::Text(value) => text(value),
        Term::Bool(true) => "TRUE".to_owned(),
        Term::Bool(false) => "FALSE".to_owned(),
        Term::Date(value) => format!("as.Date(\"{value}\")"),
        Term::Datetime(value) => {
            format!("as.POSIXct(\"{value}\", format = \"%Y-%m-%dT%H:%M:%OS\", tz = \"UTC\")")
        }
        Term::Blank => "NA".to_owned(),
        Term::Column { name, .. } => format!(".data[[{}]]", text(name)),
        Term::Measure(_, value) => term(value)?,
        Term::Arithmetic(op, a, b) => {
            let (a, b) = (term(a)?, term(b)?);
            match op {
                BinaryOp::Add => format!("({a} + {b})"),
                BinaryOp::Subtract => format!("({a} - {b})"),
                BinaryOp::Power => format!("power({a}, {b})"),
                _ => format!("({a} * {b})"),
            }
        }
        Term::Divide(a, b) => format!("divide({}, {})", term(a)?, term(b)?),
        Term::Negative(value) => format!("(-{})", term(value)?),
        Term::Compare(op, a, b) => {
            let sign = match comparison(*op) {
                "=" => "==",
                "<>" => "!=",
                _ if a.kind() == Some(Kind::Text) => return Err(text_order()),
                sign => sign,
            };
            format!("({} {sign} {})", term(a)?, term(b)?)
        }
        Term::IsBlank(value) => format!("is.na({})", term(value)?),
        Term::And(a, b) => format!("({} & {})", term(a)?, term(b)?),
        Term::Or(a, b) => format!("({} | {})", term(a)?, term(b)?),
        Term::Not(value) => format!("(!{})", term(value)?),
        Term::If(condition, yes, no) => format!(
            "choose_value({}, {}, {})",
            term(condition)?,
            term(yes)?,
            term(no)?
        ),
        Term::Coalesce(values) => {
            let values: Vec<String> = values.iter().map(term).collect::<Result<_>>()?;
            format!("coalesce({})", values.join(", "))
        }
        Term::Join(values) => {
            let values: Vec<String> = values
                .iter()
                .map(|v| Ok(format!("texts({})", term(v)?)))
                .collect::<Result<_>>()?;
            format!("paste0({})", values.join(", "))
        }
        Term::Math(function, value) => {
            let x = term(value)?;
            match function {
                Math::Abs => format!("abs({x})"),
                Math::Round(digits) => format!("round_half({x}, {digits})"),
                Math::RoundUp(digits) => format!("round_up({x}, {digits})"),
                Math::RoundDown(digits) => format!("(trunc({x} * 10^{digits}) / 10^{digits})"),
                Math::Floor => format!("floor({x})"),
                Math::Sign => format!("sign({x})"),
                Math::Sqrt => format!("sqrt({x})"),
                Math::Exp => format!("exp({x})"),
                Math::Ln => format!("log({x})"),
                Math::Log10 => format!("log10({x})"),
            }
        }
        Term::TextFunction(function, value) => {
            let x = format!("texts({})", term(value)?);
            match function {
                TextFunction::Upper => format!("toupper({x})"),
                TextFunction::Lower => format!("tolower({x})"),
                TextFunction::Trim => {
                    format!("gsub(\"[\\\\h\\\\v]+\", \" \", strip({x}), perl = TRUE)")
                }
                TextFunction::Length => format!("nchar({x})"),
                TextFunction::Left(count) => format!("substr({x}, 1, {count})"),
                TextFunction::Right(count) => format!("substring({x}, nchar({x}) - {count} + 1)"),
            }
        }
        Term::DatePart(part, value) => {
            let x = format!("as.POSIXlt({})", term(value)?);
            match part {
                DatePart::Year => format!("({x}$year + 1900)"),
                DatePart::Quarter => format!("({x}$mon %/% 3 + 1)"),
                DatePart::Month => format!("({x}$mon + 1)"),
                DatePart::Day => format!("{x}$mday"),
            }
        }
        Term::Aggregate {
            function,
            value,
            rows,
        } => {
            let kind = value.kind().ok_or("an aggregation reads only blanks")?;
            let mut x = term(value)?;
            if let Some(rows) = rows {
                x = format!("{x}[is_true({})]", term(rows)?);
            }
            statistic(*function, kind, &x)?
        }
        Term::Rows(None) => "n()".to_owned(),
        Term::Rows(Some(rows)) => format!("sum(is_true({}))", term(rows)?),
    })
}

/// The first lines of the script, without the helpers.
pub(super) const START: &str = "\
suppressPackageStartupMessages({
  library(arrow)
  library(dplyr)
})

# The script reads the files of its own folder. In an editor, make this folder the working directory.
script <- sub(\"^--file=\", \"\", grep(\"^--file=\", commandArgs(), value = TRUE))
folder <- if (length(script)) dirname(script[1]) else getwd()
";

pub(super) fn stop(message: &str) -> String {
    format!("stop({})", text(message))
}

pub(super) fn read(file: &str) -> String {
    format!("df <- read_table({})", text(file))
}

pub(super) fn end(expected: &str, result: &str, ordered: bool) -> Vec<String> {
    let ordered = if ordered { "" } else { ", ordered = FALSE" };
    vec![
        format!("check(df, {}{ordered})", text(expected)),
        format!("save_table(df, {})", text(result)),
    ]
}
