# Stage 6 acceptance

This page maps each acceptance criterion of Stage 6 (spec 11.15) to its proof.
Run `cargo test --workspace`, `pnpm --filter @datara/desktop test` and `uv run --frozen pytest` in `runtimes/python/worker` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | Forecast a monthly series and see the history, the forecast and the interval in a chart. | `test_forecast_of_monthly_data` checks the table and the interval. `forecast.test.ts` checks the chart option. The Statistics card shows the chart for a `forecast` analysis. |
| 2 | Train a regression model and a classification model, and see their scores. | `test_train_and_predict_with_a_saved_model` trains both. `a_model_is_trained_and_predicts_a_new_version` trains a linear model through IPC and checks R² > 0.9. |
| 3 | See the feature importance of a model. | The training result has a permutation importance table. `datasets.test.tsx` shows the table in the Models card. |
| 4 | Save, list and delete the models of a project. | `models_are_saved_listed_and_removed_with_their_project` (SQLite). The IPC test lists the model, deletes it and checks that the `.joblib` file is gone. |
| 5 | Predict with a model on a version and save the result as a new version. | The IPC test predicts and finds version 2 with the column `prediction`. |
| 6 | Refuse a prediction if the dataset does not have the model columns. | `test_train_and_predict_with_a_saved_model` gives `VALIDATION_FAILED` for a missing column and for an existing `prediction` column. |
| 7 | Integration tests for each operation. | The IPC tests in `apps/desktop/src-tauri/src/commands/imports.rs`, the SQLite test of `model_repository.rs` and the pytest suite. |

## Safety

A `joblib` file is a pickle file, and a pickle file can run code. The app loads only files that it wrote to the `models` folder of the project. The command takes a model id, not a path.
