import { z } from "zod";
import { newId } from "../report/doc";

export const entrySchema = z.object({
  id: z.string(),
  /** The date and the time, in the ISO form. */
  at: z.string(),
  actor: z.enum(["you", "datara", "ai", "assistant"]),
  kind: z.enum(["applied", "changed", "dismissed", "tested", "trained", "finding", "restored", "refreshed", "imported", "note"]),
  title: z.string(),
  /** The reason of the decision. */
  why: z.string().optional(),
  /** What happened, with one fact in each line. */
  detail: z.string().optional(),
  dataset_id: z.string().optional(),
  /** The id of the analysis, the model or the version that the entry tells about. */
  ref: z.string().optional(),
});
/** Something that a person or a program did in the project (stage 29). */
export type Entry = z.infer<typeof entrySchema>;
export type NewEntry = Omit<Entry, "id" | "at">;

export const ACTORS: Record<Entry["actor"], string> = { you: "You", datara: "Datara", ai: "AI", assistant: "Assistant" };
export const KINDS: Record<Entry["kind"], string> = {
  applied: "Steps",
  changed: "Changes",
  dismissed: "Dismissed",
  tested: "Tests",
  trained: "Models",
  finding: "Findings",
  restored: "Restored",
  refreshed: "Refreshes",
  imported: "Sources",
  note: "Notes",
};

/**
 * The journal keeps this number of entries, so the document of the lab stays small and saves fast. A
 * schedule can add many refreshes, so the oldest refreshes go first, and then the oldest entries.
 */
export const MAX_ENTRIES = 2000;

export const newEntry = (entry: NewEntry): Entry => ({ id: newId(), at: new Date().toISOString(), ...entry });

/** Adds entries in the order of their time. An entry with a known id does not enter again. */
export function addEntries(journal: Entry[], added: Entry[]): Entry[] {
  const known = new Set(journal.map((e) => e.id));
  const fresh = added.filter((e) => !known.has(e.id) && known.add(e.id));
  if (fresh.length === 0) return journal;
  const all = [...journal, ...fresh].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  let extra = all.length - MAX_ENTRIES;
  if (extra <= 0) return all;
  const short = all.filter((e) => e.kind !== "refreshed" || extra-- <= 0);
  return short.slice(-MAX_ENTRIES);
}

/** Changes the text of a note. The other entries are facts, so they do not change. */
export function changeNote(journal: Entry[], id: string, title: string): Entry[] {
  return journal.map((e) => (e.id === id && e.kind === "note" ? { ...e, title } : e));
}

export function removeNote(journal: Entry[], id: string): Entry[] {
  return journal.filter((e) => e.id !== id || e.kind !== "note");
}
