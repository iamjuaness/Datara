import { ChevronsLeft, ChevronsRight, type LucideIcon } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { cn } from "./cn";

const STEP = 16;
const key = (title: string) => `datara.pane.${title}`;

/** A pane at one side of a view. The user closes it to a strip and changes its width, like in Power BI. */
export function Pane({
  title,
  icon: Icon,
  side = "right",
  width: usual,
  min = 176,
  max = 480,
  open,
  onToggle,
  children,
}: {
  /** The title is also the name of the width that Datara keeps. */
  title: string;
  icon: LucideIcon;
  side?: "left" | "right";
  /** The first width in pixels. */
  width: number;
  min?: number;
  max?: number;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const inside = (value: number) => Math.round(Math.min(max, Math.max(min, value)));
  const [width, setWidth] = useState(() => inside(Number(localStorage.getItem(key(title))) || usual));
  /** The pointer and the width when the drag started. */
  const drag = useRef<{ x: number; width: number } | null>(null);
  const away = side === "right" ? -1 : 1;
  const change = (value: number, keep = true) => {
    setWidth(inside(value));
    if (keep) localStorage.setItem(key(title), String(inside(value)));
  };
  const [Shut, Open] = side === "right" ? [ChevronsRight, ChevronsLeft] : [ChevronsLeft, ChevronsRight];
  const edge = side === "right" ? "border-l" : "border-r";

  if (!open) {
    return (
      <button
        type="button"
        aria-label={`Open the pane ${title}`}
        aria-expanded={false}
        onClick={onToggle}
        className={cn("focus-inset flex w-8 shrink-0 flex-col items-center gap-3 border-border bg-surface py-2 text-xs font-semibold hover:bg-surface-raised", edge)}
      >
        <Open size={14} aria-hidden className="text-text-muted" />
        <span className="flex items-center gap-1.5 [writing-mode:vertical-rl]">
          <Icon size={14} aria-hidden />
          {title}
        </span>
      </button>
    );
  }
  return (
    <section aria-label={title} style={{ width }} className={cn("relative flex shrink-0 flex-col border-border bg-surface", edge)}>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={`Width of the pane ${title}`}
        aria-valuenow={width}
        aria-valuemin={min}
        aria-valuemax={max}
        tabIndex={0}
        title="Drag to change the width. Double-click for the usual width."
        className={cn("absolute inset-y-0 z-10 w-1.5 cursor-col-resize touch-none hover:bg-accent focus-visible:bg-accent focus-visible:outline-none", side === "right" ? "-left-1" : "-right-1")}
        onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX, width };
        }}
        onPointerMove={(event) => drag.current && change(drag.current.width + away * (event.clientX - drag.current.x), false)}
        onLostPointerCapture={() => {
          drag.current = null;
          change(width);
        }}
        onDoubleClick={() => change(usual)}
        onKeyDown={(event: KeyboardEvent) => {
          const next = { ArrowLeft: width - away * STEP, ArrowRight: width + away * STEP, Home: min, End: max }[event.key];
          if (next === undefined) return;
          event.preventDefault();
          event.stopPropagation();
          change(next);
        }}
      />
      <div className="flex items-center gap-1.5 py-1.5 pr-1.5 pl-3">
        <Icon size={14} aria-hidden />
        <h2 className="flex-1 font-semibold">{title}</h2>
        <button type="button" aria-label={`Close the pane ${title}`} aria-expanded onClick={onToggle} className="flex size-6 items-center justify-center rounded text-text-muted hover:bg-surface-raised">
          <Shut size={14} aria-hidden />
        </button>
      </div>
      {children}
    </section>
  );
}
