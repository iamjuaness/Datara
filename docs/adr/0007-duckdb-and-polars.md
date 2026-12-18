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
