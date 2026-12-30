"""The charts and the conclusions of a trained model (stage 31). Each chart has its meaning as a text."""

from __future__ import annotations

import math
import sys
from typing import Any

from catalog import name_of
from common import percent, text
from models import COMPARE_ROWS, SEED, answer_of, is_number, score_of

MAX_POINTS = 300
CALIBRATION_PARTS = 10
# A part with fewer rows has a share that is only chance.
CALIBRATION_ROWS = 20
# The effect of a column repeats these rows for each of its values.
EFFECT_ROWS = 200
EFFECT_VALUES = 20
EFFECT_LEVELS = 10
# The smallest part of the learning curve.
CURVE_ROWS = 30


def chart(kind: str, title: str, x: str, y: str, series: dict[str, Any], conclusion: str, labels: list[str] | None = None) -> dict[str, Any]:
    return {
        "kind": kind, "title": title, "x": x, "y": y, "labels": labels or [], "conclusion": conclusion,
        "series": [{"name": name, "points": [[float(a), float(b)] for a, b in points]} for name, points in series.items()],
    }


def charts_of(model, x, y, x_test, y_test, answer, task, target, classes, positive, scoring, spread, scores, columns, ordered, curve) -> list[dict[str, Any]]:
    """`scores` has the score of the training rows and of the test rows. `columns` are the most important ones."""
    found = []
    if task == "regression":
        found += errors(y_test.to_numpy(dtype=float), answer, target)
    elif task == "classification":
        found += calibration(y_test, answer, classes, positive)
    if curve:
        found += learning(model, x, y, x_test, y_test, scoring, classes, spread, scores, ordered)
    named = positive or (str(y.value_counts().index[0]) if task == "classification" else None)
    return found + [effect(model, x_test, name, target, task, classes, named) for name in columns]


def errors(real, predicted, target: str) -> list[dict[str, Any]]:
    """The predictions and their errors in the test rows."""
    import numpy as np
    from scipy.stats import spearmanr

    error = real - predicted
    size = np.abs(error)
    shown = np.random.default_rng(SEED).permutation(len(real))[:MAX_POINTS]
    parts = [f"Half of the predictions differ by {text(np.quantile(size, 0.5), 3)} or less, and 9 of 10 by {text(np.quantile(size, 0.9), 3)} or less."]
    # The third of the rows with the highest real values. A weak model gives values that are too near the mean.
    top = real >= np.quantile(real, 2 / 3)
    if error[top].mean() > size.mean() / 2:
        parts.append(f"For the highest values of `{target}`, the prediction is usually too low, by {text(error[top].mean(), 3)} on average.")
    grows = spearmanr(predicted, size) if len(np.unique(predicted)) > 1 else None
    if grows is not None and abs(grows.statistic) >= 0.2 and grows.pvalue < 0.01:
        spread = f"The error is larger for the {'high' if grows.statistic > 0 else 'low'} predictions. Do not use one usual error for all the rows."
    else:
        spread = "The size of the error is almost the same for low and high predictions."
    return [
        chart("predicted", "Real values and predictions", f"Real {target}", "Prediction", {"Test rows": [(real[i], predicted[i]) for i in shown]}, " ".join(parts)),
        chart("residuals", "Error of each prediction", "Prediction", "Real value minus prediction", {"Test rows": [(predicted[i], error[i]) for i in shown]}, spread),
    ]


