//! Applies a transformation recipe to a lazy frame (spec 11.11).
//!
//! Each step adds to the lazy plan. Polars reads and changes the data only when the caller collects.

use std::borrow::Cow;

use datara_domain::dataset::transform::{
    AggregateFunction, ColumnType, Condition, FillStrategy, JoinKind, MaskMode, Step, StepInputs,
    TextCase, split_names,
};
use datara_domain::error::{DomainError, ErrorCode};
use datara_shared::ids::DatasetVersionId;
use polars::prelude::*;

use super::formula::Related;
use super::{detect, mask, split};

/// The temporary column with the position of each row.
const ROW: &str = "__datara_row";
/// The temporary columns of the step that gives one spelling to the values.
const SPELLING: &str = "__datara_spelling";
const COUNT: &str = "__datara_count";
/// The temporary column of the step that makes rows from the parts of a text.
const FILLED: &str = "__datara_filled";

/// Adds the steps to the plan, in order. It checks each column name against the schema
/// that the previous steps make.
pub(super) fn apply(
    mut frame: LazyFrame,
    steps: &[Step],
    inputs: &StepInputs,
) -> Result<LazyFrame, DomainError> {
    let mut related: Vec<Related> = Vec::new();
    for (index, step) in steps.iter().enumerate() {
        let invalid = |message: String| {
            DomainError::new(
                ErrorCode::ValidationFailed,
                format!("Step {}: {message}", index + 1),
            )
        };
        let schema = frame.collect_schema().map_err(|e| {
            DomainError::new(ErrorCode::ValidationFailed, "The recipe is not valid.")
                .with_detail(e.to_string())
        })?;
        let dtype = |name: &str| {
            schema
                .get(name)
                .cloned()
                .ok_or_else(|| invalid(format!("the column `{name}` does not exist.")))
        };
        let text = |name: &str| match dtype(name)? {
            DataType::String => Ok(()),
            _ => Err(invalid(format!(
                "the column `{name}` is not a text column."
            ))),
        };
        let free = |name: &str| {
            if schema.contains(name) {
                Err(invalid(format!("the column `{name}` already exists.")))
            } else {
                Ok(())
            }
        };
        frame = match step {
            Step::Select { columns } => {
                for (i, name) in columns.iter().enumerate() {
                    dtype(name)?;
                    if columns[..i].contains(name) {
                        return Err(invalid(format!("the column `{name}` is selected twice.")));
                    }
                }
                frame.select(columns.iter().map(|c| col(c.as_str())).collect::<Vec<_>>())
            }
            Step::Drop { columns } => {
                for name in columns {
                    dtype(name)?;
                }
                frame.drop(by_name(columns.iter().map(String::as_str), true, false))
            }
            Step::Rename { from, to } => {
                dtype(from)?;
                if from != to && schema.contains(to) {
                    return Err(invalid(format!("the column `{to}` already exists.")));
                }
                frame.rename([from.as_str()], [to.as_str()], true)
            }
            Step::Cast { column, to } => {
                dtype(column)?;
                frame.with_column(col(column.as_str()).cast(data_type(*to)))
            }
            Step::ParseDate { column, format } => {
                text(column)?;
                frame.with_column(detect::parse_date(col(column.as_str()), format))
            }
            Step::ParseNumber {
                column,
                decimal_comma,
                unit,
            } => {
                text(column)?;
                frame.with_column(
                    detect::parse_number(col(column.as_str()), *decimal_comma, unit.as_deref())
                        .alias(column.as_str()),
                )
            }
            Step::Filter {
                column,
                condition,
                value,
                values,
            } => {
                let column_type = dtype(column)?;
                let cell = col(column.as_str());
                let value = value.clone().unwrap_or_default();
                let lower = || {
                    cell.clone()
                        .cast(DataType::String)
                        .str()
                        .to_lowercase()
                        .str()
                };
                let part = lit(value.to_lowercase());
                let predicate = match condition {
                    Condition::IsNull => cell.is_null(),
                    Condition::IsNotNull => cell.is_not_null(),
                    Condition::Contains => lower().contains_literal(part).fill_null(lit(false)),
                    Condition::NotContains => {
                        lower().contains_literal(part).not().fill_null(lit(true))
                    }
                    Condition::StartsWith => lower().starts_with(part).fill_null(lit(false)),
                    Condition::EndsWith => lower().ends_with(part).fill_null(lit(false)),
                    Condition::In | Condition::NotIn => {
                        let found = is_one_of(&cell, values, &column_type).map_err(|value| {
                            invalid(format!(
                                "the value `{value}` is not a valid {column_type:?}."
                            ))
                        })?;
                        if *condition == Condition::In {
                            found
                        } else {
                            found.not()
                        }
                    }
                    compare => {
                        // A value that does not convert would compare as null and remove all rows.
                        let other = literal(&value, &column_type).ok_or_else(|| {
                            invalid(format!(
                                "the value `{value}` is not a valid {column_type:?}."
                            ))
                        })?;
                        match compare {
                            Condition::Equals => cell.eq(other),
                            Condition::NotEquals => cell.neq(other),
                            Condition::Greater => cell.gt(other),
                            Condition::GreaterOrEqual => cell.gt_eq(other),
                            Condition::Less => cell.lt(other),
                            _ => cell.lt_eq(other),
                        }
                    }
                };
                frame.filter(predicate)
            }
            Step::Sort { column, descending } => {
                dtype(column)?;
                frame.sort(
                    [column.as_str()],
                    SortMultipleOptions::default()
                        .with_order_descending(*descending)
                        .with_nulls_last(true)
                        .with_maintain_order(true),
                )
            }
            Step::Dedupe { columns } => {
                for name in columns {
                    dtype(name)?;
                }
                let subset = (!columns.is_empty())
                    .then(|| columns.iter().map(|c| col(c.as_str())).collect());
                frame.unique_stable_generic(subset, UniqueKeepStrategy::First)
            }
            Step::AddColumn { name, formula } => {
                let value = super::formula::column(formula, &schema)
                    .map_err(|e| invalid(format!("the column `{name}`: {e}")))?;
                frame.with_columns([value.alias(name.as_str())])
            }
            Step::Aggregate {
                by,
                aggregations,
                measures,
            } => {
                let mut totals = Vec::new();
                for name in by {
                    dtype(name)?;
                }
                related.retain(|r| schema.contains(&r.key));
                let mut names = by.clone();
                let mut results = Vec::with_capacity(aggregations.len());
                for aggregation in aggregations {
                    let name = aggregation.output_name();
                    if names.contains(&name) {
                        return Err(invalid(format!("the column `{name}` appears twice.")));
                    }
                    let result = match (aggregation.function, &aggregation.column) {
                        // The row count is UInt32 in Polars. Int64 matches the other integer columns.
                        (AggregateFunction::Count, _) => len().cast(DataType::Int64),
                        (AggregateFunction::Measure, Some(measure)) => {
                            let formula = measures
                                .iter()
                                .find(|m| &m.name == measure)
                                .map(|m| m.formula.as_str())
                                .unwrap_or_default();
                            super::formula::measure(
                                formula,
                                &schema,
                                &related,
                                measures,
                                by,
                                &mut totals,
                            )
                            .map_err(|e| invalid(format!("the measure `{measure}`: {e}")))?
                        }
                        (function, Some(column)) => {
                            let column_type = dtype(column)?;
                            let cell = col(column.as_str());
                            match function {
                                AggregateFunction::Sum
                                | AggregateFunction::Mean
                                | AggregateFunction::Median
                                | AggregateFunction::Std
                                | AggregateFunction::Q1
                                | AggregateFunction::Q3
                                    if !column_type.is_primitive_numeric() =>
                                {
                                    return Err(invalid(format!(
                                        "`{}` needs a number column. `{column}` is {column_type:?}.",
                                        function.as_str()
                                    )));
                                }
                                AggregateFunction::Sum => cell.sum(),
                                AggregateFunction::Mean => cell.mean(),
                                AggregateFunction::Median => cell.median(),
                                AggregateFunction::Std => cell.std(1),
                                AggregateFunction::Q1 => {
                                    cell.quantile(lit(0.25), QuantileMethod::Linear)
                                }
                                AggregateFunction::Q3 => {
                                    cell.quantile(lit(0.75), QuantileMethod::Linear)
                                }
                                AggregateFunction::Distinct => {
                                    cell.drop_nulls().n_unique().cast(DataType::Int64)
                                }
                                AggregateFunction::Min => cell.min(),
                                _ => cell.max(),
                            }
                        }
                        (function, None) => {
                            return Err(invalid(format!(
                                "`{}` needs a column.",
                                function.as_str()
                            )));
                        }
                    };
                    results.push(result.alias(name.as_str()));
                    names.push(name);
                }
                if !totals.is_empty() {
                    frame = frame.with_columns(totals);
                }
                if by.is_empty() {
                    frame.select(results)
                } else {
                    let keys: Vec<Expr> = by.iter().map(|c| col(c.as_str())).collect();
                    frame.group_by_stable(keys).agg(results)
                }
            }
            Step::Join {
                version_id,
                how,
                on,
                prefix,
                steps,
                ..
            } => {
                let mut other = apply(input(*version_id, inputs)?, steps, &StepInputs::new())?;
                let other_schema = other.collect_schema().map_err(|e| {
                    DomainError::new(
                        ErrorCode::StorageError,
                        "The other dataset could not be read.",
                    )
                    .with_detail(e.to_string())
                })?;
                for key in on {
                    let left = dtype(&key.left)?;
                    let right = other_schema.get(&key.right).ok_or_else(|| {
                        invalid(format!(
                            "the column `{}` does not exist in the other dataset.",
                            key.right
                        ))
                    })?;
                    if &left != right {
                        return Err(invalid(format!(
                            "the key columns have different types: `{}` is {left:?}, `{}` is {right:?}.",
                            key.left, key.right
                        )));
                    }
                }
                if let Some(prefix) = prefix {
                    // The key columns keep their names for the join, so the prefixed keys are copies.
                    let mut columns: Vec<Expr> = on.iter().map(|k| col(k.right.as_str())).collect();
                    for name in other_schema.iter_names() {
                        let new_name = format!("{prefix}{name}");
                        if on.iter().any(|k| k.right == new_name) {
                            return Err(invalid(format!(
                                "the column `{new_name}` already exists."
                            )));
                        }
                        free(&new_name)?;
                        columns.push(col(name.clone()).alias(new_name));
                    }
                    other = other.select(columns);
                }
                if let ([key], Some(prefix)) = (on.as_slice(), prefix) {
                    related.push(Related {
                        prefix: prefix.clone(),
                        key: format!("{prefix}{}", key.right),
                    });
                }
                let left_on: Vec<Expr> = on.iter().map(|k| col(k.left.as_str())).collect();
                let right_on: Vec<Expr> = on.iter().map(|k| col(k.right.as_str())).collect();
                let kind = match how {
                    JoinKind::Inner => JoinType::Inner,
                    JoinKind::Left => JoinType::Left,
                };
                frame.join(
                    other,
                    left_on,
                    right_on,
                    JoinArgs::new(kind).with_coalesce(JoinCoalesce::CoalesceColumns),
                )
            }
            Step::Union { version_id, .. } => {
                let mut other = input(*version_id, inputs)?;
                let other_schema = other.collect_schema().map_err(|e| {
                    DomainError::new(
                        ErrorCode::StorageError,
                        "The other dataset could not be read.",
                    )
                    .with_detail(e.to_string())
                })?;
                let names: Vec<&str> = schema.iter_names().map(|n| n.as_str()).collect();
                let mut other_names: Vec<&str> =
                    other_schema.iter_names().map(|n| n.as_str()).collect();
                let mut sorted = names.clone();
                sorted.sort_unstable();
                other_names.sort_unstable();
                if sorted != other_names {
                    return Err(invalid(format!(
                        "the other dataset must have the same columns: {}.",
                        names.join(", ")
                    )));
                }
                let other = other.select(names.iter().map(|n| col(*n)).collect::<Vec<_>>());
                concat(
                    [frame, other],
                    UnionArgs {
                        to_supertypes: true,
                        ..UnionArgs::default()
                    },
                )
                .map_err(|e| invalid(format!("the rows could not be added: {e}")))?
            }
            Step::FillNull {
                column,
                strategy,
                value,
            } => {
                let column_type = dtype(column)?;
                let cell = col(column.as_str());
                let numeric = || {
                    if column_type.is_primitive_numeric() {
                        Ok(())
                    } else {
                        Err(invalid(format!(
                            "the column `{column}` is not a number column."
                        )))
                    }
                };
                if let FillStrategy::Forward | FillStrategy::Backward = strategy {
                    let near = if *strategy == FillStrategy::Forward {
                        FillNullStrategy::Forward(None)
                    } else {
                        FillNullStrategy::Backward(None)
                    };
                    frame = frame.with_column(cell.fill_null_with_strategy(near));
                    continue;
                }
                let fill = match strategy {
                    FillStrategy::Value => {
                        let value = value.clone().unwrap_or_default();
                        literal(&value, &column_type).ok_or_else(|| {
                            invalid(format!(
                                "the value `{value}` is not a valid {column_type:?}."
                            ))
                        })?
                    }
                    FillStrategy::Mean => {
                        numeric()?;
                        cell.clone().mean()
                    }
                    FillStrategy::Median => {
                        numeric()?;
                        cell.clone().median()
                    }
                    _ => cell.clone().drop_nulls().mode(true).first(),
                };
                frame.with_column(cell.fill_null(fill.cast(column_type)))
            }
            Step::DropNulls { columns } => {
                for name in columns {
                    dtype(name)?;
                }
                let names: Vec<&str> = if columns.is_empty() {
                    schema.iter_names().map(|n| n.as_str()).collect()
                } else {
                    columns.iter().map(String::as_str).collect()
                };
                match names
                    .into_iter()
                    .map(|n| col(n).is_not_null())
                    .reduce(Expr::and)
                {
                    Some(predicate) => frame.filter(predicate),
                    None => frame,
                }
            }
            Step::Trim { column } | Step::ChangeCase { column, .. } => {
                text(column)?;
                let text = col(column.as_str()).str();
                let changed = match step {
                    Step::ChangeCase {
                        case: TextCase::Lower,
                        ..
                    } => text.to_lowercase(),
                    Step::ChangeCase { .. } => text.to_uppercase(),
                    _ => text.strip_chars(lit(NULL)),
                };
                frame.with_column(changed)
            }
            Step::Replace { column, from, to } => {
                let column_type = dtype(column)?;
                let typed = |value: &str| {
                    literal(value, &column_type).ok_or_else(|| {
                        invalid(format!(
                            "the value `{value}` is not a valid {column_type:?}."
                        ))
                    })
                };
                let cell = col(column.as_str());
                let to = match to {
                    Some(to) => typed(to)?,
                    None => lit(NULL).cast(column_type.clone()),
                };
                frame.with_column(
                    when(cell.clone().eq(typed(from)?))
                        .then(to)
                        .otherwise(cell)
                        .alias(column.as_str()),
                )
            }
            Step::RemoveOutliers { column } => {
                if !dtype(column)?.is_primitive_numeric() {
                    return Err(invalid(format!(
                        "the column `{column}` is not a number column."
                    )));
                }
                let x = col(column.as_str()).cast(DataType::Float64);
                let finite = x.clone().filter(x.clone().is_finite());
                let quartile = |q: f64| finite.clone().quantile(lit(q), QuantileMethod::Linear);
                let iqr = quartile(0.75) - quartile(0.25);
                let low = quartile(0.25) - lit(1.5) * iqr.clone();
                let high = quartile(0.75) + lit(1.5) * iqr;
                // Keep the same rule as the outlier count of the profile.
                let outlier = x
                    .clone()
                    .lt(low)
                    .or(x.clone().gt(high))
                    .and(x.is_finite())
                    .fill_null(lit(false));
                frame.filter(outlier.not())
            }
            Step::Split {
                column,
                separator,
                parts,
                mode,
                names,
                remove,
            } => {
                text(column)?;
                let names = split_names(column, *parts, names);
                for (i, name) in names.iter().enumerate() {
                    // The name of the removed column is free.
                    if !*remove || name != column {
                        free(name)?;
                    }
                    if names[..i].contains(name) {
                        return Err(invalid(format!("two new columns have the name `{name}`.")));
                    }
                }
                let columns = split::split(column, separator, *parts, *mode, &names);
                if *remove {
                    let at = schema.index_of(column).unwrap_or(0);
                    let old = |n: PlSmallStr| col(n);
                    let mut all: Vec<Expr> = schema.iter_names_cloned().map(old).collect();
                    all.splice(at..=at, columns);
                    frame.select(all)
                } else {
                    frame.with_columns(columns)
                }
            }
            Step::SplitRows { column, separator } => {
                text(column)?;
                let cell = || col(column.as_str());
                // A space is one or more spaces.
                let whole = if separator.trim().is_empty() {
                    cell().str().strip_chars(lit(NULL)).str().replace_all(
                        lit(r"\s+"),
                        lit(" "),
                        false,
                    )
                } else {
                    cell()
                };
                let separator = if separator.trim().is_empty() {
                    " "
                } else {
                    separator
                };
                let filled =
                    |text: Expr| text.str().contains(lit(r"\S"), true).fill_null(lit(false));
                frame
                    .with_column(filled(cell()).alias(FILLED))
                    .with_column(whole.str().split(lit(separator)).alias(column.as_str()))
                    .explode(
                        by_name([column.as_str()], true, false),
                        ExplodeOptions {
                            empty_as_null: true,
                            keep_nulls: true,
                        },
                    )
                    .with_column(cell().str().strip_chars(lit(NULL)))
                    // `a,,b` has two parts. A row without a text stays.
                    .filter(filled(cell()).or(col(FILLED).not()))
                    .drop(by_name([FILLED], true, false))
            }
            Step::BlankValues { column, values } => {
                text(column)?;
                let blanks: PlHashSet<String> =
                    values.iter().map(|v| v.trim().to_lowercase()).collect();
                frame.with_column(split::map_text(col(column.as_str()), move |text| {
                    let blank = blanks.contains(text.trim().to_lowercase().as_str());
                    (!blank).then_some(Cow::Borrowed(text))
                }))
            }
            Step::Mask { column, how, key } => {
                dtype(column)?;
                let text = col(column.as_str()).cast(DataType::String);
                let hide: Box<dyn Fn(&str) -> String + Send + Sync> = match how {
                    MaskMode::Partial => Box::new(mask::partial),
                    MaskMode::Code => {
                        let key = key
                            .clone()
                            .ok_or_else(|| invalid("the codes need a key.".to_owned()))?;
                        Box::new(move |value| mask::code(&key, value))
                    }
                };
                frame.with_column(split::map_text(text, move |value| {
                    Some(Cow::Owned(hide(value)))
                }))
            }
            Step::MapValues { column, pairs } => {
                text(column)?;
                let pairs: PlHashMap<String, String> = pairs
                    .iter()
                    .map(|p| (p.from.clone(), p.to.clone()))
                    .collect();
                let pairs = Arc::new(pairs);
                frame.with_column(split::map_text(col(column.as_str()), move |text| {
                    Some(match pairs.get(text) {
                        Some(new) => Cow::Owned(new.clone()),
                        None => Cow::Borrowed(text),
                    })
                }))
            }
            Step::Unpivot {
                columns,
                name,
                value,
            } => {
                for column in columns {
                    dtype(column)?;
                }
                let index: Vec<PlSmallStr> = schema
                    .iter_names()
                    .filter(|n| !columns.iter().any(|c| c == n.as_str()))
                    .cloned()
                    .collect();
                if let Some(taken) = [name, value]
                    .into_iter()
                    .find(|n| index.iter().any(|i| i.as_str() == n.as_str()))
                {
                    return Err(invalid(format!("the column `{taken}` already exists.")));
                }
                frame.unpivot(UnpivotArgsDSL {
                    on: Some(by_name(columns.iter().map(String::as_str), true, false)),
                    index: by_name(index, true, false),
                    variable_name: Some(name.as_str().into()),
                    value_name: Some(value.as_str().into()),
                })
            }
            Step::AddIndex { name } => {
                free(name)?;
                frame
                    .with_row_index(name.as_str(), Some(1))
                    .with_column(col(name.as_str()).cast(DataType::Int64))
            }
            Step::Limit { rows } => frame.limit(*rows),
            Step::Sample { rows } => {
                let distance = (len() + lit(*rows - 1)).floor_div(lit(*rows));
                frame
                    .with_row_index(ROW, None)
                    .filter((col(ROW) % distance).eq(lit(0)))
                    .drop(by_name([ROW], true, false))
            }
            Step::RemoveRows { rows } => {
                let positions: Vec<u32> = rows.iter().map(|r| r.saturating_sub(1)).collect();
                let positions = lit(Series::new(PlSmallStr::EMPTY, positions)).implode(true);
                frame
                    .with_row_index(ROW, None)
                    .filter(col(ROW).is_in(positions, false).not())
                    .drop(by_name([ROW], true, false))
            }
            Step::SkipRows { first, last } => {
                let row = || col(ROW).cast(DataType::Int64);
                let end = len().cast(DataType::Int64) - lit(i64::from(*last));
                frame
                    .with_row_index(ROW, None)
                    .filter(row().gt_eq(lit(i64::from(*first))).and(row().lt(end)))
                    .drop(by_name([ROW], true, false))
            }
            Step::PromoteHeader => {
                let read_error = |e: PolarsError| {
                    invalid("the first row could not be read.".to_owned())
                        .with_detail(e.to_string())
                };
                let first = frame.clone().limit(1).collect().map_err(read_error)?;
                if first.height() == 0 {
                    return Err(invalid("the table has no rows.".to_owned()));
                }
                let header = super::rows(&first).map_err(read_error)?;
                let names = crate::layout::names(&header, first.width());
                frame.slice(1, IdxSize::MAX).select(
                    schema
                        .iter_names()
                        .zip(names)
                        .map(|(old, new)| col(old.clone()).alias(new))
                        .collect::<Vec<_>>(),
                )
            }
            Step::Unify { column } => {
                text(column)?;
                let cell = || col(column.as_str());
                let largest =
                    SortMultipleOptions::default().with_order_descending_multi([true, false]);
                let group = |value: Expr, by: Vec<Expr>| {
                    value.over(by).map_err(|e| {
                        invalid(format!("the column `{column}` could not be read."))
                            .with_detail(e.to_string())
                    })
                };
                let count = group(len(), vec![col(SPELLING), cell()])?;
                let first = cell().sort_by([col(COUNT), cell()], largest).first();
                let first = group(first, vec![col(SPELLING)])?;
                frame
                    .with_column(detect::spelling(cell()).alias(SPELLING))
                    .with_column(count.alias(COUNT))
                    .with_column(first.alias(column.as_str()))
                    .drop(by_name([SPELLING, COUNT], true, false))
            }
            Step::RemoveTotals { column } => {
                text(column)?;
                frame.filter(detect::is_total(col(column.as_str())).not())
            }
            Step::Sql { query, tables } => {
                let mut others = Vec::with_capacity(tables.len());
                for table in tables {
                    others.push((table.name.as_str(), input(table.version_id, inputs)?));
                }
                sql(frame, others, query).map_err(invalid)?
            }
        };
    }
    Ok(frame)
}

