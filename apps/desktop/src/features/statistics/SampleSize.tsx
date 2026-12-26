import { useState } from "react";
import { TextField } from "../../components/ui";
import { sampleSize } from "./questions";

/** Gives the number of rows that an experiment needs, before the experiment starts. */
export function SampleSize() {
  const [rate, setRate] = useState("10");
  const [change, setChange] = useState("10");
  const [daily, setDaily] = useState("");
  const rows = sampleSize(Number(rate) / 100, Number(change) / 100);
  const days = rows !== null && Number(daily) > 0 ? Math.ceil((2 * rows) / Number(daily)) : null;
  return (
    <details className="rounded-md border border-border p-3">
      <summary className="cursor-pointer font-medium">Plan an experiment: how many rows does it need?</summary>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <TextField label="Current rate (%)" type="number" min={0} max={100} step="any" value={rate} onChange={(e) => setRate(e.target.value)} className="w-32" />
        <TextField label="Change to find (%)" type="number" step="any" value={change} onChange={(e) => setChange(e.target.value)} className="w-36" />
        <TextField label="People each day (optional)" type="number" min={1} value={daily} onChange={(e) => setDaily(e.target.value)} className="w-48" />
      </div>
      <p role="status" className="mt-3">
        {rows === null
          ? "Enter a rate between 0 and 100%, and a change that keeps it between 0 and 100%."
          : `Each variant needs ${rows.toLocaleString("en")} rows to see a change from ${rate}% to ${Number(((Number(rate) * (100 + Number(change))) / 100).toFixed(2))}% in 80% of the cases.${days === null ? "" : ` That is ${days.toLocaleString("en")} days. Use complete weeks.`}`}
      </p>
    </details>
  );
}
