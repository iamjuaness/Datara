import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderApp } from "../../test/render-app";
import type { Project } from "./api";

const sales: Project = {
  id: "019b2c4e-0000-7000-8000-000000000001",
  name: "Sales",
  description: "Quarterly sales",
  private: false,
  created_at: "2026-12-18T10:00:00Z",
  updated_at: "2026-12-18T10:00:00Z",
};

/** A fake backend that keeps projects in memory. */
function mockProjects(initial: Project[] = [], chosen?: string) {
  let projects = [...initial];
  const saved: unknown[] = [];
  mockIPC((cmd, args) => {
    const payload = args as { projectId?: string; input?: { name: string; description: string | null } };
    switch (cmd) {
      case "app_get_info":
        return { name: "Datara", version: "0.1.0", tauri_version: "2.13.1", restored: null };
      case "assistant_get":
        return { enabled: false, python: false, program: "", actions: [] };
      case "project_list":
        return projects;
      case "project_get": {
        const found = projects.find((p) => p.id === payload.projectId);
        if (!found) throw { code: "PROJECT_NOT_FOUND", message: "The project does not exist.", trace_id: "t" };
        return found;
      }
      case "project_create": {
        if (!payload.input?.name.trim()) {
          throw { code: "VALIDATION_FAILED", message: "The project name is required.", trace_id: "t" };
        }
        const created = { ...sales, id: `new-${projects.length}`, name: payload.input.name, description: payload.input.description };
        projects = [created, ...projects];
        return created;
      }
      case "dataset_list":
        return payload.projectId === sales.id ? [{ id: "d", project_id: sales.id, name: "ventas", row_count: 2, column_count: 2, created_at: sales.created_at }] : [];
      case "import_sample":
        return "C:\\data\\files\\shop_orders.csv";
      case "project_save_file":
        saved.push(args);
        return null;
      case "project_save_all":
        saved.push(args);
        return projects.length;
      case "project_open_file": {
        if ((args as { path: string }).path.includes("bad")) throw { code: "INVALID_FILE_FORMAT", message: "The file is damaged.", trace_id: "t" };
        const opened = { ...sales, id: "opened", name: "Sales (2)" };
        projects = [opened, ...projects];
        return opened;
      }
      case "plugin:dialog|save":
        return "C:\\copies\\Sales.dtr";
      case "plugin:dialog|open":
        if (chosen) return chosen;
        return ["C:\\kaggle\\superstore.csv"];
      case "document_get":
        return null;
      case "chart_list":
      case "dashboard_list":
      case "job_list":
      case "plugin_list":
        return [];
      case "project_delete":
        projects = projects.filter((p) => p.id !== payload.projectId);
        return null;
    }
  });
  return saved;
}

afterEach(() => {
  clearMocks();
});

describe("projects", () => {
  it("shows an empty state, then creates a project and opens it", async () => {
    mockProjects();
    renderApp();
    expect(await screen.findByText("No projects yet. Open a data file to start.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Marketing" } });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));

    await waitFor(() => expect(window.location.hash).toBe("#/projects/new-0"));
  });

  it("makes a project from a data file", async () => {
    mockProjects();
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Open a data file" }));
    await waitFor(() => expect(window.location.hash).toBe("#/projects/new-0"));
    // The import dialog covers the window.
    expect(await screen.findByRole("dialog", { name: "Import file" })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("link", { name: "Start page", hidden: true }));
    expect(await screen.findByRole("link", { name: /superstore/ })).toBeInTheDocument();
  });

  it("opens the sample project without a file of the user", async () => {
    mockProjects();
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Open the sample project" }));
    await waitFor(() => expect(window.location.hash).toBe("#/projects/new-0"));
    expect(await screen.findByRole("dialog", { name: "Import file" })).toHaveTextContent("shop_orders.csv");
  });

  it("puts the project with the last change first, and finds a project in a long list", async () => {
    const more = Array.from({ length: 9 }, (_, i): Project => ({ ...sales, id: `p${i}`, name: `Project ${i}`, description: null, updated_at: `2026-12-19T10:0${i}:00Z` }));
    mockProjects([sales, ...more]);
    renderApp();
    const links = async () => (await screen.findAllByRole("link")).map((l) => l.textContent);
    expect((await links())[0]).toContain("Project 8");
    // A project without tables tells what to do, and the other one tells its table.
    expect(await screen.findAllByText("No tables yet: add a source")).toHaveLength(9);
    expect(screen.getByText("ventas")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search projects"), { target: { value: "quarterly" } });
    expect(await links()).toEqual([expect.stringContaining("Sales")]);
  });

  it("changes the theme in the settings", async () => {
    mockProjects();
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    fireEvent.click(await screen.findByRole("radio", { name: "Dark" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    fireEvent.click(screen.getByRole("radio", { name: "Light" }));
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("shows the backend validation message in the dialog", async () => {
    mockProjects();
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "New project" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "   " } });
    fireEvent.submit(screen.getByRole("button", { name: "Create project" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The project name is required.");
  });

  it("deletes a project after a warning about its tables (PR-009)", async () => {
    mockProjects([sales]);
    renderApp();
    fireEvent.pointerDown(await screen.findByRole("button", { name: "Actions for Sales" }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete project" });
    await waitFor(() => expect(dialog).toHaveTextContent("Its report and its table are deleted too."));
    fireEvent.click(screen.getByRole("button", { name: "Delete project" }));
    expect(await screen.findByText("No projects yet. Open a data file to start.")).toBeInTheDocument();
  });

  it("shows not found for an unknown project", async () => {
    mockProjects();
    renderApp("/projects/unknown");
    expect(await screen.findByRole("alert")).toHaveTextContent("The project does not exist.");
  });

  it("saves a project as a file and copies all the projects to a folder", async () => {
    const saved = mockProjects([sales], "D:\\copies");
    renderApp();
    fireEvent.keyDown(await screen.findByRole("button", { name: "Actions for Sales" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Save as a file" }));
    expect(await screen.findByText("The project is in C:\\copies\\Sales.dtr.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy all the projects" }));
    expect(await screen.findByText("Datara saved 1 project.")).toBeInTheDocument();
    expect(saved).toEqual([{ projectId: sales.id, path: "C:\\copies\\Sales.dtr" }, { folder: "D:\\copies" }]);
  });

  it("opens a project file, and tells why a damaged file does not open", async () => {
    mockProjects([sales], "C:\\copies\\bad.dtr");
    const first = renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Open a project file" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The file is damaged.");
    first.unmount();
    mockProjects([sales], "C:\\copies\\Sales.dtr");
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Open a project file" }));
    expect(await screen.findByRole("heading", { name: "Sales (2)" })).toBeInTheDocument();
  });
});
