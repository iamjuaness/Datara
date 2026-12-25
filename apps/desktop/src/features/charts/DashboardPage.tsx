import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import * as echarts from "echarts/core";
import { ArrowDown, ArrowLeft, ArrowUp, FileDown, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button, Card, TextField } from "../../components/ui";
import { useDatasets } from "../datasets/api";
import { CONDITIONS, needsList, needsValue, type Condition } from "../datasets/steps";
import {
  useCharts,
  useDashboards,
  useDeleteDashboard,
  useSaveDashboard,
  useSaveReport,
  type Chart,
  type Dashboard,
  type Layout,
} from "./api";
import { ChartView } from "./ChartView";
import { dashboardSteps, moveItem } from "./dashboard";
import { reportHtml, type ReportChart } from "./report";

const SELECT = "h-9 rounded-md border border-border bg-bg px-2";

/** A grid of saved charts with a width, an order and a filter (spec 11.13). */
export function DashboardPage() {
  const { projectId = "", dashboardId = "" } = useParams();
  const dashboards = useDashboards(projectId);
  const dashboard = dashboards.data?.find((d) => d.id === dashboardId);

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <Link
        to={`/projects/${projectId}`}
        className="inline-flex w-fit items-center gap-1.5 text-text-muted hover:text-text"
      >
        <ArrowLeft size={14} aria-hidden />
        Back to project
      </Link>
      {dashboards.isError && (
        <p role="alert" className="text-danger-text">
          {dashboards.error.message}
        </p>
      )}
      {dashboards.isSuccess && !dashboard && <p className="text-text-muted">The dashboard does not exist.</p>}
      {dashboard && <DashboardView dashboard={dashboard} />}
    </div>
  );
}

