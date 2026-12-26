//! Reads pages of a stored Parquet dataset with Polars lazy scans (spec 11.6).

use std::collections::VecDeque;
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use datara_domain::dataset::transform::{Step, StepInputs};
use datara_domain::dataset::{DatasetProfile, DatasetReader, ExportFormat, PageRequest, TablePage};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::import::ImportSummary;
use datara_domain::kaggle::SubmissionCheck;
use polars::prelude::*;

use super::{columns, rows, run_blocking, schema_hash, transform, write_parquet};

/// The number of requests whose number of rows stays in memory.
const KNOWN_TOTALS: usize = 32;

/// Reads pages of Parquet files. The scan reads only the rows and columns that it needs.
#[derive(Debug, Clone, Default)]
pub struct PolarsDatasetReader {
    totals: Totals,
}

/// The number of rows of the last requests. To count them, the engine must run all steps, so the
/// next pages of a table do not count again. The file of a version never changes.
#[derive(Debug, Clone, Default)]
struct Totals(Arc<Mutex<VecDeque<(PathBuf, PageRequest, u64)>>>);

impl Totals {
    /// Gets the number of rows of all pages of `request`, or counts them.
    fn get(
        &self,
        path: &Path,
        request: &PageRequest,
        count: impl FnOnce() -> PolarsResult<u64>,
    ) -> PolarsResult<u64> {
        let all = PageRequest {
            offset: 0,
            limit: 0,
            ..request.clone()
        };
        let known = || self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some((.., total)) = known().iter().find(|(p, r, _)| p == path && *r == all) {
            return Ok(*total);
        }
        let total = count()?;
        let mut known = known();
        known.push_front((path.to_owned(), all, total));
        known.truncate(KNOWN_TOTALS);
        Ok(total)
    }
}

