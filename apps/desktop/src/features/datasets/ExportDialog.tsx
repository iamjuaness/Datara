import { save } from "@tauri-apps/plugin-dialog";
import { Download } from "lucide-react";
import { useState } from "react";
import { Button, Dialog, DialogClose, DialogContent, DialogTrigger } from "../../components/ui";
import { useExportDataset, type DatasetDetail, type ExportFormat, type Version } from "./api";

const FORMATS: Record<ExportFormat, string> = {
  csv: "CSV",
  parquet: "Parquet",
  xlsx: "Excel (XLSX)",
};

/** Exports the version that the Data card shows (spec 11.11). The export runs in a job. */
export function ExportDialog({ dataset, version }: { dataset: DatasetDetail; version: Version | null }) {
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<ExportFormat>("csv");
  const exportDataset = useExportDataset(dataset.project_id);
  const number = version?.version_number ?? dataset.version_number;

  async function chooseFile() {
    const path = await save({
      defaultPath: `${dataset.name}.${format}`,
      filters: [{ name: FORMATS[format], extensions: [format] }],
    });
    if (!path) return;
    exportDataset.mutate(
      { datasetId: dataset.id, versionId: version?.id ?? null, format, path },
      { onSuccess: () => setOpen(false) },
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) exportDataset.reset();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="secondary">
          <Download size={14} aria-hidden />
          Export
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Export dataset"
        description={`Write version ${number} of "${dataset.name}" to a file. The export runs in a job. The Jobs card shows its progress.`}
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
