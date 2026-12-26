# Security

This page tells what Datara protects, how it does it, and what it does not do.

## Data that leaves the computer

| Feature | Data | Destination |
| --- | --- | --- |
| AI Analyst | The question, the column names and types, the row count and the profile statistics. The statistics can include frequent values and the smallest and largest values. Never the rows, and never a value of a column with personal data. | The provider that the user selects, only when the user asks a question: OpenRouter, the Anthropic API, or Ollama on the same computer |
| AI plan of an analysis | The question, the column names and types, the row counts, the profile statistics, the quality issues, the measures and the relationships of all tables. The frequent values are only values that occur two or more times. Never the rows, and never a value of a column with personal data. | The provider that the user selects, only when the user selects **Make a plan** |
| AI conclusions | The question, and the groups and the values of the charts of the plan. Never the rows, and never a chart with groups of personal data. | The same provider, only when the user creates the dashboard with **Write the conclusions too** |
| AI ideas of a research | The question, the column names and types, the row count, the profile statistics and the quality issues of one table, the results of the earlier tests, and the earlier ideas with their errors. The frequent values are only values that occur two or more times. Never the rows, the result of a SQL query, or a value of a column with personal data. | The provider that the user selects, only when the user asks for ideas |
| AI conclusions of a research | The question and the results of the tests. Never a test with a column of personal data. | The same provider, only when the user selects **Write the conclusions with AI** |
| AI Analyst, list of models | No user data | OpenRouter, only when the user selects it and has a key |
| Database connections | The query, the user name and the password. The rows come from the server to this computer. | The server that the user entered, only when the user connects, sees a table, imports it or refreshes it |
| Web addresses | The address that the user entered. No user data. | The server of the address, only when the user enters it or refreshes the table, also with a schedule |
| Packages of the notebook | The name of the package. | PyPI, only when the user selects **Install** in **Packages** |
| Code of a notebook | What the code of the user sends. Datara does not control it. | The addresses in the code, only when the user runs the cell |
| First run of the Python Worker | No user data. It downloads Python, if the computer does not have it, and the locked packages. | GitHub and PyPI |

No other feature uses the network. Datara has no telemetry and no auto-update.

## Personal data

Datara looks for emails, phones, identity documents, payment cards, IP addresses, names of persons, addresses and dates of birth. It reads the names of the columns in Spanish and in English, and the frequent values of the profile. The search can fail, so the user can mark a column in **Data > Dictionary**.

The step **Hide personal data** replaces the values with codes or asterisks:

- The code comes from a hash of the value and the ID of the project. The exported reports do not contain this ID.
- **Caution:** a person with the project folder can try values and find the one of a code. The codes protect a report, not the project folder.
- The file of the user and the versions before the step keep the original values on this computer.

## Project files

A `.dtr` file can come from another person. Datara runs nothing of its content.

- Datara checks the hash of each data file, and it refuses a path outside the project. A damaged file leaves nothing on the computer.
- The file has no trained models, because a saved model can run code. It has no passwords, and the home folder of the user shows as `~`.
- **Caution:** the file has all the versions of the tables, also the values before **Hide personal data**.
- **Caution:** the file has the complete web addresses. If an address contains a key, the other person can read it.
- **Caution:** a refresh reads the sources that the project names. Look at the sources in the **Flow** view before you refresh a project of another person.

## Code of a notebook

**Caution:** the code of a cell runs with your permissions. It can read and delete your files, and it can use the network. Do not run a notebook that you did not read.

- Datara runs a cell only after an action of the user. It does not run code when you open a project or a `.ipynb` file.
- The process opens no network port. It ends when Datara closes, also in the middle of a cell.
- Datara shows the outputs as texts, tables and images. It never shows HTML of a notebook, so an output cannot run a script in the app.
- A package of PyPI can have code that attacks the computer. Datara tells this before each installation.

## Controls

