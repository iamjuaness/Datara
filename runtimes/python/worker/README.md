# Datara Python Worker

The worker runs the statistics tests and the models of Datara (spec 7, 11.14, 11.15 and 11.22).

## Protocol

1. The app starts `python -I worker.py`.
2. The app writes one NDJSON request to stdin, in UTF-8.
3. The worker writes one NDJSON response to stdout. Logs go to stderr.
4. The process waits for the next request, because the import of the packages takes some seconds.

The process stops after 10 minutes without a request, or when the app closes stdin.
A process works on one request at a time. The app starts a second process for a request at the same time.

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
