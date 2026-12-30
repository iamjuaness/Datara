import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { cn, Popover } from "../../components/ui";
import { useTheme } from "../../lib/theme";
import { ValuePicker } from "../data/ValuePicker";
import type { Format } from "../model/doc";
import { useWorkspace } from "../workspace/context";
import { alertText, isActive } from "./alerts";
import { histogramOption, intervals, makeChart, roundUp } from "./chartOption";
import { before, periodAt, periodBefore, shiftOf, showsYear, usePrior } from "./compare";
import { newId, type Field, type Filter, type Level, type Visual } from "./doc";
import { EChart } from "./EChart";
import { useAnswer, type AnswerState } from "./engine";
import { fieldFormat, fieldLabel, fieldType, isGroup, openLevels, questionOf, VISUAL_NAMES } from "./fields";
import { formatCell, formatGroup, formatNumber } from "./format";
import { Levels } from "./Levels";
import { MapVisual } from "./MapVisual";
import { narrative } from "./narrative";
import { COLORS } from "./palette";
import { isDateType, isNumberType, type Cell } from "./query";
import { isOrdered, shape } from "./shape";

export type BodyProps = {
  visual: Visual;
  /** All filters that change this visual. */
  filters: Filter[];
  /** The groups of the selected mark of this visual. */
  selected?: Cell[] | null;
  onPick?: (groups: Cell[]) => void;
  onChange?: (update: (visual: Visual) => Visual, key?: string) => void;
  /** Opens and closes the levels of a hierarchy. A printed report does not have it, so it shows no buttons. */
  onDrill?: (levels: Level[]) => void;
  /** `true` shows the numbers of a chart as a table. */
  asTable?: boolean;
};

/** The content of a visual. A fault in one visual keeps the page and the panes, so the user can correct it. */
export function VisualBody(props: BodyProps) {
  const { visual, filters, asTable } = props;
  return (
    <ErrorBoundary retry={JSON.stringify([visual.kind, visual.wells, visual.options, visual.drill, filters, asTable])}>
      <Content {...props} />
    </ErrorBoundary>
  );
}

function Content(props: BodyProps) {
  switch (props.visual.kind) {
    case "text":
      return <TextBox {...props} />;
    case "slicer":
      return <Slicer {...props} />;
    case "card":
      return <Cards {...props} />;
    case "kpi":
      return <Kpi {...props} />;
    case "gauge":
      return <Gauge {...props} />;
    case "table":
      return <TableVisual {...props} />;
    case "matrix":
      return <Matrix {...props} />;
    case "histogram":
      return <Histogram {...props} />;
    case "insights":
      return <Insights {...props} />;
    default: {
      const chart = props.asTable ? <TableVisual {...props} /> : props.visual.kind === "map" ? <MapVisual {...props} /> : <ChartVisual {...props} />;
      if ((props.visual.wells.axis?.length ?? 0) < 2) return chart;
      return (
        <div className="flex h-full min-h-0 flex-col">
          <Levels visual={props.visual} filters={props.filters} onDrill={props.onDrill} />
          <div className="min-h-0 flex-1">{chart}</div>
        </div>
      );
    }
  }
}

/** Shows an error, a hint or the visual. The last visual stays while new data load. */
export function Frame({ state, empty, children }: { state: AnswerState; empty: string; children: (() => ReactNode) | null }) {
  if (state.error) {
    return (
      <p role="alert" className="p-2 text-xs text-danger-text">
        {state.error}
      </p>
    );
  }
  if (!children) return <p className="flex h-full items-center justify-center p-3 text-center text-xs text-text-muted">{empty}</p>;
  if (!state.answer) return <p data-busy className="p-2 text-xs text-text-muted">Loading…</p>;
  return <div data-busy={state.loading || undefined} className={cn("flex h-full min-h-0 flex-col transition-opacity", state.loading && "opacity-60")}>{children()}</div>;
}

export const hint = (visual: Visual) => `${VISUAL_NAMES[visual.kind]}: drag fields from the Data pane to this visual.`;

/** The answer of a visual, with the values of the year before if the visual compares them. */
function useCompared(visual: Visual, filters: Filter[]) {
  const question = questionOf(visual, filters);
  const answer = useAnswer(question);
  const { prior, loading, error } = usePrior(question, shiftOf(visual, question));
  return { question, prior, state: { ...answer, loading: answer.loading || loading, error: answer.error ?? error } };
}

