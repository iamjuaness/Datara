import { columnRef, tableRef, type ModelDoc, type ModelMeasure, type Table } from "../model/doc";
import { newId, type DatePart, type Field, type Filter, type Page, type Visual, type VisualKind, type Well } from "./doc";
import { isKey, isPrediction, newVisual } from "./fields";
import { listFilter } from "./filters";
import { AUTO } from "./format";
import { isDateType, isNumberType } from "./query";
import { freeName, periodOf, type ColumnFacts, type TableFacts } from "./quickReport";

export const AREAS = { sales: "Sales", finance: "Finance", marketing: "Marketing", operations: "Operations", people: "People" } as const;
export type Area = keyof typeof AREAS;

/** What a column can be: a number to add, a date, a group, a code that counts things, or two answers. */
type Kind = "number" | "date" | "group" | "code" | "answer";
/** One datum that a template can use. `match` finds its column by the name, in English or in Spanish. */
export type Role = { key: string; label: string; kind: Kind; match: RegExp };
export type Roles = Record<string, ColumnFacts | undefined>;

const DATE: Role = { key: "date", label: "Date", kind: "date", match: /date|fecha|month|mes|day|dia/i };
const PLACE: Role = { key: "place", label: "Country or place", kind: "group", match: /country|pa[ií]s|region|regi[oó]n|state|city|ciudad|provinc|departamento|store|tienda|market|zona/i };
const MONEY_IN = /sales|revenue|income|venta|ingreso|factura/i;

export const ROLES: Record<Area, Role[]> = {
  sales: [
    { key: "amount", label: "Sales amount", kind: "number", match: /sales|revenue|venta|ingreso|factura|amount|importe|monto|total/i },
    { key: "cost", label: "Cost", kind: "number", match: /cost(?!omer)|costo|coste/i },
    { key: "profit", label: "Profit", kind: "number", match: /profit|ganancia|utilidad|beneficio/i },
    { key: "quantity", label: "Units", kind: "number", match: /quantity|qty|units|cantidad|unidades/i },
    DATE,
    { key: "order", label: "Order number", kind: "code", match: /order|invoice|pedido|factura|ticket|transac/i },
    { key: "customer", label: "Customer", kind: "code", match: /customer|client|buyer|comprador/i },
    { key: "category", label: "Category", kind: "group", match: /categor|segment|type|tipo|l[ií]nea/i },
    { key: "product", label: "Product", kind: "group", match: /product|item|sku|art[ií]culo/i },
    PLACE,
  ],
  finance: [
    { key: "income", label: "Income", kind: "number", match: /income|revenue|sales|ingreso|venta|abono|credit/i },
    { key: "expense", label: "Expense", kind: "number", match: /expense|cost|spend|gasto|egreso|debit|cargo/i },
    { key: "amount", label: "Amount of a movement", kind: "number", match: /amount|importe|monto|valor|value|total/i },
    { key: "type", label: "Income or expense", kind: "answer", match: /type|tipo|kind|movement|movimiento/i },
    { key: "budget", label: "Budget", kind: "number", match: /budget|presupuesto|plan|target|meta/i },
    DATE,
    { key: "category", label: "Account or category", kind: "group", match: /categor|account|cuenta|concept|rubro/i },
    { key: "unit", label: "Department or project", kind: "group", match: /depart|cost.?cent|centro|unit|[aá]rea|project|proyecto|segment/i },
  ],
  marketing: [
    { key: "cost", label: "Cost of the ads", kind: "number", match: /spend|spent|cost|gasto|inversi[oó]n|costo/i },
    { key: "impressions", label: "Impressions", kind: "number", match: /impress|impresion|views|reach|alcance/i },
    { key: "clicks", label: "Clicks or visits", kind: "number", match: /click|clic|visit|session|sesion/i },
    { key: "conversions", label: "Conversions", kind: "number", match: /conver|leads|purchase|acquis|orders|compras|registro/i },
    { key: "revenue", label: "Revenue", kind: "number", match: MONEY_IN },
    DATE,
    { key: "channel", label: "Channel", kind: "group", match: /channel|canal|source|medium|platform|medio|plataforma/i },
    { key: "campaign", label: "Campaign", kind: "group", match: /campaign|campa[nñ]a|\bad\b|anuncio/i },
    { key: "audience", label: "Audience", kind: "group", match: /audience|segment|gender|age|device|dispositivo|edad|p[uú]blico/i },
  ],
  operations: [
    { key: "quantity", label: "Units", kind: "number", match: /quantity|qty|units|output|produced|cantidad|unidades|volume/i },
    { key: "defects", label: "Units with defects", kind: "number", match: /defect|reject|scrap|rechaz|merma|error/i },
    { key: "time", label: "Time of the work", kind: "number", match: /hours|duration|minutes|lead.?time|tiempo|duraci[oó]n|horas|minutos/i },
    { key: "due", label: "Date promised", kind: "date", match: /due|promis|expected|required|estimated|deadline|plazo|compromiso|estimad/i },
    { key: "done", label: "Date finished", kind: "date", match: /deliver|shipped|ship.?date|closed|end|complet|finish|entrega|cierre|env[ií]o/i },
    { key: "date", label: "Date of the order", kind: "date", match: /order|start|request|creat|open|pedido|inicio|solicitud|date|fecha/i },
    { key: "line", label: "Line, team or product", kind: "group", match: /line|l[ií]nea|machine|m[aá]quina|plant|planta|warehouse|almac[eé]n|team|equipo|product|service|servicio|categor/i },
    { key: "status", label: "Status", kind: "group", match: /status|state|estado|cause|causa|reason|motivo/i },
    PLACE,
  ],
  people: [
    { key: "person", label: "Employee number", kind: "code", match: /employee|empleado|emp.?id|worker|legajo|person/i },
    { key: "left", label: "Left the company", kind: "answer", match: /attrition|left|exited|churn|terminat|retir|activ|status|estado/i },
    { key: "exit", label: "Date of exit", kind: "date", match: /exit|terminat|leave|end|salida|retiro|baja/i },
    { key: "date", label: "Date of hire", kind: "date", match: /hire|join|start|contrat|ingreso|inicio|date|fecha/i },
    { key: "salary", label: "Salary", kind: "number", match: /salary|income|wage|salario|sueldo|compens/i },
    { key: "age", label: "Age", kind: "number", match: /(^|[^a-z])(age|edad)([^a-z]|$)/i },
    { key: "score", label: "Satisfaction or performance", kind: "number", match: /satisf|engage|rating|perform|evaluaci|desempe/i },
    { key: "unit", label: "Department", kind: "group", match: /depart|[aá]rea|team|equipo|division/i },
    { key: "job", label: "Job", kind: "group", match: /job|role|position|title|cargo|puesto/i },
    { key: "gender", label: "Gender", kind: "group", match: /gender|sex|g[eé]nero/i },
  ],
};

