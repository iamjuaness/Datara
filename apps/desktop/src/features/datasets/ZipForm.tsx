import { useState } from "react";
import { Button, DialogClose } from "../../components/ui";
import { useUnzip, useZipFiles } from "./api";

const size = (bytes: number) =>
  bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : bytes < 1e9 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e9).toFixed(1)} GB`;

/** Selects the files of a ZIP file to import. */
export function ZipForm({ projectId, path, onFiles }: { projectId: string; path: string; onFiles: (paths: string[]) => void }) {
  const files = useZipFiles(path);
  const unzip = useUnzip(projectId);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const names = (files.data ?? []).map((f) => f.name).filter((name) => !off.has(name));
  const error = files.error ?? unzip.error;

  function toggle(name: string) {
    const next = new Set(off);
    if (!next.delete(name)) next.add(name);
    setOff(next);
  }

  return (
    <div className="flex flex-col gap-4">
      {files.isPending && <p className="text-text-muted">Reading the file…</p>}
      {files.data && (
        <>
          <label className="flex items-center gap-2 font-medium">
            <input
              type="checkbox"
              className="accent-accent"
              checked={off.size === 0}
              onChange={() => setOff(off.size === 0 ? new Set(files.data.map((f) => f.name)) : new Set())}
            />
            All the files
          </label>
          <ul aria-label="Files of the ZIP file" className="flex max-h-80 flex-col gap-1 overflow-auto rounded-md border border-border p-3">
            {files.data.map((file) => (
              <li key={file.name}>
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="accent-accent" checked={!off.has(file.name)} onChange={() => toggle(file.name)} />
                  {file.name}
                  <span className="ml-auto text-xs text-text-muted">{size(file.size)}</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      {error && (
        <p role="alert" className="text-xs text-danger-text">
          {error.message}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button disabled={names.length === 0 || unzip.isPending} onClick={() => unzip.mutate({ path, names }, { onSuccess: onFiles })}>
          {unzip.isPending ? "Extracting…" : names.length === 1 ? "Continue with 1 file" : `Continue with ${names.length} files`}
        </Button>
      </div>
    </div>
  );
}