/// Runs the query of a SQL step on the frame, registered as the table `data`, and on other tables.
fn sql(frame: LazyFrame, others: Vec<(&str, LazyFrame)>, query: &str) -> Result<LazyFrame, String> {
    check_sql(query)?;
    let mut context = polars::sql::SQLContext::new();
    for (name, other) in others {
        context.register(name, other);
    }
    context.register("data", frame);
    context
        .execute(query)
        .map_err(|e| format!("the SQL query is not valid: {e}"))
}

/// Accepts one `SELECT` query that reads only registered tables. Polars SQL has table
/// functions such as `read_csv('path')` that read any file, so the step refuses them.
fn check_sql(query: &str) -> Result<(), String> {
    use sqlparser::ast::{Statement, TableFactor, Visit, Visitor};
    use std::ops::ControlFlow;

    struct Tables;
    impl Visitor for Tables {
        type Break = ();
        fn pre_visit_table_factor(&mut self, factor: &TableFactor) -> ControlFlow<()> {
            match factor {
                TableFactor::Table { args: None, .. }
                | TableFactor::Derived { .. }
                | TableFactor::NestedJoin { .. }
                | TableFactor::UNNEST { .. } => ControlFlow::Continue(()),
                _ => ControlFlow::Break(()),
            }
        }
    }

    let statements =
        sqlparser::parser::Parser::parse_sql(&sqlparser::dialect::GenericDialect {}, query)
            .map_err(|e| format!("the SQL query is not valid: {e}"))?;
    let [Statement::Query(_)] = statements.as_slice() else {
        return Err("write one SELECT query.".to_owned());
    };
    if statements.visit(&mut Tables).is_break() {
        return Err("the SQL query can read only the table `data`.".to_owned());
    }
    Ok(())
}

