//! Gives the formulas of calculated columns and measures to Polars (spec 11.20).
//!
//! A calculated column reads one row at a time. A measure makes one value for each group of an
//! aggregate step. Nulls are the blank cells of Excel and DAX: an operation with a null is null.

use datara_domain::dataset::transform::Measure;
use datara_domain::formula::{self, BinaryOp, Expr as Node};
use polars::prelude::*;

/// How many measures can refer to each other in a chain.
const MAX_MEASURE_DEPTH: usize = 20;

type Result<T> = std::result::Result<T, String>;

/// A table that a join added to the rows of the base table.
#[derive(Clone)]
pub(super) struct Related {
    /// The start of the names of its columns, for example `Goals.`.
    pub prefix: String,
    /// The column with a different value in each of its rows, for example `Goals.City`.
    pub key: String,
}

/// Makes the expression of a calculated column.
pub(super) fn column(text: &str, schema: &Schema) -> Result<Expr> {
    let node = formula::parse(text).map_err(|e| e.message().to_owned())?;
    let mut compiler = Compiler {
        schema,
        related: &[],
        measures: &[],
        by: &[],
        totals: Vec::new(),
        depth: 0,
    };
    compiler.value(&node, &Scope::row())
}

/// Makes the expression of a measure for the groups of `by`. `totals` gets the expressions that
/// the engine must add as columns before it makes the groups: `ALL` reads rows of other groups.
pub(super) fn measure(
    text: &str,
    schema: &Schema,
    related: &[Related],
    measures: &[Measure],
    by: &[String],
    totals: &mut Vec<Expr>,
) -> Result<Expr> {
    let node = formula::parse(text).map_err(|e| e.message().to_owned())?;
    let mut compiler = Compiler {
        schema,
        related,
        measures,
        by,
        totals: std::mem::take(totals),
        depth: 0,
    };
    let result = compiler.value(&node, &Scope::group());
    *totals = compiler.totals;
    result
}

/// The rows that an aggregation reads.
#[derive(Clone, Default)]
struct Scope {
    /// One value for each row, not for each group.
    row: bool,
    /// The filter of `CALCULATE`.
    filter: Option<Expr>,
    /// The columns that still make groups after `ALL` or `ALLEXCEPT`. `None` keeps the groups.
    keep: Option<Vec<String>>,
    /// The table whose rows the aggregation reads. `None` is the table of the columns.
    table: Option<String>,
}

impl Scope {
    fn row() -> Self {
        Self {
            row: true,
            ..Self::default()
        }
    }

    fn group() -> Self {
        Self::default()
    }

    fn and(&self, condition: Expr) -> Self {
        let filter = match self.filter.clone() {
            Some(filter) => filter.and(condition),
            None => condition,
        };
        Self {
            filter: Some(filter),
            ..self.clone()
        }
    }
}

struct Compiler<'a> {
    schema: &'a Schema,
    related: &'a [Related],
    measures: &'a [Measure],
    by: &'a [String],
    totals: Vec<Expr>,
    depth: usize,
}

