"""The models of Datara (spec 11.15, 11.22, stages 19 and 24): training, use, explanation and checks.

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
MAX_MODEL_FEATURES = 1000
# With more columns, the steps that repeat the work for each column use fewer rows.
WIDE = 100
MAX_INPUTS = 50
# The other categories of a text column become one group.
MAX_LEVELS = 30
# More rows need much more time and give almost the same score.
TRAIN_ROWS = 100_000
TEST_ROWS = 50_000
COMPARE_ROWS = 20_000
IMPORTANCE_ROWS = 5_000
# The rows of the training that show if a model learned them by heart.
OWN_ROWS = 2_000
# The usual names of a column with the number of the row.
KEY_NAMES = re.compile(r"(?i:(^|[^a-z])(id|index|idx|row|no|nr|num|number|code|key|unnamed.*|codigo|código|fila|n[uú]mero)$)|[a-z](Id|ID|No)$|^$")
MAX_POINTS = 300
SEED = 42
# From the simplest to the most complex. With equal scores, the first one wins.
ALGORITHMS = ("linear", "naive_bayes", "neighbors", "gradient_boosting", "random_forest", "extra_trees", "svm", "lightgbm", "xgboost", "catboost")
# The packages that the user can install. Without them, the comparison leaves out their algorithms.
OPTIONAL = {"lightgbm": "LightGBM", "xgboost": "XGBoost", "catboost": "CatBoost"}
# The algorithms that do not fit a task.
NOT_FOR = {"regression": {"naive_bayes"}, "classification": set(), "survival": {"naive_bayes", "neighbors", "svm"}}
# The time of this algorithm grows with the square of the rows.
SVM_ROWS = 3_000
# The search of settings uses the best algorithms of the comparison, and a blend joins them.
BEST = 3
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
# The name of each score, its tasks, and `True` if a lower value is better.
SCORES = {
    "r2": ("R²", "regression", False),
    "mae": ("Mean absolute error", "regression", True),
    "rmse": ("RMSE", "regression", True),
    "rmsle": ("RMSLE", "regression", True),
    "accuracy": ("Accuracy", "classification", False),
    "balanced_accuracy": ("Balanced accuracy", "classification", False),
    "f1_macro": ("F1 score", "classification", False),
    "roc_auc": ("AUC", "classification", False),
    "log_loss": ("Log loss", "classification", True),
    "c_index": ("C-index", "survival", False),
}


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


def installed(algorithm: str) -> bool:
    import importlib.util

    # The user can install a package while the worker waits.
    importlib.invalidate_caches()
    return algorithm not in OPTIONAL or importlib.util.find_spec(algorithm) is not None


def search_space(algorithm: str, task: str) -> dict[str, Any]:
    """The settings that the search can change."""
    from scipy.stats import loguniform

    if algorithm == "linear":
        return {"alpha": loguniform(1e-4, 10) if task == "survival" else loguniform(1e-3, 1e3)}
    if algorithm == "naive_bayes":
        return {"var_smoothing": loguniform(1e-10, 0.1)}
    if algorithm == "neighbors":
        return {"n_neighbors": [3, 5, 10, 15, 25, 50], "weights": ["uniform", "distance"]}
    if algorithm == "svm":
        # The model is inside a step that gives it chances, or a target with a usual size.
        name = "estimator" if task == "classification" else "regressor"
        return {f"{name}__C": loguniform(0.05, 100), f"{name}__gamma": ["scale", 0.001, 0.01, 0.1]}
    if algorithm in OPTIONAL:
        rate, trees = loguniform(0.01, 0.2), [100, 200, 400, 800]
        return {
            "lightgbm": {"learning_rate": rate, "n_estimators": trees, "num_leaves": [4, 8, 15, 31, 63], "min_child_samples": [5, 10, 20, 50], "colsample_bytree": [0.4, 0.7, 1.0], "reg_lambda": loguniform(1e-3, 10)},
            "xgboost": {"learning_rate": rate, "n_estimators": trees, "max_depth": [2, 3, 4, 6, 8], "min_child_weight": [1, 5, 20], "subsample": [0.6, 0.8, 1.0], "colsample_bytree": [0.4, 0.7, 1.0], "reg_lambda": loguniform(1e-3, 10)},
            "catboost": {"learning_rate": rate, "iterations": trees, "depth": [3, 4, 6, 8], "l2_leaf_reg": loguniform(1, 30)},
        }[algorithm]
    if algorithm == "gradient_boosting":
        return {
            "learning_rate": loguniform(0.02, 0.3),
            "max_iter": [50, 100, 200, 400],
            "max_leaf_nodes": [4, 8, 15, 31, 63],
            "min_samples_leaf": [5, 10, 20, 50],
            "l2_regularization": loguniform(1e-3, 10),
        }
    return {"max_depth": [None, 6, 12], "min_samples_leaf": [1, 2, 5, 10, 20], "max_features": [0.3, 0.5, 0.7, 1.0]}


def booster(task: str, algorithm: str, balanced: bool):
    """A model of an optional package."""
    classes, weight = task == "classification", "balanced" if balanced else None
    if algorithm == "lightgbm":
        import lightgbm

        usual = {"n_estimators": 200, "learning_rate": 0.05, "num_leaves": 15, "verbose": -1, "random_state": SEED}
        if classes:
            return lightgbm.LGBMClassifier(**usual, class_weight=weight)
        return lightgbm.LGBMRegressor(**usual, **({"objective": "poisson"} if task == "survival" else {}))
    if algorithm == "xgboost":
        import xgboost

        usual = {"n_estimators": 200, "learning_rate": 0.05, "max_depth": 4, "subsample": 0.8, "colsample_bytree": 0.8, "random_state": SEED}
        if classes:
            return xgboost.XGBClassifier(**usual)
        return xgboost.XGBRegressor(**usual, **({"objective": "count:poisson"} if task == "survival" else {}))
    import catboost

    # The package writes files in the current folder if nothing stops it.
    usual = {"iterations": 300, "learning_rate": 0.05, "depth": 6, "verbose": 0, "allow_writing_files": False, "random_seed": SEED}
    if classes:
        return catboost.CatBoostClassifier(**usual, auto_class_weights="Balanced" if balanced else None)
    return catboost.CatBoostRegressor(**usual, loss_function="Poisson" if task == "survival" else "RMSE")


def simple_model(task: str, algorithm: str, balanced: bool, rows: int, columns: int):
    """A model of scikit-learn with its usual settings."""
    from sklearn import compose, ensemble, linear_model, naive_bayes, neighbors, preprocessing, svm
    from sklearn.calibration import CalibratedClassifierCV

    numbers, risk = task != "classification", task == "survival"
    weight = {} if numbers else {"class_weight": "balanced" if balanced else None}
    if algorithm == "linear":
        if risk:
            # With many columns, a stronger penalty keeps the model stable.
            return linear_model.PoissonRegressor(alpha=0.01 * max(1.0, columns / 10), max_iter=1000)
        return linear_model.Ridge() if numbers else linear_model.LogisticRegression(max_iter=1000, **weight)
    if algorithm == "naive_bayes":
        return naive_bayes.GaussianNB()
    if algorithm == "neighbors":
        return (neighbors.KNeighborsRegressor if numbers else neighbors.KNeighborsClassifier)(15, weights="distance")
    if algorithm == "svm":
        if numbers:
            return compose.TransformedTargetRegressor(svm.SVR(), transformer=preprocessing.StandardScaler())
        return CalibratedClassifierCV(svm.SVC(random_state=SEED), cv=3, ensemble=False)
    if algorithm == "gradient_boosting":
        kind = ensemble.HistGradientBoostingRegressor if numbers else ensemble.HistGradientBoostingClassifier
        # The signal of a risk is usually small, so its trees are small too.
        small = {"loss": "poisson", "learning_rate": 0.05, "max_leaf_nodes": 8} if risk else {}
        return kind(random_state=SEED, **weight, **small)
    kind = {
        ("random_forest", True): ensemble.RandomForestRegressor,
        ("random_forest", False): ensemble.RandomForestClassifier,
        ("extra_trees", True): ensemble.ExtraTreesRegressor,
        ("extra_trees", False): ensemble.ExtraTreesClassifier,
    }[algorithm, numbers]
    # Smaller trees keep the time and the size of the file small. With many rows, the score is the same.
    many = rows > COMPARE_ROWS
    if risk:
        weight = {"criterion": "poisson", "max_features": 0.3}
    return kind(
        n_estimators=100, min_samples_leaf=20 if risk else 5 if many else 2, max_samples=0.5 if many else None, bootstrap=True, random_state=SEED, n_jobs=-1, **weight
    )


def estimator(plan: dict[str, list[str]], x, task: str, algorithm: str, balanced: bool = False, settings: dict[str, Any] | None = None):
    from sklearn.compose import ColumnTransformer
    from sklearn.dummy import DummyClassifier, DummyRegressor
    from sklearn.impute import SimpleImputer
    from sklearn.pipeline import Pipeline, make_pipeline
    from sklearn.preprocessing import OneHotEncoder, OrdinalEncoder, StandardScaler

    import estimators

    if algorithm == "baseline":
        simple = Pipeline([("model", DummyClassifier() if task == "classification" else DummyRegressor())])
        return estimators.Risk(simple) if task == "survival" else simple
    # The models that measure distances need columns with the same size.
    scaled = algorithm in ("linear", "naive_bayes", "neighbors", "svm")
    names = plan["texts"]
    others = [c for c in x.columns if c not in names]
    # A blank can have a meaning, so the model also knows which values were blank.
    numbers_steps = [SimpleImputer(strategy="median", add_indicator=True, keep_empty_features=True)]
    if scaled:
        numbers_steps.append(StandardScaler())
        encoder = OneHotEncoder(max_categories=MAX_LEVELS, handle_unknown="infrequent_if_exist")
    else:
        encoder = OrdinalEncoder(
            max_categories=MAX_LEVELS, handle_unknown="use_encoded_value", unknown_value=-1, encoded_missing_value=-1
        )
    prepare = ColumnTransformer(
        [("texts", encoder, names), ("numbers", make_pipeline(*numbers_steps), others)],
        # This algorithm does not read a sparse table.
        sparse_threshold=0.0 if algorithm == "naive_bayes" else 1.0,
    )
    model = booster(task, algorithm, balanced) if algorithm in OPTIONAL else simple_model(task, algorithm, balanced, len(x), x.shape[1])
    model.set_params(**(settings or {}))
    # These models get the same weight for each class from the rows. The other ones have an option for it.
    if task == "classification" and (algorithm == "xgboost" or balanced and algorithm in ("svm", "naive_bayes")):
        model = estimators.Numbered(model, balanced)
    pipeline = Pipeline([("prepare", prepare), ("model", model)])
    # The linear model needs some rounds to find the baseline. Trees are not better with more rounds.
    return estimators.Risk(pipeline, rounds=5 if algorithm == "linear" else 1) if task == "survival" else pipeline


def blend(plan, x, task: str, balanced: bool, parts: list[tuple[str, dict[str, Any] | None]]):
    """The model of a list of algorithms with their settings."""
    from estimators import Blend

    models = [estimator(plan, x, task, algorithm, balanced, settings) for algorithm, settings in parts]
    return models[0] if len(models) == 1 else Blend(models, risk=task == "survival")


def folds_of(x, y, task: str, ordered: bool, groups, count: int):
    """The rows to learn from and the rows to score, for each part of a cross-validation."""
    from sklearn.model_selection import GroupKFold, KFold, StratifiedGroupKFold, StratifiedKFold, TimeSeriesSplit

    if ordered:
        return list(TimeSeriesSplit(min(count, 3)).split(x))
    # Each part keeps the share of the classes, or the share of the events.
    kinds = y if task == "classification" else y["event"] if task == "survival" else None
    if groups is not None:
        count = min(count, groups.nunique())
        if kinds is None:
            return list(GroupKFold(count, shuffle=True, random_state=SEED).split(x, groups=groups))
        return list(StratifiedGroupKFold(count, shuffle=True, random_state=SEED).split(x, kinds, groups))
    if kinds is not None and kinds.value_counts().min() >= count:
        return list(StratifiedKFold(count, shuffle=True, random_state=SEED).split(x, kinds))
    return list(KFold(count, shuffle=True, random_state=SEED).split(x))


def compare(plan, x, y, task: str, scoring: str, balanced: bool, ordered: bool, groups, algorithms: list[str], tune: bool, blended: bool):
    """Scores the simple rule and each algorithm with a cross-validation, and marks the one to use.

    Returns the candidates, and the algorithms with their settings of the one to use.
    """
    import time

    import numpy as np
    from sklearn.model_selection import ParameterSampler

    from estimators import mix

    folds = folds_of(x, y, task, ordered, groups, 5 if len(x) <= 5_000 else 3)
    classes = np.unique(y) if task == "classification" else None
    sign = -1 if SCORES[scoring][2] else 1
    found: dict[str, dict[str, Any]] = {}

    def add(name: str, parts, answers, own, start: float) -> None:
        scores = np.array([score_of(y.iloc[rest], answer, scoring, classes) for (_, rest), answer in zip(folds, answers)])
        found[name] = {
            "algorithm": name, "score": float(scores.mean()), "spread": float(scores.std() / math.sqrt(len(scores))), "train": own,
            "seconds": round(time.perf_counter() - start, 2), "chosen": False, "parts": parts, "answers": answers,
        }

    def try_model(name: str, algorithm: str, settings: dict[str, Any] | None = None) -> None:
        start, answers, own = time.perf_counter(), [], []
        for learn, rest in folds:
            model = estimator(plan, x, task, algorithm, balanced, settings).fit(x.iloc[learn], y.iloc[learn])
            answers.append(answer_of(model, x.iloc[rest], classes))
            some = learn[:: max(1, len(learn) // OWN_ROWS)]
            own.append(score_of(y.iloc[some], answer_of(model, x.iloc[some], classes), scoring, classes))
        add(name, [(algorithm, settings)], answers, float(np.mean(own)), start)

    for algorithm in ("baseline", *algorithms):
        try:
            try_model(algorithm, algorithm)
        except ValueError as error:
            # For example, a part of the rows has only one class.
            print(f"{algorithm} left out: {error}", file=sys.stderr)
    better = lambda name: sign * found[name]["score"]  # noqa: E731
    names = [name for name in found if name != "baseline"]
    if not names:
        raise UserError("The table has too few rows of each class to compare models.")
    if tune:
        for algorithm in sorted(names, key=better, reverse=True)[:BEST]:
            start, best = time.perf_counter(), None
            for settings in ParameterSampler(search_space(algorithm, task), SEARCH_TRIES, random_state=SEED):
                if best is not None and time.perf_counter() - start > SEARCH_SECONDS:
                    break
                try_model("try", algorithm, settings)
                if best is None or better("try") > sign * best["score"]:
                    best = found["try"]
            del found["try"]
            found[f"{algorithm}:tuned"] = {**best, "algorithm": f"{algorithm}:tuned", "seconds": round(time.perf_counter() - start, 2)}
    # The models are in order from the simplest, and each search goes after its algorithm.
    names = sorted((n for n in found if n != "baseline"), key=lambda n: (ALGORITHMS.index(n.split(":")[0]), ":" in n))
    if blended and len(names) > 1:
        own = {}
        for name in sorted(names, key=better, reverse=True):
            own.setdefault(name.split(":")[0], found[name])
        parts = list(own.values())[:BEST]
        answers = [mix(answer, task == "survival") for answer in zip(*(p["answers"] for p in parts))]
        add("blend", [part for p in parts for part in p["parts"]], answers, None, time.perf_counter())
        names.append("blend")
    best = max(names, key=better)
    # The first one near the best score wins, because it is simpler.
    chosen = next(n for n in names if better(n) >= better(best) - found[best]["spread"])
    found[chosen]["chosen"] = True
    parts = found[chosen]["parts"]
    return [{k: v for k, v in found[n].items() if k not in ("parts", "answers")} for n in ("baseline", *names) if n in found], parts, found.get("blend", {}).get("parts")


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


def spread_of(real, answer, scoring: str, classes) -> float:
    """The standard error of a score, from samples of the same rows."""
    import numpy as np

    random = np.random.default_rng(SEED)
    size = min(len(real), IMPORTANCE_ROWS)
    scores = [score_of(real.iloc[some], answer[some], scoring, classes) for some in (random.integers(0, len(real), size) for _ in range(100))]
    # A smaller sample has a larger error.
    return float(np.nanstd(scores) * math.sqrt(size / len(real)))


def answer_of(model, x, classes=None):
    """The chance of each class, or the predicted number of each row."""
    import numpy as np

    if classes is None:
        return np.asarray(model.predict(x), dtype=float)
    found = np.zeros((len(x), len(classes)))
    # A part of the rows can have fewer classes.
    found[:, np.searchsorted(classes, model.classes_)] = model.predict_proba(x)
    return found


def score_of(real, answer, scoring: str, classes=None) -> float:
    """The score of an answer of `answer_of`."""
    import numpy as np
    from sklearn import metrics as m

    if scoring == "c_index":
        return c_index(real["time"].to_numpy(dtype=float), real["event"].to_numpy(dtype=bool), answer)
    if classes is None:
        if scoring == "r2":
            return m.r2_score(real, answer)
        if scoring == "mae":
            return m.mean_absolute_error(real, answer)
        if scoring == "rmsle":
            real, answer = np.log1p(np.asarray(real, dtype=float)), np.log1p(np.clip(answer, 0, None))
        return math.sqrt(m.mean_squared_error(real, answer))
    if scoring == "roc_auc":
        some = [i for i, c in enumerate(classes) if 0 < (real == c).sum() < len(real)]
        # With two classes, the two values are equal.
        return float(np.mean([m.roc_auc_score(real == classes[i], answer[:, i]) for i in some])) if some else float("nan")
    if scoring == "log_loss":
        smallest = np.finfo(float).eps
        chances = np.clip(answer / answer.sum(axis=1, keepdims=True), smallest, 1 - smallest)
        place = {c: i for i, c in enumerate(classes)}
        # The model gives no chance to a class that it does not know.
        return float(-np.mean([math.log(chances[row, place[c]] if c in place else smallest) for row, c in enumerate(real)]))
    predicted = classes[answer.argmax(axis=1)]
    if scoring == "f1_macro":
        return m.f1_score(real, predicted, average="macro")
    return (m.balanced_accuracy_score if scoring == "balanced_accuracy" else m.accuracy_score)(real, predicted)


def c_index(time, event, risk) -> float:
    """The part of the comparable pairs where the row with the higher risk has its event first."""
    import numpy as np

    correct = pairs = 0.0
    first = np.flatnonzero(event)
    # Each block is a table of some events and all the rows.
    for start in range(0, len(first), 500):
        some = first[start : start + 500, None]
        # A row without the event at the same time continued longer.
        later = (time[some] < time) | ((time[some] == time) & ~event)
        pairs += later.sum()
        correct += (later & (risk[some] > risk)).sum() + (later & (risk[some] == risk)).sum() / 2
    return float(correct / pairs) if pairs else float("nan")


def keys_of(x, y):
    """One number for each row, to know if the model already learned from an equal row."""
    from pandas.util import hash_pandas_object

    if y.ndim > 1:
        y = y["time"]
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
    from pandas.util import hash_pandas_object
    from sklearn import metrics as m
    from sklearn.inspection import permutation_importance
    from sklearn.model_selection import train_test_split

    task = parameters["task"]
    features = list(dict.fromkeys(parameters["features"]))
    target, algorithm, date = parameters.get("target") or None, parameters["algorithm"], parameters.get("date")
    event, group, scoring = parameters.get("event"), parameters.get("group"), parameters.get("metric")
    if not 1 <= len(features) <= MAX_MODEL_FEATURES or {target, event, group} & set(features):
        raise UserError(f"Select from 1 to {MAX_MODEL_FEATURES} features that are not the target, the event or the group.")
    if task in ("segments", "anomalies"):
        return (segments if task == "segments" else anomalies)(parameters, model_frame(path, features), features)
    if task not in NOT_FOR:
        raise UserError(f"The task `{task}` is not known.")
    if algorithm not in ("auto", "blend", *ALGORITHMS) or algorithm in NOT_FOR[task]:
        raise UserError(f"The algorithm `{algorithm}` does not fit this task.")
    if not installed(algorithm):
        raise UserError(f"Install the package `{algorithm}` first. Open a notebook and select Packages.")
    if scoring and SCORES.get(scoring, ("", ""))[1] != task:
        raise UserError(f"The metric `{scoring}` does not fit this task.")
    if date and group:
        raise UserError("Select the order of a date or a group, not the two.")

    frame = model_frame(path, [c for c in [target, event, group, date, *features] if c])
    rows = len(frame)
    # All rows in their order show which column is only the number of the row.
    plan, left_out = choose_columns(frame, features)
    frame = frame.dropna(subset=[c for c in [target, event, group, date] if c])
    if task == "regression":
        if not is_number(frame[target]):
            raise UserError(f"The target `{target}` is not a number column. Use classification.")
        frame = frame[np.isfinite(frame[target].astype(float))]
        if scoring == "rmsle" and (frame[target] < 0).any():
            raise UserError(f"`{target}` has negative values, so the RMSLE does not fit. Use the RMSE.")
    elif task == "classification":
        frame[target] = texts(frame[target])
        classes = frame[target].nunique()
        if classes < 2 or classes > MAX_CLASSES:
            raise UserError(f"The target `{target}` must have from 2 to {MAX_CLASSES} classes.")
    if len(frame) < 20:
        raise UserError("The model needs 20 or more rows with a target value.")
    y = target_values(frame, task, target, event)
    if task == "survival" and y["event"].sum() < 10:
        raise UserError(f"The model needs 10 or more rows with the event. The table has {int(y['event'].sum())}.")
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
    elif group:
        if frame[group].nunique() < 5:
            raise UserError(f"The column `{group}` needs 5 or more groups.")
        learn, rest = folds_of(frame, y, task, False, frame[group], 5)[0]
        known, unseen = frame.iloc[learn], frame.iloc[rest]
        notes.append(f"The rows of one `{group}` are all in the training or all in the test: {known[group].nunique():,} groups to learn from and {unseen[group].nunique():,} for the test.")
    else:
        kinds = y if task == "classification" else y["event"] if task == "survival" else None
        stratify = kinds if kinds is not None and kinds.value_counts().min() >= 2 else None
        known, unseen = train_test_split(frame, test_size=0.2, random_state=SEED, stratify=stratify)
    if len(known) > TRAIN_ROWS:
        notes.append(f"The model learned from {TRAIN_ROWS:,} of the {len(known):,} training rows.")
        known = known.sample(TRAIN_ROWS, random_state=SEED).sort_index()
        known = known.sort_values(date, kind="stable") if date else known
    unseen = unseen.sample(min(len(unseen), TEST_ROWS), random_state=SEED)

    notes += left_out
    x, y, y_test = model_input(known, plan), y.loc[known.index], y.loc[unseen.index]
    x_test = model_input(unseen, plan)
    selected = scoring is not None
    if not selected:
        rare = task == "classification" and y.value_counts(normalize=True).iloc[0] > 0.75
        scoring = {"regression": "r2", "survival": "c_index"}.get(task) or ("f1_macro" if rare else "accuracy")
        if rare:
            notes.append(f"`{y.mode()[0]}` is the class of most rows. Datara uses the F1 score, because the accuracy hides the other classes.")
    label, _, lower = SCORES[scoring]
    # The same weight for each class makes these scores better, and the other ones worse.
    balanced = scoring in ("f1_macro", "balanced_accuracy")
    candidates, parts = [], [(algorithm, None)]
    tune = bool(parameters.get("tune"))
    if algorithm in ("auto", "blend") or tune:
        # The rows keep their order, because the comparison by date needs it.
        some = np.sort(np.random.default_rng(SEED).permutation(len(x))[:COMPARE_ROWS])
        several = algorithm in ("auto", "blend")
        algorithms = [a for a in ALGORITHMS if a not in NOT_FOR[task] and installed(a) and (a != "svm" or len(some) <= SVM_ROWS)] if several else [algorithm]
        candidates, parts, joined = compare(
            plan, x.iloc[some], y.iloc[some], task, scoring, balanced, bool(date), known[group].iloc[some] if group else None, algorithms, tune, several
        )
        if algorithm == "blend" and joined:
            parts = joined
            for candidate in candidates:
                candidate["chosen"] = candidate["algorithm"] == "blend"
        if tune and all(settings is None for _, settings in parts):
            notes.append("The search did not find settings that are clearly better than the usual ones.")
    algorithm = parts[0][0] if len(parts) == 1 else "blend"

    model = blend(plan, x, task, balanced, parts).fit(x, y)
    classes = np.unique(y) if task == "classification" else None
    answer = answer_of(model, x_test, classes)
    simple = estimator(plan, x, task, "baseline").fit(x, y)
    simple_answer = answer_of(simple, x_test, classes)
    score = score_of(y_test, answer, scoring, classes)
    confusion, points, curve, positive, numbers_ = None, [], None, None, None
    if task == "regression":
        r2, error = m.r2_score(y_test, answer), m.mean_absolute_error(y_test, answer)
        simple_error = m.mean_absolute_error(y_test, simple_answer)
        scores = [
            metric("R² on the test rows", r2),
            metric("Mean absolute error", error),
            metric("Mean absolute error of the simple rule", simple_error),
            metric("Root mean squared error", math.sqrt(m.mean_squared_error(y_test, answer))),
        ]
        better = 1 - error / simple_error if simple_error > 0 else 0.0
        level = "weak" if better < 0.05 or r2 < 0.3 else "good" if r2 >= 0.7 else "fair"
        conclusion = (
            f"On new rows, the prediction of `{target}` differs from the real value by {text(error)} on average. "
            f"The simple rule, which always gives the mean, differs by {text(simple_error)}."
        )
        numbers_ = answer
        shown = np.random.default_rng(SEED).permutation(len(x_test))[:MAX_POINTS]
        points = [[float(y_test.iloc[i]), float(answer[i])] for i in shown]
    elif task == "survival":
        scores = [
            metric("C-index on the test rows", score),
            metric("Rows with the event", y["event"].sum() + y_test["event"].sum()),
            metric("Rows without the event", (y["event"] == 0).sum() + (y_test["event"] == 0).sum()),
        ]
        if not math.isfinite(score):
            raise UserError("The test rows do not have sufficient events to compare the risk. The model needs more rows with the event.")
        level = "good" if score >= 0.7 else "fair" if score >= 0.6 else "weak"
        conclusion = (
            f"With two new rows, the model tells which one has the event first in {of_100(score)} of 100 cases. Without a model, it is 50 of 100."
        )
        numbers_ = answer
    else:
        predicted, usual = classes[answer.argmax(axis=1)], classes[simple_answer.argmax(axis=1)]
        accuracy, simple_accuracy = m.accuracy_score(y_test, predicted), m.accuracy_score(y_test, usual)
        f1 = m.f1_score(y_test, predicted, average="macro")
        scores = [
            metric("Accuracy on the test rows", accuracy),
            metric("Accuracy of the simple rule", simple_accuracy),
            metric("F1 score (macro)", f1),
            metric("Classes", y.nunique()),
        ]
        better = (accuracy - simple_accuracy) / (1 - simple_accuracy) if simple_accuracy < 1 else 0.0
        conclusion = (
            f"On new rows, the model gives the correct `{target}` in {of_100(accuracy)} of 100 cases. "
            f"The simple rule, which always gives `{usual[0]}`, is correct in {of_100(simple_accuracy)} of 100."
        )
        if len(classes) == 2:
            positive = positive_of(y)
            numbers_ = answer[:, list(classes).index(positive)]
            real = (y_test == positive).to_numpy()
            curve = curve_of(real, numbers_)
            if curve:
                scores += [metric("AUC", m.roc_auc_score(real, numbers_)), metric("Average precision", m.average_precision_score(real, numbers_))]
        if balanced:
            level = "good" if score >= 0.75 else "fair" if score >= 0.6 else "weak"
        elif scoring == "roc_auc":
            level = "good" if score >= 0.8 else "fair" if score >= 0.65 else "weak"
            conclusion = f"With one new row of a class and one of another class, the model finds the correct one in {of_100(score)} of 100 cases. Without a model, it is 50 of 100."
        elif scoring == "log_loss":
            before = score_of(y_test, simple_answer, scoring, classes)
            level = "good" if score <= before * 0.7 else "fair" if score <= before * 0.9 else "weak"
            conclusion = f"On new rows, the log loss is {text(score)}. The simple rule, which always gives the share of each class, has {text(before)}. A lower value is better."
        else:
            level = "good" if better >= 0.5 else "fair" if better >= 0.2 else "weak"
        labels = [str(c) for c in y.value_counts().index]
        if len(labels) <= 10:
            confusion = {"labels": labels, "counts": m.confusion_matrix(y_test, predicted, labels=labels).tolist()}
    conclusion += {
        "good": " You can use the model.",
        "fair": " Use the model as a help, and check the important cases.",
        "weak": " The columns do not explain the target well. Do not use the model to decide.",
    }[level]
    if selected and task != "survival":
        scores = [metric(f"{label} on the test rows", score), metric(f"{label} of the simple rule", score_of(y_test, simple_answer, scoring, classes)),
                  *(s for s in scores if s["name"] not in (label, f"{label} on the test rows", f"{label} of the simple rule"))]

    # The work repeats for each column, so many columns use fewer rows.
    wide = x.shape[1] > WIDE
    sample = min(len(x_test), IMPORTANCE_ROWS // 5 if wide else IMPORTANCE_ROWS)
    signed = lambda fitted, rows, real: score_of(real, answer_of(fitted, rows, classes), scoring, classes) * (-1 if lower else 1)  # noqa: E731
    importance = permutation_importance(
        model, x_test.iloc[:sample], y_test.iloc[:sample], scoring=signed, n_repeats=1 if wide else 3, random_state=SEED
    ).importances_mean
    order = np.argsort(-importance, kind="stable")
    total = importance[importance > 0].sum()
    if not lower and score >= 0.97 and total > 0 and importance[order[0]] / total > 0.9 and len(order) > 1:
        notes.append(
            f"`{x.columns[order[0]]}` almost gives the answer. Use the model only if you know this value before the prediction."
        )
    effect = effects(x_test, numbers_) if numbers_ is not None else {}
    learned = x.iloc[:IMPORTANCE_ROWS]
    training_score = score_of(y.iloc[:IMPORTANCE_ROWS], answer_of(model, learned, classes), scoring, classes)
    scores.append(metric(f"{label} on the training rows", training_score))
    by_heart = training_score < score * 0.6 if lower else training_score - score > 0.15
    if by_heart and level != "good":
        notes.append(
            f"The {label} is {text(training_score, 2)} on the training rows and {text(score, 2)} on the test rows. "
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
            "event": event,
            "group": group,
            "error": error if task == "regression" else None,
            "positive": positive,
            "scoring": scoring,
            "score": float(score),
            "spread": spread_of(y_test, answer, scoring, classes),
            "date": date,
            "until": frame[date].max() if date else None,
            "background": x.sample(min(len(x), BACKGROUND_ROWS), random_state=SEED),
            "reference": {name: reference_of(x[name]) for name in [*plan["texts"], *plan["numbers"]]},
            "seen": np.unique(keys_of(x, y)),
        },
    )
    settings = [["models", ", ".join(name for name, _ in parts)]] if len(parts) > 1 else settings_of(model, algorithm, task)
    inputs = form_inputs(known, plan)
    if len(inputs) > MAX_INPUTS:
        # A person cannot fill hundreds of values. The model reads the other ones as blanks.
        best = [x.columns[i] for i in order[:MAX_INPUTS]]
        inputs = [i for i in inputs if any(name == i["name"] or name.startswith(f"{i['name']} (") for name in best)]
        notes.append(f"The model has {len(plan['texts']) + len(plan['numbers']) + len(plan['dates']) + len(plan['times'])} columns. The form to try it has only the most important ones.")
    return {
        "metrics": [*scores, metric("Training rows", len(x)), metric("Test rows", len(x_test))],
        "table": {
            "columns": ["Column", "Importance", "Effect on the prediction"],
            "rows": [[x.columns[i], text(importance[i]), effect.get(x.columns[i], "")] for i in order[:WIDE]],
        },
        "conclusion": conclusion,
        "report": {
            "algorithm": algorithm,
            "level": level,
            "score_name": label,
            "score": float(score),
            # The mark has the position of each row in the table, because the sample keeps the part of each class.
            "test_rows": f"{int(hash_pandas_object(y_test).sum()):016x}",
            "candidates": candidates,
            "notes": notes,
            "confusion": confusion,
            "positive": positive,
            "curve": curve,
            "settings": [*settings, ["random_state", str(SEED)], ["scikit-learn", sklearn.__version__]],
            "points": points,
            "inputs": inputs,
        },
    }


def settings_of(model, algorithm: str, task: str) -> list[list[str]]:
    """The settings of a model that the search can change."""
    chosen = (model.model if task == "survival" else model)["model"]
    chosen = getattr(chosen, "model", chosen).get_params()
    values = [(name.split("__")[-1], chosen.get(name)) for name in search_space(algorithm, task)]
    return [[name, text(value) if isinstance(value, float) else str(value)] for name, value in values if value is not None or algorithm not in OPTIONAL]


def target_values(frame, task: str, target: str, event: str | None):
    """What the model learns: a column, or the time and the event."""
    import pandas as pd

    from research import two_values

    if task != "survival":
        return frame[target]
    if not is_number(frame[target]):
        raise UserError(f"The column `{target}` is not a number column. The time must be a number, for example of days.")
    if (frame[target] < 0).any():
        raise UserError(f"The column `{target}` has negative times.")
    return pd.DataFrame({"time": frame[target].astype(float), "event": two_values(frame[event], event, None)[0]})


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
    if saved["task"] == "segments":
        predicted = pipeline.predict(x)
        names = {label: f"Segment {position}" for position, label in enumerate(saved["order"], 1)}
        return {"segment": [names[int(v)] for v in predicted]}
    if saved["task"] in ("regression", "survival"):
        return {"risk" if saved["task"] == "survival" else "prediction": [float(v) for v in pipeline.predict(x)]}
    chances = pipeline.predict_proba(x)
    found = {"prediction": [str(pipeline.classes_[i]) for i in chances.argmax(axis=1)], "prediction_confidence": [float(v) for v in chances.max(axis=1)]}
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
    # The number of rows grows with the square of the columns, so many columns use fewer training rows.
    background = background.iloc[: max(2, 2_500 // (len(names) + 1))]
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
    event = saved.get("event")
    frame, notes = model_frame(path, [n for n in [*saved["features"], target, event, date] if n in names]), []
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
    metrics_, (label, _, lower), before = [metric("Rows", len(x))], SCORES[scoring], saved["score"]
    classes = saved["pipeline"].classes_ if saved["task"] == "classification" else None

    needed = [target, event] if event else [target]
    real = frame.dropna(subset=needed)[target] if set(needed) <= set(names) else pd.Series(dtype=object)
    if event and len(real):
        real = target_values(frame.loc[real.index], "survival", target, event)
    elif saved["task"] == "regression" and len(real):
        real = pd.to_numeric(real, errors="coerce").replace([np.inf, -np.inf], np.nan).dropna()
    elif len(real):
        real = texts(real)
        unknown = sorted(set(real) - {str(c) for c in classes})
        if unknown:
            notes.append(f"`{target}` has values that the model does not know: " + ", ".join(f"`{v}`" for v in unknown[:5]) + ".")
    level = "changed" if large else "watch" if some else "stable"
    if len(real) >= MIN_CHECK_ROWS:
        known = x.loc[real.index]
        answer = answer_of(saved["pipeline"], known, classes)
        now, error = score_of(real, answer, scoring, classes), spread_of(real, answer, scoring, classes)
        metrics_ = [metric(f"{label} now", now), metric(f"{label} on the test rows", before), *metrics_]
        if saved["task"] == "regression":
            metrics_ += [metric("Mean absolute error now", float(np.abs(real - answer).mean())), metric("Mean absolute error on the test rows", saved["error"])]
        repeated = float(np.isin(keys_of(known, real), saved["seen"]).mean())
        if repeated >= 0.01:
            notes.append(f"{percent(repeated)} of the rows are equal to rows that the model learned from, so the score of today can be too high.")
        # Two samples never have the same score. A difference must be larger than the usual error.
        worse = (now - before if lower else before - now) > max(0.02 * (abs(before) if lower else 1), 2 * math.hypot(error, saved["spread"]))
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


def out_of_fold(saved: dict[str, Any], table, threshold: float | None) -> dict[str, list[Any]]:
    """Predicts each row with a model that did not learn from it."""
    from sklearn.base import clone

    if "group" not in saved:
        raise UserError("An earlier version of Datara made this model. Train it again for this option.")
    target, event, group, date = saved["target"], saved["event"], saved["group"], saved["date"]
    needed = [c for c in [target, event, group, date] if c]
    missing = [name for name in needed if name not in table.column_names]
    if missing:
        raise UserError("This option needs the columns " + ", ".join(f"`{n}`" for n in missing) + ", because it trains the model again.")
    frame = table.select(list(dict.fromkeys([*saved["features"], *needed]))).to_pandas(date_as_object=False)
    known = frame.dropna(subset=needed)
    if saved["task"] == "classification":
        known = known.assign(**{target: texts(known[target])})
    if date:
        known = known.sort_values(date, kind="stable")
    x, y = model_input(known, saved["plan"]), target_values(known, saved["task"], target, event)
    found: dict[str, list[Any]] = {}
    for learn, rest in folds_of(x, y, saved["task"], bool(date), known[group] if group else None, 5):
        fitted = {**saved, "pipeline": clone(saved["pipeline"]).fit(x.iloc[learn], y.iloc[learn])}
        for name, values in apply_model(fitted, known.iloc[rest], threshold).items():
            column = found.setdefault(f"fold_{name}", [None] * len(frame))
            for row, value in zip(known.index[rest], values):
                column[row] = value
    return found


def predict(parameters: dict[str, Any], path: str):
    import pyarrow as pa
    import pyarrow.parquet as pq

    saved = load(parameters["model_path"])
    table = pq.read_table(path)
    missing = [name for name in saved["features"] if name not in table.column_names]
    if missing:
        raise UserError("The dataset does not have the columns " + ", ".join(f"`{n}`" for n in missing) + ".")
    if parameters.get("out_of_fold"):
        columns = out_of_fold(saved, table, parameters.get("threshold"))
    else:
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
    if saved["task"] in NOT_FOR and (found := explain(saved, model_input(frame, plan))):
        shown = {name: text(v, 6) if isinstance(v := frame[name].iloc[0], float) else "(blank)" if pd.isna(v) else str(v) for name in saved["features"]}
        table = {"columns": ["Column", "Value", "Part"], "rows": [["", "", text(found["start"], 6)], *[[name, shown[name], text(part, 6)] for name, part in found["parts"]]]}
    return {"metrics": details, "table": table, "conclusion": text(first, 6) if isinstance(first, float) else str(first)}
