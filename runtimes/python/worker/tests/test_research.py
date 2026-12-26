"""Tests of the questions of stage 18. SciPy and statsmodels give the numbers to compare."""

import json
import math

import numpy as np
import pandas as pd
import pytest
from scipy import stats

import worker


def ask(tmp_path, frame, **test):
    path = tmp_path / "data.parquet"
    pd.DataFrame(frame).to_parquet(path)
    request = {"protocol_version": "1.0", "request_id": "r1", "operation": "statistics.test", "input": {"dataset_path": str(path)}, "parameters": test}
    response = worker.handle(json.dumps(request))
    json.dumps(response, allow_nan=False)
    if response["status"] == "failed":
        return response["error"]["message"]
    result = response["result"]
    study = result["study"]
    assert study["method"] and study["reason"] and study["limits"], study
    result["numbers"] = {m["name"]: m["value"] for m in result["metrics"]}
    result["checks"] = {a["name"]: a["ok"] for a in study["assumptions"]}
    return result


@pytest.fixture
def random():
    return np.random.default_rng(7)


def test_symmetric_groups_compare_their_means(tmp_path, random):
    a, b = random.normal(100, 10, 80), random.normal(106, 15, 120)
    frame = {"value": [*a, *b, None], "group": ["a"] * 80 + ["b"] * 120 + ["a"]}
    result = ask(tmp_path, frame, test="compare", column="value", group="group")
    expected = stats.ttest_ind(a, b, equal_var=False)
    assert result["study"]["method"] == "Welch t-test"
    assert result["numbers"]["p-value"] == pytest.approx(expected.pvalue)
    effect, interval = result["study"]["effect"], expected.confidence_interval()
    assert (effect["value"], effect["low"], effect["high"]) == pytest.approx((a.mean() - b.mean(), interval.low, interval.high))
    assert "1 of 201" in result["study"]["limits"][0]
    assert result["table"]["rows"][0][:2] == ["a", "80"]
    assert result["conclusion"].startswith("The mean of b is greater than the mean of a.")


def test_asymmetric_groups_compare_their_ranks(tmp_path, random):
    a, b = random.lognormal(0, 2, 60), random.lognormal(1, 2, 60)
    frame = {"value": [*a, *b], "group": ["a"] * 60 + ["b"] * 60}
    result = ask(tmp_path, frame, test="compare", column="value", group="group")
    expected = stats.mannwhitneyu(a, b)
    assert result["study"]["method"] == "Mann-Whitney U test"
    assert "not a good summary" in result["study"]["reason"]
    assert result["numbers"]["p-value"] == pytest.approx(expected.pvalue)
    assert result["study"]["effect"]["value"] == pytest.approx(expected.statistic / 3600)
    # The user can change the method, and Datara tells the assumption that is not true.
    result = ask(tmp_path, frame, test="compare", column="value", group="group", method="means")
    assert result["study"]["method"] == "Welch t-test"
    assert result["checks"]["The mean is a good summary"] is False


def test_more_groups_have_a_table_of_pairs(tmp_path, random):
    samples = [random.normal(m, 5, 60) for m in (50, 50, 58)]
    frame = {"value": np.concatenate(samples), "group": np.repeat(["x", "y", "z"], 60)}
    result = ask(tmp_path, frame, test="compare", column="value", group="group")
    assert result["study"]["method"] == "Welch ANOVA"
    assert "z has the highest mean" in result["conclusion"]
    pairs = {(r[0], r[1]): r[-1] for r in result["study"]["details"]["rows"]}
    assert pairs == {("x", "y"): "No", ("x", "z"): "Yes", ("y", "z"): "Yes"}
    ranks = ask(tmp_path, frame, test="compare", column="value", group="group", method="ranks")
    assert ranks["numbers"]["p-value"] == pytest.approx(stats.kruskal(*samples).pvalue)
    assert {(r[0], r[1]): r[-1] for r in ranks["study"]["details"]["rows"]} == pairs


def test_a_small_effect_is_small_also_with_many_rows(tmp_path, random):
    frame = {"value": np.concatenate([random.normal(100, 10, 50_000), random.normal(100.4, 10, 50_000)]), "group": np.repeat(["a", "b"], 50_000)}
    result = ask(tmp_path, frame, test="compare", column="value", group="group")
    assert result["numbers"]["p-value"] < 0.05
    assert "The effect is very small." in result["conclusion"]


