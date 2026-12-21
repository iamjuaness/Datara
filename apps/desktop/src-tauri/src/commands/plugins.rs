//! Plugin commands: `plugin_list`, `plugin_install` and `plugin_remove` (spec 11.19).

use std::path::PathBuf;

use datara_domain::plugin::{Plugin, PluginHost};
use datara_infrastructure::plugins::WasmPlugins;
use serde::Serialize;
use tauri::State;

use crate::error::IpcError;

#[derive(Debug, Serialize)]
pub struct PluginDto {
    pub id: String,
    pub name: String,
    pub version: String,
    pub extensions: Vec<String>,
    pub content_hash: String,
}

impl From<Plugin> for PluginDto {
    fn from(plugin: Plugin) -> Self {
        Self {
            id: plugin.manifest.id,
            name: plugin.manifest.name,
            version: plugin.manifest.version,
            extensions: plugin.manifest.extensions,
            content_hash: plugin.content_hash,
        }
    }
}

/// Returns the installed plugins in id order.
#[tauri::command]
pub async fn plugin_list(plugins: State<'_, WasmPlugins>) -> Result<Vec<PluginDto>, IpcError> {
    Ok(plugins
        .list()
        .await?
        .into_iter()
        .map(PluginDto::from)
        .collect())
}

/// Checks and installs a plugin file that the user selected in the file dialog.
#[tauri::command]
pub async fn plugin_install(
    plugins: State<'_, WasmPlugins>,
    path: PathBuf,
) -> Result<PluginDto, IpcError> {
    Ok(plugins.install(&path).await?.into())
}

/// Removes a plugin. The datasets that it imported stay.
#[tauri::command]
pub async fn plugin_remove(
    plugins: State<'_, WasmPlugins>,
    plugin_id: String,
) -> Result<(), IpcError> {
    Ok(plugins.remove(&plugin_id).await?)
}
