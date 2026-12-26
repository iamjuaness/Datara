//! Trained models of a project (spec 11.15). The Python Worker trains and applies them.

use std::future::Future;

use datara_shared::ids::{DatasetId, DatasetVersionId, ModelId, ProjectId};
use jiff::Timestamp;
use serde::{Deserialize, Serialize};

use crate::dataset::transform::{self, Step};
use crate::error::{DomainError, ErrorCode};
use crate::statistics::{Metric, StatResult, StatTable};

/// The maximum number of features of a model.
pub const MAX_MODEL_FEATURES: usize = 1000;

/// The number of checks that a model keeps.
pub const MAX_CHECKS: usize = 20;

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
    /// The risk of an event. The target is the time, and some rows do not have the event yet.
    Survival,
    /// Groups of rows that are similar. The model has no target.
    Segments,
    /// The rows that differ the most from the others. The model has no target.
    Anomalies,
}

impl ModelTask {
    #[must_use]
    pub fn has_target(self) -> bool {
        matches!(
            self,
            Self::Regression | Self::Classification | Self::Survival
        )
    }
}

/// The algorithm of a model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Algorithm {
    /// Datara compares all algorithms and uses the best one.
    Auto,
    /// Linear regression, logistic regression for a classification, or the model of Cox for a risk.
    Linear,
    NaiveBayes,
    Neighbors,
    RandomForest,
    ExtraTrees,
    /// `HistGradientBoosting` of scikit-learn.
    GradientBoosting,
    Svm,
    /// The next three need a package that the user installs.
    Lightgbm,
    Xgboost,
    Catboost,
    /// The mean of the best algorithms of the comparison.
    Blend,
}

/// The score that selects a model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelMetric {
    R2,
    Mae,
    Rmse,
    Rmsle,
    Accuracy,
    BalancedAccuracy,
    F1Macro,
    RocAuc,
    LogLoss,
}

impl ModelMetric {
    fn fits(self, task: ModelTask) -> bool {
        let number = matches!(self, Self::R2 | Self::Mae | Self::Rmse | Self::Rmsle);
        match task {
            ModelTask::Regression => number,
            ModelTask::Classification => !number,
            // Datara always uses the C-index for a risk.
            _ => false,
        }
    }
}

/// What to train.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModelSpec {
    pub task: ModelTask,
    pub algorithm: Algorithm,
    /// The column to predict, or the time until the event. Empty for a task without a target.
    #[serde(default)]
    pub target: String,
    /// The column that tells if the event happened, for a survival task.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub event: Option<String>,
    pub features: Vec<String>,
    /// The date column that puts the rows in order. The newest rows are then the test rows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
    /// The rows with the same value, for example of one patient, are all in the training or all in
    /// the test.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    /// `None` lets Datara select the score.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metric: Option<ModelMetric>,
    /// Searches better settings of the algorithms. The training needs more time.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub tune: bool,
}

impl ModelSpec {
    /// The columns that the training reads: the target, the features, the event, the group and
    /// the date.
    #[must_use]
    pub fn columns(&self) -> Vec<String> {
        let date = self.date.iter().filter(|d| !self.features.contains(d));
        std::iter::once(&self.target)
            .filter(|target| !target.is_empty())
            .chain(&self.features)
            .chain(&self.event)
            .chain(self.group.iter().filter(|g| self.event.as_ref() != Some(g)))
            .chain(date)
            .cloned()
            .collect()
    }
}

/// How a model predicts the rows of a table.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PredictOptions {
    /// The limit of the chance for the value to find, in a target with two values. `None` uses 50%.
    pub threshold: Option<f64>,
    /// A model that did not learn from a row predicts it. The table must have the target.
    pub out_of_fold: bool,
}

/// How much a person can trust a model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelLevel {
    Good,
    /// Better than the simple rule, but with many errors.
    Fair,
    /// Almost equal to the simple rule.
    Weak,
}

/// One model of the comparison. The simple rule has the name `baseline`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Candidate {
    pub algorithm: String,
    /// The mean score of the cross-validation.
    pub score: f64,
    /// The standard error of the score.
    #[serde(default)]
    pub spread: Option<f64>,
    /// The mean score on the rows of the training. A large difference shows a model that learned
    /// its rows by heart.
    #[serde(default)]
    pub train: Option<f64>,
    #[serde(default)]
    pub seconds: Option<f64>,
    pub chosen: bool,
}

/// The number of test rows of each real class (a row) and each predicted class (a column).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Confusion {
    pub labels: Vec<String>,
    pub counts: Vec<Vec<u64>>,
}

/// The test rows that each limit finds, for a target with two values.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Curve {
    /// The test rows that have the value to find.
    pub positives: u64,
    pub negatives: u64,
    /// The limit of the chance, the correct alarms and the false alarms. The highest limit is first.
    pub points: Vec<(f64, u64, u64)>,
}

/// How a model works with the rows of today.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CheckLevel {
    Stable,
    /// The score is good, but some columns changed.
    Watch,
    /// The model is worse, or the columns changed much.
    Changed,
}

