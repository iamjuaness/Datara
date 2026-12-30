//! Statistics tests and their saved results (spec 11.14). The Python Worker computes them.

use std::collections::BTreeMap;
use std::future::Future;
use std::path::Path;

use datara_shared::ids::{AnalysisId, DatasetId, DatasetVersionId, ProjectId};
use jiff::Timestamp;
use serde::{Deserialize, Serialize};

use crate::dataset::transform::{self, Step};
use crate::error::{DomainError, ErrorCode};
use crate::model::ModelReport;

/// The maximum number of features of a regression.
pub const MAX_FEATURES: usize = 10;

/// The maximum number of dimensions of a discovery.
pub const MAX_DIMENSIONS: usize = 10;

/// The maximum number of periods of a forecast.
pub const MAX_HORIZON: u32 = 365;

/// The maximum number of columns of a question about the components.
pub const MAX_COMPONENT_COLUMNS: usize = 30;

/// The maximum number of characters of the idea that the user writes before a test.
pub const MAX_EXPECTATION_CHARS: usize = 1000;

/// What a comparison reads. `Auto` lets the engine select it from the data.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Comparison {
    #[default]
    Auto,
    Means,
    Ranks,
}

/// The measure of a relation between two numbers.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Correlation {
    #[default]
    Auto,
    Pearson,
    Spearman,
    Kendall,
}

/// The columns that a question about repeated measures compares.
pub const REPEATED_COLUMNS: std::ops::RangeInclusive<usize> = 3..=20;

/// The longest season, in periods.
pub const MAX_SEASON: u32 = 400;

/// The parts of the real values that an interval of a forecast can have, in percent.
pub const LEVELS: [u8; 3] = [80, 90, 95];

/// The time that one value of a series covers. `Auto` lets the engine read it from the dates.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Period {
    #[default]
    Auto,
    Hour,
    Day,
    Week,
    Month,
    Quarter,
    Year,
}

impl Period {
    const fn month() -> Self {
        Self::Month
    }
}

/// How the rows of one period become one value.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PeriodValue {
    #[default]
    Sum,
    Mean,
    Last,
    Count,
}

/// The value of a period without rows.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Gaps {
    #[default]
    Auto,
    Zero,
    Interpolate,
}

/// What to do with the last period, because its rows can be incomplete.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LastPeriod {
    #[default]
    Auto,
    Keep,
    Drop,
}

/// A model of a forecast. `Blend` is the mean of the best models.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ForecastModel {
    Naive,
    SeasonalNaive,
    Drift,
    Simple,
    Croston,
    Theta,
    Fourier,
    Holt,
    HoltWinters,
    HoltWintersMul,
    Ets,
    Arima,
    Boosting,
    Blend,
}

/// The settings of a forecast. The forecasts before stage 32 have none.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ForecastOptions {
    /// The models to compare. With none, the engine selects a fast set.
    pub models: Vec<ForecastModel>,
    /// The model that makes the forecast. Without it, the engine uses the one that it recommends.
    pub choice: Option<ForecastModel>,
    pub period: Period,
    pub aggregation: PeriodValue,
    /// The periods of one season. `None` is the usual season of the period, and 1 is no season.
    pub season: Option<u32>,
    /// The part of the real values in the interval, in percent.
    pub level: u8,
    pub gaps: Gaps,
    pub last_period: LastPeriod,
    /// Makes one series for each value of this column.
    pub group: Option<String>,
}

impl Default for ForecastOptions {
    fn default() -> Self {
        Self {
            models: Vec::new(),
            choice: None,
            period: Period::Auto,
            aggregation: PeriodValue::Sum,
            season: None,
            level: 95,
            gaps: Gaps::Auto,
            last_period: LastPeriod::Auto,
            group: None,
        }
    }
}

/// The errors of a comparison of means. `Robust` does not need equal variances.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Variances {
    #[default]
    Auto,
    Classic,
    Robust,
}

