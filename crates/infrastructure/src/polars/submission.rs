//! Compares a table with the sample file of a competition, and writes the file to send (stage 26).

use std::collections::HashMap;
use std::fs::{self, File};
use std::path::Path;

use datara_domain::error::DomainError;
use datara_domain::kaggle::SubmissionCheck;
use polars::prelude::*;

use super::export::{partial_path, save_error};

/// The number of examples in a message.
const EXAMPLES: usize = 3;

/// Checks the columns of the sample in `source`. The first column of the sample is the identifier.
/// With `target`, it writes the CSV file if there is no problem.
pub(super) fn check(
    source: &Path,
    sample: &Path,
    target: Option<&Path>,
) -> Result<SubmissionCheck, DomainError> {
    let read = |e: PolarsError| save_error(source, &e.to_string());
    let sample = super::explorer::scan(sample)?.collect().map_err(read)?;
    let mut lazy = super::explorer::scan(source)?;
    let names: Vec<String> = lazy
        .collect_schema()
        .map_err(read)?
        .iter_names()
        .map(ToString::to_string)
        .collect();
    let columns: Vec<String> = sample
        .get_column_names()
        .into_iter()
        .map(ToString::to_string)
        .collect();
    let mut found = SubmissionCheck {
        ignored: names
            .iter()
            .filter(|n| !columns.contains(n))
            .cloned()
            .collect(),
        problems: columns
            .iter()
            .filter(|c| !names.contains(c))
            .map(|c| format!("The column `{c}` is missing. Rename a column, or add it."))
            .collect(),
        columns,
        rows: 0,
    };
    if !found.problems.is_empty() {
        return Ok(found);
    }
    let selection: Vec<Expr> = found.columns.iter().map(|c| col(c.as_str())).collect();
    let mut table = lazy.select(selection).collect().map_err(read)?;
    found.rows = table.height() as u64;
    for (index, name) in found.columns.iter().enumerate() {
        let model = sample.column(name).map_err(read)?;
        let values = same_format(table.column(name).map_err(read)?, model).map_err(read)?;
        if index == 0 {
            identifiers(name, &values, model, &mut found.problems).map_err(read)?;
        } else {
            found
                .problems
                .extend(values_of(name, &values, model).map_err(read)?);
        }
        table.with_column(values).map_err(read)?;
    }
    if let Some(target) = target.filter(|_| found.problems.is_empty()) {
        write(&mut table, target)?;
    }
    Ok(found)
}

fn write(table: &mut DataFrame, target: &Path) -> Result<(), DomainError> {
    let partial = partial_path(target);
    let written = File::create(&partial)
        .map_err(|e| save_error(target, &e.to_string()))
        .and_then(|file| {
            CsvWriter::new(file)
                .finish(table)
                .map_err(|e| save_error(target, &e.to_string()))
        })
        .and_then(|()| {
            fs::rename(&partial, target).map_err(|e| save_error(target, &e.to_string()))
        });
    if written.is_err() {
        // The error of the write is the error to report.
        let _ = fs::remove_file(&partial);
    }
    written
}

/// Kaggle compares texts in some competitions: `1.0` is not `1`, and `true` is not `True`.
fn same_format(values: &Column, model: &Column) -> PolarsResult<Column> {
    if values.dtype() == &DataType::Boolean {
        let texts: StringChunked = values
            .bool()?
            .iter()
            .map(|v| v.map(|v| if v { "True" } else { "False" }))
            .collect();
        return Ok(texts.with_name(values.name().clone()).into_column());
    }
    if values.dtype().is_float() && model.dtype().is_integer() {
        let numbers = values.cast(&DataType::Float64)?;
        let whole = numbers
            .f64()?
            .iter()
            .flatten()
            .all(|v| v.fract() == 0.0 && v.abs() < 9e15);
        if whole {
            return numbers.cast(&DataType::Int64);
        }
    }
    Ok(values.clone())
}

fn identifiers(
    name: &str,
    values: &Column,
    model: &Column,
    problems: &mut Vec<String>,
) -> PolarsResult<()> {
    let texts = |column: &Column| -> PolarsResult<Vec<Option<String>>> {
        let column = column.cast(&DataType::String)?;
        Ok(column.str()?.iter().map(|v| v.map(str::to_owned)).collect())
    };
    let (table, sample) = (texts(values)?, texts(model)?);
    let count = |list: &[Option<String>]| {
        let mut counts: HashMap<String, u64> = HashMap::new();
        for id in list.iter().flatten() {
            *counts.entry(id.clone()).or_default() += 1;
        }
        counts
    };
    let blank = table.iter().filter(|id| id.is_none()).count();
    if blank > 0 {
        problems.push(format!("{} no `{name}`.", rows(blank, "has", "have")));
    }
    // The sample can have an identifier two times, for example with one row for each month.
    let mut left = count(&table);
    let mut missing = Vec::new();
    for id in sample.iter().flatten() {
        match left.get_mut(id) {
            Some(n) if *n > 0 => *n -= 1,
            _ => missing.push(id),
        }
    }
    let known = count(&sample);
    let mut left = known.clone();
    let (mut repeated, mut unknown) = (Vec::new(), Vec::new());
    for id in table.iter().flatten() {
        match left.get_mut(id) {
            Some(n) if *n > 0 => *n -= 1,
            _ if known.contains_key(id) => repeated.push(id),
            _ => unknown.push(id),
        }
    }
    for (list, one, many) in [
        (
            missing,
            "of the sample is missing",
            "of the sample are missing",
        ),
        (repeated, "is repeated", "are repeated"),
        (unknown, "is not in the sample", "are not in the sample"),
    ] {
        if !list.is_empty() {
            let examples: Vec<&str> = list.iter().take(EXAMPLES).map(|s| s.as_str()).collect();
            problems.push(format!(
                "{}. `{name}`: {}{}.",
                rows(list.len(), one, many),
                examples.join(", "),
                if list.len() > EXAMPLES { "…" } else { "" }
            ));
        }
    }
    Ok(())
}

