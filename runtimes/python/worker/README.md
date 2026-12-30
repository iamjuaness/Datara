# Datara Python Worker

The worker runs the statistics tests and the models of Datara (spec 7, 11.14, 11.15 and 11.22, and stage 31).
It also reads PostgreSQL, MySQL, SQL Server and Oracle (`docs/specifications/professional-evolution.md`, stage 14).

## Protocol

1. The app starts `python -I worker.py`.
2. The app writes one NDJSON request to stdin, in UTF-8.
3. The worker writes one NDJSON response to stdout. Logs go to stderr.
4. The process waits for the next request, because the import of the packages takes some seconds.

The process stops after 10 minutes without a request, or when the app closes stdin.
A process works on one request at a time. The app starts a second process for a request at the same time.

The request has `protocol_version`, `request_id`, `operation`, `input.dataset_path` and `parameters`.
The response has `status` `completed` with a `result`, or `failed` with an `error`.

## Statistics

`research.py` has one function for each question. `worker.py` reads the columns and calls it.
Each answer has `metrics`, `table`, `conclusion` and `study`. The function `answer` makes this shape.

- A question selects its method from the data and gives the reason. A parameter can change the method.
- `tests/test_research.py` compares the numbers with SciPy and statsmodels.
- `methods.py` has the methods of stage 32: factors, counts, causes and customers. `tests/test_methods.py` has its tests.
- `forecasts.py` has the forecast and the other questions about a series. `tests/test_forecasts.py` has its tests.

### Forecast

`MODELS` has the models, from the simplest one. Each model is a function. It gets the past, and gives the next values and their standard errors.

1. `read_series` joins the rows of each period, and gives one series for each group.
2. `compare_models` predicts from a maximum of 5 cut-offs. Each cut-off predicts other periods. No step of a test reads a period after its cut-off: not the gap line, not the choice of the blend, not the interval width.
3. `Round.recommended` is the simplest model with an error of a maximum of 5% more than the best one.
4. `width_of` makes the interval wider if the real errors were larger than the errors that the model expects.

The time limit is 120 seconds for all the series. To add a model, add a function to `MODELS`, a value to `ForecastModel` in Rust, and a text to `FORECAST_MODELS` in the frontend.
- `common.py` has the text and number functions of all the files.

## Models

`models.py` has the operations `models.train`, `models.predict`, `models.predict_one` and `models.check`.
A model is a `.joblib` file with the pipeline and with the data that a check and an explanation need.

| File | Contents |
| --- | --- |
| `algorithms.json` | The algorithms with their tasks, row limits and settings. The app reads the same file. |
| `catalog.py` | Reads the settings and the preparation of a request and checks them |
| `estimators.py` | The classes that a model file names. Do not rename them. |
| `groups.py` | The segments and the unusual rows |
| `insights.py` | The charts and the conclusions of a model |

- To add an algorithm, write it in `algorithms.json`, in `simple_model` and in `search_space`. Then add it to `Algorithm` in `crates/domain/src/model.rs`.
- Add each new file to `resources` in `apps/desktop/src-tauri/tauri.conf.json`. A test checks the list.
- A slow algorithm has `max_rows` in `algorithms.json`. With more rows, it learns from a sample.
- The learning curve trains the model three more times, with a maximum of 10,000 rows. A training of more than 60 seconds has no learning curve.
- The search of settings stops after 30 tries or 60 seconds for each algorithm.
- An explanation has the Shapley values, from 80 runs that start at 40 training rows. The parts add up to the prediction.
- A check uses the population stability index without its usual noise. A change must be larger than the chance (99.9%). The limits are 0.1 and 0.25.
- `tests/test_models.py` and `tests/test_lab.py` compare the numbers with scikit-learn.

## Databases

`databases.py` has three operations: `databases.test`, `databases.tables` and `databases.read`.
The request has the connection with its password. The password comes only through stdin.
`databases.read` writes a Parquet file at `output_path`. With `sync`, it reads only the new rows and joins them with the file in `input.dataset_path`.

## Notebook

`notebook.py` is another process (ADR-023). The app starts one for each project: `python -I notebook.py <folder> <packages>`.
It keeps the variables between two requests. Each line has the `id` of its request.

- The requests have the `operation` `run`, `load`, `save` or `interrupt`. `tables` has the Parquet file of each table.
- The process writes one line for each `output`. The last line of a request has `done`.
- `notebook_figures.py` is the backend of matplotlib. It makes an image from each figure.

## Environment

The app runs `uv sync --frozen` with `UV_PROJECT_ENVIRONMENT` in the app data folder.
The worker folder in the install folder does not change.

## Tests

Run the tests from this folder:

```sh
uv run --frozen pytest
```

The tests of the real servers run only with the variable `DATARA_TEST_DATABASES`. It is a JSON list of connections. See `.github/workflows/ci.yml` for an example. The tests make and delete the table `datara_test`.
