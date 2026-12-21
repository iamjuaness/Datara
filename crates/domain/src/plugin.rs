//! Plugins that read a file format (spec 11.19). A plugin converts the bytes of a file to CSV text.

use std::future::Future;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::error::{DomainError, ErrorCode};

/// The version of the plugin interface that this version of Datara runs.
pub const PLUGIN_ABI: u32 = 1;

/// The extensions that Datara reads without a plugin.
pub const BUILT_IN_EXTENSIONS: [&str; 8] = [
    "csv", "tsv", "xlsx", "xls", "parquet", "sqlite", "sqlite3", "db",
];

/// What a plugin tells about itself.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluginManifest {
    pub abi: u32,
    /// Lowercase letters, digits and hyphens. It is also the file name of the plugin.
    pub id: String,
    pub name: String,
    pub version: String,
    /// The file extensions that the plugin reads, in lowercase and without a dot.
    pub extensions: Vec<String>,
}

/// An installed plugin.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plugin {
    pub manifest: PluginManifest,
    /// `sha256:<hex>` of the plugin file.
    pub content_hash: String,
}

impl PluginManifest {
    /// Checks the manifest. A plugin is untrusted, so each field has a limit.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED`.
    pub fn validate(&self) -> Result<(), DomainError> {
        let invalid = |message: &str| Err(DomainError::new(ErrorCode::ValidationFailed, message));
        if self.abi != PLUGIN_ABI {
            return invalid("The plugin needs another version of Datara.");
        }
        if !is_plugin_id(&self.id) {
            return invalid(
                "The plugin id must have 1 to 50 lowercase letters, digits or hyphens.",
            );
        }
        let text_ok = |text: &str, max: usize| {
            !text.trim().is_empty()
                && text.chars().count() <= max
                && !text.chars().any(char::is_control)
        };
        if !text_ok(&self.name, 80) || !text_ok(&self.version, 30) {
            return invalid("The plugin has no valid name or version.");
        }
        let extension_ok = |e: &String| {
            (1..=10).contains(&e.len())
                && e.bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
                && !BUILT_IN_EXTENSIONS.contains(&e.as_str())
        };
        if !(1..=10).contains(&self.extensions.len()) || !self.extensions.iter().all(extension_ok) {
            return invalid(
                "The plugin must read 1 to 10 file extensions that Datara does not read itself.",
            );
        }
        Ok(())
    }
}

/// True for a safe plugin id. The id is a file name, so it must not hold a path.
#[must_use]
pub fn is_plugin_id(id: &str) -> bool {
    (1..=50).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Keeps the installed plugins and runs them without access to the computer.
pub trait PluginHost: Send + Sync {
    /// Returns the installed plugins in id order.
    fn list(&self) -> impl Future<Output = Result<Vec<Plugin>, DomainError>> + Send;

    /// Checks a plugin file and copies it. It replaces an installed plugin with the same id.
    fn install(&self, file: &Path) -> impl Future<Output = Result<Plugin, DomainError>> + Send;

    /// Removes a plugin. A plugin that does not exist is not an error.
    fn remove(&self, id: &str) -> impl Future<Output = Result<(), DomainError>> + Send;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_manifest_with_unsafe_fields_is_refused() {
        let good = PluginManifest {
            abi: PLUGIN_ABI,
            id: "json-lines".into(),
            name: "JSON Lines".into(),
            version: "1.0.0".into(),
            extensions: vec!["jsonl".into()],
        };
        assert!(good.validate().is_ok());
        let change = |edit: fn(&mut PluginManifest)| {
            let mut manifest = good.clone();
            edit(&mut manifest);
            manifest.validate().unwrap_err().code()
        };
        for code in [
            change(|m| m.abi = 2),
            change(|m| m.id = "../evil".into()),
            change(|m| m.id = String::new()),
            change(|m| m.name = " ".into()),
            change(|m| m.version = "1\n".into()),
            change(|m| m.extensions.clear()),
            change(|m| m.extensions = vec!["JSONL".into()]),
            change(|m| m.extensions = vec!["csv".into()]),
        ] {
            assert_eq!(code, ErrorCode::ValidationFailed);
        }
    }
}
