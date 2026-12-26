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
    /// The data of a private project go only to the AI models of the computer.
    pub private: bool,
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
            private: false,
            created_at: now,
            updated_at: now,
        }
    }

    /// Changes the name, the description and the privacy. `now` becomes the new `updated_at`.
    pub fn edit(
        &mut self,
        name: ProjectName,
        description: Option<ProjectDescription>,
        private: bool,
        now: Timestamp,
    ) {
        self.name = name;
        self.description = description;
        self.private = private;
        self.updated_at = now;
    }
}
