import { save } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import { Button, Dialog, DialogClose, DialogContent } from "../../components/ui";
import { EXPORT_FORMATS, useExportDataset, type DatasetDetail, type ExportFormat } from "./api";

/** Exports the current version of a table (spec 11.11). The export runs in a job. */
export function ExportDialog({ dataset, onClose }: { dataset: DatasetDetail; onClose: () => void }) {
  const [format, setFormat] = useState<ExportFormat>("csv");
  const exportDataset = useExportDataset(dataset.project_id);

  async function chooseFile() {
    const path = await save({
      defaultPath: `${dataset.name}.${format}`,
      filters: [{ name: EXPORT_FORMATS[format], extensions: [format] }],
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
        <fieldset className="mb-4 grid grid-cols-2 gap-2">
          <legend className="mb-1.5 font-medium">Format</legend>
          {Object.entries(EXPORT_FORMATS).map(([value, label]) => (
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
        {format === "dta" && (
          <p className="mb-4 text-xs text-text-muted">SPSS and SAS also open Stata files. A column name has a maximum of 32 characters.</p>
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
