"""The models of Datara (spec 11.15, 11.22 and stage 19): training, use, explanation and checks.

The app sends the file of the data and the file of the model. A result has the shape of `StatResult`.
"""

from __future__ import annotations

import math
import os
import re
import sys
from typing import Any

from common import UserError, metric, percent, positive_of, text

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
# The search of settings stops at the first of these limits, for each algorithm.
SEARCH_TRIES = 30
SEARCH_SECONDS = 60
MAX_CURVE_POINTS = 100
# An explanation starts from these training rows.
BACKGROUND_ROWS = 40
MIN_CHECK_ROWS = 30
# With fewer rows, a check finds only the large changes.
SAFE_CHECK_ROWS = 300
# The usual limits of the population stability index.
SOME_CHANGE, LARGE_CHANGE = 0.1, 0.25
SCORE_NAMES = {"r2": "R²", "accuracy": "Accuracy", "f1_macro": "F1 score"}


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


def search_space(algorithm: str) -> dict[str, Any]:
    """The settings that the search can change."""
    from scipy.stats import loguniform

    if algorithm == "linear":
        return {"alpha": loguniform(1e-3, 1e3)}
    if algorithm == "gradient_boosting":
        return {
            "learning_rate": loguniform(0.02, 0.3),
            "max_iter": [50, 100, 200, 400],
            "max_leaf_nodes": [4, 8, 15, 31, 63],
            "min_samples_leaf": [5, 10, 20, 50],
            "l2_regularization": loguniform(1e-3, 10),
        }
    return {"max_depth": [None, 6, 12], "min_samples_leaf": [1, 2, 5, 10, 20], "max_features": [0.3, 0.5, 0.7, 1.0]}


def estimator(plan: dict[str, list[str]], x, task: str, algorithm: str, balanced: bool = False, settings: dict[str, Any] | None = None):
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
    return Pipeline([("prepare", prepare), ("model", model.set_params(**(settings or {})))])


def compare(plan, x, y, task: str, scoring: str, balanced: bool, ordered: bool, algorithms: list[str], tune: bool):
    """Scores the simple rule and each algorithm with a cross-validation, and marks the one to use.

    Returns the candidates, and the settings that the search found for each algorithm.
    """
    import time

    from sklearn.model_selection import KFold, ParameterSampler, StratifiedKFold, TimeSeriesSplit, cross_val_score

    count = 5 if len(x) <= 5_000 else 3
    if ordered:
        folds = TimeSeriesSplit(3)
    elif task == "classification" and y.value_counts().min() >= count:
        folds = StratifiedKFold(count, shuffle=True, random_state=SEED)
    else:
        folds = KFold(count, shuffle=True, random_state=SEED)
    found, better = [], {}

    def scores_of(algorithm: str, settings: dict[str, Any] | None = None):
        return cross_val_score(
            estimator(plan, x, task, algorithm, balanced, settings), x, y, cv=folds, scoring=scoring, error_score="raise"
        )

    def add(name: str, scores, start: float) -> None:
        spread = float(scores.std() / math.sqrt(len(scores)))
        found.append({"algorithm": name, "score": float(scores.mean()), "spread": spread, "seconds": round(time.perf_counter() - start, 2), "chosen": False})

    for algorithm in ("baseline", *algorithms):
        start = time.perf_counter()
        try:
            add(algorithm, scores_of(algorithm), start)
        except ValueError as error:
            # For example, a part of the rows has only one class.
            print(f"{algorithm} left out: {error}", file=sys.stderr)
            continue
        if not tune or algorithm == "baseline":
            continue
        start, best = time.perf_counter(), None
        for settings in ParameterSampler(search_space(algorithm), SEARCH_TRIES, random_state=SEED):
            if best is not None and time.perf_counter() - start > SEARCH_SECONDS:
                break
            scores = scores_of(algorithm, settings)
            if best is None or scores.mean() > best.mean():
                best, better[algorithm] = scores, settings
        add(f"{algorithm}:tuned", best, start)
    models = [c for c in found if c["algorithm"] != "baseline"]
    if not models:
        raise UserError("The table has too few rows of each class to compare models.")
    best = max(models, key=lambda c: c["score"])
    # The models are in order from the simplest, so the first one near the best score wins.
    next(c for c in models if c["score"] >= best["score"] - best["spread"])["chosen"] = True
    return found, better


