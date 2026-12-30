//! Writes a Power BI project (PBIP): a semantic model in TMDL and an empty report in PBIR.
//!
//! The formats are in the documents "Power BI Desktop projects", "Tabular Model Definition Language"
//! and in the JSON schemas `microsoft/json-schemas` of Microsoft.

use std::collections::{HashMap, HashSet};

use datara_shared::ids::DatasetId;

use super::script::{one_line, sentence};
use super::term::{Kind, Result};
use super::{
    DataFile, Extract, NumberFormat, Output, Plan, Project, Table, TextFile, Untranslated, dax,
    model, unique_names,
};
use crate::dataset::ExportFormat;
use crate::dataset::transform::Step;

/// The query parameter with the folder of the data files.
const FOLDER: &str = "DataFolder";
/// The place of the JSON schemas of Microsoft.
const SCHEMAS: &str = "https://developer.microsoft.com/json-schemas/fabric";

/// The names of the columns in the model, by table and column.
type Columns = HashMap<(DatasetId, String), String>;

struct Fields<'a> {
    project: &'a Project,
    table: &'a Table,
    columns: &'a Columns,
    /// The measures with a name that the model accepts.
    names: &'a HashSet<String>,
}

impl dax::Fields for Fields<'_> {
    fn column(&self, table: Option<&str>, name: &str) -> Result<String> {
        let table = match table {
            None => self.table,
            Some(table) => self
                .project
                .tables
                .iter()
                .find(|t| t.name == table)
                .ok_or("the export does not have a table")?,
        };
        let column = self
            .columns
            .get(&(table.id, name.to_owned()))
            .ok_or("the export does not have a column")?;
        Ok(format!("{}{}", quoted(&table.name), dax::bracket(column)))
    }

    fn table(&self) -> String {
        quoted(&self.table.name)
    }

    fn measure(&self, name: &str) -> Result<String> {
        if self.names.contains(name) {
            Ok(dax::bracket(name))
        } else {
            Err(format!(
                "it uses the measure {name}, which has no translation"
            ))
        }
    }
}

/// A name in single quotes, for DAX and for TMDL.
fn quoted(name: &str) -> String {
    // TMDL reads lines. A line break in the name of a table would start a new declaration.
    format!("'{}'", one_line(name).replace('\'', "''"))
}

/// A name in TMDL. A name with other characters than letters, digits and `_` has quotes.
fn name(text: &str) -> String {
    let simple = text.starts_with(|c: char| c.is_ascii_alphabetic())
        && text.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    if simple {
        text.to_owned()
    } else {
        quoted(text)
    }
}

/// A text in M, the language of the queries.
fn m_text(text: &str) -> String {
    format!("\"{}\"", text.replace("#(", "#(#)(").replace('"', "\"\""))
}

