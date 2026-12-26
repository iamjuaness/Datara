# Stage 15 acceptance

This page maps each acceptance criterion of Stage 15 (`docs/specifications/professional-evolution.md`, section 5) to its proof.
Run `cargo test --workspace`, `pnpm --filter @datara/desktop test` and `uv run --frozen pytest` in `runtimes/python/worker` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | A refresh of all the tables gives the same result with any order of creation. | `a_flow_refreshes_the_tables_in_order` in `commands/imports.rs`: a table reads a newer one. The tests of `crates/domain/src/flow.rs`. |
| 2 | A server that answers the second attempt completes the refresh, and the record shows two attempts. | `a_server_that_does_not_answer_is_tried_again_and_a_schedule_runs` and the manual test. |
| 3 | An incorrect password has one attempt. | The same test, and `test_databases.py` for the code of each error. |
| 4 | A table that fails does not stop the tables that do not depend on it. | `a_flow_refreshes_the_tables_in_order` and the manual test. |
| 5 | The record shows a new column, a removed column and a type that changed. | The tests of `crates/domain/src/flow.rs` and `flow.test.tsx`. |
| 6 | A scheduled refresh runs at its time. If Datara was closed, it runs one time at the start. | `a_server_that_does_not_answer_is_tried_again_and_a_schedule_runs` changes the clock. The manual test used the real clock. |
| 7 | A refresh without changes makes no version. Datara never deletes a version of the user. | `a_refresh_reads_the_source_again_and_applies_the_recipe`, and the test of `flow_repository.rs`. |

## Manual test

The test used the application in development mode on Windows 11, with a local PostgreSQL server. The project had three tables:

- `zonas` came from a CSV file.
- `pedidos` came from the server, and a step joined `zonas`.
- `ventas por zona` came from `pedidos` with a SQL query.

| Action | Result |
| ------ | ------ |
| Change 5 orders, add 10 orders, and add a row and a column to the file. Select **Refresh all**. | 2.7 seconds. The four totals were equal to the totals of the server. The app told that the file had a new column. |
| Stop the server and select **Refresh all**. | `zonas` had no new data. `pedidos` failed after 3 attempts and 31 seconds. `ventas por zona` was not refreshed. All the tables kept their data. |
| Start the server again during a refresh. | The second attempt worked. The refresh needed 11.5 seconds and no action of the user. |
| Schedule a refresh for the next minute. | It started 30 seconds or less after its time, and it read the 3 new orders. |

## Problems that this stage corrected

| Problem | Correction |
| ------- | ---------- |
| **Refresh** started one job for each table, two at a time and without an order. A table that comes from another table could use its old data. | One job refreshes the tables in the order of their dependencies. |
| A refresh without new data made a version each time. | Datara compares the data first. |
| During the wait for a server, the app told nothing. | The **Flow** view shows the table and the time of the next attempt. |
| A scheduled project that could not start stopped the other projects of the same minute. | Each project starts on its own. |

## Limits

- Datara refreshes only while it is open. It checks the schedules each 30 seconds.
- A time that passed while the app was closed was tested with a changed clock only, not with a real restart.
- Datara compares the new data with the old data in full. The time for a very large table was not measured.
- There are no messages by email when a refresh fails.
