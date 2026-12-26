"""Datara Python Worker (spec 7, 11.14).

The app starts this script and keeps it for the next requests, because the import of the
packages takes some seconds. For each NDJSON request in stdin, the script writes one NDJSON
response to stdout. Logs go to stderr.
"""

from __future__ import annotations

import json
import math
import pathlib
import re
import sys
from typing import Any

# The app starts Python with `-I`, which leaves out the folder of the script.
sys.path.insert(0, str(pathlib.Path(__file__).parent))

import databases  # noqa: E402

PROTOCOL_VERSION = "1.0"
# The process uses some hundred MB, so it stops when the user does something else.
IDLE_SECONDS = 600
ALPHA = 0.05
MAX_GROUPS = 50
MAX_CATEGORIES = 50
MAX_FEATURES = 10
SHAPIRO_MAX_ROWS = 5000
MAX_HORIZON = 365
MIN_POINTS = 10
MAX_HISTORY_ROWS = 200
# The median step between two dates, in days, and the pandas frequency and season of each.
FREQUENCIES = ((1.5, "D", 7, "day"), (8.0, "W", 52, "week"), (32.0, "MS", 12, "month"))


class UserError(Exception):
    """An error that the user can fix. The app shows the message."""


def number(value: float | None) -> float | None:
    """Converts NaN and infinity to None, because JSON has no such values."""
    if value is None:
        return None
    value = float(value)
    return value if math.isfinite(value) else None


def metric(name: str, value: float | None) -> dict[str, Any]:
    return {"name": name, "value": number(value)}


def text(value: float | None, digits: int = 4) -> str:
    """Gives a number as a text without a power of 10."""
    value = number(value)
    if value is None:
        return ""
    short = f"{value:.{digits}g}"
    if "e" not in short:
        return short
    if abs(value) >= 1:
        return f"{value:.0f}"
    # The sum with 0 changes -0 to 0.
    return f"{round(value, 6) + 0.0:.6f}".rstrip("0").rstrip(".")


def p_text(p_value: float | None) -> str:
    p_value = number(p_value)
    return "< 0.0001" if p_value is not None and p_value < 0.0001 else text(p_value)


def significance(p_value: float | None, yes: str, no: str) -> str:
    p_value = number(p_value)
    if p_value is None:
        return "The test cannot give a p-value for these data."
    if p_value < ALPHA:
        return f"The p-value ({p_text(p_value)}) is less than {ALPHA}: {yes}"
    return f"The p-value ({p_text(p_value)}) is not less than {ALPHA}: {no}"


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


def groups(data: dict[str, list[Any]], column: str, group: str) -> dict[str, list[float]]:
    numbers(data[column], column)
    found: dict[str, list[float]] = {}
    for value, key in zip(data[column], data[group]):
        if value is None or key is None or not math.isfinite(value):
            continue
        found.setdefault(str(key), []).append(float(value))
    if len(found) > MAX_GROUPS:
        raise UserError(f"The column `{group}` has more than {MAX_GROUPS} groups.")
    return found


def group_table(found: dict[str, list[float]]) -> dict[str, Any]:
    import numpy as np

    rows = []
    for key, values in found.items():
        array = np.asarray(values)
        std = array.std(ddof=1) if len(array) > 1 else None
        rows.append([key, str(len(array)), text(array.mean()), text(std)])
    return {"columns": ["Group", "Rows", "Mean", "Standard deviation"], "rows": rows}


def t_test(data, column: str, group: str):
    from scipy import stats

    found = groups(data, column, group)
    if len(found) != 2:
        raise UserError(f"The column `{group}` has {len(found)} groups. A t-test needs 2 groups. Use ANOVA for more groups.")
    (a_name, a), (b_name, b) = found.items()
    if len(a) < 2 or len(b) < 2:
        raise UserError("Each group needs 2 or more values.")
    result = stats.ttest_ind(a, b, equal_var=False)
    return {
        "metrics": [
            metric("t", result.statistic),
            metric("p-value", result.pvalue),
            metric("Degrees of freedom", result.df),
        ],
        "table": group_table(found),
        "conclusion": significance(
            result.pvalue,
            f"the means of {a_name} and {b_name} are different.",
            f"the data do not show a difference between the means of {a_name} and {b_name}.",
        ),
    }


def anova(data, column: str, group: str):
    from scipy import stats

    found = groups(data, column, group)
    if len(found) < 2:
        raise UserError(f"The column `{group}` has {len(found)} groups. ANOVA needs 2 or more groups.")
    if any(len(values) < 2 for values in found.values()):
        raise UserError("Each group needs 2 or more values.")
    result = stats.f_oneway(*found.values())
    rows = sum(len(values) for values in found.values())
    return {
        "metrics": [
            metric("F", result.statistic),
            metric("p-value", result.pvalue),
            metric("Degrees of freedom between groups", len(found) - 1),
            metric("Degrees of freedom within groups", rows - len(found)),
        ],
        "table": group_table(found),
        "conclusion": significance(
            result.pvalue,
            "one or more group means are different.",
            "the data do not show a difference between the group means.",
        ),
    }