/// Tells if a cell is one of the values. A `None` value matches a null cell. A value that does not
/// convert to the type of the column is the error.
fn is_one_of(
    cell: &Expr,
    values: &[Option<String>],
    column_type: &DataType,
) -> Result<Expr, String> {
    let mut found = if values.contains(&None) {
        cell.clone().is_null()
    } else {
        lit(false)
    };
    let texts: Vec<&str> = values.iter().flatten().map(String::as_str).collect();
    if texts.is_empty() {
        return Ok(found);
    }
    if column_type == &DataType::Boolean {
        for value in texts {
            let flag = literal(value, column_type).ok_or(value)?;
            found = found.or(cell.clone().eq(flag).fill_null(lit(false)));
        }
        return Ok(found);
    }
    if let Some(bad) = texts.iter().find(|v| literal(v, column_type).is_none()) {
        return Err((*bad).to_owned());
    }
    let list = Series::new(PlSmallStr::EMPTY, texts)
        .strict_cast(column_type)
        .map_err(|e| e.to_string())?;
    Ok(found.or(cell
        .clone()
        .is_in(lit(list).implode(true), false)
        .fill_null(lit(false))))
}

/// Converts the text of a filter value to the type of the column. Returns `None` if it does not
/// convert: a null value would make the filter remove all rows.
pub(super) fn literal(value: &str, column_type: &DataType) -> Option<Expr> {
    if column_type == &DataType::Boolean {
        // Polars does not cast text to Boolean.
        return match value.trim().to_ascii_lowercase().as_str() {
            "true" => Some(lit(true)),
            "false" => Some(lit(false)),
            _ => None,
        };
    }
    Series::new(PlSmallStr::EMPTY, [value])
        .strict_cast(column_type)
        .ok()
        .map(|_| lit(value.to_owned()).cast(column_type.clone()))
}

