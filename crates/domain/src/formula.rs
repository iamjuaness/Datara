//! The formula language of calculated columns and measures (spec 11.20). It is the common part of
//! DAX and Excel formulas, for example `DIVIDE(SUM([Profit]), SUM([Sales]))` or
//! `=IF([Age] >= 18; "Adult"; "Child")`.
//!
//! This module only reads the text. The data engine gives a meaning to each function name.

use crate::error::{DomainError, ErrorCode};

/// The maximum number of characters in a formula.
pub const MAX_FORMULA_CHARS: usize = 10_000;

/// The maximum depth of nested parentheses and functions.
const MAX_DEPTH: usize = 60;

/// A formula as a tree.
#[derive(Debug, Clone, PartialEq)]
pub enum Expr {
    Number(f64),
    Text(String),
    /// `[Column]`, `Table[Column]` or `'My table'[Column]`. It can also be a measure.
    Column {
        table: Option<String>,
        name: String,
    },
    /// A word without brackets: a table, or a column in a formula of a new user.
    Name(String),
    /// A function in capital letters with its arguments. An empty argument is [`Expr::Missing`].
    Call {
        name: String,
        args: Vec<Expr>,
    },
    Missing,
    Negative(Box<Expr>),
    Not(Box<Expr>),
    Binary(BinaryOp, Box<Expr>, Box<Expr>),
    /// `value IN { 1, 2 }`.
    In(Box<Expr>, Vec<Expr>),
    /// The value of a `VAR`. A filter of `CALCULATE` does not change it.
    Variable(Box<Expr>),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BinaryOp {
    Add,
    Subtract,
    Multiply,
    Divide,
    Power,
    /// `&` joins text.
    Join,
    Equal,
    NotEqual,
    Less,
    LessOrEqual,
    Greater,
    GreaterOrEqual,
    And,
    Or,
}

/// Function names of Excel in Spanish, and old names, with the name that the engine uses.
const ALIASES: [(&str, &str); 58] = [
    ("SUMA", "SUM"),
    ("PROMEDIO", "AVERAGE"),
    ("CONTAR", "COUNT"),
    ("CONTARA", "COUNTA"),
    ("CONTAR.BLANCO", "COUNTBLANK"),
    ("CONTAR.SI", "COUNTIF"),
    ("CONTAR.SI.CONJUNTO", "COUNTIFS"),
    ("SUMAR.SI", "SUMIF"),
    ("SUMAR.SI.CONJUNTO", "SUMIFS"),
    ("PROMEDIO.SI", "AVERAGEIF"),
    ("PROMEDIO.SI.CONJUNTO", "AVERAGEIFS"),
    ("MEDIANA", "MEDIAN"),
    ("DESVEST", "STDEV.S"),
    ("DESVEST.M", "STDEV.S"),
    ("DESVEST.P", "STDEV.P"),
    ("COEF.DE.CORREL", "CORREL"),
    ("SI", "IF"),
    ("SI.CONJUNTO", "IFS"),
    ("SI.ERROR", "IFERROR"),
    ("CAMBIAR", "SWITCH"),
    ("Y", "AND"),
    ("O", "OR"),
    ("NO", "NOT"),
    ("VERDADERO", "TRUE"),
    ("FALSO", "FALSE"),
    ("ESBLANCO", "ISBLANK"),
    ("REDONDEAR", "ROUND"),
    ("REDONDEAR.MAS", "ROUNDUP"),
    ("REDONDEAR.MENOS", "ROUNDDOWN"),
    ("ENTERO", "INT"),
    ("TRUNCAR", "TRUNC"),
    ("RESIDUO", "MOD"),
    ("POTENCIA", "POWER"),
    ("RAIZ", "SQRT"),
    ("SIGNO", "SIGN"),
    ("IZQUIERDA", "LEFT"),
    ("DERECHA", "RIGHT"),
    ("EXTRAE", "MID"),
    ("LARGO", "LEN"),
    ("MAYUSC", "UPPER"),
    ("MINUSC", "LOWER"),
    ("ESPACIOS", "TRIM"),
    ("CONCATENAR", "CONCATENATE"),
    ("SUSTITUIR", "SUBSTITUTE"),
    ("ENCONTRAR", "FIND"),
    ("HALLAR", "SEARCH"),
    ("VALOR", "VALUE"),
    ("TEXTO", "FORMAT"),
    ("TEXT", "FORMAT"),
    ("AÑO", "YEAR"),
    ("MES", "MONTH"),
    ("DIA", "DAY"),
    ("FECHA", "DATE"),
    ("HOY", "TODAY"),
    ("AHORA", "NOW"),
    ("DIASEM", "WEEKDAY"),
    ("FIN.MES", "EOMONTH"),
    ("SIFECHA", "DATEDIF"),
];

/// Reads a formula. A first `=` is optional. `,` and `;` both separate arguments.
///
/// # Errors
///
/// `VALIDATION_FAILED` with the place of the problem.
pub fn parse(text: &str) -> Result<Expr, DomainError> {
    if text.chars().count() > MAX_FORMULA_CHARS {
        return Err(invalid(format!(
            "the formula has more than {MAX_FORMULA_CHARS} characters."
        )));
    }
    let tokens = tokens(text)?;
    let mut parser = Parser {
        tokens,
        next: 0,
        depth: 0,
        variables: Vec::new(),
    };
    parser.take_symbol("=");
    if parser.peek().is_none() {
        return Err(invalid("the formula is empty.".to_owned()));
    }
    let expr = parser.body()?;
    match parser.peek() {
        None => Ok(expr),
        Some(token) => Err(parser.unexpected(token)),
    }
}

fn invalid(message: String) -> DomainError {
    DomainError::new(ErrorCode::ValidationFailed, message)
}

#[derive(Debug, Clone, PartialEq)]
enum Kind {
    Number(f64),
    Text(String),
    /// The name in brackets.
    Bracket(String),
    /// A table name in single quotes.
    Quoted(String),
    Word(String),
    Symbol(&'static str),
}

#[derive(Debug, Clone, PartialEq)]
struct Token {
    kind: Kind,
    /// The character position, from 1.
    at: usize,
}

const SYMBOLS: [&str; 24] = [
    "<>", "!=", "<=", ">=", "==", "&&", "||", "+", "-", "*", "/", "^", "&", "=", "<", ">", "(",
    ")", "{", "}", ",", ";", "%", "!",
];

fn tokens(text: &str) -> Result<Vec<Token>, DomainError> {
    let chars: Vec<char> = text.chars().collect();
    let mut found = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let (c, at) = (chars[i], i + 1);
        let follows = |s: &str| {
            s.chars()
                .enumerate()
                .all(|(n, c)| chars.get(i + n) == Some(&c))
        };
        if c.is_whitespace() {
            i += 1;
        } else if follows("//") {
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
        } else if follows("/*") {
            i += 2;
            while i < chars.len() && !(chars[i] == '*' && chars.get(i + 1) == Some(&'/')) {
                i += 1;
            }
            i += 2;
        } else if c == '"' || c == '\'' || c == '[' {
            let end = if c == '[' { ']' } else { c };
            let mut value = String::new();
            i += 1;
            loop {
                match chars.get(i) {
                    None => {
                        return Err(invalid(format!(
                            "the formula needs a `{end}` for the `{c}` at character {at}."
                        )));
                    }
                    // Two end marks are one character of the text.
                    Some(x) if *x == end && chars.get(i + 1) == Some(&end) => {
                        value.push(end);
                        i += 2;
                    }
                    Some(x) if *x == end => {
                        i += 1;
                        break;
                    }
                    Some(x) => {
                        value.push(*x);
                        i += 1;
                    }
                }
            }
            let kind = match c {
                '"' => Kind::Text(value),
                '\'' => Kind::Quoted(value),
                // Excel writes `[@Column]` for the cell of the row.
                _ => Kind::Bracket(value.trim_start_matches('@').to_owned()),
            };
            found.push(Token { kind, at });
        } else if c.is_ascii_digit()
            || (c == '.' && chars.get(i + 1).is_some_and(char::is_ascii_digit))
        {
            let start = i;
            while chars
                .get(i)
                .is_some_and(|c| c.is_ascii_digit() || *c == '.')
            {
                i += 1;
            }
            let exponent = matches!(chars.get(i), Some('e' | 'E'))
                && match chars.get(i + 1) {
                    Some('+' | '-') => chars.get(i + 2).is_some_and(char::is_ascii_digit),
                    Some(c) => c.is_ascii_digit(),
                    None => false,
                };
            if exponent {
                i += 2;
                while chars.get(i).is_some_and(char::is_ascii_digit) {
                    i += 1;
                }
            }
            let text: String = chars[start..i].iter().collect();
            let value = text
                .parse()
                .map_err(|_| invalid(format!("`{text}` is not a number.")))?;
            found.push(Token {
                kind: Kind::Number(value),
                at,
            });
        } else if c.is_alphabetic() || c == '_' {
            let start = i;
            while chars
                .get(i)
                .is_some_and(|c| c.is_alphanumeric() || matches!(c, '_' | '.'))
            {
                i += 1;
            }
            found.push(Token {
                kind: Kind::Word(chars[start..i].iter().collect()),
                at,
            });
        } else if let Some(symbol) = SYMBOLS.into_iter().find(|s| follows(s)) {
            found.push(Token {
                kind: Kind::Symbol(symbol),
                at,
            });
            i += symbol.len();
        } else {
            return Err(invalid(format!(
                "the character `{c}` at position {at} has no meaning in a formula."
            )));
        }
    }
    Ok(found)
}

struct Parser {
    tokens: Vec<Token>,
    next: usize,
    depth: usize,
    variables: Vec<(String, Expr)>,
}

impl Parser {
    fn peek(&self) -> Option<&Token> {
        self.tokens.get(self.next)
    }

