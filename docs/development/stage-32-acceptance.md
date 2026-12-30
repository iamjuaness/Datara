# Stage 32 acceptance

This page maps each acceptance criterion of Stage 32 (`docs/specifications/professional-evolution.md`, section 22) to its proof.
Run `cargo test --workspace`, `pnpm test` and `uv run --frozen pytest` (in `runtimes/python/worker`) to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | A series with a season puts a model with a season in the first place. Its error is less than the error of the last value. | `test_a_seasonal_series_puts_a_seasonal_model_first` |
| 2 | The results are equal to the results of statsmodels, SciPy or scikit-learn. | `test_forecasts.py` and `test_methods.py`. The table below has the reference of each method. |
| 3 | The saved forecast is good for a chart of the report. | `a_forecast_becomes_a_table_for_the_report`: the dates and the numbers have their types, and the chart query gives the correct sums. `forecast.test.ts` checks that the window makes the same steps. |
| 4 | The analyses of an earlier version stay visible. | `forecast.test.ts` reads and draws an old forecast. The Rust tests of `statistics.rs` and `a_forecast_becomes_a_table_for_the_report` read and run an old request. |
| Rule | A test of a forecast uses only earlier periods. | `test_the_backtest_does_not_use_a_later_period`, `test_the_coverage_uses_only_the_earlier_errors` |

## References

| Method | Reference |
| ------ | --------- |
| Last value, last season, mean change, Croston | Formulas in the test |
| Smoothing, Holt-Winters, ETS, ARIMA, Theta | statsmodels |
| Two factors, ANCOVA, counts, quantiles, mixed model | statsmodels |
| Repeated measures, Friedman, equal variances | statsmodels and SciPy |
| Decomposition, stationarity | statsmodels (`STL`, `adfuller`, `kpss`) |
| Difference in differences, RFM, cohorts, rules | Calculation in the test |
| Weights of an action | A made series with a known effect |
| Rows for a comparison of two means | The table of Cohen: 64 rows for an effect of 0.5 |

## Window

- `analyze.test.tsx` compares the models of a forecast, uses another one and saves the table.
- `analyze.test.tsx` also finds a new question by its words and runs it.
- `fields.test.ts` checks that each new question starts with a correct suggestion.

## Limits

- The forecast does not use columns with a known future, for example a planned price.
- The comparison has a limit of 2 minutes. With many groups, Datara leaves out the slow models and tells it.
- A forecast has a maximum of 20 groups. The analyst joins or filters the others first.
- The ARIMA search is small: it compares a list of forms by their AIC.
- The rules have a maximum of 3 items.
- The questions about a cause need assumptions that the data cannot prove. Each answer has them.
- The tests use a mock of the chart. No test looked at the picture in the window.
