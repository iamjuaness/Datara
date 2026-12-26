"""Datara Python Worker (spec 7, 11.14).

The app starts this script and keeps it for the next requests, because the import of the
packages takes some seconds. For each NDJSON request in stdin, the script writes one NDJSON
response to stdout. Logs go to stderr.
"""

from __future__ import annotations

import json
import math
import pathlib
import sys
from typing import Any

# The app starts Python with `-I`, which leaves out the folder of the script.
sys.path.insert(0, str(pathlib.Path(__file__).parent))
# The app gives the folder of the packages of the user. The last place keeps the versions of Datara.
sys.path += sys.argv[1:] if __name__ == "__main__" else []

import databases  # noqa: E402
import models  # noqa: E402
import research  # noqa: E402
from common import ALPHA, UserError, metric, p_text, percent, text, total_text  # noqa: E402

PROTOCOL_VERSION = "1.0"
# The process uses some hundred MB, so it stops when the user does something else.
IDLE_SECONDS = 600
MAX_HORIZON = 365
MIN_POINTS = 10
MAX_HISTORY_ROWS = 200
# The median step between two dates, in days, and the pandas frequency and season of each.
FREQUENCIES = ((1.5, "D", 7, "day"), (8.0, "W", 52, "week"), (32.0, "MS", 12, "month"))


def read_table(path: str, columns: list[str]):
    import pyarrow.parquet as pq

    unique = list(dict.fromkeys(columns))
    table = pq.read_table(path, columns=unique)
    return {name: table.column(name).to_pylist() for name in unique}


def numbers(values: list[Any], column: str) -> list[float]:
    found = []
    for value in values:
        if value is None:
            continue
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise UserError(f"The column `{column}` is not a number column.")
        if math.isfinite(value):
            found.append(float(value))
    return found


def history_of(data, date: str, value: str, horizon: int):
    """Adds the values of each period. Returns the series, the function that fits it, and its unit and season."""
    import numpy as np
    import pandas as pd
    from statsmodels.tsa.holtwinters import ExponentialSmoothing

    if not 1 <= horizon <= MAX_HORIZON:
        raise UserError(f"The horizon must be from 1 to {MAX_HORIZON} periods.")
    numbers(data[value], value)
    frame = pd.DataFrame({"date": data[date], "value": data[value]}).dropna()
    try:
        frame["date"] = pd.to_datetime(frame["date"])
    except (ValueError, TypeError) as error:
        raise UserError(f"The column `{date}` does not contain dates.") from error
    series = frame.groupby("date")["value"].sum().sort_index()
    if len(series) < MIN_POINTS:
        raise UserError(f"The forecast needs {MIN_POINTS} or more different dates.")
    step = float(np.median(np.diff(series.index.values).astype("timedelta64[s]").astype(float))) / 86400
    match = next((f for f in FREQUENCIES if step <= f[0]), None)
    if match is None or step < 0.5:
        raise UserError("The dates must be days, weeks or months.")
    _, freq, period, unit = match
    # Sum the values of each period, then fill the periods without data with a straight line.
    series = series.resample(freq).sum(min_count=1).interpolate("linear")

    def fit(history):
        """Uses a season only if it makes the model better. With few rows, a season repeats the noise."""

        def model(seasonal: bool):
            return ExponentialSmoothing(
                history,
                trend="add",
                damped_trend=True,
                seasonal="add" if seasonal else None,
                seasonal_periods=period if seasonal else None,
                initialization_method="estimated",
            ).fit()

        plain = model(False)
        if len(history) < 2 * period:
            return plain
        seasonal = model(True)
        # In simulated histories, the BIC found each real season and no false one. The AICc missed them in 36 months.
        return seasonal if math.isfinite(seasonal.bic) and seasonal.bic < plain.bic else plain

    return series, fit, unit, period