    fn unexpected(&self, token: &Token) -> DomainError {
        let text = match &token.kind {
            Kind::Number(n) => n.to_string(),
            Kind::Text(t) => format!("\"{t}\""),
            Kind::Bracket(name) => format!("[{name}]"),
            Kind::Quoted(name) => format!("'{name}'"),
            Kind::Word(word) => word.clone(),
            Kind::Symbol(symbol) => (*symbol).to_owned(),
        };
        invalid(format!(
            "`{text}` at character {} is not expected there.",
            token.at
        ))
    }

    fn take_symbol(&mut self, symbol: &str) -> bool {
        let found =
            matches!(self.peek(), Some(Token { kind: Kind::Symbol(s), .. }) if *s == symbol);
        self.next += usize::from(found);
        found
    }

    fn take_any(&mut self, symbols: &[&str]) -> Option<&'static str> {
        match self.peek()?.kind {
            Kind::Symbol(s) if symbols.contains(&s) => {
                self.next += 1;
                Some(s)
            }
            _ => None,
        }
    }

    fn take_word(&mut self, word: &str) -> bool {
        let found = matches!(self.peek(), Some(Token { kind: Kind::Word(w), .. }) if w.eq_ignore_ascii_case(word));
        self.next += usize::from(found);
        found
    }

