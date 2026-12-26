//! Runs the quality rules of a dataset on a Parquet file.

use std::path::Path;

use datara_domain::dataset::rules::{Check, QualityRule, RuleResult};
use datara_domain::dataset::transform::{Condition, Step};
use datara_domain::dataset::{DatasetReader, PageRequest, TablePage};
use datara_domain::error::{DomainError, ErrorCode};

/// The maximum number of examples in a result.
const EXAMPLES: usize = 5;

/// The number of columns in the example of a row.
const EXAMPLE_COLUMNS: usize = 4;

/// Runs the rules. A rule that does not fit the data, for example without its column, is a rule
/// that fails.
///
/// # Errors
///
/// `STORAGE_ERROR` if the file cannot be read.
pub(super) async fn check(
    reader: &impl DatasetReader,
    path: &Path,
    rules: &[QualityRule],
) -> Result<Vec<RuleResult>, DomainError> {
    let mut results = Vec::with_capacity(rules.len());
    if rules.is_empty() {
        return Ok(results);
    }
    let table = page(reader, path, vec![], 0).await?;
    for rule in rules {
        results.push(match one(reader, path, &table, &rule.check).await {
            Ok(result) => result,
            Err(error) if error.code() == ErrorCode::ValidationFailed => {
                // The rule has no steps for the user, so the message must not name one.
                let message = error.message();
                let text = message.strip_prefix("Step 1: ").unwrap_or(message);
                fail(format!("Datara cannot check this rule: {text}"), vec![])
            }
            Err(error) => return Err(error),
        });
    }
    Ok(results)
}

async fn one(
    reader: &impl DatasetReader,
    path: &Path,
    table: &TablePage,
    check: &Check,
) -> Result<RuleResult, DomainError> {
    let has = |name: &String| table.columns.iter().any(|c| &c.name == name);
    if let Some(missing) = check.needs().iter().find(|name| !has(name)) {
        return Ok(fail(
            format!("The table has no column `{missing}`."),
            vec![],
        ));
    }
    let query = |query: String| {
        let tables = vec![];
        page(reader, path, vec![Step::Sql { query, tables }], EXAMPLES)
    };
    let result = match check {
        Check::NotBlank { column } => {
            let name = quoted(column);
            let blank = query(format!(
                "SELECT * FROM data WHERE {name} IS NULL OR TRIM(CAST({name} AS VARCHAR)) = ''"
            ))
            .await?;
            rows(&blank, &format!("no value in `{column}`"), None)
        }
        Check::Unique { columns } => {
            let names: Vec<String> = columns.iter().map(|c| quoted(c)).collect();
            let list = names.join(", ");
            let filled = names.join(" IS NOT NULL AND ");
            let copies = query(format!(
                "SELECT {list} FROM data WHERE {filled} IS NOT NULL GROUP BY {list} \
                 HAVING COUNT(*) > 1 ORDER BY {list}"
            ))
            .await?;
            let count = copies.total_rows;
            if count == 0 {
                pass("No value is in two rows.")
            } else {
                let text = if count == 1 { "value is" } else { "values are" };
                let examples = copies.rows.iter().map(|row| joined(row)).collect();
                fail(format!("{count} {text} in two or more rows."), examples)
            }
        }
        Check::Range { column, min, max } => {
            let mut outside = None::<TablePage>;
            for (value, condition) in [(min, Condition::Less), (max, Condition::Greater)] {
                let Some(value) = value else { continue };
                let step = Step::Filter {
                    column: column.clone(),
                    condition,
                    value: Some(value.clone()),
                    values: vec![],
                };
                let found = page(reader, path, vec![step], EXAMPLES).await?;
                outside = Some(match outside {
                    Some(mut all) => {
                        all.total_rows += found.total_rows;
                        all.rows.extend(found.rows);
                        all
                    }
                    None => found,
                });
            }
            let outside = outside.unwrap_or_else(|| table.clone());
            rows(
                &outside,
                &format!("a value of `{column}` outside the range"),
                Some(column),
            )
        }
        Check::OneOf { column, values } => {
            let step = Step::Filter {
                column: column.clone(),
                condition: Condition::NotIn,
                value: None,
                values: values.iter().cloned().map(Some).chain([None]).collect(),
            };
            let other = page(reader, path, vec![step], EXAMPLES).await?;
            let text = format!("a value of `{column}` that is not in the list");
            rows(&other, &text, Some(column))
        }
        Check::Pattern { column, pattern } => {
            let (name, pattern) = (quoted(column), pattern.replace('\'', "''"));
            let other = query(format!(
                "SELECT * FROM data WHERE NOT REGEXP_LIKE(CAST({name} AS VARCHAR), '{pattern}')"
            ))
            .await?;
            let text = format!("a value of `{column}` that does not match the pattern");
            rows(&other, &text, Some(column))
        }
        Check::MinRows { rows } => {
            let text = format!("The table has {} rows.", table.total_rows);
            if table.total_rows >= *rows {
                pass(&text)
            } else {
                fail(format!("{text} The minimum is {rows}."), vec![])
            }
        }
        Check::Columns { columns } => {
            let missing = columns.iter().filter(|c| !has(c));
            let new = table.columns.iter().map(|c| &c.name);
            let new = new.filter(|name| !columns.contains(name));
            let examples: Vec<String> = missing
                .map(|name| format!("`{name}` is missing"))
                .chain(new.map(|name| format!("`{name}` is new")))
                .collect();
            if examples.is_empty() {
                pass("The table has the same columns.")
            } else {
                fail("The columns of the table changed.".to_owned(), examples)
            }
        }
        Check::Recent { column, days } => {
            let date = |c: &&_| {
                let c: &&datara_domain::import::ColumnInfo = c;
                &c.name == column && c.data_type.starts_with("Date")
            };
            if table.columns.iter().find(date).is_none() {
                return Ok(fail(format!("`{column}` is not a date column."), vec![]));
            }
            let found = query(format!("SELECT MAX({}) FROM data", quoted(column))).await?;
            let newest = found.rows.first().and_then(|row| row.first()?.as_deref());
            let Some(newest) = newest else {
                return Ok(fail(format!("`{column}` has no date."), vec![]));
            };
            let day = newest.get(..10).unwrap_or(newest);
            let limit = jiff::ZonedDateTime::now()
                .date()
                .saturating_sub(jiff::Span::new().days(*days))
                .to_string();
            let text = format!("The newest date of `{column}` is {day}.");
            // Two dates as `YYYY-MM-DD` have the same order as their texts.
            if day >= limit.as_str() {
                pass(&text)
            } else {
                fail(format!("{text} It must be {limit} or later."), vec![])
            }
        }
    };
    Ok(result)
}

