//! Reads one table or view of a SQLite database into a Polars DataFrame (spec 11.19).
//!
//! The database opens read-only. SQLite gives a type to each value, not to each column.
//! A column with integers and reals becomes `Float64`. A column with other mixes becomes text.

use std::path::Path;

use datara_domain::error::{DomainError, ErrorCode};
use polars::prelude::*;
use sqlx::sqlite::{SqliteConnectOptions, SqliteConnection, SqliteRow};
use sqlx::{AssertSqlSafe, ConnectOptions, Connection, Row, TypeInfo, ValueRef};

use crate::polars::{open_error, run_blocking};

/// Returns the tables and views of a database in name order, without the internal tables.
pub(crate) async fn table_names(path: &Path) -> Result<Vec<String>, DomainError> {
    let mut db = open(path).await?;
    let names = tables(&mut db).await.map_err(|e| read_error(path, &e))?;
    let _ = db.close().await;
    Ok(names)
}

/// Reads a table or a view. `n_rows` limits the rows.
pub(crate) async fn read_table(
    path: &Path,
    table: &str,
    n_rows: Option<usize>,
) -> Result<DataFrame, DomainError> {
    let mut db = open(path).await?;
    let names = tables(&mut db).await.map_err(|e| read_error(path, &e))?;
    if !names.iter().any(|name| name == table) {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            format!("The database has no table {table}."),
        ));
    }
    // An empty table gives no rows, so the names come from the schema.
    let columns: Vec<String> =
        sqlx::query_scalar("SELECT name FROM pragma_table_info(?) ORDER BY cid")
            .bind(table)
            .fetch_all(&mut db)
            .await
            .map_err(|e| read_error(path, &e))?;
    // A table name cannot be a parameter. The name is in the schema, and its quotes are doubled.
    let sql = format!("SELECT * FROM \"{}\" LIMIT ?", table.replace('"', "\"\""));
    let limit = n_rows.map_or(-1, |n| i64::try_from(n).unwrap_or(i64::MAX));
    let rows = sqlx::query(AssertSqlSafe(sql))
        .bind(limit)
        .fetch_all(&mut db)
        .await
        .map_err(|e| read_error(path, &e))?;
    let _ = db.close().await;
    run_blocking(move || {
        to_dataframe(&columns, &rows).map_err(|e| {
            DomainError::new(ErrorCode::ImportFailed, "The table could not be read.").with_detail(e)
        })
    })
    .await
}

async fn open(path: &Path) -> Result<SqliteConnection, DomainError> {
    std::fs::File::open(path).map_err(|e| open_error(path, &e))?;
    SqliteConnectOptions::new()
        .filename(path)
        .read_only(true)
        .connect()
        .await
        .map_err(|e| read_error(path, &e))
}

async fn tables(db: &mut SqliteConnection) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT name FROM sqlite_schema WHERE type IN ('table', 'view') \
         AND substr(name, 1, 7) <> 'sqlite_' ORDER BY name",
    )
    .fetch_all(db)
    .await
}

fn read_error(path: &Path, err: &sqlx::Error) -> DomainError {
    DomainError::new(
        ErrorCode::ImportFailed,
        "The file could not be read as a SQLite database.",
    )
    .with_detail(format!("{}: {err}", path.display()))
}

fn to_dataframe(names: &[String], rows: &[SqliteRow]) -> Result<DataFrame, String> {
    let columns = names
        .iter()
        .enumerate()
        .map(|(index, name)| {
            let cells = rows
                .iter()
                .map(|row| cell(row, index))
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            Ok(to_column(name, &cells))
        })
        .collect::<Result<Vec<_>, String>>()?;
    DataFrame::new(rows.len(), columns).map_err(|e| e.to_string())
}

#[derive(Debug, Clone, PartialEq)]
enum Cell {
    Null,
    Int(i64),
    Real(f64),
    Text(String),
}

