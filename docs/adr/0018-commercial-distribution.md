# ADR-018: Personal and commercial distribution

Status: Accepted (2026-12-17)

## Context

The product starts as a personal tool. It can become a commercial product.

## Decision

Design for commercial distribution from the start.

## Consequences

- Use only licenses that permit distribution. `deny.toml` contains the allowed licenses.
- Keep an inventory of dependencies (SBOM).
- Plan signed updates.
- Store credentials safely.
- Give plugins explicit permissions.
- Keep local functions separate from commercial services.
- Do not add GPL code or other incompatible licenses without a review of the effect.