def curve_of(real, chances) -> dict[str, Any] | None:
    """The correct and the false alarms of each limit. `real` tells which rows have the value to find."""
    import numpy as np

    positives = int(real.sum())
    if not 0 < positives < len(real):
        return None
    order = np.argsort(-chances, kind="stable")
    ordered = chances[order]
    # Rows with the same chance get the same decision.
    ends = np.append(np.flatnonzero(np.diff(ordered)), len(ordered) - 1)
    some = np.linspace(0, len(ends) - 1, MAX_CURVE_POINTS - 1).round().astype(int)
    # The usual decision of the model is at 50%, so the curve always has that point.
    usual = max(0, int((ordered[ends] >= 0.5).sum()) - 1)
    ends = ends[np.unique([*some, usual])]
    correct = np.cumsum(real[order])[ends]
    # The limit is a little lower than the chance, so the text of the limit still includes the row.
    points = [[math.floor(ordered[end] * 1e6) / 1e6, int(tp), int(end + 1 - tp)] for end, tp in zip(ends, correct)]
    return {"positives": positives, "negatives": len(real) - positives, "points": points}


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


def counts_of(column, bins: dict[str, Any]):
    """The rows of a column in each bin. The last bin has the blanks."""
    import numpy as np

    if "edges" in bins:
        values = column.to_numpy(dtype=float)
        blank = np.isnan(values)
        found = np.where(blank, len(bins["edges"]) + 1, np.searchsorted(bins["edges"], values, side="right"))
        return np.bincount(found, minlength=len(bins["edges"]) + 2)
    counts = column.value_counts().reindex(bins["levels"], fill_value=0).to_numpy()
    return np.append(counts, len(column) - counts.sum())


def reference_of(column) -> dict[str, Any]:
    """What a check needs to know about a column of the training."""
    import numpy as np

    if is_number(column):
        known = column.dropna()
        bins = {"edges": np.unique(np.quantile(known, np.linspace(0.1, 0.9, 9))) if len(known) else np.array([]), "mean": float(known.mean())}
    else:
        bins = {"levels": list(column.value_counts().index[:MAX_LEVELS])}
    return {**bins, "counts": counts_of(column, bins)}


def change_of(column, reference: dict[str, Any]) -> tuple[float, str]:
    """How much a column changed after the training: the population stability index without its usual noise."""
    import numpy as np
    from scipy.stats import chi2

    before, now = reference["counts"], counts_of(column, reference)
    used = (before + now) > 0
    before, now = before[used] + 0.5, now[used] + 0.5
    p, q = before / before.sum(), now / now.sum()
    index, unit = float(((q - p) * np.log(q / p)).sum()), 1 / before.sum() + 1 / now.sum()
    # Two samples of the same data also have an index: a chi-square value by this unit. With few rows,
    # it can be large. Only a larger index is a change, and the mean of the noise is not part of it.
    value = index - (len(p) - 1) * unit if index > chi2.ppf(0.999, max(1, len(p) - 1)) * unit else 0.0
    if "edges" in reference:
        detail = f"Mean {text(column.mean())}. In the training: {text(reference['mean'])}."
    else:
        shares = [(count / len(column), old / reference["counts"].sum(), level) for level, count, old in zip([*reference["levels"], "other values"], counts_of(column, reference), reference["counts"])]
        share, old, level = max(shares, key=lambda s: abs(s[0] - s[1]))
        detail = f"`{level}` is {percent(share)} of the rows. In the training: {percent(old)}."
    return value, detail


def spread_of(real, predicted, scoring: str) -> float:
    """The standard error of a score, from samples of the same rows."""
    import numpy as np

    random = np.random.default_rng(SEED)
    real, predicted = np.asarray(real), np.asarray(predicted)
    size = min(len(real), IMPORTANCE_ROWS)
    scores = [score_of(real[some], predicted[some], scoring) for some in (random.integers(0, len(real), size) for _ in range(100))]
    # A smaller sample has a larger error.
    return float(np.nanstd(scores) * math.sqrt(size / len(real)))


def score_of(real, predicted, scoring: str) -> float:
    from sklearn import metrics as m

    if scoring == "r2":
        return m.r2_score(real, predicted)
    return m.f1_score(real, predicted, average="macro") if scoring == "f1_macro" else m.accuracy_score(real, predicted)


def keys_of(x, y):
    """One number for each row, to know if the model already learned from an equal row."""
    from pandas.util import hash_pandas_object

    return hash_pandas_object(x.assign(**{"\0target": y.astype(str)}), index=False).to_numpy()


def of_100(share: float) -> int:
    """100 of 100 means that all cases are correct."""
    return 100 if share == 1 else min(99, round(share * 100))


