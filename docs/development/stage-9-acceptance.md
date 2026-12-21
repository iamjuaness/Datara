# Stage 9 acceptance

This page maps each acceptance criterion of Stage 9 (spec 11.18) to its proof.
Run `cargo test --workspace` and `pnpm --filter @datara/desktop test` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | Export a dashboard with its filter, and open the file offline. | `dashboards.test.tsx` checks the image and the filter in the saved HTML. `report.test.ts` checks the escaped text and the PNG images. |
| 2 | Refuse a path that is not `.html` and text that is not HTML. | `charts_and_dashboards_are_saved_listed_and_deleted_through_ipc` in `commands/visuals.rs`. |
| 3 | Refresh a dataset with new rows, with the recipe applied one time only. | `a_refresh_reads_the_source_again_and_applies_the_recipe` in `commands/imports.rs`. |
| 4 | A source file that is not there fails the job and leaves no temporary file. | The same test removes the file and checks the `tmp` folder. |

## Limits

- A refresh does not make the `prediction` column of a model again. Predict again after the refresh.
- A source of a version before v0.9.0 has no saved options. Import the file again.