/// Opens another dataset that a step reads. The service resolves its file before the engine runs.
fn input(version: Option<DatasetVersionId>, inputs: &StepInputs) -> Result<LazyFrame, DomainError> {
    let path = version
        .and_then(|version| inputs.get(&version))
        .ok_or_else(|| {
            DomainError::new(
                ErrorCode::InternalError,
                "The file of the other dataset is not known.",
            )
        })?;
    super::explorer::scan(path)
}

fn data_type(column_type: ColumnType) -> DataType {
    match column_type {
        ColumnType::String => DataType::String,
        ColumnType::Int64 => DataType::Int64,
        ColumnType::Float64 => DataType::Float64,
        ColumnType::Boolean => DataType::Boolean,
        ColumnType::Date => DataType::Date,
        ColumnType::Datetime => DataType::Datetime(TimeUnit::Microseconds, None),
    }
}

#[cfg(test)]
mod tests {
    use datara_domain::dataset::transform::{Aggregation, Measure, SplitMode, ValuePair};

    use super::*;

    fn sales() -> LazyFrame {
        df!(
            "product" => ["Coffee", "Tea", "coffee beans", "Tea", "Cocoa"],
            "quantity" => [Some(3_i64), Some(1), None, Some(1), Some(5)],
            "sold_on" => ["2026-02-01", "2026-02-02", "bad", "2026-02-02", "2026-02-03"],
        )
        .unwrap()
        .lazy()
    }

