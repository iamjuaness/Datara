# Datara

Discover what data holds.

Datara is a local-first desktop app for data analysis. Stack: Tauri 2, Rust, React, TypeScript.

Status: beta of version 1.0. All stages of `docs/specifications/functional-technical-spec.md` are complete.

## Functions

- Import CSV, TSV, Excel, Parquet and SQLite files. Plugins add more file types.
- Clean and transform data with a recipe. Each result is a new version.
- Profile the data, make charts and dashboards, and export an HTML report.
- Run statistics tests, forecasts, models and opportunity discovery.
- Ask the AI Analyst. Use a free OpenRouter model, a local Ollama model, or your own Anthropic API key. The AI Analyst is optional.

The installer includes `uv`, which prepares Python for the statistics and the models. The first test downloads Python and its packages one time. No part of Datara needs a paid service. All data stays on your computer. Read `docs/security/README.md` for the one exception, the AI Analyst.

## Development

Read `docs/development/setup.md`. Read `docs/architecture/overview.md` for the repo structure. Read `docs/adr/` for the architecture decisions.

## Branches

- `master`: stable code only. Receives PRs from `develop`.
- `develop`: default branch. Receives PRs from `feat/*`, `fix/*`, `chore/*`, `docs/*`.

Do not push directly to `develop` or `master`.

## Releases

We create a release only when a group of commits adds real value for users. Read `docs/development/release-policy.md`.
