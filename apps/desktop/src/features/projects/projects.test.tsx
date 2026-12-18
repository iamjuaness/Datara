import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderApp } from "../../test/render-app";
import type { Project } from "./api";

const sales: Project = {
  id: "019b2c4e-0000-7000-8000-000000000001",
  name: "Sales",
  description: "Quarterly sales",
  created_at: "2026-12-18T10:00:00Z",
  updated_at: "2026-12-18T10:00:00Z",
};

/** A fake backend that keeps projects in memory. */
function mockProjects(initial: Project[] = []) {
  let projects = [...initial];
  mockIPC((cmd, args) => {
    const payload = args as { projectId?: string; input?: { name: string; description: string | null } };
    switch (cmd) {
      case "app_get_info":
        return { name: "Datara", version: "0.1.0", tauri_version: "2.13.1" };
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
        const created = { ...sales, name: payload.input.name, description: payload.input.description };
        projects = [created, ...projects];
        return created;
      }
      case "project_delete":
        projects = projects.filter((p) => p.id !== payload.projectId);
        return null;
    }
  });
}

afterEach(() => {
  clearMocks();
});

describe("projects", () => {
  it("shows an empty state, then creates a project and opens it", async () => {
    mockProjects();
    renderApp();
    expect(await screen.findByText("No projects yet. Create a project to start.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Marketing" } });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));

    expect(await screen.findByRole("heading", { name: "Marketing" })).toBeInTheDocument();
    expect(window.location.hash).toBe(`#/projects/${sales.id}`);
  });

  it("shows the backend validation message in the dialog", async () => {
    mockProjects();
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "New project" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "   " } });
    fireEvent.submit(screen.getByRole("button", { name: "Create project" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The project name is required.");
  });

  it("lists projects and deletes one after confirmation", async () => {
    mockProjects([sales]);
    renderApp(`/projects/${sales.id}`);
    expect(await screen.findByRole("heading", { name: "Sales" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("dialog", { name: "Delete project" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete project" }));

    expect(await screen.findByText("No projects yet. Create a project to start.")).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toBe("#/"));
  });

  it("shows not found for an unknown project", async () => {
    mockProjects();
    renderApp("/projects/unknown");
    expect(await screen.findByRole("alert")).toHaveTextContent("The project does not exist.");
  });
});
