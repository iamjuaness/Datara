//! SQLite implementation of [`DatasetRepository`].

use std::str::FromStr;

use datara_domain::dataset::{
    DataSource, Dataset, DatasetDetail, DatasetRepository, DatasetVersion, SourceType,
};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::import::ColumnInfo;
use datara_shared::ids::{DatasetId, DatasetVersionId, ProjectId};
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
        columns: &[ColumnInfo],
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
        for (position, column) in (0_i64..).zip(columns) {
            sqlx::query(
                "INSERT INTO dataset_columns (dataset_version_id, position, name, data_type) \
                 VALUES (?, ?, ?, ?)",
            )
            .bind(version.id.to_string())
            .bind(position)
            .bind(&column.name)
            .bind(&column.data_type)
            .execute(&mut *tx)
            .await
            .map_err(|e| storage_error(&e))?;
        }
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

    async fn get(&self, id: DatasetId) -> Result<Option<DatasetDetail>, DomainError> {
        let row = sqlx::query(
            "SELECT id, project_id, source_id, name, row_count, column_count, schema_hash, \
             current_version_id, created_at FROM datasets WHERE id = ?",
        )
        .bind(id.to_string())
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        let Some(row) = row else {
            return Ok(None);
        };
        let dataset = dataset_from_row(&row)?;
        let source = self.source(&dataset).await?;
        let version = self.version(&dataset).await?;
        let columns = sqlx::query(
            "SELECT name, data_type FROM dataset_columns WHERE dataset_version_id = ? \
             ORDER BY position",
        )
        .bind(version.id.to_string())
        .fetch_all(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?
        .iter()
        .map(|row| {
            Ok(ColumnInfo {
                name: row.try_get("name").map_err(|e| storage_error(&e))?,
                data_type: row.try_get("data_type").map_err(|e| storage_error(&e))?,
            })
        })
        .collect::<Result<_, DomainError>>()?;
        Ok(Some(DatasetDetail {
            dataset,
            source,
            version,
            columns,
        }))
    }

    async fn delete(&self, id: DatasetId) -> Result<(), DomainError> {
        let mut tx = self.pool.begin().await.map_err(|e| storage_error(&e))?;
        let source_id: Option<String> =
            sqlx::query_scalar("SELECT source_id FROM datasets WHERE id = ?")
                .bind(id.to_string())
                .fetch_optional(&mut *tx)
                .await
                .map_err(|e| storage_error(&e))?;
        let Some(source_id) = source_id else {
            return Err(DomainError::new(
                ErrorCode::DatasetNotFound,
                "The dataset does not exist.",
            ));
        };
        // The versions and their columns go through ON DELETE CASCADE.
        sqlx::query("DELETE FROM datasets WHERE id = ?")
            .bind(id.to_string())
            .execute(&mut *tx)
            .await
            .map_err(|e| storage_error(&e))?;
        sqlx::query(
            "DELETE FROM data_sources WHERE id = ?1 \
             AND NOT EXISTS (SELECT 1 FROM datasets WHERE source_id = ?1)",
        )
        .bind(source_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| storage_error(&e))?;
        tx.commit().await.map_err(|e| storage_error(&e))
    }
}

