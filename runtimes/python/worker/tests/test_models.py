"""Tests of the models of stage 19: curves, search, explanation, checks and components."""

import json

import joblib
import numpy as np
import pandas as pd
import pytest
from sklearn import metrics as m
from sklearn.decomposition import PCA

import models
import worker


def call(operation, path, **parameters):
    request = {"protocol_version": "1.0", "request_id": "r1", "operation": operation, "input": {"dataset_path": str(path)}, "parameters": parameters}
    response = worker.handle(json.dumps(request))
    json.dumps(response, allow_nan=False)
    return response["result"] if response["status"] == "completed" else response["error"]["message"]


@pytest.fixture
def random():
    return np.random.default_rng(3)


def clients(random, n=1500):
    age, plan = random.normal(40, 10, n), random.choice(["basic", "pro"], n, p=[0.6, 0.4])
    chance = 1 / (1 + np.exp(-(-5 + 0.1 * age + np.where(plan == "pro", -1.5, 0))))
    return pd.DataFrame({"age": age, "plan": plan, "left": np.where(random.random(n) < chance, "gone", "stays"), "noise": random.normal(0, 1, n)})


def save(tmp_path, frame, name="data"):
    path = tmp_path / f"{name}.parquet"
    frame.to_parquet(path)
    return path


def fit(tmp_path, frame, target, features, task="classification", algorithm="linear", **more):
    path, model = save(tmp_path, frame, "training"), str(tmp_path / "model.joblib")
    result = call("models.train", path, task=task, algorithm=algorithm, target=target, features=features, model_path=model, **more)
    assert isinstance(result, dict), result
    return result, model


def test_the_curve_is_equal_to_scikit_learn(tmp_path, random):
    result, model = fit(tmp_path, clients(random), "left", ["age", "plan", "noise"])
    report, numbers = result["report"], {x["name"]: x["value"] for x in result["metrics"]}
    # The rare value is the one to find, not the last one of the alphabet.
    assert report["positive"] == "gone"
    curve = report["curve"]
    assert curve["positives"] + curve["negatives"] == 300
    points = np.array([[0, 0], *[[fp / curve["negatives"], tp / curve["positives"]] for _, tp, fp in curve["points"]]])
    assert m.auc(points[:, 0], points[:, 1]) == pytest.approx(numbers["AUC"], abs=0.01)
    assert len(curve["points"]) <= models.MAX_CURVE_POINTS
    assert report["settings"][:2] == [["alpha", "1"], ["random_state", "42"]]
    # At 50%, the curve has the numbers of the confusion.
    _, found, alarms = [p for p in curve["points"] if p[0] >= 0.5][-1]
    counts = np.array(report["confusion"]["counts"])
    gone = report["confusion"]["labels"].index("gone")
    assert [found, alarms] == [counts[gone, gone], counts[1 - gone, gone]]

    # The same rows with other columns have comparable scores. Other rows do not.
    frame = pd.read_parquet(tmp_path / "training.parquet")
    same, _ = fit(tmp_path, frame.assign(prediction="x"), "left", ["age"])
    other, _ = fit(tmp_path, frame.iloc[::-1].reset_index(drop=True), "left", ["age"])
    assert same["report"]["test_rows"] == report["test_rows"] != other["report"]["test_rows"]
    _, model = fit(tmp_path, frame, "left", ["age", "plan", "noise"])

    # A limit gives the counts of its point of the curve.
    real = np.array([True, False, True, False, False])
    chances = np.array([0.9, 0.8, 0.8, 0.3, 0.1])
    small = models.curve_of(real, chances)
    assert small == {"positives": 2, "negatives": 3, "points": [[0.9, 1, 0], [0.8, 2, 1], [0.3, 2, 2], [0.1, 2, 3]]}
    assert models.curve_of(np.zeros(3, dtype=bool), chances[:3]) is None

    # The limit of the user decides the prediction.
    out = str(tmp_path / "out.parquet")
    call("models.predict", tmp_path / "training.parquet", model_path=model, output_path=out, threshold=0.2)
    done = pd.read_parquet(out)
    assert ((done["prediction"] == "gone") == (done["prediction_chance"] >= 0.2)).all()