const isYear = (name: string) => /(^|[^a-z])(year|a[nñ]o|anio)([^a-z]|$)/i.test(name);

/** The columns that can have a role. A number must be in the table of the rows, because the measures add it. */
export function candidates(role: Role, table: Table, facts: TableFacts): ColumnFacts[] {
  return facts.columns.filter((c) => {
    if (isPrediction(c.name) || c.distinct < 2) return false;
    const [number, date, own] = [isNumberType(c.type), isDateType(c.type), c.dataset === table.id];
    if (role.kind === "number") return number && own && !isKey(c.name) && !isYear(c.name);
    if (role.kind === "date") return date;
    if (role.kind === "answer") return own && !date && c.distinct === 2;
    if (role.kind === "code") return own && !date && !/^(Float|Decimal)/.test(c.type);
    return !date && !/^(Float|Decimal)/.test(c.type) && !isKey(c.name) && (!number || c.distinct <= 12);
  });
}

/** The column that Datara proposes for each role. One column has one role. */
export function suggest(area: Area, table: Table, facts: TableFacts): Roles {
  const roles: Roles = {};
  const used = new Set<ColumnFacts>();
  const take = (role: Role, column: ColumnFacts | undefined) => {
    if (!column) return;
    roles[role.key] = column;
    used.add(column);
  };
  for (const role of ROLES[area]) {
    const list = candidates(role, table, facts).filter((c) => !used.has(c) && role.match.test(c.name));
    // The code of a customer counts better than the name, because two customers can have one name.
    take(role, role.kind === "code" ? (list.find((c) => isKey(c.name)) ?? list[0]) : list[0]);
  }
  const date = ROLES[area].find((r) => r.key === "date");
  if (date && !roles.date) take(date, candidates(date, table, facts).find((c) => !used.has(c)));
  return roles;
}