def test_two_values_of_the_same_row(tmp_path, random):
    before = random.normal(50, 10, 40)
    after = before + random.normal(3, 2, 40)
    result = ask(tmp_path, {"b": before, "a": after}, test="paired", before="b", after="a")
    assert result["study"]["method"] == "Paired t-test"
    assert result["numbers"]["p-value"] == pytest.approx(stats.ttest_rel(after, before).pvalue)
    assert "`a` is greater than `b`" in result["conclusion"]
    ranks = ask(tmp_path, {"b": before, "a": after}, test="paired", before="b", after="a", method="ranks")
    assert ranks["numbers"]["p-value"] == pytest.approx(stats.wilcoxon(after - before).pvalue)


def test_correlation_selects_its_method(tmp_path, random):
    x = random.normal(0, 1, 200)
    line = ask(tmp_path, {"x": x, "y": 2 * x + random.normal(0, 1, 200)}, test="correlation", left="x", right="y")
    assert line["study"]["method"] == "Pearson correlation"
    assert line["study"]["effect"]["low"] < line["numbers"]["Correlation"] < line["study"]["effect"]["high"]
    curve = ask(tmp_path, {"x": x, "y": np.exp(4 * x)}, test="correlation", left="x", right="y")
    assert curve["study"]["method"] == "Spearman correlation"
    assert curve["numbers"]["Correlation"] == pytest.approx(1)
    kendall = ask(tmp_path, {"x": x, "y": x**2}, test="correlation", left="x", right="y", method="kendall")
    assert kendall["numbers"]["p-value"] == pytest.approx(stats.kendalltau(x, x**2).pvalue)


def test_categories_with_few_rows_use_fisher(tmp_path):
    counts = [("a", "yes")] * 7 + [("a", "no")] * 1 + [("b", "yes")] * 2 + [("b", "no")] * 6
    frame = pd.DataFrame(counts, columns=["group", "answer"])
    result = ask(tmp_path, frame, test="chi_square", left="group", right="answer")
    assert result["study"]["method"] == "Fisher exact test"
    assert result["numbers"]["p-value"] == pytest.approx(stats.fisher_exact([[1, 7], [6, 2]]).pvalue)
    big = ask(tmp_path, pd.concat([frame] * 20), test="chi_square", left="group", right="answer")
    assert big["study"]["method"] == "Chi-square test"
    assert big["study"]["details"]["rows"][0][-1] in ("More than expected", "Less than expected")


def test_a_linear_regression_reads_categories(tmp_path, random):
    size, city = random.normal(0, 1, 300), random.choice(["Cali", "Bogotá", "Pasto"], 300, p=[0.5, 0.3, 0.2])
    price = 10 + 3 * size + np.where(city == "Bogotá", 5, 0) + random.normal(0, 1, 300)
    result = ask(tmp_path, {"price": price, "size": size, "city": city}, test="regression", target="price", features=["size", "city"])
    terms = {row[0]: float(row[1]) for row in result["table"]["rows"]}
    assert terms["size"] == pytest.approx(3, abs=0.3)
    assert terms["city: Bogotá"] == pytest.approx(5, abs=0.5)
    assert any("compare with `Cali`" in limit for limit in result["study"]["limits"])
    # Uneven errors make the usual intervals too small.
    uneven = 10 + 3 * size + random.normal(0, 1, 300) * np.exp(size)
    result = ask(tmp_path, {"price": uneven, "size": size}, test="regression", target="price", features=["size"])
    assert result["checks"]["Even errors"] is False
    assert "HC3" in result["study"]["reason"]


def test_logistic_gives_the_odds_of_each_feature(tmp_path, random):
    age, plan = random.normal(40, 10, 2000), random.choice(["basic", "pro"], 2000, p=[0.6, 0.4])
    odds = -4 + 0.1 * age + np.where(plan == "pro", -1.0, 0)
    left = random.random(2000) < 1 / (1 + np.exp(-odds))
    frame = {"left": left, "age": age, "plan": plan}
    result = ask(tmp_path, frame, test="logistic", target="left", features=["age", "plan"])
    table = {row[0]: [float(v) for v in row[1:4]] for row in result["table"]["rows"]}
    assert table["age"][1] < math.exp(0.1) < table["age"][2]
    assert table["plan: pro"][1] < math.exp(-1) < table["plan: pro"][2]
    assert 0.6 < result["numbers"]["AUC"] < 0.9
    # A feature that is a copy of the result has a clear message.
    frame["copy"] = left.astype(float)
    assert "tells the result without an error" in ask(tmp_path, frame, test="logistic", target="left", features=["copy"])
    assert "3 different values" in ask(tmp_path, {"x": [1, 2, 3] * 5, "y": range(15)}, test="logistic", target="x", features=["y"])


