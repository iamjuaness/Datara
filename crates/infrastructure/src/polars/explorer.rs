//! Reads pages of a stored Parquet dataset with Polars lazy scans (spec 11.6).

use std::fs::File;
use std::path::Path;

use datara_domain::dataset::{DatasetReader, PageRequest, TablePage};
use datara_domain::error::{DomainError, ErrorCode};
use polars::prelude::*;

use super::{columns, rows, run_blocking, transform};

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
}

fn read_page(
    path: &Path,
    request: &PageRequest,
    max_columns: usize,
) -> Result<TablePage, DomainError> {
    let error = |detail: String| {
        DomainError::new(
            ErrorCode::StorageError,
            "The dataset file could not be read.",
        )
        .with_detail(format!("{}: {detail}", path.display()))
    };
    File::open(path).map_err(|e| error(e.to_string()))?;
    let text = path
        .to_str()
        .ok_or_else(|| error("the path is not UTF-8".into()))?;
    let frame = LazyFrame::scan_parquet(PlRefPath::new(text), ScanArgsParquet::default())
        .map_err(|e| error(e.to_string()))?;
    let mut frame = transform::apply(frame, &request.steps)?;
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

    let total = frame
        .clone()
        .select([len()])
        .collect()
        .map_err(|e| error(e.to_string()))?;
    let total_rows = total
        .columns()
        .first()
        .and_then(|c| c.get(0).ok())
        .and_then(|v| v.extract::<u64>())
        .unwrap_or(0);

    let shown: Vec<Expr> = names
        .iter()
        .take(max_columns)
        .map(|n| col(n.clone()))
        .collect();
    let offset = i64::try_from(request.offset).unwrap_or(i64::MAX);
    let page = frame
        .select(shown)
        .slice(
            offset,
            IdxSize::try_from(request.limit).unwrap_or(IdxSize::MAX),
        )
        .collect()
        .map_err(|e| error(e.to_string()))?;
    Ok(TablePage {
        columns: columns(&page),
        rows: rows(&page).map_err(|e| error(e.to_string()))?,
        total_rows,
    })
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
    async fn a_missing_file_is_a_storage_error() {
        let dir = tempfile::tempdir().unwrap();
        let err = PolarsDatasetReader
            .page(&dir.path().join("none.parquet"), &request(0, 1), 10)
            .await
            .unwrap_err();
        assert_eq!(err.code(), ErrorCode::StorageError);
    }
}