fn json(value: &str) -> String {
    let mut out = String::from("\"");
    for c in value.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if c.is_control() => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

pub(super) fn plan(project: &Project) -> Plan {
    let mut columns = Columns::new();
    let mut data = Vec::new();
    for table in &project.tables {
        let clean: Vec<String> = table.columns.iter().map(|c| one_line(&c.name)).collect();
        let names = unique_names(
            clean
                .iter()
                .map(|n| if n.is_empty() { "Column" } else { n.as_str() }),
        );
        let mut steps = Vec::new();
        for (column, name) in table.columns.iter().zip(names) {
            if name != column.name {
                steps.push(Step::Rename {
                    from: column.name.clone(),
                    to: name.clone(),
                });
            }
            columns.insert((table.id, column.name.clone()), name);
        }
        data.push(DataFile {
            path: format!("data/{}.csv", table.file_name),
            format: ExportFormat::Csv,
            rows: Extract {
                steps,
                ..Extract::of(&table.current)
            },
        });
    }

    let mut untranslated = Vec::new();
    let measures = measures(project, &columns, &mut untranslated);
    let mut notes = vec![
        format!(
            "The parameter `{FOLDER}` has the full path of the folder `data` on this computer. It is the only full path in the export."
        ),
        "Power BI ignores the difference between uppercase and lowercase in texts. An empty text becomes blank."
            .to_owned(),
        "A sum or a count without rows is blank in Power BI and 0 in Datara.".to_owned(),
    ];
    let relationships = relationships(project, &columns, &mut untranslated, &mut notes);

    let mut files = report(&project.file_name);
    files.extend(semantic_model(project));
    let folder = format!("{}.SemanticModel/definition", project.file_name);
    if !relationships.is_empty() {
        files.push(TextFile {
            path: format!("{folder}/relationships.tmdl"),
            text: relationships,
        });
    }
    for table in &project.tables {
        files.push(TextFile {
            path: format!("{folder}/tables/{}.tmdl", table.file_name),
            text: table_text(table, &columns, measures.get(&table.id)),
        });
    }
    Plan {
        output: Output::Folder { files, data },
        untranslated,
        notes,
    }
}

/// The file that the user opens, and a report with one empty page.
fn report(base: &str) -> Vec<TextFile> {
    let folder = format!("{base}.Report");
    let definition = format!("{SCHEMAS}/item/report/definition");
    [
        (
            format!("{base}.pbip"),
            format!(
                r#"{{
  "$schema": "{SCHEMAS}/pbip/pbipProperties/1.0.0/schema.json",
  "version": "1.0",
  "artifacts": [
    {{
      "report": {{
        "path": {}
      }}
    }}
  ],
  "settings": {{
    "enableAutoRecovery": true
  }}
}}
"#,
                json(&folder)
            ),
        ),
        (
            format!("{folder}/definition.pbir"),
            format!(
                r#"{{
  "$schema": "{SCHEMAS}/item/report/definitionProperties/2.0.0/schema.json",
  "version": "4.0",
  "datasetReference": {{
    "byPath": {{
      "path": {}
    }}
  }}
}}
"#,
                json(&format!("../{base}.SemanticModel"))
            ),
        ),
        (
            format!("{folder}/definition/version.json"),
            format!(
                r#"{{
  "$schema": "{definition}/versionMetadata/1.0.0/schema.json",
  "version": "2.0.0"
}}
"#
            ),
        ),
        (
            format!("{folder}/definition/report.json"),
            format!(
                r#"{{
  "$schema": "{definition}/report/3.1.0/schema.json",
  "themeCollection": {{}}
}}
"#
            ),
        ),
        (
            format!("{folder}/definition/pages/pages.json"),
            format!(
                r#"{{
  "$schema": "{definition}/pagesMetadata/1.0.0/schema.json",
  "pageOrder": [
    "page1"
  ],
  "activePageName": "page1"
}}
"#
            ),
        ),
        (
            format!("{folder}/definition/pages/page1/page.json"),
            format!(
                r#"{{
  "$schema": "{definition}/page/2.0.0/schema.json",
  "name": "page1",
  "displayName": "Page 1",
  "displayOption": "FitToPage",
  "height": 720,
  "width": 1280
}}
"#
            ),
        ),
    ]
    .into_iter()
    .map(|(path, text)| TextFile { path, text })
    .collect()
}

/// The files of the semantic model without its tables and relationships.
fn semantic_model(project: &Project) -> Vec<TextFile> {
    let folder = format!("{}.SemanticModel", project.file_name);
    let tables: String = project
        .tables
        .iter()
        .map(|t| format!("ref table {}\n", name(&t.name)))
        .collect();
    let data = project.target.join("data").display().to_string();
    [
        (
            format!("{folder}/definition.pbism"),
            format!(
                r#"{{
  "$schema": "{SCHEMAS}/item/semanticModel/definitionProperties/1.0.0/schema.json",
  "version": "4.0",
  "settings": {{}}
}}
"#
            ),
        ),
        (
            format!("{folder}/definition/database.tmdl"),
            format!(
                "database {}\n\tcompatibilityLevel: 1567\n",
                name(&project.file_name)
            ),
        ),
        (
            format!("{folder}/definition/model.tmdl"),
            format!(
                "model Model\n\tculture: en-US\n\tdefaultPowerBIDataSourceVersion: powerBI_V3\n\tsourceQueryCulture: en-US\n\tdataAccessOptions\n\t\tlegacyRedirects\n\t\treturnErrorValuesAsNull\n\n{tables}"
            ),
        ),
        (
            format!("{folder}/definition/expressions.tmdl"),
            format!(
                "/// The folder with the data files. Change it if you move the project.\nexpression {FOLDER} = {} meta [IsParameterQuery=true, Type=\"Text\", IsParameterQueryRequired=true]\n\n\tannotation PBI_ResultType = Text\n",
                m_text(&data)
            ),
        ),
    ]
    .into_iter()
    .map(|(path, text)| TextFile { path, text })
    .collect()
}