impl DatasetReader for PolarsDatasetReader {
    async fn page(
        &self,
        path: &Path,
        request: &PageRequest,
        max_columns: usize,
    ) -> Result<TablePage, DomainError> {
        let path = path.to_owned();
        let request = request.clone();
        let totals = self.totals.clone();
        run_blocking(move || read_page(&path, &request, max_columns, &totals)).await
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

    async fn same_data(&self, left: &Path, right: &Path) -> Result<bool, DomainError> {
        let (left, right) = (left.to_owned(), right.to_owned());
        run_blocking(move || same_data(&left, &right)).await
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

    async fn submission(
        &self,
        source: &Path,
        sample: &Path,
        target: Option<&Path>,
    ) -> Result<SubmissionCheck, DomainError> {
        let (source, sample) = (source.to_owned(), sample.to_owned());
        let target = target.map(Path::to_owned);
        run_blocking(move || super::submission::check(&source, &sample, target.as_deref())).await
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

/// Compares one column at a time, so the memory holds two columns and not two tables.
fn same_data(left: &Path, right: &Path) -> Result<bool, DomainError> {
    let read = |path: &Path, what: Expr| {
        let frame = scan(path)?.select([what]).collect();
        frame.map_err(|e| read_error(path, &e.to_string()))
    };
    let schema = |path: &Path| {
        let schema = scan(path)?.collect_schema();
        schema.map_err(|e| read_error(path, &e.to_string()))
    };
    let columns = schema(left)?;
    if columns != schema(right)? || read(left, len())? != read(right, len())? {
        return Ok(false);
    }
    for name in columns.iter_names() {
        if !read(left, col(name.clone()))?.equals_missing(&read(right, col(name.clone()))?) {
            return Ok(false);
        }
    }
    Ok(true)
}

fn write_version(
    source: &Path,
    steps: &[Step],
    inputs: &StepInputs,
    target: &Path,
) -> Result<ImportSummary, DomainError> {
    let frame = transform::apply(scan(source)?, steps, inputs)?;
    // shortcut: the result is in memory before the write. Use a streaming sink if versions get bigger than memory.
    let mut df = frame.collect().map_err(|e| run_error(source, steps, &e))?;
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

/// The error of a query. Some steps fail only when they run, for example a bad regular expression.
fn run_error(path: &Path, steps: &[Step], error: &PolarsError) -> DomainError {
    if steps.is_empty() || matches!(error, PolarsError::IO { .. }) {
        return read_error(path, &error.to_string());
    }
    let text = error.to_string();
    let reason: String = text
        .lines()
        .next()
        .unwrap_or("")
        .chars()
        .take(300)
        .collect();
    DomainError::new(
        ErrorCode::ValidationFailed,
        format!("The steps cannot run on these data: {reason}"),
    )
    .with_detail(text)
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
    totals: &Totals,
) -> Result<TablePage, DomainError> {
    let error = |e: PolarsError| run_error(path, &request.steps, &e);
    let mut frame = transform::apply(scan(path)?, &request.steps, &request.inputs)?;
    let schema = frame.collect_schema().map_err(error)?;
    let names: Vec<PlSmallStr> = schema.iter_names().cloned().collect();

    if let Some(search) = request
        .search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let matches = schema
            .iter()
            .filter_map(|(name, dtype)| contains(name, dtype, search))
            .reduce(Expr::or);
        frame = frame.filter(matches.unwrap_or_else(|| lit(false)));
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
        .map_err(error)?;
    let shown_rows = page.height() as u64;
    let last = shown_rows > 0 || request.offset == 0;
    // A page that is not full is the last page, so its end is the number of rows.
    let total_rows = if last && shown_rows < u64::from(request.limit) {
        request.offset + shown_rows
    } else {
        totals.get(path, request, || count(frame)).map_err(error)?
    };
    Ok(TablePage {
        columns: columns(&page),
        rows: rows(&page).map_err(error)?,
        total_rows,
    })
}

/// The rows where a column contains the text, without case. `None` if no value of the type can
/// contain it, so a word does not read the numbers and the dates.
fn contains(name: &PlSmallStr, dtype: &DataType, search: &str) -> Option<Expr> {
    let only = |letters: &str| {
        search
            .chars()
            .all(|c| c.is_ascii_digit() || letters.contains(c))
    };
    let cell = col(name.clone());
    let text = match dtype {
        DataType::String => cell,
        DataType::Boolean => {
            let search = search.to_lowercase();
            let (yes, no) = ("true".contains(&search), "false".contains(&search));
            return (yes || no).then(|| {
                cell.clone()
                    .is_not_null()
                    .and(cell.eq(lit(yes)).or(lit(yes && no)))
            });
        }
        _ if dtype.is_primitive_numeric() && !only(".-") => return None,
        _ if dtype.is_temporal() && !only(".-: ") => return None,
        _ => cell.cast(DataType::String),
    };
    let pattern = format!("(?i){}", super::detect::escape(search));
    Some(
        text.str()
            .contains(lit(pattern), true)
            .fill_null(lit(false)),
    )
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
        let page = PolarsDatasetReader::default()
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
        let last = PolarsDatasetReader::default()
            .page(&path, &request(4, 10), 100)
            .await
            .unwrap();
        assert_eq!(last.rows.len(), 1);
        let past = PolarsDatasetReader::default()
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
        let page = PolarsDatasetReader::default()
            .page(&path, &req, 100)
            .await
            .unwrap();
        assert_eq!(page.total_rows, 2);
        assert_eq!(
            first_column(&page),
            [Some("Ana".into()), Some("anabel".into())]
        );

        req.search = Some("5".into());
        let page = PolarsDatasetReader::default()
            .page(&path, &req, 100)
            .await
            .unwrap();
        assert_eq!(first_column(&page), [Some("Dario".into())]);
    }

    #[tokio::test]
    async fn search_reads_each_type_and_the_next_page_keeps_the_total() {
        let dir = tempfile::tempdir().unwrap();
        let path = parquet(&dir);
        let reader = PolarsDatasetReader::default();
        for (search, total) in [
            ("AL", 2),
            ("rue", 3),
            ("e", 5),
            ("a.a", 0),
            ("zz", 0),
            ("2", 1),
        ] {
            for offset in [0, 1] {
                let mut req = request(offset, 1);
                req.search = Some(search.into());
                // A page after the last row does not count the rows again.
                let page = reader.page(&path, &req, 100).await.unwrap();
                if offset < total {
                    assert_eq!(page.total_rows, total, "{search} {offset}");
                }
            }
        }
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
        let page = PolarsDatasetReader::default()
            .page(&path, &req, 100)
            .await
            .unwrap();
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
        let err = PolarsDatasetReader::default()
            .page(&path, &req, 100)
            .await
            .unwrap_err();
        assert_eq!(err.code(), ErrorCode::ValidationFailed);
    }

    #[tokio::test]
    async fn max_columns_limits_the_page() {
        let dir = tempfile::tempdir().unwrap();
        let path = parquet(&dir);
        let page = PolarsDatasetReader::default()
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
        let summary = PolarsDatasetReader::default()
            .write_version(&source, &steps, &StepInputs::new(), &target)
            .await
            .unwrap();
        assert_eq!(summary.row_count, 3);
        assert_eq!(summary.columns.len(), 1);
        let page = PolarsDatasetReader::default()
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
        let source_page = PolarsDatasetReader::default()
            .page(&source, &request(0, 10), 10)
            .await
            .unwrap();
        assert_eq!(source_page.total_rows, 5);

        // A bad step writes no file.
        let bad = dir.path().join("v3.parquet");
        let err = PolarsDatasetReader::default()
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
        let err = PolarsDatasetReader::default()
            .page(&dir.path().join("none.parquet"), &request(0, 1), 10)
            .await
            .unwrap_err();
        assert_eq!(err.code(), ErrorCode::StorageError);
    }
}
