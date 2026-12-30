//! The meaning of a formula, for the writers of other languages.
//!
//! A formula has many names for one thing, for example `SWITCH`, `IFS` and `IF`. A [`Term`] has a few
//! parts with one exact meaning, the meaning that the engine gives them. So a new writer has to
//! handle each part, and a part that it cannot write is an error with a reason, never a guess.
//!
//! A null is a blank cell. An operation with a null is null. A condition that is null is not true.

use crate::formula::{self, BinaryOp, Expr};

/// The reason why something has no translation, as a sentence part without a point.
pub type Reason = String;
pub type Result<T> = std::result::Result<T, Reason>;

/// The types that the writers know.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Int,
    Float,
    Text,
    Bool,
    Date,
    Datetime,
}

impl Kind {
    /// Reads the type name of a stored column.
    #[must_use]
    pub fn of(data_type: &str) -> Option<Self> {
        Some(match data_type {
            "String" => Self::Text,
            "Boolean" => Self::Bool,
            "Date" => Self::Date,
            "Datetime" => Self::Datetime,
            "Float32" | "Float64" => Self::Float,
            "Int8" | "Int16" | "Int32" | "Int64" | "UInt8" | "UInt16" | "UInt32" | "UInt64" => {
                Self::Int
            }
            _ => return None,
        })
    }

    #[must_use]
    pub const fn is_number(self) -> bool {
        matches!(self, Self::Int | Self::Float)
    }