def test_an_experiment_gives_its_lift_and_checks_its_split(tmp_path):
    def data(a, a_yes, b, b_yes):
        return {"variant": ["A"] * a + ["B"] * b, "bought": [i < a_yes for i in range(a)] + [i < b_yes for i in range(b)]}

    result = ask(tmp_path, data(5000, 500, 5000, 600), test="ab_test", variant="variant", outcome="bought")
    assert result["numbers"]["Relative change"] == pytest.approx(0.2)
    expected = stats.chi2_contingency([[500, 4500], [600, 4400]], correction=False).pvalue
    assert result["numbers"]["p-value"] == pytest.approx(expected)
    assert result["checks"]["An equal split"] is True
    assert "B has the higher rate" in result["conclusion"]
    uneven = ask(tmp_path, data(5000, 500, 5600, 672), test="ab_test", variant="variant", outcome="bought")
    assert uneven["checks"]["An equal split"] is False
    assert any("not reliable" in limit for limit in uneven["study"]["limits"])
    small = ask(tmp_path, data(500, 50, 500, 55), test="ab_test", variant="variant", outcome="bought")
    assert "does not show a difference" in small["conclusion"]
    assert any("80% of the cases" in limit for limit in small["study"]["limits"])


def test_an_experiment_with_a_number(tmp_path, random):
    frame = {"variant": np.repeat(["new", "old"], 400), "spend": np.concatenate([random.normal(12, 3, 400), random.normal(10, 3, 400)])}
    result = ask(tmp_path, frame, test="ab_test", variant="variant", outcome="spend")
    # The names tell which variant is the control.
    assert result["study"]["effect"]["name"] == "Mean of new minus mean of old"
    assert result["study"]["effect"]["value"] == pytest.approx(2, abs=0.6)


def test_survival_keeps_the_rows_without_the_event(tmp_path):
    # The example of the book: the curve is 1, 0.8, 0.8 (censored) and 0.8 * 2/3.
    frame = {"months": [1, 2, 3, 4, 5], "left": [True, False, True, False, False]}
    result = ask(tmp_path, frame, test="survival", duration="months", event="left")
    curve = {float(row[1]): float(row[3]) for row in result["table"]["rows"]}
    assert curve[0] == 1
    assert curve[1] == pytest.approx(0.8)
    assert curve[3] == pytest.approx(0.8 * 2 / 3, abs=1e-4)
    assert result["numbers"]["Rows without the event"] == 3
    assert "Less than half" in result["conclusion"]


def test_survival_compares_two_groups(tmp_path, random):
    time = np.concatenate([random.exponential(10, 200), random.exponential(20, 200)])
    seen = np.minimum(time, 30)
    frame = {"months": seen, "left": time <= 30, "plan": np.repeat(["basic", "pro"], 200)}
    result = ask(tmp_path, frame, test="survival", duration="months", event="left", group="plan")
    assert result["numbers"]["p-value"] < 0.001
    assert "is usually sooner in basic." in result["conclusion"]
    effect = result["study"]["effect"]
    assert effect["name"].startswith("Risk of the event in basic against pro")
    assert effect["low"] < 2 < effect["high"]
    assert len(result["study"]["details"]["rows"]) == 2
    assert len(result["table"]["rows"]) <= 310


def test_the_simulation_gives_the_chance_of_a_target(tmp_path, random):
    months = pd.date_range("2022-01-01", periods=36, freq="MS")
    frame = {"date": months, "sales": 100 + random.normal(0, 5, 36)}
    ask_for = lambda target: ask(tmp_path, frame, test="simulation", date="date", value="sales", horizon=3, target=target)["numbers"]  # noqa: E731
    assert ask_for(250)["Chance of the target"] == 1
    assert ask_for(400)["Chance of the target"] == 0
    middle = ask_for(ask_for(None)["Middle (50%)"])
    assert middle["Chance of the target"] == pytest.approx(0.5, abs=0.02)
    assert middle["Low (10%)"] < middle["Middle (50%)"] < middle["High (90%)"]
    # The effect has a 95% interval, wider than the 80% range of the metrics.
    effect = ask(tmp_path, frame, test="simulation", date="date", value="sales", horizon=3, target=0)["study"]["effect"]
    assert effect["low"] < middle["Low (10%)"] < middle["High (90%)"] < effect["high"]
    assert "Chance of the target" not in ask_for(None)


def test_the_errors_tell_what_to_do(tmp_path):
    frame = {"n": [1.0, 2.0, 3.0, 4.0], "t": ["a", "a", "a", "a"], "u": ["a", "b", "c", "d"]}
    assert ask(tmp_path, frame, test="compare", column="t", group="u") == "The column `t` is not a number column."
    assert "needs 2 or more groups" in ask(tmp_path, frame, test="compare", column="n", group="t")
    assert ask(tmp_path, frame, test="compare", column="n", group="u") == "Each group needs 2 or more values."
    assert "has 1 variants" in ask(tmp_path, frame, test="ab_test", variant="t", outcome="n")
