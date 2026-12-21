# Stage 10 acceptance

This page maps each acceptance criterion of Stage 10 (spec 11.19) to its proof.
Run `cargo test --workspace` and `pnpm --filter @datara/desktop test` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | Import a Parquet file and a table of a SQLite database. | `parquet_files_are_read_and_checked` and `reads_tables_and_views_with_their_types`. `datasets.test.tsx` selects a table in the dialog. |
| 2 | Install a plugin, import a file with it and remove it. | `a_plugin_adds_a_file_type` in `commands/imports.rs` and `plugins.test.tsx`. |
| 3 | Refuse a plugin with imports, with no end, or with a type of Datara. | `a_plugin_cannot_use_the_computer_or_run_without_end`. |
| 4 | Build the example plugin and run it in the plugin host. | The plugin step of the CI runs `the_json_lines_plugin_reads_a_file`. |
| 5 | Publish the hashes and the SBOM with each release. | The `extras` job of `.github/workflows/release.yml`. |

## Performance

| Check | Result |
| --- | --- |
| JSON Lines plugin, 100 000 rows (3 MB), release build of Wasmi | 2.3 s |

## Before the stable release

- Install the beta and import a real file of each type.
- Ask the AI Analyst one real question. No automated test calls the Anthropic API.
- Select the product license (spec 14).
- Get a certificate for the installer, or accept the SmartScreen warning.
