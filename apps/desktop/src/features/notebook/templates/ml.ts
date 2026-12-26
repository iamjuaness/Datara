import { newId } from "../../report/doc";
import type { Cell } from "../doc";
import source from "./ml-flow.py?raw";

/** The settings of the machine learning template. The names are the ones of its second cell. */
export type FlowSettings = {
  TRAIN: string;
  TEST: string | null;
  TARGET: string;
  METRIC: string;
  ID: string | null;
  IGNORE: string[];
  GROUP: string | null;
};

/** The packages that add models or charts to the template. It also works without them. */
export const FLOW_PACKAGES = ["xgboost", "lightgbm", "catboost", "optuna", "imbalanced-learn", "shap"];

// A text of JSON is a correct text of Python too.
const python = (value: string | null | string[]) => (value === null ? "None" : Array.isArray(value) ? `[${value.map((v) => JSON.stringify(v)).join(", ")}]` : JSON.stringify(value));

/** The cells of the template with the settings of the user. The marks `# %%` divide the file. */
export function flowCells(settings: FlowSettings): Cell[] {
  let code = source.replace(/\r\n/g, "\n");
  for (const [name, value] of Object.entries(settings)) code = code.replace(new RegExp(`^${name} = .*?(?=  # |$)`, "m"), () => `${name} = ${python(value)}`);
  return code
    .split(/^# %%/m)
    .slice(1)
    .map((part) => {
      const text = part.startsWith(" [markdown]");
      const body = part.slice(part.indexOf("\n") + 1).trim();
      return { id: newId(), kind: text ? "text" : "python", source: text ? body.replace(/^# ?/gm, "") : body, variable: "result" };
    });
}
