//! Trained models of a project (spec 11.15). The Python Worker trains and applies them.

use std::collections::BTreeMap;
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

/// The algorithm of a model. `runtimes/python/worker/algorithms.json` describes each one with its
/// settings.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Algorithm {
    /// Datara compares the usual algorithms and uses the best one.
    Auto,
    /// Linear regression, logistic regression for a classification, or the model of Cox for a risk.
    Linear,
    Lasso,
    ElasticNet,
    NaiveBayes,
    LinearDiscriminant,
    DecisionTree,
    AdaBoost,
    NeuralNetwork,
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
    /// A linear model that joins the answers of the other algorithms.
    Stack,
    /// The next four find segments.
    Kmeans,
    GaussianMixture,
    Hierarchical,
    Hdbscan,
    /// The next three find unusual rows.
    IsolationForest,
    OutlierFactor,
    OneClassSvm,
}

impl Algorithm {
    /// Tells if the training compares some algorithms.
    #[must_use]
    pub fn compares(self) -> bool {
        matches!(self, Self::Auto | Self::Blend | Self::Stack)
    }
}

/// The settings by hand: the values of each algorithm as texts. The engine checks them.
pub type AlgorithmSettings = BTreeMap<Algorithm, BTreeMap<String, String>>;

/// How the model fills the blanks of a number column.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Blanks {
    Median,
    Mean,
    /// The mean of the nearest rows.
    Neighbors,
    /// A small model for each column.
    Iterative,
    /// The algorithm reads the blanks. An algorithm that cannot uses the median.
    Keep,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Scale {
    Standard,
    /// The median and the quartiles, for columns with extreme values.
    Robust,
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Categories {
    /// One column for each value.
    OneHot,
    /// One number for each value.
    Ordinal,
}

/// The preparation of the columns inside the model. It learns only from the training rows.
/// `None` uses the recommendation of Datara for each algorithm.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Preparation {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blanks: Option<Blanks>,
    /// Adds a column that tells which values were blank.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blank_marks: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale: Option<Scale>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub categories: Option<Categories>,
    /// The most values of a text column. The other values become one group.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub levels: Option<u8>,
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
    /// The algorithms to compare, with `algorithm` as `auto`, `blend` or `stack`. Empty uses the
    /// usual ones.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub algorithms: Vec<Algorithm>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub settings: AlgorithmSettings,
    /// The parts of the cross-validation. `None` uses 5, or 3 with many rows or with a date.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folds: Option<u8>,
    /// The percent of the rows for the test. `None` uses 20.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub test_share: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preparation: Option<Preparation>,
    /// The number of segments. `None` lets Datara find it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clusters: Option<u8>,
    /// The percent of the rows that are unusual, as a decimal text. `None` uses 1.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unusual_percent: Option<String>,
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
    /// The algorithms of the candidate with their settings, to train it again.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub settings: AlgorithmSettings,
}

/// What a chart of a model shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChartKind {
    /// The real values and the predictions.
    Predicted,
    /// The error of each prediction.
    Residuals,
    /// The chances and the real shares.
    Calibration,
    /// The score with more rows.
    Learning,
    /// The mean prediction for each value of a column.
    Effect,
}

/// Some points with a name.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChartSeries {
    pub name: String,
    pub points: Vec<(f64, f64)>,
}