/** What a template still needs. `null` if it can make the report. */
export function missing(area: Area, roles: Roles): string | null {
  const count = (...keys: string[]) => keys.filter((k) => roles[k]).length;
  const signed = roles.amount && Number(roles.amount.min) < 0;
  switch (area) {
    case "sales":
      return roles.amount ? null : "Select the column with the sales amount.";
    case "finance":
      return roles.income || roles.expense || (roles.amount && (roles.type || signed)) ? null : "Select a column of income or of expense, or an amount with a column that tells which one it is.";
    case "marketing":
      return count("cost", "impressions", "clicks", "conversions") >= 2 ? null : "Select two or more of these columns: cost, impressions, clicks and conversions.";
    case "operations":
      return count("quantity", "date", "done", "time") > 0 ? null : "Select a column of units, of dates or of time.";
    case "people":
      return count("unit", "job", "left", "salary", "exit", "date") > 0 ? null : "Select a department, a job, a salary or a date.";
  }
}

type Box = [x: number, y: number, w: number, h: number];
type Make = (box: Box) => Visual;
type Style = "auto" | "percent";

/** Makes the pages and the measures of a template (Stage 20). They are normal pages, so the user can change all of them. */
export function fromTemplate(area: Area, roles: Roles, table: Table, facts: TableFacts, model: ModelDoc, tables: Table[]): { pages: Page[]; measures: ModelMeasure[] } {
  const dataset = table.id;
  const measures: ModelMeasure[] = [];
  const has = (key: string) => roles[key] !== undefined;
  const ref = (key: string) => {
    const column = roles[key];
    if (!column) throw new Error(`The template uses ${key}, but it has no column.`);
    // The name of the table keeps the column apart from a measure with the same name.
    return tableRef(tables.find((t) => t.id === column.dataset)?.name ?? table.name, column.name);
  };
  const measure = (name: string, formula: string, style: Style = "auto"): Field => {
    const free = freeName(name, formula, table, model);
    measures.push({ name: free, dataset, formula, format: { ...AUTO, style } });
    return { dataset, column: free, measure: true };
  };
  const of = (field: Field) => columnRef(field.column);
  const ratio = (name: string, a: Field, b: Field, style: Style = "auto") => measure(name, `DIVIDE(${of(a)}, ${of(b)})`, style);
  const sum = (name: string, key: string) => measure(name, `SUM(${ref(key)})`);
  const group = (key: string): Field[] => (roles[key] ? [{ dataset: roles[key].dataset, column: roles[key].name }] : []);
  const part = (key: string, p: DatePart): Field[] => group(key).map((f) => ({ ...f, part: p }));

  /** The rows that a value reads, for example only the expenses. Without them, the other groups show 0. */
  const rowsOf = new Map<string, Filter[]>();
  const visual = (kind: VisualKind, wells: Partial<Record<Well, Field[]>>, options: Visual["options"] = {}, title = ""): Make => ([x, y, w, h]) => {
    const base = newVisual(kind, x, y);
    const values = wells.values ?? [];
    return { ...base, w, h, wells, title, options: { ...base.options, ...options }, filters: values.length === 1 ? (rowsOf.get(values[0].column) ?? []) : [] };
  };

  const date = roles.date;
  const period = date ? periodOf(facts, date.dataset, date.name) : null;
  const time = period ? part("date", period) : [];
  const days = date ? (Date.parse(String(date.max).slice(0, 10)) - Date.parse(String(date.min).slice(0, 10))) / 86_400_000 : 0;
  // A year before needs more than one year of data.
  const compare = days > 395 ? ("year" as const) : ("previous" as const);
  const kpi = (value: Field, lowerIsBetter = false): Make =>
    time.length > 0 ? visual("kpi", { values: [value], trend: time }, { lowerIsBetter, compare }) : visual("card", { values: [value] });
  const card = (value: Field, options: Visual["options"] = {}): Make => visual("card", { values: [value] }, options);
  const trend = (value: Field): Make => visual("line", { axis: time, values: [value] }, { compare: period === "year" || compare === "previous" ? undefined : compare });
  const calendar = (value: Field): Make => visual("column", { axis: [...(days > 366 ? part("date", "year") : []), ...part("date", "quarter"), ...part("date", "month")], values: [value] }, { labels: true });
  const bars = (keys: string[], value: Field): Make => visual("bar", { axis: keys.flatMap(group), values: [value] }, { labels: true });
  const place = (value: Field): Make => (/country|pa[ií]s/i.test(roles.place?.name ?? "") ? visual("map", { location: group("place"), values: [value] }) : bars(["place"], value));
  const story = (value: Field, axis: Field[]): Make => visual("insights", { values: [value], axis }, {}, "What the data says");
  const list = (key: string, values: Field[]): Make => visual("table", { values: [...group(key), ...values] }, { bars: true });
  const grid = (rows: string[], value: Field): Make => visual("matrix", { rows: rows.flatMap(group), columns: part("date", "year"), values: [value] });
  const first = (...keys: string[]) => keys.find(has);

  const cards: Make[] = [];
  const charts: Make[] = [];
  const add = (list: Make[], when: unknown, make: () => Make) => {
    if (when) list.push(make());
  };

  if (area === "sales") {
    const sales = sum("Total sales", "amount");
    const orders = measure("Orders", has("order") ? `DISTINCTCOUNT(${ref("order")})` : "COUNTROWS()");
    const average = ratio("Average order", sales, orders);
    const profit = has("profit") ? sum("Total profit", "profit") : has("cost") ? measure("Total profit", `SUM(${ref("amount")}) - SUM(${ref("cost")})`) : null;
    const margin = profit && ratio("Margin", profit, sales, "percent");
    const customers = has("customer") ? measure("Customers", `DISTINCTCOUNT(${ref("customer")})`) : null;
    const loyal = customers && [ratio("Orders per customer", orders, customers), ratio("Sales per customer", sales, customers)];
    cards.push(kpi(sales));
    if (profit && margin) cards.push(kpi(profit), card(margin));
    cards.push(card(average), card(customers ?? orders));
    const kinds = ["category", "product"].filter(has);
    add(charts, date, () => trend(sales));
    add(charts, kinds.length || date, () => story(sales, kinds.length ? group(kinds[0]) : time));
    add(charts, kinds.length, () => bars(kinds, sales));
    add(charts, has("place"), () => place(sales));
    add(charts, margin && first("category", "place"), () => bars([first("category", "place") ?? ""], margin as Field));
    add(charts, date, () => calendar(sales));
    add(charts, has("category") && date, () => grid(["category", "product"], sales));
    add(charts, has("product"), () => list("product", [sales, ...(has("quantity") ? [sum("Units", "quantity")] : []), ...(margin ? [margin] : [])]));
    add(charts, loyal, () => list("customer", [sales, orders]));
    add(charts, loyal && date, () => visual("line", { axis: time, values: [(loyal as Field[])[0]] }));
  }

  if (area === "finance") {
    const { amount, type } = roles;
    const answers = [String(type?.min ?? ""), String(type?.max ?? "")];
    const income = answers.find((a) => MONEY_IN.test(a) || /credit|cr[eé]dito|abono|^in$/i.test(a)) ?? answers.find((a) => !/expense|gasto|egreso|debit|cost|^out$/i.test(a)) ?? answers[1];
    const expense = answers.find((a) => a !== income) ?? "";
    const only = (positive: boolean) => (type ? `CALCULATE(SUM(${ref("amount")}), ${ref("type")} = ${literal(type, positive ? income : expense)})` : `CALCULATE(SUM(${ref("amount")}), ${ref("amount")} ${positive ? ">" : "<"} 0)`);
    const split = amount && !has("income") && !has("expense") && (type || Number(amount.min) < 0);
    const earned = has("income") ? sum("Total income", "income") : split ? measure("Total income", only(true)) : null;
    const spent = has("expense") ? sum("Total expenses", "expense") : split ? measure("Total expenses", `ABS(${only(false)})`) : null;
    if (split && spent) {
      const field = group(type ? "type" : "amount")[0];
      rowsOf.set(spent.column, [type ? listFilter(field, [expense]) : { ...listFilter(field, []), mode: "rule", condition: "less", value: "0" }]);
    }
    const result = earned && spent ? measure("Result", `${of(earned)} - ${of(spent)}`) : null;
    const main = (result ?? earned ?? spent) as Field;
    const budget = has("budget") ? sum("Total budget", "budget") : null;
    const used = budget && ratio("Budget used", spent ?? main, budget, "percent");
    cards.push(kpi(main, main === spent));
    if (result && earned && spent) cards.push(kpi(earned), kpi(spent, true));
    // The user sees a warning when the expenses are larger than the budget.
    if (used) cards.push(card(used, spent ? { alert: { when: "above", value: 1 } } : {}));
    if (result && earned) cards.push(card(ratio("Profit margin", result, earned, "percent")));
    const flow = result && earned && spent;
    add(charts, date, () => (flow ? visual("combo", { axis: time, values: [earned, spent], line: [result] }) : trend(main)));
    const kinds = ["unit", "category"].filter(has);
    add(charts, kinds.length || date, () => story(spent ?? main, kinds.length ? group(kinds[kinds.length - 1]) : time));
    add(charts, kinds.length, () => bars(kinds, spent ?? main));
    add(charts, date, () => calendar(main));
    add(charts, budget && kinds.length, () => visual("column", { axis: kinds.flatMap(group), values: [spent ?? main, budget as Field] }));
    add(charts, kinds.length, () => list(kinds[kinds.length - 1], [...(earned ? [earned] : []), ...(spent ? [spent] : []), ...(result ? [result] : []), ...(budget && used ? [budget, used] : [])]));
    add(charts, kinds.length && date, () => grid(kinds, spent ?? main));
    add(charts, result && date, () => visual("line", { axis: time, values: [{ ...(result as Field), calc: "running" }] }, {}, "Result, added over time"));
  }

  if (area === "marketing") {
    const names = { cost: "Total cost", impressions: "Total impressions", clicks: "Total clicks", conversions: "Total conversions", revenue: "Total revenue" };
    const total = Object.fromEntries(Object.entries(names).flatMap(([key, name]) => (has(key) ? [[key, sum(name, key)]] : []))) as Partial<Record<keyof typeof names, Field>>;
    const { cost, impressions, clicks, conversions, revenue } = total;
    const main = (conversions ?? clicks ?? impressions ?? cost) as Field;
    const ctr = clicks && impressions && ratio("Click rate", clicks, impressions, "percent");
    const rate = conversions && clicks && ratio("Conversion rate", conversions, clicks, "percent");
    const cpc = cost && clicks && ratio("Cost per click", cost, clicks);
    const cpa = cost && conversions && ratio("Cost per conversion", cost, conversions);
    const roas = revenue && cost && ratio("Return on ad spend", revenue, cost);
    cards.push(kpi(main));
    if (cost && cost !== main) cards.push(card(cost));
    for (const value of [cpa ?? cpc, roas, rate ?? ctr]) if (value) cards.push(card(value));
    const stages = [impressions, clicks, conversions].filter((f) => f !== undefined);
    const kinds = ["channel", "campaign"].filter(has);
    const ratios = [ctr, cpc, rate, cpa, roas].filter((f) => f !== undefined);
    add(charts, date, () => trend(main));
    add(charts, stages.length > 1, () => visual("funnel", { values: stages }, {}, "From the ad to the result"));
    add(charts, kinds.length, () => bars(kinds, main));
    add(charts, kinds.length && (cpa ?? cpc), () => bars([kinds[0]], (cpa ?? cpc) as Field));
    add(charts, kinds.length || date, () => story(main, kinds.length ? group(kinds[0]) : time));
    add(charts, kinds.length, () => list(kinds[kinds.length - 1], [...(cost ? [cost] : []), main, ...ratios.slice(0, 4)].filter((f, i, all) => all.indexOf(f) === i)));
    add(charts, has("audience"), () => bars(["audience"], rate ?? main));
    add(charts, cost && cost !== main && kinds.length, () => visual("scatter", { x: [cost as Field], y: [main], details: group(kinds[kinds.length - 1]) }, { trendline: true }));
    add(charts, date, () => calendar(main));
  }

  if (area === "operations") {
    const rows = measure("Orders", "COUNTROWS()");
    const units = has("quantity") ? sum("Total units", "quantity") : null;
    const main = units ?? rows;
    const defects = has("defects") ? sum("Total defects", "defects") : null;
    const quality = defects && units && ratio("Defect rate", defects, units, "percent");
    const [due, done] = [has("due") && has("done"), has("done") && has("date")];
    const late = due ? measure("Late orders", `CALCULATE(COUNTROWS(), ${ref("done")} > ${ref("due")})`) : null;
    const onTime = due ? measure("On time", `DIVIDE(CALCULATE(COUNTROWS(), ${ref("done")} <= ${ref("due")}), CALCULATE(COUNTROWS(), AND(NOT(ISBLANK(${ref("done")})), NOT(ISBLANK(${ref("due")})))))`, "percent") : null;
    const wait = done ? measure("Days to finish", `AVERAGE(DATEDIFF(${ref("date")}, ${ref("done")}, DAY))`) : null;
    const work = has("time") ? measure("Average time", `AVERAGE(${ref("time")})`) : null;
    cards.push(kpi(main));
    if (onTime && late) cards.push(card(onTime), card(late));
    for (const value of [quality, wait ?? work]) if (value) cards.push(card(value));
    // The first problem that the data can show.
    const problem = quality ?? onTime ?? wait ?? work;
    const kinds = ["line", "place", "status"].filter(has);
    add(charts, date, () => trend(main));
    add(charts, kinds.length || date, () => story(problem ?? main, kinds.length ? group(kinds[0]) : time));
    add(charts, kinds.length, () => bars(kinds.slice(0, 1), main));
    add(charts, problem && kinds.length, () => bars(kinds.slice(0, 1), problem as Field));
    add(charts, has("status"), () => visual("donut", { axis: group("status"), values: [rows] }));
    add(charts, problem && date, () => visual("line", { axis: time, values: [problem as Field] }));
    add(charts, has("place"), () => place(main));
    add(charts, has("time"), () => visual("histogram", { field: group("time") }));
    add(charts, kinds.length, () => list(kinds[0], [main, ...[quality, onTime, late, wait, work].filter((f) => f !== null)]));
    add(charts, date, () => calendar(main));
  }

  if (area === "people") {
    const people = measure("Employees", has("person") ? `DISTINCTCOUNT(${ref("person")})` : "COUNTROWS()");
    const { left } = roles;
    const gone = left ? `${ref("left")} = ${literal(left, leftAnswer(left))}` : has("exit") ? `NOT(ISBLANK(${ref("exit")}))` : null;
    const exits = gone ? measure("People who left", `CALCULATE(COUNTROWS(), ${gone})`) : null;
    const attrition = exits && measure("Attrition rate", `DIVIDE(${of(exits)}, COUNTROWS())`, "percent");
    const salary = has("salary") ? measure("Average salary", `AVERAGE(${ref("salary")})`) : null;
    const score = has("score") ? measure(`Average ${roles.score?.name ?? ""}`, `AVERAGE(${ref("score")})`) : null;
    const age = has("age") ? measure("Average age", `AVERAGE(${ref("age")})`) : null;
    for (const value of [people, attrition, salary, score ?? age]) if (value) cards.push(card(value));
    const kinds = ["unit", "job"].filter(has);
    const main = attrition ?? salary ?? people;
    add(charts, kinds.length, () => bars(kinds, people));
    add(charts, kinds.length || has("gender"), () => story(main, group(kinds[0] ?? "gender")));
    add(charts, attrition && kinds.length, () => bars(kinds, attrition as Field));
    add(charts, has("gender"), () => visual("donut", { axis: group("gender"), values: [people] }));
    add(charts, has("salary") && kinds.length, () => visual("boxplot", { axis: group(kinds[0]), field: group("salary") }));
    add(charts, has("age"), () => visual("histogram", { field: group("age") }));
    add(charts, date, () => visual("column", { axis: [...part("date", "year"), ...part("date", "month")], values: [people] }, {}, "People by date of hire"));
    add(charts, kinds.length, () => list(kinds[kinds.length - 1], [people, ...[attrition, salary, score].filter((f) => f !== null)]));
    add(charts, has("score") && attrition, () => visual("boxplot", { axis: group("left"), field: group("score") }));
  }

  const slicers = ["place", "category", "channel", "line", "unit", "audience", "gender"].filter((key) => (roles[key]?.distinct ?? 999) <= 200).slice(0, 2);
  return { pages: layout(`${AREAS[area]} of ${table.name}`, AREAS[area], date ? group("date") : [], slicers.flatMap(group), cards, charts), measures: usedMeasures(measures, [...cards, ...charts]) };
}

