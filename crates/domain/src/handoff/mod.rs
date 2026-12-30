//! Takes a project to another tool (stage 33): the text files, the data files and the list of the
//! things that have no translation.
//!
//! This module makes a plan and reads no file. [`HandoffWriter`] writes the plan.

mod dax;
mod model;
mod pattern;
mod power_bi;
mod python;
mod quarto;
mod r;
mod script;
mod tableau;
mod term;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use datara_shared::ids::{DatasetId, DatasetVersionId};
use serde::{Deserialize, Serialize};

use crate::dataset::ExportFormat;
use crate::dataset::transform::{FillStrategy, Step, StepInputs};
use crate::error::DomainError;
use crate::import::ColumnInfo;

pub use script::Input;
pub use term::Kind;

/// A tool that can open a project.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Tool {
    PowerBi,
    Tableau,
    Excel,
    /// A Python script and an R script.
    Code,
    Quarto,
    Sqlite,
    /// One file for each table.
    Files,
}

impl Tool {
    #[must_use]
    pub const fn label(self) -> &'static str {
        match self {
            Self::PowerBi => "Power BI",
            Self::Tableau => "Tableau",
            Self::Excel => "Excel",
            Self::Code => "code",
            Self::Quarto => "Quarto",
            Self::Sqlite => "SQLite",
            Self::Files => "files",
        }
    }

    /// The extension of a tool that uses one file. The other tools use a folder.
    #[must_use]
    pub const fn extension(self) -> Option<&'static str> {
        match self {
            Self::Excel => Some("xlsx"),
            Self::Sqlite => Some("sqlite"),
            _ => None,
        }
    }
}

/// How a number of a measure looks.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct NumberFormat {
    /// `auto`, `number`, `percent` or `currency`.
    #[serde(default)]
    pub style: String,
    #[serde(default)]
    pub decimals: Option<u32>,
    #[serde(default)]
    pub symbol: Option<String>,
}

/// A measure of the model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModelMeasure {
    pub name: String,
    pub formula: String,
    /// The table that shows the measure.
    pub dataset: DatasetId,
    #[serde(default)]
    pub format: Option<NumberFormat>,
}

/// Many rows of `from` have the key of one row of `to`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Relationship {
    pub from: DatasetId,
    pub from_column: String,
    pub to: DatasetId,
    pub to_column: String,
}

/// A sentence group of the report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Finding {
    pub title: String,
    pub text: String,
}

/// The texts of the report.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Document {
    pub title: String,
    pub author: String,
    pub question: String,
    /// One text in each line.
    pub conclusions: String,
    pub limits: String,
    pub findings: Vec<Finding>,
}

/// What the user selected.
#[derive(Debug, Clone, Deserialize)]
pub struct HandoffRequest {
    pub tool: Tool,
    /// The format of the tool `files`.
    #[serde(default)]
    pub format: Option<ExportFormat>,
    /// The name of the project in the export.
    pub name: String,
    /// The folder where the export goes, or the file of a tool that uses one file. A check can
    /// have no path.
    #[serde(default)]
    pub path: Option<PathBuf>,
    pub tables: Vec<DatasetId>,
    #[serde(default)]
    pub relationships: Vec<Relationship>,
    #[serde(default)]
    pub measures: Vec<ModelMeasure>,
    /// The sentences of the steps of each version.
    #[serde(default)]
    pub texts: HashMap<DatasetVersionId, Vec<String>>,
    #[serde(default)]
    pub document: Document,
}

/// A step that made the current version of a table.
#[derive(Debug, Clone)]
pub struct Applied {
    pub step: Step,
    /// The sentence that tells what the step does.
    pub text: String,
    /// The columns before the step.
    pub before: Vec<ColumnInfo>,
    /// `true` if the step reads a version of another table with values that a later version hides.
    pub private_input: bool,
}

/// A table of the project.
#[derive(Debug, Clone)]
pub struct Table {
    pub id: DatasetId,
    pub name: String,
    pub description: String,
    /// The name of its files, without the extension.
    pub file_name: String,
    /// The name of the first file, without its folder.
    pub source: String,
    pub rows: Option<u64>,
    pub columns: Vec<ColumnInfo>,
    /// The descriptions of the columns, by name.
    pub meanings: HashMap<String, String>,
    /// The file of the current version.
    pub current: PathBuf,
    /// The file of the version before the first step.
    pub base: PathBuf,
    pub recipe: Vec<Applied>,
    /// The first steps that the exported data already has, up to the last step that hides values.
    pub hidden: usize,
}

