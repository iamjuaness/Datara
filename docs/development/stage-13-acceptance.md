# Stage 13 acceptance

This page maps each acceptance criterion of Stage 13 (spec 11.22) to its proof.
Run `cargo test --workspace`, `pnpm --filter @datara/desktop test` and `uv run --frozen pytest` in `runtimes/python/worker` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | Split `Nombre` into `Nombre` and `Apellido`, with a preview and with two surnames. | `a_name_gives_the_given_names_and_the_surnames` in `split.rs` and `data.test.tsx`. |
| 2 | Split a list into rows and count each part. | `equal_parts_make_columns_and_lists_make_rows` in `split.rs`. The manual test split the interests of 1,500 clients in the preview. |
| 3 | Find the texts that mean a blank and the spelling mistakes. | `blanks_and_spelling_mistakes_are_found` in `detect.rs`. |
| 4 | Get a different correction for the blanks of each column, with its reason. | `steps.test.ts` and `guide.test.tsx`. |
| 5 | Get the best model of a table with one button, with the comparison and a clear result. | `test_the_automatic_mode_compares_models_and_explains_the_best` and `analyze.test.tsx`. |
| 6 | Use the model with one row and with a table. | `a_model_is_trained_and_predicts_a_new_version` in `commands/imports.rs`. |
| 7 | Get segments with their description. | `test_segments_and_unusual_rows`. |
| 8 | Improve the measured times with 1,000,000 rows, with the same results. | [Performance](performance.md). The tests of the engine check the results. |

## Manual test

The test used the application in development mode on Windows 11. The file had 1,500 clients with full names, ages with `-` and `N/A`, weights with `kg`, a list of interests and a city with a spelling mistake.

- Datara recommended three corrections and offered the others. After five corrections, the cells without a problem went from 81.4% to 99.1%.
- Datara recommended a prediction of `Cancelado`. It told that the model was weak: 74 of 100 correct, and 69 of 100 with the simple rule.
- The model of `Gasto mensual` had a usual error of 10.64, and the simple rule had 40.47. The comparison selected the linear model.
- The first training needed 27 seconds, because Python started. Then the segments needed 2.6 seconds and the unusual rows 1.1 seconds.
- The form gave the prediction of one row, and one button added the predictions to the table.

## Problems that the manual test found

| Problem | Correction |
| ------- | ---------- |
| A new model learned from the column `prediction` of an old model, so its score was false. | Datara does not select the columns that a model made. |
| `Juan Carlos García` became `Juan` and `Carlos García`. | Datara knows the frequent second given names. |
| `Medelin` was not a spelling mistake of `Medellín`, because it had no accent. | The comparison ignores the accents. |
| The advice for the blanks of `Edad` was the text `Unknown`, before the column had numbers. | The type changes first. The next profile gives the advice for the blanks. |
| The table showed an effect for the columns that do not help. | The result only names these columns. |

## Limits

- The split of a name uses rules. A name with three parts can have two correct splits, so read the preview.
- A model does not read long texts, images or audio.
- The comparison uses the usual settings of each algorithm. It does not look for the best settings.
- Datara trains with a maximum of 100,000 rows.
