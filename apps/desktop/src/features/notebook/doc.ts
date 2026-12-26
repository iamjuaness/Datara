import { z } from "zod";

export const cellKinds = ["python", "sql", "text"] as const;
export type CellKind = (typeof cellKinds)[number];

const cellSchema = z.object({
  id: z.string(),
  kind: z.enum(cellKinds),
  source: z.string(),
  /** The Python variable with the rows of a SQL cell. */
  variable: z.string().default("result"),
});
export type Cell = z.infer<typeof cellSchema>;

const notebookSchema = z.object({ id: z.string(), name: z.string(), cells: z.array(cellSchema) });
export type Notebook = z.infer<typeof notebookSchema>;

/** The notebooks of a project (stage 17). The outputs are in their own document, so undo does not change them. */
export const notebookDocSchema = z.object({ version: z.literal(1), notebooks: z.array(notebookSchema).default([]) });
export type NotebookDoc = z.infer<typeof notebookDocSchema>;
export const EMPTY_NOTEBOOKS: NotebookDoc = { version: 1, notebooks: [] };

// Keep in sync with `CellOutput` in crates/domain/src/notebook.rs.
export const outputSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), stream: z.string(), text: z.string() }),
  z.object({
    type: z.literal("table"),
    columns: z.array(z.object({ name: z.string(), data_type: z.string() })),
    rows: z.array(z.array(z.string().nullable())),
    total_rows: z.number(),
    total_columns: z.number(),
  }),
  z.object({ type: z.literal("image"), data: z.string() }),
  z.object({ type: z.literal("error"), name: z.string(), message: z.string(), line: z.number().nullable(), trace: z.string() }),
]);
export type Output = z.infer<typeof outputSchema>;

const runSchema = z.object({
  ok: z.boolean(),
  /** The position of the run after the start of Python. */
  number: z.number(),
  milliseconds: z.number(),
  /** The text of the cell when it ran. Another text now tells that the output is old. */
  source: z.string(),
  outputs: z.array(outputSchema),
});
export type Run = z.infer<typeof runSchema>;

export const outputsSchema = z.object({ version: z.literal(1), runs: z.record(z.string(), runSchema).default({}) });
export type OutputsDoc = z.infer<typeof outputsSchema>;
export const EMPTY_OUTPUTS: OutputsDoc = { version: 1, runs: {} };

/** What makes the output of a cell. */
export const sourceOf = (cell: Cell) => (cell.kind === "sql" ? `${cell.variable}\n${cell.source}` : cell.source);

/** Adds an output. The parts of a text become one, and `\r` writes the line again, like a progress bar. */
export function addOutput(outputs: Output[], next: Output): Output[] {
  const last = outputs.at(-1);
  if (next.type !== "text") return [...outputs, next];
  const joins = last?.type === "text" && last.stream === next.stream;
  const text = (joins ? last.text + next.text : next.text).replace(/\r\n/g, "\n").replace(/[^\n]*\r(?=[^\n])/g, "");
  return [...(joins ? outputs.slice(0, -1) : outputs), { ...next, text }];
}

/** A name for a Python variable from the name of a table. */
export function variableName(name: string): string {
  const text = name.trim().toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, "_").replace(/^_+|_+$/g, "");
  return /^[\p{L}_]/u.test(text) ? text : `t_${text}`;
}

export const pythonText = (text: string) => JSON.stringify(text);

/** The first cells of a new notebook: they read a table and show it. */
export function starter(table: string | undefined, id: () => string): Cell[] {
  if (!table) return [{ id: id(), kind: "python", source: "", variable: "result" }];
  const name = variableName(table);
  return [{ id: id(), kind: "python", source: `${name} = table(${pythonText(table)})\n${name}.describe()`, variable: "result" }];
}