    #[test]
    fn cleaning_steps_fill_trim_case_replace_and_drop() {
        let frame = df!(
            "name" => [Some(" Ana "), Some("luis"), None, Some("ana"), Some("Eva")],
            "amount" => [Some(1_i64), None, Some(3), Some(1), Some(100)],
            "price" => [Some(1.0), Some(2.0), None, Some(3.0), Some(4.0)],
        )
        .unwrap()
        .lazy();
        let steps = [
            Step::Trim {
                column: "name".into(),
            },
            Step::ChangeCase {
                column: "name".into(),
                case: TextCase::Upper,
            },
            Step::Replace {
                column: "name".into(),
                from: "EVA".into(),
                to: None,
            },
            Step::FillNull {
                column: "name".into(),
                strategy: FillStrategy::Mode,
                value: None,
            },
            Step::FillNull {
                column: "amount".into(),
                strategy: FillStrategy::Mean,
                value: None,
            },
            Step::FillNull {
                column: "price".into(),
                strategy: FillStrategy::Value,
                value: Some("9.5".into()),
            },
        ];
        let df = apply(frame.clone(), &steps, &StepInputs::new())
            .unwrap()
            .collect()
            .unwrap();
        let name = texts(&df, "name");
        // "ANA" is the most frequent value, so it fills the two null cells.
        let ana = Some("ANA".to_owned());
        let luis = Some("LUIS".to_owned());
        assert_eq!(name, [ana.clone(), luis, ana.clone(), ana.clone(), ana]);
        // The mean of 1, 3, 1 and 100 is 26.25. The integer column keeps 26.
        assert_eq!(df.column("amount").unwrap().dtype(), &DataType::Int64);
        assert_eq!(texts(&df, "amount")[1].as_deref(), Some("26"));
        assert_eq!(df.column("price").unwrap().f64().unwrap().get(2), Some(9.5));

        let drop = [Step::DropNulls { columns: vec![] }];
        let df = apply(frame.clone(), &drop, &StepInputs::new())
            .unwrap()
            .collect()
            .unwrap();
        assert_eq!(df.height(), 3);
        // Q1 = 1 and Q3 = 3 for 1, 3, 1, 100, so 100 is above the fence 6. The null row stays.
        let outliers = [Step::RemoveOutliers {
            column: "amount".into(),
        }];
        let df = apply(frame.clone(), &outliers, &StepInputs::new())
            .unwrap()
            .collect()
            .unwrap();
        assert_eq!(df.height(), 4);

        let errors = [
            Step::Trim {
                column: "amount".into(),
            },
            Step::FillNull {
                column: "name".into(),
                strategy: FillStrategy::Median,
                value: None,
            },
            Step::Replace {
                column: "amount".into(),
                from: "x".into(),
                to: None,
            },
        ];
        for step in errors {
            let err = apply(frame.clone(), &[step], &StepInputs::new())
                .err()
                .unwrap();
            assert_eq!(err.code(), ErrorCode::ValidationFailed);
        }
    }

    fn run(steps: &[Step]) -> DataFrame {
        apply(sales(), steps, &StepInputs::new())
            .unwrap()
            .collect()
            .unwrap()
    }

    fn texts(df: &DataFrame, name: &str) -> Vec<Option<String>> {
        df.column(name)
            .unwrap()
            .cast(&DataType::String)
            .unwrap()
            .str()
            .unwrap()
            .iter()
            .map(|v| v.map(str::to_owned))
            .collect()
    }

    fn filter(column: &str, condition: Condition, value: Option<&str>) -> Step {
        Step::Filter {
            column: column.into(),
            condition,
            value: value.map(Into::into),
            values: vec![],
        }
    }

    fn error(steps: &[Step]) -> DomainError {
        apply(sales(), steps, &StepInputs::new()).err().unwrap()
    }

    #[test]
    fn sql_reads_the_rows_as_data_and_cannot_read_files() {
        let sql = |query: &str| Step::Sql {
            query: query.into(),
            tables: vec![],
        };
        let df = run(&[sql(
            "SELECT product, SUM(quantity) AS total FROM data GROUP BY product ORDER BY total DESC NULLS LAST",
        )]);
        assert_eq!(texts(&df, "product")[0].as_deref(), Some("Cocoa"));
        assert_eq!(df.get_column_names(), ["product", "total"]);

        for query in [
            "SELECT * FROM read_csv('C:/secret.csv')",
            "SELECT * FROM data; DROP TABLE data",
            "CREATE TABLE x AS SELECT * FROM data",
            "SELECT * FROM missing",
            "SELEC *",
        ] {
            let err = error(&[sql(query)]);
            assert_eq!(err.code(), ErrorCode::ValidationFailed, "{query}");
            assert!(err.message().starts_with("Step 1:"), "{query}");
        }
    }

    #[test]
    fn select_rename_and_cast_change_the_columns() {
        let df = run(&[
            Step::Select {
                columns: vec!["sold_on".into(), "product".into()],
            },
            Step::Rename {
                from: "sold_on".into(),
                to: "day".into(),
            },
            Step::Cast {
                column: "day".into(),
                to: ColumnType::Date,
            },
        ]);
        let names: Vec<&str> = df.get_column_names().iter().map(|n| n.as_str()).collect();
        assert_eq!(names, ["day", "product"]);
        assert_eq!(df.column("day").unwrap().dtype(), &DataType::Date);
        // A value that does not convert becomes null.
        assert_eq!(texts(&df, "day")[2], None);
        assert_eq!(texts(&df, "day")[0].as_deref(), Some("2026-02-01"));
    }

    #[test]
    fn filters_compare_with_the_column_type() {
        let df = run(&[filter("quantity", Condition::GreaterOrEqual, Some("3"))]);
        assert_eq!(
            texts(&df, "product"),
            [Some("Coffee".into()), Some("Cocoa".into())]
        );

        let flags = df!("flag" => [true, false, true]).unwrap().lazy();
        let only_true = [filter("flag", Condition::Equals, Some("True"))];
        assert_eq!(
            apply(flags, &only_true, &StepInputs::new())
                .unwrap()
                .collect()
                .unwrap()
                .height(),
            2
        );

        let df = run(&[filter("product", Condition::Contains, Some("COFFEE"))]);
        assert_eq!(df.height(), 2);
        let df = run(&[filter("quantity", Condition::IsNull, None)]);
        assert_eq!(texts(&df, "product"), [Some("coffee beans".into())]);
        // A null cell does not meet a comparison.
        let df = run(&[filter("quantity", Condition::NotEquals, Some("1"))]);
        assert_eq!(df.height(), 2);
    }

    #[test]
    fn list_and_text_filters_keep_the_correct_rows() {
        let list = |condition, values: &[Option<&str>]| Step::Filter {
            column: "quantity".into(),
            condition,
            value: None,
            values: values.iter().map(|v| v.map(Into::into)).collect(),
        };
        assert_eq!(
            run(&[list(Condition::In, &[Some("3"), Some("5")])]).height(),
            2
        );
        assert_eq!(run(&[list(Condition::In, &[Some("3"), None])]).height(), 2);
        assert_eq!(run(&[list(Condition::NotIn, &[Some("1")])]).height(), 3);
        assert_eq!(
            run(&[list(Condition::NotIn, &[Some("1"), None])]).height(),
            2
        );
        assert_eq!(run(&[list(Condition::In, &[])]).height(), 0);
        let err = error(&[list(Condition::In, &[Some("x")])]);
        assert_eq!(err.message(), "Step 1: the value `x` is not a valid Int64.");

        for (condition, value, rows) in [
            (Condition::StartsWith, "cof", 2),
            (Condition::EndsWith, "EA", 2),
            (Condition::NotContains, "tea", 3),
        ] {
            let df = run(&[filter("product", condition, Some(value))]);
            assert_eq!(df.height(), rows, "{condition:?}");
        }
    }