def calibration(real, answer, classes, positive: str | None) -> list[dict[str, Any]]:
    """Compares the chances of the model with the real shares. With more than two classes, it uses the class that the model selects."""
    import numpy as np

    if positive is not None:
        chance, correct = answer[:, list(classes).index(positive)], (real == positive).to_numpy()
    else:
        chance, correct = answer.max(axis=1), classes[answer.argmax(axis=1)] == real.to_numpy()
    count = min(CALIBRATION_PARTS, len(chance) // CALIBRATION_ROWS)
    if count < 2:
        return []
    parts = [part for part in np.array_split(np.argsort(chance, kind="stable"), count)]
    points = [(chance[part].mean(), correct[part].mean()) for part in parts]
    gaps = np.array([share - said for said, share in points])
    # The usual error of a share with these rows.
    noise = np.array([math.sqrt(max(said * (1 - said), 0.01) / len(part)) for part, (said, _) in zip(parts, points)])
    gap, usual = float(np.abs(gaps).mean()), float(noise.mean())
    subject = f"`{positive}`" if positive is not None else "its answer"
    if gap <= max(0.03, 1.5 * usual):
        conclusion = f"You can read the chance of {subject} as a real share. The two differ by {percent(gap)} on average."
    else:
        mean = float(gaps.mean())
        way = "too high" if mean < -gap / 2 else "too low" if mean > gap / 2 else "too near 50%" if (np.sign(gaps) * np.sign(np.array([p[0] for p in points]) - 0.5)).mean() > 0 else "too sure"
        conclusion = f"The chance of {subject} is {way}. It differs from the real share by {percent(gap)} on average. Use it to put the rows in order, not as a real share."
    return [chart("calibration", "The chances and the real shares", "Chance of the model", "Real share", {"Test rows": points}, conclusion)]


def learning(model, x, y, x_test, y_test, scoring: str, classes, spread: float, scores: tuple[float, float], ordered: bool) -> list[dict[str, Any]]:
    """Trains the model again with fewer rows. It tells if more rows can help."""
    import numpy as np
    from sklearn.base import clone

    from models import SCORES

    label, _, lower = SCORES[scoring]
    most = min(len(x), COMPARE_ROWS)
    order = np.arange(len(x))[::-1] if ordered else np.random.default_rng(SEED).permutation(len(x))
    own, new = [], []
    for size in (most // 8, most // 4, most // 2):
        if size < CURVE_ROWS:
            continue
        # With a date, a small part has the newest rows.
        some = np.sort(order[:size])
        try:
            fitted = clone(model).fit(x.iloc[some], y.iloc[some])
            own.append((size, score_of(y.iloc[some], answer_of(fitted, x.iloc[some], classes), scoring, classes)))
            new.append((size, score_of(y_test, answer_of(fitted, x_test, classes), scoring, classes)))
        except ValueError as error:
            # For example, a small part has only one class.
            print(f"{size} rows left out of the learning curve: {error}", file=sys.stderr)
    own, new = [p for p in own if math.isfinite(p[1])], [p for p in new if math.isfinite(p[1])]
    if not new:
        return []
    gain = (new[-1][1] - scores[1]) if lower else (scores[1] - new[-1][1])
    if gain > spread:
        conclusion = f"The score is still better with more rows: from {text(new[-1][1], 3)} to {text(scores[1], 3)} after the last step. More rows can help."
    else:
        conclusion = "The last rows did not make the score clearly better. More rows of the same kind will help little. Other columns can help more."
    return [chart("learning", "More rows, better score?", "Training rows", label, {"Test rows": [*new, (len(x), scores[1])], "Its own rows": [*own, (len(x), scores[0])]}, conclusion)]


def effect(model, x, name: str, target: str, task: str, classes, positive: str | None) -> dict[str, Any]:
    """The mean prediction when all the rows have the same value of a column: the partial dependence."""
    import numpy as np
    import pandas as pd

    rows = x.iloc[:EFFECT_ROWS]
    if is_number(x[name]):
        known = x[name].dropna()
        values = np.unique(np.quantile(known, np.linspace(0.02, 0.98, EFFECT_VALUES), method="nearest")) if len(known) else np.array([0.0])
    else:
        values = x[name].value_counts().index[:EFFECT_LEVELS]
    many = pd.concat([rows.assign(**{name: value}) for value in values], ignore_index=True).astype(x.dtypes.to_dict())
    if task == "classification":
        found, what = answer_of(model, many, classes)[:, [str(c) for c in classes].index(positive)], f"chance of `{positive}`"
    else:
        found, what = answer_of(model, many), "risk" if task == "survival" else f"prediction of `{target}`"
    means = found.reshape(len(values), len(rows)).mean(axis=1)
    say = percent if task == "classification" else lambda value: text(value, 3)
    high, low = int(means.argmax()), int(means.argmin())
    if is_number(x[name]):
        steps = np.diff(means)
        if len(steps) and max(steps[steps > 0].sum(), -steps[steps < 0].sum()) >= 0.9 * np.abs(steps).sum():
            conclusion = f"When `{name}` goes from {text(values[0], 3)} to {text(values[-1], 3)}, the {what} goes from {say(means[0])} to {say(means[-1])}."
        else:
            conclusion = f"The {what} is highest ({say(means[high])}) when `{name}` is near {text(values[high], 3)}, and lowest ({say(means[low])}) near {text(values[low], 3)}."
        points, labels = list(zip(values, means)), []
    else:
        conclusion = f"The {what} is highest with `{values[high]}` ({say(means[high])}) and lowest with `{values[low]}` ({say(means[low])})."
        points, labels = list(enumerate(means)), [str(v) for v in values]
    axis = what[0].upper() + what[1:].replace("`", "")
    return chart("effect", f"The effect of {name}", name, axis, {"Mean prediction": points}, f"{conclusion} The other columns do not change here.", labels)


def clear(first, second) -> bool:
    """Tells if the difference of two candidates is larger than the noise of the folds.

    The parts of a cross-validation share rows, so the usual t-test finds too many differences.
    This one has the correction of Nadeau and Bengio.
    """
    import numpy as np
    from scipy.stats import t

    difference = np.asarray(first) - np.asarray(second)
    count = len(difference)
    error = difference.std(ddof=1) * math.sqrt(1 / count + 1 / (count - 1))
    return bool(abs(difference.mean()) > t.ppf(0.975, count - 1) * error)


def findings_of(found, chosen: str, forced: bool, label: str, lower: bool, target: str, plan, ordered: bool, score: float, simple: float, spread: float) -> list[str]:
    """What the analyst can say about the model, and what not."""
    lines = []
    rivals = sorted((c for name, c in found.items() if name not in ("baseline", chosen)), key=lambda c: c["score"] if lower else -c["score"])
    if chosen in found:
        own = found[chosen]
        line = f"In the comparison, `{name_of(chosen)}` has a {label} of {text(own['score'], 3)}."
        if "baseline" in found:
            line += f" The simple rule has {text(found['baseline']['score'], 3)}."
        lines.append(line)
        if rivals:
            second = rivals[0]
            gap = own["score"] - second["score"]
            better = gap < 0 if lower else gap > 0
            line = f"The {'second one' if better else 'highest place'} is `{name_of(second['algorithm'])}` with {text(second['score'], 3)}, a difference of {text(abs(gap), 2)}."
            if clear(own["scores"], second["scores"]):
                line += " This is more than the noise of the folds."
                simpler = " The gain is small, so Datara still prefers the simpler model."
            else:
                line += " This is not more than the noise of the folds, so do not say that one is better."
                simpler = " Datara prefers the simpler model."
            lines.append(line + ("" if better or forced else simpler))
    gain = simple - score if lower else score - simple
    if gain > 2 * spread:
        lines.append(f"On the test rows, the {label} is {text(score, 3)}, and the simple rule has {text(simple, 3)}. The columns help to know `{target}`.")
    else:
        lines.append(f"On the test rows, the {label} is {text(score, 3)}, and the simple rule has {text(simple, 3)}. This difference can be chance. Do not say that the columns help to know `{target}`.")
    if len(found) > 5:
        lines.append(f"Datara compared {len(found) - 1} models, so the best score of the comparison is a little too high. Give the score of the test rows to other persons.")
    if not ordered and (plan["dates"] or plan["times"]):
        lines.append("The test rows are from the same dates as the training. If you want to predict later dates, use the newest rows for the test.")
    lines.append(f"Do not say that a column causes `{target}`. The model only finds columns that change together with it.")
    return lines
