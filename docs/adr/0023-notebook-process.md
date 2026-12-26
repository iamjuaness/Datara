# ADR-023: A small process of our own runs the notebooks

Status: Accepted (2026-12-25)

## Context

Stage 17 adds a notebook with Python and SQL cells. The variables must stay between two cells, and the user must be able to stop a cell.
The Python Worker (ADR-011) does one request at a time and keeps no state.

## Alternatives

- `ipykernel` with the Jupyter protocol.
- A complete JupyterLab server in a window of the app.
- Pyodide in the web view.
- A small process of our own, in the environment of the worker.

## Decision

Use a small process of our own: `runtimes/python/worker/notebook.py`. Each project has one process. The app and the process exchange JSON lines through `stdin` and `stdout`.

## Reasons

- `ipykernel` opens network ports on the computer. Our process opens no port.
- The environment stays small. JupyterLab adds about 90 packages, and `ipykernel` adds about 30.
- Pyodide does not have all the packages, and its memory limit is 4 GB.
- The app already prepares Python with `uv`, and it already reads JSON lines.
- The outputs have fixed types, so the app never shows HTML from the code of the user.

## Consequences

- The commands of IPython (`%` and `!`) and the interactive controls do not work.
- A SQL cell runs in the engine of Datara. Its rows go to Python through a Parquet file.
- The packages of the user go to their own folder. `sys.path` has this folder at the end, so the packages of Datara always come first.
- The code runs with the permissions of the user. The process is not a sandbox.
- A format for exchange is necessary: Datara reads and writes `.ipynb` files.
