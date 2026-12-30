use std::collections::HashMap;

use super::*;

fn column(name: &str, data_type: &str) -> ColumnInfo {
    ColumnInfo {
        name: name.into(),
        data_type: data_type.into(),
    }
}

fn table(name: &str, columns: Vec<ColumnInfo>) -> Table {
    Table {
        id: DatasetId::new(),
        name: name.into(),
        description: String::new(),
        file_name: file_names([name]).remove(0),
        source: "sales.csv".into(),
        rows: Some(5),
        columns,
        meanings: HashMap::new(),
        current: PathBuf::from("current.parquet"),
        base: PathBuf::from("base.parquet"),
        recipe: vec![],
        hidden: 0,
    }
}

/// Two tables with a relationship. Their names have the signs that need care in each format.
fn project() -> Project {
    let mut sales = table(
        "Año's [ventas]",
        vec![
            column("Producto", "String"),
            column("Precio & \"IVA\"", "Float64"),
            column("Unidades", "Int64"),
            column("Fecha", "Date"),
            column("a]b=c", "Boolean"),
        ],
    );
    sales
        .meanings
        .insert("Unidades".into(), "The units\nof a sale".into());
    let products = table(
        "Productos",
        vec![
            column("Producto", "String"),
            column("producto", "Int64"),
            column("Costo", "Float64"),
        ],
    );
    let link = Relationship {
        from: sales.id,
        from_column: "Producto".into(),
        to: products.id,
        to_column: "Producto".into(),
    };
    Project {
        name: "Ventas *2026*".into(),
        file_name: "Ventas 2026".into(),
        target: PathBuf::from("C:\\exports\\Ventas 2026"),
        tables: vec![sales, products],
        inputs: HashMap::new(),
        relationships: vec![link],
        unique: vec![true],
        measures: vec![],
        document: Document::default(),
        format: ExportFormat::Csv,
    }
}

fn with_measures(measures: &[(&str, &str)]) -> Project {
    let mut project = project();
    let dataset = project.tables[0].id;
    project.measures = measures
        .iter()
        .map(|(name, formula)| ModelMeasure {
            name: (*name).into(),
            formula: (*formula).into(),
            dataset,
            format: None,
        })
        .collect();
    project
}

fn file<'a>(plan: &'a Plan, end: &str) -> &'a str {
    let Output::Folder { files, .. } = &plan.output else {
        panic!("the output is a folder");
    };
    let found = files.iter().find(|f| f.path.ends_with(end));
    &found.unwrap_or_else(|| panic!("no file {end}")).text
}

/// The DAX of one measure, or the reason why it has none.
fn dax(formula: &str) -> std::result::Result<String, String> {
    let plan = plan(Tool::PowerBi, &with_measures(&[("M", formula)]));
    if let Some(missing) = plan.untranslated.first() {
        return Err(missing.reason.clone());
    }
    let text = file(&plan, "ventas_.tmdl");
    let line = text.lines().find(|l| l.starts_with("\tmeasure M = "));
    Ok(line.unwrap()["\tmeasure M = ".len()..].to_owned())
}

#[test]
fn a_measure_becomes_dax_with_the_same_blanks() {
    let table = "'Año''s [ventas]'";
    let units = format!("{table}[Unidades]");
    let price = format!("{table}[Precio & \"IVA\"]");
    for (formula, expected) in [
        ("SUM([Unidades])", format!("SUM({units})")),
        // Spanish names and separators of Excel.
        (
            "SUMA([Unidades]) / CONTAR([Unidades])",
            format!("DIVIDE(SUM({units}), COUNTA({units}))"),
        ),
        ("COUNTROWS()", format!("COUNTROWS({table})")),
        (
            "DISTINCTCOUNT([Producto])",
            format!("DISTINCTCOUNTNOBLANK({table}[Producto])"),
        ),
        // A sum has no blank in Datara, so the second value never shows.
        (
            "COALESCE(SUM([Unidades]), 9)",
            format!("(SUM({units}) + 0)"),
        ),
        // An average can be blank, and then the difference is blank. DAX reads a blank as 0.
        (
            "AVERAGE([Unidades]) - 1",
            format!("IF(ISBLANK(AVERAGE({units})), BLANK(), (AVERAGE({units}) - 1))"),
        ),
        (
            "SUMX('Año''s [ventas]', [Unidades] * [Precio & \"IVA\"])",
            format!("SUMX({table}, ({units} * {price}))"),
        ),
        // A name with a bracket.
        (
            "CALCULATE(SUM([Unidades]), [a]]b=c] = TRUE())",
            format!(
                "SUMX(FILTER({table}, (NOT (ISBLANK({table}[a]]b=c])) && {table}[a]]b=c] = TRUE())), {units})"
            ),
        ),
    ] {
        assert_eq!(dax(formula), Ok(expected), "{formula}");
    }
}

