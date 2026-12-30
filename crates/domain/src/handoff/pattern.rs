//! Reads the regular expressions of the steps `extract` and `replace_pattern`.
//!
//! Each language has its own rules. This module accepts only the parts that have the same meaning in
//! Rust, Python and the Perl expressions of R.

use std::iter::Peekable;
use std::str::Chars;

use super::term::Result;

pub(super) struct Pattern {
    text: Vec<Option<char>>,
    /// The number of groups that keep their text.
    pub groups: u32,
    /// `true` if the pattern fits an empty text.
    pub empty: bool,
}

impl Pattern {
    /// The pattern with the sign of a language for the end of the text.
    pub fn text(&self, end: &str) -> String {
        let mut out = String::new();
        for c in &self.text {
            match c {
                Some(c) => out.push(*c),
                None => out.push_str(end),
            }
        }
        out
    }
}

/// A part of the new text.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Part {
    Text(String),
    Group(u32),
}

struct Reader<'a> {
    rest: Peekable<Chars<'a>>,
    out: Pattern,
}

pub(super) fn read(pattern: &str) -> Result<Pattern> {
    let mut reader = Reader {
        rest: pattern.chars().peekable(),
        out: Pattern {
            text: Vec::new(),
            groups: 0,
            empty: false,
        },
    };
    if let Some(rest) = pattern.strip_prefix("(?i)") {
        reader.out.text.extend("(?i)".chars().map(Some));
        reader.rest = rest.chars().peekable();
    }
    reader.out.empty = reader.choices()?;
    if reader.rest.peek().is_some() {
        return Err(other(")"));
    }
    Ok(reader.out)
}

fn other(sign: &str) -> String {
    format!("the sign {sign} of the pattern can have another meaning in other tools")
}

impl Reader<'_> {
    fn next(&mut self) -> Option<char> {
        let c = self.rest.next()?;
        self.out.text.push(Some(c));
        Some(c)
    }

    /// Reads parts with `|` between them. Tells if one of them fits an empty text.
    fn choices(&mut self) -> Result<bool> {
        let mut empty = self.sequence()?;
        while self.rest.peek() == Some(&'|') {
            self.next();
            empty |= self.sequence()?;
        }
        Ok(empty)
    }

    fn sequence(&mut self) -> Result<bool> {
        let mut empty = true;
        while let Some(&c) = self.rest.peek() {
            if c == '|' || c == ')' {
                break;
            }
            let part = self.part()?;
            empty &= self.repeat()? || part;
        }
        Ok(empty)
    }

    /// Reads one part. Tells if it fits an empty text.
    fn part(&mut self) -> Result<bool> {
        match self.rest.peek() {
            Some('$') => {
                self.rest.next();
                self.out.text.push(None);
                return Ok(true);
            }
            None => return Ok(true),
            _ => {}
        }
        match self.next().unwrap_or_default() {
            '^' => Ok(true),
            '\\' => {
                let boundary = matches!(self.rest.peek(), Some('b' | 'B'));
                self.escape(true)?;
                Ok(boundary)
            }
            '[' => {
                self.class()?;
                Ok(false)
            }
            '(' => {
                if self.rest.peek() == Some(&'?') {
                    self.next();
                    match self.next() {
                        Some(':') => {}
                        Some('P') if self.next() == Some('<') => {
                            self.out.groups += 1;
                            while let Some(c) = self.next().filter(|c| *c != '>') {
                                if !c.is_ascii_alphanumeric() && c != '_' {
                                    return Err(other("(?P<"));
                                }
                            }
                        }
                        _ => return Err(other("(?")),
                    }
                } else {
                    self.out.groups += 1;
                }
                let empty = self.choices()?;
                if self.next() == Some(')') {
                    Ok(empty)
                } else {
                    Err(other("("))
                }
            }
            c @ ('*' | '+' | '?' | '{' | '}' | ']') => Err(other(&c.to_string())),
            _ => Ok(false),
        }
    }

    fn escape(&mut self, boundary: bool) -> Result<()> {
        match self.next() {
            Some('d' | 'D' | 's' | 'S' | 'w' | 'W' | 'n' | 'r' | 't') => Ok(()),
            Some('b' | 'B') if boundary => Ok(()),
            Some(c) if c.is_ascii_punctuation() && !matches!(c, '<' | '>') => Ok(()),
            c => Err(other(&format!("\\{}", c.unwrap_or_default()))),
        }
    }

    fn class(&mut self) -> Result<()> {
        if self.rest.peek() == Some(&'^') {
            self.next();
        }
        let mut before = None;
        loop {
            match self.next() {
                Some(']') if before.is_some() => return Ok(()),
                Some('\\') => {
                    self.escape(false)?;
                    before = Some('\\');
                }
                None | Some('[' | ']') => return Err(other("[")),
                Some(c @ ('&' | '-' | '~' | '|')) if before == Some(c) => {
                    return Err(other(&format!("{c}{c}")));
                }
                c => before = c,
            }
        }
    }

    /// Reads the number of times of a part. Tells if it can be zero.
    fn repeat(&mut self) -> Result<bool> {
        let zero = match self.rest.peek() {
            Some('*' | '?') => {
                self.next();
                true
            }
            Some('+') => {
                self.next();
                false
            }
            Some('{') => {
                self.next();
                let mut limits = String::new();
                loop {
                    match self.next() {
                        Some('}') => break,
                        Some(c) if c.is_ascii_digit() || c == ',' => limits.push(c),
                        _ => return Err(other("{")),
                    }
                }
                let least: u32 = limits
                    .split(',')
                    .next()
                    .and_then(|n| n.parse().ok())
                    .ok_or_else(|| other("{"))?;
                least == 0
            }
            _ => return Ok(false),
        };
        if self.rest.peek() == Some(&'?') {
            self.next();
        }
        match self.rest.peek() {
            Some(c @ ('*' | '+' | '?' | '{')) => Err(other(&c.to_string())),
            _ => Ok(zero),
        }
    }
}

