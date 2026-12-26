# Stage 21 acceptance

This page maps each acceptance criterion of Stage 21 (`docs/specifications/professional-evolution.md`, section 11) to its proof.
Run `cargo test --workspace` and `pnpm --filter @datara/desktop test` to repeat the automated proofs.

## Criteria

| # | Criterion | Proof |
| - | --------- | ----- |
| 1 | A project file gives equal values in the tables, the versions and the documents. | `a_web_address_refreshes_and_its_project_goes_to_another_computer`, `a_project_opens_again_as_a_new_project` and the manual test. |
| 2 | A project opens two times, and a change in one copy does not change the other. | `a_project_opens_again_as_a_new_project` |
| 3 | A cut file, a changed file or a path outside the project gives a clear message and leaves nothing. | `a_damaged_file_leaves_nothing` |
| 4 | The copy of all the projects makes a file for each one. | `a_copy_of_all_the_projects_makes_a_file_for_each_one` and the manual test. |
| 5 | A damaged metadata database opens from its last copy, and Datara tells it. | `a_damaged_database_opens_from_its_last_copy`, `App.test.tsx` |
| 6 | Nested JSON records give a column for each value, and a code keeps its zeros. | `records_give_a_column_for_each_value`, `other_forms_give_the_same_table` |
| 7 | A web address becomes a table, and a refresh gets the new data with the same steps. | `a_web_address_refreshes_and_its_project_goes_to_another_computer` and the manual test. |
| 8 | A web page that is not a data file gives a message with the cause. | `an_address_without_a_file_tells_the_cause` and the manual test. |

## Manual test

The test used the application in development mode on Windows 11.

| Action | Result |
| ------ | ------ |
| Copy the ten projects of the application to a folder | Ten `.dtr` files in 1.3 seconds |
| Open each file, and compare it with its project by script | The first 500 rows of the 50 versions, the details, the reports, the notebooks and the list of models are equal |
| Use a trained model in a copy | "This project does not have the file of the model. Train the model again to use it." |
| Refresh the tables of three copies | The files of the same computer refresh. A table of the notebook asks for its file. |
| Read a CSV from the page of GitHub | 7 columns with the correct types |
| Read a shared Google sheet | 30 rows, with the name of the sheet |
| Read the World Bank service for four countries, import and refresh it | 264 rows and 10 columns. The refresh says "No new data". |
| Read a GeoJSON file of earthquakes | One row for each earthquake |
| Enter a web page, an unknown server, a private sheet and a file that does not exist | A message with the cause for each one |

## Problems that the tests found

- A trained model of a copied project gave "An internal error occurred". Now Datara asks for a new training.
- A copied project could not refresh a database table, because the other computer has another connection. Now Datara uses the connection with the same name.
- The answer of the World Bank has the facts first and then the records. Datara showed the two parts as one table. Now it shows the records.
- The **Flow** view called a web address a file.

## Limits

- The script used the commands of the application to open and save the files. The windows of the system that ask for a path have automated tests with a false window only.
- The project file has no trained models and no schedule.
- The daily copy has the metadata and not the data of the tables.
- An address with a key or a session needs the notebook.
- A web address gives the complete file on each refresh. There is no incremental read.
- The updates of the application have no signature. This needs a private key that only the owner of the project can make.
