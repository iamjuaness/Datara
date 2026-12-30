//! Exports to other tools (stage 33). The tests read each format again with other programs: Python
//! with the worker environment, and calamine for Excel. They run when `uv` is installed. CI
//! installs `uv`.

#![allow(clippy::unwrap_used, reason = "a test helper can stop the test")]

use std::collections::HashMap;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

use calamine::{Data, Reader, Xlsx, open_workbook};
use datara_domain::dataset::ExportFormat;
use datara_domain::dataset::transform::{Step, StepInputs};
use datara_domain::handoff::{
    Applied, DataFile, Document, Extract, HandoffWriter, Input, InputTable, Output, Project, Sheet,
    Table, Tool, plan,
};
use datara_infrastructure::polars::PolarsDatasetReader;
use datara_shared::ids::{DatasetId, DatasetVersionId};
use polars::prelude::*;
use serde_json::{Value, json};

/// Runs Python with the packages of the worker. `false` if `uv` is not installed.
fn python(folder: &Path, args: &[&str]) -> bool {
    let worker = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../runtimes/python/worker");
    let found = Command::new("uv")
        .args(["run", "--frozen", "--no-dev", "--project"])
        .arg(worker)
        .arg("python")
        .args(args)
        .env(
            "UV_PROJECT_ENVIRONMENT",
            Path::new(env!("CARGO_TARGET_TMPDIR")).join("handoff-env"),
        )
        .env("PYTHONUTF8", "1")
        .current_dir(folder)
        .output();
    let Ok(output) = found else {
        eprintln!("skipped: uv is not installed");
        return false;
    };
    assert!(
        output.status.success(),
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    true
}

async fn write(output: Output, target: &Path) {
    PolarsDatasetReader::default()
        .write(output, target, Arc::new(|_, _| Ok(())))
        .await
        .unwrap();
}

fn parquet(path: &Path, mut df: DataFrame) {
    ParquetWriter::new(File::create(path).unwrap())
        .finish(&mut df)
        .unwrap();
}

fn step(value: Value) -> Step {
    serde_json::from_value(value.clone()).unwrap_or_else(|e| panic!("{value}: {e}"))
}

/// A table with its steps. The engine makes the current version.
async fn table(
    root: &Path,
    name: &str,
    base: DataFrame,
    steps: Vec<Step>,
    inputs: &StepInputs,
) -> Table {
    let reader = PolarsDatasetReader::default();
    let base_file = root.join(format!("{name}_base.parquet"));
    parquet(&base_file, base);
    let rows = Extract {
        source: base_file.clone(),
        steps: steps.clone(),
        inputs: inputs.clone(),
    };
    let mut schemas = reader.schemas(&rows).await.unwrap();
    let columns = schemas.pop().unwrap();
    let folder = root.join(format!("{name}_current"));
    write(
        Output::Folder {
            files: vec![],
            data: vec![DataFile {
                path: "current.parquet".into(),
                format: ExportFormat::Parquet,
                rows,
            }],
        },
        &folder,
    )
    .await;
    Table {
        id: DatasetId::new(),
        name: name.into(),
        description: String::new(),
        file_name: name.into(),
        source: format!("{name}.csv"),
        rows: None,
        columns,
        meanings: HashMap::new(),
        current: folder.join("current.parquet"),
        base: base_file,
        recipe: steps
            .into_iter()
            .zip(schemas)
            .map(|(step, before)| Applied {
                text: "A step".into(),
                step,
                before,
                private_input: false,
            })
            .collect(),
        hidden: 0,
    }
}

fn sales() -> DataFrame {
    df!(
        "city" => [" Cali", "cali", "Pasto ", "Bogotá", "Bogotá", "Pasto", "Cali", "=1+1"],
        "product" => ["Coffee", "Tea", "Coffee", "Cocoa", "Tea", "Coffee", "Coffee", "Tea"],
        "qty" => [Some(3_i64), None, Some(5), Some(2), Some(7), Some(1), Some(3), Some(4)],
        "price" => [Some(4.5), Some(2.0), None, Some(8.25), Some(2.0), Some(4.5), Some(4.5), Some(2.5)],
        "sold" => ["01/02/2026", "15/02/2026", "03/03/2026", "bad", "20/03/2026", "01/04/2026", "01/02/2026", "30/04/2026"],
        "amount" => ["1.234,5", "(12)", "$ 7", "45%", "", "3", "1.234,5", "x"],
    )
    .unwrap()
}

#[test]
fn the_python_script_gives_the_tables_of_the_engine() {
    // The same stack as the threads of the app.
    tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .thread_stack_size(8 * 1024 * 1024)
        .build()
        .unwrap()
        .block_on(script_and_engine());
}

async fn script_and_engine() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();

    let products = root.join("products.parquet");
    let columns = df!(
        "product" => ["Coffee", "Tea"],
        "cost" => [1.5, 0.5],
    )
    .unwrap();
    parquet(&products, columns);
    let products_id = DatasetId::new();
    let version = DatasetVersionId::new();
    let inputs = StepInputs::from([(version, products.clone())]);

    let rows = vec![
        step(json!({"op": "trim", "column": "city"})),
        step(json!({"op": "change_case", "column": "city", "case": "lower"})),
        step(json!({"op": "parse_date", "column": "sold", "format": "%d/%m/%Y"})),
        step(json!({"op": "parse_number", "column": "amount", "decimal_comma": true})),
        step(json!({"op": "fill_null", "column": "qty", "strategy": "median"})),
        step(json!({"op": "fill_null", "column": "price", "strategy": "mean", "by": ["product"]})),
        step(json!({"op": "add_column", "name": "total", "formula": "[qty] * [price]"})),
        step(
            json!({"op": "add_column", "name": "size", "formula": "IF([total] > 10, \"big\", \"small\")"}),
        ),
        step(
            json!({"op": "filter", "column": "qty", "condition": "greater_or_equal", "value": "2"}),
        ),
        step(
            json!({"op": "window", "name": "rank", "function": "rank", "column": "total", "by": ["product"], "descending": true}),
        ),
        step(
            json!({"op": "window", "name": "moving", "function": "moving_average", "column": "total", "size": 2}),
        ),
        step(
            json!({"op": "bin", "column": "total", "name": "range", "method": "edges", "edges": ["5", "15"]}),
        ),
        step(json!({"op": "scale", "column": "price", "how": "standard", "name": "price_z"})),
        step(json!({"op": "split", "column": "product", "separator": "o", "parts": 2})),
        step(
            json!({"op": "encode", "column": "size", "how": "one_hot", "values": ["big", "small"]}),
        ),
        step(
            json!({"op": "join", "dataset_id": products_id, "version_id": version, "how": "left",
            "on": [{"left": "product", "right": "product"}]}),
        ),
        step(json!({"op": "sort", "column": "total", "descending": true})),
        step(json!({"op": "add_index", "name": "n"})),
    ];
    let groups = vec![
        step(json!({"op": "dedupe", "columns": ["city", "product", "qty"]})),
        step(
            json!({"op": "aggregate", "by": ["product"], "aggregations": [
                {"function": "count"},
                {"function": "sum", "column": "qty"},
                {"function": "mean", "column": "price"},
                {"function": "max", "column": "city"},
            ]}),
        ),
    ];
    // The means of the groups are 3.67, -3.67 and 3.5.
    let halves = df!(
        "g" => ["a", "a", "a", "a", "b", "b", "b", "b", "c", "c", "c"],
        "n" => [Some(3_i64), Some(4), Some(4), None, Some(-3), Some(-4), Some(-4), None, Some(3), Some(4), None],
    )
    .unwrap();
    let rounded = vec![step(
        json!({"op": "fill_null", "column": "n", "strategy": "mean", "by": ["g"], "round": true}),
    )];
    let mut project = Project {
        name: "Shop".into(),
        file_name: "Shop".into(),
        target: root.join("export"),
        tables: vec![
            table(root, "sales", sales(), rows, &inputs).await,
            table(root, "groups", sales(), groups, &StepInputs::new()).await,
            table(root, "rounded", halves, rounded, &StepInputs::new()).await,
        ],
        inputs: HashMap::new(),
        relationships: vec![],
        unique: vec![],
        measures: vec![],
        document: Document::default(),
        format: ExportFormat::Csv,
    };
    project.inputs.insert(
        version,
        InputTable {
            input: Input {
                file: "data/input_1_products.feather".into(),
                columns: PolarsDatasetReader::default()
                    .schemas(&Extract {
                        source: products.clone(),
                        steps: vec![],
                        inputs: StepInputs::new(),
                    })
                    .await
                    .unwrap()
                    .remove(0),
            },
            path: products,
        },
    );
    let plan = plan(Tool::Code, &project);
    let missing: Vec<_> = plan
        .untranslated
        .iter()
        .filter(|u| u.tool == "Python")
        .collect();
    assert!(missing.is_empty(), "{missing:?}");
    let target = root.join("export");
    write(plan.output, &target).await;

    // The script compares each table with the table of the engine and stops at a difference.
    if python(&target, &["analysis.py"]) {
        assert!(target.join("results/sales.parquet").is_file());
        assert!(target.join("results/groups.parquet").is_file());
        assert!(target.join("results/rounded.parquet").is_file());
    }
}