    #[test]
    fn cleaning_steps_unify_the_spelling_and_remove_totals() {
        let df = df!(
            "city" => [Some("cali"), Some("Cali "), Some("Cali "), Some("Total"), None, Some("Bogotá"), Some("Bogota")],
            "n" => [1, 2, 3, 6, 5, 6, 7],
        )
        .unwrap();
        let column = || "city".to_owned();
        let steps = [
            Step::Unify { column: column() },
            Step::RemoveTotals { column: column() },
        ];
        let df = apply(df.lazy(), &steps, &StepInputs::new())
            .unwrap()
            .collect()
            .unwrap();
        // The most frequent spelling stays. With equal counts, the first one in the order of the text.
        let cities: Vec<_> = texts(&df, "city");
        assert_eq!(
            cities.iter().map(Option::as_deref).collect::<Vec<_>>(),
            [
                Some("Cali "),
                Some("Cali "),
                Some("Cali "),
                None,
                Some("Bogota"),
                Some("Bogota")
            ]
        );
        assert_eq!(
            texts(&df, "n")[0].as_deref(),
            Some("1"),
            "the rows keep their order"
        );
        assert_eq!(df.width(), 2);
        let err = error(&[Step::Unify {
            column: "quantity".into(),
        }]);
        assert_eq!(err.code(), ErrorCode::ValidationFailed);
    }

    #[test]
    fn shape_steps_change_the_table() {
        let df = run(&[
            Step::Split {
                column: "sold_on".into(),
                separator: "-".into(),
                parts: 2,
                mode: SplitMode::First,
                names: vec![],
                remove: false,
            },
            Step::Drop {
                columns: vec!["sold_on".into()],
            },
            Step::AddIndex { name: "row".into() },
            Step::Limit { rows: 3 },
        ]);
        assert_eq!(
            df.get_column_names(),
            ["row", "product", "quantity", "sold_on_1", "sold_on_2"]
        );
        assert_eq!(texts(&df, "row")[2].as_deref(), Some("3"));
        assert_eq!(texts(&df, "sold_on_2")[0].as_deref(), Some("02-01"));
        assert_eq!(texts(&df, "sold_on_2")[2], None, "`bad` has no second part");

        let long = run(&[Step::Unpivot {
            columns: vec!["product".into(), "sold_on".into()],
            name: "field".into(),
            value: "text".into(),
        }]);
        assert_eq!(long.shape(), (10, 3));
        assert_eq!(long.get_column_names(), ["quantity", "field", "text"]);

        let all = texts(&run(&[]), "product");
        let removed = run(&[Step::RemoveRows {
            rows: vec![2, 5, 90],
        }]);
        assert_eq!(
            texts(&removed, "product"),
            [all[0].clone(), all[2].clone(), all[3].clone()]
        );
        let middle = run(&[Step::SkipRows { first: 1, last: 2 }]);
        assert_eq!(texts(&middle, "product"), all[1..3]);
        assert_eq!(run(&[Step::SkipRows { first: 4, last: 4 }]).height(), 0);
        let named = run(&[Step::SkipRows { first: 0, last: 3 }, Step::PromoteHeader]);
        assert_eq!(named.height(), 1);
        assert_eq!(
            named.get_column_names()[0].as_str(),
            all[0].clone().unwrap()
        );
        let err = error(&[Step::SkipRows { first: 9, last: 0 }, Step::PromoteHeader]);
        assert_eq!(err.message(), "Step 2: the table has no rows.");

        assert_eq!(run(&[Step::Sample { rows: 2 }]).height(), 2);
        assert_eq!(run(&[Step::Sample { rows: 9 }]).height(), 5);
        let err = error(&[Step::AddIndex {
            name: "product".into(),
        }]);
        assert_eq!(
            err.message(),
            "Step 1: the column `product` already exists."
        );
    }

    #[test]
    fn text_becomes_dates_and_numbers_and_fills_from_the_near_rows() {
        let frame = df!(
            "day" => ["31/01/2026", "bad"],
            "price" => ["$1,000", "10%"],
            "shop" => [Some("North"), None],
        )
        .unwrap()
        .lazy();
        let steps = [
            Step::ParseDate {
                column: "day".into(),
                format: "%d/%m/%Y".into(),
            },
            Step::ParseNumber {
                column: "price".into(),
                decimal_comma: false,
                unit: None,
            },
            Step::FillNull {
                column: "shop".into(),
                strategy: FillStrategy::Forward,
                value: None,
            },
        ];
        let df = apply(frame, &steps, &StepInputs::new())
            .unwrap()
            .collect()
            .unwrap();
        assert_eq!(texts(&df, "day"), [Some("2026-01-31".into()), None]);
        assert_eq!(df.column("price").unwrap().f64().unwrap().get(1), Some(0.1));
        assert_eq!(texts(&df, "shop")[1].as_deref(), Some("North"));
        let err = error(&[Step::ParseNumber {
            column: "quantity".into(),
            decimal_comma: false,
            unit: None,
        }]);
        assert_eq!(
            err.message(),
            "Step 1: the column `quantity` is not a text column."
        );
    }

    #[test]
    fn sort_and_dedupe_keep_a_stable_order() {
        let df = run(&[
            Step::Dedupe { columns: vec![] },
            Step::Sort {
                column: "quantity".into(),
                descending: false,
            },
        ]);
        assert_eq!(
            texts(&df, "product"),
            [
                Some("Tea".into()),
                Some("Coffee".into()),
                Some("Cocoa".into()),
                Some("coffee beans".into())
            ]
        );
        let df = run(&[Step::Dedupe {
            columns: vec!["quantity".into()],
        }]);
        assert_eq!(df.height(), 4);
    }

    fn aggregate(by: &[&str], aggregations: &[(AggregateFunction, Option<&str>)]) -> Step {
        Step::Aggregate {
            by: by.iter().map(|c| (*c).to_owned()).collect(),
            aggregations: aggregations
                .iter()
                .map(|(function, column)| Aggregation {
                    function: *function,
                    column: column.map(Into::into),
                })
                .collect(),
            measures: vec![],
        }
    }

    #[test]
    fn formulas_add_columns_and_measures() {
        let df = run(&[
            Step::AddColumn {
                name: "total".into(),
                formula: "=[quantity] * 2".into(),
            },
            Step::Aggregate {
                by: vec![],
                aggregations: vec![Aggregation {
                    function: AggregateFunction::Measure,
                    column: Some("Average ticket".into()),
                }],
                measures: vec![Measure {
                    name: "Average ticket".into(),
                    formula: "DIVIDE(SUM([total]), COUNTROWS())".into(),
                }],
            },
        ]);
        assert_eq!(texts(&df, "Average ticket"), [Some("4.0".into())]);
        let err = error(&[Step::AddColumn {
            name: "x".into(),
            formula: "[none] + 1".into(),
        }]);
        assert_eq!(
            err.message(),
            "Step 1: the column `x`: the column [none] does not exist."
        );
    }