/// The answer of the engine to a check.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CheckResult {
    pub level: CheckLevel,
    pub metrics: Vec<Metric>,
    /// The change of each column.
    pub table: StatTable,
    pub conclusion: String,
    pub notes: Vec<String>,
}

/// A comparison of a model with later data.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ModelCheck {
    pub created_at: String,
    pub dataset_name: String,
    pub version_number: u32,
    pub result: CheckResult,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InputKind {
    Number,
    Category,
    Date,
}

/// A value that a person writes to get one prediction.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModelInput {
    pub name: String,
    pub kind: InputKind,
    /// A usual value.
    pub value: String,
    /// The known categories.
    pub options: Vec<String>,
}

/// What a person must know about a trained model, in addition to its scores.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ModelReport {
    /// The algorithm that the model uses. `None` for a task without a target.
    pub algorithm: Option<Algorithm>,
    pub level: Option<ModelLevel>,
    pub score_name: String,
    pub candidates: Vec<Candidate>,
    /// The warnings, and the features that the model does not use.
    pub notes: Vec<String>,
    pub confusion: Option<Confusion>,
    /// The class of the effects in the table, for a target with two classes.
    pub positive: Option<String>,
    /// The real value and the prediction of some test rows.
    pub points: Vec<(f64, f64)>,
    pub inputs: Vec<ModelInput>,
    /// The score of `score_name` on the test rows. A model before stage 19 has none.
    #[serde(default)]
    pub score: Option<f64>,
    /// The mark of the test rows. Only the scores of models with an equal mark are comparable.
    #[serde(default)]
    pub test_rows: Option<String>,
    #[serde(default)]
    pub curve: Option<Curve>,
    /// The names and the values that another person needs to repeat the training.
    #[serde(default)]
    pub settings: Vec<(String, String)>,
    /// The checks with later data, newest first.
    #[serde(default)]
    pub checks: Vec<ModelCheck>,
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
        || spec.target.is_empty() == spec.task.has_target()
    {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            format!(
                "Select from 1 to {MAX_MODEL_FEATURES} different features that are not the target."
            ),
        ));
    }
    let not_a_feature = |name: &String| !spec.features.contains(name) && *name != spec.target;
    let message = if (spec.task == ModelTask::Survival) != spec.event.is_some() {
        "A risk needs the column of the time and the column of the event."
    } else if !spec.event.iter().chain(&spec.group).all(not_a_feature) {
        "The event and the group cannot be the target or a feature."
    } else if spec.date.is_some() && spec.group.is_some() {
        "Select the order of a date or a group, not the two."
    } else if spec.metric.is_some_and(|m| !m.fits(spec.task)) {
        "The metric does not fit this task."
    } else {
        return transform::validate(steps);
    };
    Err(DomainError::new(ErrorCode::ValidationFailed, message))
}

/// The port that stores the models.
pub trait ModelRepository: Send + Sync {
    /// Saves a model. If the model exists, only its result changes.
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
            event: None,
            date: None,
            group: None,
            metric: None,
            tune: false,
        }
    }

    #[test]
    fn the_options_must_fit_the_task() {
        let fails = |change: fn(&mut ModelSpec)| {
            let mut changed = spec("price", &["size"]);
            change(&mut changed);
            validate(&changed, &[]).is_err()
        };
        assert!(!fails(|s| s.metric = Some(ModelMetric::Rmsle)));
        assert!(!fails(|s| s.group = Some("client".into())));
        assert!(fails(|s| s.metric = Some(ModelMetric::RocAuc)));
        assert!(fails(|s| s.group = Some("size".into())));
        assert!(fails(|s| s.event = Some("paid".into())));
        assert!(fails(|s| s.task = ModelTask::Survival));
        assert!(fails(|s| {
            s.group = Some("client".into());
            s.date = Some("day".into());
        }));
        let mut risk = spec("months", &["age"]);
        risk.task = ModelTask::Survival;
        risk.event = Some("died".into());
        risk.group = Some("patient".into());
        assert!(validate(&risk, &[]).is_ok());
        assert_eq!(risk.columns(), ["months", "age", "died", "patient"]);
        risk.metric = Some(ModelMetric::F1Macro);
        assert!(validate(&risk, &[]).is_err());
        assert_eq!(serde_json::to_value(&risk).unwrap()["metric"], "f1_macro");
    }

    #[test]
    fn a_model_without_a_target_reads_only_its_features() {
        let mut groups = spec("", &["size", "day"]);
        assert!(
            validate(&groups, &[]).is_err(),
            "a prediction needs a target"
        );
        groups.task = ModelTask::Segments;
        groups.date = Some("day".into());
        assert!(validate(&groups, &[]).is_ok());
        assert_eq!(groups.columns(), ["size", "day"]);
        let mut dated = spec("price", &["size"]);
        dated.date = Some("day".into());
        assert_eq!(dated.columns(), ["price", "size", "day"]);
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