def chi_square(data, left: str, right: str):
    import numpy as np
    from scipy import stats

    pairs = [(str(a), str(b)) for a, b in zip(data[left], data[right]) if a is not None and b is not None]
    rows = sorted({a for a, _ in pairs})
    cols = sorted({b for _, b in pairs})
    for name, values in ((left, rows), (right, cols)):
        if len(values) > MAX_CATEGORIES:
            raise UserError(f"The column `{name}` has more than {MAX_CATEGORIES} categories.")
        if len(values) < 2:
            raise UserError(f"The column `{name}` needs 2 or more categories.")
    counts = np.zeros((len(rows), len(cols)), dtype=np.int64)
    row_index = {value: i for i, value in enumerate(rows)}
    col_index = {value: i for i, value in enumerate(cols)}
    for a, b in pairs:
        counts[row_index[a], col_index[b]] += 1
    result = stats.chi2_contingency(counts)
    total = counts.sum()
    cramers_v = math.sqrt(result.statistic / (total * (min(counts.shape) - 1)))
    return {
        "metrics": [
            metric("Chi-square", result.statistic),
            metric("p-value", result.pvalue),
            metric("Degrees of freedom", result.dof),
            metric("Cramér's V", cramers_v),
        ],
        "table": {
            "columns": [f"{left} \\ {right}", *cols],
            "rows": [[row, *(str(c) for c in counts[i])] for i, row in enumerate(rows)],
        },
        "conclusion": significance(
            result.pvalue,
            f"`{left}` and `{right}` are related.",
            f"the data do not show a relation between `{left}` and `{right}`.",
        ),
    }


def normality(data, column: str):
    import numpy as np
    from scipy import stats

    values = np.asarray(numbers(data[column], column))
    if len(values) < 8:
        raise UserError("The normality test needs 8 or more values.")
    if values.min() == values.max():
        raise UserError(f"All the values of `{column}` are equal.")
    if len(values) <= SHAPIRO_MAX_ROWS:
        name, result = "Shapiro-Wilk W", stats.shapiro(values)
    else:
        name, result = "D'Agostino K²", stats.normaltest(values)
    return {
        "metrics": [
            metric(name, result.statistic),
            metric("p-value", result.pvalue),
            metric("Rows", len(values)),
            metric("Skewness", stats.skew(values)),
            metric("Excess kurtosis", stats.kurtosis(values)),
        ],
        "table": None,
        "conclusion": significance(
            result.pvalue,
            f"the values of `{column}` do not have a normal distribution.",
            f"the data do not show that `{column}` is not normal.",
        ),
    }


def regression(data, target: str, features: list[str]):
    import numpy as np
    from scipy import stats

    names = [target, *features]
    for name in names:
        numbers(data[name], name)
    rows = [
        [float(data[name][i]) for name in names]
        for i in range(len(data[target]))
        if all(data[name][i] is not None and math.isfinite(data[name][i]) for name in names)
    ]
    n, k = len(rows), len(features)
    if n <= k + 1:
        raise UserError(f"The regression needs more than {k + 1} complete rows.")
    matrix = np.asarray(rows)
    y = matrix[:, 0]
    x = np.column_stack([np.ones(n), matrix[:, 1:]])
    coef, _, rank, _ = np.linalg.lstsq(x, y, rcond=None)
    if rank < k + 1:
        raise UserError("Two or more features are linear combinations of each other.")
    residuals = y - x @ coef
    dof = n - k - 1
    sse = float(residuals @ residuals)
    sst = float(((y - y.mean()) ** 2).sum())
    r2 = 1 - sse / sst if sst > 0 else None
    adjusted = 1 - (1 - r2) * (n - 1) / dof if r2 is not None else None
    sigma2 = sse / dof
    std_err = np.sqrt(np.diag(sigma2 * np.linalg.inv(x.T @ x)))
    with np.errstate(divide="ignore", invalid="ignore"):
        t_values = coef / std_err
    p_values = 2 * stats.t.sf(np.abs(t_values), dof)
    f_value = ((sst - sse) / k) / sigma2 if sigma2 > 0 else None
    f_p = stats.f.sf(f_value, k, dof) if f_value is not None else None
    terms = ["Intercept", *features]
    return {
        "metrics": [
            metric("R²", r2),
            metric("Adjusted R²", adjusted),
            metric("F", f_value),
            metric("p-value", f_p),
            metric("Rows", n),
        ],
        "table": {
            "columns": ["Term", "Coefficient", "Standard error", "t", "p-value"],
            "rows": [
                [term, text(coef[i]), text(std_err[i]), text(t_values[i]), p_text(p_values[i])]
                for i, term in enumerate(terms)
            ],
        },
        "conclusion": significance(
            f_p,
            "the features explain part of the variation of the target.",
            "the data do not show that the features explain the target.",
        ),
    }


def forecast(data, date: str, value: str, horizon: int):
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
    seasonal = len(series) >= 2 * period

    def fit(history):
        model = ExponentialSmoothing(
            history,
            trend="add",
            damped_trend=True,
            seasonal="add" if len(history) >= 2 * period else None,
            seasonal_periods=period if len(history) >= 2 * period else None,
            initialization_method="estimated",
        )
        return model.fit()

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
    season = f"a season of {period} {unit}s" if seasonal else "no season"
    return {
        "metrics": [
            metric("Periods of history", len(series)),
            metric("Mean absolute error on the last periods", mae),
            metric("Mean absolute percentage error (%)", mape),
        ],
        "table": {"columns": ["Date", "Kind", "Value", "Lower 95%", "Upper 95%"], "rows": rows},
        "conclusion": (
            f"Holt-Winters forecast of {horizon} {unit}s with a damped trend and {season}. "
            "The 95% interval is an approximation."
        ),
    }


