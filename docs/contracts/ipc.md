# IPC contract

The frontend calls the Rust backend with Tauri commands.
Use `invokeCommand` in `apps/desktop/src/lib/ipc.ts` for every call. It validates the response with a Zod schema.

## Rules

- Do not send complete datasets through IPC. Send metadata, configuration and paged previews only.
- Each command returns a value or an `IpcError`.
- Keep the Rust types and the Zod schemas in sync.

## Commands

| Command | Parameters | Response |
| --- | --- | --- |
| `app_get_info` | None | `{ "name", "version", "tauri_version" }` |
| `project_create` | `{ "input": ProjectInput }` | `Project` |
| `project_list` | None | `Project[]`, newest first |
| `project_get` | `{ "projectId" }` | `Project` |
| `project_update` | `{ "projectId", "input": ProjectInput }` | `Project` |
| `project_delete` | `{ "projectId" }` | `null` |
| `import_list_sheets` | `{ "path" }` | `string[]`, sheet names of an XLSX or XLS file, or tables and views of a SQLite database |
| `import_zip_files` | `{ "path" }` | `{ "name", "size" }[]`: the files of a ZIP file that Datara can import. A damaged file, a file with a password or a file without data gives `IMPORT_FAILED`. |
| `import_sample` | `{ "projectId" }` | `string`: the path of the sample file `shop_orders.csv` in the folder `files` of the project. The app has the file, so the command needs no internet. |
| `import_unzip` | `{ "projectId", "path", "names": string[] }` | `string[]`: the paths of the extracted files, in the same order. The project keeps them in its folder `files`. |
| `import_layout` | `{ "path", "options": ImportOptions }` | `Layout`: the first 100 rows of a sheet or of a text file as they are, and the tables that Datara found. Other formats give `VALIDATION_FAILED`. |
| `import_preview` | `{ "path", "options": ImportOptions }` | `Preview`, first 100 data rows |
| `import_dataset` | `{ "projectId", "path", "options": ImportOptions }` | `Job`. The command checks the request, then the import runs in the job. The job `result_ref` is the dataset ID. |
| `connection_list` | None | `Connection[]` in name order. The connections belong to the user, not to a project. |
| `connection_save` | `{ "connectionId": string \| null, "name", "server": Server, "password": string \| null }` | `Connection`. Connects first, and saves only a connection that works. A `null` password keeps the saved one, but only for the same host, port and user. An error of the server gives `VALIDATION_FAILED` with its text. |
| `connection_delete` | `{ "connectionId" }` | `null`. Deletes the connection and its password. The datasets stay. |
| `connection_tables` | `{ "connectionId" }` | `{ "schema", "name", "query" }[]`: the tables and views, each with the query that reads it |
| `connection_preview` | `{ "projectId", "connectionId", "query" }` | `Preview`, first 100 rows of the query |
| `connection_import` | `{ "projectId", "connectionId", "name", "query", "incremental": Incremental \| null }` | `Job` with the operation `dataset.import`. The job `result_ref` is the dataset ID. A cancel stops the read. |
| `dataset_list` | `{ "projectId" }` | `Dataset[]`, newest first |
| `dataset_get` | `{ "datasetId" }` | `DatasetDetail` |
| `dataset_preview` | `{ "datasetId", "page": PageRequest }` | `Page`: `columns`, `rows` and `total_rows`. A `null` cell is a null value. |
| `dataset_delete` | `{ "datasetId" }` | `null`. Deletes the records and the Parquet files of all versions. The original file stays. |
| `dataset_versions` | `{ "datasetId" }` | `Version[]`, newest first. The first version is the current version. |
| `dataset_apply_recipe` | `{ "datasetId", "baseVersionId": string \| null, "steps": Step[] }` | `Job` with the operation `dataset.transform`. The job applies the steps to the version `baseVersionId`, or to the current version, and saves the result as the new current version. The job result is the version ID. An empty recipe without `baseVersionId` gives `VALIDATION_FAILED` at once. An empty recipe with `baseVersionId` goes back to that version. A step that does not match the schema fails the job with `VALIDATION_FAILED`. A failed or cancelled job leaves no new version. |
| `dataset_derive` | `{ "datasetId", "name", "steps": Step[] }` | `Job` with the operation `dataset.derive`. The job applies the steps to the current version and saves the result as a new dataset with the source type `derived`. The job result is the dataset ID. If the project has the name, the new dataset gets a number, for example `Sales (2)`. |
| `dataset_rename` | `{ "datasetId", "name" }` | `null`. The name has 1 to 100 characters, without brackets and quotes. A name that another dataset of the project has gives `VALIDATION_FAILED`. |
| `dataset_refresh` | `{ "datasetId", "complete"?: boolean }` | `Job` with the operation `dataset.refresh`. The job reads the source again with the import options. It then applies the recipe steps from the source to the current version, and saves the result as the new current version. The steps read the current versions of the other datasets. A derived dataset applies its steps to the current version of its input dataset. A database source reads its query again. If it is incremental, the job reads only the new rows, and `complete` reads all of them. After the dataset, the job calculates each dataset that reads it. These datasets use the source rows that Datara has. If the data and the steps are equal, the job adds no version. A quality rule with `blocks` that fails on the result also fails the job. The job result is the current version ID. A source of an older version of Datara has no saved options, so the command gives `VALIDATION_FAILED` at once. A file that is not there, or a step that does not fit the new data, fails the job with `VALIDATION_FAILED` and adds no version. |
| `flow_get` | `{ "projectId" }` | `Flow` |
| `flow_refresh` | `{ "projectId" }` | `Job` with the operation `project.refresh`. The job refreshes all the datasets, each one after the datasets that it reads. A project has one refresh at a time, and the next one waits. A dataset that fails does not stop the others, but the datasets that read it are skipped. If one dataset fails, the job fails at the end, and its message tells the first reason. A server that does not answer gets three attempts, after 5 and 20 seconds. |
| `flow_save_schedule` | `{ "projectId", "schedule": Schedule \| null }` | `null`. Replaces the schedule, and `null` removes it. A period of less than 15 minutes, or a schedule without days, gives `VALIDATION_FAILED`. |
| `dataset_export` | `{ "datasetId", "versionId": string \| null, "format": "csv" \| "parquet" \| "xlsx" \| "dta" \| "json" \| "jsonl" \| "feather" \| "sqlite", "path" }` | `Job` with the operation `dataset.export`. The job writes the version to `path`. A `null` `versionId` exports the current version. `path` must be a full path with the extension of the format, or the command gives `VALIDATION_FAILED` at once. An existing file at `path` is replaced only when the export succeeds. XLSX holds a maximum of 1 048 575 rows and 16 384 columns; a bigger version fails the job with `VALIDATION_FAILED`. Numbers and booleans keep their cell type in XLSX; a date before March 1900 is text. Parquet is a copy of the stored file. The job has no result reference. |
| `project_handoff` | `{ "projectId", "request": HandoffRequest, "start": boolean }` | `{ "job": Job \| null, "path": string \| null, "untranslated": [{ "tool", "item", "reason" }], "notes": string[] }`. `HandoffRequest` is `{ "tool": "power_bi" \| "tableau" \| "excel" \| "code" \| "quarto" \| "sqlite" \| "files", "format", "name", "path", "tables", "relationships", "measures", "texts", "document" }`. With `start: false`, the command writes nothing, and `path` can be `null`. With `start: true`, a job with the operation `project.handoff` writes the export. `excel` and `sqlite` need a full file path with the extension. The other tools need a folder, and Datara makes a new folder in it. A failed or cancelled job leaves no new file. The job has no result reference. |
| `dataset_rules` | `{ "datasetId" }` | `QualityRule[]` in the order of the user |
| `dataset_catalog` | `{ "datasetId" }` | `{ "catalog": Catalog, "personal": [{ "column", "kind" }] }`. `Catalog` is `{ "description", "columns": [{ "name", "description", "personal": boolean or null }] }`. `personal` has the columns with personal data. `kind` is `email`, `phone`, `document`, `card`, `ip`, `name`, `address`, `birth_date` or `other`. Datara reads the names of the columns and the frequent values of the profile. The value of the user in `catalog` comes first. |
| `dataset_save_catalog` | `{ "datasetId", "catalog": Catalog }` | `null`. Replaces the dictionary. A description with more than 2 000 characters gives `VALIDATION_FAILED`. |
| `dataset_save_rules` | `{ "datasetId", "rules": QualityRule[] }` | `null`. Replaces the rules. A rule without its values gives `VALIDATION_FAILED`. |
| `dataset_check_rules` | `{ "datasetId" }` | `RuleResult[]` for the current version, in the order of the rules. A rule that does not fit the data is a result that fails, not an error. |
| `dataset_profile` | `{ "datasetId", "versionId": string \| null }` | `Profile` with its quality issues, or `null` if no job made the profile of this version. A `null` `versionId` reads the current version. |
| `dataset_profile_run` | `{ "datasetId", "versionId": string \| null }` | `Job` with the operation `dataset.profile`. The job computes the profile of the version and saves it. It replaces an older profile of the same version. The job result is the version ID. A failed or cancelled job saves no profile. |
| `job_get` | `{ "jobId" }` | `Job` |
| `job_list` | `{ "projectId" }` | `Job[]`, the newest 50, newest first |
| `job_cancel` | `{ "jobId" }` | `null`. A pending job stops at once. A running job stops at its next step and removes its partial results. `VALIDATION_FAILED` for a finished job. |
| `chart_list` | `{ "projectId" }` | `Chart[]`, the charts of older versions, the chart changed last first. The first report of a project uses them. |
| `document_get` | `{ "projectId", "kind": "report" \| "model" \| "notebook" \| "notebook_outputs" \\| "experiments" \| "lab" }` | The JSON document of the project, or `null` if the project has none. The frontend owns the format (`doc.ts` in `features/report`, `features/model` and `features/notebook`, and `logged.ts` in `features/models`). The kind `lab` has the journal, the steps that are not applied and the version of each draft, the dismissed suggestions and the research (`features/lab/doc.ts`). |
| `document_save` | `{ "projectId", "kind", "body": object }` | `null`. Replaces the document. A body that is not a JSON object, or that is larger than 20 MB, gives `VALIDATION_FAILED`. |
| `chart_export_png` | `{ "path", "bytes": number[] }` | `null`. Writes the PNG image of a chart. `path` must be a full path that ends with `.png`, and `bytes` must start with the PNG signature, or the command gives `VALIDATION_FAILED`. An existing file is replaced only when the write succeeds. |
| `report_save` | `{ "path", "html" }` | `null`. Writes the report as one HTML file, in the folder that the user selected. `path` must be a full path that ends with `.html`. `html` must start with `<!DOCTYPE html>` and have a maximum of 50 MB, or the command gives `VALIDATION_FAILED`. |
| `report_save_pptx` | `{ "path", "bytes": number[] }` | `null`. Writes the report as a PowerPoint presentation. `path` must be a full path that ends with `.pptx`. `bytes` must be a ZIP file with a maximum of 50 MB, or the command gives `VALIDATION_FAILED`. |
| `dashboard_list` | `{ "projectId" }` | `Dashboard[]`, the dashboards of older versions, the dashboard changed last first |
| `statistics_status` | none | `{ "available", "version", "message" }`. `available` is false when `uv` is not installed. `message` tells the user what to do. |
| `statistics_run` | `{ "datasetId", "versionId": string \| null, "steps": Step[], "test": StatTest, "expectation"?: string \| null }` | `Job` with the operation `statistics.test`. The job runs the test in the Python Worker. `expectation` is the idea of the user before the test, with a maximum of 1 000 characters. The result keeps it. On success, `result_ref` is the id of the saved analysis. Data that do not fit the test fail the job with `VALIDATION_FAILED`. Without `uv`, the job fails with `WORKER_UNAVAILABLE`. |
| `analysis_list` | `{ "datasetId" }` | `Analysis[]`, newest first |
| `analysis_delete` | `{ "analysisId" }` | `null` |
| `model_train` | `{ "datasetId", "versionId": string \| null, "steps": Step[], "name", "spec": ModelSpec }` | `Job` with the operation `model.train`. On success, `result_ref` is the id of the saved model. |
| `model_list` | `{ "projectId" }` | `Model[]`, newest first |
| `model_delete` | `{ "modelId" }` | `null`. Also deletes the model file. |
| `ai_status` | none | `[{ "id": "openrouter" \| "ollama" \| "anthropic", "needs_key", "has_key" }]`. It never returns a key. |
| `ai_models` | `{ "provider" }` | `[{ "id", "name", "free" }]`. The first model is the default. OpenRouter and Ollama give their own list. No connection gives `AI_PROVIDER_ERROR`. |
| `ai_set_key` | `{ "provider", "key" }` | `null`. Stores the API key of the provider in the credential store of the operating system. A key with spaces gives `VALIDATION_FAILED`. |
| `ai_delete_key` | `{ "provider" }` | `null` |
| `ai_ask` | `{ "datasetId", "versionId": string \| null, "steps": Step[], "provider", "model", "question" }` | `{ "answer", "sql": string \| null }`. Sends the columns after the recipe, the row count and, without a recipe, the profile statistics. It never sends the rows. A provider that needs a key and has none gives `VALIDATION_FAILED`. A provider error gives `AI_PROVIDER_ERROR`. |
| `ai_plan` | `{ "datasetIds": string[], "notes", "provider", "model", "goal" }` | `AiPlan`. Sends the goal, the notes and, for each table, the columns, the profile statistics and the issues. A maximum of 20 tables and 60 000 characters of notes. It never sends the rows. The frequent values are only values that occur two or more times. The errors are the same as for `ai_ask`. |
| `ai_research` | `{ "datasetId", "notes", "provider", "model", "goal" }` | `AiResearch`: the `ideas`. Each idea has `hypothesis`, `reason`, `method`, `columns` and `code`. Sends the summary of the current version, never the rows. Datara runs no idea before the user selects it. |
| `ai_conclude` | `{ "projectId", "provider", "model", "goal", "results" }` | `AiConclusions`. Sends the goal and `results`: the groups and the values of the charts as text, with a maximum of 60 000 characters. Empty results give `VALIDATION_FAILED`. |
| `plugin_list` | none | `Plugin[]`, in id order |
| `plugin_install` | `{ "path" }` | `Plugin`. Checks the WebAssembly file and copies it. A plugin with the same id is replaced. A file that is not a plugin, or that has imports, gives `INVALID_FILE_FORMAT`. A manifest that is not valid, or a file type that is in use, gives `VALIDATION_FAILED`. |
| `plugin_remove` | `{ "pluginId" }` | `null`. The datasets stay. |
| `model_predict` | `{ "modelId", "datasetId", "versionId": string \| null, "steps": Step[], "options": { "threshold": number \| null, "outOfFold": boolean } }` | `Job` with the operation `model.predict`. The job adds the columns of the model and saves the result as the new current version: `prediction` (and `prediction_confidence` for a class, and `prediction_chance` for a target with two classes), `risk`, `segment`, or `unusual` and `unusual_score`. On success, `result_ref` is the id of the new version. A dataset without the model features fails the job with `VALIDATION_FAILED`. `threshold` is the limit of the chance for the class of `positive`. `null` uses 50%. With `outOfFold`, the worker trains the model again on parts of the table, and each row gets the prediction of a model that did not learn from it. The names of these columns start with `fold_`, and the table must have the target. |
| `model_check` | `{ "modelId", "datasetId", "versionId": string \| null, "steps": Step[] }` | `Job` with the operation `model.check`. The job compares the rows with the training data. It adds a `ModelCheck` at the start of `checks` in the report of the model, which keeps the newest 20. On success, `result_ref` is the model id. A model of an earlier version fails the job with `VALIDATION_FAILED`. |
| `notebook_run` | `{ "projectId", "cell": Cell, "onOutput": Channel }` | `{ "ok", "milliseconds", "variables", "saved", "logged" }`. `logged` has the results of `log_model`. Runs a cell after the cells that wait. The channel gets each `CellOutput` while the cell runs, and `null` after the last one. An error of the code is an output, and `ok` is `false`. If the process stops, the command gives `WORKER_UNAVAILABLE` and the next cell starts a new process. |
| `notebook_state` | `{ "projectId" }` | `{ "started", "running", "variables", "folder" }`. `folder` is the working folder of the code. |
| `notebook_interrupt` | `{ "projectId" }` | `null`. Stops the cell that runs. The variables stay. |
| `notebook_stop` | `{ "projectId" }` | `null`. Stops the process. The variables are lost. |
| `notebook_packages` | `{ "projectId" }` | `{ "python": string or null, "packages": string[] }`. `python` is the version, if the project has its own Python. `packages` has the packages that the user installed, with their versions and without their dependencies. |
| `notebook_install` | `{ "projectId", "package" }` | `null`. Installs one package of PyPI for the notebooks. `package` is a name with an optional version. Another text, or a package that does not fit, gives `VALIDATION_FAILED`. |
| `notebook_set_python` | `{ "projectId", "version": "3.12", "3.13", "3.14" or null }` | `null`. Gives the project its own Python with the included packages. `null` removes it, and the project uses the Python of all the projects again. The process stops, so the variables are lost. |
| `assistant_get` | none | `{ "enabled", "python", "program", "actions": [{ "time", "project_id", "project", "text", "detail", "error" }] }`. `program` is the program that the assistant starts. `actions` has the last 100 calls of the assistant since the start of the app, the newest first. |
| `assistant_set` | `{ "enabled", "python" }` | `null`. Lets an assistant use Datara. `python` lets it also run Python code. |
| `kaggle_has_key` | none | `boolean`: the credential store has a Kaggle key. No command returns the key. |
| `kaggle_set_key` | `{ "key" }` | `null`. `key` is a token, or the text of `kaggle.json`. Datara saves the key only if Kaggle accepts it. |
| `kaggle_delete_key` | none | `null` |
| `kaggle_download` | `{ "projectId", "address" }` | `string`: the path of the ZIP file for the import dialog. `address` is a page of Kaggle, `owner/name` for a dataset, or the short name of a competition. A public dataset needs no key. |
| `kaggle_check` | `{ "datasetId", "sampleId", "path": string or null }` | `{ "rows", "columns", "ignored", "problems": string[] }`. Compares a table with the sample file of a competition. The first column of the sample is the identifier. With a `path`, it writes the CSV file if `problems` is empty. |
| `kaggle_submit` | `{ "datasetId", "sampleId", "competition", "note" }` | `string`: the message of Kaggle. A table with a problem gives `VALIDATION_FAILED`, and nothing goes to Kaggle. |
| `kaggle_submissions` | `{ "competition" }` | `[{ "date", "file", "note", "status", "public_score", "private_score", "error" }]`, the newest first. `status` is `pending`, `complete` or `error`. |
| `kaggle_push_notebook` | `{ "notebook": { "title", "text", "source", "internet" } }` | `{ "name", "address", "version" }`. Saves a private notebook in the account of the user, and Kaggle runs it. |
| `kaggle_notebook_run` | `{ "name" }` | `{ "status", "message" }`. `status` is `queued`, `running`, `complete`, `error` or `cancelled`. |
| `kaggle_submit_notebook` | `{ "competition", "name", "version", "note" }` | `string`: the message of Kaggle. Sends the file `submission.csv` of a version of a notebook to a competition. |
| `notebook_save_file` | `{ "path", "text" }` | `null`. Writes a notebook. `path` must be a full path that ends with `.ipynb` or `.py`. A maximum of 50 MB. A `.ipynb` file must be JSON. |
| `model_predict_one` | `{ "modelId", "values": { [feature]: string } }` | `StatResult` for one row. `conclusion` is the prediction, the segment or `Unusual`. `metrics` has the chance of each class or the usual error. `table` has the part of each column in the prediction. Its first row is the mean of the training rows, and the parts add up to the prediction. It is `null` for a segment, an unusual row and a model of an earlier version. An empty text is a blank. A text that is not valid for its feature gives `VALIDATION_FAILED`. |

