# Stage 14 acceptance

This page maps each acceptance criterion of Stage 14 (`docs/specifications/professional-evolution.md`, section 4) to its proof.
Run `cargo test --workspace`, `pnpm --filter @datara/desktop test` and `uv run --frozen pytest` in `runtimes/python/worker` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | Import a table and a query of each of the four databases, with all the types. | `test_a_real_server` runs in CI on PostgreSQL 17, MySQL 8.4, SQL Server 2022 and Oracle 23. `a_query_of_a_server_is_imported_and_refreshed` in `commands/imports.rs`. |
| 2 | Refuse a query that changes data. | `test_databases.py`, and the end of `the_worker_runs_a_test_on_a_parquet_file` in `python/mod.rs`. |
| 3 | See a useful message for an incorrect password, a server that does not answer and a certificate that is not trusted. | `test_an_error_of_the_driver_has_no_password`, `test_a_real_server` and the manual test. |
| 4 | Refresh with new and changed rows, and get the result of a complete load. | `test_an_incremental_read_gives_the_rows_of_a_complete_read` and the manual test. |
| 5 | Apply the cleaning steps again after each refresh. | `a_query_of_a_server_is_imported_and_refreshed`. |
| 6 | Stop a refresh with a rule and keep the previous version. | `a_refresh_reads_the_source_again_and_applies_the_recipe` in `commands/imports.rs`, and `data.test.tsx`. |
| 7 | Delete a connection and its password. The tables stay. | `only_a_connection_that_works_is_saved`, `database.test.tsx` and the manual test. |

## Manual test

The test used the application in development mode on Windows 11, with a local PostgreSQL server. The table had 2,000 orders with accents, blanks, decimals and dates.

- An incorrect password gave the message of the server. The correct password needed 2.3 seconds.
- The import needed 2.6 seconds. The names, the accents and the types were correct.
- The server changed 5 rows and added 10. The refresh gave 2,010 rows and a sum of 997,248.80, as in the server. The two cleaning steps ran again.
- The server then got 3 rows without a client and with a negative value. Two rules stopped the refresh, and the table kept its 2,010 rows.
- The server deleted 1 row. **Refresh** did not see it. **Refresh all the rows** gave 2,009 rows.
- The delete of the connection removed the password from the Windows Credential Manager. The table stayed.
- The password was not in the database of Datara or in its log.

A separate test read 1,000,000 rows with 8 columns from the local server. The complete read needed 10.7 seconds, and the incremental read 1.9 seconds.

## Problems that the manual test found

| Problem | Correction |
| ------- | ---------- |
| An incremental refresh failed, because Datara saves texts in a format that some functions of the worker do not read. The automated tests used files of another program. | The worker converts the texts first. The tests now use files as Datara saves them. |
| A bad regular expression told that the file could not be read. | The message gives the reason. This also corrects the SQL view. |
| A refresh that failed only changed a small text at the bottom of the window. | The app shows a message with the reason. |
| The error of PostgreSQL repeated the attempts for each address of the server. | Datara shows only the first reason. |

## Limits

- An incremental refresh does not see the rows that the server deleted.
- A deleted connection cannot be used again by its tables. Import the table again.
- The certificate check has no automated test with a server. The tests check only its message.
- The Python drivers read approximately 100,000 rows each second.
- The connection does not support Microsoft Entra, Kerberos, Oracle wallets or SSH tunnels.
