//! Writes a measure in DAX, the language of Power BI.
//!
//! In DAX, a blank is 0 in a sum and in a comparison. In Datara, the result is blank. So the code
//! checks the blanks where the two differ.

use super::model::check_rows;
use super::script::{comparison, number_text};
use super::term::{DatePart, Kind, Math, Result, Statistic, Term, TextFunction};
use crate::formula::BinaryOp;

/// A longer translation is not useful for a reader.
const MAX_CHARS: usize = 8_000;

/// The names that the model uses for the tables and the columns.
pub(super) trait Fields {
    fn column(&self, table: Option<&str>, name: &str) -> Result<String>;
    /// The table of the measure, in quotes.
    fn table(&self) -> String;
    /// The name of a measure of the model. A measure without a place in the model is an error.
    fn measure(&self, name: &str) -> Result<String>;
}

pub(super) fn write(value: &Term, fields: &dyn Fields) -> Result<String> {
    let text = Writer { fields }.value(value)?;
    if text.len() > MAX_CHARS {
        return Err("the translation is too long".to_owned());
    }
    Ok(text)
}

/// A name in square brackets.
pub(super) fn bracket(name: &str) -> String {
    format!("[{}]", name.replace(']', "]]"))
}

struct Writer<'a> {
    fields: &'a dyn Fields,
}