`ProjectInput` is `{ "name": string, "description": string | null, "private": boolean }`. The backend trims and validates it. `private` is `false` if it is not there.
`Project` is `{ "id", "name", "description", "private", "created_at", "updated_at" }`. Timestamps are RFC 3339 text in UTC.
For a private project, the AI commands accept only the provider `ollama`. Another provider gives `VALIDATION_FAILED`.
`Server` is `{ "kind": "postgres" | "mysql" | "sqlserver" | "oracle", "host", "port": number | null, "database", "user", "security": "verify" | "encrypt" | "off" }`. A `null` port is the usual port. For Oracle, `database` is the service name. For SQL Server, an empty `user` is the Windows account.
`Connection` is a `Server` with `id` and `name`. It never has the password.
`Incremental` is `{ "column", "key": string | null }`. A refresh reads the rows from the largest value of `column`. A new row replaces the old row with the same `key`. A `null` key is for a table that only gets new rows.

`QualityRule` has `blocks`, `check` and the fields of its check:

| `check` | Fields | The data are correct if |
| --- | --- | --- |
| `not_blank` | `column` | Each row has a value that is not empty text |
| `unique` | `columns` | No two rows have the same values. Rows with a null value are not compared. |
| `range` | `column`, `min`, `max` (`null` for no limit) | Each value is from `min` to `max` |
| `one_of` | `column`, `values` | Each value is in the list |
| `pattern` | `column`, `pattern` | Each value, as text, matches the regular expression |
| `min_rows` | `rows` | The dataset has this number of rows or more |
| `columns` | `columns` | The dataset has these columns and no others |
| `recent` | `column`, `days` | The newest date is not older than `days` |

