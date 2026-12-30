import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";
import { versionsQuery, type ExportFormat } from "../datasets/api";
import { describe } from "../datasets/steps";
import type { Finding } from "../guide/findings";
import { jobSchema, jobsKey } from "../jobs/api";
import type { ModelDoc, Table } from "../model/doc";
import type { About } from "../report/doc";

// Keep in sync with crates/domain/src/handoff/mod.rs.
export type Tool = "power_bi" | "tableau" | "excel" | "code" | "quarto" | "sqlite" | "files";

const planSchema = z.object({
  job: jobSchema.nullable(),
  path: z.string().nullable(),
  untranslated: z.array(z.object({ tool: z.string(), item: z.string(), reason: z.string() })),
  notes: z.array(z.string()),
});

export type Choice = {
  tool: Tool;
  format: ExportFormat;
  name: string;
  /** The tables to export. */
  tables: Table[];
};

export type Texts = { model: ModelDoc; about: About; findings: Finding[] };

/** The request of the command, with the sentences of the steps. */
async function requestOf(client: QueryClient, choice: Choice, allTables: Table[], { model, about, findings }: Texts, path: string | null) {
  const ids = choice.tables.map((t) => t.id);
  const names = new Map(allTables.map((t) => [t.id, t.name]));
  const versions = await Promise.all(ids.map((id) => client.fetchQuery(versionsQuery(id))));
  return {
    tool: choice.tool,
    format: choice.format,
    name: choice.name,
    path,
    tables: ids,
    relationships: model.relationships
      .filter((r) => ids.includes(r.from) && ids.includes(r.to))
      .map((r) => ({ from: r.from, from_column: r.fromColumn, to: r.to, to_column: r.toColumn })),
    measures: model.measures.filter((m) => ids.includes(m.dataset)),
    texts: Object.fromEntries(versions.flat().map((v) => [v.id, v.steps.map((s) => describe(s, names))])),
    document: { title: about.title, author: about.author, question: model.question, conclusions: about.conclusions, limits: about.limits, findings },
  };
}

/** Finds what the tool cannot show in the same way. It writes nothing. */
export function useCheck(projectId: string, choice: Choice, allTables: Table[], texts: Texts) {
  const client = useQueryClient();
  return useQuery({
    // The name does not change what has a translation.
    queryKey: ["projects", projectId, "handoff", choice.tool, choice.format, choice.tables.map((t) => t.id), texts.model.measures, texts.model.relationships],
    queryFn: async () => {
      const request = await requestOf(client, { ...choice, name: "Check" }, allTables, texts, null);
      return invokeCommand("project_handoff", planSchema, { projectId, request, start: false });
    },
    enabled: choice.tables.length > 0,
    retry: false,
  });
}

/** Starts the job that writes the export. */
export function useHandoff(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ choice, allTables, texts, path }: { choice: Choice; allTables: Table[]; texts: Texts; path: string }) => {
      const request = await requestOf(client, choice, allTables, texts, path);
      return invokeCommand("project_handoff", planSchema, { projectId, request, start: true });
    },
    onSuccess: () => client.invalidateQueries({ queryKey: jobsKey(projectId) }),
  });
}
