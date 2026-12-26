import { useMutation } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";
import { conditionSchema, functionSchema, stepSchema } from "../datasets/api";

// The charts and dashboards of version 1.0.0-beta.1. Keep in sync with crates/domain/src/visual.rs.
const specSchema = z.object({
  kind: z.enum(["bar", "line", "scatter", "pie"]),
  x: z.string(),
  y: z.string().nullable(),
  aggregation: functionSchema,
  steps: z.array(stepSchema),
});

export const chartSchema = z.object({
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
  condition: conditionSchema,
  value: z.string().nullable(),
});

const layoutSchema = z.object({
  items: z.array(z.object({ chart_id: z.string(), wide: z.boolean() })),
  filter: filterSchema.nullable(),
});

export const dashboardSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  name: z.string(),
  layout: layoutSchema,
  created_at: z.string(),
  updated_at: z.string(),
});

export type Chart = z.infer<typeof chartSchema>;
export type Dashboard = z.infer<typeof dashboardSchema>;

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

/** Writes a PowerPoint presentation to a file that the user selected. */
export function useSavePresentation() {
  return useMutation({
    mutationFn: (args: { path: string; bytes: number[] }) => invokeCommand("report_save_pptx", z.null(), args),
  });
}

/** Writes a PNG image to a file that the user selected. */
export function useExportPng() {
  return useMutation({
    mutationFn: (args: { path: string; bytes: number[] }) => invokeCommand("chart_export_png", z.null(), args),
  });
}