function ChartVisual({ visual, filters, selected = null, onPick, onDrill }: BodyProps) {
  const { model } = useWorkspace();
  const theme = useTheme();
  const { question, prior, state } = useCompared(visual, filters);
  const { answer } = state;
  const levels = openLevels(visual);
  const key = JSON.stringify([visual, selected, question?.groups, question?.values]);
  const chart = useMemo(() => {
    if (!answer || !question) return null;
    const { groups, values } = question;
    const formats = values.map((f) => fieldFormat(f, model.doc, visual.options));
    const number = (cell: Cell | undefined) => (typeof cell === "number" ? cell : null);
    const yearBefore = prior && showsYear(visual, question) ? (period: Cell) => number(before(prior, [period])?.[0]) : undefined;
    return makeChart({ visual, rows: shape(answer, visual, groups, values, prior), groups, values, formats, theme, selected, yearBefore });
    // `key` has the content of the visual, the question and the selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answer, prior, key, model.doc.measures, theme]);
  const notes = [chart?.note, prior?.until && `The last period is not complete, so the year before ends on ${prior.until} too.`, answer?.truncated && "Shows the first 5,000 groups."].filter(Boolean);
  return (
    <Frame state={state} empty={hint(visual)}>
      {question &&
        (() =>
          answer?.rows.length === 0 ? (
            <p className="m-auto text-xs text-text-muted">There are no rows for these filters.</p>
          ) : (
            chart && (
              <>
                <div className="min-h-0 flex-1">
                  <EChart
                    option={chart.option}
                    label={question.values.map(fieldLabel).join(", ") || VISUAL_NAMES[visual.kind]}
                    onPick={(series, data) => {
                      const groups = chart.pick(series, data);
                      if (groups) onPick?.(groups);
                    }}
                    onOpen={(series, data) => {
                      const groups = chart.pick(series, data);
                      const field = question.groups[0];
                      if (groups && levels.length + 1 < (visual.wells.axis?.length ?? 0)) onDrill?.([...levels, { field, value: groups[0] }]);
                    }}
                  />
                </div>
                {notes.length > 0 && <p className="text-[10px] text-text-muted">{notes.join(" ")}</p>}
              </>
            )
          ))}
    </Frame>
  );
}

function Histogram({ visual, filters, asTable }: BodyProps) {
  const theme = useTheme();
  const field = visual.wells.field?.[0];
  const range = useAnswer(field ? { groups: [], values: [{ ...field, fn: "min" }, { ...field, fn: "max" }], filters } : null);
  const [min, max] = (range.answer?.rows[0] ?? []).map((v) => (typeof v === "number" ? v : null));
  const wanted = Math.min(100, Math.max(1, visual.options.bins ?? 20));
  const { start, width, count: bins } = min == null || max == null ? { start: 0, width: 0, count: 1 } : intervals(min, max, wanted);
  const counts = useAnswer(
    field && width > 0
      ? { groups: [{ ...field, bin: { start, width } }], values: [{ dataset: field.dataset, column: "", fn: "count" }], filters }
      : null,
  );
  const list = useMemo(() => {
    const result = Array<number>(bins).fill(0);
    for (const [bin, count] of counts.answer?.rows ?? []) {
      if (typeof bin === "number") result[Math.min(result.length - 1, Math.max(0, bin))] += Number(count);
    }
    return result;
  }, [counts.answer, bins]);
  const key = JSON.stringify(visual);
  const option = useMemo(
    () => histogramOption(visual, list, start, width, theme),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, list, start, width, theme],
  );
  const failed = field && range.answer && min == null ? "A histogram needs a column of numbers with values." : null;
  return (
    <Frame state={{ ...counts, error: range.error ?? failed ?? counts.error }} empty={hint(visual)}>
      {field !== undefined ?
        (() =>
          asTable ? (
            <SimpleTable
              head={["Interval", "Rows"]}
              rows={list.map((count, i) => [`${formatNumber(start + i * width)} – ${formatNumber(start + (i + 1) * width)}`, count.toLocaleString("en")])}
            />
          ) : (
            <EChart option={option} label={`Distribution of ${field.column}`} />
          )) : null}
    </Frame>
  );
}

function Cards({ visual, filters }: BodyProps) {
  const { model } = useWorkspace();
  const question = questionOf(visual, filters);
  const state = useAnswer(question);
  const values = question?.values ?? [];
  return (
    <Frame state={state} empty={hint(visual)}>
      {question &&
        (() => (
          <div className="flex min-h-0 flex-1 items-center justify-around gap-4 overflow-hidden px-1">
            {values.map((field, i) => {
              const value = state.answer?.rows[0]?.[i];
              const text = typeof value === "number" ? formatNumber(value, fieldFormat(field, model.doc, visual.options)) : formatCell(value ?? null) || "(Blank)";
              // The largest text that fits in the space of the value.
              const fit = (visual.w - 24 - 16 * values.length) / values.length / (text.length * 0.58);
              return (
                <div key={i} className="min-w-0 flex-1 text-center">
                  <p className="truncate font-semibold" style={{ fontSize: visual.options.fontSize ?? Math.max(12, Math.min(values.length > 1 ? 26 : 34, fit)), lineHeight: 1.15 }}>
                    {text}
                  </p>
                  {i === 0 && <AlertText visual={visual} value={value} format={fieldFormat(field, model.doc, visual.options)} />}
                  {(values.length > 1 || visual.title === null) && <p className="truncate text-xs text-text-muted">{fieldLabel(field)}</p>}
                </div>
              );
            })}
          </div>
        ))}
    </Frame>
  );
}

/** The warning of a value that is on the wrong side of its limit. */
function AlertText({ visual, value, format }: { visual: Visual; value: Cell | undefined; format: Format }) {
  if (!isActive(visual, value)) return null;
  return (
    <p className="flex min-w-0 items-center justify-center gap-1 text-xs font-semibold text-danger-text">
      <TriangleAlert size={13} aria-hidden className="shrink-0" />
      <span className="truncate">{alertText(visual, format)}</span>
    </p>
  );
}

/** Compares a value with its goal. */
function goalState(value: number, goal: number, lowerIsBetter: boolean) {
  const reached = lowerIsBetter ? value <= goal : value >= goal;
  return { reached, share: goal === 0 ? null : value / goal, missing: Math.abs(goal - value) };
}

function GoalText({ value, goal, visual, format }: { value: number; goal: number; visual: Visual; format: Format }) {
  const { reached, share, missing } = goalState(value, goal, visual.options.lowerIsBetter ?? false);
  const Icon = reached ? CircleCheck : CircleAlert;
  const side = visual.options.lowerIsBetter ? "over" : "left";
  return (
    <p className="flex items-center gap-1.5 text-xs">
      <Icon size={14} aria-hidden className={cn("shrink-0", reached ? "text-success" : "text-danger")} />
      <span className="truncate">
        <span className="font-semibold">{reached ? "Goal reached" : `${formatNumber(missing, format)} ${side}`}</span>
        <span className="text-text-muted">
          {" · "}
          {share !== null && `${formatNumber(share, { ...format, style: "percent", decimals: 0 })} of `}
          {visual.options.goalLabel || "goal"} {formatNumber(goal, format)}
        </span>
      </span>
    </p>
  );
}

/** The goal of a visual: the field of the goal well, or the number of the format pane. */
function useGoal(visual: Visual, row: Cell[] | undefined): number | null {
  const cell = visual.wells.goal?.length ? row?.[1] : visual.options.goal;
  return typeof cell === "number" ? cell : null;
}

function Kpi({ visual, filters }: BodyProps) {
  const { model } = useWorkspace();
  const theme = useTheme();
  const question = questionOf(visual, filters);
  const state = useAnswer(question);
  const trendField = visual.wells.trend?.[0];
  const main = visual.wells.values?.[0];
  const past = trendField && main ? { groups: [trendField], values: [main], filters } : null;
  const history = useAnswer(past);
  const { prior } = usePrior(past, shiftOf(visual, past));
  const value = state.answer?.rows[0]?.[0];
  const goal = useGoal(visual, state.answer?.rows[0]);
  const periods = trendField && history.answer && main ? shape(history.answer, { ...visual, filters: [], options: {} }, [trendField], [{ ...main, calc: undefined }]).filter((r) => typeof r[1] === "number") : [];
  const points = periods.map((r) => Number(r[1]));
  return (
    <Frame state={state} empty="KPI: drag a value, a goal and a date to this visual. You can also type the goal in the Format tab.">
      {question &&
        (() => {
          const format = main ? fieldFormat(main, model.doc, visual.options) : undefined;
          if (typeof value !== "number" || !format) return <p className="m-auto text-xs text-text-muted">There is no value for these filters.</p>;
          const share = goal ? Math.min(1, Math.max(0, value / goal)) : null;
          const good = goal !== null && goalState(value, goal, visual.options.lowerIsBetter ?? false).reached;
          const last = periods.at(-1);
          // A date without a part has no period before, so the row before takes its place.
          const dated = past !== null && periodAt(past.groups) >= 0;
          const then = dated ? before(prior, last?.slice(0, 1) ?? [])?.[0] : periods.at(-2)?.[1];
          const change = last && typeof then === "number" && then !== 0 ? (Number(last[1]) - then) / Math.abs(then) : null;
          const name = (cell: Cell) => formatGroup(cell, trendField?.part);
          const against = prior && last ? name(periodBefore(prior, last[0])) : "";
          const detail = last && typeof then === "number" && against ? `${name(last[0])}: ${formatNumber(Number(last[1]), format)}. ${against}: ${formatNumber(then, format)}${prior?.until ? `, only until ${prior.until}, because the last period is not complete` : ""}.` : "Change of the last period";
          return (
            <div className="flex min-h-0 flex-1 flex-col justify-center gap-1.5 px-1">
              <div className="flex flex-wrap items-end gap-x-3">
                <p className="shrink-0 font-semibold" style={{ fontSize: visual.options.fontSize ?? 32, lineHeight: 1.1 }}>
                  {formatNumber(value, format)}
                </p>
                {change !== null && (
                  <p className="flex min-w-0 items-center gap-0.5 overflow-hidden pb-1 text-xs whitespace-nowrap text-text-muted" title={detail}>
                    {change >= 0 ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />}
                    {formatNumber(Math.abs(change), { ...format, style: "percent", decimals: null })} {against ? `vs ${against}${prior?.until ? " (same days)" : ""}` : "last period"}
                  </p>
                )}
              </div>
              <div className="self-start">
                <AlertText visual={visual} value={value} format={format} />
              </div>
              {goal === null ? (
                !visual.options.compare && !visual.options.alert && <p className="text-xs text-text-muted">Add a goal in the Goal well or in the Format tab.</p>
              ) : (
                <>
                  <GoalText value={value} goal={goal} visual={visual} format={format} />
                  {share !== null && !visual.options.lowerIsBetter && (
                    <div aria-hidden className="h-2 overflow-hidden rounded-full bg-surface-raised">
                      <div className={cn("h-full rounded-full", good ? "bg-success" : "bg-accent")} style={{ width: `${share * 100}%` }} />
                    </div>
                  )}
                </>
              )}
              {points.length > 1 && <Sparkline points={points} color={COLORS[theme].series[0]} label={`${fieldLabel(main as Field)} over time`} />}
            </div>
          );
        })}
    </Frame>
  );
}

function Sparkline({ points, color, label }: { points: number[]; color: string; label: string }) {
  const [min, max] = [Math.min(...points), Math.max(...points)];
  const [width, height] = [200, 36];
  const place = (v: number, i: number) => [(i / (points.length - 1)) * (width - 8) + 4, height - 4 - ((v - min) / (max - min || 1)) * (height - 8)];
  const [x, y] = place(points[points.length - 1], points.length - 1);
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="max-h-12 min-h-0 w-full flex-1">
      <polyline points={points.map((v, i) => place(v, i).join(",")).join(" ")} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      {/* The view box stretches, so a circle would become an ellipse. */}
      <path d={`M ${x} ${y} h 0.01`} stroke={color} strokeWidth={6} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Gauge({ visual, filters }: BodyProps) {
  const { model } = useWorkspace();
  const theme = useTheme();
  const question = questionOf(visual, filters);
  const state = useAnswer(question);
  const value = state.answer?.rows[0]?.[0];
  const goal = useGoal(visual, state.answer?.rows[0]);
  const main = visual.wells.values?.[0];
  return (
    <Frame state={state} empty={hint(visual)}>
      {question &&
        (() => {
          if (typeof value !== "number" || !main) return <p className="m-auto text-xs text-text-muted">There is no value for these filters.</p>;
          const format = fieldFormat(main, model.doc, visual.options);
          const max = visual.options.max ?? roundUp(Math.max(value * 1.2, (goal ?? 0) * 1.2, format.style === "percent" ? 1 : 0)) ?? 1;
          const angle = (v: number) => Math.PI * (1 - Math.min(1, Math.max(0, v / (max || 1))));
          const point = (v: number, r: number) => `${100 + r * Math.cos(angle(v))} ${96 - r * Math.sin(angle(v))}`;
          const arc = (to: number) => `M ${point(0, 78)} A 78 78 0 0 1 ${point(to, 78)}`;
          const c = COLORS[theme];
          return (
            <div className="flex min-h-0 flex-1 flex-col items-center">
              <svg role="img" aria-label={`${fieldLabel(main)}: ${formatNumber(value, format)}`} viewBox="0 0 200 116" className="min-h-0 w-full flex-1">
                <path d={arc(max)} fill="none" stroke={`${c.series[0]}2e`} strokeWidth={18} />
                {value > 0 && <path d={arc(value)} fill="none" stroke={visual.options.color ?? c.series[0]} strokeWidth={18} />}
                {goal !== null && goal <= max && <path d={`M ${point(goal, 64)} L ${point(goal, 92)}`} stroke={c.text} strokeWidth={2.5} />}
                <text x={100} y={92} textAnchor="middle" fontSize={24} fontWeight={600} fill={c.text}>
                  {formatNumber(value, { ...format, short: true })}
                </text>
                <text x={22} y={112} textAnchor="middle" fontSize={10} fill={c.muted}>
                  0
                </text>
                <text x={178} y={112} textAnchor="middle" fontSize={10} fill={c.muted}>
                  {formatNumber(max, { ...format, short: true })}
                </text>
              </svg>
              <AlertText visual={visual} value={value} format={format} />
              {goal !== null && <GoalText value={value} goal={goal} visual={visual} format={format} />}
            </div>
          );
        })}
    </Frame>
  );
}

/** The rows that a table shows at once. */
const TABLE_ROWS = 500;

function TableVisual({ visual, filters, onPick, selected }: BodyProps) {
  const { model } = useWorkspace();
  const theme = useTheme();
  const { question, prior, state } = useCompared(visual, filters);
  const total = useAnswer(question && question.values.length > 0 && question.groups.length > 0 && visual.kind === "table" ? { ...question, groups: [] } : null);
  return (
    <Frame state={state} empty={hint(visual)}>
      {question &&
        (() => {
          const { groups, values } = question;
          if (!state.answer) return null;
          const rows = shape(state.answer, visual, groups, values, prior);
          const fields = [...groups, ...values];
          // The columns follow the order of the well, not the order of the question.
          const wanted = visual.kind === "table" ? (visual.wells.values ?? []) : fields;
          let [g, v] = [0, groups.length];
          const order = visual.kind === "table" ? wanted.map((f) => (isGroup(f) ? g++ : v++)) : fields.map((_, i) => i);
          const format = (i: number) => (i >= groups.length ? fieldFormat(fields[i], model.doc, visual.options) : undefined);
          const numeric = (i: number) => i >= groups.length || isNumberType(state.answer?.types[i] ?? "");
          const largest = order.map((i) => (visual.options.bars && i >= groups.length ? Math.max(0, ...rows.map((r) => Math.abs(Number(r[i]) || 0))) : 0));
          const totals = total.answer?.rows[0];
          return (
            <div className="min-h-0 flex-1 overflow-auto">
              <table className="w-full border-separate border-spacing-0 text-left" style={{ fontSize: visual.options.fontSize ?? 12 }}>
                <thead className="sticky top-0 *:*:bg-surface">
                  <tr>
                    {order.map((i, column) => (
                      <th key={column} scope="col" className={cn("border-b-2 border-border px-2 py-1 align-bottom font-semibold", numeric(i) && "text-right")}>
                        {fieldLabel(fields[i])}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, TABLE_ROWS).map((row, r) => {
                    const active = selected != null && groups.length > 0 && selected.every((cell, i) => cell === undefined || cell === row[i]);
                    return (
                      <tr
                        key={r}
                        className={cn("hover:bg-surface-raised", active && "bg-accent-soft", onPick && groups.length > 0 && "cursor-pointer")}
                        onClick={() => groups.length > 0 && onPick?.(row.slice(0, groups.length))}
                      >
                        {order.map((i, column) => {
                          const cell = row[i];
                          const width = largest[column] > 0 && typeof cell === "number" ? (Math.abs(cell) / largest[column]) * 100 : 0;
                          return (
                            <td
                              key={column}
                              className={cn("border-b border-border px-2 py-1", numeric(i) && "text-right tabular-nums")}
                              style={width > 0 ? { background: `linear-gradient(to right, ${COLORS[theme].series[0]}33 ${width}%, transparent ${width}%)` } : undefined}
                            >
                              {formatCell(cell, format(i), fields[i].part) || (i < groups.length && "(Blank)")}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
                {totals && visual.options.totals !== false && (
                  <tfoot className="sticky -bottom-0.5 *:*:bg-surface">
                    <tr>
                      {order.map((i, column) => (
                        <td key={column} className={cn("border-t-2 border-border px-2 py-1 font-semibold", numeric(i) && "text-right tabular-nums")}>
                          {i >= groups.length && !fields[i].calc ? formatCell(totals[i - groups.length], format(i)) : column === 0 ? "Total" : ""}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                )}
              </table>
              {prior?.until && <p className="p-1 text-[10px] text-text-muted">The last period is not complete, so the year before ends on {prior.until} too.</p>}
              {rows.length > TABLE_ROWS && (
                <p className="p-1 text-[10px] text-text-muted">
                  Shows the first {TABLE_ROWS} of {rows.length.toLocaleString("en")} rows.
                </p>
              )}
            </div>
          );
        })}
    </Frame>
  );
}

type Line = { key: string; head: Cell[]; cells: Map<Cell | undefined, Cell[]>; total?: Cell[] };

function Matrix({ visual, filters, onPick, onDrill }: BodyProps) {
  const { model } = useWorkspace();
  const [closed, setClosed] = useState<string[]>([]);
  const question = questionOf(visual, filters);
  const rowFields = visual.wells.rows ?? [];
  const columnField = visual.wells.columns?.[0];
  const size = rowFields.length;
  const state = useAnswer(question);
  const withTotals = question !== null && visual.options.totals !== false;
  const nested = question !== null && visual.options.subtotals === true && size > 1;
  // A total is a new question, because a measure such as a ratio is not the sum of its parts.
  const rowTotals = useAnswer(withTotals && columnField && size > 0 ? { ...question, groups: rowFields } : null);
  const columnTotals = useAnswer(withTotals && size > 0 && columnField ? { ...question, groups: [columnField] } : null);
  const grand = useAnswer(withTotals && size > 0 ? { ...question, groups: [] } : null);
  const levels = [useLevel(1), useLevel(2), useLevel(3)];
  /** The subtotals of the first `depth` rows, for each column and for all columns. */
  function useLevel(depth: number) {
    const groups = nested && depth < size ? rowFields.slice(0, depth) : null;
    const cells = useAnswer(groups && question ? { ...question, groups: columnField ? [...groups, columnField] : groups } : null);
    const totals = useAnswer(groups && question && withTotals && columnField ? { ...question, groups } : null);
    return { cells: cells.answer, totals: totals.answer };
  }
  return (
    <Frame state={state} empty={hint(visual)}>
      {question &&
        (() => {
          if (!state.answer) return null;
          const { values, groups } = question;
          const rows = shape(state.answer, visual, groups, values);
          const columns = columnField ? [...new Set(rows.map((r) => r[size]))].sort((a, b) => (typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b)))) : [undefined];
          const shownColumns = columns.slice(0, 60);
          /** One line for each combination of the first `depth` groups. */
          const linesOf = (list: Cell[][], depth: number, totals: Cell[][] | undefined) => {
            const totalOf = new Map(totals?.map((r) => [JSON.stringify(r.slice(0, depth)), r.slice(depth)]));
            const table = new Map<string, Line>();
            for (const row of list) {
              const head = row.slice(0, depth);
              const key = JSON.stringify(head);
              const line = table.get(key) ?? { key, head, cells: new Map(), total: totalOf.get(key) };
              line.cells.set(columnField ? row[depth] : undefined, row.slice(columnField ? depth + 1 : depth));
              table.set(key, line);
            }
            return table;
          };
          const leaves = linesOf(rows, size, rowTotals.answer?.rows);
          const parents = nested ? levels.slice(0, size - 1).map(({ cells, totals }, i) => linesOf(cells?.rows ?? [], i + 1, totals?.rows)) : [];
          const lines: Line[] = [];
          const seen = new Set<string>();
          for (const leaf of leaves.values()) {
            let open = true;
            for (const [i, parent] of parents.entries()) {
              const head = leaf.head.slice(0, i + 1);
              const key = JSON.stringify(head);
              if (open && !seen.has(key)) lines.push(parent.get(key) ?? { key, head, cells: new Map() });
              seen.add(key);
              open &&= !closed.includes(key);
            }
            if (open) lines.push(leaf);
          }
          const groupKeys = [...(parents[0]?.keys() ?? [])];
          const columnTotal = new Map<Cell | undefined, Cell[]>(columnField ? columnTotals.answer?.rows.map((r) => [r[0], r.slice(1)]) : [[undefined, grand.answer?.rows[0] ?? []]]);
          const cells = (list: Cell[] | undefined, key: string, bold = false) =>
            values.map((field, i) => (
              <td key={`${key}-${i}`} className={cn("border-b border-border px-2 py-1 text-right tabular-nums", bold && "font-semibold")}>
                {formatCell(list?.[i] ?? null, fieldFormat(field, model.doc, visual.options))}
              </td>
            ));
          // One value needs no row with its name: the title has it.
          const single = columnField !== undefined && values.length === 1;
          const showRowTotals = withTotals && columnField !== undefined && size > 0;
          const rowHead = (f: Field, i: number) => (
            <th key={i} scope="col" className="border-b-2 border-border px-2 py-1 font-semibold whitespace-nowrap">
              {fieldLabel(f)}
              {i === 0 && nested && onDrill && (
                <button type="button" className="ml-2 font-normal text-accent-text underline" onClick={() => setClosed(closed.length > 0 ? [] : groupKeys)}>
                  {closed.length > 0 ? "Open all" : "Close all"}
                </button>
              )}
            </th>
          );
          return (
            <div className="min-h-0 flex-1 overflow-auto">
              <table className="border-separate border-spacing-0 text-left" style={{ fontSize: visual.options.fontSize ?? 12 }}>
                <thead className="sticky top-0 *:*:bg-surface">
                  {columnField && (
                    <tr>
                      {rowFields.map((f, i) => (single ? rowHead(f, i) : <td key={i} />))}
                      {shownColumns.map((c) => (
                        <th key={String(c)} scope="colgroup" colSpan={values.length} className={cn("border-border px-2 py-1 text-right font-semibold whitespace-nowrap", single ? "border-b-2" : "border-b")}>
                          {formatCell(c ?? null, undefined, columnField.part) || "(Blank)"}
                        </th>
                      ))}
                      {showRowTotals && (
                        <th scope="colgroup" colSpan={values.length} className={cn("border-border px-2 py-1 text-right font-semibold", single ? "border-b-2" : "border-b")}>
                          Total
                        </th>
                      )}
                    </tr>
                  )}
                  {!single && (
                    <tr>
                      {rowFields.map(rowHead)}
                      {[...shownColumns, ...(showRowTotals ? ["total"] : [])].map((_, n) =>
                        values.map((f, i) => (
                          <th key={`${n}-${i}`} scope="col" className="border-b-2 border-border px-2 py-1 text-right font-normal whitespace-nowrap text-text-muted">
                            {fieldLabel(f)}
                          </th>
                        )),
                      )}
                    </tr>
                  )}
                </thead>
                <tbody>
                  {lines.slice(0, TABLE_ROWS).map((line, r, all) => {
                    const depth = line.head.length;
                    const group = depth < size;
                    const isClosed = closed.includes(line.key);
                    return (
                      <tr key={line.key} className="hover:bg-surface-raised" onClick={() => size > 0 && onPick?.(line.head)}>
                        {rowFields.map((field, i) => {
                          const cell = line.head[i];
                          // Equal names in the first columns show once. With subtotals, each group has its own line.
                          const hidden = i >= depth || (i < depth - 1 && (nested || (r > 0 && all[r - 1].head.slice(0, i + 1).every((h, j) => h === line.head[j]))));
                          const text = hidden ? "" : formatCell(cell, undefined, field.part) || "(Blank)";
                          return (
                            <th key={i} scope="row" className={cn("border-b border-border px-2 py-1 whitespace-nowrap", group ? "font-semibold" : "font-normal")}>
                              {group && i === depth - 1 && onDrill ? (
                                <button
                                  type="button"
                                  aria-expanded={!isClosed}
                                  className="flex items-center gap-0.5"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setClosed(isClosed ? closed.filter((k) => k !== line.key) : [...closed, line.key]);
                                  }}
                                >
                                  {isClosed ? <ChevronRight size={12} aria-hidden /> : <ChevronDown size={12} aria-hidden />}
                                  {text}
                                </button>
                              ) : (
                                text
                              )}
                            </th>
                          );
                        })}
                        {shownColumns.map((c) => cells(line.cells.get(c), String(c), group))}
                        {showRowTotals && cells(line.total, "total", true)}
                      </tr>
                    );
                  })}
                </tbody>
                {withTotals && size > 0 && (
                  <tfoot className="sticky -bottom-0.5 *:*:bg-surface">
                    <tr>
                      <th scope="row" colSpan={size} className="border-t-2 border-border px-2 py-1 font-semibold">
                        Total
                      </th>
                      {shownColumns.map((c) => cells(columnTotal.get(c), `t${String(c)}`, true))}
                      {showRowTotals && cells(grand.answer?.rows[0], "grand", true)}
                    </tr>
                  </tfoot>
                )}
              </table>
              {lines.length > TABLE_ROWS && <p className="p-1 text-[10px] text-text-muted">Shows the first {TABLE_ROWS} of {lines.length.toLocaleString("en")} lines.</p>}
              {columns.length > shownColumns.length && <p className="p-1 text-[10px] text-text-muted">Shows the first 60 of {columns.length} columns.</p>}
            </div>
          );
        })}
    </Frame>
  );
}

function SimpleTable({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <div className="min-h-0 flex-1 overflow-auto text-xs">
      <table className="w-full">
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col" className="px-2 py-1 text-left">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-t border-border">
              {row.map((cell, j) => (
                <td key={j} className="px-2 py-1">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Insights({ visual, filters }: BodyProps) {
  const { model } = useWorkspace();
  const question = questionOf(visual, filters);
  const state = useAnswer(question);
  return (
    <Frame state={state} empty="Smart narrative: drag a value, and a group or a date, to this visual.">
      {question &&
        (() => {
          if (!state.answer) return null;
          const { groups, values } = question;
          const ordered = isOrdered(groups[0], state.answer.types[0]) && groups.length > 0;
          const rows = shape(state.answer, { ...visual, options: {} }, groups, values);
          return (
            <ul className="flex min-h-0 flex-1 list-disc flex-col gap-1 overflow-y-auto pl-5" style={{ fontSize: visual.options.fontSize ?? 13 }}>
              {narrative(rows, groups[0], values[0], fieldFormat(values[0], model.doc, visual.options), ordered).map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          );
        })}
    </Frame>
  );
}

const PLACEHOLDER = /\{([^{}]+)\}/g;

function TextBox({ visual, filters, onChange }: BodyProps) {
  const { model } = useWorkspace();
  const [editing, setEditing] = useState(false);
  const names = [...visual.text.matchAll(PLACEHOLDER)].map((m) => m[1].trim());
  const measures = model.doc.measures.filter((m) => names.some((n) => n.toLowerCase() === m.name.toLowerCase()));
  const values = measures.map((m): Field => ({ dataset: m.dataset, column: m.name, measure: true }));
  const { answer } = useAnswer(values.length > 0 ? { groups: [], values, filters } : null);
  const text = visual.text.replace(PLACEHOLDER, (whole, name: string) => {
    const at = measures.findIndex((m) => m.name.toLowerCase() === name.trim().toLowerCase());
    const value = at < 0 ? undefined : answer?.rows[0]?.[at];
    return typeof value === "number" ? formatNumber(value, measures[at].format) : at < 0 ? whole : "…";
  });
  const style = { fontSize: visual.options.fontSize ?? 20, textAlign: visual.options.align ?? "left", color: visual.options.color } as const;
  if (editing && onChange) {
    return (
      <textarea
        aria-label="Text"
        autoFocus
        value={visual.text}
        placeholder="Type a text. Write {Measure name} to show its value."
        onChange={(e) => onChange((v) => ({ ...v, text: e.target.value }), `text ${visual.id}`)}
        onBlur={() => setEditing(false)}
        onKeyDown={(e) => e.key === "Escape" && setEditing(false)}
        style={style}
        className="h-full w-full resize-none bg-transparent p-1 outline-none"
      />
    );
  }
  return (
    <div className={cn("h-full overflow-hidden p-1 whitespace-pre-wrap", style.fontSize >= 18 && "font-medium")} style={{ ...style, lineHeight: 1.25 }} onDoubleClick={() => setEditing(true)}>
      {text || (onChange && <span className="text-sm font-normal text-text-muted">Double-click to type a text.</span>)}
    </div>
  );
}

/** The different values of a field, for a slicer or a filter. */
export function useFieldValues(field: Field | undefined, filters: Filter[] = []) {
  const count: Field | undefined = field && { dataset: field.dataset, column: "", fn: "count" };
  const state = useAnswer(field && count ? { groups: [field], values: [count], filters, largestFirst: true } : null);
  const ordered = isOrdered(field, state.answer?.types[0]);
  const part = field?.part;
  const values = useMemo(() => {
    const rows = [...(state.answer?.rows ?? [])];
    rows.sort((a, b) => (ordered && typeof a[0] === "number" && typeof b[0] === "number" ? a[0] - b[0] : ordered ? String(a[0]).localeCompare(String(b[0])) : Number(b[1]) - Number(a[1])));
    return rows.map(([value, n]) => ({
      value: value === null ? null : String(value),
      label: value === null ? undefined : formatGroup(value, part),
      count: Number(n),
    }));
  }, [state.answer, ordered, part]);
  return { values, more: state.answer?.truncated ?? false, error: state.error, loading: state.loading };
}

function Slicer({ visual, filters, onChange }: BodyProps) {
  const { tables } = useWorkspace();
  const field = visual.wells.field?.[0];
  const type = field ? fieldType(field, tables) : "String";
  const ranged = !field?.part && (isDateType(type) || isNumberType(type));
  const mode = visual.options.slicer ?? (ranged ? "range" : "list");
  if (!field) return <p className="flex h-full items-center justify-center p-3 text-center text-xs text-text-muted">Slicer: drag a column to this visual. The slicer filters the page.</p>;
  const set = (change: Partial<Filter>) =>
    onChange?.(
      (v) => ({
        ...v,
        selection: { id: v.selection?.id ?? newId(), field, mode: "list", values: [], condition: "equals", value: "", value2: "", count: 10, ...v.selection, ...change },
      }),
      `slicer ${visual.id}`,
    );
  if (mode === "range" && ranged) return <RangeSlicer field={field} type={type} visual={visual} filters={filters} onChange={set} />;
  return <ListSlicer field={field} visual={visual} filters={filters} onChange={set} dropdown={mode === "dropdown"} />;
}

function ListSlicer({ field, visual, filters, onChange, dropdown }: { field: Field; visual: Visual; filters: Filter[]; onChange: (change: Partial<Filter>) => void; dropdown: boolean }) {
  const { values, more, error, loading } = useFieldValues(field, filters);
  const selected = visual.selection?.mode === "list" ? visual.selection.values : [];
  const shown = values.map((v) => ({ ...v, count: undefined }));
  const picker = (
    <ValuePicker values={shown} more={more} selected={selected} single={visual.options.single} onChange={(list) => onChange({ mode: "list", values: list })} className={dropdown ? "max-h-64" : "flex-1"} />
  );
  if (error) {
    return (
      <p role="alert" className="text-xs text-danger-text">
        {error}
      </p>
    );
  }
  if (!dropdown) return <div data-busy={loading || undefined} className="flex h-full min-h-0 flex-col [&>div]:min-h-0 [&>div]:flex-1">{picker}</div>;
  const text = selected.length === 0 ? "All" : selected.length === 1 ? (values.find((v) => v.value === selected[0])?.label ?? selected[0] ?? "(Blank)") : `${selected.length} selected`;
  return (
    <Popover
      label={fieldLabel(field)}
      className="w-60"
      trigger={
        <button type="button" className="h-8 w-full truncate rounded-md border border-border bg-surface px-2 text-left text-xs">
          {text}
        </button>
      }
    >
      {picker}
    </Popover>
  );
}

function RangeSlicer({ field, type, visual, filters, onChange }: { field: Field; type: string; visual: Visual; filters: Filter[]; onChange: (change: Partial<Filter>) => void }) {
  const date = isDateType(type);
  const { answer } = useAnswer({ groups: [], values: [{ ...field, fn: "min" }, { ...field, fn: "max" }], filters });
  const [min, max] = (answer?.rows[0] ?? []).map((v) => (v === null ? "" : date ? String(v).slice(0, 10) : String(v)));
  const { selection } = visual;
  const set = (from: string, to: string) =>
    onChange({
      mode: "rule",
      condition: "greater_or_equal",
      value: from,
      // A column with hours includes the last day until its end.
      condition2: "less_or_equal",
      value2: to && type.startsWith("Datetime") ? `${to} 23:59:59` : to,
    });
  const [from, to] = [selection?.value ?? "", (selection?.value2 ?? "").slice(0, date ? 10 : undefined)];
  const input = "h-8 min-w-0 flex-1 rounded-md border border-border bg-surface px-2 text-xs";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="From" type={date ? "date" : "number"} step="any" min={min} max={max} value={from || min || ""} onChange={(e) => set(e.target.value === min ? "" : e.target.value, to)} className={input} />
        <span aria-hidden className="text-text-muted">
          –
        </span>
        <input aria-label="To" type={date ? "date" : "number"} step="any" min={min} max={max} value={to || max || ""} onChange={(e) => set(from, e.target.value === max ? "" : e.target.value)} className={input} />
      </div>
      {(from || to) && (
        <button type="button" className="self-start text-xs text-accent-text underline" onClick={() => set("", "")}>
          Clear
        </button>
      )}
    </div>
  );
}
