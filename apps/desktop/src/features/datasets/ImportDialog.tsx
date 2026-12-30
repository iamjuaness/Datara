import { useState } from "react";
import { Button, Dialog, DialogClose, DialogContent, TextField } from "../../components/ui";
import { importFound, isDatabase, isJson, isText, isWorkbook, isZip, useImportDataset, useLayout, usePreview, useSheets, type Area, type ImportOptions, type Preview } from "./api";
import { typeName } from "./steps";
import { TablePicker, type Tables } from "./TablePicker";
import { ZipForm } from "./ZipForm";

/** The texts that mean "no value" in most public datasets. */
const NULL_VALUES = ["NA", "N/A", "NaN", "nan", "null", "NULL", "None", "#N/A", "?"];

const defaultOptions: ImportOptions = {
  delimiter: "",
  hasHeader: true,
  decimalComma: false,
  nullValues: NULL_VALUES,
  sheetName: null,
  area: null,
};

const WHOLE_FILE: Area = { first_row: 1, last_row: null, first_column: 1, last_column: null, header_rows: 1 };

export type ImportDialogProps = {
  projectId: string;
  /** The file that the user selected. `null` closes the dialog. */
  path: string | null;
  /** The web address of the file. */
  address?: string;
  /** The files that wait after this one. */
  waiting?: string[];
  /** Gets the files that the user selected in a ZIP file. */
  onFiles?: (paths: string[]) => void;
  /** All the files that wait are imported. */
  onAll?: () => void;
  onClose: () => void;
};

const NO_FILES: string[] = [];

export function ImportDialog({ projectId, path, address, waiting = NO_FILES, onFiles, onAll, onClose }: ImportDialogProps) {
  return (
    <Dialog open={path !== null} onOpenChange={(open) => !open && onClose()}>
      {path !== null && isZip(path) && (
        <DialogContent title="Import a ZIP file" description={path} size="lg">
          <ZipForm projectId={projectId} path={path} onFiles={(paths) => onFiles?.(paths)} />
        </DialogContent>
      )}
      {path !== null && !isZip(path) && (
        <DialogContent title="Import file" description={address ?? path} size="lg">
          <ImportForm projectId={projectId} path={path} address={address} waiting={waiting} onDone={onClose} onAll={onAll ?? onClose} />
        </DialogContent>
      )}
    </Dialog>
  );
}

type ImportFormProps = { projectId: string; path: string; address?: string; waiting: string[]; onDone: () => void; onAll: () => void };

