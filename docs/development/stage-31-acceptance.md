# Stage 31 acceptance

This page maps each acceptance criterion of Stage 31 (`docs/specifications/professional-evolution.md`, section 21) to its proof.
The tests of the worker are in `runtimes/python/worker/tests/test_lab.py`. The tests of the interface are in `apps/desktop/src/features/models/lab.test.tsx`.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | A comparison with three selected algorithms shows only those three. | `test_the_comparison_has_only_the_selected_algorithms`. The simple rule is also in the table, because each score needs it. |
| 2 | A setting by hand is in the result and in the experiments. | `test_a_setting_by_hand_is_in_the_model_and_in_the_result` reads the setting in the model file and in the report. The table **Experiments** shows the same list of settings. |
| 3 | The preparation learns only from the training rows. | `test_the_preparation_learns_only_from_the_training_rows` puts very large values and a new category in the test rows. `test_each_part_of_a_comparison_makes_its_own_preparation` checks each part of the validation. `test_the_parts_of_a_large_table_keep_the_order_of_the_dates` checks that a date keeps the newest rows out of the learning. |
| 4 | An earlier model stays visible and predicts. | `test_a_model_of_an_earlier_version_still_predicts` (`tests/test_models.py`) and `still shows a model of an earlier version` (`models.test.tsx`) |

## One table of algorithms

`runtimes/python/worker/algorithms.json` has the names, the limits and the settings of each algorithm. The interface and the worker read this file.

- `test_the_table_of_settings_agrees_with_the_models` checks each name, each usual value and each limit with the real models.
- `the_table_of_algorithms_has_all_the_algorithms` checks the names of the Rust type.
- `test_the_app_has_the_files_of_the_worker` checks that the installed app has each file.

## Numbers

| Result | Compared with |
| --- | --- |
| Stack of the models | `StackingRegressor` and `StackingClassifier` of scikit-learn |
| Effect of a column | `partial_dependence` of scikit-learn |
| Chances and real shares | Chances that the test makes, with an error that it knows |
| Segments | Groups that the test makes, for the four methods |
| Difference of two models | 500 pairs of equal models. The test finds a false difference in less than 5% of them. |

## Decisions

- With no change, a training gives the same scores, candidates and predictions as before.
- The new algorithms are not in the automatic comparison. The analyst selects them.
- A difference between two models is clear only with the corrected t-test of Nadeau and Bengio, at 95%.
- The score of HDBSCAN is the separation of the rows in a segment, multiplied by their share. A method that leaves out many rows then has a lower score.
- The support vector machine and the small neural network learn from a sample when the table is large. A note tells the number of rows.

## Limits

- The kind of number (count or amount larger than 0) is only a setting of the gradient boosting. There is no model for a quantile.
- The stack does not work with complete groups in the test, or with the risk of an event.
- LightGBM, XGBoost and CatBoost are not in the test environment. The test of the table checks them only where they are installed.
- The linear discriminant gives no more weight to a rare class.
- The learning curve uses a maximum of 10,000 rows for its steps. A training of more than 60 seconds has no learning curve.
- Hierarchical and HDBSCAN learn from 5,000 rows. The other rows get the segment of the most similar row.
- With HDBSCAN, about 1% of the usual new rows get no segment. The limit of distance does not use the farthest rows of a segment.
- The effect of a column does not show columns that work together. If two columns change together, it can use rows that do not exist.
