//! Saved charts and dashboards of a project (spec 11.13). The frontend draws them.

use std::future::Future;

use datara_shared::ids::{ChartId, DashboardId, DatasetId, DatasetVersionId, ProjectId};
use jiff::Timestamp;
use serde::{Deserialize, Serialize};

use crate::dataset::transform::{self, AggregateFunction, Condition, Step};
use crate::error::{DomainError, ErrorCode};

/// The maximum number of characters in the name of a chart or a dashboard.
pub const MAX_VISUAL_NAME_CHARS: usize = 120;

/// The maximum number of charts in a dashboard.
pub const MAX_DASHBOARD_ITEMS: usize = 24;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChartKind {
    Bar,
    Line,
    Scatter,
    Pie,
}

/// What a chart shows: the recipe, then a measure of `y` for each value of `x`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChartSpec {
    pub kind: ChartKind,
    pub x: String,
    /// `None` counts the rows.
    pub y: Option<String>,
    /// A scatter chart does not use it.
    pub aggregation: AggregateFunction,
    pub steps: Vec<Step>,
}

/// A saved chart. It keeps its dataset version, so the data does not change.
#[derive(Debug, Clone, PartialEq)]
pub struct Chart {
    pub id: ChartId,
    pub project_id: ProjectId,
    pub dataset_id: DatasetId,
    pub version_id: DatasetVersionId,
    pub name: String,
    pub spec: ChartSpec,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

/// One chart in a dashboard. A wide chart fills a row of the grid.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DashboardItem {
    pub chart_id: ChartId,
    pub wide: bool,
}

/// A filter that applies to each chart of the dashboard that reads `dataset_id`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DashboardFilter {
    pub dataset_id: DatasetId,
    pub column: String,
    pub condition: Condition,
    pub value: Option<String>,
}

/// The charts of a dashboard in grid order, and its filter.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct DashboardLayout {
    pub items: Vec<DashboardItem>,
    pub filter: Option<DashboardFilter>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Dashboard {
    pub id: DashboardId,
    pub project_id: ProjectId,
    pub name: String,
    pub layout: DashboardLayout,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

/// The JSON documents of a project. The frontend owns their content (spec 11.20).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DocumentKind {
    /// The measures and the relationships.
    Model,
    /// The pages and the visuals.
    Report,
}

impl DocumentKind {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Model => "model",
            Self::Report => "report",
        }
    }
}

/// Returns the trimmed name.
///
/// # Errors
///
/// `VALIDATION_FAILED` for an empty name or a name that is too long.
pub fn parse_name(value: &str) -> Result<String, DomainError> {
    let name = value.trim();
    if name.is_empty() || name.chars().count() > MAX_VISUAL_NAME_CHARS {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            format!("The name must have 1 to {MAX_VISUAL_NAME_CHARS} characters."),
        ));
    }
    Ok(name.to_owned())
}

/// Checks the recipe of a chart.
///
/// # Errors
///
/// `VALIDATION_FAILED` if a step is not valid.
pub fn validate_spec(spec: &ChartSpec) -> Result<(), DomainError> {
    transform::validate(&spec.steps)
}

/// Checks the items and the filter of a dashboard.
///
/// # Errors
///
/// `VALIDATION_FAILED` for too many items or a filter without its value.
pub fn validate_layout(layout: &DashboardLayout) -> Result<(), DomainError> {
    let invalid = |message: String| Err(DomainError::new(ErrorCode::ValidationFailed, message));
    if layout.items.len() > MAX_DASHBOARD_ITEMS {
        return invalid(format!(
            "A dashboard can have a maximum of {MAX_DASHBOARD_ITEMS} charts."
        ));
    }
    if let Some(filter) = &layout.filter
        && filter.condition.needs_value()
        && filter.value.is_none()
    {
        return invalid("The filter needs a value.".to_owned());
    }
    Ok(())
}

/// Stores and reads project documents, charts and dashboards.
pub trait VisualRepository: Send + Sync {
    /// Returns the text of a document, or `None` if the project has none.
    fn document(
        &self,
        project_id: ProjectId,
        kind: DocumentKind,
    ) -> impl Future<Output = Result<Option<String>, DomainError>> + Send;

    /// Saves a document. It replaces the document of the same kind.
    fn save_document(
        &self,
        project_id: ProjectId,
        kind: DocumentKind,
        body: &str,
        updated_at: Timestamp,
    ) -> impl Future<Output = Result<(), DomainError>> + Send;

    /// Saves a new chart or replaces the name, the version and the spec of a chart.
    /// A replace keeps `created_at`.
    fn save_chart(&self, chart: &Chart) -> impl Future<Output = Result<(), DomainError>> + Send;

    fn get_chart(
        &self,
        id: ChartId,
    ) -> impl Future<Output = Result<Option<Chart>, DomainError>> + Send;

    /// Returns the charts of a project. The chart changed last is first.
    fn list_charts(
        &self,
        project_id: ProjectId,
    ) -> impl Future<Output = Result<Vec<Chart>, DomainError>> + Send;

    /// Deletes a chart. A chart that does not exist is not an error.
    fn delete_chart(&self, id: ChartId) -> impl Future<Output = Result<(), DomainError>> + Send;

    /// Saves a new dashboard or replaces the name and the layout of a dashboard.
    fn save_dashboard(
        &self,
        dashboard: &Dashboard,
    ) -> impl Future<Output = Result<(), DomainError>> + Send;

    fn get_dashboard(
        &self,
        id: DashboardId,
    ) -> impl Future<Output = Result<Option<Dashboard>, DomainError>> + Send;

    /// Returns the dashboards of a project. The dashboard changed last is first.
    fn list_dashboards(
        &self,
        project_id: ProjectId,
    ) -> impl Future<Output = Result<Vec<Dashboard>, DomainError>> + Send;

    /// Deletes a dashboard. A dashboard that does not exist is not an error.
    fn delete_dashboard(
        &self,
        id: DashboardId,
    ) -> impl Future<Output = Result<(), DomainError>> + Send;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_trimmed_and_limited() {
        assert_eq!(parse_name("  Sales  ").unwrap(), "Sales");
        assert!(parse_name("   ").is_err());
        assert!(parse_name(&"a".repeat(MAX_VISUAL_NAME_CHARS + 1)).is_err());
    }

    #[test]
    fn a_filter_that_compares_needs_a_value() {
        let layout = DashboardLayout {
            items: vec![],
            filter: Some(DashboardFilter {
                dataset_id: DatasetId::new(),
                column: "region".into(),
                condition: Condition::Equals,
                value: None,
            }),
        };
        assert!(validate_layout(&layout).is_err());
    }
}
