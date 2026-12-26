import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { dataset, job, mockBackend, project } from "../../test/backend";
import { renderApp } from "../../test/render-app";
import { layout, NODE } from "./graph";

afterEach(() => clearMocks());

const source = { original_path: null, content_hash: null, imported_at: "2026-12-25T10:00:00Z", incremental: false };

describe("the layout of the flow", () => {
  const table = (id: string, name: string, source_type = "local.csv") => ({ id, source: { ...source, original_name: name, source_type } });
  const columnOf = (x: number) => (x - NODE.margin) / (NODE.width + NODE.gapX);

  it("puts each table at the right of the tables that it reads", () => {
    // The oldest table reads a newer one. Two tables come from the same server.
    const tables = [table("a", "shop", "database"), table("b", "shop", "database"), table("c", "a", "derived"), table("d", "d.csv")];
    const graph = layout(tables, { a: ["b"], c: ["a", "gone"], d: [] });
    expect(graph.nodes.map((n) => [n.source?.name ?? n.id, columnOf(n.x)])).toEqual([
      ["shop", 0],
      ["d.csv", 0],
      ["b", 1],
      ["d", 1],
      ["a", 2],
      ["c", 3],
    ]);
    expect(graph.edges.map((e) => `${e.from}>${e.to}`)).toEqual(["database shop>a", "b>a", "database shop>b", "a>c", "local.csv d.csv>d"]);
    // No table is on top of another one.
    const places = graph.nodes.map((n) => `${n.x} ${n.y}`);
    expect(new Set(places).size).toBe(places.length);
  });

  it("ends when two tables read each other", () => {
    const graph = layout([table("a", "a.csv"), table("b", "b.csv")], { a: ["b"], b: ["a"] });
    expect(graph.nodes).toHaveLength(4);
  });
});

describe("the Flow view", () => {
  const run = {
    dataset_id: dataset.id,
    scheduled: true,
    status: "failed",
    attempts: 3,
    row_count: null,
    message: "PostgreSQL: the server does not answer.",
    changes: [
      { change: "removed", column: "city" },
      { change: "type", column: "total", from: "Int64", to: "String" },
      { change: "type", column: "id", from: "Int32", to: "Int64" },
    ],
    version_id: null,
    started_at: "2026-12-25T10:00:00Z",
    finished_at: "2026-12-25T10:01:05Z",
  };

  it("shows the last refresh of each table and refreshes them", async () => {
    const calls = mockBackend(undefined, [dataset], [], [run, { ...run, status: "completed", row_count: 1200, attempts: 1, message: null, changes: [] }]);
    renderApp(`/projects/${project.id}/flow`);
    const node = await screen.findByRole("button", { name: /^ventas .*Failed.*Columns changed/ });
    const runs = within(screen.getByRole("list", { name: "Last refreshes" })).getAllByRole("listitem");
    expect(runs[0]).toHaveTextContent("1 min 5 s · 3 attempts · Scheduled");
    expect(runs[0]).toHaveTextContent("PostgreSQL: the server does not answer.");
    expect(runs[0]).toHaveTextContent("The column city is not there");
    expect(runs[0]).toHaveTextContent("total changed from Whole number to Text");
    // Two sizes of a whole number are the same type for the user.
    expect(runs[0]).not.toHaveTextContent("id changed");
    expect(runs[1]).toHaveTextContent("1,200 rows");

    expect(screen.getByRole("button", { name: "Refresh table" })).toBeDisabled();
    fireEvent.click(node);
    expect(within(screen.getByRole("complementary", { name: "Refreshes" })).getByText("No other table")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh table" }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "dataset_refresh")).toBe(true));
    // One refresh at a time.
    await waitFor(() => expect(screen.getByRole("button", { name: "Refresh all" })).toBeDisabled());
  });

  it("refreshes all the tables with one job and tells that the columns changed", async () => {
    const calls = mockBackend(undefined, [dataset], [], [run]);
    renderApp(`/projects/${project.id}/data`);
    fireEvent.click(await screen.findByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(calls.filter((c) => c.cmd === "flow_refresh")).toHaveLength(1));
    const done = { ...job, operation: "project.refresh", status: "completed", progress: 1, started_at: "2026-12-25T09:59:59Z" };
    await emit("job:completed", done);
    expect(await screen.findByText(/The source changed its columns. The column city is not there/)).toBeInTheDocument();
  });

  it("saves a schedule", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/flow`);
    const open = await screen.findByRole("button", { name: "Schedule" });
    await waitFor(() => expect(open).toBeEnabled());
    fireEvent.click(open);
    const dialog = within(await screen.findByRole("dialog", { name: "Schedule the refresh" }));
    fireEvent.change(dialog.getByLabelText("Refresh"), { target: { value: "day" } });
    fireEvent.change(dialog.getByLabelText("Time"), { target: { value: "07:30" } });
    for (const name of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]) fireEvent.click(dialog.getByLabelText(name));
    expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.click(dialog.getByLabelText("Sunday"));
    fireEvent.click(dialog.getByLabelText("Monday"));
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/^Mon, Sun at 07:30 · Next refresh/)).toBeInTheDocument();
    expect(calls.find((c) => c.cmd === "flow_save_schedule")?.args).toEqual({
      projectId: project.id,
      schedule: { every: "day", time: "07:30", weekdays: [1, 7] },
    });
  });
});