impl Compiler<'_> {
    fn value(&mut self, node: &Node, scope: &Scope) -> Result<Expr> {
        match node {
            Node::Number(n) => Ok(number(*n)),
            Node::Text(text) => Ok(lit(text.as_str())),
            Node::Missing => Err("an argument is empty.".to_owned()),
            Node::Column { table, name } => self.reference(table.as_deref(), name, scope),
            Node::Name(name) => self.reference(None, name, scope).map_err(|_| {
                format!(
                    "`{name}` is not known. Write column names in brackets, for example [{name}]."
                )
            }),
            Node::Negative(value) => Ok(-self.value(value, scope)?),
            Node::Not(value) => Ok(self.value(value, scope)?.not()),
            // DAX calculates a variable one time, before the filters of CALCULATE.
            Node::Variable(value) => {
                let outside = Scope {
                    row: scope.row,
                    ..Scope::default()
                };
                self.value(value, &outside)
            }
            Node::In(value, list) => {
                let cell = self.value(value, scope)?;
                let mut found = lit(false);
                for item in list {
                    found = found.or(self.compare(BinaryOp::Equal, &cell, value, item, scope)?);
                }
                Ok(found)
            }
            Node::Binary(op, left, right) => self.binary(*op, left, right, scope),
            Node::Call { name, args } => self.call(name, args, scope),
        }
    }

    /// The name of a column in the schema. `Table[Column]` of a related table is `Table.Column`.
    fn find(&self, table: Option<&str>, name: &str) -> Option<String> {
        let exact = |name: &str| self.schema.contains(name).then(|| name.to_owned());
        table
            .and_then(|table| exact(&format!("{table}.{name}")))
            .or_else(|| exact(name))
            .or_else(|| {
                self.schema
                    .iter_names()
                    .find(|n| n.eq_ignore_ascii_case(name))
                    .map(ToString::to_string)
            })
    }

    fn reference(&mut self, table: Option<&str>, name: &str, scope: &Scope) -> Result<Expr> {
        let measures = self.measures;
        let measure = measures.iter().find(|m| m.name.eq_ignore_ascii_case(name));
        let column = self.find(table, name);
        if !scope.row
            && let Some(measure) = measure
        {
            if self.depth == MAX_MEASURE_DEPTH {
                return Err(format!("the measure [{name}] refers to itself."));
            }
            self.depth += 1;
            let value = formula::parse(&measure.formula)
                .map_err(|e| e.message().to_owned())
                .and_then(|node| self.value(&node, scope))
                .map_err(|e| {
                    if e.starts_with("the measure [") {
                        e
                    } else {
                        format!("the measure [{name}]: {e}")
                    }
                });
            self.depth -= 1;
            return value;
        }
        match column {
            Some(column) if scope.row => Ok(col(column.as_str())),
            // A column of the groups has one value in each group.
            Some(column) if self.by.contains(&column) => Ok(col(column.as_str()).first()),
            Some(column) => Err(format!(
                "a measure needs one value for many rows. Use a function, for example SUM([{column}])."
            )),
            None if measure.is_some() => Err(format!(
                "[{name}] is a measure. A calculated column cannot read a measure."
            )),
            None => Err(format!("the column [{name}] does not exist.")),
        }
    }

    fn dtype(&self, expr: &Expr) -> Option<DataType> {
        expr.to_field(self.schema).ok().map(|f| f.dtype().clone())
    }

    fn is_text(&self, expr: &Expr) -> bool {
        self.dtype(expr) == Some(DataType::String)
    }

    fn is_date(&self, expr: &Expr) -> bool {
        self.dtype(expr).is_some_and(|t| t.is_temporal())
    }

    fn binary(&mut self, op: BinaryOp, left: &Node, right: &Node, scope: &Scope) -> Result<Expr> {
        let a = self.value(left, scope)?;
        match op {
            BinaryOp::Equal
            | BinaryOp::NotEqual
            | BinaryOp::Less
            | BinaryOp::LessOrEqual
            | BinaryOp::Greater
            | BinaryOp::GreaterOrEqual => {
                // `"2026-01-01" < [Date]` is the same as `[Date] > "2026-01-01"`.
                if matches!(left, Node::Text(_) | Node::Number(_))
                    && !matches!(right, Node::Text(_))
                {
                    let b = self.value(right, scope)?;
                    return self.compare(mirror(op), &b, right, left, scope);
                }
                self.compare(op, &a, left, right, scope)
            }
            _ => {
                let b = self.value(right, scope)?;
                match op {
                    BinaryOp::And => Ok(a.and(b)),
                    BinaryOp::Or => Ok(a.or(b)),
                    BinaryOp::Join => Ok(self.text(a) + self.text(b)),
                    _ => self.arithmetic(op, a, b),
                }
            }
        }
    }

    fn arithmetic(&self, op: BinaryOp, a: Expr, b: Expr) -> Result<Expr> {
        for side in [&a, &b] {
            if self.is_text(side) {
                return Err(
                    "a text value has no place in a calculation. Use VALUE() for numbers in text, or & to join text."
                        .to_owned(),
                );
            }
        }
        let (a_date, b_date) = (self.is_date(&a), self.is_date(&b));
        if a_date || b_date {
            return match op {
                BinaryOp::Subtract if a_date && b_date => Ok(days_between(b, a)),
                BinaryOp::Add if a_date && !b_date => Ok(self.add_days(a, b)),
                BinaryOp::Add if b_date && !a_date => Ok(self.add_days(b, a)),
                BinaryOp::Subtract if a_date => Ok(self.add_days(a, -b)),
                _ => Err("dates can only be added and subtracted.".to_owned()),
            };
        }
        Ok(match op {
            BinaryOp::Add => a + b,
            BinaryOp::Subtract => a - b,
            BinaryOp::Multiply => a * b,
            BinaryOp::Power => float(a).pow(float(b)),
            _ => divide(a, b),
        })
    }

    fn add_days(&self, date: Expr, days: Expr) -> Expr {
        match self.dtype(&date) {
            Some(DataType::Date) => {
                (date.cast(DataType::Int32) + days.cast(DataType::Int32)).cast(DataType::Date)
            }
            _ => (date
                .cast(DataType::Datetime(TimeUnit::Microseconds, None))
                .cast(DataType::Int64)
                + (float(days) * lit(86_400_000_000.0_f64)).cast(DataType::Int64))
            .cast(DataType::Datetime(TimeUnit::Microseconds, None)),
        }
    }

    /// Compares the value `a` of `left` with `right`.
    fn compare(
        &mut self,
        op: BinaryOp,
        a: &Expr,
        left: &Node,
        right: &Node,
        scope: &Scope,
    ) -> Result<Expr> {
        let blank = |node: &Node| matches!(node, Node::Call { name, .. } if name == "BLANK");
        if blank(right) || blank(left) {
            let cell = if blank(right) {
                a.clone()
            } else {
                self.value(right, scope)?
            };
            return match op {
                BinaryOp::Equal => Ok(cell.is_null()),
                BinaryOp::NotEqual => Ok(cell.is_not_null()),
                _ => Err("BLANK() works only with = and <>.".to_owned()),
            };
        }
        let mut b = self.value(right, scope)?;
        if let Some(dtype) = self.dtype(a) {
            if let (Node::Text(text), true) = (right, dtype.is_temporal()) {
                b = super::transform::literal(text, &dtype).ok_or_else(|| {
                    format!("\"{text}\" is not a date. Write dates as \"2026-12-31\".")
                })?;
            } else if let Some(other) = self.dtype(&b) {
                let text = |t: &DataType| t == &DataType::String;
                if text(&dtype) != text(&other) && !dtype.is_null() && !other.is_null() {
                    return Err(format!(
                        "it compares {} with {}.",
                        kind_name(&dtype),
                        kind_name(&other)
                    ));
                }
            }
        }
        let a = a.clone();
        Ok(match op {
            BinaryOp::Equal => a.eq(b),
            BinaryOp::NotEqual => a.neq(b),
            BinaryOp::Less => a.lt(b),
            BinaryOp::LessOrEqual => a.lt_eq(b),
            BinaryOp::Greater => a.gt(b),
            _ => a.gt_eq(b),
        })
    }

    /// A value as text. A null is an empty text. `3.0` is `3`.
    fn text(&self, value: Expr) -> Expr {
        let text = match self.dtype(&value) {
            Some(DataType::String) => value,
            Some(DataType::Float64 | DataType::Float32) | None => {
                let float = float(value);
                when(
                    float
                        .clone()
                        .eq(float.clone().round(0, RoundMode::HalfAwayFromZero)),
                )
                .then(float.clone().cast(DataType::Int64).cast(DataType::String))
                .otherwise(float.cast(DataType::String))
            }
            Some(_) => value.cast(DataType::String),
        };
        text.fill_null(lit(""))
    }

    /// The key of the related table whose rows an aggregation of `value` reads.
    ///
    /// shortcut: a row of a related table with no row in the base table is not in the result. Join
    /// the results of two base tables if a total must have it.
    fn key(&self, value: &Expr, scope: &Scope) -> Option<Expr> {
        let find = |column: &str| {
            self.related
                .iter()
                .filter(|r| column.starts_with(&r.prefix))
                .max_by_key(|r| r.prefix.len())
        };
        let table = if let Some(table) = &scope.table {
            let prefix = format!("{table}.");
            self.related
                .iter()
                .find(|r| r.prefix.eq_ignore_ascii_case(&prefix))?
        } else {
            let mut tables = value.into_iter().filter_map(|e| match e {
                Expr::Column(name) => Some(find(name).map(|r| &r.key)),
                _ => None,
            });
            let first = tables.next()??;
            if tables.any(|t| t != Some(first)) {
                return None;
            }
            return Some(col(first.as_str()));
        };
        Some(col(table.key.as_str()))
    }

    /// The values of the rows of the scope. The join repeats a row of a related table for each
    /// row of the base table that uses it. With its `key`, each row counts one time.
    fn rows(value: Expr, filter: Option<&Expr>, key: Option<&Expr>) -> Expr {
        let Some(key) = key else {
            return match filter {
                Some(filter) => value.filter(filter.clone()),
                None => value,
            };
        };
        let found = key.clone().is_not_null();
        let filter = match filter {
            Some(filter) => filter.clone().and(found),
            None => found,
        };
        value
            .filter(filter.clone())
            .gather(key.clone().filter(filter).arg_unique(), false)
    }

    /// Runs an aggregation on the rows of the scope. `make` gets the values of these rows.
    fn aggregate(
        &mut self,
        value: Expr,
        scope: &Scope,
        make: impl FnOnce(Expr) -> Expr,
    ) -> Result<Expr> {
        let key = self.key(&value, scope);
        let result = make(Self::rows(value, scope.filter.as_ref(), key.as_ref()));
        self.regroup(result, scope)
    }

    /// Gives a result to the groups that stay after `ALL` or `ALLEXCEPT`.
    fn regroup(&mut self, result: Expr, scope: &Scope) -> Result<Expr> {
        let Some(keep) = &scope.keep else {
            return Ok(result);
        };
        let result = if keep.is_empty() {
            result
        } else {
            let keys: Vec<Expr> = keep.iter().map(|c| col(c.as_str())).collect();
            result.over(keys).map_err(|e| e.to_string())?
        };
        if scope.row {
            return Ok(result);
        }
        let name = format!("__datara_total_{}", self.totals.len());
        self.totals.push(result.alias(name.as_str()));
        Ok(col(name).first())
    }

    /// The argument of an aggregation, for example a column or `[Price] * [Quantity]`.
    fn argument(&mut self, name: &str, args: &[Node], index: usize) -> Result<Expr> {
        match args.get(index) {
            None | Some(Node::Missing) => Err(format!("{name} needs more arguments.")),
            Some(node) => self.value(node, &Scope::row()),
        }
    }

    fn number_argument(&mut self, name: &str, args: &[Node], index: usize) -> Result<Expr> {
        let value = self.argument(name, args, index)?;
        if self.is_text(&value) || self.is_date(&value) {
            return Err(format!(
                "{name} needs numbers. Change the type of the column first."
            ));
        }
        Ok(value)
    }

    /// The scope of an aggregation that names its table, for example `SUMX(Table, …)`.
    fn table_rows(&mut self, node: Option<&Node>, scope: &Scope) -> Result<Scope> {
        let mut table = node;
        while let Some(Node::Call { args, .. }) = table {
            table = args.first();
        }
        Ok(Scope {
            table: match table {
                Some(Node::Name(name)) => Some(name.clone()),
                _ => None,
            },
            ..self.table(node, scope)?
        })
    }

    /// The scope of the rows of a table argument: a table name, `FILTER` or `ALL`.
    fn table(&mut self, node: Option<&Node>, scope: &Scope) -> Result<Scope> {
        match node {
            None | Some(Node::Name(_) | Node::Missing) => Ok(scope.clone()),
            Some(Node::Call { name, args }) => match name.as_str() {
                "FILTER" => {
                    let [table, condition] = args.as_slice() else {
                        return Err("FILTER needs a table and a condition.".to_owned());
                    };
                    let scope = self.table(Some(table), scope)?;
                    let condition = self.value(condition, &Scope::row())?;
                    Ok(scope.and(condition))
                }
                "KEEPFILTERS" | "VALUES" | "DISTINCT" if args.len() == 1 => {
                    self.table(args.first(), scope)
                }
                "ALL" | "ALLSELECTED" | "REMOVEFILTERS" | "ALLEXCEPT" => {
                    self.remove_groups(name, args, scope)
                }
                _ => Err(format!("{name} does not give a table.")),
            },
            Some(_) => Err("write the name of a table, FILTER() or ALL().".to_owned()),
        }
    }

    /// `ALL()` and `ALL(Table)` read all the rows. `ALL(Table[Column])` ignores one group column.
    fn remove_groups(&mut self, name: &str, args: &[Node], scope: &Scope) -> Result<Scope> {
        let mut columns = Vec::new();
        for arg in args {
            if let Node::Column { table, name } = arg {
                let column = self
                    .find(table.as_deref(), name)
                    .ok_or_else(|| format!("the column [{name}] does not exist."))?;
                columns.push(column);
            }
        }
        let groups = scope.keep.as_deref().unwrap_or(self.by);
        let keep = if name == "ALLEXCEPT" {
            if scope.row {
                columns
            } else {
                groups
                    .iter()
                    .filter(|g| columns.contains(g))
                    .cloned()
                    .collect()
            }
        } else if columns.is_empty() {
            Vec::new()
        } else {
            groups
                .iter()
                .filter(|g| !columns.contains(g))
                .cloned()
                .collect()
        };
        Ok(Scope {
            keep: Some(keep),
            ..scope.clone()
        })
    }

    #[expect(clippy::too_many_lines, reason = "one line or block for each function")]
    fn call(&mut self, name: &str, args: &[Node], scope: &Scope) -> Result<Expr> {
        let count = args.len();
        let needs = |least: usize, most: usize| {
            if (least..=most).contains(&count) {
                Ok(())
            } else {
                Err(format!("{name} has a wrong number of arguments."))
            }
        };
        // The aggregations.
        match name {
            "SUM" | "AVERAGE" | "MEDIAN" | "STDEV.S" | "STDEV" | "STDEV.P" | "VAR.S" | "VAR"
            | "VAR.P" => {
                needs(1, 1)?;
                let value = self.number_argument(name, args, 0)?;
                return self.aggregate(value, scope, |x| statistic(name, x));
            }
            "SUMX" | "AVERAGEX" | "MINX" | "MAXX" | "MEDIANX" | "STDEVX.S" | "STDEVX.P"
            | "COUNTX" => {
                needs(2, 2)?;
                let rows = self.table_rows(args.first(), scope)?;
                let value = self.argument(name, args, 1)?;
                let plain = name.replacen('X', "", 1);
                return self.aggregate(value, &rows, |x| statistic(&plain, x));
            }
            // With one argument these are aggregations, as in DAX.
            "MIN" | "MAX" if count == 1 => {
                let value = self.argument(name, args, 0)?;
                return self.aggregate(value, scope, |x| statistic(name, x));
            }
            "COUNT" | "COUNTA" => {
                needs(1, 1)?;
                let value = self.argument(name, args, 0)?;
                return self.aggregate(value, scope, |x| statistic("COUNT", x));
            }
            "COUNTBLANK" => {
                needs(1, 1)?;
                let value = self.argument(name, args, 0)?;
                return self.aggregate(value.is_null(), scope, |x| x.cast(DataType::Int64).sum());
            }
            "COUNTROWS" => {
                needs(0, 1)?;
                let rows = self.table_rows(args.first(), scope)?;
                let Some(any) = self.schema.iter_names().next() else {
                    return Ok(lit(0_i64));
                };
                let one = col(any.clone())
                    .is_null()
                    .or(lit(true))
                    .cast(DataType::Int64);
                // Without a table name, the function counts the rows of the base table.
                let rows = Scope {
                    table: Some(rows.table.clone().unwrap_or_default()),
                    ..rows
                };
                return self.aggregate(one, &rows, Expr::sum);
            }
            "DISTINCTCOUNT" | "DISTINCTCOUNTNOBLANK" => {
                needs(1, 1)?;
                let value = self.argument(name, args, 0)?;
                return self.aggregate(value, scope, |x| {
                    x.drop_nulls().n_unique().cast(DataType::Int64)
                });
            }
            "PERCENTILE.INC" | "PERCENTILE" | "PERCENTILEX.INC" => {
                let first = usize::from(name == "PERCENTILEX.INC");
                needs(2 + first, 2 + first)?;
                let rows = if first == 1 {
                    self.table_rows(args.first(), scope)?
                } else {
                    scope.clone()
                };
                let value = self.number_argument(name, args, first)?;
                let share = constant(args.get(first + 1))
                    .filter(|p| (0.0..=1.0).contains(p))
                    .ok_or_else(|| format!("{name} needs a share from 0 to 1."))?;
                return self.aggregate(value, &rows, |x| {
                    float(x).quantile(lit(share), QuantileMethod::Linear)
                });
            }
            "CORREL" => {
                needs(2, 2)?;
                let x = float(self.number_argument(name, args, 0)?);
                let y = float(self.number_argument(name, args, 1)?);
                let both = x.clone().is_not_null().and(y.clone().is_not_null());
                let both = match &scope.filter {
                    Some(filter) => both.and(filter.clone()),
                    None => both,
                };
                let key = self.key(&(x.clone() + y.clone()), scope);
                let rows = |value| Self::rows(value, Some(&both), key.as_ref());
                let result = pearson_corr(rows(x), rows(y));
                return self.regroup(result, scope);
            }
            "SELECTEDVALUE" | "FIRSTNONBLANKVALUE" => {
                needs(1, 2)?;
                let value = self.argument(name, args, 0)?;
                let one = self.aggregate(value.clone(), scope, |x| x.drop_nulls().n_unique())?;
                let first = self.aggregate(value, scope, |x| x.drop_nulls().first())?;
                let other = match args.get(1) {
                    Some(node) => self.value(node, scope)?,
                    None => lit(NULL),
                };
                return Ok(when(one.eq(lit(1))).then(first).otherwise(other));
            }
            "CALCULATE" => {
                let (Some(value), filters) = (args.first(), args.get(1..).unwrap_or_default())
                else {
                    return Err("CALCULATE needs a value.".to_owned());
                };
                let mut inside = scope.clone();
                for filter in filters {
                    let table = matches!(filter, Node::Call { name, .. } if matches!(name.as_str(),
                        "FILTER" | "ALL" | "ALLEXCEPT" | "ALLSELECTED" | "REMOVEFILTERS"
                        | "KEEPFILTERS" | "VALUES" | "DISTINCT"));
                    inside = if table {
                        self.table(Some(filter), &inside)?
                    } else {
                        let condition = self.value(filter, &Scope::row())?;
                        inside.and(condition)
                    };
                }
                // The value of a column formula with a filter is one value for all rows.
                if inside.row {
                    inside.keep.get_or_insert_default();
                }
                return self.value(value, &inside);
            }
            "SUMIF" | "AVERAGEIF" | "COUNTIF" => {
                needs(2, if name == "COUNTIF" { 2 } else { 3 })?;
                let rows = self.criteria(&args[..2], scope)?;
                let value = self.argument(name, args, if count == 3 { 2 } else { 0 })?;
                return self.aggregate(value, &rows, |x| statistic(&name.replace("IF", ""), x));
            }
            "SUMIFS" | "AVERAGEIFS" | "COUNTIFS" => {
                let first = usize::from(name != "COUNTIFS");
                let pairs = args.get(first..).unwrap_or_default();
                if pairs.is_empty() || pairs.len() % 2 != 0 {
                    return Err(format!("{name} needs pairs of a column and a condition."));
                }
                let rows = self.criteria(pairs, scope)?;
                let value = self.argument(name, args, 0)?;
                return self.aggregate(value, &rows, |x| statistic(&name.replace("IFS", ""), x));
            }
            "RANKX" => {
                needs(2, 5)?;
                if !scope.row {
                    return Err(
                        "RANKX works in calculated columns. In a visual, use the quick calculation Rank."
                            .to_owned(),
                    );
                }
                let rows = self.table(args.first(), scope)?;
                let value = self.argument(name, args, 1)?;
                let ascending = matches!(args.get(3), Some(Node::Name(order)) if order.eq_ignore_ascii_case("ASC"));
                let options = RankOptions {
                    method: RankMethod::Min,
                    descending: !ascending,
                };
                return self.aggregate(value, &rows, |x| {
                    x.rank(options, None).cast(DataType::Int64)
                });
            }
            _ => {}
        }

        // The functions of one value.
        let mut values = Vec::with_capacity(count);
        let lazy = matches!(
            name,
            "IF" | "IFS" | "SWITCH" | "RELATED" | "DATEDIFF" | "DATEDIF" | "FORMAT"
        );
        if !lazy {
            for arg in args {
                values.push(self.value(arg, scope)?);
            }
        }
        let one = |values: &[Expr]| values.first().cloned().unwrap_or(lit(NULL));
        match name {
            "TRUE" => Ok(lit(true)),
            "FALSE" => Ok(lit(false)),
            "BLANK" => Ok(lit(NULL)),
            "PI" => Ok(lit(std::f64::consts::PI)),
            "RELATED" => {
                needs(1, 1)?;
                self.value(&args[0], scope)
            }
            "IF" => {
                needs(2, 3)?;
                let condition = self.value(&args[0], scope)?;
                let yes = self.value(&args[1], scope)?;
                let no = match args.get(2) {
                    Some(node) => self.value(node, scope)?,
                    None => lit(NULL),
                };
                self.branches(vec![(condition, yes)], no)
            }
            "IFS" | "SWITCH" => {
                let conditions = name == "IFS"
                    || matches!(args.first(), Some(Node::Call { name, .. }) if name == "TRUE");
                let first = usize::from(name == "SWITCH");
                let rest = args.get(first..).unwrap_or_default();
                if rest.len() < 2 || (name == "IFS" && rest.len() % 2 != 0) {
                    return Err(format!("{name} needs pairs of values."));
                }
                let mut cases = Vec::new();
                let (pairs, last) = rest.as_chunks::<2>();
                for pair in pairs {
                    let condition = if conditions {
                        self.value(&pair[0], scope)?
                    } else {
                        let value = self.value(&args[0], scope)?;
                        self.compare(BinaryOp::Equal, &value, &args[0], &pair[0], scope)?
                    };
                    cases.push((condition, self.value(&pair[1], scope)?));
                }
                let other = match last.first() {
                    Some(node) => self.value(node, scope)?,
                    None => lit(NULL),
                };
                self.branches(cases, other)
            }
            "AND" | "OR" => {
                needs(1, 50)?;
                let join = if name == "AND" { Expr::and } else { Expr::or };
                Ok(values.into_iter().reduce(join).unwrap_or(lit(NULL)))
            }
            "NOT" => {
                needs(1, 1)?;
                Ok(one(&values).not())
            }
            "ISBLANK" => {
                needs(1, 1)?;
                Ok(one(&values).is_null())
            }
            "COALESCE" => {
                needs(1, 50)?;
                Ok(coalesce(&values))
            }
            "IFERROR" => {
                needs(2, 2)?;
                let value = one(&values);
                let bad = if matches!(self.dtype(&value), Some(DataType::Float64) | None) {
                    value.clone().is_finite().not().fill_null(lit(true))
                } else {
                    value.clone().is_null()
                };
                self.branches(vec![(bad, values[1].clone())], value)
            }
            "DIVIDE" => {
                needs(2, 3)?;
                let result = divide(one(&values), values[1].clone());
                Ok(match values.get(2) {
                    Some(other) => when(values[1].clone().eq(lit(0)))
                        .then(other.clone())
                        .otherwise(result),
                    None => result,
                })
            }
            "MIN" | "MAX" => {
                needs(2, 50)?;
                let rows = if name == "MIN" {
                    polars::lazy::dsl::min_horizontal(&values)
                } else {
                    polars::lazy::dsl::max_horizontal(&values)
                };
                rows.map_err(|e| e.to_string())
            }
            "ABS" | "ROUND" | "ROUNDUP" | "ROUNDDOWN" | "TRUNC" | "INT" | "FLOOR" | "CEILING"
            | "MOD" | "POWER" | "SQRT" | "EXP" | "LN" | "LOG" | "LOG10" | "SIGN" => {
                needs(1, 2)?;
                if values.iter().any(|v| self.is_text(v)) {
                    return Err(format!("{name} needs numbers."));
                }
                math(name, &values, args)
            }
            "LEFT" | "RIGHT" | "MID" | "LEN" | "UPPER" | "LOWER" | "TRIM" | "CONCATENATE"
            | "CONCAT" | "SUBSTITUTE" | "FIND" | "SEARCH" | "CONTAINSSTRING" | "EXACT"
            | "VALUE" => {
                needs(1, 50)?;
                let texts: Vec<Expr> = values.iter().map(|v| self.text(v.clone())).collect();
                text_function(name, &texts, &values, args)
            }
            "FORMAT" => {
                needs(2, 2)?;
                let Node::Text(pattern) = &args[1] else {
                    return Err(
                        "FORMAT needs a pattern, for example \"yyyy-MM\" or \"0.0%\".".to_owned(),
                    );
                };
                let value = self.value(&args[0], scope)?;
                Ok(if self.is_date(&value) {
                    value.dt().to_string(&date_pattern(pattern))
                } else {
                    number_text(float(value), pattern)
                })
            }
            "YEAR" | "MONTH" | "DAY" | "QUARTER" | "WEEKDAY" | "WEEKNUM" | "HOUR" | "MINUTE"
            | "SECOND" | "EOMONTH" | "EDATE" | "STARTOFMONTH" | "STARTOFQUARTER"
            | "STARTOFYEAR" | "STARTOFWEEK" => {
                needs(1, 2)?;
                let date = one(&values);
                if !self.is_date(&date) && self.dtype(&date).is_some() {
                    return Err(format!(
                        "{name} needs a date. Change the column to a date first."
                    ));
                }
                date_function(name, date, args)
            }
            "DATE" => {
                needs(3, 3)?;
                let part = |i: usize| values[i].clone();
                Ok(datetime(DatetimeArgs {
                    year: part(0),
                    month: part(1),
                    day: part(2),
                    ..DatetimeArgs::default()
                })
                .cast(DataType::Date))
            }
            "DATEVALUE" => {
                needs(1, 1)?;
                Ok(one(&values).cast(DataType::Date))
            }
            "TODAY" | "NOW" => {
                needs(0, 0)?;
                // The date of the user, not the date in UTC.
                let now = jiff::ZonedDateTime::now();
                let offset = i64::from(now.offset().seconds()) * 1_000_000;
                let now = lit(now.timestamp().as_microsecond() + offset)
                    .cast(DataType::Datetime(TimeUnit::Microseconds, None));
                Ok(if name == "TODAY" {
                    now.cast(DataType::Date)
                } else {
                    now
                })
            }
            "DATEDIFF" | "DATEDIF" => {
                needs(3, 3)?;
                let unit = match &args[2] {
                    Node::Name(unit) | Node::Text(unit) => unit.to_uppercase(),
                    // `DAY` and the other units can look like a function without arguments.
                    _ => return Err(format!("{name} needs a unit, for example DAY or MONTH.")),
                };
                let start = self.value(&args[0], scope)?;
                let end = self.value(&args[1], scope)?;
                if !self.is_date(&start) || !self.is_date(&end) {
                    return Err(format!("{name} needs two dates."));
                }
                date_difference(start, end, &unit)
            }
            _ => Err(format!(
                "the function {name} is not available. Open the function list to see all functions."
            )),
        }
    }

    /// The scope of the pairs `column, condition` of `SUMIFS`. A condition is a value or a text
    /// such as `">=10"` or `"*north*"`.
    fn criteria(&mut self, pairs: &[Node], scope: &Scope) -> Result<Scope> {
        let mut inside = scope.clone();
        let mut same = Vec::new();
        for pair in pairs.as_chunks::<2>().0 {
            let cell = self.value(&pair[0], &Scope::row())?;
            // `COUNTIF([a]; [a])` in a column counts the rows with the value of this row.
            if scope.row
                && pair[0] == pair[1]
                && let Node::Column { table, name } = &pair[0]
            {
                same.extend(self.find(table.as_deref(), name));
                continue;
            }
            let condition = match &pair[1] {
                Node::Text(text) => self.criterion(&cell, text)?,
                node => self.compare(BinaryOp::Equal, &cell, &pair[0], node, &Scope::row())?,
            };
            inside = inside.and(condition);
        }
        if scope.row {
            inside.keep = Some(same);
        }
        Ok(inside)
    }

    fn criterion(&self, cell: &Expr, text: &str) -> Result<Expr> {
        let (op, value) = ["<=", ">=", "<>", "<", ">", "="]
            .into_iter()
            .find_map(|op| text.strip_prefix(op).map(|rest| (op, rest)))
            .unwrap_or(("=", text));
        if value.contains('*') {
            let pattern = format!(
                "(?i)^{}$",
                value
                    .split('*')
                    .map(escape_pattern)
                    .collect::<Vec<_>>()
                    .join(".*")
            );
            let found = self.text(cell.clone()).str().contains(lit(pattern), true);
            return Ok(if op == "<>" { found.not() } else { found });
        }
        let dtype = self.dtype(cell).unwrap_or(DataType::String);
        let other = super::transform::literal(value, &dtype)
            .ok_or_else(|| format!("the condition \"{text}\" does not fit the column."))?;
        let cell = cell.clone();
        Ok(match op {
            "<=" => cell.lt_eq(other),
            ">=" => cell.gt_eq(other),
            "<>" => cell.neq(other),
            "<" => cell.lt(other),
            ">" => cell.gt(other),
            _ => cell.eq(other),
        })
    }

    /// Joins cases into one value. Numbers become text if another case is text.
    fn branches(&self, cases: Vec<(Expr, Expr)>, other: Expr) -> Result<Expr> {
        let mix = {
            let types: Vec<bool> = cases
                .iter()
                .map(|(_, value)| value)
                .chain([&other])
                .filter(|v| self.dtype(v).is_some_and(|t| !t.is_null()))
                .map(|v| self.is_text(v))
                .collect();
            types.contains(&true) && types.contains(&false)
        };
        let fix = |value: Expr| {
            if mix && self.dtype(&value).is_some_and(|t| !t.is_null()) {
                self.text(value)
            } else {
                value
            }
        };
        let mut result = fix(other);
        for (condition, value) in cases.into_iter().rev() {
            result = when(condition).then(fix(value)).otherwise(result);
        }
        Ok(result)
    }
}

