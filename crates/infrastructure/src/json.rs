//! Reads the records of a JSON file, or of a file with one JSON value on each line, into a Polars
//! DataFrame. The answer of a web service has the same form.
//!
//! A record inside a record gives columns such as `address.city`. A list inside a record becomes
//! its JSON text, so no value is lost.

use std::collections::HashMap;
use std::path::Path;

use datara_domain::error::{DomainError, ErrorCode};
use polars::prelude::*;
use serde_json::{Map, Value};

use crate::polars::{clean_names, open_error, read_types, utf8};

/// The name of the records of a file with only one list.
const ALL: &str = "All records";

/// The levels of records that Datara examines to find a list.
const MAX_LEVELS: usize = 4;

/// Returns the names of the lists of records in the file, the longest first.
pub(crate) fn list_names(path: &Path) -> Result<Vec<String>, DomainError> {
    Ok(lists(read(path)?)
        .into_iter()
        .map(|(name, _)| name)
        .collect())
}

/// Reads one list of records. `n_rows` limits the rows.
pub(crate) fn read_list(
    path: &Path,
    list: &str,
    n_rows: Option<usize>,
) -> Result<DataFrame, DomainError> {
    let Some((_, mut records)) = lists(read(path)?)
        .into_iter()
        .find(|(name, _)| name == list)
    else {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            format!("The file has no list {list}."),
        ));
    };
    records.truncate(n_rows.unwrap_or(usize::MAX));
    to_dataframe(records).map_err(|e| failed(path, &e))
}

// shortcut: the whole file is in memory, and a preview also reads it. Read a file with lines in
// parts when users have files larger than some hundred MB.
fn read(path: &Path) -> Result<Value, DomainError> {
    let bytes = std::fs::read(path).map_err(|e| open_error(path, &e))?;
    let text = utf8(&bytes);
    let mut values = serde_json::Deserializer::from_str(&text)
        .into_iter::<Value>()
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| failed(path, &e))?;
    Ok(if values.len() == 1 {
        values.remove(0)
    } else {
        Value::Array(values)
    })
}

fn failed(path: &Path, err: &dyn std::fmt::Display) -> DomainError {
    DomainError::new(
        ErrorCode::ImportFailed,
        "The file could not be read as JSON.",
    )
    .with_detail(format!("{}: {err}", path.display()))
}

/// Finds the lists of records of a document.
fn lists(document: Value) -> Vec<(String, Vec<Value>)> {
    let root = match document {
        // Some services send the facts of the answer, and then the records: [{"page": 1}, [{…}, {…}]].
        Value::Array(items) if items.iter().any(Value::is_object) => {
            let mut found: Vec<(String, Vec<Value>)> = Vec::new();
            for (index, item) in items.iter().enumerate() {
                if let Value::Array(records) = item
                    && records.iter().any(Value::is_object)
                {
                    found.push((format!("List {}", index + 1), records.clone()));
                }
            }
            if found.is_empty() {
                found.push((ALL.to_owned(), items));
            }
            found.sort_by_key(|(_, items)| std::cmp::Reverse(items.len()));
            return found;
        }
        Value::Array(items) => return vec![(ALL.to_owned(), items)],
        Value::Object(root) => root,
        other => return vec![(ALL.to_owned(), vec![other])],
    };
    if let Some(records) = by_column(&root).or_else(|| by_key(&root)) {
        return vec![(ALL.to_owned(), records)];
    }
    let mut found = Vec::new();
    find_lists(&root, "", 1, &mut found);
    found.sort_by_key(|(_, items)| std::cmp::Reverse(items.len()));
    if found.is_empty() {
        found.push((ALL.to_owned(), vec![Value::Object(root)]));
    }
    found
}

fn find_lists(
    record: &Map<String, Value>,
    prefix: &str,
    level: usize,
    found: &mut Vec<(String, Vec<Value>)>,
) {
    for (key, value) in record {
        let name = format!("{prefix}{key}");
        match value {
            Value::Array(items) if items.iter().any(|v| v.is_object() || v.is_array()) => {
                found.push((name, items.clone()));
            }
            Value::Object(inner) if level < MAX_LEVELS => {
                find_lists(inner, &format!("{name}."), level + 1, found);
            }
            _ => {}
        }
    }
}

