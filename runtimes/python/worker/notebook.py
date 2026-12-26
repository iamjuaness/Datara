"""The Python process of a notebook (docs/specifications/professional-evolution.md, stage 17).

The app starts one process for a project and keeps it, so a cell can use the variables of the
cells before it. The app writes one JSON request in each line of stdin. The process writes one
JSON line for each output, and one line with `done` at the end of a request.

The process stops when the app closes stdin. It opens no network port.
"""

from __future__ import annotations

import ast
import base64
import importlib
import io
import json
import keyword
import linecache
import math
import os
import pathlib
import queue
import re
import signal
import sys
import threading
import time
import traceback
import types
from typing import Any

PROTOCOL_VERSION = "1.0"
# The limits of one cell. The app saves the outputs in the project.
MAX_TEXT = 100_000
MAX_ROWS = 200
MAX_COLUMNS = 100
MAX_CELL_TEXT = 500
MAX_IMAGES = 20
MAX_IMAGE_BYTES = 8 * 1024 * 1024
MAX_VARIABLES = 300
MAX_NAME = 200
MAX_SETTINGS = 50
# The time between two parts of the text of `print`.
TEXT_SECONDS = 0.1
# The characters that a file name cannot have.
UNSAFE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


class UserError(Exception):
    """An error with a message for the user. It shows no trace."""


class Text(io.TextIOBase):
    """`sys.stdout` and `sys.stderr`. It joins small parts, because `print` writes many of them."""

    def __init__(self, kernel: Kernel, stream: str) -> None:
        self.kernel = kernel
        self.stream = stream
        self.parts: list[str] = []
        self.sent = 0.0

    def writable(self) -> bool:
        return True

    def write(self, text: str) -> int:
        self.parts.append(str(text))
        if time.monotonic() - self.sent > TEXT_SECONDS:
            self.flush()
        return len(text)

    def flush(self) -> None:
        text = "".join(self.parts)
        self.parts.clear()
        if text:
            self.sent = time.monotonic()
            self.kernel.text(self.stream, text)


