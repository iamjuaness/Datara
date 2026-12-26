"""Tests of the models of stage 24: metrics, groups, more algorithms, blends, risk and many columns."""

import types

import joblib
import numpy as np
import pandas as pd
import pytest
from sklearn import metrics as m
from sklearn.linear_model import LogisticRegression

import models
from test_models import call, clients, fit, random, save  # noqa: F401


def test_each_metric_is_equal_to_scikit_learn(random):
    real = pd.Series(random.choice(["a", "b", "c"], 400))
    chances = random.dirichlet([1, 1, 1], 400)
    classes = np.array(["a", "b", "c"])
    predicted = classes[chances.argmax(axis=1)]
    score = lambda name: models.score_of(real, chances, name, classes)  # noqa: E731
    assert score("accuracy") == m.accuracy_score(real, predicted)
    assert score("balanced_accuracy") == m.balanced_accuracy_score(real, predicted)
    assert score("f1_macro") == m.f1_score(real, predicted, average="macro")
    assert score("roc_auc") == pytest.approx(m.roc_auc_score(real, chances, multi_class="ovr"))
    assert score("log_loss") == pytest.approx(m.log_loss(real, chances))
    # Rows with one class have no AUC of the other classes, and a class of tomorrow has no chance.
    assert np.isnan(models.score_of(pd.Series(["a", "a"]), chances[:2], "roc_auc", classes))
    assert models.score_of(pd.Series(["new"]), chances[:1], "log_loss", classes) > 30

    y, guess = pd.Series(random.gamma(2, 10, 300)), random.gamma(2, 10, 300)
    score = lambda name: models.score_of(y, guess, name)  # noqa: E731
    assert score("r2") == m.r2_score(y, guess) and score("mae") == m.mean_absolute_error(y, guess)
    assert score("rmse") == pytest.approx(m.root_mean_squared_error(y, guess))
    assert score("rmsle") == pytest.approx(m.root_mean_squared_log_error(y, guess))


def test_the_c_index_counts_the_pairs(random):
    time, event, risk = random.integers(1, 30, 700), random.random(700) < 0.6, random.integers(0, 20, 700)
    correct = pairs = 0
    for i in np.flatnonzero(event):
        for j in range(len(time)):
            if time[i] < time[j] or (time[i] == time[j] and not event[j]):
                pairs += 1
                correct += 1 if risk[i] > risk[j] else 0.5 if risk[i] == risk[j] else 0
    assert models.c_index(time.astype(float), event, risk) == pytest.approx(correct / pairs)
    assert np.isnan(models.c_index(np.array([1.0, 2.0]), np.array([False, False]), np.array([1, 2])))


def test_the_metric_of_the_user_selects_the_model(tmp_path, random):
    frame = clients(random, 800)
    result, model = fit(tmp_path, frame, "left", ["age", "plan", "noise"], algorithm="auto", metric="log_loss")
    report, numbers = result["report"], {x["name"]: x["value"] for x in result["metrics"]}
    scores = {c["algorithm"]: c["score"] for c in report["candidates"]}
    chosen = next(c for c in report["candidates"] if c["chosen"])
    # A lower log loss is better.
    assert report["score_name"] == "Log loss" and chosen["score"] < scores["baseline"]
    assert numbers["Log loss on the test rows"] == pytest.approx(report["score"]) and report["score"] < numbers["Log loss of the simple rule"]
    assert result["table"]["rows"][0][0] == "age" and float(result["table"]["rows"][0][1]) > 0
    # A turned result is worse, also when a higher value is worse.
    turned = frame.assign(left=np.where(frame["left"] == "gone", "stays", "gone"))
    assert "The model is worse" in call("models.check", save(tmp_path, turned), model_path=model)["conclusion"]
    assert call("models.check", save(tmp_path, clients(random, 800)), model_path=model)["level"] == "stable"

    prices = pd.DataFrame({"size": random.gamma(3, 30, 300)}).assign(price=lambda f: f["size"] * 3)
    result, _ = fit(tmp_path, prices, "price", ["size"], task="regression", metric="rmsle")
    assert result["metrics"][0]["name"] == "RMSLE on the test rows"
    path = save(tmp_path, prices.assign(price=-1.0 * prices["size"]))
    spec = {"task": "regression", "algorithm": "linear", "target": "price", "features": ["size"], "model_path": model}
    assert "negative values" in call("models.train", path, **spec, metric="rmsle")
    assert "does not fit this task" in call("models.train", path, **spec, metric="accuracy")


MARKS = ["a", "b", "c"]