#[test]
fn a_measure_without_an_exact_translation_is_in_the_list_with_its_reason() {
    for formula in [
        "MAX([Producto])",
        "SQRT(SUM([Unidades]))",
        "SUM([Missing])",
        "CALCULATE(SUM([Unidades]), [Producto] < \"b\")",
        "SUM([Unidades]) ^ 0.5",
        "RANKX([Unidades])",
        "SUM(",
    ] {
        let reason = dax(formula).unwrap_err();
        assert!(reason.ends_with('.'), "{formula}: {reason}");
        assert!(
            reason.starts_with(char::is_uppercase),
            "{formula}: {reason}"
        );
    }
    // The name of a column of the same table is not free, and a measure that uses it stops too.
    let plan = plan(
        Tool::PowerBi,
        &with_measures(&[
            ("unidades", "COUNTROWS()"),
            ("Good", "COUNTROWS() * 2"),
            ("Bad", "MAX([Producto])"),
        ]),
    );
    let missing: Vec<&str> = plan.untranslated.iter().map(|u| u.item.as_str()).collect();
    assert_eq!(missing, ["Measure unidades", "Measure Bad"]);
    let readme = file(&plan, "README.md");
    assert!(readme.contains("- Power BI: Measure Bad."), "{readme}");
}

#[test]
fn a_power_bi_project_has_the_files_and_the_rules_of_the_format() {
    let plan = plan(
        Tool::PowerBi,
        &with_measures(&[("Total", "SUM([Unidades])")]),
    );
    let Output::Folder { files, data } = &plan.output else {
        panic!("the output is a folder");
    };
    for f in files
        .iter()
        .filter(|f| !f.path.ends_with(".tmdl") && !f.path.ends_with(".md"))
    {
        let json: serde_json::Value = serde_json::from_str(&f.text).unwrap();
        let schema = json["$schema"].as_str().unwrap();
        assert!(
            schema.starts_with("https://developer.microsoft.com/json-schemas/fabric/"),
            "{schema}"
        );
    }
    let pbip: serde_json::Value = serde_json::from_str(file(&plan, "Ventas 2026.pbip")).unwrap();
    assert_eq!(pbip["artifacts"][0]["report"]["path"], "Ventas 2026.Report");
    let pbir: serde_json::Value = serde_json::from_str(file(&plan, "definition.pbir")).unwrap();
    assert_eq!(
        pbir["datasetReference"]["byPath"]["path"],
        "../Ventas 2026.SemanticModel"
    );

    let model = file(&plan, "model.tmdl");
    assert!(model.contains("\nref table 'Año''s [ventas]'\nref table Productos\n"));
    let relationships = file(&plan, "relationships.tmdl");
    assert!(
        relationships
            .contains("\tfromColumn: 'Año''s [ventas]'.Producto\n\ttoColumn: Productos.Producto\n")
    );
    let sales = file(&plan, "ventas_.tmdl");
    assert!(
        sales.starts_with("table 'Año''s [ventas]'\n\n\t/// SUM([Unidades])\n\tmeasure Total = ")
    );
    assert!(sales.contains("\t/// The units of a sale\n\tcolumn Unidades\n\t\tdataType: int64\n"));
    assert!(sales.contains("\tcolumn 'a]b=c'\n\t\tdataType: boolean\n"));
    assert!(sales.contains("\t\tsourceColumn: Precio & \"IVA\"\n"));
    assert!(sales.contains("{\"Precio & \"\"IVA\"\"\", type number}"));
    // Names that differ only in case are one name for Power BI, so the data has another header.
    let products = file(&plan, "Productos.tmdl");
    assert!(products.contains("\tcolumn 'producto (2)'\n"));
    assert_eq!(
        data[1].rows.steps,
        [Step::Rename {
            from: "producto".into(),
            to: "producto (2)".into()
        }]
    );
    // TMDL has one tab for each level, and an object starts at the level of its parent plus one.
    for f in files.iter().filter(|f| f.path.ends_with(".tmdl")) {
        let mut before = 0;
        for line in f.text.lines().filter(|l| !l.is_empty()) {
            let level = line.len() - line.trim_start_matches('\t').len();
            assert!(
                !line.starts_with(' ') && !line.ends_with([' ', '\t']),
                "{line:?}"
            );
            // The code of a partition is one level deeper than its properties.
            assert!(
                level <= before + 1 || line.trim() == "let",
                "{}: {line}",
                f.path
            );
            before = level;
        }
    }
    // The only full path is the parameter of the data folder.
    let with_path: Vec<&str> = files
        .iter()
        .filter(|f| f.text.contains("exports"))
        .map(|f| f.path.as_str())
        .collect();
    assert_eq!(
        with_path,
        ["Ventas 2026.SemanticModel/definition/expressions.tmdl"]
    );
}

