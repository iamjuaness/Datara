//! Measures the engine on 1,000,000 rows. The test is slow without optimization, so it runs only
//! on request, see `docs/development/performance.md`.

#![allow(clippy::unwrap_used, reason = "a test helper can stop the test")]

use std::fmt::Write as _;
use std::path::Path;
use std::time::Instant;

use datara_domain::dataset::transform::{
    AggregateFunction, Aggregation, Condition, Step, StepInputs,
};
use datara_domain::dataset::{DatasetReader, PageRequest};
use datara_domain::import::{CsvOptions, ReadOptions, TabularReader};
use datara_infrastructure::polars::{PolarsDatasetReader, PolarsTabularReader};

// The app uses the same allocator.
#[global_allocator]
static GLOBAL: mimalloc::MiMalloc = mimalloc::MiMalloc;

const ROWS: u64 = 1_000_000;

/// A table like the ones of Kaggle: a key, names, categories, numbers, dates and blanks.
fn write_csv(path: &Path) {
    const FIRST: [&str; 8] = [
        "Ana", "Juan", "María", "Luis", "Sofía", "Pedro", "Laura", "Iván",
    ];
    const LAST: [&str; 8] = [
        "López", "Pérez", "Gómez", "Ruiz", "Díaz", "Mora", "Cano", "Vega",
    ];
    const CITY: [&str; 6] = ["Bogotá", "bogota", "Cali", "Medellín", " Cali", "Pasto"];
    let mut text = String::from(
        "id,full_name,email,city,category,quantity,price,discount,total,sold_on,shipped_at,comment\n",
    );
    let mut seed = 42_u64;
    for id in 1..=ROWS {
        // A small generator of pseudo-random numbers: the file is always the same.
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        let r = seed >> 33;
        let pick = |n: u64| usize::try_from(r / n % 8).unwrap_or(0);
        let (first, last) = (FIRST[pick(1)], LAST[pick(8)]);
        let (quantity, cents) = (r % 9 + 1, r % 99_000 + 100);
        let price = format!("{}.{:02}", cents / 100, cents % 100);
        let discount = if r.is_multiple_of(10) {
            String::new()
        } else {
            format!("0.{:02}", r % 30)
        };
        let _ = writeln!(
            text,
            "{id},{first} {last},{first}{id}@mail.test,{},cat{},{quantity},{price},{discount},{}.{:02},{:02}/{:02}/{},2024-{:02}-{:02} {:02}:{:02}:00,note {}",
            CITY[usize::try_from(r / 64 % 6).unwrap_or(0)],
            r % 20,
            quantity * cents / 100,
            quantity * cents % 100,
            r % 28 + 1,
            r / 28 % 12 + 1,
            2020 + r % 5,
            r % 12 + 1,
            r % 28 + 1,
            r % 24,
            r % 60,
            r % 500_000,
        );
    }
    std::fs::write(path, text).unwrap();
}

async fn time<T>(name: &str, work: impl Future<Output = T>) -> T {
    let start = Instant::now();
    let out = work.await;
    println!("{name:<44} {:>7} ms", start.elapsed().as_millis());
    out
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "slow: it needs an optimized build"]
async fn one_million_rows() {
    let dir = tempfile::tempdir().unwrap();
    let (csv, parquet) = (dir.path().join("sales.csv"), dir.path().join("v1.parquet"));
    write_csv(&csv);
    let options = ReadOptions::Csv(CsvOptions {
        delimiter: b',',
        has_header: true,
        decimal_comma: false,
        null_values: vec![],
        area: None,
    });
    let files = PolarsTabularReader::default();
    let data = PolarsDatasetReader::default();
    time("preview of the file", files.preview(&csv, &options, 100))
        .await
        .unwrap();
    time("import", files.to_parquet(&csv, &options, &parquet))
        .await
        .unwrap();
    let size = std::fs::metadata(&parquet).unwrap().len() / 1024 / 1024;
    println!("{:<44} {size:>7} MB", "size of the stored file");
    let page = |request: PageRequest| {
        let (parquet, data) = (parquet.clone(), data.clone());
        async move { data.page(&parquet, &request, 200).await.unwrap() }
    };
    let steps = vec![
        Step::Filter {
            column: "quantity".into(),
            condition: Condition::Greater,
            value: Some("2".into()),
            values: vec![],
        },
        Step::AddColumn {
            name: "net".into(),
            formula: "[price] * [quantity] * (1 - IF(ISBLANK([discount]), 0, [discount]))".into(),
        },
        Step::Sort {
            column: "net".into(),
            descending: true,
            then: vec![],
        },
    ];
    let group = |by: &str| {
        let sum = |column: &str| Aggregation {
            function: AggregateFunction::Sum,
            column: Some(column.into()),
        };
        vec![Step::Aggregate {
            by: vec![by.into()],
            aggregations: vec![sum("total"), sum("quantity")],
            measures: vec![],
        }]
    };
    let grid = |steps: &[Step], offset| PageRequest {
        offset,
        limit: 100,
        steps: steps.to_vec(),
        ..PageRequest::default()
    };
    time("grid, first page", page(grid(&[], 0))).await;
    time("grid, page in the middle", page(grid(&[], 500_000))).await;
    time("grid with 3 steps, first page", page(grid(&steps, 0))).await;
    time("grid with 3 steps, next page", page(grid(&steps, 100))).await;
    let search = |offset| PageRequest {
        search: Some("sofía".into()),
        ..grid(&[], offset)
    };
    time("grid with a search, first page", page(search(0))).await;
    time("grid with a search, next page", page(search(100))).await;
    time("visual, 20 groups", page(grid(&group("category"), 0))).await;
    time("visual, 1800 groups", page(grid(&group("sold_on"), 0))).await;
    // A dashboard asks for its visuals at the same time.
    time("dashboard of 8 visuals", async {
        let work: Vec<_> = [
            "category",
            "city",
            "sold_on",
            "quantity",
            "full_name",
            "discount",
            "category",
            "city",
        ]
        .into_iter()
        .enumerate()
        .map(|(n, by)| {
            let mut all = steps[..2].to_vec();
            all.extend(group(by));
            all.push(Step::Limit {
                rows: 5000 + u32::try_from(n).unwrap_or(0),
            });
            tokio::spawn(page(grid(&all, 0)))
        })
        .collect();
        for w in work {
            w.await.unwrap();
        }
    })
    .await;
    time("profile", data.profile(&parquet, 200)).await.unwrap();
    let target = dir.path().join("v2.parquet");
    time(
        "apply 3 steps",
        data.write_version(&parquet, &steps, &StepInputs::new(), &target),
    )
    .await
    .unwrap();
}
