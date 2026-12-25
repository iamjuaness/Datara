import { save } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import { Button, Dialog, DialogClose, DialogContent } from "../../components/ui";
import { useExportDataset, type DatasetDetail, type ExportFormat } from "./api";

const FORMATS: Record<ExportFormat, string> = {
  csv: "CSV",
  parquet: "Parquet",
  xlsx: "Excel (XLSX)",
};

/** Exports the current version of a table (spec 11.11). The export runs in a job. */
export function ExportDialog({ dataset, onClose }: { dataset: DatasetDetail; onClose: () => void }) {
  const [format, setFormat] = useState<ExportFormat>("csv");
  const exportDataset = useExportDataset(dataset.project_id);

  async function chooseFile() {
    const path = await save({
      defaultPath: `${dataset.name}.${format}`,
      filters: [{ name: FORMATS[format], extensions: [format] }],
    });
    if (!path) return;
    exportDataset.mutate({ datasetId: dataset.id, versionId: null, format, path }, { onSuccess: onClose });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title="Export table"
        description={`Write "${dataset.name}" to a file. The status bar shows the progress.`}
      >
        <fieldset className="mb-4 flex flex-col gap-2">
          <legend className="mb-1.5 font-medium">Format</legend>
          {Object.entries(FORMATS).map(([value, label]) => (
            <label key={value} className="flex items-center gap-2">
              <input
                type="radio"
                name="format"
                value={value}
                checked={format === value}
                onChange={() => setFormat(value as ExportFormat)}
              />
              {label}
            </label>
          ))}
        </fieldset>
        {format === "xlsx" && (
          <p className="mb-4 text-xs text-text-muted">An XLSX sheet holds a maximum of 1,048,575 rows.</p>
        )}
        {exportDataset.error && (
          <p role="alert" className="mb-4 text-xs text-danger-text">
            {exportDataset.error.message}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button disabled={exportDataset.isPending} onClick={() => void chooseFile()}>
            Choose file and export
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
