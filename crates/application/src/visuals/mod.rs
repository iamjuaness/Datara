//! Chart and dashboard use cases: list, save and delete (spec 11.13).

use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::visual::{self, Chart, ChartSpec, Dashboard, DashboardLayout, VisualRepository};
use datara_shared::ids::{ChartId, DashboardId, DatasetId, DatasetVersionId, ProjectId};

/// The input to save a chart. `id: None` makes a new chart.
#[derive(Debug, Clone, PartialEq)]
pub struct ChartInput {
    pub id: Option<ChartId>,
    pub project_id: ProjectId,
    pub dataset_id: DatasetId,
    pub version_id: DatasetVersionId,
    pub name: String,
    pub spec: ChartSpec,
}

/// The input to save a dashboard. `id: None` makes a new dashboard.
#[derive(Debug, Clone, PartialEq)]
pub struct DashboardInput {
    pub id: Option<DashboardId>,
    pub project_id: ProjectId,
    pub name: String,
    pub layout: DashboardLayout,
}

/// Runs the chart and dashboard use cases on a [`VisualRepository`].
#[derive(Debug, Clone)]
pub struct VisualService<R> {
    repository: R,
}

impl<R: VisualRepository> VisualService<R> {
    #[must_use]
    pub fn new(repository: R) -> Self {
        Self { repository }
    }

    /// Returns the charts of a project, the chart changed last first.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR` if the read fails.
    pub async fn list_charts(&self, project_id: ProjectId) -> Result<Vec<Chart>, DomainError> {
        self.repository.list_charts(project_id).await
    }

    /// Validates and saves a chart, then returns it as stored.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for a bad name or recipe, else `STORAGE_ERROR`.
    pub async fn save_chart(&self, input: ChartInput) -> Result<Chart, DomainError> {
        let name = visual::parse_name(&input.name)?;
        visual::validate_spec(&input.spec)?;
        let now = crate::now();
        let chart = Chart {
            id: input.id.unwrap_or_default(),
            project_id: input.project_id,
            dataset_id: input.dataset_id,
            version_id: input.version_id,
            name,
            spec: input.spec,
            created_at: now,
            updated_at: now,
        };
        self.repository.save_chart(&chart).await?;
        self.repository
            .get_chart(chart.id)
            .await?
            .ok_or_else(|| lost("chart"))
    }

    /// Deletes a chart. A dashboard skips a chart that does not exist.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR` if the delete fails.
    pub async fn delete_chart(&self, id: ChartId) -> Result<(), DomainError> {
        self.repository.delete_chart(id).await
    }

    /// Returns the dashboards of a project, the dashboard changed last first.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR` if the read fails.
    pub async fn list_dashboards(
        &self,
        project_id: ProjectId,
    ) -> Result<Vec<Dashboard>, DomainError> {
        self.repository.list_dashboards(project_id).await
    }

    /// Validates and saves a dashboard, then returns it as stored.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for a bad name or layout, else `STORAGE_ERROR`.
    pub async fn save_dashboard(&self, input: DashboardInput) -> Result<Dashboard, DomainError> {
        let name = visual::parse_name(&input.name)?;
        visual::validate_layout(&input.layout)?;
        let now = crate::now();
        let dashboard = Dashboard {
            id: input.id.unwrap_or_default(),
            project_id: input.project_id,
            name,
            layout: input.layout,
            created_at: now,
            updated_at: now,
        };
        self.repository.save_dashboard(&dashboard).await?;
        self.repository
            .get_dashboard(dashboard.id)
            .await?
            .ok_or_else(|| lost("dashboard"))
    }

    /// Deletes a dashboard. Its charts stay.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR` if the delete fails.
    pub async fn delete_dashboard(&self, id: DashboardId) -> Result<(), DomainError> {
        self.repository.delete_dashboard(id).await
    }
}

/// A save that the next read does not find.
fn lost(what: &str) -> DomainError {
    DomainError::new(
        ErrorCode::StorageError,
        format!("The {what} was not saved."),
    )
}
