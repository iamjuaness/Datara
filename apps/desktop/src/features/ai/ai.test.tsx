import { QueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { clearMocks } from "@tauri-apps/api/mocks";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiPlan, dataset, mockBackend, project as saved } from "../../test/backend";
import { renderApp } from "../../test/render-app";
import type { Step } from "../datasets/api";
import { EMPTY_MODEL, type ModelDoc, type Table } from "../model/doc";
import { reportSchema } from "../report/doc";
import { newVisual } from "../report/fields";
import type { AiPlan, PlanChart, PlanStep } from "./api";
import { resultsOf } from "./build";
import { arrange, chartsOf, checkPlan, errorsOf, toStep, toVisual, without, type Engine, type Project } from "./plan";
import { unverified, withTitles, type ChartResult } from "./verify";

// jsdom has no canvas.
vi.mock("../report/EChart", () => ({ EChart: ({ label }: { label: string }) => <p>Chart of {label}</p>, chartImage: () => null }));

const sales: Table = {
  id: "s",
  name: "sales",
  columns: [
    { name: "City", data_type: "String" },
    { name: "Day", data_type: "String" },
    { name: "Amount", data_type: "Float64" },
    { name: "Age", data_type: "Int64" },
  ],
};
const shops: Table = { id: "h", name: "shops", columns: [{ name: "Region", data_type: "String" }, { name: "Opened", data_type: "Date" }] };
const step = (part: Partial<PlanStep>): PlanStep => ({ table: "sales", action: "trim", column: "City", value: "", reason: "", ...part });
const chart = (part: Partial<PlanChart>): PlanChart => ({ kind: "bar", title: "T", table: "sales", group: "City", period: "none", second_group: "", value: "Amount", summary: "sum", goal: "", reason: "", ...part });
const rate: ModelDoc = { ...EMPTY_MODEL, measures: [{ name: "Rate", dataset: "s", formula: "AVERAGE([Amount])" }] };

describe("the steps of a plan", () => {
  it("become steps of the engine", () => {
    const cases: [Partial<PlanStep>, Step][] = [
      [{ action: "unify", column: "sales[city]" }, { op: "unify", column: "City" }],
      [{ action: "parse_date", column: "Day", value: "%d/%m/%Y" }, { op: "parse_date", column: "Day", format: "%d/%m/%Y" }],
      [{ action: "remove_duplicates", column: "" }, { op: "dedupe", columns: [] }],
      [{ action: "fill_blanks", column: "Amount", value: "Median" }, { op: "fill_null", column: "Amount", strategy: "median" }],
      [{ action: "fill_blanks", value: "Unknown" }, { op: "fill_null", column: "City", strategy: "value", value: "Unknown" }],
      [{ action: "keep_rows", column: "Amount", value: ">= 10" }, { op: "filter", column: "Amount", condition: "greater_or_equal", value: "10" }],
      [{ action: "remove_rows", value: "= 'Test'" }, { op: "filter", column: "City", condition: "not_equals", value: "Test" }],
      [{ action: "remove_rows", column: "Amount", value: "< 0" }, { op: "filter", column: "Amount", condition: "greater_or_equal", value: "0" }],
      [{ action: "add_column", column: "Group", value: '=IF([Age] < 18, "Minor", "Adult")' }, { op: "add_column", name: "Group", formula: 'IF([Age] < 18, "Minor", "Adult")' }],
    ];
    for (const [item, expected] of cases) expect(toStep(step(item), sales, null)).toEqual(expected);
  });

  it("have a clear error if the data do not have the item", () => {
    expect(toStep(step({ column: "Town" }), sales, null)).toBe("The table sales has no column Town.");
    expect(toStep(step({ action: "parse_number", column: "Amount", value: "," }), sales, null)).toBe("Amount already has numbers.");
    expect(toStep(step({ action: "keep_rows", value: "=" }), sales, null)).toBe("The condition is empty.");
  });
});

