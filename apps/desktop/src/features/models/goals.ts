import { taskOf, type Roles } from "../analyze/roles";
import type { ModelSpec } from "./api";

export type ModelTask = ModelSpec["task"];

export const ALGORITHMS: Record<ModelSpec["algorithm"], string> = {
  auto: "The best one (recommended)",
  linear: "Linear",
  random_forest: "Random forest",
  gradient_boosting: "Gradient boosting",
};

/** Something that a model can do with the table, with the reason of the recommendation. */
export type Goal = { task: ModelTask; target: string; title: string; reason: string };

/** `true` if the task predicts a column. */
export const hasTarget = (task: ModelTask) => task === "regression" || task === "classification";

function prediction(target: string, task: "regression" | "classification", reason: string): Goal {
  return { task, target, title: task === "regression" ? `Predict the number ${target}` : `Predict the class ${target}`, reason };
}

/** The goals that fit the columns, the best first. */
export function goalsOf(roles: Roles): Goal[] {
  const goals: Goal[] = [];
  // Without the facts of the columns, Datara cannot tell what fits.
  const first = roles.target?.column ?? roles.all[0];
  if (first === undefined) return goals;
  const task = taskOf(roles, first);
  const others = (target: string) => roles.features.filter((c) => c !== target).length;
  const from = (target: string) => (others(target) === 1 ? "1 other column can explain it." : `${others(target)} other columns can explain it.`);
  goals.push(
    prediction(
      first,
      task,
      `${roles.target === null ? "This is the first column." : task === "regression" ? "It is the most important amount of the table." : "It has two answers, and one of them is the result to explain."} ${from(first)}`,
    ),
  );
  // The other kind of prediction, because a table often has a class and an amount.
  const second = task === "regression" ? (roles.pairs[0] ?? roles.groups[0]) : roles.numbers.find((c) => c !== first && !roles.pairs.includes(c));
  if (second !== undefined && second !== first && others(second) > 0) {
    goals.push(prediction(second, task === "regression" ? "classification" : "regression", from(second)));
  }
  if (roles.features.length >= 2) {
    goals.push(
      { task: "segments", target: "", title: "Find segments", reason: `Datara puts similar rows together with ${roles.features.length} columns. You do not need to know the groups before.` },
      { task: "anomalies", target: "", title: "Find unusual rows", reason: "Datara shows the rows that differ the most from the others, and why. They can be mistakes or special cases." },
    );
  }
  return goals;
}

/** The features that Datara selects for a goal. */
export function featuresOf(roles: Roles, task: ModelTask, target: string, most: number): string[] {
  // A date gives the month, the day of the week and the hour. The segments do not use dates.
  const dates = hasTarget(task) ? roles.dates.filter((c) => !roles.features.includes(c)) : [];
  return [...roles.features, ...dates].filter((c) => c !== target).slice(0, most);
}
