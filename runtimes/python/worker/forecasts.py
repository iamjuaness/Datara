"""The forecast laboratory and the questions about one series of time (stage 32).

Each model predicts periods that it did not see, from several earlier dates. The table of the errors
tells which model to use. The analyst can select another one.
"""

from __future__ import annotations

import math
import time
from typing import Any, NamedTuple

from common import ALPHA, UserError, metric, p_text, percent, text, total_text
from research import MAX_CURVE_POINTS, answer, as_labels, as_numbers, assumption, blank_limit, effect_of, size_name

MAX_HORIZON = 365
MIN_POINTS = 10
MAX_SERIES = 20
# The slow models need many minutes with a longer history, and the old periods tell little.
MAX_HISTORY = 1500
MAX_SHOWN = 200
MAX_CUTS = 5
# Each cut-off of each series fits each model again.
CUTS_OF_MANY = 3
MANY = 5
# The seconds for all the models of all the series.
TIME_LIMIT = 120.0
# A model with an error this near to the best one is as good as it.
NEAR = 1.05
Z = {80: 1.281552, 90: 1.644854, 95: 1.959964}
# The pandas name, the usual season, and the seasons of the model with components, in periods.
PERIODS: dict[str, tuple[str, int, tuple[float, ...]]] = {
    "hour": ("h", 24, (24, 168)),
    "day": ("D", 7, (7, 365.25)),
    "week": ("W-SUN", 52, (52.18,)),
    "month": ("M", 12, (12,)),
    "quarter": ("Q", 4, (4,)),
    "year": ("Y", 1, ()),
}
# The longest median step between two dates, in days, for each period.
STEPS = ((1.5, "day"), (8.0, "week"), (32.0, "month"), (93.0, "quarter"), (367.0, "year"))
TOTALS = ("sum", "count")


class Series(NamedTuple):
    """The values of the periods, without blanks."""

    dates: Any
    values: Any
    # True where the period had no rows, and a line between the values around it gave the number.
    filled: Any


class Data(NamedTuple):
    series: dict[str, Series]
    unit: str
    season: int
    checks: list[dict[str, Any]]
    limits: list[str]


def period_of(dates) -> tuple[str, str]:
    """Selects the period from the usual step between two dates."""
    import numpy as np

    unique = np.sort(dates.unique())
    if len(unique) < MIN_POINTS:
        raise UserError(f"The forecast needs {MIN_POINTS} or more different dates.")
    steps = np.diff(unique) / np.timedelta64(1, "D")
    step, span = float(np.median(steps)), float((unique[-1] - unique[0]) / np.timedelta64(1, "D"))
    if step < 0.75:
        return ("day", "The dates have hours, and the history is longer than 60 days.") if span > 60 else ("hour", "The dates have hours.")
    unit = next((name for limit, name in STEPS if step <= limit), None)
    if unit is None:
        raise UserError("The dates are more than one year apart.")
    return unit, f"The usual step between two dates is one {unit}."


def last_is_incomplete(dates, periods) -> bool | None:
    """Tells if the last date is too far from the end of its period, compared with the other periods."""
    import numpy as np

    last = dates.groupby(periods).max()
    if len(last) < 4:
        return None
    gaps = (last.index.end_time - last.to_numpy()).total_seconds().to_numpy()
    step = float(np.median(np.diff(np.sort(dates.unique())) / np.timedelta64(1, "s")))
    return bool(gaps[-1] > np.quantile(gaps[:-1], 0.95) + step)


def fill_of(gaps: str, aggregation: str, empty: float, rows_each: float, has_zero: bool) -> tuple[str, str]:
    """Tells what a period without rows is: zero, or a number that nobody wrote."""
    if gaps in ("zero", "interpolate"):
        return gaps, "You selected it."
    if gaps != "auto":
        raise UserError(f"The option `{gaps}` for the empty periods is not known.")
    if aggregation == "count":
        return "zero", "A period without rows has a count of 0."
    if aggregation != "sum":
        return "interpolate", "A period without rows has no value, and it is not 0."
    if has_zero:
        return "interpolate", "The data write the zeros, so an empty period is a missing value."
    if rows_each > 1:
        return "zero", "The periods have many rows, so a period without rows had no activity."
    if empty >= 0.3:
        return "zero", "Many periods have no rows, so the activity is not continuous."
    return "interpolate", "Almost all the periods have one row, so an empty period is a missing value."


