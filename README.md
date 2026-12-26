# Datara

Discover what data holds. Open a CSV file, analyze it and make a dashboard with goals.

Datara is a free, local-first desktop app for data analysis. Its views work like the views of Power BI and Tableau. Stack: Tauri 2, Rust, React, TypeScript.

Status: beta of version 1.0. Stages 0 to 13 of `docs/specifications/functional-technical-spec.md` are complete, and also stages 14 to 21 of `docs/specifications/professional-evolution.md`. That document tells which functions are complete, partial or future, and the next stages.

## Functions

- Import CSV, TSV, Excel, JSON, Parquet and SQLite files, and the ones in a ZIP file. Plugins add more file types.
- Read a file, a JSON service or a shared Google sheet from its web address, and refresh it.
- Connect to PostgreSQL, MySQL, SQL Server and Oracle. Import a table or a query, and refresh it with the new rows only.
- Save a complete project in one `.dtr` file, and open it on another computer. Copy all the projects to a folder.
- Set quality rules for a table. A rule can stop a refresh, and then the table keeps its last data.
- Write a data dictionary, see the origin and the uses of each column, and hide personal data with codes.
- Give a report with a cover, conclusions, the method, the sources and the limits. Datara writes the method from the real steps.
- See the flow of the data from the sources to the tables. Refresh all of it in the correct order, or schedule it. Datara keeps a record.
- Clean and transform data with buttons, formulas or SQL. Each result is a new version.
- Get the best correction for each problem, with the reason. Split a column of names, parts or lists with a preview.
- Connect tables in a model. Write measures with DAX or Excel formulas.
- Make a quick report with goals, or drag fields to a page. Export HTML, PDF, PowerPoint or images.
- Start from a template for sales, finance, marketing, operations or people. Datara finds the columns and makes the measures and the charts.
- Compare with the year before, open the levels of a chart, show countries or points on an offline map, and get an alert when a value crosses a limit.
- Write a question and get hypotheses. Datara tests the ones that you select, and tells which relations can be chance.
- Ask a question, and get the statistics method, the size of the effect and its limits. Datara also makes forecasts, simulations and A/B tests.
- Write Python and SQL in a notebook with all the tables of the project. Save a result as a table, and open or export Jupyter files.
- Work in a Kaggle competition: download the data, check the submission, send it or the notebook, and see the scores.
- Let an assistant with MCP, for example Claude, work in your projects while you see the changes.
- Mark a project as private. Its data then go only to an AI model on your computer.
- Make a complete machine learning notebook from a template: 14 models or more, the search of settings, the test and the explanation.
- Let Datara recommend what to predict, compare the models and tell you if you can use the best one. It also finds segments and unusual rows.
- Read why a model gives an answer, select its limit by the cost of its errors, and check it with later data.
- Follow the guide from a question to a verified report. Datara finds the tables in a disordered file, and it recommends the corrections and the charts.
- Let an AI model propose the complete analysis. Datara runs each item on your data, and you approve it.
- Ask the AI Analyst. Use a free OpenRouter model, a local Ollama model, or your own Anthropic API key. The AI Analyst is optional.

The installer includes `uv`, which prepares Python for the statistics, the models, the notebooks and the databases. The first use downloads Python and its packages one time. No part of Datara needs a paid service. All data stays on your computer. Read `docs/security/README.md` for the functions that use the network.

Read `docs/guide/README.md` to make your first dashboard.

## Development

Read `docs/development/setup.md`. Read `docs/architecture/overview.md` for the repo structure. Read `docs/adr/` for the architecture decisions.

## Branches

- `master`: stable code only. Receives PRs from `develop`.
- `develop`: default branch. Receives PRs from `feat/*`, `fix/*`, `chore/*`, `docs/*`.

Do not push directly to `develop` or `master`.

## Releases

We create a release only when a group of commits adds real value for users. Read `docs/development/release-policy.md`.
