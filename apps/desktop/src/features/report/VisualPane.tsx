import {
  ChartArea,
  ChartBar,
  ChartCandlestick,
  ChartColumn,
  ChartNoAxesColumn,
  ChartNoAxesCombined,
  ChartLine,
  ChartPie,
  ChartScatter,
  ChevronDown,
  Donut,
  Funnel,
  Gauge,
  Globe,
  Grid2x2,
  Grid3x3,
  Hash,
  LayoutGrid,
  ListFilter,
  ScrollText,
  Table,
  Target,
  Type,
  X,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { cn, Menu, Select, type MenuItem } from "../../components/ui";
import { FUNCTIONS } from "../datasets/steps";
import type { MeasureDraft } from "../model/MeasureBar";
import { useWorkspace } from "../workspace/context";
import { ALERT_KINDS } from "./alerts";
import { periodAt, showsYear } from "./compare";
import { CALCS, DATE_PARTS, VISUAL_KINDS, WELLS, type DatePart, type Field, type Options, type Visual, type VisualKind, type Well } from "./doc";
import { useDrag } from "./drag";
import { autoTitle, fieldLabel, fieldType, questionOf, VISUAL_NAMES, VISUAL_WELLS } from "./fields";
import { isDateType, isNumberType } from "./query";

export const VISUAL_ICONS: Record<VisualKind, LucideIcon> = {
  column: ChartColumn,
  bar: ChartBar,
  line: ChartLine,
  area: ChartArea,
  combo: ChartNoAxesCombined,
  pie: ChartPie,
  donut: Donut,
  treemap: LayoutGrid,
  funnel: Funnel,
  scatter: ChartScatter,
  histogram: ChartNoAxesColumn,
  boxplot: ChartCandlestick,
  heatmap: Grid3x3,
  map: Globe,
  gauge: Gauge,
  card: Hash,
  kpi: Target,
  table: Table,
  matrix: Grid2x2,
  slicer: ListFilter,
  text: Type,
  insights: ScrollText,
};

type Change = (update: (visual: Visual) => Visual, key?: string) => void;

/** The levels of a date, from the year to the day. */
const DATE_LEVELS: DatePart[] = ["year", "quarter", "month", "day"];

/** The Visualizations pane: the kinds, the fields and the format of the selected visual. */
export function VisualPane({
  visual,
  onKind,
  onChange,
  onMeasure,
}: {
  visual: Visual | null;
  /** Makes a new visual, or changes the kind of the selected visual. */
  onKind: (kind: VisualKind) => void;
  onChange: Change;
  onMeasure: (draft: MeasureDraft) => void;
}) {
  const [tab, setTab] = useState<"fields" | "format">("fields");
  return (
    <>
      <div className="grid grid-cols-6 gap-0.5 px-2">
        {VISUAL_KINDS.map((kind) => {
          const Icon = VISUAL_ICONS[kind];
          return (
            <button
              key={kind}
              type="button"
              title={VISUAL_NAMES[kind]}
              aria-label={VISUAL_NAMES[kind]}
              aria-pressed={visual?.kind === kind}
              onClick={() => onKind(kind)}
              className={cn("flex h-8 items-center justify-center rounded", visual?.kind === kind ? "bg-accent-soft text-accent-text outline-1 outline-accent" : "text-text-muted hover:bg-surface-raised hover:text-text")}
            >
              <Icon size={17} aria-hidden />
            </button>
          );
        })}
      </div>
      <div role="tablist" aria-label="Visual settings" className="mt-2 grid grid-cols-2 border-b border-border text-xs">
        {(["fields", "format"] as const).map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={tab === name}
            onClick={() => setTab(name)}
            className={cn("border-b-2 py-1.5", tab === name ? "border-accent font-semibold" : "border-transparent text-text-muted")}
          >
            {name === "fields" ? "Build visual" : "Format"}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto p-2">
        {!visual ? (
          <p className="p-1 text-xs text-text-muted">Select a visual on the page, or select a kind above to add one. You can also drag a field to the page.</p>
        ) : tab === "fields" ? (
          <Wells visual={visual} onChange={onChange} onMeasure={onMeasure} />
        ) : (
          <Format visual={visual} onChange={onChange} />
        )}
      </div>
    </>
  );
}

function Wells({ visual, onChange, onMeasure }: { visual: Visual; onChange: Change; onMeasure: (draft: MeasureDraft) => void }) {
  const specs = VISUAL_WELLS[visual.kind];
  if (specs.length === 0) return <p className="p-1 text-xs text-text-muted">Double-click the text box to type. Write {"{Measure name}"} to show the value of a measure.</p>;
  return (
    <div className="flex flex-col gap-3">
      {specs.map(({ well, max }) => {
        const fields = visual.wells[well] ?? [];
        return (
          <section key={well} aria-label={WELLS[well]} data-drop={`well:${well}`} className="group/well flex flex-col gap-1 rounded-md text-xs data-over:outline-2 data-over:outline-offset-2 data-over:outline-accent">
            <h3 className="font-medium">{WELLS[well]}</h3>
            {fields.map((field, index) => (
              <WellField key={index} visual={visual} well={well} field={field} index={index} onChange={onChange} onMeasure={onMeasure} />
            ))}
            {fields.length < max && (
              <p className="rounded-md border border-dashed border-border px-2 py-1.5 text-text-muted">{well === "axis" && max > 1 && fields.length > 0 ? "Drag a field here for the next level" : "Drag a field here"}</p>
            )}
          </section>
        );
      })}
    </div>
  );
}

function WellField({ visual, well, field, index, onChange, onMeasure }: { visual: Visual; well: Well; field: Field; index: number; onChange: Change; onMeasure: (draft: MeasureDraft) => void }) {
  const { tables } = useWorkspace();
  const drag = useDrag();
  const [renaming, setRenaming] = useState(false);
  const type = fieldType(field, tables);
  const spec = VISUAL_WELLS[visual.kind].find((s) => s.well === well);
  const set = (next: Field | null, key?: string) =>
    onChange((v) => {
      const list = [...(v.wells[well] ?? [])];
      list.splice(index, 1, ...(next ? [next] : []));
      return { ...v, wells: { ...v.wells, [well]: list } };
    }, key);

  const items: MenuItem[] = [];
  if (field.measure) {
    items.push({ label: "Edit formula", onSelect: () => onMeasure({ name: field.column, dataset: field.dataset }) }, "separator");
  } else if (spec?.value && well !== "x" && well !== "y") {
    items.push(
      ...Object.entries(FUNCTIONS)
        .filter(([fn]) => isNumberType(type) || ["count", "distinct", "min", "max"].includes(fn))
        .map(([fn, label]): MenuItem => ({ label, checked: field.fn === fn, onSelect: () => set({ ...field, fn: fn as Field["fn"] }) })),
    );
    if (visual.kind === "table") items.push({ label: "Do not summarize", checked: !field.fn, onSelect: () => set({ dataset: field.dataset, column: field.column }) });
    items.push("separator");
  } else if (well === "x" || well === "y") {
    items.push({ label: "Do not summarize", checked: !field.fn, onSelect: () => set({ ...field, fn: undefined }) });
    items.push(...(["sum", "mean", "median"] as const).map((fn): MenuItem => ({ label: FUNCTIONS[fn], checked: field.fn === fn, onSelect: () => set({ ...field, fn }) })), "separator");
  }
  if (isDateType(type) && !field.measure && !field.fn && visual.kind !== "histogram" && well !== "x" && well !== "y") {
    items.push(
      { label: "Exact date", checked: !field.part, onSelect: () => set({ ...field, part: undefined }) },
      ...(Object.keys(DATE_PARTS) as DatePart[]).map((part): MenuItem => ({ label: DATE_PARTS[part], checked: field.part === part, onSelect: () => set({ ...field, part }) })),
    );
    if ((well === "axis" || well === "rows") && (spec?.max ?? 0) >= DATE_LEVELS.length) {
      items.push({
        label: "Levels: year, quarter, month, day",
        onSelect: () =>
          onChange((v) => {
            const others = (v.wells[well] ?? []).filter((f) => f.dataset !== field.dataset || f.column !== field.column);
            const levels = DATE_LEVELS.map((part): Field => ({ dataset: field.dataset, column: field.column, part }));
            return { ...v, wells: { ...v.wells, [well]: [...levels, ...others].slice(0, spec?.max) } };
          }),
      });
    }
    items.push("separator");
  }
  const calculated = spec?.value && (field.fn || field.measure) && ["column", "bar", "line", "area", "combo", "table"].includes(visual.kind);
  if (calculated) {
    const dated = periodAt(questionOf(visual, [])?.groups ?? []) >= 0;
    items.push(
      {
        label: "Show value as",
        items: [
          { label: "No calculation", checked: !field.calc, onSelect: () => set({ ...field, calc: undefined }) },
          ...Object.entries(CALCS).map(([calc, label]): MenuItem => ({ label, disabled: calc.startsWith("year") && !dated, checked: field.calc === calc, onSelect: () => set({ ...field, calc: calc as Field["calc"] }) })),
        ],
      },
      "separator",
    );
  }
  items.push({ label: "Rename for this visual", onSelect: () => setRenaming(true) }, { label: "Remove", danger: true, onSelect: () => set(null) });

  const label = fieldLabel(field) + (field.calc ? ` · ${CALCS[field.calc]}` : "");
  return (
    <div className="flex items-center rounded-md border border-border bg-bg">
      {renaming ? (
        <input
          autoFocus
          aria-label="Name in this visual"
          defaultValue={field.label ?? label}
          onBlur={(e) => {
            set({ ...field, label: e.target.value.trim() || undefined });
            setRenaming(false);
          }}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          className="h-7 min-w-0 flex-1 bg-transparent px-2"
        />
      ) : (
        <Menu items={items} align="end">
          <button
            type="button"
            title={label}
            onPointerDown={(e) => drag(e, { field, from: { well, index } }, label)}
            className="flex h-7 min-w-0 flex-1 touch-none items-center gap-1 px-2 text-left"
          >
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <ChevronDown size={12} aria-hidden className="shrink-0 text-text-muted" />
          </button>
        </Menu>
      )}
      <button type="button" aria-label={`Remove ${label}`} className="mr-1 rounded p-0.5 text-text-muted hover:bg-surface-raised" onClick={() => set(null)}>
        <X size={12} aria-hidden />
      </button>
    </div>
  );
}

const AXIS_KINDS: VisualKind[] = ["column", "bar", "line", "area", "combo"];
const PART_KINDS: VisualKind[] = ["pie", "donut", "treemap", "funnel"];

function Format({ visual, onChange }: { visual: Visual; onChange: Change }) {
  const { kind, options } = visual;
  const set = (change: Partial<Options>, key?: string) => onChange((v) => ({ ...v, options: { ...v.options, ...change } }), key && `${key} ${visual.id}`);
  const has = (...kinds: VisualKind[]) => kinds.includes(kind);
  const axis = has(...AXIS_KINDS);
  const question = questionOf(visual, []);
  const canCompare = question !== null && showsYear({ ...visual, options: { ...options, compare: "year" } }, question);
  const format = options.format ?? { style: "auto" as const, decimals: null, symbol: "$", short: false };
  const check = (label: string, value: boolean, change: (value: boolean) => Partial<Options>) => (
    <label key={label} className="flex items-center gap-2">
      <input type="checkbox" className="accent-accent" checked={value} onChange={(e) => set(change(e.target.checked))} />
      {label}
    </label>
  );
  const number = (label: string, value: number | null | undefined, change: (value: number | null) => Partial<Options>, placeholder = "") => (
    <label key={label} className="flex flex-col gap-0.5">
      <span className="text-text-muted">{label}</span>
      <input
        type="number"
        step="any"
        placeholder={placeholder}
        value={value ?? ""}
        onChange={(e) => set(change(e.target.value === "" ? null : Number(e.target.value)), label)}
        className="h-7 w-full rounded-md border border-border bg-surface px-2"
      />
    </label>
  );
  const text = (label: string, value: string, change: (value: string) => void, placeholder = "") => (
    <label key={label} className="flex flex-col gap-0.5">
      <span className="text-text-muted">{label}</span>
      <input value={value} placeholder={placeholder} onChange={(e) => change(e.target.value)} className="h-7 w-full rounded-md border border-border bg-surface px-2" />
    </label>
  );
  return (
    <div className="flex flex-col gap-1 text-xs">
      {kind !== "text" && (
        <Section title="Title">
          <label className="flex items-center gap-2">
            <input type="checkbox" className="accent-accent" checked={visual.title !== null} onChange={(e) => onChange((v) => ({ ...v, title: e.target.checked ? "" : null }))} />
            Show the title
          </label>
          {visual.title !== null && text("Title", visual.title, (title) => onChange((v) => ({ ...v, title }), `title ${visual.id}`), autoTitle(visual))}
        </Section>
      )}
      {has("text", "card", "kpi", "insights", "table", "matrix") && (
        <Section title="Text">
          {number("Size", options.fontSize, (value) => ({ fontSize: value === null ? undefined : Math.min(120, Math.max(8, value)) }), "Automatic")}
          {has("text") && (
            <Select compact label="Align" value={options.align ?? "left"} onChange={(align) => set({ align })} options={{ left: "Left", center: "Center", right: "Right" }} />
          )}
        </Section>
      )}
      {(axis || has("kpi", "gauge")) && (
        <Section title="Goal">
          {!(visual.wells.goal?.length ?? 0) && number("Goal", options.goal, (goal) => ({ goal }), "No goal")}
          {text("Name of the goal", options.goalLabel ?? "", (goalLabel) => set({ goalLabel }, "goal label"), "Goal")}
          {has("kpi", "gauge") && check("A smaller value is better", options.lowerIsBetter ?? false, (lowerIsBetter) => ({ lowerIsBetter }))}
          {has("gauge") && number("Maximum", options.max, (max) => ({ max }), "Automatic")}
        </Section>
      )}
      {has("kpi") && (visual.wells.trend?.length ?? 0) > 0 && (
        <Section title="Comparison">
          <Select
            compact
            label="Compare the last period with"
            value={options.compare ?? "previous"}
            onChange={(compare) => set({ compare })}
            options={{ previous: "The period before", year: "The same period of the year before" }}
          />
        </Section>
      )}
      {has(...ALERT_KINDS) && (
        <Section title="Alert">
          <Select
            compact
            label="Warn when the value is"
            value={options.alert?.when ?? ""}
            onChange={(when) => set({ alert: when === "" ? undefined : { when: when as "above" | "below", value: options.alert?.value ?? options.goal ?? 0 } })}
            options={{ "": "No alert", above: "Above a limit", below: "Below a limit" } as Record<string, string>}
          />
          {options.alert && number("Limit", options.alert.value, (value) => ({ alert: options.alert && { ...options.alert, value: value ?? 0 } }))}
        </Section>
      )}
      {(axis || has(...PART_KINDS, "heatmap", "boxplot", "histogram")) && (
        <Section title="Chart">
          {has("column", "bar", "area") && (
            <Select
              compact
              label="Series"
              value={options.stack ?? ((visual.wells.legend?.length ?? 0) > 0 ? "stack" : "none")}
              onChange={(stack) => set({ stack })}
              options={{ none: "Side by side", stack: "Stacked", percent: "100% stacked" }}
            />
          )}
          {(axis || has(...PART_KINDS, "boxplot")) && (
            <Select
              compact
              label="Sort by"
              value={options.sort ? `${options.sort} ${options.ascending ?? options.sort === "name"}` : ""}
              onChange={(value) => {
                const [sort, ascending] = value.split(" ");
                set(value === "" ? { sort: undefined, ascending: undefined } : { sort: sort as Options["sort"], ascending: ascending === "true" });
              }}
              options={{ "": "Automatic", "value false": "Largest value first", "value true": "Smallest value first", "name true": "Name, A to Z", "name false": "Name, Z to A" } as Record<string, string>}
            />
          )}
          {!has("boxplot") && check("Data labels", options.labels ?? has(...PART_KINDS, "heatmap"), (labels) => ({ labels }))}
          {has("line", "area", "combo") && check("Smooth lines", options.smooth ?? false, (smooth) => ({ smooth }))}
          {has("column", "line", "area") && check("Trend line", options.trendline ?? false, (trendline) => ({ trendline }))}
          {has("column", "bar", "line", "area") && (
            <label className={cn("flex items-center gap-2", !canCompare && "text-text-muted")} title={canCompare ? undefined : "This needs a date on the axis, one value, no legend and series side by side."}>
              <input type="checkbox" className="accent-accent" disabled={!canCompare} checked={canCompare && options.compare === "year"} onChange={(e) => set({ compare: e.target.checked ? "year" : undefined })} />
              Compare with the year before
            </label>
          )}
          {has("histogram") && number("Intervals", options.bins, (bins) => ({ bins: bins ?? undefined }), "20")}
          {(axis || has("pie", "donut")) && (
            <Select
              compact
              label="Legend"
              value={options.legend ?? (has("pie", "donut") ? "right" : "top")}
              onChange={(legend) => set({ legend })}
              options={{ top: "Top", right: "Right", bottom: "Bottom", none: "Hidden" }}
            />
          )}
        </Section>
      )}
      {has("scatter") && <Section title="Chart">{check("Trend line", options.trendline ?? false, (trendline) => ({ trendline }))}</Section>}
      {has("table", "matrix") && (
        <Section title="Table">
          {check("Totals", options.totals ?? true, (totals) => ({ totals }))}
          {has("matrix") && (visual.wells.rows?.length ?? 0) > 1 && check("Subtotals of each group", options.subtotals ?? false, (subtotals) => ({ subtotals }))}
          {has("table") && check("Bars behind the numbers", options.bars ?? false, (bars) => ({ bars }))}
        </Section>
      )}
      {has("slicer") && (
        <Section title="Slicer">
          <Select
            compact
            label="Style"
            value={options.slicer ?? ""}
            onChange={(slicer) => onChange((v) => ({ ...v, options: { ...v.options, slicer: (slicer || undefined) as Options["slicer"] }, selection: null }))}
            options={{ "": "Automatic", list: "List", dropdown: "Dropdown", range: "Range (numbers and dates)" } as Record<string, string>}
          />
          {check("Select only one value", options.single ?? false, (single) => ({ single }))}
        </Section>
      )}
      {!has("text", "slicer") && (
        <Section title="Numbers">
          <Select
            compact
            label="Format"
            value={format.style}
            onChange={(style) => set({ format: { ...format, style } })}
            options={{ auto: "Automatic", number: "Number", percent: "Percent", currency: "Currency" }}
          />
          {format.style === "currency" && text("Symbol", format.symbol, (symbol) => set({ format: { ...format, symbol: symbol.slice(0, 4) } }, "symbol"))}
          <Select
            compact
            label="Decimals"
            value={format.decimals === null ? "" : String(format.decimals)}
            onChange={(value) => set({ format: { ...format, decimals: value === "" ? null : Number(value) } })}
            options={{ "": "Automatic", 0: "0", 1: "1", 2: "2", 3: "3", 4: "4" } as Record<string, string>}
          />
          {check("Short numbers (1.2M)", format.short, (short) => ({ format: { ...format, short } }))}
        </Section>
      )}
      <Section title="Style">
        {!has("table", "matrix", "slicer", "heatmap", "kpi", "card", "insights") && (
          <label className="flex items-center gap-2">
            <input type="color" aria-label="Color" value={options.color ?? "#257de0"} onChange={(e) => set({ color: e.target.value }, "color")} className="h-6 w-9 rounded border border-border bg-surface" />
            Color
            {options.color && (
              <button type="button" className="text-accent-text underline" onClick={() => set({ color: undefined })}>
                Reset
              </button>
            )}
          </label>
        )}
        {check("Background and border", options.background ?? kind !== "text", (background) => ({ background }))}
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details open className="border-b border-border pb-2">
      <summary className="cursor-pointer py-1.5 font-semibold">{title}</summary>
      <div className="flex flex-col gap-2 pl-1">{children}</div>
    </details>
  );
}