def read_series(frame, date: str, value: str, period="auto", aggregation="sum", season=None, gaps="auto", last_period="auto", group=None) -> Data:
    """Joins the rows of each period, and gives one series for each group."""
    import pandas as pd

    values = frame[value].notna().astype(float).where(frame[value].notna()) if aggregation == "count" else as_numbers(frame, value)
    rows = pd.DataFrame({"value": values, "group": as_labels(frame[group]) if group else "", "date": frame[date]}).dropna(subset=["date", "group"])
    try:
        rows["date"] = pd.to_datetime(rows["date"])
        if rows["date"].dt.tz is not None:
            rows["date"] = rows["date"].dt.tz_localize(None)
    except (ValueError, TypeError, AttributeError) as error:
        raise UserError(f"The column `{date}` does not contain dates.") from error
    # A row with a date and a blank value shows that the period exists, but it gives no value.
    known = rows.dropna(subset=["value"])
    reason = "You selected it."
    if period == "auto":
        period, reason = period_of(known["date"])
    if period not in PERIODS:
        raise UserError(f"The period `{period}` is not known.")
    freq, usual, _ = PERIODS[period]
    if season is not None and not 0 <= season <= 400:
        raise UserError("The season must be from 1 to 400 periods.")
    season = usual if season is None else max(1, season)
    limits = blank_limit(len(frame), len(known))
    checks = [assumption("The period", True, f"One {period}. {reason}")]

    known = known.assign(period=known["date"].dt.to_period(freq))
    incomplete = last_is_incomplete(known["date"], known["period"])
    if last_period not in ("auto", "keep", "drop"):
        raise UserError(f"The option `{last_period}` for the last period is not known.")
    end = known["period"].max()
    drop = last_period == "drop" or (last_period == "auto" and bool(incomplete))
    if drop:
        known = known[known["period"] < end]
        why = "Its last date is far from its end." if incomplete else "You selected it."
        checks.append(assumption("The last period is complete", None, f"Datara left out the last {period} ({end.start_time:%Y-%m-%d}). {why}"))
        end = end - 1
    elif incomplete:
        checks.append(assumption("The last period is complete", False, f"The last {period} ({end.start_time:%Y-%m-%d}) ends before the usual date. Leave it out."))
    else:
        checks.append(assumption("The last period is complete", incomplete if incomplete is None else True, "Its last date is as near to its end as in the other periods." if incomplete is False else "The history is too short to know it."))

    names = known["group"].value_counts().index
    if len(names) > MAX_SERIES:
        limits.append(f"Datara used the {MAX_SERIES} groups with the most rows, and left out {len(names) - MAX_SERIES}.")
        names = names[:MAX_SERIES]
        known = known[known["group"].isin(names)]
    functions = {"sum": "sum", "mean": "mean", "last": "last", "count": "sum"}
    if aggregation not in functions:
        raise UserError(f"The function `{aggregation}` is not known.")
    table = known.sort_values("date", kind="stable").groupby(["group", "period"])["value"].agg([functions[aggregation], "size"])
    blank = set(zip(rows["group"], rows["date"].dt.to_period(freq)))
    found, empties, total = {}, 0, 0
    grids = {}
    for name in names:
        part = table.loc[name]
        grid = pd.period_range(part.index.min(), end, freq=freq)
        grids[name] = (part, grid)
        total += len(grid)
        empties += len(grid) - len(part)
    if total > 1_000_000:
        raise UserError("The history has too many periods. Select a longer period.")
    fill, why = fill_of(gaps, aggregation, empties / max(1, total), float(table["size"].median()), bool((known["value"] == 0).any()))
    short = []
    for name, (part, grid) in grids.items():
        series = part.iloc[:, 0].reindex(grid)
        if fill == "zero":
            # A row with a blank value is not a period without activity.
            series[[p for p in series.index[series.isna()] if (name, p) not in blank]] = 0.0
        filled = series.isna().to_numpy()[-MAX_HISTORY:]
        series = series.interpolate("linear", limit_direction="both").iloc[-MAX_HISTORY:]
        if len(series) < MIN_POINTS:
            short.append(str(name))
            continue
        found[str(name)] = Series(series.index.start_time, series.to_numpy(dtype=float), filled)
        if len(grid) > MAX_HISTORY:
            limits.append(f"Datara used the last {MAX_HISTORY} {period}s{f' of {name}' if group else ''}. The older ones tell little about the future.")
    if not found:
        raise UserError(f"The forecast needs {MIN_POINTS} or more {period}s of history.")
    if short:
        limits.append(f"These groups have less than {MIN_POINTS} {period}s, so Datara left them out: {', '.join(short)}.")
    if empties:
        checks.append(assumption("The empty periods", None, f"{empties} of {total} {period}s have no rows. Datara used {'0' if fill == 'zero' else 'a line between the values around them'}. {why}"))
    return Data(found, period, season, checks, limits)


# The models. Each one gets the past values and gives the next `h` values and their standard errors.


class Unfit(Exception):
    """The data do not fit the model. The table shows the reason."""


class Past(NamedTuple):
    y: Any
    h: int
    season: int
    # The seasons in periods for the model with components. A season can be a part of a period longer.
    seasons: tuple[float, ...]
    # The form that a search selected, so the next dates do not repeat the search.
    memo: dict[str, Any]
    # The moment when a search stops, and uses the best form that it has.
    until: float = math.inf


def known_form(p: Past, model: str):
    """The form of an earlier search. With half more history, a new search can find a better one."""
    form, length = p.memo.get(model, (None, 0))
    return form if form and len(p.y) < 1.5 * length else None


def steps_of(h: int):
    import numpy as np

    return np.arange(1, h + 1)


def spread_of(errors, lost: int = 0) -> float:
    import numpy as np

    return math.sqrt(float(np.sum(np.square(errors))) / max(1, len(errors) - lost))


def naive(p: Past):
    import numpy as np

    return np.full(p.h, p.y[-1]), spread_of(np.diff(p.y)) * np.sqrt(steps_of(p.h))


def needs_season(p: Past, times: int) -> None:
    if p.season < 2:
        raise Unfit("The series has no season.")
    if len(p.y) < times * p.season + (times == 1):
        raise Unfit(f"It needs {times} complete season{"s" if times > 1 else ""} of {p.season} periods before the first test.")


