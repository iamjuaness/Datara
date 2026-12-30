//! The parts that the Python script and the R script share: what a step can read, and the order of
//! the lines. Each language writes the code of one step.

use std::collections::HashMap;

use datara_shared::ids::DatasetVersionId;

use super::term::{self, Found, Kind, Names, Reason, Result, Term};
use super::{Table, Untranslated, python, r};
use crate::dataset::transform::{JoinKind, Measure, SplitMode, Step};
use crate::formula::BinaryOp;
use crate::import::ColumnInfo;

/// A step that hides values is always in the data that the script reads.
pub(super) const HIDDEN: &str = "it hides values, and the code would show them";
pub(super) const SQL: &str = "the dialect of SQL is not the same in other tools";

/// A table that a join or a union reads.
#[derive(Debug, Clone)]
pub struct Input {
    /// The path in the export.
    pub file: String,
    pub columns: Vec<ColumnInfo>,
}

/// What a step can read.
pub(super) struct Place<'a> {
    /// The columns before the step and after it.
    pub before: &'a [ColumnInfo],
    pub after: &'a [ColumnInfo],
    pub inputs: &'a HashMap<DatasetVersionId, Input>,
    /// `true` if a join added a table with a prefix. Then a measure can count its rows one time.
    pub related: bool,
}

impl Place<'_> {
    pub fn kind(&self, name: &str) -> Result<Kind> {
        kind_of(self.before, name)
    }

    pub fn input(&self, version: Option<DatasetVersionId>) -> Result<&Input> {
        version
            .and_then(|v| self.inputs.get(&v))
            .ok_or_else(|| "the other table is not in the project now".to_owned())
    }

    /// Checks that the two tables of a union have the same types.
    pub fn same_kinds(&self, other: &Input) -> Result<()> {
        for column in self.before {
            let (a, b) = (
                self.kind(&column.name)?,
                kind_of(&other.columns, &column.name)?,
            );
            if a != b && !(a.is_number() && b.is_number()) {
                return Err(format!(
                    "the column {} has another type in the other table",
                    column.name
                ));
            }
        }
        Ok(())
    }

    pub fn one_kind(&self, columns: &[String]) -> Result<()> {
        let kinds: Vec<Kind> = columns
            .iter()
            .map(|c| self.kind(c))
            .collect::<Result<_>>()?;
        if kinds.iter().all(|k| k.is_number()) || kinds.windows(2).all(|k| k[0] == k[1]) {
            Ok(())
        } else {
            Err("the columns have different types".to_owned())
        }
    }

    /// Reads the formula of a measure of an aggregate step.
    pub fn measure(&self, step: &Step, name: &str) -> Result<Term> {
        let Step::Aggregate { measures, .. } = step else {
            return Err("the step has no measures".to_owned());
        };
        if self.related {
            return Err(
                "the measure can count the rows of a joined table one time each".to_owned(),
            );
        }
        let formula = measures
            .iter()
            .find(|m| m.name == name)
            .ok_or_else(|| format!("the measure {name} does not exist"))?;
        let names = MeasureNames {
            place: self,
            measures,
        };
        term::measure(&formula.formula, &names)
    }

    fn find(&self, table: Option<&str>, name: &str) -> Option<&ColumnInfo> {
        let exact = |name: &str| self.before.iter().find(|c| c.name == name);
        table
            .and_then(|table| exact(&format!("{table}.{name}")))
            .or_else(|| exact(name))
            .or_else(|| {
                self.before
                    .iter()
                    .find(|c| c.name.eq_ignore_ascii_case(name))
            })
    }
}

fn kind_of(columns: &[ColumnInfo], name: &str) -> Result<Kind> {
    let column = columns
        .iter()
        .find(|c| c.name == name)
        .ok_or_else(|| format!("the column {name} does not exist"))?;
    Kind::of(&column.data_type)
        .ok_or_else(|| format!("the column {name} has the type {}", column.data_type))
}

