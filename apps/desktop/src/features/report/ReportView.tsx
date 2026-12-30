import { useQueryClient } from "@tanstack/react-query";
import { save } from "@tauri-apps/plugin-dialog";
import {
  ArrowLeft,
  ClipboardPaste,
  Columns3,
  Copy,
  Database,
  FileDown,
  FilePlus2,
  Files,
  Hash,
  LayoutTemplate,
  ListFilter,
  Maximize,
  PanelRight,
  Play,
  RefreshCw,
  RectangleHorizontal,
  Scissors,
  ScrollText,
  Sigma,
  Table2,
  Target,
  Type,
  WandSparkles,
  Waypoints,
  Zap,
} from "lucide-react";
import { useCallback, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { Button, Menu, Pane, type MenuItem } from "../../components/ui";
import { dataUrlBytes, useExportPng } from "./api";
import { EmptyProject } from "../data/EmptyProject";
import { columnRef, type ModelMeasure } from "../model/doc";
import { MeasureBar, type MeasureDraft } from "../model/MeasureBar";
import { useWorkspace } from "../workspace/context";
import { Ribbon, type RibbonTab } from "../workspace/Ribbon";
import { StatusBar } from "../workspace/StatusBar";
import { Canvas, useKeys, type Zoom } from "./Canvas";
import { newId, VISUAL_KINDS, type Field, type Filter, type Page, type ReportDoc, type Visual, type VisualKind, type Well } from "./doc";
import { DragArea, type Dragged } from "./drag";
import { chartImage } from "./EChart";
import { updatePage, updateVisuals } from "./edit";
import { fetchAnswer } from "./engine";
import { EXPORTS, ExportReportDialog, type ExportMode } from "./ExportReportDialog";
import { ExportStage } from "./ExportStage";
import { addField, autoTitle, convert, defaultKind, defaultWell, fieldLabel, fieldType, newVisual, questionOf, VISUAL_NAMES } from "./fields";
import { FieldsPane } from "./FieldsPane";
import { filtersOf, type Cross } from "./filters";
import { FiltersPane, newFilter, type FilterLevel } from "./FiltersPane";
import { formatGroup, formatValue } from "./format";
import { freePlace, GRID, moved } from "./geometry";
import { addPage, duplicatePage, PageTabs } from "./PageTabs";
import { readPrior, shiftOf } from "./compare";
import { COLORS } from "./palette";
import { isNumberType, type Question } from "./query";
import { withMeasures, withPages } from "./quickReport";
import { QuickReportDialog } from "./QuickReportDialog";
import { shape } from "./shape";
import { TemplateDialog } from "./TemplateDialog";
import { AREAS, type Area } from "./templates";
import { VisualBody } from "./VisualBody";
import { VisualFrame, type FrameActions } from "./VisualFrame";
import { VISUAL_ICONS, VisualPane } from "./VisualPane";

const SIZES = {
  "16:9 (1280 × 720)": [1280, 720],
  "Large 16:9 (1920 × 1080)": [1920, 1080],
  "4:3 (960 × 720)": [960, 720],
  "Long page (1280 × 1600)": [1280, 1600],
  "A4 (794 × 1123)": [794, 1123],
} as const;

/** The visuals that the user copied. They stay when the user opens another page or project view. */
let clipboard: Visual[] = [];

/** The Report view: pages with visuals, and the Filters, Visualizations and Data panes, like Power BI. */
export function ReportView() {
  const { project, datasets, tables, model, report, drafts, getData, getDatabase, getWeb, getKaggle, enterData, refreshAll, selectTable, notify } = useWorkspace();
  const client = useQueryClient();
  const navigate = useNavigate();
  const exportPng = useExportPng();
  const { doc, change } = report;
  const [pageId, setPageId] = useState(doc.pages[0].id);
  const [chosen, setChosen] = useState<string[]>([]);
  const [cross, setCross] = useState<Cross | null>(null);
  const [zoom, setZoom] = useState<Zoom>("page");
  const [panes, setPanes] = useState({ filters: window.innerWidth >= 1500, visual: true, data: true });
  const [measure, setMeasure] = useState<MeasureDraft | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [asTables, setAsTables] = useState<string[]>([]);
  const [presenting, setPresenting] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [template, setTemplate] = useState<Area | null>(null);
  /** The mark that the user opened on another page, and the page of the mark. */
  const [opened, setOpened] = useState<{ page: string; from: string; text: string; filters: Filter[] } | null>(null);
  /** The user can change the cover before the export starts. */
  const [asking, setAsking] = useState<ExportMode | null>(null);
  const [exporting, setExporting] = useState<ExportMode | null>(null);

  // An alert opens its page with the address.
  const location = useLocation();
  const target = new URLSearchParams(location.search).get("page");
  const [followed, setFollowed] = useState<string | null>(null);
  if (target && followed !== location.key) {
    setFollowed(location.key);
    setPageId(target);
    setChosen([]);
    setCross(null);
    setFocus(null);
  }

  const page = doc.pages.find((p) => p.id === pageId) ?? doc.pages[0];
  /** The page with the filters of the mark that the user opened. The report does not keep them. */
  const shown = opened?.page === page.id ? { ...page, filters: [...page.filters, ...opened.filters] } : page;
  const selected = chosen.filter((id) => page.visuals.some((v) => v.id === id));
  const visual = selected.length === 1 ? (page.visuals.find((v) => v.id === selected[0]) ?? null) : null;
  const focused = page.visuals.find((v) => v.id === focus) ?? null;

  const edit = (update: (visual: Visual) => Visual, key?: string) => change((d) => updateVisuals(d, page.id, selected, update), key);
  const openPage = (id: string) => {
    setPageId(id);
    setChosen([]);
    setCross(null);
    setOpened(null);
  };
  /** Opens another page with only the rows of the selected mark. */
  const openMark = (id: string) => {
    if (!cross) return;
    const text = cross.filters.map((f) => `${fieldLabel(f.field)}: ${f.values.map((v) => formatValue(v, f.field.part)).join(", ")}`).join(" · ");
    const filters = [...(opened?.page === page.id ? opened.filters : []), ...cross.filters];
    openPage(id);
    setOpened({ page: id, from: page.id, text, filters });
  };

  const makePage = (update: (doc: ReportDoc, id: string) => ReportDoc) => {
    const id = newId();
    change((d) => update(d, id));
    openPage(id);
  };

  function add(next: Visual) {
    change((d) => updatePage(d, page.id, (p) => ({ ...p, visuals: [...p.visuals, next] })));
    setChosen([next.id]);
  }
  function insert(kind: VisualKind, field?: Field, point?: { x: number; y: number }) {
    const base = newVisual(kind, 0, 0);
    const place = point ? moved({ ...base, x: point.x - 20, y: point.y - 14 }, 0, 0, page) : freePlace(page, base.w, base.h);
    const next = { ...base, x: place.x, y: place.y };
    const well = field && defaultWell(next, field, tables);
    add(field && well ? addField(next, well, field, tables) : next);
  }
  /** Adds a field to a visual, or removes it from its well. */
  function toggleField(field: Field, used: boolean) {
    if (!visual) return insert(defaultKind(field, tables), field);
    if (used) {
      const same = (f: Field) => f.column === field.column && (f.measure === true) === (field.measure === true) && (f.measure || f.dataset === field.dataset);
      return edit((v) => ({ ...v, wells: Object.fromEntries(Object.entries(v.wells).map(([well, list]) => [well, list?.filter((f) => !same(f))])) }));
    }
    const well = defaultWell(visual, field, tables);
    if (well) edit((v) => addField(v, well, field, tables));
    else insert(defaultKind(field, tables), field);
  }

  function drop({ field, from }: Dragged, target: string, point: { x: number; y: number }) {
    const [kind, value = ""] = target.split(":");
    if (kind === "well" && visual) {
      const well = value as Well;
      return edit((v) => {
        const rest = from ? { ...v, wells: { ...v.wells, [from.well]: v.wells[from.well]?.filter((_, i) => i !== from.index) } } : v;
        const next = addField(rest, well, field, tables);
        // A well that does not accept the field leaves the visual as it was.
        return next === rest ? v : next;
      });
    }
    if (from) return;
    if (kind === "filter") {
      if (field.measure) return notify({ kind: "error", text: "A filter needs a column. A measure cannot filter the rows." });
      const level = value as FilterLevel;
      return setFilters(level, [...(filterLists[level] ?? []), newFilter(field, fieldType(field, tables))]);
    }
    if (kind === "visual") {
      setChosen([value]);
      const well = page.visuals.filter((v) => v.id === value).map((v) => defaultWell(v, field, tables))[0];
      if (well) change((d) => updateVisuals(d, page.id, [value], (v) => addField(v, well, field, tables)));
      return;
    }
    if (kind === "page") {
      const box = document.querySelector(`[data-page="${page.id}"]`)?.getBoundingClientRect();
      const scale = box ? box.width / page.width : 1;
      insert(defaultKind(field, tables), field, box && { x: (point.x - box.left) / scale, y: (point.y - box.top) / scale });
    }
  }

  const filterLists: Record<FilterLevel, Filter[] | null> = { visual: visual?.filters ?? null, page: page.filters, report: doc.filters };
  function setFilters(level: FilterLevel, filters: Filter[], key?: string) {
    if (level === "report") change((d) => ({ ...d, filters }), key);
    else if (level === "page") change((d) => updatePage(d, page.id, (p) => ({ ...p, filters })), key);
    else edit((v) => ({ ...v, filters }), key);
  }

  const copy = (ids: string[]) => {
    clipboard = page.visuals.filter((v) => ids.includes(v.id));
  };
  function paste(list = clipboard) {
    const copies = list.map((v) => ({ ...v, ...moved(v, GRID * 2, GRID * 2, page), id: newId() }));
    if (copies.length === 0) return;
    change((d) => updatePage(d, page.id, (p) => ({ ...p, visuals: [...p.visuals, ...copies] })));
    setChosen(copies.map((v) => v.id));
  }
  function remove(ids: string[]) {
    change((d) => updatePage(d, page.id, (p) => ({ ...p, visuals: p.visuals.filter((v) => !ids.includes(v.id)) })));
    setChosen([]);
    if (cross && ids.includes(cross.visual)) setCross(null);
  }

  async function copyData(v: Visual) {
    const question = questionOf(v, filtersOf(doc, shown, v, cross));
    if (!question) return;
    const ask = (q: Question) => fetchAnswer(client, q, { tables, model: model.doc });
    const shift = shiftOf(v, question);
    const [answer, prior] = await Promise.all([ask(question), shift && readPrior(ask, question, shift)]);
    const { groups, values } = question;
    const rows = shape(answer, v, groups, values, prior).map((row) => row.map((cell, i) => (i < groups.length && groups[i].part ? formatGroup(cell, groups[i].part) : (cell ?? ""))));
    const text = [[...groups, ...values].map(fieldLabel), ...rows].map((row) => row.join("\t")).join("\n");
    await navigator.clipboard.writeText(text);
    notify({ kind: "info", text: `Copied ${rows.length.toLocaleString("en")} rows. Paste them in Excel or in another table.` });
  }
  async function saveImage(v: Visual) {
    const element = document.querySelector<HTMLElement>(`[data-visual="${v.id}"]`);
    const theme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    const image = element && chartImage(element, COLORS[theme].surface);
    if (!image) return;
    const path = await save({ defaultPath: `${v.title || autoTitle(v) || "Chart"}.png`, filters: [{ name: "PNG image", extensions: ["png"] }] });
    if (path) await exportPng.mutateAsync({ path, bytes: dataUrlBytes(image) });
  }
  const failed = (error: unknown) => notify({ kind: "error", text: error instanceof Error ? error.message : "The action failed." });

  const actionsFor = (v: Visual): FrameActions => ({
    onFocus: () => setFocus(v.id),
    onTable: () => setAsTables((all) => (all.includes(v.id) ? all.filter((id) => id !== v.id) : [...all, v.id])),
    onCopyData: () => void copyData(v).catch(failed),
    onImage: () => void saveImage(v).catch(failed),
    onCopy: () => copy([v.id]),
    onDuplicate: () => paste([v]),
    onLayer: (to) =>
      change((d) =>
        updatePage(d, page.id, (p) => {
          const rest = p.visuals.filter((x) => x.id !== v.id);
          return { ...p, visuals: to === "front" ? [...rest, v] : [v, ...rest] };
        }),
      ),
    onDelete: () => remove([v.id]),
  });

  useKeys((event) => {
    if (exporting) return;
    if (event.key === "Escape") {
      if (focus) setFocus(null);
      else if (presenting) setPresenting(false);
      else {
        setChosen([]);
        setCross(null);
      }
      return;
    }
    if (presenting || focus) return;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const arrow = arrows[event.key];
    if (event.ctrlKey) {
      const key = event.key.toLowerCase();
      if (key === "a") setChosen(page.visuals.map((v) => v.id));
      else if (key === "c" && selected.length > 0 && !window.getSelection()?.toString()) copy(selected);
      else if (key === "x" && selected.length > 0) {
        copy(selected);
        remove(selected);
      } else if (key === "v") paste();
      else if (key === "d") paste(page.visuals.filter((v) => selected.includes(v.id)));
      else return;
    } else if (selected.length === 0) return;
    else if (event.key === "Delete" || event.key === "Backspace") remove(selected);
    else if (arrow) edit((v) => ({ ...v, ...moved(v, arrow[0] * GRID, arrow[1] * GRID, page) }), `arrow ${selected.join()}`);
    else return;
    event.preventDefault();
  });

  /** Adds the pages and the measures of a quick report or of a template. */
  const create = (pages: Page[], measures: ModelMeasure[]) => {
    model.change((d) => withMeasures(d, measures));
    change((d) => withPages(d, pages));
    openPage(pages[0].id);
    setQuickOpen(false);
    setTemplate(null);
  };

  const endExport = useCallback(() => setExporting(null), []);

  if (tables.length === 0) return <EmptyProject projectId={project.id} />;

  const kinds = (list: VisualKind[]): MenuItem[] => list.map((kind) => ({ label: VISUAL_NAMES[kind], icon: VISUAL_ICONS[kind], onSelect: () => insert(kind) }));
  const table = visual ? Object.values(visual.wells).flatMap((l) => l ?? [])[0]?.dataset : undefined;
  // The largest table has the facts, so it has the numbers of a new measure.
  const largest = datasets.reduce((a, b) => ((b.row_count ?? 0) > (a.row_count ?? 0) ? b : a));
  const home = tables.find((t) => t.id === (table ?? largest.id)) ?? tables[0];
  const newMeasure = () => setMeasure({ name: null, dataset: home.id });
  const numbers = home.columns.filter((c) => isNumberType(c.data_type)).slice(0, 30);
  const quick = (label: string, formula: (column: string) => string): MenuItem => ({
    label,
    disabled: numbers.length === 0,
    items: numbers.map((c) => ({ label: c.name, onSelect: () => setMeasure({ name: null, dataset: home.id, formula: formula(columnRef(c.name)) }) })),
  });
  const name = /^[A-Za-z_]\w*$/.test(home.name) ? home.name : `'${home.name}'`;
  const quickMeasures: MenuItem[] = [
    quick("Sum of a column", (c) => `SUM(${c})`),
    quick("Average of a column", (c) => `AVERAGE(${c})`),
    quick("Share of the total", (c) => `DIVIDE(SUM(${c}), CALCULATE(SUM(${c}), ALL(${name})))`),
    quick("Percent of a goal", (c) => `DIVIDE(SUM(${c}), 100000)`),
    { label: "Count of rows", onSelect: () => setMeasure({ name: null, dataset: home.id, formula: `COUNTROWS(${name})` }) },
  ];
  const go = (view: string) => void navigate(`/projects/${project.id}/${view}`);
  const exportItems = (Object.keys(EXPORTS) as ExportMode[]).map((mode): MenuItem => ({ label: EXPORTS[mode], onSelect: () => setAsking(mode) }));

  const templates = (Object.keys(AREAS) as Area[]).map((area): MenuItem => ({ label: AREAS[area], onSelect: () => setTemplate(area) }));

  const tabs: RibbonTab[] = [
    {
      name: "Home",
      groups: [
        {
          name: "Clipboard",
          items: [
            { label: "Paste", icon: ClipboardPaste, onClick: () => paste(), hint: "Paste the copied visuals (Ctrl+V)" },
            { label: "Copy", icon: Copy, disabled: selected.length === 0, onClick: () => copy(selected), hint: "Copy the selected visuals (Ctrl+C)" },
            {
              label: "Cut",
              icon: Scissors,
              disabled: selected.length === 0,
              onClick: () => {
                copy(selected);
                remove(selected);
              },
            },
          ],
        },
        {
          name: "Data",
          items: [
            {
              label: "Get data",
              icon: Database,
              menu: [
                { label: "Files (CSV, Excel, JSON, Parquet, SQLite)", onSelect: getData },
                { label: "Database (PostgreSQL, MySQL, SQL Server, Oracle)", onSelect: getDatabase },
                { label: "Web (address of a file, JSON service, Google sheet)", onSelect: getWeb },
                { label: "Kaggle (competition or dataset)", onSelect: getKaggle },
                { label: "Enter or paste data", onSelect: enterData },
                { label: "New table from SQL", onSelect: () => go("sql") },
              ],
            },
            { label: "Transform data", icon: Table2, onClick: () => go("data") },
            { label: "Refresh", icon: RefreshCw, onClick: refreshAll, hint: "Read all the sources again" },
          ],
        },
        {
          name: "Insert",
          items: [
            { label: "Quick report", icon: WandSparkles, onClick: () => setQuickOpen(true), hint: "Make pages with charts, filters and goals from your data" },
            { label: "Templates", icon: LayoutTemplate, menu: templates, hint: "Make the report of an area, for example sales or finance" },
            { label: "New visual", icon: VISUAL_ICONS.column, menu: kinds(VISUAL_KINDS.filter((k) => k !== "text")) },
            { label: "Goal", icon: Target, onClick: () => insert("kpi"), hint: "A KPI compares a value with its goal" },
            { label: "Slicer", icon: ListFilter, onClick: () => insert("slicer") },
            { label: "Text box", icon: Type, onClick: () => insert("text") },
          ],
        },
        {
          name: "Calculations",
          items: [
            { label: "New measure", icon: Sigma, onClick: newMeasure, hint: "Calculate a value with a DAX or Excel formula" },
            { label: "Quick measure", icon: Zap, menu: quickMeasures },
          ],
        },
        {
          name: "Share",
          items: [
            { label: "Export", icon: FileDown, menu: exportItems },
            { label: "Present", icon: Play, onClick: () => setPresenting(true), hint: "Show the report without the panes" },
          ],
        },
      ],
    },
    {
      name: "Insert",
      groups: [
        {
          name: "Pages",
          items: [
            { label: "New page", icon: FilePlus2, onClick: () => makePage(addPage) },
            { label: "Duplicate page", icon: Files, onClick: () => makePage((d, id) => duplicatePage(d, page.id, id)) },
          ],
        },
        {
          name: "Visuals",
          items: [
            { label: "Compare", icon: VISUAL_ICONS.column, menu: kinds(["column", "bar", "combo", "funnel"]) },
            { label: "Trend", icon: VISUAL_ICONS.line, menu: kinds(["line", "area"]) },
            { label: "Parts", icon: VISUAL_ICONS.pie, menu: kinds(["donut", "pie", "treemap"]) },
            { label: "Distribution", icon: VISUAL_ICONS.histogram, menu: kinds(["histogram", "boxplot", "scatter", "heatmap"]) },
            { label: "Map", icon: VISUAL_ICONS.map, onClick: () => insert("map"), hint: "Countries, or points with a latitude and a longitude" },
            { label: "Numbers", icon: Hash, menu: kinds(["card", "kpi", "gauge"]) },
            { label: "Tables", icon: VISUAL_ICONS.table, menu: kinds(["table", "matrix"]) },
          ],
        },
        {
          name: "Elements",
          items: [
            { label: "Text box", icon: Type, onClick: () => insert("text") },
            { label: "Slicer", icon: ListFilter, onClick: () => insert("slicer") },
            { label: "Smart narrative", icon: ScrollText, onClick: () => insert("insights"), hint: "Datara explains a value in sentences" },
          ],
        },
      ],
    },
    {
      name: "Modeling",
      groups: [
        { name: "Relationships", items: [{ label: "Manage relationships", icon: Waypoints, onClick: () => go("model") }] },
        {
          name: "Calculations",
          items: [
            { label: "New measure", icon: Sigma, onClick: newMeasure },
            { label: "Quick measure", icon: Zap, menu: quickMeasures },
            {
              label: "New column",
              icon: Columns3,
              onClick: () => {
                selectTable(home.id);
                go("data");
              },
              hint: "Add a column in the Data view",
            },
            { label: "New table", icon: Table2, onClick: () => go("sql"), hint: "Make a table with an SQL query" },
          ],
        },
      ],
    },
    {
      name: "View",
      groups: [
        {
          name: "Scale",
          items: [
            { label: "Fit to page", icon: Maximize, active: zoom === "page", onClick: () => setZoom("page") },
            { label: "Fit to width", icon: RectangleHorizontal, active: zoom === "width", onClick: () => setZoom("width") },
            { label: "Actual size", icon: Hash, active: zoom === "actual", onClick: () => setZoom("actual") },
          ],
        },
        {
          name: "Page",
          items: [
            {
              label: "Page size",
              icon: RectangleHorizontal,
              menu: Object.entries(SIZES).map(([label, [width, height]]) => ({
                label,
                checked: page.width === width && page.height === height,
                onSelect: () =>
                  change((d) =>
                    updatePage(d, page.id, (p) => {
                      const size = { ...p, width, height };
                      return { ...size, visuals: p.visuals.map((v) => ({ ...v, ...moved({ ...v, w: Math.min(v.w, width), h: Math.min(v.h, height) }, 0, 0, size) })) };
                    }),
                  ),
              })),
            },
          ],
        },
        {
          name: "Show panes",
          items: (
            [
              ["filters", "Filters", ListFilter],
              ["visual", "Visualizations", VISUAL_ICONS.column],
              ["data", "Data", PanelRight],
            ] as const
          ).map(([key, label, icon]) => ({ label, icon, active: panes[key], onClick: () => setPanes({ ...panes, [key]: !panes[key] }) })),
        },
        { name: "Show", items: [{ label: "Present", icon: Play, onClick: () => setPresenting(true) }] },
      ],
    },
  ];

  const others = doc.pages.filter((p) => p.id !== page.id);
  const markActions = cross && (
    <>
      {others.length > 0 && (
        <Menu items={others.map((p) => ({ label: p.name, onSelect: () => openMark(p.id) }))}>
          <button type="button" className="text-accent-text underline">
            Open the mark on another page
          </button>
        </Menu>
      )}
      <button type="button" className="text-accent-text underline" onClick={() => setCross(null)}>
        Clear the selected mark
      </button>
    </>
  );
  const from = opened?.page === page.id ? doc.pages.find((p) => p.id === opened.from) : undefined;
  const banner = opened?.page === page.id && (
    <p role="status" className="flex shrink-0 items-center gap-3 border-b border-border bg-accent-soft px-3 py-1 text-xs">
      <span className="min-w-0 truncate">
        This page shows only <strong>{opened.text}</strong>
      </span>
      {from && (
        <button type="button" className="shrink-0 text-accent-text underline" onClick={() => openPage(from.id)}>
          Back to {from.name}
        </button>
      )}
      <button type="button" className="shrink-0 text-accent-text underline" onClick={() => setOpened(null)}>
        Show all the rows
      </button>
    </p>
  );
  const canvas = (
    <Canvas
      key={page.id}
      report={doc}
      page={shown}
      zoom={presenting ? "page" : zoom}
      selected={selected}
      onSelect={setChosen}
      cross={cross}
      onCross={setCross}
      onChange={change}
      actionsFor={actionsFor}
      tables={asTables}
      readOnly={presenting}
    />
  );
  const pages = <PageTabs doc={doc} current={page.id} onSelect={openPage} onChange={change} onMake={makePage} />;

  if (presenting) {
    return (
      <div className="fixed inset-0 z-40 flex flex-col bg-bg">
        {banner}
        {canvas}
        <div className="flex h-9 shrink-0 items-center gap-1 border-t border-border bg-surface px-3 text-xs">
          {doc.pages.map((p) => (
            <Button key={p.id} size="sm" variant={p.id === page.id ? "secondary" : "ghost"} aria-pressed={p.id === page.id} onClick={() => openPage(p.id)}>
              {p.name}
            </Button>
          ))}
          {markActions}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setPresenting(false)}>
            End the presentation (Esc)
          </Button>
        </div>
      </div>
    );
  }

  const waiting = tables.filter((t) => drafts[t.id]);
  return (
    <DragArea onDrop={drop}>
      <Ribbon tabs={tabs} />
      {measure && <MeasureBar key={`${measure.name} ${measure.formula}`} draft={measure} onClose={() => setMeasure(null)} />}
      {waiting.length > 0 && (
        <p role="status" className="flex items-center gap-2 border-b border-border bg-accent-soft px-3 py-1 text-xs">
          {waiting.map((t) => t.name).join(", ")}: the report does not show the last steps yet.
          <button
            type="button"
            className="text-accent-text underline"
            onClick={() => {
              selectTable(waiting[0].id);
              go("data");
            }}
          >
            Apply them in the Data view
          </button>
        </p>
      )}
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          {banner}
          {focused ? (
            <div className="flex min-h-0 flex-1 flex-col gap-2 bg-surface-raised p-3">
              <Button variant="ghost" size="sm" className="self-start" onClick={() => setFocus(null)}>
                <ArrowLeft size={14} aria-hidden />
                Back to the report
              </Button>
              <div data-visual={focused.id} className="min-h-0 flex-1">
                <VisualFrame visual={focused}>
                  <VisualBody
                    visual={focused}
                    filters={filtersOf(doc, shown, focused, cross)}
                    asTable={asTables.includes(focused.id)}
                    onDrill={(drill) => change((d) => updateVisuals(d, page.id, [focused.id], (v) => ({ ...v, drill })), `levels ${focused.id}`)}
                  />
                </VisualFrame>
              </div>
            </div>
          ) : (
            <div className="relative flex min-h-0 flex-1 flex-col">
              {canvas}
              {page.visuals.length === 0 && (
                /* The box has the shape of the page, so the text and the buttons stay on the page in a small window. */
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center p-4">
                  <div data-testid="empty-page" style={{ aspectRatio: `${page.width} / ${page.height}` }} className="flex max-h-full w-full flex-col items-center justify-center">
                  <div className="flex max-w-md flex-col items-center gap-2 px-4 text-center">
                    <h2 className="text-lg font-semibold">Build visuals with your data</h2>
                    <p className="text-text-muted">Drag fields from the Data pane to this page, or select a visual in the Visualizations pane.</p>
                    <div className="pointer-events-auto mt-2 flex flex-wrap justify-center gap-2">
                      <Button onClick={() => setQuickOpen(true)}>
                        <WandSparkles size={16} aria-hidden />
                        Make a quick report
                      </Button>
                      <Menu items={templates}>
                        <Button variant="secondary">
                          <LayoutTemplate size={16} aria-hidden />
                          Use a template
                        </Button>
                      </Menu>
                    </div>
                  </div>
                  </div>
                </div>
              )}
            </div>
          )}
          {pages}
        </div>
        <Pane title="Filters" icon={ListFilter} width={208} open={panes.filters} onToggle={() => setPanes({ ...panes, filters: !panes.filters })}>
          <FiltersPane filters={filterLists} onChange={setFilters} />
        </Pane>
        <Pane title="Visualizations" icon={VISUAL_ICONS.column} width={224} open={panes.visual} onToggle={() => setPanes({ ...panes, visual: !panes.visual })}>
          <VisualPane
            visual={visual}
            onKind={(kind) => (visual ? edit((v) => convert(v, kind, tables)) : insert(kind))}
            onChange={edit}
            onMeasure={setMeasure}
          />
        </Pane>
        <Pane title="Data" icon={Database} width={208} open={panes.data} onToggle={() => setPanes({ ...panes, data: !panes.data })}>
          <FieldsPane visual={visual} onToggle={toggleField} onMeasure={setMeasure} />
        </Pane>
      </div>
      <StatusBar projectId={project.id}>
        <span>
          Page {doc.pages.indexOf(page) + 1} of {doc.pages.length}
        </span>
        <span>{page.visuals.length === 1 ? "1 visual" : `${page.visuals.length} visuals`}</span>
        {markActions}
      </StatusBar>
      {template && <TemplateDialog area={template} onClose={() => setTemplate(null)} onCreate={create} />}
      {quickOpen && (
        <QuickReportDialog
          onClose={() => setQuickOpen(false)}
          onCreate={create}
        />
      )}
      {asking && (
        <ExportReportDialog
          mode={asking}
          onClose={() => setAsking(null)}
          onExport={(about) => {
            change((d) => ({ ...d, about }));
            setExporting(asking);
            setAsking(null);
          }}
        />
      )}
      {exporting && <ExportStage mode={exporting} onDone={endExport} />}
    </DragArea>
  );
}
