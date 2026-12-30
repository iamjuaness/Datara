//! What the names of a measure mean in the model of a project.

use super::term::{self, Found, Kind, Names, Result, Term};
use super::{ModelMeasure, Project, Table};

struct Model<'a> {
    project: &'a Project,
    table: &'a Table,
}

impl Names for Model<'_> {
    fn column(&self, table: Option<&str>, name: &str) -> Result<Option<Found>> {
        let own = |t: &Table| t.id == self.table.id;
        let same = |a: &str, b: &str| a.to_lowercase() == b.to_lowercase();
        let table = match table {
            None => self.table,
            Some(wanted) => self
                .project
                .tables
                .iter()
                .find(|t| same(&t.name, wanted))
                .ok_or_else(|| format!("the export does not have the table {wanted}"))?,
        };
        let column = table
            .columns
            .iter()
            .find(|c| c.name == name)
            .or_else(|| table.columns.iter().find(|c| same(&c.name, name)));
        let Some(column) = column else {
            return Ok(None);
        };
        if !own(table) {
            // One row of the other table for each row of this table.
            let links = self
                .project
                .links()
                .filter(|(link, unique, ..)| {
                    *unique && link.from == self.table.id && link.to == table.id
                })
                .count();
            if links != 1 {
                return Err(format!(
                    "the table {} has no single relationship",
                    table.name
                ));
            }
        }
        let kind = Kind::of(&column.data_type)
            .ok_or_else(|| format!("the column {name} has the type {}", column.data_type))?;
        Ok(Some(Found {
            name: column.name.clone(),
            table: (!own(table)).then(|| table.name.clone()),
            kind,
        }))
    }

    fn measure(&self, name: &str) -> Result<Option<(String, String)>> {
        let found = self
            .project
            .measures
            .iter()
            .find(|m| m.name.eq_ignore_ascii_case(name));
        match found {
            Some(measure) if measure.dataset != self.table.id => Err(format!(
                "it uses the measure {} of another table",
                measure.name
            )),
            found => Ok(found.map(|m| (m.name.clone(), m.formula.clone()))),
        }
    }

    fn is_own_table(&self, name: &str) -> bool {
        self.table.name.to_lowercase() == name.to_lowercase()
    }
}

/// Reads a measure, with the table that shows it.
pub(super) fn read<'a>(project: &'a Project, measure: &ModelMeasure) -> Result<(&'a Table, Term)> {
    let table = project
        .table(measure.dataset)
        .ok_or("the export does not have its table")?;
    let value = term::measure(&measure.formula, &Model { project, table })?;
    Ok((table, value))
}

/// An aggregation that reads only another table counts each of its rows one time in Datara. The
/// other tools use other rows, so it has no translation.
pub(super) fn check_rows(value: &Term) -> Result<()> {
    fn own(value: &Term) -> bool {
        match value {
            Term::Column { table, .. } => table.is_none(),
            Term::Negative(v)
            | Term::Not(v)
            | Term::IsBlank(v)
            | Term::Math(_, v)
            | Term::TextFunction(_, v)
            | Term::DatePart(_, v) => own(v),
            Term::Arithmetic(_, a, b)
            | Term::Divide(a, b)
            | Term::Compare(_, a, b)
            | Term::And(a, b)
            | Term::Or(a, b) => own(a) || own(b),
            Term::If(a, b, c) => own(a) || own(b) || own(c),
            Term::Coalesce(values) | Term::Join(values) => values.iter().any(own),
            _ => false,
        }
    }
    if own(value) {
        Ok(())
    } else {
        Err("it calculates only with another table".to_owned())
    }
}