/// A chart of a model with its meaning.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ModelChart {
    pub kind: ChartKind,
    pub title: String,
    /// The names of the axes.
    pub x: String,
    pub y: String,
    /// The texts of the x axis, for a column with categories. The x of a point is then a position.
    #[serde(default)]
    pub labels: Vec<String>,
    pub series: Vec<ChartSeries>,
    pub conclusion: String,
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
    /// The real value and the prediction of some test rows. A model after stage 31 has them in
    /// `charts`.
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
    /// The charts of the errors and of the most important columns.
    #[serde(default)]
    pub charts: Vec<ModelChart>,
    /// What the analyst can say about the model, and what not.
    #[serde(default)]
    pub findings: Vec<String>,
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
    } else if !spec.algorithms.is_empty() && !spec.algorithm.compares() {
        "Select one algorithm, or a list to compare, not the two."
    } else if spec.algorithms.contains(&Algorithm::Auto) {
        "The list of algorithms cannot have the automatic selection."
    } else if spec.folds.is_some_and(|f| !(3..=10).contains(&f)) {
        "Select from 3 to 10 parts for the validation."
    } else if spec.test_share.is_some_and(|s| !(10..=40).contains(&s)) {
        "Select from 10% to 40% of the rows for the test."
    } else if spec
        .preparation
        .as_ref()
        .is_some_and(|p| p.levels.is_some_and(|l| !(2..=100).contains(&l)))
    {
        "Select from 2 to 100 values for a text column."
    } else if !spec.task.has_target()
        && (!spec.algorithms.is_empty()
            || spec.preparation.is_some()
            || spec.folds.is_some()
            || spec.test_share.is_some())
    {
        "The list of algorithms, the preparation and the test are only for a model that predicts a column."
    } else if spec.clusters.is_some_and(|c| !(2..=20).contains(&c)) {
        "Select from 2 to 20 segments."
    } else if spec.clusters.is_some() && spec.task != ModelTask::Segments {
        "Only a model of segments has a number of segments."
    } else if spec.unusual_percent.is_some() && spec.task != ModelTask::Anomalies {
        "Only a model of unusual rows has a percent of unusual rows."
    } else if spec
        .unusual_percent
        .as_ref()
        .is_some_and(|p| !p.parse().is_ok_and(|p: f64| (0.1..=50.0).contains(&p)))
    {
        "Select from 0.1% to 50% of unusual rows."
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
            algorithms: vec![],
            settings: AlgorithmSettings::new(),
            folds: None,
            test_share: None,
            preparation: None,
            clusters: None,
            unusual_percent: None,
        }
    }

    #[test]
    fn the_design_of_the_user_has_limits_and_survives_a_save() {
        let text = r#"{"task":"regression","algorithm":"auto","target":"price","features":["size"],
            "algorithms":["lasso","ada_boost"],"settings":{"lasso":{"alpha":"0.5"}},"folds":4,"test_share":30,
            "preparation":{"blanks":"neighbors","blank_marks":false,"levels":12}}"#;
        let spec: ModelSpec = serde_json::from_str(text).unwrap();
        assert!(validate(&spec, &[]).is_ok());
        let again: serde_json::Value = serde_json::from_str(text).unwrap();
        assert_eq!(serde_json::to_value(&spec).unwrap(), again);
        let fails = |change: fn(&mut ModelSpec)| {
            let mut changed = spec.clone();
            change(&mut changed);
            validate(&changed, &[]).is_err()
        };
        assert!(!fails(|s| s.algorithm = Algorithm::Stack));
        assert!(fails(|s| s.algorithm = Algorithm::Lasso));
        assert!(fails(|s| s.algorithms.push(Algorithm::Auto)));
        assert!(fails(|s| s.folds = Some(2)));
        assert!(fails(|s| s.test_share = Some(41)));
        assert!(fails(|s| s.preparation = Some(Preparation {
            levels: Some(1),
            ..Preparation::default()
        })));
        assert!(fails(|s| s.clusters = Some(3)));
        assert!(fails(|s| s.unusual_percent = Some("2".into())));

        let groups = |clusters, unusual_percent: Option<&str>, task| ModelSpec {
            task,
            algorithm: Algorithm::Auto,
            clusters,
            unusual_percent: unusual_percent.map(Into::into),
            ..self::spec("", &["size"])
        };
        assert!(validate(&groups(Some(3), None, ModelTask::Segments), &[]).is_ok());
        assert!(validate(&groups(Some(21), None, ModelTask::Segments), &[]).is_err());
        assert!(validate(&groups(None, Some("0.5"), ModelTask::Anomalies), &[]).is_ok());
        let mut listed = groups(None, None, ModelTask::Segments);
        listed.algorithms = vec![Algorithm::Hdbscan];
        assert!(validate(&listed, &[]).is_err());
        for bad in ["0", "51", "NaN", "many"] {
            assert!(validate(&groups(None, Some(bad), ModelTask::Anomalies), &[]).is_err());
        }
    }

    #[test]
    fn the_table_of_algorithms_has_all_the_algorithms() {
        let table = include_str!("../../../runtimes/python/worker/algorithms.json");
        let names: BTreeMap<Algorithm, serde_json::Value> = serde_json::from_str(table).unwrap();
        assert_eq!(names.len(), 25);
        assert!(!names.contains_key(&Algorithm::Auto));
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
