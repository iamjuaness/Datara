//! Kaggle commands: the key, the data of a competition, the submissions and the notebooks
//! (`professional-evolution.md`, stage 26).

use std::path::PathBuf;

use datara_application::kaggle::KaggleService;
use datara_domain::kaggle::{
    KaggleNotebook, NotebookRun, PushedNotebook, Submission, SubmissionCheck,
};
use datara_infrastructure::polars::PolarsDatasetReader;
use datara_shared::ids::{DatasetId, ProjectId};
use datara_storage::local::LocalStorageProvider;
use datara_storage::sqlite::SqliteDatasetRepository;
use tauri::State;

use crate::commands::imports::Imports;
use crate::error::IpcError;

#[cfg(not(test))]
type Client = datara_infrastructure::kaggle::KaggleClient;
// The tests never use the network or the credential store of the computer.
#[cfg(test)]
type Client = fakes::MemoryKaggle;

/// The Kaggle service that the app keeps in its state.
pub type KaggleTools =
    KaggleService<SqliteDatasetRepository, LocalStorageProvider, PolarsDatasetReader, Client>;

/// Makes the Kaggle service of the app.
#[must_use]
pub fn service(datasets: crate::commands::datasets::Datasets) -> KaggleTools {
    #[cfg(not(test))]
    let client = Client::new(datara_infrastructure::ai::KeyringStore::new("datara"));
    #[cfg(test)]
    let client = Client::default();
    KaggleService::new(datasets, client)
}

/// Tells if the credential store has a key. No command returns the key.
#[tauri::command]
pub fn kaggle_has_key(kaggle: State<'_, KaggleTools>) -> Result<bool, IpcError> {
    Ok(kaggle.has_key()?)
}

/// Saves the token, or the text of `kaggle.json`, if Kaggle accepts it.
#[tauri::command]
pub async fn kaggle_set_key(kaggle: State<'_, KaggleTools>, key: String) -> Result<(), IpcError> {
    Ok(kaggle.set_key(&key).await?)
}

#[tauri::command]
pub fn kaggle_delete_key(kaggle: State<'_, KaggleTools>) -> Result<(), IpcError> {
    Ok(kaggle.delete_key()?)
}

/// Reads the files of a competition or of a dataset, and returns the path for the import dialog.
#[tauri::command]
pub async fn kaggle_download(
    kaggle: State<'_, KaggleTools>,
    imports: State<'_, Imports>,
    project_id: ProjectId,
    address: String,
) -> Result<PathBuf, IpcError> {
    let folder = imports.download_folder(project_id).await?;
    Ok(kaggle.download(&address, &folder).await?)
}

/// Compares a table with the sample file. With a `path`, it writes the CSV file if it is correct.
#[tauri::command]
pub async fn kaggle_check(
    kaggle: State<'_, KaggleTools>,
    dataset_id: DatasetId,
    sample_id: DatasetId,
    path: Option<PathBuf>,
) -> Result<SubmissionCheck, IpcError> {
    Ok(kaggle.check(dataset_id, sample_id, path.as_deref()).await?)
}

/// Sends a table to a competition, and returns the message of Kaggle.
#[tauri::command]
pub async fn kaggle_submit(
    kaggle: State<'_, KaggleTools>,
    dataset_id: DatasetId,
    sample_id: DatasetId,
    competition: String,
    note: String,
) -> Result<String, IpcError> {
    Ok(kaggle
        .submit(dataset_id, sample_id, &competition, &note)
        .await?)
}

/// Returns the last submissions of the user with their scores.
#[tauri::command]
pub async fn kaggle_submissions(
    kaggle: State<'_, KaggleTools>,
    competition: String,
) -> Result<Vec<Submission>, IpcError> {
    Ok(kaggle.submissions(&competition).await?)
}

/// Saves a private notebook in the account of the user, and Kaggle runs it.
#[tauri::command]
pub async fn kaggle_push_notebook(
    kaggle: State<'_, KaggleTools>,
    notebook: KaggleNotebook,
) -> Result<PushedNotebook, IpcError> {
    Ok(kaggle.push(&notebook).await?)
}