A null value is correct for `range`, `one_of` and `pattern`. `RuleResult` is `{ "passed", "message", "examples": string[] }`.

`ImportOptions` is `{ "delimiter": string | null, "hasHeader", "decimalComma", "nullValues": string[], "sheetName": string | null, "area": Area | null }`.
The file extension selects the format: `.csv`, `.tsv`, `.xlsx`, `.xls`, `.parquet`, `.sqlite`, `.sqlite3`, `.db` or a type of an installed plugin. The backend ignores the options of the other formats.
`sheetName` is a sheet of a workbook or a table of a SQLite database. A `null` value reads the first one.

`Area` is the part of a sheet or of a text file that holds one table: `{ "first_row", "last_row": number | null, "first_column", "last_column": number | null, "header_rows" }`. Rows and columns start at 1. A `null` last row or column goes to the end of the file, so a refresh also reads the new rows. `header_rows` is from 0 to 5. Two or more rows of names make one name, for example `2025 Sales`. With an `area`, the import does not use `hasHeader`.

`Layout` is `{ "rows": (string | null)[][], "row_count", "tables": Area[], "clean" }`. The largest table is first. `clean` is `true` if the file is one table with names and no other cells. Datara cuts the cells at the empty rows and columns. Then it removes the titles above each table and the totals and notes below it. For a text file, it examines the first 32 MiB.

