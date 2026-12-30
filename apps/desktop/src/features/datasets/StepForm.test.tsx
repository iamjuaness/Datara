import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { dataset, mockBackend } from "../../test/backend";
import { SplitForm } from "../data/SplitForm";
import { stepSchema, type Step } from "./api";
import { findSteps, OPS, STEP_GROUPS, StepForm, type Op } from "./StepForm";
import { describe as sentence } from "./steps";

const columns = [
  { name: "Region", data_type: "String" },
  { name: "Order ID", data_type: "String" },
  { name: "Producto", data_type: "String" },
  { name: "Sales", data_type: "Float64" },
  { name: "Age", data_type: "Int64" },
  { name: "Day", data_type: "Date" },
];
const source = { datasetId: dataset.id, versionId: null, steps: [], name: "sales" };

function show(props: { op?: Op; initial?: Step; column?: string; onOp?: (op: Op) => void }) {
  const calls = mockBackend(undefined, [dataset]);
  const onAdd = vi.fn<(step: Step) => void>();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <StepForm {...props} columns={columns} source={source} datasets={[{ id: dataset.id, name: dataset.name }]} onAdd={onAdd} />
    </QueryClientProvider>,
  );
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  /** Sends the form and gives the step. */
  const save = () => {
    fireEvent.click(screen.getByRole("button", { name: "Add step" }));
    return onAdd.mock.lastCall?.[0];
  };
  return { calls, onAdd, save, type };
}

const other = { dataset_id: dataset.id, version_id: "019b2c4e-0000-7000-8000-0000000000v1" };

/** Steps of each kind with all their options, and with the options that an old recipe does not have. */
const STEPS: { [O in Op]: Extract<Step, { op: O }>[] } = {
  select: [{ op: "select", columns: ["Sales", "Region", "Gone"] }],
  drop: [{ op: "drop", columns: ["Region"] }],
  rename: [{ op: "rename", from: "Region", to: "Area" }],
  cast: [{ op: "cast", column: "Sales", to: "Int64" }],
  add_column: [{ op: "add_column", name: "Double", formula: "[Sales] * 2" }],
  filter: [
    { op: "filter", column: "Region", condition: "equals", value: " a, b " },
    { op: "filter", column: "Region", condition: "is_null" },
    { op: "filter", column: "Region", condition: "in", value: null, values: ["North, east", null, "Café"] },
    { op: "filter", column: "Region", condition: "not_in", value: null, values: [null] },
  ],
  sort: [
    { op: "sort", column: "Sales", descending: true },
    { op: "sort", column: "Region", descending: false, then: [{ column: "Sales", descending: true }, { column: "Day", descending: false }] },
  ],
  aggregate: [
    {
      op: "aggregate",
      by: ["Region"],
      aggregations: [{ function: "sum", column: "Sales" }, { function: "measure", column: "Margin" }],
      measures: [{ name: "Margin", formula: "SUM([Sales]) / 2" }],
    },
  ],
  join: [
    {
      op: "join",
      ...other,
      how: "left",
      on: [{ left: "Order ID", right: "producto" }, { left: "Region", right: "precio" }],
      prefix: "Prices.",
      steps: [{ op: "trim", column: "producto" }],
    },
    { op: "join", ...other, how: "anti", on: [{ left: "Order ID", right: "producto" }] },
  ],
  union: [
    { op: "union", ...other },
    { op: "union", ...other, fill: true, source: { name: "year", this: "2025", other: "2026" } },
  ],
  dedupe: [{ op: "dedupe", columns: [] }],
  drop_nulls: [{ op: "drop_nulls", columns: ["Sales"] }],
  fill_null: [
    { op: "fill_null", column: "Sales", strategy: "mean", value: null },
    { op: "fill_null", column: "Sales", strategy: "value", value: " 0 " },
    { op: "fill_null", column: "Sales", strategy: "median", by: ["Region"], bands: [{ column: "Age", edges: ["18", "60"] }], fallback: "blank", flag: "Filled" },
    { op: "fill_null", column: "Day", strategy: "interpolate", by: ["Region"] },
  ],
  trim: [{ op: "trim", column: "Region" }],
  change_case: [{ op: "change_case", column: "Region", case: "upper" }],
  mask: [{ op: "mask", column: "Region", how: "partial" }],
  replace: [{ op: "replace", column: "Region", from: " a", to: null }],
  parse_date: [{ op: "parse_date", column: "Region", format: "%Y.%m" }],
  parse_number: [{ op: "parse_number", column: "Region", decimal_comma: true, unit: "kg" }],
  blank_values: [{ op: "blank_values", column: "Region", values: ["N/A", "-"] }],
  map_values: [{ op: "map_values", column: "Region", pairs: [{ from: "Calli", to: "Cali" }] }],
  unify: [{ op: "unify", column: "Region" }],
  remove_totals: [{ op: "remove_totals", column: "Region" }],
  remove_outliers: [
    { op: "remove_outliers", column: "Sales" },
    { op: "remove_outliers", column: "Sales", method: "mad", limit: "4", action: "flag", by: ["Region"], name: "strange" },
  ],
  split: [
    { op: "split", column: "Region", separator: "-", parts: 3 },
    { op: "split", column: "Region", separator: "-", parts: 2, mode: "last", names: ["a", "b"], remove: false },
    { op: "split", column: "Region", separator: "", parts: 3, mode: "one_surname", names: ["t", "n", "s"], remove: true },
  ],
  split_rows: [{ op: "split_rows", column: "Region", separator: ", " }],
  unpivot: [{ op: "unpivot", columns: ["Sales", "Age"], name: "Kind", value: "Number" }],
  pivot: [{ op: "pivot", rows: ["Region"], column: "Producto", values: ["Té", "Gone"], value: "Sales", function: "mean" }],
  window: [
    { op: "window", name: "before", function: "lag", column: "Sales", by: ["Region"], order_by: "Day", descending: true, size: 2 },
    { op: "window", name: "n", function: "row_number" },
  ],
  bin: [
    { op: "bin", column: "Age", name: "ages", method: "edges", edges: ["18", "60"], labels: ["young", "adult", "old"] },
    { op: "bin", column: "Age", name: "ages", method: "quantile", count: 4 },
  ],
  encode: [
    { op: "encode", column: "Region", how: "ordinal", values: ["Té", "Café", "Gone"], remove: true },
    { op: "encode", column: "Region", how: "one_hot", values: ["Café"] },
  ],
  scale: [{ op: "scale", column: "Sales", how: "robust", name: "scaled" }],
  extract: [{ op: "extract", column: "Region", pattern: " (\\d+)", name: "number" }],
  replace_pattern: [{ op: "replace_pattern", column: "Region", pattern: "\\s+", to: " " }],
  add_index: [{ op: "add_index", name: "row" }],
  limit: [{ op: "limit", rows: 10 }],
  sample: [
    { op: "sample", rows: 10 },
    { op: "sample", rows: 10, seed: 0, by: ["Region"] },
  ],
  partition: [{ op: "partition", from: 80, to: 100, seed: 7, by: ["Region"] }],
  remove_rows: [{ op: "remove_rows", rows: [9, 3, 4] }],
  skip_rows: [{ op: "skip_rows", first: 1, last: 0 }],
  promote_header: [{ op: "promote_header" }],
  sql: [{ op: "sql", query: "SELECT * FROM data JOIN Old ON true", tables: [{ name: "Old", ...other }] }],
};