/// The distribution of a count.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CountMethod {
    #[default]
    Auto,
    Poisson,
    NegativeBinomial,
}

/// How the engine makes two groups similar before it compares them.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Adjustment {
    #[default]
    Auto,
    Weights,
    DoublyRobust,
}

const fn half() -> f64 {
    0.5
}

const fn one_percent() -> f64 {
    0.01
}

/// A question about the columns of a dataset version.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "test", rename_all = "snake_case")]
pub enum StatTest {
    /// Is a number different in 2 or more groups? The analyses before stage 18 have the names
    /// `t_test` and `anova`.
    #[serde(alias = "t_test", alias = "anova")]
    Compare {
        column: String,
        group: String,
        #[serde(default)]
        method: Comparison,
    },
    /// Are two numbers of the same row different?
    Paired {
        before: String,
        after: String,
        #[serde(default)]
        method: Comparison,
    },
    /// Are two numbers related?
    Correlation {
        left: String,
        right: String,
        #[serde(default)]
        method: Correlation,
    },
    /// What changes the chance of one of the two values of `target`? `positive` is that value.
    Logistic {
        target: String,
        features: Vec<String>,
        #[serde(default)]
        positive: Option<String>,
    },
    /// Which of the two variants of an experiment is better? `control` is the usual variant.
    AbTest {
        variant: String,
        outcome: String,
        #[serde(default)]
        control: Option<String>,
    },
    /// How long is the time until an event? Without `event`, all the rows have the event.
    Survival {
        duration: String,
        #[serde(default)]
        event: Option<String>,
        #[serde(default)]
        group: Option<String>,
    },
    /// What is the chance that the sum of `value` in the next periods gets to `target`?
    Simulation {
        date: String,
        value: String,
        horizon: u32,
        #[serde(default)]
        target: Option<f64>,
    },
    /// Which number columns change together? The principal components.
    Components { columns: Vec<String> },
    /// Tests if two category columns are independent.
    ChiSquare { left: String, right: String },
    /// Tests if a number column has a normal distribution.
    Normality { column: String },
    /// Fits a linear regression of `target` on the `features`. A feature is a number or a category.
    Regression {
        target: String,
        features: Vec<String>,
    },
    /// Compares models with the past, and forecasts `horizon` periods of `value` by `date`.
    Forecast {
        date: String,
        value: String,
        horizon: u32,
        #[serde(flatten)]
        options: ForecastOptions,
    },
    /// What are the trend, the season and the rest of a series?
    Decomposition {
        date: String,
        value: String,
        #[serde(default)]
        period: Period,
        #[serde(default)]
        aggregation: PeriodValue,
        #[serde(default)]
        season: Option<u32>,
    },
    /// Is the level of a series stable, and does a period depend on the ones before it?
    Stationarity {
        date: String,
        value: String,
        #[serde(default)]
        period: Period,
        #[serde(default)]
        aggregation: PeriodValue,
    },
    /// Do two groups change a number, and does one change the effect of the other?
    TwoFactors {
        column: String,
        first: String,
        second: String,
        #[serde(default)]
        method: Variances,
    },
    /// Is a number different between groups with equal `covariates`?
    Ancova {
        column: String,
        group: String,
        covariates: Vec<String>,
        #[serde(default)]
        method: Variances,
    },
    /// Are three or more numbers of the same row different?
    Repeated {
        columns: Vec<String>,
        #[serde(default)]
        method: Comparison,
    },
    /// Are the variances of the groups equal, and are their values normal?
    EqualVariance { column: String, group: String },
    /// What changes a number of events?
    Counts {
        target: String,
        features: Vec<String>,
        #[serde(default)]
        method: CountMethod,
    },
    /// What changes the low, the middle or the high values of a number?
    Quantiles {
        target: String,
        features: Vec<String>,
        #[serde(default = "half")]
        quantile: f64,
    },
    /// What changes a number, if the rows are in groups?
    Mixed {
        target: String,
        features: Vec<String>,
        group: String,
    },
    /// Did an action change a number, compared with a group without the action? `unit` is the
    /// object of the rows, and `date` lets the engine check the trends before the action.
    Difference {
        value: String,
        treated: String,
        after: String,
        #[serde(default)]
        unit: Option<String>,
        #[serde(default)]
        date: Option<String>,
    },
    /// What is the effect of an action that was not random, with equal `features`?
    Treatment {
        treated: String,
        outcome: String,
        features: Vec<String>,
        #[serde(default)]
        method: Adjustment,
    },
    /// Which segments do the customers have? One row is one order.
    Rfm {
        customer: String,
        date: String,
        amount: String,
    },
    /// Do the new customers come back?
    Cohorts {
        customer: String,
        date: String,
        #[serde(default = "Period::month")]
        period: Period,
    },
    /// Which items are together in an order? `support` is the minimum part of the orders.
    Rules {
        order: String,
        item: String,
        #[serde(default = "one_percent")]
        support: f64,
    },
    /// Ranks the patterns of `measure` by its dimensions and, with a date column, by month (spec 11.17).
    Discover {
        measure: String,
        dimensions: Vec<String>,
        #[serde(default)]
        date: Option<String>,
    },
}

