# Logging

The desktop app uses `tracing`. Do not use `println!` for logs.

## Where

- File: `%LOCALAPPDATA%\com.datara.app\logs\datara.YYYY-MM-DD.log`. One file each day. The app keeps 7 files.
- Debug builds also write to stderr.

## Format

The file uses JSON lines. Each line has `timestamp`, `level`, `target` (module), `fields` and the span data.

```json
{"timestamp":"2026-12-18T02:20:49Z","level":"INFO","fields":{"message":"Datara started","version":"0.1.0"},"target":"datara_desktop_lib"}
```

## Filter

The default level is `info`. Set `DATARA_LOG` to change it:

```powershell
$env:DATARA_LOG = "debug"
pnpm --filter @datara/desktop tauri dev
```

## Rules

- Each IPC error writes one log line with its `trace_id`. The frontend shows the same `trace_id`.
- Add `job_id` as a field in job spans (Stage 1).
- Remove personal data before you log a message. Use `datara_shared::redact::redact_home` for paths.
- Never log credentials, tokens or file contents.
