"""Tests of the methods of stage 32. SciPy, statsmodels and hand calculations give the numbers to compare."""

import numpy as np
import pandas as pd
import pytest
from scipy import stats
from test_research import ask


@pytest.fixture
def random():
    return np.random.default_rng(11)


def cells(result, part="table"):
    table = result["table"] if part == "table" else result["study"]["details"]
    return {row[0]: dict(zip(table["columns"], row)) for row in table["rows"]}


def test_two_factors_find_an_interaction(tmp_path, random):
    from statsmodels.formula.api import ols
    from statsmodels.stats.anova import anova_lm

    a, b = np.repeat(["x", "y"], 60), np.tile(["m", "n", "o"], 40)
    y = 10 + 3 * ((a == "y") & (b == "n")) + random.normal(0, 1, 120)
    frame = pd.DataFrame({"v": y, "a": a, "b": b})
    result = ask(tmp_path, frame, test="two_factors", column="v", first="a", second="b")
    expected = anova_lm(ols("v ~ C(a) * C(b)", frame).fit(), typ=2)
    assert result["numbers"]["p-value"] == pytest.approx(expected.loc["C(a):C(b)", "PR(>F)"])
    assert "depends on `b`" in result["conclusion"]
    assert float(cells(result, "details")["a"]["F"]) == pytest.approx(expected.loc["C(a)", "F"], rel=1e-3)
    robust = ask(tmp_path, frame, test="two_factors", column="v", first="a", second="b", method="robust")
    assert robust["numbers"]["F of the interaction"] == pytest.approx(anova_lm(ols("v ~ C(a) * C(b)", frame).fit(), typ=2, robust="hc3").loc["C(a):C(b)", "F"])
    # Very different variances change the recommendation.
    frame["v"] = np.where(a == "x", y, 10 + (y - 10) * 6)
    assert "robust" in ask(tmp_path, frame, test="two_factors", column="v", first="a", second="b")["study"]["method"]
    assert "Each combination needs 2" in ask(tmp_path, frame[(a == "x") | (b == "m")], test="two_factors", column="v", first="a", second="b")


def test_ancova_adjusts_the_means(tmp_path, random):
    from statsmodels.formula.api import ols

    group = np.repeat(["a", "b"], 50)
    age = np.where(group == "a", 30, 50) + random.normal(0, 5, 100)
    y = 2 * age + random.normal(0, 3, 100)
    frame = pd.DataFrame({"v": y, "g": group, "age": age})
    result = ask(tmp_path, frame, test="ancova", column="v", group="g", covariates=["age"], method="classic")
    fit = ols("v ~ C(g) + age", frame).fit()
    # With two groups, F is the square of t.
    assert result["numbers"]["F"] == pytest.approx(fit.tvalues["C(g)[T.b]"] ** 2)
    assert result["numbers"]["p-value"] == pytest.approx(fit.pvalues["C(g)[T.b]"])
    table = cells(result)
    assert float(table["a"]["Adjusted mean"]) == pytest.approx(fit.params["Intercept"] + fit.params["age"] * age.mean(), rel=1e-3)
    # The groups differ much without the adjustment, because the ages are different.
    assert abs(float(table["a"]["Mean"]) - float(table["b"]["Mean"])) > 30
    assert result["checks"]["The same line in each group"] is True


