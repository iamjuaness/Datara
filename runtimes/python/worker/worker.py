"""Datara Python Worker (spec 7, 11.14).

The app starts this script for one request. The script reads one NDJSON request from
stdin and writes one NDJSON response to stdout. Logs go to stderr.
"""

from __future__ import annotations

import json
import math
import sys
from typing import Any

PROTOCOL_VERSION = "1.0"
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


MAX_MODEL_CATEGORIES = 50
MAX_MODEL_FEATURES = 50
MAX_IMPORTANCE_ROWS = 50_000
SEED = 42
ALGORITHMS = ("linear", "random_forest", "gradient_boosting")


def model_frame(path: str, columns: list[str]):
    import pyarrow.parquet as pq

    return pq.read_table(path, columns=list(dict.fromkeys(columns))).to_pandas()


def pipeline(frame, features: list[str], task: str, algorithm: str):
    import pandas as pd
    from sklearn.compose import ColumnTransformer
    from sklearn.ensemble import (
        HistGradientBoostingClassifier,
        HistGradientBoostingRegressor,
        RandomForestClassifier,
        RandomForestRegressor,
    )
    from sklearn.impute import SimpleImputer
    from sklearn.linear_model import LinearRegression, LogisticRegression
    from sklearn.pipeline import Pipeline, make_pipeline
    from sklearn.preprocessing import OneHotEncoder, StandardScaler

    numeric, text = [], []
    for name in features:
        column = frame[name]
        if pd.api.types.is_bool_dtype(column) or not pd.api.types.is_numeric_dtype(column):
            if column.nunique(dropna=True) > MAX_MODEL_CATEGORIES:
                raise UserError(f"The column `{name}` has more than {MAX_MODEL_CATEGORIES} categories.")
            text.append(name)
        else:
            numeric.append(name)
    number_steps = [SimpleImputer(strategy="median")]
    if algorithm == "linear":
        number_steps.append(StandardScaler())
    prepare = ColumnTransformer(
        [
            ("numbers", make_pipeline(*number_steps), numeric),
            (
                "categories",
                make_pipeline(
                    SimpleImputer(strategy="most_frequent"),
                    OneHotEncoder(handle_unknown="ignore", sparse_output=False),
                ),
                text,
            ),
        ]
    )
    models = {
        ("regression", "linear"): lambda: LinearRegression(),
        ("regression", "random_forest"): lambda: RandomForestRegressor(n_estimators=200, random_state=SEED, n_jobs=-1),
        ("regression", "gradient_boosting"): lambda: HistGradientBoostingRegressor(random_state=SEED),
        ("classification", "linear"): lambda: LogisticRegression(max_iter=1000),
        ("classification", "random_forest"): lambda: RandomForestClassifier(n_estimators=200, random_state=SEED, n_jobs=-1),
        ("classification", "gradient_boosting"): lambda: HistGradientBoostingClassifier(random_state=SEED),
    }
    return Pipeline([("prepare", prepare), ("model", models[(task, algorithm)]())])


