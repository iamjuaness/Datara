//! Reads pages of a stored Parquet dataset with Polars lazy scans (spec 11.6).

use std::fs::{self, File};
use std::path::Path;

use datara_domain::dataset::transform::{Step, StepInputs};
use datara_domain::dataset::{DatasetProfile, DatasetReader, ExportFormat, PageRequest, TablePage};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::import::ImportSummary;
use polars::prelude::*;

use super::{columns, rows, run_blocking, schema_hash, transform, write_parquet};

/// Reads pages of Parquet files. The scan reads only the rows and columns that it needs.
#[derive(Debug, Clone, Copy, Default)]
pub struct PolarsDatasetReader;

impl DatasetReader for PolarsDatasetReader {
    async fn page(
        &self,
        path: &Path,
        request: &PageRequest,
        max_columns: usize,
    ) -> Result<TablePage, DomainError> {
        let path = path.to_owned();
        let request = request.clone();
        run_blocking(move || read_page(&path, &request, max_columns)).await
    }

    async fn write_version(
        &self,
        source: &Path,
        steps: &[Step],
        inputs: &StepInputs,
        target: &Path,
    ) -> Result<ImportSummary, DomainError> {
        let (source, steps, inputs, target) = (
            source.to_owned(),
            steps.to_vec(),
            inputs.clone(),
            target.to_owned(),
        );
        run_blocking(move || write_version(&source, &steps, &inputs, &target)).await
    }

    async fn export(
        &self,
        source: &Path,
        format: ExportFormat,
        target: &Path,
    ) -> Result<u64, DomainError> {
        let (source, target) = (source.to_owned(), target.to_owned());
        run_blocking(move || super::export::export(&source, format, &target)).await
    }

    async fn profile(
        &self,
        path: &Path,
        max_columns: usize,
    ) -> Result<DatasetProfile, DomainError> {
        let path = path.to_owned();
        run_blocking(move || super::profile::profile(&path, max_columns)).await
    }
}

fn write_version(
    source: &Path,
    steps: &[Step],
    inputs: &StepInputs,
    target: &Path,
) -> Result<ImportSummary, DomainError> {
    let frame = transform::apply(scan(source)?, steps, inputs)?;
    // shortcut: the result is in memory before the write. Use a streaming sink if versions get bigger than memory.
    let mut df = frame
        .collect()
        .map_err(|e| read_error(source, &e.to_string()))?;
    // Write a temporary file, then rename it: a failed write leaves no file at `target`.
    let partial = target.with_extension("parquet.partial");
    let written = write_parquet(&mut df, &partial).and_then(|()| {
        fs::rename(&partial, target).map_err(|e| {
            DomainError::new(
                ErrorCode::StorageError,
                "The dataset file could not be saved.",
            )
            .with_detail(format!("{}: {e}", target.display()))
        })
    });
    if written.is_err() {
        let _ = fs::remove_file(&partial);
    }
    written?;
    let columns = columns(&df);
    Ok(ImportSummary {
        schema_hash: schema_hash(&columns),
        row_count: df.height() as u64,
        columns,
    })
}

pub(super) fn read_error(path: &Path, detail: &str) -> DomainError {
    DomainError::new(
        ErrorCode::StorageError,
        "The dataset file could not be read.",
    )
    .with_detail(format!("{}: {detail}", path.display()))
}

/// Opens a lazy scan of a Parquet file. A missing file is a `STORAGE_ERROR`.
pub(super) fn scan(path: &Path) -> Result<LazyFrame, DomainError> {
    File::open(path).map_err(|e| read_error(path, &e.to_string()))?;
    let text = path
        .to_str()
        .ok_or_else(|| read_error(path, "the path is not UTF-8"))?;
    LazyFrame::scan_parquet(PlRefPath::new(text), ScanArgsParquet::default())
        .map_err(|e| read_error(path, &e.to_string()))
}

