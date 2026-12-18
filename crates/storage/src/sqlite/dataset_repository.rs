//! SQLite implementation of [`DatasetRepository`].

use std::str::FromStr;

use datara_domain::dataset::{DataSource, Dataset, DatasetRepository, DatasetVersion};
use datara_domain::error::DomainError;
use datara_shared::ids::ProjectId;
use sqlx::sqlite::SqliteRow;
use sqlx::{Row, SqlitePool};

use super::{format_timestamp, parse_timestamp, storage_error};

/// Stores datasets in the `data_sources`, `datasets` and `dataset_versions` tables.
#[derive(Debug, Clone)]
pub struct SqliteDatasetRepository {
    pool: SqlitePool,
}

impl SqliteDatasetRepository {
    #[must_use]
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }
}

impl DatasetRepository for SqliteDatasetRepository {
    async fn register(
        &self,
        source: &DataSource,
        dataset: &Dataset,
        version: &DatasetVersion,
    ) -> Result<(), DomainError> {
        let mut tx = self.pool.begin().await.map_err(|e| storage_error(&e))?;
        sqlx::query(
            "INSERT INTO data_sources \
             (id, project_id, source_type, original_name, original_path, content_hash, imported_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(source.id.to_string())
        .bind(source.project_id.to_string())
        .bind(source.source_type.as_str())
        .bind(&source.original_name)
        .bind(&source.original_path)
        .bind(&source.content_hash)
        .bind(format_timestamp(source.imported_at))
        .execute(&mut *tx)
        .await
        .map_err(|e| storage_error(&e))?;
        sqlx::query(
            "INSERT INTO datasets (id, project_id, source_id, name, row_count, column_count, \
             schema_hash, current_version_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(dataset.id.to_string())
        .bind(dataset.project_id.to_string())
        .bind(dataset.source_id.to_string())
        .bind(&dataset.name)
        .bind(
            dataset
                .row_count
                .map(|n| i64::try_from(n).unwrap_or(i64::MAX)),
        )
        .bind(i64::from(dataset.column_count))
        .bind(&dataset.schema_hash)
        .bind(dataset.current_version_id.map(|id| id.to_string()))
        .bind(format_timestamp(dataset.created_at))
        .execute(&mut *tx)
        .await
        .map_err(|e| storage_error(&e))?;
        sqlx::query(
            "INSERT INTO dataset_versions \
             (id, dataset_id, version_number, content_hash, storage_uri, created_at) \
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(version.id.to_string())
        .bind(version.dataset_id.to_string())
        .bind(i64::from(version.version_number))
        .bind(&version.content_hash)
        .bind(&version.storage_uri)
        .bind(format_timestamp(version.created_at))
        .execute(&mut *tx)
        .await
        .map_err(|e| storage_error(&e))?;
        tx.commit().await.map_err(|e| storage_error(&e))
    }

    async fn list(&self, project_id: ProjectId) -> Result<Vec<Dataset>, DomainError> {
        let rows = sqlx::query(
            "SELECT id, project_id, source_id, name, row_count, column_count, schema_hash, \
             current_version_id, created_at FROM datasets WHERE project_id = ? \
             ORDER BY created_at DESC, id DESC",
        )
        .bind(project_id.to_string())
        .fetch_all(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        rows.iter().map(dataset_from_row).collect()
    }
}

fn dataset_from_row(row: &SqliteRow) -> Result<Dataset, DomainError> {
    let get_text = |name: &str| {
        row.try_get::<String, _>(name)
            .map_err(|e| storage_error(&e))
    };
    let row_count: Option<i64> = row.try_get("row_count").map_err(|e| storage_error(&e))?;
    let column_count: i64 = row.try_get("column_count").map_err(|e| storage_error(&e))?;
    let current_version_id: Option<String> = row
        .try_get("current_version_id")
        .map_err(|e| storage_error(&e))?;
    Ok(Dataset {
        id: parse(&get_text("id")?)?,
        project_id: parse(&get_text("project_id")?)?,
        source_id: parse(&get_text("source_id")?)?,
        name: get_text("name")?,
        row_count: row_count.map(|n| u64::try_from(n).unwrap_or(0)),
        column_count: u32::try_from(column_count).map_err(|e| storage_error(&e))?,
        schema_hash: get_text("schema_hash")?,
        current_version_id: current_version_id.as_deref().map(parse).transpose()?,
        created_at: parse_timestamp(&get_text("created_at")?)?,
    })
}

fn parse<T: FromStr<Err: std::fmt::Display>>(value: &str) -> Result<T, DomainError> {
    value.parse().map_err(|e| storage_error(&e))
}

#[cfg(test)]
mod tests {
    use datara_domain::dataset::SourceType;
    use datara_domain::error::ErrorCode;
    use datara_domain::project::{Project, ProjectName, ProjectRepository};
    use datara_shared::ids::{DatasetId, DatasetVersionId, SourceId};
    use jiff::Timestamp;

    use super::*;
    use crate::sqlite::{SqliteProjectRepository, open_in_memory};

    struct Fixture {
        projects: SqliteProjectRepository,
        datasets: SqliteDatasetRepository,
        project: Project,
    }

    async fn fixture() -> Fixture {
        let pool = open_in_memory().await.unwrap();
        let projects = SqliteProjectRepository::new(pool.clone());
        let project = Project::new(ProjectName::parse("Sales").unwrap(), None, Timestamp::now());
        projects.create(&project).await.unwrap();
        Fixture {
            projects,
            datasets: SqliteDatasetRepository::new(pool),
            project,
        }
    }

    fn records(project_id: ProjectId) -> (DataSource, Dataset, DatasetVersion) {
        let now: Timestamp = "2026-12-18T10:00:00Z".parse().unwrap();
        let source = DataSource {
            id: SourceId::new(),
            project_id,
            source_type: SourceType::LocalCsv,
            original_name: "sales.csv".into(),
            original_path: Some("C:/data/sales.csv".into()),
            content_hash: Some("sha256:aa".into()),
            imported_at: now,
        };
        let dataset_id = DatasetId::new();
        let version = DatasetVersion {
            id: DatasetVersionId::new(),
            dataset_id,
            version_number: 1,
            content_hash: "sha256:bb".into(),
            storage_uri: format!("datasets/{dataset_id}/v1.parquet"),
            created_at: now,
        };
        let dataset = Dataset {
            id: dataset_id,
            project_id,
            source_id: source.id,
            name: "sales".into(),
            row_count: Some(42),
            column_count: 3,
            schema_hash: "sha256:cc".into(),
            current_version_id: Some(version.id),
            created_at: now,
        };
        (source, dataset, version)
    }

    #[tokio::test]
    async fn register_then_list_returns_the_dataset() {
        let f = fixture().await;
        let (source, dataset, version) = records(f.project.id);
        f.datasets
            .register(&source, &dataset, &version)
            .await
            .unwrap();
        assert_eq!(f.datasets.list(f.project.id).await.unwrap(), vec![dataset]);
        assert!(f.datasets.list(ProjectId::new()).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn register_is_one_transaction() {
        let f = fixture().await;
        let (source, dataset, mut version) = records(f.project.id);
        // A version of an unknown dataset fails the foreign key, so nothing is saved.
        version.dataset_id = DatasetId::new();
        let err = f
            .datasets
            .register(&source, &dataset, &version)
            .await
            .unwrap_err();
        assert_eq!(err.code(), ErrorCode::StorageError);
        assert!(f.datasets.list(f.project.id).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn project_delete_removes_its_datasets() {
        let f = fixture().await;
        let (source, dataset, version) = records(f.project.id);
        f.datasets
            .register(&source, &dataset, &version)
            .await
            .unwrap();
        f.projects.delete(f.project.id).await.unwrap();
        assert!(f.datasets.list(f.project.id).await.unwrap().is_empty());
    }
}
