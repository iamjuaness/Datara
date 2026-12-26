//! Commands about the application itself.

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime};

use crate::error::IpcError;

/// Information about the running application.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub tauri_version: String,
    /// The date of the copy that took the place of a damaged database at this start.
    pub restored: Option<String>,
}

/// The state behind [`AppInfo::restored`].
pub struct Restored(pub Option<String>);

/// Returns the application name and versions.
#[tauri::command]
pub fn app_get_info<R: Runtime>(app: AppHandle<R>) -> Result<AppInfo, IpcError> {
    let package = app.package_info();
    Ok(AppInfo {
        name: package.name.clone(),
        version: package.version.to_string(),
        tauri_version: tauri::VERSION.to_owned(),
        restored: app.try_state::<Restored>().and_then(|r| r.0.clone()),
    })
}

#[cfg(test)]
mod tests {
    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::test::{INVOKE_KEY, get_ipc_response, mock_builder, mock_context, noop_assets};
    use tauri::webview::InvokeRequest;

    use super::*;

    #[test]
    fn returns_app_info_through_ipc() {
        let app = mock_builder()
            .invoke_handler(tauri::generate_handler![app_get_info])
            .build(mock_context(noop_assets()))
            .unwrap();
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();

        let response = get_ipc_response(
            &webview,
            InvokeRequest {
                cmd: "app_get_info".into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: "http://tauri.localhost".parse().unwrap(),
                body: InvokeBody::default(),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_owned(),
            },
        )
        .unwrap();

        let info: serde_json::Value = response.deserialize().unwrap();
        assert_eq!(info["name"], app.package_info().name);
        assert_eq!(info["version"], app.package_info().version.to_string());
        assert_eq!(info["tauri_version"], tauri::VERSION);
    }
}
