import { z } from "zod";
import { stepSchema, type Step } from "../datasets/api";
import { newResearch, type Research } from "../research/work";
import { entrySchema, type Entry } from "./journal";

/** The part of a research that the project keeps. The other part is the work of this moment. */
export type SavedResearch = Pick<Research, "ideas" | "bad" | "skipped" | "done" | "conclusions">;

/**
 * The lab of a project (stage 29): what happened, the steps that wait for the user, the suggestions that
 * the user does not want, and the research of each table. The question is in the document of the model.
 */
export type LabDoc = {
  version: 1;
  /** The oldest entry is first. */
  journal: Entry[];
  /** The steps of each table that the user did not apply. */
  drafts: Record<string, Step[]>;
  /** The version number of the table when the analyst started each draft. */
  draftBases: Record<string, number>;
  /** The keys of the suggestions that do not come back. */
  dismissed: string[];
  research: Record<string, SavedResearch>;
};

export const EMPTY_LAB: LabDoc = { version: 1, journal: [], drafts: {}, draftBases: {}, dismissed: [], research: {} };

const text = z.string();
const checkSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("test"), test: z.looseObject({ test: text }), columns: z.array(text) }),
  z.object({ kind: z.literal("sql"), query: text }),
  z.object({ kind: z.literal("python"), code: text }),
]);
const researchSchema = z.object({
  ideas: z.array(z.object({ id: text, hypothesis: text, reason: text, byModel: z.boolean(), check: checkSchema })),
  bad: z.array(z.object({ idea: z.object({ hypothesis: text, reason: text, method: text, columns: z.array(text), code: text }), problem: text })),
  skipped: z.array(text),
  done: z.record(text, z.object({ analysis: text.nullish(), error: text.optional() })),
  conclusions: z
    .object({
      conclusions: z.array(z.object({ title: text, text, source: z.looseObject({ title: text, facts: z.array(text) }).nullable(), problem: text.nullable() })),
      nextSteps: z.array(text),
    })
    .nullable(),
});

const list = (value: unknown) => (Array.isArray(value) ? value : []);
const entries = (value: unknown) => Object.entries(value && typeof value === "object" ? value : {});
const read = <T>(schema: z.ZodType<T>, value: unknown): T[] => {
  const { data } = schema.safeParse(value);
  return data === undefined ? [] : [data];
};

/**
 * Reads the lab part by part. A part of another version of Datara must not stop the project, so a part
 * with an error stays out. The journal keeps the steps that Datara cannot read.
 */
export const labSchema: z.ZodType<LabDoc> = z.looseObject({}).transform((body) => {
  const drafts: LabDoc["drafts"] = {};
  const lost: Entry[] = [];
  for (const [id, value] of entries(body.drafts)) {
    const steps = z.array(stepSchema).safeParse(value);
    if (steps.success) drafts[id] = steps.data;
    else
      lost.push({
        id: `lost:${id}`,
        at: new Date().toISOString(),
        actor: "datara",
        kind: "changed",
        title: "Datara could not read the steps that were not applied",
        why: "Another version of Datara made them. Add them again if you need them.",
        detail: JSON.stringify(value).slice(0, 2000),
        dataset_id: id,
      });
  }
  const journal = list(body.journal).flatMap((e) => read(entrySchema, e));
  return {
    version: 1 as const,
    journal: [...journal.filter((e) => !lost.some((l) => l.id === e.id)), ...lost],
    drafts,
    draftBases: Object.fromEntries(entries(body.draftBases).filter((e): e is [string, number] => typeof e[1] === "number")),
    dismissed: list(body.dismissed).flatMap((d) => read(text, d)),
    // The schema checks the parts that the view reads.
    research: Object.fromEntries(entries(body.research).flatMap(([id, r]) => read(researchSchema, r).map((ok) => [id, ok as unknown as SavedResearch]))),
  };
});

const PARTS = ["ideas", "bad", "skipped", "done", "conclusions"] as const;

/** Puts the results of the research in the document. The same results give the same document. */
export function withResearch(doc: LabDoc, research: Record<string, Research>): LabDoc {
  const same = (id: string) => PARTS.every((part) => (doc.research[id] ?? newResearch())[part] === research[id][part]);
  const changed = Object.keys(research).filter((id) => (doc.research[id] ? !same(id) : research[id].ideas.length + research[id].bad.length > 0));
  if (changed.length === 0) return doc;
  const saved = changed.map((id) => [id, Object.fromEntries(PARTS.map((part) => [part, research[id][part]]))] as const);
  return { ...doc, research: { ...doc.research, ...(Object.fromEntries(saved) as Record<string, SavedResearch>) } };
}

/** The research of an earlier session. No work runs yet. */
export const openResearch = (doc: LabDoc): Record<string, Research> => Object.fromEntries(Object.entries(doc.research).map(([id, saved]) => [id, { ...newResearch(), ...saved }]));
