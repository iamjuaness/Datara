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
    value = number(value)
    return "" if value is None else f"{value:.{digits}g}"


def significance(p_value: float | None, yes: str, no: str) -> str:
    p_value = number(p_value)
    if p_value is None:
        return "The test cannot give a p-value for these data."
    if p_value < ALPHA:
        return f"p = {text(p_value)} < {ALPHA}: {yes}"
    return f"p = {text(p_value)} >= {ALPHA}: {no}"


def read_table(path: str, columns: list[str]):
    import pyarrow.parquet as pq

    table = pq.read_table(path, columns=columns)
    return {name: table.column(name).to_pylist() for name in columns}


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
        raise UserError(f"The column `{group}` has {len(found)} groups. A t-test needs 2 groups.")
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
                [term, text(coef[i]), text(std_err[i]), text(t_values[i]), text(p_values[i])]
                for i, term in enumerate(terms)
            ],
        },
        "conclusion": significance(
            f_p,
            "the features explain part of the variation of the target.",
            "the data do not show that the features explain the target.",
        ),
    }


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
    raise UserError(f"The operation `{kind}` is not known.")


def handle(line: str) -> dict[str, Any]:
    request_id = None
    try:
        request = json.loads(line)
        request_id = request.get("request_id")
        if request.get("protocol_version") != PROTOCOL_VERSION:
            raise UserError("The worker does not support this protocol version.")
        if request.get("operation") != "statistics.test":
            raise UserError(f"The operation `{request.get('operation')}` is not known.")
        result = run(request["parameters"], request["input"]["dataset_path"])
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
