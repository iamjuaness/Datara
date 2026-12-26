import type { Evidence } from "../ai/verify";
import type { Output } from "./doc";

/** The texts and the tables of a cell, as results that Datara can check. */
export function evidenceOf(outputs: Output[]): Evidence[] {
  const lines = outputs.flatMap((o) => (o.type === "text" ? o.text.split("\n").filter((l) => l.trim()) : []));
  const tables = outputs.flatMap((o) => (o.type === "table" ? [o] : []));
  const number = (value: string | null) => (value !== null && value.trim() !== "" && Number.isFinite(Number(value)) ? Number(value) : value);
  return [
    ...(lines.length > 0 ? [{ title: "The text of the cell", columns: [], rows: [], facts: lines }] : []),
    ...tables.map((t, i) => ({ title: `Table ${i + 1} of the cell`, columns: t.columns.map((c) => c.name), rows: t.rows.map((row) => row.map(number)), facts: [] })),
  ].map((e, i) => ({ ...e, chart: i + 1 }));
}
