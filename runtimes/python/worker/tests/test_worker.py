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
    assert response["error"]["message"] == "The column `three` has 3 groups. A t-test needs 2 groups."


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
