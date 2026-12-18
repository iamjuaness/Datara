# ADR-003: Modular monolith

Status: Accepted (2026-12-17)

## Context

At first, the app runs on one computer.

## Alternatives

- Microservices.
- Modular monolith.
- Serverless.

## Decision

Use a modular monolith: one Rust process with separate crates. Use hexagonal architecture (ports and adapters) inside it (ADR-004).

## Reasons

Fewer operations to manage and a simpler installation.

## Consequences

- Dependency rules and architecture reviews must protect the module boundaries. Read `docs/architecture/dependency-rules.md`.
- Helper processes are permitted only for runtimes that need them (ADR-011).