class Kernel:
    def __init__(self, out, folder: pathlib.Path) -> None:
        self.out = out
        self.lock = threading.Lock()
        self.folder = folder
        self.request = ""
        self.running = False
        self.count = 0
        self.tables: dict[str, str] = {}
        self.saved: list[dict[str, str]] = []
        self.logged: list[dict[str, Any]] = []
        self.characters = 0
        self.images = 0
        self.streams = [Text(self, "stdout"), Text(self, "stderr")]
        # The code of the user has its own `__main__`, so a class of a cell can go to a file.
        self.main = types.ModuleType("__main__")
        self.functions = {"table": self.table, "save": self.save, "display": self.display, "log_model": self.log_model}
        self.main.__dict__.update(self.functions)

    # Output

    def send(self, message: dict[str, Any]) -> None:
        line = json.dumps({"id": self.request, **message}, allow_nan=False) + "\n"
        with self.lock:
            self.out.write(line)
            self.out.flush()

    def output(self, kind: str, **fields: Any) -> None:
        self.send({"output": {"type": kind, **fields}})

    def text(self, stream: str, text: str) -> None:
        if self.characters >= MAX_TEXT:
            return
        text = text[: MAX_TEXT - self.characters]
        self.characters += len(text)
        # Half of a pair of UTF-16 is not a correct text.
        text = text.encode("utf-8", "replace").decode("utf-8")
        self.output("text", stream=stream, text=text)
        if self.characters >= MAX_TEXT:
            self.output("text", stream="stderr", text=f"\nThe cell wrote more than {MAX_TEXT} characters. Datara left out the rest.\n")

    def flush(self) -> None:
        for stream in self.streams:
            stream.flush()

    def display(self, *values: Any) -> None:
        """Shows values in the output of the cell. A DataFrame shows as a table."""
        self.flush()
        for value in values:
            self.show(value)

    def show(self, value: Any) -> None:
        if value is None or is_plot(value):
            return
        frame = as_frame(value)
        if frame is not None:
            self.output("table", **page(frame))
            return
        self.text("stdout", f"{value!r}\n")

    def show_figures(self) -> None:
        """Sends the open figures of matplotlib and closes them."""
        plt = sys.modules.get("matplotlib.pyplot")
        if plt is None:
            return
        self.flush()
        for number in plt.get_fignums():
            if self.images == MAX_IMAGES:
                self.text("stderr", f"The cell made more than {MAX_IMAGES} figures. Datara left out the rest.\n")
                break
            self.images += 1
            data = io.BytesIO()
            plt.figure(number).savefig(data, format="png", dpi=110, bbox_inches="tight")
            if data.tell() > MAX_IMAGE_BYTES:
                self.text("stderr", "The figure is too large. Make it smaller with `figsize`.\n")
                continue
            self.output("image", data=base64.b64encode(data.getvalue()).decode("ascii"))
        plt.close("all")

    # The functions of the user

    def table(self, name: str):
        """Reads the current version of a table of the project as a DataFrame."""
        path = self.tables.get(name)
        if path is None:
            names = ", ".join(sorted(self.tables)) or "no tables"
            raise UserError(f"The project has no table {name!r}. It has: {names}.")
        return read(path)

    def save(self, data: Any, name: str) -> None:
        """Saves a DataFrame as a table of the project, for the report and the other views."""
        frame = as_frame(data)
        if frame is None:
            raise UserError(f"`save` needs a DataFrame. The value is a {type(data).__name__}.")
        name = UNSAFE.sub(" ", str(name)).strip(" .")[:100]
        if not name:
            raise UserError("Give the table a name, for example save(result, 'result').")
        if not len(frame.columns):
            raise UserError("The DataFrame has no columns.")
        path = self.folder / "tables" / f"{name}.parquet"
        path.parent.mkdir(parents=True, exist_ok=True)
        partial = path.with_suffix(".partial")
        try:
            plain(frame).to_parquet(partial, index=False)
        except (TypeError, ValueError) as error:
            partial.unlink(missing_ok=True)
            raise UserError(f"A column has values of different types: {error}") from None
        try:
            os.replace(partial, path)
        except PermissionError:
            raise UserError(f"Datara reads the table {name!r} now. Run the cell again.") from None
        self.saved = [s for s in self.saved if s["name"] != name] + [{"name": name, "path": str(path)}]

    def log_model(
        self,
        name: str,
        metric: str,
        score: float,
        train: float | None = None,
        test: float | None = None,
        lower_is_better: bool = False,
        target: str = "",
        columns: int | None = None,
        settings: dict[str, Any] | None = None,
    ) -> None:
        """Adds the result of a model to the experiments of the project."""

        def number(value: Any) -> float | None:
            value = None if value is None else float(value)
            return value if value is not None and math.isfinite(value) else None

        if number(score) is None:
            raise UserError("`log_model` needs a number in `score`.")
        text = [[str(key)[:MAX_NAME], str(value)[:MAX_NAME]] for key, value in list((settings or {}).items())[:MAX_SETTINGS]]
        result = {"name": str(name)[:MAX_NAME], "metric": str(metric)[:MAX_NAME], "score": number(score), "train": number(train), "test": number(test)}
        self.logged.append({**result, "lower_is_better": bool(lower_is_better), "target": str(target)[:MAX_NAME], "columns": columns and int(columns), "settings": text})
        self.text("stdout", f"The result of {name} is in Machine learning > Experiments.\n")

    # Requests

    def run(self, code: str) -> bool:
        self.count += 1
        name = f"<cell {self.count}>"
        # The trace of an error reads the lines of the cell from here.
        linecache.cache[name] = (len(code), None, code.splitlines(keepends=True), name)
        # The user can install a package while the process runs.
        importlib.invalidate_caches()
        try:
            self.running = True
            tree = ast.parse(code, name)
            last = tree.body.pop() if tree.body and isinstance(tree.body[-1], ast.Expr) else None
            exec(compile(tree, name, "exec"), self.main.__dict__)
            if last is not None:
                self.display(eval(compile(ast.Expression(last.value), name, "eval"), self.main.__dict__))
            self.show_figures()
            return True
        except BaseException as error:  # noqa: BLE001 - the code of the user can raise all of them
            self.running = False
            self.flush()
            self.error(error, name, code)
            return False
        finally:
            self.running = False
            self.flush()

    def error(self, error: BaseException, name: str, code: str) -> None:
        if isinstance(error, KeyboardInterrupt):
            self.output("error", name="Stopped", message="You stopped the cell. The variables are still there.", line=None, trace="")
            return
        if isinstance(error, SystemExit):
            self.output("error", name="SystemExit", message="The cell ended before its last line.", line=None, trace="")
            return
        frames = traceback.extract_tb(error.__traceback__)
        lines = [frame.lineno for frame in frames if frame.filename == name]
        line = error.lineno if isinstance(error, SyntaxError) and error.filename == name else lines[-1] if lines else None
        message = str(error)
        if isinstance(error, ModuleNotFoundError):
            message += ". Install it with Packages."
        elif isinstance(error, MemoryError):
            message = "The computer has no more memory for the cell. Read fewer rows."
        elif re.search(r"^\s*[%!]", code, re.MULTILINE) and isinstance(error, SyntaxError):
            message = "Datara does not run the commands of IPython, which start with % or !. Use Packages to install a package."
        trace = "" if isinstance(error, (UserError, SyntaxError)) else self.trace(error)
        kind = "Error" if isinstance(error, UserError) else type(error).__name__
        self.output("error", name=kind, message=message[:MAX_CELL_TEXT * 4], line=line, trace=trace[-MAX_CELL_TEXT * 20 :])

    def trace(self, error: BaseException) -> str:
        """The trace of an error, from the cell of the user. The code of this file is not in it."""
        part = error.__traceback__
        while part and not part.tb_frame.f_code.co_filename.startswith("<cell "):
            part = part.tb_next
        return "".join(traceback.format_exception(type(error), error, part))

    def variables(self) -> list[dict[str, Any]]:
        found = []
        for name, value in list(self.main.__dict__.items()):
            if name.startswith("_") or value is self.functions.get(name) or isinstance(value, (types.ModuleType, types.FunctionType, types.BuiltinFunctionType, type)):
                continue
            found.append({"name": name, **describe(value)})
        return sorted(found, key=lambda v: (not v["table"], v["name"].lower()))[:MAX_VARIABLES]

    def handle(self, request: dict[str, Any]) -> None:
        self.request = str(request.get("id", ""))
        self.tables = request.get("tables") or self.tables
        self.saved = []
        self.logged = []
        self.characters = self.images = 0
        start = time.monotonic()
        operation = request.get("operation")
        ok = True
        try:
            if operation == "run":
                ok = self.run(str(request["code"]))
            elif operation == "load":
                # The app ran a query. Its rows become a variable, and the output shows them.
                if not request["variable"].isidentifier() or keyword.iskeyword(request["variable"]):
                    raise UserError(f"{request['variable']!r} is not a correct name for a variable. Use letters, digits and _.")
                frame = read(request["path"])
                self.main.__dict__[request["variable"]] = frame
                self.output("table", **page(frame))
            elif operation == "save":
                self.save(self.main.__dict__.get(request["variable"]), request["name"])
        except Exception as error:  # noqa: BLE001 - the process must stay for the next request
            ok = False
            self.error(error, "", "")
        milliseconds = round((time.monotonic() - start) * 1000)
        self.send({"done": {"ok": ok, "milliseconds": milliseconds, "variables": self.variables(), "saved": self.saved, "logged": self.logged}})

    def interrupt(self, *_: Any) -> None:
        # Python calls this function between two operations of the cell. The end of a cell has no interrupt.
        if self.running:
            raise KeyboardInterrupt


