import { Bot, ChartScatter, ClipboardCheck, FlaskConical, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { cn, Select } from "../../components/ui";
import { AiAnalystCard } from "../ai/AiAnalystCard";
import { EmptyProject } from "../data/EmptyProject";
import { useVersions, type DatasetDetail, type Step } from "../datasets/api";
import { lineage } from "../datasets/lineage";
import { ProfileCard } from "../datasets/ProfileCard";
import { ModelsCard } from "../models/ModelsCard";
import { newId } from "../report/doc";
import { StatisticsCard } from "../statistics/StatisticsCard";
import { useWorkspace } from "../workspace/context";
import { StatusBar } from "../workspace/StatusBar";

const TOOLS: { id: string; label: string; text: string; icon: LucideIcon }[] = [
  { id: "profile", label: "Profile and quality", text: "Columns, blanks, duplicates, outliers", icon: ClipboardCheck },
  { id: "statistics", label: "Statistics", text: "Tests, regression, forecast", icon: ChartScatter },
  { id: "models", label: "Prediction models", text: "Train a model and predict", icon: FlaskConical },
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
  const { project, datasets, tableId, selectTable, drafts, setDraft, notify, model } = useWorkspace();
  const navigate = useNavigate();
  const [toolId, setToolId] = useState("profile");
  const dataset = datasets.find((d) => d.id === tableId);
  if (!dataset) return <EmptyProject projectId={project.id} />;

  /** Adds a step to the table. The user sees it in the Data view and applies it there. */
  function addStep(target: DatasetDetail, steps: Step[], step: Step) {
    setDraft(target.id, [...(drafts[target.id] ?? steps), step]);
    notify({ kind: "info", text: "Datara added the step. Open the Data view to see the result and to apply it." });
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
              <tool.icon size={18} aria-hidden className="shrink-0 text-accent" />
              <span>
                <span className="block font-medium">{tool.label}</span>
                <span className="block text-xs text-text-muted">{tool.text}</span>
              </span>
            </button>
          ))}
        </nav>
        <div className="min-w-0 flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-5xl">
            <Tool key={`${dataset.id}-${dataset.version_number}`} id={toolId} dataset={dataset} onStep={addStep} onOpenSql={openSql} />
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
  onStep,
  onOpenSql,
}: {
  id: string;
  dataset: DatasetDetail;
  onStep: (dataset: DatasetDetail, steps: Step[], step: Step) => void;
  onOpenSql: (query: string) => void;
}) {
  const applied = useAppliedSteps(dataset.id);
  const columns = dataset.columns.map((c) => c.name);
  const props = { projectId: dataset.project_id, datasetId: dataset.id, versionId: null, steps: NO_STEPS, columns };
  switch (id) {
    case "statistics":
      return <StatisticsCard {...props} />;
    case "models":
      return <ModelsCard {...props} />;
    case "ai":
      return <AiAnalystCard datasetId={dataset.id} versionId={null} steps={NO_STEPS} onOpenSql={onOpenSql} />;
    default:
      return <ProfileCard dataset={dataset} version={null} onSuggest={(step) => onStep(dataset, applied, step)} />;
  }
}
