//! The AI Data Analyst (spec 11.16). The analyst receives a summary of a dataset, never its rows.

use std::future::Future;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::error::{DomainError, ErrorCode};

/// The service that runs the model. The user selects one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    /// Many models with one API key. Some models are free.
    OpenRouter,
    /// Models on this computer. No key and no internet connection.
    Ollama,
    /// Claude through the Anthropic API.
    Anthropic,
}

impl Provider {
    /// All the providers, in the order that the user sees.
    pub const ALL: [Self; 3] = [Self::OpenRouter, Self::Ollama, Self::Anthropic];

    /// The name in the IPC contract and in the credential store.
    #[must_use]
    pub const fn id(self) -> &'static str {
        match self {
            Self::OpenRouter => "openrouter",
            Self::Ollama => "ollama",
            Self::Anthropic => "anthropic",
        }
    }

    /// Tells if the provider needs an API key.
    #[must_use]
    pub const fn needs_key(self) -> bool {
        !self.is_local()
    }

    /// Tells if the model runs on this computer, so no data goes out.
    #[must_use]
    pub const fn is_local(self) -> bool {
        matches!(self, Self::Ollama)
    }
}

/// A model that the user can select.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AiModel {
    /// The name that goes to the provider.
    pub id: String,
    /// The name that the user sees.
    pub name: String,
    /// True if the model has no price.
    pub free: bool,
}

/// The maximum number of characters in the name of a model.
pub const MAX_MODEL_CHARS: usize = 200;

/// The maximum number of characters in a question.
pub const MAX_QUESTION_CHARS: usize = 2_000;

/// The maximum number of characters in an API key.
pub const MAX_KEY_CHARS: usize = 500;

/// The answer of the analyst.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AiAnswer {
    /// The answer as text.
    pub answer: String,
    /// A SQL query on the table `data` that gets the answer, if a query helps.
    pub sql: Option<String>,
}

/// The maximum number of tables in a plan.
pub const MAX_PLAN_TABLES: usize = 20;

/// The maximum number of characters in the notes for a plan and in the results for the conclusions.
pub const MAX_NOTES_CHARS: usize = 60_000;

/// A plan for a complete analysis (spec 11.21). The model proposes it. The app checks each item with
/// the data, and the user approves it. The comments of the fields go to the model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[schemars(deny_unknown_fields)]
pub struct AiPlan {
    /// How the plan answers the goal, in two or three short sentences.
    pub summary: String,
    /// The corrections and the new columns of the tables, in the order in which they run.
    pub cleaning: Vec<PlanStep>,
    /// The calculations that the charts use. Empty if the charts need only columns.
    pub measures: Vec<PlanMeasure>,
    /// One to three pages.
    pub pages: Vec<PlanPage>,
}

/// One correction of a table.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[schemars(deny_unknown_fields)]
pub struct PlanStep {
    /// The name of the table.
    pub table: String,
    pub action: PlanAction,
    /// The name of the column.
    pub column: String,
    /// The value that the action needs, or an empty text.
    pub value: String,
    /// Why the table needs this step, in one short sentence.
    pub reason: String,
}

/// What a step does.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum PlanAction {
    Trim,
    Unify,
    RemoveTotals,
    ParseDate,
    ParseNumber,
    RemoveDuplicates,
    RemoveColumn,
    RenameColumn,
    AddColumn,
    FillBlanks,
    RemoveBlankRows,
    KeepRows,
    RemoveRows,
    RemoveOutliers,
    SplitColumn,
    SplitRows,
    BlankValues,
}

/// A calculation with a name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[schemars(deny_unknown_fields)]
pub struct PlanMeasure {
    pub name: String,
    /// The name of the table.
    pub table: String,
    /// The formula, for example `DIVIDE(SUM([Profit]), SUM([Sales]))`.
    pub formula: String,
    /// True if the result is a part of 1 that shows as a percent.
    pub percent: bool,
    /// What the measure tells, in one short sentence.
    pub reason: String,
}

/// One page of the dashboard.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[schemars(deny_unknown_fields)]
pub struct PlanPage {
    pub name: String,
    /// The names of one to three columns that the user can filter on this page.
    pub filters: Vec<String>,
    pub charts: Vec<PlanChart>,
}

/// One chart of a page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[schemars(deny_unknown_fields)]
pub struct PlanChart {
    pub kind: PlanChartKind,
    pub title: String,
    /// The name of the table.
    pub table: String,
    /// The column on the axis. Empty for `card` and `kpi`.
    pub group: String,
    /// The part of the date if `group` is a date.
    pub period: PlanPeriod,
    /// The column that divides each bar or line, or an empty text.
    pub second_group: String,
    /// The column with the numbers or the name of a measure. Empty to count the rows.
    pub value: String,
    pub summary: PlanSummary,
    /// The target number of the user, or an empty text.
    pub goal: String,
    /// The question that the chart answers, in one short sentence.
    pub reason: String,
}

/// The kind of a chart.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum PlanChartKind {
    Card,
    Kpi,
    Line,
    Area,
    Column,
    Bar,
    Donut,
    Heatmap,
    Scatter,
    Histogram,
    Boxplot,
    Table,
    Matrix,
}

/// The part of a date.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum PlanPeriod {
    None,
    Year,
    Quarter,
    Month,
    Week,
    Day,
    MonthOfYear,
    Weekday,
}

