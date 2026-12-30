import { createContext, useContext, type Dispatch, type SetStateAction } from "react";
import type { DocumentState } from "../../lib/document";
import type { AiWork } from "../ai/build";
import type { DatasetDetail, Step } from "../datasets/api";
import type { ModelDoc, Table } from "../model/doc";
import type { LabDoc } from "../lab/doc";
import type { NewEntry } from "../lab/journal";
import type { Origin } from "../lab/useJobJournal";
import type { Project } from "../projects/api";
import type { NotebookDoc } from "../notebook/doc";
import type { ReportDoc } from "../report/doc";
import type { Recipes } from "../report/engine";
import type { Research } from "../research/work";

export type Notice = { kind: "info" | "error"; text: string };

/** A document that the workspace already read. */
type Loaded<T> = Omit<DocumentState<T>, "doc"> & { doc: T };

export type Workspace = {
  project: Project;
  datasets: DatasetDetail[];
  /** The tables with their columns, for the query compiler. */
  tables: Table[];
  model: Loaded<ModelDoc>;
  report: Loaded<ReportDoc>;
  notebook: Loaded<NotebookDoc>;
  /** The journal, the drafts and the research. Its own undo is not for the user. */
  lab: Loaded<LabDoc>;
  /** Writes an entry in the journal. The jobs write their own entries. */
  log: (entry: NewEntry) => void;
  /** The selected table of the Data, SQL and Analyze views. */
  tableId: string | null;
  selectTable: (id: string) => void;
  /** The changed steps of each table that the user did not apply yet. The project keeps them. */
  drafts: Record<string, Step[]>;
  setDraft: (datasetId: string, steps: Step[] | null) => void;
  /** `true` if the table changed after the analyst started the draft. Datara does not apply such a draft. */
  isStaleDraft: (datasetId: string) => boolean;
  keepDraft: (datasetId: string) => void;
  /**
   * Saves the changed steps of a table as a new version. Without `steps`, it saves the draft. The result
   * is `true` when the job is complete, and `false` if it failed. `origin` tells the journal who decided
   * the steps, and why.
   */
  applyDraft: (datasetId: string, baseVersionId: string, steps?: Step[], origin?: Origin) => Promise<boolean>;
  /** The tables with a job that applies their steps. */
  applying: string[];
  /** Selects files and shows the import dialog. */
  getData: () => void;
  /** Shows the dialog of the database servers. */
  getDatabase: () => void;
  /** Shows the dialog of the web addresses. */
  getWeb: () => void;
  getKaggle: () => void;
  enterData: () => void;
  refreshAll: () => void;
  notify: (notice: Notice) => void;
  aiWork: AiWork;
  setAiWork: Dispatch<SetStateAction<AiWork>>;
  /** The research of each table. */
  research: Record<string, Research>;
  setResearch: Dispatch<SetStateAction<Record<string, Research>>>;
  /** The steps that a preview runs before each query. The project has none. */
  recipes?: Recipes;
};

export const WorkspaceContext = createContext<Workspace | null>(null);

export function useWorkspace(): Workspace {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error("useWorkspace needs a WorkspaceContext.");
  return workspace;
}
