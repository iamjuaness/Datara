# Stage 3 acceptance

This page maps each acceptance criterion of Stage 3 (spec 11.12) to its proof.
Run `cargo test --workspace` and `pnpm --filter @datara/desktop test` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | Compute the profile of a version as a job and read it again without a new computation. | `a_profile_job_saves_the_statistics_of_a_version`. `profiles_are_saved_replaced_and_deleted_with_the_version`. |
| 2 | Show the profile of each column with its histogram and its frequent values. | `profile_counts_nulls_values_and_numbers`. The Profile card (`datasets.test.tsx`). |
| 3 | Show the quality issues of a version. | `issues_are_sorted_by_severity_then_column`, `an_all_null_column_is_one_high_issue`, `profile_counts_duplicates_padded_text_and_outliers`. |
| 4 | Clean with recipe steps and make a new version. | `cleaning_steps_fill_trim_case_replace_and_drop`. `cleaning_steps_make_a_clean_version`. |
| 5 | Add the step that an issue suggests with one click. | The **Add to recipe** button of each issue. The profile test in `datasets.test.tsx`. |
| 6 | Show the correlation matrix and the distribution by category. | `correlations_use_the_rows_where_both_numbers_are_finite`. The Profile card sends an `aggregate` step to `dataset_preview` (`datasets.test.tsx`). |
| 7 | Integration tests for each operation and a measurement with 1 000 000 rows. | The tests in `apps/desktop/src-tauri/src/commands/imports.rs`. `large_csv_imports_and_pages` measures the profile. See "Performance". |

## Performance

The performance check makes `sales_large.csv` (1 000 000 rows) at run time.
To run it, use this command: `cargo test -p datara-desktop --release large_csv -- --ignored --nocapture`.

Results on the development PC, release build:

| Operation | Time |
| --------- | ---- |
| Import of 1 000 000 rows | 0.60 s |
| Profile with correlations, duplicates and quality counts | 1.08 s |
| Last page | 12 ms |
| Recipe preview: filter, cast, sort and select | 143 ms |
| Aggregate preview: 997 groups | 82 ms |
| Apply a filter as a new version | 54 ms |
| Export of 100 000 rows to CSV | 23 ms |

## Known limits

The code marks each limit with a `shortcut:` comment.

- The Profile card shows only the profile job that it started. After a reload, a running job shows in the Jobs card only.
- The correlation matrix has the first 20 number columns. The profile has the first 200 columns.
- The distribution by category shows the 20 largest categories.
- A suggestion for a constant column selects the columns of the dataset. A rename step before it can make the step fail.
- A profile saved before v0.3.0-alpha.1 has no correlations. The card asks for a new profile.