function DashboardView({ dashboard }: { dashboard: Dashboard }) {
  const projectId = dashboard.project_id;
  const charts = useCharts(projectId);
  const save = useSaveDashboard(projectId);
  const remove = useDeleteDashboard(projectId);
  const navigate = useNavigate();
  const [adding, setAdding] = useState("");
  const layout = dashboard.layout;
  const byId = new Map((charts.data ?? []).map((c) => [c.id, c]));
  const free = (charts.data ?? []).filter((c) => !layout.items.some((i) => i.chart_id === c.id));

  const update = (next: Layout) => save.mutate({ id: dashboard.id, projectId, name: dashboard.name, layout: next });
  const report = useSaveReport();

  /** Saves the charts as they are on the screen, with the filter, as one HTML file. */
  async function exportReport() {
    const background = getComputedStyle(document.documentElement).getPropertyValue("--color-surface").trim();
    const shown: ReportChart[] = [];
    document.querySelectorAll<HTMLElement>('[aria-label="Dashboard charts"] > li').forEach((item) => {
      const element = item.querySelector<HTMLElement>('[role="img"]');
      const chart = element && echarts.getInstanceByDom(element);
      if (chart)
        shown.push({
          name: item.getAttribute("aria-label") ?? "",
          image: chart.getDataURL({ type: "png", pixelRatio: 2, backgroundColor: background || "#161a20" }),
        });
    });
    const filter = layout.filter;
    const notes = filter ? [`Filter: ${filter.column} ${filter.condition} ${filter.value ?? ""}`.trim()] : [];
    const path = await saveDialog({
      defaultPath: `${dashboard.name}.html`,
      filters: [{ name: "HTML report", extensions: ["html"] }],
    });
    if (path) report.mutate({ path, html: reportHtml(dashboard.name, notes, shown, new Date()) });
  }

  return (
    <>
      <header className="flex items-start justify-between gap-4">
        <h1 className="min-w-0 truncate text-2xl font-semibold tracking-tight">{dashboard.name}</h1>
        <div className="flex gap-2">
          <Button variant="secondary" disabled={report.isPending || layout.items.length === 0} onClick={() => void exportReport()}>
            <FileDown size={14} aria-hidden />
            Export report
          </Button>
          <Button
            variant="secondary"
            disabled={remove.isPending}
            onClick={() => remove.mutate(dashboard.id, { onSuccess: () => void navigate(`/projects/${projectId}`) })}
          >
            <Trash2 size={14} aria-hidden />
            Delete
          </Button>
        </div>
      </header>
      {report.isSuccess && (
        <p role="status" className="text-text-muted">
          Saved the report.
        </p>
      )}
      {report.error && (
        <p role="alert" className="text-danger-text">
          {report.error.message}
        </p>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1.5 font-medium">
          Chart
          <select className={SELECT} value={adding} onChange={(e) => setAdding(e.target.value)}>
            <option value="">Select a chart</option>
            {free.map((chart) => (
              <option key={chart.id} value={chart.id}>
                {chart.name}
              </option>
            ))}
          </select>
        </label>
        <Button
          variant="secondary"
          disabled={!adding || save.isPending}
          onClick={() => {
            update({ ...layout, items: [...layout.items, { chart_id: adding, wide: false }] });
            setAdding("");
          }}
        >
          Add chart
        </Button>
      </div>

      <FilterForm key={JSON.stringify(layout.filter)} dashboard={dashboard} charts={charts.data ?? []} onChange={update} />

      {save.error && (
        <p role="alert" className="text-danger-text">
          {save.error.message}
        </p>
      )}
      {layout.items.length === 0 && <p className="text-text-muted">No charts yet. Add a saved chart.</p>}
      <ul className="grid grid-cols-2 gap-4" aria-label="Dashboard charts">
        {layout.items.map((item, index) => {
          const chart = byId.get(item.chart_id);
          // shortcut: a deleted chart stays until the user removes it. Remove it in chart_delete if users ask.
          const name = chart?.name ?? "Deleted chart";
          return (
            <li key={item.chart_id} className={item.wide ? "col-span-2" : "col-span-2 md:col-span-1"} aria-label={name}>
              <Card title={name}>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" aria-label={`Move ${name} up`} disabled={index === 0} onClick={() => update(moveItem(layout, index, -1))}>
                    <ArrowUp size={14} aria-hidden />
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={`Move ${name} down`}
                    disabled={index === layout.items.length - 1}
                    onClick={() => update(moveItem(layout, index, 1))}
                  >
                    <ArrowDown size={14} aria-hidden />
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      update({ ...layout, items: layout.items.map((i, n) => (n === index ? { ...i, wide: !i.wide } : i)) })
                    }
                  >
                    {item.wide ? "Half width" : "Full width"}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => update({ ...layout, items: layout.items.filter((_, n) => n !== index) })}
                  >
                    Remove
                  </Button>
                </div>
                {chart ? (
                  <ChartView
                    datasetId={chart.dataset_id}
                    versionId={chart.version_id}
                    spec={chart.spec}
                    steps={dashboardSteps(chart, layout.filter)}
                    name={chart.name}
                  />
                ) : (
                  charts.isSuccess && <p className="mt-3 text-text-muted">The chart was deleted.</p>
                )}
              </Card>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** The filter of a dashboard. It applies to the charts of one dataset. */
function FilterForm({
  dashboard,
  charts,
  onChange,
}: {
  dashboard: Dashboard;
  charts: Chart[];
  onChange: (layout: Layout) => void;
}) {
  const datasets = useDatasets(dashboard.project_id);
  const filter = dashboard.layout.filter;
  const used = new Set(dashboard.layout.items.map((i) => charts.find((c) => c.id === i.chart_id)?.dataset_id));
  const choices = (datasets.data ?? []).filter((d) => used.has(d.id));
  const [datasetId, setDatasetId] = useState(filter?.dataset_id ?? "");
  const [column, setColumn] = useState(filter?.column ?? "");
  const [condition, setCondition] = useState<Condition>(filter?.condition ?? "equals");
  const [value, setValue] = useState(filter?.value ?? "");
  const shownDataset = datasetId || choices[0]?.id || "";

  function submit(event: FormEvent) {
    event.preventDefault();
    onChange({
      ...dashboard.layout,
      filter: { dataset_id: shownDataset, column: column.trim(), condition, value: needsValue(condition) ? value : null },
    });
  }

  if (choices.length === 0) return null;
  return (
    <form onSubmit={submit} aria-label="Dashboard filter" className="flex flex-wrap items-end gap-3">
      <label className="flex flex-col gap-1.5 font-medium">
        Filter dataset
        <select className={SELECT} value={shownDataset} onChange={(e) => setDatasetId(e.target.value)}>
          {choices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
      {/* shortcut: the column is free text. Offer the columns of the dataset if wrong names are frequent. */}
      <TextField label="Column" value={column} onChange={(e) => setColumn(e.target.value)} />
      <label className="flex flex-col gap-1.5 font-medium">
        Condition
        <select className={SELECT} value={condition} onChange={(e) => setCondition(e.target.value as Condition)}>
          {Object.entries(CONDITIONS).filter(([c]) => !needsList(c as Condition)).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {needsValue(condition) && <TextField label="Value" value={value} onChange={(e) => setValue(e.target.value)} />}
      <Button type="submit" variant="secondary" disabled={column.trim() === ""}>
        Apply filter
      </Button>
      {filter && (
        <Button variant="secondary" onClick={() => onChange({ ...dashboard.layout, filter: null })}>
          Clear filter
        </Button>
      )}
    </form>
  );
}