fn number(n: f64) -> Expr {
    #[expect(clippy::cast_possible_truncation, reason = "the range is checked")]
    if n.fract() == 0.0 && n.abs() < 9e15 {
        lit(n as i64)
    } else {
        lit(n)
    }
}

/// A number that the formula writes out, for example the digits of `ROUND`.
fn constant(node: Option<&Node>) -> Option<f64> {
    match node? {
        Node::Number(n) => Some(*n),
        Node::Negative(value) => constant(Some(value)).map(|n| -n),
        Node::Binary(BinaryOp::Divide, a, b) => Some(constant(Some(a))? / constant(Some(b))?),
        _ => None,
    }
}

fn float(value: Expr) -> Expr {
    value.cast(DataType::Float64)
}

/// A division by zero is null, so that it does not change a sum or a chart.
fn divide(a: Expr, b: Expr) -> Expr {
    let b = float(b);
    when(b.clone().neq(lit(0.0)))
        .then(float(a) / b)
        .otherwise(lit(NULL))
}

fn statistic(name: &str, x: Expr) -> Expr {
    match name {
        "SUM" => x.sum(),
        "AVERAGE" => x.mean(),
        "MIN" => x.min(),
        "MAX" => x.max(),
        "MEDIAN" => x.median(),
        "STDEV.S" | "STDEV" => x.std(1),
        "STDEV.P" => x.std(0),
        "VAR.S" | "VAR" => x.var(1),
        "VAR.P" => x.var(0),
        _ => x.count().cast(DataType::Int64),
    }
}

