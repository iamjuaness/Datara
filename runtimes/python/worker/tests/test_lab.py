"""Tests of the laboratory of models (stage 31): the selection, the settings, the test, the preparation and the charts."""

import json
import re
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import pytest
from sklearn import metrics as m
from sklearn.ensemble import StackingClassifier, StackingRegressor
from sklearn.inspection import partial_dependence
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.model_selection import KFold, StratifiedKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.tree import DecisionTreeClassifier, DecisionTreeRegressor

import estimators
import insights
import models
from catalog import CATALOG, PREPARATION, settings_from, written
from test_models import call, clients, fit, random, save  # noqa: F401


def prices(random, n=300):
    frame = pd.DataFrame({"size": random.gamma(4, 20, n), "city": random.choice(["Cali", "Pasto", "Neiva"], n), "age": random.uniform(0, 50, n)})
    frame["price"] = 5 * frame["size"] + np.where(frame["city"] == "Cali", 80, 0) - 2 * frame["age"] + random.normal(0, 10, n) + 200
    return frame


FEATURES = ["size", "city", "age"]


def names_of(result):
    return [c["algorithm"] for c in result["report"]["candidates"]]


def test_the_comparison_has_only_the_selected_algorithms(tmp_path, random):
    frame = prices(random)
    spec = {"task": "regression", "algorithm": "auto"}
    result, _ = fit(tmp_path, frame, "price", FEATURES, **spec, algorithms=["decision_tree", "linear", "lasso"])
    assert names_of(result) == ["baseline", "linear", "lasso", "decision_tree"]
    joined, _ = fit(tmp_path, frame, "price", FEATURES, **spec, algorithms=["linear", "decision_tree", "blend", "stack"])
    assert names_of(joined) == ["baseline", "linear", "decision_tree", "blend", "stack"]
    # One algorithm needs no comparison.
    alone, _ = fit(tmp_path, frame, "price", FEATURES, **spec, algorithms=["lasso"])
    assert names_of(alone) == [] and alone["report"]["algorithm"] == "lasso"
    path, base = tmp_path / "training.parquet", {"target": "price", "features": FEATURES, "model_path": str(tmp_path / "m")}
    assert "two or more" in call("models.train", path, **spec, **base, algorithms=["linear", "stack"])
    assert "does not fit this task" in call("models.train", path, **spec, **base, algorithms=["linear", "naive_bayes"])
    assert "does not keep the groups" in call("models.train", path, **{**spec, "algorithm": "stack"}, **{**base, "features": ["size", "age"]}, group="city")


def test_a_setting_by_hand_is_in_the_model_and_in_the_result(tmp_path, random):
    frame = prices(random)
    hand = {"gradient_boosting": {"max_iter": "17", "loss": "gamma"}, "decision_tree": {"max_depth": "2"}}
    result, model = fit(tmp_path, frame, "price", FEATURES, task="regression", algorithm="gradient_boosting", settings=hand)
    params = joblib.load(model)["pipeline"]["model"].get_params()
    assert params["max_iter"] == 17 and params["loss"] == "gamma"
    assert ["max_iter", "17"] in result["report"]["settings"] and ["loss", "gamma"] in result["report"]["settings"]
    result, model = fit(tmp_path, frame, "price", FEATURES, task="regression", algorithm="auto", algorithms=["linear", "decision_tree"], settings=hand, folds=4, test_share=30)
    tree = result["report"]["candidates"][2]
    assert tree["settings"] == {"decision_tree": {"max_depth": "2"}}
    assert ["folds", "4"] in result["report"]["settings"] and ["test share", "30"] in result["report"]["settings"]
    result, _ = fit(tmp_path, frame, "price", FEATURES, task="regression", algorithm="blend", algorithms=["linear", "decision_tree"], settings=hand)
    assert ["decision_tree max_depth", "2"] in result["report"]["settings"]

    path, base = tmp_path / "training.parquet", {"task": "regression", "target": "price", "features": FEATURES, "model_path": model}
    wrong = lambda algorithm, **values: call("models.train", path, **base, algorithm=algorithm, settings={algorithm: values})  # noqa: E731
    assert wrong("decision_tree", max_depth="0") == "The setting Levels of the tree of Decision tree must be a whole number from 1 to 100."
    assert "must be a whole number" in wrong("decision_tree", max_depth="2.5") and "a number from" in wrong("linear", alpha="nan")
    assert "must be one of" in wrong("neighbors", weights="other") and "has no setting `x`" in wrong("linear", x="1")
    save(tmp_path, frame.assign(price=frame["price"] - 1000), "training")
    assert "is not a count" in wrong("gradient_boosting", loss="poisson")