#[test]
fn power_bi_gets_only_relationships_that_it_accepts() {
    let mut project = project();
    project.unique = vec![false];
    let plan = plan(Tool::PowerBi, &project);
    assert!(plan.untranslated[0].reason.contains("repeated"));
    let Output::Folder { files, .. } = &plan.output else {
        panic!("the output is a folder");
    };
    assert!(!files.iter().any(|f| f.path.ends_with("relationships.tmdl")));
}

#[test]
fn tableau_gets_calculated_fields_and_one_way_between_two_tables() {
    let mut project = with_measures(&[
        ("Total", "SUM([Unidades]) / COUNTROWS()"),
        (
            "Mean of paid",
            "CALCULATE(AVERAGE([Precio & \"IVA\"]), [a]]b=c] = TRUE())",
        ),
        ("First", "MIN([Producto])"),
    ]);
    let again = project.relationships[0].clone();
    project.relationships.push(again);
    project.unique.push(true);
    let plan = plan(Tool::Tableau, &project);
    let missing: Vec<&str> = plan.untranslated.iter().map(|u| u.item.as_str()).collect();
    assert_eq!(missing.len(), 2, "{missing:?}");
    assert!(missing[0].starts_with("Relationship "));
    assert_eq!(missing[1], "Measure First");
    let tds = file(&plan, "Ventas 2026.tds");
    let rows = "ZN(SUM((IF ISNULL([Producto]) THEN 1 ELSE 1 END)))";
    assert!(
        tds.contains(&format!(
            "formula='(IF {0} &lt;&gt; 0 THEN ZN(SUM([Unidades])) / {0} END)'",
            rows
        )),
        "{tds}"
    );
    assert!(
        tds.contains("formula='AVG(IF ([a)b=c] = TRUE) THEN [Precio &amp; &quot;IVA&quot;] END)'")
    );
    assert!(tds.contains("<column caption='a]b=c' datatype='boolean' name='[a)b=c]'"));
    // The column of the second table with the same name has the name of its file.
    assert!(tds.contains("<expression op='[Producto (Productos.csv)]' />"));
    assert!(!tds.contains("exports"));
}

#[test]
fn a_document_shows_the_texts_and_no_text_becomes_code() {
    let mut project = project();
    project.document = Document {
        title: "Sales: \"2026\"".into(),
        question: "Why?\n```{python}\nimport os".into(),
        findings: vec![Finding {
            title: "Price".into(),
            text: "• The *best* one is {{< meta x >}}.\n• 1. Second".into(),
        }],
        ..Document::default()
    };
    project.tables[0].recipe = vec![Applied {
        step: Step::Limit { rows: 5 },
        text: "Keep the first 5 rows".into(),
        before: vec![],
        private_input: false,
    }];
    let plan = plan(Tool::Quarto, &project);
    let text = file(&plan, ".qmd");
    assert!(text.starts_with("---\ntitle: \"Sales: \\\"2026\\\"\"\n"));
    assert!(text.contains("\\`\\`\\`\\{python\\}"));
    assert!(text.contains("- The \\*best\\* one is \\{\\{\\< meta x \\>\\}\\}.\n- 1\\. Second\n"));
    assert!(text.contains("### Steps of Año's \\[ventas\\]\n\n1. Keep the first 5 rows\n"));
    // Only the cells of Datara are code.
    assert_eq!(text.matches("\n```{python}\n").count(), 3);
}

#[test]
fn a_script_stops_at_a_step_without_a_translation() {
    let mut project = project();
    let before = project.tables[0].columns.clone();
    let applied = |step: Step, text: &str| Applied {
        step,
        text: text.into(),
        before: before.clone(),
        private_input: false,
    };
    project.tables[0].recipe = vec![
        applied(Step::Limit { rows: 5 }, "Keep 5 rows\nimport os"),
        applied(
            Step::Sql {
                query: "SELECT * FROM data".into(),
                tables: vec![],
            },
            "Run a query",
        ),
        applied(
            Step::Partition {
                from: 0,
                to: 80,
                seed: 1,
                by: vec![],
            },
            "Keep a random part",
        ),
    ];
    let plan = plan(Tool::Code, &project);
    let tools: Vec<&str> = plan.untranslated.iter().map(|u| u.tool.as_str()).collect();
    assert_eq!(tools, ["Python", "R"]);
    let python = file(&plan, "analysis.py");
    // A line break in a sentence does not end its comment.
    assert!(python.contains("\n# 1. Keep 5 rows import os\ndf = df.head(5)\n"));
    assert!(python.contains("\nraise NotImplementedError(\"Step 2 of "));
    assert!(file(&plan, "analysis.R").contains("\nstop(\"Step 2 of "));
    // The random rows come from a file, and the notes tell it.
    let Output::Folder { data, .. } = &plan.output else {
        panic!("the output is a folder");
    };
    assert!(
        data.iter()
            .any(|d| d.path.ends_with("_step_3.feather") && d.rows.steps.len() == 3)
    );
    assert!(
        plan.notes
            .iter()
            .any(|n| n.contains("step 3") && n.contains("random"))
    );
    // The table with a stop is the last one, so the other tables have a result.
    let stop = python.find("NotImplementedError").unwrap();
    assert!(python.find("results/Productos.parquet").unwrap() < stop);
}