def test_repeated_measures_use_the_means_or_the_ranks(tmp_path, random):
    from statsmodels.stats.anova import AnovaRM

    person = random.normal(50, 10, 40)
    frame = pd.DataFrame({f"t{k}": person + 2 * k + random.normal(0, 2, 40) for k in range(3)})
    result = ask(tmp_path, frame, test="repeated", columns=["t0", "t1", "t2"])
    long = frame.reset_index().melt("index")
    expected = AnovaRM(long, "value", "index", within=["variable"]).fit().anova_table
    assert result["study"]["method"] == "ANOVA of repeated measures"
    assert result["numbers"]["F"] == pytest.approx(expected["F Value"].iloc[0])
    # The epsilon from the eigenvalues of the contrasts, an independent formula.
    contrasts = np.linalg.svd(np.eye(3) - 1 / 3)[0][:, :2]
    roots = np.linalg.eigvalsh(contrasts.T @ np.cov(frame.to_numpy(), rowvar=False) @ contrasts)
    epsilon = roots.sum() ** 2 / (2 * (roots**2).sum())
    assert result["numbers"]["Greenhouse-Geisser epsilon"] == pytest.approx(epsilon)
    assert result["numbers"]["p-value"] == pytest.approx(stats.f.sf(result["numbers"]["F"], 2 * epsilon, 78 * epsilon))
    assert result["study"]["details"]["rows"][0][:2] == ["t0", "t2"]

    ranks = ask(tmp_path, frame, test="repeated", columns=["t0", "t1", "t2"], method="ranks")
    friedman = stats.friedmanchisquare(frame["t0"], frame["t1"], frame["t2"])
    assert ranks["study"]["method"] == "Friedman test"
    assert ranks["numbers"]["p-value"] == pytest.approx(friedman.pvalue)
    assert ranks["study"]["effect"]["value"] == pytest.approx(friedman.statistic / 80)
    wild = frame + random.standard_cauchy((40, 3)) * 5
    assert ask(tmp_path, wild, test="repeated", columns=["t0", "t1", "t2"])["study"]["method"] == "Friedman test"


def test_counts_select_the_negative_binomial_if_the_variance_is_too_large(tmp_path, random):
    import statsmodels.api as sm

    x = random.uniform(0, 2, 400)
    mean = np.exp(0.5 + 0.6 * x)
    frame = pd.DataFrame({"x": x, "poisson": random.poisson(mean), "wide": random.negative_binomial(1, 1 / (1 + mean))})
    result = ask(tmp_path, frame, test="counts", target="poisson", features=["x"])
    fit = sm.GLM(frame["poisson"], sm.add_constant(frame["x"]), family=sm.families.Poisson()).fit()
    assert result["study"]["method"] == "Poisson regression"
    row = cells(result)["x"]
    low, high = np.exp(fit.conf_int().loc["x"])
    assert [float(row[k]) for k in ("Rate ratio", "Lower 95%", "Upper 95%")] == pytest.approx([np.exp(fit.params["x"]), low, high], rel=1e-3)
    wide = ask(tmp_path, frame, test="counts", target="wide", features=["x"])
    assert wide["study"]["method"] == "Negative binomial regression"
    direct = sm.NegativeBinomial(frame["wide"], sm.add_constant(frame["x"])).fit(disp=0)
    assert float(cells(wide)["x"]["Rate ratio"]) == pytest.approx(np.exp(direct.params["x"]), rel=1e-3)
    assert wide["numbers"]["p-value"] == pytest.approx(direct.llr_pvalue, rel=1e-3)
    forced = ask(tmp_path, frame, test="counts", target="wide", features=["x"], method="poisson")
    assert forced["checks"]["The variance of the method"] is False
    assert "must have counts" in ask(tmp_path, frame, test="counts", target="x", features=["poisson"])


def test_quantiles_explain_a_part_of_the_rows(tmp_path, random):
    from statsmodels.regression.quantile_regression import QuantReg

    x = random.uniform(1, 10, 300)
    frame = pd.DataFrame({"x": x, "y": 5 + x * random.uniform(1, 3, 300)})
    result = ask(tmp_path, frame, test="quantiles", target="y", features=["x"], quantile=0.9)
    fit = QuantReg(frame["y"], np.column_stack([np.ones(300), x])).fit(q=0.9, max_iter=5000)
    assert float(cells(result)["x"]["Coefficient"]) == pytest.approx(fit.params.iloc[1], rel=1e-3)
    along = cells(result, "details")["x"]
    # The spread grows with x, so the line of the high values is steeper.
    assert float(along["At 90%"]) > float(along["At 50%"]) > float(along["At 10%"])


