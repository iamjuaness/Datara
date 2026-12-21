//! Trained models of a project (spec 11.15). The Python Worker trains and applies them.

use std::future::Future;

use datara_shared::ids::{DatasetId, DatasetVersionId, ModelId, ProjectId};
use jiff::Timestamp;
use serde::{Deserialize, Serialize};

use crate::dataset::transform::{self, Step};
use crate::error::{DomainError, ErrorCode};
use crate::statistics::StatResult;

/// The maximum number of features of a model.
pub const MAX_MODEL_FEATURES: usize = 50;

/// The maximum number of characters in a model name.
pub const MAX_MODEL_NAME_CHARS: usize = 120;

/// What the model predicts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelTask {
    /// A number.
    Regression,
    /// A class, as text.
    Classification,
}

/// The scikit-learn algorithm of a model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Algorithm {
    /// Linear regression, or logistic regression for a classification.
    Linear,
    RandomForest,
    /// `HistGradientBoosting` of scikit-learn.
    GradientBoosting,
}

/// What to train.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModelSpec {
    pub task: ModelTask,
    pub algorithm: Algorithm,
    pub target: String,
    pub features: Vec<String>,
}

impl ModelSpec {
    /// The columns that the training reads: the target, then the features.
    #[must_use]
    pub fn columns(&self) -> Vec<String> {
        std::iter::once(&self.target)
            .chain(&self.features)
            .cloned()
            .collect()
    }
}

/// A trained model. The model file is `models/<id>.joblib` in the project folder.
#[derive(Debug, Clone, PartialEq)]
pub struct Model {
    pub id: ModelId,
    pub project_id: ProjectId,
    pub dataset_id: DatasetId,
    pub version_id: DatasetVersionId,
    pub name: String,
    pub spec: ModelSpec,
    pub steps: Vec<Step>,
    /// The scores on the test rows and the feature importance.
    pub result: StatResult,
    pub created_at: Timestamp,
}

impl Model {
    /// The path of the model file, relative to the project folder.
    #[must_use]
    pub fn file(id: ModelId) -> String {
        format!("models/{id}.joblib")
    }
}

/// Trims a model name and checks its length.
///
/// # Errors
///
/// `VALIDATION_FAILED`.
pub fn parse_name(name: &str) -> Result<String, DomainError> {
    let name = name.trim();
    let count = name.chars().count();
    if count == 0 || count > MAX_MODEL_NAME_CHARS {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            format!("The name must have 1 to {MAX_MODEL_NAME_CHARS} characters."),
        ));
    }
    Ok(name.to_owned())
}

/// Checks a model spec and its recipe before the training.
///
/// # Errors
///
/// `VALIDATION_FAILED`.
pub fn validate(spec: &ModelSpec, steps: &[Step]) -> Result<(), DomainError> {
    let mut seen = std::collections::HashSet::new();
    let unique = spec.features.iter().all(|f| seen.insert(f));
    if spec.features.is_empty()
        || spec.features.len() > MAX_MODEL_FEATURES
        || !unique
        || spec.features.contains(&spec.target)
    {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            format!(
                "Select from 1 to {MAX_MODEL_FEATURES} different features that are not the target."
            ),
        ));
    }
    transform::validate(steps)
}

/// The port that stores the models.
pub trait ModelRepository: Send + Sync {
    fn save(&self, model: &Model) -> impl Future<Output = Result<(), DomainError>> + Send;

    fn get(&self, id: ModelId) -> impl Future<Output = Result<Option<Model>, DomainError>> + Send;

    /// Returns the models of a project, newest first.
    fn list(
        &self,
        project_id: ProjectId,
    ) -> impl Future<Output = Result<Vec<Model>, DomainError>> + Send;

    /// Deletes a model record. A model that does not exist is not an error.
    fn delete(&self, id: ModelId) -> impl Future<Output = Result<(), DomainError>> + Send;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(target: &str, features: &[&str]) -> ModelSpec {
        ModelSpec {
            task: ModelTask::Regression,
            algorithm: Algorithm::RandomForest,
            target: target.into(),
            features: features.iter().map(|f| (*f).to_owned()).collect(),
        }
    }

    #[test]
    fn specs_validate_their_features_and_names() {
        assert!(validate(&spec("price", &["size", "region"]), &[]).is_ok());
        for bad in [
            spec("price", &[]),
            spec("price", &["price"]),
            spec("price", &["size", "size"]),
        ] {
            assert_eq!(
                validate(&bad, &[]).unwrap_err().code(),
                ErrorCode::ValidationFailed
            );
        }
        assert_eq!(parse_name("  Price model ").unwrap(), "Price model");
        assert!(parse_name(" ").is_err());
        assert_eq!(
            serde_json::to_value(spec("y", &["x"])).unwrap(),
            serde_json::json!({"task":"regression","algorithm":"random_forest","target":"y","features":["x"]})
        );
    }
}
