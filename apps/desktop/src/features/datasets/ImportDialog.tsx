import { useState } from "react";
import { Button, Dialog, DialogClose, DialogContent, TextField } from "../../components/ui";
import { isDatabase, isText, isWorkbook, useImportDataset, usePreview, useSheets, type ImportOptions, type Preview } from "./api";
import { typeName } from "./steps";

/** The texts that mean "no value" in most public datasets. */
const NULL_VALUES = ["NA", "N/A", "NaN", "nan", "null", "NULL", "None", "#N/A"];

const defaultOptions: ImportOptions = {
  delimiter: "",
  hasHeader: true,
  decimalComma: false,
  nullValues: NULL_VALUES,
  sheetName: null,
};

export type ImportDialogProps = {
  projectId: string;
  /** The file that the user selected. `null` closes the dialog. */
  path: string | null;
  onClose: () => void;
};

export function ImportDialog({ projectId, path, onClose }: ImportDialogProps) {
  return (
    <Dialog open={path !== null} onOpenChange={(open) => !open && onClose()}>
      {path !== null && (
        <DialogContent title="Import file" description={path} size="lg">
          <ImportForm projectId={projectId} path={path} onDone={onClose} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function ImportForm({ projectId, path, onDone }: { projectId: string; path: string; onDone: () => void }) {
  const [options, setOptions] = useState(defaultOptions);
  const workbook = isWorkbook(path);
  const database = isDatabase(path);
  const sheets = useSheets(path);
  const preview = usePreview(path, options);
  const importDataset = useImportDataset(projectId);
  const error = importDataset.error ?? sheets.error ?? preview.error;

  return (
    <div className="flex flex-col gap-4">
      {(workbook || database) && (
        <div className="flex items-end gap-6">
          <label className="flex flex-col gap-1.5">
            <span className="font-medium">{database ? "Table" : "Sheet"}</span>
            <select
              className="h-9 min-w-48 rounded-md border border-border bg-bg px-3 text-text"
              value={options.sheetName ?? sheets.data?.[0] ?? ""}
              disabled={!sheets.isSuccess}
              onChange={(e) => setOptions({ ...options, sheetName: e.target.value })}
            >
              {sheets.data?.map((sheet) => (
                <option key={sheet} value={sheet}>
                  {sheet}
                </option>
              ))}
            </select>
          </label>
          {workbook && (
            <Checkbox
              label="First row is the header"
              checked={options.hasHeader}
              onChange={(hasHeader) => setOptions({ ...options, hasHeader })}
            />
          )}
        </div>
      )}
      {isText(path) && <CsvFields options={options} setOptions={setOptions} />}

      {preview.isPending && <p className="text-text-muted">Reading the file…</p>}
      {preview.data && <PreviewTable preview={preview.data} />}
      {error && (
        <p role="alert" className="text-xs text-danger-text">
          {error.message}
        </p>
      )}

      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button
          disabled={!preview.isSuccess || importDataset.isPending}
          onClick={() => importDataset.mutate({ path, options }, { onSuccess: onDone })}
        >
          {importDataset.isPending ? "Importing…" : "Import"}
        </Button>
      </div>
    </div>
  );
}

function CsvFields({ options, setOptions }: { options: ImportOptions; setOptions: (options: ImportOptions) => void }) {
  const [nullText, setNullText] = useState(options.nullValues.join(", "));
  return (
    <>
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label="Delimiter"
          hint="Empty: Datara finds it."
          value={options.delimiter}
          maxLength={1}
          onChange={(e) => setOptions({ ...options, delimiter: e.target.value })}
        />
        <TextField
          label="Blank values"
          hint="Comma-separated. Empty fields are always blank."
          value={nullText}
          onChange={(e) => setNullText(e.target.value)}
          onBlur={() =>
            setOptions({ ...options, nullValues: nullText.split(",").map((v) => v.trim()).filter(Boolean) })
          }
        />
      </div>
      <div className="flex gap-6">
        <Checkbox
          label="First row is the header"
          checked={options.hasHeader}
          onChange={(hasHeader) => setOptions({ ...options, hasHeader })}
        />
        <Checkbox
          label="Decimal comma (1,5)"
          checked={options.decimalComma}
          onChange={(decimalComma) => setOptions({ ...options, decimalComma })}
        />
      </div>
    </>
  );
}

function Checkbox({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="accent-accent" />
      {label}
    </label>
  );
}

function PreviewTable({ preview }: { preview: Preview }) {
  return (
    <div className="max-h-80 overflow-auto rounded-md border border-border">
      <table className="w-full border-collapse text-left text-xs">
        <caption className="sr-only">First {preview.rows.length} rows of the file</caption>
        <thead className="sticky top-0 bg-surface-raised">
          <tr>
            {preview.columns.map((column, index) => (
              <th key={index} scope="col" className="px-3 py-2 font-medium whitespace-nowrap">
                {column.name}{" "}
                <span className="ml-1.5 font-normal text-text-muted">{typeName(column.data_type)}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {preview.rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="border-t border-border">
              {row.map((cell, cellIndex) => (
                <td key={cellIndex} className="max-w-60 truncate px-3 py-1.5 whitespace-nowrap">
                  {cell ?? <span className="text-text-muted italic">blank</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
