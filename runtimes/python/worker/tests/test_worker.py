"""Tests of the worker protocol and of each statistics test."""

import json

import pyarrow as pa
import pyarrow.parquet as pq
import pytest

import worker


@pytest.fixture
def dataset(tmp_path):
    path = tmp_path / "data.parquet"
    table = pa.table(
        {
            "value": [1.0, 2.0, 3.0, 4.0, 5.0, 11.0, 12.0, 13.0, 14.0, 15.0, None],
            "group": ["a"] * 5 + ["b"] * 5 + ["a"],
            "three": ["x", "y", "z", "x", "y", "z", "x", "y", "z", "x", "y"],
            "size": [2.0, 4.1, 5.9, 8.2, 9.9, 22.1, 24.0, 25.8, 28.1, 30.2, 1.0],
            "label": ["p"] * 11,
        }
    )
    pq.write_table(table, path)
    return str(path)


def call(path, parameters, operation="statistics.test", version="1.0"):
    request = {
        "protocol_version": version,
        "request_id": "r1",
        "operation": operation,
        "input": {"dataset_path": path},
        "parameters": parameters,
    }
    response = worker.handle(json.dumps(request))
    json.dumps(response, allow_nan=False)
    assert response["request_id"] == "r1"
    return response


def metrics(response):
    return {m["name"]: m["value"] for m in response["result"]["metrics"]}


def test_t_test_finds_a_difference(dataset):
    response = call(dataset, {"test": "t_test", "column": "value", "group": "group"})
    assert response["status"] == "completed"
    assert metrics(response)["p-value"] < 0.05
    assert response["result"]["table"]["rows"][0][:2] == ["a", "5"]


def test_t_test_needs_two_groups(dataset):
    response = call(dataset, {"test": "t_test", "column": "value", "group": "three"})
    assert response["status"] == "failed"
    assert response["error"]["message"] == "The column `three` has 3 groups. A t-test needs 2 groups. Use ANOVA for more groups."


def test_anova_and_chi_square(dataset):
    anova = call(dataset, {"test": "anova", "column": "value", "group": "three"})
    assert anova["status"] == "completed"
    assert metrics(anova)["Degrees of freedom between groups"] == 2
    chi = call(dataset, {"test": "chi_square", "left": "group", "right": "three"})
    assert chi["status"] == "completed"
    assert chi["result"]["table"]["columns"] == ["group \\ three", "x", "y", "z"]


def test_normality_and_regression(dataset):
    normal = call(dataset, {"test": "normality", "column": "value"})
    assert normal["status"] == "completed"
    assert "Shapiro-Wilk W" in metrics(normal)
    fit = call(dataset, {"test": "regression", "target": "size", "features": ["value"]})
    assert fit["status"] == "completed"
    assert metrics(fit)["R²"] > 0.9
    assert [row[0] for row in fit["result"]["table"]["rows"]] == ["Intercept", "value"]


def test_user_errors_and_protocol_errors(dataset):
    text = call(dataset, {"test": "normality", "column": "label"})
    assert text["error"]["message"] == "The column `label` is not a number column."
    assert call(dataset, {"test": "x"})["error"]["code"] == "VALIDATION_FAILED"
    assert call(dataset, {}, operation="other")["status"] == "failed"
    assert call(dataset, {}, version="9")["status"] == "failed"
    missing = call(dataset, {"test": "normality", "column": "nope"})
    assert missing["error"]["code"] == "INTERNAL_ERROR"


