//! Project use cases: create, list, get, update and delete.

use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::project::{Project, ProjectDescription, ProjectName, ProjectRepository};
use datara_shared::ids::ProjectId;
use jiff::Timestamp;

/// The user input to create or edit a project. The service validates it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ProjectInput {
    pub name: String,
    pub description: Option<String>,
}

/// Runs the project use cases on a [`ProjectRepository`].
#[derive(Debug, Clone)]
pub struct ProjectService<R> {
    repository: R,
}

impl<R: ProjectRepository> ProjectService<R> {
    #[must_use]
    pub fn new(repository: R) -> Self {
        Self { repository }
    }

    /// Validates the input and saves a new project (PR-001, PR-008).
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for invalid input, `STORAGE_ERROR` if the save fails.
    pub async fn create(&self, input: ProjectInput) -> Result<Project, DomainError> {
        let (name, description) = parse(&input)?;
        let project = Project::new(name, description, Timestamp::now());
        self.repository.create(&project).await?;
        Ok(project)
    }

    /// Returns all projects, newest first (PR-002).
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR` if the read fails.
    pub async fn list(&self) -> Result<Vec<Project>, DomainError> {
        self.repository.list().await
    }

    /// Returns one project (PR-003).
    ///
    /// # Errors
    ///
    /// `PROJECT_NOT_FOUND` if it does not exist, `STORAGE_ERROR` if the read fails.
    pub async fn get(&self, id: ProjectId) -> Result<Project, DomainError> {
        self.repository.get(id).await?.ok_or_else(|| {
            DomainError::new(ErrorCode::ProjectNotFound, "The project does not exist.")
        })
    }

    /// Changes the name and the description (PR-004, PR-007).
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED`, `PROJECT_NOT_FOUND` or `STORAGE_ERROR`.
    pub async fn update(&self, id: ProjectId, input: ProjectInput) -> Result<Project, DomainError> {
        let (name, description) = parse(&input)?;
        let mut project = self.get(id).await?;
        project.edit(name, description, Timestamp::now());
        self.repository.update(&project).await?;
        Ok(project)
    }

    /// Deletes a project (PR-005).
    ///
    /// # Errors
    ///
    /// `PROJECT_NOT_FOUND` or `STORAGE_ERROR`.
    // shortcut: no check of dependent datasets (PR-009). Add it when datasets exist (S1.6).
    pub async fn delete(&self, id: ProjectId) -> Result<(), DomainError> {
        self.repository.delete(id).await
    }
}

fn parse(input: &ProjectInput) -> Result<(ProjectName, Option<ProjectDescription>), DomainError> {
    let name = ProjectName::parse(&input.name)?;
    let description = match &input.description {
        Some(value) => ProjectDescription::parse(value)?,
        None => None,
    };
    Ok((name, description))
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;

    /// An in-memory repository for use case tests.
    #[derive(Default)]
    struct FakeRepository(Mutex<Vec<Project>>);

    impl ProjectRepository for FakeRepository {
        async fn create(&self, project: &Project) -> Result<(), DomainError> {
            self.0.lock().unwrap().push(project.clone());
            Ok(())
        }

        async fn get(&self, id: ProjectId) -> Result<Option<Project>, DomainError> {
            Ok(self.0.lock().unwrap().iter().find(|p| p.id == id).cloned())
        }

        async fn update(&self, project: &Project) -> Result<(), DomainError> {
            let mut projects = self.0.lock().unwrap();
            let slot = projects.iter_mut().find(|p| p.id == project.id).unwrap();
            *slot = project.clone();
            Ok(())
        }

        async fn list(&self) -> Result<Vec<Project>, DomainError> {
            Ok(self.0.lock().unwrap().clone())
        }

        async fn delete(&self, id: ProjectId) -> Result<(), DomainError> {
            self.0.lock().unwrap().retain(|p| p.id != id);
            Ok(())
        }
    }

    fn service() -> ProjectService<FakeRepository> {
        ProjectService::new(FakeRepository::default())
    }

    fn input(name: &str, description: Option<&str>) -> ProjectInput {
        ProjectInput {
            name: name.to_owned(),
            description: description.map(str::to_owned),
        }
    }

    #[tokio::test]
    async fn create_saves_a_valid_project() {
        let service = service();
        let project = service.create(input(" Sales ", Some(" "))).await.unwrap();
        assert_eq!(project.name.as_str(), "Sales");
        assert_eq!(project.description, None);
        assert_eq!(project.created_at, project.updated_at);
        assert_eq!(service.list().await.unwrap(), vec![project]);
    }

    #[tokio::test]
    async fn create_rejects_an_invalid_name_and_saves_nothing() {
        let service = service();
        let err = service.create(input("  ", None)).await.unwrap_err();
        assert_eq!(err.code(), ErrorCode::ValidationFailed);
        assert!(service.list().await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn get_of_an_unknown_project_is_not_found() {
        let err = service().get(ProjectId::new()).await.unwrap_err();
        assert_eq!(err.code(), ErrorCode::ProjectNotFound);
    }

    #[tokio::test]
    async fn update_changes_values_and_updated_at() {
        let service = service();
        let created = service.create(input("Sales", None)).await.unwrap();
        let updated = service
            .update(created.id, input("Sales EU", Some("Europe only")))
            .await
            .unwrap();
        assert_eq!(updated.name.as_str(), "Sales EU");
        assert_eq!(
            updated.description.as_ref().unwrap().as_str(),
            "Europe only"
        );
        assert_eq!(updated.created_at, created.created_at);
        assert!(updated.updated_at >= created.updated_at);
        assert_eq!(service.get(created.id).await.unwrap(), updated);
    }

    #[tokio::test]
    async fn update_validates_before_it_reads() {
        let err = service()
            .update(ProjectId::new(), input("", None))
            .await
            .unwrap_err();
        assert_eq!(err.code(), ErrorCode::ValidationFailed);
    }
}
