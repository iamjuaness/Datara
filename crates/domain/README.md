# datara-domain

## Responsibility

Entities, value objects, rules and ports (traits) of the domain.

## Allowed dependencies

- `datara-shared`, `serde`, `thiserror`, `jiff`.

## Forbidden dependencies

- `datara-application`, `datara-infrastructure`, `datara-storage`, `datara-core`.
- Data engines (Polars, DuckDB), SQLite and Tauri.

## Public contracts

- `error::ErrorCode`: stable error codes. The frontend uses them.
- `error::DomainError`: an error with a code, a user-safe message and an optional detail for the log.
- `project::Project`: the project entity.
- `project::ProjectName`, `project::ProjectDescription`: validated values. Invalid input gives `VALIDATION_FAILED`.
- `project::ProjectRepository`: the persistence port for projects.

Example:

```rust
use jiff::Timestamp;
use datara_domain::project::{Project, ProjectName};

let name = ProjectName::parse("Sales 2026")?;
let project = Project::new(name, None, Timestamp::now());
```

## Tests

Run `cargo test -p datara-domain`.

## Related decisions

- `docs/architecture/dependency-rules.md`