The import of a sheet or of a text file leaves out the rows without values.
`Plugin` is `{ "id", "name", "version", "extensions": string[], "content_hash" }`.
A `null` delimiter lets the backend find the delimiter in the first lines. If no delimiter fits, it uses a comma for `.csv` and a tab for `.tsv`. The backend reads UTF-8, UTF-16 with a byte order mark, and Windows-1252. It finds the column types from all rows. A text column with dates in one clear format becomes a `Date` or `Datetime` column. A text column with numbers becomes a `Float64` column, for example `7.346,07`, `$1,234.50` or `45%`. A column stays text, and its profile has a hint, if the day and the month can change places or if a separator has two readings. For example, all values of `1,234` can be 1234 or 1.234. `decimal_comma` removes that second doubt. Codes such as `00123` stay text. A `null` sheet name reads the first sheet.
In a workbook, empty cells and Excel errors are null. Date cells make a `Date` column, or a `Datetime` column if a cell has a time.
`Preview` is `{ "columns": [{ "name", "data_type" }], "rows": (string | null)[][] }`. A `null` cell is a null value.
`Dataset` is `{ "id", "project_id", "name", "row_count", "column_count", "created_at" }`.
`Job` has `id`, `project_id`, `operation` (for example `dataset.import`), `label`, `status` (`pending`, `running`, `completed`, `failed`, `cancelled`), `progress` (0 to 1, or `null` before the start), `message` (the current step, or the error message), `error_code`, `result_ref`, `created_at`, `started_at` and `finished_at`.

`PageRequest` has `offset`, `limit` (1 to 5 000), `sortColumn` (`null` keeps the file order), `sortDescending` and `search`. The search keeps the rows that contain the text in one or more cells and ignores case. Nulls sort last. A page has at most the first 200 columns. `total_rows` counts the rows that match the search.
`PageRequest` also has `versionId`. `null` reads the current version. An unknown version gives `DATASET_NOT_FOUND`.
`PageRequest` also has `steps`, a transformation recipe (spec 11.11). The backend applies the steps in order, before the search and the sort. The stored file does not change. Each step is an object with an `op` field:

| `op` | Fields | Effect |
| --- | --- | --- |
| `select` | `columns: string[]` | Keeps these columns, in this order. |
| `drop` | `columns: string[]` | Removes these columns. |
| `rename` | `from`, `to` | Gives a column a new name. |
| `cast` | `column`, `to`: `String`, `Int64`, `Float64`, `Boolean`, `Date` or `Datetime` | Changes the type. A value that does not convert becomes null. |
| `add_column` | `name`, `formula` | Calculates a column with a formula, one row at a time. A column with the same name gets the new values. |
| `parse_date` | `column`, `format` | Reads text as dates with a strftime format, for example `%d/%m/%Y`. A format with hours makes a `Datetime` column. A value that does not fit becomes null. |
| `parse_number` | `column`, `decimal_comma`, `unit` | Reads text as numbers. It ignores currency symbols, spaces, thousands separators and the optional `unit`, for example `kg`. `45%` becomes 0.45 and `(12)` becomes -12. Other text becomes null. |
| `filter` | `column`, `condition`, `value`, `values` | Keeps the rows that meet the condition. `condition` is `equals`, `not_equals`, `greater`, `greater_or_equal`, `less`, `less_or_equal`, `contains`, `not_contains`, `starts_with`, `ends_with`, `in`, `not_in`, `is_null` or `is_not_null`. `in` and `not_in` use the list `values`, with a maximum of 5 000 values. A `null` in the list matches the null cells. The other conditions use `value`, except `is_null` and `is_not_null`. A null cell does not meet a comparison. The text conditions ignore case. |
| `sort` | `column`, `descending`, `then: [{ column, descending }]` | Sorts the rows. The optional `then` sorts the rows with equal values, with a maximum of 20 columns. Nulls go last. Equal rows keep their order. |
| `dedupe` | `columns: string[]` | Removes duplicate rows and keeps the first one. An empty list compares all columns. |
| `aggregate` | `by: string[]`, `aggregations: [{ function, column }]`, `measures: [{ name, formula }]` | Makes one row for each group of the `by` columns, in the order of the first row of each group. An empty `by` makes one row for all rows. `function` is `count`, `distinct`, `sum`, `mean`, `median`, `min`, `max`, `std`, `q1`, `q3` or `measure`. With `measure`, `column` is the name of a formula in `measures`, and the result column has that name. `count` counts the rows and does not use `column`. The result columns are the `by` columns, then `count` or `<column>_<function>`, for example `price_sum`. `distinct`, `min` and `max` accept all types. The other functions need a number column. Nulls do not count. |
| `join` | `dataset_id`, `version_id`, `how`, `on: [{ left, right }]`, `prefix`, `steps` | Adds the columns of another dataset of the same project to the rows with equal keys. `how` is `inner` (only rows with a match), `left` (all rows; no match gives nulls), `full` (all rows of the two datasets), `semi` (only rows with a match, no new columns) or `anti` (only rows without a match, no new columns). The rows keep the order of this dataset. In a `full` join, the rows that only the other dataset has come last, with their key. The key columns must have the same type. The keys of the other dataset are not added. A duplicate column name gets the suffix `_right`. With a `prefix`, each added column gets the name `<prefix><column>`, and the key columns are added too. The optional `steps` change the other dataset before the join. They cannot be `join`, `union` or `sql`. |
| `fill_null` | `column`, `strategy`, `value`, `round`, `by: string[]`, `bands: [{ column, edges }]`, `fallback`, `flag` | Replaces the null cells of the column. `strategy` is `value` (the `value` field), `mean`, `median`, `mode` (the most frequent value), `forward` (the last value above), `backward` (the first value below) or `interpolate` (a straight line between the near values; number and date columns only; the blanks at the ends stay). `mean` and `median` need a number column. The column keeps its type: an integer column gets the mean rounded toward zero, and an interpolated value rounded to the nearest integer. See "Groups of `fill_null`". |
| `drop_nulls` | `columns: string[]` | Removes the rows with a null cell in one or more of the columns. An empty list checks all columns. |
| `trim` | `column` | Removes the white space at the start and the end of each text value. A text column only. |
| `change_case` | `column`, `case`: `lower` or `upper` | Changes each text value to lowercase or uppercase. A text column only. |
| `mask` | `column`, `how`, `key` | Hides the values of a column. The result is text, and a null cell stays null. `how` is `code` or `partial`. `code` gives `#` and 12 characters from the SHA-256 hash of `key` and the value. The case and the spaces at the ends do not change the code. `partial` gives asterisks and the last 4 characters, or the first character and the host of an email. Do not send `key`: Datara uses the ID of the project, so all its tables get the same codes. |
| `replace` | `column`, `from`, `to` | Replaces the cells equal to `from` with `to`. A `null` `to` makes the cells null. The values must convert to the column type. |
| `remove_outliers` | `column`, `method`, `limit`, `action`, `by: string[]`, `name` | Finds the values that are far from the others, and changes them. Without the optional fields, it removes the rows with a value below Q1 - 1.5 IQR or above Q3 + 1.5 IQR. Null, NaN and infinity are never outliers. A number column only. See "Methods of `remove_outliers`". |
| `split` | `column`, `separator`, `parts`, `mode`, `names`, `remove` | Splits the text into `parts` new columns, from 2 to 20. An empty `names` gives the names `<column>_1` to `<column>_<parts>`. With `remove`, the new columns take the position of the old column. `mode` is `first` (default: the last column holds the rest of the text), `last` (the first column holds the rest), `one_surname` or `two_surnames`. The two last modes read the names of persons and do not use `separator`. With 2 parts, they give the first names and the surnames. With 3 parts, the title comes first. |
| `split_rows` | `column`, `separator` | Makes one row for each part of the text. The other values repeat. Empty parts give no row. A row without a text stays. |
| `blank_values` | `column`, `values: string[]` | Makes the cells with one of these texts null. The comparison ignores case and the white space at the two ends. |
| `map_values` | `column`, `pairs: [{ from, to }]` | Gives new texts to the cells that are equal to `from`. Maximum 1 000 pairs. |
| `unpivot` | `columns`, `name`, `value` | Makes one row for each cell of `columns`, with the column name in `name` and the cell in `value`. The other columns repeat. |
| `add_index` | `name` | Adds the row number, from 1, as the first column. |
| `limit` | `rows` | Keeps the first rows. |
| `sample` | `rows`, `seed`, `by: string[]` | Keeps at most `rows` rows with an equal distance between them. With `seed`, the rows are random, and the same seed gives the same rows. With `by`, each group has the same share in the sample. The rows keep their order. |
| `partition` | `from`, `to`, `seed`, `by: string[]` | Puts the rows in a random order and keeps the part from `from` to `to`, in percent. Parts with the same `seed` and the same `by` never share a row. The parts 0-80 and 80-100 make the complete table. With `by`, each group has the same share in each part. The rows keep their order. |
| `pivot` | `rows: string[]`, `column`, `values: string[]`, `value`, `function` | Makes one row for each group of `rows`, and one column for each value in `values`. A cell has the `function` of `value`, with the functions of `aggregate` except `measure`. A value of `column` that is not in `values` has no column. Maximum 200 values. |
| `window` | `name`, `function`, `column`, `by: string[]`, `order_by`, `descending`, `size` | Adds a column that reads the near rows. See "Functions of `window`". The rows keep their order. |
| `bin` | `column`, `name`, `method`, `count`, `edges: string[]`, `labels: string[]` | Adds a text column with the range of each number. `method` is `width` (`count` ranges with the same width), `quantile` (`count` ranges with the same number of rows) or `edges`. An edge belongs to the range above it. The usual names are, for example, `Under 18`, `18-30` and `60 or more`. `labels` gives other names, one for each range. Maximum 100 ranges. |
| `encode` | `column`, `how`, `values: string[]`, `remove` | `one_hot` adds the column `<column>_<value>` for each value, with 1 or 0. `ordinal` adds `<column>_code` with the position of the value in `values`, from 0. For `ordinal`, a value that is not in the list becomes null. `remove` removes the first column. |
| `scale` | `column`, `how`, `name` | Changes the scale of a number column. `how` is `standard` (mean 0, sample standard deviation 1), `min_max` (from 0 to 1), `robust` (median 0, IQR 1) or `log` (natural logarithm; 0 or less becomes null). A column with equal values becomes 0. Without `name`, the column changes. |
| `extract` | `column`, `pattern`, `name` | Adds a text column with the part of the text that fits a regular expression. If the pattern has a group, the result is the first group. No match gives null. Maximum 1 000 characters. |
| `replace_pattern` | `column`, `pattern`, `to` | Replaces all the parts of the text that fit a regular expression. `$1` in `to` is the first group. |
| `remove_rows` | `rows: number[]` | Removes the rows at these positions. The first row has the position 1. Maximum 10 000 positions. |
| `skip_rows` | `first`, `last` | Removes the first `first` rows and the last `last` rows. |
| `promote_header` | None | Uses the values of the first row as the column names and removes the row. The columns keep their types. |
| `unify` | `column` | Gives one spelling to the text values that differ only in case, accents and white space. The most frequent spelling stays. A text column only. |
| `remove_totals` | `column` | Removes the rows where the text starts with a word for a total, for example `Total` or `Subtotal`. A text column only. |
| `sql` | `query`, `tables` | Runs one SELECT query with Polars SQL. The table `data` has the rows of the previous steps. `tables` is an optional list of `{ "name", "dataset_id", "version_id" }`: the query reads these datasets with their names. The query cannot use table functions such as `read_csv`. Maximum 20 000 characters. |
| `union` | `dataset_id`, `version_id`, `fill`, `source: { name, this, other }` | Adds the rows of another dataset of the same project. The two datasets must have the same column names. With `fill`, they can have different columns: the missing cells are null. `source` adds a text column with `this` in the rows of this dataset and `other` in the added rows. The result keeps the column order of this dataset. Different types become a common type. |

