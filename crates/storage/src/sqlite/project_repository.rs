//! SQLite implementation of [`ProjectRepository`].

use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::project::{Project, ProjectDescription, ProjectName, ProjectRepository};
use datara_shared::ids::ProjectId;
use sqlx::sqlite::SqliteRow;
use sqlx::{Row, SqlitePool};

use super::{format_timestamp, parse_timestamp, storage_error};

/// Stores projects in the `projects` table.
#[derive(Debug, Clone)]
pub struct SqliteProjectRepository {
    pool: SqlitePool,
}

impl SqliteProjectRepository {
    #[must_use]
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }
}

impl ProjectRepository for SqliteProjectRepository {
    async fn create(&self, project: &Project) -> Result<(), DomainError> {
        sqlx::query(
            "INSERT INTO projects (id, name, description, private, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(project.id.to_string())
        .bind(project.name.as_str())
        .bind(project.description.as_ref().map(ProjectDescription::as_str))
        .bind(project.private)
        .bind(format_timestamp(project.created_at))
        .bind(format_timestamp(project.updated_at))
        .execute(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        Ok(())
    }

    async fn get(&self, id: ProjectId) -> Result<Option<Project>, DomainError> {
        let row = sqlx::query(
            "SELECT id, name, description, private, created_at, updated_at FROM projects WHERE id = ?",
        )
        .bind(id.to_string())
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        row.as_ref().map(project_from_row).transpose()
    }

    async fn update(&self, project: &Project) -> Result<(), DomainError> {
        let result = sqlx::query(
            "UPDATE projects SET name = ?, description = ?, private = ?, updated_at = ? WHERE id = ?",
        )
        .bind(project.name.as_str())
        .bind(project.description.as_ref().map(ProjectDescription::as_str))
        .bind(project.private)
        .bind(format_timestamp(project.updated_at))
        .bind(project.id.to_string())
        .execute(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        if result.rows_affected() == 0 {
            return Err(not_found());
        }
        Ok(())
    }

    async fn list(&self) -> Result<Vec<Project>, DomainError> {
        let rows = sqlx::query(
            // The last change can be in a document or in a table of the project.
            "SELECT id, name, description, private, created_at, max(updated_at, \
             coalesce((SELECT max(d.updated_at) FROM project_documents d WHERE d.project_id = p.id), ''), \
             coalesce((SELECT max(v.created_at) FROM datasets t JOIN dataset_versions v \
             ON v.dataset_id = t.id WHERE t.project_id = p.id), '')) AS updated_at \
             FROM projects p ORDER BY created_at DESC, id DESC",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        rows.iter().map(project_from_row).collect()
    }

    async fn delete(&self, id: ProjectId) -> Result<(), DomainError> {
        let result = sqlx::query("DELETE FROM projects WHERE id = ?")
            .bind(id.to_string())
            .execute(&self.pool)
            .await
            .map_err(|e| storage_error(&e))?;
        if result.rows_affected() == 0 {
            return Err(not_found());
        }
        Ok(())
    }
}

fn not_found() -> DomainError {
    DomainError::new(ErrorCode::ProjectNotFound, "The project does not exist.")
}

fn project_from_row(row: &SqliteRow) -> Result<Project, DomainError> {
    let text = |column: &str| {
        row.try_get::<String, _>(column)
            .map_err(|e| storage_error(&e))
    };
    let description: Option<String> = row.try_get("description").map_err(|e| storage_error(&e))?;
    Ok(Project {
        id: text("id")?.parse().map_err(|e| storage_error(&e))?,
        name: ProjectName::parse(&text("name")?)?,
        description: match description {
            Some(value) => ProjectDescription::parse(&value)?,
            None => None,
        },
        private: row.try_get("private").map_err(|e| storage_error(&e))?,
        created_at: parse_timestamp(&text("created_at")?)?,
        updated_at: parse_timestamp(&text("updated_at")?)?,
    })
}

#[cfg(test)]
mod tests {
    use jiff::{SignedDuration, Timestamp};

    use super::*;
    use crate::sqlite::{SqliteVisualRepository, open_in_memory};
    use datara_domain::visual::{DocumentKind, VisualRepository};

    async fn repository() -> SqliteProjectRepository {
        SqliteProjectRepository::new(open_in_memory().await.unwrap())
    }

    fn project(name: &str, minutes: i64) -> Project {
        let start: Timestamp = "2026-12-18T10:00:00Z".parse().unwrap();
        let now = start + SignedDuration::from_mins(minutes);
        Project::new(
            ProjectName::parse(name).unwrap(),
            ProjectDescription::parse("Quarterly sales").unwrap(),
            now,
        )
    }

    #[tokio::test]
    async fn create_then_get_returns_the_same_project() {
        let repo = repository().await;
        let original = project("Sales", 0);
        repo.create(&original).await.unwrap();
        assert_eq!(repo.get(original.id).await.unwrap(), Some(original));
    }

    #[tokio::test]
    async fn get_returns_none_for_an_unknown_id() {
        let repo = repository().await;
        assert_eq!(repo.get(ProjectId::new()).await.unwrap(), None);
    }

    #[tokio::test]
    async fn list_returns_the_newest_project_first() {
        let repo = repository().await;
        let old = project("Old", 0);
        let new = project("New", 5);
        repo.create(&old).await.unwrap();
        repo.create(&new).await.unwrap();
        let names: Vec<_> = repo
            .list()
            .await
            .unwrap()
            .into_iter()
            .map(|p| p.name.as_str().to_owned())
            .collect();
        assert_eq!(names, ["New", "Old"]);
    }

    #[tokio::test]
    async fn the_list_tells_the_last_change_of_a_document() {
        let repo = repository().await;
        let sales = project("Sales", 0);
        repo.create(&sales).await.unwrap();
        assert_eq!(repo.list().await.unwrap()[0].updated_at, sales.updated_at);
        let later = sales.updated_at + SignedDuration::from_mins(9);
        SqliteVisualRepository::new(repo.pool.clone())
            .save_document(sales.id, DocumentKind::Lab, "{}", later)
            .await
            .unwrap();
        assert_eq!(repo.list().await.unwrap()[0].updated_at, later);
    }

    #[tokio::test]
    async fn update_saves_the_new_values() {
        let repo = repository().await;
        let mut original = project("Sales", 0);
        repo.create(&original).await.unwrap();
        let later = original.updated_at + SignedDuration::from_mins(1);
        original.edit(ProjectName::parse("Sales EU").unwrap(), None, true, later);
        repo.update(&original).await.unwrap();
        assert_eq!(repo.get(original.id).await.unwrap(), Some(original));
    }

    #[tokio::test]
    async fn update_of_an_unknown_project_is_not_found() {
        let repo = repository().await;
        let err = repo.update(&project("Ghost", 0)).await.unwrap_err();
        assert_eq!(err.code(), ErrorCode::ProjectNotFound);
    }

    #[tokio::test]
    async fn delete_removes_the_project() {
        let repo = repository().await;
        let original = project("Sales", 0);
        repo.create(&original).await.unwrap();
        repo.delete(original.id).await.unwrap();
        assert_eq!(repo.get(original.id).await.unwrap(), None);
    }

    #[tokio::test]
    async fn delete_of_an_unknown_project_is_not_found() {
        let repo = repository().await;
        let err = repo.delete(ProjectId::new()).await.unwrap_err();
        assert_eq!(err.code(), ErrorCode::ProjectNotFound);
    }

    #[tokio::test]
    async fn duplicate_id_is_a_storage_error_with_detail() {
        let repo = repository().await;
        let original = project("Sales", 0);
        repo.create(&original).await.unwrap();
        let err = repo.create(&original).await.unwrap_err();
        assert_eq!(err.code(), ErrorCode::StorageError);
        assert!(err.detail().unwrap().contains("UNIQUE"));
    }
}
