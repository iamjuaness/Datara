# Stage 28 acceptance

This page maps each acceptance criterion of Stage 28 (`docs/specifications/professional-evolution.md`, section 18) to its proof.
Run `cargo test --workspace` and `pnpm test` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | The mean by age and gender fills each blank with the mean of its group. A group without data uses the mean of the column, or stays blank. | `a_mean_by_age_and_gender_fills_each_blank_with_its_group`, and in the form `fills the blanks with the mean of the gender and the range of ages` |
| 2 | The train and test parts share no rows and make the complete table. | `the_parts_of_a_table_share_no_rows_and_make_the_complete_table`, and in the dialog `splits a table into train and test tables, and tries a failed table again` |
| 3 | Each new step has a form, a sentence that describes it, and an engine test. | The table below |
| 4 | Open and save a step without changes gives the same step. | `stays equal without a change`, with one or more examples of each kind of step. TypeScript gives an error if a kind has no example. |

The tests of the engine are in `crates/infrastructure/src/polars/transform.rs`. The tests of the forms are in `StepForm.test.tsx` and `data.test.tsx`.
Each expected number in the engine tests comes from a calculation by hand, not from Datara.

| Step or option | Engine test |
| --- | --- |
| `fill_null` with groups, ranges, `interpolate` and `flag` | `a_mean_by_age_and_gender_fills_each_blank_with_its_group`, `the_other_fill_strategies_stay_in_their_group` |
| `remove_outliers` with methods, actions and groups | `outliers_have_four_methods_and_four_actions` |
| `sort` with more columns | `rows_sort_by_more_than_one_column` |
| `pivot` | `a_pivot_makes_one_column_for_each_value` |
| `window` | `calculations_on_near_rows_keep_the_order_of_the_table` |
| `bin` | `numbers_become_ranges_with_readable_names` |
| `encode` | `categories_become_codes` |
| `scale` | `numbers_change_their_scale` |
| `extract`, `replace_pattern` | `patterns_take_and_change_parts_of_a_text` |
| `partition` | `the_parts_of_a_table_share_no_rows_and_make_the_complete_table` |
| `sample` with a seed and groups | `a_random_sample_is_repeatable_and_keeps_the_shares` |
| `join` with `full`, `semi` and `anti` | `joins_keep_all_the_rows_or_only_the_rows_with_or_without_a_match` |
| `union` with `fill` and `source` | `a_union_accepts_other_columns_and_tells_the_origin` |

## Rules

- **An old recipe gives the same result.** The earlier tests of the engine did not change their expected results. `a_recipe_of_an_older_version_keeps_its_text` reads and writes old steps without a new field.
- **A step with chance keeps its seed.** Datara calculates the random numbers itself, so a new version of Polars gives the same rows. A test has the first rows of the seed 42.
- **An edit loses no options.** The form changes only the fields that the user edits. `keeps the options that the user does not change` tests the steps that lost options before.

## Decisions

- An integer column keeps its type when Datara fills a blank. The mean and the median round toward zero, as before. An interpolated value rounds to the nearest integer.
- Null, NaN and infinity are never outliers. If all the values are equal, there are no outliers.
- An integer that Datara limits becomes the nearest integer inside the limits.
- Each group of a `partition` starts at another random position. Without this, the test part would never have a row of the small groups.

## Limits

- The order of the rows is a part of the result of `partition` and `sample`. If new rows arrive in the source, the two parts change together and still share no rows.
- A SQL step without `ORDER BY` does not promise an order. Put `ORDER BY` before a random step.
- The values of `pivot` and `encode` are fixed in the step. A new value in the source gets no column until the user edits the step.
- The dialog **Split the table** uses the saved data. It tells the user if the table has steps that are not applied.
- The form counts the repeated rows of a merge for the left table. For a `full` merge, it adds "or more".
- The tests of the interface use a fake backend. Nobody used the forms in the window of Datara for this page.