The new fields of a step are optional. A recipe without them gives the same result as before.

**Round of `fill_null`.** `round` is optional. The default is `false`. With `true`, a mean or a median of a whole-number column goes to the nearest whole number. A half goes away from zero. Without it, Datara removes the decimals. New suggestions, the step form and the assistant set it.

**Groups of `fill_null`.** The rows with equal values in the `by` columns are a group.
Each item of `bands` cuts a number column into ranges at its `edges`, and a range is also a part of the group. An edge belongs to the range above it.
The values below the first edge and from the last edge are ranges too. The blank cells make their own group.
A group without a value uses the value of the complete column. With `fallback: "blank"`, it stays blank. The strategy `value` does not use the groups.
`flag` is the name of a new `Boolean` column. It is true in the rows where the step filled a cell.

**Methods of `remove_outliers`.** `limit` is a decimal number as text.

| `method` | An outlier is | Usual `limit` |
| --- | --- | --- |
| `iqr` | More than `limit` interquartile ranges below Q1 or above Q3 | 1.5 |
| `zscore` | More than `limit` sample standard deviations from the mean | 3 |
| `mad` | A value with a modified z-score of more than `limit`: 0.6745 × the distance from the median / MAD | 3.5 |
| `percentile` | Below the percentile `limit` or above the percentile 100 - `limit` | 1 |

`action` is `remove` (the row), `cap` (the value becomes the nearest limit), `blank` or `flag`. An integer column gets the nearest integer inside the limits.
`flag` adds a `Boolean` column with the name `name`, or `<column>_outlier`. With `by`, each group has its own limits.
If the MAD or the standard deviation is 0, there are no outliers.

**Functions of `window`.** The step uses the order of the table, or the order of `order_by`. With `by`, each group starts again.

| `function` | Result |
| --- | --- |
| `rank`, `dense_rank` | The position of the value of `column`, from 1. With `descending`, the largest value is 1. `dense_rank` has no gaps after equal values. |
| `row_number` | The position of the row. It does not use `column`. |
| `lag`, `lead` | The value `size` rows before or after. The usual `size` is 1. |
| `difference`, `percent_change` | The change from the value `size` rows before. `percent_change` is a fraction: 0.25 is 25%. A date gives the number of days. |
| `running_total` | The sum of the values until this row. |
| `moving_average`, `moving_sum` | The result for this row and the `size` - 1 rows before it. The usual `size` is 3. The first rows use the rows that exist. |
| `share_of_total` | The value divided by the sum of the group. |

A formula uses the common part of DAX and Excel formulas (spec 11.20), for example `DIVIDE(SUM([Profit]), SUM([Sales]))` or `=IF([Age] >= 18; "Adult"; "Child")`. `[Column]` and `Table[Column]` read a column. `Table[Column]` first reads the column `Table.Column`, which a join with the prefix `Table.` makes. The arguments are separated by `,` or `;`. Excel function names in Spanish also work. A division by zero gives null. A bad formula gives `VALIDATION_FAILED` with the cause.

