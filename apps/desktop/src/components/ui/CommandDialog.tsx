import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Search, type LucideIcon } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { findItems } from "../../lib/search";
import { cn } from "./cn";

export type Command = {
  id: string;
  label: string;
  group: string;
  icon?: LucideIcon;
  /** The keys that do the same. */
  keys?: string;
  /** More words that find the command. */
  words?: string;
  run: () => void;
};

const MAX_SHOWN = 60;

/** A search of commands that works only with the keyboard: a combobox with its list. */
export function CommandDialog({ open, onClose, title, commands }: { open: boolean; onClose: () => void; title: string; commands: Command[] }) {
  /** The dialog gives the focus back when it closes, but the command can open another dialog or another view. */
  const chosen = useRef<Command | null>(null);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/60" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            const command = chosen.current;
            chosen.current = null;
            if (!command) return;
            event.preventDefault();
            command.run();
          }}
          className="fixed top-[12vh] left-1/2 z-40 flex max-h-[70vh] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-xl"
        >
          <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
          <Results
            title={title}
            commands={commands}
            onChoose={(command) => {
              chosen.current = command;
              onClose();
            }}
          />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function Results({ title, commands, onChoose }: { title: string; commands: Command[]; onChoose: (command: Command) => void }) {
  const id = useId();
  const [search, setSearch] = useState("");
  const [at, setAt] = useState(0);
  const found = findItems(commands, search, (c) => ({ label: c.label, more: `${c.group} ${c.words ?? ""}` })).slice(0, MAX_SHOWN);
  const groups = [...new Set(found.map((c) => c.group))];
  // The list shows the groups together, so the arrows follow the same order.
  const list = groups.flatMap((group) => found.filter((c) => c.group === group));
  const active = list[Math.min(at, list.length - 1)];
  const optionId = (command: Command) => `${id}-${command.id}`;

  const move = (next: number) => {
    const index = (next + list.length) % list.length;
    setAt(index);
    document.getElementById(optionId(list[index]))?.scrollIntoView?.({ block: "nearest" });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (list.length === 0) return;
    if (event.key === "ArrowDown") move(at + 1);
    else if (event.key === "ArrowUp") move(at - 1);
    else if (event.key === "PageDown") move(Math.min(at + 8, list.length - 1));
    else if (event.key === "PageUp") move(Math.max(at - 8, 0));
    else if (event.key === "Enter") onChoose(active);
    else return;
    event.preventDefault();
  };

  return (
    <>
      <div className="flex items-center gap-2.5 border-b border-border px-4">
        <Search size={16} aria-hidden className="shrink-0 text-text-muted" />
        <input
          autoFocus
          role="combobox"
          aria-label={title}
          aria-expanded
          aria-controls={`${id}-list`}
          aria-activedescendant={active && optionId(active)}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          placeholder={title}
          className="h-12 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-text-muted"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setAt(0);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <div id={`${id}-list`} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {groups.map((group) => (
          <div key={group} role="group" aria-label={group}>
            <p aria-hidden className="px-2.5 pt-2 pb-1 text-[11px] font-semibold text-text-muted">
              {group}
            </p>
            {list
              .filter((c) => c.group === group)
              .map((command) => (
                <div
                  key={command.id}
                  id={optionId(command)}
                  role="option"
                  aria-selected={command === active}
                  onMouseMove={() => command !== active && setAt(list.indexOf(command))}
                  onClick={() => onChoose(command)}
                  className={cn("flex min-h-8 cursor-default items-center gap-2.5 rounded-md px-2.5 py-1.5", command === active && "bg-accent-soft")}
                >
                  {command.icon ? <command.icon size={15} aria-hidden className="shrink-0 text-text-muted" /> : <span className="w-[15px] shrink-0" />}
                  <span className="min-w-0 flex-1 truncate">{command.label}</span>
                  {command.keys && <Keys keys={command.keys} />}
                </div>
              ))}
          </div>
        ))}
      </div>
      <p role="status" className={list.length === 0 ? "px-4 pb-4 text-text-muted" : "sr-only"}>
        {list.length === 0 ? "Nothing has these words." : `${list.length} ${list.length === 1 ? "result" : "results"}`}
      </p>
      <p aria-hidden className="flex gap-4 border-t border-border px-4 py-2 text-xs text-text-muted">
        <span>↑ ↓ to move</span>
        <span>Enter to open</span>
        <span>Esc to close</span>
      </p>
    </>
  );
}

/** The keys of a shortcut. */
export function Keys({ keys }: { keys: string }) {
  return <kbd className="shrink-0 rounded border border-border bg-surface-raised px-1.5 py-px font-sans text-[11px] text-text-muted">{keys}</kbd>;
}
