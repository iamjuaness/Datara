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