impl Names for Place<'_> {
    fn column(&self, table: Option<&str>, name: &str) -> Result<Option<Found>> {
        self.find(table, name)
            .map(|column| {
                Ok(Found {
                    name: column.name.clone(),
                    table: None,
                    kind: self.kind(&column.name)?,
                })
            })
            .transpose()
    }

    fn measure(&self, _: &str) -> Result<Option<(String, String)>> {
        Ok(None)
    }

    fn is_own_table(&self, _: &str) -> bool {
        !self.related
    }
}

struct MeasureNames<'a> {
    place: &'a Place<'a>,
    measures: &'a [Measure],
}

impl Names for MeasureNames<'_> {
    fn column(&self, table: Option<&str>, name: &str) -> Result<Option<Found>> {
        self.place.column(table, name)
    }

    fn measure(&self, name: &str) -> Result<Option<(String, String)>> {
        let found = self
            .measures
            .iter()
            .find(|m| m.name.eq_ignore_ascii_case(name));
        Ok(found.map(|m| (m.name.clone(), m.formula.clone())))
    }

    fn is_own_table(&self, _: &str) -> bool {
        true
    }
}

/// Reads the text of a filter value as the type of its column.
pub(super) fn literal(value: &str, kind: Kind) -> Result<Term> {
    let bad = || format!("the value {value} does not fit the type of the column");
    match kind {
        Kind::Text => Ok(Term::Text(value.to_owned())),
        Kind::Bool => match value.trim().to_ascii_lowercase().as_str() {
            "true" => Ok(Term::Bool(true)),
            "false" => Ok(Term::Bool(false)),
            _ => Err(bad()),
        },
        Kind::Int => {
            let number: i64 = value.parse().map_err(|_| bad())?;
            if number.unsigned_abs() > 1 << 53 {
                return Err(format!("the number {value} has more than 15 digits"));
            }
            #[expect(clippy::cast_precision_loss, reason = "the range is checked")]
            Ok(Term::Number(number as f64))
        }
        Kind::Float => value
            .parse()
            .ok()
            .filter(|n: &f64| n.is_finite())
            .map(Term::Number)
            .ok_or_else(bad),
        Kind::Date | Kind::Datetime => term::moment(value, kind),
    }
}

/// Writes a number for a language with `1.5` and `1e300`.
pub(super) fn number_text(n: f64) -> String {
    if n.abs() < 1e16 && (n == 0.0 || n.abs() > 1e-5) {
        format!("{n}")
    } else {
        format!("{n:e}")
    }
}

/// The sign of a comparison in SQL, DAX and Tableau.
pub(super) fn comparison(op: BinaryOp) -> &'static str {
    match op {
        BinaryOp::NotEqual => "<>",
        BinaryOp::Less => "<",
        BinaryOp::LessOrEqual => "<=",
        BinaryOp::Greater => ">",
        BinaryOp::GreaterOrEqual => ">=",
        _ => "=",
    }
}

/// Tells if the parts of a split start at the end of the text.
pub(super) fn from_end(mode: SplitMode) -> Result<bool> {
    match mode {
        SplitMode::First => Ok(false),
        SplitMode::Last => Ok(true),
        SplitMode::OneSurname | SplitMode::TwoSurnames => {
            Err("the rules for the names of persons are only in Datara".to_owned())
        }
    }
}

pub(super) fn check_join(steps: &[Step]) -> Result<()> {
    if steps.is_empty() {
        Ok(())
    } else {
        Err("the join changes the other table first".to_owned())
    }
}