def is_plot(value: Any) -> bool:
    """`True` for the objects that a plot function returns. The figure shows them."""
    if type(value).__name__ == "ndarray":
        value = list(value.flat[:1]) if value.dtype == object else None
    if isinstance(value, (list, tuple)):
        return any(is_plot(part) for part in value[:3])
    return (type(value).__module__ or "").startswith(("matplotlib", "seaborn"))


def read(path: str):
    import pyarrow.parquet as pq

    # Without a memory map, the app can delete a version while the process has its rows.
    return pq.read_table(path, memory_map=False).to_pandas(date_as_object=False)


def as_frame(value: Any):
    """Gives a pandas DataFrame for a table of pandas, Polars or Arrow. `None` for other values."""
    pandas = sys.modules.get("pandas")
    if pandas is None:
        return None
    if isinstance(value, pandas.DataFrame):
        return value
    if isinstance(value, pandas.Series):
        return value.to_frame(value.name if value.name is not None else "value")
    if (type(value).__module__ or "").startswith(("polars", "pyarrow")) and hasattr(value, "to_pandas"):
        return as_frame(value.to_pandas())
    return None


def unique(names: list[Any]) -> list[str]:
    """Texts for the names of the columns, without equal names."""
    result: list[str] = []
    for name in names:
        text = " ".join(str(part) for part in name if part != "") if isinstance(name, tuple) else str(name)
        text, number = text or "column", 2
        base = text
        while text in result:
            text, number = f"{base} ({number})", number + 1
        result.append(text)
    return result


