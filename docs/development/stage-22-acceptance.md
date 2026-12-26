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
| Open **See the complete result** of the contract | The table of rows and expected rows, the effect (Cramér's V 0.31, medium), the method and the limits. |
| Select **Add all to the report** | One note on the page **Findings** with the six hypotheses, their method and the correction. |
| Change to the dark theme | All the texts are clear. |
| Ask `qwen3.5:4b` in Ollama for ideas from the results | The answer needed 5 to 7 minutes on the processor. Datara accepted one new idea. It left out one idea, because the idea named only one column. |
| Select **Write the conclusions with AI** with the same model | The answer needed 4 minutes. Three conclusions have correct numbers and the correct direction. Datara left out two conclusions without a number, and one of them was false. |

## Problems that the tests found

- Datara proposed a number with few values two times: as a group and as a number. Now it proposes it one time.
- The local model found the correct columns, but it selected a method that does not fit them. Datara left out three of four ideas. Now Datara selects the method that fits the types of the columns.
- The local model wrote results in its summary, but no test calculated them. Now the model gives only hypotheses and reasons, and Datara shows no summary.
- The local model wrote "Chart 6 shows…", and Datara refused three conclusions because it did not find the number 6. Now the text has the title of the result, and Datara checks only the values.
- Without the profile of a table, Datara left out each logistic regression with an incorrect cause. Now the test runs.

## Limits

- Datara without AI proposes ideas about one column to explain. It does not understand the words of the question, it only finds the names of the columns in them.
- A research reads one table. To use columns of two tables, join them first.
- The list of ideas stays only while the project is open. The tests stay in **Statistics**.
- The verdict does not read the direction of a hypothesis. The user compares it with the result.
- Datara checks the numbers of a conclusion, not its words. The local model wrote "more months" in a title with a correct lower number. The source below each conclusion shows the direction, and the user compares them.
- A model that runs on a processor without a graphics card needs some minutes for each answer.
- The tests did not use OpenRouter or Claude, because they need a key of the user.
