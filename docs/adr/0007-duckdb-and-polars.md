# ADR-007: DuckDB and Polars (includes ADR-006)

Status: Accepted (2026-12-17)

## Context

We need DataFrame operations and analytic SQL queries.

## Decision

- Use Polars for transformations (ADR-006). Prefer the lazy API for pipelines.
- Use DuckDB for analytic SQL.

## Reasons

The two engines have complementary responsibilities.

## Consequences

- Exchange results through Parquet files and Arrow when possible (ADR-009, ADR-010).
- Do not make unnecessary conversions between DataFrames.
- Business logic does not depend on Polars or DuckDB. Only `datara-infrastructure` uses them.

## Update (2026-12-18): DuckDB moves to Stage 5

Stage 2 (Data Engine) uses only Polars.

- Polars does the Stage 2 operations: recipes, group-by, joins and unions.
- The main use of DuckDB is user SQL. User SQL starts in Stage 5.
- The `duckdb` crate builds DuckDB from C++ source. This adds about 10 to 15 minutes to each CI build and several GB to `target`.

Add DuckDB in Stage 5, behind a port in `datara-infrastructure`.