fn cell(row: &SqliteRow, index: usize) -> Result<Cell, sqlx::Error> {
    let raw = row.try_get_raw(index)?;
    if raw.is_null() {
        return Ok(Cell::Null);
    }
    let kind = raw.type_info().name().to_owned();
    // The declared type of a column can differ from the type of the value, so read without a check.
    Ok(match kind.as_str() {
        "INTEGER" => Cell::Int(row.try_get_unchecked(index)?),
        "REAL" => Cell::Real(row.try_get_unchecked(index)?),
        "BLOB" => {
            let bytes: Vec<u8> = row.try_get_unchecked(index)?;
            Cell::Text(bytes.iter().map(|b| format!("{b:02x}")).collect())
        }
        _ => Cell::Text(row.try_get_unchecked(index)?),
    })
}

fn to_column(name: &str, cells: &[Cell]) -> Column {
    let name = PlSmallStr::from(name);
    let has = |test: fn(&Cell) -> bool| cells.iter().any(test);
    let text = has(|c| matches!(c, Cell::Text(_)));
    let real = has(|c| matches!(c, Cell::Real(_)));
    let int = has(|c| matches!(c, Cell::Int(_)));
    // A column with no values is text, like in a workbook.
    if text || !(real || int) {
        let values: Vec<Option<String>> = cells
            .iter()
            .map(|c| match c {
                Cell::Null => None,
                Cell::Int(i) => Some(i.to_string()),
                Cell::Real(f) => Some(format!("{f:?}")),
                Cell::Text(t) => Some(t.clone()),
            })
            .collect();
        Column::new(name, values)
    } else if real {
        let values: Vec<Option<f64>> = cells
            .iter()
            .map(|c| match c {
                Cell::Int(i) => Some(*i as f64),
                Cell::Real(f) => Some(*f),
                _ => None,
            })
            .collect();
        Column::new(name, values)
    } else {
        let values: Vec<Option<i64>> = cells
            .iter()
            .map(|c| match c {
                Cell::Int(i) => Some(*i),
                _ => None,
            })
            .collect();
        Column::new(name, values)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn reads_tables_and_views_with_their_types() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("shop.db");
        let mut db = SqliteConnectOptions::new()
            .filename(&path)
            .create_if_missing(true)
            .connect()
            .await
            .unwrap();
        for sql in [
            "CREATE TABLE \"my \"\"sales\" (id INTEGER, price NUMERIC, code, day DATE, active BOOLEAN)",
            "INSERT INTO \"my \"\"sales\" VALUES (1, 10, 'a', '2026-01-02', 1), \
             (2, 1.5, 7, NULL, 0), (3, NULL, x'00ff', NULL, NULL)",
            "CREATE TABLE empty (a TEXT, b INTEGER)",
            "CREATE VIEW totals AS SELECT COUNT(*) AS n FROM \"my \"\"sales\"",
        ] {
            sqlx::query(sql).execute(&mut db).await.unwrap();
        }
        db.close().await.unwrap();

        let names = table_names(&path).await.unwrap();
        assert_eq!(names, ["empty", "my \"sales", "totals"]);
        let df = read_table(&path, "my \"sales", None).await.unwrap();
        let types: Vec<_> = df.columns().iter().map(|c| c.dtype().clone()).collect();
        assert_eq!(
            types,
            [
                DataType::Int64,
                DataType::Float64,
                DataType::String,
                DataType::String,
                DataType::Int64
            ]
        );
        let codes = df.column("code").unwrap();
        assert_eq!(codes.get(1).unwrap().get_str(), Some("7"));
        assert_eq!(codes.get(2).unwrap().get_str(), Some("00ff"));
        let first = read_table(&path, "my \"sales", Some(1)).await.unwrap();
        assert_eq!(first.height(), 1);
        let empty = read_table(&path, "empty", None).await.unwrap();
        assert_eq!(empty.shape(), (0, 2));
        let totals = read_table(&path, "totals", None).await.unwrap();
        assert_eq!(totals.height(), 1);

        let err = read_table(&path, "x\" UNION SELECT 1 --", None)
            .await
            .unwrap_err();
        assert_eq!(err.code(), ErrorCode::ValidationFailed);
        let text = dir.path().join("text.db");
        std::fs::write(&text, "not a database ".repeat(20)).unwrap();
        let err = table_names(&text).await.unwrap_err();
        assert_eq!(err.code(), ErrorCode::ImportFailed);
    }
}