/// The lines of the measures of each table.
fn measures(
    project: &Project,
    columns: &Columns,
    untranslated: &mut Vec<Untranslated>,
) -> HashMap<DatasetId, String> {
    // A measure must have a name that no other measure and no column of its table has.
    let mut used = HashSet::new();
    let names: HashSet<String> = project
        .measures
        .iter()
        .filter(|m| {
            let free = !columns.iter().any(|((table, _), column)| {
                *table == m.dataset && column.to_lowercase() == m.name.to_lowercase()
            });
            free && one_line(&m.name) == m.name && used.insert(m.name.to_lowercase())
        })
        .map(|m| m.name.clone())
        .collect();
    let mut found: HashMap<DatasetId, String> = HashMap::new();
    let mut seen = HashSet::new();
    for measure in &project.measures {
        let result = model::read(project, measure).and_then(|(table, value)| {
            if !names.contains(&measure.name) || !seen.insert(measure.name.clone()) {
                return Err("a column or another measure has the same name".to_owned());
            }
            let fields = Fields {
                project,
                table,
                columns,
                names: &names,
            };
            dax::write(&value, &fields)
        });
        match result {
            Ok(code) => {
                let mut lines = format!(
                    "\t/// {}\n\tmeasure {} = {code}\n",
                    one_line(&measure.formula),
                    name(&measure.name)
                );
                if let Some(format) = measure.format.as_ref().and_then(format_string) {
                    lines.push_str(&format!("\t\tformatString: {format}\n"));
                }
                lines.push('\n');
                found.entry(measure.dataset).or_default().push_str(&lines);
            }
            Err(reason) => untranslated.push(Untranslated {
                tool: "Power BI".to_owned(),
                item: format!("Measure {}", measure.name),
                reason: format!("{}.", sentence(&reason)),
            }),
        }
    }
    found
}

fn format_string(format: &NumberFormat) -> Option<String> {
    let digits = |other: u32| match format.decimals.unwrap_or(other).min(10) {
        0 => String::new(),
        n => format!(".{}", "0".repeat(n as usize)),
    };
    match format.style.as_str() {
        "number" => Some(format!("#,0{}", digits(0))),
        "percent" => Some(format!("0{}%", digits(1))),
        "currency" => {
            // A backslash writes the next character as it is.
            let symbol: String = one_line(format.symbol.as_deref().unwrap_or("$"))
                .chars()
                .flat_map(|c| ['\\', c])
                .collect();
            Some(format!("{symbol}#,0{}", digits(2)))
        }
        _ => None,
    }
}

fn relationships(
    project: &Project,
    columns: &Columns,
    untranslated: &mut Vec<Untranslated>,
    notes: &mut Vec<String>,
) -> String {
    let mut text = String::new();
    let mut active: Vec<(DatasetId, DatasetId)> = Vec::new();
    for (index, (link, unique, from, to)) in project.links().enumerate() {
        let title = format!(
            "{}.{} to {}.{}",
            from.name, link.from_column, to.name, link.to_column
        );
        if !unique || from.id == to.id {
            untranslated.push(Untranslated {
                tool: "Power BI".to_owned(),
                item: format!("Relationship {title}"),
                reason: format!(
                    "The column {} of {} has blank or repeated values. Power BI needs one row for each value.",
                    link.to_column, to.name
                ),
            });
            continue;
        }
        let end = |table: &Table, column: &String| {
            format!(
                "{}.{}",
                name(&table.name),
                name(&columns[&(table.id, column.clone())])
            )
        };
        text.push_str(&format!(
            "relationship 00000000-0000-4000-8000-{:012}\n",
            index + 1
        ));
        // Two ways between two tables are an error in Power BI.
        let mut with = active.clone();
        with.push((from.id, to.id));
        if two_ways(&with) {
            text.push_str("\tisActive: false\n");
            notes.push(format!(
                "The relationship {title} is not active, because there is another way between the tables."
            ));
        } else {
            active = with;
        }
        text.push_str(&format!(
            "\tfromColumn: {}\n\ttoColumn: {}\n\n",
            end(from, &link.from_column),
            end(to, &link.to_column)
        ));
    }
    text
}