MAX_DIMENSIONS = 10
MAX_DIMENSION_VALUES = 500
MAX_FINDINGS = 15
MIN_SEGMENT_ROWS = 5


def percent(value: float) -> str:
    return f"{value * 100:.0f}%"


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
    return {
        "metrics": [metric("Findings", len(found)), metric("Rows", len(frame))],
        "table": {
            "columns": ["Finding", "Detail", "Strength"],
            "rows": [[title, detail, text(score, 2)] for score, title, detail in found],
        },
        "conclusion": (
            "The findings are sorted by strength, from 0 to 1. A pattern is not a cause: check each finding before you act."
            if found
            else "Datara found no strong pattern. Try other dimensions, or more rows."
        ),
    }


MAX_CLASSES = 50
MAX_MODEL_FEATURES = 50
# The other categories of a text column become one group.
MAX_LEVELS = 30
# More rows need much more time and give almost the same score.
TRAIN_ROWS = 100_000
TEST_ROWS = 50_000
COMPARE_ROWS = 20_000
IMPORTANCE_ROWS = 5_000
# The usual names of a column with the number of the row.
KEY_NAMES = re.compile(r"(?i:(^|[^a-z])(id|index|idx|row|no|nr|num|number|code|key|unnamed.*|codigo|código|fila|n[uú]mero)$)|[a-z](Id|ID|No)$|^$")
MAX_POINTS = 300
SEED = 42
# From the simplest to the most complex. With equal scores, the first one wins.
ALGORITHMS = {"linear": "Linear", "gradient_boosting": "Gradient boosting", "random_forest": "Random forest"}
BLANK = "(blank)"
UNUSUAL_SHARE = 0.01


def model_frame(path: str, columns: list[str]):
    import pyarrow.parquet as pq

    table = pq.read_table(path, columns=list(dict.fromkeys(columns)))
    return table.to_pandas(date_as_object=False)


def is_number(column) -> bool:
    from pandas.api import types

    return types.is_numeric_dtype(column) and not types.is_bool_dtype(column)


def texts(column):
    """Gives the values as text, with one text for the blanks. Datara shows `true` and `false`."""
    names = {True: "true", False: "false"}
    return column.map(lambda v: names[v] if isinstance(v, bool) else str(v), na_action="ignore").astype(object).fillna(BLANK)


def choose_columns(frame, features: list[str]) -> tuple[dict[str, list[str]], list[str]]:
    """Decides how a model reads each feature. Returns the plan and the reasons for the features left out."""
    from pandas.api import types

    plan: dict[str, list[str]] = {"numbers": [], "texts": [], "dates": [], "times": []}
    notes = []
    for name in features:
        known = frame[name].dropna()
        different = known.nunique()
        if different < 2:
            notes.append(f"The model does not use `{name}`, because it has only one value.")
        elif types.is_datetime64_any_dtype(known):
            plan["dates" if (known.dt.normalize() == known).all() else "times"].append(name)
        elif is_number(known):
            # 1, 2, 3… is usually the number of the row, not a fact about it. Only the name can tell.
            counts_rows = different == len(frame) and len(frame) > 50 and (known.diff().dropna() == 1).all()
            if counts_rows and KEY_NAMES.search(name):
                notes.append(f"The model does not use `{name}`, because it is the number of the row.")
                continue
            plan["numbers"].append(name)
            if counts_rows:
                notes.append(f"`{name}` goes up by 1 in each row. If it is only the number of the row, remove it from the features.")
        elif different > MAX_CLASSES and different > len(known) / 2:
            notes.append(f"The model does not use `{name}`, because almost each row has a different text.")
        else:
            plan["texts"].append(name)
            if different > MAX_LEVELS:
                notes.append(f"`{name}` has {different} values. The model uses the {MAX_LEVELS - 1} most frequent ones and one group for the others.")
    if not any(plan.values()):
        raise UserError("No selected column can help a model. " + " ".join(notes))
    return plan, notes


def model_input(frame, plan: dict[str, list[str]]):
    """Makes the columns that a model reads: numbers, texts and the parts of the dates."""
    import numpy as np
    import pandas as pd

    columns = {}
    for name in plan["texts"]:
        columns[name] = texts(frame[name])
    for name in plan["numbers"]:
        columns[name] = pd.to_numeric(frame[name], errors="coerce").astype(float).replace([np.inf, -np.inf], np.nan)
    for name in [*plan["dates"], *plan["times"]]:
        date = pd.to_datetime(frame[name], errors="coerce").dt
        for part, values in (("year", date.year), ("month", date.month), ("weekday", date.day_of_week)):
            columns[f"{name} ({part})"] = values.astype(float)
        if name in plan["times"]:
            columns[f"{name} (hour)"] = date.hour.astype(float)
    return pd.DataFrame(columns, index=frame.index)


