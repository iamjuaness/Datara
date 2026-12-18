//! Datasets: data sources, dataset identities and dataset versions (spec 5.3, 5.4).

mod entity;
mod repository;

pub use entity::{DataSource, Dataset, DatasetDetail, DatasetVersion, SourceType};
pub use repository::DatasetRepository;
