import { Button } from "../../components/ui";
import type { StatTable } from "./api";
import { modelLabel } from "./forecast";

const HELP: Record<string, string> = {
  MAE: "Mean absolute error, in the unit of the value",
  RMSE: "Like MAE, but a large error counts more",
  "MAPE (%)": "Mean error in percent of the real value",
  "sMAPE (%)": "Like MAPE, but it also works near 0",
  MASE: "Less than 1 is better than the last season or the last value",
  "Inside the interval (%)": "The part of the real values that were in the interval",
};

/** The errors of each model in the tests with past periods. The user selects another model without the form. */
export function Leaderboard({ table, choice, grouped, busy, onUse }: { table: StatTable; choice: string | null; grouped: boolean; busy: boolean; onUse?: (model: string | null) => void }) {
  const at = (row: string[], name: string) => row[table.columns.indexOf(name)] ?? "";
  const measures = table.columns.filter((c) => !["Model", "Choice", "Note"].includes(c));
  return (
    <section aria-label="Comparison of the models" className="flex flex-col gap-2">
      <h4 className="font-medium">Comparison of the models, with periods that they did not see</h4>
      <div className="overflow-x-auto">
        <table className="text-sm">
          <thead>
            <tr>
              {["Model", ...measures].map((name) => (
                <th key={name} scope="col" title={HELP[name]} className="px-2 py-1 text-left font-medium">
                  {name}
                </th>
              ))}
              <th scope="col" className="px-2 py-1 text-left font-medium">
                Choice
              </th>
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row) => {
              const [model] = row;
              const role = at(row, "Choice");
              const used = role !== "left out" && (choice ? choice === model : !grouped && role.startsWith("recommended"));
              const label = modelLabel(model);
              return (
                <tr key={model} className="border-t border-border">
                  <th scope="row" className="px-2 py-1 text-left font-medium">
                    {label}
                  </th>
                  {role === "left out" ? (
                    <td colSpan={measures.length} className="px-2 py-1 text-text-muted">
                      Left out: {at(row, "Note")}
                    </td>
                  ) : (
                    measures.map((name) => (
                      <td key={name} className="px-2 py-1 font-mono">
                        {at(row, name) || "n/a"}
                      </td>
                    ))
                  )}
                  <td className="px-2 py-1">
                    <span className="flex items-center gap-2">
                      {role !== "left out" && <span>{role.replace(/^./, (c) => c.toUpperCase())}</span>}
                      {onUse && role !== "left out" && !used && (
                        <Button variant="secondary" size="sm" aria-label={`Use ${label}`} disabled={busy} onClick={() => onUse(model)}>
                          Use
                        </Button>
                      )}
                      {used && !role.includes("selected") && <span className="text-text-muted">In use</span>}
                    </span>
                    {role !== "left out" && at(row, "Note") && <span className="block text-xs text-text-muted">{at(row, "Note")}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {onUse && grouped && choice && (
        <Button variant="secondary" size="sm" className="self-start" disabled={busy} onClick={() => onUse(null)}>
          Use the best model of each series
        </Button>
      )}
    </section>
  );
}
