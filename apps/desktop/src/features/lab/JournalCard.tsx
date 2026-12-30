import {
  Ban,
  BrainCircuit,
  FileDown,
  FlaskConical,
  History,
  Lightbulb,
  ListChecks,
  PencilLine,
  RefreshCw,
  StickyNote,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { Button, Card, cn } from "../../components/ui";
import { useWorkspace } from "../workspace/context";
import { ACTORS, changeNote, KINDS, removeNote, type Entry } from "./journal";
import { useGo } from "./useGo";

const ICONS: Record<Entry["kind"], LucideIcon> = {
  applied: ListChecks,
  changed: PencilLine,
  dismissed: Ban,
  tested: FlaskConical,
  trained: BrainCircuit,
  finding: Lightbulb,
  restored: History,
  refreshed: RefreshCw,
  imported: FileDown,
  note: StickyNote,
};

const PAGE = 40;

/** `Today`, `Yesterday` or the date of an entry. */
export function dayOf(at: string, now = new Date()): string {
  const date = new Date(at);
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 86_400_000);
  return days === 0 ? "Today" : days === 1 ? "Yesterday" : date.toLocaleDateString("en", { dateStyle: "medium" });
}

/** What happened in the project, the newest entry first, with the notes of the analyst. */
export function JournalCard() {
  const { lab, log } = useWorkspace();
  const { journal } = lab.doc;
  const [filter, setFilter] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [search] = useSearchParams();
  const [writing, setWriting] = useState(search.get("edit") === "note");
  const [note, setNote] = useState("");
  const kinds = [...new Set(journal.map((e) => e.kind))];
  const actors = [...new Set(journal.map((e) => e.actor))];
  const list = journal.filter((e) => !filter || e.kind === filter || e.actor === filter).reverse();
  const visible = list.slice(0, shown);
  const days = [...new Set(visible.map((e) => dayOf(e.at)))];

  function add() {
    if (!note.trim()) return;
    log({ actor: "you", kind: "note", title: note.trim() });
    setNote("");
    setWriting(false);
  }

  return (
    <Card aria-label="Journal">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-semibold">Journal</h2>
        {journal.length > 0 && (
          <select aria-label="Show in the journal" className="h-7 rounded-md border border-border bg-surface px-1.5 text-xs" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">Everything</option>
            <optgroup label="Type">
              {kinds.map((kind) => (
                <option key={kind} value={kind}>
                  {KINDS[kind]}
                </option>
              ))}
            </optgroup>
            <optgroup label="Who">
              {actors.map((actor) => (
                <option key={actor} value={actor}>
                  {ACTORS[actor]}
                </option>
              ))}
            </optgroup>
          </select>
        )}
        {!writing && (
          <Button size="sm" variant="secondary" onClick={() => setWriting(true)}>
            <StickyNote size={14} aria-hidden />
            Add a note
          </Button>
        )}
      </div>
      {writing && (
        <NoteForm label="Note" value={note} onChange={setNote} submit="Save the note" onSubmit={add} onCancel={() => setWriting(false)} placeholder="Write a decision and its reason, or something to remember." />
      )}
      {journal.length === 0 && !writing && <p className="mt-2 text-text-muted">Datara writes here each change, test and model. Add your notes too.</p>}
      {days.map((day) => (
        <section key={day} aria-label={day} className="mt-4">
          <h3 className="mb-1 text-xs font-semibold text-text-muted">{day}</h3>
          <ol>
            {visible
              .filter((e) => dayOf(e.at) === day)
              .map((entry) => (
                <EntryRow key={entry.id} entry={entry} />
              ))}
          </ol>
        </section>
      ))}
      {list.length > shown && (
        <Button size="sm" variant="ghost" className="mt-2" onClick={() => setShown(shown + PAGE)}>
          Show older entries
        </Button>
      )}
    </Card>
  );
}