describe("the charts of a plan", () => {
  const tables = [sales, shops];
  const wells = (part: Partial<PlanChart>) => {
    const visual = toVisual(chart(part), tables, rate);
    return typeof visual === "string" ? visual : visual.wells;
  };

  it("become visuals of the report", () => {
    const amount = { dataset: "s", column: "Amount", fn: "sum" };
    expect(wells({})).toEqual({ axis: [{ dataset: "s", column: "City" }], values: [amount] });
    // A date without a period uses months. A column of another table is correct too.
    expect(wells({ kind: "line", group: "Opened", second_group: "Region" })).toEqual({ axis: [{ dataset: "h", column: "Opened", part: "month" }], legend: [{ dataset: "h", column: "Region" }], values: [amount] });
    expect(wells({ kind: "card", value: "", summary: "count" })).toEqual({ values: [{ dataset: "s", column: "", fn: "count" }] });
    expect(wells({ kind: "kpi", group: "", value: "Rate", summary: "measure" })).toEqual({ values: [{ dataset: "s", column: "Rate", measure: true }] });
    expect(wells({ kind: "scatter", group: "Age", value: "Amount" })).toEqual({ x: [{ dataset: "s", column: "Age" }], y: [{ dataset: "s", column: "Amount" }] });
    expect(wells({ kind: "histogram", group: "", value: "Age" })).toEqual({ field: [{ dataset: "s", column: "Age" }] });
    expect(wells({ value: "SUM([Amount])", summary: "measure" })).toMatchObject({ values: [amount] });
    expect(wells({ kind: "card", value: "COUNTROWS()", summary: "measure" })).toEqual({ values: [{ dataset: "s", column: "", fn: "count" }] });
    const target = { ...rate, measures: [{ name: "Target", dataset: "s", formula: "40000" }] };
    expect(toVisual(chart({ kind: "kpi", goal: "Target" }), tables, target)).toMatchObject({ wells: { values: [amount] }, options: { goal: 40000 } });
    expect(toVisual(chart({ kind: "kpi", goal: "Rate" }), tables, rate)).toMatchObject({ wells: { goal: [{ column: "Rate", measure: true }] } });
    expect(toVisual(chart({ kind: "kpi", goal: "500" }), tables, rate)).toMatchObject({ options: { goal: 500 } });
    expect(toVisual(chart({ kind: "line", goal: "1,500" }), tables, rate)).toMatchObject({ options: { goal: 1500 } });
  });

  it("have a clear error if a field does not work", () => {
    expect(wells({ value: "City" })).toBe("City is not a number, so it has no sum.");
    expect(wells({ value: "Profit" })).toBe("There is no column Profit.");
    expect(wells({ value: "Margin", summary: "measure" })).toBe("There is no measure Margin.");
    expect(wells({ kind: "heatmap" })).toBe("There is no column .");
  });

  it("do not cover each other on a page", () => {
    const visuals = (["card", "card", "kpi", "line", "bar", "donut", "bar"] as const).map((kind) => toVisual(chart({ kind }), [sales], rate));
    const page = arrange("Sales", [{ field: { dataset: "h", column: "Opened" }, date: true }, { field: { dataset: "s", column: "City" }, date: false }], visuals.filter((v) => typeof v !== "string"));
    expect(page.visuals).toHaveLength(10);
    expect(reportSchema.safeParse({ version: 1, pages: [page] }).success).toBe(true);
    for (const [i, a] of page.visuals.entries()) {
      expect(a.x >= 0 && a.x + a.w <= page.width && a.y + a.h <= page.height).toBe(true);
      for (const b of page.visuals.slice(i + 1)) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    }
  });
});

