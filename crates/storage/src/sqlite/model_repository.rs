//! SQLite implementation of [`ModelRepository`].

use datara_domain::error::DomainError;
use datara_domain::model::{Model, ModelRepository};
use datara_shared::ids::{ModelId, ProjectId};
use sqlx::SqlitePool;
use sqlx::sqlite::SqliteRow;

use super::visual_repository::{json, parse, text};
use super::{format_timestamp, parse_timestamp, storage_error};

/// Stores models in the `models` table.
#[derive(Debug, Clone)]
pub struct SqliteModelRepository {
    pool: SqlitePool,
}

impl SqliteModelRepository {
    #[must_use]
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }

    async fn rows(&self, sql: &'static str, id: String) -> Result<Vec<SqliteRow>, DomainError> {
        sqlx::query(sql)
            .bind(id)
            .fetch_all(&self.pool)
            .await
            .map_err(|e| storage_error(&e))
    }
}

fn to_json<T: serde::Serialize>(value: &T) -> Result<String, DomainError> {
    serde_json::to_string(value).map_err(|e| storage_error(&e))
}

impl ModelRepository for SqliteModelRepository {
    async fn save(&self, model: &Model) -> Result<(), DomainError> {
        sqlx::query(
            "INSERT INTO models (id, project_id, dataset_id, version_id, name, spec, steps, result, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET result = excluded.result",
        )
        .bind(model.id.to_string())
        .bind(model.project_id.to_string())
        .bind(model.dataset_id.to_string())
        .bind(model.version_id.to_string())
        .bind(&model.name)
        .bind(to_json(&model.spec)?)
        .bind(to_json(&model.steps)?)
        .bind(to_json(&model.result)?)
        .bind(format_timestamp(model.created_at))
        .execute(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        Ok(())
    }

    async fn get(&self, id: ModelId) -> Result<Option<Model>, DomainError> {
        let sql = "SELECT id, project_id, dataset_id, version_id, name, spec, steps, result, created_at FROM models WHERE id = ?";
        self.rows(sql, id.to_string())
            .await?
            .first()
            .map(from_row)
            .transpose()
    }

    async fn list(&self, project_id: ProjectId) -> Result<Vec<Model>, DomainError> {
        let sql = "SELECT id, project_id, dataset_id, version_id, name, spec, steps, result, created_at FROM models WHERE project_id = ? ORDER BY created_at DESC, id DESC";
        let rows = self.rows(sql, project_id.to_string()).await?;
        rows.iter().map(from_row).collect()
    }

    async fn delete(&self, id: ModelId) -> Result<(), DomainError> {
        sqlx::query("DELETE FROM models WHERE id = ?")
            .bind(id.to_string())
            .execute(&self.pool)
            .await
            .map_err(|e| storage_error(&e))?;
        Ok(())
    }
}

fn from_row(row: &SqliteRow) -> Result<Model, DomainError> {
    Ok(Model {
        id: parse(row, "id")?,
        project_id: parse(row, "project_id")?,
        dataset_id: parse(row, "dataset_id")?,
        version_id: parse(row, "version_id")?,
        name: text(row, "name")?,
        spec: json(row, "spec")?,
        steps: json(row, "steps")?,
        result: json(row, "result")?,
        created_at: parse_timestamp(&text(row, "created_at")?)?,
    })
}

#[cfg(test)]
mod tests {
    use datara_domain::model::{Algorithm, ModelLevel, ModelReport, ModelSpec, ModelTask};
    use datara_domain::project::{Project, ProjectName, ProjectRepository};
    use datara_domain::statistics::StatResult;
    use datara_shared::ids::{DatasetId, DatasetVersionId};
    use jiff::Timestamp;

    use super::*;
    use crate::sqlite::{SqliteProjectRepository, open_in_memory};

    #[tokio::test]
    async fn models_are_saved_listed_and_removed_with_their_project() {
        let pool = open_in_memory().await.unwrap();
        let now: Timestamp = "2026-12-20T10:00:00Z".parse().unwrap();
        let project = Project::new(ProjectName::parse("Sales").unwrap(), None, now);
        let projects = SqliteProjectRepository::new(pool.clone());
        projects.create(&project).await.unwrap();
        let repo = SqliteModelRepository::new(pool);
        let mut model = Model {
            id: ModelId::new(),
            project_id: project.id,
            dataset_id: DatasetId::new(),
            version_id: DatasetVersionId::new(),
            name: "Price".into(),
            spec: ModelSpec {
                task: ModelTask::Regression,
                algorithm: Algorithm::Linear,
                target: "price".into(),
                features: vec!["size".into()],
                event: None,
                group: None,
                metric: None,
                date: None,
                tune: true,
                algorithms: vec![],
                settings: [(Algorithm::Linear, [("alpha".into(), "2".into())].into())].into(),
                folds: Some(4),
                test_share: None,
                preparation: None,
                clusters: None,
                unusual_percent: None,
            },
            steps: vec![],
            result: StatResult {
                metrics: vec![],
                table: None,
                conclusion: String::new(),
                study: None,
                report: Some(ModelReport {
                    algorithm: Some(Algorithm::Linear),
                    level: Some(ModelLevel::Good),
                    score_name: "R²".into(),
                    candidates: vec![],
                    notes: vec![],
                    confusion: None,
                    positive: None,
                    points: vec![(1.0, 1.5)],
                    inputs: vec![],
                    score: Some(0.9),
                    test_rows: None,
                    curve: None,
                    settings: vec![("alpha".into(), "1".into())],
                    charts: vec![],
                    findings: vec!["Do not say that a column causes `price`.".into()],
                    checks: vec![],
                }),
            },
            created_at: now,
        };
        repo.save(&model).await.unwrap();
        assert_eq!(repo.get(model.id).await.unwrap(), Some(model.clone()));
        assert_eq!(repo.list(project.id).await.unwrap(), vec![model.clone()]);
        // A second save changes the result, for example after a check.
        model.result.conclusion = "Good".into();
        repo.save(&model).await.unwrap();
        assert_eq!(repo.list(project.id).await.unwrap(), vec![model.clone()]);
        repo.delete(model.id).await.unwrap();
        assert!(repo.list(project.id).await.unwrap().is_empty());
        repo.save(&model).await.unwrap();
        projects.delete(project.id).await.unwrap();
        assert!(repo.get(model.id).await.unwrap().is_none());
    }
}