fn read_page(
    path: &Path,
    request: &PageRequest,
    max_columns: usize,
) -> Result<TablePage, DomainError> {
    let error = |detail: String| read_error(path, &detail);
    let mut frame = transform::apply(scan(path)?, &request.steps, &request.inputs)?;
    let schema = frame.collect_schema().map_err(|e| error(e.to_string()))?;
    let names: Vec<PlSmallStr> = schema.iter_names().cloned().collect();

    // shortcut: each search scans the file and casts every cell to text. It takes seconds on
    // millions of rows. Add an index or a cached text column if search speed becomes a problem.
    if let Some(search) = request
        .search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let needle = search.to_lowercase();
        let matches = names
            .iter()
            .map(|name| {
                col(name.clone())
                    .cast(DataType::String)
                    .str()
                    .to_lowercase()
                    .str()
                    .contains_literal(lit(needle.clone()))
                    .fill_null(lit(false))
            })
            .reduce(Expr::or);
        if let Some(matches) = matches {
            frame = frame.filter(matches);
        }
    }
    if let Some(sort) = &request.sort {
        if !names.iter().any(|name| name.as_str() == sort.column) {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "The sort column does not exist.",
            ));
        }
        frame = frame.sort(
            [sort.column.as_str()],
            SortMultipleOptions::default()
                .with_order_descending(sort.descending)
                .with_nulls_last(true)
                .with_maintain_order(true),
        );
    }

    let shown: Vec<Expr> = names
        .iter()
        .take(max_columns)
        .map(|n| col(n.clone()))
        .collect();
    let offset = i64::try_from(request.offset).unwrap_or(i64::MAX);
    let page = frame
        .clone()
        .select(shown)
        .slice(
            offset,
            IdxSize::try_from(request.limit).unwrap_or(IdxSize::MAX),
        )
        .collect()
        .map_err(|e| error(e.to_string()))?;
    let shown_rows = page.height() as u64;
    let last = shown_rows > 0 || request.offset == 0;
    // A page that is not full is the last page, so its end is the number of rows.
    let total_rows = if last && shown_rows < u64::from(request.limit) {
        request.offset + shown_rows
    } else {
        count(frame).map_err(|e| error(e.to_string()))?
    };
    Ok(TablePage {
        columns: columns(&page),
        rows: rows(&page).map_err(|e| error(e.to_string()))?,
        total_rows,
    })
}

fn count(frame: LazyFrame) -> PolarsResult<u64> {
    let total = frame.select([len()]).collect()?;
    let total = total.columns().first().and_then(|c| c.get(0).ok());
    Ok(total.and_then(|v| v.extract::<u64>()).unwrap_or(0))
}

#[cfg(test)]
mod tests {
    use datara_domain::dataset::Sort;

    use super::*;

    /// Writes a Parquet file with 5 rows: name, value (with a null) and flag.
    fn parquet(dir: &tempfile::TempDir) -> std::path::PathBuf {
        let mut df = df!(
            "name" => ["Ana", "bob", "Carla", "Dario", "anabel"],
            "value" => [Some(3_i64), None, Some(1), Some(5), Some(2)],
            "flag" => [true, false, true, false, true],
        )
        .unwrap();
        let path = dir.path().join("v1.parquet");
        ParquetWriter::new(File::create(&path).unwrap())
            .finish(&mut df)
            .unwrap();
        path
    }

    fn request(offset: u64, limit: u32) -> PageRequest {
        PageRequest {
            offset,
            limit,
            ..PageRequest::default()
        }
    }

    fn first_column(page: &TablePage) -> Vec<Option<String>> {
        page.rows.iter().map(|row| row[0].clone()).collect()
    }

    #[tokio::test]
    async fn pages_return_the_rows_and_the_total() {
        let dir = tempfile::tempdir().unwrap();
        let path = parquet(&dir);
        let page = PolarsDatasetReader
            .page(&path, &request(2, 2), 100)
            .await
            .unwrap();
        assert_eq!(page.total_rows, 5);
        assert_eq!(page.columns[1].data_type, "Int64");
        assert_eq!(
            page.rows,
            [
                [Some("Carla".into()), Some("1".into()), Some("true".into())],
                [Some("Dario".into()), Some("5".into()), Some("false".into())],
            ]
        );
        let last = PolarsDatasetReader
            .page(&path, &request(4, 10), 100)
            .await
            .unwrap();
        assert_eq!(last.rows.len(), 1);
        let past = PolarsDatasetReader
            .page(&path, &request(50, 10), 100)
            .await
            .unwrap();
        assert!(past.rows.is_empty());
    }

