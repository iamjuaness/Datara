import type { Candidate, ModelSpec, Preparation } from "./api";
import { CATALOG, NAMES, settingsOf, type AlgorithmName } from "./catalog";
import { hasTarget, type ModelTask } from "./goals";

/** How the analyst wants to train a model. Empty values use the recommendation of Datara. */
export type Design = {
  /** Without algorithms, Datara compares the usual ones. */
  algorithms: AlgorithmName[];
  settings: Partial<Record<AlgorithmName, Record<string, string>>>;
  /** Searches better settings. */
  tune: boolean;
  /** The test rows: a date, a group after the mark, or at random. */
  rows: string;
  folds: string;
  share: string;
  preparation: Preparation;
  clusters: string;
  unusual: string;
};

export const RECOMMENDED: Design = { algorithms: [], settings: {}, tune: false, rows: "", folds: "", share: "", preparation: {}, clusters: "", unusual: "" };

export const USUAL_SHARE = "20";

/** The mark of a group in the select of the test rows. */
export const GROUP = "group:";

export const groupOf = (design: Design) => (design.rows.startsWith(GROUP) ? design.rows.slice(GROUP.length) : "");

const isJoin = (name: AlgorithmName) => CATALOG[name].joins === true;

/** The selected algorithms that fit the task. The user can change the task after the selection. */
export const chosenOf = (design: Design, task: ModelTask) => design.algorithms.filter((name) => CATALOG[name].tasks.includes(task));

/** The settings of the selected algorithms that have a value. */
function settingsBy(design: Design, task: ModelTask) {
  const found = chosenOf(design, task).flatMap((name) => {
    const values = settingsOf(name, task).flatMap((s) => {
      const value = design.settings[name]?.[s.name]?.trim();
      return value ? [[s.name, value] as const] : [];
    });
    return values.length > 0 ? [[name, Object.fromEntries(values)] as const] : [];
  });
  return found.length > 0 ? Object.fromEntries(found) : undefined;
}

/** The parts of a spec that come from the design. A part with the recommendation is not in the spec. */
export function designSpec(design: Design, task: ModelTask): Partial<ModelSpec> & Pick<ModelSpec, "algorithm"> {
  const chosen = chosenOf(design, task);
  const settings = settingsBy(design, task);
  const spec = {
    // One algorithm needs no comparison.
    ...(chosen.length === 1 ? { algorithm: chosen[0] } : { algorithm: "auto" as const, ...(chosen.length > 0 ? { algorithms: chosen } : {}) }),
    ...(settings ? { settings } : {}),
  };
  if (!hasTarget(task)) {
    return {
      ...spec,
      ...(task === "segments" && design.clusters && chosen[0] !== "hdbscan" ? { clusters: Number(design.clusters) } : {}),
      ...(task === "anomalies" && design.unusual ? { unusual_percent: design.unusual } : {}),
    };
  }
  const group = groupOf(design);
  return {
    ...spec,
    ...(group ? { group } : design.rows ? { date: design.rows } : {}),
    ...(design.tune ? { tune: true } : {}),
    ...(design.folds ? { folds: Number(design.folds) } : {}),
    ...(design.share && design.share !== USUAL_SHARE ? { test_share: Number(design.share) } : {}),
    ...(Object.keys(design.preparation).length > 0 ? { preparation: design.preparation } : {}),
  };
}

