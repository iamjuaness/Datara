# datara-core

## Responsibility

Capability registry, events and execution primitives. Business rules do not go here.

## Allowed dependencies

- `datara-shared`.

## Forbidden dependencies

- `datara-domain` business rules, `datara-infrastructure`, `datara-storage`.
- Tauri.

## Public contracts

None yet. The job and event primitives come in Stage 1 (S1.7).

## Tests

Run `cargo test -p datara-core`.

## Related decisions

- `docs/architecture/dependency-rules.md`
