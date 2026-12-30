import { CloudDownload, Database, FileUp, Globe, TableProperties, type LucideIcon } from "lucide-react";
import { useWorkspace } from "../workspace/context";

/** The places that can give data to the project. */
export function Sources() {
  const { getData, getDatabase, getWeb, getKaggle, enterData, datasets } = useWorkspace();
  const sources: { label: string; text: string; icon: LucideIcon; run: () => void }[] = [
    { label: "Get data", text: "CSV, Excel, JSON, Parquet, SQLite or ZIP", icon: FileUp, run: getData },
    { label: "Connect to a database", text: "PostgreSQL, MySQL, SQL Server or Oracle", icon: Database, run: getDatabase },
    { label: "Read a web address", text: "A file, a JSON service or a Google sheet", icon: Globe, run: getWeb },
    { label: "Get data from Kaggle", text: "A competition or a dataset", icon: CloudDownload, run: getKaggle },
    // The engine needs one table to start.
    ...(datasets.length > 0 ? [{ label: "Type or paste a table", text: "For example, the goals of each month", icon: TableProperties, run: enterData }] : []),
  ];
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-3">
      {sources.map(({ label, text, icon: Icon, run }) => (
        <li key={label}>
          <button type="button" aria-label={label} onClick={run} className="flex h-full w-full items-start gap-3 rounded-md border border-border bg-surface p-3 text-left hover:border-control-border hover:bg-surface-raised">
            <Icon size={18} aria-hidden className="mt-0.5 shrink-0 text-accent-text" />
            <span>
              <span className="block font-medium">{label}</span>
              <span className="block text-xs text-text-muted">{text}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