def test_the_mixed_model_counts_the_groups(tmp_path, random):
    from statsmodels.formula.api import mixedlm

    school = np.repeat(np.arange(15), 12)
    x = random.normal(0, 1, 180)
    y = 100 + 2 * x + random.normal(0, 3, 15)[school] + random.normal(0, 1, 180)
    frame = pd.DataFrame({"y": y, "x": x, "school": [f"s{i:02}" for i in school]})
    result = ask(tmp_path, frame, test="mixed", target="y", features=["x"], group="school")
    fit = mixedlm("y ~ x", frame, groups="school").fit()
    row = cells(result)["x"]
    assert float(row["Coefficient"]) == pytest.approx(fit.params["x"], rel=1e-3)
    assert float(row["Standard error"]) == pytest.approx(fit.bse["x"], rel=1e-2)
    assert result["study"]["effect"]["value"] == pytest.approx(fit.cov_re.iloc[0, 0] / (fit.cov_re.iloc[0, 0] + fit.scale), rel=1e-3)
    assert "3 or more groups" in ask(tmp_path, frame[school < 2], test="mixed", target="y", features=["x"], group="school")


def test_the_check_of_the_variances(tmp_path, random):
    a, b = random.normal(0, 1, 60), random.normal(0, 4, 60)
    result = ask(tmp_path, {"v": [*a, *b], "g": ["a"] * 60 + ["b"] * 60}, test="equal_variance", column="v", group="g")
    assert result["numbers"]["p-value"] == pytest.approx(stats.levene(a, b, center="median").pvalue)
    assert float(cells(result, "details")["a"]["p-value of normality"]) == pytest.approx(stats.shapiro(a).pvalue, rel=1e-3)
    assert "b varies most" in result["conclusion"]


def test_difference_in_differences_is_the_change_of_the_changes(tmp_path, random):
    rows = []
    for shop in range(20):
        for month in range(8):
            treated, after = shop < 10, month >= 4
            rows.append((f"s{shop}", pd.Timestamp(2025, month + 1, 1), "yes" if treated else "no", "after" if after else "before", shop + 2 * month + 5 * (treated and after) + random.normal(0, 0.5)))
    frame = pd.DataFrame(rows, columns=["shop", "day", "campaign", "time", "sales"])
    question = {"test": "difference", "value": "sales", "treated": "campaign", "after": "time"}
    frame["time"] = (frame["time"] == "after").map({True: "yes", False: "no"})
    result = ask(tmp_path, frame, **question, unit="shop", date="day")
    m = frame.groupby(["campaign", "time"])["sales"].mean()
    assert result["numbers"]["Estimated effect"] == pytest.approx((m["yes", "yes"] - m["yes", "no"]) - (m["no", "yes"] - m["no", "no"]))
    assert result["study"]["effect"]["low"] < 5 < result["study"]["effect"]["high"]
    assert result["checks"]["Parallel trends"] is True
    assert "only if the two groups had parallel trends" in result["conclusion"]
    # The group with the action already grew faster before it.
    frame["sales"] += np.where(frame["campaign"] == "yes", 4 * frame["day"].dt.month, 0)
    assert ask(tmp_path, frame, **question, date="day")["checks"]["Parallel trends"] is False
    assert ask(tmp_path, frame, **question)["checks"]["Parallel trends"] is None


