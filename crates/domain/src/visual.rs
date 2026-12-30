//! The report and the data model of a project (spec 11.20), and the saved charts and dashboards of
//! older versions (spec 11.13). The frontend draws them.

use std::future::Future;

use datara_shared::ids::{ChartId, DashboardId, DatasetId, DatasetVersionId, ProjectId};
use jiff::Timestamp;
use serde::{Deserialize, Serialize};

use crate::dataset::transform::{AggregateFunction, Condition, Step};
use crate::error::DomainError;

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
    /// The cells of the notebooks.
    Notebook,
    /// The last outputs of the cells.
    NotebookOutputs,
    /// The results of the models that the notebooks logged.
    Experiments,
    /// The journal, the steps that are not applied and the research.
    Lab,
}

impl DocumentKind {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Model => "model",
            Self::Report => "report",
            Self::Notebook => "notebook",
            Self::NotebookOutputs => "notebook_outputs",
            Self::Experiments => "experiments",
            Self::Lab => "lab",
        }
    }
}

/// Stores project documents, and reads the charts and dashboards of older versions of Datara.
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

    /// Returns the charts of a project. The chart changed last is first.
    fn list_charts(
        &self,
        project_id: ProjectId,
    ) -> impl Future<Output = Result<Vec<Chart>, DomainError>> + Send;

    /// Returns the dashboards of a project. The dashboard changed last is first.
    fn list_dashboards(
        &self,
        project_id: ProjectId,
    ) -> impl Future<Output = Result<Vec<Dashboard>, DomainError>> + Send;
}
