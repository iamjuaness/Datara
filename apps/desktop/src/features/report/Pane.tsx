import { ChevronsLeft, ChevronsRight, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** A pane at the right of the report. The user closes it to a strip, like in Power BI. */
export function Pane({
  title,
  icon: Icon,
  width,
  open,
  onToggle,
  children,
}: {
  title: string;
  icon: LucideIcon;
  /** A Tailwind width. */
  width: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  if (!open) {
    return (
      <button
        type="button"
        aria-label={`Open the pane ${title}`}
        aria-expanded={false}
        onClick={onToggle}
        className="flex w-8 shrink-0 flex-col items-center gap-3 border-l border-border bg-surface py-2 text-xs font-semibold hover:bg-surface-raised"
      >
        <ChevronsLeft size={14} aria-hidden className="text-text-muted" />
        <span className="flex items-center gap-1.5 [writing-mode:vertical-rl]">
          <Icon size={14} aria-hidden />
          {title}
        </span>
      </button>
    );
  }
  return (
    <section aria-label={title} className={`flex shrink-0 flex-col border-l border-border bg-surface ${width}`}>
      <div className="flex items-center gap-1.5 py-1.5 pr-1.5 pl-3">
        <Icon size={14} aria-hidden />
        <h2 className="flex-1 font-semibold">{title}</h2>
        <button type="button" aria-label={`Close the pane ${title}`} aria-expanded onClick={onToggle} className="rounded p-1 text-text-muted hover:bg-surface-raised">
          <ChevronsRight size={14} aria-hidden />
        </button>
      </div>
      {children}
    </section>
  );
}
