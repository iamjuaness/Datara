# Stage 7 acceptance

This page maps each acceptance criterion of Stage 7 (spec 11.16) to its proof.
Run `cargo test --workspace` and `pnpm --filter @datara/desktop test` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | Save, use and delete an API key. The frontend never receives the key. | `the_ai_analyst_gets_a_summary_without_rows` saves, checks and deletes a key through IPC. `ai_status` returns only `has_key`. |
| 2 | Ask about a version with a recipe and get an answer. | The same IPC test asks with a `drop_nulls` step. `datasets.test.tsx` asks through the AI Analyst card. |
| 3 | Add the proposed query to the recipe and see its result in the preview. | `datasets.test.tsx` adds the SQL step to the recipe. The preview runs it like any SQL step (Stage 5). |
| 4 | Prove that the context has no rows. | The IPC test uses an analyst that returns its context, and checks that the cell values are not in it. |
| 5 | Show a clear message for a wrong key or no connection. | `ClaudeAnalyst::ask` maps HTTP 401 and 403, 429, other statuses and connection errors to `AI_PROVIDER_ERROR` messages. |

## Limits

The automated tests do not call the Anthropic API, because CI has no key. Test a real call by hand: add a key in the AI Analyst card and ask a question.
The tests replace the credential store with a store in memory, so they do not change the credential store of the computer.