/// Reads the new text, where `$1` is the first group.
pub(super) fn replacement(to: &str, groups: u32) -> Result<Vec<Part>> {
    let mut parts = Vec::new();
    let mut text = String::new();
    let mut rest = to.chars().peekable();
    while let Some(c) = rest.next() {
        if c != '$' {
            text.push(c);
            continue;
        }
        let brace = rest.peek() == Some(&'{');
        if brace || rest.peek() == Some(&'$') {
            rest.next();
            if !brace {
                text.push('$');
                continue;
            }
        }
        let mut name = String::new();
        while let Some(c) = rest.next_if(|c| c.is_ascii_alphanumeric() || *c == '_') {
            name.push(c);
        }
        if !brace && name.is_empty() {
            text.push('$');
            continue;
        }
        let closed = !brace || rest.next() == Some('}');
        match name.parse::<u32>() {
            Ok(group) if closed && group <= groups => {
                if !text.is_empty() {
                    parts.push(Part::Text(std::mem::take(&mut text)));
                }
                parts.push(Part::Group(group));
            }
            _ => return Err(format!("the new text uses the group ${name}")),
        }
    }
    if !text.is_empty() {
        parts.push(Part::Text(text));
    }
    Ok(parts)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pattern_keeps_only_the_common_rules() {
        let good = |text: &str| read(text).unwrap_or_else(|e| panic!("{text}: {e}"));
        let found = good(r"^([A-Z]{2,3})-(?:\d+)(?P<end>x?)$");
        assert_eq!(found.groups, 2);
        assert!(!found.empty);
        assert_eq!(found.text(r"\Z"), r"^([A-Z]{2,3})-(?:\d+)(?P<end>x?)\Z");
        assert!(good("a*").empty);
        assert!(good("a+|b?").empty);
        assert!(good("^$").empty);
        assert!(!good(r"\s+?").empty);
        assert_eq!(good(r"(?i)[^\d\-]\$").text("END"), r"(?i)[^\d\-]\$");
        for bad in [
            r"\pL",
            "[[:alpha:]]",
            "[a&&b]",
            "a++",
            "(?=a)",
            "a{,3}",
            r"\z",
            "(a",
            "a)",
            "[]a]",
        ] {
            assert!(read(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_new_text_uses_the_groups_of_the_pattern() {
        let text = |t: &str| Part::Text(t.to_owned());
        assert_eq!(
            replacement("$2, ${1}0 $$ $", 2),
            Ok(vec![
                Part::Group(2),
                text(", "),
                Part::Group(1),
                text("0 $ $")
            ])
        );
        // The engine reads `$1a` as the name of a group.
        assert!(replacement("$1a", 1).is_err());
        assert!(replacement("$2", 1).is_err());
    }
}
