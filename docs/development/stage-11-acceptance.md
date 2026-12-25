# Stage 11 acceptance

This page maps each acceptance criterion of Stage 11 (spec 11.20) to its proof.
Run `cargo test --workspace` and `pnpm --filter @datara/desktop test` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | Import a CSV file with `;`, Windows-1252 and dates `dd/mm/yyyy`, with no change of options. | `dates_are_found_and_the_order_of_day_and_month_is_not_guessed`, `a_text_column_becomes_numbers_only_without_a_doubt` and `the_delimiter_comes_from_the_first_lines`. The manual test used a file with 3000 rows and numbers such as `7.346,07`. |
| 2 | Make a column and a measure with a DAX formula and with an Excel formula. | `a_column_formula_reads_one_row`, `math_text_and_date_functions_work_as_in_excel` and `a_measure_makes_one_value_for_each_group`. |
| 3 | Make a page with a goal, a chart, a table and a slicer with drag and drop only. | `report.test.tsx` makes and filters a visual. The manual test dragged the fields in the app. |
| 4 | Export the report and open it without a connection. | `report.test.tsx` checks that the HTML file is complete and cannot run scripts. |
| 5 | Do the full analysis without an API key. | The manual test did all steps with no key. |

## Manual test

The test ran in the development app on Windows 11 with three data sets.

| Data set | Work |
| --- | --- |
| Superstore orders | Quick report, goals, profile, patterns, forecast, all statistics tests and a model |
| Titanic | Formula column, blanks, groups, SQL and a table from a query |
| Store sales in Spanish | Import, quick report, pasted table and automatic relationship |

## Before the stable release

- Ask one real question with an OpenRouter key and with an Anthropic key. The tests use false keys and a local Ollama model.
- Install the beta on a computer without `uv` and run one statistics test.