    #[must_use]
    pub const fn is_time(self) -> bool {
        matches!(self, Self::Date | Self::Datetime)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Statistic {
    Sum,
    Mean,
    Min,
    Max,
    Median,
    /// The number of values that are not null.
    Count,
    /// The number of different values that are not null.
    Distinct,
    StdSample,
    StdPopulation,
    VarSample,
    VarPopulation,
}

/// A function of one number.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Math {
    Abs,
    /// Half goes away from zero. The number of digits can be negative.
    Round(i32),
    /// Away from zero.
    RoundUp(i32),
    /// To zero.
    RoundDown(i32),
    /// The whole number below.
    Floor,
    Sqrt,
    Exp,
    Ln,
    Log10,
    /// -1, 0 or 1.
    Sign,
}

/// A function of one text. A null is an empty text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextFunction {
    Upper,
    Lower,
    /// Also makes one space from the spaces between two words.
    Trim,
    Length,
    /// The first characters.
    Left(u32),
    /// The last characters.
    Right(u32),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DatePart {
    Year,
    Quarter,
    Month,
    Day,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Term {
    Number(f64),
    Text(String),
    Bool(bool),
    /// A date as `2026-12-31`.
    Date(String),
    /// A date and time as `2026-12-31T10:00:00`.
    Datetime(String),
    Blank,
    Column {
        name: String,
        /// The other table of the column. `None` is the table of the formula.
        table: Option<String>,
        kind: Kind,
    },
    /// Another measure, with its own meaning.
    Measure(String, Box<Self>),
    /// `+`, `-`, `*` and `^` with numbers.
    Arithmetic(BinaryOp, Box<Self>, Box<Self>),
    /// A division by zero is null.
    Divide(Box<Self>, Box<Self>),
    Negative(Box<Self>),
    /// Two values of the same type, or two numbers.
    Compare(BinaryOp, Box<Self>, Box<Self>),
    IsBlank(Box<Self>),
    And(Box<Self>, Box<Self>),
    Or(Box<Self>, Box<Self>),
    Not(Box<Self>),
    If(Box<Self>, Box<Self>, Box<Self>),
    /// The first value that is not null.
    Coalesce(Vec<Self>),
    /// Texts one after the other. A null is an empty text.
    Join(Vec<Self>),
    Math(Math, Box<Self>),
    TextFunction(TextFunction, Box<Self>),
    DatePart(DatePart, Box<Self>),
    /// One value for many rows. `rows` keeps the rows where the condition is true.
    Aggregate {
        function: Statistic,
        value: Box<Self>,
        rows: Option<Box<Self>>,
    },
    /// The number of rows.
    Rows(Option<Box<Self>>),
}

impl Term {
    /// The type of the value. `None` is a value that is always null.
    #[must_use]
    pub fn kind(&self) -> Option<Kind> {
        Some(match self {
            Self::Blank => return None,
            Self::Number(n) if n.fract() == 0.0 && n.abs() < 9e15 => Kind::Int,
            Self::Number(_) | Self::Divide(..) => Kind::Float,
            Self::Text(_) | Self::Join(_) => Kind::Text,
            Self::Bool(_)
            | Self::Compare(..)
            | Self::IsBlank(_)
            | Self::And(..)
            | Self::Or(..)
            | Self::Not(_) => Kind::Bool,
            Self::Date(_) => Kind::Date,
            Self::Datetime(_) => Kind::Datetime,
            Self::Column { kind, .. } => *kind,
            Self::Measure(_, value) | Self::Negative(value) => return value.kind(),
            Self::Arithmetic(BinaryOp::Power, ..) => Kind::Float,
            Self::Arithmetic(_, a, b) => return join_kinds(a.kind(), b.kind()),
            Self::If(_, a, b) => return join_kinds(a.kind(), b.kind()),
            Self::Coalesce(values) => {
                return values.iter().map(Self::kind).fold(None, join_kinds);
            }
            Self::Math(Math::Floor | Math::Sign, _) => Kind::Int,
            Self::Math(Math::Abs, value) => return value.kind(),
            Self::Math(..) => Kind::Float,
            Self::TextFunction(TextFunction::Length, _) => Kind::Int,
            Self::TextFunction(..) => Kind::Text,
            Self::DatePart(..) | Self::Rows(_) => Kind::Int,
            Self::Aggregate {
                function, value, ..
            } => match function {
                Statistic::Count | Statistic::Distinct => Kind::Int,
                Statistic::Sum | Statistic::Min | Statistic::Max => return value.kind(),
                _ => Kind::Float,
            },
        })
    }

    /// Tells if the value can be null.
    #[must_use]
    pub fn nullable(&self) -> bool {
        match self {
            Self::Number(_)
            | Self::Text(_)
            | Self::Bool(_)
            | Self::Date(_)
            | Self::Datetime(_)
            | Self::IsBlank(_)
            | Self::Join(_)
            | Self::TextFunction(..)
            | Self::Rows(_) => false,
            Self::Blank | Self::Column { .. } | Self::Divide(..) => true,
            Self::Measure(_, value)
            | Self::Negative(value)
            | Self::Not(value)
            | Self::Math(_, value)
            | Self::DatePart(_, value) => value.nullable(),
            Self::Arithmetic(_, a, b)
            | Self::Compare(_, a, b)
            | Self::And(a, b)
            | Self::Or(a, b)
            | Self::If(_, a, b) => a.nullable() || b.nullable(),
            Self::Coalesce(values) => values.iter().all(Self::nullable),
            Self::Aggregate { function, .. } => !matches!(
                function,
                Statistic::Sum | Statistic::Count | Statistic::Distinct
            ),
        }
    }

    /// Tells if the value reads a column.
    #[must_use]
    pub fn has_column(&self) -> bool {
        match self {
            Self::Column { .. } => true,
            Self::Number(_)
            | Self::Text(_)
            | Self::Bool(_)
            | Self::Date(_)
            | Self::Datetime(_)
            | Self::Blank
            | Self::Rows(None) => false,
            Self::Measure(_, value)
            | Self::Negative(value)
            | Self::Not(value)
            | Self::IsBlank(value)
            | Self::Math(_, value)
            | Self::TextFunction(_, value)
            | Self::DatePart(_, value)
            | Self::Rows(Some(value))
            | Self::Aggregate { value, .. } => value.has_column(),
            Self::Arithmetic(_, a, b)
            | Self::Divide(a, b)
            | Self::Compare(_, a, b)
            | Self::And(a, b)
            | Self::Or(a, b) => a.has_column() || b.has_column(),
            Self::If(a, b, c) => a.has_column() || b.has_column() || c.has_column(),
            Self::Coalesce(values) | Self::Join(values) => values.iter().any(Self::has_column),
        }
    }
}

fn join_kinds(a: Option<Kind>, b: Option<Kind>) -> Option<Kind> {
    match (a, b) {
        (Some(a), Some(b)) if a != b && a.is_number() && b.is_number() => Some(Kind::Float),
        (Some(a), _) => Some(a),
        (None, b) => b,
    }
}

/// A column that a formula can read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Found {
    pub name: String,
    pub table: Option<String>,
    pub kind: Kind,
}

/// What the names of a formula mean.
pub trait Names {
    /// Finds a column. The first argument is the table that the formula writes.
    fn column(&self, table: Option<&str>, name: &str) -> Result<Option<Found>>;
    /// The formula of a measure.
    fn measure(&self, name: &str) -> Result<Option<(String, String)>>;
    /// Tells if a table name is the table of the formula.
    fn is_own_table(&self, name: &str) -> bool;
}

/// How many measures can refer to each other in a chain, as in the engine.
const MAX_MEASURE_DEPTH: usize = 20;

/// Reads the formula of a calculated column.
pub fn column(text: &str, names: &dyn Names) -> Result<Term> {
    read(text, names, true)
}

/// Reads the formula of a measure.
pub fn measure(text: &str, names: &dyn Names) -> Result<Term> {
    read(text, names, false)
}

fn read(text: &str, names: &dyn Names, row: bool) -> Result<Term> {
    let node = formula::parse(text).map_err(|e| e.message().trim_end_matches('.').to_owned())?;
    let reader = Reader { names, depth: 0 };
    reader.value(&node, &Scope { row, rows: None })
}

/// The rows that an aggregation reads, as in the engine.
#[derive(Clone)]
struct Scope {
    row: bool,
    rows: Option<Term>,
}

impl Scope {
    const ROW: Self = Self {
        row: true,
        rows: None,
    };

