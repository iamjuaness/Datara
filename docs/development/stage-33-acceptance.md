# Stage 33 acceptance

This page maps each acceptance criterion of Stage 33 (`docs/specifications/professional-evolution.md`, section 23) to its proof.
Run `cargo test --workspace` and `pnpm test` to repeat the automated proofs.
The tests that use Python need `uv`.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | The Python code gives the same table as Datara. | `the_python_script_gives_the_tables_of_the_engine` runs the script in the worker environment. The script compares each table with the table of the engine. |
| 2 | The files of Power BI and Tableau have a valid format, and a list shows the measures without a translation. | `a_power_bi_project_has_the_files_and_the_rules_of_the_format`, `tableau_gets_calculated_fields_and_one_way_between_two_tables`, `a_measure_without_an_exact_translation_is_in_the_list_with_its_reason`. |
| 3 | Each format gives the same values when a program reads it again. | `each_format_has_the_same_values_when_it_is_read_again` reads CSV, Parquet, Stata, JSON, JSON Lines, Feather, SQLite and Excel. |

## Rules

- **A failed export leaves nothing.** `a_cancelled_export_leaves_nothing`.
- **A text with `=` stays a text in Excel.** `each_format_has_the_same_values_when_it_is_read_again`.
- **No text of the data becomes code.** `a_document_shows_the_texts_and_no_text_becomes_code`, `a_script_stops_at_a_step_without_a_translation`, `a_hostile_name_does_not_start_a_line_in_any_file`.
- **A hidden value goes to no export.** `hidden_values_never_go_to_an_export`.

## Limits

- Nobody opened the Power BI project in Power BI Desktop. Criterion 2 has no proof in the real tool.
- Nobody opened the data source in Tableau.
- The tests did not compare the Power BI files with the JSON schemas of Microsoft.
- Nobody ran the R script.
- Nobody rendered the Quarto document.
- The Python test has one set of steps, not each option of each step.
- A table with many steps needs more than 2 MB of stack in a debug build. The app gives its threads 8 MB. No test has the limit.
- Stata has no empty text that is different from a blank, and no `NaN`.
- The tests of the interface use a fake backend. Nobody used the dialog in the window of Datara.
