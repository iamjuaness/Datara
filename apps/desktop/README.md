# @datara/desktop

The Datara desktop app: a React frontend (`src/`) and a Tauri 2 backend (`src-tauri/`).
`src-tauri` is the composition root. It connects the adapters to the use cases.

## Commands

Run these commands in this folder:

| Command | Result |
| --- | --- |
| `pnpm tauri dev` | Starts the app in development mode. |
| `pnpm tauri build` | Builds the NSIS installer. |
| `pnpm typecheck` | Checks the TypeScript types. |
| `pnpm lint` | Runs ESLint. |
| `pnpm test` | Runs the Vitest tests. |

## Security

- Add a permission to `src-tauri/capabilities/` only when a feature uses it.
- Do not give JavaScript access to the filesystem.
- Keep the content security policy in `tauri.conf.json` strict.
