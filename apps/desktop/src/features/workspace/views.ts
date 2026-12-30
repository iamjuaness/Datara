import { ChartColumn, FlaskConical, ListChecks, Microscope, NotebookPen, SquareTerminal, Table2, Waypoints, Workflow, type LucideIcon } from "lucide-react";

export type ViewId = "lab" | "guide" | "data" | "model" | "flow" | "sql" | "analyze" | "notebook" | "report";
/** `group` is the phase of the analysis. The first views are for all the phases. */
export type View = { id: ViewId; label: string; icon: LucideIcon; group: "" | "Prepare" | "Analyze" | "Conclude"; /** More words for the search. */ words: string };

/** The views of a project in the order of the navigation. The position gives the number of the shortcut. */
export const VIEWS: View[] = [
  { id: "lab", label: "Lab", icon: Microscope, group: "", words: "start journal question state next actions notes" },
  { id: "guide", label: "Guide", icon: ListChecks, group: "", words: "steps help clean explore" },
  { id: "data", label: "Data", icon: Table2, group: "Prepare", words: "tables rows columns steps clean" },
  { id: "model", label: "Relationships", icon: Waypoints, group: "Prepare", words: "model connect keys measures" },
  { id: "flow", label: "Flow", icon: Workflow, group: "Prepare", words: "refresh schedule sources lineage" },
  { id: "sql", label: "SQL", icon: SquareTerminal, group: "Analyze", words: "query" },
  { id: "analyze", label: "Analyze", icon: FlaskConical, group: "Analyze", words: "statistics tests machine learning forecast" },
  { id: "notebook", label: "Notebook", icon: NotebookPen, group: "Analyze", words: "python code cells" },
  { id: "report", label: "Report", icon: ChartColumn, group: "Conclude", words: "charts dashboard visuals pages export" },
];
