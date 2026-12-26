# Stage 22 acceptance

This page maps each acceptance criterion of Stage 22 (`docs/specifications/professional-evolution.md`, section 12) to its proof.
Run `cargo test --workspace` and `pnpm --filter @datara/desktop test` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | A new CSV without AI gives hypotheses, their tests and a verdict for each one. | `research.test.tsx` ("the ideas of Datara") and the manual test. |
| 2 | A question that names a column changes the ideas. | `research.test.tsx` ("find the columns that a question names", "test the column that the table explains, or the one of the question") |
| 3 | An idea with a column that does not exist, or a query that does not work, stays out with its cause. | `research.test.tsx` ("tells why an idea does not work", "checks the ideas of a model") |
| 4 | A true hypothesis gives a relation, and a false hypothesis does not. | The manual test with data of a known truth. |
| 5 | The Python code goes to the notebook and does not run. | `research.test.tsx` ("opens the code of a model in the notebook and does not run it") |
| 6 | A conclusion with a number that is not in the results is not a verified conclusion. | `research.test.tsx`, `ai.test.tsx` |
| 7 | The values of a column with personal data do not leave the computer. | `the_ai_analyst_gets_a_summary_without_rows`, `research.test.tsx` ("gives a model the results without the columns with personal data") |
| 8 | The note of the report has all the hypotheses, their method and their limit. | `research.test.tsx` and the manual test. |

## Manual test

The test used the application in development mode on Windows 11. The file has 1,200 clients with a known truth. The contract and the monthly charge change the result, and the months depend on the contract. The city and the age change nothing.

| Action | Result |
| ------ | ------ |
| Import the file, write "¿Qué cambia el abandono de los clientes?" and select **Propose ideas** | Six ideas about `Abandono`. No idea uses the name or the email. |
| Select **Check** | Contract, charge and months: relation found. City and age: no relation found. All the verdicts agree with the truth. |
| Measure the time of the six tests | 12 seconds. The first run after a start of the computer needed 48 seconds for five tests. |
