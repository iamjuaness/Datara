//! The typed values of a column, for the file formats that have no writer in Polars.

use jiff::civil::{Date, DateTime, date};
use jiff::{SignedDuration, Span};
use polars::prelude::*;

/// One value of a table.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) enum Cell<'a> {
    Null,
    Int(i64),
    Float(f64),
    Bool(bool),
    Text(&'a str),
    Date(Date),
    Datetime(DateTime),
}

/// The type that all the values of a column have, except the nulls.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Kind {
    Int,
    Float,
    Bool,
    Text,
    Date,
    Datetime,
}

enum Values {
    Int(Int64Chunked),
    Float(Float64Chunked),
    Bool(BooleanChunked),
    Text(StringChunked),
    Date(Int64Chunked),
    Datetime(Int64Chunked),
}

/// One column with a fast access to each row.
pub(super) struct Cells {
    pub name: String,
    values: Values,
}

impl Cells {
    /// Reads all the columns of a table. A type without a [`Kind`] becomes text.
    pub fn of(df: &DataFrame) -> PolarsResult<Vec<Self>> {
        df.columns()
            .iter()
            .map(|column| {
                let series = column.as_materialized_series().rechunk();
                let int =
                    |series: &Series| Ok(series.strict_cast(&DataType::Int64)?.i64()?.clone());
                let values =
                    match series.dtype() {
                        DataType::Boolean => Values::Bool(series.bool()?.clone()),
                        DataType::Float32 | DataType::Float64 => {
                            Values::Float(series.strict_cast(&DataType::Float64)?.f64()?.clone())
                        }
                        DataType::Date => Values::Date(int(&series)?),
                        DataType::Datetime(_, None) => Values::Datetime(int(&series
                            .strict_cast(&DataType::Datetime(TimeUnit::Microseconds, None))?)?),
                        // A number that is too large for 64 bits stays complete as text.
                        dtype if dtype.is_integer() => match int(&series) {
                            PolarsResult::Ok(values) => Values::Int(values),
                            Err(_) => {
                                Values::Text(series.strict_cast(&DataType::String)?.str()?.clone())
                            }
                        },
                        _ => Values::Text(series.strict_cast(&DataType::String)?.str()?.clone()),
                    };
                Ok(Self {
                    name: column.name().to_string(),
                    values,
                })
            })
            .collect()
    }

    pub fn kind(&self) -> Kind {
        match self.values {
            Values::Int(_) => Kind::Int,
            Values::Float(_) => Kind::Float,
            Values::Bool(_) => Kind::Bool,
            Values::Text(_) => Kind::Text,
            Values::Date(_) => Kind::Date,
            Values::Datetime(_) => Kind::Datetime,
        }
    }

    /// The value of a row. A date outside the years -9999 to 9999 is null.
    pub fn get(&self, row: usize) -> Cell<'_> {
        let epoch = date(1970, 1, 1);
        let found = match &self.values {
            Values::Int(values) => values.get(row).map(Cell::Int),
            Values::Float(values) => values.get(row).map(Cell::Float),
            Values::Bool(values) => values.get(row).map(Cell::Bool),
            Values::Text(values) => values.get(row).map(Cell::Text),
            Values::Date(values) => values
                .get(row)
                .and_then(|days| epoch.checked_add(Span::new().try_days(days).ok()?).ok())
                .map(Cell::Date),
            Values::Datetime(values) => values
                .get(row)
                .and_then(|micros| {
                    let after = SignedDuration::from_micros(micros);
                    epoch.at(0, 0, 0, 0).checked_add(after).ok()
                })
                .map(Cell::Datetime),
        };
        found.unwrap_or(Cell::Null)
    }
}
