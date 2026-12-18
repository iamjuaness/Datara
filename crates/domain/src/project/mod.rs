//! Projects: the analytic workspaces of the user.

mod entity;
mod repository;
mod value_objects;

pub use entity::Project;
pub use repository::ProjectRepository;
pub use value_objects::{MAX_DESCRIPTION_CHARS, MAX_NAME_CHARS, ProjectDescription, ProjectName};