`join` and `union` read another dataset. A `null` `version_id` reads its current version. The backend sets the version before it runs, so a saved recipe names the version that it read. An unknown dataset or version gives `DATASET_NOT_FOUND`. A dataset of another project gives `VALIDATION_FAILED`.

A recipe has a maximum of 200 steps. A bad step gives `VALIDATION_FAILED` with the step number, for example "Step 2: the column `price` does not exist.".

`Version` is `{ "id", "version_number", "row_count", "parent_version_id", "steps", "opaque", "content_hash", "created_at" }`. An imported version has no parent and no steps. An `opaque` version has columns that its steps cannot make again, for example predictions. A recipe version keeps the recipe that made it from its parent.

`Profile` is `{ "version", "row_count", "duplicate_rows", "columns": ColumnProfile[], "correlations": Correlation[], "issues": Issue[] }`. `version` changes when a profile gets new facts, and Datara then makes an older profile again. `duplicate_rows` counts the rows that are equal to an earlier row in all columns. `columns` has the first 200 columns in file order. `Correlation` is `{ "left", "right", "value" }`: the Pearson correlation of two of the first 20 number columns. It uses the rows where both values are finite. `value` is `null` for a column with no variance. `ColumnProfile` has these fields:

- `name`, `data_type`.
- `null_count`, and `distinct_count`: the number of different values that are not null.
- `whitespace_count`: the number of text values that start or end with white space. 0 for other types.
- `variant_count`: the number of different text values that differ from another value only in case, accents and white space. 0 for other types and for more than 1 000 different values.
- `total_count`: the number of text values that start with a word for a total. 0 for other types.
- `outlier_count`: the number of finite values below Q1 - 1.5 IQR or above Q3 + 1.5 IQR. 0 for other types.
- `min`, `max`: text, or `null` for a column with no values or no order. Numbers, dates, text and booleans have an order.
- `numeric`: `{ "mean", "std", "q1", "median", "q3" }` for a number column, else `null`. NaN and infinity are not in these values. A field is `null` if there are no finite values. `std` is the sample standard deviation.
- `top_values`: `[{ "value", "count" }]`, the 10 most frequent values that are not null. Equal counts are in value order.
- `histogram`: `[{ "start", "end", "count" }]`, 20 bins of equal width for a number column. A column with one value has one bin. Other columns have none.
- `hint`: how to read the values of a text column that holds dates or numbers, or no field. `{ "type": "date", "format", "other" }` or `{ "type": "number", "decimal_comma", "unit", "misfits", "examples" }`. `other` is the format with the day and the month in the other order, if that format also fits. `unit` is the text after the numbers, or `null`. `misfits` counts the values that are not numbers, with a maximum of 10 % of the values. `examples` has a maximum of 3 of them.
- `placeholders`: `[{ "value", "count" }]`, the texts that mean a blank, for example `N/A`.
- `typos`: `[{ "from", "to", "count" }]`, the texts that are probably spelling mistakes. A mistake differs in one letter from a text with 10 times more rows. Maximum 50 pairs, and only for a column with a maximum of 1 000 different values.
- `split`: how to divide a text column, or `null`. `{ "type": "columns", "separator", "mode", "names", "example", "example_parts" }` or `{ "type": "rows", "separator", "example" }`.

`Issue` is `{ "kind", "severity", "column", "count", "message", "hint" }`. `hint` is the hint of the column for the kinds `text_date` and `text_number`. The backend finds the issues in the saved profile when it reads the profile. High severity is first.

| `kind` | Rule | `severity` |
| --- | --- | --- |
| `nulls` | The column has null values. | `high` from 50 %, `medium` from 5 %, else `low` |
| `text_date` | The text values are dates. | `high` |
| `text_number` | The text values are numbers. | `high`, or `medium` if some values are not numbers |
| `placeholders` | Some text values mean a blank. | `high`, or `low` if the text can also be a category, for example `None` |
| `typos` | Some text values are probably spelling mistakes. | `medium` |
| `split` | Each text value holds more than one fact: a full name, equal parts or a list. | `low` |
| `variants` | Some text values differ only in case, accents and white space. | `high` |
| `totals` | Some rows start with a word for a total, for example `Total`. | `high` |
| `duplicate_rows` | Some rows are equal to an earlier row. `column` is `null`. | `medium` |
| `whitespace` | Some text values start or end with white space. | `medium` |
| `constant` | All values that are not null are equal, and there are 2 or more rows. | `medium` |
| `outliers` | Some values are outside the IQR fences. | `low` |

`AiPlan` is `{ "summary", "cleaning": PlanStep[], "measures": PlanMeasure[], "pages": PlanPage[] }`. All fields are necessary, and an empty text means no value. The model writes the plan, so the frontend checks each item with the data before it uses it (spec 11.21).

- `PlanStep` is `{ "table", "action", "column", "value", "reason" }`. `action` is `trim`, `unify`, `remove_totals`, `parse_date`, `parse_number`, `remove_duplicates`, `remove_column`, `rename_column`, `add_column`, `fill_blanks`, `remove_blank_rows`, `keep_rows`, `remove_rows`, `remove_outliers`, `split_column`, `split_rows` or `blank_values`.
- `PlanMeasure` is `{ "name", "table", "formula", "percent": boolean, "reason" }`.
- `PlanPage` is `{ "name", "filters": string[], "charts": PlanChart[] }`.
- `PlanChart` is `{ "kind", "title", "table", "group", "period", "second_group", "value", "summary", "goal", "reason" }`.

`AiConclusions` is `{ "findings": [{ "title", "text", "chart": number }], "next_steps": string[] }`. `chart` is the number of the chart in `results`.

`DatasetDetail` is a `Dataset` with `version_number`, `content_hash`, `schema_hash`, `source` (`source_type`, `original_name`, `original_path`, `content_hash`, `imported_at`, `incremental`) and `columns` (`name`, `data_type`), in file order.
`path` comes from the file dialog (`dialog:allow-open`). The backend reads only the file at this path.
Argument names are camelCase. Tauri converts them to the snake_case parameters of the command.

`ChartSpec` is `{ "kind": "bar" | "line" | "scatter" | "pie", "x", "y": string | null, "aggregation": AggregateFunction, "steps": Step[] }`. The backend validates the steps like a recipe.
`Chart` is `{ "id", "project_id", "dataset_id", "version_id", "name", "spec", "created_at", "updated_at" }`. The chart keeps its version. A deleted version does not delete the chart.
`Layout` is `{ "items": [{ "chart_id", "wide" }], "filter": { "dataset_id", "column", "condition", "value" } | null }`, with a maximum of 24 items. The filter applies to each chart of `dataset_id`.
`Dashboard` is `{ "id", "project_id", "name", "layout", "created_at", "updated_at" }`.

`StatTest` is an object with a `test` field (spec 11.14):

