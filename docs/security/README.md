# Security

This page tells what Datara protects, how it does it, and what it does not do.

## Data that leaves the computer

| Feature | Data | Destination |
| --- | --- | --- |
| AI Analyst | The question, the column names and types, the row count and the profile statistics. The statistics can include frequent values and the smallest and largest values. Never the rows. | The provider that the user selects, only when the user asks a question: OpenRouter, the Anthropic API, or Ollama on the same computer |
| AI plan of an analysis | The question, the column names and types, the row counts, the profile statistics, the quality issues, the measures and the relationships of all tables. The frequent values are only values that occur two or more times. Never the rows. | The provider that the user selects, only when the user selects **Make a plan** |
| AI conclusions | The question, and the groups and the values of the charts of the plan. Never the rows. | The same provider, only when the user creates the dashboard with **Write the conclusions too** |
| AI Analyst, list of models | No user data | OpenRouter, only when the user selects it and has a key |
| First run of the Python Worker | No user data. It downloads Python, if the computer does not have it, and the locked packages. | GitHub and PyPI |

No other feature uses the network. Datara has no telemetry and no auto-update.

## Controls

| Risk | Control | Proof |
| --- | --- | --- |
| The web page runs strange code | The CSP permits only the scripts of the app. The window has only the core, open and save permissions. | `tauri.conf.json`, `capabilities/default.json` |
| The web page writes any file | Each export command checks the full path and the extension. The chart and report commands also check the content. | IPC tests in `commands/visuals.rs` and `commands/imports.rs` |
| An API key leaks | Each key stays in the credential store of the operating system. No command returns it. | `the_ai_analyst_gets_a_summary_without_rows` |
| A plugin attacks the computer | WebAssembly with no imports, a memory limit and a fuel limit (ADR-014). | `a_plugin_cannot_use_the_computer_or_run_without_end` |
| A plugin id leaves its folder | The id has only lowercase letters, digits and hyphens. | `a_manifest_with_unsafe_fields_is_refused` |
| An import changes a database | SQLite databases open read-only. A table name must be in the schema. | `reads_tables_and_views_with_their_types` |
| A report runs a script | The report escapes its text, keeps only PNG images and has a CSP. | `report.test.ts` |
| A dependency has a known fault | The CI runs `cargo deny check` and `pnpm audit`. | `.github/workflows/ci.yml` |

## Release files

Each release from v1.0.0-beta.1 has these files:

- The installer.
- `SHA256SUMS.txt`, the hashes of the other files.
- `sbom.spdx.json`, the list of dependencies (SBOM).
- `json-lines.wasm`, the example plugin.

To check a file, compare its hash with the line in `SHA256SUMS.txt`:

```powershell
Get-FileHash .\Datara_1.0.0_x64-setup.exe -Algorithm SHA256
```

## Known limits

- The installer has no code signature. Windows SmartScreen shows a warning. A certificate is necessary.
- The Python Worker is a separate process, not a sandbox. It runs only the code of Datara and the locked packages.
- The data folder has no encryption. Use the disk encryption of Windows.
- A cancel does not stop a conversion that runs. The fuel limit stops a plugin.

## Report a fault

Open a private security advisory in the GitHub repository. Do not open a public issue.
