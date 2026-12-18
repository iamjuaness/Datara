# IPC contract

The frontend calls the Rust backend with Tauri commands.
Use `invokeCommand` in `apps/desktop/src/lib/ipc.ts` for every call. It validates the response with a Zod schema.

## Rules

- Do not send complete datasets through IPC. Send metadata, configuration and paged previews only.
- Each command returns a value or an `IpcError`.
- Keep the Rust types and the Zod schemas in sync.

## Commands

| Command | Parameters | Response |
| --- | --- | --- |
| `app_get_info` | None | `{ "name", "version", "tauri_version" }` |
| `project_create` | `{ "input": ProjectInput }` | `Project` |
| `project_list` | None | `Project[]`, newest first |
| `project_get` | `{ "projectId" }` | `Project` |
| `project_update` | `{ "projectId", "input": ProjectInput }` | `Project` |
| `project_delete` | `{ "projectId" }` | `null` |

`ProjectInput` is `{ "name": string, "description": string | null }`. The backend trims and validates it.
`Project` is `{ "id", "name", "description", "created_at", "updated_at" }`. Timestamps are RFC 3339 text in UTC.
Argument names are camelCase. Tauri converts them to the snake_case parameters of the command.

## Error format

```json
{
  "code": "INVALID_FILE_FORMAT",
  "message": "The selected file format is not supported.",
  "trace_id": "019..."
}
```

- `code` is a stable value of `ErrorCode` (`crates/domain/src/error.rs`). Do not rename a code.
- `message` is safe to show to the user. For `INTERNAL_ERROR`, the message is always "An internal error occurred."
- `trace_id` is a UUID v7. The backend logs each error with its `trace_id`. Read `docs/development/logging.md`.
- Paths, credentials and backtraces never go to the frontend.
- The frontend converts an unknown error or an invalid response into `INTERNAL_ERROR`.

## Error codes

`PROJECT_NOT_FOUND`, `DATASET_NOT_FOUND`, `INVALID_FILE_FORMAT`, `FILE_ACCESS_DENIED`, `IMPORT_FAILED`, `SCHEMA_INVALID`, `STORAGE_ERROR`, `JOB_NOT_FOUND`, `JOB_CANCELLED`, `VALIDATION_FAILED`, `INTERNAL_ERROR`.

`VALIDATION_FAILED` means that the user input is not valid. The message tells the user what to correct.
