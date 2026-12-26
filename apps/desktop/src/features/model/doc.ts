import { z } from "zod";

/** How a value shows on a card, an axis or a table. */
export const formatSchema = z.object({
  style: z.enum(["auto", "number", "percent", "currency"]).default("auto"),
  /** `null` selects the digits from the value. */
  decimals: z.number().nullable().default(null),
  symbol: z.string().default("$"),
  /** `true` writes 1 500 000 as 1.5M. */
  short: z.boolean().default(false),
});
export type Format = z.infer<typeof formatSchema>;

const measureSchema = z.object({
  name: z.string(),
  formula: z.string(),
  /** The table that shows the measure. Columns without a table name are columns of this table. */
  dataset: z.string(),
  format: formatSchema.optional(),
});
export type ModelMeasure = z.infer<typeof measureSchema>;

/** Many rows of `from` have the key of one row of `to`. */
const relationshipSchema = z.object({
  id: z.string(),
  from: z.string(),
  fromColumn: z.string(),
  to: z.string(),
  toColumn: z.string(),
});
export type Relationship = z.infer<typeof relationshipSchema>;

/** The data model of a project (spec 11.20): measures, relationships and the positions in the diagram. */
export const modelSchema = z.object({
  version: z.literal(1),
  /** The question that the project answers. */
  question: z.string().default(""),
  measures: z.array(measureSchema).default([]),
  relationships: z.array(relationshipSchema).default([]),
  positions: z.record(z.string(), z.object({ x: z.number(), y: z.number() })).default({}),
  /** The queries of the SQL view. */
  queries: z.array(z.object({ id: z.string(), name: z.string(), sql: z.string() })).default([]),
});
export type ModelDoc = z.infer<typeof modelSchema>;

export const EMPTY_MODEL: ModelDoc = { version: 1, question: "", measures: [], relationships: [], positions: {}, queries: [] };

/** A table of the project with its columns. */
export type Table = { id: string; name: string; columns: { name: string; data_type: string }[] };

const escape = (name: string) => name.replace(/\]/g, "]]");

/** `[Column]` in a formula. */
export function columnRef(column: string): string {
  return `[${escape(column)}]`;
}

/** `'Table'[Column]` in a formula. */
export function tableRef(table: string, column: string): string {
  return `'${table}'[${escape(column)}]`;
}

/** A column reference in a formula, with its place in the text. */
export type Reference = { table: string | null; name: string; start: number; end: number };

// A text, then a comment, then a reference with an optional table name.
const TOKENS = /"(?:[^"]|"")*"|\/\/[^\n]*|\/\*[\s\S]*?\*\/|(?:'((?:[^']|'')+)'|([\p{L}_][\p{L}\p{N}_ ]*?))?\[((?:[^\]]|\]\])*)\]/gu;

/** The column references of a formula. It ignores texts and comments. */
export function references(formula: string): Reference[] {
  return [...formula.matchAll(TOKENS)].flatMap((match) =>
    match[3] === undefined
      ? []
      : [
          {
            table: match[1] ?? match[2]?.trim() ?? null,
            name: match[3].replace(/\]\]/g, "]"),
            start: match.index,
            end: match.index + match[0].length,
          },
        ],
  );
}

/** Replaces some references of a formula. `change` gives the new text, or `null` to keep the reference. */
export function rewrite(formula: string, change: (reference: Reference) => string | null): string {
  let result = formula;
  for (const reference of references(formula).reverse()) {
    const text = change(reference);
    if (text !== null) result = result.slice(0, reference.start) + text + result.slice(reference.end);
  }
  return result;
}

export const same = (a: string | null, b: string) => a !== null && a.toLowerCase() === b.toLowerCase();

export function findMeasure(model: ModelDoc, name: string): ModelMeasure | undefined {
  return model.measures.find((m) => same(m.name, name));
}

/** The tables that a formula names: `Table[Column]`, or a table as an argument, for example `COUNTROWS(Table)`. */
export function namedTables(formula: string, tables: Table[]): Table[] {
  const refs = references(formula).flatMap((r) => tables.filter((t) => same(r.table, t.name)));
  const rest = formula.replace(TOKENS, " ");
  const isArgument = ({ name }: Table) => {
    const plain = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`[(,;]\\s*(?:'${plain.replace(/'/g, "''")}'|${plain})\\s*[,;)]`, "iu").test(rest);
  };
  return [...new Set([...refs, ...tables.filter(isArgument)])];
}

/**
 * The table that a new measure belongs to: the table of its columns without a table name, else the first
 * table that it names, else `fallback`.
 */
export function homeOf(formula: string, tables: Table[], fallback: string): string {
  const refs = references(formula);
  const has = (table: Table, name: string) => table.columns.some((c) => same(c.name, name));
  const own = tables.find((t) => t.id === fallback);
  const column = refs.find((r) => r.table === null && tables.some((t) => has(t, r.name)));
  if (!column) return namedTables(formula, tables)[0]?.id ?? fallback;
  if (own && has(own, column.name)) return fallback;
  return tables.find((t) => has(t, column.name))?.id ?? fallback;
}

/**
 * The measures that the names need, with the measures that these measures use. `isColumn` tells that a name in the
 * formula of a measure is a column, and not the other measure with the same name.
 */
export function measureClosure(model: ModelDoc, names: string[], isColumn?: (measure: ModelMeasure, reference: Reference, other: ModelMeasure) => boolean): ModelMeasure[] {
  const found = new Map<string, ModelMeasure>();
  const queue = [...names];
  for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
    const measure = findMeasure(model, name);
    if (!measure || found.has(measure.name)) continue;
    found.set(measure.name, measure);
    for (const r of references(measure.formula)) {
      const other = findMeasure(model, r.name);
      if (other && !isColumn?.(measure, r, other)) queue.push(other.name);
    }
  }
  return [...found.values()];
}

/** Changes the name of a measure in the formulas of the model. */
export function renameMeasure(model: ModelDoc, from: string, to: string): ModelDoc {
  return {
    ...model,
    measures: model.measures.map((m) => ({
      ...m,
      name: m.name === from ? to : m.name,
      formula: rewrite(m.formula, (r) => (r.table === null && same(r.name, from) ? columnRef(to) : null)),
    })),
  };
}

/** Changes the name of a table in the formulas of the model. */
export function renameTable(model: ModelDoc, from: string, to: string): ModelDoc {
  return {
    ...model,
    measures: model.measures.map((m) => ({
      ...m,
      formula: rewrite(m.formula, (r) => (same(r.table, from) ? tableRef(to, r.name) : null)),
    })),
  };
}

/** Removes the parts of the model that use a table that is not there. */
export function withoutTable(model: ModelDoc, dataset: string): ModelDoc {
  const positions = { ...model.positions };
  delete positions[dataset];
  return {
    ...model,
    measures: model.measures.filter((m) => m.dataset !== dataset),
    relationships: model.relationships.filter((r) => r.from !== dataset && r.to !== dataset),
    positions,
  };
}
