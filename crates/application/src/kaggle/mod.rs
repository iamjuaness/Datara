//! Kaggle use cases: read the data of a competition, check and send a submission, and send a
//! notebook (`docs/specifications/professional-evolution.md`, stage 26).

use std::path::{Path, PathBuf};

use datara_domain::dataset::{DatasetReader, DatasetRepository};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::kaggle::{
    Kaggle, KaggleNotebook, KaggleSource, MAX_NOTE_CHARS, NotebookRun, PushedNotebook, Submission,
    SubmissionCheck,
};
use datara_domain::storage::StorageProvider;
use datara_shared::ids::{DatasetId, DatasetVersionId};

use crate::datasets::DatasetService;

/// The limits of the title of a notebook on Kaggle.
const TITLE_CHARS: std::ops::RangeInclusive<usize> = 5..=50;

/// The maximum size of a notebook on Kaggle.
const MAX_NOTEBOOK_BYTES: usize = 1024 * 1024;

/// Runs the Kaggle use cases.
#[derive(Debug, Clone)]
pub struct KaggleService<D, S, R, K> {
    datasets: DatasetService<D, S, R>,
    kaggle: K,
}

impl<D, S, R, K> KaggleService<D, S, R, K>
where
    D: DatasetRepository,
    S: StorageProvider,
    R: DatasetReader,
    K: Kaggle,
{
    #[must_use]
    pub fn new(datasets: DatasetService<D, S, R>, kaggle: K) -> Self {
        Self { datasets, kaggle }
    }

    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    pub fn has_key(&self) -> Result<bool, DomainError> {
        self.kaggle.has_key()
    }

    /// Saves the key if Kaggle accepts it.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED`, `SOURCE_UNAVAILABLE` or `STORAGE_ERROR`.
    pub async fn set_key(&self, text: &str) -> Result<(), DomainError> {
        self.kaggle.set_key(text).await
    }

    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    pub fn delete_key(&self) -> Result<(), DomainError> {
        self.kaggle.delete_key()
    }

    /// Reads the files of a competition or of a dataset into `folder`, and returns the path.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED`, `IMPORT_FAILED` or `SOURCE_UNAVAILABLE` with the cause.
    pub async fn download(&self, address: &str, folder: &Path) -> Result<PathBuf, DomainError> {
        self.kaggle
            .download(&KaggleSource::parse(address)?, folder)
            .await
    }

    /// Checks a table against the sample file. With `target`, it writes the file if it is correct.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED`, `DATASET_NOT_FOUND` or `STORAGE_ERROR`.
    pub async fn check(
        &self,
        id: DatasetId,
        sample: DatasetId,
        target: Option<&Path>,
    ) -> Result<SubmissionCheck, DomainError> {
        self.datasets.submission(id, sample, target).await
    }

    /// Writes the file and sends it to the competition. A table with a problem does not go.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` with the first problem, or `SOURCE_UNAVAILABLE` with the cause.
    pub async fn submit(
        &self,
        id: DatasetId,
        sample: DatasetId,
        competition: &str,
        note: &str,
    ) -> Result<String, DomainError> {
        let competition = KaggleSource::competition(competition)?;
        check_note(note)?;
        let project = self.datasets.get(id).await?.dataset.project_id;
        let folder = self
            .datasets
            .project_root(project)
            .join("tmp")
            .join(format!("kaggle-{}", DatasetVersionId::new()));
        std::fs::create_dir_all(&folder).map_err(|e| {
            DomainError::new(ErrorCode::StorageError, "The file could not be saved.")
                .with_detail(e.to_string())
        })?;
        let file = folder.join("submission.csv");
        let sent = async {
            let check = self.datasets.submission(id, sample, Some(&file)).await?;
            match check.problems.into_iter().next() {
                Some(problem) => Err(DomainError::new(ErrorCode::ValidationFailed, problem)),
                None => self.kaggle.submit(&competition, &file, note).await,
            }
        }
        .await;
        if let Err(error) = std::fs::remove_dir_all(&folder) {
            tracing::warn!(%error, "the file of a submission could not be removed");
        }
        sent
    }

    /// The submissions of the user, the newest first.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` or `SOURCE_UNAVAILABLE`.
    pub async fn submissions(&self, competition: &str) -> Result<Vec<Submission>, DomainError> {
        self.kaggle
            .submissions(&KaggleSource::competition(competition)?)
            .await
    }

    /// Saves a private notebook in the account of the user, and Kaggle runs it.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` or `SOURCE_UNAVAILABLE`.
    pub async fn push(&self, notebook: &KaggleNotebook) -> Result<PushedNotebook, DomainError> {
        let source = KaggleSource::parse(&notebook.source)?;
        if !TITLE_CHARS.contains(&notebook.title.trim().chars().count()) {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "The title must have 5 to 50 characters.",
            ));
        }
        if notebook.text.len() > MAX_NOTEBOOK_BYTES {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "The notebook has more than 1 MB. Kaggle does not accept it.",
            ));
        }
        self.kaggle.push(notebook, &source).await
    }

    /// The state of the last version of a notebook on Kaggle.
    ///
    /// # Errors
    ///
    /// `SOURCE_UNAVAILABLE`.
    pub async fn run(&self, name: &str) -> Result<NotebookRun, DomainError> {
        self.kaggle.run(name).await
    }

    /// Sends the file `submission.csv` of a version of a notebook to a competition.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` or `SOURCE_UNAVAILABLE`.
    pub async fn submit_notebook(
        &self,
        competition: &str,
        name: &str,
        version: u64,
        note: &str,
    ) -> Result<String, DomainError> {
        check_note(note)?;
        self.kaggle
            .submit_notebook(
                &KaggleSource::competition(competition)?,
                name,
                version,
                note,
            )
            .await
    }
}

fn check_note(note: &str) -> Result<(), DomainError> {
    if note.chars().count() > MAX_NOTE_CHARS {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            format!("The note has more than {MAX_NOTE_CHARS} characters."),
        ));
    }
    Ok(())
}
