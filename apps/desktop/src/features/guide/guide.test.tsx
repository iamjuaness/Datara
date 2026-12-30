import { clearMocks } from "@tauri-apps/api/mocks";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { detail, savedProfile, dataset, mockBackend, project } from "../../test/backend";
import { renderApp } from "../../test/render-app";
import type { LabDoc } from "../lab/doc";
import type { Profile } from "../datasets/api";
import { EMPTY_MODEL, type Table } from "../model/doc";
import { emptyReport, newPage, reportSchema } from "../report/doc";
import { addCharts, FINDINGS } from "../report/edit";
import type { TableFacts } from "../report/quickReport";
import { recommendCharts } from "./charts";
import { corrections, health, stepsOf } from "./cleaning";
import { respell } from "./ConnectStep";
import { withFindings } from "./findings";

// jsdom has no canvas.
vi.mock("../report/EChart", () => ({ EChart: ({ label }: { label: string }) => <p>Chart of {label}</p>, chartImage: () => null }));

type Column = [name: string, type: string, distinct: number, min: string | number, max: string | number];
function make(rows: number, columns: Column[]): { table: Table; facts: TableFacts } {
  return {
    table: { id: "t", name: "store", columns: columns.map(([name, data_type]) => ({ name, data_type })) },
    facts: { rows, columns: columns.map(([name, type, distinct, min, max]) => ({ dataset: "t", name, type, distinct, min, max })) },
  };
}
const store = make(12_000, [
  ["Order ID", "String", 12_000, "a", "z"],
  ["Order Date", "Date", 1000, "2023-01-01", "2025-12-30"],
  ["Region", "String", 4, "Coast", "West"],
  ["Product", "String", 20, "Bag", "Tent"],
  ["Discount", "Float64", 5, 0, 0.4],
  ["Sales", "Float64", 9000, 1, 9600],
]);
const profile = (parts: Partial<Profile>): Profile => ({ row_count: 10, duplicate_rows: 0, columns: [], correlations: [], issues: [], ...parts });

describe("the recommended corrections", () => {
  const issue = { severity: "high", count: 2, message: "" } as const;

  it("selects the safe corrections, in the order in which they must run", () => {
    const list = corrections(
      profile({
        issues: [
          { ...issue, kind: "nulls", column: "price" },
          { ...issue, kind: "text_date", column: "day", hint: { type: "date", format: "%d/%m/%Y", other: "%m/%d/%Y" } },
          { ...issue, kind: "totals", column: "city" },
          { ...issue, kind: "variants", column: "city" },
          { ...issue, kind: "whitespace", column: "city" },
          { ...issue, kind: "nulls", column: "empty", count: 10 },
          // The day is not a date yet, so the advice for its blanks waits for the next profile.
          { ...issue, kind: "nulls", column: "day" },
        ],
      }),
    );
    expect(list.map((c) => [c.issue.kind, c.recommended])).toEqual([
      ["whitespace", true],
      ["variants", true],
      ["totals", true],
      ["text_date", false],
      ["nulls", false],
      ["nulls", true],
    ]);
    // The user selects the second order of the date.
    expect(stepsOf(list, (i) => (i === 3 ? 1 : list[i].recommended ? 0 : null)).map((s) => s.op)).toEqual(["trim", "unify", "remove_totals", "parse_date", "drop"]);
  });

  it("removes equal rows only if the table has a key", () => {
    const equal = { ...issue, kind: "duplicate_rows", column: null } as const;
    const column = { name: "order_id", data_type: "Int64", null_count: 0, distinct_count: 9, whitespace_count: 0, outlier_count: 0, min: "1", max: "9", numeric: null, top_values: [], histogram: [] };
    expect(corrections(profile({ issues: [equal] }))[0].recommended).toBe(false);
    expect(corrections(profile({ issues: [equal], columns: [column] }))[0]).toMatchObject({ recommended: true, steps: [{ op: "dedupe", columns: [] }] });
  });
});

