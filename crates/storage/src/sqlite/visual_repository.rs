//! SQLite implementation of [`VisualRepository`].

use datara_domain::error::DomainError;
use datara_domain::visual::{Chart, Dashboard, DocumentKind, VisualRepository};
use datara_shared::ids::{ChartId, DashboardId, ProjectId};
use jiff::Timestamp;
use sqlx::sqlite::SqliteRow;
use sqlx::{Row, SqlitePool};

use super::{format_timestamp, parse_timestamp, storage_error};

/// Stores charts in the `charts` table and dashboards in the `dashboards` table.
#[derive(Debug, Clone)]
pub struct SqliteVisualRepository {
    pool: SqlitePool,
}

impl SqliteVisualRepository {
    #[must_use]
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }

    async fn delete(&self, sql: &'static str, id: String) -> Result<(), DomainError> {
        sqlx::query(sql)
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(|e| storage_error(&e))?;
        Ok(())
    }

    async fn rows(&self, sql: &'static str, id: String) -> Result<Vec<SqliteRow>, DomainError> {
        sqlx::query(sql)
            .bind(id)
            .fetch_all(&self.pool)
            .await
            .map_err(|e| storage_error(&e))
    }
}

impl VisualRepository for SqliteVisualRepository {
    async fn document(
        &self,
        project_id: ProjectId,
        kind: DocumentKind,
    ) -> Result<Option<String>, DomainError> {
        sqlx::query_scalar("SELECT body FROM project_documents WHERE project_id = ? AND kind = ?")
            .bind(project_id.to_string())
            .bind(kind.as_str())
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| storage_error(&e))
    }

    async fn save_document(
        &self,
        project_id: ProjectId,
        kind: DocumentKind,
        body: &str,
        updated_at: Timestamp,
    ) -> Result<(), DomainError> {
        sqlx::query(
            "INSERT INTO project_documents (project_id, kind, body, updated_at) VALUES (?, ?, ?, ?) \
             ON CONFLICT (project_id, kind) DO UPDATE SET body = excluded.body, \
             updated_at = excluded.updated_at",
        )
        .bind(project_id.to_string())
        .bind(kind.as_str())
        .bind(body)
        .bind(format_timestamp(updated_at))
        .execute(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        Ok(())
    }

    async fn save_chart(&self, chart: &Chart) -> Result<(), DomainError> {
        let spec = serde_json::to_string(&chart.spec).map_err(|e| storage_error(&e))?;
        sqlx::query(
            "INSERT INTO charts (id, project_id, dataset_id, version_id, name, spec, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT (id) DO UPDATE SET dataset_id = excluded.dataset_id, \
             version_id = excluded.version_id, name = excluded.name, spec = excluded.spec, \
             updated_at = excluded.updated_at",
        )
        .bind(chart.id.to_string())
        .bind(chart.project_id.to_string())
        .bind(chart.dataset_id.to_string())
        .bind(chart.version_id.to_string())
        .bind(&chart.name)
        .bind(spec)
        .bind(format_timestamp(chart.created_at))
        .bind(format_timestamp(chart.updated_at))
        .execute(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        Ok(())
    }

    async fn get_chart(&self, id: ChartId) -> Result<Option<Chart>, DomainError> {
        let sql = "SELECT id, project_id, dataset_id, version_id, name, spec, created_at, updated_at FROM charts WHERE id = ?";
        self.rows(sql, id.to_string())
            .await?
            .first()
            .map(chart_from_row)
            .transpose()
    }

    async fn list_charts(&self, project_id: ProjectId) -> Result<Vec<Chart>, DomainError> {
        let sql = "SELECT id, project_id, dataset_id, version_id, name, spec, created_at, updated_at FROM charts WHERE project_id = ? ORDER BY updated_at DESC, id";
        let rows = self.rows(sql, project_id.to_string()).await?;
        rows.iter().map(chart_from_row).collect()
    }

    async fn delete_chart(&self, id: ChartId) -> Result<(), DomainError> {
        self.delete("DELETE FROM charts WHERE id = ?", id.to_string())
            .await
    }

    async fn save_dashboard(&self, dashboard: &Dashboard) -> Result<(), DomainError> {
        let layout = serde_json::to_string(&dashboard.layout).map_err(|e| storage_error(&e))?;
        sqlx::query(
            "INSERT INTO dashboards (id, project_id, name, layout, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) \
             ON CONFLICT (id) DO UPDATE SET name = excluded.name, layout = excluded.layout, \
             updated_at = excluded.updated_at",
        )
        .bind(dashboard.id.to_string())
        .bind(dashboard.project_id.to_string())
        .bind(&dashboard.name)
        .bind(layout)
        .bind(format_timestamp(dashboard.created_at))
        .bind(format_timestamp(dashboard.updated_at))
        .execute(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        Ok(())
    }

    async fn get_dashboard(&self, id: DashboardId) -> Result<Option<Dashboard>, DomainError> {
        let sql = "SELECT id, project_id, name, layout, created_at, updated_at FROM dashboards WHERE id = ?";
        self.rows(sql, id.to_string())
            .await?
            .first()
            .map(dashboard_from_row)
            .transpose()
    }

    async fn list_dashboards(&self, project_id: ProjectId) -> Result<Vec<Dashboard>, DomainError> {
        let sql = "SELECT id, project_id, name, layout, created_at, updated_at FROM dashboards WHERE project_id = ? ORDER BY updated_at DESC, id";
        let rows = self.rows(sql, project_id.to_string()).await?;
        rows.iter().map(dashboard_from_row).collect()
    }

    async fn delete_dashboard(&self, id: DashboardId) -> Result<(), DomainError> {
        self.delete("DELETE FROM dashboards WHERE id = ?", id.to_string())
            .await
    }
}

pub(super) fn text(row: &SqliteRow, column: &str) -> Result<String, DomainError> {
    row.try_get::<String, _>(column)
        .map_err(|e| storage_error(&e))
}

pub(super) fn parse<T: std::str::FromStr>(row: &SqliteRow, column: &str) -> Result<T, DomainError>
where
    T::Err: std::fmt::Display,
{
    text(row, column)?.parse().map_err(|e| storage_error(&e))
}

pub(super) fn json<T: serde::de::DeserializeOwned>(
    row: &SqliteRow,
    column: &str,
) -> Result<T, DomainError> {
    serde_json::from_str(&text(row, column)?).map_err(|e| storage_error(&e))
}

fn chart_from_row(row: &SqliteRow) -> Result<Chart, DomainError> {
    Ok(Chart {
        id: parse(row, "id")?,
        project_id: parse(row, "project_id")?,
        dataset_id: parse(row, "dataset_id")?,
        version_id: parse(row, "version_id")?,
        name: text(row, "name")?,
        spec: json(row, "spec")?,
        created_at: parse_timestamp(&text(row, "created_at")?)?,
        updated_at: parse_timestamp(&text(row, "updated_at")?)?,
    })
}

fn dashboard_from_row(row: &SqliteRow) -> Result<Dashboard, DomainError> {
    Ok(Dashboard {
        id: parse(row, "id")?,
        project_id: parse(row, "project_id")?,
        name: text(row, "name")?,
        layout: json(row, "layout")?,
        created_at: parse_timestamp(&text(row, "created_at")?)?,
        updated_at: parse_timestamp(&text(row, "updated_at")?)?,
    })
}

#[cfg(test)]
mod tests {
    use datara_domain::dataset::transform::AggregateFunction;
    use datara_domain::project::{Project, ProjectName, ProjectRepository};
    use datara_domain::visual::{ChartKind, ChartSpec, DashboardItem, DashboardLayout};
    use datara_shared::ids::{DatasetId, DatasetVersionId};

    use super::*;
    use crate::sqlite::{SqliteProjectRepository, open_in_memory};

    #[tokio::test]
    async fn charts_and_dashboards_are_saved_replaced_and_deleted() {
        let pool = open_in_memory().await.unwrap();
        let now: Timestamp = "2026-12-18T10:00:00Z".parse().unwrap();
        let project = Project::new(ProjectName::parse("Sales").unwrap(), None, now);
        SqliteProjectRepository::new(pool.clone())
            .create(&project)
            .await
            .unwrap();
        let repo = SqliteVisualRepository::new(pool.clone());

        let mut chart = Chart {
            id: ChartId::new(),
            project_id: project.id,
            dataset_id: DatasetId::new(),
            version_id: DatasetVersionId::new(),
            name: "By region".into(),
            spec: ChartSpec {
                kind: ChartKind::Bar,
                x: "region".into(),
                y: None,
                aggregation: AggregateFunction::Count,
                steps: vec![],
            },
            created_at: now,
            updated_at: now,
        };
        repo.save_chart(&chart).await.unwrap();
        // A replace keeps `created_at`.
        let later: Timestamp = "2026-12-18T11:00:00Z".parse().unwrap();
        let first = chart.created_at;
        chart.name = "Rows by region".into();
        chart.created_at = later;
        chart.updated_at = later;
        repo.save_chart(&chart).await.unwrap();
        let saved = repo.get_chart(chart.id).await.unwrap().unwrap();
        assert_eq!(
            (saved.name.as_str(), saved.created_at),
            ("Rows by region", first)
        );
        assert_eq!(repo.list_charts(project.id).await.unwrap().len(), 1);

        let dashboard = Dashboard {
            id: DashboardId::new(),
            project_id: project.id,
            name: "Overview".into(),
            layout: DashboardLayout {
                items: vec![DashboardItem {
                    chart_id: chart.id,
                    wide: true,
                }],
                filter: None,
            },
            created_at: now,
            updated_at: now,
        };
        repo.save_dashboard(&dashboard).await.unwrap();
        assert_eq!(
            repo.get_dashboard(dashboard.id).await.unwrap(),
            Some(dashboard.clone())
        );

        let report = DocumentKind::Report;
        assert_eq!(repo.document(project.id, report).await.unwrap(), None);
        for body in [r#"{"pages":[]}"#, r#"{"pages":[1]}"#] {
            repo.save_document(project.id, report, body, now)
                .await
                .unwrap();
            let saved = repo.document(project.id, report).await.unwrap();
            assert_eq!(saved.as_deref(), Some(body));
        }
        let model = repo.document(project.id, DocumentKind::Model).await;
        assert_eq!(model.unwrap(), None);

        repo.delete_chart(chart.id).await.unwrap();
        assert!(repo.list_charts(project.id).await.unwrap().is_empty());
        // A project delete removes its dashboards.
        SqliteProjectRepository::new(pool)
            .delete(project.id)
            .await
            .unwrap();
        assert!(repo.list_dashboards(project.id).await.unwrap().is_empty());
    }
}
