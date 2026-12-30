import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { useAssistant } from "../assistant/api";
import type { Dataset } from "../datasets/api";
import { useJobs } from "../jobs/api";
import type { DocumentState } from "../../lib/document";
import type { LabDoc } from "./doc";
import { actionEntries, byAssistant, isRecorded, jobEntry, jobEntryId } from "./jobEntries";
import { addEntries, type Entry } from "./journal";

/** What the caller of a job knows about it, for example the reason. */
export type Origin = Partial<Pick<Entry, "actor" | "why" | "kind" | "title" | "detail">>;

/**
 * Writes the completed jobs in the journal. The backend keeps the last 50 jobs, so the journal also gets
 * the work of an assistant or of a schedule while the project was closed. Gives the function that remembers
 * the origin of a job until its entry.
 */
export function useJobJournal(projectId: string, datasets: Dataset[], journal: Entry[], change: DocumentState<LabDoc>["change"]) {
  const client = useQueryClient();
  const jobs = useJobs(projectId).data;
  const actions = useAssistant().data?.actions;
  /** The jobs that this window reads now. */
  const reading = useRef(new Set<string>());
  const origins = useRef(new Map<string, Origin>());
  useEffect(() => {
    if (!jobs) return;
    const calls = actions ?? [];
    const known = new Set(journal.map((e) => e.id));
    const write = (entries: Entry[]) => change((doc) => {
      const next = addEntries(doc.journal, entries);
      return next === doc.journal ? doc : { ...doc, journal: next };
    });
    const others = actionEntries(calls, projectId).filter((e) => !known.has(e.id));
    if (others.length > 0) write(others);

    // The event of the assistant can come after the event of its job.
    const theirs = new Set(jobs.filter((j) => byAssistant(j, calls)).map(jobEntryId));
    if (journal.some((e) => e.actor === "you" && theirs.has(e.id))) {
      change((doc) => ({ ...doc, journal: doc.journal.map((e) => (e.actor === "you" && theirs.has(e.id) ? { ...e, actor: "assistant" } : e)) }));
    }

    for (const job of jobs.filter((j) => isRecorded(j) && !known.has(jobEntryId(j)) && !reading.current.has(j.id))) {
      reading.current.add(job.id);
      const at = new Date(job.finished_at ?? job.created_at).toISOString();
      jobEntry(client, job, datasets)
        .then((entry) => write([{ id: jobEntryId(job), at, ...entry, ...(theirs.has(jobEntryId(job)) ? { actor: "assistant" as const } : {}), ...origins.current.get(job.id) }]))
        // The next change of the list of jobs tries again.
        .catch(() => reading.current.delete(job.id));
    }
  }, [client, jobs, actions, datasets, journal, change, projectId]);
  return useCallback((jobId: string, origin: Origin) => void origins.current.set(jobId, origin), []);
}
