# Datara

Discover what data holds.

Datara is a local-first desktop app for data analysis. Stack: Tauri 2, Rust, React, TypeScript.

Status: Stage 0 (Foundation) is complete. Next: Stage 1 (Workspace and Data). Read `docs/specifications/functional-technical-spec.md`.

## Development

Read `docs/development/setup.md`. Read `docs/architecture/overview.md` for the repo structure. Read `docs/adr/` for the architecture decisions.

## Branches

- `master`: stable code only. Receives PRs from `develop`.
- `develop`: default branch. Receives PRs from `feat/*`, `fix/*`, `chore/*`, `docs/*`.

Do not push directly to `develop` or `master`.

## Releases

We create a release only when a group of commits adds real value for users. Read `docs/development/release-policy.md`.