    fn expect(&mut self, symbol: &str) -> Result<(), DomainError> {
        if self.take_symbol(symbol) {
            return Ok(());
        }
        Err(match self.peek() {
            Some(token) => invalid(format!(
                "the formula needs `{symbol}` before character {}.",
                token.at
            )),
            None => invalid(format!("the formula needs `{symbol}` at the end.")),
        })
    }

    /// `VAR name = value ... RETURN value`, or one value.
    fn body(&mut self) -> Result<Expr, DomainError> {
        while self.take_word("VAR") {
            let Some(Token {
                kind: Kind::Word(name),
                ..
            }) = self.peek().cloned()
            else {
                return Err(invalid("write a name after VAR.".to_owned()));
            };
            self.next += 1;
            self.expect("=")?;
            let value = self.or()?;
            self.variables.push((name, Expr::Variable(Box::new(value))));
        }
        if !self.variables.is_empty() && !self.take_word("RETURN") {
            return Err(invalid("write RETURN after the last VAR.".to_owned()));
        }
        self.or()
    }

    fn or(&mut self) -> Result<Expr, DomainError> {
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            return Err(invalid("the formula has too many levels.".to_owned()));
        }
        let mut left = self.and()?;
        while self.take_symbol("||") {
            left = binary(BinaryOp::Or, left, self.and()?);
        }
        self.depth -= 1;
        Ok(left)
    }

    fn and(&mut self) -> Result<Expr, DomainError> {
        let mut left = self.not()?;
        while self.take_symbol("&&") {
            left = binary(BinaryOp::And, left, self.not()?);
        }
        Ok(left)
    }

    fn not(&mut self) -> Result<Expr, DomainError> {
        // `NOT(x)` is a function call. `NOT x` and `!x` are operators.
        let word = matches!(self.peek(), Some(Token { kind: Kind::Word(w), .. }) if w.eq_ignore_ascii_case("NOT"))
            && !matches!(
                self.tokens.get(self.next + 1),
                Some(Token {
                    kind: Kind::Symbol("("),
                    ..
                })
            );
        let mut count = 0;
        while (word && count == 0) || self.take_symbol("!") {
            if word && count == 0 {
                self.next += 1;
            }
            count += 1;
        }
        let value = self.comparison()?;
        Ok(if count % 2 == 1 {
            Expr::Not(Box::new(value))
        } else {
            value
        })
    }

    fn comparison(&mut self) -> Result<Expr, DomainError> {
        let mut left = self.join()?;
        loop {
            if self.take_word("IN") {
                self.expect("{")?;
                let values = self.list("}")?;
                left = Expr::In(Box::new(left), values);
                continue;
            }
            let Some(symbol) = self.take_any(&["=", "==", "<>", "!=", "<=", ">=", "<", ">"]) else {
                return Ok(left);
            };
            let op = match symbol {
                "=" | "==" => BinaryOp::Equal,
                "<>" | "!=" => BinaryOp::NotEqual,
                "<" => BinaryOp::Less,
                "<=" => BinaryOp::LessOrEqual,
                ">" => BinaryOp::Greater,
                _ => BinaryOp::GreaterOrEqual,
            };
            left = binary(op, left, self.join()?);
        }
    }

    fn join(&mut self) -> Result<Expr, DomainError> {
        let mut left = self.sum()?;
        while self.take_symbol("&") {
            left = binary(BinaryOp::Join, left, self.sum()?);
        }
        Ok(left)
    }

    fn sum(&mut self) -> Result<Expr, DomainError> {
        let mut left = self.product()?;
        while let Some(symbol) = self.take_any(&["+", "-"]) {
            let op = if symbol == "+" {
                BinaryOp::Add
            } else {
                BinaryOp::Subtract
            };
            left = binary(op, left, self.product()?);
        }
        Ok(left)
    }

    fn product(&mut self) -> Result<Expr, DomainError> {
        let mut left = self.sign()?;
        while let Some(symbol) = self.take_any(&["*", "/"]) {
            let op = if symbol == "*" {
                BinaryOp::Multiply
            } else {
                BinaryOp::Divide
            };
            left = binary(op, left, self.sign()?);
        }
        Ok(left)
    }

    fn sign(&mut self) -> Result<Expr, DomainError> {
        let mut negative = false;
        while let Some(symbol) = self.take_any(&["+", "-"]) {
            negative ^= symbol == "-";
        }
        let value = self.power()?;
        Ok(if negative {
            Expr::Negative(Box::new(value))
        } else {
            value
        })
    }

    fn power(&mut self) -> Result<Expr, DomainError> {
        let mut left = self.percent()?;
        while self.take_symbol("^") {
            let negative = self.take_symbol("-");
            let right = self.percent()?;
            let right = if negative {
                Expr::Negative(Box::new(right))
            } else {
                right
            };
            left = binary(BinaryOp::Power, left, right);
        }
        Ok(left)
    }

    fn percent(&mut self) -> Result<Expr, DomainError> {
        let mut value = self.value()?;
        while self.take_symbol("%") {
            value = binary(BinaryOp::Divide, value, Expr::Number(100.0));
        }
        Ok(value)
    }

    fn value(&mut self) -> Result<Expr, DomainError> {
        let Some(token) = self.peek().cloned() else {
            return Err(invalid(
                "the formula ends before it is complete.".to_owned(),
            ));
        };
        self.next += 1;
        match token.kind.clone() {
            Kind::Number(n) => Ok(Expr::Number(n)),
            Kind::Text(text) => Ok(Expr::Text(text)),
            Kind::Bracket(name) => Ok(Expr::Column { table: None, name }),
            Kind::Quoted(table) => Ok(self.member(table)),
            Kind::Symbol("(") => {
                let value = self.or()?;
                self.expect(")")?;
                Ok(value)
            }
            Kind::Word(word) => {
                if self.take_symbol("(") {
                    let name = word.to_uppercase();
                    let name = ALIASES
                        .iter()
                        .find(|(alias, _)| *alias == name)
                        .map_or(name, |(_, name)| (*name).to_owned());
                    let args = self.list(")")?;
                    return Ok(Expr::Call { name, args });
                }
                if let Some((_, value)) = self
                    .variables
                    .iter()
                    .rev()
                    .find(|(name, _)| name.eq_ignore_ascii_case(&word))
                {
                    return Ok(value.clone());
                }
                Ok(match word.to_uppercase().as_str() {
                    name @ ("TRUE" | "FALSE") => Expr::Call {
                        name: name.to_owned(),
                        args: vec![],
                    },
                    _ => self.member(word),
                })
            }
            Kind::Symbol(_) => Err(self.unexpected(&token)),
        }
    }

    /// `table[name]`, or the table alone.
    fn member(&mut self, table: String) -> Expr {
        match self.peek().cloned() {
            Some(Token {
                kind: Kind::Bracket(name),
                ..
            }) => {
                self.next += 1;
                Expr::Column {
                    table: Some(table),
                    name,
                }
            }
            _ => Expr::Name(table),
        }
    }

    /// The arguments up to `end`.
    fn list(&mut self, end: &str) -> Result<Vec<Expr>, DomainError> {
        let mut values = Vec::new();
        if self.take_symbol(end) {
            return Ok(values);
        }
        loop {
            let empty = matches!(self.peek(), Some(Token { kind: Kind::Symbol(s), .. }) if ["," , ";", end].contains(s));
            values.push(if empty { Expr::Missing } else { self.or()? });
            if self.take_any(&[",", ";"]).is_none() {
                self.expect(end)?;
                return Ok(values);
            }
        }
    }
}

