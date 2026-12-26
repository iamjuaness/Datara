# Stage 27 acceptance

This page maps each acceptance criterion of Stage 27 (`docs/specifications/professional-evolution.md`, section 17) to its proof.
Run `cargo test --workspace` and `pnpm test` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | An MCP client lists the tools, imports a file, cleans it and trains a model. | `an_assistant_imports_cleans_asks_and_exports`, `an_assistant_tests_an_idea_trains_a_model_and_runs_python`, and the manual test below |
| 2 | With the option off, the assistant gets a message that tells how to turn it on. | `app_with_assistant` checks this message before each test. `a_closed_window_gives_a_message_that_helps` checks the message without a window. |
| 3 | A private project gives only the structure of its tables. | `an_assistant_gets_only_the_structure_of_a_private_project`: the nine other tools refuse the project |
| 4 | The window shows the change without a reload. | `assistant.test.tsx`, and the manual test below |

The tests of `imports.rs` use the real named pipe and the real Python Worker.
`the_examples_of_the_tools_are_correct_calls` reads each example of `tools.json` with the types of the engine.

## Protocol

The server speaks the version 2026-07-28 of MCP, which has no `initialize`. It also speaks the versions from 2024-11-05 to 2025-11-25.

## Security

- The app opens no network port. The assistant process and the window use a named pipe.
- The pipe has a new random name at each start. Only the user can read the file with the name.
- Windows lets another user read a pipe, but not write to it. So another user cannot make a call.
- No tool deletes a project, a table or a model, and no tool sends data to the internet. The exception is Python code, which has its own option.

## Manual test

The test used the development app on Windows 11 and a small MCP client that starts `datara-desktop.exe mcp`, like Claude does.
The data were a made ZIP file with two CSV files.

| Step | Result | Time |
| ---- | ------ | ---- |
| Call with the option off | The message tells to turn on **Let an assistant use Datara**. | 0 s |
| `create_project` | The start page shows the project without a reload. | 0 s |
| `import_file`, first without and then with `parts` | The names of the two files, then a table with 404 rows. The **Data** view shows it. | 0.3 s |
| `describe_table`, `apply_steps` | Four problems. Then the version 2 with 400 rows, and the three steps in **Applied steps**. | 0.2 s |
| `run_test`, `train_model`, `predict_table` | A correlation of 0.95. A model with an F1 score of 0.89 in the test. The version 3 with the predictions. | 17 s |
| `run_python` with a chart and a table | The assistant gets the image and the table. The notebook **Assistant** shows the cell. | 4 s |
| The same project as private | Only the names and the types of the columns | 0 s |

## Limits

- The program of a release answered the MCP client while no window was open. The test did not use that program with a window.
- The test did not use Claude. The protocol is the one of the specification.
- A cell of Python has no job. If the assistant stops waiting, the cell continues, and its output is in the notebook.
- If the project is not open in the window, a cell is only in the list of actions.