def test_the_search_uses_better_settings_only(tmp_path, random, monkeypatch):
    monkeypatch.setattr(models, "SEARCH_TRIES", 6)
    x = random.uniform(-3, 3, (400, 2))
    frame = pd.DataFrame({"a": x[:, 0], "b": x[:, 1], "y": np.sin(x[:, 0]) * 10 + x[:, 1] ** 2 + random.normal(0, 0.5, 400)})
    result, _ = fit(tmp_path, frame, "y", ["a", "b"], task="regression", algorithm="auto", tune=True)
    candidates = {c["algorithm"]: c for c in result["report"]["candidates"]}
    assert list(candidates)[:3] == ["baseline", "linear", "neighbors"] and list(candidates)[-1] == "blend"
    # The search takes only the best algorithms.
    assert sum(":tuned" in name for name in candidates) == 3 and "linear:tuned" not in candidates
    chosen = next(c for c in candidates.values() if c["chosen"])
    best = max(candidates.values(), key=lambda c: c["score"])
    assert chosen["score"] >= best["score"] - best["spread"]
    assert result["report"]["algorithm"] == chosen["algorithm"].split(":")[0] != "linear"
    assert all(c["train"] >= c["score"] for name, c in candidates.items() if name not in ("baseline", "blend"))
    # A straight line has no better settings.
    line = pd.DataFrame({"a": x[:, 0], "y": 3 * x[:, 0] + random.normal(0, 1, 400)})
    result, _ = fit(tmp_path, line, "y", ["a"], task="regression", tune=True)
    assert [c["algorithm"] for c in result["report"]["candidates"]] == ["baseline", "linear", "linear:tuned"]
    assert result["report"]["candidates"][1]["chosen"]
    assert any("did not find settings" in note for note in result["report"]["notes"])


def test_the_parts_of_an_explanation_add_up_to_the_prediction(tmp_path, random):
    n = 500
    frame = pd.DataFrame({
        "size": random.normal(100, 20, n),
        "city": random.choice(["Cali", "Pasto"], n),
        "day": pd.date_range("2024-01-01", periods=n),
    })
    frame["price"] = 5 * frame["size"] + np.where(frame["city"] == "Cali", 80, 0) + random.normal(0, 1, n)
    _, model = fit(tmp_path, frame, "price", ["size", "city", "day"], task="regression")
    one = call("models.predict_one", "", model_path=model, values={"size": "150", "city": "Cali", "day": "2024-03-01"})
    start, *parts = one["table"]["rows"]
    assert float(start[2]) + sum(float(p[2]) for p in parts) == pytest.approx(float(one["conclusion"]), rel=1e-3)
    assert [p[0] for p in parts][:2] == ["size", "city"]
    # In a linear model, the part of a column is its coefficient by its distance from the mean.
    background = joblib.load(model)["background"]
    assert float(parts[0][2]) == pytest.approx(5 * (150 - background["size"].mean()), rel=0.01)
    # The parts of a date are one column.
    assert {p[0] for p in parts} == {"size", "city", "day"}

    _, model = fit(tmp_path, clients(random), "left", ["age", "plan"], algorithm="random_forest")
    one = call("models.predict_one", "", model_path=model, values={"age": "70", "plan": "basic"})
    start, *parts = one["table"]["rows"]
    assert float(start[2]) + sum(float(p[2]) for p in parts) == pytest.approx(one["metrics"][0]["value"], abs=1e-3)
    assert float(parts[0][2]) > 0.1


def test_a_check_names_the_columns_that_changed(tmp_path, random):
    frame = clients(random, 3000)
    _, model = fit(tmp_path, frame, "left", ["age", "plan", "noise"])
    same = call("models.check", save(tmp_path, clients(random, 3000)), model_path=model)
    assert (same["level"], same["notes"]) == ("stable", [])
    # A few rows of the same data are not a change.
    assert call("models.check", save(tmp_path, clients(random, 40)), model_path=model)["level"] == "stable"

    other = clients(random, 3000)
    other["age"] += 15
    changed = call("models.check", save(tmp_path, other.drop(columns="left")), model_path=model)
    assert changed["level"] == "changed"
    assert "`age`" in changed["conclusion"] and "`noise`" not in changed["conclusion"]
    assert changed["table"]["rows"][0][:2] == ["age", "Large"]

    # The columns are equal, but the result has another rule.
    turned = clients(random, 3000)
    turned["left"] = np.where(turned["left"] == "gone", "stays", "gone")
    worse = call("models.check", save(tmp_path, turned), model_path=model)
    assert worse["level"] == "changed" and "The model is worse" in worse["conclusion"]

    known = call("models.check", tmp_path / "training.parquet", model_path=model)
    assert any("80% of the rows are equal" in note for note in known["notes"])
    assert "needs 30" in call("models.check", save(tmp_path, frame.head(10)), model_path=model)
    assert "does not have the columns `plan`" in call("models.check", save(tmp_path, frame.drop(columns="plan")), model_path=model)