def visits(random, groups=500):
    """Some visits of each patient. The marks tell only which patient it is, and the result is chance."""
    patient = np.repeat(np.arange(groups), 4)
    frame = pd.DataFrame(random.normal(0, 1, (groups, 3))[patient], columns=MARKS)
    return frame.assign(patient=[f"P{p}" for p in patient], sick=np.where(random.random(groups) < 0.5, "yes", "no")[patient])


def test_a_group_is_never_in_the_training_and_in_the_test(tmp_path, random, monkeypatch):
    frame, parts = visits(random), []
    original = models.folds_of

    def spy(x, y, task, ordered, groups, count):
        found = original(x, y, task, ordered, groups, count)
        parts.extend((set(groups.iloc[learn]), set(groups.iloc[rest])) for learn, rest in found if groups is not None)
        return found

    monkeypatch.setattr(models, "folds_of", spy)
    monkeypatch.setattr(models, "SEARCH_TRIES", 2)
    spec = {"algorithm": "neighbors", "metric": "roc_auc"}
    honest, model = fit(tmp_path, frame, "sick", MARKS, group="patient", tune=True, **spec)
    assert len(parts) == 10 and all(not learn & rest for learn, rest in parts)
    assert honest["report"]["score"] < 0.65
    out = str(tmp_path / "out.parquet")
    call("models.predict", tmp_path / "training.parquet", model_path=model, output_path=out, out_of_fold=True)
    done = pd.read_parquet(out)
    assert m.roc_auc_score(done["sick"] == "yes", done["fold_prediction_chance"]) < 0.65
    # With a random test, the model knows the other visits of the patient, so the score is too good.
    false, _ = fit(tmp_path, frame, "sick", MARKS, **spec)
    assert false["report"]["score"] > 0.95
    base = {"task": "classification", "algorithm": "linear", "target": "sick", "model_path": model}
    path = tmp_path / "training.parquet"
    assert "not the target, the event or the group" in call("models.train", path, **base, features=["patient"], group="patient")
    assert "5 or more groups" in call("models.train", save(tmp_path, frame.head(40).assign(patient=["w", "x", "y", "z"] * 10)), **base, features=["a"], group="patient")


def test_the_predictions_out_of_fold_have_the_score_of_the_validation(tmp_path, random):
    n = 600
    frame = pd.DataFrame({"a": random.normal(0, 1, n), "day": pd.date_range("2024-01-01", periods=n)})
    frame["y"] = 3 * frame["a"] + random.normal(0, 1, n)
    frame.loc[[5, 9], "y"] = np.nan
    _, model = fit(tmp_path, frame, "y", ["a"], task="regression", algorithm="extra_trees")
    out = str(tmp_path / "out.parquet")
    options = {"model_path": model, "output_path": out}
    call("models.predict", tmp_path / "training.parquet", **options, out_of_fold=True)
    done = pd.read_parquet(out)
    assert done["fold_prediction"].isna().sum() == 2
    known = done.dropna()
    assert 0.8 < m.r2_score(known["y"], known["fold_prediction"]) < m.r2_score(known["y"], joblib.load(model)["pipeline"].predict(known[["a"]]))
    assert "needs the columns `y`" in call("models.predict", save(tmp_path, frame[["a"]]), **options, out_of_fold=True)
    # The oldest rows have no earlier rows to learn from.
    _, model = fit(tmp_path, frame, "y", ["a"], task="regression", date="day")
    call("models.predict", tmp_path / "training.parquet", model_path=model, output_path=out, out_of_fold=True)
    assert pd.read_parquet(out)["fold_prediction"].isna().to_numpy().nonzero()[0].max() < n / 3


def patients(random, n=2500):
    """The marker A doubles the risk, and the city changes nothing. Four of ten rows end before the event."""
    marker, city = random.normal(0, 1, n), random.choice(["Cali", "Pasto"], n)
    until = random.exponential(10 / np.exp(np.log(2) * marker))
    end = random.exponential(18, n)
    return pd.DataFrame({"marker": marker, "city": city, "months": np.minimum(until, end), "died": np.where(until <= end, "yes", "no")})