#[test]
fn hidden_values_never_go_to_an_export() {
    let mask = Step::Mask {
        column: "Producto".into(),
        how: crate::dataset::transform::MaskMode::Code,
        key: Some("the secret key".into()),
    };
    let filter = Step::Replace {
        column: "Producto".into(),
        from: "Ana García".into(),
        to: None,
    };
    let sentence = safe_text(&filter, "Replace \"Ana García\" with a blank");
    assert_eq!(sentence, "Change some values of Producto");
    for tool in [Tool::PowerBi, Tool::Tableau, Tool::Code, Tool::Quarto] {
        let mut project = project();
        let before = project.tables[0].columns.clone();
        project.tables[0].hidden = 2;
        project.tables[0].recipe = [
            (filter.clone(), sentence.as_str()),
            (mask.clone(), "Hide Producto"),
        ]
        .into_iter()
        .map(|(step, text)| Applied {
            step,
            text: text.into(),
            before: before.clone(),
            private_input: false,
        })
        .collect();
        let plan = plan(tool, &project);
        let Output::Folder { files, data } = &plan.output else {
            panic!("the output is a folder");
        };
        for f in files {
            assert!(
                !f.text.contains("García") && !f.text.contains("secret"),
                "{}",
                f.path
            );
        }
        // A file reads the current version, or the first version with the steps that hide values.
        for d in data {
            assert!(
                d.rows.source != Path::new("base.parquet")
                    || d.rows.steps.len() == 2
                    || d.path.contains("Productos")
            );
        }
    }
}

#[test]
fn names_are_safe_and_unique_in_each_place() {
    assert_eq!(
        sheet_names([
            "a/b:c",
            "A b c",
            "'x'",
            "history",
            "",
            &"n".repeat(40),
            &"N".repeat(35)
        ]),
        [
            "a b c".to_owned(),
            "A b c (2)".to_owned(),
            "x".to_owned(),
            "history_".to_owned(),
            "Table".to_owned(),
            "n".repeat(31),
            format!("{} (2)", "N".repeat(27)),
        ]
    );
    assert_eq!(
        file_names(["../up", "CON", "ventas.", "Ventas", "a%b", "Año 1"]),
        ["_up", "_CON", "ventas", "Ventas_2", "a_b", "Año 1"]
    );
}

#[test]
fn a_hostile_name_does_not_start_a_line_in_any_file() {
    const BAD: &str = "a\"\"\"'`=\\\nEVIL\r\u{2028}EVIL`r system('x')`<script>";
    let mut project = with_measures(&[(BAD, "SUM([Unidades])")]);
    project.name = BAD.into();
    project.document = Document {
        title: BAD.into(),
        author: BAD.into(),
        question: BAD.replace('\n', " ").replace('\r', " "),
        ..Document::default()
    };
    let sales = &mut project.tables[0];
    sales.name = BAD.into();
    sales.description = BAD.into();
    sales.columns[0].name = BAD.into();
    project.relationships[0].from_column = BAD.into();
    let before = sales.columns.clone();
    sales.recipe = vec![Applied {
        step: Step::Rename {
            from: BAD.into(),
            to: BAD.into(),
        },
        text: BAD.into(),
        before,
        private_input: false,
    }];
    for tool in [Tool::PowerBi, Tool::Tableau, Tool::Code, Tool::Quarto] {
        let plan = plan(tool, &project);
        let Output::Folder { files, .. } = &plan.output else {
            panic!("the output is a folder");
        };
        for file in files {
            let broken = file
                .text
                .split(['\n', '\r', '\u{2028}'])
                .find(|line| line.trim_start().starts_with("EVIL"));
            assert_eq!(broken, None, "{}", file.path);
            if file.path.ends_with(".qmd") {
                assert!(!file.text.contains("<script>"), "{}", file.text);
                assert!(
                    !file.text.replace("\\`", "").contains("`r "),
                    "{}",
                    file.text
                );
            }
        }
    }
}