/// Tells if the result of the step depends on the order of the rows.
fn needs_order(step: &Step) -> bool {
    use crate::dataset::transform::FillStrategy;
    match step {
        Step::FillNull { strategy, .. } => matches!(
            strategy,
            FillStrategy::Mode | FillStrategy::Forward | FillStrategy::Backward
        ),
        Step::Dedupe { columns } => !columns.is_empty(),
        Step::AddIndex { .. }
        | Step::Limit { .. }
        | Step::Sample { .. }
        | Step::RemoveRows { .. }
        | Step::SkipRows { .. }
        | Step::PromoteHeader
        | Step::Sql { .. } => true,
        Step::Select { .. }
        | Step::Drop { .. }
        | Step::Rename { .. }
        | Step::Cast { .. }
        | Step::ParseDate { .. }
        | Step::ParseNumber { .. }
        | Step::Filter { .. }
        | Step::Sort { .. }
        | Step::Aggregate { .. }
        | Step::AddColumn { .. }
        | Step::Join { .. }
        | Step::Union { .. }
        | Step::DropNulls { .. }
        | Step::Trim { .. }
        | Step::ChangeCase { .. }
        | Step::Mask { .. }
        | Step::Replace { .. }
        | Step::RemoveOutliers { .. }
        | Step::Split { .. }
        | Step::SplitRows { .. }
        | Step::Unpivot { .. }
        | Step::Unify { .. }
        | Step::BlankValues { .. }
        | Step::MapValues { .. }
        | Step::RemoveTotals { .. } => false,
    }
}

fn inner_join(step: &Step) -> bool {
    matches!(
        step,
        Step::Join {
            how: JoinKind::Inner,
            ..
        }
    )
}

/// The reason why the scripts read the result of a step from a file. The other steps have code.
pub(super) fn as_data(table: &Table, index: usize) -> Option<Reason> {
    let step = &table.recipe[index].step;
    if inner_join(step) && table.recipe[index + 1..].iter().any(|s| needs_order(&s.step)) {
        return Some(
            "the order of the rows after an inner join is different in other tools, and a later step uses the order"
                .to_owned(),
        );
    }
    table.recipe[index].private_input.then(|| {
        "the other table hides values in a later version, so the export does not have this version"
            .to_owned()
    })
}

/// The file with the result of a step that has no code.
pub(super) fn step_file(table: &Table, index: usize) -> String {
    format!("data/{}_step_{}.parquet", table.file_name, index + 1)
}

