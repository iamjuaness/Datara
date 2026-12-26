"""Tests of the notebook process, with the real process and its pipes."""

import json
import pathlib
import subprocess
import sys
import threading
import time

import pandas as pd
import pytest

SCRIPT = pathlib.Path(__file__).parents[1] / "notebook.py"


class Notebook:
    def __init__(self, folder: pathlib.Path) -> None:
        self.folder = folder / "files"
        self.packages = folder / "packages"
        self.packages.mkdir()
        self.process = subprocess.Popen(
            [sys.executable, "-I", str(SCRIPT), str(self.folder), str(self.packages)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            encoding="utf-8",
        )
        self.tables: dict[str, str] = {}

    def write(self, **request) -> None:
        self.process.stdin.write(json.dumps(request) + "\n")
        self.process.stdin.flush()

    def ask(self, **request):
        self.write(id="1", tables=self.tables, **request)
        outputs = []
        while True:
            line = json.loads(self.process.stdout.readline())
            if "done" in line:
                return outputs, line["done"]
            output = line["output"]
            # The process can divide a text. The app joins the parts, and the tests do the same.
            if outputs and output["type"] == outputs[-1]["type"] == "text" and output["stream"] == outputs[-1]["stream"]:
                outputs[-1]["text"] += output["text"]
            else:
                outputs.append(output)

    def run(self, code: str):
        return self.ask(operation="run", code=code)


@pytest.fixture
def notebook(tmp_path):
    notebook = Notebook(tmp_path)
    yield notebook
    notebook.process.kill()
    notebook.process.wait()


def text(outputs) -> str:
    return "".join(o["text"] for o in outputs if o["type"] == "text")


def test_a_cell_uses_the_variables_of_the_cells_before(notebook):
    outputs, done = notebook.run("a = 20\nprint('hola ñ')\na + 1")
    assert text(outputs) == "hola ñ\n21\n"
    assert done["ok"] and done["variables"] == [{"name": "a", "kind": "int", "detail": "20", "table": False, "columns": []}]
    assert text(notebook.run("a * 2")[0]) == "40\n"


def test_the_tables_of_the_project_are_data_frames(notebook, tmp_path):
    path = tmp_path / "ventas.parquet"
    pd.DataFrame({"ciudad": ["Cali", "Pasto", "Cali"], "total": [1.5, 2.0, None]}).to_parquet(path)
    notebook.tables = {"ventas": str(path)}
    outputs, done = notebook.run("ventas = table('ventas')\nventas")
    assert outputs == [
        {
            "type": "table",
            "columns": [{"name": "ciudad", "data_type": "String"}, {"name": "total", "data_type": "Float64"}],
            "rows": [["Cali", "1.5"], ["Pasto", "2"], ["Cali", None]],
            "total_rows": 3,
            "total_columns": 2,
        }
    ]
    assert done["variables"][0]["detail"] == "3 rows × 2 columns" and done["variables"][0]["columns"] == ["ciudad", "total"]
    # The groups are the index, and the table shows them.
    outputs, _ = notebook.run("ventas.groupby('ciudad')['total'].sum()")
    assert outputs[0]["rows"] == [["Cali", "1.5"], ["Pasto", "2"]]
    outputs, done = notebook.run("table('clientes')")
    assert not done["ok"] and "It has: ventas." in outputs[0]["message"]


def test_a_query_of_the_app_becomes_a_variable(notebook, tmp_path):
    path = tmp_path / "result.parquet"
    pd.DataFrame({"n": range(500)}).to_parquet(path)
    outputs, _ = notebook.ask(operation="load", path=str(path), variable="resultado")
    path.unlink()
    assert (outputs[0]["total_rows"], len(outputs[0]["rows"])) == (500, 200)
    assert text(notebook.run("int(resultado['n'].sum())")[0]) == "124750\n"


def test_an_error_has_its_line_and_the_process_stays(notebook):
    outputs, done = notebook.run("x = 1\nprint('antes')\ny = x / 0\n")
    assert not done["ok"]
    assert [o["type"] for o in outputs] == ["text", "error"]
    assert (outputs[1]["name"], outputs[1]["line"]) == ("ZeroDivisionError", 3)
    assert "y = x / 0" in outputs[1]["trace"] and "notebook.py" not in outputs[1]["trace"]
    assert notebook.run("def f(:\n")[0][0]["line"] == 1
    assert "Install it with Packages" in notebook.run("import paquete_que_no_existe")[0][0]["message"]
    assert "Packages" in notebook.run("!pip install x")[0][0]["message"]
    assert "cannot ask" in notebook.run("input('?')")[0][0]["message"]
    assert notebook.run("exit()")[0][0]["name"] in ("SystemExit", "NameError")
    assert text(notebook.run("x")[0]) == "1\n"


@pytest.mark.parametrize("code", ["while True:\n    pass", "import time\ntime.sleep(60)"])
def test_a_stop_keeps_the_variables(notebook, code):
    notebook.run("valor = 7")
    threading.Timer(1.0, notebook.write, kwargs={"operation": "interrupt"}).start()
    start = time.monotonic()
    outputs, done = notebook.run(code)
    assert time.monotonic() - start < 10
    assert not done["ok"] and outputs[-1]["name"] == "Stopped"
    # A stop without a cell does nothing.
    notebook.write(operation="interrupt")
    assert text(notebook.run("valor")[0]) == "7\n"


def test_print_arrives_before_the_end_of_the_cell(notebook):
    notebook.write(id="2", operation="run", code="import time\nprint('uno')\ntime.sleep(3)\nprint('dos')")
    line = json.loads(notebook.process.stdout.readline())
    start = time.monotonic()
    assert line["output"]["text"].startswith("uno")
    while "done" not in line:
        line = json.loads(notebook.process.stdout.readline())
    assert time.monotonic() - start > 2


def test_figures_are_images_and_the_code_cannot_break_the_protocol(notebook):
    outputs, done = notebook.run(
        "import matplotlib.pyplot as plt, os, subprocess, sys\n"
        "plt.plot([1, 2])\nplt.show()\nprint('entre')\n"
        "os.write(1, b'no es JSON')\n"
        "subprocess.run([sys.executable, '-c', 'print(input())'])\n"
        "plt.plot([2, 1])"
    )
    assert done["ok"]
    assert [o["type"] for o in outputs] == ["image", "text", "image"]
    assert outputs[0]["data"].startswith("iVBOR")


def test_a_data_frame_goes_to_the_project(notebook):
    code = (
        "import pandas as pd\n"
        "d = pd.DataFrame({'g': pd.Categorical(['a', 'b', 'a']), 'v': [1, 2, 3]})\n"
        "save(d.groupby('g', observed=True)['v'].sum(), 'por/grupo')\n"
    )
    _, done = notebook.run(code)
    assert [s["name"] for s in done["saved"]] == ["por grupo"]
    saved = pd.read_parquet(done["saved"][0]["path"])
    assert saved.to_dict("list") == {"g": ["a", "b"], "v": [4, 2]}
    _, done = notebook.ask(operation="save", variable="d", name="todo")
    assert pathlib.Path(done["saved"][0]["path"]) == notebook.folder / "tables" / "todo.parquet"
    outputs, done = notebook.ask(operation="save", variable="no_existe", name="x")
    assert not done["ok"] and "needs a DataFrame" in outputs[0]["message"]
    outputs, _ = notebook.run("save(pd.DataFrame({'m': [1, 'a']}), 'mezcla')")
    assert "different types" in outputs[0]["message"]


def test_a_long_output_has_a_limit_and_a_package_of_the_user_comes_last(notebook):
    outputs, done = notebook.run("print('x' * 500_000)")
    assert done["ok"] and len(text(outputs)) < 101_000
    (notebook.packages / "numpy.py").write_text("version = 'mine'")
    (notebook.packages / "mi_paquete.py").write_text("valor = 5")
    assert text(notebook.run("import numpy, mi_paquete\nhasattr(numpy, 'ndarray'), mi_paquete.valor")[0]) == "(True, 5)\n"


def test_the_process_ends_with_the_app(notebook):
    notebook.write(id="3", operation="run", code="while True:\n    pass")
    time.sleep(1.5)
    notebook.process.stdin.close()
    assert notebook.process.wait(timeout=10) == 0


def test_log_model_adds_a_result_to_the_experiments(notebook):
    outputs, done = notebook.run("log_model('Forest', metric='F1 score', score=0.8, train=float('nan'), target='y', columns=3, settings={'depth': 4})")
    assert "Experiments" in text(outputs)
    assert done["logged"] == [
        {"name": "Forest", "metric": "F1 score", "score": 0.8, "train": None, "test": None, "lower_is_better": False, "target": "y", "columns": 3, "settings": [["depth", "4"]]}
    ]
    outputs, done = notebook.run("log_model('Forest', 'F1 score', float('nan'))")
    assert not done["ok"] and done["logged"] == [] and "needs a number" in outputs[-1]["message"]


@pytest.mark.skipif(sys.platform != "win32", reason="The app and its job object are of Windows.")
def test_the_processes_of_a_cell_end_with_the_notebook(notebook):
    outputs, _ = notebook.run("import subprocess, sys\nchild = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'])\nprint(child.pid)")
    child = text(outputs).strip()
    running = lambda: child in subprocess.run(["tasklist", "/FI", f"PID eq {child}"], capture_output=True, text=True).stdout  # noqa: E731
    assert running()
    notebook.process.kill()
    end = time.monotonic() + 10
    while running() and time.monotonic() < end:
        time.sleep(0.2)
    assert not running()