/// A version of another table that a step reads.
#[derive(Debug, Clone)]
pub struct InputTable {
    pub input: Input,
    pub path: PathBuf,
}

/// All that a plan can use.
#[derive(Debug, Clone)]
pub struct Project {
    /// The name of the project, for the titles.
    pub name: String,
    /// The name of the files of the project.
    pub file_name: String,
    /// The full path of the export. Only Power BI needs it.
    pub target: PathBuf,
    pub tables: Vec<Table>,
    pub inputs: HashMap<DatasetVersionId, InputTable>,
    pub relationships: Vec<Relationship>,
    /// The relationships where each key of `to` has one row and no blank.
    pub unique: Vec<bool>,
    pub measures: Vec<ModelMeasure>,
    pub document: Document,
    pub format: ExportFormat,
}

impl Project {
    fn table(&self, id: DatasetId) -> Option<&Table> {
        self.tables.iter().find(|t| t.id == id)
    }

    /// The relationships between two tables of the export, with their unique key.
    fn links(&self) -> impl Iterator<Item = (&Relationship, bool, &Table, &Table)> {
        self.relationships
            .iter()
            .zip(&self.unique)
            .filter_map(|(link, unique)| {
                let (from, to) = (self.table(link.from)?, self.table(link.to)?);
                let has = |t: &Table, name: &str| t.columns.iter().any(|c| c.name == name);
                (has(from, &link.from_column) && has(to, &link.to_column))
                    .then_some((link, *unique, from, to))
            })
    }
}

/// Something that the other tool cannot show in the same way.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Untranslated {
    /// The tool or the language.
    pub tool: String,
    pub item: String,
    pub reason: String,
}

/// Rows to export: a stored version, or the result of steps on it.
#[derive(Debug, Clone)]
pub struct Extract {
    pub source: PathBuf,
    pub steps: Vec<Step>,
    pub inputs: StepInputs,
}

impl Extract {
    fn of(source: &Path) -> Self {
        Self {
            source: source.to_owned(),
            steps: Vec::new(),
            inputs: StepInputs::new(),
        }
    }
}

#[derive(Debug, Clone)]
pub struct TextFile {
    /// The path in the export, with `/`.
    pub path: String,
    pub text: String,
}

#[derive(Debug, Clone)]
pub struct DataFile {
    pub path: String,
    pub format: ExportFormat,
    pub rows: Extract,
}

#[derive(Debug, Clone)]
pub enum Sheet {
    Table(Extract),
    /// Texts. The first row has the names of the columns.
    Texts(Vec<Vec<String>>),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Index {
    pub table: String,
    pub column: String,
    pub unique: bool,
}

/// What the writer makes.
#[derive(Debug, Clone)]
pub enum Output {
    Folder {
        files: Vec<TextFile>,
        data: Vec<DataFile>,
    },
    Workbook(Vec<(String, Sheet)>),
    Database {
        tables: Vec<(String, Extract)>,
        indexes: Vec<Index>,
    },
}

/// An export that is ready to write.
#[derive(Debug, Clone)]
pub struct Plan {
    pub output: Output,
    pub untranslated: Vec<Untranslated>,
    /// What the user must know before the first use.
    pub notes: Vec<String>,
}

/// Reports the progress from 0 to 1 and the current part. An error stops the work.
pub type Progress = Arc<dyn Fn(f32, &str) -> Result<(), DomainError> + Send + Sync>;

/// The port that reads the types of the steps and writes an export.
pub trait HandoffWriter: Send + Sync {
    /// The columns before each step and after the last one. It does not run the steps.
    fn schemas(
        &self,
        rows: &Extract,
    ) -> impl Future<Output = Result<Vec<Vec<ColumnInfo>>, DomainError>> + Send;

    /// Tells if each value of a column is in one row and no value is blank. Case and the spaces at
    /// the end do not make two values different, because Power BI ignores them.
    fn is_key(
        &self,
        file: &Path,
        column: &str,
    ) -> impl Future<Output = Result<bool, DomainError>> + Send;

