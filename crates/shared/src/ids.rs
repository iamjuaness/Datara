//! Typed identifiers for persistent entities.
//!
//! Each identifier wraps a UUID v7. A distinct type for each entity
//! prevents the use of one entity's identifier for another entity.
//! This module is the only place that generates UUIDs.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

macro_rules! define_id {
    ($($(#[$meta:meta])* $name:ident),+ $(,)?) => {$(
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
        #[serde(transparent)]
        pub struct $name(Uuid);

        impl $name {
            /// Creates a new identifier from a time-ordered UUID v7.
            #[must_use]
            pub fn new() -> Self {
                Self(Uuid::now_v7())
            }

            /// Wraps an existing UUID, for example a value that storage returns.
            #[must_use]
            pub const fn from_uuid(id: Uuid) -> Self {
                Self(id)
            }

            /// Returns the inner UUID.
            #[must_use]
            pub const fn as_uuid(&self) -> Uuid {
                self.0
            }
        }

        impl Default for $name {
            fn default() -> Self {
                Self::new()
            }
        }

        impl std::str::FromStr for $name {
            type Err = uuid::Error;

            /// Parses an identifier from its text form, for example a value that storage returns.
            fn from_str(value: &str) -> Result<Self, Self::Err> {
                Uuid::parse_str(value).map(Self)
            }
        }

        impl std::fmt::Display for $name {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                self.0.fmt(f)
            }
        }
    )+};
}

define_id!(
    /// Identifies a project.
    ProjectId,
    /// Identifies a dataset.
    DatasetId,
    /// Identifies one version of a dataset.
    DatasetVersionId,
    /// Identifies a background job.
    JobId,
    /// Identifies a saved chart.
    ChartId,
    /// Identifies a dashboard.
    DashboardId,
    /// Identifies a saved statistics analysis.
    AnalysisId,
    /// Identifies a trained model.
    ModelId,
    /// Identifies a provider.
    ProviderId,
    /// Identifies a data source.
    SourceId,
    /// Identifies a connection to a database server.
    ConnectionId,
    /// Identifies one error or request in logs and IPC responses.
    TraceId,
);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_ids_are_unique_v7_and_ordered() {
        let first = ProjectId::new();
        let second = ProjectId::new();
        assert_ne!(first, second);
        assert_eq!(first.as_uuid().get_version_num(), 7);
        assert!(first < second);
    }

    #[test]
    fn serializes_as_plain_uuid_string() {
        let id = DatasetId::new();
        let json = serde_json::to_string(&id).unwrap();
        assert_eq!(json, format!("\"{id}\""));
        let back: DatasetId = serde_json::from_str(&json).unwrap();
        assert_eq!(back, id);
    }

    #[test]
    fn parses_its_text_form() {
        let id = JobId::new();
        assert_eq!(id.to_string().parse::<JobId>().unwrap(), id);
        assert!("not-a-uuid".parse::<JobId>().is_err());
    }
}
