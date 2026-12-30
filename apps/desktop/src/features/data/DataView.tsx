import {
  ArrowDownAZ,
  ArrowDownNarrowWide,
  ArrowUpAZ,
  BookOpenText,
  CalendarDays,
  CaseSensitive,
  Check,
  CloudDownload,
  Columns3,
  Copy,
  Database,
  Globe,
  Eraser,
  EyeOff,
  Filter,
  FunctionSquare,
  Group,
  Hash,
  Heading,
  History,
  ListPlus,
  Merge,
  PaintBucket,
  Pencil,
  Plus,
  RefreshCw,
  Regex,
  Replace,
  Rows3,
  Ruler,
  Scissors,
  Search,
  SplitSquareHorizontal,
  ShieldCheck,
  Sigma,
  Table,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useState } from "react";
import { Button, cn, Dialog, DialogContent, Popover, type MenuItem } from "../../components/ui";
import { useApplyRecipe, useDatasetPage, useVersions, type DatasetDetail, type Step, type Version } from "../datasets/api";
import { lineage, type Lineage } from "../datasets/lineage";
import { OPS, StepForm, type Op } from "../datasets/StepForm";
import { SplitForm } from "./SplitForm";
import { SplitTableDialog } from "./SplitTableDialog";
import { COLUMN_TYPES, describe, FILL_STRATEGIES, type FillStrategy, MAX_REMOVED_ROWS, MAX_STEPS, roundFill, TEXT_CASES, TYPE_NAMES, type TextCase } from "../datasets/steps";
import { FormulaInput } from "../formulas/FormulaInput";
import { columnRef } from "../model/doc";
import { MeasureBar, type MeasureDraft } from "../model/MeasureBar";
import { DATE_PARTS, type DatePart } from "../report/doc";
import { DATE_FORMULAS, isDateType, isNumberType } from "../report/query";
import { useWorkspace } from "../workspace/context";
import { Ribbon, type RibbonTab } from "../workspace/Ribbon";
import { StatusBar } from "../workspace/StatusBar";
import { DataGrid } from "./DataGrid";
import { DictionaryDialog } from "./DictionaryDialog";
import { EmptyProject } from "./EmptyProject";
import { RulesDialog } from "./RulesDialog";
import { TablesPane } from "./TablesPane";
import { useValues, ValuePicker } from "./ValuePicker";

const PAGE = 200;

/** Shows and changes the rows of a table, like Power Query (spec 11.20). */
export function DataView() {
  const { project, datasets, tableId } = useWorkspace();
  const versions = useVersions(tableId ?? "", tableId !== null);
  const dataset = datasets.find((d) => d.id === tableId);
  const line = versions.data && lineage(versions.data);

  if (!dataset) return <EmptyProject projectId={project.id} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {line ? (
        <TableEditor key={dataset.id} dataset={dataset} line={line} versions={versions.data ?? []} />
      ) : (
        <div className="flex min-h-0 flex-1">
          <TablesPane />
          <p className="p-6 text-text-muted" role={versions.error ? "alert" : undefined}>
            {versions.error?.message ?? "Reading the table…"}
          </p>
        </div>
      )}
    </div>
  );
}

/** The dialog of a step: a new step, or the step at `index`. */
type StepDialog = { op: Op; column?: string; index?: number };
type ColumnDraft = { name: string; formula: string; index?: number };

