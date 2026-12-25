//! Chart and dashboard use cases: list, save, delete and PNG export (spec 11.13).

use std::path::Path;

use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::storage::StorageProvider;
use datara_domain::visual::{
    self, Chart, ChartSpec, Dashboard, DashboardLayout, DocumentKind, VisualRepository,
};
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

/// The first bytes of each PNG file.
/// The largest report. The charts are PNG images in the file.
const MAX_REPORT_BYTES: usize = 50 * 1024 * 1024;

const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

/// Runs the chart and dashboard use cases on a [`VisualRepository`] and a [`StorageProvider`].
#[derive(Debug, Clone)]
pub struct VisualService<R, S> {
    repository: R,
    storage: S,
}

impl<R: VisualRepository, S: StorageProvider> VisualService<R, S> {
    #[must_use]
    pub fn new(repository: R, storage: S) -> Self {
        Self {
            repository,
            storage,
        }
    }

    /// Writes the PNG image of a chart to the file that the user selected.
    /// An existing file is replaced only when the write succeeds.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for a path that is not a full `.png` path or bytes that are not a PNG image,
    /// else a storage error code.
    pub fn write_png(&self, target: &Path, bytes: &[u8]) -> Result<(), DomainError> {
        let png = target
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("png"));
        if !target.is_absolute() || !png {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "Select a full file path that ends with .png.",
            ));
        }
        if !bytes.starts_with(&PNG_SIGNATURE) {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "The image is not a PNG image.",
            ));
        }
        self.storage.write_atomic(target, bytes)
    }

    /// Writes an HTML report to a file that the user selected (spec 11.18). An existing file is
    /// replaced only when the write succeeds.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for a path that is not a full `.html` path, or a text that is not an
    /// HTML document or is too large. A storage error code if the write fails.
    pub fn write_report(&self, target: &Path, html: &str) -> Result<(), DomainError> {
        let is_html = target
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("html"));
        if !target.is_absolute() || !is_html {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "Select a full file path that ends with .html.",
            ));
        }
        if !html.starts_with("<!DOCTYPE html>") || html.len() > MAX_REPORT_BYTES {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "The report is not an HTML document of 50 MB or less.",
            ));
        }
        self.storage.write_atomic(target, html.as_bytes())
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

    /// Returns a document of a project, or `None` if the project has none.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR` if the read fails.
    pub async fn document(
        &self,
        project_id: ProjectId,
        kind: DocumentKind,
    ) -> Result<Option<serde_json::Value>, DomainError> {
        let text = self.repository.document(project_id, kind).await?;
        text.map(|text| serde_json::from_str(&text))
            .transpose()
            .map_err(|e| {
                DomainError::new(ErrorCode::StorageError, "The report could not be read.")
                    .with_detail(e.to_string())
            })
    }

    /// Checks and saves a document of a project.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for a body that is not a JSON object, else `STORAGE_ERROR`.
    pub async fn save_document(
        &self,
        project_id: ProjectId,
        kind: DocumentKind,
        body: &serde_json::Value,
    ) -> Result<(), DomainError> {
        let text = document_text(body)?;
        self.repository
            .save_document(project_id, kind, &text, crate::now())
            .await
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

/// The largest size of a project document. A report can hold small images.
const MAX_DOCUMENT_BYTES: usize = 20 * 1024 * 1024;

/// Checks a project document and gives its text form.
fn document_text(body: &serde_json::Value) -> Result<String, DomainError> {
    let invalid = |message| DomainError::new(ErrorCode::ValidationFailed, message);
    if !body.is_object() {
        return Err(invalid("The document must be a JSON object."));
    }
    let text = body.to_string();
    if text.len() > MAX_DOCUMENT_BYTES {
        return Err(invalid("The document is too large. Remove some images."));
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_document_is_a_json_object() {
        let body = serde_json::json!({ "pages": [] });
        assert_eq!(document_text(&body).unwrap(), r#"{"pages":[]}"#);
        assert!(document_text(&serde_json::json!([1])).is_err());
    }
}
