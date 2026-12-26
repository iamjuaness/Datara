# Stage 16 acceptance

This page maps each acceptance criterion of Stage 16 (`docs/specifications/professional-evolution.md`, section 6) to its proof.
Run `cargo test --workspace` and `pnpm --filter @datara/desktop test` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | A description shows in the dictionary, in the list of fields and in the report. | `data.test.tsx` (the data dictionary), `report.test.tsx` (the export) and the manual test. |
| 2 | Datara finds the eight types of personal data with column names in Spanish and in English. | `personal_data_is_found_in_two_languages` in `crates/domain/src/dataset/catalog.rs`: 34 columns. |
| 3 | The text for the AI has no value of a personal column. | `personal_data_stays_out_of_the_ai_and_can_be_hidden` in `commands/imports.rs` reads the text that leaves the app. `ai.test.tsx` reads the results of the charts. |
| 4 | Two tables with the same column in codes can join. A refresh hides the new rows too. | `personal_data_stays_out_of_the_ai_and_can_be_hidden` and the manual test. |
| 5 | Each column shows its origin and its uses. | `origin.test.ts` and the manual test. |
| 6 | The HTML, PDF and PowerPoint files have a cover, results, the method, the limits and the sources. | `report.test.tsx` for the HTML file, `export.test.ts` for the slides and the limits, and the manual test for the three files. |
| 7 | PowerPoint opens the file without a repair, and the texts and the tables can change. | The manual test with PowerPoint for Windows. |

## Manual test

The test used the application in development mode on Windows 11. The project had two CSV files: 400 clients and 3,040 orders.

| Action | Result |
| ------ | ------ |
| Open the dictionary of the clients. | Datara marked the name, the email, the phone and the date of birth. It did not mark the city. |
| Hide the email with codes in the two tables, and connect them. | A chart of the sales by city used the codes. The sum of the cities was equal to the total. |
| Export a report of 2 pages and 12 visuals to PowerPoint. | 1 second. PowerPoint opened 8 slides without a repair. The texts and the tables were native objects, and the 5 drawings were images. |
| Export the same report to HTML and to PDF. | The HTML file had the four sections. The PDF file had 3 pages of 1280 × 720 pixels and 4 pages of A4 paper. |

## Problems that this stage corrected

| Problem | Correction |
| ------- | ---------- |
| The question to the AI sent the most frequent values of each column, for example names and emails. | Datara leaves out the values of the columns with personal data. |
| The conclusions of the AI used a new version without a profile, so Datara did not know its personal columns. | Datara makes the profile before it sends a result. |

## Limits

- The charts of a PowerPoint file are images. The bars behind the numbers of a table do not show in PowerPoint.
- A table of the report shows the rows that fit in its visual, as in the PDF file.
- The search for personal data reads names in Spanish and in English only.
- The codes protect a report. A person with the project folder can find the original values.