function TableEditor({ dataset, line, versions }: { dataset: DatasetDetail; line: Lineage; versions: Version[] }) {
  const { project, datasets, drafts, setDraft, isStaleDraft, keepDraft, applyDraft, applying, getData, getDatabase, getWeb, getKaggle, enterData, refreshAll, model } = useWorkspace();
  const draft = drafts[dataset.id];
  const steps = draft ?? line.steps;
  // The step whose result shows in the grid. -1 is the source data.
  const [shownStep, setShownStep] = useState<number | null>(null);
  const at = shownStep === null || shownStep >= steps.length ? steps.length - 1 : shownStep;
  const last = at === steps.length - 1;
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [column, setColumn] = useState<string | null>(null);
  const [rows, setRows] = useState<number[]>([]);
  const [dialog, setDialog] = useState<StepDialog | null>(null);
  const [rules, setRules] = useState(false);
  const [parting, setParting] = useState(false);
  const [dictionary, setDictionary] = useState(false);
  const [values, setValues] = useState<string | null>(null);
  const [formula, setFormula] = useState<ColumnDraft | null>(null);
  const [measure, setMeasure] = useState<MeasureDraft | null>(null);

  const saved = !draft && last;
  const shown = saved ? [] : steps.slice(0, at + 1);
  const versionId = saved ? null : line.base.id;
  const page = useDatasetPage(dataset.id, {
    offset,
    limit: PAGE,
    sortColumn: null,
    sortDescending: false,
    search: search || null,
    versionId,
    steps: shown,
  });
  const columns = page.data?.columns ?? [];
  const names = columns.map((c) => c.name);
  const chosen = column !== null && names.includes(column) ? column : null;
  const busy = applying.includes(dataset.id);
  const full = steps.length >= MAX_STEPS;
  const alone = datasets.length < 2;

  function change(next: Step[], show: number | null) {
    setDraft(dataset.id, JSON.stringify(next) === JSON.stringify(line.steps) ? null : next);
    showStep(show);
    setOffset(0);
  }
  /** The row numbers belong to the step that the grid shows. */
  function showStep(index: number | null) {
    setShownStep(index);
    setRows([]);
  }
  function removeRows() {
    if (rows.length > 0) add({ op: "remove_rows", rows: [...rows].sort((a, b) => a - b) });
  }
  /** Puts a step after the step that the grid shows. */
  function add(...added: Step[]) {
    change([...steps.slice(0, at + 1), ...added, ...steps.slice(at + 1)], last ? null : at + added.length);
  }
  function replaceStep(index: number, step: Step) {
    change(
      steps.map((s, i) => (i === index ? step : s)),
      index,
    );
  }
  function saveStep(step: Step) {
    if (dialog?.index === undefined) add(step);
    else replaceStep(dialog.index, step);
    setDialog(null);
  }
  const ask = (op: Op, name?: string) => setDialog({ op, column: name ?? chosen ?? undefined });
  const newColumn = () => setFormula({ name: "New column", formula: "" });

  /** Opens the formula that joins two columns, so the user can change the text between them. */
  const merge = (a: string, b: string) => setFormula({ name: `${a} ${b}`, formula: `TRIM(${columnRef(a)} & " " & ${columnRef(b)})` });

  function saveFormula() {
    if (!formula?.name.trim() || !formula.formula.trim()) return;
    const step: Step = { op: "add_column", name: formula.name.trim(), formula: formula.formula.trim() };
    if (formula.index === undefined) add(step);
    else replaceStep(formula.index, step);
    setColumn(step.name);
    setFormula(null);
  }

  function columnMenu({ name, data_type }: { name: string; data_type: string }): MenuItem[] {
    const types: MenuItem[] = COLUMN_TYPES.map((to) => ({
      label: TYPE_NAMES[to],
      checked: to === data_type,
      onSelect: () => add({ op: "cast", column: name, to }),
    }));
    const text = data_type === "String";
    const specific: MenuItem[] = isDateType(data_type)
      ? [{ label: "Extract", icon: CalendarDays, items: dateItems(name) }]
      : isNumberType(data_type)
        ? [
            { label: "Correct outliers…", icon: Eraser, onSelect: () => ask("remove_outliers", name) },
            { label: "Make ranges…", icon: Ruler, onSelect: () => ask("bin", name) },
            { label: "Change the scale…", icon: Ruler, onSelect: () => ask("scale", name) },
          ]
        : text
          ? [
              { label: "Trim spaces", icon: Scissors, onSelect: () => add({ op: "trim", column: name }) },
              { label: "Change case", icon: CaseSensitive, items: caseItems(name) },
              { label: "Unify the spelling", icon: CaseSensitive, onSelect: () => add({ op: "unify", column: name }) },
              { label: "Correct values…", icon: Pencil, onSelect: () => ask("map_values", name) },
              { label: "Make values blank…", icon: Eraser, onSelect: () => ask("blank_values", name) },
              { label: "Remove rows with totals", icon: Eraser, onSelect: () => add({ op: "remove_totals", column: name }) },
              { label: "Take a part (pattern)…", icon: Regex, onSelect: () => ask("extract", name) },
              { label: "Replace a part (pattern)…", icon: Regex, onSelect: () => ask("replace_pattern", name) },
              { label: "Change to codes…", icon: Hash, onSelect: () => ask("encode", name) },
              { label: "Split column…", icon: Columns3, onSelect: () => ask("split", name) },
              { label: "Merge with", icon: Merge, items: names.filter((n) => n !== name).map((n) => ({ label: n, onSelect: () => merge(name, n) })) },
              { label: "Read as dates…", icon: CalendarDays, onSelect: () => ask("parse_date", name) },
              { label: "Read as numbers…", icon: Hash, onSelect: () => ask("parse_number", name) },
            ]
          : [];
    return [
      { label: "Sort ascending", icon: ArrowDownAZ, onSelect: () => add({ op: "sort", column: name, descending: false }) },
      { label: "Sort descending", icon: ArrowUpAZ, onSelect: () => add({ op: "sort", column: name, descending: true }) },
      "separator",
      { label: "Select values…", icon: Filter, onSelect: () => setValues(name) },
      { label: "Filter with a condition…", icon: Filter, onSelect: () => ask("filter", name) },
      "separator",
      { label: "Rename…", icon: Pencil, onSelect: () => ask("rename", name) },
      { label: "Change type", icon: Hash, items: types },
      { label: "Replace values…", icon: Replace, onSelect: () => ask("replace", name) },
      { label: "Fill blanks", icon: PaintBucket, items: fillItems(name, data_type) },
      { label: "Calculate over rows…", icon: Sigma, onSelect: () => ask("window", name) },
      { label: "Hide personal data…", icon: EyeOff, onSelect: () => ask("mask", name) },
      ...specific,
      "separator",
      { label: "Group by…", icon: Group, onSelect: () => ask("aggregate", name) },
      { label: "Remove duplicates", icon: Rows3, onSelect: () => add({ op: "dedupe", columns: [name] }) },
      { label: "Remove blank rows", icon: Rows3, onSelect: () => add({ op: "drop_nulls", columns: [name] }) },
      "separator",
      { label: "Remove", icon: Trash2, onSelect: () => add({ op: "drop", columns: [name] }) },
      { label: "Remove other columns", icon: Trash2, onSelect: () => add({ op: "select", columns: [name] }) },
      {
        label: "Unpivot other columns",
        icon: Table,
        onSelect: () => add({ op: "unpivot", columns: names.filter((n) => n !== name), name: "Attribute", value: "Value" }),
      },
    ];
  }
  function dateItems(name: string): MenuItem[] {
    return (Object.keys(DATE_PARTS) as DatePart[]).map((part) => ({
      label: DATE_PARTS[part],
      onSelect: () => add({ op: "add_column", name: `${name} ${DATE_PARTS[part].toLowerCase()}`, formula: DATE_FORMULAS[part](columnRef(name)) }),
    }));
  }
  function fillItems(name: string, type: string): MenuItem[] {
    const number = isNumberType(type);
    const strategies = Object.entries(FILL_STRATEGIES) as [FillStrategy, string][];
    return [
      ...strategies
        .filter(([s]) => s !== "value" && (number || (s !== "mean" && s !== "median")) && (s !== "interpolate" || number || isDateType(type)))
        .map(([strategy, label]) => ({ label, onSelect: () => add({ op: "fill_null", column: name, strategy, value: null, ...roundFill(strategy, type) }) })),
      { label: "A value, or by group…", onSelect: () => ask("fill_null", name) },
    ];
  }
  function caseItems(name: string): MenuItem[] {
    return (Object.keys(TEXT_CASES) as TextCase[]).map((value) => ({
      label: TEXT_CASES[value],
      onSelect: () => add({ op: "change_case", column: name, case: value }),
    }));
  }

  const dates = columns.filter((c) => isDateType(c.data_type));
  const tabs: RibbonTab[] = [
    {
      name: "Home",
      groups: [
        {
          name: "Data",
          items: [
            { label: "Get data", icon: Upload, onClick: getData },
            { label: "Database", icon: Database, onClick: getDatabase, hint: "Read a table of PostgreSQL, MySQL, SQL Server or Oracle" },
            { label: "Web", icon: Globe, onClick: getWeb, hint: "Read a file at a web address, a JSON service or a Google sheet" },
            { label: "Kaggle", icon: CloudDownload, onClick: getKaggle, hint: "Read the data of a competition or of a dataset of Kaggle" },
            { label: "Enter data", icon: Table, onClick: enterData },
            { label: "Refresh", icon: RefreshCw, onClick: refreshAll, hint: "Read all the sources again and apply the steps" },
          ],
        },
        {
          name: "Changes",
          items: [
            { label: "Apply", icon: Check, disabled: !draft || busy, onClick: () => applyDraft(dataset.id, line.base.id), hint: "Save the steps. The report then uses the new data." },
            { label: "Discard", icon: X, disabled: !draft || busy, onClick: () => change(line.steps, null) },
          ],
        },
        {
          name: "Calculations",
          items: [
            { label: "New column", icon: FunctionSquare, disabled: full, onClick: newColumn },
            { label: "New measure", icon: Sigma, onClick: () => setMeasure({ name: null, dataset: dataset.id }) },
          ],
        },
        {
          name: "Columns",
          items: [
            { label: "Choose columns", icon: Columns3, disabled: full, onClick: () => setDialog({ op: "select" }) },
            { label: "Remove columns", icon: Trash2, disabled: full, onClick: () => ask("drop") },
          ],
        },
        {
          name: "Rows",
          items: [
            {
              label: "Reduce rows",
              icon: Rows3,
              disabled: full,
              menu: [
                { label: "Remove the first or last rows…", onSelect: () => ask("skip_rows") },
                { label: "Remove rows by number…", onSelect: () => ask("remove_rows") },
                "separator",
                { label: "Filter rows…", onSelect: () => ask("filter") },
                { label: "Keep the first rows…", onSelect: () => ask("limit") },
                { label: "Keep a sample…", onSelect: () => ask("sample") },
                "separator",
                { label: "Remove duplicates", onSelect: () => add({ op: "dedupe", columns: [] }) },
                { label: "Remove rows with blanks", onSelect: () => add({ op: "drop_nulls", columns: [] }) },
              ],
            },
            {
              label: "Remove rows",
              icon: Trash2,
              disabled: full || rows.length === 0 || rows.length > MAX_REMOVED_ROWS,
              onClick: removeRows,
              hint: rows.length === 0 ? "Select rows with a click on their numbers" : `Remove ${rows.length} selected rows`,
            },
            { label: "First row as names", icon: Heading, disabled: full, onClick: () => add({ op: "promote_header" }), hint: "Use the values of the first row as the column names" },
            { label: "Group by", icon: Group, disabled: full, onClick: () => ask("aggregate") },
          ],
        },
        {
          name: "Quality",
          items: [
            { label: "Quality rules", icon: ShieldCheck, onClick: () => setRules(true), hint: "Set what the data must meet, and check it on each refresh" },
            { label: "Dictionary", icon: BookOpenText, onClick: () => setDictionary(true), hint: "Tell what each column means, and hide personal data" },
          ],
        },
        {
          name: "Combine",
          items: [
            { label: "Merge tables", icon: Merge, disabled: full || alone, onClick: () => ask("join"), hint: alone ? "Add another table first" : "Join the columns of another table" },
            { label: "Append tables", icon: ListPlus, disabled: full || alone, onClick: () => ask("union"), hint: alone ? "Add another table first" : "Add the rows of another table" },
          ],
        },
      ],
    },
    {
      name: "Transform",
      groups: [
        {
          name: "Table",
          items: [
            {
              label: "Change shape",
              icon: Table,
              menu: [
                { label: "Turn values into columns (pivot)…", disabled: full, onSelect: () => setDialog({ op: "pivot" }) },
                { label: "Turn columns into rows (unpivot)…", disabled: full, onSelect: () => setDialog({ op: "unpivot" }) },
                "separator",
                { label: "Split the table…", icon: SplitSquareHorizontal, onSelect: () => setParting(true) },
              ],
            },
            { label: "Sort", icon: ArrowDownNarrowWide, disabled: full, onClick: () => ask("sort") },
          ],
        },
        {
          name: "Any column",
          items: [
            { label: "Change type", icon: Hash, disabled: full, onClick: () => ask("cast") },
            { label: "Rename", icon: Pencil, disabled: full, onClick: () => ask("rename") },
            { label: "Replace values", icon: Replace, disabled: full, onClick: () => ask("replace") },
            { label: "Fill blanks", icon: PaintBucket, disabled: full, onClick: () => ask("fill_null") },
          ],
        },
        {
          name: "Text",
          items: [
            { label: "Trim", icon: Scissors, disabled: full, onClick: () => ask("trim") },
            { label: "Change case", icon: CaseSensitive, disabled: full, onClick: () => ask("change_case") },
            { label: "Unify spelling", icon: CaseSensitive, disabled: full, onClick: () => ask("unify"), hint: "Give one spelling to the values that differ only in case, accents and spaces" },
            { label: "Split column", icon: Columns3, disabled: full, onClick: () => ask("split"), hint: "Divide names, codes or lists into columns or rows" },
            {
              label: "Correct text",
              icon: Pencil,
              disabled: full,
              menu: [
                { label: "Correct values…", onSelect: () => ask("map_values") },
                { label: "Take a part (pattern)…", onSelect: () => ask("extract") },
                { label: "Replace a part (pattern)…", onSelect: () => ask("replace_pattern") },
              ],
            },
          ],
        },
        {
          name: "Text to values",
          items: [
            { label: "Read dates", icon: CalendarDays, disabled: full, onClick: () => ask("parse_date") },
            { label: "Read numbers", icon: Hash, disabled: full, onClick: () => ask("parse_number") },
          ],
        },
        {
          name: "Number",
          items: [
            {
              label: "Number tools",
              icon: Ruler,
              disabled: full,
              menu: [
                { label: "Correct outliers…", onSelect: () => ask("remove_outliers") },
                { label: "Make ranges…", onSelect: () => ask("bin") },
                { label: "Change the scale…", onSelect: () => ask("scale") },
              ],
            },
          ],
        },
        { name: "Advanced", items: [{ label: "SQL step", icon: FunctionSquare, disabled: full, onClick: () => ask("sql") }] },
      ],
    },
    {
      name: "Add column",
      groups: [
        {
          name: "General",
          items: [
            { label: "Formula column", icon: FunctionSquare, disabled: full, onClick: newColumn },
            { label: "Row number", icon: Hash, disabled: full, onClick: () => add({ op: "add_index", name: "Index" }) },
            {
              label: "Duplicate column",
              icon: Copy,
              disabled: full || !chosen,
              hint: "Select a column first",
              onClick: () => chosen && add({ op: "add_column", name: `${chosen} copy`, formula: columnRef(chosen) }),
            },
          ],
        },
        {
          name: "From rows",
          items: [{ label: "Calculate over rows", icon: Sigma, disabled: full, onClick: () => ask("window"), hint: "Rank, running total, moving average, or the change from the row before" }],
        },
        {
          name: "From values",
          items: [
            { label: "Ranges", icon: Ruler, disabled: full, onClick: () => ask("bin"), hint: "Put numbers in ranges, for example 18-30" },
            { label: "Codes", icon: Hash, disabled: full, onClick: () => ask("encode"), hint: "Change categories to numbers for a model" },
          ],
        },
        {
          name: "From date",
          items: [
            {
              label: "Date parts",
              icon: CalendarDays,
              disabled: full || dates.length === 0,
              menu: dates.length === 1 ? dateItems(dates[0].name) : dates.map((d) => ({ label: d.name, items: dateItems(d.name) })),
            },
          ],
        },
      ],
    },
  ];

  const total = page.data?.total_rows ?? 0;
  const tableNames = new Map(datasets.map((d) => [d.id, d.name]));
  return (
    <>
      <Ribbon tabs={tabs} />
      {measure && <MeasureBar key={measure.name} draft={measure} onClose={() => setMeasure(null)} />}
      {formula && (
        <form
          aria-label="Column formula"
          className="flex items-start gap-2 border-b border-border bg-surface px-3 py-2"
          onSubmit={(event) => {
            event.preventDefault();
            saveFormula();
          }}
        >
          <input
            aria-label="Column name"
            value={formula.name}
            onChange={(e) => setFormula({ ...formula, name: e.target.value })}
            className="h-8 w-44 rounded-md border border-border bg-bg px-2 font-semibold"
          />
          <span aria-hidden className="pt-1.5 font-mono">
            =
          </span>
          <FormulaInput
            label="Formula"
            value={formula.formula}
            onChange={(text) => setFormula({ ...formula, formula: text })}
            names={names}
            onSubmit={saveFormula}
            placeholder='[Price] * [Quantity]   or   IF([Sales] > 100, "High", "Low")'
            autoFocus
          />
          <Button type="submit" size="sm" className="h-8" disabled={!formula.name.trim() || !formula.formula.trim()}>
            Save
          </Button>
          <Button variant="ghost" size="sm" className="h-8" onClick={() => setFormula(null)}>
            Cancel
          </Button>
        </form>
      )}
      <div className="flex min-h-0 flex-1">
        <TablesPane />
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-3 border-b border-border bg-surface px-3 py-1.5">
            <h2 className="truncate font-semibold">{dataset.name}</h2>
            <span className="text-xs text-text-muted">{saved ? "" : last ? "Preview of the changes" : `After step ${at + 1} of ${steps.length}`}</span>
            <form
              role="search"
              className="ml-auto flex items-center gap-1"
              onSubmit={(event) => {
                event.preventDefault();
                setSearch(String(new FormData(event.currentTarget).get("search") ?? "").trim());
                setOffset(0);
                setRows([]);
              }}
            >
              <input
                name="search"
                type="search"
                aria-label="Search the rows"
                placeholder="Search the rows"
                className="h-7 w-48 rounded-md border border-border bg-bg px-2 text-xs"
              />
              <Button type="submit" variant="ghost" size="sm" aria-label="Search">
                <Search size={14} aria-hidden />
              </Button>
            </form>
          </div>
          {page.error ? (
            <div role="alert" className="flex flex-col items-start gap-2 p-4 text-danger-text">
              {page.error.message}
              {!saved && at >= 0 && (
                <Button variant="secondary" size="sm" onClick={() => change(steps.filter((_, i) => i !== at), at - 1 < 0 ? -1 : at - 1)}>
                  Remove step {at + 1}
                </Button>
              )}
            </div>
          ) : page.data ? (
            <DataGrid
              label={`Rows of ${dataset.name}`}
              page={page.data}
              offset={offset}
              selected={chosen}
              onSelect={(name) => {
                setColumn(name === column ? null : name);
                setRows([]);
              }}
              rows={rows}
              // The numbers of a search are not the positions in the table.
              onRows={full || search ? undefined : setRows}
              onDelete={full ? undefined : () => (rows.length > 0 ? removeRows() : chosen && add({ op: "drop", columns: [chosen] }))}
              menu={full ? undefined : columnMenu}
            />
          ) : (
            <p className="p-4 text-text-muted">Loading rows…</p>
          )}
          <div className="flex items-center gap-2 border-t border-border bg-surface px-3 py-1 text-xs text-text-muted">
            <span>
              {total === 0
                ? "0 rows"
                : `Rows ${(offset + 1).toLocaleString("en")}–${Math.min(offset + PAGE, total).toLocaleString("en")} of ${total.toLocaleString("en")}`}
              {" · "}
              {names.length} columns
            </span>
            <Button variant="ghost" size="sm" className="ml-auto" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
              Previous
            </Button>
            <Button variant="ghost" size="sm" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>
              Next
            </Button>
          </div>
        </div>
        <aside aria-label="Query settings" className="flex w-64 shrink-0 flex-col border-l border-border bg-surface">
          <div className="flex items-center px-3 py-2">
            <h2 className="font-semibold">Applied steps</h2>
            <Button variant="ghost" size="sm" className="ml-2" disabled={full} title="Show all the steps, with a search" onClick={() => ask("filter")}>
              <Plus size={12} aria-hidden />
              Add step
            </Button>
            <VersionHistory dataset={dataset} versions={versions} />
          </div>
          <ol aria-label="Applied steps" className="min-h-0 flex-1 overflow-y-auto px-1.5 text-xs">
            <StepRow active={at === -1} label={line.base.opaque ? `Version ${line.base.version_number}` : "Source"} onShow={() => showStep(-1)} />
            {steps.map((step, index) => (
              <StepRow
                key={index}
                active={index === at}
                label={describe(step, tableNames)}
                onShow={() => showStep(index === steps.length - 1 ? null : index)}
                onEdit={() =>
                  step.op === "add_column"
                    ? (showStep(index - 1), setFormula({ name: step.name, formula: step.formula, index }))
                    : (showStep(index - 1), setDialog({ op: step.op, index }))
                }
                onRemove={() =>
                  change(
                    steps.filter((_, i) => i !== index),
                    index - 1 === steps.length - 2 ? null : index - 1,
                  )
                }
              />
            ))}
          </ol>
          {full && <p className="px-3 text-xs text-text-muted">A table can have a maximum of {MAX_STEPS} steps.</p>}
          {draft && (
            <div role="status" className="flex flex-col gap-2 border-t border-border bg-accent-soft p-3 text-xs">
              {busy
                ? "Datara applies the steps…"
                : isStaleDraft(dataset.id)
                  ? "The table changed after you made these steps. They would replace the newer steps."
                  : "The report uses the saved data. Apply the steps to change it."}
              <div className="flex flex-wrap gap-2">
                {isStaleDraft(dataset.id) && (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => keepDraft(dataset.id)}>
                    Replace them with mine
                  </Button>
                )}
                <Button size="sm" disabled={busy || isStaleDraft(dataset.id)} onClick={() => applyDraft(dataset.id, line.base.id)}>
                  Apply changes
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => change(line.steps, null)}>
                  Discard
                </Button>
              </div>
            </div>
          )}
          <section aria-label="Measures" className="max-h-48 overflow-y-auto border-t border-border px-3 py-2 text-xs">
            <h2 className="mb-1 font-semibold">Measures</h2>
            {model.doc.measures.filter((m) => m.dataset === dataset.id).length === 0 && <p className="text-text-muted">This table has no measures.</p>}
            <ul>
              {model.doc.measures
                .filter((m) => m.dataset === dataset.id)
                .map((m) => (
                  <li key={m.name} className="group flex items-center gap-1">
                    <button
                      type="button"
                      title={m.formula}
                      className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-1 text-left hover:bg-surface-raised"
                      onClick={() => setMeasure({ name: m.name, dataset: m.dataset })}
                    >
                      <Sigma size={12} aria-hidden className="shrink-0 text-accent-text" />
                      <span className="truncate">{m.name}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove the measure ${m.name}`}
                      className="rounded p-1 text-text-muted opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      onClick={() => model.change((doc) => ({ ...doc, measures: doc.measures.filter((x) => x.name !== m.name) }))}
                    >
                      <X size={12} aria-hidden />
                    </button>
                  </li>
                ))}
            </ul>
          </section>
        </aside>
      </div>
      <StatusBar projectId={project.id}>
        <span>{dataset.source.original_path ?? `From ${dataset.source.original_name}`}</span>
      </StatusBar>

      {dialog && (
        <Dialog open onOpenChange={(open) => !open && setDialog(null)}>
          <DialogContent title={dialog.index === undefined ? OPS[dialog.op] : `Edit step ${dialog.index + 1}`} size="lg">
            {page.isPlaceholderData ? (
              // The rows of another step can have other columns.
              <p role="status">Reading the columns…</p>
            ) : dialog.op === "split" || dialog.op === "split_rows" ? (
              <SplitForm
                datasetId={dataset.id}
                versionId={versionId}
                steps={shown}
                columns={{ texts: columns.filter((c) => c.data_type === "String").map((c) => c.name), all: names }}
                column={dialog.column}
                initial={dialog.index === undefined ? undefined : steps[dialog.index]}
                onSubmit={saveStep}
              />
            ) : (
            <StepForm
              columns={columns}
              source={{ datasetId: dataset.id, versionId, steps: shown, name: dataset.name }}
              datasets={datasets.filter((d) => d.id !== dataset.id).map((d) => ({ id: d.id, name: d.name }))}
              op={dialog.op}
              column={dialog.column}
              initial={dialog.index === undefined ? undefined : steps[dialog.index]}
              submitLabel={dialog.index === undefined ? "Add step" : "Save step"}
              onAdd={saveStep}
              onOp={(op) => setDialog({ ...dialog, op })}
            />
            )}
          </DialogContent>
        </Dialog>
      )}
      {parting && <SplitTableDialog dataset={dataset} onClose={() => setParting(false)} />}
      {rules && <RulesDialog dataset={dataset} onClose={() => setRules(false)} />}
      {dictionary && (
        <DictionaryDialog
          dataset={dataset}
          steps={line.steps}
          baseId={line.base.id}
          onStep={(step) => {
            add(step);
            setDictionary(false);
          }}
          onClose={() => setDictionary(false)}
        />
      )}
      {values !== null && (
        <ValuesDialog
          datasetId={dataset.id}
          versionId={versionId}
          steps={shown}
          column={values}
          onClose={() => setValues(null)}
          onApply={(step) => {
            add(step);
            setValues(null);
          }}
        />
      )}
    </>
  );
}

function StepRow({
  active,
  label,
  onShow,
  onEdit,
  onRemove,
}: {
  active: boolean;
  label: string;
  onShow: () => void;
  onEdit?: () => void;
  onRemove?: () => void;
}) {
  const icon = "rounded p-1 text-text-muted opacity-0 group-hover:opacity-100 hover:text-text focus-visible:opacity-100";
  return (
    <li className={cn("group flex items-center rounded-md", active ? "bg-accent-soft font-medium" : "hover:bg-surface-raised")}>
      <button type="button" title={label} aria-current={active ? "step" : undefined} onClick={onShow} onDoubleClick={onEdit} className="min-w-0 flex-1 truncate px-2 py-1.5 text-left">
        {label}
      </button>
      {onEdit && (
        <button type="button" aria-label={`Edit: ${label}`} title="Edit" className={icon} onClick={onEdit}>
          <Pencil size={12} aria-hidden />
        </button>
      )}
      {onRemove && (
        <button type="button" aria-label={`Remove: ${label}`} title="Remove" className={icon} onClick={onRemove}>
          <X size={12} aria-hidden />
        </button>
      )}
    </li>
  );
}

function ValuesDialog({
  datasetId,
  versionId,
  steps,
  column,
  onApply,
  onClose,
}: {
  datasetId: string;
  versionId: string | null;
  steps: Step[];
  column: string;
  onApply: (step: Step) => void;
  onClose: () => void;
}) {
  const { values, more, error, loading } = useValues(datasetId, column, steps, versionId);
  // `null` keeps all values.
  const [selected, setSelected] = useState<(string | null)[] | null>(null);
  const kept = selected ?? values.map((v) => v.value);
  const removed = values.map((v) => v.value).filter((v) => !kept.includes(v));
  // A short list of removed values also keeps the values that a refresh adds, and the values out of the list.
  const exclude = more || removed.length < kept.length;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title={`Select the values of ${column}`}>
        {error && (
          <p role="alert" className="text-danger-text">
            {error}
          </p>
        )}
        {loading ? <p className="text-text-muted">Reading the values…</p> : <ValuePicker values={values} selected={kept} onChange={setSelected} more={more} />}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={kept.length === 0 || removed.length === 0}
            onClick={() => onApply({ op: "filter", column, condition: exclude ? "not_in" : "in", values: exclude ? removed : kept })}
          >
            Filter
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The saved versions of a table. The user can go back to each of them. */
function VersionHistory({ dataset, versions }: { dataset: DatasetDetail; versions: Version[] }) {
  const { notify, setDraft } = useWorkspace();
  const apply = useApplyRecipe(dataset.project_id);
  return (
    <Popover
      label="Version history"
      align="end"
      className="max-h-96 w-80 overflow-y-auto"
      trigger={
        <button type="button" aria-label="Version history" title="Version history" className="ml-auto rounded p-1 text-text-muted hover:bg-surface-raised">
          <History size={14} aria-hidden />
        </button>
      }
    >
      <h3 className="mb-2 font-semibold">Version history</h3>
      <ol className="flex flex-col gap-1 text-xs">
        {versions.map((v, index) => (
          <li key={v.id} className="flex items-center gap-2">
            <span className="min-w-0 flex-1">
              Version {v.version_number}
              <span className="block text-text-muted">
                {v.row_count?.toLocaleString("en") ?? "?"} rows · {new Date(v.created_at).toLocaleString()}
              </span>
            </span>
            {index === 0 ? (
              <span className="text-success">Current</span>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                disabled={apply.isPending}
                aria-label={`Restore version ${v.version_number}`}
                onClick={() =>
                  apply.mutate(
                    { datasetId: dataset.id, baseVersionId: v.id, steps: [] },
                    {
                      onSuccess: () => {
                        setDraft(dataset.id, null);
                        notify({ kind: "info", text: `Datara restores version ${v.version_number}.` });
                      },
                      onError: (error) => notify({ kind: "error", text: error.message }),
                    },
                  )
                }
              >
                Restore
              </Button>
            )}
          </li>
        ))}
      </ol>
    </Popover>
  );
}
