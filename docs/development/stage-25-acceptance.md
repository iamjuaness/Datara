# Stage 25 acceptance

This page maps each acceptance criterion of Stage 25 (`docs/specifications/professional-evolution.md`, section 15) to its proof.
Run `uv run --frozen pytest -q` in `runtimes/python/worker`, `pnpm test` and `cargo test --workspace` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | The notebook runs complete, without changes, with two classes, with some classes and with a number. | `test_the_template_runs_complete_without_the_optional_packages`: three cases with the real process of the notebook |
| 2 | It runs without the optional packages and with them. | The same test runs without them. The manual test below runs with them. |
| 3 | The same file runs out of Datara. | The manual test below. `files.test.ts` ("puts the settings of the user in the second cell") checks that the export has `log_model`. |

`notebook.test.tsx` proves the dialog, the installation of the packages, the logged result and the explanation with AI.
`test_the_processes_of_a_cell_end_with_the_notebook` proves that a restart ends the processes of scikit-learn.

## Manual test

The tests used Python 3.14 on Windows 11, with 8 processors and made data: 260 training rows and 90 test rows.

| Case | Result | Time |
| ---- | ------ | ---- |
| Two classes, a second table for the test, with XGBoost, LightGBM, CatBoost, Optuna, imbalanced-learn and SHAP | 17 models and 15 charts. Random forest with an F1 score of 0.83 in the validation. | 75 s with 2 settings in each search |
| A number with the RMSLE, with the same packages | 15 models and 14 charts. Stacking is the selected model. | 39 s with 1 setting in each search |
| The exported `.ipynb` with CSV files, in Python without Datara | All the cells run. The model is saved and checked. | 70 s with one process |

With the usual 40 settings, each of the four searches can take 5 minutes at most.