def estimator(plan: dict[str, list[str]], x, task: str, algorithm: str, balanced: bool = False):
    from sklearn import ensemble, linear_model
    from sklearn.compose import ColumnTransformer
    from sklearn.dummy import DummyClassifier, DummyRegressor
    from sklearn.impute import SimpleImputer
    from sklearn.pipeline import Pipeline, make_pipeline
    from sklearn.preprocessing import OneHotEncoder, OrdinalEncoder, StandardScaler

    regression_task = task == "regression"
    if algorithm == "baseline":
        return DummyRegressor() if regression_task else DummyClassifier()
    names = plan["texts"]
    others = [c for c in x.columns if c not in names]
    # A blank can have a meaning, so the model also knows which values were blank.
    numbers_steps = [SimpleImputer(strategy="median", add_indicator=True, keep_empty_features=True)]
    if algorithm == "linear":
        numbers_steps.append(StandardScaler())
        encoder = OneHotEncoder(max_categories=MAX_LEVELS, handle_unknown="infrequent_if_exist")
    else:
        encoder = OrdinalEncoder(
            max_categories=MAX_LEVELS, handle_unknown="use_encoded_value", unknown_value=-1, encoded_missing_value=-1
        )
    prepare = ColumnTransformer(
        [("texts", encoder, names), ("numbers", make_pipeline(*numbers_steps), others)], sparse_threshold=1.0
    )
    weight = {} if regression_task else {"class_weight": "balanced" if balanced else None}
    if algorithm == "linear":
        model = linear_model.Ridge() if regression_task else linear_model.LogisticRegression(max_iter=1000, **weight)
    elif algorithm == "gradient_boosting":
        kind = ensemble.HistGradientBoostingRegressor if regression_task else ensemble.HistGradientBoostingClassifier
        model = kind(random_state=SEED, **weight)
    else:
        kind = ensemble.RandomForestRegressor if regression_task else ensemble.RandomForestClassifier
        # Smaller trees keep the time and the size of the file small. With many rows, the score is the same.
        many = len(x) > COMPARE_ROWS
        model = kind(
            n_estimators=100, min_samples_leaf=5 if many else 2, max_samples=0.5 if many else None, random_state=SEED, n_jobs=-1, **weight
        )
    return Pipeline([("prepare", prepare), ("model", model)])


def compare(plan, x, y, task: str, scoring: str, balanced: bool, ordered: bool) -> list[dict[str, Any]]:
    """Scores the simple rule and each algorithm with a cross-validation, and marks the one to use."""
    import time

    from sklearn.model_selection import KFold, StratifiedKFold, TimeSeriesSplit, cross_val_score

    count = 5 if len(x) <= 5_000 else 3
    if ordered:
        folds = TimeSeriesSplit(3)
    elif task == "classification" and y.value_counts().min() >= count:
        folds = StratifiedKFold(count, shuffle=True, random_state=SEED)
    else:
        folds = KFold(count, shuffle=True, random_state=SEED)
    found = []
    for algorithm in ("baseline", *ALGORITHMS):
        start = time.perf_counter()
        try:
            scores = cross_val_score(
                estimator(plan, x, task, algorithm, balanced), x, y, cv=folds, scoring=scoring, error_score="raise"
            )
        except ValueError as error:
            # For example, a part of the rows has only one class.
            print(f"{algorithm} left out: {error}", file=sys.stderr)
            continue
        found.append(
            {
                "algorithm": algorithm,
                "score": float(scores.mean()),
                "spread": float(scores.std() / math.sqrt(len(scores))),
                "seconds": round(time.perf_counter() - start, 2),
                "chosen": False,
            }
        )
    models = [c for c in found if c["algorithm"] != "baseline"]
    if not models:
        raise UserError("The table has too few rows of each class to compare models.")
    best = max(models, key=lambda c: c["score"])
    # The models are in order from the simplest, so the first one near the best score wins.
    next(c for c in models if c["score"] >= best["score"] - best["spread"])["chosen"] = True
    return found


def effects(x, predicted) -> dict[str, str]:
    """Tells how the prediction changes with each column. `predicted` is a number for each row."""
    import pandas as pd

    predicted = pd.Series(predicted, index=x.index)
    found = {}
    for name in x.columns:
        if is_number(x[name]):
            if x[name].nunique() < 2 or predicted.nunique() < 2:
                continue
            change = x[name].corr(predicted, method="spearman")
            if abs(change) >= 0.2:
                found[name] = "A higher value raises it" if change > 0 else "A higher value lowers it"
            else:
                found[name] = "It depends on the other columns"
        else:
            means = predicted.groupby(x[name]).agg(["mean", "size"])
            means = means[means["size"] >= 5]["mean"]
            if len(means) > 1:
                found[name] = f"Highest with `{means.idxmax()}`, lowest with `{means.idxmin()}`"
    return found


def form_inputs(frame, plan: dict[str, list[str]]) -> list[dict[str, Any]]:
    """The columns that a person fills to get one prediction, each with a usual value."""
    inputs = []
    for name in plan["texts"]:
        options = [str(v) for v in texts(frame[name]).value_counts().index[:MAX_LEVELS]]
        inputs.append({"name": name, "kind": "category", "value": options[0], "options": options})
    for name in plan["numbers"]:
        inputs.append({"name": name, "kind": "number", "value": text(frame[name].median(), 6), "options": []})
    for name, form in [(n, "%Y-%m-%d") for n in plan["dates"]] + [(n, "%Y-%m-%d %H:%M") for n in plan["times"]]:
        inputs.append({"name": name, "kind": "date", "value": frame[name].max().strftime(form), "options": []})
    return inputs


