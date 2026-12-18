//! The project entity.

use datara_shared::ids::ProjectId;
use jiff::Timestamp;

use super::{ProjectDescription, ProjectName};

/// A user's analytic workspace.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Project {
    pub id: ProjectId,
    pub name: ProjectName,
    pub description: Option<ProjectDescription>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl Project {
    /// Creates a new project with a new identifier. `now` sets both timestamps.
    #[must_use]
    pub fn new(name: ProjectName, description: Option<ProjectDescription>, now: Timestamp) -> Self {
        Self {
            id: ProjectId::new(),
            name,
            description,
            created_at: now,
            updated_at: now,
        }
    }

    /// Changes the name and the description. `now` becomes the new `updated_at`.
    pub fn edit(
        &mut self,
        name: ProjectName,
        description: Option<ProjectDescription>,
        now: Timestamp,
    ) {
        self.name = name;
        self.description = description;
        self.updated_at = now;
    }
}