def save_model(parameters: dict[str, Any], content: dict[str, Any]) -> None:

    import joblib
    import sklearn

    path = parameters["model_path"]
    os.makedirs(os.path.dirname(path), exist_ok=True)
    joblib.dump({**content, "sklearn": sklearn.__version__}, path + ".partial", compress=1)
    os.replace(path + ".partial", path)


def train(parameters: dict[str, Any], path: str):
    import numpy as np
    import sklearn
    from sklearn import metrics as m
    from pandas.util import hash_pandas_object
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
    candidates, settings = [], None
    tune = bool(parameters.get("tune"))
    if algorithm == "auto" or tune:
        # The rows keep their order, because the comparison by date needs it.
        some = np.sort(np.random.default_rng(SEED).permutation(len(x))[:COMPARE_ROWS])
        algorithms = list(ALGORITHMS) if algorithm == "auto" else [algorithm]
        candidates, better_settings = compare(plan, x.iloc[some], y.iloc[some], task, scoring, balanced, bool(date), algorithms, tune)
        algorithm, tuned = (*next(c["algorithm"] for c in candidates if c["chosen"]).split(":"), "")[:2]
        settings = better_settings[algorithm] if tuned else None
        if tune and not tuned:
            notes.append("The search did not find settings that are clearly better than the usual ones.")

    model = estimator(plan, x, task, algorithm, balanced, settings).fit(x, y)
    predicted = model.predict(x_test)
    simple = estimator(plan, x, task, "baseline").fit(x, y).predict(x_test)
    confusion, points, curve, positive = None, [], None, None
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
        numbers_ = None
        if len(model.classes_) == 2:
            positive = positive_of(y)
            numbers_ = model.predict_proba(x_test)[:, list(model.classes_).index(positive)]
            real = (y_test == positive).to_numpy()
            curve = curve_of(real, numbers_)
            if curve:
                scores += [metric("AUC", m.roc_auc_score(real, numbers_)), metric("Average precision", m.average_precision_score(real, numbers_))]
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
    learned = x.iloc[:IMPORTANCE_ROWS]
    training_score = score_of(y.iloc[:IMPORTANCE_ROWS], model.predict(learned), scoring)
    scores.append(metric(f"{SCORE_NAMES[scoring]} on the training rows", training_score))
    if training_score - score > 0.15 and level != "good":
        notes.append(
            f"The {SCORE_NAMES[scoring]} is {text(training_score, 2)} on the training rows and {text(score, 2)} on the test rows. "
            "The model learned details that do not repeat. More rows or fewer columns can help."
        )
    save_model(
        parameters,
        {
            "pipeline": model,
            "features": sum(plan.values(), []),
            "plan": plan,
            "task": task,
            "target": target,
            "error": scores[1]["value"] if task == "regression" else None,
            "positive": positive,
            "scoring": scoring,
            "score": float(score),
            "spread": spread_of(y_test, predicted, scoring),
            "date": date,
            "until": frame[date].max() if date else None,
            "background": x.sample(min(len(x), BACKGROUND_ROWS), random_state=SEED),
            "reference": {name: reference_of(x[name]) for name in [*plan["texts"], *plan["numbers"]]},
            "seen": np.unique(keys_of(x, y)),
        },
    )
    chosen = model["model"].get_params()
    used = [(name, chosen[name]) for name in search_space(algorithm)]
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
            "score_name": SCORE_NAMES[scoring],
            "score": float(score),
            # The mark has the position of each row in the table, because the sample keeps the part of each class.
            "test_rows": f"{int(hash_pandas_object(y_test).sum()):016x}",
            "candidates": candidates,
            "notes": notes,
            "confusion": confusion,
            "positive": positive,
            "curve": curve,
            "settings": [[name, text(value) if isinstance(value, float) else str(value)] for name, value in used] + [["random_state", str(SEED)], ["scikit-learn", sklearn.__version__]],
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


def apply_model(saved: dict[str, Any], frame, threshold: float | None = None) -> dict[str, list[Any]]:
    """Makes the new columns of a model for each row. `threshold` is the limit for the value to find."""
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
    chances = pipeline.predict_proba(x)
    found = {"prediction": [str(v) for v in predicted], "prediction_confidence": [float(v) for v in chances.max(axis=1)]}
    if saved.get("positive"):
        names = [str(c) for c in pipeline.classes_]
        chance = chances[:, names.index(saved["positive"])]
        if threshold is not None:
            other = next(name for name in names if name != saved["positive"])
            found["prediction"] = [saved["positive"] if c >= threshold else other for c in chance]
        found["prediction_chance"] = [float(c) for c in chance]
    return found


