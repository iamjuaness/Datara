# Architecture decision records

Each ADR records one decision. To change a decision, add a new ADR that replaces it. Do not delete an ADR.

The specification (`docs/specifications/functional-technical-spec.md`, section 9) sets the baseline. An ADR without a file has its decision in that section only.

| ADR | Decision | Status |
| --- | --- | --- |
| [ADR-001](0001-tauri-2.md) | Tauri 2 as the desktop runtime | Accepted |
| ADR-002 | React and TypeScript for the frontend | Accepted |
| [ADR-003](0003-modular-monolith.md) | Modular monolith | Accepted |
| ADR-004 | Hexagonal architecture | Accepted |
| ADR-005 | Rust as the core | Accepted |
| ADR-006 | Polars as the DataFrame engine (see ADR-007) | Accepted |
| [ADR-007](0007-duckdb-and-polars.md) | DuckDB as the SQL engine, with Polars | Accepted |
| ADR-008 | SQLite as the metadata store | Accepted |
| ADR-009 | Parquet for analytic storage | Accepted |
| ADR-010 | Arrow for columnar exchange | Accepted |
| [ADR-011](0011-python-worker.md) | Independent Python worker | Accepted |
| ADR-012 | Jobs for long tasks | Accepted |
| ADR-013 | Provider registry | Accepted |
| [ADR-014](0014-wasm-plugins.md) | Safe and extensible plugins | Accepted |
| [ADR-015](0015-typed-ipc-contracts.md) | IPC with typed contracts | Accepted |
| ADR-016 | Local-first and offline operation | Accepted |
| ADR-017 | Dataset versions | Accepted |
| [ADR-018](0018-commercial-distribution.md) | Personal and commercial distribution | Accepted |
| ADR-019 | No microservices at first | Accepted |
| [ADR-020](0020-no-datasets-over-json.md) | No complete datasets through JSON | Accepted |
| [ADR-021](0021-package-prefix.md) | Package prefix `datara` | Accepted |
| [ADR-022](0022-databases-in-the-python-worker.md) | Network databases in the Python worker | Accepted |
| [ADR-023](0023-notebook-process.md) | A small process of our own for the notebooks | Accepted |

## Template

```markdown
# ADR-NNN: Title

Status: Proposed | Accepted | Replaced by ADR-NNN (YYYY-MM-DD)

## Context
## Alternatives
## Decision
## Reasons
## Consequences
```