def test_the_test_and_the_folds_have_the_size_of_the_user(tmp_path, random, monkeypatch):
    seen, original = [], models.folds_of

    def spy(*arguments):
        seen.append(original(*arguments))
        return seen[-1]

    monkeypatch.setattr(models, "folds_of", spy)
    frame = prices(random).assign(day=pd.date_range("2024-01-01", periods=300), client=lambda f: [f"C{i // 3}" for i in range(len(f))])
    spec = {"task": "regression", "algorithm": "auto", "algorithms": ["linear", "decision_tree"], "test_share": 30, "folds": 7}
    for more in ({}, {"date": "day"}, {"group": "client"}):
        seen.clear()
        result, _ = fit(tmp_path, frame, "price", FEATURES, **spec, **more)
        rows = {x["name"]: x["value"] for x in result["metrics"]}
        assert (rows["Training rows"], rows["Test rows"]) == (210, 90)
        assert [len(folds) for folds in seen] == [7]


@pytest.mark.parametrize("blanks", PREPARATION["blanks"])
def test_the_preparation_learns_only_from_the_training_rows(tmp_path, random, blanks):
    """The test rows have very large values and a city of their own, so a leak changes what the preparation knows."""
    n = 400
    frame = prices(random, n).assign(day=pd.date_range("2024-01-01", periods=n))
    frame.loc[::7, "size"] = np.nan
    cut = 320
    frame.loc[cut:, "size"] *= 1e6
    frame.loc[cut:, "city"] = "Marte"
    options = {"blanks": blanks, "scale": "standard", "categories": "one_hot", "blank_marks": False}
    _, model = fit(tmp_path, frame, "price", ["size", "age", "city"], task="regression", date="day", preparation=options, algorithm="decision_tree")
    prepare = joblib.load(model)["pipeline"]["prepare"]
    assert list(prepare.named_transformers_["texts"].categories_[0]) == ["Cali", "Neiva", "Pasto"]
    steps = prepare.named_transformers_["numbers"]
    learned = frame.loc[: cut - 1, ["size", "age"]]
    if blanks in ("median", "mean"):
        expected = learned.median() if blanks == "median" else learned.mean()
        assert steps[0].statistics_ == pytest.approx(expected.to_numpy())
    else:
        # The scale is before the neighbors and the small models, because they need the distance.
        assert steps[0].mean_ == pytest.approx(learned.mean().to_numpy())
        assert steps[0].n_samples_seen_[0] == learned["size"].notna().sum()


def test_each_part_of_a_comparison_makes_its_own_preparation(random, monkeypatch):
    from sklearn.impute import SimpleImputer

    frame = prices(random)
    frame.loc[::5, "size"] = np.nan
    plan, _ = models.choose_columns(frame, FEATURES)
    x, y, seen, original = models.model_input(frame, plan), frame["price"], [], SimpleImputer.fit

    def spy(self, rows, target=None):
        seen.append(np.asarray(rows))
        return original(self, rows, target)

    monkeypatch.setattr(SimpleImputer, "fit", spy)
    folds = models.folds_of(x, y, "regression", False, None, 5)
    models.compare(plan, x, y, "regression", "r2", False, False, None, ["linear"], False, [], True, {}, {}, None)
    assert len(seen) == 5
    for rows, (learn, _) in zip(seen, folds):
        np.testing.assert_array_equal(rows, x[["size", "age"]].iloc[learn].to_numpy())


