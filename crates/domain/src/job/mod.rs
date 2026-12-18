//! Jobs: background operations with status, progress, errors and history (spec 5.6, 11.7).

mod entity;
mod repository;

pub use entity::{Job, JobStatus};
pub use repository::JobRepository;
