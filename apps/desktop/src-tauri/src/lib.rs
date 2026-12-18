//! Datara desktop app.
//!
//! This crate starts the Tauri runtime, registers the commands and connects
//! the system dependencies. Keep it small.

mod commands;
mod error;
mod logging;

use datara_shared::redact::redact_home;
use datara_storage::local::LocalStorageProvider;
use datara_storage::sqlite::SqliteProjectRepository;
use tauri::Manager;

use crate::commands::projects::Projects;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
#[expect(
    clippy::expect_used,
    reason = "the app cannot continue if the Tauri runtime does not start"
)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            logging::init(app.path().app_log_dir().ok().as_deref());
            tracing::info!(version = %app.package_info().version, "Datara started");

            let data_dir = app.path().app_data_dir()?;
            let db_path = data_dir.join("app").join("metadata.db");
            let pool = tauri::async_runtime::block_on(datara_storage::sqlite::open(&db_path))
                .inspect_err(|err| {
                    let detail = err.detail().unwrap_or_else(|| err.message());
                    let detail = redact_home(detail, std::env::home_dir().as_deref());
                    tracing::error!(%detail, "the metadata database could not be opened");
                })?;
            app.manage(Projects::new(
                SqliteProjectRepository::new(pool),
                LocalStorageProvider::new(data_dir),
            ));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app::app_get_info,
            commands::projects::project_create,
            commands::projects::project_list,
            commands::projects::project_get,
            commands::projects::project_update,
            commands::projects::project_delete,
        ])
        .run(tauri::generate_context!())
        .expect("failed to start the Tauri application");
}