def test_the_parts_of_a_large_table_keep_the_order_of_the_dates(tmp_path, random, monkeypatch):
    """The file is not in the order of the dates, and the table is larger than the training limit."""
    seen, original = [], models.folds_of
    monkeypatch.setattr(models, "folds_of", lambda x, *rest: seen.append(x) or original(x, *rest))
    monkeypatch.setattr(models, "TRAIN_ROWS", 150)
    frame = prices(random).assign(day=pd.date_range("2024-01-01", periods=300)).sample(frac=1, random_state=1).reset_index(drop=True)
    fit(tmp_path, frame, "price", FEATURES, task="regression", algorithm="auto", algorithms=["linear", "decision_tree"], date="day")
    days = frame.loc[seen[0].index, "day"]
    assert len(days) == 150 and days.is_monotonic_increasing


def test_the_choices_of_the_preparation_reach_the_model(tmp_path, random):
    frame = prices(random).assign(shop=lambda f: random.choice(list("abcdefghij"), len(f)))
    frame.loc[::9, "size"] = np.nan
    features = ["size", "age", "shop"]
    spec = {"task": "regression", "algorithm": "gradient_boosting"}
    for blanks in PREPARATION["blanks"]:
        for categories in PREPARATION["categories"]:
            result, _ = fit(tmp_path, frame, "price", features, **spec, preparation={"blanks": blanks, "categories": categories, "scale": "robust", "levels": 4})
            assert result["report"]["score"] > 0.5
    assert ["blanks", "keep"] in result["report"]["settings"] and ["levels", "4"] in result["report"]["settings"]
    assert any("`shop` has 10 values. The model uses the 3 most frequent" in note for note in result["report"]["notes"])
    # A linear model cannot read a blank, so it uses the median.
    _, model = fit(tmp_path, frame, "price", features, task="regression", algorithm="linear", preparation={"blanks": "keep", "categories": "ordinal", "scale": "none"})
    prepare = joblib.load(model)["pipeline"]["prepare"]
    assert prepare.named_transformers_["numbers"][0].strategy == "median" and prepare.transform(models.model_input(frame, joblib.load(model)["plan"])).shape[1] == 4


@pytest.mark.parametrize("task", models.TASKS)
def test_the_table_of_settings_agrees_with_the_models(random, task):
    """The app shows the names, the limits and the usual values of the same table."""
    n = 60
    x = pd.DataFrame({"a": random.normal(0, 1, n), "b": random.normal(0, 1, n)})
    y = pd.Series(np.where(x["a"] > 0, "yes", "no")) if task == "classification" else x["a"] * 2 + 9
    if task == "survival":
        y = pd.DataFrame({"time": random.exponential(5, n), "event": 1.0})
    plan = {"numbers": ["a", "b"], "texts": [], "dates": [], "times": []}
    for algorithm in models.ALGORITHMS:
        entry = CATALOG[algorithm]
        if task not in entry["tasks"] or not models.installed(algorithm):
            continue
        fitted = models.estimator(plan, x, task, algorithm)
        usual = (fitted.model if task == "survival" else fitted)["model"].get_params()
        settings = {s["name"]: s for s in entry["settings"] if task in s.get("tasks", entry["tasks"])}
        assert set(models.search_space(algorithm, task)) <= set(settings), algorithm
        for name, setting in settings.items():
            default = setting["default"][task] if isinstance(setting["default"], dict) else setting["default"]
            value = usual[models.place(algorithm, task, name)]
            if default is None:
                assert value is None or isinstance(value, str), (algorithm, name)
            else:
                assert value == (default if setting["kind"] == "choice" else pytest.approx(float(default))), (algorithm, name)
            # The model takes the limits of the table. Large numbers of trees only need time.
            for limit in setting["options"] if setting["kind"] == "choice" else (setting["low"], min(setting["high"], 1000)):
                chosen = settings_from({"settings": {algorithm: {name: str(limit)}}}, task)[algorithm]
                quick = {"max_iter": 10} if algorithm == "neural_network" and name != "max_iter" else {}
                if name in ("n_estimators", "max_iter", "hidden_layer_sizes", "n_neighbors") and limit != setting.get("low"):
                    continue
                models.estimator(plan, x, task, algorithm, settings={**quick, **chosen}).fit(x, y)
        # The search gives values that the user can write.
        from sklearn.model_selection import ParameterSampler

        for sampled in ParameterSampler(models.search_space(algorithm, task), 20, random_state=1):
            again = settings_from({"settings": {algorithm: written(algorithm, sampled)}}, task).get(algorithm, {})
            assert again == {k: v for k, v in sampled.items() if v is not None and v != "scale"}


