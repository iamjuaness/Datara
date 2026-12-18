# datara-storage

## Responsibility

Persistence and repositories for metadata (SQLite) and datasets (Parquet).

## Allowed dependencies

- `datara-domain`, `datara-shared`.

## Forbidden dependencies

- `datara-application`, `datara-infrastructure`.
- Tauri.

## Public contracts

None yet. Repositories come in Stage 1 (S1.1).

## Tests

Run `cargo test -p datara-storage`.

## Related decisions

- `docs/architecture/dependency-rules.md`