impl StatTest {
    /// The columns that the test reads, without duplicates, in order.
    #[must_use]
    pub fn columns(&self) -> Vec<String> {
        let mut columns = self.names();
        let mut seen = std::collections::HashSet::new();
        columns.retain(|c| seen.insert(c.clone()));
        columns
    }

    /// The columns of all the fields. A column in two fields is here two times.
    fn names(&self) -> Vec<String> {
        let many = |first: &[&String], rest: &[String]| {
            first.iter().copied().chain(rest).cloned().collect()
        };
        match self {
            Self::Compare {
                column: a,
                group: b,
                ..
            }
            | Self::Paired {
                before: a,
                after: b,
                ..
            }
            | Self::Correlation {
                left: a, right: b, ..
            }
            | Self::ChiSquare { left: a, right: b }
            | Self::AbTest {
                variant: a,
                outcome: b,
                ..
            }
            | Self::Decomposition {
                date: a, value: b, ..
            }
            | Self::Stationarity {
                date: a, value: b, ..
            }
            | Self::EqualVariance {
                column: a,
                group: b,
            }
            | Self::Cohorts {
                customer: a,
                date: b,
                ..
            }
            | Self::Rules {
                order: a, item: b, ..
            }
            | Self::Simulation {
                date: a, value: b, ..
            } => vec![a.clone(), b.clone()],
            Self::Survival {
                duration,
                event,
                group,
            } => std::iter::once(duration)
                .chain(event)
                .chain(group)
                .cloned()
                .collect(),
            Self::Discover {
                measure,
                dimensions,
                date,
            } => std::iter::once(measure)
                .chain(dimensions)
                .chain(date)
                .cloned()
                .collect(),
            Self::Components { columns } | Self::Repeated { columns, .. } => columns.clone(),
            Self::Forecast {
                date,
                value,
                options,
                ..
            } => many(&[date, value], options.group.as_slice()),
            Self::TwoFactors {
                column: a,
                first: b,
                second: c,
                ..
            }
            | Self::Rfm {
                customer: a,
                date: b,
                amount: c,
            } => many(&[a, b, c], &[]),
            Self::Ancova {
                column,
                group,
                covariates,
                ..
            } => many(&[column, group], covariates),
            Self::Counts {
                target, features, ..
            }
            | Self::Quantiles {
                target, features, ..
            } => many(&[target], features),
            Self::Mixed {
                target,
                features,
                group,
            } => many(&[target, group], features),
            Self::Treatment {
                treated,
                outcome,
                features,
                ..
            } => many(&[treated, outcome], features),
            Self::Difference {
                value,
                treated,
                after,
                unit,
                date,
            } => [value, treated, after]
                .into_iter()
                .chain(unit)
                .chain(date)
                .cloned()
                .collect(),
            Self::Normality { column } => vec![column.clone()],
            Self::Regression { target, features }
            | Self::Logistic {
                target, features, ..
            } => std::iter::once(target).chain(features).cloned().collect(),
        }
    }