    /// Writes an export to `target`. A failure leaves nothing new there.
    fn write(
        &self,
        output: Output,
        target: &Path,
        progress: Progress,
    ) -> impl Future<Output = Result<(), DomainError>> + Send;
}

/// Makes the plan of an export.
#[must_use]
pub fn plan(tool: Tool, project: &Project) -> Plan {
    let mut plan = match tool {
        Tool::PowerBi => power_bi::plan(project),
        Tool::Tableau => tableau::plan(project),
        Tool::Excel => workbook(project),
        Tool::Code => code(project),
        Tool::Quarto => quarto::plan(project),
        Tool::Sqlite => database(project),
        Tool::Files => tables(project),
    };
    if let Output::Folder { files, .. } = &mut plan.output {
        let readme = readme(tool, project, &plan.untranslated, &plan.notes);
        files.push(TextFile {
            path: "README.md".to_owned(),
            text: readme,
        });
    }
    plan
}

/// The current version of each table in one format.
fn data_files(project: &Project, format: ExportFormat) -> Vec<DataFile> {
    project
        .tables
        .iter()
        .map(|table| DataFile {
            path: format!("data/{}.{}", table.file_name, format.extension()),
            format,
            rows: Extract::of(&table.current),
        })
        .collect()
}

fn code(project: &Project) -> Plan {
    let inputs: HashMap<DatasetVersionId, Input> = project
        .inputs
        .iter()
        .map(|(id, table)| (*id, table.input.clone()))
        .collect();
    let mut files = Vec::new();
    let mut untranslated = Vec::new();
    for (language, path) in [(&script::PYTHON, "analysis.py"), (&script::R, "analysis.R")] {
        let (text, missing) = script::write(language, &project.tables, &inputs);
        files.push(TextFile {
            path: path.to_owned(),
            text,
        });
        untranslated.extend(missing);
    }
    let mut data = Vec::new();
    let mut notes = vec![
        "The folder `data` has the original rows. They can have columns and values that a later step removes."
            .to_owned(),
        "To run the Python script, use pandas 2.2 or later with pyarrow. To run the R script, use dplyr 1.1 or later with arrow."
            .to_owned(),
    ];
    // Feather keeps the types, and pandas and R read its texts. Parquet of Polars has a text type
    // that pandas does not read.
    let feather = |path: String, rows: Extract| DataFile {
        path,
        format: ExportFormat::Feather,
        rows,
    };
    let mut known = HashSet::new();
    for table in &project.tables {
        // The rows after the first `count` steps.
        let after = |count: usize| {
            let mut steps: Vec<Step> = table.recipe[..count]
                .iter()
                .map(|applied| applied.step.clone())
                .collect();
            let mut sources = StepInputs::new();
            for (_, version) in steps.iter_mut().flat_map(Step::inputs) {
                if let Some((id, other)) =
                    version.and_then(|id| Some((id, project.inputs.get(&id)?)))
                {
                    sources.insert(id, other.path.clone());
                }
            }
            Extract {
                source: table.base.clone(),
                steps,
                inputs: sources,
            }
        };
        data.push(feather(
            format!("data/{}.feather", table.file_name),
            after(table.hidden),
        ));
        data.push(feather(
            format!("expected/{}.feather", table.file_name),
            Extract::of(&table.current),
        ));
        for (index, applied) in table.recipe.iter().enumerate().skip(table.hidden) {
            if let Some(reason) = script::as_data(applied) {
                notes.push(format!(
                    "The scripts read the result of step {} of {} from a file: {reason}.",
                    index + 1,
                    table.name
                ));
                data.push(feather(script::step_file(table, index), after(index + 1)));
                continue;
            }
            for (_, version) in applied.step.clone().inputs() {
                if let Some(other) = version.and_then(|id| project.inputs.get(&id))
                    && known.insert(other.input.file.clone())
                {
                    data.push(feather(other.input.file.clone(), Extract::of(&other.path)));
                }
            }
        }
        if table.hidden > 0 {
            notes.push(format!(
                "The data of {} already has the first {} steps, because they hide values.",
                table.name, table.hidden
            ));
        }
    }
    Plan {
        output: Output::Folder { files, data },
        untranslated,
        notes,
    }
}

fn workbook(project: &Project) -> Plan {
    let row = |cells: &[&str]| cells.iter().map(|c| (*c).to_owned()).collect::<Vec<_>>();
    let mut dictionary = vec![row(&["Table", "Column", "Type", "Description"])];
    let mut steps = vec![row(&["Table", "Step", "Action"])];
    for table in &project.tables {
        if !table.description.is_empty() {
            dictionary.push(row(&[&table.name, "", "", &table.description]));
        }
        for column in &table.columns {
            let meaning = table.meanings.get(&column.name).map_or("", String::as_str);
            dictionary.push(row(&[
                &table.name,
                &column.name,
                type_name(&column.data_type),
                meaning,
            ]));
        }
        steps.push(row(&[
            &table.name,
            "0",
            &format!("Import {}", table.source),
        ]));
        for (index, applied) in table.recipe.iter().enumerate() {
            steps.push(row(&[&table.name, &(index + 1).to_string(), &applied.text]));
        }
    }
    let names = sheet_names(
        project
            .tables
            .iter()
            .map(|t| t.name.as_str())
            .chain(["Dictionary", "Applied steps"]),
    );
    let sheets = project
        .tables
        .iter()
        .map(|t| Sheet::Table(Extract::of(&t.current)))
        .chain([Sheet::Texts(dictionary), Sheet::Texts(steps)]);
    Plan {
        output: Output::Workbook(names.into_iter().zip(sheets).collect()),
        untranslated: no_measures(project, "Excel", "a workbook has the tables and no data model"),
        notes: vec![
            "A whole number with more than 15 digits is text, because Excel changes its last digits."
                .to_owned(),
        ],
    }
}

fn database(project: &Project) -> Plan {
    let mut indexes = Vec::new();
    for (link, unique, from, to) in project.links() {
        for (table, column, unique) in [
            (to, &link.to_column, unique),
            (from, &link.from_column, false),
        ] {
            let known = indexes
                .iter()
                .any(|i: &Index| i.table == table.name && &i.column == column);
            if !known {
                indexes.push(Index {
                    table: table.name.clone(),
                    column: column.clone(),
                    unique,
                });
            }
        }
    }
    Plan {
        output: Output::Database {
            tables: project
                .tables
                .iter()
                .map(|t| (t.name.clone(), Extract::of(&t.current)))
                .collect(),
            indexes,
        },
        untranslated: no_measures(project, "SQLite", "a database file has no measures"),
        notes: vec!["The columns of a relationship have an index.".to_owned()],
    }
}

fn tables(project: &Project) -> Plan {
    let mut notes = Vec::new();
    if project.format == ExportFormat::Dta {
        notes.push(
            "SPSS and SAS also open Stata files. A name has 32 characters or less, and the label has the complete name."
                .to_owned(),
        );
    }
    let why = "a data file has no measures";
    Plan {
        output: Output::Folder {
            files: vec![],
            data: data_files(project, project.format),
        },
        untranslated: no_measures(project, project.format.label(), why),
        notes,
    }
}

fn no_measures(project: &Project, tool: &str, reason: &str) -> Vec<Untranslated> {
    project
        .measures
        .iter()
        .map(|m| Untranslated {
            tool: tool.to_owned(),
            item: format!("Measure {}", m.name),
            reason: format!("{}.", script::sentence(reason)),
        })
        .collect()
}

fn readme(tool: Tool, project: &Project, missing: &[Untranslated], notes: &[String]) -> String {
    let start = match tool {
        Tool::PowerBi => format!(
            "1. Open `{0}.pbip` with Power BI Desktop.\n\
             2. Select **Refresh** to read the data.\n\
             3. If you move this folder, change the parameter `DataFolder` in **Transform data** > **Edit parameters**.\n",
            project.file_name
        ),
        Tool::Tableau => format!(
            "1. Open `{}.tds` with Tableau Desktop.\n\
             2. If Tableau asks for a file, select the file with this name in the folder `data`.\n\
             3. Keep this folder complete.\n",
            project.file_name
        ),
        Tool::Code => "1. Run `python analysis.py` or `Rscript analysis.R`.\n\
             2. Read the tables in the folder `results`.\n"
            .to_owned(),
        Tool::Quarto => format!(
            "1. Install Quarto, Jupyter, pandas and pyarrow.\n2. Run `quarto render {}.qmd`.\n",
            project.file_name
        ),
        Tool::Excel | Tool::Sqlite | Tool::Files => {
            "1. Open the files of the folder `data`.\n".to_owned()
        }
    };
    let mut text = format!(
        "# {}\n\nDatara made this folder for {}.\n\n## Start\n\n{start}\n## Tables\n\n",
        quarto::plain(&project.name),
        tool.label()
    );
    for table in &project.tables {
        let rows = table
            .rows
            .map(|rows| format!(", {rows} rows"))
            .unwrap_or_default();
        text.push_str(&format!(
            "- {}{rows}, from {}\n",
            quarto::plain(&table.name),
            quarto::plain(&table.source)
        ));
    }
    if !notes.is_empty() {
        text.push_str("\n## Notes\n\n");
        for note in notes {
            text.push_str(&format!("- {}\n", script::one_line(note)));
        }
    }
    text.push_str("\n## Not translated\n\n");
    if missing.is_empty() {
        text.push_str("All the parts have a translation.\n");
    }
    for part in missing {
        text.push_str(&format!(
            "- {}: {}. {}\n",
            part.tool,
            quarto::plain(&part.item),
            quarto::plain(&part.reason)
        ));
    }
    text
}

/// The name of a type for a reader.
fn type_name(data_type: &str) -> &str {
    match Kind::of(data_type) {
        Some(Kind::Int) => "Whole number",
        Some(Kind::Float) => "Decimal number",
        Some(Kind::Text) => "Text",
        Some(Kind::Bool) => "True or false",
        Some(Kind::Date) => "Date",
        Some(Kind::Datetime) => "Date and time",
        None => data_type,
    }
}

/// Gives a number to each name that differs from an earlier name only in case.
pub fn unique_names<'a>(names: impl IntoIterator<Item = &'a str>) -> Vec<String> {
    distinct(names, usize::MAX, |number| format!(" ({number})"))
}