function ImportForm({ projectId, path, address, waiting, onDone, onAll }: ImportFormProps) {
  const [options, setAllOptions] = useState(defaultOptions);
  // `undefined` uses the tables that Datara found. `null` reads the whole file.
  const [choice, setChoice] = useState<Tables | null | undefined>();
  const workbook = isWorkbook(path);
  const database = isDatabase(path);
  const sheets = useSheets(path);
  const lists = isJson(path) && (sheets.data?.length ?? 0) > 1;
  const layout = useLayout(path, options);
  const found = layout.data && {
    list: (layout.data.tables.length > 0 ? layout.data.tables : [WHOLE_FILE]).map((area, index) => ({ area, on: index === 0 })),
    active: 0,
  };
  const tables = choice === undefined ? (layout.data?.clean ? null : (found ?? null)) : choice;
  const preview = usePreview(path, { ...options, area: tables?.list[tables.active].area ?? null }, !layout.isLoading);
  const importDataset = useImportDataset(projectId);
  // The files that `importRest` could not import, with the cause.
  const [failed, setFailed] = useState<string[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const error = importDataset.error ?? sheets.error ?? preview.error;
  const busy = importDataset.isPending || current !== null;
  const areas = tables ? tables.list.filter((t) => t.on).map((t) => t.area) : [null];

  function setOptions(next: ImportOptions) {
    // Another sheet or delimiter gives other cells.
    if (next.sheetName !== options.sheetName || next.delimiter !== options.delimiter) setChoice(undefined);
    setAllOptions(next);
  }
  async function importThis() {
    // An import that fails keeps the dialog open with its message.
    for (const area of areas) await importDataset.mutateAsync({ path, options: { ...options, area, address } });
  }
  async function importRest() {
    await importThis();
    const errors: string[] = [];
    for (const file of waiting) {
      setCurrent(fileName(file));
      try {
        await importFound(projectId, file, options);
      } catch (error) {
        errors.push(`${fileName(file)}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    setCurrent(null);
    if (errors.length > 0) setFailed(errors);
    else onAll();
  }

  if (failed.length > 0) {
    return (
      <div className="flex flex-col gap-4">
        <p role="alert">
          Datara did not import {failed.length} of the {waiting.length + 1} files:
        </p>
        <ul className="list-disc pl-5 text-danger-text">
          {failed.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
        <Button className="self-end" onClick={onAll}>
          Close
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {(workbook || database || lists) && (
        <div className="flex items-end gap-6">
          <label className="flex flex-col gap-1.5">
            <span className="font-medium">{database ? "Table" : lists ? "List of records" : "Sheet"}</span>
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
          {workbook && !tables && (
            <Checkbox
              label="First row is the header"
              checked={options.hasHeader}
              onChange={(hasHeader) => setOptions({ ...options, hasHeader })}
            />
          )}
        </div>
      )}
      {isText(path) && <CsvFields options={options} setOptions={setOptions} hasHeader={!tables} />}
      {tables && layout.data ? (
        <TablePicker layout={layout.data} tables={tables} onChange={setChoice} />
      ) : (
        found && (
          <button type="button" className="self-start text-accent-text underline" onClick={() => setChoice(found)}>
            Select the cells of the table
          </button>
        )
      )}

      {preview.isPending && <p className="text-text-muted">Reading the file…</p>}
      {preview.data && <PreviewTable preview={preview.data} />}
      {error && (
        <p role="alert" className="text-xs text-danger-text">
          {error.message}
        </p>
      )}

      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">{waiting.length > 0 ? "Skip this file" : "Cancel"}</Button>
        </DialogClose>
        {waiting.length > 0 && !waiting.some(isZip) && (
          <Button
            variant="secondary"
            disabled={!preview.isSuccess || busy || areas.length === 0}
            onClick={() => void importRest().catch(() => undefined)}
          >
            {current ? `Importing ${current}…` : `Import all ${waiting.length + 1} files`}
          </Button>
        )}
        <Button
          disabled={!preview.isSuccess || busy || areas.length === 0}
          onClick={() => void importThis().then(onDone, () => undefined)}
        >
          {busy ? "Importing…" : areas.length > 1 ? `Import ${areas.length} tables` : "Import"}
        </Button>
      </div>
    </div>
  );
}

const fileName = (path: string) => path.slice(Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/")) + 1);

function CsvFields({
  options,
  setOptions,
  hasHeader,
}: {
  options: ImportOptions;
  setOptions: (options: ImportOptions) => void;
  /** Shows the header option. A selected table has its own rows with names. */
  hasHeader: boolean;
}) {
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
        {hasHeader && (
          <Checkbox
            label="First row is the header"
            checked={options.hasHeader}
            onChange={(hasHeader) => setOptions({ ...options, hasHeader })}
          />
        )}
        <Checkbox
          label="Decimal comma (1,5)"
          checked={options.decimalComma}
          onChange={(decimalComma) => setOptions({ ...options, decimalComma })}
        />
      </div>
    </>
  );
}

export function Checkbox({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="accent-accent" />
      {label}
    </label>
  );
}

export function PreviewTable({ preview }: { preview: Preview }) {
  return (
    <div className="max-h-80 overflow-auto rounded-md border border-border">
      <table className="w-full border-collapse text-left text-xs">
        <caption className="sr-only">First {preview.rows.length} rows</caption>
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
