//! Applies a transformation recipe to a lazy frame (spec 11.11).
//!
//! Each step adds to the lazy plan. Polars reads and changes the data only when the caller collects.

use datara_domain::dataset::transform::{ColumnType, Condition, Step};
use datara_domain::error::{DomainError, ErrorCode};
use polars::prelude::*;

/// Adds the steps to the plan, in order. It checks each column name against the schema
/// that the previous steps make.
pub(super) fn apply(mut frame: LazyFrame, steps: &[Step]) -> Result<LazyFrame, DomainError> {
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
        };
    }
    Ok(frame)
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

    fn run(steps: &[Step]) -> DataFrame {
        apply(sales(), steps).unwrap().collect().unwrap()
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
        apply(sales(), steps).err().unwrap()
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
            apply(flags, &only_true)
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
