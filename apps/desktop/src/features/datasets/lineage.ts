import type { Step, Version } from "./api";

export type Lineage = {
  /** The version that the steps read: the source data, or an opaque version. */
  base: Version;
  /** All steps from `base` to the current version. */
  steps: Step[];
};

/**
 * The applied steps of the current version, like the Applied Steps list of Power Query (spec 11.20).
 * `versions` has the newest version first.
 */
export function lineage(versions: Version[]): Lineage | null {
  const byId = new Map(versions.map((v) => [v.id, v]));
  let base = versions[0];
  if (!base) return null;
  const steps: Step[] = [];
  while (!base.opaque && base.parent_version_id !== null) {
    const parent = byId.get(base.parent_version_id);
    if (!parent) break;
    steps.unshift(...base.steps.map(withoutPins));
    base = parent;
  }
  return { base, steps };
}

/** A step that reads the current version of each other table. */
function withoutPins(step: Step): Step {
  switch (step.op) {
    case "join":
    case "union":
      return { ...step, version_id: null };
    case "sql":
      return step.tables ? { ...step, tables: step.tables.map((t) => ({ ...t, version_id: null })) } : step;
    default:
      return step;
  }
}