def of_100(share: float) -> int:
    """100 of 100 means that all cases are correct."""
    return 100 if share == 1 else min(99, round(share * 100))


def save_model(parameters: dict[str, Any], content: dict[str, Any]) -> None:
    import os

    import joblib
    import sklearn

    path = parameters["model_path"]
    os.makedirs(os.path.dirname(path), exist_ok=True)
    joblib.dump({**content, "sklearn": sklearn.__version__}, path + ".partial", compress=1)
    os.replace(path + ".partial", path)


def train(parameters: dict[str, Any], path: str):
    import numpy as np
    from sklearn import metrics as m
    from sklearn.inspection import permutation_importance
    from sklearn.model_selection import train_test_split

    task = parameters["task"]
    features = list(dict.fromkeys(parameters["features"]))
    target, algorithm, date = parameters.get("target") or None, parameters["algorithm"], parameters.get("date")
    if not 1 <= len(features) <= MAX_MODEL_FEATURES or target in features:
        raise UserError(f"Select from 1 to {MAX_MODEL_FEATURES} features that are not the target.")
    if task in ("segments", "anomalies"):
        return (segments if task == "segments" else anomalies)(parameters, model_frame(path, features), features)
    if task not in ("regression", "classification"):
        raise UserError(f"The task `{task}` is not known.")
    if algorithm != "auto" and algorithm not in ALGORITHMS:
        raise UserError(f"The algorithm `{algorithm}` is not known.")

    frame = model_frame(path, [target, *features, *([date] if date else [])])
    rows = len(frame)
    # All rows in their order show which column is only the number of the row.
    plan, left_out = choose_columns(frame, features)
    frame = frame.dropna(subset=[target, *([date] if date else [])])
    if task == "regression":
        if not is_number(frame[target]):
            raise UserError(f"The target `{target}` is not a number column. Use classification.")
        frame = frame[np.isfinite(frame[target].astype(float))]
    else:
        frame[target] = texts(frame[target])
        classes = frame[target].nunique()
        if classes < 2 or classes > MAX_CLASSES:
            raise UserError(f"The target `{target}` must have from 2 to {MAX_CLASSES} classes.")
    if len(frame) < 20:
        raise UserError("The model needs 20 or more rows with a target value.")
    notes = []
    if len(frame) < rows * 0.8:
        notes.append(f"{rows - len(frame)} of the {rows} rows have no value in `{target}`. The model does not use them.")

    # The test rows are not in the comparison or in the training, so their score is honest.
    if date:
        frame = frame.sort_values(date, kind="stable")
        cut = int(len(frame) * 0.8)
        known, unseen = frame.iloc[:cut], frame.iloc[cut:]
        notes.append(f"The test rows are the newest ones, from {unseen[date].iloc[0]:%Y-%m-%d}, as in a real prediction.")
        if task == "classification" and known[target].nunique() < 2:
            raise UserError(f"The oldest rows have only one class of `{target}`. Train without the date order.")
    else:
        y = frame[target]
        stratify = y if task == "classification" and y.value_counts().min() >= 2 else None
        known, unseen = train_test_split(frame, test_size=0.2, random_state=SEED, stratify=stratify)
    if len(known) > TRAIN_ROWS:
        notes.append(f"The model learned from {TRAIN_ROWS:,} of the {len(known):,} training rows.")
        known = known.sample(TRAIN_ROWS, random_state=SEED).sort_index()
        known = known.sort_values(date, kind="stable") if date else known
    unseen = unseen.sample(min(len(unseen), TEST_ROWS), random_state=SEED)

    notes += left_out
    x, y = model_input(known, plan), known[target]
    x_test, y_test = model_input(unseen, plan), unseen[target]
    balanced = task == "classification" and y.value_counts(normalize=True).iloc[0] > 0.75
    scoring = "r2" if task == "regression" else "f1_macro" if balanced else "accuracy"
    if balanced:
        notes.append(f"`{y.mode()[0]}` is the class of most rows. Datara uses the F1 score, because the accuracy hides the other classes.")
    candidates = []
    if algorithm == "auto":
        # The rows keep their order, because the comparison by date needs it.
        some = np.sort(np.random.default_rng(SEED).permutation(len(x))[:COMPARE_ROWS])
        candidates = compare(plan, x.iloc[some], y.iloc[some], task, scoring, balanced, bool(date))
        algorithm = next(c["algorithm"] for c in candidates if c["chosen"])

    model = estimator(plan, x, task, algorithm, balanced).fit(x, y)
    predicted = model.predict(x_test)
    simple = estimator(plan, x, task, "baseline").fit(x, y).predict(x_test)
    confusion, points = None, []
    if task == "regression":
        r2, error = m.r2_score(y_test, predicted), m.mean_absolute_error(y_test, predicted)
        simple_error = m.mean_absolute_error(y_test, simple)
        scores = [
            metric("R² on the test rows", r2),
            metric("Mean absolute error", error),
            metric("Mean absolute error of the simple rule", simple_error),
            metric("Root mean squared error", math.sqrt(m.mean_squared_error(y_test, predicted))),
        ]
        better = 1 - error / simple_error if simple_error > 0 else 0.0
        level = "weak" if better < 0.05 or r2 < 0.3 else "good" if r2 >= 0.7 else "fair"
        conclusion = (
            f"On new rows, the prediction of `{target}` differs from the real value by {text(error)} on average. "
            f"The simple rule, which always gives the mean, differs by {text(simple_error)}."
        )
        score, numbers_ = r2, predicted
        shown = np.random.default_rng(SEED).permutation(len(x_test))[:MAX_POINTS]
        points = [[float(y_test.iloc[i]), float(predicted[i])] for i in shown]
    else:
        accuracy, simple_accuracy = m.accuracy_score(y_test, predicted), m.accuracy_score(y_test, simple)
        f1 = m.f1_score(y_test, predicted, average="macro")
        scores = [
            metric("Accuracy on the test rows", accuracy),
            metric("Accuracy of the simple rule", simple_accuracy),
            metric("F1 score (macro)", f1),
            metric("Classes", y.nunique()),
        ]
        better = (accuracy - simple_accuracy) / (1 - simple_accuracy) if simple_accuracy < 1 else 0.0
        if balanced:
            level = "good" if f1 >= 0.75 else "fair" if f1 >= 0.6 else "weak"
        else:
            level = "good" if better >= 0.5 else "fair" if better >= 0.2 else "weak"
        conclusion = (
            f"On new rows, the model gives the correct `{target}` in {of_100(accuracy)} of 100 cases. "
            f"The simple rule, which always gives `{simple[0]}`, is correct in {of_100(simple_accuracy)} of 100."
        )
        score = f1 if balanced else accuracy
        # With two classes, the number is the chance of the last class.
        numbers_ = model.predict_proba(x_test)[:, -1] if len(model.classes_) == 2 else None
        labels = [str(c) for c in y.value_counts().index]
        if len(labels) <= 10:
            confusion = {"labels": labels, "counts": m.confusion_matrix(y_test, predicted, labels=labels).tolist()}
    conclusion += {
        "good": " You can use the model.",
        "fair": " Use the model as a help, and check the important cases.",
        "weak": " The columns do not explain the target well. Do not use the model to decide.",
    }[level]

    sample = min(len(x_test), IMPORTANCE_ROWS)
    importance = permutation_importance(
        model, x_test.iloc[:sample], y_test.iloc[:sample], scoring=scoring, n_repeats=3, random_state=SEED
    ).importances_mean
    order = np.argsort(-importance, kind="stable")
    total = importance[importance > 0].sum()
    if score >= 0.97 and total > 0 and importance[order[0]] / total > 0.9 and len(order) > 1:
        notes.append(
            f"`{x.columns[order[0]]}` almost gives the answer. Use the model only if you know this value before the prediction."
        )
    effect = effects(x_test, numbers_) if numbers_ is not None else {}
    save_model(
        parameters,
        {
            "pipeline": model,
            "features": sum(plan.values(), []),
            "plan": plan,
            "task": task,
            "target": target,
            "error": scores[1]["value"] if task == "regression" else None,
        },
    )
    return {
        "metrics": [*scores, metric("Training rows", len(x)), metric("Test rows", len(x_test))],
        "table": {
            "columns": ["Column", "Importance", "Effect on the prediction"],
            "rows": [[x.columns[i], text(importance[i]), effect.get(x.columns[i], "")] for i in order],
        },
        "conclusion": conclusion,
        "report": {
            "algorithm": algorithm,
            "level": level,
            "score_name": {"r2": "R²", "accuracy": "Accuracy", "f1_macro": "F1 score"}[scoring],
            "candidates": candidates,
            "notes": notes,
            "confusion": confusion,
            "positive": str(model.classes_[-1]) if task == "classification" and len(model.classes_) == 2 else None,
            "points": points,
            "inputs": form_inputs(known, plan),
        },
    }