| `test` | Fields | Test |
| --- | --- | --- |
| `compare` | `column`, `group`, `method`: `auto`, `means` or `ranks` | Compares a number in 2 to 50 groups: Welch t-test or Welch ANOVA for the means, Mann-Whitney or Kruskal-Wallis for the ranks. More than 2 groups also have a table of the pairs. |
| `paired` | `before`, `after`, `method`: `auto`, `means` or `ranks` | Compares two numbers of the same row: paired t-test or Wilcoxon signed-rank test. |
| `correlation` | `left`, `right`, `method`: `auto`, `pearson`, `spearman` or `kendall` | Relation of two numbers. The table has a sample of the rows for the chart. |
| `chi_square` | `left`, `right` | Chi-square test of independence of 2 columns with 2 to 50 categories each. A 2 × 2 table with few rows uses the Fisher exact test. |
| `logistic` | `target`, `features`, `positive` (or `null`) | Logistic regression of a column with 2 values. The table has the odds ratio of each feature. `positive` is the value to explain. |
| `ab_test` | `variant`, `outcome`, `control` (or `null`) | Compares the 2 variants of an experiment: two proportions or Welch t-test. It checks that the split of the rows is equal. |
| `survival` | `duration`, `event` (or `null`), `group` (or `null`) | Kaplan-Meier curve of the time until an event. With `group`, also the log-rank test. Without `event`, all the rows have the event. |
| `simulation` | `date`, `value`, `horizon`, `target` (or `null`) | 5 000 simulations of the sum of `value` in the next periods, and the part that gets to `target`. |
| `components` | `columns` | Principal component analysis of 2 to 30 number columns with the same scale. `table` has the place of some rows on the first two components. |
| `normality` | `column` | Shapiro-Wilk test (5 000 values or fewer) or D'Agostino K² test. 8 or more values. |
| `regression` | `target`, `features` | Linear regression with an intercept, 1 to 10 features. A feature is a number or a category. Rows with a null are not used. |
| `discover` | `measure`, `dimensions`, `date` (or `null`) | Ranks up to 15 patterns of `measure`: a leader, a concentration and a mean gap for each of 1 to 10 dimensions, and a monthly trend and the last month change for the date. The table has `Finding`, `Detail` and `Strength` (0 to 1). |
| `forecast` | `date`, `value`, `horizon` and the settings below | Compares models with past periods and forecasts 1 to 365 periods. |
| `decomposition` | `date`, `value`, `period`, `aggregation`, `season` (or `null`) | STL: the trend, the season and the rest of a series. `details` has the effect of each place in the season. |
| `stationarity` | `date`, `value`, `period`, `aggregation` | ADF and KPSS tests. The table has the autocorrelation of each earlier period. |
| `two_factors` | `column`, `first`, `second`, `method`: `auto`, `classic` or `robust` | Two-factor ANOVA with interaction, sums of type 2. `robust` uses HC3. `auto` selects it if the variances are different. |
| `ancova` | `column`, `group`, `covariates`, `method`: `auto`, `classic` or `robust` | Compares the groups with equal covariates. The table has the adjusted means. It also tests equal slopes. |
| `repeated` | `columns` (3 to 20), `method`: `auto`, `means` or `ranks` | ANOVA of repeated measures with the correction of Greenhouse and Geisser, or the Friedman test. |
| `equal_variance` | `column`, `group` | Brown-Forsythe test, and the normality of each group. |
| `counts` | `target`, `features`, `method`: `auto`, `poisson` or `negative_binomial` | Regression of a count. `auto` uses the negative binomial if the variance is too large. |
| `quantiles` | `target`, `features`, `quantile` (0.05 to 0.95) | Quantile regression. `details` has the coefficients at five quantiles. |
| `mixed` | `target`, `features`, `group` | Linear mixed model with a random intercept for each group. |
| `difference` | `value`, `treated`, `after`, `unit` (or `null`), `date` (or `null`) | Difference in differences. With `unit`, the errors are clustered. With `date`, it tests the trends before the action. |
| `treatment` | `treated`, `outcome`, `features`, `method`: `auto`, `weights` or `doubly_robust` | Mean effect with propensity weights (IPW), or with weights and a regression (AIPW, the usual one). The table has the balance. |
| `rfm` | `customer`, `date`, `amount` | Segments of the customers. One row is one order. |
| `cohorts` | `customer`, `date`, `period`: `month`, `week` or `quarter` | The part of the customers of each start period that comes back. |
| `rules` | `order`, `item`, `support` (0.0005 to 0.5) | Association rules of 2 and 3 items. Each row is one item of an order. |

The settings of a `forecast` are optional. A forecast before stage 32 has none, and it still runs:

- `models`: a list of `naive`, `seasonal_naive`, `drift`, `simple`, `croston`, `theta`, `fourier`, `holt`, `holt_winters`, `holt_winters_mul`, `ets`, `arima`, `boosting` and `blend`. An empty list is a fast set.
- `choice`: the model that makes the forecast. `null` is the recommended one.
- `period`: `auto`, `hour`, `day`, `week`, `month`, `quarter` or `year`. The other questions about a series use the same values.
- `aggregation`: `sum`, `mean`, `last` or `count`, the value of a period.
- `season`: the periods of one season, from 1 (no season) to 400. `null` is the usual season of the period.
- `level`: 80, 90 or 95. `gaps`: `auto`, `zero` or `interpolate`. `last_period`: `auto`, `keep` or `drop`.
- `group`: a column. Each value gets its own series, with a maximum of 20.

The table of a forecast has `Date`, `Kind` (`history`, `backtest` or `forecast`), `Value`, `Lower N%`, `Upper N%`, `Series` and `Model`. `details` has the errors of each model. `Choice` is `recommended`, `selected` or `left out`, and `Note` has the reason. A forecast before stage 32 has only the first five columns, and no `details`.

`Analysis` is `{ "id", "dataset_id", "version_id", "title", "test", "steps", "result", "created_at" }`.
`result` is `{ "metrics": [{ "name", "value": number | null }], "table": { "columns", "rows": string[][] } | null, "conclusion", "study"?: Study }`. The conclusion uses the level 0.05.

`Study` is `{ "expectation": string | null, "method", "reason", "hypothesis": string | null, "assumptions": [{ "name", "ok": boolean | null, "detail" }], "effect": { "name", "value", "low", "high", "size" } | null, "limits": string[], "details": table | null }`:

- `ok` is `null` when the data cannot show if the assumption is true.
- `low` and `high` are the 95% interval of the effect. `size` is its size in words.
- `details` is a second table, for example the comparison of each pair of groups.
- An analysis before stage 18 has no `study`. Its `t_test` or `anova` comes back as `compare`.

`ModelSpec` is `{ "task": "regression" | "classification" | "survival" | "segments" | "anomalies", "algorithm", "target", "event"?: string, "features": string[], "date"?: string, "group"?: string, "metric"?: string, "tune"?: boolean, "algorithms"?: string[], "settings"?: { [algorithm]: { [name]: string } }, "folds"?: number, "test_share"?: number, "preparation"?: Preparation, "clusters"?: number, "unusual_percent"?: string }`, with 1 to 1000 features (spec 11.15 and 11.22, and stages 24 and 31). `segments` and `anomalies` have an empty `target`. With `auto`, the worker compares the usual algorithms. With `date`, the newest rows are the test rows. With `tune`, the worker also searches better settings for the three best algorithms.

- `algorithm` is `auto` or a name of `runtimes/python/worker/algorithms.json`. This file has the tasks, the row limits and the settings of each algorithm. The frontend and the worker read the same file.
- The packages of `lightgbm`, `xgboost` and `catboost` come from the packages of the notebook. Without them, `auto` leaves out these algorithms.
- `algorithms` has the algorithms to compare. It goes only with `auto`, `blend` or `stack`. With `blend` or `stack`, the worker uses that join of the algorithms.
- `settings` has the settings by hand as texts. A name or a value that is not in the table gives `VALIDATION_FAILED`. With `tune`, the search starts from them.
- `folds` is from 3 to 10. Without it, the worker uses 5, or 3 with more than 5000 rows or with a date. `test_share` is from 10 to 40, and 20 is the usual percent.
- `Preparation` is `{ "blanks"?: "median" | "mean" | "neighbors" | "iterative" | "keep", "blank_marks"?: boolean, "scale"?: "standard" | "robust" | "none", "categories"?: "one_hot" | "ordinal", "levels"?: number }`. Without a value, each algorithm uses its recommendation. The preparation learns only from the training rows.
- `clusters` is the number of segments, from 2 to 20. `unusual_percent` is a decimal text from 0.1 to 50. Without it, the worker uses 1.
- `survival` predicts the risk of an event. `target` is the time, and `event` is the column that tells if the event happened. The score is the C-index.
- `group` keeps the rows with the same value together, in the training or in the test. It does not go with `date`.
- `metric` is `r2`, `mae`, `rmse` or `rmsle` for a number, and `accuracy`, `balanced_accuracy`, `f1_macro`, `roc_auc` or `log_loss` for a class. Without it, Datara selects the score.