fn mirror(op: BinaryOp) -> BinaryOp {
    match op {
        BinaryOp::Less => BinaryOp::Greater,
        BinaryOp::LessOrEqual => BinaryOp::GreaterOrEqual,
        BinaryOp::Greater => BinaryOp::Less,
        BinaryOp::GreaterOrEqual => BinaryOp::LessOrEqual,
        other => other,
    }
}

fn kind_name(dtype: &DataType) -> &'static str {
    match dtype {
        DataType::String => "a text",
        DataType::Boolean => "a true or false value",
        t if t.is_temporal() => "a date",
        _ => "a number",
    }
}

fn math(name: &str, values: &[Expr], args: &[Node]) -> Result<Expr> {
    let x = values[0].clone();
    let second = values.get(1).cloned();
    let digits = match args.get(1) {
        None => 0.0,
        node => constant(node).unwrap_or(f64::NAN),
    };
    Ok(match name {
        "ABS" => x.abs(),
        "ROUND" | "ROUNDUP" | "ROUNDDOWN" | "TRUNC" => {
            if digits.fract() != 0.0 || !(-15.0..=15.0).contains(&digits) {
                return Err(format!("{name} needs a number of digits, for example 2."));
            }
            #[expect(clippy::cast_possible_truncation, reason = "the range is checked")]
            let scale = 10_f64.powi(digits as i32);
            let scaled = float(x) * lit(scale);
            let whole = match name {
                "ROUND" => scaled.round(0, RoundMode::HalfAwayFromZero),
                "ROUNDUP" => when(scaled.clone().lt(lit(0.0)))
                    .then(scaled.clone().floor())
                    .otherwise(scaled.ceil()),
                _ => scaled.round(0, RoundMode::ToZero),
            };
            whole / lit(scale)
        }
        "INT" => float(x).floor().cast(DataType::Int64),
        "FLOOR" | "CEILING" => {
            let step = float(second.unwrap_or(lit(1)));
            let parts = float(x) / step.clone();
            let whole = if name == "FLOOR" {
                parts.floor()
            } else {
                parts.ceil()
            };
            whole * step
        }
        "MOD" => {
            let by = second.ok_or("MOD needs two numbers.")?;
            // The sign of the result is the sign of the divisor, as in Excel.
            x.clone() - (float(x) / float(by.clone())).floor() * by
        }
        "POWER" => float(x).pow(float(second.ok_or("POWER needs two numbers.")?)),
        "SQRT" => float(x).sqrt(),
        "EXP" => float(x).exp(),
        "LN" => float(x).log(lit(std::f64::consts::E)),
        "LOG10" => float(x).log(lit(10.0)),
        "LOG" => float(x).log(float(second.unwrap_or(lit(10.0)))),
        _ => when(x.clone().gt(lit(0)))
            .then(lit(1_i64))
            .when(x.clone().lt(lit(0)))
            .then(lit(-1_i64))
            .otherwise(x.cast(DataType::Int64)),
    })
}

