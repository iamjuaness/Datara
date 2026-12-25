import { createContext, useContext } from "react";
import type { DocumentState } from "../../lib/document";
import type { DatasetDetail, Step } from "../datasets/api";
import type { ModelDoc, Table } from "../model/doc";
import type { Project } from "../projects/api";
import type { ReportDoc } from "../report/doc";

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
  /** The selected table of the Data, SQL and Analyze views. */
  tableId: string | null;
  selectTable: (id: string) => void;
  /** The changed steps of each table that the user did not apply yet. */
  drafts: Record<string, Step[]>;
  setDraft: (datasetId: string, steps: Step[] | null) => void;
  /** Saves the changed steps of a table as a new version. Without `steps`, it saves the draft. */
  applyDraft: (datasetId: string, baseVersionId: string, steps?: Step[]) => void;
  /** The tables with a job that applies their steps. */
  applying: string[];
  /** Selects files and shows the import dialog. */
  getData: () => void;
  enterData: () => void;
  refreshAll: () => void;
  notify: (notice: Notice) => void;
};

export const WorkspaceContext = createContext<Workspace | null>(null);

export function useWorkspace(): Workspace {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error("useWorkspace needs a WorkspaceContext.");
  return workspace;
}
