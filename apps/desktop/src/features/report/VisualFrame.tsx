import { Copy, CopyPlus, EllipsisVertical, FileDown, ImageDown, Maximize2, MoveDown, MoveUp, Sheet, Trash2 } from "lucide-react";
import type { PointerEvent, ReactNode } from "react";
import { cn, Menu, type MenuItem } from "../../components/ui";
import type { Visual } from "./doc";
import { autoTitle, VISUAL_NAMES } from "./fields";

export type FrameActions = {
  onFocus: () => void;
  onTable: () => void;
  onCopyData: () => void;
  onImage: () => void;
  onCopy: () => void;
  onDuplicate: () => void;
  onLayer: (to: "front" | "back") => void;
  onDelete: () => void;
};

const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
export type Handle = (typeof HANDLES)[number];

const PLACES: Record<Handle, string> = {
  nw: "-top-1 -left-1 cursor-nwse-resize",
  n: "-top-1 left-1/2 -translate-x-1/2 cursor-ns-resize",
  ne: "-top-1 -right-1 cursor-nesw-resize",
  e: "top-1/2 -right-1 -translate-y-1/2 cursor-ew-resize",
  se: "-right-1 -bottom-1 cursor-nwse-resize",
  s: "-bottom-1 left-1/2 -translate-x-1/2 cursor-ns-resize",
  sw: "-bottom-1 -left-1 cursor-nesw-resize",
  w: "top-1/2 -left-1 -translate-y-1/2 cursor-ew-resize",
};

const CHARTS = ["column", "bar", "line", "area", "combo", "pie", "donut", "treemap", "funnel", "scatter", "histogram", "boxplot", "heatmap", "map"];

/** The box of a visual on the page: title, menu and the handles that change the size. */
export function VisualFrame({
  visual,
  selected = false,
  asTable = false,
  actions,
  onMove,
  onMoveBody,
  onResize,
  children,
}: {
  visual: Visual;
  selected?: boolean;
  asTable?: boolean;
  /** Without actions, the frame is only for a reader. */
  actions?: FrameActions;
  onMove?: (event: PointerEvent<HTMLElement>) => void;
  /** Moves the visual from its content. */
  onMoveBody?: (event: PointerEvent<HTMLElement>) => void;
  onResize?: (event: PointerEvent<HTMLElement>, handle: Handle) => void;
  children: ReactNode;
}) {
  const title = visual.title === null ? "" : visual.title || autoTitle(visual);
  const plain = !(visual.options.background ?? visual.kind !== "text");
  const items: MenuItem[] = actions
    ? [
        { label: "Focus mode", icon: Maximize2, onSelect: actions.onFocus },
        ...(CHARTS.includes(visual.kind) && visual.kind !== "scatter"
          ? [{ label: "Show as a table", icon: Sheet, checked: asTable, onSelect: actions.onTable }]
          : []),
        ...(["text", "slicer", "insights"].includes(visual.kind) ? [] : [{ label: "Copy the data", icon: FileDown, onSelect: actions.onCopyData }]),
        ...(CHARTS.includes(visual.kind) && !asTable ? [{ label: "Save as an image", icon: ImageDown, onSelect: actions.onImage }] : []),
        "separator",
        { label: "Copy", icon: Copy, onSelect: actions.onCopy },
        { label: "Duplicate", icon: CopyPlus, onSelect: actions.onDuplicate },
        { label: "Bring to front", icon: MoveUp, onSelect: () => actions.onLayer("front") },
        { label: "Send to back", icon: MoveDown, onSelect: () => actions.onLayer("back") },
        "separator",
        { label: "Delete", icon: Trash2, danger: true, onSelect: actions.onDelete },
      ]
    : [];
  return (
    <section
      aria-label={title || VISUAL_NAMES[visual.kind]}
      className={cn(
        "group/visual relative flex h-full w-full flex-col",
        plain ? "rounded-sm" : "rounded-md border border-border bg-surface shadow-xs",
        selected ? "outline-2 outline-accent" : onMove && "hover:outline-1 hover:outline-accent",
      )}
    >
      <header
        onPointerDown={onMove}
        className={cn("flex shrink-0 touch-none items-center gap-1 px-2 select-none", onMove && "cursor-move", title ? "min-h-7 pt-1" : "absolute inset-x-0 -top-0 z-10 h-4")}
      >
        {title && <h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold">{title}</h3>}
        {actions && (
          <span className="ml-auto" onPointerDown={(e) => e.stopPropagation()}>
            <Menu align="end" items={items}>
              <button
                type="button"
                aria-label={`Actions for ${title || VISUAL_NAMES[visual.kind]}`}
                className={cn("rounded bg-surface p-0.5 text-text-muted hover:bg-surface-raised focus-visible:opacity-100 data-[state=open]:opacity-100", selected ? "opacity-100" : "opacity-0 group-hover/visual:opacity-100")}
              >
                <EllipsisVertical size={14} aria-hidden />
              </button>
            </Menu>
          </span>
        )}
      </header>
      <div onPointerDown={onMoveBody} className={cn("min-h-0 flex-1", onMoveBody && "cursor-move select-none", !plain && "px-2 pb-2", !title && !plain && "pt-2")}>{children}</div>
      {selected &&
        onResize &&
        HANDLES.map((handle) => (
          <span key={handle} aria-hidden onPointerDown={(e) => onResize(e, handle)} className={cn("absolute z-20 size-2.5 touch-none rounded-full border-2 border-accent bg-surface", PLACES[handle])} />
        ))}
    </section>
  );
}
