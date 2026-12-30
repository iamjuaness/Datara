"""Tests of the forecast laboratory (stage 32). The libraries and hand calculations give the numbers to compare."""

from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest
from test_research import ask

import forecasts
from forecasts import Past


@pytest.fixture
def random():
    return np.random.default_rng(3)


def months(count, start="2020-01-01"):
    return pd.date_range(start, periods=count, freq="MS")


def seasonal(random, count=48):
    t = np.arange(count)
    return 100 + t + 20 * np.sin(2 * np.pi * t / 12) + random.normal(0, 2, count)


def board(result):
    details = result["study"]["details"]
    return {row[0]: dict(zip(details["columns"], row)) for row in details["rows"]}


def kinds(result, kind):
    return [row for row in result["table"]["rows"] if row[1] == kind]


def test_a_seasonal_series_puts_a_seasonal_model_first(tmp_path, random):
    y = seasonal(random)
    result = ask(tmp_path, {"d": months(48), "v": y}, test="forecast", date="d", value="v", horizon=6)
    rows = result["study"]["details"]["rows"]
    assert rows[0][0] in ("holt_winters", "fourier", "theta", "seasonal_naive"), rows
    models = board(result)
    assert float(rows[0][1]) < float(models["naive"]["MAE"])
    assert sum("recommended" in row["Choice"] for row in models.values()) == 1
    # Croston does not fit, and the table tells why.
    assert models["croston"]["Choice"] == "left out" and "many zeros" in models["croston"]["Note"]
    # Each test predicts other periods, and only periods after its cut-off.
    dates = [row[0] for row in kinds(result, "backtest")]
    assert len(dates) == len(set(dates)) and dates == [f"{d:%Y-%m-%d}" for d in months(48)[-len(dates) :]]
    future = kinds(result, "forecast")
    assert [row[0] for row in future] == [f"{d:%Y-%m-%d}" for d in months(6, "2024-01-01")]
    assert all(float(low) <= float(v) <= float(high) for _, _, v, low, high, *_ in future)
    assert "season of 12 months" in result["conclusion"]


def test_the_leaderboard_has_the_errors_of_the_periods_that_the_model_did_not_see(tmp_path, random):
    y = np.round(seasonal(random), 6)
    result = ask(tmp_path, {"d": months(48), "v": y}, test="forecast", date="d", value="v", horizon=6, models=["naive", "seasonal_naive"])
    starts, h = forecasts.cuts_of(48, 6, 12)
    assert (starts, h) == ([30, 36, 42], 6)
    errors, scaled, percents, both = [], [], [], []
    for start in starts:
        scale = np.mean([abs(y[i] - y[i - 12]) for i in range(12, start)])
        for i in range(start, start + 6):
            predicted = y[i - 12]
            errors.append(y[i] - predicted)
            scaled.append(abs(errors[-1]) / scale)
            percents.append(abs(errors[-1] / y[i]) * 100)
            both.append(200 * abs(errors[-1]) / (abs(y[i]) + abs(predicted)))
    row = board(result)["seasonal_naive"]
    expected = [np.mean(np.abs(errors)), np.sqrt(np.mean(np.square(errors))), np.mean(percents), np.mean(both), np.mean(scaled)]
    assert [float(row[k]) for k in ("MAE", "RMSE", "MAPE (%)", "sMAPE (%)", "MASE")] == pytest.approx(expected, rel=1e-3)


def test_the_analyst_selects_another_model_of_the_table(tmp_path, random):
    # Without the trend, the last season is much better than the last value.
    frame = {"d": months(48), "v": seasonal(random) - np.arange(48)}
    result = ask(tmp_path, frame, test="forecast", date="d", value="v", horizon=3, models=["seasonal_naive"], choice="naive", level=80)
    models = board(result)
    assert models["naive"]["Choice"] == "selected" and models["seasonal_naive"]["Choice"] == "recommended"
    assert {row[2] for row in kinds(result, "forecast")} == {forecasts.text(frame["v"][-1], 8)}
    assert result["table"]["columns"][3:5] == ["Lower 80%", "Upper 80%"]
    assert "You selected the last value. Datara recommends the last season." == result["study"]["reason"]


def test_an_easy_model_wins_if_its_error_is_near(random):
    y = 50 + random.normal(0, 1, 60).cumsum()
    found = forecasts.compare_models(y, ["naive", "drift", "simple"], 1, (), 4, 95, True, float("inf"))
    lowest = min(found.scores.values(), key=lambda s: s["mae"])["mae"]
    first = next(name for name in ("naive", "drift", "simple") if found.scores[name]["mae"] <= lowest * 1.05)
    assert found.recommended == first


