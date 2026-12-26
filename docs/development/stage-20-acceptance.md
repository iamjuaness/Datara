# Stage 20 acceptance

This page maps each acceptance criterion of Stage 20 (`docs/specifications/professional-evolution.md`, section 10) to its proof.
Run `pnpm --filter @datara/desktop test` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | A chart goes from the year to the months of a quarter and back, with equal totals. | `chart.test.ts` ("the levels of a hierarchy") and the manual test. |
| 2 | The subtotals of a matrix are correct, also for a ratio. | The manual test. |
| 3 | A selected mark opens another page with its filter, and the user goes back. | The manual test. |
| 4 | The change from the year before is correct, with and without a filter on the year. | `compare.test.ts`, `chart.test.ts` and the manual test. |
| 5 | An incomplete last period compares the same days and tells it. | `compare.test.ts` and the manual test. |
| 6 | The map knows the names in Spanish and in English and the ISO codes. It names the other places. | `map.test.ts` and the manual test. |
| 7 | An alert shows in all the views when a refresh crosses its limit. | The manual test. |
| 8 | Each template makes a report without errors, also with few columns. | `templates.test.ts` and the manual test. |
| 9 | The reports of earlier versions open. | `report.test.tsx` and the manual test. |

## Manual test

The test used the application in development mode on Windows 11.
A script made 3,760 orders from 2022-01-03 to 2024-12-13 and one table for each other area. A second script read the files and calculated the expected values.

| Action | Result |
| ------ | ------ |
| Open 2024, then its first quarter | 245.9K for the quarter. The months are 84.3K, 86.6K and 75K. The file gives 245,909. |
| Double-click the column of 2024 | The chart shows its four quarters |
| Margin in the matrix, by category, product and year | The subtotals and the totals are equal to the file, for example 17.4% for `Hogar` and 12% for all |
| Select Q1 2024, and open it on the page **Sales** | All the visuals show 245,909. The KPI says 6.9% against March 2023, the same as the file. **Back** returns to the first page. |
| KPI of the last month, which ends on day 13 | 15.8% against the first 13 days of December 2023, and "same days" |
| Percent change of each month in a table | The 24 months are equal to the file. The first year is blank. |
| Map with `Estados Unidos`, `United States`, `DE`, `México`, `Spain` and `Narnia` | The two names of one country add up. The note names only `Narnia`. |
| Map with a latitude and a longitude | One point for each place, with a size for the sales |
| Set a limit of 3,000,000, add a large order to the file, refresh, and go to the **SQL** view | The notice shows in the SQL view, and the bell shows 1. The alert opens its page. |
| Make the five templates | 10 pages without an error |
| Finance with a column of the type, and with positive and negative amounts | The same result in the two reports: 390,321 |
| Print the report as a PDF | The map, the matrix and the alert are on the pages, without their buttons |
| Open the report of the test project of Stage 16 | All the visuals show, without an error |

## Problems that the tests found

- A measure with the name `Units` stopped the formulas that read the column `units` of another table. Now the query reads the column of its own table.
- Russia and Fiji drew a line across the map, because they cross the longitude 180. Now the script of the map cuts them.
- A map without a known country closed the full view. Now the map has no scale of colors in that case, and a fault in one visual stays in its place.
- The expenses by account had the income accounts with 0. Now the template filters the rows of that visual.
- The label of the longest bar was cut. Now the bars leave space for it.

## Changes in the reports of earlier versions

- A KPI with an incomplete last period now compares the same days. Before this stage, it compared an incomplete month with a complete month.

## Limits

- The map has the shapes of countries only. For states and cities, use a latitude and a longitude.
- The comparison thinks that a last period with two days or less left is complete, because many files have no rows on a weekend.
- The template finds a column by its name. A name in another language needs the help of the user.
- Datara checks the alerts only while the project is open, and sends no message outside the application.
- The closed groups of a matrix open again in an exported report.
- The exported HTML file shows the open level of each chart. It does not open other levels.
