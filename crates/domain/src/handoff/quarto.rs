//! Writes a Quarto document (`.qmd`) with the question, the method, the findings and code cells.

use super::script::one_line;
use super::{Output, Plan, Project, TextFile, data_files, no_measures};
use crate::dataset::ExportFormat;

/// A text without the signs of Markdown. It has one line.
pub(super) fn plain(text: &str) -> String {
    let text = one_line(text);
    let mut out = String::new();
    // A digit with a dot, or one of these signs, starts a list or a title.
    let digits = text.chars().take_while(char::is_ascii_digit).count();
    for (index, c) in text.chars().enumerate() {
        let sign = "\\`*_{}[]<>#|$@~^&".contains(c);
        let start = index == 0 && "-+=:%".contains(c);
        let number = digits > 0 && index == digits && matches!(c, '.' | ')');
        if sign || start || number {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// A text of the user. Each line is a paragraph, or a point of a list.
fn paragraphs(text: &str) -> String {
    let mut out = String::new();
    let mut list = false;
    for line in text.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let point = ["• ", "- ", "* "]
            .iter()
            .find_map(|sign| line.strip_prefix(sign));
        if list && point.is_none() {
            out.push('\n');
        }
        match point {
            Some(point) => out.push_str(&format!("- {}\n", plain(point))),
            None => out.push_str(&format!("{}\n\n", plain(line))),
        }
        list = point.is_some();
    }
    if list {
        out.push('\n');
    }
    out
}

/// A text of YAML in quotes.
fn yaml(text: &str) -> String {
    let text = one_line(text).replace('\\', "\\\\").replace('"', "\\\"");
    format!("\"{text}\"")
}

pub(super) fn plan(project: &Project) -> Plan {
    let document = &project.document;
    let title = match document.title.trim() {
        "" => &project.name,
        title => title,
    };
    // Quarto reads the title and the author as Markdown.
    let mut text = format!("---\ntitle: {}\n", yaml(&plain(title)));
    if !document.author.trim().is_empty() {
        text.push_str(&format!("author: {}\n", yaml(&plain(&document.author))));
    }
    text.push_str(
        "format:\n  html:\n    toc: true\n    embed-resources: true\nexecute:\n  echo: false\njupyter: python3\n---\n\n",
    );
    let mut section = |title: &str, body: String| {
        if !body.trim().is_empty() {
            text.push_str(&format!("## {title}\n\n{}\n\n", body.trim_end()));
        }
    };
    section("Question", paragraphs(&document.question));
    let sources: String = project
        .tables
        .iter()
        .map(|table| {
            let rows = table
                .rows
                .map(|rows| format!(", {rows} rows"))
                .unwrap_or_default();
            let about = match one_line(&table.description).as_str() {
                "" => String::new(),
                about => format!(". {}", plain(about)),
            };
            format!(
                "- **{}**: {}{rows}, {} columns{about}\n",
                plain(&table.name),
                plain(&table.source),
                table.columns.len()
            )
        })
        .collect();
    section("Data sources", sources);
    let mut method = String::new();
    for table in project.tables.iter().filter(|t| !t.recipe.is_empty()) {
        method.push_str(&format!("### Steps of {}\n\n", plain(&table.name)));
        for (index, applied) in table.recipe.iter().enumerate() {
            method.push_str(&format!("{}. {}\n", index + 1, plain(&applied.text)));
        }
        method.push('\n');
    }
    section("Method", method);
    let findings: String = document
        .findings
        .iter()
        .map(|finding| {
            format!(
                "### {}\n\n{}",
                plain(&finding.title),
                paragraphs(&finding.text)
            )
        })
        .collect();
    section("Findings", findings);
    let mut summary = String::from("```{python}\nimport pandas as pd\n```\n\n");
    for table in &project.tables {
        summary.push_str(&format!(
            "### {}\n\n```{{python}}\ntable = pd.read_parquet({})\ntable.describe(include=\"all\").transpose()\n```\n\n",
            plain(&table.name),
            super::python::text(&format!("data/{}.parquet", table.file_name))
        ));
    }
    section("Tables", summary);
    section("Conclusions", paragraphs(&document.conclusions));
    section("Limits", paragraphs(&document.limits));
    Plan {
        output: Output::Folder {
            files: vec![TextFile {
                path: format!("{}.qmd", project.file_name),
                text,
            }],
            data: data_files(project, ExportFormat::Parquet),
        },
        untranslated: no_measures(
            project,
            "Quarto",
            "the document has the tables and the findings, and no data model",
        ),
        notes: vec![
            "The document reads the tables in the folder `data` when Quarto makes the report."
                .to_owned(),
        ],
    }
}
