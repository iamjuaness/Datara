//! Import use cases: preview a CSV file, import it as a dataset, list datasets (spec 11.5).

use std::path::Path;

use datara_domain::dataset::{DataSource, Dataset, DatasetRepository, DatasetVersion, SourceType};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::import::{CsvOptions, TablePreview, TabularReader};
use datara_domain::project::ProjectRepository;
use datara_domain::storage::StorageProvider;
use datara_shared::ids::{DatasetId, DatasetVersionId, ProjectId, SourceId};

/// The number of rows in a preview.
pub const PREVIEW_ROWS: usize = 100;

/// The CSV options that the user sets. The service validates them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CsvInput {
    /// One ASCII character. `None` uses `,` for CSV files and a tab for TSV files.
    pub delimiter: Option<String>,
    pub has_header: bool,
    pub decimal_comma: bool,
    pub null_values: Vec<String>,
}

/// Runs the import use cases.
#[derive(Debug, Clone)]
pub struct ImportService<P, D, S, T> {
    projects: P,
    datasets: D,
    storage: S,
    reader: T,
}

impl<P, D, S, T> ImportService<P, D, S, T>
where
    P: ProjectRepository,
    D: DatasetRepository,
    S: StorageProvider,
    T: TabularReader,
{
    #[must_use]
    pub fn new(projects: P, datasets: D, storage: S, reader: T) -> Self {
        Self {
            projects,
            datasets,
            storage,
            reader,
        }
    }

    /// Reads the first [`PREVIEW_ROWS`] rows of a CSV or TSV file.
    ///
    /// # Errors
    ///
    /// `INVALID_FILE_FORMAT`, `VALIDATION_FAILED` or `IMPORT_FAILED`.
    pub async fn preview_csv(
        &self,
        path: &Path,
        input: &CsvInput,
    ) -> Result<TablePreview, DomainError> {
        let options = csv_options(input, source_type(path)?)?;
        self.reader.preview_csv(path, &options, PREVIEW_ROWS).await
    }

    /// Converts a CSV or TSV file to Parquet in the project folder and registers the dataset.
    /// The original file is not changed. If a step fails, the dataset folder is removed.
    ///
    /// # Errors
    ///
    /// `INVALID_FILE_FORMAT`, `VALIDATION_FAILED`, `PROJECT_NOT_FOUND`, `IMPORT_FAILED`
    /// or a storage error code.
    pub async fn import_csv(
        &self,
        project_id: ProjectId,
        path: &Path,
        input: &CsvInput,
    ) -> Result<Dataset, DomainError> {
        let source_type = source_type(path)?;
        let options = csv_options(input, source_type)?;
        if self.projects.get(project_id).await?.is_none() {
            return Err(DomainError::new(
                ErrorCode::ProjectNotFound,
                "The project does not exist.",
            ));
        }

        let source = DataSource {
            id: SourceId::new(),
            project_id,
            source_type,
            original_name: path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default(),
            original_path: Some(path.display().to_string()),
            content_hash: None,
            imported_at: crate::now(),
        };
        let dataset_id = DatasetId::new();
        let dataset_dir = self
            .storage
            .project_root(project_id)
            .join("datasets")
            .join(dataset_id.to_string());
        let result = self
            .import_into(source, dataset_id, path, &options, &dataset_dir)
            .await;
        if result.is_err() {
            // Ignore a failed cleanup: the import error is the error to report.
            let _ = self.storage.delete_directory(&dataset_dir);
        }
        result
    }

    async fn import_into(
        &self,
        mut source: DataSource,
        dataset_id: DatasetId,
        path: &Path,
        options: &CsvOptions,
        dataset_dir: &Path,
    ) -> Result<Dataset, DomainError> {
        let target = dataset_dir.join("v1.parquet");
        let summary = self.reader.csv_to_parquet(path, options, &target).await?;
        // shortcut: the hashes run on the async thread. Move them into the import job (S1.7).
        source.content_hash = Some(self.storage.calculate_hash(path)?);
        let version = DatasetVersion {
            id: DatasetVersionId::new(),
            dataset_id,
            version_number: 1,
            content_hash: self.storage.calculate_hash(&target)?,
            storage_uri: format!("datasets/{dataset_id}/v1.parquet"),
            created_at: source.imported_at,
        };
        let dataset = Dataset {
            id: dataset_id,
            project_id: source.project_id,
            source_id: source.id,
            name: dataset_name(path),
            row_count: Some(summary.row_count),
            column_count: u32::try_from(summary.columns.len()).unwrap_or(u32::MAX),
            schema_hash: summary.schema_hash,
            current_version_id: Some(version.id),
            created_at: source.imported_at,
        };
        self.datasets.register(&source, &dataset, &version).await?;
        Ok(dataset)
    }

    /// Returns the datasets of a project, newest first.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR` if the read fails.
    pub async fn list_datasets(&self, project_id: ProjectId) -> Result<Vec<Dataset>, DomainError> {
        self.datasets.list(project_id).await
    }
}

