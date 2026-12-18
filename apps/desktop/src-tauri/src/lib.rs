//! Datara desktop app.
//!
//! This crate starts the Tauri runtime, registers the commands and connects
//! the system dependencies. Keep it small.

mod commands;
mod error;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
#[expect(
    clippy::expect_used,
    reason = "the app cannot continue if the Tauri runtime does not start"
)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![commands::app::app_get_info])
        .run(tauri::generate_context!())
        .expect("failed to start the Tauri application");
}
