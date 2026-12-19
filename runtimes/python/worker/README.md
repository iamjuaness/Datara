# Datara Python Worker

The worker runs the statistics tests of Datara (spec 7 and 11.14).

## Protocol

1. The app starts `python -I worker.py` for one request.
2. The app writes one NDJSON request to stdin.
3. The worker writes one NDJSON response to stdout. Logs go to stderr.

The request has `protocol_version`, `request_id`, `operation`, `input.dataset_path` and `parameters`.
The response has `status` `completed` with a `result`, or `failed` with an `error`.

## Environment

The app runs `uv sync --frozen` with `UV_PROJECT_ENVIRONMENT` in the app data folder.
The worker folder in the install folder does not change.

## Tests

Run the tests from this folder:

```sh
uv run --frozen pytest
```
