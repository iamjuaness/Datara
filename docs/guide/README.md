# User guide

This guide takes you from a CSV file to a dashboard with goals. You need no account and no API key.

## Make your first dashboard

1. Open Datara.
2. Drop a CSV, Excel or JSON file on the start page. Datara finds the encoding, the delimiter and the column types.
3. Look at the preview, then select **Import**.
4. In the quick report window, look at the measure, the date and the groups that Datara selected.
5. Type a goal for each month, quarter or year.
6. Select the button to make the report.

The report has three pages:

- **Overview**: the total, the progress to the goal, the trend, the groups and a text with the main facts.
- **Goals**: the percent of the goal for each period.
- **Details**: a matrix, a table and the distribution of the values.

To change a visual, select it. Then drag fields to the wells of the **Visualizations** pane.
For sales, finance, marketing, operations or people, a template gives more. Read [Start from a template](#start-from-a-template).
To share the report, select **Home > Export**. Read [Give the report to another person](#give-the-report-to-another-person).

No data now? On the start page, select **Open the sample project**. It has the orders of a shop with the usual problems, and it works without internet.

## Work in the lab

A project opens in the **Lab** view. It shows the complete analysis in one place.

| Part | What it shows |
| --- | --- |
| The question | What you want to know. Select it to change it. |
| The phases | The state of **Sources**, **Prepare**, **Explore**, **Model** and **Conclude**. Select a phase to go there. |
| **Next actions** | A maximum of three actions, each one with its reason and a button that opens the correct place |
| **Journal** | What happened in the project |
| **Problems** | The quality rules that fail and the active alerts |
| **Conclusions** | The conclusions and the findings of the report, with a link to the chart, the test or the model |

### Read and write the journal

Datara writes each import, change, test, model and refresh in the journal. Each entry has its date, its author and its reason, if Datara knows the reason.
The author is you, Datara, the AI or the assistant.

1. To write a decision or something to remember, select **Add a note**.
2. To see only one type of entry or one author, use the list next to the button.

You can change and delete your notes. The other entries are facts, so they stay.
The journal keeps 2,000 entries. The oldest refreshes go first, then the oldest entries.
To give the journal to the reader of the report, select **Add the journal** in the export window.

### Continue later

Datara saves the steps that you did not apply. The title bar shows **Steps not applied** until you apply or discard them.
In the **Data** view, **Undo** and **Redo** work for the steps. After **Apply changes**, **Undo** gives the earlier steps, and you can apply them again.
Datara keeps the list of the undo only while the project is open.

### Use the keyboard

Press **Ctrl+K** to search a view, a table, a page of the report, a notebook or an action. Use the arrows and **Enter** to open it.
Press **Ctrl+1** to **Ctrl+9** to open a view. Press **?** to see all the shortcuts.
The shortcuts do not work while you type.

## Decide about a suggestion

Datara shows each suggestion as a card, in the **Guide** view and in the **Profile and quality** tool.
The card tells what the step does, who proposed it, and why. The reason has the numbers of the column.

1. Select **Preview and change** to see the cells before and after the step.
2. To change the step, select **Change the step**. Change the method, the groups or the values.
3. For blanks, read the groups that Datara proposes. The percentage tells how much of the column the groups explain.
4. Select **Apply** to save the step as a new version.
5. To refuse the suggestion, select **Dismiss** and write the reason.

Nothing changes before you apply. The journal keeps the proposal, your change and the reason.
A dismissed suggestion does not come back for the same data.

If an assistant or a schedule changes a table after you started your steps, Datara does not apply them.
The **Data** view asks you to replace the newer steps with yours, or to discard your steps.

## Follow the guide

The **Guide** view has the steps of a data analyst, and it shows which steps are complete.

| Step | What you do | What Datara does |
| --- | --- | --- |
| **Ask** | Write the question | Suggests questions that your data can answer |
| **Get data** | Open files, connect to a database or paste a table | Finds the tables between titles, notes, totals and figures |
| **Clean** | Select the corrections | Finds the problems, gives the reason, and shows the rows before and after |
| **Connect** | Check the relationships | Finds the equal keys of two tables, and the rows without a match |
| **Explore** | Add the charts that you want | Recommends charts, with the question that each one answers |
| **Report** | Type a goal | Makes the pages and writes the findings |
| **Check** | Read or copy the process | Runs the steps again, and shows the rows after each step and each calculation |

You can go to any step at any time. Each step also has its own view with all the tools.

### What Datara recommends when it cleans

- A text such as `N/A` or `?` becomes a blank, because Datara counts it as a value.
- A column of numbers with a unit, for example `12 kg`, becomes a number column.
- For blanks, the first option is the best for the data: the mean, the median, the most frequent value, the text **Unknown**, or no column.
- A full name can become the columns **Nombre** and **Apellido**. Select one or two surnames.
- A list, for example `Action, Comedy`, can become one row for each part.

Datara marks a correction as **Recommended** only if it is safe. Read the reason of the other corrections before you select them.

### Import a ZIP file

1. Select **Get data**, or drop the ZIP file on the window. Datara shows the files that it can read.
2. Clear the files that you do not need, and select **Continue**.
3. Examine the first file. Then select **Import all** to import the other files too.

**Import all** finds the delimiter and the table of each file. To examine each file, select **Import** in place of **Import all**.
Files with the same name get the name of their folder, for example `train_VS` and `test_VS`.
The project keeps a copy of the files, so a refresh can read them again. Datara does not read a ZIP file with a password.

### Organize a file by hand

Open the **Data** view and select a table.

- To remove rows, select them by their numbers. Hold Ctrl or Shift to select more rows. Then select **Remove rows**.
- To use the values of the first row as names, select **First row as names**.
- To remove or rename a column, open the menu of the column.
- To divide a column, select **Split column…** in its menu. Datara suggests how, and it shows the first rows.
- To join two columns, select **Merge with** in the menu of the first one.
- To correct some values, select **Correct values…** and write one correction in each line, for example `Calli → Cali`.
- To see all the steps, select **Add step** in **Applied steps**. Type a word in **Find a step**, for example `mean` or `pivot`.
- To change a step, select its pencil in **Applied steps**.
- To go back, remove the step from **Applied steps**. The source file never changes.

### Fill blanks with the value of a group

For a column of whole numbers, **Round to a whole number** gives the nearest number: a mean of 3.99 is 4. Without it, Datara removes the decimals. A saved step stays as you saved it.

A mean of the complete column can be wrong for some rows. This procedure uses the mean of similar rows, for example by gender and age.

1. Open the menu of the column and select **Fill blanks > A value, or by group…**.
2. In **Fill with**, select **The mean**.
3. Below **Use the value of the same group**, select the column of the gender.
4. Select **Add ranges of a number column**. Select the column of the age and write the limits, for example `18, 30, 45, 60`.
5. Select what a group without values gets: the value of the complete column, or a blank.
6. To know later which cells Datara filled, write a name in **Column that marks the filled cells**.
7. Select **Add step**.

### Correct outliers

Select **Correct outliers…** in the menu of a number column. Examine an outlier before you remove it, because it can be a correct value.

| Method | Use it when |
| --- | --- |
| Interquartile range | You do not know the form of the values. This is the usual method. |
| Z-score | The values have the form of a bell. |
| MAD | The column has many outliers. |
| Percentiles | You want to change the ends of the values. This method always finds outliers. |

Datara can remove the row, change the value to the limit, make it blank, or mark it in a new column.

### Merge two tables

The form of **Merge with another table** shows how many rows have a match before you add the step.
If the other table has a key more than one time, the merge repeats rows. The form tells it, because a sum then counts the same row again.
To find the rows that have no pair, select **Rows without a match** in **Keep**.

### Split a table

1. Open the menu of the table and select **Split the table…**.
2. Select how to split it:
   - **Train and test** makes two random parts, for a model. The same seed gives the same parts.
   - **One table for each value of a column** makes a maximum of 20 tables.
   - **Before and from a date or a number** makes two tables. The limit goes in the second one.
3. Examine the number of rows of each table, and change the names.
4. Select **Make 2 tables**. The first table does not change.

If one of the tables fails, the dialog tells the cause. **Try the failed tables again** does not make the other tables again.

## Read a database

Datara reads PostgreSQL, MySQL, MariaDB, SQL Server and Oracle. It never writes in them.

Ask the owner of the database for a user that can only read.

1. In the **Data** view, select **Database**. In an empty project, select **Connect to a database**.
2. Select the type, and type the server, the database, the user and the password.
3. Select **Connect**. The first time, Datara prepares Python, and this can take some minutes.
4. Select a table. Datara shows its first rows.
5. To read less data, change the query and select **See the first rows**.
6. Select what each refresh does, then select **Import**.

| On each refresh | Use it for |
| --- | --- |
| Read all the rows | A small table, or a table where rows disappear |
| Read the new rows | A table that only gets new rows, for example a log |
| Read the new and changed rows | A large table with a date of the last change and an identifier |

Datara does not see the rows that the server deleted. To remove them, open the menu of the table and select **Refresh all the rows**.

If the connection fails because of a certificate, ask the owner of the server for a correct one. On a network that you trust, you can select another option in **Security**.

## Read a web address

Datara reads the file at an address and refreshes it as any other source.

1. In the **Data** view, select **Web**. In an empty project, select **Read a web address**.
2. Paste the address and select **Continue**.
3. Look at the preview, then select **Import**.

| Address | Example |
| --- | --- |
| A data file | `https://example.com/sales.csv` |
| A service that answers with JSON | `https://example.com/api/sales?year=2024` |
| A Google sheet or a file of Google Drive | Copy the link of the browser. Share it first with all the persons who have the link. |
| A file of GitHub or Dropbox | Copy the link of the page of the file |

A refresh reads the address again and applies the same steps. The **Flow** view can repeat it.

**Caution:** Datara saves the complete address in the project. Do not use an address that contains a key.
For a service with a key or a session, use Python in the notebook and save the result as a table.

### JSON files

Datara makes one column for each value. A value inside another record gets a name with a dot, for example `client.city`.
A list inside a record stays as text in one cell. If the file has more than one list of records, select one in **List of records**.
A code such as `05001` keeps its zeros.

## Move a project to another computer

A project file has the extension `.dtr`. It has the tables with all their versions, the steps, the relationships, the report, the notebook, the rules and the dictionary.
It also has the lab: the question, the journal and the steps that you did not apply.

1. Open the project and select the **Save the project as a file** button at the top left. On the start page, use the menu of the project.
2. Copy the `.dtr` file to the other computer.
3. On the start page, select **Open a project file**. You can also drop the file on the window.

Datara always makes a new project. It never changes another project.

These parts are not in the file:

- **The connections and their passwords.** Make a connection with the same name on the new computer. The refresh then uses it.
- **The files that you imported.** The data are there, but a refresh needs the file in the same folder.
- **The files of the notebook.** Run the cells again before you refresh a table that the notebook made.
- **The trained models.** Their results are there. To use a model again, train it again, because a saved model can run code.
- **The schedule and the record of the refreshes.**

**Caution:** the file has all the versions of the tables, also the values before **Hide personal data**. It has your notes too. To share only the results, export the report.

### Keep a copy of your work

On the start page, select **Copy all the projects** and select a folder, for example on another disk. Datara makes one `.dtr` file for each project, with the date in its name.

Datara also copies its list of projects one time each day and keeps the last seven copies. If the list is damaged, Datara opens the last copy and tells you its date.
**Caution:** this daily copy does not have the data of the tables. Use **Copy all the projects** to protect the data.

## Set quality rules

A rule tells what the data must meet. For example: the order number is in one row only, or the data are of the last 7 days.

1. In the **Data** view, select **Quality rules**.
2. Select a rule, a column and its values. Then select **Add rule**.
3. Read the result. Datara counts the rows that fail and shows examples.
4. Select **Stop the refresh** for the rules that are necessary for the report.

A rule never changes the data. When a rule stops a refresh, the table and the report keep their last data.
The list of tables shows the tables with rules that fail. The **Check** step of the guide shows all the results.

## Explain the data and hide personal data

The dictionary tells other people what each column means.

1. In the **Data** view, select **Dictionary**.
2. Write what the table is and what each column means. Include the unit, for example "in dollars".
3. Look at the columns that Datara marks as personal data. If a mark is wrong, change it in the list.
4. To hide a column with personal data, select **Hide**. Then select **Apply** in the ribbon.

| Option | Result | Use it for |
| --- | --- | --- |
| Replace with codes | `ana@example.com` becomes `#7rnx85wdzg2z` | A column that joins two tables or that you count. Hide it in the two tables. |
| Replace with asterisks | `3001234567` becomes `***4567` | A column that a person must recognize |
| Remove the column | No column | A column that the analysis does not need |

The dictionary also shows where each column comes from, and the measures and charts that use it.
The **Data** pane of the report shows a description when you keep the pointer on a field.

**Caution:** your file and the earlier versions of the table keep the original values. Do not give the project folder to another person.

## Start from a template

A template makes the report of an area: the measures, two pages of charts, and the filters.

1. In the **Report** view, select **Home > Templates**. Then select the area.
2. Select the table with the rows, for example one row for each order.
3. Read the column that Datara selected for each datum. Datara finds it by its name, in English or in Spanish.
4. Correct the columns that are wrong. Select **Not in this table** for a datum that you do not have.
5. Select **Make the report**.

| Area | The table needs | More columns give more charts |
| --- | --- | --- |
| Sales | An amount | Date, order, customer, category, product, country, units, cost or profit |
| Finance | An income, an expense, or an amount with its type or its sign | Date, account, department, budget |
| Marketing | Two of these: cost, impressions, clicks, conversions | Date, channel, campaign, revenue, audience |
| Operations | Units, a date or a time | Defects, promised date, finished date, line, status, place |
| People | A department, a job, a salary or a date | Employee number, who left, age, satisfaction, gender |

Datara makes no chart for a datum that the table does not have.
The pages and the measures are normal. You can change or remove each one.

## Compare with the year before

- **KPI**: open **Format > Comparison**. Select the period before, or the same period of the year before.
- **Column, bar, line and area**: put a date on the axis. Then select **Compare with the year before** in **Format**.
- **Table**: open the menu of a value, then select **Show value as > Percent change from the year before**.

If the last period is not complete, Datara compares the same days and tells you. A period without data before it has no change.
The filters on the date move with the comparison. If you select 2024, the comparison reads 2023.

## Go from the total to the detail

- **Levels of a chart**: put two to five fields on the axis, for example year, quarter and month. Double-click a mark to open it, or use the menu above the chart. The names above the chart take you back.
- **Levels of a date**: open the menu of a date on the axis, then select **Levels: year, quarter, month, day**.
- **Matrix**: put two or more fields in the rows. Each group has a subtotal, and you can close it. A subtotal reads the data again, so it is also correct for a ratio.
- **Another page**: select a mark. At the bottom of the window, select **Open the mark on another page**. The page shows only the rows of that mark. Select **Back** to return.

## Show the data on a map

The map works without a connection.

- **Countries**: drag a column of countries to **Country**, and a number to **Values**. Datara knows the names in English, Spanish, Portuguese, French, German and Italian, and the ISO codes.
- **Points**: drag the columns to **Latitude** and **Longitude**. Use points for cities, stores or states.

The map names the places that it does not know. To correct a name, use **Replace values** in the **Data** view.

## Get a warning

1. Select a card, a KPI or a gauge.
2. Open **Format > Alert**. Select **Above a limit** or **Below a limit**, then type the limit.

The bell at the top of the window shows the active alerts in all the views. When new data cross a limit, Datara shows a notice.
Select an alert to open its page. Datara checks the alerts only while the project is open.

## Give the report to another person

1. In the **Report** view, select **Export**. Then select the type of file.
2. Write the title, the author and the conclusions. Write one conclusion on each line.
3. Write the limits that you know, for example "The data do not include the costs".
4. Select **Export**.

| Type | Use it for |
| --- | --- |
| PDF | A document that nobody changes |
| HTML | A file that opens in any browser without a connection |
| PowerPoint | A presentation. You can change the texts and the tables. The charts are images. |

The last pages have the method and the sources. Datara writes them from the real steps:

- the file of each table, and the rows after each step
- the results of the quality rules
- the calculation of each chart
- the dictionary
- the limits that Datara finds: blanks, removed rows, rules that fail and personal data

To add the journal of the project, select **Add the journal**. **Caution:** the journal has your notes. Read them before you give the report.

To export only the pages, remove the two check marks.

## Take the project to another tool

Use this to continue the work in a different program.

1. Select **Take the project to another tool** in the top bar.
2. Select the tool, the name and the tables.
3. Read the list **Not translated**. Make these parts again in the other tool.
4. Select **Choose folder and export** or **Choose file and export**.

| Tool | Result |
| --- | --- |
| Power BI | A project (`.pbip`) with the tables, the relationships and the measures. The report is empty. |
| Tableau | A data source (`.tds`) with CSV files. |
| Excel | One workbook with the tables, the dictionary and the applied steps. |
| Python and R | Two scripts that repeat the steps on the original data. |
| Quarto | A report (`.qmd`). |
| SQLite | One database. |
| Data files | One file for each table: CSV, Parquet, XLSX, Stata, JSON, JSON Lines, Feather or SQLite. |

Datara never replaces a folder. It adds a number to the name of the new folder.
A hidden column stays hidden.

**Caution:** the folder of the Python and R scripts has the original rows. These rows can have values that a later step removes. Do not share the folder if these values are private.

## Refresh the tables without your help

The **Flow** view shows where the data come from. The files, the servers and the web addresses are at the left. Each table is at the right of the tables that it reads.

1. Open the **Flow** view.
2. Select **Refresh all**. Datara reads each source, applies the steps, and calculates the tables in the correct order.
3. Read the result in each table. The pane at the right has the time, the rows and the reason of a failure.
4. To see the refreshes of one table only, select it.
5. To repeat the refresh, select **Schedule**. Select a period of time, or a time and the days.

| Result | Meaning |
| --- | --- |
| Refreshed | The table has new data |
| No new data | The source did not change, so there is no new version |
| Failed | The table keeps its last data. Read the reason. |
| Not refreshed | A table that this table reads failed |
| Columns changed | The source has a new column, lost a column or changed a type |

If a server does not answer, Datara tries again after 5 seconds and after 20 seconds.
Datara refreshes only while it is open. If a time passes while it is closed, Datara refreshes one time when you open it.
A scheduled refresh keeps the last ten versions that it made. Datara never deletes a version that you made.

## Let the AI do the work (optional)

Datara can ask a model for a plan of the complete analysis. The model proposes, and Datara calculates.

1. In the **Guide** view, select **Let the AI do it**.
2. Write the question. Include a goal if you have one, for example 40,000 each month.
3. Select a provider and a model. Ollama is free and runs on your computer.
4. Select **Make a plan**. You can open other views while the model works.
5. Read the plan. Datara ran each item on your data, and it shows the rows and the charts.
6. Remove the items that you do not want. If some items do not work, you can ask the model to correct the plan.
7. Select **Create the dashboard**.

Datara leaves out each item that does not work with your data, and it tells you why.
Datara also looks for each number of the conclusions in the results of the charts. It leaves out a conclusion without a number, or with a number that it does not find.
The check finds wrong numbers. It does not find a wrong interpretation, so read the text before you share it.

## Find your way from Power BI or Tableau

| Datara | Power BI | Tableau |
| --- | --- | --- |
| **Lab** view, **Guide** view | No equal | No equal |
| **Report** view | Report view | Dashboard and worksheet |
| **Data** view, **Applied steps** | Power Query | Data Source page and Tableau Prep |
| **Relationships** view | Model view | Relationships |
| **Flow** view | Lineage view, Scheduled refresh | Tableau Prep flow, Extract refresh |
| **Data > Dictionary** | Description of a column in the model | Description of a field in the catalog |
| **Export > PowerPoint presentation** | Export to PowerPoint | Download > PowerPoint |
| **SQL** view | No equal | Custom SQL |
| **Notebook** view | Python visual and script | No equal |
| **Analyze** view | Key influencers, Analytics pane | Analytics pane, Explain Data |
| Fields in the **Data** pane | Data pane | Data pane |
| Wells **X axis**, **Y axis**, **Legend** | The same wells | Columns, Rows, Color |
| **Slicer** | Slicer | Filter card |
| **Goal** | KPI | Reference line |
| **Templates** | Template app | Accelerator |
| Levels of the axis | Drill down | Hierarchy |
| **Open the mark on another page** | Drill through | Action that goes to a sheet |
| **Compare with the year before** | `SAMEPERIODLASTYEAR` | Year over Year Growth |
| **Alert** | Data alert | Data-driven alert |
| **Map** | Filled map, Map | Map |
| Measure | Measure (DAX) | Aggregate calculated field |
| Formula column | Calculated column | Row-level calculated field |
| Click on a mark | Cross-filter | Filter action |

## Do the same thing in three ways

| Task | Buttons or drag | Formula | SQL |
| --- | --- | --- | --- |
| Total for each group | Drag a number and a text column to a visual | `SUM([Sales])` | `SELECT Region, SUM(Sales) FROM orders GROUP BY Region` |
| Profit ratio | **Quick measure**, then change the formula | `DIVIDE(SUM([Profit]), SUM([Sales]))` | `SELECT SUM(Profit) / SUM(Sales) FROM orders` |
| Group of ages | **Data > New column** | `=IF([Age] >= 18; "Adult"; "Child")` | `SELECT *, CASE WHEN Age >= 18 THEN 'Adult' ELSE 'Child' END FROM people` |
| Two tables | **Merge tables**, or a relationship in **Relationships** | `RELATED(Customers[Region])` | `JOIN customers USING (customer_id)` |
| Fill blanks | **Fill blanks** in the menu of the column | `COALESCE([Age], 0)` | `COALESCE(Age, 0)` |
| Ranges of a number | **Make ranges…** in the menu of the column | `=IF([Age] < 18; "Under 18"; "18 or more")` | `CASE WHEN Age < 18 THEN 'Under 18' ELSE '18 or more' END` |

## Write formulas

The formula bar accepts the common part of DAX and of Excel.

- `[Column]` reads a column. `Table[Column]` reads a column of a table.
- Separate the arguments with `,` or with `;`.
- Function names of Excel in Spanish also work, for example `=SI([Edad]>=18; "Adulto"; "Menor")`.
- A division by zero gives a blank value.
- The bar suggests the functions and the columns while you type.

| Group | Functions |
| --- | --- |
| Summaries | `SUM`, `AVERAGE`, `COUNT`, `COUNTROWS`, `COUNTBLANK`, `DISTINCTCOUNT`, `MIN`, `MAX`, `MEDIAN`, `PERCENTILE.INC`, `STDEV.S`, `STDEV.P`, `VAR.S`, `VAR.P`, `CORREL`, `SUMX`, `AVERAGEX`, `MINX`, `MAXX`, `COUNTX`, `SELECTEDVALUE` |
| Filters | `CALCULATE`, `FILTER`, `ALL`, `ALLEXCEPT`, `SUMIF`, `SUMIFS`, `COUNTIF`, `COUNTIFS`, `AVERAGEIF`, `AVERAGEIFS`, `RANKX`, `RELATED` |
| Logic | `IF`, `IFS`, `SWITCH`, `AND`, `OR`, `NOT`, `ISBLANK`, `COALESCE`, `IFERROR`, `BLANK` |
| Math | `DIVIDE`, `ROUND`, `ROUNDUP`, `ROUNDDOWN`, `INT`, `FLOOR`, `CEILING`, `ABS`, `MOD`, `POWER`, `SQRT`, `EXP`, `LN`, `LOG`, `SIGN` |
| Text | `&`, `CONCATENATE`, `LEFT`, `RIGHT`, `MID`, `LEN`, `UPPER`, `LOWER`, `TRIM`, `SUBSTITUTE`, `SEARCH`, `FIND`, `CONTAINSSTRING`, `VALUE`, `FORMAT` |
| Dates | `YEAR`, `QUARTER`, `MONTH`, `DAY`, `WEEKDAY`, `WEEKNUM`, `HOUR`, `DATE`, `DATEDIFF`, `EDATE`, `EOMONTH`, `STARTOFMONTH`, `STARTOFQUARTER`, `STARTOFYEAR`, `TODAY`, `NOW` |

A measure can use two related tables, for example `DIVIDE(SUM(Sales[Total]), SUM(Goals[Goal]))`.
Datara counts each row of `Goals` one time, although many sales use it.
A goal with no sales is not in this measure. To see all the goals, put `SUM(Goals[Goal])` in its own measure.

Datara does not have the time intelligence functions of DAX, for example `TOTALYTD`, and does not have `USERELATIONSHIP`.
To compare with the year before, use the [options of the visual](#compare-with-the-year-before). For a total that grows, use **Show value as > Running total**.

## Analyze without a formula

Open **Analyze** and select a table.

- **Profile and quality** shows the blanks, the duplicates and the outliers of each column.
- **Research** proposes hypotheses for your question, and tests the ones that you select.
- **Statistics** answers a question about the table, and tells the method and its limits. The first run downloads Python and its packages.
- **Machine learning** recommends what to predict, compares the models and tells you if you can use the best one.

  Datara warns you when a column to learn from was calculated from the column to predict, or the opposite. The score of such a model can be false. Select **Remove these columns** before you train. The warning stays with the model.
- **Add to report** puts a result on the page **Findings**.

### Research a question

Use this tool if you have a question and you do not know which test answers it.

1. Open **Analyze > Research** and select the table.
2. Write your question. Use the names of the columns, for example: what changes the monthly charge?
3. Select **Propose ideas**. Datara writes hypotheses from the role of each column.
4. Remove the check mark of each idea that does not help.
5. Select **Check**. Datara runs one test for each idea.
6. Read the verdict of each hypothesis. Open **See the complete result** for the method, the effect and the chart.
7. Select **Add all to the report**. The note has all the hypotheses, also the ones without a relation.

| Verdict | Meaning |
| ------- | ------- |
| Relation found | The data show a relation. Read its direction in the result. |
| Very small relation | The relation is not chance, but it is too small for most decisions. |
| Can be chance | One test found a relation, but it is not sufficient after the correction for all the tests of the table. |
| No relation found | The data do not show a relation. This does not prove that the hypothesis is false. |
| No answer | The data are not sufficient for the test. |

A relation is not a cause. **Statistics** keeps each test with its hypothesis. The list of ideas stays while the project is open.

An AI model can propose more ideas. This is optional:

1. Open **Ask an AI model for more ideas** and select a provider.
2. Select **Ask the model for ideas**. Datara checks each idea with your table, and tells you why it leaves one out.
3. If an idea has an error, select **Ask for corrected ideas**.
4. After the first results, select **Ask for ideas from the results**. The model reads the results and proposes the next step.
5. Select **Write the conclusions with AI**. Datara looks for each number of the text in the results. Compare each conclusion with its source, because Datara does not check the words.

A model can also write a SQL query or Python code. Datara runs the query on your computer and shows its result. Datara does not run the Python code. Select **Open in the notebook**, read the code, and run the cell if you agree with it.

### Statistics

You do not need to know the names of the tests. You select a question, and Datara selects the method.

1. Open **Analyze > Statistics**.
2. Write a word in **Find a question**, or open the list. The questions are in groups by purpose.
3. Select a **Question**, for example **Is a number different between groups?**
4. Check the columns. Datara suggests the ones that fit the question.
5. Write what you expect. This step is optional, but it helps you to be honest with the result.
6. Select **Get the answer**.

Many questions have a **Method**. **Automatic** uses the method that Datara recommends, and the result tells why. You can select another one.

| Purpose | Question | Example |
| ------- | -------- | ------- |
| Compare | Is a number different between groups? | The price in each city |
| Compare | Do two groups change a number together? | The price by city and by product |
| Compare | Are the groups different with equal conditions? | The score of two courses, with equal age |
| Compare | Did a number change? | The weight before and after a treatment |
| Compare | Did a number change in three or more moments? | The weight in each month |
| Compare | Do the groups have the same variance? | A check that a reviewer asks for |
| Relate | Do two numbers go up together? | The price and the quantity |
| Relate | Are two categories related? | The plan and the city of each client |
| Relate | Which columns change together? | The columns that you can join into one, and a map of the rows |
| Explain | What patterns does a measure have? | The groups and the months that explain the sales |
| Explain | What changes a number? | The effect of the size and the city on the price |
| Explain | What changes a yes or no? | The clients that leave |
| Explain | What changes a number of events? | The visits of each patient |
| Explain | What changes the low, middle or high values? | What makes the most expensive houses expensive |
| Explain | What changes a number if the rows are in groups? | The scores of students in schools |
| Time | What are the next values? | The sales of the next 12 months |
| Time | What is the chance to get to a target? | The chance to sell 50,000 in the next 3 months |
| Time | What are the trend and the season? | The months with more sales |
| Time | Is a series stable? | A price that comes back to its level |
| Time | How long until something happens? | The months until a client leaves |
| Customers | Which segments do the customers have? | The best customers, and the ones who stopped |
| Customers | Do the new customers come back? | The customers of January who buy in March |
| Customers | Which products go together? | Bread and butter |
| Cause | Which variant of an experiment is better? | The sales with the old page and with the new page |
| Cause | Did an action work? | The shops with a campaign and the shops without it |
| Cause | What is the effect of an action that was not random? | A course that the people selected |

Read the result in this order:

1. The first line is the answer.
2. The next line is the **effect**: how large the difference is, with its 95% interval. With many rows, a very small difference can have a small p-value. The effect tells you if the difference is important.
3. A yellow line is a caution, for example a group with few rows.
4. **Method, assumptions and limits** tells why Datara used the method, and what you must check.

A difference between groups is not a cause. Only an experiment with random variants shows a cause.

If you make many tests, some of them find a difference by chance. Datara corrects the p-values and tells you when a result is not sufficient.

For an experiment, open **Plan an experiment with a rate** before you start. For a number, open **Plan a comparison of two means**. They give the number of rows that each group needs.

The questions of the purpose **Cause** need more than data. Read their assumptions. If one of them is not true, the result is not the effect of the action.

#### Forecast

1. Select **What are the next values? (forecast)**.
2. Select the date, the value, the period and the number of periods.
3. Optional: open **Models** and select the ones that you want. Without a selection, Datara uses the fast ones.
4. Optional: open **More options** for groups, the season, the interval and the periods without rows.
5. Select **Get the answer**.

Datara goes back to some earlier dates. From each one, each model predicts the periods after it, and it does not see them. **Comparison of the models** has the errors of these tests.

| Column | Meaning |
| ------ | ------- |
| MAE | The mean error, in the unit of the value |
| RMSE | Like MAE, but a large error counts more |
| MAPE, sMAPE | The mean error in percent |
| MASE | Less than 1 is better than the last season or the last value |
| Inside the interval | The part of the real values that were in the interval. It must be near the interval that you selected. |

Datara recommends the simplest model with an error near the smallest one. To use another model, select **Use** in its row. Datara leaves out a model that does not fit the data, and tells the reason.

If the last period is not complete, Datara leaves it out and tells you. The interval never goes under 0 if the past never did.

**Save as table** makes a table of the project with the history and the forecast. In the report, use **Date** for the axis, **Value** for the value and **Kind** for the legend.

A forecast does not know new prices, new competitors or new rules. The comparison stops after 2 minutes. Then Datara tells which models it left out.

**Add to report** puts the answer, the effect, the method, the cautions and the main limit on the page **Findings**.

### Machine learning

You do not need to know the models. Datara reads the table and gives you a list of goals.

1. Open **Analyze > Machine learning**.
2. Select a goal. The first one is the recommendation for your table.
3. Select **Find the best model**. The first run downloads Python and its packages.
4. Read the result. It starts with **Good model**, **Use it with care** or **Weak model**.

| Goal | What you get |
| --- | --- |
| Predict a number | The usual error of the prediction, compared with the simple rule that always gives the mean |
| Predict a class | The part of correct predictions, compared with the simple rule that always gives the most frequent class |
| Predict the risk of an event | Which rows have the event first, for example which clients leave first. The rows without the event also help. |
| Find segments | Groups of similar rows, and what is different in each group |
| Find unusual rows | The rows that differ the most from the others, and why |

Datara tests a model with rows that the model did not see. It uses the simplest model with a score near the best one.

- **What you can say, and what not** tells which model won, and if the difference is more than chance.
- **Details of the model** shows the comparison, the columns that help, the wrong predictions and the charts.
- **Try it with your values** gives the prediction for one row that you write.
- **Add predictions to the table** makes a new version with the prediction of each row. You can use it in a chart.
- **Options** changes the task, the columns and the score that selects the model, for example the AUC or the RMSLE.
- **Change how Datara does it** changes the models, their settings, the test and the preparation.

**Caution:** a model finds relations, not causes. Do not use a weak model to decide.

#### Select the models and their settings

Datara starts with a recommendation, so you can train immediately. To change it, open **Change how Datara does it**. Each part tells the reason of the recommendation. After a change, the part shows **Changed by you**. To go back, select **Use the recommendation**.

| Part | What you can change |
| --- | --- |
| **1. Models** | The models to compare. Each model tells what it is good for, its limit, and if it does not fit your table. |
| **2. Settings** | The most important values of each selected model. **Search for better settings** tries many values and starts from yours. |
| **3. Test** | The test rows: at random, the newest ones or complete groups. Also their size and the parts of the validation. |
| **4. Preparation** | How the model fills the blanks, changes the size of the numbers and reads the texts |

- For data with dates, use the newest rows for the test.
- The preparation learns only from the training rows, so the test is honest.
- The support vector machine learns from 10,000 rows or less, and the small neural network from 20,000. The notes of the model tell you.
- **Blend of the best ones** is the mean of the three best models. **Stack of the models** learns how much to trust each model. It needs more time.
- To use another model of the comparison, select its button **Use this model**. Datara trains it with the same data, test rows and settings.

For segments, select the method and the number of segments. **HDBSCAN** finds the number, and it leaves the rows that are far from all the segments as `No segment`.
For unusual rows, select the method and the percent of rows. The method always finds that percent, also when all the rows are correct.

#### Read the charts of a model

| Chart | What it tells |
| --- | --- |
| Real values and predictions | How much the predictions differ from the real values |
| Error of each prediction | If the error is larger for the low or for the high predictions |
| The chances and the real shares | If you can read a chance of 70% as 70 of 100 rows |
| More rows, better score? | If more rows can make the model better |
| The effect of a column | How the prediction changes with this column, while the other ones stay equal |

The text above each chart is its conclusion.

#### Use the rule of a competition

A competition tells which score it uses. Select the same score, so Datara selects the model that the competition prefers.

1. Open **Options**, and select the score in **Score to improve**.
2. Open **Change how Datara does it**.
3. If some rows are of the same person, select that column in **Rows for the test**, below **Complete groups**.
4. Select **Search for better settings** if you have time.
5. Select **Find the best model**.

With complete groups, the rows of one person are never in the training and in the test. Without them, the score is too high.
The column **On its own rows** of the comparison shows the score on the rows that the model knows. A large difference shows a model that learned its rows by heart.

- **XGBoost, LightGBM and CatBoost** are optional. To add them, open a notebook, select **Packages** and install `xgboost`, `lightgbm` or `catboost`. Then the comparison uses them.
- The automatic comparison uses the blend only if it is clearly better.
- **Add predictions out of fold** predicts each row with a model that did not learn from it. Use these columns to measure a model or to join it with another one.

#### Predict the risk of an event

Use this goal when some rows do not have the event yet, for example clients that did not leave.

1. In **Options**, select the task **Predict the risk of an event**.
2. Select the column of the time in **Time until the event**. It must be a number, for example of days.
3. Select the column of the event in **Did the event happen?**. It must have two values.
4. Select **Find the best model**.

The score is the C-index. A value of 0.5 is chance, and 1 is a perfect order. The column `risk` compares the rows: the usual row has a risk of 1, and a row with 2 has two times that risk.

#### Know why the model gives an answer

**Try it with your values** also shows **Why this answer**. The model starts at the mean of its training rows. Each column moves the answer up or down. The parts add up to the prediction.

#### Select when the model says yes

Some errors cost more than others. For example, to lose a client can cost more than one call. A model with two answers has a limit that you can move:

1. Open **Details of the model**.
2. Find **When does the model say**.
3. Write the **Cost of a missed row** and the **Cost of a false alarm**.
4. Select **Use the cheapest limit**. You can also move the limit yourself.
5. Select **Add predictions to the table**. The predictions use your limit.

The column `prediction_chance` has the chance of each row. The curves **ROC** and **Precision and recall** show all the limits.

#### Check a model with later data

A model becomes older when the data change. Check it before you use it with new rows:

1. Select the table with the new rows at the top of **Analyze**.
2. Select **Check with this table** in the model.
3. Read the result: **Works as before**, **Look at it again soon** or **Train it again**.

Datara compares each column with the training data. If the table has the real values, it also compares the score. If the model has a date column for the test rows, the check uses only the rows after the training.

#### Compare your experiments

The table **Experiments** has all the models that predict a column, with their scores, columns and settings. Datara compares only the models with the same test rows. To repeat one with the current data, select its button **Train again**.

## Use Python and SQL in a notebook

The **Notebook** view has cells with Python code, SQL queries or texts. The cells use the tables of your project.

1. Open the **Notebook** view. The first cell reads your table.
2. Select **Run** in the cell, or press Ctrl+Enter. The first run downloads Python and its packages.
3. Read the result below the cell. The pane at the right shows the variables.
4. To add a cell, select **Python**, **SQL** or **Text** in the ribbon.
5. To use a result in the report, select **Save as a table** next to its variable.

| Function | What it does |
| --- | --- |
| `table("sales")` | Reads the current version of a table as a pandas DataFrame |
| `save(result, "summary")` | Saves a DataFrame as a table of the project. The same name changes the same table. |
| `display(a, b)` | Shows some values in one cell |
| `log_model("Forest", metric="F1 score", score=0.81)` | Adds a result to **Analyze > Machine learning > Results of the notebooks** |

- A SQL cell puts its rows in a Python variable. You select the name of the variable.
- The charts of matplotlib and seaborn show below the cell.
- **Stop** stops a cell and keeps the variables. **Restart** deletes them.
- To prove that your result is repeatable, select **Restart > Restart and run all**.
- The text **The code changed after this output** tells that you must run the cell again.
- To use another library, for example XGBoost, select **Packages**.

**Caution:** a notebook runs with your permissions. Before you run the notebook of another person, read its code.

### Make the complete flow of machine learning

The template makes a notebook that goes from the table to a tested model. You do not write the code, but you can change all of it.

1. Import the table to learn from. If you have a second table for the test, import it too.
2. In the **Notebook** view, select **Template**.
3. Select the **Column to predict**.
4. Look at the columns that the models must not use, for example a number of a client.
5. Optional: select **Install them** to add XGBoost, LightGBM, CatBoost, Optuna, imbalanced-learn and SHAP.
6. Select **Make the notebook**, and then **Run all**.

| Part of the notebook | What it does |
| --- | --- |
| Know the data | Counts the blanks and the classes, and draws the columns and their relations |
| Prepare the data | Fills the blanks, changes the texts to numbers and removes the equal columns |
| Compare the models | Scores 12 models or more, and shows the ones that learn their rows by heart |
| Improve the best models | Tries many settings, with random values and with Optuna, and joins the three best models |
| Test the models | Shows the scores, the confusion matrices and the errors in rows that no model knows |
| Explain the model | Shows the columns that help, and the reasons of one prediction |
| Save and predict | Saves the model in a file, checks it, and predicts a table without the answers |

- The second cell has the settings. Change them and select **Restart > Restart and run all**.
- To join two classes, write them in `CLASSES`. For example, `{2: "died", 3: "died"}` makes one class.
- To add columns of your own, write them in the function `new_columns`.
- The searches take the most time. `TRIALS` and `MINUTES` are their limits.

**Caution:** the test never selects a model. If you change the settings many times to improve the score of the test, that score is too high.

### Explain an output with AI

1. Open the actions of a cell that ran.
2. Select **Explain with AI**.
3. Read the text that goes to the provider. With Ollama, it does not leave your computer.
4. Select **Explain**. The explanation becomes a text cell below the output.

Datara checks each number of the explanation with the output. It leaves out a text with a number that it does not find.

### Open and export a notebook

To open a notebook of Jupyter or Kaggle, select **Open**. Import its data files into the project, and change `pd.read_csv("train.csv")` to `table("train")`.
To continue in Jupyter or VS Code, select **Export**. Then export the tables to the same folder as Parquet files.

### Give a project its own Python

Some packages do not work with the versions of Datara. For example, `scikit-survival` needs Python 3.12 and an older `scikit-learn`.

1. In the **Notebook** view, select **Packages**.
2. In **Python of this project**, select a version. Then select **Change Python**. Datara downloads about 500 MB.
3. Install the package.

The notebook starts again without its variables. The other projects do not change.
To go back, select **Python of Datara**. This removes the packages that you installed in this project.

## Work in a Kaggle competition

Datara uses your Kaggle account. It sends data to Kaggle only when you select a button that says so.

### Get the data

1. Open the page of the competition on Kaggle. Join the competition and accept its rules.
2. In the settings of your Kaggle account, make an API token.
3. In the **Data** view, select **Kaggle**. Paste the token and select **Save key**.
4. Enter the address of the competition or of the dataset. Then select **Download**.
5. Select the files to import. Import the sample submission file too.

A public dataset needs no key. Datara keeps the key in the credential store of the operating system.

### Send a table

1. Make a table with the identifier and the predictions. The columns must have the names of the sample file.
2. In the menu of the table, select **Send to Kaggle**.
3. Select the sample file. Then select **Check**.
4. If there is a problem, correct the table and check it again.
5. Enter the address of the competition and a note. Then select **Send to Kaggle**.
6. Select **Show my scores** to see the result.

The check finds columns that are missing, and identifiers that are missing, repeated, blank or unknown. It also finds blank values and the wrong type of value.
A competition accepts only some submissions each day. **Save the CSV file** writes the file without a submission.

### Send a notebook

Some competitions accept only a notebook.

1. In the **Notebook** view, write the result with `save(data, "submission")`.
2. Select **Kaggle**. Enter a title and the address of the competition.
3. Select **Send the notebook**. Kaggle saves it as a private notebook and runs it.
4. When Kaggle ends, select **Send its result to the competition**.

On Kaggle, `table("name")` reads the original file. That file does not have the steps that you applied in Datara, so do these steps in the code.
The outputs of the notebook do not go to Kaggle.

## Make a project private

The rules of some data do not let you give them to other persons. Many competitions have this rule.

1. On the start page, open the menu of the project and select **Rename**.
2. Select **Private project**. Then select **Save**.

The AI tools of a private project use only a model on this computer, with Ollama. Datara refuses the other providers, also for a summary.
An assistant with MCP gets only the names and the types of the columns.
This option does not stop your own code in a notebook, and it does not stop an export.

## Let an assistant work in Datara (optional)

An assistant with MCP can use Datara for you. For example, ask Claude: "Import this file in Datara, clean it and train a model".
You see each change in the window. MCP is the protocol that connects an assistant with an application.

**Caution:** the assistant reads rows of your projects, and the company of the assistant receives them. For data that you must not give, make the project private first.

### Connect the assistant

1. On the start page, select **Settings**. Under **Assistant**, select **Let an assistant use Datara**.
2. For Claude Code, copy the command and run it in a terminal.
3. For Claude Desktop, copy the text to its file of MCP servers. Then start Claude Desktop again.
4. Keep Datara open while the assistant works.

You connect the assistant one time. Datara keeps the option after a restart.

### What the assistant can do

| Work | Tools |
| ---- | ----- |
| Projects and files | `list_projects`, `create_project`, `import_file`, `export_table` |
| Tables | `list_tables`, `describe_table`, `read_rows`, `run_sql`, `apply_steps` |
| Analysis | `run_test`, `train_model`, `list_models`, `predict_table` |
| Notebook | `run_python` |
| Long work | `get_job` |

- Each change of a table is a new version. To go back, open **Version history** in the **Data** view and select **Restore**.
- The assistant cannot delete a project, a table or a model. An export does not replace a file.
- **What the assistant did** shows each call since you opened Datara, with its query or its code.
- The assistant does not make reports. Make them in the **Report** view, or ask the AI of Datara.

### Python code

**Caution:** Python code runs with your permissions. It can read all your files, private projects too, change them, and use the internet.

To permit it, select **Let it run Python code**. If you open the project, its cells go to the notebook **Assistant**.

### Private projects

For a private project, the assistant gets only the names and the types of the columns. It can import a file, but it gets no rows and no results.

## Connect an AI model (optional)

Datara does all other work without AI. To ask questions in your words, open **Analyze > Ask AI** and select a provider.

| Provider | Cost | What you need |
| --- | --- | --- |
| OpenRouter | Free models and paid models | An API key of OpenRouter |
| Ollama | Free. It runs on your computer | The Ollama app and one model |
| Claude | Paid | An API key of Anthropic |

Datara sends the question, the column names and statistics of the columns. For the conclusions of a dashboard, it also sends the groups and the values of the charts. In **Research**, it also sends the results of the tests. It never sends the rows, or the values of a column with personal data. Read `docs/security/README.md`.
