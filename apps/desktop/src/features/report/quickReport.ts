import { columnRef, type ModelDoc, type ModelMeasure, type Table } from "../model/doc";
import { newId, type DatePart, type Field, type Page, type ReportDoc, type Visual, type VisualKind, type Well } from "./doc";
import { isKey, isPrediction, newVisual } from "./fields";
import { AUTO, formatNumber } from "./format";
import { isDateType, isNumberType, type Cell } from "./query";

/** What the engine knows about a column. */
export type ColumnFacts = { dataset: string; name: string; type: string; distinct: number; min: Cell; max: Cell };
/** The facts of a table and of the tables that give more groups for its rows. */
export type TableFacts = { rows: number; columns: ColumnFacts[] };

/** The value that the report explains. `share` is the part of the rows with one of two answers. */
export type Value = { fn: "sum" | "mean" | "share"; column: string } | { fn: "count"; column: null };
export type Period = Extract<DatePart, "day" | "month" | "year">;
export type Choice = {
  table: Table;
  value: Value;
  date: string | null;
  groups: Field[];
  /** The goal of one period, or of all rows without a date. */
  goal: number;
  lowerIsBetter: boolean;
};

const ANSWERS = /churn|surviv|default|fraud|attrition|exited|outcome|target|converted|cancel|abandon/i;
const AMOUNTS = [/sales|revenue|venta|ingreso/i, /amount|total|turnover|spend|expense|importe|monto|gasto|facturaci/i, /profit|income|gross|ganancia|utilidad/i, /quantity|units|count|cantidad|unidades/i];
const MEANS = /(^|[^a-z])(age|edad|nota|temp|bmi)([^a-z]|$)|rate|score|rating|price|discount|percent|pct|temperature|average|index|ratio|height|weight|precio|descuento|tasa|promedio|porcentaje/i;
/** A price is a number and not a class, also with a few different values. */
const PRICES = /price|cost|amount|salary|precio|costo|valor|monto|importe|salario/i;
/** The name of a person is a group, but it almost never explains a value. */
const PERSONS = /^(nombres?|apellidos?|(first|last|given|middle)?[ _-]?name|surname)$/i;
const YEAR = /(^|[^a-z])(year|año|anio)([^a-z]|$)/i;

/** The place of a name in the list of amounts. A smaller number is a better value to explain. */
const rank = (c: ColumnFacts) => {
  const at = AMOUNTS.findIndex((pattern) => pattern.test(c.name));
  return at < 0 ? AMOUNTS.length : at;
};
const isNumber = (c: ColumnFacts, rows: number) => isNumberType(c.type) && !isKey(c.name) && !YEAR.test(c.name) && c.distinct > 1 && !(/^U?Int/.test(c.type) && c.distinct === rows);
/** `true` for two answers: 0 and 1, Yes and No, or true and false. */
const isAnswer = (c: ColumnFacts) => c.distinct === 2 && (!isNumberType(c.type) || (Number(c.min) === 0 && Number(c.max) === 1));

/** The values that a report of the table can explain, the best first. */
export function valuesOf(table: Table, facts: TableFacts): Value[] {
  const own = facts.columns.filter((c) => c.dataset === table.id && !isPrediction(c.name));
  const answers = own.filter(isAnswer);
  const numbers = own.filter((c) => isNumber(c, facts.rows) && !isAnswer(c)).sort((a, b) => rank(a) - rank(b));
  const list = [
    ...answers.filter((c) => ANSWERS.test(c.name)).map((c): Value => ({ fn: "share", column: c.name })),
    ...numbers.map((c): Value => ({ fn: MEANS.test(c.name) ? "mean" : "sum", column: c.name })),
    { fn: "count", column: null } as const,
  ];
  return [...list, ...answers.filter((c) => !ANSWERS.test(c.name)).map((c): Value => ({ fn: "share", column: c.name }))];
}

/** The dates of the table, the column with the most days first. */
export function datesOf(table: Table, facts: TableFacts): string[] {
  return facts.columns
    .filter((c) => c.dataset === table.id && isDateType(c.type) && c.distinct > 1)
    .sort((a, b) => b.distinct - a.distinct)
    .map((c) => c.name);
}

