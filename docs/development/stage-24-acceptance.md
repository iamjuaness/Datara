# Stage 24 acceptance

This page maps each acceptance criterion of Stage 24 (`docs/specifications/professional-evolution.md`, section 14) to its proof.
Run `uv run --frozen pytest -q` in `runtimes/python/worker`, and `cargo test --workspace`, to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | Each score is equal to the one of scikit-learn, and the C-index is equal to a direct calculation. | `test_each_metric_is_equal_to_scikit_learn`, `test_the_c_index_counts_the_pairs` |
| 2 | With a group column, no group is in the two parts. | `test_a_group_is_never_in_the_training_and_in_the_test` |
| 3 | With data of a known truth, the risk model is better than chance, and it uses the rows without the event. | `test_the_risk_uses_the_rows_without_the_event`. Its slope is equal to the one of Cox in `statsmodels`, with a difference of less than 0.08. |
| 4 | Without the optional packages, the other models work. | All the tests run without them. `test_an_optional_package_is_one_more_algorithm` |
| 5 | The models of an earlier version stay visible and predict. | `test_a_model_of_an_earlier_version_still_predicts`, `models.test.tsx` ("still shows a model of an earlier version") |

## Manual test

The test used XGBoost 3.5.0, LightGBM 4.7.0 and CatBoost 1.2.10 with Python 3.14 on Windows 11.

| Data | Result | Time |
| ---- | ------ | ---- |
| 5,000 rows and 26 columns, two classes, score AUC, 10 algorithms | CatBoost, AUC 0.884 on the test rows | 68 s |
| 800 rows and 288 columns, a risk with a known truth, 8 algorithms | Gradient boosting, C-index 0.696. The best possible value is 0.754. | 139 s |
| 1,500 rows, each optional package with a class, a number and a risk | The nine models train and predict | 1 to 4 s for each one |