fn text_function(name: &str, texts: &[Expr], values: &[Expr], args: &[Node]) -> Result<Expr> {
    let text = texts[0].clone();
    let need = |index: usize| {
        texts
            .get(index)
            .cloned()
            .ok_or_else(|| format!("{name} needs more arguments."))
    };
    let whole = |index: usize, other: i64| {
        values
            .get(index)
            .cloned()
            .map_or(lit(other), |v| v.cast(DataType::Int64))
    };
    Ok(match name {
        "LEFT" => text.str().head(whole(1, 1)),
        "RIGHT" => text.str().tail(whole(1, 1)),
        "MID" => {
            let _ = need(2)?;
            text.str().slice(whole(1, 1) - lit(1), whole(2, 1))
        }
        "LEN" => text.str().len_chars().cast(DataType::Int64),
        "UPPER" => text.str().to_uppercase(),
        "LOWER" => text.str().to_lowercase(),
        // Excel also removes repeated spaces between the words.
        "TRIM" => text
            .str()
            .strip_chars(lit(NULL))
            .str()
            .replace_all(lit(r"\s+"), lit(" "), false),
        "CONCATENATE" | "CONCAT" => texts
            .iter()
            .cloned()
            .reduce(|a, b| a + b)
            .unwrap_or(lit("")),
        "SUBSTITUTE" => text.str().replace_all(need(1)?, need(2)?, true),
        // The arguments are the text to find, then the text to search. A miss is null.
        "FIND" | "SEARCH" => {
            let (needle, text) = if name == "SEARCH" {
                (text.str().to_lowercase(), need(1)?.str().to_lowercase())
            } else {
                (text, need(1)?)
            };
            // The position counts characters, not bytes.
            let before = text.clone().str().splitn(needle.clone(), 2);
            when(text.str().contains_literal(needle))
                .then(
                    before
                        .struct_()
                        .field_by_index(0)
                        .str()
                        .len_chars()
                        .cast(DataType::Int64)
                        + lit(1),
                )
                .otherwise(lit(NULL))
        }
        "CONTAINSSTRING" => text
            .str()
            .to_lowercase()
            .str()
            .contains_literal(need(1)?.str().to_lowercase()),
        "EXACT" => text.eq(need(1)?),
        _ => {
            if args.len() > 1 {
                return Err("VALUE has a wrong number of arguments.".to_owned());
            }
            super::detect::parse_number(text, false, None)
        }
    })
}