def table_input(frame, features: list[str]):
    """The columns and their preparation for the models without a target."""
    from sklearn.compose import ColumnTransformer
    from sklearn.impute import SimpleImputer
    from sklearn.pipeline import make_pipeline
    from sklearn.preprocessing import OneHotEncoder, PowerTransformer

    if len(frame) < 20:
        raise UserError("Datara needs 20 or more rows.")
    dates = [name for name in features if frame[name].dtype.kind == "M"]
    plan, notes = choose_columns(frame, [name for name in features if name not in dates])
    notes += [f"Datara does not use the date `{name}` here." for name in dates]
    prepare = ColumnTransformer(
        [
            # Some very large values must not decide the result.
            ("numbers", make_pipeline(SimpleImputer(strategy="median", keep_empty_features=True), PowerTransformer()), plan["numbers"]),
            ("texts", OneHotEncoder(max_categories=10, handle_unknown="infrequent_if_exist", sparse_output=False), plan["texts"]),
        ]
    )
    return plan, notes, prepare, model_input(frame, plan)


def differences(x, part, most: int) -> str:
    """Tells what is special in a group of rows: `part` compared with all rows `x`."""
    found = []
    for name in x.columns:
        if is_number(x[name]):
            usual, here, spread = x[name].mean(), part[name].mean(), x[name].std()
            if spread > 0 and here == here:
                size = abs(here - usual) / spread
                found.append((size, f"{'high' if here > usual else 'low'} `{name}` ({text(here)}, all rows {text(usual)})"))
        else:
            share = part[name].value_counts(normalize=True)
            usual = x[name].value_counts(normalize=True)
            value = (share - usual.reindex(share.index)).idxmax()
            found.append(((share[value] - usual[value]) * 2, f"`{name}` is {value} in {percent(share[value])} (all rows {percent(usual[value])})"))
    found = sorted((f for f in found if f[0] >= 0.3), key=lambda f: -f[0])[:most]
    return "; ".join(t for _, t in found) or "Near the mean of all rows"


