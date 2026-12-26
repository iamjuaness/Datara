import { ChevronDown, ChevronRight } from "lucide-react";
import { Menu, type MenuItem } from "../../components/ui";
import type { Filter, Level, Visual } from "./doc";
import { useAnswer } from "./engine";
import { fieldLabel, openLevels, questionOf } from "./fields";
import { formatGroup } from "./format";
import { shape } from "./shape";

/** The marks that the menu lists. The user opens the others in the chart. */
const LISTED = 50;

/** The line above a chart with a hierarchy: the open levels, and a menu that opens the next one. */
export function Levels({ visual, filters, onDrill }: { visual: Visual; filters: Filter[]; onDrill?: (levels: Level[]) => void }) {
  const axis = visual.wells.axis ?? [];
  const levels = openLevels(visual);
  const question = questionOf(visual, filters);
  const { answer } = useAnswer(question);
  // A printed report shows the open levels, but not the menu.
  if (!onDrill && levels.length === 0) return null;
  const field = axis[levels.length];
  const next = axis[levels.length + 1];
  const values = question && answer && next ? [...new Set(shape(answer, visual, question.groups, question.values).map((row) => row[0]))] : [];
  const items: MenuItem[] = next
    ? [
        { label: `All: ${fieldLabel(next)}`, onSelect: () => onDrill?.([...levels, { field }]) },
        "separator",
        ...values.slice(0, LISTED).map((value): MenuItem => ({ label: `Open ${formatGroup(value, field.part)}`, onSelect: () => onDrill?.([...levels, { field, value }]) })),
      ]
    : [];
  const crumb = "max-w-40 truncate rounded px-1 hover:bg-surface-raised disabled:font-semibold disabled:text-text disabled:hover:bg-transparent";
  return (
    <nav aria-label="Levels" className="flex h-5 shrink-0 items-center gap-0.5 text-[11px] text-text-muted" onPointerDown={(e) => e.stopPropagation()}>
      {levels.length > 0 && (
        <button type="button" className={crumb} disabled={!onDrill} onClick={() => onDrill?.([])}>
          All
        </button>
      )}
      {levels.map((level, i) => (
        <span key={i} className="flex min-w-0 items-center gap-0.5">
          <ChevronRight size={11} aria-hidden className="shrink-0" />
          <button type="button" className={crumb} disabled={!onDrill || i === levels.length - 1} onClick={() => onDrill?.(levels.slice(0, i + 1))}>
            {level.value === undefined ? `All: ${fieldLabel(axis[i + 1])}` : formatGroup(level.value, level.field.part)}
          </button>
        </span>
      ))}
      {onDrill && next && (
        <Menu align="end" items={items}>
          <button type="button" title="Open the next level. You can also double-click a mark." className="ml-auto flex shrink-0 items-center gap-0.5 rounded px-1 hover:bg-surface-raised">
            Open {fieldLabel(next)}
            <ChevronDown size={11} aria-hidden />
          </button>
        </Menu>
      )}
    </nav>
  );
}
