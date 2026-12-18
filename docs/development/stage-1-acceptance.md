# Stage 1 acceptance

This page maps each acceptance criterion of Stage 1 (spec 11.10) to its proof.
Run `cargo test --workspace` and `pnpm --filter @datara/desktop test` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | Create projects and keep them in SQLite. | `crates/storage/src/sqlite/project_repository.rs` tests. `end_to_end_workbook_import_survives_a_restart`. |
| 2 | List, get and edit projects. | `crates/application/src/projects` tests. `projects.test.tsx`. |
| 3 | Delete projects with their dependencies. | The project delete dialog shows the dependent datasets (PR-009). `project_delete_removes_its_datasets`. `datasets.test.tsx`. |
| 4 | Create the folder structure of each project. | `crates/storage/src/local.rs` tests. `ProjectService` creates `projects/<id>/`. |
| 5 | Import valid CSV files. | `csv_fixtures_import_with_their_options` with `sales_small.csv`, `sales_utf8.csv`, `sales_semicolon.csv` and `sales_missing_values.csv`. |
| 6 | Import XLSX files with more than one sheet. | `end_to_end_workbook_import_survives_a_restart` with `sales_multi_sheet.xlsx`. |
| 7 | Select an Excel sheet. | `import_list_sheets`. The Sheet selector in the import dialog. `datasets.test.tsx`. |
| 8 | Show a preview before the import. | `import_preview`. The preview table in the import dialog. |
| 9 | Detect and normalize column types. | Polars infers CSV types. Excel columns get Boolean, Int64, Float64, Date, Datetime or String (`excel_fixtures_type_dates_and_reject_empty_sheets`). Ambiguous date text stays text. |
| 10 | Save processed datasets as Parquet. | `projects/<id>/datasets/<datasetId>/v1.parquet`. The end-to-end test checks the file. |
| 11 | Calculate SHA-256 of source and result files. | `data_sources.content_hash` and `dataset_versions.content_hash` (`sha256:<hex>`). `LocalStorageProvider::calculate_hash` tests. |
| 12 | Register sources, datasets and versions. | `SqliteDatasetRepository::register`, one transaction. The schema goes to `dataset_columns`. |
| 13 | Get datasets after a restart of the app. | `end_to_end_workbook_import_survives_a_restart` opens the database file again. |
| 14 | Show rows with paging. | `dataset_preview` and the Data card. `PolarsDatasetReader` tests. |
| 15 | Run imports as jobs. | `import_dataset` returns a job. `JobManager` tests. |
| 16 | Show import progress and errors. | The Jobs card. `job:*` events. A failed job keeps its `error_code` and `message`. |
| 17 | Cancel jobs when it is technically possible. | `job_cancel`. A pending job stops at once. A running import stops after its current step. |
| 18 | Recover the job state after a restart. | `JobManager::recover` marks unfinished jobs as failed at start. |
| 19 | Keep the original files unchanged. | The end-to-end test compares the workbook bytes before and after the import. A dataset delete keeps the source file. |
| 20 | Complete integration tests of import and storage. | The fixtures in `tests/fixtures/` and the tests in `apps/desktop/src-tauri/src/commands/imports.rs`. |

## Fixtures

The files in `tests/fixtures/` follow spec 12.3.

- To change an Excel fixture, edit `tests/fixtures/generate_workbooks.py`.
- Then run `python tests/fixtures/generate_workbooks.py`. The script needs `openpyxl`.
- The performance check makes `sales_large.csv` at run time.
- To run the performance check, use this command: `cargo test -p datara-desktop -- --ignored --nocapture`.

## Known limits

The code marks each limit with a `shortcut:` comment.

- The CSV reader reads the whole file into memory.
- A cancel cannot stop a Parquet conversion halfway.
- An app close during a conversion can leave a partial dataset folder.
- A text search scans the file. It takes seconds on millions of rows.
- The job list shows the newest 50 jobs.
