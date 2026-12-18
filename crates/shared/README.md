# datara-shared

## Responsibility

Technical types that all crates share. No business logic.

## Allowed dependencies

- `serde`, `uuid`.

## Forbidden dependencies

- Other `datara-*` crates.
- Data engines, storage and Tauri.

## Public contracts

- `ids`: typed identifiers (`ProjectId`, `DatasetId`, `DatasetVersionId`, `JobId`, `ProviderId`, `SourceId`, `TraceId`). Each wraps a UUID v7.
- `redact::redact_home`: replaces the user's home folder in a text with `~` before logging.

Example:

```rust
use datara_shared::ids::ProjectId;

let id = ProjectId::new();
println!("{id}");
```

## Tests

Run `cargo test -p datara-shared`.

## Related decisions

- `docs/architecture/dependency-rules.md`