/** The columns with a few different values, the best groups first. */
export function groupsOf(facts: TableFacts, value: Value): ColumnFacts[] {
  const fits = (c: ColumnFacts) =>
    c.name !== value.column && !isDateType(c.type) && !isKey(c.name) && c.distinct >= 2 && c.distinct <= (/^U?Int/.test(c.type) ? 12 : 30) && !/^(Float|Decimal)/.test(c.type) && !(isNumberType(c.type) && PRICES.test(c.name)) && c.distinct * 2 <= facts.rows;
  const score = (c: ColumnFacts) => (PERSONS.test(c.name) ? 4 : 0) + (c.distinct > 12 ? 2 : 0) + (c.distinct === 2 || isNumberType(c.type) ? 1 : 0);
  return facts.columns.filter(fits).sort((a, b) => score(a) - score(b));
}

/** The name of a column, with its table if another column of the list has the same name. */
export function fieldLabel(field: { dataset: string; column: string }, all: { column: string }[], tables: { id: string; name: string }[]): string {
  if (all.filter((f) => f.column === field.column).length < 2) return field.column;
  return `${field.column} (${tables.find((t) => t.id === field.dataset)?.name})`;
}

/** The period that gives a readable line for the dates of a column. */
export function periodOf(facts: TableFacts, dataset: string, date: string): Period {
  const column = facts.columns.find((c) => c.dataset === dataset && c.name === date);
  const days = (Date.parse(String(column?.max).slice(0, 10)) - Date.parse(String(column?.min).slice(0, 10))) / 86_400_000;
  return days <= 92 ? "day" : days <= 365 * 8 ? "month" : "year";
}

/** 10% better than the mean of the last results, with two digits. */
export function suggestGoal(results: number[], lowerIsBetter: boolean): number {
  if (results.length === 0) return 0;
  const goal = (results.reduce((a, b) => a + b, 0) / results.length) * (lowerIsBetter ? 0.9 : 1.1);
  return Number(goal.toPrecision(2));
}

/** The key and the text of a value in a list. */
export const valueKey = (value: Value) => (value.fn === "share" ? `share:${value.column}` : `value:${value.column ?? ""}`);
export const valueText = (value: Value) => (value.fn === "count" ? "Count of rows" : value.fn === "share" ? `${valueName(value)} (percent of rows)` : value.column);

/** The name of a value in the texts of the report. */
export function valueName(value: Value): string {
  return value.column === null ? "Rows" : value.fn === "share" ? `${value.column} rate` : value.column;
}

const quoted = (text: string) => `"${text.replace(/"/g, '""')}"`;

function valueFormula(value: Value, facts: TableFacts, dataset: string): string {
  if (value.fn === "count") return "COUNTROWS()";
  const ref = columnRef(value.column);
  if (value.fn === "sum") return `SUM(${ref})`;
  const column = facts.columns.find((c) => c.dataset === dataset && c.name === value.column);
  if (value.fn === "mean" || !column || isNumberType(column.type)) return `AVERAGE(${ref})`;
  const yes = column.type === "Boolean" ? "TRUE()" : quoted(String(column.max));
  return `DIVIDE(CALCULATE(COUNTROWS(), ${ref} = ${yes}), COUNTROWS())`;
}

/** The field that shows a value. A `share` needs its measure. */
export function valueField(value: Value, dataset: string): Field {
  if (value.fn === "count") return { dataset, column: "", fn: "count" };
  return value.fn === "share" ? { dataset, column: valueName(value), measure: true } : { dataset, column: value.column, fn: value.fn };
}

/** The measure of a `share`, for the goal that the dialog suggests. */
export function shareMeasure(value: Value, facts: TableFacts, dataset: string): ModelMeasure[] {
  return value.fn === "share" ? [{ name: valueName(value), dataset, formula: valueFormula(value, facts, dataset), format: { ...AUTO, style: "percent" } }] : [];
}

/** A name that no column and no other measure has. An equal measure keeps its name. */
export function freeName(name: string, formula: string, table: Table, model: ModelDoc): string {
  const used = (text: string) =>
    model.measures.some((m) => m.name.toLowerCase() === text.toLowerCase() && !(m.formula === formula && m.dataset === table.id)) || table.columns.some((c) => c.name.toLowerCase() === text.toLowerCase());
  let result = name;
  for (let n = 2; used(result); n++) result = `${name} ${n}`;
  return result;
}

/** The measure of a `share` with a name that is free in the model. */
export function freeShare(value: Value, facts: TableFacts, table: Table, model: ModelDoc): ModelMeasure[] {
  return shareMeasure(value, facts, table.id).map((m) => ({ ...m, name: freeName(m.name, m.formula, table, model) }));
}

/**
 * Makes a report with goals from some answers (spec 11.20). It gives normal pages and measures, so the
 * user can change all of them.
 */
