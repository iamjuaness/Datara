import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { cn } from "../../components/ui";
import type { Filter, Level, Page, ReportDoc, Visual } from "./doc";
import { updateVisuals } from "./edit";
import { crossOf, filtersOf, type Cross } from "./filters";
import { moved, resized } from "./geometry";
import type { Cell } from "./query";
import { VisualBody } from "./VisualBody";
import { VisualFrame, type FrameActions, type Handle } from "./VisualFrame";

export type Zoom = "page" | "width" | "actual";
export type ChangeReport = (update: (doc: ReportDoc) => ReportDoc, key?: string) => void;

/** The space around the page. */
const MARGIN = 16;

/** Returns one function that always calls the last version of `fn`, so a memo stays valid. */
function useStable<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const last = useRef(fn);
  useLayoutEffect(() => {
    last.current = fn;
  });
  return useCallback((...args: A) => last.current(...args), []);
}

type Motion = { ids: string[]; handle: Handle | null; dx: number; dy: number };

/** One page of the report. The user moves the visuals, changes their size and selects their marks. */
export function Canvas({
  report,
  page,
  zoom,
  selected,
  onSelect,
  cross,
  onCross,
  onChange,
  actionsFor,
  tables,
  readOnly = false,
}: {
  report: ReportDoc;
  page: Page;
  zoom: Zoom;
  selected: string[];
  onSelect: (ids: string[]) => void;
  cross: Cross | null;
  onCross: (cross: Cross | null) => void;
  onChange: ChangeReport;
  actionsFor: (visual: Visual) => FrameActions;
  /** The charts that show their numbers as a table. */
  tables: string[];
  /** `true` in the presentation: the marks and the slicers work, but the layout stays. */
  readOnly?: boolean;
}) {
  const area = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1000, h: 600 });
  const [motion, setMotion] = useState<Motion | null>(null);
  const picked = useRef<string[]>([]);

  useLayoutEffect(() => {
    const element = area.current;
    if (!element) return;
    const measure = () => element.clientWidth > 0 && setSize({ w: element.clientWidth, h: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const wide = (size.w - 2 * MARGIN) / page.width;
  const scale = zoom === "actual" ? 1 : Math.max(0.2, zoom === "width" ? wide : Math.min(wide, (size.h - 2 * MARGIN) / page.height));

  const select = (event: PointerEvent, id: string) => {
    if (event.ctrlKey || event.shiftKey) picked.current = selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id];
    else picked.current = selected.includes(id) ? selected : [id];
    if (picked.current !== selected) onSelect(picked.current);
  };

  /** Follows the pointer until the user releases it, then saves the new places as one change. */
  const begin = useStable((event: PointerEvent, id: string, handle: Handle | null) => {
    if (event.button !== 0 || (event.target as Element).closest("button, input, textarea, select, a")) return;
    const ids = handle ? [id] : picked.current;
    const boxes = page.visuals.filter((v) => ids.includes(v.id));
    if (boxes.length === 0) return;
    const start = { x: event.clientX, y: event.clientY };
    const delta = (e: globalThis.PointerEvent): Motion => {
      let [dx, dy] = [(e.clientX - start.x) / scale, (e.clientY - start.y) / scale];
      if (!handle) {
        // All selected visuals stop together at the edge of the page.
        dx = Math.min(Math.max(dx, -Math.min(...boxes.map((v) => v.x))), page.width - Math.max(...boxes.map((v) => v.x + v.w)));
        dy = Math.min(Math.max(dy, -Math.min(...boxes.map((v) => v.y))), page.height - Math.max(...boxes.map((v) => v.y + v.h)));
      }
      return { ids, handle, dx, dy };
    };
    const move = (e: globalThis.PointerEvent) => setMotion(delta(e));
    const end = (e: globalThis.PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      setMotion(null);
      const last = delta(e);
      if (e.type !== "pointerup" || Math.hypot(last.dx, last.dy) < 3) return;
      onChange((doc) => updateVisuals(doc, page.id, ids, (v) => ({ ...v, ...place(v, last, page) })));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  });
  const pick = useStable((visual: Visual, cells: Cell[]) => onCross(crossOf(cross, visual, cells)));
  const change = useStable((id: string, update: (visual: Visual) => Visual, key?: string) => onChange((doc) => updateVisuals(doc, page.id, [id], update), key));
  const drill = useStable((id: string, levels: Level[]) => {
    // The mark is in a level that the visual does not show now.
    if (cross?.visual === id) onCross(null);
    onChange((doc) => updateVisuals(doc, page.id, [id], (v) => ({ ...v, drill: levels })), `levels ${id}`);
  });
  const actions = useStable(actionsFor);
  const filters = useMemo(() => new Map(page.visuals.map((v) => [v.id, filtersOf(report, page, v, cross)])), [report, page, cross]);

  return (
    <div
      ref={area}
      data-drop="page"
      className="min-h-0 flex-1 overflow-auto bg-surface-raised data-over:outline-2 data-over:-outline-offset-2 data-over:outline-accent"
      onPointerDown={(event) => {
        if ((event.target as Element).closest("[data-visual]")) return;
        onSelect([]);
        onCross(null);
      }}
    >
      <div className="relative m-auto" style={{ width: page.width * scale, height: page.height * scale, marginBlock: MARGIN }}>
        <div
          data-page={page.id}
          className="absolute top-0 left-0 origin-top-left bg-surface shadow-md"
          style={{ width: page.width, height: page.height, transform: `scale(${scale})` }}
        >
          {page.visuals.map((visual) => {
            const box = motion?.ids.includes(visual.id) ? place(visual, motion, page) : visual;
            return (
              <div
                key={visual.id}
                data-visual={visual.id}
                data-drop={`visual:${visual.id}`}
                tabIndex={0}
                className={cn("absolute rounded-md outline-none data-over:outline-2 data-over:outline-accent", motion?.ids.includes(visual.id) && "z-10 opacity-80")}
                style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
                onPointerDownCapture={(event) => !readOnly && select(event, visual.id)}
                onFocus={(event) => !readOnly && event.currentTarget.matches(":focus-visible") && onSelect([visual.id])}
              >
                <Item
                  visual={visual}
                  filters={filters.get(visual.id) ?? []}
                  selected={!readOnly && selected.includes(visual.id)}
                  marked={cross?.visual === visual.id ? cross.cells : null}
                  asTable={tables.includes(visual.id)}
                  readOnly={readOnly}
                  begin={begin}
                  pick={pick}
                  change={change}
                  drill={drill}
                  actions={actions}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function place(visual: Visual, motion: Motion, page: Page) {
  const { x, y, w, h } = motion.handle ? resized(visual, motion.handle, motion.dx, motion.dy, page) : moved(visual, motion.dx, motion.dy, page);
  return { x, y, w, h };
}

/** The visuals without marks move when the user drags any place of them. */
const FREE = ["text", "card", "kpi", "gauge", "insights"];

const Item = memo(function Item({
  visual,
  filters,
  selected,
  marked,
  asTable,
  readOnly,
  begin,
  pick,
  change,
  drill,
  actions,
}: {
  visual: Visual;
  filters: Filter[];
  selected: boolean;
  marked: Cell[] | null;
  asTable: boolean;
  readOnly: boolean;
  begin: (event: PointerEvent, id: string, handle: Handle | null) => void;
  pick: (visual: Visual, cells: Cell[]) => void;
  change: (id: string, update: (visual: Visual) => Visual, key?: string) => void;
  drill: (id: string, levels: Level[]) => void;
  actions: (visual: Visual) => FrameActions;
}) {
  const move = readOnly ? undefined : (event: PointerEvent) => begin(event, visual.id, null);
  return (
    <VisualFrame
      visual={visual}
      selected={selected}
      asTable={asTable}
      actions={readOnly ? undefined : actions(visual)}
      onMove={move}
      onMoveBody={FREE.includes(visual.kind) ? move : undefined}
      onResize={readOnly ? undefined : (event, handle) => begin(event, visual.id, handle)}
    >
      <VisualBody
        visual={visual}
        filters={filters}
        selected={marked}
        asTable={asTable}
        onPick={(cells) => pick(visual, cells)}
        onDrill={(levels) => drill(visual.id, levels)}
        // A text box is not for the reader of a presentation, but a slicer is.
        onChange={readOnly && visual.kind !== "slicer" ? undefined : (update, key) => change(visual.id, update, key)}
      />
    </VisualFrame>
  );
});

/** Calls a function for a key outside of the text boxes, the menus and the dialogs. */
export function useKeys(onKey: (event: KeyboardEvent) => void) {
  const stable = useStable(onKey);
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      const inside = event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable], [role=menu], [role=dialog]");
      if (!inside) stable(event);
    };
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, [stable]);
}