/// Returns the state of the last version of a notebook on Kaggle.
#[tauri::command]
pub async fn kaggle_notebook_run(
    kaggle: State<'_, KaggleTools>,
    name: String,
) -> Result<NotebookRun, IpcError> {
    Ok(kaggle.run(&name).await?)
}

/// Sends the file `submission.csv` of a version of a notebook to a competition.
#[tauri::command]
pub async fn kaggle_submit_notebook(
    kaggle: State<'_, KaggleTools>,
    competition: String,
    name: String,
    version: u64,
    note: String,
) -> Result<String, IpcError> {
    Ok(kaggle
        .submit_notebook(&competition, &name, version, &note)
        .await?)
}

#[cfg(test)]
pub mod fakes {
    use std::path::{Path, PathBuf};
    use std::sync::Mutex;

    use datara_domain::error::{DomainError, ErrorCode};
    use datara_domain::kaggle::{
        Kaggle, KaggleNotebook, KaggleSource, NotebookRun, PushedNotebook, Submission,
    };

    /// Keeps the key and the files that it receives in memory.
    #[derive(Debug, Default)]
    pub struct MemoryKaggle {
        key: Mutex<Option<String>>,
        files: Mutex<Vec<(String, String)>>,
    }

    impl Kaggle for MemoryKaggle {
        fn has_key(&self) -> Result<bool, DomainError> {
            Ok(self.key.lock().unwrap().is_some())
        }

        async fn set_key(&self, key: &str) -> Result<(), DomainError> {
            if key == "wrong" {
                return Err(DomainError::new(
                    ErrorCode::SourceUnavailable,
                    "Kaggle did not accept the key.",
                ));
            }
            *self.key.lock().unwrap() = Some(key.to_owned());
            Ok(())
        }

        fn delete_key(&self) -> Result<(), DomainError> {
            *self.key.lock().unwrap() = None;
            Ok(())
        }

        async fn download(
            &self,
            source: &KaggleSource,
            folder: &Path,
        ) -> Result<PathBuf, DomainError> {
            std::fs::create_dir_all(folder).unwrap();
            let file = folder.join("data.csv");
            std::fs::write(&file, format!("source\n{source:?}\n")).unwrap();
            Ok(file)
        }

        async fn submit(
            &self,
            competition: &str,
            file: &Path,
            _note: &str,
        ) -> Result<String, DomainError> {
            let text = std::fs::read_to_string(file).unwrap();
            self.files
                .lock()
                .unwrap()
                .push((competition.to_owned(), text));
            Ok("Received".to_owned())
        }

        /// The note is the text of the file, so a test can check what leaves the app.
        async fn submissions(&self, competition: &str) -> Result<Vec<Submission>, DomainError> {
            let files = self.files.lock().unwrap();
            Ok(files
                .iter()
                .filter(|(name, _)| name == competition)
                .map(|(_, text)| Submission {
                    date: "2026-12-26T10:00:00Z".to_owned(),
                    file: "submission.csv".to_owned(),
                    note: text.clone(),
                    status: "complete".to_owned(),
                    public_score: Some("0.8".to_owned()),
                    private_score: None,
                    error: None,
                })
                .collect())
        }

        async fn push(
            &self,
            notebook: &KaggleNotebook,
            _source: &KaggleSource,
        ) -> Result<PushedNotebook, DomainError> {
            Ok(PushedNotebook {
                name: format!("ana/{}", notebook.title),
                address: "https://www.kaggle.com/code/ana/x".to_owned(),
                version: 1,
            })
        }

        async fn run(&self, _name: &str) -> Result<NotebookRun, DomainError> {
            Ok(NotebookRun {
                status: "complete".to_owned(),
                message: None,
            })
        }

        async fn submit_notebook(
            &self,
            _competition: &str,
            name: &str,
            version: u64,
            _note: &str,
        ) -> Result<String, DomainError> {
            Ok(format!("{name} {version}"))
        }
    }
}