impl SqliteDatasetRepository {
    async fn source(&self, dataset: &Dataset) -> Result<DataSource, DomainError> {
        let row = sqlx::query(
            "SELECT id, project_id, source_type, original_name, original_path, content_hash, \
             imported_at FROM data_sources WHERE id = ?",
        )
        .bind(dataset.source_id.to_string())
        .fetch_one(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        let text = |name: &str| {
            row.try_get::<String, _>(name)
                .map_err(|e| storage_error(&e))
        };
        let optional = |name: &str| {
            row.try_get::<Option<String>, _>(name)
                .map_err(|e| storage_error(&e))
        };
        let source_type = text("source_type")?;
        Ok(DataSource {
            id: parse(&text("id")?)?,
            project_id: parse(&text("project_id")?)?,
            source_type: SourceType::parse(&source_type)
                .ok_or_else(|| storage_error(&format!("unknown source type {source_type}")))?,
            original_name: text("original_name")?,
            original_path: optional("original_path")?,
            content_hash: optional("content_hash")?,
            imported_at: parse_timestamp(&text("imported_at")?)?,
        })
    }

    async fn version(&self, dataset: &Dataset) -> Result<DatasetVersion, DomainError> {
        let version_id: DatasetVersionId = dataset.current_version_id.ok_or_else(|| {
            storage_error(&format!("dataset {} has no current version", dataset.id))
        })?;
        let row = sqlx::query(
            "SELECT id, dataset_id, version_number, content_hash, storage_uri, created_at \
             FROM dataset_versions WHERE id = ?",
        )
        .bind(version_id.to_string())
        .fetch_one(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        let text = |name: &str| {
            row.try_get::<String, _>(name)
                .map_err(|e| storage_error(&e))
        };
        let number: i64 = row
            .try_get("version_number")
            .map_err(|e| storage_error(&e))?;
        Ok(DatasetVersion {
            id: parse(&text("id")?)?,
            dataset_id: parse(&text("dataset_id")?)?,
            version_number: u32::try_from(number).map_err(|e| storage_error(&e))?,
            content_hash: text("content_hash")?,
            storage_uri: text("storage_uri")?,
            created_at: parse_timestamp(&text("created_at")?)?,
        })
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
    use datara_domain::project::{Project, ProjectName, ProjectRepository};
    use datara_shared::ids::SourceId;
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
            .register(&source, &dataset, &version, &columns())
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
            .register(&source, &dataset, &version, &columns())
            .await
            .unwrap_err();
        assert_eq!(err.code(), ErrorCode::StorageError);
        assert!(f.datasets.list(f.project.id).await.unwrap().is_empty());
    }

    fn columns() -> Vec<ColumnInfo> {
        ["name", "age"]
            .iter()
            .zip(["String", "Int64"])
            .map(|(name, data_type)| ColumnInfo {
                name: (*name).into(),
                data_type: data_type.into(),
            })
            .collect()
    }

    #[tokio::test]
    async fn get_returns_source_version_and_schema() {
        let f = fixture().await;
        let (source, dataset, version) = records(f.project.id);
        f.datasets
            .register(&source, &dataset, &version, &columns())
            .await
            .unwrap();
        let detail = f.datasets.get(dataset.id).await.unwrap().unwrap();
        assert_eq!(detail.dataset, dataset);
        assert_eq!(detail.source, source);
        assert_eq!(detail.version, version);
        assert_eq!(detail.columns, columns());
        assert_eq!(f.datasets.get(DatasetId::new()).await.unwrap(), None);
    }

    #[tokio::test]
    async fn delete_removes_the_dataset_and_its_unused_source() {
        let f = fixture().await;
        let (source, dataset, version) = records(f.project.id);
        f.datasets
            .register(&source, &dataset, &version, &columns())
            .await
            .unwrap();
        f.datasets.delete(dataset.id).await.unwrap();
        assert_eq!(f.datasets.get(dataset.id).await.unwrap(), None);
        let sources: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM data_sources")
            .fetch_one(&f.datasets.pool)
            .await
            .unwrap();
        let columns: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM dataset_columns")
            .fetch_one(&f.datasets.pool)
            .await
            .unwrap();
        assert_eq!((sources, columns), (0, 0));

        let err = f.datasets.delete(dataset.id).await.unwrap_err();
        assert_eq!(err.code(), ErrorCode::DatasetNotFound);
    }

    #[tokio::test]
    async fn project_delete_removes_its_datasets() {
        let f = fixture().await;
        let (source, dataset, version) = records(f.project.id);
        f.datasets
            .register(&source, &dataset, &version, &columns())
            .await
            .unwrap();
        f.projects.delete(f.project.id).await.unwrap();
        assert!(f.datasets.list(f.project.id).await.unwrap().is_empty());
    }
}