describe("the check of a plan", () => {
  const project: Project = { tables: [sales], recipes: { s: { versionId: "v1", steps: [{ op: "trim", column: "Day" }] } }, model: EMPTY_MODEL, profiles: {} };
  /** The engine adds the new column, refuses the formula BAD, and gives 20 groups. */
  const engine: Engine = {
    rows: (_, steps) => {
      const last = steps[steps.length - 1];
      if (last.op === "filter") return Promise.resolve({ columns: sales.columns, rows: [], total_rows: 0 });
      return Promise.resolve({ columns: [...sales.columns, ...steps.flatMap((s) => (s.op === "add_column" ? [{ name: s.name, data_type: "String" }] : []))], rows: [], total_rows: 9 });
    },
    answer: (question, _, model) => {
      const formula = model.measures[model.measures.length - 1]?.formula;
      if (question.groups.length === 0 && formula === "BAD") return Promise.reject(new Error("Unknown function BAD."));
      return Promise.resolve({ rows: Array.from({ length: 20 }, (_, i) => [`g${i}`, i]), types: ["String", "Float64"], truncated: false });
    },
  };
  const plan: AiPlan = {
    summary: "",
    cleaning: [
      step({ action: "add_column", column: "Group", value: "[City]" }),
      step({ column: "Town" }),
      step({ column: "Day" }),
      step({ action: "keep_rows", column: "Amount", value: "> 99" }),
    ],
    measures: [
      { name: "Amount", table: "sales", formula: "SUM([Amount])", percent: false, reason: "" },
      { name: "Wrong", table: "sales", formula: "BAD", percent: true, reason: "" },
    ],
    pages: [{ name: "One", filters: ["City", "Nothing"], charts: [chart({ group: "Group", value: "Amount", summary: "measure" }), chart({ group: "Town" }), chart({ value: "Wrong", summary: "measure" })] }],
  };

  it("runs each item on the result of the items before it, and keeps the errors", async () => {
    const checked = await checkPlan(plan, project, engine);
    expect(checked.tables[0].items.map((i) => i.error)).toEqual([null, "The table sales has no column Town.", "The table already has this step.", "The step removes all rows."]);
    expect(checked.after.recipes.s.steps).toEqual([{ op: "trim", column: "Day" }, { op: "add_column", name: "Group", formula: "[City]" }]);
    // The name of a measure cannot be the name of a column.
    expect(checked.measures.map((m) => [m.value?.name, m.error])).toEqual([["Amount 2", null], [undefined, "Unknown function BAD."]]);
    const [top] = chartsOf(checked);
    expect(top.wells).toMatchObject({ axis: [{ column: "Group" }], values: [{ column: "Amount 2", measure: true }] });
    // 20 bars are too many, so the chart shows the largest groups and says it.
    expect(top).toMatchObject({ title: "T (top 15)", filters: [{ mode: "top", count: 15 }] });
    expect(checked.pages[0].filters).toEqual([{ field: { dataset: "s", column: "City" }, date: false }]);
    expect(errorsOf(checked)).toHaveLength(6);
  });

  it("multiplies the goal of each period, so that a total has a correct goal", async () => {
    const dated = { ...project, tables: [sales, shops], recipes: { ...project.recipes, h: { versionId: "h1", steps: [] } } };
    const item = chart({ kind: "kpi", title: "Sales", group: "Opened", period: "month", goal: "500" });
    const checked = await checkPlan({ summary: "", cleaning: [], measures: [], pages: [{ name: "One", filters: [], charts: [item] }] }, dated, engine);
    expect(checked.measures.map((m) => m.value)).toEqual([{ name: "Sales (goal)", dataset: "h", formula: "500 * (DATEDIFF(MIN([Opened]), MAX([Opened]), MONTH) + 1)" }]);
    expect(chartsOf(checked)[0].wells.goal).toEqual([{ dataset: "h", column: "Sales (goal)", measure: true }]);
  });

  it("finds that a chart needs an item that the user removed", async () => {
    const checked = await checkPlan(without(plan, plan.cleaning[0]), project, engine);
    expect(checked.pages[0].charts[0].error).toBe("There is no column Group.");
  });
});