describe("a step that the user edits", () => {
  it.each(Object.values(STEPS).flat().map((step) => [sentence(step), step] as const))("stays equal without a change: %s", async (_, step) => {
    // The text of the recipe comes from the backend. The schema must not remove an option.
    expect(stepSchema.parse(step)).toEqual(step);
    if (step.op !== "split" && step.op !== "split_rows") {
      const { save } = show({ initial: step });
      expect(save()).toEqual(step);
      return;
    }
    mockBackend(undefined, [dataset]);
    const onSubmit = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SplitForm datasetId={dataset.id} versionId={null} steps={[]} columns={{ texts: ["Region"], all: ["Region"] }} initial={step} onSubmit={onSubmit} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Save step" }));
    expect(onSubmit).toHaveBeenCalledWith(step);
  });

  it("keeps the options that the user does not change", async () => {
    const [join] = STEPS.join;
    let form = show({ initial: join });
    form.type("Keep", "inner");
    expect(form.save()).toEqual({ ...join, how: "inner" });
    cleanup();

    const [group] = STEPS.aggregate;
    form = show({ initial: group });
    fireEvent.click(screen.getByLabelText("Day"));
    expect(form.save()).toEqual({ ...group, by: ["Region", "Day"] });
    cleanup();

    const [turn] = STEPS.unpivot;
    form = show({ initial: turn });
    fireEvent.click(screen.getByLabelText("Age"));
    expect(form.save()).toEqual({ ...turn, columns: ["Sales"] });
    cleanup();

    const list = STEPS.filter[2];
    form = show({ initial: list });
    fireEvent.click(await screen.findByRole("checkbox", { name: /Té/ }));
    expect(form.save()).toEqual({ ...list, values: ["North, east", null, "Café", "Té"] });
    form.type("Another value", "Pasto, centro");
    fireEvent.click(screen.getByRole("button", { name: "Add value" }));
    expect(form.save()).toMatchObject({ values: ["North, east", null, "Café", "Té", "Pasto, centro"] });
  });
});