def with_index(frame):
    """Puts the index in columns, for example the groups of `groupby`. The usual index has no data."""
    pandas = sys.modules["pandas"]
    usual = isinstance(frame.index, pandas.RangeIndex) or (frame.index.nlevels == 1 and frame.index.name is None and frame.index.dtype.kind in "iu")
    names = [] if usual else [n if n is not None else "index" for n in frame.index.names]
    levels = [frame.index.get_level_values(i) for i in range(len(names))]
    columns = [frame.iloc[:, i] for i in range(frame.shape[1])]
    return unique([*names, *frame.columns]), [*levels, *columns]


def plain(frame):
    """A DataFrame with types that Datara can read."""
    pandas = sys.modules["pandas"]
    names, columns = with_index(frame)
    result = {}
    for name, column in zip(names, columns, strict=True):
        values = pandas.Series(column).reset_index(drop=True)
        if isinstance(values.dtype, pandas.CategoricalDtype):
            values = values.astype(values.cat.categories.dtype)
        elif isinstance(values.dtype, (pandas.PeriodDtype, pandas.IntervalDtype)):
            values = values.astype(str)
        result[name] = values
    return pandas.DataFrame(result)


def kind_of(dtype: Any) -> str:
    """The name of a type in the tables of Datara."""
    return {"b": "Boolean", "i": "Int64", "u": "Int64", "f": "Float64", "M": "Datetime"}.get(getattr(dtype, "kind", "O"), "String")


def cell(value: Any) -> str | None:
    """The text of a value. `None` is a blank."""
    if isinstance(value, float):
        return None if math.isnan(value) else f"{value:.10g}"
    if value is None or type(value).__name__ in ("NaTType", "NAType"):
        return None
    if isinstance(value, bool) or type(value).__name__ in ("bool", "bool_"):
        return "true" if value else "false"
    return str(value).removesuffix(" 00:00:00")[:MAX_CELL_TEXT]


def page(frame) -> dict[str, Any]:
    names, columns = with_index(frame.iloc[:MAX_ROWS, :MAX_COLUMNS])
    rows = zip(*([cell(v) for v in column] for column in columns), strict=True)
    return {
        "columns": [{"name": n, "data_type": kind_of(c.dtype)} for n, c in zip(names, columns, strict=True)],
        "rows": [list(row) for row in rows],
        "total_rows": len(frame),
        "total_columns": frame.shape[1],
    }