fn source_type(path: &Path) -> Result<SourceType, DomainError> {
    let extension = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase());
    match extension.as_deref() {
        Some("csv") => Ok(SourceType::LocalCsv),
        Some("tsv") => Ok(SourceType::LocalTsv),
        _ => Err(DomainError::new(
            ErrorCode::InvalidFileFormat,
            "Select a CSV or TSV file.",
        )),
    }
}

fn csv_options(input: &CsvInput, source_type: SourceType) -> Result<CsvOptions, DomainError> {
    let delimiter = match input.delimiter.as_deref() {
        None | Some("") => match source_type {
            SourceType::LocalCsv => b',',
            SourceType::LocalTsv => b'\t',
        },
        Some(text) => match text.as_bytes() {
            [byte] if byte.is_ascii() && !matches!(byte, b'"' | b'\r' | b'\n') => *byte,
            _ => {
                return Err(DomainError::new(
                    ErrorCode::ValidationFailed,
                    "The delimiter must be one character, for example a comma or a semicolon.",
                ));
            }
        },
    };
    Ok(CsvOptions {
        delimiter,
        has_header: input.has_header,
        decimal_comma: input.decimal_comma,
        null_values: input
            .null_values
            .iter()
            .filter(|v| !v.is_empty())
            .cloned()
            .collect(),
    })
}

/// The file name without its extension, at most 100 characters.
fn dataset_name(path: &Path) -> String {
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().trim().to_owned())
        .unwrap_or_default();
    let name: String = stem.chars().take(100).collect();
    if name.is_empty() {
        "dataset".to_owned()
    } else {
        name
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(delimiter: Option<&str>) -> CsvInput {
        CsvInput {
            delimiter: delimiter.map(str::to_owned),
            has_header: true,
            decimal_comma: false,
            null_values: vec![String::new(), "NA".into()],
        }
    }

    #[test]
    fn source_type_comes_from_the_extension() {
        assert_eq!(
            source_type(Path::new("a/Sales.CSV")).unwrap(),
            SourceType::LocalCsv
        );
        assert_eq!(
            source_type(Path::new("a.tsv")).unwrap(),
            SourceType::LocalTsv
        );
        let err = source_type(Path::new("a.xlsx")).unwrap_err();
        assert_eq!(err.code(), ErrorCode::InvalidFileFormat);
    }

    #[test]
    fn default_delimiter_depends_on_the_type() {
        let csv = csv_options(&input(None), SourceType::LocalCsv).unwrap();
        let tsv = csv_options(&input(Some("")), SourceType::LocalTsv).unwrap();
        let semicolon = csv_options(&input(Some(";")), SourceType::LocalCsv).unwrap();
        assert_eq!(
            (csv.delimiter, tsv.delimiter, semicolon.delimiter),
            (b',', b'\t', b';')
        );
    }

    #[test]
    fn invalid_delimiters_are_rejected() {
        for bad in [";;", "\"", "\n", "é"] {
            let err = csv_options(&input(Some(bad)), SourceType::LocalCsv).unwrap_err();
            assert_eq!(err.code(), ErrorCode::ValidationFailed, "{bad:?}");
        }
    }

    #[test]
    fn empty_null_values_are_dropped() {
        let options = csv_options(&input(None), SourceType::LocalCsv).unwrap();
        assert_eq!(options.null_values, vec!["NA".to_owned()]);
    }

    #[test]
    fn dataset_name_is_the_file_stem() {
        assert_eq!(
            dataset_name(Path::new("C:/data/Ventas 2026.csv")),
            "Ventas 2026"
        );
        let long = Path::new("x").join(format!("{}.csv", "a".repeat(150)));
        assert_eq!(dataset_name(&long).chars().count(), 100);
    }
}
