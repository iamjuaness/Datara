//! Writes a data source of Tableau (`.tds`): the tables, their relationships and calculated fields.
//!
//! Tableau reads the CSV files of the folder `data`. The extract format `.hyper` needs a package of
//! Tableau, so the export does not have it.

use std::collections::{HashMap, HashSet};

use datara_shared::ids::DatasetId;

use super::script::{comparison, number_text, one_line, sentence};
use super::term::{DatePart, Kind, Math, Result, Statistic, Term, TextFunction};
use super::{
    DataFile, Extract, Output, Plan, Project, Relationship, Table, TextFile, Untranslated, model,
    unique_names,
};
use crate::dataset::ExportFormat;
use crate::dataset::transform::Step;
use crate::formula::BinaryOp;

const TOOL: &str = "Tableau";

/// A column of a table in the data source.
struct Column {
    /// The name in the CSV file.
    header: String,
    /// The name in the data source, without brackets.
    name: String,
    /// The name in Datara.
    caption: String,
    kind: Kind,
}

/// The columns of each table, in the order of the table.
type Columns = HashMap<DatasetId, Vec<Column>>;

fn xml(text: &str) -> String {
    let mut out = String::new();
    for c in one_line(text).chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '\'' => out.push_str("&apos;"),
            '"' => out.push_str("&quot;"),
            c => out.push(c),
        }
    }
    out
}

fn csv_name(table: &Table) -> String {
    format!("{}.csv", table.file_name)
}

/// The identity of a table in the object graph. It must be different for each table.
fn object_id(project: &Project, table: &Table) -> String {
    let place = project.tables.iter().position(|t| t.id == table.id);
    format!("{}_{:032X}", csv_name(table), place.unwrap_or(0) + 1)
}

pub(super) fn plan(project: &Project) -> Plan {
    let mut untranslated = Vec::new();
    let mut columns = Columns::new();
    let mut data = Vec::new();
    let sources = sources(project, &mut untranslated);
    for (tables, _) in &sources {
        let mut used = HashSet::new();
        for table in tables {
            let (found, steps) = read_columns(table, &mut used);
            columns.insert(table.id, found);
            data.push(DataFile {
                path: format!("data/{}", csv_name(table)),
                format: ExportFormat::Csv,
                rows: Extract {
                    steps,
                    ..Extract::of(&table.current)
                },
            });
        }
    }
    let measures = measures(project, &columns, &mut untranslated);
    let mut notes = vec![
        "Tableau reads the CSV files in the folder `data`. The export has no `.hyper` file, because this format needs a package of Tableau."
            .to_owned(),
        "An empty text becomes blank in Tableau.".to_owned(),
    ];
    if sources.len() > 1 {
        notes.push(format!(
            "The project has {} groups of tables without a relationship between them. Each group is a data source.",
            sources.len()
        ));
    }
    let files = sources
        .iter()
        .enumerate()
        .map(|(index, (tables, links))| {
            let name = if index == 0 {
                project.file_name.clone()
            } else {
                format!("{} {}", project.file_name, index + 1)
            };
            TextFile {
                path: format!("{name}.tds"),
                text: data_source(project, &name, tables, links, &columns, &measures),
            }
        })
        .collect();
    Plan {
        output: Output::Folder { files, data },
        untranslated,
        notes,
    }
}

type Link<'a> = (&'a Relationship, bool);

/// The groups of tables that have relationships. In Tableau, there is one way between two tables.
fn sources<'a>(
    project: &'a Project,
    untranslated: &mut Vec<Untranslated>,
) -> Vec<(Vec<&'a Table>, Vec<Link<'a>>)> {
    let mut groups: Vec<(Vec<&Table>, Vec<Link<'_>>)> = project
        .tables
        .iter()
        .map(|table| (vec![table], vec![]))
        .collect();
    for (link, unique, from, to) in project.links() {
        let place = |id| {
            groups
                .iter()
                .position(|(tables, _)| tables.iter().any(|t| t.id == id))
        };
        let (Some(a), Some(b)) = (place(from.id), place(to.id)) else {
            continue;
        };
        if a == b {
            untranslated.push(Untranslated {
                tool: TOOL.to_owned(),
                item: format!(
                    "Relationship {}.{} to {}.{}",
                    from.name, link.from_column, to.name, link.to_column
                ),
                reason: "There is another way between the two tables. Tableau accepts only one."
                    .to_owned(),
            });
            continue;
        }
        let (tables, links) = groups.remove(a.max(b));
        let group = &mut groups[a.min(b)];
        group.0.extend(tables);
        group.1.extend(links);
        group.1.push((link, unique));
    }
    groups
}

/// The names of the columns, and the steps that write these names in the CSV file.
fn read_columns(table: &Table, used: &mut HashSet<String>) -> (Vec<Column>, Vec<Step>) {
    let clean: Vec<String> = table
        .columns
        .iter()
        .map(
            |c| match one_line(&c.name).replace('[', "(").replace(']', ")") {
                name if name.is_empty() => "Column".to_owned(),
                name => name,
            },
        )
        .collect();
    let headers = unique_names(clean.iter().map(String::as_str));
    let mut steps = Vec::new();
    let mut found = Vec::new();
    for (column, header) in table.columns.iter().zip(headers) {
        if header != column.name {
            steps.push(Step::Rename {
                from: column.name.clone(),
                to: header.clone(),
            });
        }
        let mut name = header.clone();
        if !used.insert(name.to_lowercase()) {
            name = format!("{header} ({})", csv_name(table));
            used.insert(name.to_lowercase());
        }
        found.push(Column {
            header,
            name,
            caption: column.name.clone(),
            kind: Kind::of(&column.data_type).unwrap_or(Kind::Text),
        });
    }
    (found, steps)
}

fn data_type(kind: Kind) -> &'static str {
    match kind {
        Kind::Text => "string",
        Kind::Int => "integer",
        Kind::Float => "real",
        Kind::Bool => "boolean",
        Kind::Date => "date",
        Kind::Datetime => "datetime",
    }
}

