import { ChevronDown, ChevronRight, Plus, X } from "lucide-react";
import { useState } from "react";
import { Menu, Select } from "../../components/ui";
import { ValuePicker } from "../data/ValuePicker";
import { CONDITIONS, needsList, needsValue, type Condition } from "../datasets/steps";
import { useWorkspace } from "../workspace/context";
import { newId, type Field, type Filter } from "./doc";
import { fieldLabel, fieldType } from "./fields";
import { formatValue } from "./format";
import { isDateType, isEmptyFilter, isNumberType } from "./query";
import { useFieldValues } from "./VisualBody";

/** The three levels of filters, like Power BI. */
export type FilterLevel = "visual" | "page" | "report";

const TITLES: Record<FilterLevel, string> = {
  visual: "Filters on this visual",
  page: "Filters on this page",
  report: "Filters on all pages",
};

/** A new filter with no effect until the user selects a value. */
export function newFilter(field: Field, type: string): Filter {
  const list = field.part !== undefined || !(isNumberType(type) || isDateType(type));
  return {
    id: newId(),
    field: { dataset: field.dataset, column: field.column, part: field.part },
    mode: list ? "list" : "rule",
    values: [],
    condition: list ? "equals" : "greater_or_equal",
    value: "",
    value2: "",
    count: 10,
  };
}

/** The Filters pane. Each level is a target for a field. */
export function FiltersPane({
  filters,
  onChange,
}: {
  /** The filters of each level. `null` for the visual level without a selected visual. */
  filters: Record<FilterLevel, Filter[] | null>;
  onChange: (level: FilterLevel, filters: Filter[], key?: string) => void;
}) {
  const { tables } = useWorkspace();
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      {(Object.keys(TITLES) as FilterLevel[]).map((level) => {
        const list = filters[level];
        if (!list) return null;
        return (
          <section key={level} aria-label={TITLES[level]} data-drop={`filter:${level}`} className="mx-2 mb-3 flex flex-col gap-1.5 rounded-md p-1 text-xs data-over:outline-2 data-over:outline-accent">
            <h3 className="font-medium text-text-muted">{TITLES[level]}</h3>
            {list.map((filter) => (
              <FilterCard
                key={filter.id}
                filter={filter}
                canTop={level === "visual"}
                onChange={(change) => onChange(level, list.map((f) => (f.id === filter.id ? { ...f, ...change } : f)), `filter ${filter.id}`)}
                onRemove={() => onChange(level, list.filter((f) => f.id !== filter.id))}
              />
            ))}
            <Menu
              items={tables.map((t) => ({
                label: t.name,
                items: t.columns.map((c) => ({
                  label: c.name,
                  onSelect: () => onChange(level, [...list, newFilter({ dataset: t.id, column: c.name }, c.data_type)]),
                })),
              }))}
            >
              <button type="button" aria-label={`Add a filter: ${TITLES[level]}`} className="flex items-center gap-1 rounded-md border border-dashed border-border px-2 py-1.5 text-text-muted hover:border-accent hover:text-text">
                <Plus size={12} aria-hidden />
                Drag a field here or select one
              </button>
            </Menu>
          </section>
        );
      })}
    </div>
  );
}

function summary(filter: Filter): string {
  if (isEmptyFilter(filter)) return "is All";
  if (filter.mode === "top") return `top ${filter.count}`;
  if (filter.mode === "list") {
    const names = filter.values.map((v) => formatValue(v, filter.field.part));
    return names.length > 2 ? `${names.length} values` : `is ${names.join(" or ")}`;
  }
  const rule = (condition: Condition, value: string) => `${CONDITIONS[condition]} ${needsValue(condition) ? value : ""}`.trim();
  return [filter.value || !needsValue(filter.condition) ? rule(filter.condition, filter.value) : "", filter.condition2 && filter.value2 ? rule(filter.condition2, filter.value2) : ""].filter(Boolean).join(" and ");
}

function FilterCard({ filter, canTop, onChange, onRemove }: { filter: Filter; canTop: boolean; onChange: (change: Partial<Filter>) => void; onRemove: () => void }) {
  const { tables } = useWorkspace();
  const [open, setOpen] = useState(() => isEmptyFilter(filter));
  const type = fieldType(filter.field, tables);
  const values = useFieldValues(open && filter.mode === "list" ? filter.field : undefined);
  const input = isDateType(type) && !filter.field.part ? "date" : isNumberType(type) ? "number" : "text";
  const conditions = Object.fromEntries(
    Object.entries(CONDITIONS).filter(([key]) => !needsList(key as Condition) && (input === "text" || !/contain|with/.test(key))),
  ) as Partial<Record<Condition, string>>;
  const box = "h-7 min-w-0 rounded-md border border-border bg-surface px-2";
  const modes = { list: "Select values", rule: "Conditions", ...(canTop ? { top: "Top N" } : {}) } as Record<Filter["mode"], string>;
  return (
    <div className="rounded-md border border-border bg-bg">
      <div className="flex items-start">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-w-0 flex-1 items-start gap-1 px-1.5 py-1.5 text-left">
          {open ? <ChevronDown size={12} aria-hidden className="mt-0.5 shrink-0" /> : <ChevronRight size={12} aria-hidden className="mt-0.5 shrink-0" />}
          <span className="min-w-0">
            <span className="block truncate font-medium">{fieldLabel(filter.field)}</span>
            <span className="block truncate text-text-muted">{summary(filter)}</span>
          </span>
        </button>
        <button type="button" aria-label={`Remove the filter on ${filter.field.column}`} className="m-1 rounded p-0.5 text-text-muted hover:bg-surface-raised" onClick={onRemove}>
          <X size={12} aria-hidden />
        </button>
      </div>
      {open && (
        <div className="flex flex-col gap-2 border-t border-border p-2">
          <Select compact label="Filter type" value={filter.mode} onChange={(mode) => onChange({ mode, condition2: undefined })} options={modes} />
          {filter.mode === "list" && (
            <>
              {values.error && (
                <p role="alert" className="text-danger-text">
                  {values.error}
                </p>
              )}
              <ValuePicker values={values.values} more={values.more} selected={filter.values} onChange={(list) => onChange({ values: list })} className="max-h-48" />
            </>
          )}
          {filter.mode === "rule" && (
            <>
              <Select compact label="Show values that" value={filter.condition} onChange={(condition) => onChange({ condition })} options={conditions} />
              {needsValue(filter.condition) && <input aria-label="Value" type={input} step="any" value={filter.value} onChange={(e) => onChange({ value: e.target.value })} className={box} />}
              <Select
                compact
                label="And"
                value={filter.condition2 ?? ""}
                onChange={(condition) => onChange({ condition2: (condition || undefined) as Condition | undefined })}
                options={{ "": "No second rule", ...conditions } as Record<string, string>}
              />
              {filter.condition2 && needsValue(filter.condition2) && (
                <input aria-label="Second value" type={input} step="any" value={filter.value2} onChange={(e) => onChange({ value2: e.target.value })} className={box} />
              )}
            </>
          )}
          {filter.mode === "top" && (
            <label className="flex items-center gap-2">
              Show the largest
              <input type="number" min={1} max={1000} value={filter.count} onChange={(e) => onChange({ count: Math.max(1, Number(e.target.value) || 1) })} className={`${box} w-16`} />
            </label>
          )}
        </div>
      )}
    </div>
  );
}