/** The measures that the visuals show, and the measures in their formulas. */
function usedMeasures(measures: ModelMeasure[], makes: Make[]): ModelMeasure[] {
  const names = new Set(makes.flatMap((make) => Object.values(make([0, 0, 0, 0]).wells).flatMap((l) => l ?? [])).flatMap((f) => (f.measure ? [f.column] : [])));
  // A formula only names the measures before it, so one pass from the end is sufficient.
  for (const m of [...measures].reverse()) {
    if (names.has(m.name)) for (const other of measures) if (m.formula.includes(columnRef(other.name))) names.add(other.name);
  }
  return measures.filter((m) => names.has(m.name));
}

/** A value of a column in a formula. */
function literal(column: ColumnFacts, value: string): string {
  if (column.type === "Boolean") return value === "true" ? "TRUE()" : "FALSE()";
  return isNumberType(column.type) ? value : `"${value.replace(/"/g, '""')}"`;
}

/** The answer that means that a person left. `Active = No` and `Attrition = Yes` say the same. */
function leftAnswer(column: ColumnFacts): string {
  const answers = [String(column.min), String(column.max)];
  const yes = /^(yes|s[ií]|true|1|y|left|terminated|inactive|former|retirad[oa]|inactiv[oa]|baja)$/i;
  const no = /^(no|false|0|n|stayed|active|current|activ[oa]|alta)$/i;
  const reversed = /activ/i.test(column.name) && !/inactiv/i.test(column.name) && answers.some((a) => /^(yes|s[ií]|true|1|y)$/i.test(a));
  return answers.find((a) => (reversed ? no : yes).test(a)) ?? answers.find((a) => !no.test(a)) ?? answers[1];
}

