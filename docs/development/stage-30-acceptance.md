# Stage 30 acceptance

This page maps each acceptance criterion of Stage 30 (`docs/specifications/professional-evolution.md`, section 20) to its proof.
Run `pnpm test` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | The analyst changes the proposed step to a mean by group, sees the preview and applies it. | `guide.test.tsx`: "lets the analyst change a suggestion and writes the proposal, the change and the reason". "changes a proposed mean to the mean by ranges of age and gender, and applies it" uses two groups, one with ranges. |
| 2 | The journal shows the proposal, the change and the reason. | The same test reads `why` and `detail` of the journal entry. |
| 3 | The analyst can change a suggestion of the AI in the same way. | `ai.test.tsx`: "lets the analyst change or dismiss a suggestion of the model" |
| 4 | A dismissed suggestion does not come back with the same data. | `guide.test.tsx`: "does not show a dismissed suggestion again for the same data". `evidence.test.ts` checks that changed data give another key. |
| Rule | Nothing changes before the approval. | `guide.test.tsx` and `analyze.test.tsx` check that no job saves before **Apply**. |
| Rule | The explained part of a column is correct. | `evidence.test.ts` compares with values that are calculated by hand. |
| Stage 29 defect | An old draft does not replace newer steps. | `lab.test.tsx`: "does not let an old draft replace the steps of a newer version" |

## Limits

- Datara measures the groups of the first eight candidate columns only.
- A number column makes groups at its quartiles.
- The preview looks for changed cells in the first 500 rows of the result.
- A step that removes rows shows the number of rows, not the cells.
- A new plan of the AI does not keep the changes that the analyst made to the earlier plan.
- In the AI view, the analyst applies the suggestions together with **Create the dashboard**.
- A draft that an earlier version of Datara saved has no version number. Datara asks before it applies that draft.