fn distinct<'a>(
    names: impl IntoIterator<Item = &'a str>,
    limit: usize,
    suffix: impl Fn(u32) -> String,
) -> Vec<String> {
    let mut used = HashSet::new();
    names
        .into_iter()
        .map(|name| {
            let cut = |limit: usize| name.chars().take(limit).collect::<String>();
            let mut found = cut(limit);
            let mut number = 2;
            while !used.insert(found.to_lowercase()) {
                let end = suffix(number);
                found = format!("{}{end}", cut(limit - end.len()));
                number += 1;
            }
            found
        })
        .collect()
}

/// Names that Excel accepts for sheets.
fn sheet_names<'a>(names: impl IntoIterator<Item = &'a str>) -> Vec<String> {
    let clean: Vec<String> = names
        .into_iter()
        .map(|name| {
            let name: String = name
                .chars()
                .map(|c| {
                    if c.is_control() || "[]:*?/\\".contains(c) {
                        ' '
                    } else if c.len_utf16() > 1 {
                        '_'
                    } else {
                        c
                    }
                })
                .take(31)
                .collect();
            match name.trim_matches(|c: char| c == '\'' || c.is_whitespace()) {
                "" => "Table".to_owned(),
                // Excel keeps this name for itself.
                name if name.eq_ignore_ascii_case("history") => format!("{name}_"),
                name => name.to_owned(),
            }
        })
        .collect();
    distinct(clean.iter().map(String::as_str), 31, |n| format!(" ({n})"))
}