/** A problem of the design in words, or `null`. The worker checks the values again. */
export function problemOf(design: Design, task: ModelTask): string | null {
  const chosen = chosenOf(design, task);
  const joins = chosen.filter(isJoin);
  const single = chosen.length - joins.length;
  if (joins.length > 0 && single === 1) return `Select two or more models for the ${CATALOG[joins[0]].name.toLowerCase()}.`;
  if (chosen.includes("stack") && groupOf(design)) return "The stack does not work with complete groups in the test. Select the blend, or other test rows.";
  for (const name of chosen) {
    for (const setting of settingsOf(name, task)) {
      const value = design.settings[name]?.[setting.name]?.trim();
      if (!value || setting.kind === "choice") continue;
      const number = Number(value);
      if (!(number >= setting.low! && number <= setting.high!) || (setting.kind === "integer" && !Number.isInteger(number))) {
        return `${setting.label} of ${CATALOG[name].name} must be ${setting.kind === "integer" ? "a whole number" : "a number"} from ${setting.low} to ${setting.high}.`;
      }
    }
  }
  const clusters = Number(design.clusters);
  if (task === "segments" && design.clusters && !(Number.isInteger(clusters) && clusters >= 2 && clusters <= 20)) return "The number of segments must be a whole number from 2 to 20.";
  const unusual = Number(design.unusual);
  if (task === "anomalies" && design.unusual && !(unusual >= 0.1 && unusual <= 50)) return "The percent of unusual rows must be from 0.1 to 50.";
  return null;
}

export type Facts = { rows: number | null; columns: number; group: boolean };

/** Why an algorithm does not fit the data, or `null`. With `blocks`, the training would fail. */
export function misfitOf(name: AlgorithmName, task: ModelTask, { rows, columns, group }: Facts): { reason: string; blocks: boolean } | null {
  const { tasks, max_rows, min_rows, automatic_rows } = CATALOG[name];
  const count = (n: number) => n.toLocaleString("en");
  if (!tasks.includes(task)) return { reason: `It cannot ${task === "survival" ? "predict the risk of an event" : task === "regression" ? "predict a number" : "do this"}.`, blocks: true };
  if (name === "stack" && group) return { reason: "It does not work with complete groups in the test.", blocks: true };
  if (rows !== null && min_rows !== undefined && rows < min_rows) return { reason: `Your table has ${count(rows)} rows. It needs ${count(min_rows)} or more to work well.`, blocks: false };
  if (rows !== null && max_rows !== undefined && rows > max_rows) return { reason: `Your table has ${count(rows)} rows. It learns from ${count(max_rows)} of them, because it is slow.`, blocks: false };
  if (rows !== null && automatic_rows !== undefined && rows > automatic_rows) return { reason: `It is slow with ${count(rows)} rows, so the automatic comparison leaves it out.`, blocks: false };
  if (name === "neighbors" && columns > 30) return { reason: `With ${columns} columns, almost no rows are similar.`, blocks: false };
  return null;
}

/** The algorithms of the automatic comparison for these data. */
export const automaticOf = (task: ModelTask, facts: Facts) =>
  NAMES.filter((name) => {
    const { automatic, automatic_rows, package: needed } = CATALOG[name];
    return automatic && !needed && misfitOf(name, task, facts)?.blocks !== true && (facts.rows === null || automatic_rows === undefined || facts.rows <= automatic_rows);
  });

/** The number of parts that the analyst changed. */
export const changesOf = (design: Design, task: ModelTask) => {
  const { algorithms, algorithm, ...spec } = designSpec(design, task);
  return Object.keys(spec).length + (algorithms || algorithm !== "auto" ? 1 : 0);
};

/** The spec that trains one candidate of a comparison alone, with the same data, columns, parts and preparation. */
export function promoted(spec: ModelSpec, candidate: Candidate): ModelSpec {
  const same = { ...spec };
  delete same.algorithms;
  delete same.tune;
  delete same.settings;
  const algorithm = candidate.algorithm.split(":")[0] as AlgorithmName;
  const parts = Object.entries(candidate.settings ?? {});
  const settings = parts.filter(([, values]) => Object.keys(values).length > 0);
  return {
    ...same,
    algorithm,
    ...(isJoin(algorithm) ? { algorithms: parts.map(([name]) => name as AlgorithmName) } : {}),
    ...(settings.length > 0 ? { settings: Object.fromEntries(settings) } : {}),
  };
}