    /// The name that the UI shows.
    #[must_use]
    pub fn title(&self) -> String {
        match self {
            Self::Compare { column, group, .. } => format!("{column} by {group}"),
            Self::Paired { before, after, .. } => format!("Change from {before} to {after}"),
            Self::Correlation { left, right, .. } => format!("Relation of {left} and {right}"),
            Self::Logistic {
                target, features, ..
            } => format!("What changes {target}: {}", features.join(", ")),
            Self::AbTest {
                variant, outcome, ..
            } => format!("Experiment: {outcome} by {variant}"),
            Self::Survival {
                duration,
                group: Some(group),
                ..
            } => format!("Time until the event: {duration} by {group}"),
            Self::Survival { duration, .. } => format!("Time until the event: {duration}"),
            Self::Simulation { value, horizon, .. } => {
                format!("Simulation of {value}, {horizon} periods")
            }
            Self::ChiSquare { left, right } => format!("Chi-square of {left} and {right}"),
            Self::Components { columns } => format!("Components of {}", columns.join(", ")),
            Self::Normality { column } => format!("Normality of {column}"),
            Self::Forecast {
                date,
                value,
                horizon,
                options,
            } => match &options.group {
                Some(group) => {
                    format!("Forecast of {value} by {date} and {group}, {horizon} periods")
                }
                None => format!("Forecast of {value} by {date}, {horizon} periods"),
            },
            Self::Decomposition { value, .. } => format!("Trend and season of {value}"),
            Self::Stationarity { value, .. } => format!("Stability of {value}"),
            Self::TwoFactors {
                column,
                first,
                second,
                ..
            } => format!("{column} by {first} and {second}"),
            Self::Ancova {
                column,
                group,
                covariates,
                ..
            } => format!("{column} by {group} with equal {}", covariates.join(", ")),
            Self::Repeated { columns, .. } => format!("Change in {}", columns.join(", ")),
            Self::EqualVariance { column, group } => format!("Variance of {column} by {group}"),
            Self::Counts {
                target, features, ..
            } => format!("Count of {target}: {}", features.join(", ")),
            Self::Quantiles {
                target,
                features,
                quantile,
            } => format!(
                "{target} at {:.0}%: {}",
                quantile * 100.0,
                features.join(", ")
            ),
            Self::Mixed {
                target,
                features,
                group,
            } => format!(
                "What changes {target} in each {group}: {}",
                features.join(", ")
            ),
            Self::Difference { value, treated, .. } => {
                format!("Effect of {treated} on {value}, before and after")
            }
            Self::Treatment {
                treated, outcome, ..
            } => format!("Effect of {treated} on {outcome}, adjusted"),
            Self::Rfm { customer, .. } => format!("Segments of {customer}"),
            Self::Cohorts { customer, .. } => format!("Return of {customer}"),
            Self::Rules { item, order, .. } => format!("{item} together in {order}"),
            Self::Discover { measure, .. } => format!("Opportunities in {measure}"),
            Self::Regression { target, features } => {
                format!("Regression of {target} on {}", features.join(", "))
            }
        }
    }