def segments(parameters: dict[str, Any], frame, features: list[str]):
    import numpy as np
    from sklearn.cluster import KMeans
    from sklearn.metrics import silhouette_score
    from sklearn.pipeline import Pipeline

    plan, notes, prepare, x = table_input(frame, features)
    sample = x.sample(min(len(x), COMPARE_ROWS), random_state=SEED)
    data = prepare.fit_transform(sample)
    candidates, models = [], {}
    for count in range(2, 9):
        if len(np.unique(data, axis=0)) <= count:
            break
        model = KMeans(count, n_init=5, random_state=SEED).fit(data)
        score = silhouette_score(data, model.labels_, sample_size=min(len(data), 3_000), random_state=SEED)
        models[count] = model
        candidates.append({"algorithm": f"{count} segments", "score": float(score), "spread": None, "seconds": None, "chosen": False})
    if not candidates:
        raise UserError("The rows are almost equal, so there are no segments.")
    best = max(candidates, key=lambda c: c["score"])
    best["chosen"] = True
    model = models[int(best["algorithm"].split()[0])]
    labels = model.predict(prepare.transform(x))
    order = [int(i) for i in np.argsort(-np.bincount(labels, minlength=model.n_clusters))]
    rows = []
    for position, label in enumerate(order, 1):
        part = x[labels == label]
        rows.append([f"Segment {position}", str(len(part)), percent(len(part) / len(x)), differences(x, part, 3)])
    level = "good" if best["score"] >= 0.5 else "fair" if best["score"] >= 0.25 else "weak"
    save_model(parameters, {"pipeline": Pipeline([("prepare", prepare), ("model", model)]), "features": [*plan["texts"], *plan["numbers"]],
                            "plan": plan, "task": "segments", "target": None, "order": order})
    return {
        "metrics": [metric("Segments", len(order)), metric("Separation (from -1 to 1)", best["score"]), metric("Rows", len(x))],
        "table": {"columns": ["Segment", "Rows", "Share", "What is different"], "rows": rows},
        "conclusion": f"Datara found {len(order)} segments. "
        + {
            "good": "They are clearly different.",
            "fair": "They are different, but some rows are between two segments.",
            "weak": "The rows change without clear limits, so the segments are only a way to divide them.",
        }[level],
        "report": {"algorithm": None, "level": level, "score_name": "Separation", "candidates": candidates, "notes": notes,
                   "confusion": None, "positive": None, "points": [], "inputs": form_inputs(frame, plan)},
    }


def anomalies(parameters: dict[str, Any], frame, features: list[str]):
    import numpy as np
    from sklearn.ensemble import IsolationForest
    from sklearn.pipeline import Pipeline

    plan, notes, prepare, x = table_input(frame, features)
    model = Pipeline([("prepare", prepare), ("model", IsolationForest(contamination=UNUSUAL_SHARE, random_state=SEED, n_jobs=-1))])
    model.fit(x.sample(min(len(x), TRAIN_ROWS), random_state=SEED))
    score = -model.score_samples(x)
    # `predict` would calculate all scores again.
    unusual = np.flatnonzero(score > -model["model"].offset_)
    top = unusual[np.argsort(-score[unusual], kind="stable")][:20]
    middle, width = x[plan["numbers"]].median(), x[plan["numbers"]].quantile(0.75) - x[plan["numbers"]].quantile(0.25)
    shares = {name: x[name].value_counts(normalize=True) for name in plan["texts"]}
    rows = []
    for i in top:
        row, reasons = x.iloc[i], []
        for name in plan["numbers"]:
            if width[name] > 0 and abs(row[name] - middle[name]) > 1.5 * width[name]:
                reasons.append((abs(row[name] - middle[name]) / width[name], f"`{name}` is {text(row[name])} (usual {text(middle[name])})"))
        for name in plan["texts"]:
            share = shares[name][row[name]]
            if share < 0.02:
                reasons.append((0.1 / share, f"`{name}` is {row[name]}, as in {percent(share)} of the rows"))
        reasons.sort(key=lambda r: -r[0])
        rows.append([str(i + 1), "; ".join(t for _, t in reasons[:3]) or "The combination of its values is unusual", text(score[i], 3)])
    save_model(parameters, {"pipeline": model, "features": [*plan["texts"], *plan["numbers"]], "plan": plan, "task": "anomalies", "target": None})
    return {
        "metrics": [metric("Unusual rows", len(unusual)), metric("Rows", len(x))],
        "table": {"columns": ["Row", "Why it is unusual", "Score"], "rows": rows},
        "conclusion": f"These are the {len(unusual)} rows that differ the most from the others, about 1 of 100. "
        "An unusual row can be a mistake, a fraud or a good client. Look at it before you remove it.",
        "report": {"algorithm": None, "level": None, "score_name": "", "candidates": [], "notes": notes,
                   "confusion": None, "positive": None, "points": [], "inputs": form_inputs(frame, plan)},
    }