fn values() -> DataFrame {
    let day = |text: &str| col(text).str().to_date(StrptimeOptions::default());
    df!(
        "text" => [Some("=1+1"), Some("Año \"x\""), None],
        "whole" => [Some(3_i64), None, Some(-5)],
        "number" => [4.5, f64::NAN, -0.25],
        "paid" => [true, false, true],
        "day" => [Some("2026-02-01"), None, Some("1999-12-31")],
    )
    .unwrap()
    .lazy()
    .with_column(day("day"))
    .collect()
    .unwrap()
}

/// Reads each file again and compares the values.
const CHECK: &str = r#"
import datetime, json, sqlite3
import pandas as pd

TEXT = ["=1+1", 'Año "x"', None]
WHOLE = [3, None, -5]
NUMBER = [4.5, None, -0.25]
PAID = [True, False, True]
DAY = ["2026-02-01", None, "1999-12-31"]

def plain(value):
    if value is None or (not isinstance(value, str) and pd.isna(value)):
        return None
    if isinstance(value, (datetime.date, pd.Timestamp)):
        return value.strftime("%Y-%m-%d")
    return value.item() if hasattr(value, "item") else value

def same(df, name, blank_text=None):
    assert list(df.columns) == ["text", "whole", "number", "paid", "day"], (name, list(df.columns))
    for column, expected in zip(df.columns, [TEXT, WHOLE, NUMBER, PAID, DAY]):
        found = [plain(v) for v in df[column]]
        if column == "text" and blank_text is not None:
            expected = [blank_text if v is None else v for v in expected]
        assert found == expected, (name, column, found)

