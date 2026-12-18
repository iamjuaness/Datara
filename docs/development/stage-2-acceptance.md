# Stage 2 acceptance

This page maps each acceptance criterion of Stage 2 (spec 11.11) to its proof.
Run `cargo test --workspace` and `pnpm --filter @datara/desktop test` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | Preview a recipe and keep the stored file. | `preview_applies_a_recipe_and_keeps_the_stored_file`. The Recipe card and the Data card (`datasets.test.tsx`). |
| 2 | Apply a recipe as a job and make a new version. | `a_recipe_makes_a_new_current_version_with_its_lineage`. `write_version_applies_the_recipe_and_keeps_the_source`. |
| 3 | List and open each version of a dataset. | `dataset_versions`. The Versions card (`datasets.test.tsx`). |
| 4 | Show the recipe and the parent version of each version. | `add_version_makes_it_current_and_keeps_the_lineage`. The Versions card shows "Made from version N with K steps". |
| 5 | Group rows by columns with count, sum, mean, min and max. | The `aggregate` step. `aggregate_groups_in_first_row_order`, `aggregate_checks_types_and_names` and the IPC summary in `preview_applies_a_recipe_and_keeps_the_stored_file`. |
| 6 | Join two datasets by key columns (inner, left). | The `join` step. `join_adds_the_columns_of_the_other_dataset`. `join_and_union_read_other_datasets_and_pin_their_version`. |
| 7 | Add the rows of datasets with compatible columns. | The `union` step. `union_adds_rows_with_the_same_columns`. |
| 8 | Export a version as CSV, Parquet and XLSX. | `dataset_export`. `exports_each_format_with_the_same_rows`. `export_writes_a_version_in_each_format`. |
| 9 | Keep the preview below 1 s with 1 000 000 rows in a release build, without search. | `large_csv_imports_and_pages` checks a 4-step recipe and an aggregate. See "Performance". |
| 10 | Integration tests for each operation. | The tests in `apps/desktop/src-tauri/src/commands/imports.rs` run each command through IPC with the fixtures in `tests/fixtures/`. |

## Performance

The performance check makes `sales_large.csv` (1 000 000 rows) at run time.
To run it, use this command: `cargo test -p datara-desktop --release large_csv -- --ignored --nocapture`.

Results on the development PC, release build:

| Operation | Time |
| --------- | ---- |
| Import of 1 000 000 rows | 0.65 s |
| Last page | 13 ms |
| Recipe preview: filter, cast, sort and select | 146 ms |
| Aggregate preview: 997 groups | 91 ms |
| Apply a filter as a new version | 66 ms |
| Export of 100 000 rows to CSV | 34 ms |

## Known limits

The code marks each limit with a `shortcut:` comment.

- A new version is in memory before the write.
- CSV and XLSX exports load the version in memory.
- The join form makes one key pair. The `join` step accepts more.
- The project delete warning does not show the versions that a join or a union read.
- A text search scans the file. It takes seconds on millions of rows.
