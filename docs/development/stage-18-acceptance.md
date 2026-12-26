# Stage 18 acceptance

This page maps each acceptance criterion of Stage 18 (`docs/specifications/professional-evolution.md`, section 8) to its proof.
Run `cargo test --workspace`, `pnpm --filter @datara/desktop test` and `uv run pytest` in `runtimes/python/worker` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | Symmetric data compare the means. Very asymmetric data compare the ranks. Each answer has the reason. | `test_symmetric_groups_compare_their_means` and `test_asymmetric_groups_compare_their_ranks` in `test_research.py`, and the manual test. |
| 2 | The results are equal to SciPy and statsmodels. | `test_research.py` compares the p-values, the effects and the intervals. |
| 3 | Each result has a method, assumptions, an effect and limits. The report receives them. | The function `ask` of `test_research.py`, `analyze.test.tsx`, `statistics.test.ts` and the manual test. |
| 4 | An A/B test with an unequal split gives a caution. | `test_an_experiment_gives_its_lift_and_checks_its_split` and the manual test. |
| 5 | The logistic regression gives the odds ratios and accepts categories. | `test_logistic_gives_the_odds_of_each_feature` and the manual test. |
| 6 | The survival counts the rows without the event. | `test_survival_keeps_the_rows_without_the_event` and the manual test. |
| 7 | The simulation gives the chance of a target. | `test_the_simulation_gives_the_chance_of_a_target` and the manual test. |
| 8 | The calculator gives the number of the two-proportion formula. | `statistics.test.ts` and the manual test. |

## Manual test

The test used the application in development mode on Windows 11.
A script made 3,000 clients and 1,461 days of sales with known effects, so the real answer was known.

| Question | Real value | Answer of Datara |
| -------- | ---------- | ---------------- |
| Height by city | Cali is 2 cm taller | Welch ANOVA. Cali has the highest mean. Only the pairs with Cali are different. The effect is small. |
| Income by city, very asymmetric | Bogotá is 1.6 times higher | Kruskal-Wallis. Bogotá has the highest median. |
| Sales with the variants A and B | 10% and 15% | 10.8% and 16.6%, and B has the higher rate |
| The same sales with a random split of 56% and 44% | No difference | No difference, and a caution about the split |
| What makes a client leave | Odds of 1.041 for each year, and 0.407 for the plan Pro | 1.042 and 0.415. The intervals contain the real values. |
| Months until a client leaves, by plan | A risk 2 times higher in the plan Básico | 2.04, with an interval from 1.86 to 2.24 |
| Weight before and after | -1.5 kg | -1.43 kg, with an interval from -1.57 to -1.29 |
| Chance to sell 14,000 in 3 months | — | 43% |
| Rows for a change from 10% to 12% | 3,841 in the standard formula | 3,841 |

The other checks of the test:

- Nine more tests looked for effects that did not exist. One had a p-value of 0.014. Datara told that the p-value after the correction is 0.14.
- The eight analyses of an earlier version stayed visible.
- **Add to report** put the answer, the effect, the method and the limit on the page **Findings**.
- The first question needed 17 seconds, because Python started. The next questions needed less than 1 second, and a simulation needed 3 seconds.

## Accuracy of the simulation

A script made 160 histories of 36 months and compared the 80% range with the real next 3 months.

| Version | Real totals in the 80% range |
| ------- | ---------------------------- |
| Simulation with the errors of the model | 69% |
| Simulation that also repeats the forecast from earlier dates | 78% |

## Problems that this stage corrected

| Problem | Correction |
| ------- | ---------- |
| A forecast always used a season if the history had two years. With no real season, it repeated the noise. | Datara compares the two models with the BIC. |
| One very large value made the boxes of the chart flat. | The whiskers have a maximum of 1.5 times the box. |
| The first text of a result was the p-value. | The first text is the answer, with the name of the group. |

## Limits

- An A/B test has two variants only.
- Data that are not from an experiment do not show a cause.
- The correction for many tests counts only the tests of the same table that are in the list.
