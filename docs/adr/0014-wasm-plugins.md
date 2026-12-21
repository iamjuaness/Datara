# ADR-014: Safe and extensible plugins

Status: Accepted (2026-12-21)

## Context

Other people must be able to add file types to Datara. Their code is not trusted.

## Alternatives

- Native libraries. They have full access to the computer.
- Python scripts in the worker. A separate process is not a sandbox (spec 7.3).
- WebAssembly with WASI, in Wasmtime. It has a JIT and a large set of dependencies.
- WebAssembly with no imports, in the Wasmi interpreter.

## Decision

Run each plugin as one WebAssembly module with no imports, in Wasmi. The plugin converts bytes to CSV text.

## Reasons

- A module with no imports has no way to open a file, use the network or start a program. No permission dialog is necessary.
- One file has the code and the manifest, so an installation is one copy.
- Fuel and a memory limit stop a plugin that does not end or uses too much memory.
- Wasmi is small and is written in Rust.

## Consequences

- An interpreter is slower than native code. Large files need another format.
- A plugin holds the complete file in memory.
- A plugin cannot connect to a server. A network connector needs a new interface and a new decision.
