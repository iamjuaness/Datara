import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderApp } from "./test/render-app";

afterEach(() => {
  clearMocks();
});

describe("App", () => {
  it("shows the app version from the backend", async () => {
    mockIPC((cmd) => {
      if (cmd === "app_get_info") return { name: "Datara", version: "0.1.0", tauri_version: "2.13.1", restored: null };
      if (cmd === "project_list") return [];
    });
    renderApp();
    expect(await screen.findByText("Version 0.1.0 · Tauri 2.13.1")).toBeInTheDocument();
  });

  it("shows the error message when the backend fails", async () => {
    mockIPC(() => {
      throw { code: "INTERNAL_ERROR", message: "An internal error occurred.", trace_id: "019a" };
    });
    renderApp();
    const status = screen.getByRole("contentinfo");
    expect(await within(status).findByRole("alert")).toHaveTextContent("An internal error occurred.");
  });
});