def test_forecast_of_monthly_data(tmp_path):
    import datetime

    path = tmp_path / "months.parquet"
    months = [datetime.date(2022 + i // 12, i % 12 + 1, 1) for i in range(36)]
    values = [100.0 + 2 * i + (10 if i % 12 in (11, 0) else 0) for i in range(36)]
    pq.write_table(pa.table({"month": months, "sales": values}), path)
    response = call(str(path), {"test": "forecast", "date": "month", "value": "sales", "horizon": 6})
    assert response["status"] == "completed", response
    rows = response["result"]["table"]["rows"]
    assert [row[1] for row in rows].count("forecast") == 6
    assert rows[-1][0] == "2025-06-01"
    assert "season of 12 months" in response["result"]["conclusion"]

    bad = call(str(path), {"test": "forecast", "date": "month", "value": "sales", "horizon": 0})
    assert bad["error"]["message"] == "The horizon must be from 1 to 365 periods."


def model_call(operation, data, parameters):
    request = {"protocol_version": "1.0", "request_id": "r1", "operation": operation,
               "input": {"dataset_path": data}, "parameters": parameters}
    return worker.handle(json.dumps(request))


def test_train_and_predict_with_a_saved_model(tmp_path):
    import random

    random.seed(1)
    rows = 200
    size = [random.uniform(1, 10) for _ in range(rows)]
    region = [random.choice(["north", "south"]) for _ in range(rows)]
    price = [3 * s + (5 if r == "north" else 0) + random.gauss(0, 0.5) for s, r in zip(size, region)]
    kind = ["big" if s > 5 else "small" for s in size]
    data = tmp_path / "data.parquet"
    pq.write_table(pa.table({"size": size, "region": region, "price": price, "kind": kind}), data)
    model = str(tmp_path / "models" / "m.joblib")

    for algorithm in ("linear", "random_forest", "gradient_boosting"):
        fit = model_call("models.train", str(data), {"task": "regression", "target": "price",
                         "features": ["size", "region"], "algorithm": algorithm, "model_path": model})
        assert fit["status"] == "completed", fit
        assert fit["result"]["metrics"][0]["value"] > 0.8, algorithm
        assert fit["result"]["table"]["rows"][0][0] == "size"

    classes = model_call("models.train", str(data), {"task": "classification", "target": "kind",
                         "features": ["size"], "algorithm": "random_forest", "model_path": model})
    assert classes["status"] == "completed", classes
    assert classes["result"]["metrics"][0]["value"] > 0.9

    out = tmp_path / "out.parquet"
    done = model_call("models.predict", str(data), {"model_path": model, "output_path": str(out)})
    assert done["status"] == "completed", done
    assert pq.read_table(out).column("prediction").to_pylist()[:1][0] in ("big", "small")

    partial = tmp_path / "partial.parquet"
    pq.write_table(pa.table({"region": region}), partial)
    missing = model_call("models.predict", str(partial), {"model_path": model, "output_path": str(out)})
    assert missing["error"]["message"] == "The dataset does not have the columns `size`."
    bad = model_call("models.train", str(data), {"task": "regression", "target": "kind",
                     "features": ["size"], "algorithm": "linear", "model_path": model})
    assert bad["error"]["message"] == "The target `kind` is not a number column. Use classification."


def test_the_texts_of_numbers_have_no_powers_of_10():
    values = [35660.4, 1234567.8, 0.40471, 0.00001269, -0.0000001, 5]
    assert [worker.text(v) for v in values] == ["35660", "1234568", "0.4047", "0.000013", "0", "5"]
    assert [worker.p_text(v) for v in (0.0, 1.2e-166, 0.0123)] == ["< 0.0001", "< 0.0001", "0.0123"]


def test_discover_ranks_segments_and_trends(tmp_path):
    path = tmp_path / "sales.parquet"
    regions = ["north"] * 40 + ["south", "east", "west", "center", "island"] * 5
    amount = [100.0 + i % 7 for i in range(40)] + [10.0 + i % 3 for i in range(25)]
    dates = [f"2026-{1 + i % 6:02d}-15" for i in range(65)]
    amount = [a * (1 + int(d[5:7]) * 0.3) for a, d in zip(amount, dates)]
    pq.write_table(pa.table({"amount": amount, "region": regions, "date": dates}), path)
    response = call(str(path), {"test": "discover", "measure": "amount", "dimensions": ["region"], "date": "date"})
    assert response["status"] == "completed", response
    rows = response["result"]["table"]["rows"]
    titles = [row[0] for row in rows]
    assert "`north` leads region" in titles
    assert any(t.startswith("region `") and "above the average" in t for t in titles)
    assert any("grows" in t for t in titles)
    strengths = [float(row[2]) for row in rows]
    assert strengths == sorted(strengths, reverse=True)

    bad = call(str(path), {"test": "discover", "measure": "region", "dimensions": ["amount"], "date": None})
    assert bad["error"]["code"] == "VALIDATION_FAILED"
