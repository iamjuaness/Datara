# Stage 23 acceptance

This page maps each acceptance criterion of Stage 23 (`docs/specifications/professional-evolution.md`, section 13) to its proof.
Run `cargo test --workspace` and `pnpm --filter @datara/desktop test` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | A ZIP file with two folders and equal names gives one table for each file, with different names. | `the_files_of_a_zip_become_tables_with_different_names`, `workspace.test.tsx` ("imports the selected files of a ZIP file with one decision") |
| 2 | A path with `..` does not write out of the folder of the project. | `a_path_of_the_zip_never_leaves_the_folder` |
| 3 | A damaged ZIP file gives a useful message and leaves no files. | `a_file_that_is_not_a_zip_gives_a_message`, `a_zip_with_a_password_gives_a_message` |
| 4 | A file with spaces between its columns, without names and with `?`, gives the correct types. | `columns_with_spaces_between_them_are_read` |
