# ADR-015: IPC with typed contracts

Status: Accepted (2026-12-17)

## Context

The React frontend calls the Rust backend through Tauri commands. Untyped messages cause errors that appear only at run time.

## Decision

- Each command has a Rust type and a Zod schema. The frontend calls commands only through `invokeCommand`.
- Each failed command returns `{ code, message, trace_id }`. `code` is a stable `ErrorCode`.
- `INTERNAL_ERROR` always sends a generic message. Internal details go only to the log.

## Consequences

- Keep the Rust types and the Zod schemas in sync. Read `docs/contracts/ipc.md`.
- Do not rename an error code.
- Move the schemas to `packages/contracts` when a second consumer needs them.
