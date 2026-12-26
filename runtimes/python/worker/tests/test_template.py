"""The template of the machine learning flow runs complete, with the real process of the notebook."""

import pathlib
import re
import time

import numpy as np
import pandas as pd
import pytest
from test_notebook import Notebook, text

TEMPLATE = pathlib.Path(__file__).parents[4] / "apps/desktop/src/features/notebook/templates/ml-flow.py"


def cells(**settings) -> list[str]:
    """The code cells of the template, with other settings. `ml.ts` does the same."""
    code = TEMPLATE.read_text(encoding="utf-8")
    for name, value in settings.items():
        code, count = re.subn(rf"^{name} = .*?(?=  # |$)", lambda _, v=value, n=name: f"{n} = {v!r}", code, count=1, flags=re.MULTILINE)
        assert count == 1, name
    # Small forests and short curves make the test shorter.
    parts = re.split(r"^# %%", code.replace("(300, max_depth", "(20, max_depth").replace("linspace(0.3, 1, 5)", "linspace(0.5, 1, 2)"), flags=re.MULTILINE)[1:]
    return [part.strip() for part in parts if not part.startswith(" [markdown]")]


def horses(rows: int, seed: int) -> pd.DataFrame:
    """Data like the one of a hospital: codes, numbers, a date, a name, texts and many blanks."""
    r = np.random.default_rng(seed)
    pain, age = r.integers(1, 6, rows).astype(float), r.choice([1.0, 2.0], rows, p=[0.8, 0.2])
    pulse = 40 + 9 * pain + 40 * (age == 2) + r.normal(0, 10, rows)
    protein = r.normal(7, 1, rows)
    color = r.choice(["pink", "pale", "dark"], rows)
    risk = 0.7 * (pain - 3) + 0.03 * (pulse - 70) + 0.9 * (color == "dark") - 0.4 * (protein - 7) + r.logistic(0, 0.6, rows)
    frame = pd.DataFrame(
        {
            "hospital number": np.arange(rows) + 1000 * seed,
            "name": [f"horse {i}" for i in range(rows)],
            "arrival": pd.Timestamp("2025-01-01") + pd.to_timedelta(r.integers(0, 400, rows), unit="D"),
            "age": age,
            "pain": pain,
            "pulse": pulse.round(),
            "pulse (min)": (pulse / 60).round(3),
            "protein": protein.round(1),
            "color [eye]": color,
            "outcome": np.select([risk > 1.6, risk > 0.5], [3.0, 2.0], 1.0),
            "cost": (900 + 300 * risk + 200 * age + r.normal(0, 100, rows)).clip(10).round(2),
        }
    )
    for column in ("pain", "pulse", "protein", "color [eye]"):
        frame.loc[r.random(rows) < 0.2, column] = None
    frame.loc[0, "outcome"] = None
    return frame


CASES = {
    # The flow of the class: two answers from three, a second table for the test and blanks by age.
    "two classes": {"TARGET": "outcome", "TEST": "test", "CLASSES": {1: "lived", 2: "died", 3: "died"}, "IMPUTE_BY": "age", "IGNORE": ["cost", "hospital number"]},
    "three classes": {"TARGET": "outcome", "METRIC": "log_loss", "GROUP": "pain", "ID": "hospital number", "TEST": "new", "IGNORE": ["cost"]},
    "a number": {"TARGET": "cost", "METRIC": "rmsle", "IGNORE": ["outcome"]},
}


def run_case(notebook, folder: pathlib.Path, case: str, **settings):
    """Runs all the cells. It gives the outputs and the last answer that logged a model."""
    train, test = horses(260, 1), horses(90, 2)
    train.loc[train["pain"].isna(), "pain"] = 1.0 if case == "three classes" else None
    for name, frame in {"train": train, "test": test, "new": test.drop(columns=["outcome"])}.items():
        frame.to_parquet(folder / f"{name}.parquet")
        notebook.tables[name] = str(folder / f"{name}.parquet")
    outputs, logged, saved = [], [], []
    for number, code in enumerate(cells(**CASES[case], **settings)):
        start = time.monotonic()
        found, done = notebook.run(code)
        assert done["ok"], f"cell {number}: {code[:200]}\n{[o for o in found if o['type'] == 'error']}"
        print(f"cell {number}: {time.monotonic() - start:.1f} s")
        outputs += found
        logged += done["logged"]
        saved += done["saved"]
    return outputs, logged, saved


@pytest.mark.parametrize("case", CASES)
def test_the_template_runs_complete_without_the_optional_packages(tmp_path, case):
    notebook = Notebook(tmp_path)
    try:
        outputs, logged, saved = run_case(notebook, tmp_path, case, TRIALS=1)
    finally:
        notebook.process.kill()
        notebook.process.wait()
    printed = text(outputs)
    assert "left out" not in printed
    assert "SHAP is not installed" in printed and "Selected model:" in printed
    assert sum(o["type"] == "image" for o in outputs) >= 9
    [result] = logged
    assert result["name"] != "Baseline" and result["score"] is not None
    # The columns with a relation of the data help, so the model is better than a rule without knowledge.
    base = float(re.search(r"A model without knowledge has (\d+\.\d+)", printed)[1])
    assert result["score"] < base if result["lower_is_better"] else result["score"] > base
    # The number of the hospital is different in each table. The tables of the first case leave it out.
    assert "Caution: the test has other values" not in printed
    if case == "three classes":
        predictions = pd.read_parquet(saved[0]["path"])
        assert list(predictions) == ["hospital number", "1", "2", "3"] and len(predictions) == 90
        assert np.allclose(predictions[["1", "2", "3"]].sum(axis=1), 1)