def test_the_app_has_the_files_of_the_worker():
    """An installed app has only the files of this list."""
    folder = Path(models.__file__).parent
    listed = json.loads((folder / "../../../apps/desktop/src-tauri/tauri.conf.json").read_text(encoding="utf-8"))["bundle"]["resources"]
    names = {re.sub(r"^worker/", "", target) for target in listed.values()}
    assert {f.name for f in folder.glob("*.py")} | {"algorithms.json"} <= names


@pytest.mark.parametrize("algorithm", ["lasso", "elastic_net", "linear_discriminant", "decision_tree", "ada_boost", "neural_network", "stack"])
def test_each_new_algorithm_trains_predicts_and_explains(tmp_path, random, algorithm):
    frame = clients(random, 400)
    frame["left"] = np.where(frame["age"] + np.where(frame["plan"] == "basic", 5, 0) + frame["noise"] > 47, "gone", "stays")
    more = {"algorithms": ["linear", "decision_tree"]} if algorithm == "stack" else {}
    result, model = fit(tmp_path, frame, "left", ["age", "plan", "noise"], algorithm=algorithm, metric="f1_macro", **more)
    assert result["report"]["algorithm"] == algorithm and result["report"]["score"] > 0.7
    one = call("models.predict_one", "", model_path=model, values={"age": "70", "plan": "basic"})
    assert one["conclusion"] == "gone" and one["table"]["rows"]
    out = str(tmp_path / "out.parquet")
    call("models.predict", tmp_path / "training.parquet", model_path=model, output_path=out, out_of_fold=True)
    assert (pd.read_parquet(out)["fold_prediction"] == frame["left"]).mean() > 0.75
    if algorithm != "linear_discriminant":
        # The size of the target must not change the result of a penalty.
        for unit in (0.001, 1000):
            number, _ = fit(tmp_path, frame.assign(cost=frame["age"] * unit), "cost", ["age", "plan"], task="regression", algorithm=algorithm, **more)
            assert number["report"]["score"] > 0.8


def test_the_stack_is_equal_to_the_one_of_scikit_learn(random):
    x = pd.DataFrame(random.normal(0, 1, (200, 3)), columns=list("abc"))
    y = pd.Series(x["a"] * 3 + np.abs(x["b"]) + random.normal(0, 0.3, 200))
    parts = [Ridge(), DecisionTreeRegressor(max_depth=4, random_state=0)]
    final = make_pipeline(StandardScaler(), Ridge())
    expected = StackingRegressor([(str(i), p) for i, p in enumerate(parts)], final, cv=KFold(3, shuffle=True, random_state=42)).fit(x, y)
    assert estimators.Stack(parts, final).fit(x, y).predict(x) == pytest.approx(expected.predict(x))
    kind = pd.Series(np.where(y > 1, "yes", "no"))
    parts = [LogisticRegression(), DecisionTreeClassifier(max_depth=4, random_state=0)]
    final = make_pipeline(StandardScaler(), LogisticRegression())
    expected = StackingClassifier([(str(i), p) for i, p in enumerate(parts)], final, cv=StratifiedKFold(3, shuffle=True, random_state=42), stack_method="predict_proba").fit(x, kind)
    assert estimators.Stack(parts, final).fit(x, kind).predict_proba(x) == pytest.approx(expected.predict_proba(x), abs=1e-4)
    # With a date, the small model does not learn from the oldest rows, because no model predicted them.
    assert estimators.Stack(parts, final, ordered=True).fit(x, kind).predict(x).shape == (200,)


