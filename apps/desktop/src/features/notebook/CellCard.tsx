import { ArrowDown, ArrowUp, Eraser, MoreVertical, Pencil, Play, Sparkles, Square, Trash2 } from "lucide-react";
import { memo } from "react";
import { CodeEditor, type Insert, type Names } from "../../components/CodeEditor";
import { cn, Menu, type MenuItem } from "../../components/ui";
import { sourceOf, type Cell, type CellKind, type Output, type Run } from "./doc";
import { Markdown } from "./Markdown";
import { Outputs } from "./Outputs";

export const KIND: Record<CellKind, string> = { python: "Python", sql: "SQL", text: "Text" };

// Each key changes the notebook, and a cell can have many rows and a long text.
const SavedOutputs = memo(Outputs);
const Text = memo(Markdown);

const seconds = (milliseconds: number) => (milliseconds < 1000 ? `${milliseconds} ms` : `${(milliseconds / 1000).toFixed(1)} s`);

/** One cell with its code, its buttons and its outputs. */
export function CellCard({
  cell,
  number,
  selected,
  editing,
  names,
  run,
  live,
  waiting,
  started,
  onSelect,
  onChange,
  onRun,
  onRunNext,
  onStop,
  onEdit,
  onInsert,
  onMove,
  onClear,
  onExplain,
  onDelete,
}: {
  cell: Cell;
  /** The position in the notebook. */
  number: number;
  selected: boolean;
  /** A text cell shows its editor. */
  editing: boolean;
  names: Names;
  run: Run | undefined;
  /** The outputs while the cell runs. */
  live: Output[] | null;
  waiting: boolean;
  /** `false` before the first cell starts Python. */
  started: boolean;
  onSelect: () => void;
  onChange: (part: Partial<Cell>, key?: string) => void;
  onRun: () => void;
  onRunNext: () => void;
  onStop: () => void;
  onEdit: (editing: boolean) => void;
  onInsert: (insert: Insert) => void;
  onMove: (by: -1 | 1) => void;
  onClear: () => void;
  onExplain: () => void;
  onDelete: () => void;
}) {
  const label = `Cell ${number}`;
  const code = cell.kind !== "text";
  const outputs = live ?? run?.outputs ?? [];
  const old = !live && run !== undefined && run.source !== sourceOf(cell);
  const items: MenuItem[] = [
    ...(["python", "sql", "text"] as const).filter((k) => k !== cell.kind).map((kind) => ({ label: `Change to ${KIND[kind]}`, onSelect: () => onChange({ kind }) })),
    "separator",
    { label: "Move up", icon: ArrowUp, onSelect: () => onMove(-1) },
    { label: "Move down", icon: ArrowDown, onSelect: () => onMove(1) },
    ...(run?.ok && run.outputs.some((o) => o.type !== "image") ? [{ label: "Explain with AI…", icon: Sparkles, onSelect: onExplain }] : []),
    ...(run ? [{ label: "Clear the output", icon: Eraser, onSelect: onClear }] : []),
    "separator",
    { label: "Delete the cell", icon: Trash2, danger: true, onSelect: onDelete },
  ];
  const button = "rounded p-1 text-text-muted hover:bg-surface-raised hover:text-text";
  return (
    <section
      aria-label={label}
      onFocus={onSelect}
      onClick={onSelect}
      className={cn("rounded-md border bg-surface", selected ? "border-accent" : "border-border")}
    >
      <div className="flex items-center gap-2 border-b border-border px-2 py-1 text-xs text-text-muted">
        {code &&
          (live ? (
            <button type="button" aria-label={`Stop ${label}`} title="Stop" className={button} onClick={onStop}>
              <Square size={14} aria-hidden className="fill-danger text-danger" />
            </button>
          ) : (
            <button type="button" aria-label={`Run ${label}`} title="Run (Ctrl+Enter)" className={button} onClick={onRun}>
              <Play size={14} aria-hidden className="fill-accent text-accent-text" />
            </button>
          ))}
        <span className="font-medium">{KIND[cell.kind]}</span>
        {cell.kind === "sql" && (
          <label className="flex items-center gap-1.5">
            Rows in the variable
            <input
              value={cell.variable}
              spellCheck={false}
              className="w-32 rounded border border-border bg-bg px-1.5 py-0.5 font-mono text-text"
              onChange={(e) => onChange({ variable: e.target.value }, `variable ${cell.id}`)}
            />
          </label>
        )}
        <span role="status" className={cn("ml-auto", run && !run.ok && !live && "text-danger-text", old && "text-warning")}>
          {live ? (started ? "Running…" : "Starting Python. The first time, Datara downloads its packages.") : waiting ? "Waiting" : old ? "The code changed after this output" : run ? `${run.number ? `Run ${run.number}` : "The assistant ran this cell"} · ${seconds(run.milliseconds)}` : ""}
        </span>
        {!code && !editing && (
          <button type="button" aria-label={`Edit ${label}`} title="Edit" className={button} onClick={() => onEdit(true)}>
            <Pencil size={14} aria-hidden />
          </button>
        )}
        <Menu items={items} align="end">
          <button type="button" aria-label={`Actions for ${label}`} className={button}>
            <MoreVertical size={14} aria-hidden />
          </button>
        </Menu>
      </div>
      {cell.kind !== "text" ? (
        <CodeEditor
          key={cell.kind}
          label={`Code of ${label.toLowerCase()}`}
          language={cell.kind}
          value={cell.source}
          names={names}
          onChange={(source) => onChange({ source }, `cell ${cell.id}`)}
          onRun={onRun}
          onRunNext={onRunNext}
          onInsert={onInsert}
          autoFocus={editing}
          className="py-1"
        />
      ) : editing ? (
        <textarea
          aria-label={`Text of ${label.toLowerCase()}`}
          autoFocus
          value={cell.source}
          placeholder="Write a text. You can use Markdown: # Title, **bold**, - list"
          className="field-sizing-content min-h-20 w-full resize-none bg-transparent p-3 font-mono text-[13px] outline-none"
          onChange={(e) => onChange({ source: e.target.value }, `cell ${cell.id}`)}
          onKeyDown={(e) => {
            if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.shiftKey))) {
              e.preventDefault();
              onEdit(false);
            }
          }}
        />
      ) : (
        <div className="px-4 py-3" onDoubleClick={() => onEdit(true)}>
          {cell.source.trim() ? <Text source={cell.source} /> : <p className="text-text-muted">An empty text. Select Edit to write in it.</p>}
        </div>
      )}
      {code && outputs.length > 0 && (
        <div role="region" aria-label={`Output of ${label.toLowerCase()}`} className={cn("flex flex-col gap-2 border-t border-border px-4 py-3", old && "opacity-60")}>
          <SavedOutputs outputs={outputs} />
        </div>
      )}
    </section>
  );
}