describe("the check of the numbers in a text", () => {
  const results: ChartResult[] = [
    {
      chart: 1,
      title: "Sales by year",
      columns: ["Year", "sum of Amount"],
      rows: [
        ["2025", 1234567.891],
        ["2026", 0.3838],
      ],
      facts: ["2025 has 62.5% of the total."],
      visual: newVisual("table", 0, 0),
    },
    { chart: 2, title: "Months", columns: ["Month", "sum of Amount"], rows: [["June", 4_814_300]], facts: [], visual: newVisual("table", 0, 0) },
  ];
  it.each([
    "In 2025 the sales were 1,234,568.",
    "En 2025 las ventas fueron 1.234.567,89.",
    "The sales were 1.23 million, or 62.5% of the total.",
    "Las ventas fueron de 1,2 millones.",
    "The rate was 38.4% in 2026.",
    "La tasa fue 0,384.",
    "In June the sales were 4,814,300.",
  ])("accepts %s", (text) => expect(unverified(text, results, results[0])).toEqual([]));

  it.each([
    ["The sales grew 45%.", ["45%"]],
    ["One group has 100% of the sales.", ["100%"]],
    // The value is near a value of another chart only.
    ["The total is 4,800,000.", ["4,800,000"]],
    ["The sales were 1,334,568 in 2025.", ["1,334,568"]],
    ["Las ventas fueron de 3 millones en 2024.", ["3 millones", "2024"]],
  ])("refuses %s", (text, missing) => expect(unverified(text, results, results[0])).toEqual(missing));

  it("puts the title of a chart in the place of its number", () => {
    expect(withTitles("Chart 2 y el gráfico 2 muestran junio.", results)).toBe("“Months” y el “Months” muestran junio.");
    // A chart that does not exist stays, so its number is not found.
    expect(unverified(withTitles("Chart 9 shows June.", results), results)).toEqual(["9"]);
  });
});

describe("the results for the model", () => {
  afterEach(() => clearMocks());

  it("leave out a chart whose groups are personal data, and wait for the profile", async () => {
    const calls = mockBackend(undefined, [dataset]);
    const table = { id: dataset.id, name: "ventas", columns: [{ name: "producto", data_type: "String" }, { name: "precio", data_type: "Float64" }] };
    const chart = { ...newVisual("column", 0, 0), wells: { axis: [{ dataset: dataset.id, column: "producto" }], values: [{ dataset: dataset.id, column: "precio", fn: "sum" as const }] } };
    const total = { ...newVisual("card", 0, 0), wells: { values: chart.wells.values } };
    const titles = async () => (await resultsOf(new QueryClient(), [chart, total], [table], EMPTY_MODEL)).map((r) => r.visual.kind);
    expect(await titles()).toEqual(["column", "card"]);
    // The profile finds personal data in the values, so it is complete before the first result.
    expect(calls.map((c) => c.cmd).indexOf("dataset_profile_run")).toBeLessThan(calls.map((c) => c.cmd).indexOf("dataset_preview"));
    await invoke("dataset_save_catalog", { datasetId: dataset.id, catalog: { description: "", columns: [{ name: "producto", description: "", personal: true }] } });
    expect(await titles()).toEqual(["card"]);
  });
});

