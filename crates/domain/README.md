# datara-domain

## Responsibility

Entities, value objects, rules and ports (traits) of the domain.

## Allowed dependencies

- `datara-shared`.

## Forbidden dependencies

- `datara-application`, `datara-infrastructure`, `datara-storage`, `datara-core`.
- Data engines (Polars, DuckDB), SQLite and Tauri.

## Public contracts

None yet. Entities and ports come in Stage 1 (S1.1).

## Tests

Run `cargo test -p datara-domain`.

## Related decisions

- `docs/architecture/dependency-rules.md`