describe("the health of a table", () => {
  it("is the part of the cells without a problem", () => {
    const issue = { severity: "high", message: "" } as const;
    const column = { name: "a", data_type: "String", null_count: 0, distinct_count: 9, whitespace_count: 0, outlier_count: 0, min: "1", max: "9", numeric: null, top_values: [], histogram: [] };
    const table = { row_count: 10, columns: [column, { ...column, name: "b" }] };
    expect(health(profile(table))).toBe(1);
    // Two cells of 20, and one row with two cells. An outlier can be correct.
    expect(health(profile({ ...table, issues: [{ ...issue, kind: "nulls", column: "a", count: 2 }, { ...issue, kind: "duplicate_rows", column: null, count: 1 }, { ...issue, kind: "outliers", column: "b", count: 5 }] }))).toBeCloseTo(0.8);
    // A column cannot have more problems than cells.
    expect(health(profile({ ...table, issues: [{ ...issue, kind: "nulls", column: "a", count: 8 }, { ...issue, kind: "text_number", column: "a", count: 10 }] }))).toBe(0.5);
  });
});

describe("the keys without a match", () => {
  it("get the spelling of the other table", () => {
    expect([...respell(["CALI", " bogota", "Quito"], ["Cali", "Bogotá"])]).toEqual([
      ["CALI", "Cali"],
      [" bogota", "Bogotá"],
    ]);
  });
});

describe("the recommended charts", () => {
  it("answers questions about time, groups, distribution and relations", () => {
    const correlations = [{ left: "Discount", right: "Sales", value: -0.62 }];
    const list = recommendCharts(store.table, store.facts, profile({ correlations }), EMPTY_MODEL);
    expect(list.map((r) => [r.visual.kind, r.question])).toEqual([
      ["card", "What is the sum of Sales?"],
      ["line", "How does Sales change in time?"],
      ["bar", "Which Region has the most Sales?"],
      ["bar", "Which Product has the most Sales?"],
      ["donut", "What part of the Sales does each Region have?"],
      ["area", "Does the change in time come from one Region?"],
      ["histogram", "How are the values of Sales distributed?"],
      ["boxplot", "Is Sales different for each Region?"],
      ["scatter", "Do Discount and Sales change together?"],
      ["column", "Which months of the year have more Sales?"],
    ]);
    expect(list.find((r) => r.visual.kind === "scatter")?.reason).toContain("-0.62");
    expect(reportSchema.safeParse({ version: 1, pages: [{ ...newPage("a"), visuals: list.map((r) => r.visual) }] }).success).toBe(true);
  });

  it("makes a measure for a yes or no column, and does not change a measure of the user", () => {
    const people = make(891, [
      ["Survived", "Int64", 2, 0, 1],
      ["Sex", "String", 2, "female", "male"],
    ]);
    const mine = { name: "Survived rate", dataset: "t", formula: "1" };
    const [first] = recommendCharts(people.table, people.facts, null, { ...EMPTY_MODEL, measures: [mine] });
    expect(first.measures).toMatchObject([{ name: "Survived rate 2", formula: "AVERAGE([Survived])" }]);
    expect(first.visual.wells.values).toEqual([{ dataset: "t", column: "Survived rate 2", measure: true }]);
  });

  it("puts the charts on pages without covering another chart", () => {
    const visuals = recommendCharts(store.table, store.facts, null, EMPTY_MODEL).map((r) => r.visual);
    const doc = addCharts(emptyReport(), visuals);
    expect(doc.pages.map((p) => p.name)).toEqual(["Charts", "Charts 2"]);
    expect(doc.pages.flatMap((p) => p.visuals)).toHaveLength(visuals.length);
    for (const page of doc.pages) {
      for (const [i, a] of page.visuals.entries()) {
        for (const b of page.visuals.slice(i + 1)) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
      }
    }
  });

  it("writes a finding again in its place", () => {
    const once = withFindings(emptyReport(), [{ title: "Sales by Region", text: "• old" }]);
    const twice = withFindings(once, [{ title: "Sales by Region", text: "• new" }]);
    expect(twice.pages.find((p) => p.name === FINDINGS)?.visuals.map((v) => v.text)).toEqual(["• new"]);
  });
});