fn date_function(name: &str, date: Expr, args: &[Node]) -> Result<Expr> {
    let months = || {
        constant(args.get(1))
            .filter(|n| n.fract() == 0.0)
            .ok_or_else(|| format!("{name} needs a number of months, for example 1 or -1."))
    };
    let whole = |value: Expr| value.cast(DataType::Int64);
    let start = |every: &str| date.clone().cast(DataType::Date).dt().truncate(lit(every));
    Ok(match name {
        "YEAR" => whole(date.dt().year()),
        "MONTH" => whole(date.dt().month()),
        "DAY" => whole(date.dt().day()),
        "QUARTER" => whole(date.dt().quarter()),
        "WEEKNUM" => whole(date.dt().week()),
        "HOUR" => whole(date.dt().hour()),
        "MINUTE" => whole(date.dt().minute()),
        "SECOND" => whole(date.dt().second()),
        // Type 1 starts on Sunday, type 2 on Monday, type 3 on Monday with 0.
        "WEEKDAY" => {
            let monday = whole(date.dt().weekday());
            match args.get(1).map(|n| constant(Some(n))) {
                None => monday % lit(7) + lit(1),
                Some(Some(1.0)) => monday % lit(7) + lit(1),
                Some(Some(2.0)) => monday,
                Some(Some(3.0)) => monday - lit(1),
                _ => return Err("WEEKDAY needs the type 1, 2 or 3.".to_owned()),
            }
        }
        "EDATE" => date.dt().offset_by(lit(format!("{}mo", months()?))),
        "EOMONTH" => date
            .cast(DataType::Date)
            .dt()
            .month_start()
            .dt()
            .offset_by(lit(format!("{}mo", months()?)))
            .dt()
            .month_end(),
        "STARTOFWEEK" => start("1w"),
        "STARTOFMONTH" => start("1mo"),
        "STARTOFQUARTER" => start("1q"),
        _ => start("1y"),
    })
}

fn moment(date: Expr) -> Expr {
    date.cast(DataType::Datetime(TimeUnit::Microseconds, None))
}

fn days_between(start: Expr, end: Expr) -> Expr {
    seconds_between(start, end) / lit(86_400.0)
}

fn seconds_between(start: Expr, end: Expr) -> Expr {
    float(moment(end).cast(DataType::Int64) - moment(start).cast(DataType::Int64))
        / lit(1_000_000.0)
}

