# Stage 8 acceptance

This page maps each acceptance criterion of Stage 8 (spec 11.17) to its proof.
Run `cargo test --workspace`, `pnpm --filter @datara/desktop test` and `uv run --frozen pytest` in `runtimes/python/worker` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | Run a discovery with dimensions and a date, and see the findings in order. | `test_discover_ranks_segments_and_trends` finds a leader, a segment above the average and a monthly trend, and checks the order. |
| 2 | Refuse repeated columns and more than 10 dimensions. | `validation_refuses_repeated_columns` in `statistics.rs`. The Statistics card refuses a discovery without dimensions (`datasets.test.tsx`). |
| 3 | Save the result in the list of analyses. | A discovery is a statistics test, so `a_statistics_job_saves_an_analysis` covers the job and the storage. |
| 4 | Worker tests with data that has a leader, a different segment and a trend. | `test_discover_ranks_segments_and_trends`. |