    fn and(&self, condition: Term) -> Self {
        Self {
            row: self.row,
            rows: Some(match self.rows.clone() {
                Some(rows) => Term::And(Box::new(rows), Box::new(condition)),
                None => condition,
            }),
        }
    }
}

struct Reader<'a> {
    names: &'a dyn Names,
    depth: usize,
}

fn boxed(term: Term) -> Box<Term> {
    Box::new(term)
}

impl Reader<'_> {
    fn value(&self, node: &Expr, scope: &Scope) -> Result<Term> {
        Ok(match node {
            Expr::Number(n) => Term::Number(*n),
            Expr::Text(text) => Term::Text(text.clone()),
            Expr::Missing => return Err("an argument is empty".to_owned()),
            Expr::Column { table, name } => self.reference(table.as_deref(), name, scope)?,
            Expr::Name(name) => self.reference(None, name, scope)?,
            Expr::Negative(value) => Term::Negative(boxed(self.number(value, scope)?)),
            Expr::Not(value) => Term::Not(boxed(self.condition(value, scope)?)),
            Expr::Variable(value) => {
                let outside = Scope {
                    row: scope.row,
                    rows: None,
                };
                self.value(value, &outside)?
            }
            Expr::In(value, list) => {
                let mut found = None;
                for item in list {
                    let same = self.compare(BinaryOp::Equal, value, item, scope)?;
                    found = Some(match found {
                        Some(found) => Term::Or(boxed(found), boxed(same)),
                        None => same,
                    });
                }
                found.unwrap_or(Term::Bool(false))
            }
            Expr::Binary(op, a, b) => self.binary(*op, a, b, scope)?,
            Expr::Call { name, args } => self.call(name, args, scope)?,
        })
    }

    fn number(&self, node: &Expr, scope: &Scope) -> Result<Term> {
        let value = self.value(node, scope)?;
        match value.kind() {
            Some(kind) if kind.is_number() => Ok(value),
            Some(kind) if kind.is_time() => Err("it calculates with dates".to_owned()),
            _ => Err("it calculates with a value that is not a number".to_owned()),
        }
    }

    fn condition(&self, node: &Expr, scope: &Scope) -> Result<Term> {
        let value = self.value(node, scope)?;
        if value.kind() == Some(Kind::Bool) {
            Ok(value)
        } else {
            Err("a condition is not true or false".to_owned())
        }
    }

    fn reference(&self, table: Option<&str>, name: &str, scope: &Scope) -> Result<Term> {
        if !scope.row
            && let Some((name, formula)) = self.names.measure(name)?
        {
            if self.depth == MAX_MEASURE_DEPTH {
                return Err(format!("the measure [{name}] refers to itself"));
            }
            let node = formula::parse(&formula)
                .map_err(|e| e.message().trim_end_matches('.').to_owned())?;
            let inside = Self {
                names: self.names,
                depth: self.depth + 1,
            };
            let value = inside
                .value(&node, scope)
                .map_err(|reason| format!("the measure [{name}]: {reason}"))?;
            // With a filter, the value is not the value of the measure itself.
            return Ok(if scope.rows.is_none() {
                Term::Measure(name, boxed(value))
            } else {
                value
            });
        }
        let found = self
            .names
            .column(table, name)?
            .ok_or_else(|| format!("the column [{name}] does not exist"))?;
        if !scope.row {
            return Err(format!("it reads the column [{name}] without a function"));
        }
        Ok(Term::Column {
            name: found.name,
            table: found.table,
            kind: found.kind,
        })
    }

    fn binary(&self, op: BinaryOp, a: &Expr, b: &Expr, scope: &Scope) -> Result<Term> {
        Ok(match op {
            BinaryOp::And => Term::And(
                boxed(self.condition(a, scope)?),
                boxed(self.condition(b, scope)?),
            ),
            BinaryOp::Or => Term::Or(
                boxed(self.condition(a, scope)?),
                boxed(self.condition(b, scope)?),
            ),
            BinaryOp::Join => Term::Join(vec![self.text(a, scope)?, self.text(b, scope)?]),
            BinaryOp::Divide => {
                Term::Divide(boxed(self.number(a, scope)?), boxed(self.number(b, scope)?))
            }
            BinaryOp::Add | BinaryOp::Subtract | BinaryOp::Multiply | BinaryOp::Power => {
                Term::Arithmetic(
                    op,
                    boxed(self.number(a, scope)?),
                    boxed(self.number(b, scope)?),
                )
            }
            _ => self.compare(op, a, b, scope)?,
        })
    }

    /// A value that a text can hold in the same way in each tool.
    fn text(&self, node: &Expr, scope: &Scope) -> Result<Term> {
        let value = self.value(node, scope)?;
        match value.kind() {
            Some(Kind::Text | Kind::Int) => Ok(value),
            _ => Err("it changes a decimal number, a date or a blank to text".to_owned()),
        }
    }

    fn compare(&self, op: BinaryOp, a: &Expr, b: &Expr, scope: &Scope) -> Result<Term> {
        let blank = |node: &Expr| matches!(node, Expr::Call { name, .. } if name == "BLANK");
        if blank(a) || blank(b) {
            let cell = self.value(if blank(b) { a } else { b }, scope)?;
            let empty = Term::IsBlank(boxed(cell));
            return match op {
                BinaryOp::Equal => Ok(empty),
                BinaryOp::NotEqual => Ok(Term::Not(boxed(empty))),
                _ => Err("BLANK() works only with = and <>".to_owned()),
            };
        }
        let (mut left, mut right) = (self.value(a, scope)?, self.value(b, scope)?);
        let left_kind = left.kind();
        for (one, other) in [(&mut left, right.kind()), (&mut right, left_kind)] {
            if let (Term::Text(text), Some(kind)) = (&*one, other)
                && kind.is_time()
            {
                *one = moment(text, kind)?;
            }
        }
        match (left.kind(), right.kind()) {
            (Some(x), Some(y)) if x == y || (x.is_number() && y.is_number()) => {
                Ok(Term::Compare(op, boxed(left), boxed(right)))
            }
            _ => Err("it compares two values with different types".to_owned()),
        }
    }

    /// The rows of a table argument: the name of the table or `FILTER`.
    fn table(&self, node: Option<&Expr>, scope: &Scope) -> Result<Scope> {
        match node {
            None => Ok(scope.clone()),
            Some(Expr::Name(name)) if self.names.is_own_table(name) => Ok(scope.clone()),
            Some(Expr::Name(name)) => Err(format!("it reads the rows of another table, {name}")),
            Some(Expr::Call { name, args }) => match (name.as_str(), args.as_slice()) {
                ("FILTER", [table, condition]) => {
                    let scope = self.table(Some(table), scope)?;
                    Ok(scope.and(self.condition(condition, &Scope::ROW)?))
                }
                ("ALL" | "ALLSELECTED" | "REMOVEFILTERS" | "ALLEXCEPT", _) => Err(format!(
                    "{name} reads the rows of other groups, and the filters of the tools are different"
                )),
                _ => Err(format!("the table of {name} has no exact equivalent")),
            },
            Some(_) => Err("a table argument has no exact equivalent".to_owned()),
        }
    }

    fn aggregate(&self, function: Statistic, value: Term, scope: &Scope) -> Result<Term> {
        if scope.row && scope.rows.is_some() {
            return Err("a calculated column uses a value of other rows".to_owned());
        }
        if !value.has_column() {
            return Err("an aggregation reads no column".to_owned());
        }
        let numbers = !matches!(
            function,
            Statistic::Count | Statistic::Distinct | Statistic::Min | Statistic::Max
        );
        if numbers && !value.kind().is_some_and(Kind::is_number) {
            return Err("an aggregation needs numbers".to_owned());
        }
        Ok(Term::Aggregate {
            function,
            value: boxed(value),
            rows: scope.rows.clone().map(boxed),
        })
    }

    #[expect(clippy::too_many_lines, reason = "one block for each function")]
    fn call(&self, name: &str, args: &[Expr], scope: &Scope) -> Result<Term> {
        let unknown = || format!("the function {name} has no exact equivalent");
        let wrong = || format!("{name} has a wrong number of arguments");
        let arg = |index: usize| args.get(index).ok_or_else(wrong);
        let whole = |index: usize, other: f64| match args.get(index) {
            None => Ok(other),
            Some(node) => constant(node)
                .filter(|n| n.fract() == 0.0 && n.abs() <= 1e6)
                .ok_or_else(|| format!("{name} needs a whole number that the formula writes out")),
        };
        let statistic = match name {
            "SUM" | "SUMX" => Some(Statistic::Sum),
            "AVERAGE" | "AVERAGEX" => Some(Statistic::Mean),
            "MEDIAN" | "MEDIANX" => Some(Statistic::Median),
            "MINX" => Some(Statistic::Min),
            "MAXX" => Some(Statistic::Max),
            "MIN" if args.len() == 1 => Some(Statistic::Min),
            "MAX" if args.len() == 1 => Some(Statistic::Max),
            "COUNT" | "COUNTA" | "COUNTX" => Some(Statistic::Count),
            "DISTINCTCOUNT" | "DISTINCTCOUNTNOBLANK" => Some(Statistic::Distinct),
            "STDEV.S" | "STDEV" | "STDEVX.S" => Some(Statistic::StdSample),
            "STDEV.P" | "STDEVX.P" => Some(Statistic::StdPopulation),
            "VAR.S" | "VAR" => Some(Statistic::VarSample),
            "VAR.P" => Some(Statistic::VarPopulation),
            _ => None,
        };
        if let Some(function) = statistic {
            let each = matches!(
                name,
                "SUMX"
                    | "AVERAGEX"
                    | "MEDIANX"
                    | "MINX"
                    | "MAXX"
                    | "COUNTX"
                    | "STDEVX.S"
                    | "STDEVX.P"
            );
            if args.len() != 1 + usize::from(each) {
                return Err(wrong());
            }
            let rows = if each {
                self.table(args.first(), scope)?
            } else {
                scope.clone()
            };
            let value = self.value(arg(usize::from(each))?, &Scope::ROW)?;
            return self.aggregate(function, value, &rows);
        }
        let math = |function: Math| Ok(Term::Math(function, boxed(self.number(arg(0)?, scope)?)));
        let digits = || {
            #[expect(clippy::cast_possible_truncation, reason = "the range is checked")]
            whole(1, 0.0).map(|n| n as i32).and_then(|n| {
                if n.abs() <= 15 {
                    Ok(n)
                } else {
                    Err(format!("{name} needs 15 digits or less"))
                }
            })
        };
        let text = |function: TextFunction| {
            Ok(Term::TextFunction(
                function,
                boxed(self.text(arg(0)?, scope)?),
            ))
        };
        let part = |part: DatePart| {
            let date = self.value(arg(0)?, scope)?;
            if date.kind().is_some_and(Kind::is_time) {
                Ok(Term::DatePart(part, boxed(date)))
            } else {
                Err(format!("{name} needs a date"))
            }
        };
        match name {
            "COUNTROWS" => {
                let rows = self.table(args.first(), scope)?;
                if scope.row {
                    return Err("a calculated column uses a value of other rows".to_owned());
                }
                Ok(Term::Rows(rows.rows.map(boxed)))
            }
            "COUNTBLANK" => {
                let empty = Term::IsBlank(boxed(self.value(arg(0)?, &Scope::ROW)?));
                if scope.row {
                    return Err("a calculated column uses a value of other rows".to_owned());
                }
                Ok(Term::Rows(scope.and(empty).rows.map(boxed)))
            }
            "CALCULATE" => {
                let mut inside = scope.clone();
                for filter in args.get(1..).unwrap_or_default() {
                    let table = matches!(filter, Expr::Call { name, .. } if matches!(name.as_str(),
                        "FILTER" | "ALL" | "ALLEXCEPT" | "ALLSELECTED" | "REMOVEFILTERS"
                        | "KEEPFILTERS" | "VALUES" | "DISTINCT"));
                    inside = if table {
                        self.table(Some(filter), &inside)?
                    } else {
                        inside.and(self.condition(filter, &Scope::ROW)?)
                    };
                }
                self.value(arg(0)?, &inside)
            }
            "SUMIF" | "AVERAGEIF" | "COUNTIF" | "SUMIFS" | "AVERAGEIFS" | "COUNTIFS" => {
                if scope.row {
                    return Err("a calculated column uses a value of other rows".to_owned());
                }
                let many = name.ends_with('S');
                let pairs = if many {
                    args.get(usize::from(name != "COUNTIFS")..)
                } else {
                    args.get(..2)
                }
                .filter(|pairs| !pairs.is_empty() && pairs.len() % 2 == 0)
                .ok_or_else(wrong)?;
                let mut rows = scope.clone();
                for pair in pairs.as_chunks::<2>().0 {
                    rows = rows.and(self.criterion(&pair[0], &pair[1])?);
                }
                let at = if many || args.len() < 3 { 0 } else { 2 };
                let function = match name {
                    "SUMIF" | "SUMIFS" => Statistic::Sum,
                    "AVERAGEIF" | "AVERAGEIFS" => Statistic::Mean,
                    _ => Statistic::Count,
                };
                self.aggregate(function, self.value(arg(at)?, &Scope::ROW)?, &rows)
            }
            "TRUE" => Ok(Term::Bool(true)),
            "FALSE" => Ok(Term::Bool(false)),
            "BLANK" => Ok(Term::Blank),
            "RELATED" => self.value(arg(0)?, scope),
            "IF" => {
                let condition = self.condition(arg(0)?, scope)?;
                let yes = self.value(arg(1)?, scope)?;
                let no = args
                    .get(2)
                    .map_or(Ok(Term::Blank), |n| self.value(n, scope))?;
                branch(condition, yes, no)
            }
            "IFS" | "SWITCH" => {
                let conditions = name == "IFS"
                    || matches!(args.first(), Some(Expr::Call { name, .. }) if name == "TRUE");
                let rest = args
                    .get(usize::from(name == "SWITCH")..)
                    .unwrap_or_default();
                let (pairs, last) = rest.as_chunks::<2>();
                if pairs.is_empty() || (name == "IFS" && !last.is_empty()) {
                    return Err(wrong());
                }
                let mut result = last
                    .first()
                    .map_or(Ok(Term::Blank), |n| self.value(n, scope))?;
                for pair in pairs.iter().rev() {
                    let condition = if conditions {
                        self.condition(&pair[0], scope)?
                    } else {
                        self.compare(BinaryOp::Equal, arg(0)?, &pair[0], scope)?
                    };
                    result = branch(condition, self.value(&pair[1], scope)?, result)?;
                }
                Ok(result)
            }
            "AND" | "OR" => {
                let mut result = self.condition(arg(0)?, scope)?;
                for node in &args[1..] {
                    let next = boxed(self.condition(node, scope)?);
                    result = if name == "AND" {
                        Term::And(boxed(result), next)
                    } else {
                        Term::Or(boxed(result), next)
                    };
                }
                Ok(result)
            }
            "NOT" => Ok(Term::Not(boxed(self.condition(arg(0)?, scope)?))),
            "ISBLANK" => Ok(Term::IsBlank(boxed(self.value(arg(0)?, scope)?))),
            "COALESCE" => {
                let values: Vec<Term> = args
                    .iter()
                    .map(|n| self.value(n, scope))
                    .collect::<Result<_>>()?;
                let kinds: Vec<Kind> = values.iter().filter_map(Term::kind).collect();
                if kinds.windows(2).any(|k| k[0] != k[1]) {
                    return Err("COALESCE has values with different types".to_owned());
                }
                Ok(Term::Coalesce(values))
            }
            "DIVIDE" => {
                let (a, b) = (self.number(arg(0)?, scope)?, self.number(arg(1)?, scope)?);
                let result = Term::Divide(boxed(a), boxed(b.clone()));
                match args.get(2) {
                    None => Ok(result),
                    Some(other) => {
                        let zero =
                            Term::Compare(BinaryOp::Equal, boxed(b), boxed(Term::Number(0.0)));
                        branch(zero, self.value(other, scope)?, result)
                    }
                }
            }
            "ABS" => math(Math::Abs),
            "ROUND" => math(Math::Round(digits()?)),
            "ROUNDUP" => math(Math::RoundUp(digits()?)),
            "ROUNDDOWN" | "TRUNC" => math(Math::RoundDown(digits()?)),
            "INT" => math(Math::Floor),
            "SQRT" => math(Math::Sqrt),
            "EXP" => math(Math::Exp),
            "LN" => math(Math::Ln),
            "LOG10" => math(Math::Log10),
            "LOG" if args.len() == 1 => math(Math::Log10),
            "SIGN" => math(Math::Sign),
            "POWER" => Ok(Term::Arithmetic(
                BinaryOp::Power,
                boxed(self.number(arg(0)?, scope)?),
                boxed(self.number(arg(1)?, scope)?),
            )),
            "UPPER" => text(TextFunction::Upper),
            "LOWER" => text(TextFunction::Lower),
            "TRIM" => text(TextFunction::Trim),
            "LEN" => text(TextFunction::Length),
            "LEFT" | "RIGHT" => {
                #[expect(
                    clippy::cast_possible_truncation,
                    clippy::cast_sign_loss,
                    reason = "the range is checked"
                )]
                let count = whole(1, 1.0)
                    .ok()
                    .filter(|n| *n >= 0.0)
                    .map(|n| n as u32)
                    .ok_or_else(unknown)?;
                text(if name == "LEFT" {
                    TextFunction::Left(count)
                } else {
                    TextFunction::Right(count)
                })
            }
            "CONCATENATE" | "CONCAT" => Ok(Term::Join(
                args.iter()
                    .map(|n| self.text(n, scope))
                    .collect::<Result<_>>()?,
            )),
            "YEAR" => part(DatePart::Year),
            "QUARTER" => part(DatePart::Quarter),
            "MONTH" => part(DatePart::Month),
            "DAY" => part(DatePart::Day),
            _ => Err(unknown()),
        }
    }

    /// A condition of `SUMIFS`: a value, or a text such as `">=10"`.
    fn criterion(&self, cell: &Expr, condition: &Expr) -> Result<Term> {
        let Expr::Text(text) = condition else {
            return self.compare(BinaryOp::Equal, cell, condition, &Scope::ROW);
        };
        let (op, value) = [
            ("<=", BinaryOp::LessOrEqual),
            (">=", BinaryOp::GreaterOrEqual),
            ("<>", BinaryOp::NotEqual),
            ("<", BinaryOp::Less),
            (">", BinaryOp::Greater),
            ("=", BinaryOp::Equal),
        ]
        .into_iter()
        .find_map(|(sign, op)| text.strip_prefix(sign).map(|rest| (op, rest)))
        .unwrap_or((BinaryOp::Equal, text));
        if value.contains('*') {
            return Err("a condition uses * for a part of a text".to_owned());
        }
        let number = self
            .value(cell, &Scope::ROW)?
            .kind()
            .is_some_and(Kind::is_number);
        let value = if number {
            let number: f64 = value
                .parse()
                .map_err(|_| format!("the condition \"{text}\" is not a number"))?;
            Expr::Number(number)
        } else {
            Expr::Text(value.to_owned())
        };
        self.compare(op, cell, &value, &Scope::ROW)
    }
}

