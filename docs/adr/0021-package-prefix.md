# ADR-021: Package prefix `datara`

Status: Accepted (2026-12-17)

## Context

The specification uses the prefix `data-` (for example `data-domain`) and the folder `data-platform`. The product name is Datara.

## Decision

- Rust crates use the prefix `datara-` (for example `datara-domain`).
- npm packages use the scope `@datara/` (for example `@datara/desktop`).
- The app identifier is `com.datara.app`.

## Consequences

Names in the specification that start with `data-` map to `datara-`.