def apply_model(saved: dict[str, Any], frame) -> dict[str, list[Any]]:
    """Makes the new columns of a model for each row."""
    # A model of an earlier version of Datara has no plan.
    x = model_input(frame, saved["plan"]) if "plan" in saved else frame
    pipeline = saved["pipeline"]
    if saved["task"] == "anomalies":
        score = -pipeline.score_samples(x)
        return {"unusual": [bool(v > -pipeline["model"].offset_) for v in score], "unusual_score": [float(v) for v in score]}
    predicted = pipeline.predict(x)
    if saved["task"] == "segments":
        names = {label: f"Segment {position}" for position, label in enumerate(saved["order"], 1)}
        return {"segment": [names[int(v)] for v in predicted]}
    if saved["task"] == "regression":
        return {"prediction": [float(v) for v in predicted]}
    chances = pipeline.predict_proba(x).max(axis=1)
    return {"prediction": [str(v) for v in predicted], "prediction_confidence": [float(v) for v in chances]}


def predict(parameters: dict[str, Any], path: str):
    import os

    import joblib
    import pyarrow as pa
    import pyarrow.parquet as pq

    saved = joblib.load(parameters["model_path"])
    table = pq.read_table(path)
    missing = [name for name in saved["features"] if name not in table.column_names]
    if missing:
        raise UserError("The dataset does not have the columns " + ", ".join(f"`{n}`" for n in missing) + ".")
    columns = apply_model(saved, table.select(saved["features"]).to_pandas(date_as_object=False))
    for name, values in columns.items():
        if name in table.column_names:
            raise UserError(f"The dataset already has a column `{name}`. Rename it first.")
        table = table.append_column(name, pa.array(values))
    output = parameters["output_path"]
    pq.write_table(table, output + ".partial")
    os.replace(output + ".partial", output)
    return {"metrics": [metric("Rows", table.num_rows)], "table": None, "conclusion": "Datara added the result of the model."}


def predict_one(parameters: dict[str, Any], _path: str):
    """Uses the model with one row that the user wrote. A value that is not known is blank."""
    import joblib
    import pandas as pd

    saved = joblib.load(parameters["model_path"])
    if "plan" not in saved:
        raise UserError("An earlier version of Datara made this model. Train it again to try it.")
    plan, values = saved["plan"], parameters["values"]
    row = {}
    for name in saved["features"]:
        value = (values.get(name) or "").strip() or None
        dated = name in plan["dates"] or name in plan["times"]
        try:
            if value and name in plan["numbers"]:
                value = float(value)
            elif value and dated:
                value = pd.Timestamp(value)
        except ValueError:
            raise UserError(f"The value of `{name}` is not valid: {value}.") from None
        row[name] = [pd.NaT if value is None and dated else value]
    frame = pd.DataFrame(row)
    result = {name: found[0] for name, found in apply_model(saved, frame).items()}
    details = []
    if saved["task"] == "classification":
        chances = saved["pipeline"].predict_proba(model_input(frame, plan))[0]
        order = sorted(zip(saved["pipeline"].classes_, chances), key=lambda c: -c[1])[:5]
        details = [metric(str(name), chance) for name, chance in order]
    elif saved["task"] == "regression":
        details = [metric("Usual error", saved["error"])]
    first = next(iter(result.values()))
    if saved["task"] == "anomalies":
        first = "Unusual" if first else "Not unusual"
    return {"metrics": details, "table": None, "conclusion": text(first, 6) if isinstance(first, float) else str(first)}


def run(test: dict[str, Any], path: str) -> dict[str, Any]:
    kind = test.get("test")
    if kind == "t_test":
        return t_test(read_table(path, [test["column"], test["group"]]), test["column"], test["group"])
    if kind == "anova":
        return anova(read_table(path, [test["column"], test["group"]]), test["column"], test["group"])
    if kind == "chi_square":
        return chi_square(read_table(path, [test["left"], test["right"]]), test["left"], test["right"])
    if kind == "normality":
        return normality(read_table(path, [test["column"]]), test["column"])
    if kind == "regression":
        features = list(test["features"])
        if not 1 <= len(features) <= MAX_FEATURES:
            raise UserError(f"Select from 1 to {MAX_FEATURES} features.")
        return regression(read_table(path, [test["target"], *features]), test["target"], features)
    if kind == "forecast":
        data = read_table(path, [test["date"], test["value"]])
        return forecast(data, test["date"], test["value"], int(test["horizon"]))
    if kind == "discover":
        dimensions = list(test["dimensions"])
        if not 1 <= len(dimensions) <= MAX_DIMENSIONS:
            raise UserError(f"Select from 1 to {MAX_DIMENSIONS} dimensions.")
        date = test.get("date")
        data = read_table(path, [test["measure"], *dimensions, *([date] if date else [])])
        return discover(data, test["measure"], dimensions, date)
    raise UserError(f"The operation `{kind}` is not known.")


def handle(line: str | bytes) -> dict[str, Any]:
    request_id = None
    try:
        request = json.loads(line)
        request_id = request.get("request_id")
        if request.get("protocol_version") != PROTOCOL_VERSION:
            raise UserError("The worker does not support this protocol version.")
        operations = {"statistics.test": run, "models.train": train, "models.predict": predict, "models.predict_one": predict_one}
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
