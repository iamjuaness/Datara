import type { Step } from "../datasets/api";
import type { Aggregation, AggregateFunction } from "../datasets/steps";
import {
  columnRef,
  findMeasure,
  measureClosure,
  same,
  namedTables,
  rewrite,
  tableRef,
  type ModelDoc,
  type ModelMeasure,
  type Table,
} from "../model/doc";
import { DATE_PARTS, type DatePart, type Field, type Filter } from "./doc";

/** The largest number of rows that a visual reads. */
export const MAX_ROWS = 5000;

export type Cell = string | number | boolean | null;

/** A field that makes groups. `bin` puts a number in intervals of equal width: the group is their index. */
export type Group = Field & { bin?: { start: number; width: number } };

/** What a visual asks for: one row for each combination of the groups, with the values. */
export type Question = {
  groups: Group[];
  values: Field[];
  filters: Filter[];
  /** Reads a sample of this number of rows, with the groups as columns and without a summary. */
  sample?: number;
  /** Sorts on a value in the engine, for a result with more than [`MAX_ROWS`] groups. */
  largestFirst?: boolean;
};

/**
 * One request to the engine. `values` are the positions of its results in the question. `columns` are the
 * names of the result columns: the groups, then the values.
 */
export type Query = { dataset: string; steps: Step[]; values: number[]; columns: string[] };

export type Model = { tables: Table[]; model: ModelDoc };

/** A question that has no answer, with a text for the user. */
export class QueryError extends Error {}

type JoinPath = { from: string; fromColumn: string; to: string; toColumn: string }[];

/** The formula of each part of a date. */
export const DATE_FORMULAS: Record<DatePart, (column: string) => string> = {
  year: (c) => `YEAR(${c})`,
  quarter: (c) => `STARTOFQUARTER(${c})`,
  month: (c) => `STARTOFMONTH(${c})`,
  week: (c) => `STARTOFWEEK(${c})`,
  day: (c) => `DATE(YEAR(${c}), MONTH(${c}), DAY(${c}))`,
  monthName: (c) => `MONTH(${c})`,
  weekday: (c) => `WEEKDAY(${c}, 2)`,
  hour: (c) => `HOUR(${c})`,
};

function table(model: Model, id: string): Table {
  const found = model.tables.find((t) => t.id === id);
  if (!found) throw new QueryError("A table of this visual is not in the project.");
  return found;
}

/** The joins from a table to all tables that it can reach through relationships, near tables first. */
function reach(model: Model, base: string): Map<string, JoinPath> {
  const paths = new Map<string, JoinPath>([[base, []]]);
  const queue = [base];
  for (let current = queue.shift(); current !== undefined; current = queue.shift()) {
    for (const r of model.model.relationships) {
      if (r.from !== current || paths.has(r.to)) continue;
      paths.set(r.to, [...(paths.get(current) ?? []), r]);
      queue.push(r.to);
    }
  }
  return paths;
}

/** The tables that the formulas of some measures read. */
function measureTables(model: Model, measures: ModelMeasure[]): string[] {
  return measures.flatMap((m) => [m.dataset, ...namedTables(m.formula, model.tables).map((t) => t.id)]);
}

/** The tables that a field reads. */
function fieldTables(model: Model, field: Field): string[] {
  return field.measure ? measureTables(model, usedMeasures(model, [field.column])) : [field.dataset];
}

/**
 * The measures that a query needs. `SUM([units])` reads the column of its own table, also when a table without a
 * relationship has a measure with the name Units.
 */
function usedMeasures(model: Model, names: string[]): ModelMeasure[] {
  return measureClosure(model.model, names, (measure, reference, other) => {
    const owner = model.tables.find((t) => (reference.table === null ? t.id === measure.dataset : same(reference.table, t.name)));
    return (owner?.columns.some((c) => same(c.name, reference.name)) ?? false) && !reach(model, measure.dataset).has(other.dataset);
  });
}

/** Compiles the part of a question with one base table. */
class Compiler {
  readonly steps: Step[] = [];
  private readonly joined: Set<string>;
  private readonly added = new Set<string>();

  constructor(
    private readonly model: Model,
    private readonly base: string,
    private readonly paths: Map<string, JoinPath>,
  ) {
    this.joined = new Set([base]);
  }

  /** The name of a column after the joins: `Column` in the base table, `Table.Column` in the others. */
  private ref(dataset: string, column: string): string {
    return dataset === this.base ? column : `${table(this.model, dataset).name}.${column}`;
  }

