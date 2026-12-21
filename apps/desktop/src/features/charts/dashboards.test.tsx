import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp } from "../../test/render-app";

// jsdom has no canvas. The fake chart shows its label only.
vi.mock("./EChart", () => ({
  EChart: ({ label }: { label: string }) => <div role="img" aria-label={label} />,
}));

// The fake chart has no ECharts instance. This one gives a small image to the report.
vi.mock("echarts/core", async (original) => ({
  ...(await original<object>()),
  getInstanceByDom: () => ({ getDataURL: () => "data:image/png;base64,AAAA" }),
}));

const projectId = "019b2c4e-0000-7000-8000-000000000001";
const datasetId = "019b2c4e-0000-7000-8000-0000000000d1";
const chart = {
  id: "019b2c4e-0000-7000-8000-0000000000c1",
  project_id: projectId,
  dataset_id: datasetId,
  version_id: "019b2c4e-0000-7000-8000-0000000000e1",
  name: "Rows by region",
  spec: { kind: "bar", x: "region", y: null, aggregation: "count", steps: [] },
  created_at: "2026-12-18T10:00:00Z",
  updated_at: "2026-12-18T10:00:00Z",
};
const dashboard = {
  id: "019b2c4e-0000-7000-8000-0000000000b1",
  project_id: projectId,
  name: "Overview",
  layout: {
    items: [{ chart_id: chart.id, wide: false }],
    filter: { dataset_id: datasetId, column: "region", condition: "equals", value: "EU" },
  },
  created_at: "2026-12-18T10:00:00Z",
  updated_at: "2026-12-18T10:00:00Z",
};

describe("dashboards", () => {
  afterEach(() => clearMocks());

  it("draws the charts with the filter and saves a new width", async () => {
    const calls: { cmd: string; args: Record<string, unknown> }[] = [];
    mockIPC((cmd, args) => {
      calls.push({ cmd, args: args as Record<string, unknown> });
      switch (cmd) {
        case "app_get_info":
          return { name: "Datara", version: "0.4.0", tauri_version: "2.13.1" };
        case "dashboard_list":
          return [dashboard];
        case "plugin:dialog|save":
          return "C:\\data\\overview.html";
        case "report_save":
          return null;
        case "dashboard_save":
          return { ...dashboard, layout: (args as { input: { layout: unknown } }).input.layout };
        case "chart_list":
          return [chart];
        case "dataset_list":
          return [{ id: datasetId, project_id: projectId, name: "ventas", row_count: 2, column_count: 2, created_at: "2026-12-18T10:00:00Z" }];
        case "dataset_preview":
          return { columns: [], rows: [["EU", "2"]], total_rows: 1 };
      }
    });
    renderApp(`/projects/${projectId}/dashboards/${dashboard.id}`);

    const item = await screen.findByRole("listitem", { name: "Rows by region" });
    expect(await within(item).findByRole("img", { name: "Bar chart of region" })).toBeInTheDocument();
    const preview = calls.find((c) => c.cmd === "dataset_preview")?.args.page as { steps: unknown[]; versionId: string };
    expect(preview.versionId).toBe(chart.version_id);
    // The filter of the dashboard comes before the aggregate of the chart.
    expect(preview.steps).toEqual([
      { op: "filter", column: "region", condition: "equals", value: "EU" },
      { op: "aggregate", by: ["region"], aggregations: [{ function: "count" }] },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Export report" }));
    expect(await screen.findByText("Saved the report.")).toBeInTheDocument();
    const saved = calls.find((c) => c.cmd === "report_save")?.args as { path: string; html: string };
    expect(saved.path).toBe("C:\\data\\overview.html");
    expect(saved.html).toContain('<img src="data:image/png;base64,AAAA" alt="Rows by region">');
    expect(saved.html).toContain("<li>Filter: region equals EU</li>");

    fireEvent.click(within(item).getByRole("button", { name: "Full width" }));
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "dashboard_save")?.args.input).toMatchObject({
        id: dashboard.id,
        layout: { items: [{ chart_id: chart.id, wide: true }] },
      }),
    );
  });
});
