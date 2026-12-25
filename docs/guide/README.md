# User guide

This guide takes you from a CSV file to a dashboard with goals. You need no account and no API key.

## Make your first dashboard

1. Open Datara.
2. Drop a CSV or Excel file on the start page. Datara finds the encoding, the delimiter and the column types.
3. Look at the preview, then select **Import**.
4. In the quick report window, look at the measure, the date and the groups that Datara selected.
5. Type a goal for each month, quarter or year.
6. Select the button to make the report.

The report has three pages:

- **Overview**: the total, the progress to the goal, the trend, the groups and a text with the main facts.
- **Goals**: the percent of the goal for each period.
- **Details**: a matrix, a table and the distribution of the values.

To change a visual, select it. Then drag fields to the wells of the **Visualizations** pane.
To share the report, select **Home > Export**. The HTML file and the PDF file work without a connection.

## Follow the guide

A project opens in the **Guide** view. It has the steps of a data analyst, and it shows which steps are complete.

| Step | What you do | What Datara does |
| --- | --- | --- |
| **Ask** | Write the question | Suggests questions that your data can answer |
| **Get data** | Open files or paste a table | Finds the tables between titles, notes, totals and figures |
| **Clean** | Select the corrections | Finds the problems, gives the reason, and shows the rows before and after |
| **Connect** | Check the relationships | Finds the equal keys of two tables, and the rows without a match |
| **Explore** | Add the charts that you want | Recommends charts, with the question that each one answers |
| **Report** | Type a goal | Makes the pages and writes the findings |
| **Check** | Read or copy the process | Runs the steps again, and shows the rows after each step and each calculation |

You can go to any step at any time. Each step also has its own view with all the tools.

### Organize a file by hand

Open the **Data** view and select a table.

- To remove rows, select them by their numbers. Hold Ctrl or Shift to select more rows. Then select **Remove rows**.
- To use the values of the first row as names, select **First row as names**.
- To remove, rename or split a column, open the menu of the column.
- To go back, remove the step from **Applied steps**. The source file never changes.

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
| **Guide** view | No equal | No equal |
| **Report** view | Report view | Dashboard and worksheet |
| **Data** view, **Applied steps** | Power Query | Data Source page and Tableau Prep |
| **Model** view | Model view | Relationships |
| **SQL** view | No equal | Custom SQL |
| **Analyze** view | Key influencers, Analytics pane | Analytics pane, Explain Data |
| Fields in the **Data** pane | Data pane | Data pane |
| Wells **X axis**, **Y axis**, **Legend** | The same wells | Columns, Rows, Color |
| **Slicer** | Slicer | Filter card |
| **Goal** | KPI | Reference line |
| Measure | Measure (DAX) | Aggregate calculated field |
| Formula column | Calculated column | Row-level calculated field |
| Click on a mark | Cross-filter | Filter action |

## Do the same thing in three ways

| Task | Buttons or drag | Formula | SQL |
| --- | --- | --- | --- |
| Total for each group | Drag a number and a text column to a visual | `SUM([Sales])` | `SELECT Region, SUM(Sales) FROM orders GROUP BY Region` |
| Profit ratio | **Quick measure**, then change the formula | `DIVIDE(SUM([Profit]), SUM([Sales]))` | `SELECT SUM(Profit) / SUM(Sales) FROM orders` |
| Group of ages | **Data > New column** | `=IF([Age] >= 18; "Adult"; "Child")` | `SELECT *, CASE WHEN Age >= 18 THEN 'Adult' ELSE 'Child' END FROM people` |
| Two tables | **Merge tables**, or a relationship in **Model** | `RELATED(Customers[Region])` | `JOIN customers USING (customer_id)` |
| Fill blanks | **Fill blanks** in the menu of the column | `COALESCE([Age], 0)` | `COALESCE(Age, 0)` |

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

## Analyze without a formula

Open **Analyze** and select a table.

- **Profile and quality** shows the blanks, the duplicates and the outliers of each column.
- **Statistics** finds patterns, makes a forecast and runs tests. The first run downloads Python and its packages.
- **Prediction models** trains a model for one column and scores it.
- **Add to report** puts a result on the page **Findings**.

## Connect an AI model (optional)

Datara does all other work without AI. To ask questions in your words, open **Analyze > Ask AI** and select a provider.

| Provider | Cost | What you need |
| --- | --- | --- |
| OpenRouter | Free models and paid models | An API key of OpenRouter |
| Ollama | Free. It runs on your computer | The Ollama app and one model |
| Claude | Paid | An API key of Anthropic |

Datara sends the question, the column names and statistics of the columns. For the conclusions of a dashboard, it also sends the groups and the values of the charts. It never sends the rows. Read `docs/security/README.md`.
