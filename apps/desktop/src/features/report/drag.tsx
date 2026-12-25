import { createContext, useCallback, useContext, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Field, Well } from "./doc";

/** What the user drags: a field of the Data pane, or a field of a well. */
export type Dragged = { field: Field; from?: { well: Well; index: number } };

type Start = (event: PointerEvent, data: Dragged, label: string) => void;

const DragContext = createContext<Start>(() => undefined);

/** The pixels that the pointer moves before a press becomes a drag. */
const THRESHOLD = 5;

/**
 * Drag and drop with pointer events. Windows gives the HTML drag events to the file drop of the window, so the
 * browser events do not work here. An element with `data-drop` is a target, and `onDrop` gets its value.
 */
export function DragArea({ children, onDrop }: { children: ReactNode; onDrop: (data: Dragged, target: string, point: { x: number; y: number }) => void }) {
  const [ghost, setGhost] = useState<{ x: number; y: number; label: string } | null>(null);
  const drop = useRef(onDrop);
  // The listeners of a drag live longer than one render.
  // eslint-disable-next-line react-hooks/refs
  drop.current = onDrop;

  const start = useCallback<Start>((event, data, label) => {
    if (event.button !== 0) return;
    const origin = { x: event.clientX, y: event.clientY };
    let active = false;
    let over: HTMLElement | null = null;
    const mark = (next: HTMLElement | null) => {
      if (next === over) return;
      over?.removeAttribute("data-over");
      next?.setAttribute("data-over", "");
      over = next;
    };
    const move = (e: globalThis.PointerEvent) => {
      if (!active && Math.hypot(e.clientX - origin.x, e.clientY - origin.y) < THRESHOLD) return;
      active = true;
      setGhost({ x: e.clientX, y: e.clientY, label });
      mark(document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-drop]") ?? null);
    };
    const end = (e: globalThis.PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      const target = over?.dataset.drop;
      mark(null);
      setGhost(null);
      if (!active) return;
      // The click after a drag must not change the element under the pointer.
      window.addEventListener("click", (click) => click.stopPropagation(), { capture: true, once: true });
      setTimeout(() => window.dispatchEvent(new MouseEvent("click")), 0);
      if (target !== undefined && e.type === "pointerup") drop.current(data, target, { x: e.clientX, y: e.clientY });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }, []);

  return (
    <DragContext value={start}>
      {children}
      {ghost &&
        createPortal(
          <div
            className="pointer-events-none fixed z-50 rounded-md border border-accent bg-surface px-2 py-1 text-xs font-medium shadow-lg"
            style={{ left: ghost.x + 12, top: ghost.y + 8 }}
          >
            {ghost.label}
          </div>,
          document.body,
        )}
    </DragContext>
  );
}

export function useDrag(): Start {
  return useContext(DragContext);
}
