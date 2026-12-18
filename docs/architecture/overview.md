# Architecture overview

Datara is a modular monolith. It uses hexagonal architecture (ports and adapters).
One Rust process controls the app. Helper processes run only for runtimes that need them, for example the Python worker.

## Monorepo

The repo uses a Cargo workspace and a pnpm workspace.

| Folder | Content |
| --- | --- |
| `apps/desktop` | Tauri 2 app: React frontend and `src-tauri` backend. |
| `crates/` | Rust crates: `domain`, `application`, `core`, `infrastructure`, `storage`, `shared`. |
| `packages/` | Frontend packages: `contracts`, `ui`, `charts`, `api-client`, `config`. |
| `runtimes/python` | Python worker. Added in Stage 5. |
| `plugins/` | Connectors, AI providers, exporters, analytics. |
| `docs/` | Architecture, ADR, specifications, contracts, development, security. |
| `tests/` | Integration, fixtures, performance, end-to-end. |

We add each folder in the sprint that uses it. We do not add empty modules.

## Names

The specification uses the prefix `data-` (for example `data-domain`).
We use the prefix `datara-` (for example `datara-domain`, `@datara/ui`).

## Related documents

- `docs/architecture/dependency-rules.md`
- `docs/specifications/functional-technical-spec.md`