impl Writer<'_> {
    fn value(&self, value: &Term) -> Result<String> {
        Ok(match value {
            Term::Number(n) if *n < 0.0 => format!("({})", number_text(*n)),
            Term::Number(n) => number_text(*n),
            Term::Text(text) if text.contains(char::is_control) => {
                return Err("a text has a line break".to_owned());
            }
            Term::Text(text) => format!("\"{}\"", text.replace('"', "\"\"")),
            Term::Bool(true) => "TRUE()".to_owned(),
            Term::Bool(false) => "FALSE()".to_owned(),
            Term::Date(date) => moment(date)?,
            Term::Datetime(at) => {
                let (date, time) = at.split_once('T').unwrap_or((at, "00:00:00"));
                let parts: Vec<&str> = time.split(':').collect();
                let (hour, minute, second) = match parts.as_slice() {
                    [h, m, s] if !s.contains('.') => (*h, *m, *s),
                    [h, m] => (*h, *m, "0"),
                    _ => return Err("a time has parts of a second".to_owned()),
                };
                format!("({} + TIME({hour}, {minute}, {second}))", moment(date)?)
            }
            Term::Blank => "BLANK()".to_owned(),
            Term::Column { name, table, .. } => {
                let column = self.fields.column(table.as_deref(), name)?;
                if table.is_some() {
                    format!("RELATED({column})")
                } else {
                    column
                }
            }
            Term::Measure(name, inside) => {
                // The other measure must have a translation too.
                self.value(inside)?;
                self.fields.measure(name)?
            }
            Term::Arithmetic(BinaryOp::Multiply, a, b) => {
                format!("({} * {})", self.value(a)?, self.value(b)?)
            }
            Term::Arithmetic(BinaryOp::Power, a, b) => match **b {
                Term::Number(n) if n >= 1.0 && n.fract() == 0.0 => {
                    let code = format!("POWER({}, {})", self.value(a)?, number_text(n));
                    self.guard(value, code)?
                }
                _ => {
                    return Err(
                        "a power without a whole exponent can be an error in DAX".to_owned()
                    );
                }
            },
            Term::Arithmetic(op, a, b) => {
                let sign = if *op == BinaryOp::Add { "+" } else { "-" };
                let code = format!("({} {sign} {})", self.value(a)?, self.value(b)?);
                self.guard(value, code)?
            }
            Term::Divide(a, b) => format!("DIVIDE({}, {})", self.value(a)?, self.value(b)?),
            Term::Negative(inside) => format!("(-1 * {})", self.value(inside)?),
            Term::Compare(..) | Term::IsBlank(_) | Term::And(..) | Term::Or(..) | Term::Not(_) => {
                if value.nullable() {
                    return Err("a true or false result can be blank".to_owned());
                }
                self.truth(value, true)?
            }
            Term::If(condition, yes, no) => format!(
                "IF({}, {}, {})",
                self.truth(condition, true)?,
                self.value(yes)?,
                self.value(no)?
            ),
            Term::Coalesce(values) => {
                let mut codes = Vec::new();
                for value in values {
                    let code = self.value(value)?;
                    if value.nullable() {
                        codes.push(code);
                        continue;
                    }
                    // The sum of no values is 0 in Datara and blank in DAX.
                    codes.push(if value.kind().is_some_and(Kind::is_number) {
                        format!("{code} + 0")
                    } else {
                        code
                    });
                    break;
                }
                if codes.len() == 1 {
                    format!("({})", codes[0])
                } else {
                    format!("COALESCE({})", codes.join(", "))
                }
            }
            Term::Join(values) => {
                let values: Vec<String> = values
                    .iter()
                    .map(|v| self.value(v))
                    .collect::<Result<_>>()?;
                format!("({})", values.join(" & "))
            }
            Term::Math(function, inside) => {
                let x = self.value(inside)?;
                let code = match function {
                    Math::Abs => format!("ABS({x})"),
                    Math::Round(digits) => format!("ROUND({x}, {digits})"),
                    Math::RoundUp(digits) => format!("ROUNDUP({x}, {digits})"),
                    Math::RoundDown(digits) => format!("ROUNDDOWN({x}, {digits})"),
                    Math::Floor => format!("INT({x})"),
                    Math::Sign => format!("SIGN({x})"),
                    Math::Exp => format!("EXP({x})"),
                    Math::Sqrt | Math::Ln | Math::Log10 => {
                        return Err(
                            "a root or a logarithm of a negative number is an error in DAX"
                                .to_owned(),
                        );
                    }
                };
                self.guard(value, code)?
            }
            Term::TextFunction(function, inside) => {
                let x = self.value(inside)?;
                match function {
                    TextFunction::Upper => format!("UPPER({x})"),
                    TextFunction::Lower => format!("LOWER({x})"),
                    TextFunction::Length => format!("LEN({x})"),
                    TextFunction::Left(count) => format!("LEFT({x}, {count})"),
                    TextFunction::Right(count) => format!("RIGHT({x}, {count})"),
                    TextFunction::Trim => {
                        return Err("TRIM removes other spaces in DAX".to_owned());
                    }
                }
            }
            Term::DatePart(part, inside) => {
                let part = match part {
                    DatePart::Year => "YEAR",
                    DatePart::Quarter => "QUARTER",
                    DatePart::Month => "MONTH",
                    DatePart::Day => "DAY",
                };
                self.guard(value, format!("{part}({})", self.value(inside)?))?
            }
            Term::Aggregate {
                function,
                value,
                rows,
            } => self.aggregate(*function, value, rows.as_deref())?,
            Term::Rows(rows) => format!("COUNTROWS({})", self.rows(rows.as_deref())?),
        })
    }

    /// The rows of the table where a condition is true.
    fn rows(&self, condition: Option<&Term>) -> Result<String> {
        let table = self.fields.table();
        match condition {
            None => Ok(table),
            Some(condition) => Ok(format!(
                "FILTER({table}, {})",
                self.truth(condition, true)?
            )),
        }
    }

    fn aggregate(&self, function: Statistic, value: &Term, rows: Option<&Term>) -> Result<String> {
        check_rows(value)?;
        let x = self.value(value)?;
        let order = matches!(function, Statistic::Min | Statistic::Max);
        if order && !value.kind().is_some_and(|k| k.is_number() || k.is_time()) {
            return Err("the order of texts is different in Power BI".to_owned());
        }
        let plain = rows.is_none() && matches!(value, Term::Column { .. });
        let name = match function {
            Statistic::Sum => "SUM",
            Statistic::Mean => "AVERAGE",
            Statistic::Min => "MIN",
            Statistic::Max => "MAX",
            Statistic::Median => "MEDIAN",
            Statistic::Count => "COUNTA",
            Statistic::StdSample => "STDEV.S",
            Statistic::StdPopulation => "STDEV.P",
            Statistic::VarSample => "VAR.S",
            Statistic::VarPopulation => "VAR.P",
            Statistic::Distinct => {
                if !matches!(value, Term::Column { .. }) {
                    return Err("DISTINCTCOUNT reads only a column in DAX".to_owned());
                }
                let count = format!("DISTINCTCOUNTNOBLANK({x})");
                return Ok(match rows {
                    None => count,
                    rows => format!("CALCULATE({count}, {})", self.rows(rows)?),
                });
            }
        };
        // DAX gives an error for the deviation of too few values.
        let least = match function {
            Statistic::StdSample | Statistic::VarSample => Some(1),
            Statistic::StdPopulation | Statistic::VarPopulation => Some(0),
            _ => None,
        };
        let (count, code) = if plain {
            (format!("COUNTA({x})"), format!("{name}({x})"))
        } else {
            let mut rows = self.rows(rows)?;
            let count = format!("COUNTAX({rows}, {x})");
            // These functions must not read the rows with a blank result.
            if least.is_some() || function == Statistic::Median {
                let blanks = self.blanks(value)?;
                if !blanks.is_empty() {
                    rows = format!("FILTER({rows}, NOT ({}))", blanks.join(" || "));
                }
            }
            let each = match name.split_once('.') {
                Some((name, kind)) => format!("{name}X.{kind}"),
                None => format!("{name}X"),
            };
            (count, format!("{each}({rows}, {x})"))
        };
        Ok(match least {
            Some(least) => format!("IF({count} > {least}, {code})"),
            None => code,
        })
    }

    /// Makes the value blank where Datara makes it blank.
    fn guard(&self, value: &Term, code: String) -> Result<String> {
        let blanks = self.blanks(value)?;
        Ok(if blanks.is_empty() {
            code
        } else {
            format!("IF({}, BLANK(), {code})", blanks.join(" || "))
        })
    }

    /// The conditions that make a value blank. One of them is enough.
    fn blanks(&self, value: &Term) -> Result<Vec<String>> {
        if !value.nullable() {
            return Ok(vec![]);
        }
        let mut found = match value {
            Term::Arithmetic(_, a, b) | Term::Compare(_, a, b) => {
                let mut found = self.blanks(a)?;
                found.extend(self.blanks(b)?);
                found
            }
            Term::Divide(a, b) => {
                let mut found = self.blanks(a)?;
                found.extend(self.blanks(b)?);
                if !matches!(**b, Term::Number(n) if n != 0.0) {
                    found.push(format!("{} = 0", self.value(b)?));
                }
                found
            }
            Term::Negative(inside) | Term::Math(_, inside) | Term::DatePart(_, inside) => {
                self.blanks(inside)?
            }
            value => vec![format!("ISBLANK({})", self.value(value)?)],
        };
        let mut known = std::collections::HashSet::new();
        found.retain(|condition| known.insert(condition.clone()));
        Ok(found)
    }

    /// A condition that is true when `value` is true, or when it is false. A blank is neither.
    fn truth(&self, value: &Term, wanted: bool) -> Result<String> {
        Ok(match value {
            Term::Bool(value) => if *value == wanted {
                "TRUE()"
            } else {
                "FALSE()"
            }
            .to_owned(),
            Term::Not(inside) => self.truth(inside, !wanted)?,
            Term::And(a, b) | Term::Or(a, b) => {
                let sign = if matches!(value, Term::And(..)) == wanted {
                    "&&"
                } else {
                    "||"
                };
                format!(
                    "({} {sign} {})",
                    self.truth(a, wanted)?,
                    self.truth(b, wanted)?
                )
            }
            Term::IsBlank(inside) => {
                let blanks = self.blanks(inside)?;
                match (blanks.is_empty(), wanted) {
                    (true, true) => "FALSE()".to_owned(),
                    (true, false) => "TRUE()".to_owned(),
                    (false, true) => format!("({})", blanks.join(" || ")),
                    (false, false) => format!("NOT ({})", blanks.join(" || ")),
                }
            }
            Term::Compare(op, a, b) => {
                let equal = matches!(op, BinaryOp::Equal | BinaryOp::NotEqual);
                if a.kind() == Some(Kind::Text) && !equal {
                    return Err("the order of texts is different in Power BI".to_owned());
                }
                let op = if wanted { *op } else { opposite(*op) };
                let code = format!("{} {} {}", self.value(a)?, comparison(op), self.value(b)?);
                let blanks = self.blanks(value)?;
                if blanks.is_empty() {
                    format!("({code})")
                } else {
                    format!("(NOT ({}) && {code})", blanks.join(" || "))
                }
            }
            Term::If(condition, yes, no) => format!(
                "IF({}, {}, {})",
                self.truth(condition, true)?,
                self.truth(yes, wanted)?,
                self.truth(no, wanted)?
            ),
            Term::Column { .. } => {
                let x = self.value(value)?;
                if wanted {
                    format!("({x} = TRUE())")
                } else {
                    format!("(NOT ISBLANK({x}) && {x} = FALSE())")
                }
            }
            Term::Blank => "FALSE()".to_owned(),
            _ => return Err("a condition has no exact equivalent in DAX".to_owned()),
        })
    }
}

fn opposite(op: BinaryOp) -> BinaryOp {
    match op {
        BinaryOp::NotEqual => BinaryOp::Equal,
        BinaryOp::Less => BinaryOp::GreaterOrEqual,
        BinaryOp::LessOrEqual => BinaryOp::Greater,
        BinaryOp::Greater => BinaryOp::LessOrEqual,
        BinaryOp::GreaterOrEqual => BinaryOp::Less,
        _ => BinaryOp::NotEqual,
    }
}

fn moment(date: &str) -> Result<String> {
    let parts: Vec<u32> = date.split('-').filter_map(|p| p.parse().ok()).collect();
    match parts.as_slice() {
        [year, month, day] if *year >= 1900 => Ok(format!("DATE({year}, {month}, {day})")),
        _ => Err("a date is before 1900".to_owned()),
    }
}
