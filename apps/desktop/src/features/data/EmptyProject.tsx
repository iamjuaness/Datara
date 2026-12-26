import { ClipboardList, Database, Globe, Upload } from "lucide-react";
import { Button } from "../../components/ui";
import { useWorkspace } from "../workspace/context";
import { StatusBar } from "../workspace/StatusBar";

/** The view of a project without data: one clear first step. */
export function EmptyProject({ projectId }: { projectId: string }) {
  const { getData, getDatabase, getWeb } = useWorkspace();
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
        <ClipboardList size={40} aria-hidden className="text-text-muted" />
        <h2 className="text-lg font-semibold">Add data to your report</h2>
        <p className="max-w-md text-text-muted">
          Select a CSV, Excel, JSON, Parquet or SQLite file, or drop files on this window. Datara makes a table for each file and finds the
          relationships.
        </p>
        <div className="flex gap-2">
          <Button onClick={getData}>
            <Upload size={16} aria-hidden />
            Get data
          </Button>
          <Button variant="secondary" onClick={getDatabase}>
            <Database size={16} aria-hidden />
            Connect to a database
          </Button>
          <Button variant="secondary" onClick={getWeb}>
            <Globe size={16} aria-hidden />
            Read a web address
          </Button>
        </div>
      </div>
      <StatusBar projectId={projectId} />
    </>
  );
}