def forecast(data, date: str, value: str, horizon: int):
    import numpy as np

    series, fit, unit, period = history_of(data, date, value, horizon)

    # Check the method on the last periods before the forecast of the future.
    test_size = max(1, min(horizon, len(series) // 5))
    check = fit(series.iloc[:-test_size]).forecast(test_size)
    actual = series.iloc[-test_size:].to_numpy()
    errors = actual - check.to_numpy()
    mae = float(np.mean(np.abs(errors)))
    nonzero = actual != 0
    mape = float(np.mean(np.abs(errors[nonzero] / actual[nonzero])) * 100) if nonzero.any() else None

    model = fit(series)
    future = model.forecast(horizon)
    spread = float(np.std(model.resid, ddof=1))
    rows = [[day.strftime("%Y-%m-%d"), "history", text(v, 6), "", ""] for day, v in series.iloc[-MAX_HISTORY_ROWS:].items()]
    for h, (day, v) in enumerate(future.items(), start=1):
        margin = 1.96 * spread * math.sqrt(h)
        rows.append([day.strftime("%Y-%m-%d"), "forecast", text(v, 6), text(v - margin, 6), text(v + margin, 6)])
    season = f"a season of {period} {unit}s" if model.model.seasonal else "no season"
    return research.answer(
        method="Holt-Winters forecast",
        reason=f"It continues the level and the trend of the past, with {season}. The last periods have more weight.",
        assumptions=[
            research.assumption("Sufficient history", len(series) >= 24, f"{len(series)} {unit}s of history. The usual minimum is 24."),
            research.assumption("The future is like the past", None, "The forecast does not know new prices, new competitors or new rules."),
        ],
        limits=["The last period can be incomplete. If it is, remove it before the forecast.", "The 95% interval is an approximation."],
        metrics=[
            metric("Periods of history", len(series)),
            metric("Mean absolute error on the last periods", mae),
            metric("Mean absolute percentage error (%)", mape),
        ],
        table={"columns": ["Date", "Kind", "Value", "Lower 95%", "Upper 95%"], "rows": rows},
        conclusion=f"The total of {value} in the next {horizon} {unit}s is approximately {total_text(future.sum())}. The forecast uses {season}.",
    )


MAX_DIMENSIONS = 10
MAX_DIMENSION_VALUES = 500
MAX_FINDINGS = 15
MIN_SEGMENT_ROWS = 5


def segment_findings(frame, measure: str, dimension: str) -> list[tuple[float, str, str]]:
    """Finds a leader, a concentration and a mean gap in the values of one dimension."""
    from scipy import stats

    found: list[tuple[float, str, str]] = []
    values = frame[[dimension, measure]].dropna()
    values[dimension] = values[dimension].astype(str)
    grouped = values.groupby(dimension)[measure].agg(["sum", "mean", "count"])
    total = grouped["sum"].sum()
    if not 2 <= len(grouped) <= MAX_DIMENSION_VALUES or total <= 0 or (grouped["sum"] < 0).any():
        return found
    sums = grouped["sum"].sort_values(ascending=False)
    leader, share = sums.index[0], sums.iloc[0] / total
    found.append((share, f"`{leader}` leads {dimension}", f"It has {percent(share)} of the total {measure}."))
    needed = int((sums.cumsum() / total < 0.8).sum()) + 1
    if len(sums) >= 5 and needed / len(sums) <= 0.3:
        found.append(
            (
                1 - needed / len(sums),
                f"{measure} is concentrated in {dimension}",
                f"{needed} of {len(sums)} values of {dimension} make 80% of the total {measure}.",
            )
        )
    large = grouped[grouped["count"] >= MIN_SEGMENT_ROWS]
    mean = values[measure].mean()
    if len(large) >= 2 and mean > 0:
        samples = [values.loc[values[dimension] == name, measure] for name in large.index]
        p_value = stats.f_oneway(*samples).pvalue
        if p_value < ALPHA:
            for name in (large["mean"].idxmax(), large["mean"].idxmin()):
                gap = large.loc[name, "mean"] / mean - 1
                side = "above" if gap > 0 else "below"
                found.append(
                    (
                        min(abs(gap), 1.0),
                        f"{dimension} `{name}` is {percent(abs(gap))} {side} the average",
                        f"The mean {measure} of `{name}` in {dimension} is {text(large.loc[name, 'mean'])}. "
                        f"The average of all rows is {text(mean)}. ANOVA p-value: {p_text(p_value)}.",
                    )
                )
    return found


def trend_findings(frame, measure: str, date: str) -> list[tuple[float, str, str]]:
    """Finds a monthly trend and the change of the last month."""
    import pandas as pd
    from scipy import stats

    values = frame[[date, measure]].dropna()
    try:
        values[date] = pd.to_datetime(values[date])
    except (ValueError, TypeError) as error:
        raise UserError(f"The column `{date}` does not contain dates.") from error
    months = values.set_index(date)[measure].resample("MS").sum()
    if len(months) < 3:
        return []
    found: list[tuple[float, str, str]] = []
    fit = stats.linregress(range(len(months)), months.to_numpy())
    level = months.mean()
    if fit.pvalue < ALPHA and level > 0:
        rate = fit.slope / level
        side = "grows" if rate > 0 else "falls"
        found.append(
            (
                min(abs(rate) * 5, 1.0),
                f"{measure} {side} {percent(abs(rate))} a month",
                f"A linear trend over {len(months)} months. p-value: {p_text(fit.pvalue)}.",
            )
        )
    last, before = months.iloc[-1], months.iloc[-2]
    if before > 0:
        change = last / before - 1
        if abs(change) >= 0.2:
            side = "up" if change > 0 else "down"
            found.append(
                (
                    min(abs(change), 1.0),
                    f"The last month is {percent(abs(change))} {side}",
                    f"{measure} in {months.index[-1]:%Y-%m}: {text(last)}. The month before: {text(before)}. "
                    "The last month can be incomplete.",
                )
            )
    return found


def discover(data, measure: str, dimensions: list[str], date: str | None):
    """Ranks the patterns in a measure by its dimensions and its dates (spec 11.17)."""
    import pandas as pd

    numbers(data[measure], measure)
    frame = pd.DataFrame(data)
    found = [f for dimension in dimensions for f in segment_findings(frame, measure, dimension)]
    if date:
        found += trend_findings(frame, measure, date)
    found.sort(key=lambda f: f[0], reverse=True)
    found = found[:MAX_FINDINGS]
    return research.answer(
        method="Search for patterns",
        reason="Datara compares the total and the mean of each group, and the trend of the months.",
        limits=[
            f"Datara looked at {len(dimensions)} columns. With many comparisons, some patterns are chance. Test each important one with a question.",
            research.NOT_A_CAUSE,
        ],
        metrics=[metric("Findings", len(found)), metric("Rows", len(frame))],
        table={
            "columns": ["Finding", "Detail", "Strength"],
            "rows": [[title, detail, text(score, 2)] for score, title, detail in found],
        },
        conclusion=(
            "The findings are sorted by strength, from 0 to 1. A pattern is not a cause: check each finding before you act."
            if found
            else "Datara found no strong pattern. Try other dimensions, or more rows."
        ),
    )


def run(test: dict[str, Any], path: str) -> dict[str, Any]:
    kind = test.get("test")
    if kind in ("forecast", "simulation"):
        horizon = int(test["horizon"])
        data = read_table(path, [test["date"], test["value"]])
        if kind == "forecast":
            return forecast(data, test["date"], test["value"], horizon)
        series, fit, unit, _ = history_of(data, test["date"], test["value"], horizon)
        return research.simulation(series, fit, unit, test["value"], horizon, test.get("target"))
    if kind == "discover":
        dimensions = list(test["dimensions"])
        if not 1 <= len(dimensions) <= MAX_DIMENSIONS:
            raise UserError(f"Select from 1 to {MAX_DIMENSIONS} dimensions.")
        date = test.get("date")
        data = read_table(path, [test["measure"], *dimensions, *([date] if date else [])])
        return discover(data, test["measure"], dimensions, date)
    # The other questions have their own columns as parameters.
    questions = {
        "compare": (research.compare, ["column", "group"]),
        "paired": (research.paired, ["before", "after"]),
        "correlation": (research.correlation, ["left", "right"]),
        "chi_square": (research.chi_square, ["left", "right"]),
        "normality": (research.normality, ["column"]),
        "regression": (research.regression, ["target", "features"]),
        "logistic": (research.logistic, ["target", "features"]),
        "ab_test": (research.ab_test, ["variant", "outcome"]),
        "survival": (research.survival, ["duration", "event", "group"]),
        "components": (research.components, ["columns"]),
    }
    if kind not in questions:
        raise UserError(f"The operation `{kind}` is not known.")
    question, names = questions[kind]
    parameters = {name: value for name, value in test.items() if name != "test"}
    columns = []
    for value in map(parameters.get, names):
        columns += value if isinstance(value, list) else [value] if value else []
    return question(research.read_frame(path, columns), **parameters)


def handle(line: str | bytes) -> dict[str, Any]:
    request_id = None
    try:
        request = json.loads(line)
        request_id = request.get("request_id")
        if request.get("protocol_version") != PROTOCOL_VERSION:
            raise UserError("The worker does not support this protocol version.")
        operations = {"statistics.test": run, "models.train": models.train, "models.predict": models.predict, "models.predict_one": models.predict_one, "models.check": models.check}
        operation = operations.get(request.get("operation"))
        if str(request.get("operation")).startswith("databases."):
            operation = lambda parameters, path: databases.run(request["operation"], parameters, path)  # noqa: E731
        if operation is None:
            raise UserError(f"The operation `{request.get('operation')}` is not known.")
        result = operation(request["parameters"], request["input"]["dataset_path"])
        return {"protocol_version": PROTOCOL_VERSION, "request_id": request_id, "status": "completed", "result": result}
    except (UserError, databases.DatabaseError) as error:
        return {
            "protocol_version": PROTOCOL_VERSION,
            "request_id": request_id,
            "status": "failed",
            "error": {"code": getattr(error, "code", "VALIDATION_FAILED"), "message": str(error)},
        }
    except Exception as error:  # noqa: BLE001 - the app needs a response for every request.
        print(f"worker error: {error!r}", file=sys.stderr)
        return {
            "protocol_version": PROTOCOL_VERSION,
            "request_id": request_id,
            "status": "failed",
            "error": {"code": "INTERNAL_ERROR", "message": "The statistics worker failed."},
        }


def main() -> None:
    import os
    import threading
    import warnings

    warnings.simplefilter("ignore")
    # A package can print a text. Only the responses go to the app.
    out, sys.stdout = sys.stdout, sys.stderr
    while True:
        timer = threading.Timer(IDLE_SECONDS, os._exit, (0,))
        timer.daemon = True
        timer.start()
        # The app writes UTF-8. The text mode of stdin uses the code page of Windows.
        line = sys.stdin.buffer.readline()
        timer.cancel()
        if not line:
            return
        out.write(json.dumps(handle(line), allow_nan=False) + "\n")
        out.flush()


if __name__ == "__main__":
    main()