def test_the_change_of_a_column_is_not_only_chance(random):
    def changes(rows, move):
        found = []
        for _ in range(200):
            reference = models.reference_of(pd.Series(random.normal(0, 1, 1000)))
            found.append(models.change_of(pd.Series(random.normal(move, 1, rows)), reference)[0])
        return (np.array(found) >= models.SOME_CHANGE).mean()

    assert changes(40, 0) <= 0.02 and changes(1000, 0) == 0
    assert changes(300, 0.5) >= 0.95


def test_a_check_with_a_date_uses_the_later_rows(tmp_path, random):
    frame = clients(random, 1000)
    frame["day"] = pd.date_range("2024-01-01", periods=1000)
    _, model = fit(tmp_path, frame, "left", ["age", "plan"], date="day")
    later = clients(random, 200)
    later["day"] = pd.date_range("2026-10-01", periods=200)
    result = call("models.check", save(tmp_path, pd.concat([frame, later])), model_path=model)
    assert result["metrics"][2] == {"name": "Rows", "value": 200}
    assert "only the 200 rows after 2026-09-26" in result["notes"][0]
    assert "No rows are after" in call("models.check", tmp_path / "training.parquet", model_path=model)["notes"][0]


def test_a_model_of_an_earlier_version_still_predicts(tmp_path, random):
    _, model = fit(tmp_path, clients(random), "left", ["age", "plan"])
    old = {k: v for k, v in joblib.load(model).items() if k in ("pipeline", "features", "plan", "task", "target", "error", "sklearn")}
    joblib.dump(old, model)
    one = call("models.predict_one", "", model_path=model, values={"age": "70", "plan": "basic"})
    assert one["conclusion"] == "gone" and one["table"] is None
    assert "Train it again" in call("models.check", tmp_path / "training.parquet", model_path=model)


def test_a_project_without_the_file_of_the_model_asks_for_a_new_training(tmp_path):
    away = str(tmp_path / "away.joblib")
    assert "Train the model again" in call("models.predict_one", "", model_path=away, values={})
    for operation in ("models.check", "models.predict"):
        assert "Train the model again" in call(operation, tmp_path / "data.parquet", model_path=away, output_path="", threshold=None)


def test_the_components_are_equal_to_scikit_learn(tmp_path, random):
    base = random.normal(0, 1, 300)
    frame = pd.DataFrame({"a": base + random.normal(0, 0.2, 300), "b": base * 1000, "c": -base + random.normal(0, 0.3, 300), "d": random.normal(0, 1, 300)})
    result = call("statistics.test", save(tmp_path, frame), test="components", columns=["a", "b", "c", "d"])
    expected = PCA().fit((frame - frame.mean()) / frame.std(ddof=0))
    shares = [x["value"] for x in result["metrics"][:4]]
    assert shares == pytest.approx(expected.explained_variance_ratio_)
    assert "Component 1 joins `b`, `a`. It goes down when `c` goes up." in result["conclusion"]
    # A weight is the correlation of the column and the component.
    weight = float(result["study"]["details"]["rows"][0][1])
    place = expected.transform((frame - frame.mean()) / frame.std(ddof=0))[:, 0]
    assert abs(weight) == pytest.approx(abs(np.corrcoef(frame["a"], place)[0, 1]), abs=0.01)
    apart = pd.DataFrame(random.normal(0, 1, (500, 3)), columns=["a", "b", "c"])
    result = call("statistics.test", save(tmp_path, apart), test="components", columns=["a", "b", "c"])
    assert result["conclusion"].startswith("The columns do not change together") and "joins" not in result["conclusion"]
    assert "All the values of `e` are equal" in call("statistics.test", save(tmp_path, frame.assign(e=1.0)), test="components", columns=["a", "e"])
