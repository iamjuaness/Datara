//! Kaggle: the data of a competition or of a dataset, the submissions and the notebooks
//! (`docs/specifications/professional-evolution.md`, stage 26).

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{DomainError, ErrorCode};

/// The maximum number of characters in the note of a submission.
pub const MAX_NOTE_CHARS: usize = 500;

/// The place of the data on Kaggle.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KaggleSource {
    Competition(String),
    Dataset { owner: String, name: String },
}

impl KaggleSource {
    /// Reads the address of a page, `owner/name` for a dataset, or the short name of a competition.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for another text.
    pub fn parse(text: &str) -> Result<Self, DomainError> {
        let text = text.trim();
        let path = match text.split_once("kaggle.com/") {
            Some((_, path)) => path,
            None if text.contains("://") => "",
            None => text,
        };
        let path = path.split(['?', '#']).next().unwrap_or_default();
        let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
        let source = match parts.as_slice() {
            ["competitions" | "c", name, ..] | [name] => Self::Competition((*name).to_owned()),
            ["datasets", owner, name, ..] | [owner, name] => Self::Dataset {
                owner: (*owner).to_owned(),
                name: (*name).to_owned(),
            },
            _ => return Err(bad_address()),
        };
        let names: Vec<&str> = match &source {
            Self::Competition(name) => vec![name],
            Self::Dataset { owner, name } => vec![owner, name],
        };
        if names.into_iter().all(is_short_name) {
            Ok(source)
        } else {
            Err(bad_address())
        }
    }

    /// The short name of a competition.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for the address of a dataset or for another text.
    pub fn competition(text: &str) -> Result<String, DomainError> {
        match Self::parse(text)? {
            Self::Competition(name) => Ok(name),
            Self::Dataset { .. } => Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "This is the address of a dataset. Enter the address of the competition.",
            )),
        }
    }
}

fn is_short_name(text: &str) -> bool {
    text.len() <= 100
        && text
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
}

fn bad_address() -> DomainError {
    DomainError::new(
        ErrorCode::ValidationFailed,
        "Enter the address of the page on Kaggle, for example https://www.kaggle.com/competitions/titanic.",
    )
}

/// The result of the comparison of a submission with the sample file of the competition.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct SubmissionCheck {
    pub rows: u64,
    /// The columns that go to the file, in the order of the sample.
    pub columns: Vec<String>,
    /// The columns of the table that do not go to the file.
    pub ignored: Vec<String>,
    /// Each problem with its cause. The file is correct if there is none.
    pub problems: Vec<String>,
}

/// A submission of the user to a competition.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Submission {
    pub date: String,
    pub file: String,
    pub note: String,
    /// `pending`, `complete` or `error`.
    pub status: String,
    pub public_score: Option<String>,
    /// Kaggle shows it after the competition ends.
    pub private_score: Option<String>,
    pub error: Option<String>,
}

/// A notebook that goes to the account of the user.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KaggleNotebook {
    pub title: String,
    /// The text of the `.ipynb` file.
    pub text: String,
    /// The competition or the dataset with the data.
    pub source: String,
    /// Many competitions do not accept a notebook with internet.
    pub internet: bool,
}

/// A version of a notebook on Kaggle.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PushedNotebook {
    /// `owner/name`.
    pub name: String,
    pub address: String,
    pub version: u64,
}

/// The state of the last version of a notebook on Kaggle.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NotebookRun {
    /// `queued`, `running`, `complete`, `error` or `cancelled`.
    pub status: String,
    pub message: Option<String>,
}

/// The connection with Kaggle. It keeps the key in the credential store of the operating system.
pub trait Kaggle: Send + Sync {
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    fn has_key(&self) -> Result<bool, DomainError>;

    /// Asks Kaggle about the key, and saves it only if Kaggle accepts it. The key is a token, or the
    /// text of the file `kaggle.json`.
    fn set_key(&self, key: &str) -> impl Future<Output = Result<(), DomainError>> + Send;

    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    fn delete_key(&self) -> Result<(), DomainError>;

    /// Reads all the files into `folder` as one ZIP file, and returns its path. A public dataset
    /// needs no key.
    fn download(
        &self,
        source: &KaggleSource,
        folder: &Path,
    ) -> impl Future<Output = Result<PathBuf, DomainError>> + Send;

    /// Sends a file to a competition, and returns the message of Kaggle.
    fn submit(
        &self,
        competition: &str,
        file: &Path,
        note: &str,
    ) -> impl Future<Output = Result<String, DomainError>> + Send;

    /// The submissions of the user, the newest first.
    fn submissions(
        &self,
        competition: &str,
    ) -> impl Future<Output = Result<Vec<Submission>, DomainError>> + Send;

    /// Saves a private notebook, and Kaggle runs it. The same title makes a new version.
    fn push(
        &self,
        notebook: &KaggleNotebook,
        source: &KaggleSource,
    ) -> impl Future<Output = Result<PushedNotebook, DomainError>> + Send;

    /// The state of the last version of a notebook, `owner/name`.
    fn run(&self, name: &str) -> impl Future<Output = Result<NotebookRun, DomainError>> + Send;

    /// Sends the file `submission.csv` of a version of a notebook to a competition.
    fn submit_notebook(
        &self,
        competition: &str,
        name: &str,
        version: u64,
        note: &str,
    ) -> impl Future<Output = Result<String, DomainError>> + Send;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_gives_the_competition_or_the_dataset() {
        let competition = |name: &str| KaggleSource::Competition(name.to_owned());
        let dataset = KaggleSource::Dataset {
            owner: "uciml".to_owned(),
            name: "iris".to_owned(),
        };
        for (text, expected) in [
            ("titanic", competition("titanic")),
            (
                " https://www.kaggle.com/competitions/titanic/data?select=a.csv ",
                competition("titanic"),
            ),
            (
                "kaggle.com/c/novartis-breastcancer",
                competition("novartis-breastcancer"),
            ),
            ("uciml/iris", dataset.clone()),
            ("https://www.kaggle.com/datasets/uciml/iris#top", dataset),
        ] {
            assert_eq!(KaggleSource::parse(text).unwrap(), expected, "{text}");
        }
        for text in [
            "",
            "https://example.com/titanic",
            "../../x",
            "a b",
            "https://www.kaggle.com/",
        ] {
            assert!(KaggleSource::parse(text).is_err(), "{text}");
        }
        assert!(KaggleSource::competition("uciml/iris").is_err());
    }
}
