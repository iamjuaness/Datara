# Dependency rules

These rules are mandatory.

1. `domain` does not depend on `infrastructure`.
2. `application` depends on `domain` and on contracts.
3. `infrastructure` implements contracts that `domain` or `application` defines.
4. The frontend does not access data engines directly.
5. A module does not access the internal structures of other modules.
6. Long operations run as jobs.
7. Commercial providers are never mandatory dependencies of the core.
8. Each analytic result records its provenance.
9. Crates have no circular dependencies.

## Composition root

The desktop app (`apps/desktop/src-tauri`) connects the implementations to the use cases.
`domain` does not know Tauri.

## Example

The import module does not know the internal implementation of Polars.
It requests the import through a contract. The infrastructure selects the adapter.

## Crate graph

| Crate | Allowed internal dependencies |
| --- | --- |
| `datara-shared` | No internal crate |
| `datara-domain` | `datara-shared` |
| `datara-core` | `datara-shared` |
| `datara-application` | `datara-domain`, `datara-shared` |
| `datara-storage` | `datara-domain`, `datara-shared` |
| `datara-infrastructure` | `datara-application`, `datara-domain`, `datara-shared` |

Add a dependency to `Cargo.toml` only when the code uses it. Cargo warns about unused dependencies.
Cargo rejects circular dependencies. Do a review of each new internal dependency against this table.

## Lints

- `unsafe_code` is forbidden in all crates.
- `clippy::unwrap_used` and `clippy::expect_used` are warnings. The CI makes them errors. Tests can use them.
