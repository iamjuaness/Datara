//! Datara desktop app.
//!
//! This crate starts the Tauri runtime, registers the commands and connects
//! the system dependencies. Keep it small.

mod commands;
mod error;
mod logging;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
#[expect(
    clippy::expect_used,
    reason = "the app cannot continue if the Tauri runtime does not start"
)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            logging::init(app.path().app_log_dir().ok().as_deref());
            let package = app.package_info();
            tracing::info!(version = %package.version, "Datara started");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![commands::app::app_get_info])
        .run(tauri::generate_context!())
        .expect("failed to start the Tauri application");
}
