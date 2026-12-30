//! Writes tables to a new SQLite file.

use std::path::Path;

use datara_domain::handoff::unique_names;
use polars::prelude::DataFrame;
use sqlx::sqlite::{SqliteConnectOptions, SqliteConnection, SqliteJournalMode};
use sqlx::{AssertSqlSafe, ConnectOptions, Connection, Executor};
use tokio::runtime::Handle;

use super::cells::{Cell, Cells, Kind};

type Result<T> = std::result::Result<T, String>;

/// The maximum number of columns in a table of SQLite.
const MAX_COLUMNS: usize = 2_000;

/// A new SQLite file. Use it on a blocking thread of Tokio.
pub(super) struct Database {
    connection: SqliteConnection,
    runtime: Handle,
}

impl Database {
    pub fn create(path: &Path) -> Result<Self> {
        let runtime = Handle::current();
        let options = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true)
            // The file is new, and a failure removes it. So it needs no journal.
            .journal_mode(SqliteJournalMode::Off);
        let connection = runtime.block_on(options.connect()).map_err(text)?;
        Ok(Self {
            connection,
            runtime,
        })
    }

    /// Adds a table with its rows. A name that differs from another one only in case gets a number.
    pub fn add_table(&mut self, name: &str, df: &DataFrame) -> Result<()> {
        if df.width() > MAX_COLUMNS {
            return Err(format!(
                "A SQLite table holds a maximum of {MAX_COLUMNS} columns. The table {name} has {}.",
                df.width()
            ));
        }
        let cells = Cells::of(df).map_err(text)?;
        let names = unique_names(cells.iter().map(|c| c.name.as_str()));
        let columns: Vec<String> = names
            .iter()
            .zip(&cells)
            .map(|(name, cells)| {
                let kind = match cells.kind() {
                    Kind::Int => "INTEGER",
                    Kind::Float => "REAL",
                    Kind::Bool => "BOOLEAN",
                    Kind::Text => "TEXT",
                    Kind::Date => "DATE",
                    Kind::Datetime => "DATETIME",
                };
                format!("{} {kind}", quoted(name))
            })
            .collect();
        let create = format!("CREATE TABLE {} ({})", quoted(name), columns.join(", "));
        let marks = vec!["?"; cells.len()].join(", ");
        let insert = format!("INSERT INTO {} VALUES ({marks})", quoted(name));
        let connection = &mut self.connection;
        self.runtime
            .block_on(async {
                let mut transaction = connection.begin().await?;
                transaction.execute(AssertSqlSafe(create)).await?;
                for row in 0..df.height() {
                    let mut query = sqlx::query(AssertSqlSafe(insert.as_str()));
                    for column in &cells {
                        query = match column.get(row) {
                            Cell::Null => query.bind(None::<i64>),
                            Cell::Int(value) => query.bind(value),
                            Cell::Float(value) => query.bind(value),
                            Cell::Bool(value) => query.bind(value),
                            Cell::Text(value) => query.bind(value.to_owned()),
                            Cell::Date(value) => query.bind(value.to_string()),
                            // The date functions of SQLite read a space and not a `T`.
                            Cell::Datetime(value) => {
                                query.bind(value.to_string().replacen('T', " ", 1))
                            }
                        };
                    }
                    query.execute(&mut *transaction).await?;
                }
                transaction.commit().await
            })
            .map_err(text)
    }

    /// Adds an index, so that a join on the column is fast.
    pub fn add_index(&mut self, table: &str, column: &str, unique: bool) -> Result<()> {
        let kind = if unique { "UNIQUE INDEX" } else { "INDEX" };
        let name = quoted(&format!("{table}.{column}"));
        let sql = format!(
            "CREATE {kind} IF NOT EXISTS {name} ON {} ({})",
            quoted(table),
            quoted(column)
        );
        self.runtime
            .block_on(self.connection.execute(AssertSqlSafe(sql)))
            .map(|_| ())
            .map_err(text)
    }

    pub fn close(self) -> Result<()> {
        self.runtime.block_on(self.connection.close()).map_err(text)
    }
}

fn quoted(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

#[expect(clippy::needless_pass_by_value, reason = "it goes to map_err")]
fn text(error: impl std::fmt::Display) -> String {
    error.to_string()
}