def test_the_stack_accepts_old_rows_with_only_one_class(random):
    x = pd.DataFrame(random.normal(0, 1, (200, 2)), columns=list("ab"))
    y = pd.Series(np.where((x["a"] > 0) & (np.arange(200) >= 60), "yes", "no"))
    stack = estimators.Stack([LogisticRegression()], make_pipeline(StandardScaler(), LogisticRegression()), ordered=True)
    assert set(stack.fit(x, y).predict(x)) == {"no", "yes"}


def test_a_candidate_can_train_alone_with_its_settings(tmp_path, random, monkeypatch):
    monkeypatch.setattr(models, "SEARCH_TRIES", 3)
    frame = prices(random)
    spec = {"task": "regression", "algorithms": ["linear", "decision_tree"]}
    result, _ = fit(tmp_path, frame, "price", FEATURES, algorithm="auto", tune=True, **{**spec, "algorithms": ["linear", "decision_tree", "blend"]})
    candidates = {c["algorithm"]: c for c in result["report"]["candidates"]}
    # The same settings have the same score in the same parts of the rows.
    again, _ = fit(tmp_path, frame, "price", FEATURES, algorithm="blend", settings=candidates["blend"]["settings"], **spec)
    assert again["report"]["candidates"][-1]["score"] == pytest.approx(candidates["blend"]["score"], abs=1e-12)
    assert again["report"]["algorithm"] == "blend" and again["report"]["test_rows"] == result["report"]["test_rows"]
    tuned = candidates["decision_tree:tuned"]["settings"]
    alone, model = fit(tmp_path, frame, "price", FEATURES, task="regression", algorithm="decision_tree", settings=tuned)
    assert joblib.load(model)["pipeline"]["model"].max_depth == int(tuned["decision_tree"]["max_depth"])


def test_a_slow_algorithm_learns_from_some_rows_and_says_so(tmp_path, random, monkeypatch):
    monkeypatch.setitem(CATALOG["svm"], "max_rows", 100)
    monkeypatch.setitem(CATALOG["svm"], "automatic_rows", 100)
    frame = clients(random, 400)
    result, model = fit(tmp_path, frame, "left", ["age", "plan"], algorithm="svm")
    assert joblib.load(model)["pipeline"]["model"].rows == 100
    assert "`Support vector machine` learned from 100 of the 320 training rows, because it is slow with more." in result["report"]["notes"]
    assert call("models.predict_one", "", model_path=model, values={"age": "65", "plan": "basic"})["conclusion"] == "gone"
    monkeypatch.setattr(models, "ALGORITHMS", ("linear", "svm"))
    result, _ = fit(tmp_path, frame, "left", ["age", "plan"], algorithm="auto")
    assert names_of(result) == ["baseline", "linear"] and any("did not compare `Support vector machine`" in n for n in result["report"]["notes"])
    # A sample keeps the rare classes.
    assert set(estimators.some_rows(1000, 10, np.array([0] * 999 + [1]))) >= {0, 999}


def groups(random):
    # Far from 0, because the scale of the numbers makes small differences near 0 larger.
    centers = {"small": (100, 100), "large": (160, 100), "far": (100, 160)}
    frames = [pd.DataFrame({"x": random.normal(a, 2, n), "y": random.normal(b, 2, n), "kind": name}) for (name, (a, b)), n in zip(centers.items(), (60, 90, 120))]
    return pd.concat(frames, ignore_index=True)