fn binary(op: BinaryOp, left: Expr, right: Expr) -> Expr {
    Expr::Binary(op, Box::new(left), Box::new(right))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn column(name: &str) -> Expr {
        Expr::Column {
            table: None,
            name: name.into(),
        }
    }

    fn call(name: &str, args: Vec<Expr>) -> Expr {
        Expr::Call {
            name: name.into(),
            args,
        }
    }

    #[test]
    fn operators_have_the_order_of_excel_and_dax() {
        assert_eq!(
            parse("=1 + 2 * [a] ^ 2").unwrap(),
            binary(
                BinaryOp::Add,
                Expr::Number(1.0),
                binary(
                    BinaryOp::Multiply,
                    Expr::Number(2.0),
                    binary(BinaryOp::Power, column("a"), Expr::Number(2.0))
                )
            )
        );
        assert_eq!(
            parse("[a] > 1 && [b] = \"x\" || NOT [c]").unwrap(),
            binary(
                BinaryOp::Or,
                binary(
                    BinaryOp::And,
                    binary(BinaryOp::Greater, column("a"), Expr::Number(1.0)),
                    binary(BinaryOp::Equal, column("b"), Expr::Text("x".into())),
                ),
                Expr::Not(Box::new(column("c")))
            )
        );
        assert_eq!(
            parse("-10%").unwrap(),
            Expr::Negative(Box::new(binary(
                BinaryOp::Divide,
                Expr::Number(10.0),
                Expr::Number(100.0)
            )))
        );
    }

    #[test]
    fn functions_tables_and_lists_are_read() {
        assert_eq!(
            parse("divide(SUM(Sales[Profit]), SUM('My sales'[Net ]]sales]))").unwrap(),
            call(
                "DIVIDE",
                vec![
                    call(
                        "SUM",
                        vec![Expr::Column {
                            table: Some("Sales".into()),
                            name: "Profit".into()
                        }]
                    ),
                    call(
                        "SUM",
                        vec![Expr::Column {
                            table: Some("My sales".into()),
                            name: "Net ]sales".into()
                        }]
                    ),
                ]
            )
        );
        // Excel in Spanish: other names and `;` between the arguments.
        assert_eq!(
            parse("=SI([@edad]>=18;\"Adulto\";\"Menor\")").unwrap(),
            parse("IF([edad] >= 18, \"Adulto\", \"Menor\")").unwrap()
        );
        assert_eq!(
            parse("[a] IN {1, 2}").unwrap(),
            Expr::In(
                Box::new(column("a")),
                vec![Expr::Number(1.0), Expr::Number(2.0)]
            )
        );
        assert_eq!(
            parse("RANKX(Sales, [a], , DESC)").unwrap(),
            call(
                "RANKX",
                vec![
                    Expr::Name("Sales".into()),
                    column("a"),
                    Expr::Missing,
                    Expr::Name("DESC".into())
                ]
            )
        );
    }

    #[test]
    fn variables_and_comments_are_read() {
        let formula = "VAR total = SUM([a]) // all rows\nRETURN total / 2 /* half */";
        assert_eq!(
            parse(formula).unwrap(),
            binary(
                BinaryOp::Divide,
                Expr::Variable(Box::new(call("SUM", vec![column("a")]))),
                Expr::Number(2.0)
            )
        );
        assert_eq!(
            parse("VAR x = 1 x").unwrap_err().message(),
            "write RETURN after the last VAR."
        );
    }

    #[test]
    fn errors_say_where_the_problem_is() {
        for (formula, message) in [
            ("", "the formula is empty."),
            ("SUM([a]", "the formula needs `)` at the end."),
            ("[a", "the formula needs a `]` for the `[` at character 1."),
            ("1 +", "the formula ends before it is complete."),
            ("1 2", "`2` at character 3 is not expected there."),
            ("1 + * 2", "`*` at character 5 is not expected there."),
            (
                "[a] # 2",
                "the character `#` at position 5 has no meaning in a formula.",
            ),
        ] {
            assert_eq!(parse(formula).unwrap_err().message(), message, "{formula}");
        }
        let deep = format!("{}1{}", "(".repeat(100), ")".repeat(100));
        assert!(parse(&deep).is_err());
    }
}