| Risk | Control | Proof |
| --- | --- | --- |
| The web page runs strange code | The CSP permits only the scripts of the app. The window has only the core, open and save permissions. | `tauri.conf.json`, `capabilities/default.json` |
| The web page writes any file | Each export command checks the full path and the extension. The chart and report commands also check the content. | IPC tests in `commands/visuals.rs` and `commands/imports.rs` |
| Personal data goes to an AI provider | Datara leaves out the values of the columns with personal data. Before the conclusions, it makes the profile of each new version. If the profile fails, it sends nothing. | `personal_data_stays_out_of_the_ai_and_can_be_hidden`, `ai.test.tsx` |
| A model writes code that causes damage | Datara never runs the Python code of a model. It adds the code to a notebook, and the user reads it and runs it. A query can only read the tables of the project. | `research.test.tsx` |
| An API key leaks | Each key stays in the credential store of the operating system. No command returns it. | `the_ai_analyst_gets_a_summary_without_rows` |
| A password of a database leaks | The password stays in the credential store of the operating system. It goes to the worker through `stdin`. No command, log or error text has it. Another server or user needs the password again. | `only_a_connection_that_works_is_saved`, `a_query_of_a_server_is_imported_and_refreshed`, `test_an_error_of_the_driver_has_no_password` |
| A query changes a database | The worker accepts one `SELECT` query. The transaction is read-only where the server permits it, and it always ends with a rollback. | `test_databases.py` |
| A false server gets the password | A new connection encrypts and checks the certificate. The user can change this, and the screen tells the risk. A server on the same computer needs no encryption. | `database.test.tsx` |
| A package name becomes an option of the installer | Datara accepts a name with an optional version, and nothing more. | `only_the_name_of_a_package_goes_to_the_installer` |
| A package of the user changes the statistics or the models | The packages of the user are in their own folder. Python reads it last, and only in the notebook. | `test_a_long_output_has_a_limit_and_a_package_of_the_user_comes_last` |
| An opened notebook runs a script in the app | The app shows Markdown as its own elements, and HTML as text. | `notebook.test.tsx`, `files.test.ts` |
| A plugin attacks the computer | WebAssembly with no imports, a memory limit and a fuel limit (ADR-014). | `a_plugin_cannot_use_the_computer_or_run_without_end` |
| A plugin id leaves its folder | The id has only lowercase letters, digits and hyphens. | `a_manifest_with_unsafe_fields_is_refused` |
| An import changes a database | SQLite databases open read-only. A table name must be in the schema. | `reads_tables_and_views_with_their_types` |
| A project file writes outside its folder, or its data changed | Datara accepts only the paths of the versions of the tables, and it compares the hash of each file. | `a_damaged_file_leaves_nothing` |
| A web address gives a page or a very large file | Datara accepts only `http` and `https`, refuses a page, and stops at 2 GB. It refuses an address with a password. | `an_address_without_a_file_tells_the_cause` |
| A damaged list of projects loses the work | Datara makes a daily copy and keeps seven. It keeps the damaged file too. | `a_damaged_database_opens_from_its_last_copy` |
| A report runs a script | The report escapes its text, keeps only PNG images and has a CSP. | `report.test.ts` |
| A dependency has a known fault | The CI runs `cargo deny check` and `pnpm audit`. | `.github/workflows/ci.yml` |

## Release files

Each release from v1.0.0-beta.1 has these files:

- The installer.
- `SHA256SUMS.txt`, the hashes of the other files.
- `sbom.spdx.json`, the list of dependencies (SBOM).
- `json-lines.wasm`, the example plugin.

To check a file, compare its hash with the line in `SHA256SUMS.txt`:

```powershell
Get-FileHash .\Datara_1.0.0_x64-setup.exe -Algorithm SHA256
```

## Known limits

- The installer has no code signature. Windows SmartScreen shows a warning. A certificate is necessary.
- The Python Worker is a separate process, not a sandbox. It runs only the code of Datara and the locked packages.
- The data folder has no encryption. Use the disk encryption of Windows.
- Use a user of the database that can only read. A `SELECT` query can call a function of the server that changes data, and Datara cannot see that.
- A cancel does not stop a conversion that runs. The fuel limit stops a plugin.

## Report a fault

Open a private security advisory in the GitHub repository. Do not open a public issue.