def past(y, h=5, season=12):
    return Past(np.asarray(y, dtype=float), h, season, (float(season),) if season > 1 else (), {})


def test_the_simple_models_have_the_formulas_of_the_books(random):
    y = random.normal(10, 2, 30)
    mean, spread = forecasts.naive(past(y))
    sigma = np.sqrt(np.mean(np.diff(y) ** 2))
    assert mean == pytest.approx([y[-1]] * 5) and spread == pytest.approx(sigma * np.sqrt([1, 2, 3, 4, 5]))
    mean, spread = forecasts.seasonal_naive(past(y, 14))
    assert mean == pytest.approx([*y[-12:], y[-12], y[-11]])
    assert spread[12] / spread[0] == pytest.approx(np.sqrt(2))
    mean, _ = forecasts.drift(past(y))
    assert mean[4] == pytest.approx(y[-1] + 5 * (y[-1] - y[0]) / 29)
    # 0, 0, 4, 0, 8, 6 with a rate of 0.1: the size 4, 4.4, 4.56 and the gap 3, 2.9, 2.71.
    mean, _ = forecasts.croston(past([0, 0, 4, 0, 8, 6]))
    assert mean == pytest.approx([0.95 * 4.56 / 2.71] * 5)
    with pytest.raises(forecasts.Unfit, match="many zeros"):
        forecasts.croston(past(y))


def test_the_other_models_give_the_numbers_of_the_libraries(random):
    from sklearn.linear_model import Ridge
    from statsmodels.tsa.arima.model import ARIMA
    from statsmodels.tsa.exponential_smoothing.ets import ETSModel
    from statsmodels.tsa.forecasting.theta import ThetaModel
    from statsmodels.tsa.holtwinters import ExponentialSmoothing

    y = seasonal(random)
    smooth = ExponentialSmoothing(y, trend="add", damped_trend=True, seasonal="add", seasonal_periods=12, initialization_method="estimated").fit()
    assert forecasts.smoothing(past(y), True, "add")[0] == pytest.approx(smooth.forecast(5))
    percent = ExponentialSmoothing(y, trend="add", damped_trend=True, seasonal="mul", seasonal_periods=12, initialization_method="estimated").fit()
    assert forecasts.smoothing(past(y), True, "mul")[0] == pytest.approx(percent.forecast(5))
    theta = ThetaModel(y, period=12).fit()
    mean, spread = forecasts.theta(past(y))
    assert mean == pytest.approx(np.asarray(theta.forecast(5)))
    assert mean - 1.959964 * spread == pytest.approx(np.asarray(theta.prediction_intervals(5))[:, 0])

    p = past(y)
    mean, spread = forecasts.arima(p)
    order, (sar, sd, sma), trend = p.memo["arima"][0]
    assert sd == 1
    direct = ARIMA(y, order=order, seasonal_order=(sar, sd, sma, 12), trend=trend).fit(method_kwargs={"maxiter": 50}).get_forecast(5)
    assert mean == pytest.approx(direct.predicted_mean) and spread == pytest.approx(direct.se_mean)

    p = past(y)
    mean, _ = forecasts.ets(p)
    error, trend, season = p.memo["ets"][0]
    assert season is not None
    assert mean == pytest.approx(np.asarray(ETSModel(y, error=error, trend=trend, damped_trend=trend is not None, seasonal=season, seasonal_periods=12).fit(disp=0, maxiter=200).forecast(5)))

    # The waves with the ridge regression, without the pipeline.
    x = forecasts.fourier_columns(48, 5, (12.0,))
    scaled = (x - x[:48].mean(axis=0)) / x[:48].std(axis=0)
    fits = [Ridge(alpha).fit(scaled[:48], y).predict(scaled[48:]) for alpha in np.logspace(-3, 4, 15)]
    assert min(np.abs(fit - forecasts.fourier(past(y))[0]).max() for fit in fits) < 1e-6


def test_the_trees_learn_a_season(random):
    t = np.arange(120)
    y = 50 + 10 * np.sin(2 * np.pi * t / 7) + random.normal(0, 0.5, 120)
    mean, _ = forecasts.boosting(past(y, 7, 7))
    assert np.abs(mean - (50 + 10 * np.sin(2 * np.pi * np.arange(120, 127) / 7))).mean() < 3
    with pytest.raises(forecasts.Unfit):
        forecasts.boosting(past(y[:30], 7, 7))