/// Reads `{"a": [1, 2], "b": [3, 4]}` and the usual form of pandas, `{"a": {"0": 1, "1": 2}}`.
fn by_column(root: &Map<String, Value>) -> Option<Vec<Value>> {
    let columns = root
        .iter()
        .map(|(name, value)| {
            let cells: Vec<&Value> = match value {
                Value::Array(cells) => cells.iter().collect(),
                Value::Object(cells)
                    if cells.keys().all(|k| k.bytes().all(|b| b.is_ascii_digit())) =>
                {
                    cells.values().collect()
                }
                _ => return None,
            };
            cells
                .iter()
                .all(|cell| !cell.is_object() && !cell.is_array())
                .then_some((name, cells))
        })
        .collect::<Option<Vec<_>>>()?;
    let rows = columns.first()?.1.len();
    if rows == 0 || columns.iter().any(|(_, cells)| cells.len() != rows) {
        return None;
    }
    Some(
        (0..rows)
            .map(|row| {
                Value::Object(
                    columns
                        .iter()
                        .map(|(name, cells)| ((*name).clone(), cells[row].clone()))
                        .collect(),
                )
            })
            .collect(),
    )
}

/// Reads `{"CO": {"name": …}, "MX": {"name": …}}`. The name of each record goes to the column `key`.
fn by_key(root: &Map<String, Value>) -> Option<Vec<Value>> {
    let first = root.values().next()?.as_object()?;
    let same = |value: &Value| {
        value
            .as_object()
            .is_some_and(|r| r.len() == first.len() && first.keys().all(|k| r.contains_key(k)))
    };
    if root.len() < 2 || first.contains_key("key") || !root.values().all(same) {
        return None;
    }
    let record = |(key, value): (&String, &Value)| {
        let mut record = Map::from_iter([("key".to_owned(), Value::String(key.clone()))]);
        record.extend(value.as_object()?.clone());
        Some(Value::Object(record))
    };
    root.iter().map(record).collect()
}

/// The columns in the order of the file, each with its values by row.
#[derive(Default)]
struct Columns {
    names: Vec<String>,
    places: HashMap<String, usize>,
    cells: Vec<Vec<Value>>,
}

impl Columns {
    fn set(&mut self, name: String, row: usize, value: Value) {
        let place = *self.places.entry(name.clone()).or_insert_with(|| {
            self.names.push(name);
            self.cells.push(Vec::new());
            self.names.len() - 1
        });
        self.cells[place].resize(row, Value::Null);
        self.cells[place].push(value);
    }

    fn add(&mut self, prefix: &str, record: Map<String, Value>, row: usize) {
        for (key, value) in record {
            let name = format!("{prefix}{key}");
            match value {
                Value::Object(inner) => self.add(&format!("{name}."), inner, row),
                value => self.set(name, row, value),
            }
        }
    }
}

fn to_dataframe(mut records: Vec<Value>) -> PolarsResult<DataFrame> {
    // Some services send the names as the first list: [["name", "year"], ["Ana", 2024]].
    let names: Option<Vec<String>> = match records.first() {
        Some(Value::Array(first)) => first
            .iter()
            .map(|v| v.as_str().map(str::to_owned))
            .collect(),
        _ => None,
    };
    if names.is_some() {
        records.remove(0);
    }
    let height = records.len();
    let mut columns = Columns::default();
    for (row, record) in records.into_iter().enumerate() {
        match record {
            Value::Object(record) => columns.add("", record, row),
            Value::Array(cells) => {
                for (index, cell) in cells.into_iter().enumerate() {
                    let name = names.as_ref().and_then(|names| names.get(index).cloned());
                    let name = name.unwrap_or_else(|| format!("column_{}", index + 1));
                    columns.set(name, row, cell);
                }
            }
            value => columns.set("value".to_owned(), row, value),
        }
    }
    let series = columns
        .names
        .into_iter()
        .zip(columns.cells)
        .map(|(name, mut cells)| {
            cells.resize(height, Value::Null);
            to_column(&name, cells)
        })
        .collect();
    // Many services send their numbers and dates as text.
    read_types(&clean_names(DataFrame::new(height, series)?)?, false)
}