fn values_of(name: &str, values: &Column, model: &Column) -> PolarsResult<Option<String>> {
    let is_number = |c: &Column| c.dtype().is_primitive_numeric();
    let is_text = |c: &Column| matches!(c.dtype(), DataType::String);
    if is_number(model) && is_text(values) {
        return Ok(Some(format!(
            "The column `{name}` has text, and the sample has numbers."
        )));
    }
    if is_number(values) && (is_text(model) || model.dtype() == &DataType::Boolean) {
        let example = same_format(model, model)?.cast(&DataType::String)?;
        let example = example
            .str()?
            .iter()
            .flatten()
            .next()
            .unwrap_or("")
            .to_owned();
        return Ok(Some(format!(
            "The column `{name}` has numbers, and the sample has `{example}`."
        )));
    }
    if model.null_count() > 0 {
        return Ok(None);
    }
    let mut blank = values.null_count();
    if values.dtype().is_float() {
        let numbers = values.cast(&DataType::Float64)?;
        blank += numbers
            .f64()?
            .iter()
            .flatten()
            .filter(|v| !v.is_finite())
            .count();
    }
    Ok((blank > 0).then(|| {
        format!(
            "{} no number or text in `{name}`.",
            rows(blank, "has", "have")
        )
    }))
}

fn rows(count: usize, one: &str, many: &str) -> String {
    if count == 1 {
        format!("1 row {one}")
    } else {
        format!("{count} rows {many}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn save(folder: &Path, name: &str, mut frame: DataFrame) -> std::path::PathBuf {
        let path = folder.join(name);
        ParquetWriter::new(File::create(&path).unwrap())
            .finish(&mut frame)
            .unwrap();
        path
    }

    #[test]
    fn a_correct_table_gives_a_file_with_the_format_of_the_sample() {
        let dir = tempfile::tempdir().unwrap();
        let sample = save(
            dir.path(),
            "sample",
            df!("Id" => [1i64, 2, 3], "Survived" => [0i64, 0, 0], "Moved" => [false, true, false])
                .unwrap(),
        );
        let table = save(
            dir.path(),
            "table",
            df!("age" => [1i64, 2, 3], "Moved" => [true, false, false], "Survived" => [1.0, 0.0, 1.0], "Id" => [3i64, 1, 2]).unwrap(),
        );
        let target = dir.path().join("submission.csv");
        let found = check(&table, &sample, Some(&target)).unwrap();
        assert_eq!(found.problems, Vec::<String>::new());
        assert_eq!((found.rows, found.ignored), (3, vec!["age".to_owned()]));
        assert_eq!(
            fs::read_to_string(&target).unwrap(),
            "Id,Survived,Moved\n3,1,True\n1,0,False\n2,1,False\n"
        );
    }

    #[test]
    fn a_table_with_a_problem_gives_the_cause_and_no_file() {
        let dir = tempfile::tempdir().unwrap();
        let sample = save(
            dir.path(),
            "sample",
            df!("Id" => ["a", "b", "c", "d"], "risk" => [0.5, 0.5, 0.5, 0.5], "name" => ["x", "x", "x", "x"]).unwrap(),
        );
        let target = dir.path().join("submission.csv");
        let problems = |table: DataFrame| {
            let table = save(dir.path(), "table", table);
            check(&table, &sample, Some(&target)).unwrap().problems
        };
        assert_eq!(
            problems(df!("Id" => ["a"], "Risk" => [1.0]).unwrap()),
            [
                "The column `risk` is missing. Rename a column, or add it.",
                "The column `name` is missing. Rename a column, or add it.",
            ]
        );
        assert_eq!(
            problems(
                df!(
                    "Id" => [Some("a"), Some("a"), Some("z"), None],
                    "risk" => [Some(0.1), None, Some(f64::NAN), Some(1.0)],
                    "name" => [1i64, 2, 3, 4],
                )
                .unwrap()
            ),
            [
                "1 row has no `Id`.",
                "3 rows of the sample are missing. `Id`: b, c, d.",
                "1 row is repeated. `Id`: a.",
                "1 row is not in the sample. `Id`: z.",
                "2 rows have no number or text in `risk`.",
                "The column `name` has numbers, and the sample has `x`.",
            ]
        );
        assert!(!target.exists());
    }
}