  join(dataset: string) {
    const path = this.paths.get(dataset);
    if (!path) {
      throw new QueryError(
        `${table(this.model, this.base).name} has no relationship with ${table(this.model, dataset).name}. Make one in the Relationships view.`,
      );
    }
    for (const { from, fromColumn, to, toColumn } of path) {
      if (this.joined.has(to)) continue;
      this.joined.add(to);
      this.steps.push({
        op: "join",
        dataset_id: to,
        version_id: null,
        how: "left",
        on: [{ left: this.ref(from, fromColumn), right: toColumn }],
        prefix: `${table(this.model, to).name}.`,
      });
    }
  }

  /** Makes the column of a field available and returns its name. */
  column(field: Group): string {
    this.join(field.dataset);
    const ref = this.ref(field.dataset, field.column);
    if (field.bin) {
      const { start, width } = field.bin;
      return this.add(`${ref} (bin)`, `INT((${columnRef(ref)} - (${start})) / ${width})`);
    }
    return field.part ? this.add(`${ref} (${DATE_PARTS[field.part]})`, DATE_FORMULAS[field.part](columnRef(ref))) : ref;
  }

  private add(name: string, formula: string): string {
    if (!this.added.has(name)) {
      this.added.add(name);
      this.steps.push({ op: "add_column", name, formula });
    }
    return name;
  }

  filter(filter: Filter) {
    if (filter.mode === "top" || isEmptyFilter(filter)) return;
    const column = this.column(filter.field);
    if (filter.mode === "list") {
      this.steps.push({ op: "filter", column, condition: "in", values: filter.values });
      return;
    }
    if (isRule(filter.condition, filter.value)) {
      this.steps.push({ op: "filter", column, condition: filter.condition, value: filter.value });
    }
    if (filter.condition2 && isRule(filter.condition2, filter.value2)) {
      this.steps.push({ op: "filter", column, condition: filter.condition2, value: filter.value2 });
    }
  }

  /** The formulas of measures. Columns without a table name get the table of their measure. */
  measures(names: string[]): { name: string; formula: string }[] {
    const closure = usedMeasures(this.model, names);
    for (const id of measureTables(this.model, closure)) this.join(id);
    return closure.map((m) => {
      if (m.dataset === this.base) return { name: m.name, formula: m.formula };
      const home = table(this.model, m.dataset);
      const formula = rewrite(m.formula, (r) =>
        r.table === null && !closure.some((other) => same(other.name, r.name)) && home.columns.some((c) => c.name === r.name)
          ? tableRef(home.name, r.name)
          : null,
      );
      return { name: m.name, formula };
    });
  }
}

/** `true` for a filter that keeps all rows. */
export function isEmptyFilter(filter: Filter): boolean {
  if (filter.mode === "list") return filter.values.length === 0;
  if (filter.mode === "top") return false;
  return !isRule(filter.condition, filter.value) && !(filter.condition2 && isRule(filter.condition2, filter.value2));
}

/** `true` if a rule compares with a value or does not need one. */
function isRule(condition: Filter["condition"], value: string): boolean {
  return value !== "" || condition === "is_null" || condition === "is_not_null";
}

function aggregation(field: Field, column: string): Aggregation {
  if (field.measure) return { function: "measure", column: field.column };
  const fn: AggregateFunction = field.fn ?? "count";
  return fn === "count" ? { function: "count", column: null } : { function: fn, column };
}

/** The name of the result column in the engine. */
function resultName(a: Aggregation): string {
  return a.function === "count" ? "count" : a.function === "measure" ? (a.column ?? "") : `${a.column}_${a.function}`;
}

/**
 * Changes a question to requests for the engine. Values of one table make one request: the table is the
 * base, and the joins add the columns of its related tables. [`merge`] puts the results together.
 */
