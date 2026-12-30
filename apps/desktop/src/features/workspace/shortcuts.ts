import { useEffect, useRef } from "react";
import { VIEWS, type ViewId } from "./views";

export type ShortcutId = "search" | "shortcuts" | "undo" | "redo" | `view:${ViewId}`;

/** Each shortcut of the workspace. The search and the list of the shortcuts read this table. An entry without `id` belongs to one view. */
export const SHORTCUTS: { id?: ShortcutId; keys: string; also?: string; text: string; group: string }[] = [
  { id: "search", keys: "Ctrl+K", text: "Search views, tables and actions", group: "Project" },
  { id: "shortcuts", keys: "?", text: "Show the keyboard shortcuts", group: "Project" },
  { id: "undo", keys: "Ctrl+Z", text: "Undo the last change of the view", group: "Project" },
  { id: "redo", keys: "Ctrl+Y", also: "Ctrl+Shift+Z", text: "Do the change again", group: "Project" },
  ...VIEWS.map((v, i) => ({ id: `view:${v.id}` as const, keys: `Ctrl+${i + 1}`, text: `Open ${v.label}`, group: "Views" })),
  { keys: "Delete", text: "Remove the selected rows or the selected column", group: "Data" },
  { keys: "Ctrl+C", text: "Copy the selected visuals", group: "Report" },
  { keys: "Ctrl+X", text: "Cut the selected visuals", group: "Report" },
  { keys: "Ctrl+V", text: "Paste the visuals", group: "Report" },
  { keys: "Ctrl+D", text: "Duplicate the selected visuals", group: "Report" },
  { keys: "Ctrl+A", text: "Select all the visuals of the page", group: "Report" },
  { keys: "Arrow keys", text: "Move the selected visuals", group: "Report" },
];

export const keysOf = (id: ShortcutId) => SHORTCUTS.find((s) => s.id === id)?.keys;

const NO_TEXT = ["checkbox", "radio", "button", "submit", "range", "color", "file"];

/** `true` if the keys write in the element: a field, a list or the code editor. */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const field = target.closest("input, textarea, select, [contenteditable]");
  return field !== null && !(field instanceof HTMLInputElement && NO_TEXT.includes(field.type));
}

/** The shortcut of a key, or `null`. */
export function shortcutOf(event: KeyboardEvent): ShortcutId | null {
  if (event.altKey || event.metaKey) return null;
  // The key `?` needs Shift on most keyboards.
  const keys = event.key === "?" && !event.ctrlKey ? "?" : `${event.ctrlKey ? "Ctrl+" : ""}${event.shiftKey ? "Shift+" : ""}${event.key.toUpperCase()}`;
  return SHORTCUTS.find((s) => s.id && (s.keys === keys || s.also === keys))?.id ?? null;
}

/** Runs the shortcuts, except while the user types or while a dialog is open. */
export function useShortcuts(run: (id: ShortcutId) => void) {
  const last = useRef(run);
  useEffect(() => {
    last.current = run;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const id = shortcutOf(event);
      if (!id || event.defaultPrevented || isTyping(event.target) || document.querySelector('[role="dialog"][data-state="open"]')) return;
      event.preventDefault();
      last.current(id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