/// Two values of one type. The engine changes a mix of numbers and texts to text, and the tools do not.
fn branch(condition: Term, yes: Term, no: Term) -> Result<Term> {
    if let (Some(a), Some(b)) = (yes.kind(), no.kind())
        && a != b
        && !(a.is_number() && b.is_number())
    {
        return Err("the results of a condition have different types".to_owned());
    }
    Ok(Term::If(boxed(condition), boxed(yes), boxed(no)))
}

/// Reads a date that a formula or a filter writes out as text.
pub fn moment(text: &str, kind: Kind) -> Result<Term> {
    let bad = |_| format!("the text \"{text}\" is not a date such as 2026-12-31");
    let clean = text.trim();
    let date: jiff::civil::Date = clean.get(..10).unwrap_or(clean).parse().map_err(bad)?;
    match (kind, clean.len()) {
        (Kind::Date, 10) => Ok(Term::Date(date.to_string())),
        (Kind::Datetime, 10) => Ok(Term::Datetime(date.at(0, 0, 0, 0).to_string())),
        (Kind::Datetime, _) => {
            let at: jiff::civil::DateTime = clean.replacen(' ', "T", 1).parse().map_err(bad)?;
            Ok(Term::Datetime(at.to_string()))
        }
        _ => Err(format!(
            "the text \"{text}\" is not a date such as 2026-12-31"
        )),
    }
}

fn constant(node: &Expr) -> Option<f64> {
    match node {
        Expr::Number(n) => Some(*n),
        Expr::Negative(value) => constant(value).map(|n| -n),
        _ => None,
    }
}