describe("the guide", () => {
  afterEach(() => clearMocks());

  it("finds the problems, applies the recommended corrections and adds charts", async () => {
    const calls = mockBackend("C:\\data\\ventas.csv", [dataset]);
    renderApp(`/projects/${project.id}/guide`);
    const steps = await screen.findByRole("navigation", { name: "Steps of the analysis" });
    expect(await screen.findByRole("heading", { name: "Clean the data" })).toBeInTheDocument();
    // The mock has one safe correction and one that the user must decide.
    const trim = await screen.findByRole("checkbox", { name: /^producto: Remove the white space/ });
    expect(trim).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /^precio: Fill the blanks/ })).not.toBeChecked();
    expect(calls.filter((c) => c.cmd === "dataset_profile_run")).toHaveLength(1);
    fireEvent.click(await screen.findByRole("button", { name: "Apply 1 correction" }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "dataset_apply_recipe")).toBe(true));
    expect(calls.find((c) => c.cmd === "dataset_apply_recipe")?.args.steps).toContainEqual({ op: "trim", column: "producto" });

    fireEvent.click(within(steps).getByRole("button", { name: /Explore/ }));
    const add = await screen.findByRole("button", { name: /^Add to the report: What is the usual precio/ });
    fireEvent.click(add);
    expect(add).toBeDisabled();
    await waitFor(() => expect(within(steps).getByText("1 visual in the report")).toBeInTheDocument());

    fireEvent.click(within(steps).getByRole("button", { name: /Check/ }));
    expect(await screen.findByText("1. Read the source")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Calculation of each chart" })).toBeInTheDocument();
  });

  const labOf = (calls: ReturnType<typeof mockBackend>) => calls.filter((c) => c.cmd === "document_save" && c.args.kind === "lab").at(-1)?.args.body as LabDoc | undefined;

  it("lets the analyst change a suggestion and writes the proposal, the change and the reason", async () => {
    const calls = mockBackend("C:\\data\\ventas.csv", [dataset]);
    renderApp(`/projects/${project.id}/guide`);
    const card = within(await screen.findByRole("article", { name: "Suggestion: Fill the blanks of precio with the median" }));
    expect(card.getByText("Proposed by Datara")).toBeInTheDocument();
    fireEvent.click(card.getByRole("button", { name: /^Preview and change/ }));
    fireEvent.click(await card.findByRole("button", { name: "Change the step" }));
    fireEvent.change(card.getByLabelText("Fill with"), { target: { value: "mean" } });
    fireEvent.click(within(card.getByRole("group", { name: /same group/ })).getByLabelText("producto"));
    fireEvent.click(card.getByRole("button", { name: "Save change" }));

    const changed = within(screen.getByRole("article", { name: "Suggestion: Fill the blanks of precio with the mean by producto" }));
    expect(changed.getByText("Proposed by Datara · changed by you")).toBeInTheDocument();
    expect(changed.getByText(/^Each blank gets the mean of its group by producto\./)).toBeInTheDocument();
    // The preview runs the step of the analyst, and it saves nothing.
    await waitFor(() => expect(calls.some((c) => c.cmd === "dataset_preview" && JSON.stringify(c.args.page?.steps).includes('"by":["producto"]'))).toBe(true));
    expect(calls.some((c) => c.cmd === "dataset_apply_recipe")).toBe(false);

    fireEvent.click(changed.getByRole("button", { name: /^Apply:/ }));
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "dataset_apply_recipe")?.args.steps?.at(-1)).toEqual({ op: "fill_null", column: "precio", strategy: "mean", value: null, by: ["producto"] }),
    );
    await waitFor(() => expect(labOf(calls)?.journal.some((e) => e.why?.startsWith("Each blank gets the mean of its group by producto."))).toBe(true));
    const entry = labOf(calls)?.journal.find((e) => e.why);
    expect(entry?.detail).toContain("Proposal of Datara: Fill the blanks of precio with the median");
    expect(entry?.detail).toContain("Change by you: Fill the blanks of precio with the mean by producto");
  });

  it("changes a proposed mean to the mean by ranges of age and gender, and applies it", async () => {
    const columns = savedProfile.columns as unknown as Record<string, unknown>[];
    const before = { columns: [...detail.columns], profile: [...columns] };
    const price = savedProfile.columns[1];
    const numbers = { mean: 30, std: 10, q1: 22, median: 30, q3: 40 };
    columns.splice(
      1,
      1,
      { ...price, numeric: numbers },
      { ...price, name: "age", null_count: 0, numeric: numbers },
      { ...price, name: "gender", data_type: "String", null_count: 0, distinct_count: 2, numeric: null },
    );
    detail.columns.push({ name: "age", data_type: "Int64" }, { name: "gender", data_type: "String" });
    try {
      const calls = mockBackend("C:\\data\\ventas.csv", [dataset]);
      renderApp(`/projects/${project.id}/guide`);
      const card = within(await screen.findByRole("article", { name: "Suggestion: Fill the blanks of precio with the mean" }));
      fireEvent.click(card.getByRole("button", { name: /^Preview and change/ }));
      fireEvent.click(await card.findByRole("button", { name: "Change the step" }));
      fireEvent.click(within(card.getByRole("group", { name: /same group/ })).getByLabelText("gender"));
      fireEvent.click(card.getByRole("button", { name: "Add ranges of a number column" }));
      fireEvent.change(card.getByLabelText(/^Ranges of/), { target: { value: "age" } });
      fireEvent.change(card.getByLabelText(/^Limits/), { target: { value: "18, 40" } });
      fireEvent.click(card.getByRole("button", { name: "Save change" }));

      const name = "Suggestion: Fill the blanks of precio with the mean by gender and ranges of age (18, 40)";
      const changed = within(await screen.findByRole("article", { name }));
      const grouped = { op: "fill_null", column: "precio", strategy: "mean", value: null, by: ["gender"], bands: [{ column: "age", edges: ["18", "40"] }] };
      expect(await changed.findByRole("table", { name: "Preview of precio" })).toBeInTheDocument();
      expect(calls.some((c) => c.cmd === "dataset_preview" && c.args.page?.steps?.some((s) => JSON.stringify(s) === JSON.stringify(grouped)))).toBe(true);
      expect(calls.some((c) => c.cmd === "dataset_apply_recipe")).toBe(false);
      fireEvent.click(changed.getByRole("button", { name: /^Apply:/ }));
      await waitFor(() => expect(calls.find((c) => c.cmd === "dataset_apply_recipe")?.args.steps?.at(-1)).toEqual(grouped));
    } finally {
      detail.columns.splice(0, detail.columns.length, ...before.columns);
      columns.splice(0, columns.length, ...before.profile);
    }
  });

  it("does not show a dismissed suggestion again for the same data", async () => {
    const documents = {};
    const calls = mockBackend("C:\\data\\ventas.csv", [dataset], [], [], documents);
    const first = renderApp(`/projects/${project.id}/guide`);
    const name = "Suggestion: Fill the blanks of precio with the median";
    const card = within(await screen.findByRole("article", { name }));
    fireEvent.click(card.getByRole("button", { name: /^Dismiss:/ }));
    expect(card.getByRole("button", { name: "Confirm" })).toBeDisabled();
    fireEvent.change(card.getByLabelText("Why do you dismiss it?"), { target: { value: "A blank price means a free sample." } });
    fireEvent.click(card.getByRole("button", { name: "Confirm" }));
    expect(screen.queryByRole("article", { name })).not.toBeInTheDocument();
    first.unmount();
    await waitFor(() => expect(labOf(calls)?.dismissed).toHaveLength(1));
    expect(labOf(calls)?.journal.find((e) => e.kind === "dismissed")).toMatchObject({ why: "A blank price means a free sample.", title: "Dismissed: Fill the blanks of precio with the median" });

    mockBackend("C:\\data\\ventas.csv", [dataset], [], [], documents);
    renderApp(`/projects/${project.id}/guide`);
    expect(await screen.findByRole("article", { name: /^Suggestion: Remove the white space/ })).toBeInTheDocument();
    expect(screen.queryByRole("article", { name })).not.toBeInTheDocument();
  });
});