    #[test]
    fn aggregate_groups_in_first_row_order() {
        use AggregateFunction::{Count, Max, Mean, Min, Sum};
        let df = run(&[aggregate(
            &["product"],
            &[
                (Count, None),
                (Sum, Some("quantity")),
                (Mean, Some("quantity")),
                (Min, Some("sold_on")),
                (Max, Some("quantity")),
            ],
        )]);
        let names: Vec<&str> = df.get_column_names().iter().map(|n| n.as_str()).collect();
        assert_eq!(
            names,
            [
                "product",
                "count",
                "quantity_sum",
                "quantity_mean",
                "sold_on_min",
                "quantity_max"
            ]
        );
        assert_eq!(df.column("count").unwrap().dtype(), &DataType::Int64);
        assert_eq!(
            texts(&df, "product"),
            [
                Some("Coffee".into()),
                Some("Tea".into()),
                Some("coffee beans".into()),
                Some("Cocoa".into())
            ]
        );
        assert_eq!(
            texts(&df, "count"),
            [
                Some("1".into()),
                Some("2".into()),
                Some("1".into()),
                Some("1".into())
            ]
        );
        // The null quantity does not count: the sum of a group with only nulls is 0.
        assert_eq!(texts(&df, "quantity_sum")[2].as_deref(), Some("0"));
        assert_eq!(texts(&df, "quantity_mean")[2], None);
        assert_eq!(texts(&df, "sold_on_min")[1].as_deref(), Some("2026-02-02"));

        let df = run(&[aggregate(&[], &[(Count, None), (Sum, Some("quantity"))])]);
        assert_eq!(df.height(), 1);
        assert_eq!(texts(&df, "count")[0].as_deref(), Some("5"));
        assert_eq!(texts(&df, "quantity_sum")[0].as_deref(), Some("10"));
    }

    #[test]
    fn aggregate_checks_types_and_names() {
        use AggregateFunction::{Count, Mean, Sum};
        let err = error(&[aggregate(&["product"], &[(Mean, Some("product"))])]);
        assert_eq!(
            err.message(),
            "Step 1: `mean` needs a number column. `product` is String."
        );
        let err = error(&[aggregate(&["product"], &[(Count, None), (Count, None)])]);
        assert_eq!(err.message(), "Step 1: the column `count` appears twice.");
        let err = error(&[aggregate(&["missing"], &[(Sum, Some("quantity"))])]);
        assert_eq!(
            err.message(),
            "Step 1: the column `missing` does not exist."
        );
    }

    /// Writes `df` as a Parquet file and returns a step input for it.
    fn input_file(
        dir: &tempfile::TempDir,
        mut df: DataFrame,
    ) -> (datara_shared::ids::DatasetVersionId, StepInputs) {
        let path = dir.path().join("other.parquet");
        ParquetWriter::new(std::fs::File::create(&path).unwrap())
            .finish(&mut df)
            .unwrap();
        let version = datara_shared::ids::DatasetVersionId::new();
        (version, StepInputs::from([(version, path)]))
    }

    fn join(version: datara_shared::ids::DatasetVersionId, how: JoinKind, right: &str) -> Step {
        Step::Join {
            dataset_id: datara_shared::ids::DatasetId::new(),
            version_id: Some(version),
            how,
            prefix: None,
            steps: vec![],
            on: vec![datara_domain::dataset::transform::JoinKey {
                left: "product".into(),
                right: right.into(),
            }],
        }
    }

    #[test]
    fn join_adds_the_columns_of_the_other_dataset() {
        let dir = tempfile::tempdir().unwrap();
        let prices = df!(
            "name" => ["Coffee", "Tea", "Juice"],
            "price" => [4.5, 2.25, 1.0],
            "quantity" => [10_i64, 20, 30],
        )
        .unwrap();
        let (version, inputs) = input_file(&dir, prices);

        let df = apply(sales(), &[join(version, JoinKind::Inner, "name")], &inputs)
            .unwrap()
            .collect()
            .unwrap();
        let names: Vec<&str> = df.get_column_names().iter().map(|n| n.as_str()).collect();
        assert_eq!(
            names,
            ["product", "quantity", "sold_on", "price", "quantity_right"]
        );
        assert_eq!(
            texts(&df, "product"),
            [
                Some("Coffee".into()),
                Some("Tea".into()),
                Some("Tea".into())
            ]
        );
        assert_eq!(texts(&df, "price")[1].as_deref(), Some("2.25"));

        let df = apply(sales(), &[join(version, JoinKind::Left, "name")], &inputs)
            .unwrap()
            .collect()
            .unwrap();
        assert_eq!(df.height(), 5);
        assert_eq!(texts(&df, "price")[4], None, "Cocoa has no match");

        let err = apply(sales(), &[join(version, JoinKind::Inner, "price")], &inputs)
            .err()
            .unwrap();
        assert_eq!(
            err.message(),
            "Step 1: the key columns have different types: `product` is String, `price` is Float64."
        );
        let err = apply(sales(), &[join(version, JoinKind::Inner, "id")], &inputs)
            .err()
            .unwrap();
        assert_eq!(
            err.message(),
            "Step 1: the column `id` does not exist in the other dataset."
        );
    }

    /// The join repeats the goal of a product for each sale. A measure must not add it again.
    #[test]
    fn a_measure_counts_each_row_of_a_related_table_one_time() {
        let dir = tempfile::tempdir().unwrap();
        let goals = df!(
            "product" => ["Coffee", "Tea", "Juice"],
            "goal" => [10_i64, 20, 40],
            "group" => ["Hot", "Hot", "Cold"],
        )
        .unwrap();
        let (version, inputs) = input_file(&dir, goals);
        let sales = df!(
            "product" => ["Coffee", "Coffee", "Tea", "Tea", "Tea", "Cocoa"],
            "quantity" => [1_i64, 2, 3, 4, 5, 6],
        )
        .unwrap()
        .lazy();
        let mut step = join(version, JoinKind::Left, "product");
        if let Step::Join { prefix, .. } = &mut step {
            *prefix = Some("Goals.".into());
        }
        let value = |formula: &str, by: &[&str]| {
            let aggregate = Step::Aggregate {
                by: by.iter().map(|b| (*b).to_owned()).collect(),
                aggregations: vec![Aggregation {
                    function: AggregateFunction::Measure,
                    column: Some("M".into()),
                }],
                measures: vec![Measure {
                    name: "M".into(),
                    formula: formula.into(),
                }],
            };
            let df = apply(sales.clone(), &[step.clone(), aggregate], &inputs)
                .unwrap()
                .collect()
                .unwrap_or_else(|e| panic!("{formula}: {e}"));
            // The join does not keep the order of the rows.
            let mut rows: Vec<String> = (0..df.height())
                .map(|i| {
                    let cells = df.get_column_names();
                    let cells = cells.iter().map(|c| texts(&df, c)[i].clone());
                    cells
                        .map(|c| c.unwrap_or("null".into()))
                        .collect::<Vec<_>>()
                        .join(" ")
                })
                .collect();
            rows.sort();
            rows
        };
        for (formula, expected) in [
            ("SUM(Goals[goal])", "30"),
            ("SUM([quantity])", "21"),
            ("DIVIDE(SUM([quantity]), SUM(Goals[goal]))", "0.7"),
            ("AVERAGE(Goals[goal])", "15.0"),
            ("COUNTROWS(Goals)", "2"),
            ("COUNTROWS(Sales)", "6"),
            ("COUNTROWS()", "6"),
            ("SUMX(Goals, Goals[goal] * 2)", "60"),
            // The table of the function is the base table, so each sale reads its goal.
            ("SUMX(Sales, RELATED(Goals[goal]))", "80"),
            ("SUMX(Sales, [quantity] * Goals[goal])", "270"),
            ("CALCULATE(SUM(Goals[goal]), [quantity] = 4)", "20"),
            ("SUMIF(Goals[group], \"Hot\", Goals[goal])", "30"),
        ] {
            assert_eq!(value(formula, &[]), [expected], "{formula}");
        }
        assert_eq!(
            value("SUM(Goals[goal])", &["Goals.product"]),
            ["Coffee 10", "Tea 20", "null 0"]
        );
        assert_eq!(
            value("SUM(Goals[goal])", &["Goals.group"]),
            ["Hot 30", "null 0"]
        );
        assert_eq!(
            value(
                "CALCULATE(SUM(Goals[goal]), ALL(Goals))",
                &["Goals.product"]
            ),
            ["Coffee 30", "Tea 30", "null 30"]
        );
    }

