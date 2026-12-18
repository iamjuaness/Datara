# ADR-020: Do not send complete datasets through JSON

Status: Accepted (2026-12-17)

## Context

IPC JSON is slow for large data. The frontend must not become a bottleneck.

## Decision

| Data | Transport |
| --- | --- |
| Metadata and configuration | JSON IPC |
| Preview | Paged JSON IPC |
| Progress | Tauri events |
| Complete dataset | Parquet file |
| Exchange between engines | Arrow IPC |
| Python | Separate process and file references |

## Consequences

Each preview command must have pagination.