@pytest.mark.parametrize("algorithm", ["auto", "kmeans", "gaussian_mixture", "hierarchical", "hdbscan"])
def test_each_method_finds_the_segments(tmp_path, random, algorithm):
    frame = groups(random)
    path, model, out = save(tmp_path, frame), str(tmp_path / "m.joblib"), str(tmp_path / "out.parquet")
    spec = {"task": "segments", "features": ["x", "y"], "model_path": model, "algorithm": algorithm}
    result = call("models.train", path, **spec)
    assert [row[1] for row in result["table"]["rows"][:3]] == ["120", "90", "60"] or algorithm == "hdbscan"
    call("models.predict", path, model_path=model, output_path=out)
    done = pd.read_parquet(out)
    inside = done[done["segment"] != "No segment"]
    assert len(inside) > 240 and m.adjusted_rand_score(inside["kind"], inside["segment"]) == 1
    # The table has the same rows as the new column.
    assert done["segment"].value_counts().to_dict() == {row[0]: int(row[1]) for row in result["table"]["rows"]}
    if algorithm != "hdbscan":
        fixed = call("models.train", path, **spec, clusters=5)
        assert fixed["metrics"][0]["value"] == 5 and len(fixed["report"]["candidates"]) == 7
        assert "You selected 5 segments" in fixed["report"]["findings"][0] and "with 3 segments" in fixed["report"]["findings"][0]


def test_the_rows_that_are_far_have_no_segment(tmp_path, random):
    frame = groups(random)
    away = pd.DataFrame({"x": [130.0, 300.0], "y": [130.0, 10.0], "kind": "away"})
    path, model, out = save(tmp_path, pd.concat([frame, away])), str(tmp_path / "m.joblib"), str(tmp_path / "out.parquet")
    spec = {"task": "segments", "features": ["x", "y"], "model_path": model, "algorithm": "hdbscan"}
    result = call("models.train", path, **spec, settings={"hdbscan": {"min_cluster_size": "20", "min_samples": "3"}})
    assert result["table"]["rows"][-1][0] == "No segment" and "are in no segment" in result["conclusion"]
    # HDBSCAN keeps the row between the groups in a segment. A new row near it is still far from the segments.
    new = away.assign(x=[145.0, 300.0], y=[145.0, 10.0])
    call("models.predict", save(tmp_path, new, "new"), model_path=model, output_path=out)
    assert list(pd.read_parquet(out)["segment"]) == ["No segment"] * 2
    assert "Leave the number blank" in call("models.train", path, **spec, clusters=3)


@pytest.mark.parametrize("algorithm", ["isolation_forest", "outlier_factor", "one_class_svm"])
def test_each_method_finds_the_unusual_rows(tmp_path, random, algorithm):
    frame = pd.DataFrame({"x": random.normal(50, 5, 400), "y": random.normal(10, 1, 400)})
    frame.loc[7] = [120.0, 40.0]
    path, model, out = save(tmp_path, frame), str(tmp_path / "m.joblib"), str(tmp_path / "out.parquet")
    result = call("models.train", path, task="anomalies", algorithm=algorithm, features=["x", "y"], model_path=model, unusual_percent="5")
    assert "8" in [row[0] for row in result["table"]["rows"][:3]] and result["metrics"][0]["value"] == 20
    call("models.predict", path, model_path=model, output_path=out)
    done = pd.read_parquet(out)
    assert done["unusual"].sum() == 20 and done["unusual"][7]


def test_the_charts_have_the_numbers_of_scikit_learn(tmp_path, random):
    frame = prices(random, 600)
    result, model = fit(tmp_path, frame, "price", FEATURES, task="regression")
    charts = {c["kind"] + c["x"]: c for c in result["report"]["charts"]}
    assert list(charts) == ["predictedReal price", "residualsPrediction", "learningTraining rows", "effectsize", "effectcity", "effectage"]
    assert all(c["conclusion"] for c in charts.values()) and len(json.dumps(result)) < 100_000
    # The error of a point is its real value minus its prediction.
    real, errors = charts["predictedReal price"]["series"][0]["points"], charts["residualsPrediction"]["series"][0]["points"]
    assert [a - b for a, b in real] == pytest.approx([e for _, e in errors]) and [b for _, b in real] == [p for p, _ in errors]
    assert np.mean(np.abs(errors), axis=0)[1] == pytest.approx({x["name"]: x["value"] for x in result["metrics"]}["Mean absolute error"])
    # The line of the size has the coefficient of the data.
    points = np.array(charts["effectsize"]["series"][0]["points"])
    assert np.polyfit(points[:, 0], points[:, 1], 1)[0] == pytest.approx(5, rel=0.02)
    assert charts["effectcity"]["labels"] and "highest with `Cali`" in charts["effectcity"]["conclusion"]
    sizes = [p[0] for p in charts["learningTraining rows"]["series"][0]["points"]]
    assert sizes == [60, 120, 240, 480]

    saved = joblib.load(model)
    x = models.model_input(frame, saved["plan"]).iloc[:200]
    ours = insights.effect(saved["pipeline"], x, "age", "price", "regression", None, None)["series"][0]["points"]
    grid = [p[0] for p in ours]
    theirs = partial_dependence(saved["pipeline"], x, ["age"], custom_values={"age": np.array(grid)}, method="brute", kind="average")
    assert [p[1] for p in ours] == pytest.approx(theirs["average"][0])


