//! Report use cases: project documents, old charts and dashboards, PNG and HTML files (spec 11.20).

use std::path::Path;

use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::storage::StorageProvider;
use datara_domain::visual::{Chart, Dashboard, DocumentKind, VisualRepository};
use datara_shared::ids::ProjectId;

/// The largest report. The charts are PNG images in the file.
const MAX_REPORT_BYTES: usize = 50 * 1024 * 1024;

/// The first bytes of each PNG file.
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
        self.storage.write_export(target, bytes)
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
        self.storage.write_export(target, html.as_bytes())
    }

    /// Writes a notebook as a Jupyter file or as a Python script. An existing file is replaced only
    /// when the write succeeds.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for a path that is not a full `.ipynb` or `.py` path, or a text that is
    /// not correct for the file or is too large. A storage error code if the write fails.
    pub fn write_notebook(&self, target: &Path, text: &str) -> Result<(), DomainError> {
        let is = |extension: &str| {
            target
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case(extension))
        };
        if !target.is_absolute() || !(is("ipynb") || is("py")) {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "Select a full file path that ends with .ipynb or .py.",
            ));
        }
        let correct = is("py") || serde_json::from_str::<serde_json::Value>(text).is_ok();
        if !correct || text.len() > MAX_REPORT_BYTES {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "The notebook is not a correct file of 50 MB or less.",
            ));
        }
        self.storage.write_export(target, text.as_bytes())
    }

    /// Writes a PowerPoint presentation to a file that the user selected. An existing file is
    /// replaced only when the write succeeds.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for a path that is not a full `.pptx` path, or bytes that are not a ZIP
    /// file or are too large. A storage error code if the write fails.
    pub fn write_presentation(&self, target: &Path, bytes: &[u8]) -> Result<(), DomainError> {
        let is_pptx = target
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("pptx"));
        if !target.is_absolute() || !is_pptx {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "Select a full file path that ends with .pptx.",
            ));
        }
        if !bytes.starts_with(b"PK\x03\x04") || bytes.len() > MAX_REPORT_BYTES {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "The report is not a presentation of 50 MB or less.",
            ));
        }
        self.storage.write_export(target, bytes)
    }

    /// Returns the charts of a project, the chart changed last first.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR` if the read fails.
    pub async fn list_charts(&self, project_id: ProjectId) -> Result<Vec<Chart>, DomainError> {
        self.repository.list_charts(project_id).await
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
