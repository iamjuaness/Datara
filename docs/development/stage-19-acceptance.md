# Stage 19 acceptance

This page maps each acceptance criterion of Stage 19 (`docs/specifications/professional-evolution.md`, section 9) to its proof.
Run `cargo test --workspace`, `pnpm --filter @datara/desktop test` and `uv run pytest` in `runtimes/python/worker` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | The ROC curve has the AUC of scikit-learn. The limit changes the four numbers. | `test_the_curve_is_equal_to_scikit_learn` in `test_models.py`, `models.test.tsx` and the manual test. |
| 2 | With different costs, the limit has the lowest cost of the curve. | `models.test.tsx` and the manual test. |
| 3 | The search of settings does not end with a worse model. | `test_the_search_uses_better_settings_only` and the manual test. |
| 4 | The parts of an explanation add up to the prediction. They are exact for a linear model. | `test_the_parts_of_an_explanation_add_up_to_the_prediction` and the manual test. |
| 5 | Equal data give no warning. A changed column has its name in the result. | `test_a_check_names_the_columns_that_changed`, `test_the_change_of_a_column_is_not_only_chance` and the manual test. |
| 6 | With a date, the check uses only the later rows. | `test_a_check_with_a_date_uses_the_later_rows` and the manual test. |
| 7 | The table compares only the models with the same test rows, and repeats an experiment. | `test_the_curve_is_equal_to_scikit_learn`, `models.test.tsx` and the manual test. |
| 8 | The principal components are equal to scikit-learn. | `test_the_components_are_equal_to_scikit_learn` and the manual test. |
| 9 | The models of an earlier version stay visible and predict. | `test_a_model_of_an_earlier_version_still_predicts`, `models.test.tsx` and the manual test. |

## Manual test

The test used the application in development mode on Windows 11.
A script made 4,000 clients with known rules, three tables of 1,500 later clients, and 2,000 houses.

| Action | Result |
| ------ | ------ |
| Find the best model for `abandona`, with the search and the newest rows as the test | 129 seconds. Seven candidates. The best one had better settings. |
| Move the limit of the linear model from 50% to the cheapest one, with the costs 10 and 1 | 37.6%. The found clients went from 56 to 66 of 82. |
| Add the predictions with that limit | The highest chance of a `no` is 0.37613, and the lowest chance of a `si` is 0.37617. |
| Explain a client with 7 calls | The calls add 48.6%. The parts go from 35.7% to 99.4%, and the prediction is 99%. |
| Check with later clients of the same rules | **Works as before** |
| Check with a higher `gasto` and other cities | The result names `ciudad` and `gasto`, and no other column. |
| Check with the opposite rule | **Train it again**. The F1 score went from 0.602 to 0.251. |
| Check with the table of houses | An error with the names of the missing columns |
| Train the linear model again | The same score, 0.6018 |
| Predict the price of the houses, with the search | R² 0.983. The parts add up to 242,410, the same as the prediction. |

## False warnings of a check

A simulation made 300 checks for each size of table. The model learned from 3,200 rows.

| Rows | Warnings without a change | Warnings with a change of half a standard deviation |
| ---- | ------------------------- | ---------------------------------------------------- |
| 30 | 0.3% or less | 3% |
| 100 | 0.3% or less | 57% |
| 300 | 0% | 99% |
| 1,500 | 0% | 100% |

With fewer than 300 rows, the check tells that it finds only the large changes.

## Problems that the tests found

- The first check gave a warning in 20% of the columns without a change, for a table with 30 rows. Now a change must be larger than the chance.
- The start position of the limit did not agree with the table of correct and wrong predictions. Now the curve always has the point of 50%.
- scikit-learn 1.10 replaced the setting `C` with `alpha`. The minimum Python version is now 3.12, so all the computers use the same version.
- The principal components described relations between columns that had none. Now the answer says that the columns do not change together.
- A new version with the predictions stopped the comparison of the experiments. Now each training has a mark of its test rows.

## Limits

- The search can add 3 minutes. It stops after 30 tries or 60 seconds for each algorithm.
- The explanation uses 40 training rows, so two trainings can give a small difference in the parts.
- A check does not compare the date columns.
- A model trained before this stage has no curve and no explanation. Train it again to check it.
