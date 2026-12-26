//! Project use cases: create, list, get, update and delete.

use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::project::{Project, ProjectDescription, ProjectName, ProjectRepository};
use datara_domain::storage::StorageProvider;
use datara_shared::ids::ProjectId;

/// The user input to create or edit a project. The service validates it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ProjectInput {
    pub name: String,
    pub description: Option<String>,
    pub private: bool,
}

/// Runs the project use cases on a [`ProjectRepository`] and a [`StorageProvider`].
#[derive(Debug, Clone)]
pub struct ProjectService<R, S> {
    repository: R,
    storage: S,
}

impl<R: ProjectRepository, S: StorageProvider> ProjectService<R, S> {
    #[must_use]
    pub fn new(repository: R, storage: S) -> Self {
        Self {
            repository,
            storage,
        }
    }

    /// Validates the input, creates the project folder and saves the project (PR-001, PR-008).
    /// If the save fails, the folder is removed, so no project is partly created (spec 11.2).
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for invalid input, else a storage error code.
    pub async fn create(&self, input: ProjectInput) -> Result<Project, DomainError> {
        let (name, description) = parse(&input)?;
        let mut project = Project::new(name, description, crate::now());
        project.private = input.private;
        self.storage.create_project_directory(project.id)?;
        if let Err(err) = self.repository.create(&project).await {
            // Ignore a failed cleanup: the save error is the error to report.
            let _ = self.storage.delete_project_directory(project.id);
            return Err(err);
        }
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

    /// Changes the name, the description (PR-004, PR-007) and the privacy (stage 26).
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED`, `PROJECT_NOT_FOUND` or `STORAGE_ERROR`.
    pub async fn update(&self, id: ProjectId, input: ProjectInput) -> Result<Project, DomainError> {
        let (name, description) = parse(&input)?;
        let mut project = self.get(id).await?;
        project.edit(name, description, input.private, crate::now());
        self.repository.update(&project).await?;
        Ok(project)
    }

    /// Deletes a project and then its folder (PR-005).
    ///
    /// # Errors
    ///
    /// `PROJECT_NOT_FOUND`, or a storage error code. If only the folder removal
    /// fails, the project is already deleted and the error says so.
    // PR-009: the UI shows the dependent datasets before the user confirms. The database removes them by cascade.
    pub async fn delete(&self, id: ProjectId) -> Result<(), DomainError> {
        self.repository.delete(id).await?;
        self.storage.delete_project_directory(id).map_err(|err| {
            let detail = err.detail().unwrap_or(err.message()).to_owned();
            DomainError::new(
                err.code(),
                "The project was deleted, but some of its files could not be removed.",
            )
            .with_detail(detail)
        })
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
    use std::path::{Path, PathBuf};
    use std::sync::Mutex;

    use datara_domain::error::ErrorCode;

    use super::*;

    /// An in-memory repository for use case tests. `fail_create` makes `create` fail.
    #[derive(Default)]
    struct FakeRepository(Mutex<Vec<Project>>, bool);

    impl ProjectRepository for FakeRepository {
        async fn create(&self, project: &Project) -> Result<(), DomainError> {
            if self.1 {
                return Err(DomainError::new(ErrorCode::StorageError, "save failed"));
            }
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

    /// Records the project folders that exist.
    #[derive(Default)]
    struct FakeStorage(Mutex<Vec<ProjectId>>);

    impl StorageProvider for FakeStorage {
        fn project_root(&self, project_id: ProjectId) -> PathBuf {
            PathBuf::from(project_id.to_string())
        }

        fn create_project_directory(&self, project_id: ProjectId) -> Result<PathBuf, DomainError> {
            self.0.lock().unwrap().push(project_id);
            Ok(self.project_root(project_id))
        }

        fn delete_project_directory(&self, project_id: ProjectId) -> Result<(), DomainError> {
            self.0.lock().unwrap().retain(|id| *id != project_id);
            Ok(())
        }

        fn delete_directory(&self, _path: &Path) -> Result<(), DomainError> {
            unimplemented!()
        }

        fn delete_file(&self, _path: &Path) -> Result<(), DomainError> {
            unimplemented!()
        }

        fn write_atomic(&self, _path: &Path, _contents: &[u8]) -> Result<(), DomainError> {
            unimplemented!()
        }

        fn write_export(&self, _path: &Path, _contents: &[u8]) -> Result<(), DomainError> {
            unimplemented!()
        }

        fn calculate_hash(&self, _path: &Path) -> Result<String, DomainError> {
            unimplemented!()
        }
    }

    impl FakeStorage {
        fn folders(&self) -> Vec<ProjectId> {
            self.0.lock().unwrap().clone()
        }
    }

    fn service() -> ProjectService<FakeRepository, FakeStorage> {
        ProjectService::new(FakeRepository::default(), FakeStorage::default())
    }

    fn input(name: &str, description: Option<&str>) -> ProjectInput {
        ProjectInput {
            name: name.to_owned(),
            description: description.map(str::to_owned),
            private: false,
        }
    }

    #[tokio::test]
    async fn create_saves_a_valid_project() {
        let service = service();
        let project = service.create(input(" Sales ", Some(" "))).await.unwrap();
        assert_eq!(project.name.as_str(), "Sales");
        assert_eq!(project.description, None);
        assert_eq!(project.created_at, project.updated_at);
        assert_eq!(service.storage.folders(), vec![project.id]);
        assert_eq!(service.list().await.unwrap(), vec![project]);
    }

    #[tokio::test]
    async fn create_removes_the_folder_when_the_save_fails() {
        let repository = FakeRepository(Mutex::default(), true);
        let service = ProjectService::new(repository, FakeStorage::default());
        let err = service.create(input("Sales", None)).await.unwrap_err();
        assert_eq!(err.code(), ErrorCode::StorageError);
        assert!(service.storage.folders().is_empty());
    }

    #[tokio::test]
    async fn delete_removes_the_project_and_its_folder() {
        let service = service();
        let project = service.create(input("Sales", None)).await.unwrap();
        service.delete(project.id).await.unwrap();
        assert!(service.list().await.unwrap().is_empty());
        assert!(service.storage.folders().is_empty());
    }

    #[tokio::test]
    async fn create_rejects_an_invalid_name_and_saves_nothing() {
        let service = service();
        let err = service.create(input("  ", None)).await.unwrap_err();
        assert_eq!(err.code(), ErrorCode::ValidationFailed);
        assert!(service.list().await.unwrap().is_empty());
        assert!(service.storage.folders().is_empty());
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