    #[tokio::test]
    async fn search_ignores_case_and_counts_only_matches() {
        let dir = tempfile::tempdir().unwrap();
        let path = parquet(&dir);
        let mut req = request(0, 10);
        req.search = Some("ANA".into());
        let page = PolarsDatasetReader.page(&path, &req, 100).await.unwrap();
        assert_eq!(page.total_rows, 2);
        assert_eq!(
            first_column(&page),
            [Some("Ana".into()), Some("anabel".into())]
        );

        req.search = Some("5".into());
        let page = PolarsDatasetReader.page(&path, &req, 100).await.unwrap();
        assert_eq!(first_column(&page), [Some("Dario".into())]);
    }

    #[tokio::test]
    async fn sort_puts_nulls_last_and_checks_the_column() {
        let dir = tempfile::tempdir().unwrap();
        let path = parquet(&dir);
        let mut req = request(0, 10);
        req.sort = Some(Sort {
            column: "value".into(),
            descending: true,
        });
        let page = PolarsDatasetReader.page(&path, &req, 100).await.unwrap();
        assert_eq!(
            page.rows.iter().map(|r| r[1].clone()).collect::<Vec<_>>(),
            [
                Some("5".into()),
                Some("3".into()),
                Some("2".into()),
                Some("1".into()),
                None
            ]
        );

        req.sort = Some(Sort {
            column: "missing".into(),
            descending: false,
        });
        let err = PolarsDatasetReader
            .page(&path, &req, 100)
            .await
            .unwrap_err();
        assert_eq!(err.code(), ErrorCode::ValidationFailed);
    }

    #[tokio::test]
    async fn max_columns_limits_the_page() {
        let dir = tempfile::tempdir().unwrap();
        let path = parquet(&dir);
        let page = PolarsDatasetReader
            .page(&path, &request(0, 1), 2)
            .await
            .unwrap();
        assert_eq!(page.columns.len(), 2);
        assert_eq!(page.rows[0].len(), 2);
    }

    #[tokio::test]
    async fn write_version_applies_the_recipe_and_keeps_the_source() {
        let dir = tempfile::tempdir().unwrap();
        let source = parquet(&dir);
        let target = dir.path().join("v2.parquet");
        let steps = [
            Step::Filter {
                column: "flag".into(),
                condition: datara_domain::dataset::transform::Condition::Equals,
                value: Some("true".into()),
                values: vec![],
            },
            Step::Select {
                columns: vec!["name".into()],
            },
        ];
        let summary = PolarsDatasetReader
            .write_version(&source, &steps, &StepInputs::new(), &target)
            .await
            .unwrap();
        assert_eq!(summary.row_count, 3);
        assert_eq!(summary.columns.len(), 1);
        let page = PolarsDatasetReader
            .page(&target, &request(0, 10), 10)
            .await
            .unwrap();
        assert_eq!(
            first_column(&page),
            [
                Some("Ana".into()),
                Some("Carla".into()),
                Some("anabel".into())
            ]
        );
        let source_page = PolarsDatasetReader
            .page(&source, &request(0, 10), 10)
            .await
            .unwrap();
        assert_eq!(source_page.total_rows, 5);

        // A bad step writes no file.
        let bad = dir.path().join("v3.parquet");
        let err = PolarsDatasetReader
            .write_version(
                &source,
                &[Step::Select {
                    columns: vec!["none".into()],
                }],
                &StepInputs::new(),
                &bad,
            )
            .await
            .unwrap_err();
        assert_eq!(err.code(), ErrorCode::ValidationFailed);
        assert!(
            std::fs::read_dir(dir.path()).unwrap().count() == 2,
            "only v1 and v2"
        );
    }

    #[tokio::test]
    async fn a_missing_file_is_a_storage_error() {
        let dir = tempfile::tempdir().unwrap();
        let err = PolarsDatasetReader
            .page(&dir.path().join("none.parquet"), &request(0, 1), 10)
            .await
            .unwrap_err();
        assert_eq!(err.code(), ErrorCode::StorageError);
    }
}