    /// Checks the rules that do not depend on the data.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED`.
    pub fn validate(&self) -> Result<(), DomainError> {
        let invalid = |message: &str| DomainError::new(ErrorCode::ValidationFailed, message);
        match self {
            Self::Compare { column, group, .. } if column == group => Err(invalid(
                "Select a group column that is not the value column.",
            )),
            Self::Paired { .. }
            | Self::Correlation { .. }
            | Self::ChiSquare { .. }
            | Self::AbTest { .. }
                if self.columns().len() < 2 =>
            {
                Err(invalid("Select two different columns."))
            }
            Self::Survival { event, group, .. }
                if self.columns().len()
                    != 1 + usize::from(event.is_some()) + usize::from(group.is_some()) =>
            {
                Err(invalid(
                    "Select different columns for the time, the event and the group.",
                ))
            }
            Self::Simulation {
                target: Some(target),
                ..
            } if !target.is_finite() => Err(invalid("Enter a number for the target.")),
            Self::Forecast { date, value, .. } | Self::Simulation { date, value, .. }
                if date == value =>
            {
                Err(invalid(
                    "Select a value column that is not the date column.",
                ))
            }
            Self::Discover { dimensions, .. }
                if dimensions.is_empty() || dimensions.len() > MAX_DIMENSIONS =>
            {
                Err(invalid(&format!(
                    "Select from 1 to {MAX_DIMENSIONS} dimensions."
                )))
            }
            Self::Discover {
                dimensions, date, ..
            } if self.columns().len() != 1 + dimensions.len() + usize::from(date.is_some()) => Err(
                invalid("Select different columns for the measure, the dimensions and the date."),
            ),
            Self::Forecast { horizon, .. } | Self::Simulation { horizon, .. }
                if !(1..=MAX_HORIZON).contains(horizon) =>
            {
                Err(invalid(&format!(
                    "Enter a horizon from 1 to {MAX_HORIZON} periods."
                )))
            }
            Self::Components { columns }
                if !(2..=MAX_COMPONENT_COLUMNS).contains(&columns.len())
                    || self.columns().len() < columns.len() =>
            {
                Err(invalid(&format!(
                    "Select from 2 to {MAX_COMPONENT_COLUMNS} different columns."
                )))
            }
            Self::Regression { features, .. } | Self::Logistic { features, .. }
                if features.is_empty() || features.len() > MAX_FEATURES =>
            {
                Err(invalid(&format!(
                    "Select from 1 to {MAX_FEATURES} features."
                )))
            }
            Self::Regression { target, features }
            | Self::Logistic {
                target, features, ..
            } if features.contains(target) || self.columns().len() != features.len() + 1 => Err(
                invalid("Each feature must be a different column, not the target."),
            ),
            Self::Forecast { options, .. } if !LEVELS.contains(&options.level) => {
                Err(invalid("The interval must be 80, 90 or 95%."))
            }
            Self::Forecast {
                options:
                    ForecastOptions {
                        season: Some(season),
                        ..
                    },
                ..
            }
            | Self::Decomposition {
                season: Some(season),
                ..
            } if *season > MAX_SEASON => Err(invalid(&format!(
                "Enter a season from 1 to {MAX_SEASON} periods."
            ))),
            Self::Repeated { columns, .. } if !REPEATED_COLUMNS.contains(&columns.len()) => {
                Err(invalid(&format!(
                    "Select from {} to {} number columns.",
                    REPEATED_COLUMNS.start(),
                    REPEATED_COLUMNS.end()
                )))
            }
            Self::Ancova {
                covariates: features,
                ..
            }
            | Self::Counts { features, .. }
            | Self::Quantiles { features, .. }
            | Self::Mixed { features, .. }
            | Self::Treatment { features, .. }
                if features.is_empty() || features.len() > MAX_FEATURES =>
            {
                Err(invalid(&format!(
                    "Select from 1 to {MAX_FEATURES} features."
                )))
            }
            Self::Quantiles { quantile, .. } if !(0.05..=0.95).contains(quantile) => {
                Err(invalid("Enter a part of the rows from 5% to 95%."))
            }
            Self::Rules { support, .. } if !(0.0005..=0.5).contains(support) => {
                Err(invalid("Enter a part of the orders from 0.05% to 50%."))
            }
            // The rules above give a more exact message for the other questions.
            _ if self.columns().len() < self.names().len() => {
                Err(invalid("Select a different column in each field."))
            }
            _ => Ok(()),
        }
    }
}