/// The number of unit borders between two dates, as `DATEDIFF` counts them.
fn date_difference(start: Expr, end: Expr, unit: &str) -> Result<Expr> {
    let whole = |value: Expr| value.cast(DataType::Int64);
    let days = |date: Expr| whole(date.cast(DataType::Date).cast(DataType::Int32));
    let part = |make: &dyn Fn(Expr) -> Expr| make(end.clone()) - make(start.clone());
    let year = |d: Expr| whole(d.dt().year());
    Ok(match unit {
        "DAY" | "D" => part(&days),
        // The day 0 is a Thursday. Weeks start on Sunday, as in DAX.
        "WEEK" => part(&|d| (days(d) + lit(4)).floor_div(lit(7))),
        "MONTH" | "M" => part(&|d: Expr| year(d.clone()) * lit(12) + whole(d.dt().month())),
        "QUARTER" => part(&|d: Expr| year(d.clone()) * lit(4) + whole(d.dt().quarter())),
        "YEAR" | "Y" => part(&year),
        "HOUR" => whole(seconds_between(start, end) / lit(3600.0)),
        "MINUTE" => whole(seconds_between(start, end) / lit(60.0)),
        "SECOND" => whole(seconds_between(start, end)),
        _ => {
            return Err(format!(
                "`{unit}` is not a unit. Use DAY, WEEK, MONTH, QUARTER, YEAR, HOUR, MINUTE or SECOND."
            ));
        }
    })
}

/// Changes a pattern of Excel and DAX, for example `dd/MM/yyyy`, to a strftime pattern.
fn date_pattern(pattern: &str) -> String {
    let chars: Vec<char> = pattern.chars().collect();
    let mut out = String::new();
    let (mut i, mut after_hour) = (0, false);
    while i < chars.len() {
        let c = chars[i];
        let run = chars[i..].iter().take_while(|x| **x == c).count();
        let part = match (c.to_ascii_lowercase(), run) {
            ('y', 1..=2) => "%y",
            ('y', _) => "%Y",
            ('m', _) if after_hour && c == 'm' => "%M",
            ('m', 1) => "%-m",
            ('m', 2) => "%m",
            ('m', 3) => "%b",
            ('m', _) => "%B",
            ('d', 1) => "%-d",
            ('d', 2) => "%d",
            ('d', 3) => "%a",
            ('d', _) => "%A",
            ('h', _) => "%H",
            ('s', _) => "%S",
            _ => "",
        };
        if part.is_empty() {
            out.extend(std::iter::repeat_n(c, run));
        } else {
            out.push_str(part);
            after_hour = part == "%H";
        }
        i += run;
    }
    out
}

/// Writes numbers with a pattern such as `0.00`, `#,##0` or `0.0%`.
fn number_text(value: Expr, pattern: &str) -> Expr {
    let percent = pattern.contains('%');
    let thousands = pattern.contains(',');
    let decimals = pattern.split_once('.').map_or(0, |(_, rest)| {
        rest.chars().filter(|c| matches!(c, '0' | '#')).count()
    });
    let prefix: String = pattern
        .chars()
        .take_while(|c| !matches!(c, '0' | '#' | '.'))
        .collect();
    let write = move |x: f64| {
        let x = if percent { x * 100.0 } else { x };
        let text = format!("{:.*}", decimals, x.abs());
        let (whole, rest) = text.split_at(text.find('.').unwrap_or(text.len()));
        let mut out = String::new();
        if x < 0.0 && text.contains(|c: char| c.is_ascii_digit() && c != '0') {
            out.push('-');
        }
        out.push_str(&prefix);
        for (i, digit) in whole.chars().enumerate() {
            if thousands && i > 0 && (whole.len() - i) % 3 == 0 {
                out.push(',');
            }
            out.push(digit);
        }
        out.push_str(rest);
        if percent {
            out.push('%');
        }
        out
    };
    value.map(
        move |column| {
            let numbers = column.as_materialized_series().cast(&DataType::Float64)?;
            let texts: StringChunked = numbers.f64()?.iter().map(|x| x.map(&write)).collect();
            Ok(texts
                .into_series()
                .with_name(column.name().clone())
                .into_column())
        },
        |_, field| Ok(Field::new(field.name().clone(), DataType::String)),
    )
}