def explain(saved: dict[str, Any], x) -> dict[str, Any] | None:
    """How much each column adds to the prediction of one row: the Shapley values.

    Each run starts from a training row and changes its columns, one by one, to the values of the row.
    The mean change of a column in all the runs is its part, so the parts add up to the prediction.
    """
    import numpy as np
    import pandas as pd

    # A model of an earlier version of Datara has no training rows.
    if "background" not in saved:
        return None
    background, pipeline, plan = saved["background"], saved["pipeline"], saved["plan"]
    if saved["task"] == "classification":
        chosen = int(pipeline.predict_proba(x)[0].argmax())
        value = lambda rows: pipeline.predict_proba(rows)[:, chosen]  # noqa: E731
    else:
        value = pipeline.predict
    dated = [*plan["dates"], *plan["times"]]
    # The parts of a date change together.
    group = [next((d for d in dated if name.startswith(f"{d} (")), name) if name not in (*plan["texts"], *plan["numbers"]) else name for name in x.columns]
    names = list(dict.fromkeys(group))
    random = np.random.default_rng(SEED)
    orders = np.array([random.permutation(len(names)) for _ in range(len(background))])
    # The opposite order corrects most of the error of the first one.
    orders = np.concatenate([orders, len(names) - 1 - orders])
    starts = np.concatenate([np.arange(len(background))] * 2)
    steps = len(names) + 1
    changed = orders[:, None, :] < np.arange(steps)[None, :, None]
    rows = pd.DataFrame({
        column: np.where(changed[:, :, names.index(owner)].ravel(), x[column].iloc[0], np.repeat(background[column].to_numpy()[starts], steps))
        for column, owner in zip(x.columns, group)
    }).astype(x.dtypes.to_dict())
    values = value(rows).reshape(len(orders), steps)
    runs = np.arange(len(orders))
    parts = [(name, float((values[runs, orders[:, i] + 1] - values[runs, orders[:, i]]).mean())) for i, name in enumerate(names)]
    parts.sort(key=lambda p: -abs(p[1]))
    return {"start": float(values[:, 0].mean()), "parts": parts}


def load(path: str) -> dict[str, Any]:
    """Opens a model file. A project file (.dtr) has no model files, because a model file can run code."""
    import joblib

    if not os.path.exists(path):
        raise UserError("This project does not have the file of the model. Train the model again to use it.")
    return joblib.load(path)