it("joins two tables with the columns that have the same name, and counts the matches first", async () => {
  const { save, type } = show({ op: "join" });
  await screen.findByRole("option", { name: "producto" });
  expect(save()).toEqual({ op: "join", dataset_id: dataset.id, version_id: null, how: "left", on: [{ left: "Producto", right: "producto" }] });
  expect(await screen.findByText("90 of the 120 rows have a match in ventas. 30 have no match.")).toBeInTheDocument();
  expect(screen.getByText(/^The join repeats rows.*: 120 rows become 150\. A sum/)).toBeInTheDocument();
  type("Keep", "semi");
  expect(screen.queryByText(/The join repeats rows/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Add another key" }));
  type("Column 2", "Day");
  type("Other column 2", "precio");
  expect(save()).toMatchObject({ how: "semi", on: [{ left: "Producto", right: "producto" }, { left: "Day", right: "precio" }] });
});

it("groups with the selected summary and offers only numbers for a sum", () => {
  const { save, type } = show({ op: "aggregate" });
  expect(save()).toEqual({ op: "aggregate", by: [], aggregations: [{ function: "count", column: null }] });
  type("Summary", "sum");
  fireEvent.click(screen.getByLabelText("Region"));
  expect(screen.queryByRole("option", { name: "Order ID" })).not.toBeInTheDocument();
  expect(save()).toEqual({ op: "aggregate", by: ["Region"], aggregations: [{ function: "sum", column: "Sales" }] });
});

it("fills the blanks with the mean of the gender and the range of ages", () => {
  const { onAdd, save, type } = show({ op: "fill_null", column: "Sales" });
  type("Fill with", "mean");
  fireEvent.click(screen.getByLabelText("Region"));
  fireEvent.click(screen.getByRole("button", { name: "Add ranges of a number column" }));
  type("Ranges of", "Age");
  type("Limits", "60, 18");
  save();
  expect(screen.getByRole("alert")).toHaveTextContent("Write the limits from small to large.");
  expect(onAdd).not.toHaveBeenCalled();
  type("Limits", "18, 60");
  type("A group without values", "blank");
  type("Column that marks the filled cells", "Filled");
  const step = save();
  expect(step).toEqual({ op: "fill_null", column: "Sales", strategy: "mean", value: null, by: ["Region"], bands: [{ column: "Age", edges: ["18", "60"] }], fallback: "blank", flag: "Filled" });
  expect(step && sentence(step)).toBe("Fill the blanks of Sales with the mean by Region and ranges of Age (18, 60). A group without values stays blank. Mark them in Filled");
});

it("shows the limits and names that the step has after a line or a method changes", () => {
  const { save, type } = show({ op: "fill_null", column: "Sales" });
  type("Fill with", "mean");
  const add = screen.getByRole("button", { name: "Add ranges of a number column" });
  fireEvent.click(add);
  type("Limits", "1, 2");
  fireEvent.click(add);
  type("Limits 2", "3, 4");
  fireEvent.click(screen.getByRole("button", { name: "Remove line 1" }));
  expect(screen.getByLabelText("Limits")).toHaveValue("3, 4");
  expect(save()).toMatchObject({ bands: [{ edges: ["3", "4"] }] });

  type("Step", "bin");
  type("Names of the ranges, one in each line (optional)", "Low");
  type("Ranges with", "quantile");
  expect(screen.getByLabelText("Names of the ranges, one in each line (optional)")).toHaveValue("");
});

it("gives the values of a column for a pivot and for the order of the codes", async () => {
  const { save, type } = show({ op: "pivot", column: "Producto" });
  fireEvent.click(screen.getByLabelText("Region"));
  save();
  expect(screen.getByRole("alert")).toHaveTextContent("Select one or more values.");
  fireEvent.click(await screen.findByLabelText("Select all"));
  expect(save()).toEqual({ op: "pivot", rows: ["Region"], column: "Producto", values: ["Café", "Té"], value: "Sales", function: "sum" });

  type("Step", "encode");
  type("Codes", "ordinal");
  fireEvent.click(await screen.findByLabelText("Select all"));
  fireEvent.click(screen.getByRole("button", { name: "Move Té up" }));
  expect(save()).toEqual({ op: "encode", column: "Producto", how: "ordinal", values: ["Té", "Café"] });
});

describe("the list of the steps", () => {
  it("has each step in one group", () => {
    expect(Object.values(STEP_GROUPS).flat().sort()).toEqual(Object.keys(OPS).sort());
  });

  it("finds a step with its name or with the name of another tool", async () => {
    const found = (text: string) => findSteps(text, "filter").flatMap(([, ops]) => ops).filter((op) => op !== "filter");
    expect(found("outliers")).toContain("remove_outliers");
    expect(found("melt")).toEqual(["unpivot"]);
    expect(found("train test")).toEqual(["partition"]);
    expect(found("zzz")).toEqual([]);

    const onOp = vi.fn();
    const { onAdd } = show({ onOp });
    const search = screen.getByLabelText("Find a step");
    fireEvent.change(search, { target: { value: "regex replace" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(screen.getByLabelText("Step")).toHaveValue("replace_pattern");
    expect(onAdd).not.toHaveBeenCalled();
    fireEvent.change(search, { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Step"), { target: { value: "split" } });
    await waitFor(() => expect(onOp).toHaveBeenCalledWith("split"));
  });
});

it("rounds the mean of a whole-number column", () => {
  const { save, type } = show({ op: "fill_null", column: "Age" });
  type("Fill with", "mean");
  expect(screen.getByLabelText("Round to a whole number")).toBeChecked();
  expect(save()).toMatchObject({ column: "Age", strategy: "mean", round: true });
  type("Column", "Sales");
  expect(screen.queryByLabelText("Round to a whole number")).not.toBeInTheDocument();
  expect(save()).not.toHaveProperty("round", true);
});
