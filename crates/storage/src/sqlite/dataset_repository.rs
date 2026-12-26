//! SQLite implementation of [`DatasetRepository`].

use std::str::FromStr;

use datara_domain::dataset::catalog::Catalog;
use datara_domain::dataset::profile::PROFILE_VERSION;
use datara_domain::dataset::rules::QualityRule;
use datara_domain::dataset::{
    DataSource, Dataset, DatasetDetail, DatasetProfile, DatasetRepository, DatasetVersion,
    SourceType,
};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::import::ColumnInfo;
use datara_shared::ids::{DatasetId, DatasetVersionId, ProjectId};
use sqlx::sqlite::SqliteRow;
use sqlx::{Row, Sqlite, SqlitePool, Transaction};

use super::{format_timestamp, parse_timestamp, storage_error};

/// The columns of `dataset_versions` that [`version_from_row`] reads.
macro_rules! version_columns {
    () => {
        "id, dataset_id, version_number, content_hash, storage_uri, row_count, \
         parent_version_id, recipe, opaque, created_at"
    };
}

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
             (id, project_id, source_type, original_name, original_path, content_hash, imported_at, read_options) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(source.id.to_string())
        .bind(source.project_id.to_string())
        .bind(source.source_type.as_str())
        .bind(&source.original_name)
        .bind(&source.original_path)
        .bind(&source.content_hash)
        .bind(format_timestamp(source.imported_at))
        .bind(
            source
                .read_options
                .as_ref()
                .map(serde_json::to_string)
                .transpose()
                .map_err(|e| storage_error(&e))?,
        )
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
        insert_version(&mut tx, version, columns).await?;
        tx.commit().await.map_err(|e| storage_error(&e))
    }

    async fn add_version(
        &self,
        version: &DatasetVersion,
        columns: &[ColumnInfo],
        schema_hash: &str,
    ) -> Result<(), DomainError> {
        let mut tx = self.pool.begin().await.map_err(|e| storage_error(&e))?;
        insert_version(&mut tx, version, columns).await?;
        sqlx::query(
            "UPDATE datasets SET current_version_id = ?, row_count = ?, column_count = ?, \
             schema_hash = ? WHERE id = ?",
        )
        .bind(version.id.to_string())
        .bind(
            version
                .row_count
                .map(|n| i64::try_from(n).unwrap_or(i64::MAX)),
        )
        .bind(i64::try_from(columns.len()).unwrap_or(i64::MAX))
        .bind(schema_hash)
        .bind(version.dataset_id.to_string())
        .execute(&mut *tx)
        .await
        .map_err(|e| storage_error(&e))?;
        tx.commit().await.map_err(|e| storage_error(&e))
    }

    async fn rename(&self, id: DatasetId, name: &str) -> Result<(), DomainError> {
        sqlx::query("UPDATE datasets SET name = ? WHERE id = ?")
            .bind(name)
            .bind(id.to_string())
            .execute(&self.pool)
            .await
            .map_err(|e| storage_error(&e))?;
        Ok(())
    }

    async fn versions(&self, id: DatasetId) -> Result<Vec<DatasetVersion>, DomainError> {
        sqlx::query(concat!(
            "SELECT ",
            version_columns!(),
            " FROM dataset_versions WHERE dataset_id = ? ORDER BY version_number DESC"
        ))
        .bind(id.to_string())
        .fetch_all(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?
        .iter()
        .map(version_from_row)
        .collect()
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

    async fn profile(
        &self,
        version_id: DatasetVersionId,
    ) -> Result<Option<DatasetProfile>, DomainError> {
        let text: Option<String> =
            sqlx::query_scalar("SELECT profile FROM dataset_profiles WHERE dataset_version_id = ?")
                .bind(version_id.to_string())
                .fetch_optional(&self.pool)
                .await
                .map_err(|e| storage_error(&e))?;
        // An older profile does not have all facts: return none, so a new job makes it again.
        Ok(text
            .and_then(|text| serde_json::from_str::<DatasetProfile>(&text).ok())
            .filter(|profile| profile.version == PROFILE_VERSION))
    }

    async fn save_profile(
        &self,
        version_id: DatasetVersionId,
        profile: &DatasetProfile,
    ) -> Result<(), DomainError> {
        let text = serde_json::to_string(profile).map_err(|e| storage_error(&e))?;
        sqlx::query(
            "INSERT INTO dataset_profiles (dataset_version_id, profile) VALUES (?, ?) \
             ON CONFLICT (dataset_version_id) DO UPDATE SET profile = excluded.profile",
        )
        .bind(version_id.to_string())
        .bind(text)
        .execute(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        Ok(())
    }

    async fn rules(&self, id: DatasetId) -> Result<Vec<QualityRule>, DomainError> {
        let text: Option<String> =
            sqlx::query_scalar("SELECT rules FROM quality_rules WHERE dataset_id = ?")
                .bind(id.to_string())
                .fetch_optional(&self.pool)
                .await
                .map_err(|e| storage_error(&e))?;
        text.map_or(Ok(vec![]), |text| {
            serde_json::from_str(&text).map_err(|e| storage_error(&e))
        })
    }

    async fn save_rules(&self, id: DatasetId, rules: &[QualityRule]) -> Result<(), DomainError> {
        let text = serde_json::to_string(rules).map_err(|e| storage_error(&e))?;
        sqlx::query(
            "INSERT INTO quality_rules (dataset_id, rules) VALUES (?, ?) \
             ON CONFLICT (dataset_id) DO UPDATE SET rules = excluded.rules",
        )
        .bind(id.to_string())
        .bind(text)
        .execute(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        Ok(())
    }

    async fn catalog(&self, id: DatasetId) -> Result<Catalog, DomainError> {
        let text: Option<String> =
            sqlx::query_scalar("SELECT catalog FROM dataset_catalogs WHERE dataset_id = ?")
                .bind(id.to_string())
                .fetch_optional(&self.pool)
                .await
                .map_err(|e| storage_error(&e))?;
        text.map_or(Ok(Catalog::default()), |text| {
            serde_json::from_str(&text).map_err(|e| storage_error(&e))
        })
    }

    async fn save_catalog(&self, id: DatasetId, catalog: &Catalog) -> Result<(), DomainError> {
        let text = serde_json::to_string(catalog).map_err(|e| storage_error(&e))?;
        sqlx::query(
            "INSERT INTO dataset_catalogs (dataset_id, catalog) VALUES (?, ?) \
             ON CONFLICT (dataset_id) DO UPDATE SET catalog = excluded.catalog",
        )
        .bind(id.to_string())
        .bind(text)
        .execute(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        Ok(())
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
             imported_at, read_options FROM data_sources WHERE id = ?",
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
            read_options: optional("read_options")?
                .map(|json| serde_json::from_str(&json).map_err(|e| storage_error(&e)))
                .transpose()?,
        })
    }

    async fn version(&self, dataset: &Dataset) -> Result<DatasetVersion, DomainError> {
        let version_id: DatasetVersionId = dataset.current_version_id.ok_or_else(|| {
            storage_error(&format!("dataset {} has no current version", dataset.id))
        })?;
        let row = sqlx::query(concat!(
            "SELECT ",
            version_columns!(),
            " FROM dataset_versions WHERE id = ?"
        ))
        .bind(version_id.to_string())
        .fetch_one(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        version_from_row(&row)
    }
}

fn version_from_row(row: &SqliteRow) -> Result<DatasetVersion, DomainError> {
    let text = |name: &str| {
        row.try_get::<String, _>(name)
            .map_err(|e| storage_error(&e))
    };
    let number: i64 = row
        .try_get("version_number")
        .map_err(|e| storage_error(&e))?;
    let row_count: Option<i64> = row.try_get("row_count").map_err(|e| storage_error(&e))?;
    let parent: Option<String> = row
        .try_get("parent_version_id")
        .map_err(|e| storage_error(&e))?;
    Ok(DatasetVersion {
        id: parse(&text("id")?)?,
        dataset_id: parse(&text("dataset_id")?)?,
        version_number: u32::try_from(number).map_err(|e| storage_error(&e))?,
        content_hash: text("content_hash")?,
        storage_uri: text("storage_uri")?,
        row_count: row_count.and_then(|n| u64::try_from(n).ok()),
        parent_version_id: parent.as_deref().map(parse).transpose()?,
        steps: serde_json::from_str(&text("recipe")?).map_err(|e| storage_error(&e))?,
        opaque: row.try_get("opaque").map_err(|e| storage_error(&e))?,
        created_at: parse_timestamp(&text("created_at")?)?,
    })
}

/// Inserts a version and its schema in a transaction.
async fn insert_version(
    tx: &mut Transaction<'_, Sqlite>,
    version: &DatasetVersion,
    columns: &[ColumnInfo],
) -> Result<(), DomainError> {
    let recipe = serde_json::to_string(&version.steps).map_err(|e| storage_error(&e))?;
    sqlx::query(
        "INSERT INTO dataset_versions (id, dataset_id, version_number, content_hash, \
         storage_uri, row_count, parent_version_id, recipe, opaque, created_at) \
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(version.id.to_string())
    .bind(version.dataset_id.to_string())
    .bind(i64::from(version.version_number))
    .bind(&version.content_hash)
    .bind(&version.storage_uri)
    .bind(
        version
            .row_count
            .map(|n| i64::try_from(n).unwrap_or(i64::MAX)),
    )
    .bind(version.parent_version_id.map(|id| id.to_string()))
    .bind(recipe)
    .bind(version.opaque)
    .bind(format_timestamp(version.created_at))
    .execute(&mut **tx)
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
        .execute(&mut **tx)
        .await
        .map_err(|e| storage_error(&e))?;
    }
    Ok(())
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
pub(crate) mod tests {
    use datara_domain::dataset::transform::Step;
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

    pub(crate) fn records(project_id: ProjectId) -> (DataSource, Dataset, DatasetVersion) {
        let now: Timestamp = "2026-12-18T10:00:00Z".parse().unwrap();
        let source = DataSource {
            id: SourceId::new(),
            project_id,
            source_type: SourceType::LocalCsv,
            original_name: "sales.csv".into(),
            original_path: Some("C:/data/sales.csv".into()),
            content_hash: Some("sha256:aa".into()),
            imported_at: now,
            read_options: Some(datara_domain::import::ReadOptions::Csv(
                datara_domain::import::CsvOptions::default(),
            )),
        };
        let dataset_id = DatasetId::new();
        let version = DatasetVersion {
            id: DatasetVersionId::new(),
            dataset_id,
            version_number: 1,
            content_hash: "sha256:bb".into(),
            storage_uri: format!("datasets/{dataset_id}/v1.parquet"),
            row_count: Some(42),
            parent_version_id: None,
            steps: vec![],
            opaque: false,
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

    pub(crate) fn columns() -> Vec<ColumnInfo> {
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
    async fn add_version_makes_it_current_and_keeps_the_lineage() {
        let f = fixture().await;
        let (source, dataset, first) = records(f.project.id);
        f.datasets
            .register(&source, &dataset, &first, &columns())
            .await
            .unwrap();
        let second = DatasetVersion {
            id: DatasetVersionId::new(),
            version_number: 2,
            content_hash: "sha256:dd".into(),
            storage_uri: format!("datasets/{}/v2.parquet", dataset.id),
            row_count: Some(7),
            parent_version_id: Some(first.id),
            steps: vec![Step::Dedupe { columns: vec![] }],
            opaque: false,
            ..first.clone()
        };
        let one_column = &columns()[..1];
        f.datasets
            .add_version(&second, one_column, "sha256:ee")
            .await
            .unwrap();

        let detail = f.datasets.get(dataset.id).await.unwrap().unwrap();
        assert_eq!(detail.version, second);
        assert_eq!(detail.columns, one_column);
        assert_eq!(
            (detail.dataset.row_count, detail.dataset.column_count),
            (Some(7), 1)
        );
        assert_eq!(detail.dataset.schema_hash, "sha256:ee");
        assert_eq!(
            f.datasets.versions(dataset.id).await.unwrap(),
            vec![second.clone(), first]
        );

        // The same version number again fails, and the current version stays.
        let again = DatasetVersion {
            id: DatasetVersionId::new(),
            ..second.clone()
        };
        let err = f
            .datasets
            .add_version(&again, one_column, "sha256:ff")
            .await
            .unwrap_err();
        assert_eq!(err.code(), ErrorCode::StorageError);
        let detail = f.datasets.get(dataset.id).await.unwrap().unwrap();
        assert_eq!(detail.version, second);

        // A dataset delete removes all its versions.
        f.datasets.delete(dataset.id).await.unwrap();
        assert!(f.datasets.versions(dataset.id).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn profiles_are_saved_replaced_and_deleted_with_the_version() {
        let f = fixture().await;
        let (source, dataset, version) = records(f.project.id);
        f.datasets
            .register(&source, &dataset, &version, &columns())
            .await
            .unwrap();
        assert_eq!(f.datasets.profile(version.id).await.unwrap(), None);

        let mut profile = DatasetProfile {
            version: PROFILE_VERSION,
            row_count: 42,
            duplicate_rows: 0,
            correlations: vec![],
            columns: vec![],
        };
        f.datasets.save_profile(version.id, &profile).await.unwrap();
        profile.row_count = 43;
        f.datasets.save_profile(version.id, &profile).await.unwrap();
        assert_eq!(f.datasets.profile(version.id).await.unwrap(), Some(profile));

        // A profile in an older format reads as no profile.
        sqlx::query("UPDATE dataset_profiles SET profile = '{}'")
            .execute(&f.datasets.pool)
            .await
            .unwrap();
        assert_eq!(f.datasets.profile(version.id).await.unwrap(), None);

        f.datasets.delete(dataset.id).await.unwrap();
        let profiles: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM dataset_profiles")
            .fetch_one(&f.datasets.pool)
            .await
            .unwrap();
        assert_eq!(profiles, 0);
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
