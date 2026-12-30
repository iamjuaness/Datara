import { ChartColumn, CloudDownload, Database, FileUp, Globe, House, Keyboard, Moon, NotebookPen, Redo2, RefreshCw, Save, Settings, StickyNote, Sun, Table2, TableProperties, Undo2 } from "lucide-react";
import type { Command } from "../../components/ui";
import { setTheme, type Theme } from "../../lib/theme";
import { TOOLS } from "../analyze/AnalyzeView";
import type { Workspace } from "./context";
import { keysOf } from "./shortcuts";
import { VIEWS } from "./views";

export type CommandActions = {
  go: (to: string, table?: string) => void;
  history: Pick<Workspace["report"], "undo" | "redo" | "canUndo" | "canRedo"> | null;
  theme: Theme;
  save: () => void;
  open: (dialog: "shortcuts" | "settings") => void;
};

/** What the search of a project finds. */
export function commandsOf({ datasets, report, notebook, ...workspace }: Workspace, { go, history, theme, save, open }: CommandActions): Command[] {
  const action = (id: string, label: string, icon: Command["icon"], run: () => void, more: Partial<Command> = {}): Command => ({ id, label, icon, run, group: "Actions", ...more });
  return [
    ...VIEWS.map((v): Command => ({ id: `view-${v.id}`, label: v.label, group: "Views", icon: v.icon, words: v.words, keys: keysOf(`view:${v.id}`), run: () => go(v.id) })),
    ...datasets.map((d): Command => ({ id: `table-${d.id}`, label: d.name, group: "Tables", icon: Table2, words: "table data", run: () => go("data", d.id) })),
    ...TOOLS.map((t): Command => ({ id: `tool-${t.id}`, label: t.label, group: "Analyze", icon: t.icon, words: t.text, run: () => go(`analyze?tool=${t.id}`) })),
    ...report.doc.pages.map((p): Command => ({ id: `page-${p.id}`, label: p.name, group: "Report pages", icon: ChartColumn, words: "report page", run: () => go(`report?page=${p.id}`) })),
    ...notebook.doc.notebooks.map((n): Command => ({ id: `notebook-${n.id}`, label: n.name, group: "Notebooks", icon: NotebookPen, words: "notebook", run: () => go(`notebook?notebook=${n.id}`) })),
    action("get-file", "Get data from a file", FileUp, workspace.getData, { words: "import open csv excel json parquet zip" }),
    action("get-database", "Connect to a database", Database, workspace.getDatabase, { words: "get data import postgres mysql sql server oracle" }),
    action("get-web", "Read a web address", Globe, workspace.getWeb, { words: "get data import url json google sheet" }),
    action("get-kaggle", "Get data from Kaggle", CloudDownload, workspace.getKaggle, { words: "import competition" }),
    ...(datasets.length > 0
      ? [
          action("enter", "Type or paste a table", TableProperties, workspace.enterData, { words: "get data enter" }),
          action("refresh", "Refresh all the tables", RefreshCw, workspace.refreshAll, { words: "update sources" }),
        ]
      : []),
    ...(history?.canUndo ? [action("undo", "Undo", Undo2, history.undo, { keys: keysOf("undo") })] : []),
    ...(history?.canRedo ? [action("redo", "Redo", Redo2, history.redo, { keys: keysOf("redo") })] : []),
    action("note", "Add a note to the journal", StickyNote, () => go("lab?edit=note"), { words: "write decision" }),
    action("theme", theme === "dark" ? "Use the light theme" : "Use the dark theme", theme === "dark" ? Sun : Moon, () => setTheme(theme === "dark" ? "light" : "dark"), { words: "color mode" }),
    action("save", "Save the project as a file", Save, save, { words: "copy export dtr" }),
    action("settings", "Settings", Settings, () => open("settings"), { words: "options assistant plugins theme" }),
    action("shortcuts", "Keyboard shortcuts", Keyboard, () => open("shortcuts"), { keys: keysOf("shortcuts"), words: "keys help" }),
    action("home", "Start page", House, () => window.location.assign("#/"), { words: "projects home close" }),
  ];
}
