import { Bot, ChartScatter, ClipboardCheck, FlaskConical, Lightbulb, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { cn, Select } from "../../components/ui";
import { AiAnalystCard } from "../ai/AiAnalystCard";
import { EmptyProject } from "../data/EmptyProject";
import { useVersions, type DatasetDetail, type Step } from "../datasets/api";
import { lineage } from "../datasets/lineage";
import { ProfileCard } from "../datasets/ProfileCard";
import type { Table } from "../model/doc";
import { ModelsCard } from "../models/ModelsCard";
import { newId } from "../report/doc";
import { addFinding, FINDINGS } from "../report/edit";
import { useFacts } from "../report/facts";
import { StatisticsCard } from "../statistics/StatisticsCard";
import { ResearchCard } from "../research/ResearchCard";
import { useWorkspace } from "../workspace/context";
import { StatusBar } from "../workspace/StatusBar";
import { rolesOf, type Roles } from "./roles";

export const TOOLS: { id: string; label: string; text: string; icon: LucideIcon }[] = [
  { id: "profile", label: "Profile and quality", text: "Columns, blanks, duplicates, outliers", icon: ClipboardCheck },
  { id: "research", label: "Research", text: "Hypotheses that Datara tests for you", icon: Lightbulb },
  { id: "statistics", label: "Statistics", text: "Questions, experiments, forecast", icon: ChartScatter },
  { id: "models", label: "Machine learning", text: "Predict, find segments and unusual rows", icon: FlaskConical },
  { id: "ai", label: "Ask AI", text: "Questions in your words, optional", icon: Bot },
];

const NO_STEPS: Step[] = [];

/** The steps that made the current version. A new step goes after them. */
function useAppliedSteps(datasetId: string): Step[] {
  const versions = useVersions(datasetId).data;
  return (versions && lineage(versions)?.steps) ?? NO_STEPS;
}

/** The analysis tools for one table (spec 11.20). */
export function AnalyzeView() {
  const { project, datasets, tables, tableId, selectTable, drafts, setDraft, notify, model, report } = useWorkspace();
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const [toolId, setToolId] = useState(search.get("tool") ?? "profile");
  const dataset = datasets.find((d) => d.id === tableId);
  const table = tables.find((t) => t.id === tableId);
  const facts = useFacts(table);
  if (!dataset || !table) return <EmptyProject projectId={project.id} />;

  /** Adds a step to the table. The user sees it in the Data view and applies it there. */
  function addStep(target: DatasetDetail, steps: Step[], step: Step) {
    setDraft(target.id, [...(drafts[target.id] ?? steps), step]);
    notify({ kind: "info", text: "Datara added the step. Open the Data view to see the result and to apply it." });
  }

  function addToReport(title: string, text: string) {
    report.change((doc) => addFinding(doc, title, text));
    notify({ kind: "info", text: `Datara added the result to the page ${FINDINGS} of the report.` });
  }

  /** Puts a query first, because the SQL view shows the first query. */
  function openSql(sql: string) {
    model.change((doc) => ({ ...doc, queries: [{ id: newId(), name: `Query ${doc.queries.length + 1}`, sql }, ...doc.queries] }));
    void navigate(`/projects/${project.id}/sql`);
  }

  return (
    <>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Analysis tools" className="flex w-60 shrink-0 flex-col gap-1 border-r border-border bg-surface p-2">
          <Select label="Table" compact value={dataset.id} onChange={selectTable} className="mb-2">
            {datasets.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
          {TOOLS.map((tool) => (
            <button
              key={tool.id}
              type="button"
              aria-current={tool.id === toolId ? "page" : undefined}
              onClick={() => setToolId(tool.id)}
              className={cn("flex items-center gap-3 rounded-md px-2 py-2 text-left", tool.id === toolId ? "bg-accent-soft" : "hover:bg-surface-raised")}
            >
              <tool.icon size={18} aria-hidden className="shrink-0 text-accent-text" />
              <span>
                <span className="block font-medium">{tool.label}</span>
                <span className="block text-xs text-text-muted">{tool.text}</span>
              </span>
            </button>
          ))}
        </nav>
        <div className="min-w-0 flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-5xl">
            <Tool
              key={`${dataset.id}-${dataset.version_number}`}
              id={toolId}
              dataset={dataset}
              table={table}
              // The tools also work without the facts, but they suggest no columns.
              roles={facts.isPending ? null : rolesOf(table, facts.data ?? null)}
              onStep={addStep}
              onOpenSql={openSql}
              onFinding={addToReport}
            />
          </div>
        </div>
      </div>
      <StatusBar projectId={project.id}>
        <span>
          {dataset.name} · {dataset.row_count?.toLocaleString("en")} rows
        </span>
      </StatusBar>
    </>
  );
}

function Tool({
  id,
  dataset,
  table,
  roles,
  onStep,
  onOpenSql,
  onFinding,
}: {
  id: string;
  dataset: DatasetDetail;
  table: Table;
  /** `null` while Datara reads the columns. */
  roles: Roles | null;
  onStep: (dataset: DatasetDetail, steps: Step[], step: Step) => void;
  onOpenSql: (query: string) => void;
  onFinding: (title: string, text: string) => void;
}) {
  const applied = useAppliedSteps(dataset.id);
  if (!roles && ["research", "statistics", "models"].includes(id)) return <p className="text-text-muted">Datara reads the columns…</p>;
  const props = { projectId: dataset.project_id, datasetId: dataset.id, versionId: null, steps: NO_STEPS, roles: roles as Roles, onFinding };
  switch (id) {
    case "research":
      return <ResearchCard table={table} roles={props.roles} onOpenSql={onOpenSql} onFinding={onFinding} />;
    case "statistics":
      return <StatisticsCard {...props} />;
    case "models":
      return <ModelsCard {...props} />;
    case "ai":
      return <AiAnalystCard datasetId={dataset.id} versionId={null} steps={NO_STEPS} onOpenSql={onOpenSql} onFinding={onFinding} />;
    default:
      return <ProfileCard dataset={dataset} version={null} onSuggest={(step) => onStep(dataset, applied, step)} />;
  }
}
