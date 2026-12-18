# datara-application

## Responsibility

Use cases and orchestration. A use case calls domain ports. It does not know their implementations.

## Allowed dependencies

- `datara-domain`, `datara-shared`.

## Forbidden dependencies

- `datara-infrastructure`, `datara-storage`.
- Data engines, SQLite and Tauri.

## Public contracts

None yet. Project use cases come in Stage 1 (S1.2).

## Tests

Run `cargo test -p datara-application`.

## Related decisions

- `docs/architecture/dependency-rules.md`
