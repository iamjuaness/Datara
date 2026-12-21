import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";
import { stepSchema } from "../datasets/api";

// Keep in sync with crates/domain/src/visual.rs.
const specSchema = z.object({
  kind: z.enum(["bar", "line", "scatter", "pie"]),
  x: z.string(),
  y: z.string().nullable(),
  aggregation: z.enum(["count", "sum", "mean", "min", "max"]),
  steps: z.array(stepSchema),
});

const chartSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  dataset_id: z.string(),
  version_id: z.string(),
  name: z.string(),
  spec: specSchema,
  created_at: z.string(),
  updated_at: z.string(),
});

const filterSchema = z.object({
  dataset_id: z.string(),
  column: z.string(),
  condition: z.enum([
    "equals",
    "not_equals",
    "greater",
    "greater_or_equal",
    "less",
    "less_or_equal",
    "contains",
    "is_null",
    "is_not_null",
  ]),
  value: z.string().nullable(),
});

const layoutSchema = z.object({
  items: z.array(z.object({ chart_id: z.string(), wide: z.boolean() })),
  filter: filterSchema.nullable(),
});

const dashboardSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  name: z.string(),
  layout: layoutSchema,
  created_at: z.string(),
  updated_at: z.string(),
});

export type SavedSpec = z.infer<typeof specSchema>;
export type Chart = z.infer<typeof chartSchema>;
export type Layout = z.infer<typeof layoutSchema>;
export type DashboardFilter = z.infer<typeof filterSchema>;
export type Dashboard = z.infer<typeof dashboardSchema>;

export type ChartInput = {
  id: string | null;
  projectId: string;
  datasetId: string;
  versionId: string;
  name: string;
  spec: SavedSpec;
};

export type DashboardInput = { id: string | null; projectId: string; name: string; layout: Layout };

/** The bytes of a base64 data URL, for example a PNG image from ECharts. */
export function dataUrlBytes(url: string): number[] {
  const text = atob(url.slice(url.indexOf(",") + 1));
  return Array.from(text, (c) => c.charCodeAt(0));
}

/** Writes an HTML report to a file that the user selected. */
export function useSaveReport() {
  return useMutation({
    mutationFn: (args: { path: string; html: string }) => invokeCommand("report_save", z.null(), args),
  });
}

/** Writes a PNG image to a file that the user selected. */
export function useExportPng() {
  return useMutation({
    mutationFn: (args: { path: string; bytes: number[] }) => invokeCommand("chart_export_png", z.null(), args),
  });
}

const chartsKey = (projectId: string) => ["projects", projectId, "charts"] as const;
const dashboardsKey = (projectId: string) => ["projects", projectId, "dashboards"] as const;

/** The saved charts of a project, the chart changed last first. */
export function useCharts(projectId: string) {
  return useQuery({
    queryKey: chartsKey(projectId),
    queryFn: () => invokeCommand("chart_list", z.array(chartSchema), { projectId }),
  });
}

export function useSaveChart(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: ChartInput) => invokeCommand("chart_save", chartSchema, { input }),
    onSuccess: () => client.invalidateQueries({ queryKey: chartsKey(projectId) }),
  });
}

export function useDeleteChart(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (chartId: string) => invokeCommand("chart_delete", z.null(), { chartId }),
    onSuccess: () => client.invalidateQueries({ queryKey: chartsKey(projectId) }),
  });
}

/** The dashboards of a project, the dashboard changed last first. */
export function useDashboards(projectId: string) {
  return useQuery({
    queryKey: dashboardsKey(projectId),
    queryFn: () => invokeCommand("dashboard_list", z.array(dashboardSchema), { projectId }),
  });
}

export function useSaveDashboard(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: DashboardInput) => invokeCommand("dashboard_save", dashboardSchema, { input }),
    onSuccess: () => client.invalidateQueries({ queryKey: dashboardsKey(projectId) }),
  });
}

export function useDeleteDashboard(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (dashboardId: string) => invokeCommand("dashboard_delete", z.null(), { dashboardId }),
    onSuccess: () => client.invalidateQueries({ queryKey: dashboardsKey(projectId) }),
  });
}