def test_many_zeros_make_an_empty_period_zero_and_croston_possible(tmp_path, random):
    days = pd.date_range("2025-01-01", periods=200, freq="D")
    sold = random.random(200) < 0.3
    sold[[0, -1]] = True
    result = ask(tmp_path, {"d": days[sold], "v": random.integers(1, 6, sold.sum()).astype(float)}, test="forecast", date="d", value="v", horizon=14, period="day", models=["simple", "croston"])
    assert "Datara used 0" in next(a["detail"] for a in result["study"]["assumptions"] if a["name"] == "The empty periods")
    assert board(result)["croston"]["MAE"]
    # The past was never less than 0, so the interval is not either.
    assert all(float(row[3]) >= 0 for row in kinds(result, "forecast"))
    line = ask(tmp_path, {"d": days[sold], "v": [2.0] * sold.sum()}, test="forecast", date="d", value="v", horizon=2, period="day", models=["naive"], gaps="interpolate")
    assert {row[2] for row in kinds(line, "history")} == {"2"}


def test_an_incomplete_last_period_stays_out(tmp_path):
    days = pd.date_range("2023-01-01", "2024-12-10", freq="D")
    frame = {"d": days, "v": [1.0] * len(days)}
    common = {"test": "forecast", "date": "d", "value": "v", "horizon": 2, "period": "month", "models": ["naive"]}
    result = ask(tmp_path, frame, **common)
    assert [row[0] for row in kinds(result, "forecast")] == ["2024-12-01", "2025-01-01"]
    assert [row[2] for row in kinds(result, "forecast")] == ["30", "30"]
    kept = ask(tmp_path, frame, **common, last_period="keep")
    assert kinds(kept, "forecast")[0][:3] == ["2025-01-01", "forecast", "10"]
    assert kept["checks"]["The last period is complete"] is False
    whole = ask(tmp_path, {"d": days[:-10], "v": [1.0] * (len(days) - 10)}, **common)
    assert whole["checks"]["The last period is complete"] is True


@pytest.mark.parametrize(("aggregation", "first"), [("sum", "30"), ("mean", "3.75"), ("last", "9"), ("count", "8")])
def test_the_function_joins_the_rows_of_a_period(tmp_path, aggregation, first):
    # Each month has 4 days with 1 and 5, and then one with 9 at the end.
    dates = [d + pd.Timedelta(days=k) for d in months(12) for k in range(8)]
    values = [1.0, 5.0, 1.0, 5.0, 1.0, 5.0, 3.0, 9.0] * 12
    result = ask(tmp_path, {"d": dates, "v": values}, test="forecast", date="d", value="v", horizon=1, period="month", aggregation=aggregation, models=["naive"])
    assert kinds(result, "history")[0][2] == first


def test_each_group_has_its_own_series(tmp_path):
    frame = pd.concat([pd.DataFrame({"d": months(20), "g": name, "v": float(i)}) for i, name in enumerate(f"g{k:02}" for k in range(22))])
    frame = pd.concat([frame, pd.DataFrame({"d": months(4), "g": "g05", "v": 0.0})])
    result = ask(tmp_path, frame, test="forecast", date="d", value="v", horizon=2, models=["naive", "drift"], group="g")
    ahead = kinds(result, "forecast")
    assert len({row[5] for row in ahead}) == 20 and len(ahead) == 40
    assert {(row[5], row[2]) for row in ahead} >= {("g05", "5"), ("g07", "7")}
    assert any("left out 2" in limit for limit in result["study"]["limits"])
    assert board(result)["naive"]["Choice"] == "recommended in 20 of 20"


def test_the_time_limit_leaves_out_the_slow_models(tmp_path, random, monkeypatch):
    monkeypatch.setattr(forecasts, "TIME_LIMIT", 0.0)
    result = ask(tmp_path, {"d": months(40), "v": seasonal(random, 40)}, test="forecast", date="d", value="v", horizon=3)
    assert board(result)["holt_winters"]["Note"] == "The time limit came before this model."
    assert any(limit.startswith("The limit is 0 seconds. Datara left out") for limit in result["study"]["limits"])
    assert len(kinds(result, "forecast")) == 3


def test_the_period_and_the_errors_of_a_forecast(tmp_path):
    hours = pd.date_range("2025-01-01", periods=60, freq="h")
    result = ask(tmp_path, {"d": hours, "v": range(60)}, test="forecast", date="d", value="v", horizon=1, models=["drift"], season=1)
    assert kinds(result, "forecast")[0][:3] == ["2025-01-03 12:00", "forecast", "60"]
    good = {"test": "forecast", "date": "d", "value": "v", "horizon": 3}
    assert "10 or more different dates" in ask(tmp_path, {"d": months(5), "v": range(5)}, **good)
    assert "does not contain dates" in ask(tmp_path, {"d": ["x"] * 20, "v": range(20)}, **good)
    assert "interval must be" in ask(tmp_path, {"d": months(20), "v": range(20)}, **good, level=50)
    assert "`x` is not known" in ask(tmp_path, {"d": months(20), "v": range(20)}, **good, models=["x"])