/// Makes text safe for a regular expression.
fn escape_pattern(text: &str) -> String {
    let mut out = String::new();
    for c in text.chars() {
        if !c.is_alphanumeric() && !c.is_whitespace() {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn orders() -> DataFrame {
        df!(
            "region" => ["North", "North", "South", "South"],
            "channel" => ["web", "shop", "web", "web"],
            "sales" => [Some(100_i64), Some(50), Some(200), None],
            "cost" => [40.0, 30.0, 150.0, 10.0],
            "day" => ["2026-01-31", "2026-02-15", "2026-02-01", "2026-12-25"],
        )
        .unwrap()
        .lazy()
        .with_column(col("day").cast(DataType::Date))
        .collect()
        .unwrap()
    }

    /// The cells of a calculated column as text.
    fn cells(formula: &str) -> Vec<String> {
        let df = orders();
        let expr = column(formula, df.schema()).unwrap_or_else(|e| panic!("{formula}: {e}"));
        let out = df
            .lazy()
            .with_columns([expr.alias("out")])
            .collect()
            .unwrap_or_else(|e| panic!("{formula}: {e}"));
        texts(&out, "out")
    }

    fn texts(df: &DataFrame, name: &str) -> Vec<String> {
        let column = df.column(name).unwrap();
        (0..df.height())
            .map(|i| super::super::cell(&column.get(i).unwrap()).unwrap_or("null".into()))
            .collect()
    }

    /// The value of a measure for each group.
    fn groups(formula: &str, by: &[&str], measures: &[Measure]) -> Vec<String> {
        let df = orders();
        let by: Vec<String> = by.iter().map(|b| (*b).to_owned()).collect();
        let mut totals = Vec::new();
        let expr = measure(formula, df.schema(), &[], measures, &by, &mut totals)
            .unwrap_or_else(|e| panic!("{formula}: {e}"));
        let frame = df.lazy().with_columns(totals);
        let keys: Vec<Expr> = by.iter().map(|b| col(b.as_str())).collect();
        let out = if by.is_empty() {
            frame.select([expr.alias("out")])
        } else {
            frame.group_by_stable(keys).agg([expr.alias("out")])
        };
        texts(&out.collect().unwrap(), "out")
    }

    #[test]
    fn a_column_formula_reads_one_row() {
        assert_eq!(cells("[sales] - [cost]"), ["60.0", "20.0", "50.0", "null"]);
        assert_eq!(cells("=[sales] / 0"), ["null"; 4]);
        assert_eq!(
            cells("IF([sales] >= 100, \"big\", \"small\")"),
            ["big", "small", "big", "small"]
        );
        assert_eq!(
            cells("SWITCH(TRUE(), [cost] > 100, \"A\", [cost] > 35, \"B\", 0)"),
            ["B", "0", "A", "0"]
        );
        assert_eq!(
            cells("SWITCH([region], \"North\", 1, 2)"),
            ["1", "1", "2", "2"]
        );
        assert_eq!(cells("COALESCE([sales], 0)"), ["100", "50", "200", "0"]);
        assert_eq!(cells("IFERROR([sales] / 100, -1)")[3], "-1.0");
        assert_eq!(cells("[region] IN {\"North\"}")[0], "true");
        assert_eq!(cells("ISBLANK([sales])")[3], "true");
        assert_eq!(cells("[sales] = BLANK()")[3], "true");
    }

    #[test]
    fn math_text_and_date_functions_work_as_in_excel() {
        for (formula, first) in [
            ("ROUND(2.345, 2)", "2.35"),
            ("ROUND(1250, -2)", "1300.0"),
            ("ROUNDUP(-2.1, 0)", "-3.0"),
            ("MOD(-7, 3)", "2.0"),
            ("INT(-1.5)", "-2"),
            ("FLOOR([cost], 25)", "25.0"),
            ("POWER(2, 10)", "1024.0"),
            ("MAX([sales], 120)", "120"),
            ("LEFT([region], 2) & \"-\" & [sales]", "No-100"),
            ("[cost] & \"\"", "40"),
            ("MID([region], 2, 3)", "ort"),
            ("LEN([region])", "5"),
            ("SEARCH(\"TH\", [region])", "4"),
            ("SUBSTITUTE([region], \"o\", \"0\")", "N0rth"),
            ("CONTAINSSTRING([region], \"NOR\")", "true"),
            ("VALUE(\"$1,200\")", "1200.0"),
            ("YEAR([day])", "2026"),
            ("QUARTER([day])", "1"),
            ("WEEKDAY([day])", "7"),
            ("FORMAT([day], \"MMM yyyy\")", "Jan 2026"),
            ("TEXT([day], \"dd/mm/yyyy\")", "31/01/2026"),
            ("FORMAT(1234.5, \"#,##0.00\")", "1,234.50"),
            ("FORMAT(0.256, \"0.0%\")", "25.6%"),
            ("EOMONTH([day], 1)", "2026-02-28"),
            ("STARTOFMONTH([day])", "2026-01-01"),
            ("[day] + 1", "2026-02-01"),
            ("DATE(2026, 2, 1) - [day]", "1.0"),
            ("DATEDIFF([day], DATE(2026, 3, 1), MONTH)", "2"),
            ("DATEDIF([day], DATE(2026, 2, 2), \"D\")", "2"),
            ("[day] > \"2026-01-30\"", "true"),
        ] {
            assert_eq!(cells(formula)[0], first, "{formula}");
        }
    }

    #[test]
    fn today_is_the_local_date() {
        let today = jiff::ZonedDateTime::now().date().to_string();
        assert_eq!(cells("TODAY()")[0], today);
        assert!(cells("NOW()")[0].starts_with(&today));
    }

    #[test]
    fn a_column_can_read_all_rows_or_the_rows_of_its_group() {
        assert_eq!(cells("[cost] / SUM([cost])")[2], "0.6521739130434783");
        assert_eq!(cells("COUNTIF([region], [region])"), ["2"; 4]);
        assert_eq!(
            cells("CALCULATE(SUM([cost]), ALLEXCEPT(Orders, Orders[region]))"),
            ["70.0", "70.0", "160.0", "160.0"]
        );
        assert_eq!(cells("RANKX(Orders, [cost])"), ["2", "3", "1", "4"]);
    }

    #[test]
    fn a_measure_makes_one_value_for_each_group() {
        let by = ["region"];
        assert_eq!(groups("SUM(Orders[sales])", &by, &[]), ["150", "200"]);
        assert_eq!(
            groups(
                "DIVIDE(SUM([sales]) - SUM([cost]), SUM([sales]))",
                &["region"],
                &[]
            )[1],
            "0.2"
        );
        assert_eq!(
            groups("SUMX(Orders, [sales] * 2)", &by, &[]),
            ["300", "400"]
        );
        assert_eq!(groups("COUNTROWS(Orders)", &by, &[]), ["2", "2"]);
        assert_eq!(
            groups("COUNTROWS(FILTER(Orders, [channel] = \"web\"))", &by, &[]),
            ["1", "2"]
        );
        assert_eq!(
            groups("CALCULATE(SUM([sales]), [channel] = \"shop\")", &by, &[]),
            ["50", "0"]
        );
        assert_eq!(
            groups("SUMIFS([sales], [cost], \">=40\")", &by, &[]),
            ["100", "200"]
        );
        assert_eq!(groups("COUNTIF([region], \"s*\")", &[], &[]), ["2"]);
        assert_eq!(groups("DISTINCTCOUNT([channel])", &by, &[]), ["2", "1"]);
        assert_eq!(
            groups("IF(SUM([sales]) > 150, \"ok\", \"low\")", &by, &[]),
            ["low", "ok"]
        );
        assert_eq!(
            groups("AVERAGE([sales])", &[], &[])[0],
            "116.66666666666667"
        );
        assert_eq!(
            groups("SELECTEDVALUE([region], \"many\")", &[], &[]),
            ["many"]
        );
    }

    #[test]
    fn all_reads_the_rows_of_the_other_groups() {
        let share = "DIVIDE(SUM([cost]), CALCULATE(SUM([cost]), ALL(Orders)))";
        assert_eq!(groups(share, &["region"], &[])[0], "0.30434782608695654");
        // ALL of one column keeps the other groups.
        let share = "DIVIDE(SUM([cost]), CALCULATE(SUM([cost]), ALL(Orders[channel])))";
        assert_eq!(
            groups(share, &["region", "channel"], &[])[2],
            "1.0",
            "South has only the channel web"
        );
        let fixed =
            "VAR total = SUM([cost]) RETURN CALCULATE(SUM([cost]), [channel] = \"web\") / total";
        assert_eq!(groups(fixed, &["region"], &[])[1], "1.0");
    }

    #[test]
    fn measures_use_other_measures() {
        let measures = [
            Measure {
                name: "Total".into(),
                formula: "SUM([sales])".into(),
            },
            Measure {
                name: "Loop".into(),
                formula: "[Loop] + 1".into(),
            },
        ];
        assert_eq!(
            groups("[Total] * 2", &["region"], &measures),
            ["300", "400"]
        );
        assert_eq!(
            groups(
                "CALCULATE([Total], [channel] = \"web\")",
                &["region"],
                &measures
            ),
            ["100", "200"]
        );
        let df = orders();
        let err = measure("[Loop]", df.schema(), &[], &measures, &[], &mut vec![]).unwrap_err();
        assert_eq!(err, "the measure [Loop] refers to itself.");
    }

    #[test]
    fn wrong_formulas_say_what_to_change() {
        let df = orders();
        for (formula, message) in [
            ("[none]", "the column [none] does not exist."),
            (
                "[region] * 2",
                "a text value has no place in a calculation. Use VALUE() for numbers in text, or & to join text.",
            ),
            ("[region] = 3", "it compares a text with a number."),
            (
                "[day] > \"x\"",
                "\"x\" is not a date. Write dates as \"2026-12-31\".",
            ),
            (
                "YEAR([region])",
                "YEAR needs a date. Change the column to a date first.",
            ),
            (
                "SUM([region])",
                "SUM needs numbers. Change the type of the column first.",
            ),
            (
                "MAGIC(1)",
                "the function MAGIC is not available. Open the function list to see all functions.",
            ),
        ] {
            assert_eq!(
                column(formula, df.schema()).unwrap_err(),
                message,
                "{formula}"
            );
        }
        let err = measure("[sales]", df.schema(), &[], &[], &[], &mut vec![]).unwrap_err();
        assert_eq!(
            err,
            "a measure needs one value for many rows. Use a function, for example SUM([sales])."
        );
    }
}