def test_the_calibration_tells_if_a_chance_is_a_share(random):
    chance = random.uniform(0, 1, 4000)
    real = pd.Series(np.where(random.random(4000) < chance, "yes", "no"))
    classes = np.array(["no", "yes"])
    answers = lambda c: np.column_stack([1 - c, c])  # noqa: E731
    good, = insights.calibration(real, answers(chance), classes, "yes")
    points = np.array(good["series"][0]["points"])
    assert len(points) == 10 and "as a real share" in good["conclusion"] and "can read" in good["conclusion"]
    assert points[:, 1] == pytest.approx(points[:, 0], abs=0.07)
    high, = insights.calibration(real, answers(np.sqrt(chance)), classes, "yes")
    assert "is too high" in high["conclusion"]
    sure, = insights.calibration(real, answers(1 / (1 + ((1 - chance) / chance) ** 4)), classes, "yes")
    assert "is too sure" in sure["conclusion"]
    shy, = insights.calibration(real, answers(0.5 + (chance - 0.5) / 4), classes, "yes")
    assert "is too near 50%" in shy["conclusion"]
    assert insights.calibration(real[:30], answers(chance[:30]), classes, "yes") == []


def test_the_residuals_tell_where_the_error_is_larger(random):
    predicted = random.uniform(10, 100, 1000)
    _, equal = insights.errors(predicted + random.normal(0, 5, 1000), predicted, "price")
    _, grows = insights.errors(predicted + random.normal(0, predicted / 5), predicted, "price")
    assert "almost the same" in equal["conclusion"] and "larger for the high predictions" in grows["conclusion"]


def test_a_difference_must_be_larger_than_the_noise_of_the_folds(tmp_path, random):
    # Two models with the same quality: the real parts of a cross-validation share rows, so their scores move together.
    found = sum(insights.clear(random.normal(0.8, 0.02, 5), random.normal(0.8, 0.02, 5)) for _ in range(500))
    assert found / 500 < 0.05
    assert insights.clear([0.9, 0.91, 0.92, 0.9, 0.91], [0.7, 0.72, 0.71, 0.7, 0.72])

    x = random.uniform(-3, 3, 400)
    curve = pd.DataFrame({"a": x, "noise": random.normal(0, 1, 400), "y": np.sin(x) * 10 + random.normal(0, 0.5, 400)})
    spec = {"task": "regression", "algorithm": "auto"}
    result, _ = fit(tmp_path, curve, "y", ["a", "noise"], **spec, algorithms=["linear", "random_forest"])
    first, second, test, *_, cause = result["report"]["findings"]
    assert first.startswith("In the comparison, `Random forest` has a R² of") and "The simple rule has" in first
    assert "`Linear`" in second and "This is more than the noise" in second and "help to know `y`" in test
    assert cause.startswith("Do not say that a column causes `y`")
    # The column tells nothing about the target.
    nothing, _ = fit(tmp_path, curve, "noise", ["a"], task="regression")
    assert "This difference can be chance" in nothing["report"]["findings"][0]
    equal, _ = fit(tmp_path, curve.assign(y=x + random.normal(0, 1, 400)), "y", ["a", "noise"], **spec, algorithms=["linear", "lasso"])
    assert "do not say that one is better" in equal["report"]["findings"][1]
