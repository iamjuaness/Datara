# Stage 26 acceptance

This page maps each acceptance criterion of Stage 26 (`docs/specifications/professional-evolution.md`, section 16) to its proof.
Run `cargo test --workspace` and `pnpm test` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | A submission with an identifier that is missing, repeated or blank gives a message with the cause, and Datara does not write it. | `a_table_with_a_problem_gives_the_cause_and_no_file`, `a_submission_goes_to_kaggle_only_if_it_agrees_with_the_sample` |
| 2 | The exported notebook runs with the folders of Kaggle. | The manual test below. `files.test.ts` ("writes a Jupyter notebook that Datara reads again") checks the names of the files. |
| 3 | A private project refuses OpenRouter and Anthropic in the engine, not only in the window. | `the_ai_analyst_gets_a_summary_without_rows`: the commands refuse the provider. `kaggle.test.tsx` checks the window. |
| 4 | The key is in no file and in no answer. | `KaggleKey` hides its text. `a_download_goes_to_the_storage_without_the_key`, `a_key_is_a_token_or_the_text_of_the_file`. No command returns the key. |

The tests of `crates/infrastructure/src/kaggle.rs` use a local server. They check the address, the key and the body of each request.
`kaggle.test.tsx` proves the three dialogs.

## Own Python of a project

CI does not run this test, because it downloads Python and its packages:

```powershell
cargo test -p datara-infrastructure --lib -- --ignored own_python
```

It makes a Python 3.12, installs `scikit-survival` 0.28.0, and checks that another project keeps its versions. It passed in 76 s.

## Manual test

| Case | Result |
| ---- | ------ |
| An exported notebook with the files in `/kaggle/input/competitions/titanic/` and a table with another name | `table` finds the two files. `save(data, "submission")` writes `submission.csv`. |
| A request to `api.kaggle.com` without a key | Kaggle answers 401 for a competition, and gives the address of the files for a public dataset. |

## Limits

- The API of Kaggle has no public contract for all these requests. The requests are the ones of the official client `kaggle` 2.2.6.
- The tests did not use a Kaggle account. A submission and a notebook were not sent to the real Kaggle.
- The SQL cells of an exported notebook need `duckdb`. The image of Kaggle can lack it if the internet is off.