function EntryRow({ entry }: { entry: Entry }) {
  const { lab, datasets } = useWorkspace();
  const go = useGo();
  const [text, setText] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const Icon = ICONS[entry.kind];
  const note = entry.kind === "note";
  const table = datasets.find((d) => d.id === entry.dataset_id);
  const tool = entry.kind === "tested" ? "statistics" : entry.kind === "trained" ? "models" : null;
  const lines = entry.detail?.split("\n") ?? [];
  const write = (update: (journal: Entry[]) => Entry[]) => lab.change((doc) => ({ ...doc, journal: update(doc.journal) }));

  if (text !== null) {
    return (
      <li>
        <NoteForm
          label="Change the note"
          value={text}
          onChange={setText}
          submit="Save"
          onSubmit={() => {
            if (!text.trim()) return;
            write((all) => changeNote(all, entry.id, text.trim()));
            setText(null);
          }}
          onCancel={() => setText(null)}
        />
      </li>
    );
  }
  return (
    <li className="group flex gap-3 border-t border-border py-2 first:border-t-0">
      <span className={cn("mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full", note ? "bg-accent-soft text-accent-text" : "bg-surface-raised text-text-muted")}>
        <Icon size={13} aria-label={KINDS[entry.kind]} />
      </span>
      <div className="min-w-0 flex-1">
        <p className={cn("break-words whitespace-pre-wrap", !note && "font-medium")}>{entry.title}</p>
        {entry.why && <p className="text-xs text-text-muted">Reason: {entry.why}</p>}
        {lines.length > 0 && lines.length <= 3 && <p className="text-xs break-words whitespace-pre-wrap text-text-muted">{entry.detail}</p>}
        {lines.length > 3 && (
          <details className="text-xs text-text-muted">
            <summary className="w-fit cursor-default rounded py-0.5">{lines.length} details</summary>
            <p className="break-words whitespace-pre-wrap">{entry.detail}</p>
          </details>
        )}
        <p className="mt-0.5 flex min-h-6 flex-wrap items-center gap-x-3 text-xs text-text-muted">
          <span>
            {ACTORS[entry.actor]} · <time dateTime={entry.at}>{new Date(entry.at).toLocaleTimeString("en", { timeStyle: "short" })}</time>
          </span>
          {(table || tool) && (
            <button type="button" className="min-h-6 rounded text-accent-text hover:underline" onClick={() => go(tool ? `analyze?tool=${tool}` : "data", table?.id)}>
              {tool ? "See the result" : `Open ${table?.name}`}
            </button>
          )}
          {note && !deleting && (
            <>
              <button type="button" className="min-h-6 rounded text-accent-text hover:underline" onClick={() => setText(entry.title)}>
                Edit
              </button>
              <button type="button" className="min-h-6 rounded text-accent-text hover:underline" onClick={() => setDeleting(true)}>
                Delete
              </button>
            </>
          )}
          {deleting && (
            <>
              <button type="button" autoFocus className="min-h-6 rounded font-medium text-danger-text hover:underline" onClick={() => write((all) => removeNote(all, entry.id))}>
                Delete this note
              </button>
              <button type="button" className="min-h-6 rounded text-accent-text hover:underline" onClick={() => setDeleting(false)}>
                Keep it
              </button>
            </>
          )}
        </p>
      </div>
    </li>
  );
}

function NoteForm({ label, value, onChange, submit, onSubmit, onCancel, placeholder }: { label: string; value: string; onChange: (text: string) => void; submit: string; onSubmit: () => void; onCancel: () => void; placeholder?: string }) {
  return (
    <form
      className="my-2 flex flex-col gap-2 rounded-md bg-surface-raised p-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <textarea
        autoFocus
        aria-label={label}
        rows={3}
        maxLength={4000}
        placeholder={placeholder}
        className="rounded-md border border-border bg-surface px-2.5 py-1.5"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.ctrlKey) onSubmit();
          if (e.key === "Escape") onCancel();
        }}
      />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" type="submit" disabled={!value.trim()} title="Ctrl+Enter">
          {submit}
        </Button>
      </div>
    </form>
  );
}