def seasonal_naive(p: Past):
    import numpy as np

    needs_season(p, 1)
    m, steps = p.season, steps_of(p.h)
    return p.y[-m:][(steps - 1) % m], spread_of(p.y[m:] - p.y[:-m]) * np.sqrt((steps - 1) // m + 1)


def drift(p: Past):
    import numpy as np

    n, steps = len(p.y), steps_of(p.h)
    slope = (p.y[-1] - p.y[0]) / (n - 1)
    return p.y[-1] + slope * steps, spread_of(np.diff(p.y) - slope, 1) * np.sqrt(steps * (1 + steps / (n - 1)))


def smoothing(p: Past, trend: bool, seasonal: str | None = None):
    import numpy as np
    from statsmodels.tsa.holtwinters import ExponentialSmoothing

    if seasonal:
        needs_season(p, 2)
    if seasonal == "mul" and p.y.min() <= 0:
        raise Unfit("It needs values that are all more than 0.")
    fit = ExponentialSmoothing(
        p.y,
        trend="add" if trend else None,
        damped_trend=trend,
        seasonal=seasonal,
        seasonal_periods=p.season if seasonal else None,
        # The search of 52 first values is slow, and it does not make the forecast better.
        initialization_method="estimated" if p.season <= 24 or not seasonal else "heuristic",
    ).fit()
    paths = np.asarray(fit.simulate(p.h, anchor="end", repetitions=500, error="mul" if seasonal == "mul" else "add", rng=np.random.default_rng(0)))
    return np.asarray(fit.forecast(p.h)), paths.reshape(p.h, -1).std(axis=1)


def ets(p: Past):
    import numpy as np
    from statsmodels.tsa.exponential_smoothing.ets import ETSModel

    m = p.season if 2 <= p.season <= 24 and len(p.y) >= 2 * p.season else None
    form = known_form(p, "ets")
    kinds = [("add", None), *([("add", "add")] if m else []), *([("mul", "mul")] if m and p.y.min() > 0 else [])]
    best = None
    for error, trend, season in [form] if form else [(error, trend, season) for error, season in kinds for trend in (None, "add")]:
        if best and time.monotonic() > p.until:
            break
        try:
            fit = ETSModel(p.y, error=error, trend=trend, damped_trend=trend is not None, seasonal=season, seasonal_periods=m if season else None).fit(disp=0, maxiter=200)
        except (ValueError, np.linalg.LinAlgError):
            continue
        if math.isfinite(fit.aic) and (best is None or fit.aic < best[0]):
            best = (fit.aic, fit, (error, trend, season))
    if best is None:
        raise Unfit("The search found no solution.")
    if not form:
        p.memo["ets"] = (best[2], len(p.y))
    paths = np.asarray(best[1].simulate(p.h, anchor="end", repetitions=500, rng=np.random.default_rng(0)))
    return np.asarray(best[1].forecast(p.h)), paths.reshape(p.h, -1).std(axis=1)


def differences(y, m: int) -> tuple[int, int]:
    """How many differences make the series stable: the usual one, and the one with the last season."""
    import numpy as np
    from statsmodels.tsa.seasonal import STL
    from statsmodels.tsa.stattools import kpss

    seasonal = 0
    if m > 1:
        parts = STL(y, period=m).fit()
        whole = np.var(parts.seasonal + parts.resid)
        # The usual limit of the strength of a season.
        seasonal = int(whole > 0 and 1 - np.var(parts.resid) / whole > 0.64)
        y = y[m:] - y[:-m] if seasonal else y
    usual = 0
    while usual < 2 - seasonal and np.ptp(y) > 0 and kpss(y, regression="c", nlags="auto")[1] < ALPHA:
        y, usual = np.diff(y), usual + 1
    return usual, seasonal


def arima(p: Past):
    import numpy as np
    from statsmodels.tsa.arima.model import ARIMA

    # A long season makes a state with thousands of numbers.
    m = p.season if 2 <= p.season <= 24 and len(p.y) >= 2 * p.season + 5 else 1

    form = known_form(p, "arima")
    if form is None:
        d, seasonal = differences(p.y, m)
        # The search uses the differences, because the complete model is much slower. The AIC compares only forms with the same ones.
        change = np.diff(p.y[m:] - p.y[:-m] if seasonal else p.y, d)
        tried: dict[tuple[int, int, int, int], float] = {}

        def score(key):
            if key not in tried:
                ar, ma, sar, sma = key
                try:
                    model = ARIMA(change, order=(ar, 0, ma), seasonal_order=(sar, 0, sma, m if sar or sma else 0), trend="c" if d + seasonal < 2 else "n")
                    tried[key] = float(model.fit(method_kwargs={"maxiter": 50}).aic)
                except (ValueError, np.linalg.LinAlgError):
                    tried[key] = math.inf
            return tried[key]

        both = 1 if m > 1 else 0
        best = min([(1, 1, 0, both), (0, 0, 0, 0), (1, 0, both, 0), (0, 1, 0, both)], key=score)
        # The search goes to the best neighbor, and stops at the first form without a better one.
        while len(tried) < 16 and time.monotonic() < p.until:
            ar, ma, sar, sma = best
            near = [(ar + 1, ma, sar, sma), (ar - 1, ma, sar, sma), (ar, ma + 1, sar, sma), (ar, ma - 1, sar, sma), (ar, ma, 1 - sar, sma), (ar, ma, sar, 1 - sma)]
            near = [k for k in near if 0 <= k[0] <= 3 and 0 <= k[1] <= 3 and (m > 1 or k[2] + k[3] == 0)]
            top = min(near, key=score)
            if score(top) >= score(best):
                break
            best = top
        if not math.isfinite(score(best)):
            raise Unfit("The search found no solution.")
        form = ((best[0], d, best[1]), (best[2], seasonal, best[3]), ("c", "t", "n")[d + seasonal])
        p.memo["arima"] = (form, len(p.y))
    order, (sar, sd, sma), trend = form
    model = ARIMA(p.y, order=order, seasonal_order=(sar, sd, sma, m if sar or sd or sma else 0), trend=trend)
    result = model.fit(method_kwargs={"maxiter": 50}).get_forecast(p.h)
    return np.asarray(result.predicted_mean), np.asarray(result.se_mean)


def theta(p: Past):
    import numpy as np
    from statsmodels.tsa.forecasting.theta import ThetaModel

    seasonal = p.season > 1 and len(p.y) >= 2 * p.season
    fit = ThetaModel(p.y, period=p.season if seasonal else 1, deseasonalize=seasonal).fit()
    interval = fit.prediction_intervals(p.h, alpha=0.05).to_numpy()
    return np.asarray(fit.forecast(p.h)), (interval[:, 1] - interval[:, 0]) / (2 * Z[95])


def fourier_columns(n: int, h: int, seasons):
    """The trend with some changes of direction, and the waves of each season."""
    import numpy as np

    t = np.arange(n + h, dtype=float)
    columns = [t / n, *[np.clip(t - at, 0, None) / n for at in np.linspace(0, 0.8 * n, 7)[1:-1]]]
    for season in seasons:
        # With less than two seasons, the waves would repeat the noise.
        if season >= 2 and n >= 2 * season:
            for k in range(1, min(int(season // 2), 10) + 1):
                columns.append(np.cos(2 * np.pi * k * t / season))
                # The last sine of an even season is always 0. Its rounding errors would look like a trend after the scale.
                if 2 * k != season:
                    columns.append(np.sin(2 * np.pi * k * t / season))
    return np.column_stack(columns)


def fourier(p: Past):
    import numpy as np
    from sklearn.linear_model import RidgeCV
    from sklearn.pipeline import make_pipeline
    from sklearn.preprocessing import StandardScaler

    n = len(p.y)
    x = fourier_columns(n, p.h, p.seasons)
    model = make_pipeline(StandardScaler(), RidgeCV(np.logspace(-3, 4, 15))).fit(x[:n], p.y)
    return model.predict(x[n:]), np.full(p.h, spread_of(p.y - model.predict(x[:n]), min(x.shape[1], n // 2)))


def boosting(p: Past):
    import numpy as np
    from sklearn.ensemble import GradientBoostingRegressor

    m = p.season if p.season <= 60 else 1
    lags = sorted({*range(1, min(max(m, 6), 14) + 1), m})
    size = max(lags)
    if len(p.y) < max(40, 3 * size):
        raise Unfit(f"It needs {max(40, 3 * size)} periods before the first test.")

    def features(windows, places):
        # A tree cannot give a value outside its past, so the model learns the distance to the recent level.
        level = windows.mean(axis=1)
        return np.column_stack([windows[:, [-lag for lag in lags]] - level[:, None], places % m]), level

    x, level = features(np.lib.stride_tricks.sliding_window_view(p.y, size)[:-1], np.arange(size, len(p.y)))
    target = p.y[size:] - level
    model = GradientBoostingRegressor(n_estimators=100, max_depth=3, subsample=0.8, random_state=0).fit(x, target)
    past = list(p.y[-size:])
    for step in range(p.h):
        row, middle = features(np.array([past[-size:]]), np.array([len(p.y) + step]))
        past.append(float(model.predict(row)[0] + middle[0]))
    return np.array(past[size:]), np.full(p.h, spread_of(target - model.predict(x)))


def croston(p: Past):
    """The size of a demand and the time between two demands, with the correction of Syntetos and Boylan."""
    import numpy as np

    zero = float((p.y == 0).mean())
    if p.y.min() < 0 or zero < 0.2:
        raise Unfit(f"It is for series with many zeros, and {percent(zero)} of the periods are 0.")
    places = np.flatnonzero(p.y)
    if len(places) < 2:
        raise Unfit("The series has less than two values that are not 0.")
    size, gap, rate = p.y[places[0]], float(places[0] + 1), 0.1
    for before, place in zip(places, places[1:]):
        size += rate * (p.y[place] - size)
        gap += rate * (place - before - gap)
    mean = (1 - rate / 2) * size / gap
    return np.full(p.h, mean), np.full(p.h, spread_of(p.y - mean))


# From the simplest model to the most complex one, with the name in a sentence.
MODELS: dict[str, tuple[str, Any]] = {
    "naive": ("the last value", naive),
    "seasonal_naive": ("the last season", seasonal_naive),
    "drift": ("the mean change", drift),
    "simple": ("simple smoothing", lambda p: smoothing(p, False)),
    "croston": ("Croston (SBA)", croston),
    "theta": ("Theta", theta),
    "fourier": ("trend and waves", fourier),
    "holt": ("Holt smoothing", lambda p: smoothing(p, True)),
    "holt_winters": ("Holt-Winters", lambda p: smoothing(p, True, "add")),
    "holt_winters_mul": ("Holt-Winters with a season in percent", lambda p: smoothing(p, True, "mul")),
    "ets": ("ETS", ets),
    "arima": ("ARIMA", arima),
    "boosting": ("trees with past values", boosting),
}
BLEND = "blend"
BLEND_NAME = "the mean of the best models"
AUTOMATIC = ["naive", "seasonal_naive", "drift", "simple", "croston", "theta", "fourier", "holt", "holt_winters", BLEND]
SEASONAL = ("seasonal_naive", "holt_winters", "holt_winters_mul")


def label_of(model: str) -> str:
    return BLEND_NAME if model == BLEND else MODELS[model][0]


class Trial(NamedTuple):
    """What a model predicted for each cut-off: the values and the standard errors."""

    means: Any
    spreads: Any


class Round(NamedTuple):
    """The comparison of the models for one series."""

    trials: dict[str, Trial]
    scores: dict[str, dict[str, float | None]]
    out: dict[str, str]
    recommended: str
    # The place of the first period that each cut-off predicts.
    starts: list[int]
    h: int


def cuts_of(n: int, horizon: int, season: int, most: int = MAX_CUTS) -> tuple[list[int], int]:
    """The cut-offs. Each one predicts other periods, so each period has one prediction."""
    # Two complete seasons let a model learn the season.
    first = 2 * season + 1 if season > 1 and n >= 2 * season + 1 + max(3, season // 4) else max(6, n // 2)
    h = min(horizon, max(1, (n - first) // 3))
    count = max(1, min(most, (n - first) // h))
    return [n - h * (count - i) for i in range(count)], h


def scores_of(trial: Trial, actual, scales, level: int) -> dict[str, float | None]:
    """The errors of the periods that the model did not see. MASE is the error in units of the error of the last season."""
    import numpy as np

    errors = actual - trial.means
    size = np.abs(errors)
    nonzero = actual != 0
    both = np.abs(actual) + np.abs(trial.means)
    good = scales > 0
    # The errors of the earlier cut-offs give the width of an interval, so the coverage is honest.
    widths = np.array([width_of(trial, actual, list(range(i))) for i in range(len(errors))])
    return {
        "mae": float(size.mean()),
        "rmse": float(np.sqrt((errors**2).mean())),
        "mape": float((size[nonzero] / np.abs(actual[nonzero])).mean() * 100) if nonzero.any() else None,
        "smape": float(np.divide(2 * size, both, out=np.zeros_like(size), where=both > 0).mean() * 100),
        "mase": float((size[good] / scales[good, None]).mean()) if good.any() else None,
        "coverage": float((size <= Z[level] * trial.spreads * widths[:, None] + 1e-12).mean() * 100),
    }


def width_of(trial: Trial, actual, cuts: list[int]) -> float:
    """Makes the interval wider if the real errors were larger than the errors that the model expects."""
    import numpy as np

    if not cuts:
        return 1.0
    spreads = np.maximum(trial.spreads[cuts], 1e-12)
    return max(1.0, math.sqrt(float(np.mean(((actual[cuts] - trial.means[cuts]) / spreads) ** 2))))


def best_of(errors: dict[str, float], count: int = 3) -> list[str]:
    return sorted(errors, key=lambda name: errors[name])[:count]


def past_of(y, filled, start: int):
    """The history before a cut-off. A line that ends after the cut-off would show the future, so the last value stays."""
    import numpy as np

    past = y[:start]
    if filled is None or not filled[start - 1]:
        return past
    last = np.flatnonzero(~filled[:start])[-1]
    past = past.copy()
    past[last + 1 :] = past[last]
    return past


def compare_models(y, names: list[str], season: int, seasons, horizon: int, level: int, floor: bool, deadline: float, most: int = MAX_CUTS, filled=None) -> Round:
    """Predicts from each cut-off with each model, and recommends the simplest model near the best one."""
    import numpy as np

    starts, h = cuts_of(len(y), horizon, season, most)
    actual = np.array([y[start : start + h] for start in starts])
    step = season if season > 1 and starts[0] > season else 1
    pasts = [past_of(y, filled, start) for start in starts]
    scales = np.array([np.abs(past[step:] - past[:-step]).mean() for past in pasts])
    trials, out = {}, {}
    for name in MODELS:
        if name not in names:
            continue
        means, spreads, memo = [], [], {}
        try:
            for past in pasts:
                # The first models are fast, so the comparison always has some.
                if time.monotonic() > deadline and name not in ("naive", "seasonal_naive", "drift"):
                    raise Unfit("The time limit came before this model.")
                mean, spread = MODELS[name][1](Past(past, h, season, seasons, memo, deadline))
                if not (np.isfinite(mean).all() and np.isfinite(spread).all()):
                    raise Unfit("The model gave no number.")
                means.append(np.clip(mean, 0, None) if floor else mean)
                spreads.append(spread)
        except Unfit as reason:
            out[name] = str(reason)
            continue
        except (ValueError, ArithmeticError, IndexError, np.linalg.LinAlgError):
            out[name] = "The model found no solution with these data."
            continue
        trials[name] = Trial(np.array(means), np.array(spreads))
    if BLEND in names:
        if len(trials) < 2 or len(starts) < 2:
            out[BLEND] = "It needs two other models and two cut-offs."
        else:
            # Only the earlier cut-offs select the models. The first one has none, so it takes the middle of all.
            means, spreads = [], []
            for i in range(len(starts)):
                chosen = best_of({name: float(np.abs(actual[:i] - t.means[:i]).mean()) for name, t in trials.items()}) if i else list(trials)
                join = np.mean if i else np.median
                means.append(join([trials[name].means[i] for name in chosen], axis=0))
                spreads.append(join([trials[name].spreads[i] for name in chosen], axis=0))
            trials[BLEND] = Trial(np.array(means), np.array(spreads))
    if not trials:
        raise UserError("No selected model fits these data. " + " ".join(f"{label_of(name)}: {reason}" for name, reason in out.items()))
    scores = {name: scores_of(trial, actual, scales, level) for name, trial in trials.items()}
    lowest = min(score["mae"] for score in scores.values())
    recommended = next(name for name in [*MODELS, BLEND] if name in scores and scores[name]["mae"] <= lowest * NEAR)
    return Round(trials, scores, out, recommended, starts, h)


def predict(y, name: str, found: Round, season: int, seasons, horizon: int, floor: bool):
    """The next values with all the history, and their standard errors."""
    import numpy as np

    if name == BLEND:
        parts = best_of({key: score["mae"] for key, score in found.scores.items() if key != BLEND})
        answers = [MODELS[part][1](Past(y, horizon, season, seasons, {})) for part in parts]
        mean, spread = (np.mean([a[i] for a in answers], axis=0) for i in (0, 1))
    else:
        mean, spread = MODELS[name][1](Past(y, horizon, season, seasons, {}))
    actual = np.array([y[start : start + found.h] for start in found.starts])
    spread = spread * width_of(found.trials[name], actual, list(range(len(found.starts))))
    return (np.clip(mean, 0, None) if floor else mean), spread


def forecast(
    frame,
    date: str,
    value: str,
    horizon: int,
    models: list[str] | None = None,
    choice: str | None = None,
    period: str = "auto",
    aggregation: str = "sum",
    season: int | None = None,
    level: int = 95,
    gaps: str = "auto",
    last_period: str = "auto",
    group: str | None = None,
):
    import numpy as np
    import pandas as pd
    import statsmodels.tsa.api  # noqa: F401 - the limit of the threads needs the loaded packages
    from threadpoolctl import threadpool_limits

    if not 1 <= horizon <= MAX_HORIZON:
        raise UserError(f"The horizon must be from 1 to {MAX_HORIZON} periods.")
    if level not in Z:
        raise UserError("The interval must be 80, 90 or 95%.")
    names = list(models or AUTOMATIC)
    unknown = [name for name in [*names, *([choice] if choice else [])] if name != BLEND and name not in MODELS]
    if unknown:
        raise UserError(f"The model `{unknown[0]}` is not known.")
    if choice and choice not in names:
        names.append(choice)
    # Each comparison needs a model that a person can do without a computer.
    names = list(dict.fromkeys(["naive", *names]))
    if names == ["naive", BLEND]:
        names = [*AUTOMATIC]
    data = read_series(frame, date, value, period, aggregation, season, gaps, last_period, group)
    freq, _, usual = PERIODS[data.unit]
    m, unit = data.season, data.unit
    seasons = usual if season is None else ((float(m),) if m > 1 else ())

    began, rounds, chosen, rows, totals, lost = time.monotonic(), {}, {}, [], {}, []
    # The matrices are small, so more threads only wait for each other.
    with threadpool_limits(1):
        for i, (name, (dates, y, filled)) in enumerate(data.series.items()):
            # The time that stays, in equal parts for the series that stay.
            left = TIME_LIMIT - (time.monotonic() - began)
            floor = bool(y.min() >= 0)
            found = compare_models(y, names, m, seasons, horizon, level, floor, time.monotonic() + left / (len(data.series) - i), CUTS_OF_MANY if len(data.series) > MANY else MAX_CUTS, filled)
            use = choice if choice in found.scores else found.recommended
            if choice and use != choice:
                lost.append(name)
            try:
                mean, spread = predict(y, use, found, m, seasons, horizon, floor)
            except (Unfit, ValueError, np.linalg.LinAlgError):
                use = "naive"
                mean, spread = predict(y, use, found, m, seasons, horizon, floor)
            rounds[name], chosen[name] = found, use
            shape = "%Y-%m-%d %H:%M" if unit == "hour" else "%Y-%m-%d"
            rows += [[day.strftime(shape), "history", text(v, 8), "", "", name, ""] for day, v in list(zip(dates, y))[-MAX_SHOWN:]]
            for start, predicted in zip(found.starts, found.trials[use].means):
                rows += [[dates[start + step].strftime(shape), "backtest", text(v, 8), "", "", name, use] for step, v in enumerate(predicted) if start + step >= len(y) - MAX_SHOWN]
            future = pd.period_range(pd.Period(dates[-1], freq=freq) + 1, periods=horizon, freq=freq).start_time
            for day, v, s in zip(future, mean, spread):
                low = v - Z[level] * s
                rows.append([day.strftime(shape), "forecast", text(v, 8), text(max(0.0, low) if floor else low, 8), text(v + Z[level] * s, 8), name, use])
            totals[name] = float(mean.sum() if aggregation in TOTALS else mean.mean())
    return forecast_answer(data, rounds, chosen, rows, totals, lost, value=value, group=group, horizon=horizon, level=level, aggregation=aggregation, choice=choice)


COLUMNS = {"mae": "MAE", "rmse": "RMSE", "mape": "MAPE (%)", "smape": "sMAPE (%)", "mase": "MASE", "coverage": "Inside the interval (%)"}


def leaderboard(rounds: dict[str, Round], choice: str | None) -> dict[str, Any]:
    """One row for each model, the smallest error first. With some series, each number is the mean of them."""
    import numpy as np

    many = len(rounds) > 1
    found = {name for r in rounds.values() for name in r.scores}
    out = {name: reason for r in rounds.values() for name, reason in r.out.items()}

    def mean(name: str, key: str) -> float | None:
        values = [r.scores[name][key] for r in rounds.values() if name in r.scores and r.scores[name][key] is not None]
        return float(np.mean(values)) if values else None

    table = {name: {key: mean(name, key) for key in COLUMNS} for name in found}
    # The sizes of the series are different, so only MASE compares them. A constant series has no MASE.
    main = "mase" if all(row["mase"] is not None for row in table.values()) and many else "mae"
    # A model that some series do not have goes after the models of all the series.
    count = {name: sum(name in r.scores for r in rounds.values()) for name in found}
    rows = []
    for name in sorted(found, key=lambda n: (-count[n], table[n][main])):
        first = sum(r.recommended == name for r in rounds.values())
        role = [f"recommended in {first} of {len(rounds)}" if many else "recommended"] if first else []
        note = [f"{count[name]} of {len(rounds)} series. {out.get(name, '')}".strip()] if count[name] < len(rounds) else []
        rows.append([name, *[text(table[name][key]) for key in COLUMNS], ", ".join(role + (["selected"] if name == choice else [])), *(note or [""])])
    rows += [[name, *[""] * len(COLUMNS), "left out", reason] for name, reason in out.items() if name not in found]
    return {"columns": ["Model", *COLUMNS.values(), "Choice", "Note"], "rows": rows}


def forecast_answer(data: Data, rounds, chosen, rows, totals, lost, *, value, group, horizon, level, aggregation, choice):
    import numpy as np

    unit, m = data.unit, data.season
    first = next(iter(rounds))
    found, use = rounds[first], chosen[first]
    many = len(rounds) > 1
    scores = found.scores[use]
    base = found.scores["naive"]["mae"]
    if not many:
        lowest = min(found.scores, key=lambda name: found.scores[name]["mae"])
        if choice == use:
            best = "the same model" if use == found.recommended else label_of(found.recommended)
            reason = f"You selected {label_of(use)}. Datara recommends {best}."
        elif use == lowest:
            reason = f"Datara uses {label_of(use)}, because it had the smallest error in {len(found.starts)} tests with past periods."
        else:
            more = scores["mae"] / found.scores[lowest]["mae"] - 1 if found.scores[lowest]["mae"] else 0.0
            reason = f"Datara uses {label_of(use)}. Its error is {more * 100:.1f}% more than the one of {label_of(lowest)}, and it is simpler."
    else:
        reason = f"You selected {label_of(choice)} for all the series." if choice else f"Datara uses the best model of each of the {len(rounds)} series, from tests with past periods."
    better = [r.scores[chosen[name]]["mae"] <= r.scores["naive"]["mae"] for name, r in rounds.items()]
    used = {chosen[name] for name in rounds}
    # The mean of the best models has a season if one of its parts has it.
    seasonal = m > 1 and any(name in SEASONAL or name in ("theta", "fourier", "ets", "arima", "boosting", BLEND) for name in used)
    season = f"a season of {m} {unit}s" if seasonal else "no season"
    shortest = min(len(s.values) for s in data.series.values())
    checks = [
        *data.checks,
        assumption("Sufficient history", shortest >= 24, f"{shortest} {unit}s of history{' in the shortest series' if many else ''}. The usual minimum is 24."),
        assumption(
            "Better than the last value",
            all(better),
            (f"The error is {text(scores['mae'])}, and the one of the last value is {text(base)}." if not many else f"{sum(better)} of {len(better)} series have an error that is not more than the one of the last value.")
            + ("" if all(better) else " The history does not help to know the future."),
        ),
        assumption("The future is like the past", None, "The forecast does not know new prices, new competitors or new rules."),
    ]
    limits = [*data.limits]
    late = sorted({name for r in rounds.values() for name, why in r.out.items() if why.startswith("The time limit")})
    if late:
        limits.append(f"The limit is {int(TIME_LIMIT)} seconds. Datara left out some work of {', '.join(label_of(name) for name in late)}. Select fewer models or fewer series.")
    if lost:
        limits.append(f"{label_of(choice)} does not fit these series, so they use another model: {', '.join(lost)}.".replace(": .", "."))
    if found.h < horizon:
        limits.append(f"The tests cover the first {found.h} of the {horizon} {unit}s. The error of the others can be larger.")
    limits.append(f"The interval of {level}% uses the errors of the model and of the tests. It does not know an event that never occurred.")
    span = f"the next {horizon} {unit}s"
    word = {"sum": f"total of {value}", "count": "number of rows", "mean": f"mean {value}", "last": f"mean of the last {value} of each {unit}"}[aggregation]
    if many:
        top = sorted(totals, key=lambda name: -totals[name])[:3]
        conclusion = f"The largest {word} in {span}, by {group}: " + ", ".join(f"{name} {total_text(totals[name])}" for name in top) + "."
    else:
        conclusion = f"The {word} in {span} is approximately {total_text(totals[first])}. The forecast uses {label_of(use)}, with {season}."
    metrics = [metric("Periods of history", shortest), metric("Tests with past periods", len(found.starts))]
    effect = None
    if not many:
        metrics += [
            metric("Mean absolute error in the tests", scores["mae"]),
            metric("Mean absolute percentage error (%)", scores["mape"]),
            metric("MASE", scores["mase"]),
            metric("Tests inside the interval (%)", scores["coverage"]),
        ]
        if use != "naive" and base > 0:
            gain = 1 - scores["mae"] / base
            effect = effect_of("Part of the error of the last value that the model removes", gain, "worse than the last value" if gain < 0 else size_name(gain, 0.05, 0.2, 0.5))
    else:
        # A constant series has no MASE.
        found_mase = [v for name, r in rounds.items() if (v := r.scores[chosen[name]]["mase"]) is not None]
        metrics.append(metric("Mean MASE", float(np.mean(found_mase)) if found_mase else None))
    return answer(
        method=f"Forecast with {label_of(use)}" if len(used) == 1 else "Forecast with the best model of each series",
        reason=reason,
        assumptions=checks,
        effect=effect,
        limits=limits,
        metrics=metrics,
        table={"columns": ["Date", "Kind", "Value", f"Lower {level}%", f"Upper {level}%", "Series", "Model"], "rows": rows},
        details=leaderboard(rounds, choice),
        conclusion=conclusion,
    )


# The other questions about one series.

WEEK = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")


def place_of(dates, place: int, unit: str, m: int) -> str:
    """The name of a place in the season, for example `December`."""
    day = dates[place]
    if (unit, m) == ("month", 12):
        return f"{day:%B}"
    if (unit, m) == ("day", 7):
        return WEEK[day.weekday()]
    if (unit, m) == ("hour", 24):
        return f"{day:%H}:00"
    return f"Quarter {day.quarter}" if (unit, m) == ("quarter", 4) else f"Place {place % m + 1} of {m}"


def decomposition(frame, date: str, value: str, period: str = "auto", aggregation: str = "sum", season: int | None = None):
    """Divides a series into its trend, its season and the rest."""
    import numpy as np
    from statsmodels.tsa.seasonal import STL

    data = read_series(frame, date, value, period, aggregation, season)
    (dates, y, _), m, unit = data.series[""], data.season, data.unit
    if m < 2:
        raise UserError(f"A series by {unit} has no season. Select a shorter period, or write the length of the season.")
    if len(y) < 2 * m:
        raise UserError(f"The question needs 2 complete seasons: {2 * m} {unit}s. The series has {len(y)}.")
    parts = STL(y, period=m, robust=True).fit()
    trend, waves, rest = parts.trend, parts.seasonal, parts.resid

    def strength(part) -> float:
        whole = np.var(part + rest)
        return max(0.0, 1 - float(np.var(rest) / whole)) if whole > 0 else 0.0

    strong = strength(waves)
    places = [float(waves[i::m].mean()) for i in range(m)]
    high, low = int(np.argmax(places)), int(np.argmin(places))
    middle = float(np.median(rest))
    usual = 1.4826 * float(np.median(np.abs(rest - middle)))
    unusual = np.flatnonzero(np.abs(rest - middle) > 4 * usual) if usual > 0 else np.array([], dtype=int)
    change = float(trend[-1] - trend[0])
    shown = slice(-MAX_CURVE_POINTS, None)
    has_season = strong >= 0.4
    return answer(
        method="Decomposition with STL",
        reason="It uses the near periods for each part, so a season can change slowly. An unusual period changes the result only a little.",
        assumptions=[
            *data.checks,
            assumption("The series has a season", has_season, f"Strength of the season, from 0 to 1: {text(strong, 2)}. The usual minimum is 0.4."),
            assumption("The season adds to the trend", None, "If the season grows with the level, look at the relative changes and not at the numbers."),
        ],
        effect=effect_of("Strength of the season, from 0 to 1", strong, size_name(strong, 0.2, 0.4, 0.64)),
        limits=[*data.limits, "The first and the last periods of the trend are less reliable.", "The parts describe the past. They do not tell why the series changes."],
        metrics=[metric("Strength of the trend", strength(trend)), metric("Strength of the season", strong), metric("Change of the trend", change), metric(f"{unit.capitalize()}s", len(y)), metric("Unusual periods", len(unusual))],
        table={
            "columns": ["Date", "Value", "Trend", "Season", "Rest"],
            "rows": [[f"{d:%Y-%m-%d %H:%M}" if unit == "hour" else f"{d:%Y-%m-%d}", *[text(v, 6) for v in row]] for d, *row in list(zip(dates, y, trend, waves, rest))[shown]],
        },
        details={
            "columns": ["Place in the season", "Effect of the season"],
            "rows": [[place_of(dates, i, unit, m), text(places[i])] for i in sorted(range(m), key=lambda i: -places[i])][:31],
        },
        conclusion=(
            f"The trend goes {'up' if change > 0 else 'down'} from {total_text(trend[0])} to {total_text(trend[-1])}. "
            + (f"The season is highest in {place_of(dates, high, unit, m)} and lowest in {place_of(dates, low, unit, m)}." if has_season else "The season is weak.")
            + (f" The largest unusual period is {dates[unusual[np.argmax(np.abs(rest[unusual]))]]:%Y-%m-%d}." if len(unusual) else "")
        ),
    )


def stationarity(frame, date: str, value: str, period: str = "auto", aggregation: str = "sum"):
    """Tells if the level of a series is stable, and if a period depends on the ones before it."""
    import numpy as np
    from statsmodels.stats.diagnostic import acorr_ljungbox
    from statsmodels.tsa.stattools import acf, adfuller, kpss

    data = read_series(frame, date, value, period, aggregation)
    (_, y, _), m, unit = data.series[""], data.season, data.unit
    if len(y) < 20:
        raise UserError(f"The question needs 20 or more {unit}s. The series has {len(y)}.")
    if np.ptp(y) == 0:
        raise UserError(f"All the values of `{value}` are equal.")
    adf, adf_p = adfuller(y, autolag="AIC")[:2]
    level, level_p = kpss(y, regression="c", nlags="auto")[:2]
    returns, stays = adf_p < ALPHA, level_p >= ALPHA
    lags = min(len(y) // 2 - 1, max(24, 2 * m) if m <= 30 else m + 8)
    found = acf(y, nlags=lags, fft=True)
    border = Z[95] / math.sqrt(len(y))
    box = float(acorr_ljungbox(y, lags=[min(10, len(y) // 5)])["lb_pvalue"].iloc[0])
    if returns and stays:
        result = "The series is stationary: its level is stable. Both tests agree."
    elif not returns and not stays:
        result = "The series is not stationary: its level changes with time. Use the change between two periods for a comparison."
    elif returns:
        result = "The two tests do not agree. The series comes back to a level, but the level changes. A difference can help."
    else:
        result = "The two tests do not agree. The series can have a trend that is stable. More history can help."
    strongest = max(range(1, lags + 1), key=lambda k: abs(found[k]))
    linked = box < ALPHA
    return answer(
        method="ADF and KPSS tests",
        reason="ADF looks for data against a level that wanders. KPSS looks for data against a stable level. Together they are more reliable than one of them.",
        hypothesis="ADF: the level wanders without a limit. KPSS: the level is stable.",
        assumptions=[
            *data.checks,
            assumption("Sufficient history", len(y) >= 50, f"{len(y)} {unit}s. With less than 50, the tests often do not find a change."),
            assumption("No large change of the level", None, "One large change, for example a new price, can make a stable series look unstable."),
        ],
        effect=effect_of("Strongest relation with an earlier period, from -1 to 1", found[strongest], f"{size_name(found[strongest], 0.1, 0.3, 0.5)}, {strongest} {unit}{'s' if strongest > 1 else ''} before"),
        limits=[*data.limits, "The p-value of KPSS is always between 0.01 and 0.1, because its table has these limits."],
        metrics=[metric("ADF statistic", adf), metric("ADF p-value", adf_p), metric("KPSS statistic", level), metric("KPSS p-value", level_p), metric("Ljung-Box p-value", box), metric(f"{unit.capitalize()}s", len(y))],
        table={
            "columns": [f"{unit.capitalize()}s before", "Correlation", "Lower limit of chance", "Upper limit of chance"],
            "rows": [[str(k), text(found[k]), text(-border), text(border)] for k in range(1, lags + 1)],
        },
        conclusion=f"{result} " + (f"A {unit} depends on the ones before it (Ljung-Box p-value: {p_text(box)})." if linked else f"The data do not show that a {unit} depends on the ones before it."),
    )