/// Tells if there are two ways between two tables, or a circle.
fn two_ways(links: &[(DatasetId, DatasetId)]) -> bool {
    fn visit(
        links: &[(DatasetId, DatasetId)],
        at: DatasetId,
        seen: &mut HashSet<DatasetId>,
    ) -> bool {
        links
            .iter()
            .filter(|(from, _)| *from == at)
            .any(|(_, to)| !seen.insert(*to) || visit(links, *to, seen))
    }
    links
        .iter()
        .any(|(from, _)| visit(links, *from, &mut HashSet::from([*from])))
}

fn table_text(table: &Table, columns: &Columns, measures: Option<&String>) -> String {
    let mut text = String::new();
    if !table.description.is_empty() {
        text.push_str(&format!("/// {}\n", one_line(&table.description)));
    }
    text.push_str(&format!("table {}\n\n", name(&table.name)));
    if let Some(measures) = measures {
        text.push_str(measures);
    }
    let mut types = Vec::new();
    for column in &table.columns {
        let model_name = &columns[&(table.id, column.name.clone())];
        let (data_type, query_type, format) = match Kind::of(&column.data_type) {
            Some(Kind::Int) => ("int64", "Int64.Type", Some("0")),
            Some(Kind::Float) => ("double", "type number", None),
            Some(Kind::Bool) => ("boolean", "type logical", None),
            Some(Kind::Date) => ("dateTime", "type date", Some("yyyy-mm-dd")),
            Some(Kind::Datetime) => ("dateTime", "type datetime", Some("yyyy-mm-dd hh:nn:ss")),
            Some(Kind::Text) | None => ("string", "type text", None),
        };
        types.push(format!("{{{}, {query_type}}}", m_text(model_name)));
        if let Some(meaning) = table.meanings.get(&column.name).filter(|m| !m.is_empty()) {
            text.push_str(&format!("\t/// {}\n", one_line(meaning)));
        }
        text.push_str(&format!(
            "\tcolumn {}\n\t\tdataType: {data_type}\n",
            name(model_name)
        ));
        if let Some(format) = format {
            text.push_str(&format!("\t\tformatString: {format}\n"));
        }
        text.push_str(&format!(
            "\t\tsummarizeBy: {}\n\t\tsourceColumn: {}\n\n",
            if data_type == "double" { "sum" } else { "none" },
            property(model_name)
        ));
    }
    let lines = [
        "let".to_owned(),
        format!(
            "\tSource = Csv.Document(File.Contents({FOLDER} & {}), [Delimiter=\",\", Columns={}, Encoding=65001, QuoteStyle=QuoteStyle.Csv]),",
            m_text(&format!("\\{}.csv", table.file_name)),
            table.columns.len()
        ),
        "\tHeaders = Table.PromoteHeaders(Source, [PromoteAllScalars=true]),".to_owned(),
        "\tBlanks = Table.ReplaceValue(Headers, \"\", null, Replacer.ReplaceValue, Table.ColumnNames(Headers)),"
            .to_owned(),
        format!(
            "\tTypes = Table.TransformColumnTypes(Blanks, {{{}}}, \"en-US\")",
            types.join(", ")
        ),
        "in".to_owned(),
        "\tTypes".to_owned(),
    ];
    text.push_str(&format!(
        "\tpartition {} = m\n\t\tmode: import\n\t\tsource =\n",
        name(&table.name)
    ));
    for line in lines {
        text.push_str(&format!("\t\t\t\t{line}\n"));
    }
    text
}

/// The value of a text property. A text that starts with a quote needs quotes.
fn property(text: &str) -> String {
    if text.starts_with('"') {
        format!("\"{}\"", text.replace('"', "\"\""))
    } else {
        text.to_owned()
    }
}