/** Splits a row of the page into equal boxes. */
function row(count: number, y: number, h: number, shares = Array<number>(count).fill(1)): Box[] {
  const all = shares.reduce((a, b) => a + b, 0);
  const free = 1240 - 20 * (count - 1);
  let x = 20;
  return shares.map((share) => {
    const w = Math.floor((free * share) / all);
    const box: Box = [x, y, w, h];
    x += w + 20;
    return box;
  });
}

function layout(title: string, name: string, date: Field[], groups: Field[], cards: Make[], charts: Make[]): Page[] {
  const page = (pageName: string, visuals: Visual[]): Page => ({ id: newId(), name: pageName, width: 1280, height: 720, filters: [], visuals });
  const place = (boxes: Box[], makes: Make[]) => makes.slice(0, boxes.length).map((make, i) => make(boxes[i]));
  const top: Visual[] = [];
  let right = 1260;
  for (const field of [...groups].reverse()) {
    top.unshift({ ...newVisual("slicer", right - 140, 10), w: 140, h: 70, wells: { field: [field] }, options: { slicer: "dropdown" } });
    right -= 150;
  }
  if (date.length > 0) {
    top.unshift({ ...newVisual("slicer", right - 290, 10), w: 290, h: 70, wells: { field: date } });
    right -= 300;
  }
  top.unshift({ ...newVisual("text", 20, 10), w: right - 40, h: 60, text: title, options: { fontSize: 24, background: false } });

  const shown = cards.slice(0, 4);
  const [main, rest, more] = [charts.slice(0, 2), charts.slice(2, 5), charts.slice(5, 10)];
  const pages = [
    page(name, [
      ...top,
      ...place(row(shown.length, 90, 130), shown),
      ...place(row(main.length, 240, rest.length > 0 ? 220 : 460, main.length === 2 ? [2, 1] : [1]), main),
      ...place(row(rest.length, 480, 220), rest),
    ]),
  ];
  if (more.length > 0) {
    const up = more.length > 3 ? 2 : more.length;
    const down = more.length - up;
    pages.push(page(`${name} details`, [...place(row(up, 20, down > 0 ? 330 : 680), more), ...place(row(down, 370, 330), more.slice(up))]));
  }
  return pages;
}