def test_the_risk_uses_the_rows_without_the_event(tmp_path, random):
    from statsmodels.duration.hazard_regression import PHReg

    frame = patients(random)
    spec = {"task": "survival", "event": "died"}
    result, model = fit(tmp_path, frame, "months", ["marker", "city"], algorithm="linear", **spec)
    assert result["report"]["score_name"] == "C-index" and result["report"]["score"] > 0.62
    assert result["table"]["rows"][0][::2] == ["marker", "A higher value raises it"]
    # The model is almost equal to the one of Cox.
    saved = joblib.load(model)
    path = str(tmp_path / "out.parquet")
    call("models.predict", tmp_path / "training.parquet", model_path=model, output_path=path)
    done = pd.read_parquet(path)
    slope = np.polyfit(done["marker"], np.log(done["risk"]), 1)[0]
    cox = PHReg(frame["months"], frame[["marker"]], status=(frame["died"] == "yes").astype(float)).fit()
    assert slope == pytest.approx(cox.params[0], abs=0.08)
    assert np.median(done["risk"]) == pytest.approx(1, abs=0.1) and saved["event"] == "died"
    one = call("models.predict_one", "", model_path=model, values={"marker": "2", "city": "Cali"})
    start, *parts = one["table"]["rows"]
    assert float(one["conclusion"]) > 2 and parts[0][0] == "marker"
    assert call("models.check", save(tmp_path, patients(random)), model_path=model)["level"] == "stable"

    auto, _ = fit(tmp_path, frame, "months", ["marker", "city"], algorithm="auto", **spec)
    assert [c["algorithm"] for c in auto["report"]["candidates"]] == ["baseline", "linear", "gradient_boosting", "random_forest", "extra_trees", "blend"]
    # The simple rule gives the same risk to all the rows.
    assert auto["report"]["candidates"][0]["score"] == 0.5
    assert all(c["score"] > 0.6 for c in auto["report"]["candidates"][1:])
    few = frame.assign(died=["yes"] * 5 + ["no"] * (len(frame) - 5))
    assert "10 or more rows with the event" in call("models.train", save(tmp_path, few), task="survival", algorithm="linear", target="months", event="died", features=["marker"], model_path=model)


@pytest.mark.parametrize("algorithm", ["naive_bayes", "neighbors", "svm", "extra_trees", "blend"])
def test_each_algorithm_trains_predicts_and_explains(tmp_path, random, algorithm):
    frame = clients(random, 500)
    frame["left"] = np.where(frame["age"] + np.where(frame["plan"] == "basic", 5, 0) + frame["noise"] > 47, "gone", "stays")
    result, model = fit(tmp_path, frame, "left", ["age", "plan", "noise"], algorithm=algorithm, metric="f1_macro")
    assert result["report"]["algorithm"] == algorithm and result["report"]["score"] > 0.7
    assert len(result["report"]["settings"]) >= 3
    one = call("models.predict_one", "", model_path=model, values={"age": "70", "plan": "basic"})
    assert one["conclusion"] == "gone" and one["table"]["rows"]
    if algorithm != "naive_bayes":
        number, _ = fit(tmp_path, frame.assign(cost=frame["age"] * 1000), "cost", ["age", "plan"], task="regression", algorithm=algorithm)
        assert number["report"]["score"] > 0.8


def test_an_optional_package_is_one_more_algorithm(tmp_path, random, monkeypatch):
    frame = clients(random, 300)
    path, spec = save(tmp_path, frame), {"task": "classification", "target": "left", "features": ["age"], "model_path": str(tmp_path / "m.joblib")}
    if not models.installed("xgboost"):
        assert "Install the package `xgboost`" in call("models.train", path, algorithm="xgboost", **spec)
    # A model with the shape of XGBoost reads the classes as numbers.
    monkeypatch.setattr(models, "installed", lambda name: name not in models.OPTIONAL or name == "xgboost")
    monkeypatch.setitem(__import__("sys").modules, "xgboost", types.SimpleNamespace(XGBClassifier=lambda **_: OnlyNumbers()))
    result, model = fit(tmp_path, frame, "left", ["age"], algorithm="auto")
    assert "xgboost" in [c["algorithm"] for c in result["report"]["candidates"]]
    result, model = fit(tmp_path, frame, "left", ["age"], algorithm="xgboost", metric="f1_macro")
    assert call("models.predict_one", "", model_path=model, values={"age": "90"})["conclusion"] == "gone"


class OnlyNumbers(LogisticRegression):
    def fit(self, x, y, sample_weight=None):
        assert np.asarray(y).dtype.kind == "i"
        return super().fit(x, y, sample_weight)


def test_hundreds_of_columns_give_a_model(tmp_path, random):
    n, wide = 300, 400
    frame = pd.DataFrame(random.normal(0, 1, (n, wide)), columns=[f"c{i}" for i in range(wide)])
    frame["y"] = 4 * frame["c7"] - 3 * frame["c300"] + random.normal(0, 1, n)
    names = [c for c in frame.columns if c != "y"]
    result, model = fit(tmp_path, frame, "y", names, task="regression", algorithm="gradient_boosting")
    assert {row[0] for row in result["table"]["rows"][:2]} == {"c7", "c300"} and len(result["table"]["rows"]) == models.WIDE
    assert len(result["report"]["inputs"]) == models.MAX_INPUTS
    one = call("models.predict_one", "", model_path=model, values={"c7": "2", "c300": "-2"})
    assert float(one["conclusion"]) > 5 and {row[0] for row in one["table"]["rows"][1:3]} == {"c7", "c300"}
