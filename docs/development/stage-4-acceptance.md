# Stage 4 acceptance

This page maps each acceptance criterion of Stage 4 (spec 11.13) to its proof.
Run `cargo test --workspace` and `pnpm --filter @datara/desktop test` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | Make a chart of each kind from a version and see the preview. | The Chart card. `chart.test.ts` checks the request and the ECharts option of each kind. `datasets.test.tsx` draws a bar chart. |
| 2 | Save, open, change and delete the charts of a project. | `charts_and_dashboards_are_saved_replaced_and_deleted`. `charts_and_dashboards_are_saved_listed_and_deleted_through_ipc`. The chart test in `datasets.test.tsx` saves and opens a chart. |
| 3 | Make a dashboard, add charts, and change their width and order. | `dashboards.test.tsx` changes the width. `dashboard.test.ts` checks the order. |
| 4 | Apply a global filter to a dashboard. | `dashboard.test.ts` and `dashboards.test.tsx`: the filter step comes before the aggregate of each chart of the filter dataset. |
| 5 | Export a chart as PNG. | The **Export PNG** button. `chart_export_png` in the IPC test writes the file and refuses a path without `.png`. |
| 6 | Show a chart of 1 000 000 rows in less than 1 s in a release build. | `large_csv_imports_and_pages` measures the data of a bar chart and a scatter chart. See "Performance". |
| 7 | Integration tests for each operation. | The IPC tests in `apps/desktop/src-tauri/src/commands/visuals.rs` and `imports.rs`. |

## Performance

The performance check makes `sales_large.csv` (1 000 000 rows) at run time.
To run it, use this command: `cargo test -p datara-desktop --release large_csv -- --ignored --nocapture`.

Results on the development PC, release build:

| Operation | Time |
| --------- | ---- |
| Bar chart data: sum of 1 000 000 rows in 997 groups, 50 largest | 94 ms |
| Scatter chart data: 5 000 rows of two columns | 13 ms |
| Import of 1 000 000 rows | 0.58 s |
| Profile | 1.16 s |
| Recipe preview | 134 ms |

ECharts draws at most 5 000 points, so the draw time does not depend on the row count.

## Known limits

The code marks each limit with a `shortcut:` comment.

- A scatter chart uses the first 5 000 rows, not a random sample.
- A dashboard filter has a text field for the column. A wrong column name shows the error of the chart.
- Charts and dashboards do not move with the mouse. Buttons change the order and the width.
- A deleted chart stays in a dashboard as "Deleted chart" until the user removes it.
