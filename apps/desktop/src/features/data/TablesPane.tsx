import { CircleAlert, CloudUpload, Copy, Download, EllipsisVertical, Pencil, RefreshCw, SplitSquareHorizontal, Table2, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button, cn, Dialog, DialogContent, Menu, TextField } from "../../components/ui";
import { useDeleteDataset, useDeriveDataset, useRefreshDataset, useRenameDataset, useRuleResults, type DatasetDetail } from "../datasets/api";
import { ExportDialog } from "../datasets/ExportDialog";
import { SubmitDialog } from "../kaggle/SubmitDialog";
import { renameTable, withoutTable } from "../model/doc";
import { useWorkspace } from "../workspace/context";
import { SplitTableDialog } from "./SplitTableDialog";

type Action = { kind: "rename" | "delete" | "export" | "kaggle" | "split"; dataset: DatasetDetail };

/** The list of the tables of the project, with the actions of each table. */
export function TablesPane() {
  const { project, datasets, tableId, selectTable, drafts, notify, getData } = useWorkspace();
  const [action, setAction] = useState<Action | null>(null);
  const refresh = useRefreshDataset(project.id);
  const derive = useDeriveDataset(project.id);
  const failed = (error: Error) => notify({ kind: "error", text: error.message });
  const close = () => setAction(null);

  return (
    <section aria-label="Tables" className="flex w-56 shrink-0 flex-col border-r border-border bg-surface">
      <h2 className="px-3 py-2 font-semibold">Tables</h2>
      <ul className="min-h-0 flex-1 overflow-y-auto px-1.5">
        {datasets.map((d) => (
          <li
            key={d.id}
            className={cn("group flex items-center rounded-md", d.id === tableId ? "bg-accent-soft" : "hover:bg-surface-raised")}
          >
            <button
              type="button"
              aria-current={d.id === tableId ? "true" : undefined}
              onClick={() => selectTable(d.id)}
              className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left"
            >
              <Table2 size={14} aria-hidden className="shrink-0 text-text-muted" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">
                  {d.name}
                  {drafts[d.id] && <span title="This table has changes that you did not apply"> •</span>}
                </span>
                <FailedRules datasetId={d.id} />
                <span className="block text-[11px] text-text-muted">
                  {d.row_count?.toLocaleString("en") ?? "?"} rows · {d.column_count} columns
                </span>
              </span>
            </button>
            <Menu
              items={[
                { label: "Rename", icon: Pencil, onSelect: () => setAction({ kind: "rename", dataset: d }) },
                {
                  label: "Duplicate",
                  icon: Copy,
                  onSelect: () => derive.mutate({ datasetId: d.id, name: `${d.name} copy`, steps: [] }, { onError: failed }),
                },
                { label: "Split the table…", icon: SplitSquareHorizontal, onSelect: () => setAction({ kind: "split", dataset: d }) },
                { label: "Refresh", icon: RefreshCw, onSelect: () => refresh.mutate({ datasetId: d.id }, { onError: failed }) },
                ...(d.source.incremental
                  ? [
                      {
                        label: "Refresh all the rows",
                        icon: RefreshCw,
                        onSelect: () => refresh.mutate({ datasetId: d.id, complete: true }, { onError: failed }),
                      },
                    ]
                  : []),
                { label: "Export", icon: Download, onSelect: () => setAction({ kind: "export", dataset: d }) },
                { label: "Send to Kaggle", icon: CloudUpload, onSelect: () => setAction({ kind: "kaggle", dataset: d }) },
                "separator",
                { label: "Delete", icon: Trash2, danger: true, onSelect: () => setAction({ kind: "delete", dataset: d }) },
              ]}
            >
              <button
                type="button"
                aria-label={`Actions for ${d.name}`}
                className="mr-1 rounded p-1 text-text-muted opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
              >
                <EllipsisVertical size={14} aria-hidden />
              </button>
            </Menu>
          </li>
        ))}
      </ul>
      <Button variant="ghost" size="sm" className="m-2" onClick={getData}>
        Get data
      </Button>
      {action?.kind === "export" && <ExportDialog dataset={action.dataset} onClose={close} />}
      {action?.kind === "kaggle" && <SubmitDialog dataset={action.dataset} datasets={datasets} onClose={close} />}
      {action?.kind === "split" && <SplitTableDialog dataset={action.dataset} onClose={close} />}
      {action?.kind === "rename" && <RenameDialog dataset={action.dataset} onClose={close} />}
      {action?.kind === "delete" && <DeleteDialog dataset={action.dataset} onClose={close} />}
    </section>
  );
}

/** Tells that the current data of a table do not meet its quality rules. */
function FailedRules({ datasetId }: { datasetId: string }) {
  const failed = useRuleResults(datasetId).data?.filter((r) => !r.passed) ?? [];
  if (failed.length === 0) return null;
  return (
    <span className="flex items-center gap-1 text-[11px] text-danger-text" title={failed.map((r) => r.message).join("\n")}>
      <CircleAlert size={11} aria-hidden />
      {failed.length === 1 ? "1 quality rule fails" : `${failed.length} quality rules fail`}
    </span>
  );
}

function RenameDialog({ dataset, onClose }: { dataset: DatasetDetail; onClose: () => void }) {
  const { model } = useWorkspace();
  const [name, setName] = useState(dataset.name);
  const rename = useRenameDataset(dataset.project_id);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Rename table" description="Datara also changes the name in the formulas of the measures.">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            rename.mutate(
              { datasetId: dataset.id, name },
              {
                onSuccess: () => {
                  model.change((doc) => renameTable(doc, dataset.name, name.trim()));
                  onClose();
                },
              },
            );
          }}
        >
          <TextField label="Name" autoFocus value={name} error={rename.error?.message} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" className="self-end" disabled={rename.isPending || !name.trim()}>
            Rename
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({ dataset, onClose }: { dataset: DatasetDetail; onClose: () => void }) {
  const { model } = useWorkspace();
  const remove = useDeleteDataset(dataset.project_id);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title="Delete table"
        description={`Delete "${dataset.name}" with its versions, its measures and its relationships? The original file or database does not change. The visuals that use the table stop. You cannot undo this action.`}
      >
        {remove.error && (
          <p role="alert" className="mb-4 text-xs text-danger-text">
            {remove.error.message}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(dataset.id, {
                onSuccess: () => {
                  model.change((doc) => withoutTable(doc, dataset.id));
                  onClose();
                },
              })
            }
          >
            Delete table
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