def train(parameters: dict[str, Any], path: str):
    import os

    import joblib
    import numpy as np
    import pandas as pd
    import sklearn
    from sklearn import metrics as m
    from sklearn.inspection import permutation_importance
    from sklearn.model_selection import train_test_split

    task, target, algorithm = parameters["task"], parameters["target"], parameters["algorithm"]
    features = list(dict.fromkeys(parameters["features"]))
    if task not in ("regression", "classification"):
        raise UserError(f"The task `{task}` is not known.")
    if algorithm not in ALGORITHMS:
        raise UserError(f"The algorithm `{algorithm}` is not known.")
    if not 1 <= len(features) <= MAX_MODEL_FEATURES or target in features:
        raise UserError(f"Select from 1 to {MAX_MODEL_FEATURES} features that are not the target.")
    frame = model_frame(path, [target, *features]).dropna(subset=[target])
    if task == "regression":
        if not pd.api.types.is_numeric_dtype(frame[target]) or pd.api.types.is_bool_dtype(frame[target]):
            raise UserError(f"The target `{target}` is not a number column. Use classification.")
        frame = frame[np.isfinite(frame[target].astype(float))]
    else:
        frame[target] = frame[target].astype(str)
        classes = frame[target].nunique()
        if classes < 2 or classes > MAX_MODEL_CATEGORIES:
            raise UserError(f"The target `{target}` must have from 2 to {MAX_MODEL_CATEGORIES} classes.")
    if len(frame) < 20:
        raise UserError("The model needs 20 or more rows with a target value.")
    x, y = frame[features], frame[target]
    stratify = y if task == "classification" and y.value_counts().min() >= 2 else None
    x_train, x_test, y_train, y_test = train_test_split(x, y, test_size=0.2, random_state=SEED, stratify=stratify)
    model = pipeline(frame, features, task, algorithm).fit(x_train, y_train)
    predicted = model.predict(x_test)
    if task == "regression":
        scores = [
            metric("R² on the test rows", m.r2_score(y_test, predicted)),
            metric("Mean absolute error", m.mean_absolute_error(y_test, predicted)),
            metric("Root mean squared error", math.sqrt(m.mean_squared_error(y_test, predicted))),
        ]
        scoring = "r2"
    else:
        scores = [
            metric("Accuracy on the test rows", m.accuracy_score(y_test, predicted)),
            metric("F1 score (macro)", m.f1_score(y_test, predicted, average="macro")),
            metric("Classes", y.nunique()),
        ]
        scoring = "accuracy"
    sample = min(len(x_test), MAX_IMPORTANCE_ROWS)
    importance = permutation_importance(
        model, x_test.iloc[:sample], y_test.iloc[:sample], scoring=scoring, n_repeats=5, random_state=SEED
    )
    order = np.argsort(-importance.importances_mean)
    model_path = parameters["model_path"]
    partial = model_path + ".partial"
    os.makedirs(os.path.dirname(model_path), exist_ok=True)
    joblib.dump(
        {"pipeline": model, "features": features, "task": task, "target": target, "sklearn": sklearn.__version__},
        partial,
    )
    os.replace(partial, model_path)
    return {
        "metrics": [*scores, metric("Training rows", len(x_train)), metric("Test rows", len(x_test))],
        "table": {
            "columns": ["Feature", "Importance", "Standard deviation"],
            "rows": [
                [features[i], text(importance.importances_mean[i]), text(importance.importances_std[i])]
                for i in order
            ],
        },
        "conclusion": (
            "The importance is the loss of the score when the values of the feature are mixed. "
            "A feature near 0 does not help the model."
        ),
    }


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
    if "prediction" in table.column_names:
        raise UserError("The dataset already has a column `prediction`. Rename it first.")
    features = table.select(saved["features"]).to_pandas()
    predicted = saved["pipeline"].predict(features)
    values = [str(v) for v in predicted] if saved["task"] == "classification" else [float(v) for v in predicted]
    table = table.append_column("prediction", pa.array(values))
    output = parameters["output_path"]
    pq.write_table(table, output + ".partial")
    os.replace(output + ".partial", output)
    return {"metrics": [metric("Rows", table.num_rows)], "table": None, "conclusion": "The prediction column was added."}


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


def handle(line: str) -> dict[str, Any]:
    request_id = None
    try:
        request = json.loads(line)
        request_id = request.get("request_id")
        if request.get("protocol_version") != PROTOCOL_VERSION:
            raise UserError("The worker does not support this protocol version.")
        operations = {"statistics.test": run, "models.train": train, "models.predict": predict}
        operation = operations.get(request.get("operation"))
        if operation is None:
            raise UserError(f"The operation `{request.get('operation')}` is not known.")
        result = operation(request["parameters"], request["input"]["dataset_path"])
        return {"protocol_version": PROTOCOL_VERSION, "request_id": request_id, "status": "completed", "result": result}
    except UserError as error:
        return {
            "protocol_version": PROTOCOL_VERSION,
            "request_id": request_id,
            "status": "failed",
            "error": {"code": "VALIDATION_FAILED", "message": str(error)},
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
    line = sys.stdin.readline()
    sys.stdout.write(json.dumps(handle(line), allow_nan=False) + "\n")
    sys.stdout.flush()


if __name__ == "__main__":
    main()
