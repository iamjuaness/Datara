//! SQLite implementation of [`AnalysisRepository`].

use datara_domain::error::DomainError;
use datara_domain::statistics::{Analysis, AnalysisRepository};
use datara_shared::ids::{AnalysisId, DatasetId};
use sqlx::SqlitePool;
use sqlx::sqlite::SqliteRow;

use super::visual_repository::{json, parse, text};
use super::{format_timestamp, parse_timestamp, storage_error};

/// Stores analyses in the `analyses` table.
#[derive(Debug, Clone)]
pub struct SqliteAnalysisRepository {
    pool: SqlitePool,
}

impl SqliteAnalysisRepository {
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

impl AnalysisRepository for SqliteAnalysisRepository {
    async fn save(&self, analysis: &Analysis) -> Result<(), DomainError> {
        sqlx::query(
            "INSERT INTO analyses (id, project_id, dataset_id, version_id, test, steps, result, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(analysis.id.to_string())
        .bind(analysis.project_id.to_string())
        .bind(analysis.dataset_id.to_string())
        .bind(analysis.version_id.to_string())
        .bind(to_json(&analysis.test)?)
        .bind(to_json(&analysis.steps)?)
        .bind(to_json(&analysis.result)?)
        .bind(format_timestamp(analysis.created_at))
        .execute(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        Ok(())
    }

    async fn get(&self, id: AnalysisId) -> Result<Option<Analysis>, DomainError> {
        let sql = "SELECT id, project_id, dataset_id, version_id, test, steps, result, created_at FROM analyses WHERE id = ?";
        self.rows(sql, id.to_string())
            .await?
            .first()
            .map(from_row)
            .transpose()
    }

    async fn list(&self, dataset_id: DatasetId) -> Result<Vec<Analysis>, DomainError> {
        let sql = "SELECT id, project_id, dataset_id, version_id, test, steps, result, created_at FROM analyses WHERE dataset_id = ? ORDER BY created_at DESC, id DESC";
        let rows = self.rows(sql, dataset_id.to_string()).await?;
        rows.iter().map(from_row).collect()
    }

    async fn delete(&self, id: AnalysisId) -> Result<(), DomainError> {
        sqlx::query("DELETE FROM analyses WHERE id = ?")
            .bind(id.to_string())
            .execute(&self.pool)
            .await
            .map_err(|e| storage_error(&e))?;
        Ok(())
    }
}

fn to_json<T: serde::Serialize>(value: &T) -> Result<String, DomainError> {
    serde_json::to_string(value).map_err(|e| storage_error(&e))
}

fn from_row(row: &SqliteRow) -> Result<Analysis, DomainError> {
    Ok(Analysis {
        id: parse(row, "id")?,
        project_id: parse(row, "project_id")?,
        dataset_id: parse(row, "dataset_id")?,
        version_id: parse(row, "version_id")?,
        test: json(row, "test")?,
        steps: json(row, "steps")?,
        result: json(row, "result")?,
        created_at: parse_timestamp(&text(row, "created_at")?)?,
    })
}

#[cfg(test)]
mod tests {
    use datara_domain::dataset::DatasetRepository;
    use datara_domain::project::{Project, ProjectName, ProjectRepository};
    use datara_domain::statistics::{Metric, StatResult, StatTest};
    use jiff::Timestamp;

    use super::*;
    use crate::sqlite::dataset_repository::tests::{columns, records};
    use crate::sqlite::{SqliteDatasetRepository, SqliteProjectRepository, open_in_memory};

    #[tokio::test]
    async fn analyses_are_saved_listed_and_removed_with_their_dataset() {
        let pool = open_in_memory().await.unwrap();
        let now: Timestamp = "2026-12-19T10:00:00Z".parse().unwrap();
        let project = Project::new(ProjectName::parse("Sales").unwrap(), None, now);
        SqliteProjectRepository::new(pool.clone())
            .create(&project)
            .await
            .unwrap();
        let datasets = SqliteDatasetRepository::new(pool.clone());
        let (source, dataset, version) = records(project.id);
        datasets
            .register(&source, &dataset, &version, &columns())
            .await
            .unwrap();
        let repo = SqliteAnalysisRepository::new(pool);

        let analysis = Analysis {
            id: AnalysisId::new(),
            project_id: project.id,
            dataset_id: dataset.id,
            version_id: version.id,
            test: StatTest::Normality {
                column: "price".into(),
            },
            steps: vec![],
            result: StatResult {
                metrics: vec![Metric {
                    name: "p-value".into(),
                    value: None,
                }],
                table: None,
                conclusion: "The test cannot give a p-value for these data.".into(),
                study: None,
                report: None,
            },
            created_at: now,
        };
        repo.save(&analysis).await.unwrap();
        assert_eq!(repo.get(analysis.id).await.unwrap(), Some(analysis.clone()));
        assert_eq!(repo.list(dataset.id).await.unwrap(), vec![analysis.clone()]);

        datasets.delete(dataset.id).await.unwrap();
        assert!(repo.list(dataset.id).await.unwrap().is_empty());
        repo.delete(analysis.id).await.unwrap();
    }
}