/// How a chart makes one number from many rows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum PlanSummary {
    Sum,
    Mean,
    Median,
    Min,
    Max,
    Count,
    Distinct,
    Measure,
}

/// What the results of a dashboard say. The app checks each number of a text with the results.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[schemars(deny_unknown_fields)]
pub struct AiConclusions {
    /// Three to five findings, the most important first.
    pub findings: Vec<AiFinding>,
    /// One to three things that the user can do now, each in one sentence.
    pub next_steps: Vec<String>,
}

/// One finding.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[schemars(deny_unknown_fields)]
pub struct AiFinding {
    /// A short title that says the result.
    pub title: String,
    /// One to three sentences with the numbers of the results.
    pub text: String,
    /// The number of the chart that shows it.
    pub chart: u32,
}

/// Ideas for a question about one table (stage 22). The app checks each idea with the table, and the
/// user selects the ideas that run. The comments of the fields go to the model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[schemars(deny_unknown_fields)]
pub struct AiResearch {
    /// Three to six ideas, the most useful first.
    pub ideas: Vec<AiIdea>,
}

/// One idea: a hypothesis and the way to check it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[schemars(deny_unknown_fields)]
pub struct AiIdea {
    /// A sentence about the data that can be true or false.
    pub hypothesis: String,
    /// Why the idea helps to answer the question, in one short sentence.
    pub reason: String,
    pub method: IdeaMethod,
    /// The names of the columns, in the order of the method. Empty for `sql` and `python`.
    pub columns: Vec<String>,
    /// The query for `sql` or the code for `python`. An empty text for the other methods.
    pub code: String,
}

/// How the app checks an idea.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum IdeaMethod {
    Compare,
    Paired,
    Correlation,
    ChiSquare,
    Regression,
    Logistic,
    AbTest,
    Sql,
    Python,
}

/// Trims a question and checks its length and the model.
///
/// # Errors
///
/// `VALIDATION_FAILED`.
pub fn parse_question(model: &str, question: &str) -> Result<String, DomainError> {
    if model.is_empty()
        || model.chars().count() > MAX_MODEL_CHARS
        || model.contains(char::is_whitespace)
    {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            "Select a model from the list.",
        ));
    }
    let question = question.trim();
    let count = question.chars().count();
    if count == 0 || count > MAX_QUESTION_CHARS {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            format!("The question must have 1 to {MAX_QUESTION_CHARS} characters."),
        ));
    }
    Ok(question.to_owned())
}

/// Trims an API key and checks its length.
///
/// # Errors
///
/// `VALIDATION_FAILED`.
pub fn parse_key(key: &str) -> Result<String, DomainError> {
    let key = key.trim();
    if key.is_empty() || key.chars().count() > MAX_KEY_CHARS || key.contains(char::is_whitespace) {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            "Enter an API key without spaces.",
        ));
    }
    Ok(key.to_owned())
}

/// The port of the AI providers.
pub trait AiAnalyst: Send + Sync {
    /// Lists the models that can answer a question. The first one is the default.
    fn models(
        &self,
        provider: Provider,
    ) -> impl Future<Output = Result<Vec<AiModel>, DomainError>> + Send;

    /// Answers a question about the dataset that `context` describes. `key` is empty for a
    /// provider without a key.
    fn ask(
        &self,
        provider: Provider,
        key: &str,
        model: &str,
        context: &str,
        question: &str,
    ) -> impl Future<Output = Result<AiAnswer, DomainError>> + Send;

    /// Makes a plan that reaches `goal` with the tables that `context` describes.
    fn plan(
        &self,
        provider: Provider,
        key: &str,
        model: &str,
        context: &str,
        goal: &str,
    ) -> impl Future<Output = Result<AiPlan, DomainError>> + Send;

    /// Proposes ideas that answer `question` with the table that `context` describes.
    fn research(
        &self,
        provider: Provider,
        key: &str,
        model: &str,
        context: &str,
        question: &str,
    ) -> impl Future<Output = Result<AiResearch, DomainError>> + Send;

    /// Writes what the results of a dashboard say about `goal`.
    fn conclude(
        &self,
        provider: Provider,
        key: &str,
        model: &str,
        results: &str,
        goal: &str,
    ) -> impl Future<Output = Result<AiConclusions, DomainError>> + Send;
}

/// The port of the operating system store for the API keys, one for each provider. A key never goes
/// to the frontend.
pub trait SecretStore: Send + Sync {
    /// Returns the key, or `None` if there is no key.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR` if the store cannot be read.
    fn get(&self, provider: Provider) -> Result<Option<String>, DomainError>;

    /// Replaces the key.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    fn set(&self, provider: Provider, key: &str) -> Result<(), DomainError>;

    /// Deletes the key. No key is not an error.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    fn delete(&self, provider: Provider) -> Result<(), DomainError>;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn questions_and_keys_are_checked() {
        assert_eq!(
            parse_question("openrouter/free", "  Which region sells most? ").unwrap(),
            "Which region sells most?"
        );
        assert!(parse_question("", "Hi").is_err());
        assert!(parse_question("two words", "Hi").is_err());
        assert!(parse_question("qwen3.5:latest", " ").is_err());
        assert!(parse_question("qwen3.5:latest", &"a".repeat(MAX_QUESTION_CHARS + 1)).is_err());
        assert_eq!(parse_key(" sk-ant-1 ").unwrap(), "sk-ant-1");
        assert!(parse_key("sk ant").is_err());
        assert!(parse_key("").is_err());
    }
}
