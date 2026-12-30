import type { QueryClient } from "@tanstack/react-query";
import type { Action } from "../assistant/api";
import { datasetQuery, versionsQuery, type Dataset, type Step, type Version } from "../datasets/api";
import { lineage } from "../datasets/lineage";
import { describe } from "../datasets/steps";
import { plain } from "../report/format";
import type { Job } from "../jobs/api";
import type { Entry, NewEntry } from "./journal";
import { analysesQuery, modelsQuery } from "./results";

/** The jobs that change the project or that give a result. */
const RECORDED = ["dataset.import", "dataset.derive", "dataset.transform", "dataset.refresh", "project.refresh", "statistics.test", "model.train", "model.predict", "model.check"];

/** The entry of a job always has the same id, so a reload does not add it again. */
export const jobEntryId = (job: Job) => `job:${job.id}`;
export const isRecorded = (job: Job) => job.status === "completed" && RECORDED.includes(job.operation);

/** The calls of an assistant that start a job. Keep in sync with `Tool::text` in src-tauri/src/assistant/tools.rs. */
const WITH_JOB = /^(Import a file|Make the table |Change |Run a test on |Train a model with |Add predictions to )/;
/** The calls of an assistant that have no job. The calls that only read are not decisions. */
const WITHOUT_JOB = /^Run Python code$/;
/** The most time between a call and its job. A ZIP file opens before its import starts. */
const MAX_START = 10_000;

/** `true` if a call of the assistant started the job. The jobs do not tell who started them. */
export function byAssistant(job: Job, actions: Action[]): boolean {
  return actions.some((a) => {
    const passed = Date.parse(job.created_at) - Date.parse(a.time);
    return a.project_id === job.project_id && WITH_JOB.test(a.text) && passed >= 0 && passed < MAX_START;
  });
}

/** The work of the assistant that has no job. */
export function actionEntries(actions: Action[], projectId: string): Entry[] {
  return actions
    .filter((a) => a.project_id === projectId && !a.error && WITHOUT_JOB.test(a.text))
    .map((a) => ({ id: `assistant:${a.time}`, at: new Date(a.time).toISOString(), actor: "assistant", kind: "tested", title: "Ran Python code", detail: "The cell is in the notebook Assistant." }));
}

/** What a new version changed: the steps after the ones that stay equal. */
export function versionEntry(versions: Version[], id: string, table: Dataset, names: Map<string, string>): Pick<Entry, "kind" | "title" | "detail"> {
  const at = versions.findIndex((v) => v.id === id);
  const version = versions[at];
  const parent = versions.find((v) => v.id === version.parent_version_id);
  // A recipe without steps gives an earlier version again.
  if (version.steps.length === 0 && parent && !version.opaque) return { kind: "restored", title: `Restored version ${parent.version_number} of ${table.name}` };
  const steps = lineage(versions.slice(at))?.steps ?? version.steps;
  const before = lineage(versions.slice(at + 1))?.steps ?? [];
  let equal = 0;
  while (equal < before.length && JSON.stringify(before[equal]) === JSON.stringify(steps[equal])) equal++;
  const [removed, added] = [before.slice(equal), steps.slice(equal)];
  const lines = (list: Step[], label = "") => list.map((s) => `${label}${describe(s, names)}`);
  if (removed.length === 0 && added.length > 0) {
    return { kind: "applied", title: `Applied ${added.length === 1 ? "1 step" : `${added.length} steps`} to ${table.name}`, detail: lines(added).join("\n") };
  }
  return { kind: "changed", title: `Changed the steps of ${table.name}`, detail: [...lines(removed, "Before: "), ...lines(added, "Now: ")].join("\n") || undefined };
}

const PAST: [RegExp, string][] = [
  [/^Import /, "Imported "],
  [/^Make /, "Made the table "],
  [/^Refresh /, "Refreshed "],
  [/^Transform /, "Changed "],
  [/^Train /, "Trained "],
];
const inPast = (label: string) => PAST.reduce((text, [now, past]) => text.replace(now, past), label);
const number = (n: number) => n.toLocaleString("en");

/** What a completed job did. Without its result, the label of the job is the title. */
export async function jobEntry(client: QueryClient, job: Job, datasets: Dataset[]): Promise<NewEntry> {
  const base = { actor: "you", title: inPast(job.label), ref: job.result_ref ?? undefined } as const;
  const names = new Map(datasets.map((d) => [d.id, d.name]));
  switch (job.operation) {
    case "dataset.import":
    case "dataset.derive": {
      const kind = job.operation === "dataset.import" ? "imported" : "applied";
      // The list of tables can be older than the job. A deleted table gives an error.
      const d = await client.fetchQuery(datasetQuery(job.result_ref ?? "")).catch(() => null);
      if (!d) return { ...base, kind };
      return { ...base, kind, dataset_id: d.id, detail: `The table ${d.name} has ${number(d.row_count ?? 0)} rows and ${d.columns.length} columns.` };
    }
    case "dataset.refresh":
    case "project.refresh": {
      const scheduled = job.label === "Scheduled refresh";
      return { ...base, actor: scheduled ? "datara" : "you", kind: "refreshed", detail: job.operation === "dataset.refresh" && !job.result_ref ? "The source has no new data." : undefined };
    }
    case "statistics.test":
      for (const d of datasets) {
        const found = (await client.fetchQuery(analysesQuery(d.id))).find((a) => a.id === job.result_ref);
        if (found) return { ...base, kind: "tested", title: found.title, why: found.result.study?.expectation || undefined, detail: plain(found.result.conclusion), dataset_id: d.id };
      }
      return { ...base, kind: "tested" };
    case "model.train": {
      const found = (await client.fetchQuery(modelsQuery(job.project_id))).find((m) => m.id === job.result_ref);
      return found ? { ...base, kind: "trained", title: `Trained ${found.name}`, detail: plain(found.result.conclusion), dataset_id: found.dataset_id } : { ...base, kind: "trained" };
    }
    case "model.check":
      return { ...base, kind: "tested" };
    default: {
      // The name in the label finds the table of the version with the least reads.
      const likely = [...datasets].sort((a, b) => Number(job.label.includes(b.name)) - Number(job.label.includes(a.name)));
      for (const d of likely) {
        const versions = await client.fetchQuery(versionsQuery(d.id));
        if (!versions.some((v) => v.id === job.result_ref)) continue;
        if (job.operation === "model.predict") return { ...base, kind: "applied", dataset_id: d.id };
        return { ...base, ...versionEntry(versions, job.result_ref ?? "", d, names), dataset_id: d.id };
      }
      return { ...base, kind: "applied" };
    }
  }
}