async fn page(
    reader: &impl DatasetReader,
    path: &Path,
    steps: Vec<Step>,
    limit: usize,
) -> Result<TablePage, DomainError> {
    let request = PageRequest {
        limit: u32::try_from(limit).unwrap_or(0),
        steps,
        ..PageRequest::default()
    };
    // The rule of the columns needs all of them.
    reader.page(path, &request, usize::MAX).await
}

/// The result for the rows that fail. Each example is the value of `column`, or the row.
fn rows(found: &TablePage, problem: &str, column: Option<&String>) -> RuleResult {
    let count = found.total_rows;
    if count == 0 {
        return pass("All the rows are correct.");
    }
    let position = column.and_then(|name| found.columns.iter().position(|c| &c.name == name));
    let mut examples: Vec<String> = Vec::new();
    for row in &found.rows {
        let text = match position.and_then(|i| row.get(i)) {
            Some(value) => value.clone().unwrap_or_default(),
            None => found
                .columns
                .iter()
                .zip(row)
                .filter_map(|(c, value)| Some(format!("{}: {}", c.name, value.as_ref()?)))
                .take(EXAMPLE_COLUMNS)
                .collect::<Vec<_>>()
                .join(", "),
        };
        if !text.is_empty() && !examples.contains(&text) && examples.len() < EXAMPLES {
            examples.push(text);
        }
    }
    let text = if count == 1 { "row has" } else { "rows have" };
    fail(format!("{count} {text} {problem}."), examples)
}

fn joined(row: &[Option<String>]) -> String {
    let values: Vec<&str> = row.iter().filter_map(Option::as_deref).collect();
    values.join(", ")
}

fn pass(message: &str) -> RuleResult {
    RuleResult {
        passed: true,
        message: message.to_owned(),
        examples: vec![],
    }
}

fn fail(message: String, examples: Vec<String>) -> RuleResult {
    RuleResult {
        passed: false,
        message,
        examples,
    }
}

/// A column name for SQL.
fn quoted(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}
