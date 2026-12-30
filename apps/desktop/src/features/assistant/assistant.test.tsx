import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { dataset, mockBackend, project } from "../../test/backend";
import { renderApp } from "../../test/render-app";

afterEach(() => clearMocks());

const cell = (source: string, text: string) => ({
  project_id: project.id,
  source,
  ok: true,
  milliseconds: 1200,
  outputs: [
    { type: "text", stream: "stdout", text },
    { type: "text", stream: "stdout", text: " rows\n" },
  ],
});

describe("the assistant", () => {
  it("is off at the start, and the user turns on each part", async () => {
    const calls = mockBackend();
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    const use = await screen.findByRole("checkbox", { name: /Let an assistant use Datara/ });
    expect(use).not.toBeChecked();
    expect(screen.queryByRole("checkbox", { name: /Let it run Python code/ })).not.toBeInTheDocument();
    fireEvent.click(use);
    const python = await screen.findByRole("checkbox", { name: /Let it run Python code/ });
    expect(python).not.toBeChecked();
    expect(screen.getByText('claude mcp add --scope user datara -- "C:\\Datara\\datara-desktop.exe" mcp')).toBeInTheDocument();
    expect(screen.getByText("Nothing since you opened Datara.")).toBeInTheDocument();
    fireEvent.click(python);
    await waitFor(() => expect(python).toBeChecked());
    // The next time, Python is off again.
    fireEvent.click(use);
    await waitFor(() => expect(use).not.toBeChecked());
    const sets = calls.filter((c) => c.cmd === "assistant_set").map((c) => c.args);
    expect(sets).toMatchObject([
      { enabled: true, python: false },
      { enabled: true, python: true },
      { enabled: false, python: false },
    ]);
  });

  it("shows a new project on the start page without a reload", async () => {
    const calls = mockBackend();
    renderApp();
    await screen.findByRole("button", { name: "Settings" });
    const lists = () => calls.filter((c) => c.cmd === "project_list").length;
    const before = lists();
    await act(() => emit("assistant:action", { time: "2026-12-26T10:00:00Z", project_id: null, project: null, text: "Make the project Houses", detail: null, error: null }));
    await waitFor(() => expect(lists()).toBe(before + 1));
  });

  it("adds its cells to a notebook of its own, and tells the user what it did", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/data`);
    await screen.findByRole("list", { name: "Applied steps" });
    const action = { time: "2026-12-26T10:00:00Z", project_id: project.id, project: project.name, text: "Run Python code", detail: null, error: null };
    await act(() => emit("assistant:cell", cell("len(table('ventas'))", "60")));
    await act(() => emit("assistant:cell", { ...cell("secret", "1"), project_id: "another" }));
    await act(() => emit("assistant:action", action));
    expect(await screen.findByText("The assistant worked in this project: Run Python code.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: "Notebook" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Assistant" }));
    expect(await screen.findByRole("region", { name: "Output of cell 1" })).toHaveTextContent("60 rows");
    expect(screen.getByText(/The assistant ran this cell · 1\.2 s/)).toBeInTheDocument();
    await waitFor(() => {
      const saved = calls.filter((c) => c.cmd === "document_save" && c.args.kind === "notebook").at(-1)?.args.body as { notebooks: { name: string; cells: { source: string }[] }[] };
      expect(saved.notebooks.map((n) => n.name)).toEqual(["Notebook 1", "Assistant"]);
      expect(saved.notebooks[1].cells.map((c) => c.source)).toEqual(["len(table('ventas'))"]);
    });
  });
});
