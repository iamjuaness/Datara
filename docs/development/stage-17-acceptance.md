# Stage 17 acceptance

This page maps each acceptance criterion of Stage 17 (`docs/specifications/professional-evolution.md`, section 7) to its proof.
Run `cargo test --workspace`, `pnpm --filter @datara/desktop test` and `uv run pytest` in `runtimes/python/worker` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | A variable stays between two cells. A restart deletes it. | `a_project_keeps_its_variables_until_its_process_stops` in `crates/infrastructure/src/python/notebook.rs` and the manual test. |
| 2 | `table()` reads the current version, also after a change in the Data view. | `a_notebook_reads_the_tables_and_makes_a_new_one` in `commands/imports.rs` and the manual test. |
| 3 | A stop ends an endless loop, and the variables stay. | The test of criterion 1, `test_notebook.py` and the manual test. |
| 4 | A process that ends gives a clear message, and the next cell works. | The test of criterion 1 and the manual test. |
| 5 | A saved DataFrame is a table of the project. A second save changes the same table. | The test of criterion 2, `notebook.test.tsx` and the manual test. |
| 6 | Jupyter opens an exported notebook and gives the same results. | `files.test.ts` and the manual test with `nbconvert --execute`. |
| 7 | A package of the user does not change the packages of Datara. | `test_a_long_output_has_a_limit_and_a_package_of_the_user_comes_last` and the manual test. |

## Manual test

The test used the application in development mode on Windows 11. The project had two tables: 400 clients and 3,040 orders.

| Action | Result |
| ------ | ------ |
| Run the first cell. | Python started in 7 seconds. The next cells needed less than 0.3 seconds, plus the time of the code. |
| Draw a chart with matplotlib, and save its data as a table. | The chart showed below the cell. The table was in the project 0.5 seconds after the end of the code. |
| Read the new table in a SQL cell. | The three products with the most sales, equal to the chart. |
| Stop `while True: pass`. | The cell stopped in 0.3 seconds. The variables stayed. |
| End the process with `os._exit(3)`. | Datara told that the variables are lost. The next cell started a new process in 2 seconds. |
| Keep 5 rows of the clients in the Data view. | `len(table("clientes"))` changed from 400 to 5. |
| Install `humanize`. | 1.7 seconds. The versions of pandas and numpy did not change. A package that does not exist gave the reason. |
| Export to `.ipynb`, and run the file in Jupyter with the exported tables. | The four code cells gave the same numbers. |

## Problems that this stage corrected

| Problem | Correction |
| ------- | ---------- |
| The delete of a project failed while Python was in its folder. | Datara waits for the real end of the process. |
| A clear message about the end of Python became "An internal error occurred." | The error has the code `WORKER_UNAVAILABLE`. |
| A run that ended in another view did not save its output. | The runner stays outside the hidden view. |

## Limits

- The commands of IPython (`%` and `!`) become comments. The interactive controls do not work.
- The editor suggests tables, columns, variables and the names of Python. It does not suggest the methods of an object.
- A SQL cell reads tables, not variables. Save a variable as a table to use it in SQL.
- If the user leaves the project while a cell runs, its output is lost. Its variables stay.
- The outputs of all the notebooks of a project have a limit of 20 MB on the disk.
