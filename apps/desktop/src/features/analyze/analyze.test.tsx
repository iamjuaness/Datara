import { clearMocks } from "@tauri-apps/api/mocks";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dataset, mockBackend, model, project } from "../../test/backend";
import { renderApp } from "../../test/render-app";

// jsdom has no canvas.
vi.mock("../report/EChart", () => ({ EChart: ({ label }: { label: string }) => <p>Chart of {label}</p>, chartImage: () => null }));

async function openTool(name: string) {
  renderApp(`/projects/${project.id}/analyze`);
  const tools = await screen.findByRole("navigation", { name: "Analysis tools" });
  fireEvent.click(within(tools).getByRole("button", { name: new RegExp(name) }));
}

afterEach(() => clearMocks());

describe("the Analyze view", () => {
  it("answers a question with a job and shows its method, effect and limits", async () => {
    const calls = mockBackend(undefined, [dataset]);
    await openTool("Statistics");
    const form = within(await screen.findByRole("form", { name: "Ask a question" }));
    fireEvent.change(form.getByLabelText("Question"), { target: { value: "compare" } });
    // Datara suggests a number for the value and another column for the group.
    expect(form.getByLabelText("Value column")).toHaveValue("precio");
    expect(form.getByLabelText("Group column")).toHaveValue("producto");
    fireEvent.change(form.getByLabelText("Value column"), { target: { value: "producto" } });
    // The suggestion for the group changes, so the user must select the same column.
    fireEvent.change(form.getByLabelText("Group column"), { target: { value: "producto" } });
    fireEvent.click(form.getByRole("button", { name: "Get the answer" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Select a group column that is not the value column.");

    fireEvent.change(form.getByLabelText("Value column"), { target: { value: "precio" } });
    fireEvent.change(form.getByLabelText(/What do you expect/), { target: { value: " Café costs more " } });
    fireEvent.click(form.getByRole("button", { name: "Get the answer" }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "statistics_run")).toBe(true));
    expect(calls.find((c) => c.cmd === "statistics_run")?.args).toEqual({
      datasetId: dataset.id,
      versionId: null,
      steps: [],
      test: { test: "compare", column: "precio", group: "producto", method: "auto" },
      expectation: "Café costs more",
    });
    const list = within(await screen.findByRole("list", { name: "Analyses" }));
    expect(list.getByText("precio by producto")).toBeInTheDocument();
    expect(list.getByText("Mean of Café minus mean of Té: 2.1 (95% interval: 0.3 to 3.9), large")).toBeInTheDocument();
    // An assumption that is not true shows without a click.
    expect(list.getByText("Sufficient rows: no. The smallest group has 3 rows.")).toBeInTheDocument();
    expect(within(list.getByRole("list", { name: "Assumptions" })).getByLabelText("You must check it")).toBeInTheDocument();
    expect(list.getByText("0.012")).toBeInTheDocument();
    expect(list.getByText("n/a")).toBeInTheDocument();
    expect(list.getByText(/the means of Café and Té are different/)).toBeInTheDocument();
    fireEvent.click(list.getByRole("button", { name: "Add to report" }));
    expect(screen.getByText(/added the result to the page Findings/)).toBeInTheDocument();
    fireEvent.click(list.getByRole("button", { name: "Delete precio by producto" }));
    await waitFor(() => expect(screen.queryByRole("list", { name: "Analyses" })).not.toBeInTheDocument());
  });

  it("runs an opportunity discovery with dimensions", async () => {
    const calls = mockBackend(undefined, [dataset]);
    await openTool("Statistics");
    const form = within(await screen.findByRole("form", { name: "Ask a question" }));
    expect(form.getByLabelText("Question")).toHaveValue("discover");
    expect(form.getByLabelText("Measure")).toHaveValue("precio");
    fireEvent.click(form.getByRole("button", { name: "Get the answer" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Select from 1 to 10 dimensions.");

    fireEvent.click(form.getByLabelText("producto"));
    fireEvent.click(form.getByRole("button", { name: "Get the answer" }));
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "statistics_run")?.args).toEqual({
        datasetId: dataset.id,
        versionId: null,
        steps: [],
        test: { test: "discover", measure: "precio", dimensions: ["producto"], date: null },
        expectation: null,
      }),
    );
  });

  it("compares the models of a forecast, uses another one and saves the table", async () => {
    const calls = mockBackend(undefined, [dataset]);
    const ran = () => calls.filter((c) => c.cmd === "statistics_run").map((c) => (c.args as unknown as { test: unknown }).test);
    await openTool("Statistics");
    const form = within(await screen.findByRole("form", { name: "Ask a question" }));
    fireEvent.change(form.getByLabelText("Question"), { target: { value: "forecast" } });
    fireEvent.change(form.getByLabelText("Date column"), { target: { value: "producto" } });
    fireEvent.change(form.getByLabelText("Value column"), { target: { value: "precio" } });
    fireEvent.change(form.getByLabelText("Periods to forecast"), { target: { value: "1" } });
    fireEvent.change(form.getByLabelText("Period"), { target: { value: "month" } });
    fireEvent.change(form.getByLabelText("Interval"), { target: { value: "90" } });
    fireEvent.click(form.getByLabelText(/^Theta/));
    fireEvent.click(form.getByLabelText(/^ARIMA/));
    fireEvent.click(form.getByRole("button", { name: "Get the answer" }));
    const board = within(await screen.findByRole("region", { name: "Comparison of the models" }));
    const test = { test: "forecast", date: "producto", value: "precio", horizon: 1, period: "month", aggregation: "sum", models: ["theta", "arima"], choice: null, group: null, season: null, level: 90, gaps: "auto", last_period: "auto" };
    expect(ran()).toEqual([test]);
    expect(within(board.getByRole("row", { name: /^Theta/ })).getByText("Recommended")).toBeInTheDocument();
    expect(board.getByText("Left out: It is for series with many zeros.")).toBeInTheDocument();
    expect(board.queryByRole("button", { name: "Use Theta" })).not.toBeInTheDocument();
    expect(board.queryByRole("button", { name: "Use Croston (SBA)" })).not.toBeInTheDocument();

    // The same forecast with another model, without the form.
    fireEvent.click(board.getByRole("button", { name: "Use ARIMA" }));
    await waitFor(() => expect(ran()).toEqual([test, { ...test, choice: "arima" }]));

    fireEvent.click(screen.getByRole("button", { name: "Save as table" }));
    await waitFor(() => expect(calls.find((c) => c.cmd === "dataset_derive")?.args).toMatchObject({ datasetId: dataset.id, name: "Forecast of precio" }));
  });

  it("finds a new question by its words and runs it", async () => {
    const calls = mockBackend(undefined, [dataset]);
    await openTool("Statistics");
    const form = within(await screen.findByRole("form", { name: "Ask a question" }));
    fireEvent.change(form.getByLabelText("Find a question"), { target: { value: "expensive houses" } });
    expect(form.getByLabelText("Question")).toHaveValue("quantiles");
    expect(within(form.getByLabelText("Question")).getAllByRole("option")).toHaveLength(1);
    fireEvent.change(form.getByLabelText("Rows below the line (%)"), { target: { value: "90" } });
    // Datara suggests the feature. Without it, the form tells the problem.
    fireEvent.click(form.getByLabelText("producto"));
    fireEvent.click(form.getByRole("button", { name: "Get the answer" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Features: select from 1 to 10.");
    fireEvent.click(form.getByLabelText("producto"));
    fireEvent.click(form.getByRole("button", { name: "Get the answer" }));
    await waitFor(() => expect(calls.find((c) => c.cmd === "statistics_run")?.args).toMatchObject({ test: { test: "quantiles", target: "precio", features: ["producto"], quantile: 0.9 } }));
    fireEvent.change(form.getByLabelText("Find a question"), { target: { value: "zzz" } });
    expect(form.getByText(/No question has these words/)).toBeInTheDocument();
  });

  it("asks the AI Analyst, shows the result of its SQL and opens the query", async () => {
    const calls = mockBackend(undefined, [dataset]);
    await openTool("Ask AI");
    const keyForm = within(await screen.findByRole("form", { name: "Add an API key" }));
    fireEvent.change(keyForm.getByLabelText("OpenRouter API key"), { target: { value: "sk-or-x" } });
    fireEvent.click(keyForm.getByRole("button", { name: "Save key" }));
    const form = within(await screen.findByRole("form", { name: "Ask the AI Analyst" }));
    expect(calls.find((c) => c.cmd === "ai_set_key")?.args).toEqual({ provider: "openrouter", key: "sk-or-x" });
    await waitFor(() => expect(form.getByLabelText("Model")).toHaveValue("openrouter/free"));

    fireEvent.change(form.getByLabelText("Question"), { target: { value: "Which product sells most?" } });
    fireEvent.click(form.getByRole("button", { name: "Ask" }));
    const answer = within(await screen.findByRole("region", { name: "Answer" }));
    expect(answer.getByText("North sells most.")).toBeInTheDocument();
    expect(calls.find((c) => c.cmd === "ai_ask")?.args).toEqual({
      datasetId: dataset.id,
      versionId: null,
      steps: [],
      provider: "openrouter",
      model: "openrouter/free",
      question: "Which product sells most?",
    });
    expect(await answer.findByRole("table", { name: "Result of the query" })).toBeInTheDocument();
    fireEvent.click(answer.getByRole("button", { name: "Open in the SQL view" }));
    expect(await screen.findByLabelText("SQL query")).toHaveTextContent(/^SELECT "producto"/);
  });

  it("asks a model on this computer without a key", async () => {
    const calls = mockBackend(undefined, [dataset]);
    await openTool("Ask AI");
    fireEvent.click(await screen.findByRole("radio", { name: "Ollama" }));
    const form = within(await screen.findByRole("form", { name: "Ask the AI Analyst" }));
    await waitFor(() => expect(form.getByLabelText("Model")).toHaveValue("qwen3.5:latest"));
    fireEvent.change(form.getByLabelText("Question"), { target: { value: "How many rows?" } });
    fireEvent.click(form.getByRole("button", { name: "Ask" }));
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "ai_ask")?.args).toMatchObject({ provider: "ollama", model: "qwen3.5:latest" }),
    );
  });

  it("recommends a goal, trains the best model, uses it and deletes it", async () => {
    const calls = mockBackend(undefined, [dataset]);
    await openTool("Machine learning");
    const form = within(await screen.findByRole("form", { name: "Train a model" }));
    expect(form.getByRole("button", { name: /Predict the number precio/ })).toHaveAttribute("aria-pressed", "true");
    expect(form.getByLabelText("Column to predict")).toHaveValue("precio");
    expect(form.getByLabelText("Task")).toHaveValue("regression");
    expect(form.getByLabelText("Name")).toHaveValue("Predict precio");
    fireEvent.change(form.getByLabelText("Name"), { target: { value: " " } });
    fireEvent.click(form.getByRole("button", { name: "Find the best model" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Enter a name.");

    fireEvent.change(form.getByLabelText("Name"), { target: { value: " Price model " } });
    expect(form.getByLabelText("producto")).toBeChecked();
    fireEvent.click(form.getByRole("button", { name: "Find the best model" }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "model_train")).toBe(true));
    expect(calls.find((c) => c.cmd === "model_train")?.args).toEqual({
      datasetId: dataset.id,
      versionId: null,
      steps: [],
      name: "Price model",
      spec: { task: "regression", algorithm: "auto", target: "precio", features: ["producto"] },
    });
    const list = within(await screen.findByRole("list", { name: "Models" }));
    expect(list.getByText("0.9123")).toBeInTheDocument();
    expect(list.getByRole("table", { name: "Feature importance of Price model" })).toHaveTextContent("Highest with pan, lowest with leche");
    expect(list.getByText("Good model")).toBeInTheDocument();
    expect(list.getByRole("table", { name: "Comparison of Price model" })).toHaveTextContent("Linear (selected)");
    expect(list.getByText("The model does not use id, because it is the number of the row.")).toBeInTheDocument();

    expect(list.getByText("Chart of Real values and predictions of Price model")).toBeInTheDocument();

    const attempt = within(list.getByRole("form", { name: "Try Price model" }));
    fireEvent.change(attempt.getByLabelText("producto"), { target: { value: "leche" } });
    fireEvent.click(attempt.getByRole("button", { name: "Calculate" }));
    expect(await attempt.findByRole("status")).toHaveTextContent("precio: 12.5 The usual error is 2.");
    expect(calls.find((c) => c.cmd === "model_predict_one")?.args).toEqual({ modelId: model.id, values: { producto: "leche" } });

    expect(attempt.getByRole("table", { name: "Parts of the prediction" })).toHaveTextContent("producto = leche+2.5");
    expect(attempt.getByText(/starts at 10, .* The result is 12.5\./)).toBeInTheDocument();

    fireEvent.click(list.getByRole("button", { name: "Add predictions to the table" }));
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "model_predict")?.args).toEqual({
        modelId: model.id,
        datasetId: dataset.id,
        versionId: null,
        steps: [],
        options: { threshold: null, outOfFold: false },
      }),
    );
    fireEvent.click(list.getByRole("button", { name: "Check with this table" }));
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "model_check")?.args).toEqual({ modelId: model.id, datasetId: dataset.id, versionId: null, steps: [] }),
    );
    fireEvent.click(list.getByRole("button", { name: "Delete Price model" }));
    await waitFor(() => expect(screen.queryByRole("list", { name: "Models" })).not.toBeInTheDocument());
  });

  it("trains with the score, the groups and the event that the user selects", async () => {
    const calls = mockBackend(undefined, [dataset]);
    await openTool("Machine learning");
    const form = within(await screen.findByRole("form", { name: "Train a model" }));
    const select = (label: string, value: string) => fireEvent.change(form.getByLabelText(label), { target: { value } });
    select("Score to improve", "rmsle");
    // The selection starts with the models of the automatic comparison.
    fireEvent.click(form.getByLabelText("Only the models that I select"));
    fireEvent.click(form.getByLabelText("XGBoost"));
    expect(form.getByText(/install xgboost/)).toBeInTheDocument();
    for (const box of form.getAllByRole("checkbox", { checked: true, name: /^(?!XGBoost|producto|Tell)/ })) fireEvent.click(box);
    fireEvent.click(form.getByRole("button", { name: "Train the model" }));
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "model_train")?.args.spec).toEqual({ task: "regression", algorithm: "xgboost", target: "precio", features: ["producto"], metric: "rmsle" }),
    );

    // The group and the event are not features, and a score of another task does not stay.
    select("Rows for the test", "group:producto");
    expect(form.queryByLabelText("producto")).not.toBeInTheDocument();
    select("Rows for the test", "");
    select("Task", "survival");
    expect(form.queryByLabelText("Score to improve")).not.toBeInTheDocument();
    expect(form.getByLabelText("Time until the event")).toHaveValue("precio");
    select("Did the event happen?", "producto");
    expect(form.queryByLabelText("producto")).not.toBeInTheDocument();
  });

  it("computes the profile at the first visit and shows it", async () => {
    const calls = mockBackend(undefined, [dataset]);
    await openTool("Profile and quality");
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "dataset_profile_run")?.args).toEqual({ datasetId: dataset.id, versionId: null }),
    );
    expect(await screen.findByText("Blanks 1 (50%) · Distinct 12")).toBeInTheDocument();
    expect(screen.getByText("2 rows · 2 columns")).toBeInTheDocument();
    const issues = within(screen.getByRole("region", { name: "Quality issues" }));
    const [blank, space] = issues.getAllByRole("listitem");
    expect(blank).toHaveTextContent("highprecio: 1 value is blank (50.0%).Fill the blanks of precio with the medianProposed by Datara");
    expect(blank).toHaveTextContent("precio has 1 blank value in 2 rows (50%). Mean 1.5, median 1.5");
    expect(space).toHaveTextContent("Remove the white space at the start and end of productoProposed by Datara");
    // Nothing changes before the approval. The approval saves the step (spec stage 30).
    expect(calls.some((c) => c.cmd === "dataset_apply_recipe")).toBe(false);
    fireEvent.click(issues.getByRole("button", { name: "Apply: Remove the white space at the start and end of producto" }));
    await waitFor(() => expect(calls.find((c) => c.cmd === "dataset_apply_recipe")?.args.steps?.at(-1)).toEqual({ op: "trim", column: "producto" }));
    expect(screen.getByRole("img", { name: "Histogram of precio in 2 bins from 1.5 to 9" })).toBeInTheDocument();
    // A column with few values shows its frequent values and no histogram.
    expect(screen.queryByRole("img", { name: /Histogram of producto/ })).not.toBeInTheDocument();
    // A column where each value occurs one time shows no frequent values.
    expect(screen.getAllByText("Each value occurs one time.")).toHaveLength(2);
    // Max "9.0" shows as "9", like the end of the histogram.
    expect(screen.getAllByText("9")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Compute again" })).toBeEnabled();
    // One number column has no correlation. The distribution counts the rows of each category.
    expect(screen.getByText("A correlation needs two number columns.")).toBeInTheDocument();
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.cmd === "dataset_preview" &&
            JSON.stringify(c.args.page?.steps) === JSON.stringify([{ op: "aggregate", by: ["producto"], aggregations: [{ function: "count" }] }]),
        ),
      ).toBe(true),
    );
  });
});
