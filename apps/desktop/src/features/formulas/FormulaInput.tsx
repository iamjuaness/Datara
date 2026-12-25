import { Sigma } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { Button, cn } from "../../components/ui";
import { FUNCTION_GROUPS } from "./functions";
import { suggest } from "./suggest";

/**
 * A formula box with a list that completes functions and column names, and a list of all functions (spec 11.20).
 * Enter calls `onSubmit`. Shift+Enter makes a new line.
 */
export function FormulaInput({
  label,
  value,
  onChange,
  names,
  onSubmit,
  placeholder,
  autoFocus,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** The columns and measures that the formula can use. */
  names: string[];
  onSubmit?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  className?: string;
}) {
  const id = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [browse, setBrowse] = useState(false);
  const items = open ? suggest(value, caret, names) : [];
  const current = Math.min(active, items.length - 1);

  function write(text: string, position: number) {
    onChange(text);
    setOpen(false);
    setCaret(position);
    // The caret moves after React writes the new value.
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(position, position);
    });
  }

  function accept(index: number) {
    const item = items[index];
    if (!item) return;
    write(value.slice(0, item.start) + item.insert + value.slice(caret), item.start + item.insert.length);
  }

  function insert(text: string) {
    write(value.slice(0, caret) + text + value.slice(caret), caret + text.length);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (items.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const by = event.key === "ArrowDown" ? 1 : -1;
        setActive((current + by + items.length) % items.length);
        return;
      }
      if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey)) {
        event.preventDefault();
        accept(current);
        return;
      }
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey && onSubmit) {
      event.preventDefault();
      onSubmit();
    }
  }

  return (
    <div className={cn("relative flex min-w-0 flex-1 flex-col gap-1", className)}>
      <div className="flex items-start gap-1">
        <textarea
          ref={ref}
          aria-label={label}
          role="combobox"
          aria-expanded={items.length > 0}
          aria-controls={`${id}-list`}
          aria-activedescendant={items.length > 0 ? `${id}-${current}` : undefined}
          aria-autocomplete="list"
          rows={Math.min(8, Math.max(1, value.split("\n").length))}
          spellCheck={false}
          autoFocus={autoFocus}
          value={value}
          placeholder={placeholder}
          onChange={(e) => {
            onChange(e.target.value);
            setCaret(e.target.selectionStart);
            setOpen(true);
            setActive(0);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
          onBlur={() => setOpen(false)}
          className="min-w-0 flex-1 resize-none rounded-md border border-border bg-bg px-2.5 py-1.5 font-mono text-[13px] text-text placeholder:text-text-muted"
        />
        <Button
          variant="ghost"
          size="sm"
          className="h-8 px-2"
          aria-label="Function list"
          title="Function list"
          aria-expanded={browse}
          onClick={() => setBrowse(!browse)}
        >
          <Sigma size={15} aria-hidden />
        </Button>
      </div>
      {items.length > 0 && (
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label="Suggestions"
          className="absolute top-full left-0 z-30 mt-1 w-full max-w-lg overflow-hidden rounded-md border border-border bg-surface py-1 shadow-lg"
        >
          {items.map((item, index) => (
            <li
              key={`${item.detail}-${item.label}`}
              id={`${id}-${index}`}
              role="option"
              aria-selected={index === current}
              // The mouse press must not move the focus out of the box.
              onMouseDown={(e) => {
                e.preventDefault();
                accept(index);
              }}
              className={cn("flex cursor-pointer gap-3 px-3 py-1", index === current && "bg-surface-raised")}
            >
              <span className="shrink-0 font-mono">{item.label}</span>
              <span className="truncate text-text-muted">{item.detail}</span>
            </li>
          ))}
        </ul>
      )}
      {browse && (
        <div className="max-h-64 overflow-y-auto rounded-md border border-border bg-surface p-2" aria-label="Functions">
          {FUNCTION_GROUPS.map(({ group, functions }) => (
            <details key={group}>
              <summary className="cursor-pointer py-1 font-medium">{group}</summary>
              <ul>
                {functions.map((f) => (
                  <li key={f.syntax}>
                    <button
                      type="button"
                      className="flex w-full flex-col rounded px-2 py-1 text-left hover:bg-surface-raised"
                      onClick={() => insert(f.syntax)}
                    >
                      <span className="font-mono text-xs">{f.syntax}</span>
                      <span className="text-xs text-text-muted">{f.text}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
