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


@pytest.fixture
def people(tmp_path):
    """A table like Titanic: a class to predict, a row number, a name, blanks and dates."""
    import datetime
    import random

    random.seed(7)
    rows = 300
    sex = [random.choice(["male", "female"]) for _ in range(rows)]
    age = [None if random.random() < 0.1 else random.uniform(1, 80) for _ in range(rows)]
    table = pa.table(
        {
            "id": list(range(1, rows + 1)),
            "Año": [random.choice([1, 2, 3]) for _ in range(rows)],
            "sex": sex,
            "age": age,
            "name": [f"person {i} {random.random()}" for i in range(rows)],
            "same": ["x"] * rows,
            "day": [datetime.date(2024, 1, 1) + datetime.timedelta(days=i) for i in range(rows)],
            "saved": [(s == "female") == (random.random() < 0.9) for s in sex],
        }
    )
    path = tmp_path / "people.parquet"
    pq.write_table(table, path)
    return str(path), str(tmp_path / "models" / "m.joblib"), str(tmp_path / "out.parquet")


FEATURES = ["id", "Año", "sex", "age", "name", "same"]


def test_the_automatic_mode_compares_models_and_explains_the_best(people):
    data, model, out = people
    spec = {"task": "classification", "algorithm": "auto", "target": "saved", "features": FEATURES, "model_path": model}
    fit = model_call("models.train", data, spec)
    assert fit["status"] == "completed", fit
    json.dumps(fit, allow_nan=False)
    result, report = fit["result"], fit["result"]["report"]
    assert [c["algorithm"] for c in report["candidates"]] == ["baseline", "linear", "gradient_boosting", "random_forest"]
    chosen = [c for c in report["candidates"] if c["chosen"]]
    assert [c["algorithm"] for c in chosen] == [report["algorithm"]]
    assert chosen[0]["score"] > report["candidates"][0]["score"]
    assert report["level"] == "good"
    assert result["table"]["rows"][0][::2] == ["sex", "Highest with `female`, lowest with `male`"]
    notes = " ".join(report["notes"])
    assert all(f"does not use `{name}`" in notes for name in ("id", "name", "same"))
    assert sum(map(sum, report["confusion"]["counts"])) == 60
    assert [i["name"] for i in report["inputs"]] == ["sex", "Año", "age"]

    one = model_call("models.predict_one", "", {"model_path": model, "values": {"sex": "female", "age": ""}})
    assert one["result"]["conclusion"] == "true"
    assert one["result"]["metrics"][0]["value"] > 0.7
    bad = model_call("models.predict_one", "", {"model_path": model, "values": {"age": "old"}})
    assert bad["error"]["message"] == "The value of `age` is not valid: old."
    assert model_call("models.predict", data, {"model_path": model, "output_path": out})["status"] == "completed"
    assert pq.read_table(out).column_names[-2:] == ["prediction", "prediction_confidence"]


def test_a_column_that_counts_the_rows_stays_if_its_name_is_not_a_key(tmp_path):
    path, model = str(tmp_path / "houses.parquet"), str(tmp_path / "m.joblib")
    pq.write_table(pa.table({"Unnamed: 0": list(range(60)), "size": list(range(60)), "price": [10.0 * i for i in range(60)]}), path)
    spec = {"task": "regression", "algorithm": "linear", "target": "price", "features": ["Unnamed: 0", "size"], "model_path": model}
    result = model_call("models.train", path, spec)["result"]
    assert result["metrics"][0]["value"] > 0.99
    assert [row[0] for row in result["table"]["rows"]] == ["size"]
    assert "`size` goes up by 1 in each row" in " ".join(result["report"]["notes"])


def test_a_date_makes_the_newest_rows_the_test(people):
    data, model, _ = people
    spec = {"task": "regression", "algorithm": "auto", "target": "age", "features": ["sex", "day"], "date": "day"}
    fit = model_call("models.train", data, {**spec, "model_path": model})["result"]
    table = pq.read_table(data)
    days = [day for day, age in zip(table["day"].to_pylist(), table["age"].to_pylist()) if age is not None]
    assert f"from {days[int(len(days) * 0.8)]}" in " ".join(fit["report"]["notes"])
    # The age is random, so an honest score tells that the model does not help.
    assert fit["report"]["level"] == "weak"
    assert "day (month)" in [row[0] for row in fit["table"]["rows"]]
    assert "day (hour)" not in [row[0] for row in fit["table"]["rows"]]
    one = model_call("models.predict_one", "", {"model_path": model, "values": {"day": "2024-12-24"}})
    assert one["status"] == "completed", one


def test_segments_and_unusual_rows(tmp_path):
    import random

    random.seed(3)
    small = [(random.gauss(10, 1), random.gauss(5, 1), "home") for _ in range(120)]
    large = [(random.gauss(100, 1), random.gauss(50, 1), "office") for _ in range(60)]
    rows = [*small, *large, (100_000.0, 5.0, "home")]
    data = str(tmp_path / "clients.parquet")
    pq.write_table(pa.table({"sales": [r[0] for r in rows], "visits": [r[1] for r in rows], "kind": [r[2] for r in rows]}), data)
    out, model = str(tmp_path / "out.parquet"), str(tmp_path / "m" / "m.joblib")
    spec = {"algorithm": "auto", "features": ["sales", "visits", "kind"], "model_path": model}

    found = model_call("models.train", data, {**spec, "task": "segments"})
    assert found["status"] == "completed", found
    table = found["result"]["table"]["rows"]
    # The row with very large sales goes to the segment with large sales.
    assert [int(row[1]) for row in table] == [120, 61]
    assert "`kind` is office in 98%" in table[1][3]
    model_call("models.predict", data, {"model_path": model, "output_path": out})
    assert pq.read_table(out).column("segment").to_pylist()[:121].count("Segment 1") >= 120

    unusual = model_call("models.train", data, {**spec, "task": "anomalies"})
    assert unusual["result"]["table"]["rows"][0][0] == "181"
    assert "`sales` is 100000" in unusual["result"]["table"]["rows"][0][1]
    model_call("models.predict", data, {"model_path": model, "output_path": out})
    assert pq.read_table(out).column("unusual").to_pylist()[180] is True


def test_the_process_answers_more_than_one_request_in_utf8(people):
    import subprocess
    import sys

    data, model, _ = people
    train = {"task": "regression", "algorithm": "linear", "target": "Año", "features": ["age"], "model_path": model}
    lines = [
        json.dumps(
            {"protocol_version": "1.0", "request_id": str(i), "operation": "models.train", "input": {"dataset_path": data}, "parameters": train},
            ensure_ascii=False,
        )
        for i in range(2)
    ]
    done = subprocess.run([sys.executable, "-I", worker.__file__], input="\n".join([*lines, ""]).encode(), capture_output=True, timeout=120)
    answers = [json.loads(line) for line in done.stdout.splitlines()]
    assert [(a["request_id"], a["status"]) for a in answers] == [("0", "completed"), ("1", "completed")], done.stderr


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
