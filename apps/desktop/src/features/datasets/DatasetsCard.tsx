import { open } from "@tauri-apps/plugin-dialog";
import { Table2, Upload } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Button, Card } from "../../components/ui";
import { usePlugins } from "../plugins/api";
import { useDatasets } from "./api";
import { ImportDialog } from "./ImportDialog";

// Keep in sync with BUILT_IN_EXTENSIONS in crates/domain/src/plugin.rs.
const FILE_TYPES = ["csv", "tsv", "xlsx", "xls", "parquet", "sqlite", "sqlite3", "db"];

export function DatasetsCard({ projectId }: { projectId: string }) {
  const datasets = useDatasets(projectId);
  const plugins = usePlugins();
  const [path, setPath] = useState<string | null>(null);

  async function selectFile() {
    const selected = await open({
      multiple: false,
      directory: false,
      filters: [{ name: "Data files", extensions: [...FILE_TYPES, ...(plugins.data ?? []).flatMap((p) => p.extensions)] }],
    });
    setPath(selected);
  }

  return (
    <Card
      title="Datasets"
      description={datasets.isSuccess ? `${datasets.data.length} in total` : undefined}
    >
      <div className="flex flex-col gap-4">
        <div>
          <Button variant="secondary" onClick={() => void selectFile()}>
            <Upload size={14} aria-hidden />
            Import file
          </Button>
        </div>
        {datasets.isError && (
          <p role="alert" className="text-danger-text">
            {datasets.error.message}
          </p>
        )}
        {datasets.isSuccess && datasets.data.length === 0 && (
          <p className="text-text-muted">No datasets yet. Import a file to start, for example CSV, Excel, Parquet or SQLite.</p>
        )}
        {datasets.isSuccess && datasets.data.length > 0 && (
          <ul className="-mx-2 flex flex-col">
            {datasets.data.map((dataset) => (
              <li key={dataset.id}>
                <Link
                  to={`/projects/${projectId}/datasets/${dataset.id}`}
                  className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-surface-raised"
                >
                  <Table2 size={16} aria-hidden className="shrink-0 text-text-muted" />
                  <span className="truncate font-medium">{dataset.name}</span>
                  <span className="text-text-muted">
                    {dataset.row_count ?? "?"} rows · {dataset.column_count} columns
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ImportDialog projectId={projectId} path={path} onClose={() => setPath(null)} />
    </Card>
  );
}