def test_decomposition_gives_the_parts_of_stl(tmp_path, random):
    from statsmodels.tsa.seasonal import STL

    t = np.arange(48)
    y = 100 + t + 20 * np.sin(2 * np.pi * t / 12) + random.normal(0, 0.3, 48)
    y[40] += 60
    result = ask(tmp_path, {"d": months(48), "v": y}, test="decomposition", date="d", value="v")
    parts = STL(y, period=12, robust=True).fit()
    table = np.array([[float(v) for v in row[1:]] for row in result["table"]["rows"]])
    assert table[:, 1] == pytest.approx(parts.trend, rel=1e-4) and table[:, 2] == pytest.approx(parts.seasonal, abs=1e-3)
    assert table[:, 1:].sum(axis=1) == pytest.approx(y, rel=1e-4)
    # The sine is highest in the fourth month of the season and lowest in the tenth one.
    assert "highest in April and lowest in October" in result["conclusion"]
    assert "2023-05-01" in result["conclusion"]
    assert "2 complete seasons" in ask(tmp_path, {"d": months(20), "v": y[:20]}, test="decomposition", date="d", value="v")


def test_stationarity_uses_the_two_tests(tmp_path, random):
    from statsmodels.tsa.stattools import acf, adfuller, kpss

    noise, walk = random.normal(0, 1, 120), random.normal(0, 1, 120).cumsum()
    stable = ask(tmp_path, {"d": months(120), "v": noise}, test="stationarity", date="d", value="v")
    assert stable["conclusion"].startswith("The series is stationary")
    result = ask(tmp_path, {"d": months(120), "v": walk}, test="stationarity", date="d", value="v")
    assert result["conclusion"].startswith("The series is not stationary")
    assert result["numbers"]["ADF p-value"] == pytest.approx(adfuller(walk)[1])
    assert result["numbers"]["KPSS statistic"] == pytest.approx(kpss(walk, regression="c", nlags="auto")[0])
    assert float(result["table"]["rows"][0][1]) == pytest.approx(acf(walk)[1], rel=1e-3)


def test_the_backtest_does_not_use_a_later_period(random):
    y = seasonal(random)
    later = y.copy()
    later[42:] += 500
    names = ["naive", "seasonal_naive", "drift", "simple", "theta", "blend"]
    one, two = (forecasts.compare_models(v, names, 12, (12.0,), 6, 95, False, float("inf")) for v in (y, later))
    assert one.starts == [30, 36, 42]
    for name, trial in one.trials.items():
        assert two.trials[name].means == pytest.approx(trial.means), name
    # A line across a cut-off has the value after it.
    filled = np.zeros(48, dtype=bool)
    filled[28:30] = True
    assert list(forecasts.past_of(y, filled, 30)[-3:]) == [y[27]] * 3


def test_the_coverage_uses_only_the_earlier_errors():
    trial = forecasts.Trial(np.zeros((2, 1)), np.ones((2, 1)))
    # The first error is 3 spreads. The second cut-off knows it, and the first one does not know the second.
    scores = forecasts.scores_of(trial, np.array([[3.0], [2.5]]), np.ones(2), 95)
    assert scores["coverage"] == 50


def test_a_constant_group_does_not_lower_the_mean_mase(tmp_path, random):
    frame = pd.concat([pd.DataFrame({"d": months(30), "g": "flat", "v": 5.0}), pd.DataFrame({"d": months(30), "g": "moves", "v": seasonal(random, 30)})])
    result = ask(tmp_path, frame, test="forecast", date="d", value="v", horizon=2, models=["naive"], group="g")
    assert result["numbers"]["Mean MASE"] == pytest.approx(float(board(result)["naive"]["MASE"] or "nan"), rel=1e-3, nan_ok=True)


def test_the_reason_of_a_left_out_model_uses_the_singular_for_one_season():
    short = SimpleNamespace(season=12, y=[0.0] * 5)
    for times, words in ((1, "1 complete season of 12"), (2, "2 complete seasons of 12")):
        with pytest.raises(forecasts.Unfit, match=words):
            forecasts.needs_season(short, times)