/// One number of a result. `None` is a value that the test cannot compute.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Metric {
    pub name: String,
    pub value: Option<f64>,
}

/// A table of a result, as text cells.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StatTable {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

/// Something that must be true for the method. `ok` is `None` if the data cannot show it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Assumption {
    pub name: String,
    pub ok: Option<bool>,
    pub detail: String,
}

/// The size of a difference or of a relation, with its 95% interval.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Effect {
    pub name: String,
    pub value: Option<f64>,
    pub low: Option<f64>,
    pub high: Option<f64>,
    /// The size in words, for example `small (Hedges' g: 0.24)`.
    pub size: String,
}

/// What another person needs to check a result.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Study {
    /// The idea of the user before the test.
    #[serde(default)]
    pub expectation: Option<String>,
    pub method: String,
    /// Why the engine used this method.
    pub reason: String,
    /// The statement that the test tries to refuse. A description has none.
    pub hypothesis: Option<String>,
    pub assumptions: Vec<Assumption>,
    pub effect: Option<Effect>,
    pub limits: Vec<String>,
    /// A second table, for example the comparison of each pair of groups.
    pub details: Option<StatTable>,
}

/// The result of a statistics test.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StatResult {
    pub metrics: Vec<Metric>,
    #[serde(default)]
    pub table: Option<StatTable>,
    /// The meaning of the result for a person.
    pub conclusion: String,
    /// The method and the limits. The analyses before stage 18 have none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub study: Option<Study>,
    /// The details of a trained model. A test has none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub report: Option<ModelReport>,
}

/// A saved analysis: a test on a dataset version, with its recipe and its result.
#[derive(Debug, Clone, PartialEq)]
pub struct Analysis {
    pub id: AnalysisId,
    pub project_id: ProjectId,
    pub dataset_id: DatasetId,
    pub version_id: DatasetVersionId,
    pub test: StatTest,
    pub steps: Vec<Step>,
    pub result: StatResult,
    pub created_at: Timestamp,
}

/// Checks a test and the recipe before it runs.
///
/// # Errors
///
/// `VALIDATION_FAILED`.
pub fn validate(test: &StatTest, steps: &[Step]) -> Result<(), DomainError> {
    test.validate()?;
    transform::validate(steps)
}

/// The state of the statistics engine on this computer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EngineStatus {
    pub available: bool,
    /// The version of the tool that runs the engine, for example `uv 0.9.24`.
    pub version: Option<String>,
    /// What the user must do when the engine is not available.
    pub message: Option<String>,
}

/// The port of the statistics engine. It also trains and applies models (spec 11.15).
pub trait StatisticsEngine: Send + Sync {
    /// Tells if the engine can run on this computer.
    fn status(&self) -> impl Future<Output = EngineStatus> + Send;

    /// Runs a test on a Parquet file that has the columns of the test.
    /// A drop of the future stops the work.
    fn run(
        &self,
        data: &Path,
        test: &StatTest,
    ) -> impl Future<Output = Result<StatResult, DomainError>> + Send;

    /// Trains a model on a Parquet file and writes it to `model`. Returns the scores.
    fn train(
        &self,
        data: &Path,
        spec: &crate::model::ModelSpec,
        model: &Path,
    ) -> impl Future<Output = Result<StatResult, DomainError>> + Send;

    /// Uses a model with one row. A feature without a value is blank. The conclusion is the
    /// prediction.
    fn predict_one(
        &self,
        model: &Path,
        values: &BTreeMap<String, String>,
    ) -> impl Future<Output = Result<StatResult, DomainError>> + Send;

    /// Compares `data` with the training data of the model. `data` can have the real values of
    /// the target.
    fn check(
        &self,
        data: &Path,
        model: &Path,
    ) -> impl Future<Output = Result<crate::model::CheckResult, DomainError>> + Send;