/// One of the two languages.
pub(super) struct Language {
    pub name: &'static str,
    start: &'static str,
    helpers: &'static [(&'static str, &'static str)],
    step: fn(&Step, &Place<'_>) -> Result<Vec<String>>,
    stop: fn(&str) -> String,
    read: fn(&str) -> String,
    end: fn(&str, &str, bool) -> Vec<String>,
}

pub(super) const PYTHON: Language = Language {
    name: "Python",
    start: python::START,
    helpers: python::HELPERS,
    step: python::step,
    stop: python::stop,
    read: python::read,
    end: python::end,
};

pub(super) const R: Language = Language {
    name: "R",
    start: r::START,
    helpers: r::HELPERS,
    step: r::step,
    stop: r::stop,
    read: r::read,
    end: r::end,
};

/// A comment has one line.
pub(super) fn one_line(text: &str) -> String {
    text.split(|c: char| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}'))
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// Writes the script of all the tables and the list of the steps without a translation.
pub(super) fn write(
    language: &Language,
    tables: &[Table],
    inputs: &HashMap<DatasetVersionId, Input>,
) -> (String, Vec<Untranslated>) {
    let mut missing = Vec::new();
    let mut sections: Vec<(bool, String)> = tables
        .iter()
        .map(|table| {
            let (stops, lines) = section(language, table, inputs, &mut missing);
            (stops, lines.join("\n"))
        })
        .collect();
    // A step without code stops the script. The tables without a stop come first.
    sections.sort_by_key(|(stops, _)| *stops);
    let body: Vec<String> = sections.into_iter().map(|(_, text)| text).collect();
    let body = body.join("\n\n");

    let mut used: Vec<bool> = language
        .helpers
        .iter()
        .map(|(name, _)| calls(&body, name))
        .collect();
    // A helper can use other helpers.
    loop {
        let more: Vec<usize> = (0..used.len())
            .filter(|i| !used[*i])
            .filter(|i| {
                language.helpers.iter().zip(&used).any(|((_, code), used)| {
                    *used && calls(code, language.helpers[*i].0)
                })
            })
            .collect();
        if more.is_empty() {
            break;
        }
        for index in more {
            used[index] = true;
        }
    }
    let helpers: Vec<&str> = language
        .helpers
        .iter()
        .zip(&used)
        .filter(|(_, used)| **used)
        .map(|((_, code), _)| code.trim_end())
        .collect();
    let script = format!(
        "# The steps of Datara in {name}. The script reads the original data in the folder `data`.\n\
         # It compares each table with the table of Datara in the folder `expected`.\n\
         # It stops with an error if a step has no exact translation or if a table is different.\n\
         {start}\n\n{helpers}\n\n\n{body}\n",
        name = language.name,
        start = language.start,
        helpers = helpers.join("\n\n\n"),
    );
    (script, missing)
}

/// Tells if the code calls a function.
fn calls(code: &str, name: &str) -> bool {
    let call = format!("{name}(");
    code.match_indices(&call).any(|(at, _)| {
        !code[..at]
            .chars()
            .next_back()
            .is_some_and(|c| c.is_alphanumeric() || matches!(c, '_' | '.'))
    }) || code.contains(&format!("({name},"))
}

fn section(
    language: &Language,
    table: &Table,
    inputs: &HashMap<DatasetVersionId, Input>,
    missing: &mut Vec<Untranslated>,
) -> (bool, Vec<String>) {
    let read = |file: &str| (language.read)(file);
    let mut lines = vec![format!("# ---- {} ----", one_line(&table.name))];
    let mut stops = false;
    // The steps before the last one with a file are in the data of that file.
    let start = (0..table.recipe.len())
        .rev()
        .find(|index| *index >= table.hidden && as_data(table, *index).is_some());
    let first = start.map_or(table.hidden, |index| index + 1);
    for (index, applied) in table.recipe[..first].iter().enumerate() {
        lines.push(format!(
            "# {}. {} (This step is in the data.)",
            index + 1,
            one_line(&applied.text)
        ));
    }
    lines.push(match start {
        Some(index) => read(&step_file(table, index)),
        None => read(&format!("data/{}.parquet", table.file_name)),
    });
    let related = |step: &Step| matches!(step, Step::Join { prefix: Some(_), .. });
    for (index, applied) in table.recipe.iter().enumerate().skip(first) {
        lines.push(String::new());
        lines.push(format!("# {}. {}", index + 1, one_line(&applied.text)));
        let after = table
            .recipe
            .get(index + 1)
            .map_or(&table.columns, |next| &next.before);
        let place = Place {
            before: &applied.before,
            after,
            inputs,
            related: table.recipe[..index].iter().any(|s| related(&s.step)),
        };
        match (language.step)(&applied.step, &place) {
            Ok(code) => lines.extend(code),
            Err(reason) => {
                stops = true;
                lines.push((language.stop)(&format!(
                    "Step {} of {} has no exact translation: {reason}. Write this step, then remove this line.",
                    index + 1,
                    table.name
                )));
                missing.push(Untranslated {
                    tool: language.name.to_owned(),
                    item: format!(
                        "{}, step {}: {}",
                        table.name,
                        index + 1,
                        one_line(&applied.text)
                    ),
                    reason: format!("{}.", sentence(&reason)),
                });
            }
        }
    }
    let ordered = !table.recipe[first..].iter().any(|s| inner_join(&s.step));
    lines.push(String::new());
    lines.push("# Compare the table with Datara and save it.".to_owned());
    lines.extend((language.end)(
        &format!("expected/{}.parquet", table.file_name),
        &format!("results/{}.parquet", table.file_name),
        ordered,
    ));
    (stops, lines)
}

/// The text with a capital letter at the start.
pub(super) fn sentence(text: &str) -> String {
    let mut chars = text.chars();
    chars
        .next()
        .map(|first| first.to_uppercase().chain(chars).collect())
        .unwrap_or_default()
}