export function compile(question: Question, model: Model): Query[] {
  const { groups, values, filters } = question;
  if (groups.length === 0 && values.length === 0) return [];
  const bases = new Map<string, number[]>();
  values.forEach((field, index) => {
    const base = valueBase(model, field);
    bases.set(base, [...(bases.get(base) ?? []), index]);
  });
  if (bases.size === 0) bases.set(groupBase(model, groups), []);

  return [...bases].map(([base, indexes]) => {
    const paths = reach(model, base);
    const compiler = new Compiler(model, base, paths);
    // A filter on a table without a relationship does not change this base table.
    for (const filter of filters) if (paths.has(filter.field.dataset)) compiler.filter(filter);
    const by = groups.map((g) => compiler.column(g));
    if (question.sample !== undefined) {
      compiler.steps.push({ op: "select", columns: [...new Set(by)] }, { op: "sample", rows: question.sample });
      return { dataset: base, steps: compiler.steps, values: [], columns: by };
    }
    const fields = indexes.map((i) => values[i]);
    const measures = compiler.measures(fields.filter((f) => f.measure).map((f) => f.column));
    const all = fields.map((f) => aggregation(f, f.measure ? "" : f.column === "" ? "" : compiler.column(f)));
    const names = all.map(resultName);
    const aggregations = all.filter((_, i) => names.indexOf(names[i]) === i);
    if (aggregations.length === 0) aggregations.push({ function: "count", column: null });
    compiler.steps.push({
      op: "aggregate",
      by: [...new Set(by)],
      aggregations,
      ...(measures.length > 0 ? { measures } : {}),
    });
    // The result has one column for each group and value of the question, in that order.
    const columns = [...by, ...names];
    if (new Set(columns).size === columns.length && indexes.length > 0) {
      compiler.steps.push({ op: "select", columns });
    }
    if (question.largestFirst && names[0]) {
      compiler.steps.push({ op: "sort", column: names[0], descending: true });
    }
    return { dataset: base, steps: compiler.steps, values: indexes, columns };
  });
}

/** The table whose rows a value counts or adds: the table that reaches the other tables of a measure. */
function valueBase(model: Model, field: Field): string {
  if (!field.measure) return field.dataset;
  if (!findMeasure(model.model, field.column)) throw new QueryError(`The measure ${field.column} does not exist.`);
  return commonBase(model, fieldTables(model, field));
}

function groupBase(model: Model, groups: Field[]): string {
  return commonBase(
    model,
    groups.map((g) => g.dataset),
  );
}

/** The table of the list that reaches all the others. */
function commonBase(model: Model, ids: string[]): string {
  const unique = [...new Set(ids)];
  const base = unique.find((id) => {
    const paths = reach(model, id);
    return unique.every((other) => paths.has(other));
  });
  if (base) return base;
  const names = unique.map((id) => table(model, id).name).join(" and ");
  throw new QueryError(`${names} have no relationship. Make one in the Relationships view.`);
}

/** The page of rows that the engine gives for a query. */
export type QueryResult = { columns: { name: string; data_type: string }[]; rows: (string | null)[][]; total_rows: number };

/** The rows of a visual: the groups first, then the values. */
export type Answer = { rows: Cell[][]; types: string[]; truncated: boolean };

const NUMBERS = /^(U?Int|Float|Decimal)/;

export function isNumberType(type: string): boolean {
  return NUMBERS.test(type);
}

/** `true` for a column of whole numbers. */
export function isWholeType(type: string): boolean {
  return /^U?Int/.test(type);
}

export function isDateType(type: string): boolean {
  return /^Date/.test(type);
}

function typed(cell: string | null, type: string): Cell {
  if (cell === null) return null;
  if (isNumberType(type)) {
    const number = Number(cell);
    return Number.isFinite(number) ? number : null;
  }
  return type === "Boolean" ? cell === "true" : cell;
}

/** Puts the results of the queries in one table. Rows with equal groups become one row. */
export function merge(question: Question, queries: Query[], results: QueryResult[]): Answer {
  const groups = question.groups.length;
  const width = groups + question.values.length;
  const types = Array<string>(width).fill("Float64");
  const found = new Map<string, Cell[]>();
  queries.forEach((query, q) => {
    const result = results[q];
    const position = query.columns.map((name) => result.columns.findIndex((c) => c.name === name));
    position.forEach((from, i) => {
      if (from >= 0) types[i < groups ? i : groups + query.values[i - groups]] = result.columns[from].data_type;
    });
    for (const [index, row] of result.rows.entries()) {
      // The rows of a sample stay apart, also with equal values.
      const key = question.sample === undefined ? JSON.stringify(position.slice(0, groups).map((p) => row[p])) : String(index);
      let cells = found.get(key);
      if (!cells) {
        cells = Array<Cell>(width).fill(null);
        for (let i = 0; i < groups; i++) cells[i] = typed(row[position[i]], result.columns[position[i]].data_type);
        found.set(key, cells);
      }
      query.values.forEach((value, i) => {
        const from = position[groups + i];
        cells[groups + value] = typed(row[from], result.columns[from].data_type);
      });
    }
  });
  return { rows: [...found.values()], types, truncated: results.some((r) => r.total_rows > r.rows.length) };
}

/** Compares two cells: numbers by value, texts by the rules of the language, blanks last. */
export function compareCells(a: Cell, b: Cell): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true });
}
