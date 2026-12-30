import table from "../../../../../runtimes/python/worker/algorithms.json";
import type { ModelTask } from "./goals";

/** One value that the user can change. The worker checks the same limits. */
export type Setting = {
  name: string;
  label: string;
  kind: "integer" | "decimal" | "choice";
  low?: number;
  high?: number;
  options?: Record<string, string>;
  /** The usual value, for all the tasks or for each one. `null` is a value that the algorithm decides. */
  default: string | null | Partial<Record<ModelTask, string | null>>;
  tasks?: ModelTask[];
  /** Only the search of better settings changes it. */
  search_only?: boolean;
  text: string;
};

export type AlgorithmInfo = {
  name: string;
  tasks: ModelTask[];
  /** `true` if it is in the automatic comparison. */
  automatic?: boolean;
  /** The automatic comparison leaves it out with more rows. */
  automatic_rows?: number;
  /** With more rows, it learns from some of them. */
  max_rows?: number;
  min_rows?: number;
  /** `true` if the user must install its package. */
  package?: boolean;
  /** `true` if it joins the answers of the other ones. */
  joins?: boolean;
  reads_blanks?: boolean;
  good: string;
  limits: string;
  settings: Setting[];
};

export type AlgorithmName = keyof typeof table;

/** The algorithms and their settings, from the same file as the worker. The first ones are the simplest. */
export const CATALOG = table as Record<AlgorithmName, AlgorithmInfo>;

export const NAMES = Object.keys(CATALOG) as AlgorithmName[];

/** The settings that a person can change for a task. */
export const settingsOf = (name: AlgorithmName, task: ModelTask) => CATALOG[name].settings.filter((s) => !s.search_only && (s.tasks ?? [task]).includes(task));

export const defaultOf = ({ default: usual }: Setting, task: ModelTask) => (usual === null || typeof usual === "string" ? usual : (usual[task] ?? null));
