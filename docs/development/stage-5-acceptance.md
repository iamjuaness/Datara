# Stage 5 acceptance

This page maps each acceptance criterion of Stage 5 (spec 11.14) to its proof.
Run `cargo test --workspace`, `pnpm --filter @datara/desktop test` and `uv run --frozen pytest` in `runtimes/python/worker` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | Apply a SQL step with GROUP BY and save the result as a new version. | `sql_reads_the_rows_as_data_and_cannot_read_files` runs a GROUP BY. A SQL step is a recipe step, so "Apply as new version" saves it like the other steps. `datasets.test.tsx` adds a SQL step. |
| 2 | Refuse a SQL query that reads a file. | `sql_reads_the_rows_as_data_and_cannot_read_files` refuses `read_csv`, `DROP` and `CREATE`. |
| 3 | Find `uv` and prepare the worker environment. | `the_worker_runs_a_test_on_a_parquet_file` runs `uv sync` into a new folder, then the worker. |
| 4 | Run each statistics test on a version and see the result. | `tests/test_worker.py` runs each test. `a_statistics_job_saves_an_analysis` runs a job through IPC. `datasets.test.tsx` shows a saved result. |
| 5 | Cancel a running test. The worker process stops. | `StatisticsService::run` waits for the engine or for the cancel. A cancel drops the engine future, and `kill_on_drop` stops the process. The time limit uses the same path. |
| 6 | Without `uv`, the app shows a clear message and does not fail. | `statistics_status` returns `available: false` and an install message. The Statistics card shows the message. The other cards work. |
| 7 | Integration tests for each operation. | The IPC tests in `apps/desktop/src-tauri/src/commands/imports.rs`, the SQLite test of `analysis_repository.rs` and the pytest suite. |

## Performance

The performance check makes `sales_large.csv` (1 000 000 rows) at run time.
To run it, use this command: `cargo test -p datara-desktop --release large_csv -- --ignored --nocapture`.

Results on the development PC, release build:

| Operation | Time |
| --------- | ---- |
| SQL step preview: GROUP BY of 1 000 000 rows in 997 groups | 131 ms |
| Regression of 1 000 000 rows in the Python Worker, with the first `uv sync` | 31.8 s |

The regression time includes the first install of the Python packages. The SQL step meets the 1 s target of the other previews.

## Known limits

- The app needs `uv` on the computer. `uv` downloads Python and the packages at the first test (about 80 MB).
- A SQL step reads only the table `data`. Use a join or union step to read another dataset first.
- The time limit of a test is 5 minutes. The time limit of the first environment sync is 15 minutes.
- A cancel stops `uv` or the worker process. A child process of `uv` can continue until its download ends.