with open("json/data/values.json", encoding="utf-8") as file:
    same(pd.DataFrame(json.load(file), dtype=object), "json")
with open("jsonl/data/values.jsonl", encoding="utf-8") as file:
    same(pd.DataFrame([json.loads(line) for line in file], dtype=object), "jsonl")
same(pd.read_feather("feather/data/values.feather", dtype_backend="pyarrow"), "feather")
same(pd.read_parquet("parquet/data/values.parquet", dtype_backend="pyarrow"), "parquet")
# Stata has no blank text: a blank is an empty text.
same(pd.read_stata("dta/data/values.dta"), "dta", blank_text="")
database = sqlite3.connect("base.sqlite")
table = pd.read_sql("SELECT * FROM \"values\"", database).astype(object)
table["paid"] = [bool(v) for v in table["paid"]]
same(table, "sqlite")
database.close()
"#;

#[tokio::test(flavor = "multi_thread")]
async fn each_format_has_the_same_values_when_it_is_read_again() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let source = root.join("values.parquet");
    parquet(&source, values());
    let rows = Extract {
        source,
        steps: vec![],
        inputs: StepInputs::new(),
    };
    for format in [
        ExportFormat::Json,
        ExportFormat::Jsonl,
        ExportFormat::Feather,
        ExportFormat::Parquet,
        ExportFormat::Dta,
        ExportFormat::Csv,
    ] {
        let data = vec![DataFile {
            path: format!("data/values.{}", format.extension()),
            format,
            rows: rows.clone(),
        }];
        let output = Output::Folder {
            files: vec![],
            data,
        };
        write(output, &root.join(format.extension())).await;
    }
    assert_eq!(
        std::fs::read_to_string(root.join("csv/data/values.csv")).unwrap(),
        "text,whole,number,paid,day\n=1+1,3,4.5,true,2026-02-01\n\"Año \"\"x\"\"\",,,false,\n,-5,-0.25,true,1999-12-31\n"
    );
    write(
        Output::Database {
            tables: vec![("values".into(), rows.clone())],
            indexes: vec![],
        },
        &root.join("base.sqlite"),
    )
    .await;

    let book = root.join("book.xlsx");
    let texts = vec![vec!["Name".to_owned()], vec!["=SUM(A1)".to_owned()]];
    write(
        Output::Workbook(vec![
            ("values".into(), Sheet::Table(rows)),
            ("Dictionary".into(), Sheet::Texts(texts)),
        ]),
        &book,
    )
    .await;
    let mut book: Xlsx<_> = open_workbook(&book).unwrap();
    let cell = |book: &mut Xlsx<_>, sheet: &str, row, column| -> Data {
        let range = book.worksheet_range(sheet).unwrap();
        range
            .get_value((row, column))
            .cloned()
            .unwrap_or(Data::Empty)
    };
    assert_eq!(cell(&mut book, "values", 1, 0), Data::String("=1+1".into()));
    assert_eq!(cell(&mut book, "values", 1, 1), Data::Float(3.0));
    assert_eq!(cell(&mut book, "values", 2, 1), Data::Empty);
    assert_eq!(cell(&mut book, "values", 3, 2), Data::Float(-0.25));
    assert_eq!(cell(&mut book, "values", 2, 3), Data::Bool(false));
    assert_eq!(
        cell(&mut book, "Dictionary", 1, 0),
        Data::String("=SUM(A1)".into())
    );
    for sheet in ["values", "Dictionary"] {
        let formulas = book.worksheet_formula(sheet).unwrap();
        assert!(formulas.used_cells().all(|(_, _, f)| f.is_empty()));
    }

    python(root, &["-c", CHECK]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_cancelled_export_leaves_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("values.parquet");
    parquet(&source, values());
    let rows = Extract {
        source: source.clone(),
        steps: vec![],
        inputs: StepInputs::new(),
    };
    let data = vec![DataFile {
        path: "data/values.csv".into(),
        format: ExportFormat::Csv,
        rows,
    }];
    let target: PathBuf = dir.path().join("out");
    let cancelled = datara_domain::error::DomainError::new(
        datara_domain::error::ErrorCode::JobCancelled,
        "stop",
    );
    let result = PolarsDatasetReader::default()
        .write(
            Output::Folder {
                files: vec![],
                data,
            },
            &target,
            Arc::new(move |_, _| Err(cancelled.clone())),
        )
        .await;
    assert!(result.is_err());
    let left: Vec<_> = std::fs::read_dir(dir.path())
        .unwrap()
        .map(|e| e.unwrap().path())
        .collect();
    assert_eq!(left, [source]);
}