def describe(value: Any) -> dict[str, Any]:
    """The type and the size of a variable. It never calls the code of the user."""
    kind = type(value).__name__
    if kind in ("DataFrame", "Series") and hasattr(value, "shape"):
        names = list(value.columns) if kind == "DataFrame" else []
        detail = f"{value.shape[0]:,} rows" + (f" × {len(names):,} columns" if names else "")
        return {"kind": kind, "detail": detail, "table": True, "columns": unique(names[:MAX_COLUMNS])}
    detail = ""
    if type(value) in (int, float, bool, str, complex, type(None)):
        detail = repr(value if not isinstance(value, str) else value[:80])[:80]
    elif type(value) in (list, tuple, dict, set, frozenset):
        detail = f"{len(value):,} items"
    elif kind == "ndarray":
        detail = " × ".join(f"{size:,}" for size in value.shape)
    return {"kind": kind, "detail": detail, "table": False, "columns": []}


def no_input(*_: Any) -> str:
    raise UserError("A cell cannot ask for a text. Write the value in the code.")


def end_children_with_me() -> None:
    """Windows ends the processes that a cell started when this process ends. Without this, the
    processes of scikit-learn stay for five minutes after a restart."""
    if sys.platform != "win32":
        return
    import ctypes
    from ctypes import wintypes

    kernel32 = ctypes.WinDLL("kernel32")
    kernel32.CreateJobObjectW.restype = kernel32.GetCurrentProcess.restype = wintypes.HANDLE
    kernel32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    kernel32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    job = kernel32.CreateJobObjectW(None, None)
    # JOBOBJECT_EXTENDED_LIMIT_INFORMATION has 144 bytes, and LimitFlags is at the byte 16.
    limits = ctypes.create_string_buffer(144)
    limits[16:20] = (0x2000).to_bytes(4, "little")  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    # The handle stays open until the end of this process.
    if kernel32.SetInformationJobObject(job, 9, limits, len(limits)):
        kernel32.AssignProcessToJobObject(job, kernel32.GetCurrentProcess())


def main() -> None:
    import builtins

    end_children_with_me()
    folder, packages = (pathlib.Path(argument) for argument in sys.argv[1:3])
    # Take the pipes of the app. The code of the user and its processes get empty ones.
    requests = os.fdopen(os.dup(0), "rb")
    out = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n")
    empty = os.open(os.devnull, os.O_RDWR)
    # Do this before a thread reads the pipe. Windows waits for the read before it changes stdin.
    os.dup2(empty, 0)
    os.dup2(empty, 1)
    kernel = Kernel(out, folder)

    module = types.ModuleType("datara")
    module.__dict__.update(table=kernel.table, save=kernel.save, display=kernel.display, log_model=kernel.log_model, show_figures=kernel.show_figures)
    sys.modules["datara"] = module
    # The packages of the user come last, so they never replace a package of Datara.
    sys.path += [str(pathlib.Path(__file__).parent), str(folder), str(packages)]
    os.environ["MPLBACKEND"] = "module://notebook_figures"
    folder.mkdir(parents=True, exist_ok=True)
    packages.mkdir(parents=True, exist_ok=True)
    os.chdir(folder)
    signal.signal(signal.SIGINT, kernel.interrupt)

    waiting: queue.Queue[dict[str, Any]] = queue.Queue()

    def listen() -> None:
        for line in requests:
            request = json.loads(line)
            if request.get("operation") == "interrupt":
                # A signal also wakes `time.sleep`. `_thread.interrupt_main` does not. Out of Windows,
                # only the thread that gets the signal wakes.
                if hasattr(signal, "pthread_kill"):
                    signal.pthread_kill(threading.main_thread().ident, signal.SIGINT)
                else:
                    signal.raise_signal(signal.SIGINT)
            else:
                waiting.put(request)
        # The app closed. A cell that never ends must not stay in the computer.
        os._exit(0)

    threading.Thread(target=listen, daemon=True).start()
    # The import takes a second. Do it before the first cell, so its time is only its own.
    import pandas  # noqa: F401

    # The log of the app gets the errors of the start, and nothing of the user.
    os.dup2(empty, 2)
    sys.stdout, sys.stderr = kernel.streams
    sys.stdin = io.StringIO()
    builtins.input = no_input
    sys.modules["__main__"] = kernel.main
    while True:
        kernel.handle(waiting.get())


if __name__ == "__main__":
    main()