export function quickReport({ table, value, date, groups, goal, lowerIsBetter }: Choice, facts: TableFacts, model: ModelDoc): { pages: Page[]; measures: ModelMeasure[] } {
  const dataset = table.id;
  const share = freeShare(value, facts, table, model);
  const name = valueName(value);
  const format = value.fn === "share" ? { ...AUTO, style: "percent" as const } : AUTO;
  const main: Field = share.length > 0 ? { dataset, column: share[0].name, measure: true } : valueField(value, dataset);
  const adds = value.fn === "sum" || value.fn === "count";
  const period = date === null ? null : periodOf(facts, dataset, date);
  const time: Field | null = date !== null && period ? { dataset, column: date, part: period } : null;

  // The goal of a total grows with the periods, so a filter on the dates changes it too.
  const goalFormula = date !== null && period && adds ? `${goal} * (DATEDIFF(MIN(${columnRef(date)}), MAX(${columnRef(date)}), ${period.toUpperCase()}) + 1)` : String(goal);
  const goalMeasure: ModelMeasure = { name: freeName(`${name} goal`, goalFormula, table, model), dataset, formula: goalFormula, format };
  const progressFormula = `DIVIDE(${valueFormula(value, facts, dataset)}, ${columnRef(goalMeasure.name)})`;
  const progressMeasure: ModelMeasure = { name: freeName(`${name} progress`, progressFormula, table, model), dataset, formula: progressFormula, format: { ...AUTO, style: "percent" } };
  const goalField: Field = { dataset, column: goalMeasure.name, measure: true };
  const progress: Field = { dataset, column: progressMeasure.name, measure: true };

  const visual = (kind: VisualKind, [x, y, w, h]: number[], wells: Partial<Record<Well, Field[]>>, more: Partial<Visual> = {}): Visual => ({ ...newVisual(kind, x, y), w, h, wells, ...more });
  const page = (title: string, visuals: Visual[]): Page => ({ id: newId(), name: title, width: 1280, height: 720, filters: [], visuals });
  const distinctOf = (field: Field) => facts.columns.find((c) => c.dataset === field.dataset && c.name === field.column)?.distinct ?? 0;
  const byGroup = (field: Field, box: number[], wide = false): Visual => {
    const kind: VisualKind = distinctOf(field) > 8 && !wide ? "bar" : adds && !wide && distinctOf(field) <= 4 ? "donut" : wide ? "column" : "bar";
    return visual(kind, box, { axis: [field], values: [main] }, { options: { labels: distinctOf(field) <= 12 } });
  };

  const own = facts.columns.filter((c) => c.dataset === dataset);
  // A number with many values gives a better distribution than a number of a class.
  const second = own.filter((c) => isNumber(c, facts.rows) && c.name !== value.column && !isAnswer(c)).sort((a, b) => rank(a) - rank(b) || Number(b.distinct > 12) - Number(a.distinct > 12))[0] as ColumnFacts | undefined;
  const secondField: Field | null = second ? { dataset, column: second.name, fn: MEANS.test(second.name) ? "mean" : "sum" } : null;
  const numeric: Field | null = value.column !== null && value.fn !== "share" ? { dataset, column: value.column } : second ? { dataset, column: second.name } : null;

  const cards: Field[] = [progress];
  if (value.fn !== "count") cards.push({ dataset, column: "", fn: "count" });
  if (value.fn === "sum") cards.push({ dataset, column: value.column, fn: "mean" });
  if (secondField) cards.push(secondField);
  if (groups[0]) cards.push({ ...groups[0], fn: "distinct" });

  const slicers: Visual[] = [];
  let right = 1260;
  for (const group of groups.slice(0, 2).reverse()) {
    slicers.unshift(visual("slicer", [right - 140, 10, 140, 70], { field: [group] }, { options: { slicer: "dropdown" } }));
    right -= 150;
  }
  if (date !== null) slicers.unshift(visual("slicer", [right - 290, 10, 290, 70], { field: [{ dataset, column: date }] }));

  const rest = (time ? groups : groups.slice(1)).map((group) => (box: number[]) => byGroup(group, box));
  if (numeric) rest.push((box) => visual("histogram", box, { field: [numeric] }));
  if (numeric && groups[0]) rest.push((box) => visual("boxplot", box, { axis: [groups[0]], field: [numeric] }));
  rest.push((box) => visual("gauge", box, { values: [main], goal: [goalField] }, { options: { lowerIsBetter } }));

  const overview = page("Overview", [
    visual("text", [20, 10, 520, 60], {}, { text: `${name} of ${table.name}`, options: { fontSize: 26, background: false } }),
    ...slicers,
    visual("kpi", [20, 90, 400, 130], { values: [main], goal: [goalField], ...(time ? { trend: [time] } : {}) }, { options: { lowerIsBetter } }),
    ...cards.slice(0, 3).map((field, i) => visual("card", [440 + 280 * i, 90, 260, 130], { values: [field] })),
    time
      ? visual("combo", [20, 240, 820, 220], { axis: [time], values: [main], line: [goalField] }, { title: `${name} and its goal for each ${period}` })
      : groups[0]
        ? byGroup(groups[0], [20, 240, 820, 220], true)
        : visual("card", [20, 240, 820, 220], { values: [main] }),
    visual("insights", [860, 240, 400, 220], { values: [main], ...(time ? { axis: [time] } : groups[0] ? { axis: [groups[0]] } : {}) }, { title: "What the data says" }),
    ...rest.slice(0, 3).map((make, i) => make([20 + 420 * i, 480, 400, 220])),
  ]);

  const pages = [overview];
  if (time && period) {
    const year: Field = { dataset, column: time.column, part: "year" };
    pages.push(
      page("Goals", [
        visual(
          "text",
          [20, 10, 1240, 60],
          {},
          { text: `Goal: ${formatNumber(goal, format)} for each ${period}. Result of all dates: {${progressMeasure.name}} of the goal.`, options: { fontSize: 20, background: false } },
        ),
        visual("gauge", [20, 80, 400, 290], { values: [main], goal: [goalField] }, { options: { lowerIsBetter } }),
        visual("column", [440, 80, 820, 290], { axis: [time], values: [progress] }, { title: `Percent of the goal for each ${period}`, options: { goal: 1, goalLabel: "Goal" } }),
        visual("table", [20, 390, 400, 310], { values: [year, main, goalField, progress] }, { title: "Goal of each year" }),
        visual("table", [440, 390, 820, 310], { values: [time, main, goalField, progress] }, { title: `Goal of each ${period}` }),
      ]),
    );
  }

  const boxes = [
    [20, 20, 610, 330],
    [650, 20, 610, 330],
    [20, 370, 400, 330],
    [440, 370, 400, 330],
    [860, 370, 400, 330],
  ];
  const details: ((box: number[]) => Visual)[] = [];
  if (groups[0]) {
    details.push((box) => visual("matrix", box, { rows: groups.slice(0, 2), ...(time ? { columns: [{ ...time, part: "year" }] } : {}), values: [main] }));
    const values = [main, ...(secondField ? [secondField] : []), ...(value.fn === "count" ? [] : [{ dataset, column: "", fn: "count" } as Field])];
    details.push((box) => visual("table", box, { values: [groups[groups.length - 1], ...values] }, { options: { bars: true } }));
  }
  if (numeric) details.push((box) => visual("histogram", box, { field: [numeric] }));
  if (numeric && groups[0]) details.push((box) => visual("boxplot", box, { axis: [groups[0]], field: [numeric] }));
  if (numeric && second && second.name !== numeric.column) {
    details.push((box) => visual("scatter", box, { x: [numeric], y: [{ dataset, column: second.name }] }, { options: { trendline: true } }));
  } else if (time && period !== "day") {
    details.push((box) => visual("heatmap", box, { axis: [{ ...time, part: "monthName" }], legend: [{ ...time, part: "weekday" }], values: [main] }));
  }
  for (const group of groups.slice(1)) details.push((box) => visual("insights", box, { values: [main], axis: [group] }, { title: `What the data says about ${group.column}` }));
  if (details.length > 0) pages.push(page("Details", details.slice(0, boxes.length).map((make, i) => make(boxes[i]))));
  return { pages, measures: [...share, goalMeasure, progressMeasure] };
}

/** Adds pages to a report. The first pages replace the empty page. A page with the name of another page gets a number. */
export function withPages(doc: ReportDoc, pages: Page[]): ReportDoc {
  const result = doc.pages.every((p) => p.visuals.length === 0) ? [] : [...doc.pages];
  for (const page of pages) {
    let name = page.name;
    for (let n = 2; result.some((p) => p.name === name); n++) name = `${page.name} ${n}`;
    result.push({ ...page, name });
  }
  return { ...doc, pages: result };
}

/** Adds measures to the model. A measure with the same name changes. */
export function withMeasures(model: ModelDoc, measures: ModelMeasure[]): ModelDoc {
  const names = new Set(measures.map((m) => m.name));
  return { ...model, measures: [...model.measures.filter((m) => !names.has(m.name)), ...measures] };
}