def check(parameters: dict[str, Any], path: str):
    """Compares the data of today with the training data, and the score of today with the score of the test rows."""
    import numpy as np
    import pandas as pd
    import pyarrow.parquet as pq

    saved = load(parameters["model_path"])
    if "reference" not in saved:
        raise UserError("An earlier version of Datara made this model. Train it again to check it.")
    names = pq.read_schema(path).names
    missing = [name for name in saved["features"] if name not in names]
    if missing:
        raise UserError("The table does not have the columns " + ", ".join(f"`{n}`" for n in missing) + ".")
    plan, target, date, scoring = saved["plan"], saved["target"], saved["date"], saved["scoring"]
    frame, notes = model_frame(path, [n for n in [*saved["features"], target, date] if n in names]), []
    if date in names:
        newer = frame[frame[date] > saved["until"]]
        if len(newer) >= MIN_CHECK_ROWS:
            frame = newer
            notes.append(f"Datara used only the {len(newer):,} rows after {saved['until']:%Y-%m-%d}, the last date of the training.")
        else:
            notes.append(f"{f'Only {len(newer)}' if len(newer) else 'No'} rows are after {saved['until']:%Y-%m-%d}, the last date of the training, so Datara used all the rows.")
    if len(frame) < MIN_CHECK_ROWS:
        raise UserError(f"A check needs {MIN_CHECK_ROWS} or more rows.")
    if len(frame) < SAFE_CHECK_ROWS:
        notes.append(f"With only {len(frame)} rows, Datara finds only the large changes.")
    if len(frame) > TRAIN_ROWS:
        notes.append(f"Datara used {TRAIN_ROWS:,} of the {len(frame):,} rows, at random.")
        frame = frame.sample(TRAIN_ROWS, random_state=SEED)
    x = model_input(frame, plan)

    changes = []
    for name, reference in saved["reference"].items():
        value, detail = change_of(x[name], reference)
        changes.append((value, name, detail))
    changes.sort(key=lambda c: -c[0])
    large = [name for value, name, _ in changes if value >= LARGE_CHANGE]
    some = [name for value, name, _ in changes if SOME_CHANGE <= value < LARGE_CHANGE]
    shown = ", ".join(f"`{name}`" for name in (large or some)[:5])
    metrics_, label, before = [metric("Rows", len(x))], SCORE_NAMES[scoring], saved["score"]

    real = frame[target].dropna() if target in names else pd.Series(dtype=object)
    if saved["task"] == "regression" and len(real):
        real = pd.to_numeric(real, errors="coerce").replace([np.inf, -np.inf], np.nan).dropna()
    elif len(real):
        real = texts(real)
        unknown = sorted(set(real) - {str(c) for c in saved["pipeline"].classes_})
        if unknown:
            notes.append(f"`{target}` has values that the model does not know: " + ", ".join(f"`{v}`" for v in unknown[:5]) + ".")
    level = "changed" if large else "watch" if some else "stable"
    if len(real) >= MIN_CHECK_ROWS:
        known = x.loc[real.index]
        predicted = saved["pipeline"].predict(known)
        now, error = score_of(real, predicted, scoring), spread_of(real, predicted, scoring)
        metrics_ = [metric(f"{label} now", now), metric(f"{label} on the test rows", before), *metrics_]
        if saved["task"] == "regression":
            metrics_ += [metric("Mean absolute error now", float(np.abs(real - predicted).mean())), metric("Mean absolute error on the test rows", saved["error"])]
        repeated = float(np.isin(keys_of(known, real), saved["seen"]).mean())
        if repeated >= 0.01:
            notes.append(f"{percent(repeated)} of the rows are equal to rows that the model learned from, so the score of today can be too high.")
        # Two samples never have the same score. A difference must be larger than the usual error.
        worse = before - now > max(0.02, 2 * math.hypot(error, saved["spread"]))
        compared = f"The {label} is {text(now, 3)}. It was {text(before, 3)} on the test rows of the training."
        if worse:
            level = "changed"
            conclusion = f"The model is worse on these rows. {compared} Train it again with the new rows." + (f" These columns changed: {shown}." if shown else "")
        else:
            # The change of a column is not a problem while the score is good.
            level = "watch" if large or some else "stable"
            conclusion = f"The model works as before. {compared}" + (f" But these columns changed: {shown}. Check the model again soon." if shown else "")
    else:
        conclusion = f"The rows have no real values of `{target}`, so Datara compared only the columns. " + {
            "changed": f"These columns changed much: {shown}. The predictions can be wrong.",
            "watch": f"These columns changed a little: {shown}.",
            "stable": "They are like the columns of the training.",
        }[level]
    if plan["dates"] or plan["times"]:
        notes.append("Datara does not compare the date columns, because new rows have new dates.")
    names_of = lambda value: "Large" if value >= LARGE_CHANGE else "Small" if value >= SOME_CHANGE else "No change"  # noqa: E731
    return {
        "level": level,
        "metrics": metrics_,
        "table": {"columns": ["Column", "Change", "Index", "Detail"], "rows": [[name, names_of(value), text(value, 2) or "0", detail] for value, name, detail in changes]},
        "conclusion": conclusion,
        "notes": notes,
    }


def predict(parameters: dict[str, Any], path: str):

    import pyarrow as pa
    import pyarrow.parquet as pq

    saved = load(parameters["model_path"])
    table = pq.read_table(path)
    missing = [name for name in saved["features"] if name not in table.column_names]
    if missing:
        raise UserError("The dataset does not have the columns " + ", ".join(f"`{n}`" for n in missing) + ".")
    columns = apply_model(saved, table.select(saved["features"]).to_pandas(date_as_object=False), parameters.get("threshold"))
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
    import pandas as pd

    saved = load(parameters["model_path"])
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
    table = None
    if saved["task"] in ("regression", "classification") and (found := explain(saved, model_input(frame, plan))):
        shown = {name: text(v, 6) if isinstance(v := frame[name].iloc[0], float) else "(blank)" if pd.isna(v) else str(v) for name in saved["features"]}
        table = {"columns": ["Column", "Value", "Part"], "rows": [["", "", text(found["start"], 6)], *[[name, shown[name], text(part, 6)] for name, part in found["parts"]]]}
    return {"metrics": details, "table": table, "conclusion": text(first, 6) if isinstance(first, float) else str(first)}
