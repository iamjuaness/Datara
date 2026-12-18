# ADR-011: Independent Python worker

Status: Accepted (2026-12-17)

## Context

Python has a large scientific ecosystem. We do not want Python to control the life cycle of the app.

## Alternatives

- PyO3 embedded in the Rust process.
- An independent worker process.
- No Python.

## Decision

Use an independent worker process. Add it in Stage 5.

## Reasons

- Faults stay isolated.
- Dependencies stay separate.
- The app can restart the worker.
- Environments are easier to manage.
- Better control of resource use.

## Consequences

- We need a versioned communication protocol.
- A separate process is not a security sandbox by itself. On Windows, examine Job Objects.