def test_the_weights_remove_the_difference_of_the_groups(tmp_path, random):
    import statsmodels.api as sm
    from statsmodels.treatment.treatment_effects import TreatmentEffect

    age = random.normal(0, 1, 600)
    t = (random.random(600) < 1 / (1 + np.exp(-age))).astype(int)
    y = 3 * age + 1.0 * t + random.normal(0, 1, 600)
    frame = pd.DataFrame({"age": age, "course": np.where(t == 1, "yes", "no"), "score": y})
    question = {"test": "treatment", "treated": "course", "outcome": "score", "features": ["age"]}
    result = ask(tmp_path, frame, **question)
    x = sm.add_constant(age)
    library = TreatmentEffect(sm.OLS(y, x), t, results_select=sm.Logit(t, x).fit(disp=0))
    assert result["numbers"]["Difference without the adjustment"] > 2.5
    assert result["numbers"]["Estimated effect"] == pytest.approx(library.aipw(return_results=False)[0], rel=0.02)
    effect = result["study"]["effect"]
    assert effect["low"] < 1 < effect["high"]
    weights = ask(tmp_path, frame, **question, method="weights")
    direct = library.ipw()
    assert weights["numbers"]["Estimated effect"] == pytest.approx(np.ravel(direct.effect)[0], rel=0.02)
    assert (weights["study"]["effect"]["high"] - weights["study"]["effect"]["low"]) / 3.92 == pytest.approx(np.ravel(direct.sd)[0], rel=0.1)
    row = cells(result)["age"]
    assert row["Balanced"] == "Yes" and abs(float(row["Standard difference before"])) > 0.5
    assert "only if no hidden cause exists" in result["conclusion"]
    frame["age"] = t * 10.0 + age
    assert "no rows are similar" in ask(tmp_path, frame, **question)


def test_the_segments_of_the_customers(tmp_path):
    rows = []
    for person in range(20):
        # The first people buy many times and until the end. The last ones bought one time, long ago.
        for order in range(20 - person):
            rows.append((f"c{person:02}", pd.Timestamp("2025-12-31") - pd.Timedelta(days=person * 10 + order), 10.0))
    frame = pd.DataFrame(rows, columns=["who", "day", "amount"])
    result = ask(tmp_path, frame, test="rfm", customer="who", date="day", amount="amount")
    people = {row[0]: row for row in result["study"]["details"]["rows"]}
    assert people["c00"][1:6] == ["Best customers", "0", "20", "200", "5, 5, 5"]
    assert people["c19"][1:6] == ["Lost", "190", "1", "10", "1, 1, 1"]
    table = cells(result)
    assert sum(int(row["Customers"]) for row in table.values()) == 20
    # The first 4 of 20 customers have 20 + 19 + 18 + 17 of the 210 orders.
    assert result["study"]["effect"]["value"] == pytest.approx(74 / 210)


def test_the_cohorts_count_the_customers_who_come_back(tmp_path):
    orders = [("a", 1), ("a", 2), ("a", 3), ("b", 1), ("b", 3), ("c", 1), ("d", 2), ("d", 3), ("e", 2), ("e", 2)]
    frame = pd.DataFrame({"who": [w for w, _ in orders], "day": [pd.Timestamp(2025, m, 15) for _, m in orders]})
    result = ask(tmp_path, frame, test="cohorts", customer="who", date="day", period="month")
    assert result["table"]["columns"] == ["First order", "Customers", "Month 1", "Month 2"]
    assert result["table"]["rows"] == [["2025-01", "3", "33.3%", "66.7%"], ["2025-02", "2", "50.0%", ""]]
    assert result["numbers"]["Return after 1 month"] == pytest.approx(2 / 5)


def test_the_rules_find_the_items_that_go_together(tmp_path, random):
    orders = []
    for i in range(200):
        items = {"bread", "butter"} if i < 60 else {"bread"} if i < 80 else {"milk"}
        if i % 2:
            items = items | {"water"}
        orders += [(i, item) for item in items]
    frame = pd.DataFrame(orders, columns=["order", "item"])
    result = ask(tmp_path, frame, test="rules", order="order", item="item", support=0.05)
    rules = {(row[0], row[1]): row for row in result["table"]["rows"]}
    row = rules["bread", "butter"]
    # 60 of the 80 orders with bread have butter, and 60 of all the 200 orders do.
    assert row[2] == "60" and row[4] == "75%" and float(row[5]) == pytest.approx((60 / 80) / (60 / 200))
    # Water is in half of all the orders, so it has no relation.
    assert not any("water" in (cause, item) for cause, item in rules)
    assert "Use a smaller minimum" in ask(tmp_path, frame[frame["item"] == "bread"], test="rules", order="order", item="item", support=0.05)
