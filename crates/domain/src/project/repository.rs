//! The persistence port for projects. `datara-storage` implements it.

use std::future::Future;

use datara_shared::ids::ProjectId;

use super::Project;
use crate::error::DomainError;

/// Stores and reads projects.
pub trait ProjectRepository: Send + Sync {
    /// Saves a new project.
    fn create(&self, project: &Project) -> impl Future<Output = Result<(), DomainError>> + Send;

    /// Returns the project, or `None` if it does not exist.
    fn get(
        &self,
        id: ProjectId,
    ) -> impl Future<Output = Result<Option<Project>, DomainError>> + Send;

    /// Saves the name, description and `updated_at` of an existing project.
    /// Returns `PROJECT_NOT_FOUND` if it does not exist.
    fn update(&self, project: &Project) -> impl Future<Output = Result<(), DomainError>> + Send;

    /// Returns all projects. The newest project is first.
    fn list(&self) -> impl Future<Output = Result<Vec<Project>, DomainError>> + Send;

    /// Deletes the project. Returns `PROJECT_NOT_FOUND` if it does not exist.
    fn delete(&self, id: ProjectId) -> impl Future<Output = Result<(), DomainError>> + Send;
}
