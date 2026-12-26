import { useMemo, useState } from "react";
import { Button, TextField } from "../../components/ui";
import { useTheme } from "../../lib/theme";
import { EChart } from "../report/EChart";
import { COLORS } from "../report/palette";
import type { Curve } from "./api";
import { curveOption } from "./chart";
import { cheapestPoint, countsAt } from "./decide";

const percent = (part: number, all: number) => (all === 0 ? "—" : `${Math.round((part / all) * 100)}%`);

/** The curves of a model with two answers, and the limit from which it says `positive`. */
export function Decision({ curve, positive, name, point, onPoint }: { curve: Curve; positive: string; name: string; point: number; onPoint: (point: number) => void }) {
  const theme = useTheme();
  const [miss, setMiss] = useState("5");
  const [alarm, setAlarm] = useState("1");
  const option = useMemo(() => curveOption(curve, point, COLORS[theme]), [curve, point, theme]);
  const { limit, found, alarms, missed, quiet } = countsAt(curve, point);
  const costs = [Number(miss), Number(alarm)];
  const valid = miss !== "" && alarm !== "" && costs.every((c) => c >= 0) && costs.some((c) => c > 0);
  return (
    <section aria-label={`Decision of ${name}`} className="flex flex-col gap-3 lg:col-span-2">
      <h4 className="font-medium">When does the model say {positive}?</h4>
      <p className="text-xs text-text-muted">A lower limit finds more rows with {positive}, but it also gives more false alarms. The numbers are of the test rows.</p>
      <label className="flex flex-wrap items-center gap-3">
        <span>Limit of the chance: {(limit * 100).toFixed(1)}%</span>
        {/* The points start at the highest limit, so the slider goes in the opposite direction. */}
        <input type="range" min={0} max={curve.points.length - 1} value={curve.points.length - 1 - point} onChange={(e) => onPoint(curve.points.length - 1 - Number(e.target.value))} aria-valuetext={`${(limit * 100).toFixed(1)}%`} className="min-w-48 flex-1 accent-accent" />
      </label>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          [`Found (${positive})`, found, `${percent(found, curve.positives)} of the real ones`],
          ["Missed", missed, "The model did not see them"],
          ["False alarms", alarms, `${percent(found, found + alarms)} of the alarms are correct`],
          ["Correct silence", quiet, `${percent(quiet, curve.negatives)} of the others`],
        ].map(([label, count, text]) => (
          <div key={label} className="rounded-md bg-surface-raised px-3 py-2">
            <dt className="text-xs text-text-muted">{label}</dt>
            <dd className="font-mono text-lg">{count.toLocaleString("en")}</dd>
            <dd className="text-xs text-text-muted">{text}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-end gap-3">
        <TextField label="Cost of a missed row" type="number" min={0} step="any" value={miss} onChange={(e) => setMiss(e.target.value)} className="w-40" />
        <TextField label="Cost of a false alarm" type="number" min={0} step="any" value={alarm} onChange={(e) => setAlarm(e.target.value)} className="w-40" />
        <Button type="button" variant="secondary" disabled={!valid} onClick={() => onPoint(cheapestPoint(curve, costs[0], costs[1]))}>
          Use the cheapest limit
        </Button>
        {valid && <p>Cost with this limit: {(missed * costs[0] + alarms * costs[1]).toLocaleString("en")}</p>}
      </div>
      <div className="h-72">
        <EChart option={option} label={`Curves of ${name}`} />
      </div>
    </section>
  );
}