fn data_source(
    project: &Project,
    name: &str,
    tables: &[&Table],
    links: &[Link<'_>],
    columns: &Columns,
    measures: &HashMap<DatasetId, Vec<(String, String, Kind)>>,
) -> String {
    let connection = "textscan.datara";
    let relation = |table: &Table, space: &str| {
        let file = csv_name(table);
        let mut text = format!(
            "{space}<relation connection='{connection}' name='{0}' table='[{1}]' type='table'>\n{space}  <columns character-set='UTF-8' header='yes' locale='en_US' separator=',' text-qualifier='&quot;'>\n",
            xml(&file),
            xml(&file.replace('.', "#"))
        );
        for (ordinal, column) in columns[&table.id].iter().enumerate() {
            text.push_str(&format!(
                "{space}    <column datatype='{}' name='{}' ordinal='{ordinal}' />\n",
                data_type(column.kind),
                xml(&column.header)
            ));
        }
        text.push_str(&format!("{space}  </columns>\n{space}</relation>\n"));
        text
    };
    let mut text = format!(
        "<?xml version='1.0' encoding='utf-8' ?>\n\n<datasource formatted-name='{0}' inline='true' version='18.1' xmlns:user='http://www.tableausoftware.com/xml/user'>\n  <document-format-change-manifest>\n    <ObjectModelEncapsulateLegacy />\n    <ObjectModelTableType />\n    <SchemaViewerObjectModel />\n  </document-format-change-manifest>\n  <connection class='federated'>\n    <named-connections>\n      <named-connection caption='{0}' name='{connection}'>\n        <connection class='textscan' directory='data' filename='{1}' password='' server='' />\n      </named-connection>\n    </named-connections>\n",
        xml(name),
        xml(&tables.first().map(|t| csv_name(t)).unwrap_or_default())
    );
    if let [table] = tables {
        text.push_str(&relation(table, "    "));
    } else {
        text.push_str("    <relation type='collection'>\n");
        for table in tables {
            text.push_str(&relation(table, "      "));
        }
        text.push_str("    </relation>\n");
    }
    text.push_str("    <cols>\n");
    for table in tables {
        for column in &columns[&table.id] {
            text.push_str(&format!(
                "      <map key='[{}]' value='[{}].[{}]' />\n",
                xml(&column.name),
                xml(&csv_name(table)),
                xml(&column.header)
            ));
        }
    }
    text.push_str("    </cols>\n  </connection>\n  <aliases enabled='yes' />\n");
    for table in tables {
        for column in &columns[&table.id] {
            let (role, kind) = match column.kind {
                Kind::Int | Kind::Float => ("measure", "quantitative"),
                Kind::Date | Kind::Datetime => ("dimension", "ordinal"),
                Kind::Text | Kind::Bool => ("dimension", "nominal"),
            };
            text.push_str(&format!(
                "  <column caption='{}' datatype='{}' name='[{}]' role='{role}' type='{kind}' />\n",
                xml(&column.caption),
                data_type(column.kind),
                xml(&column.name)
            ));
        }
        for (caption, formula, kind) in measures.get(&table.id).into_iter().flatten() {
            let role = if kind.is_number() {
                "quantitative"
            } else {
                "nominal"
            };
            text.push_str(&format!(
                "  <column caption='{}' datatype='{}' name='[{}]' role='measure' type='{role}'>\n    <calculation class='tableau' formula='{}' />\n  </column>\n",
                xml(caption),
                data_type(*kind),
                xml(&field(caption)),
                xml(formula)
            ));
        }
    }
    text.push_str("  <object-graph>\n    <objects>\n");
    for table in tables {
        text.push_str(&format!(
            "      <object caption='{}' id='{}'>\n        <properties context=''>\n{}        </properties>\n      </object>\n",
            xml(&table.name),
            xml(&object_id(project, table)),
            relation(table, "          ")
        ));
    }
    text.push_str("    </objects>\n");
    if !links.is_empty() {
        text.push_str("    <relationships>\n");
        for (link, unique) in links {
            text.push_str(&relationship(project, link, *unique, columns));
        }
        text.push_str("    </relationships>\n");
    }
    text.push_str("  </object-graph>\n</datasource>\n");
    text
}

fn relationship(project: &Project, link: &Relationship, unique: bool, columns: &Columns) -> String {
    let end = |id: DatasetId, name: &str| {
        let column = columns[&id].iter().find(|c| c.caption == name);
        let object = project.table(id).map(|t| object_id(project, t));
        (
            xml(column.map_or(name, |c| &c.name)),
            xml(&object.unwrap_or_default()),
        )
    };
    let (from, from_object) = end(link.from, &link.from_column);
    let (to, to_object) = end(link.to, &link.to_column);
    let unique = if unique { " unique-key='true'" } else { "" };
    format!(
        "      <relationship>\n        <expression op='='>\n          <expression op='[{from}]' />\n          <expression op='[{to}]' />\n        </expression>\n        <first-end-point object-id='{from_object}' />\n        <second-end-point object-id='{to_object}'{unique} />\n      </relationship>\n"
    )
}

/// The name of a calculated field. A column cannot have the same name.
fn field(measure: &str) -> String {
    let name = one_line(measure).replace('[', "(").replace(']', ")");
    format!("Measure {name}")
}

fn measures(
    project: &Project,
    columns: &Columns,
    untranslated: &mut Vec<Untranslated>,
) -> HashMap<DatasetId, Vec<(String, String, Kind)>> {
    let mut found: HashMap<DatasetId, Vec<(String, String, Kind)>> = HashMap::new();
    let mut used = HashSet::new();
    for measure in &project.measures {
        let result = model::read(project, measure).and_then(|(table, value)| {
            if !used.insert(field(&measure.name).to_lowercase()) {
                return Err("another measure has the same name".to_owned());
            }
            let kind = value.kind().ok_or("the result is always blank")?;
            let writer = Writer {
                columns: &columns[&table.id],
            };
            Ok((writer.value(&value)?, kind))
        });
        match result {
            Ok((code, kind)) => {
                found
                    .entry(measure.dataset)
                    .or_default()
                    .push((measure.name.clone(), code, kind));
            }
            Err(reason) => untranslated.push(Untranslated {
                tool: TOOL.to_owned(),
                item: format!("Measure {}", measure.name),
                reason: format!("{}.", sentence(&reason)),
            }),
        }
    }
    found
}

/// Writes a formula in the language of the calculated fields. There, a calculation with a blank is
/// blank, and a blank condition uses `ELSE`, as in Datara.
struct Writer<'a> {
    columns: &'a [Column],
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
            Term::Bool(true) => "TRUE".to_owned(),
            Term::Bool(false) => "FALSE".to_owned(),
            Term::Date(date) => format!("#{date}#"),
            Term::Datetime(at) => format!("#{}#", at.replace('T', " ")),
            Term::Blank => "NULL".to_owned(),
            Term::Column { table: Some(_), .. } => {
                return Err("it uses a column of another table".to_owned());
            }
            Term::Column { name, .. } => {
                let column = self
                    .columns
                    .iter()
                    .find(|c| &c.caption == name)
                    .ok_or("the export does not have a column")?;
                format!("[{}]", column.name)
            }
            Term::Measure(_, inside) => self.value(inside)?,
            Term::Arithmetic(BinaryOp::Power, a, b) => match **b {
                Term::Number(n) if n >= 1.0 && n.fract() == 0.0 => {
                    format!("POWER({}, {})", self.value(a)?, number_text(n))
                }
                _ => return Err("a power without a whole exponent can be different".to_owned()),
            },
            Term::Arithmetic(op, a, b) => {
                let sign = match op {
                    BinaryOp::Add => "+",
                    BinaryOp::Subtract => "-",
                    _ => "*",
                };
                format!("({} {sign} {})", self.value(a)?, self.value(b)?)
            }
            Term::Divide(a, b) => {
                let (a, below) = (self.value(a)?, self.value(b)?);
                if matches!(**b, Term::Number(n) if n != 0.0) {
                    format!("({a} / {below})")
                } else {
                    format!("(IF {below} <> 0 THEN {a} / {below} END)")
                }
            }
            Term::Negative(inside) => format!("(-1 * {})", self.value(inside)?),
            Term::Compare(op, a, b) => {
                if a.kind() == Some(Kind::Text) {
                    return Err(
                        "Tableau can compare uppercase and lowercase in another way".to_owned()
                    );
                }
                format!(
                    "({} {} {})",
                    self.value(a)?,
                    comparison(*op),
                    self.value(b)?
                )
            }
            Term::IsBlank(inside) if !inside.nullable() => "FALSE".to_owned(),
            Term::IsBlank(inside) => format!("ISNULL({})", self.value(inside)?),
            Term::And(a, b) => format!("({} AND {})", self.value(a)?, self.value(b)?),
            Term::Or(a, b) => format!("({} OR {})", self.value(a)?, self.value(b)?),
            Term::Not(inside) => format!("(NOT {})", self.value(inside)?),
            Term::If(condition, yes, no) => format!(
                "(IF {} THEN {} ELSE {} END)",
                self.value(condition)?,
                self.value(yes)?,
                self.value(no)?
            ),
            Term::Coalesce(values) => {
                let mut codes = values.iter().map(|v| self.value(v)).rev();
                let mut code = codes.next().unwrap_or_else(|| Ok("NULL".to_owned()))?;
                for value in codes {
                    code = format!("IFNULL({}, {code})", value?);
                }
                code
            }
            Term::Join(_) | Term::TextFunction(TextFunction::Trim, _) => {
                return Err("Tableau makes this text in another way".to_owned());
            }
            Term::Math(function, inside) => {
                let x = self.value(inside)?;
                match function {
                    Math::Abs => format!("ABS({x})"),
                    Math::Round(digits) if *digits >= 0 => format!("ROUND({x}, {digits})"),
                    Math::Floor => format!("FLOOR({x})"),
                    Math::Sign => format!("SIGN({x})"),
                    Math::Exp => format!("EXP({x})"),
                    _ => return Err("Tableau has no equal mathematical function".to_owned()),
                }
            }
            Term::TextFunction(function, inside) => {
                if inside.kind() != Some(Kind::Text) {
                    return Err("Tableau writes a number as text in another way".to_owned());
                }
                let x = format!("IFNULL({}, \"\")", self.value(inside)?);
                match function {
                    TextFunction::Upper => format!("UPPER({x})"),
                    TextFunction::Lower => format!("LOWER({x})"),
                    TextFunction::Length => format!("LEN({x})"),
                    TextFunction::Left(count) => format!("LEFT({x}, {count})"),
                    TextFunction::Right(count) => format!("RIGHT({x}, {count})"),
                    TextFunction::Trim => return Err("TRIM removes other spaces".to_owned()),
                }
            }
            Term::DatePart(part, inside) => {
                let part = match part {
                    DatePart::Year => "YEAR",
                    DatePart::Quarter => "QUARTER",
                    DatePart::Month => "MONTH",
                    DatePart::Day => "DAY",
                };
                format!("{part}({})", self.value(inside)?)
            }
            Term::Aggregate {
                function,
                value,
                rows,
            } => {
                model::check_rows(value)?;
                let text = value.kind() == Some(Kind::Text);
                let mut x = self.value(value)?;
                if let Some(rows) = rows {
                    x = format!("IF {} THEN {x} END", self.value(rows)?);
                }
                let name = match function {
                    // The sum of no values is 0 in Datara and blank in Tableau.
                    Statistic::Sum => return Ok(format!("ZN(SUM({x}))")),
                    Statistic::Mean => "AVG",
                    Statistic::Min | Statistic::Max | Statistic::Distinct if text => {
                        return Err(
                            "Tableau can compare uppercase and lowercase in another way".to_owned()
                        );
                    }
                    Statistic::Min => "MIN",
                    Statistic::Max => "MAX",
                    Statistic::Median => "MEDIAN",
                    Statistic::Count => "COUNT",
                    Statistic::Distinct => "COUNTD",
                    Statistic::StdSample => "STDEV",
                    Statistic::StdPopulation => "STDEVP",
                    Statistic::VarSample => "VAR",
                    Statistic::VarPopulation => "VARP",
                };
                format!("{name}({x})")
            }
            Term::Rows(rows) => {
                // The field makes the calculation belong to the rows of its table.
                let first = self.columns.first().ok_or("the table has no columns")?;
                let one = format!("(IF ISNULL([{}]) THEN 1 ELSE 1 END)", first.name);
                match rows {
                    None => format!("ZN(SUM({one}))"),
                    Some(rows) => format!("ZN(SUM(IF {} THEN {one} END))", self.value(rows)?),
                }
            }
        })
    }
}