describe("the AI view", () => {
  afterEach(() => {
    clearMocks();
    localStorage.clear();
    aiPlan.cleaning.length = 2;
  });

  it("lets the analyst change or dismiss a suggestion of the model", async () => {
    localStorage.setItem("datara.ai.provider", "ollama");
    aiPlan.cleaning.push({ table: "ventas", action: "fill_blanks", column: "precio", value: "median", reason: "A blank price hides a sale." });
    const calls = mockBackend("C:\\data\\ventas.csv", [dataset]);
    renderApp(`/projects/${saved.id}/guide`);
    fireEvent.click(await screen.findByRole("button", { name: "Let the AI do it" }));
    fireEvent.change(screen.getByLabelText("What must the dashboard answer?"), { target: { value: "Which product sells most?" } });
    const make = screen.getByRole("button", { name: "Make a plan" });
    await waitFor(() => expect(make).toBeEnabled());
    fireEvent.click(make);

    const fixes = within(await screen.findByRole("region", { name: "Corrections of ventas" }));
    const card = within(fixes.getByRole("article", { name: "Suggestion: Fill the blanks of precio with the median" }));
    expect(card.getByText("Proposed by AI")).toBeInTheDocument();
    const trim = within(fixes.getByRole("article", { name: /^Suggestion: Remove the white space/ }));
    fireEvent.click(trim.getByRole("button", { name: /^Dismiss:/ }));
    fireEvent.change(trim.getByLabelText("Why do you dismiss it?"), { target: { value: "The spaces are a code." } });
    fireEvent.click(trim.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(fixes.queryByRole("article", { name: /^Suggestion: Remove the white space/ })).not.toBeInTheDocument());
    // A new plan of the model does not bring the dismissed suggestion back.
    const again = screen.getByRole("button", { name: "Make another plan" });
    await waitFor(() => expect(again).toBeEnabled());
    fireEvent.click(again);
    await waitFor(() => expect(calls.filter((c) => c.cmd === "ai_plan")).toHaveLength(2));
    await waitFor(() => expect(screen.getByRole("button", { name: "Create the dashboard" })).toBeEnabled());
    expect(within(screen.getByRole("region", { name: "Corrections of ventas" })).queryByRole("article", { name: /^Suggestion: Remove the white space/ })).not.toBeInTheDocument();

    const after = within(screen.getByRole("region", { name: "Corrections of ventas" }));
    const later = within(after.getByRole("article", { name: "Suggestion: Fill the blanks of precio with the median" }));
    fireEvent.click(later.getByRole("button", { name: /^Preview and change/ }));
    fireEvent.click(await later.findByRole("button", { name: "Change the step" }));
    fireEvent.change(later.getByLabelText("Fill with"), { target: { value: "mean" } });
    fireEvent.click(later.getByRole("button", { name: "Save change" }));
    const changed = await after.findByRole("article", { name: "Suggestion: Fill the blanks of precio with the mean" });
    expect(changed).toHaveTextContent("Proposed by AI · changed by you");

    await waitFor(() => expect(screen.getByRole("button", { name: "Create the dashboard" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Create the dashboard" }));
    await waitFor(() => expect(calls.find((c) => c.cmd === "dataset_apply_recipe")?.args.steps?.at(-1)).toEqual({ op: "fill_null", column: "precio", strategy: "mean", value: null }));
  });

  it("makes a plan, shows the check, creates the dashboard and keeps only verified conclusions", async () => {
    localStorage.setItem("datara.ai.provider", "ollama");
    const calls = mockBackend("C:\\data\\ventas.csv", [dataset]);
    renderApp(`/projects/${saved.id}/guide`);
    fireEvent.click(await screen.findByRole("button", { name: "Let the AI do it" }));
    fireEvent.change(screen.getByLabelText("What must the dashboard answer?"), { target: { value: "Which product sells most?" } });
    const make = screen.getByRole("button", { name: "Make a plan" });
    await waitFor(() => expect(make).toBeEnabled());
    fireEvent.click(make);

    // The review has the correction that works and the one that does not.
    const fixes = await screen.findByRole("region", { name: "Corrections of ventas" });
    expect(within(fixes).getByText(/Left out: trim: tienda/)).toBeInTheDocument();
    expect(within(fixes).getAllByLabelText("Datara ran it")).toHaveLength(1);
    expect(screen.getByRole("region", { name: "Page Products" })).toHaveTextContent("Price by product");
    // The user can send the errors to the model.
    fireEvent.click(screen.getByRole("button", { name: "Ask the model to correct the plan" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Create the dashboard" })).toBeEnabled());
    const requests = calls.filter((c) => c.cmd === "ai_plan").map((c) => (c.args as unknown as { notes: string }).notes);
    expect(requests).toHaveLength(2);
    expect(requests[0]).toContain('Recommended correction of ventas: trim, column "producto"');
    expect(requests[1]).toContain("The table ventas has no column tienda.");
    expect(calls.some((c) => c.cmd === "dataset_apply_recipe")).toBe(false);

    // The plan stays when the user opens another view.
    fireEvent.click(screen.getByRole("link", { name: "Data" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Page Products" })).toBeNull());
    fireEvent.click(screen.getByRole("link", { name: "Guide" }));

    fireEvent.click(await screen.findByRole("button", { name: "Create the dashboard" }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "dataset_apply_recipe")).toBe(true));
    expect(await screen.findByText("The dashboard is ready")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Verified conclusions" })).toHaveTextContent("Each product has 1.5.");
    expect(screen.getByRole("region", { name: "Conclusions left out" })).toHaveTextContent(/Not found: 80%.*It has no number to check/);
    await waitFor(() => {
      const report = calls.filter((c) => c.cmd === "document_save" && c.args.kind === "report").pop();
      const text = JSON.stringify(report?.args.body);
      expect(text).toContain("Price by product");
      expect(text).toContain("The two products are equal");
      expect(text).not.toContain("80%");
    });
  });
});
