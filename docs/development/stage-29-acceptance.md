# Stage 29 acceptance

This page maps each acceptance criterion of Stage 29 (`docs/specifications/professional-evolution.md`, section 19) to its proof.
Run `cargo test --workspace` and `pnpm test` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | A closed project keeps the steps that are not applied and the journal. | `lab.test.tsx`: `keeps the notes and the steps that are not applied for the next session`, `writes each completed job one time` |
| 2 | The search opens a view, a table or an action only with the keyboard. | `navigation.test.tsx`: `opens a view, a table, a tool and an action only with the keyboard` |
| 3 | The texts and the controls have the AA contrast in the two themes. | `styles.test.ts` reads the tokens of `styles.css` and calculates the contrast of each pair |
| 4 | A `.dtr` file has the journal, and an older file opens. | `archive.rs`: `the_lab_goes_with_the_project_and_an_older_file_has_none` |

## Other proofs

| Behavior | Proof |
| -------- | ----- |
| Migration 0019 keeps the documents of an older database. | `sqlite/mod.rs`: `an_older_database_keeps_its_documents` |
| A draft or a research that this version cannot read does not stop the project. The journal keeps the lost steps. | `lab.test.tsx`: `opens with a part that this version cannot read, and tells what it lost` |
| Undo after **Apply changes** gives the earlier steps. | `lab.test.tsx`: `gives the steps before the last apply as a draft` |
| The next actions come in the order of their importance, with a maximum of three. | `lab.test.tsx`: `recommends the most important actions, a maximum of three` |
| The shortcuts do not run while the user types. | `navigation.test.tsx`: `does not use the shortcuts while the user types` |
| The ribbon and the panes work with the keyboard. | `navigation.test.tsx` |
| The sample project opens without a file of the user. | `projects.test.tsx`, and `imports.rs`: `the_sample_table_has_the_usual_problems` |

## Visual check

The check used the frontend in a browser with the fake backend of the tests, at 1366 by 768 and 1024 by 700 pixels, in the two themes.
It covered the start page, the settings, the search, the shortcuts and the views **Lab**, **Guide**, **Data**, **Relationships** and **Report**.

## Where the parts are

| Part | File |
| ---- | ---- |
| The document of the lab | `features/lab/doc.ts`, kind `lab` in `project_documents` (migration 0019) |
| The entries of the journal | `features/lab/journal.ts`. A view calls `log(entry)` of the workspace. |
| The entries of the jobs and of the assistant | `features/lab/jobEntries.ts`, `useJobJournal.ts` |
| The reason of an applied step | The last argument of `applyDraft` of the workspace |
| The state, the phases and the next actions | `features/lab/progress.ts`. The guide uses the same state. |

## Limits

- The journal reads the last 50 jobs of the project. If an assistant or a schedule runs more jobs while the project is closed, the oldest ones have no entry.
- A job does not know who started it. Datara gives a job to the assistant if a call of the assistant came less than 10 seconds before it.
- The calls of the assistant are in memory. After a restart of Datara, a job that has no entry yet shows **You** as its author.
- The undo of the steps stays only while the project is open. The steps stay on the disk.
- A draft keeps the complete list of steps of its table. If an assistant or a schedule changes the steps later, **Apply changes** replaces that change. The earlier version stays in the history.
- If the user leaves the project while a job applies the steps, the draft stays. The view then shows steps that are not applied, although the table has them.
- The contrast test checks the pairs of tokens. It does not check the colors that the user selects for a report.
- The visual check did not use the installed application.