    /// Writes `data` with the new columns of the model to `output`.
    fn predict(
        &self,
        data: &Path,
        model: &Path,
        output: &Path,
        options: crate::model::PredictOptions,
    ) -> impl Future<Output = Result<(), DomainError>> + Send;
}

/// The port that stores the analyses.
pub trait AnalysisRepository: Send + Sync {
    fn save(&self, analysis: &Analysis) -> impl Future<Output = Result<(), DomainError>> + Send;

    fn get(
        &self,
        id: AnalysisId,
    ) -> impl Future<Output = Result<Option<Analysis>, DomainError>> + Send;

    /// Returns the analyses of a dataset, newest first.
    fn list(
        &self,
        dataset_id: DatasetId,
    ) -> impl Future<Output = Result<Vec<Analysis>, DomainError>> + Send;

    /// Deletes an analysis. An analysis that does not exist is not an error.
    fn delete(&self, id: AnalysisId) -> impl Future<Output = Result<(), DomainError>> + Send;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tests_use_a_tagged_json_shape_and_list_their_columns() {
        let test: StatTest =
            serde_json::from_str(r#"{"test":"regression","target":"y","features":["a","b"]}"#)
                .unwrap();
        assert_eq!(test.columns(), ["y", "a", "b"]);
        assert_eq!(test.title(), "Regression of y on a, b");
        // An analysis of an earlier version stays readable.
        let old: StatTest =
            serde_json::from_str(r#"{"test":"t_test","column":"price","group":"region"}"#).unwrap();
        assert_eq!(
            serde_json::to_value(&old).unwrap(),
            serde_json::json!({"test":"compare","column":"price","group":"region","method":"auto"})
        );
        let time: StatTest =
            serde_json::from_str(r#"{"test":"survival","duration":"months","group":"plan"}"#)
                .unwrap();
        assert_eq!(time.columns(), ["months", "plan"]);
        // A forecast before stage 32 has no settings.
        let forecast: StatTest =
            serde_json::from_str(r#"{"test":"forecast","date":"d","value":"v","horizon":12}"#)
                .unwrap();
        assert_eq!(forecast, self::forecast("d", "v", 12));
        assert_eq!(
            serde_json::to_value(&forecast).unwrap(),
            serde_json::json!({
                "test": "forecast", "date": "d", "value": "v", "horizon": 12, "models": [],
                "choice": null, "period": "auto", "aggregation": "sum", "season": null, "level": 95,
                "gaps": "auto", "last_period": "auto", "group": null,
            })
        );
        assert!(time.validate().is_ok());
    }

    #[test]
    fn validation_refuses_repeated_columns() {
        let bad = [
            StatTest::Compare {
                column: "a".into(),
                group: "a".into(),
                method: Comparison::Auto,
            },
            StatTest::Paired {
                before: "a".into(),
                after: "a".into(),
                method: Comparison::Ranks,
            },
            StatTest::Survival {
                duration: "a".into(),
                event: Some("b".into()),
                group: Some("b".into()),
            },
            StatTest::Logistic {
                target: "y".into(),
                features: vec!["y".into()],
                positive: None,
            },
            StatTest::Components {
                columns: vec!["a".into(), "a".into()],
            },
            StatTest::Simulation {
                date: "d".into(),
                value: "v".into(),
                horizon: 3,
                target: Some(f64::NAN),
            },
            StatTest::ChiSquare {
                left: "a".into(),
                right: "a".into(),
            },
            StatTest::Regression {
                target: "y".into(),
                features: vec![],
            },
            StatTest::Regression {
                target: "y".into(),
                features: vec!["y".into()],
            },
            StatTest::Regression {
                target: "y".into(),
                features: vec!["a".into(), "a".into()],
            },
            forecast("d", "d", 12),
            forecast("d", "v", 0),
            forecast("d", "v", MAX_HORIZON + 1),
            discover("m", &[], None),
            discover("m", &["m"], None),
            discover("m", &["r"], Some("r")),
        ];
        for test in bad {
            assert_eq!(
                test.validate().unwrap_err().code(),
                ErrorCode::ValidationFailed,
                "{test:?}"
            );
        }
        assert!(forecast("d", "v", MAX_HORIZON).validate().is_ok());
        let ok = discover("m", &["r", "c"], Some("d"));
        assert!(ok.validate().is_ok());
        assert_eq!(ok.columns(), ["m", "r", "c", "d"]);
        assert_eq!(
            serde_json::to_value(&ok).unwrap()["test"],
            serde_json::json!("discover")
        );
        assert!(
            StatTest::Normality { column: "a".into() }
                .validate()
                .is_ok()
        );
    }

    fn forecast(date: &str, value: &str, horizon: u32) -> StatTest {
        StatTest::Forecast {
            date: date.into(),
            value: value.into(),
            horizon,
            options: ForecastOptions::default(),
        }
    }

    #[test]
    fn the_questions_of_stage_32_check_their_columns_and_numbers() {
        let read = |json: serde_json::Value| serde_json::from_value::<StatTest>(json).unwrap();
        let good = [
            serde_json::json!({"test":"forecast","date":"d","value":"v","horizon":3,"group":"g","models":["holt_winters_mul","blend"],"choice":"naive","season":1}),
            serde_json::json!({"test":"two_factors","column":"v","first":"a","second":"b"}),
            serde_json::json!({"test":"ancova","column":"v","group":"g","covariates":["x"],"method":"robust"}),
            serde_json::json!({"test":"repeated","columns":["a","b","c"]}),
            serde_json::json!({"test":"counts","target":"y","features":["x"],"method":"negative_binomial"}),
            serde_json::json!({"test":"quantiles","target":"y","features":["x"]}),
            serde_json::json!({"test":"mixed","target":"y","features":["x"],"group":"g"}),
            serde_json::json!({"test":"difference","value":"v","treated":"t","after":"a","unit":"u"}),
            serde_json::json!({"test":"treatment","treated":"t","outcome":"y","features":["x"],"method":"doubly_robust"}),
            serde_json::json!({"test":"cohorts","customer":"c","date":"d"}),
            serde_json::json!({"test":"rules","order":"o","item":"i"}),
        ];
        for json in good {
            let test = read(json);
            assert!(test.validate().is_ok(), "{test:?}");
            assert!(!test.title().is_empty());
            assert_eq!(read(serde_json::to_value(&test).unwrap()), test);
        }
        let group = read(
            serde_json::json!({"test":"forecast","date":"d","value":"v","horizon":3,"group":"g"}),
        );
        assert_eq!(group.columns(), ["d", "v", "g"]);
        let bad = [
            serde_json::json!({"test":"forecast","date":"d","value":"v","horizon":3,"group":"v"}),
            serde_json::json!({"test":"forecast","date":"d","value":"v","horizon":3,"level":50}),
            serde_json::json!({"test":"forecast","date":"d","value":"v","horizon":3,"season":401}),
            serde_json::json!({"test":"two_factors","column":"v","first":"a","second":"a"}),
            serde_json::json!({"test":"repeated","columns":["a","b"]}),
            serde_json::json!({"test":"counts","target":"y","features":[]}),
            serde_json::json!({"test":"quantiles","target":"y","features":["x"],"quantile":1.0}),
            serde_json::json!({"test":"mixed","target":"y","features":["g"],"group":"g"}),
            serde_json::json!({"test":"rules","order":"o","item":"i","support":0.9}),
        ];
        for json in bad {
            let test = read(json);
            assert_eq!(
                test.validate().unwrap_err().code(),
                ErrorCode::ValidationFailed,
                "{test:?}"
            );
        }
    }

    fn discover(measure: &str, dimensions: &[&str], date: Option<&str>) -> StatTest {
        StatTest::Discover {
            measure: measure.into(),
            dimensions: dimensions.iter().map(|d| (*d).to_owned()).collect(),
            date: date.map(str::to_owned),
        }
    }
}