`Model` is `{ "id", "project_id", "dataset_id", "version_id", "name", "spec", "steps", "result", "created_at" }`. `result` is a `StatResult` with the scores on 20% of the rows, the permutation importance of each feature and a `report`. A model of an older version of Datara has no `report`.

`ModelReport` is `{ "algorithm": string | null, "level": "good" | "fair" | "weak" | null, "score_name", "candidates": Candidate[], "notes": string[], "confusion": { "labels", "counts" } | null, "positive": string | null, "points": [number, number][], "inputs": ModelInput[], "score": number | null, "test_rows": string | null, "curve": Curve | null, "settings": [string, string][], "charts": ModelChart[], "findings": string[], "checks": ModelCheck[] }`:

- `candidates` has `{ "algorithm", "score", "spread": number | null, "train": number | null, "seconds": number | null, "chosen", "settings"?: { [algorithm]: { [name]: string } } }` for the simple rule (`baseline`) and for each algorithm of the comparison. `train` is the score on the rows of the training. The name of a candidate with better settings ends with `:tuned`. `settings` has its algorithms, so a new `ModelSpec` can train it alone.
- `confusion` counts the test rows. A row is a real class and a column is a predicted class.
- `points` has the real value and the prediction of some test rows. After stage 31 it is empty, and `charts` has them.
- `charts` has `{ "kind": "predicted" | "residuals" | "calibration" | "learning" | "effect", "title", "x", "y", "labels": string[], "series": [{ "name", "points": [number, number][] }], "conclusion" }`. `x` and `y` are the names of the axes. With `labels`, the x of a point is the position of its text. A series has a maximum of 300 points.
- `findings` has the conclusions of the training, and what the analyst must not conclude.
- `inputs` has `{ "name", "kind": "number" | "category" | "date", "value", "options" }` for the form of `model_predict_one`.
- `score` is the value of `score_name` on the test rows. It is comparable only with a model that has the same `target`, `score_name` and `test_rows`.
- `curve` is `{ "positives", "negatives", "points": [limit, correct alarms, false alarms][] }` for a target with two classes. It has a maximum of 100 points, and the highest limit is first.
- `settings` has the final settings of the algorithm, the seed and the version of scikit-learn.
- `checks` has `{ "created_at", "dataset_name", "version_number", "result": { "level": "stable" | "watch" | "changed", "metrics", "table", "conclusion", "notes" } }`, newest first.

### Flow

```json
{
  "inputs": { "<datasetId>": ["<datasetId>"] },
  "runs": [
    {
      "dataset_id": "string",
      "scheduled": false,
      "status": "completed | unchanged | failed | skipped | cancelled",
      "attempts": 1,
      "row_count": 2010,
      "message": null,
      "changes": [{ "change": "type", "column": "total", "from": "Int64", "to": "String" }],
      "started_at": "2026-12-26T03:40:35Z",
      "finished_at": "2026-12-26T03:40:36Z"
    }
  ],
  "schedule": { "every": "day", "time": "08:00", "weekdays": [1, 2, 3, 4, 5] },
  "next_at": "2026-12-28T13:00:00Z"
}
```

- `inputs` has the datasets that each dataset reads.
- `runs` has the newest record first. `changes` has the columns that the source changed: `added`, `removed` or `type`.
- A `Schedule` is `{ "every": "minutes", "minutes" }` or `{ "every": "day", "time", "weekdays" }`. The time is local. Monday is 1 and Sunday is 7.
- The backend starts the scheduled refreshes while the app is open. A time that passed while the app was closed gives one refresh.

## Events

The backend sends these events to the webview. Events only update the UI. The `jobs` table keeps the job state.

| Event | Payload | When |
| ----- | ------- | ---- |
| `job:started` | `Job` | A job leaves the queue and starts. |
| `job:progress` | `Job` | A running job reports a new step. |
| `job:completed` | `Job` | A job ends without an error. |
| `job:failed` | `Job` | A job ends with an error. `error_code` and `message` tell the cause. |
| `job:cancelled` | `Job` | A job stops after a `job_cancel`. |
| `dataset:created` | `{ "project_id", "dataset_id" }` | An import job registers a dataset. |
| `assistant:action` | `{ "time", "project_id", "project", "text", "detail", "error" }` | A call of the assistant ends. |
| `assistant:cell` | `{ "project_id", "source", "ok", "milliseconds", "outputs" }` | The assistant ran a cell of Python. The window adds it to the notebook. |

At start, the app marks the jobs of the previous run that did not finish as `failed` with `INTERNAL_ERROR`.

## Error format

```json
{
  "code": "INVALID_FILE_FORMAT",
  "message": "The selected file format is not supported.",
  "trace_id": "019..."
}
```

- `code` is a stable value of `ErrorCode` (`crates/domain/src/error.rs`). Do not rename a code.
- `message` is safe to show to the user. For `INTERNAL_ERROR`, the message is always "An internal error occurred."
- `trace_id` is a UUID v7. The backend logs each error with its `trace_id`. Read `docs/development/logging.md`.
- Paths, credentials and backtraces never go to the frontend.
- The frontend converts an unknown error or an invalid response into `INTERNAL_ERROR`.

## Error codes

`PROJECT_NOT_FOUND`, `DATASET_NOT_FOUND`, `INVALID_FILE_FORMAT`, `FILE_ACCESS_DENIED`, `IMPORT_FAILED`, `SCHEMA_INVALID`, `STORAGE_ERROR`, `JOB_NOT_FOUND`, `JOB_CANCELLED`, `VALIDATION_FAILED`, `INTERNAL_ERROR`, `WORKER_UNAVAILABLE`, `AI_PROVIDER_ERROR`, `SOURCE_UNAVAILABLE`.

`VALIDATION_FAILED` means that the user input is not valid. The message tells the user what to correct.

## Notebook cells

A `Cell` of `notebook_run` has one of these forms:

- `{ "kind": "python", "code" }`: a maximum of 200 000 characters.
- `{ "kind": "sql", "datasetId", "steps", "variable" }`: runs the recipe, and its rows become the variable.
- `{ "kind": "save", "variable", "name" }`: saves a DataFrame as a table.

A `CellOutput` has one of these forms:

- `{ "type": "text", "stream": "stdout" | "stderr", "text" }`. A cell writes a maximum of 100 000 characters.
- `{ "type": "table", "columns", "rows", "total_rows", "total_columns" }`: the first 200 rows and 100 columns.
- `{ "type": "image", "data" }`: a PNG image in Base64. A maximum of 20 images and 8 MB for each image.
- `{ "type": "error", "name", "message", "line", "trace" }`. `line` is the line of the cell, or `null`.

`variables` has `{ "name", "kind", "detail", "table", "columns" }`. `table` is `true` if the user can save it.
`saved` has `{ "name", "path" }` for each table that the code saved. The frontend imports the file, or refreshes the table that has this file as its source.
