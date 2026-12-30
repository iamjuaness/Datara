import { RotateCw, Trophy } from "lucide-react";
import { Button, cn } from "../../components/ui";
import { formatMetric } from "../report/format";
import type { Model } from "./api";
import { experiments, scoreOf, settingsText } from "./decide";
import { ALGORITHMS } from "./goals";

/** All the trainings that predict a column, with what is necessary to compare and repeat them. */
export function Experiments({ models, disabled, onAgain }: { models: Model[]; disabled: boolean; onAgain: (model: Model) => void }) {
  const groups = experiments(models);
  if (groups.flat().length < 2) return null;
  return (
    <section aria-label="Experiments" className="flex flex-col gap-2">
      <h3 className="font-medium">Experiments</h3>
      <p className="text-xs text-text-muted">Datara compares only the models with the same test rows. Each group starts with its best model.</p>
      <div className="overflow-x-auto">
        <table aria-label="Experiments" className="w-full text-sm">
          <thead>
            <tr>
              {["Model", "Predicts", "Score on the test rows", "Method", "Columns", "Settings", "Date", ""].map((column) => (
                <th key={column} className="px-2 py-1 text-left font-medium">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody key={group[0].id} className="border-t-2 border-border">
              {group.map((model, i) => {
                const { spec, result } = model;
                const { report } = result;
                const score = scoreOf(model);
                const algorithm = report?.algorithm ?? spec.algorithm;
                const best = i === 0 && group.length > 1;
                return (
                  <tr key={model.id} className={cn("border-t border-border", best && "bg-accent-soft")}>
                    <td className="px-2 py-1">
                      {best && <Trophy size={14} aria-label="Best of its group" className="mr-1 inline align-text-bottom text-accent-text" />}
                      {model.name}
                    </td>
                    <td className="px-2 py-1">{spec.target}</td>
                    <td className="px-2 py-1 font-mono">{score === null ? "n/a" : `${report?.score_name ?? "R²"} ${formatMetric(score)}`}</td>
                    <td className="px-2 py-1">{ALGORITHMS[algorithm]}</td>
                    <td className="px-2 py-1" title={spec.features.join(", ")}>
                      {spec.features.length}
                    </td>
                    <td className="px-2 py-1 text-xs text-text-muted">{settingsText(model) || "—"}</td>
                    <td className="px-2 py-1 whitespace-nowrap">{new Date(model.created_at).toLocaleString()}</td>
                    <td className="px-2 py-1">
                      <Button variant="ghost" size="sm" disabled={disabled} aria-label={`Train ${model.name} again`} title="Train again with the same columns and options, on the current data" onClick={() => onAgain(model)}>
                        <RotateCw size={14} aria-hidden />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>
    </section>
  );
}