fn to_column(name: &str, cells: Vec<Value>) -> Column {
    let all = |test: fn(&Value) -> bool| cells.iter().all(|c| c.is_null() || test(c));
    if all(Value::is_boolean) && !all(|_| false) {
        let values: Vec<Option<bool>> = cells.iter().map(Value::as_bool).collect();
        return Column::new(name.into(), values);
    }
    if all(Value::is_i64) && !all(|_| false) {
        let values: Vec<Option<i64>> = cells.iter().map(Value::as_i64).collect();
        return Column::new(name.into(), values);
    }
    if all(Value::is_number) && !all(|_| false) {
        let values: Vec<Option<f64>> = cells.iter().map(Value::as_f64).collect();
        return Column::new(name.into(), values);
    }
    let values: Vec<Option<String>> = cells
        .into_iter()
        .map(|cell| match cell {
            Value::Null => None,
            Value::String(text) => (!text.is_empty()).then_some(text),
            other => Some(other.to_string()),
        })
        .collect();
    Column::new(name.into(), values)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn table(text: &str) -> DataFrame {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("data.json");
        std::fs::write(&path, text).unwrap();
        let names = list_names(&path).unwrap();
        read_list(&path, &names[0], None).unwrap()
    }

    fn shape(df: &DataFrame) -> (usize, Vec<String>) {
        let names = df.columns().iter();
        (
            df.height(),
            names
                .map(|c| format!("{} {}", c.name(), c.dtype()))
                .collect(),
        )
    }

    #[test]
    fn records_give_a_column_for_each_value() {
        let df = table(
            r#"[
              {"id": 1, "code": "05001", "sold": "2024-01-03", "price": 2, "city": {"name": "Medellín", "geo": {"lat": 6.2}}},
              {"id": 2, "code": "11001", "sold": "2024-01-04", "price": 2.5, "tags": ["a", "b"], "ok": true}
            ]"#,
        );
        assert_eq!(
            shape(&df),
            (
                2,
                [
                    "id i64",
                    "code str",
                    "sold date",
                    "price f64",
                    "city.name str",
                    "city.geo.lat f64",
                    "tags str",
                    "ok bool"
                ]
                .map(str::to_owned)
                .to_vec()
            )
        );
        let text = |name: &str, row: usize| df.column(name).unwrap().get(row).unwrap().to_string();
        assert_eq!(text("code", 0), "\"05001\"");
        assert_eq!(
            df.column("tags").unwrap().str().unwrap().get(1),
            Some(r#"["a","b"]"#)
        );
        assert_eq!(df.column("tags").unwrap().null_count(), 1);
        assert_eq!(df.column("city.name").unwrap().null_count(), 1);
    }

    #[test]
    fn other_forms_give_the_same_table() {
        let expected = (2, vec!["a i64".to_owned(), "b str".to_owned()]);
        for text in [
            "{\"a\": 1, \"b\": \"x\"}\n{\"a\": 2, \"b\": \"y\"}\n",
            r#"{"a": [1, 2], "b": ["x", "y"]}"#,
            r#"{"a": {"0": 1, "1": 2}, "b": {"0": "x", "1": "y"}}"#,
            r#"[["a", "b"], [1, "x"], [2, "y"]]"#,
            r#"[{"page": 1, "total": 2}, [{"a": 1, "b": "x"}, {"a": 2, "b": "y"}]]"#,
            r#"{"status": "ok", "answer": {"items": [{"a": 1, "b": "x"}, {"a": 2, "b": "y"}]}}"#,
        ] {
            assert_eq!(shape(&table(text)), expected, "{text}");
        }
        let by_key = table(r#"{"CO": {"a": 1}, "MX": {"a": 2}}"#);
        assert_eq!(
            shape(&by_key),
            (2, vec!["key str".to_owned(), "a i64".to_owned()])
        );
        let one = table(r#"{"name": "Ana", "year": 2024}"#);
        assert_eq!(
            shape(&one),
            (1, vec!["name str".to_owned(), "year i64".to_owned()])
        );
    }

    #[test]
    fn the_user_can_select_a_list_of_the_document() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("shop.json");
        std::fs::write(
            &path,
            r#"{"stores": [{"id": 1}], "sales": {"rows": [{"id": 1}, {"id": 2}]}, "notes": ["x"]}"#,
        )
        .unwrap();
        assert_eq!(list_names(&path).unwrap(), ["sales.rows", "stores"]);
        assert_eq!(read_list(&path, "stores", None).unwrap().height(), 1);
        assert_eq!(read_list(&path, "sales.rows", Some(1)).unwrap().height(), 1);
        assert!(read_list(&path, "other", None).is_err());

        std::fs::write(&path, r#"[{"id": 1}, {"id": "#).unwrap();
        let error = list_names(&path).unwrap_err();
        assert_eq!(error.message(), "The file could not be read as JSON.");
    }
}