/// Names that Windows, macOS and Linux accept for files, without an extension.
pub fn file_names<'a>(names: impl IntoIterator<Item = &'a str>) -> Vec<String> {
    let clean: Vec<String> = names
        .into_iter()
        .map(|name| {
            let name: String = name
                .chars()
                .map(|c| {
                    if c.is_control() || "<>:\"/\\|?*#%[]".contains(c) {
                        '_'
                    } else {
                        c
                    }
                })
                .take(60)
                .collect();
            let name = name.trim_matches(|c: char| c == '.' || c.is_whitespace());
            let first = name.split('.').next().unwrap_or_default().to_lowercase();
            let device = matches!(first.as_str(), "con" | "prn" | "aux" | "nul")
                || (first.len() == 4
                    && (first.starts_with("com") || first.starts_with("lpt"))
                    && first.ends_with(|c: char| c.is_ascii_digit()));
            match name {
                "" => "table".to_owned(),
                name if device => format!("_{name}"),
                name => name.to_owned(),
            }
        })
        .collect();
    distinct(clean.iter().map(String::as_str), 60, |n| format!("_{n}"))
}

/// A sentence about a step that shows no value of the table. Use it for the steps before the values
/// are hidden.
#[must_use]
pub fn safe_text(step: &Step, text: &str) -> String {
    match step {
        Step::Filter { column, .. } => format!("Keep some rows by {column}"),
        Step::Replace { column, .. } | Step::MapValues { column, .. } => {
            format!("Change some values of {column}")
        }
        Step::BlankValues { column, .. } => format!("Make some values of {column} blank"),
        Step::FillNull {
            column,
            strategy: FillStrategy::Value,
            ..
        } => format!("Fill the blanks of {column} with a value"),
        Step::AddColumn { name, .. } => format!("Calculate the column {name}"),
        Step::Aggregate { .. } => "Group the rows".to_owned(),
        Step::Pivot { column, .. } => format!("Make one column for each value of {column}"),
        Step::Encode { column, .. } => format!("Change the values of {column} to codes"),
        Step::Extract { column, .. } => format!("Get a part of the text of {column}"),
        Step::ReplacePattern { column, .. } => format!("Change a part of the text of {column}"),
        Step::Sql { .. } => "Run a SQL query".to_owned(),
        _ => text.to_owned(),
    }
}

#[cfg(test)]
mod tests;
