//! Applies a transformation recipe to a lazy frame (spec 11.11).
//!
//! Each step adds to the lazy plan. Polars reads and changes the data only when the caller collects.

use datara_domain::dataset::transform::{
    AggregateFunction, ColumnType, Condition, FillStrategy, JoinKind, Step, StepInputs, TextCase,
};
use datara_domain::error::{DomainError, ErrorCode};
use polars::prelude::*;

/// Adds the steps to the plan, in order. It checks each column name against the schema
/// that the previous steps make.
pub(super) fn apply(
    mut frame: LazyFrame,
    steps: &[Step],
    inputs: &StepInputs,
) -> Result<LazyFrame, DomainError> {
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
            Step::Filter {
                column,
                condition,
                value,
            } => {
                let column_type = dtype(column)?;
                let cell = col(column.as_str());
                let value = value.clone().unwrap_or_default();
                let predicate = match condition {
                    Condition::IsNull => cell.is_null(),
                    Condition::IsNotNull => cell.is_not_null(),
                    Condition::Contains => cell
                        .cast(DataType::String)
                        .str()
                        .to_lowercase()
                        .str()
                        .contains_literal(lit(value.to_lowercase()))
                        .fill_null(lit(false)),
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
            Step::Aggregate { by, aggregations } => {
                for name in by {
                    dtype(name)?;
                }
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
                        (function, Some(column)) => {
                            let column_type = dtype(column)?;
                            let cell = col(column.as_str());
                            match function {
                                AggregateFunction::Sum | AggregateFunction::Mean
                                    if !column_type.is_primitive_numeric() =>
                                {
                                    return Err(invalid(format!(
                                        "`{}` needs a number column. `{column}` is {column_type:?}.",
                                        function.as_str()
                                    )));
                                }
                                AggregateFunction::Sum => cell.sum(),
                                AggregateFunction::Mean => cell.mean(),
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
                if by.is_empty() {
                    frame.select(results)
                } else {
                    let keys: Vec<Expr> = by.iter().map(|c| col(c.as_str())).collect();
                    frame.group_by_stable(keys).agg(results)
                }
            }
            Step::Join { how, on, .. } => {
                let mut other = input(step, inputs)?;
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
            Step::Union { .. } => {
                let mut other = input(step, inputs)?;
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
                    FillStrategy::Mode => cell.clone().drop_nulls().mode(true).first(),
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
                if dtype(column)? != DataType::String {
                    return Err(invalid(format!(
                        "the column `{column}` is not a text column."
                    )));
                }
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
            Step::Sql { query } => sql(frame, query).map_err(invalid)?,
        };
    }
    Ok(frame)
}

/// Runs the query of a SQL step on the frame, registered as the table `data`.
fn sql(frame: LazyFrame, query: &str) -> Result<LazyFrame, String> {
    check_sql(query)?;
    let mut context = polars::sql::SQLContext::new();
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

/// Converts the text of a filter value to the type of the column. Returns `None` if it does not
/// convert: a null value would make the filter remove all rows.
fn literal(value: &str, column_type: &DataType) -> Option<Expr> {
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

/// Opens the other dataset of a join or union step. The service resolves its file before the engine runs.
fn input(step: &Step, inputs: &StepInputs) -> Result<LazyFrame, DomainError> {
    let path = step
        .input()
        .and_then(|(_, version)| version)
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
    use datara_domain::dataset::transform::Aggregation;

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
        }
    }

    fn error(steps: &[Step]) -> DomainError {
        apply(sales(), steps, &StepInputs::new()).err().unwrap()
    }

    #[test]
    fn sql_reads_the_rows_as_data_and_cannot_read_files() {
        let sql = |query: &str| Step::Sql {
            query: query.into(),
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
        }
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
}
