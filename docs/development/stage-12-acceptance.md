# Stage 12 acceptance

This page maps each acceptance criterion of Stage 12 (spec 11.21) to its proof.
Run `cargo test --workspace` and `pnpm --filter @datara/desktop test` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | Import a workbook with titles, notes, totals and two tables, and get the two correct tables. | The tests of `crates/infrastructure/src/layout.rs`. The manual test imported the two tables of one sheet. |
| 2 | Apply the recommended corrections and get the correct number of rows. | `guide.test.tsx`. In the manual test, the 311 rows of the file became the 300 correct rows. |
| 3 | Get recommended charts, a dashboard with a goal and findings, without AI. | `guide.test.tsx`. The manual test made the pages Overview, Goals, Details and Findings. |
| 4 | See the source, the rows after each step and the calculation of each chart. | `guide.test.tsx`. The manual test compared the rows of the steps with the rows of the table. |
| 5 | Get a plan from a local model that Datara checks, and create the dashboard after the approval. | `ai.test.tsx` and `the_schema_of_a_plan_is_strict`. The manual test used Ollama with `qwen3.5:4b`. |
| 6 | Leave out a conclusion with a number that is not in the results. | `ai.test.tsx`: the check of the numbers in a text, and the AI view. |

## Manual test

The test used the application in development mode on Windows 11. The file was an Excel report with a title, notes, monthly totals, different spellings and two tables in one sheet.

- Datara found the two tables and their relationship. It also found 71 rows without a match, because one table had `CALI` and the other had `Cali`.
- One button corrected the spelling. All 300 rows then had a match.
- The measure `DIVIDE(SUM([Venta total]), SUM('informe_ventas (2)'[Meta anual]))` gave 65.6%. This is 50,498,600 of 77,000,000.
- The view **Check** ran the steps again and got the 300 rows of the table.

## Problems that the manual test found

| Problem | Correction |
| ------- | ---------- |
| A measure of two tables added a goal one time for each sale. | The engine counts each row of the related table one time. |
| A conclusion had a number near a value of a different chart. | A rounded number must be in the chart that the conclusion cites. |
| The plan went away when the user opened another view. | The workspace keeps the work of the AI view. |

## Before the stable release

- Test a plan with a real key of OpenRouter and of Claude. The automated tests use a local server.
- Install the Windows package and repeat the manual test.
