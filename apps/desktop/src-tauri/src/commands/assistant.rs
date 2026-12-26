//! The commands of the start page for the assistant: `assistant_get` and `assistant_set` (stage 27).

use datara_domain::error::{DomainError, ErrorCode};
use tauri::State;

use crate::assistant::{Assistant, AssistantDto};
use crate::error::IpcError;

/// Returns the options of the user, and what the assistant did since the start of the app.
#[tauri::command]
pub fn assistant_get(assistant: State<'_, Assistant>) -> Result<AssistantDto, IpcError> {
    Ok(assistant.dto())
}

/// Lets an assistant use Datara, or stops it. `python` lets it also run Python code.
#[tauri::command]
pub fn assistant_set(
    assistant: State<'_, Assistant>,
    enabled: bool,
    python: bool,
) -> Result<(), IpcError> {
    Ok(assistant.set(enabled, python).map_err(|err| {
        DomainError::new(ErrorCode::StorageError, "Datara could not save the option.")
            .with_detail(err.to_string())
    })?)
}
