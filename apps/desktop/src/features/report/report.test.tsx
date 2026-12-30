import { invoke } from "@tauri-apps/api/core";
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dataset, mockBackend, project } from "../../test/backend";
import { renderApp } from "../../test/render-app";
import { emptyReport, reportSchema, type Page, type ReportDoc } from "./doc";
import { reportFile } from "./exportFile";
import { newVisual } from "./fields";
import { crossOf, filtersOf, listFilter } from "./filters";
import { freePlace, moved, resized } from "./geometry";
import { toReport } from "./migrate";
import { narrative } from "./narrative";
import { AUTO } from "./format";

// jsdom has no canvas. The fake chart selects its first mark.
vi.mock("./EChart", () => ({
  EChart: ({ label, onPick }: { label: string; onPick?: (series: number, data: number) => void }) => (
    <button type="button" onClick={() => onPick?.(0, 0)}>
      Chart of {label}
    </button>
  ),
  chartImage: () => null,
}));

afterEach(() => clearMocks());

const page: Page = { id: "p", name: "Page 1", width: 1280, height: 720, filters: [], visuals: [] };

describe("the Report view", () => {
  it("keeps the buttons of an empty report on the page", async () => {
    mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/report`);
    const button = await screen.findByRole("button", { name: "Make a quick report" });
    // jsdom has no layout: these are the two rules that keep the buttons on a small page.
    expect(button.parentElement).toHaveClass("flex-wrap");
    expect(screen.getByTestId("empty-page").style.aspectRatio).toBe("1280 / 720");
  });

  it("makes a visual from fields, filters the page with a mark and saves the report", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/report`);
    const data = within(await screen.findByRole("region", { name: "Data" }));
    // A click on a number makes a card. The kind changes and keeps the field.
    fireEvent.click(data.getByLabelText("Use precio"));
    expect(await screen.findByRole("region", { name: "Sum of precio" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Column chart" }));
    fireEvent.click(data.getByLabelText("Use producto"));
    const chart = await screen.findByRole("button", { name: "Chart of Sum of precio" });
    expect(screen.getByRole("region", { name: "Sum of precio by producto" })).toBeInTheDocument();
    const steps = () => calls.filter((c) => c.cmd === "dataset_preview").map((c) => c.args.page?.steps?.[0] as { op: string; by?: string[] });
    expect(steps()).toContainEqual({ op: "aggregate", by: ["producto"], aggregations: [{ function: "sum", column: "precio" }] });

    // Nothing selected: the next field makes a new visual, and a mark of the first one filters it.
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(data.getByLabelText("Use precio"));
    fireEvent.click(chart);
    await waitFor(() => expect(steps()).toContainEqual({ op: "filter", column: "producto", condition: "in", values: ["Café"] }));
    fireEvent.click(screen.getByRole("button", { name: "Clear the selected mark" }));

    // A slow computer saves the report between two changes too.
    const last = () => calls.filter((c) => c.cmd === "document_save" && c.args.kind === "report").pop()?.args.body as ReportDoc | undefined;
    await waitFor(() => expect(last()?.pages[0].visuals.map((v) => v.kind)).toEqual(["column", "card"]));
    const saved = last() as ReportDoc;
    // The mark is not a part of the report.
    expect(saved.pages[0].filters).toEqual([]);
  });

  it("opens a new page and a copy of a page", async () => {
    mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/report`);
    fireEvent.click(await screen.findByRole("button", { name: "New page" }));
    expect(screen.getByRole("tab", { name: "Page 2" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByRole("tab", { name: "Insert" }));
    fireEvent.click(screen.getByRole("button", { name: "Duplicate page" }));
    expect(screen.getByRole("tab", { name: "Page 2 (copy)" })).toHaveAttribute("aria-selected", "true");
  });

  it("removes a visual and gives it back with undo", async () => {
    mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/report`);
    fireEvent.click((await screen.findAllByRole("button", { name: "Text box" }))[0]);
    expect(await screen.findByText("Double-click to type a text.")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Delete" });
    expect(screen.queryByText("Double-click to type a text.")).not.toBeInTheDocument();
    act(() => void fireEvent.keyDown(window, { key: "z", ctrlKey: true }));
    expect(screen.getByText("Double-click to type a text.")).toBeInTheDocument();
  });
});

describe("the export", () => {
  it("adds a cover, the method, the dictionary, the limits and the journal to the file", async () => {
    const note = { id: "n", at: "2026-12-20T10:00:00.000Z", actor: "you", kind: "note", title: "The prices have no tax.", why: "Finance told it." };
    const calls = mockBackend(undefined, [dataset], [], [], { lab: { journal: [note, { ...note, id: "r", kind: "refreshed", title: "Scheduled refresh" }] } });
    const catalog = { description: "One row for each sale.", columns: [{ name: "precio", description: "In dollars.", personal: null }] };
    await invoke("dataset_save_catalog", { datasetId: dataset.id, catalog });
    renderApp(`/projects/${project.id}/report`);
    fireEvent.click(within(await screen.findByRole("region", { name: "Data" })).getByLabelText("Use precio"));
    fireEvent.pointerDown((await screen.findAllByRole("button", { name: "Export" }))[0], { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: "HTML file" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Export the report" }));
    fireEvent.change(dialog.getByLabelText("Author"), { target: { value: "Ana" } });
    fireEvent.change(dialog.getByLabelText("Conclusions"), { target: { value: "Coffee sells the most.\nTea is second." } });
    fireEvent.change(dialog.getByLabelText("Other limits"), { target: { value: "Only one shop." } });
    // The journal has notes of the user, so it goes out only if the user selects it.
    expect(dialog.getByRole("checkbox", { name: /^Add the journal/ })).not.toBeChecked();
    fireEvent.click(dialog.getByRole("checkbox", { name: /^Add the journal/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "report_save")).toBe(true), { timeout: 4000 });
    const file = new DOMParser().parseFromString(calls.find((c) => c.cmd === "report_save")?.args.html ?? "", "text/html");
    const names = [...file.querySelectorAll("body > section > h2")].map((h) => h.textContent);
    expect(names).toEqual(["Cover", "Page 1", "Method and sources"]);
    const [cover, , method] = [...file.querySelectorAll("body > section")].map((s) => s.textContent);
    for (const text of [project.name, "Ana", "Coffee sells the most.", "Tea is second."]) expect(cover).toContain(text);
    for (const text of ["Only one shop.", "Later changes of", "Calculation of each chart", "Dictionary of ventas", "One row for each sale.", "In dollars.", "The prices have no tax.", "Finance told it."]) expect(method).toContain(text);
    expect(method).not.toContain("Scheduled refresh");
    // The texts stay in the report for the next export.
    await waitFor(() => expect((calls.filter((c) => c.cmd === "document_save" && c.args.kind === "report").pop()?.args.body as ReportDoc).about.author).toBe("Ana"));
  });
});

describe("the filters of a visual", () => {
  const region = { dataset: "o", column: "region" };
  const slicer = { ...newVisual("slicer", 0, 0), id: "s", wells: { field: [region] }, selection: listFilter(region, ["North"]) };
  const chart = { ...newVisual("column", 0, 0), id: "c", wells: { axis: [region], values: [{ dataset: "o", column: "", fn: "count" as const }] } };
  const doc: ReportDoc = { ...emptyReport(), pages: [{ ...page, visuals: [slicer, chart] }] };

  it("come from the slicers of the page and from the selected mark of another visual", () => {
    const cross = crossOf(null, chart, ["Coast"]);
    expect(filtersOf(doc, doc.pages[0], chart, cross).map((f) => f.values)).toEqual([["North"]]);
    expect(filtersOf(doc, doc.pages[0], slicer, cross).map((f) => f.values)).toEqual([["Coast"]]);
    expect(crossOf(cross, chart, ["Coast"])).toBeNull();
  });
});

describe("the page", () => {
  const box = { x: 100, y: 100, w: 200, h: 100 };
  it("keeps the visuals on the grid and inside its edges", () => {
    expect(moved(box, 13, -500, page)).toEqual({ ...box, x: 110, y: 0 });
    expect(resized(box, "se", 5000, 4, page)).toEqual({ x: 100, y: 100, w: 1180, h: 100 });
    expect(resized(box, "w", 500, 0, page)).toEqual({ x: 240, y: 100, w: 60, h: 100 });
  });

  it("finds a free place for a new visual", () => {
    const first = { ...newVisual("card", 20, 20) };
    const place = freePlace({ ...page, visuals: [first] }, 220, 110);
    expect(place).toEqual({ x: 250, y: 20 });
  });
});

it("makes a report from the charts and dashboards of the last version", () => {
  const time = { created_at: "", updated_at: "" };
  const spec = { kind: "bar" as const, x: "region", y: "sales", aggregation: "sum" as const, steps: [] };
  const charts = ["a", "b"].map((id) => ({ id, project_id: "p", dataset_id: "o", version_id: "v", name: `Chart ${id}`, spec, ...time }));
  const filter = { dataset_id: "o", column: "region", condition: "equals" as const, value: "North" };
  const report = toReport(charts, [{ id: "d", project_id: "p", name: "Board", layout: { items: [{ chart_id: "a", wide: true }], filter }, ...time }]);
  expect(reportSchema.parse(report).pages.map((p) => [p.name, p.visuals.length, p.filters.length])).toEqual([["Board", 1, 1], ["Charts", 1, 0]]);
  expect(report.pages[0].visuals[0]).toMatchObject({ kind: "column", title: "Chart a", wells: { values: [{ column: "sales", fn: "sum" }] } });
});

it("explains a value in sentences", () => {
  const value = { dataset: "o", column: "sales", fn: "sum" as const };
  const months = ["2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01"].map((d, i) => [d, 100 + i * 50]);
  const text = narrative(months, { dataset: "o", column: "day", part: "month" }, value, AUTO, true);
  expect(text).toContain("From Jan 2026 to Apr 2026, it increased by 150%.");
  expect(text).toContain("The trend is up: about 50 for each period.");
  expect(narrative([], undefined, value, AUTO, false)).toEqual(["There are no values for this selection."]);
});

it("writes one HTML file that cannot run scripts", () => {
  const html = reportFile("<Sales>", [{ name: "A & B", html: "<div>x</div>" }], "a{content:'</style>'}", new Date("2026-12-25T10:00:00Z"));
  expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
  expect(html).toContain("<title>&#60;Sales&#62;</title>");
  expect(html).toContain("<h2>A &#38; B</h2><div>x</div>");
  expect(html).toContain("default-src 'none'");
  // A visual is a section in its page. The rules of the file must not move it.
  expect(html).not.toMatch(/^(section|h2) \{/m);
  expect(html.match(/<\/style>/g)).toHaveLength(1);
});
