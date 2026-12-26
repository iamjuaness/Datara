# ADR-022: Read network databases in the Python worker

Status: Accepted (2026-12-25)

## Context

An analyst reads PostgreSQL, MySQL, SQL Server and Oracle databases. Datara needs one way to read all of them, and the result must be a Parquet file.

## Alternatives

- `sqlx` in Rust. It reads PostgreSQL and MySQL. It does not read SQL Server or Oracle.
- One Rust driver for each database. Each driver has its own types, so Datara needs four type conversions.
- ODBC. The user must install a driver for each database.
- Python drivers in the worker.

## Decision

Use Python drivers in the worker: `psycopg`, `PyMySQL`, `mssql-python` and `oracledb`. The worker writes a Parquet file. Rust then reads that file like all other sources.

## Reasons

- The four drivers have the same interface (DB-API 2.0), so one function reads all databases.
- `uv` installs the drivers. The user installs nothing.
- The CI tests the worker on Linux with real servers.
- The worker already has a process limit, a cancel and a protocol.

## Consequences

- The first use downloads the Python environment.
- The worker now uses the network, but only for a connection that the user made.
- The password goes to the worker through `stdin`. It is not in the arguments, in the log or in a response.
- The Python drivers are slower than a Rust driver. They read approximately 100,000 rows each second. The network is usually the limit, and an incremental refresh reads only the new rows.