    #[test]
    fn a_join_prefix_names_all_added_columns() {
        let dir = tempfile::tempdir().unwrap();
        let prices = df!("product" => ["Coffee"], "quantity" => [10_i64]).unwrap();
        let (version, inputs) = input_file(&dir, prices);
        let mut step = join(version, JoinKind::Left, "product");
        if let Step::Join { prefix, .. } = &mut step {
            *prefix = Some("Prices.".into());
        }
        let df = apply(sales(), &[step], &inputs).unwrap().collect().unwrap();
        assert_eq!(
            df.get_column_names(),
            [
                "product",
                "quantity",
                "sold_on",
                "Prices.product",
                "Prices.quantity"
            ]
        );
        assert_eq!(texts(&df, "Prices.quantity")[0].as_deref(), Some("10"));
        assert_eq!(df.height(), 5);
    }

    #[test]
    fn a_join_reads_the_other_dataset_after_its_steps() {
        let dir = tempfile::tempdir().unwrap();
        let prices = df!("name" => [" Coffee", "Tea"], "price" => [4.5, 2.25]).unwrap();
        let (version, inputs) = input_file(&dir, prices);
        let mut step = join(version, JoinKind::Inner, "name");
        if let Step::Join { steps, .. } = &mut step {
            *steps = vec![Step::Trim {
                column: "name".into(),
            }];
        }
        let df = apply(sales(), &[step], &inputs).unwrap().collect().unwrap();
        assert_eq!(texts(&df, "product")[0].as_deref(), Some("Coffee"));
    }

    #[test]
    fn union_adds_rows_with_the_same_columns() {
        let dir = tempfile::tempdir().unwrap();
        let more = df!(
            "sold_on" => ["2026-03-01"],
            "quantity" => [Some(7_i64)],
            "product" => ["Juice"],
        )
        .unwrap();
        let (version, inputs) = input_file(&dir, more);
        let union = Step::Union {
            dataset_id: datara_shared::ids::DatasetId::new(),
            version_id: Some(version),
        };
        let df = apply(sales(), std::slice::from_ref(&union), &inputs)
            .unwrap()
            .collect()
            .unwrap();
        let names: Vec<&str> = df.get_column_names().iter().map(|n| n.as_str()).collect();
        assert_eq!(names, ["product", "quantity", "sold_on"]);
        assert_eq!(df.height(), 6);
        assert_eq!(texts(&df, "product")[5].as_deref(), Some("Juice"));
        // The page total counts rows with `len()` after a union. Polars needs `dtype-u128` for it.
        let counted = apply(
            sales(),
            &[
                union.clone(),
                aggregate(&[], &[(AggregateFunction::Count, None)]),
            ],
            &inputs,
        )
        .unwrap()
        .collect()
        .unwrap();
        assert_eq!(texts(&counted, "count")[0].as_deref(), Some("6"));

        let select = Step::Select {
            columns: vec!["product".into()],
        };
        let err = apply(sales(), &[select, union], &inputs).err().unwrap();
        assert_eq!(
            err.message(),
            "Step 2: the other dataset must have the same columns: product."
        );
    }

    #[test]
    fn bad_steps_are_validation_errors_with_the_step_number() {
        let err = error(&[
            Step::Rename {
                from: "product".into(),
                to: "item".into(),
            },
            Step::Sort {
                column: "product".into(),
                descending: false,
            },
        ]);
        assert_eq!(err.code(), ErrorCode::ValidationFailed);
        assert_eq!(
            err.message(),
            "Step 2: the column `product` does not exist."
        );

        let err = error(&[filter("quantity", Condition::Equals, Some("three"))]);
        assert_eq!(
            err.message(),
            "Step 1: the value `three` is not a valid Int64."
        );
        let err = error(&[Step::Rename {
            from: "product".into(),
            to: "quantity".into(),
        }]);
        assert_eq!(
            err.message(),
            "Step 1: the column `quantity` already exists."
        );
        let err = error(&[Step::Select {
            columns: vec!["product".into(), "product".into()],
        }]);
        assert_eq!(
            err.message(),
            "Step 1: the column `product` is selected twice."
        );
    }

    #[test]
    fn a_split_names_its_columns_and_takes_the_position_of_the_text() {
        let frame = || {
            df!(
                "id" => [1, 2, 3, 4],
                "Nombre" => [Some("Ana López"), Some(" Juan Esteban Cardona Ruiz "), Some("Shakira"), None],
                "genres" => [Some("Action, Comedy"), Some("Drama,,  "), Some(""), None],
            )
            .unwrap()
            .lazy()
        };
        let split = |remove| Step::Split {
            column: "Nombre".into(),
            separator: String::new(),
            parts: 2,
            mode: SplitMode::TwoSurnames,
            names: vec!["Nombre".into(), "Apellido".into()],
            remove,
        };
        let run = |steps: &[Step]| apply(frame(), steps, &StepInputs::new());
        let df = run(&[split(true)]).unwrap().collect().unwrap();
        assert_eq!(
            df.get_column_names(),
            ["id", "Nombre", "Apellido", "genres"]
        );
        let some = |t: &str| Some(t.to_owned());
        assert_eq!(
            texts(&df, "Nombre"),
            [some("Ana"), some("Juan Esteban"), some("Shakira"), None]
        );
        assert_eq!(
            texts(&df, "Apellido"),
            [some("López"), some("Cardona Ruiz"), None, None]
        );
        let err = run(&[split(false)]).err().unwrap();
        assert_eq!(err.message(), "Step 1: the column `Nombre` already exists.");

        let rows = |separator: &str| Step::SplitRows {
            column: "genres".into(),
            separator: separator.into(),
        };
        let df = run(&[rows(",")]).unwrap().collect().unwrap();
        assert_eq!(texts(&df, "id"), ["1", "1", "2", "3", "4"].map(some));
        assert_eq!(
            texts(&df, "genres")[..3],
            [some("Action"), some("Comedy"), some("Drama")]
        );
        assert_eq!(df.width(), 3);
        let df = run(&[rows(" ")]).unwrap().collect().unwrap();
        assert_eq!(
            texts(&df, "genres")[..3],
            [some("Action,"), some("Comedy"), some("Drama,,")]
        );
    }

    #[test]
    fn blank_texts_become_null_and_mistakes_get_the_correct_text() {
        let frame = df!("city" => [Some("Cali"), Some(" N/A "), Some("n/a"), Some("Calli"), None])
            .unwrap()
            .lazy();
        let steps = [
            Step::BlankValues {
                column: "city".into(),
                values: vec!["n/a".into()],
            },
            Step::MapValues {
                column: "city".into(),
                pairs: vec![ValuePair {
                    from: "Calli".into(),
                    to: "Cali".into(),
                }],
            },
        ];
        let df = apply(frame, &steps, &StepInputs::new())
            .unwrap()
            .collect()
            .unwrap();
        let cali = Some("Cali".to_owned());
        assert_eq!(texts(&df, "city"), [cali.clone(), None, None, cali, None]);
    }
}
