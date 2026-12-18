# datara-infrastructure

## Responsibility

Adapters that implement domain and application ports with concrete engines and formats (Polars, DuckDB, CSV, Excel, filesystem).

## Allowed dependencies

- `datara-domain`, `datara-application`, `datara-shared`.

## Forbidden dependencies

- `datara-storage` internals.
- Tauri.

## Public contracts

None yet. The first adapters come in Stage 1 (S1.3, S1.4).

## Tests

Run `cargo test -p datara-infrastructure`.

## Related decisions

- `docs/architecture/dependency-rules.md`
