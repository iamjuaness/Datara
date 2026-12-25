import { ChevronDown, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn, Menu, type MenuItem } from "../../components/ui";

export type RibbonItem = {
  label: string;
  icon: LucideIcon;
  onClick?: () => void;
  /** The button opens a menu with these items. */
  menu?: MenuItem[];
  disabled?: boolean;
  active?: boolean;
  /** The text of the tooltip. */
  hint?: string;
};

export type RibbonTab = { name: string; groups: { name: string; items: RibbonItem[] }[] };

/** The ribbon of a view: tabs with groups of buttons, like Power BI. */
export function Ribbon({ tabs, end }: { tabs: RibbonTab[]; end?: ReactNode }) {
  const [name, setName] = useState(tabs[0]?.name);
  const tab = tabs.find((t) => t.name === name) ?? tabs[0];
  return (
    <div className="border-b border-border bg-surface">
      <div role="tablist" aria-label="Ribbon" className="flex items-center gap-1 px-2">
        {tabs.map((t) => (
          <button
            key={t.name}
            type="button"
            role="tab"
            aria-selected={t === tab}
            onClick={() => setName(t.name)}
            className={cn(
              "border-b-2 px-3 py-1.5 text-[13px]",
              t === tab ? "border-accent font-semibold" : "border-transparent text-text-muted hover:text-text",
            )}
          >
            {t.name}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2 py-1">{end}</div>
      </div>
      <div role="tabpanel" aria-label={tab?.name} className="flex h-[74px] items-stretch overflow-x-auto px-1 pb-1">
        {tab?.groups.map((group) => (
          <div key={group.name} role="group" aria-label={group.name} className="flex flex-col border-r border-border px-1 last:border-r-0">
            <div className="flex flex-1 items-start">
              {group.items.map((item) => (
                <RibbonButton key={item.label} item={item} />
              ))}
            </div>
            <span aria-hidden className="text-center text-[10px] text-text-muted">
              {group.name}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function RibbonButton({ item }: { item: RibbonItem }) {
  const button = (
    <button
      type="button"
      title={item.hint ?? item.label}
      disabled={item.disabled}
      aria-pressed={item.active}
      onClick={item.menu ? undefined : item.onClick}
      className={cn(
        "flex h-14 min-w-14 flex-col items-center gap-1 rounded px-2 pt-1.5 text-[11px] leading-tight hover:bg-surface-raised disabled:pointer-events-none disabled:opacity-40",
        item.active && "bg-accent-soft",
      )}
    >
      <item.icon size={18} aria-hidden className="shrink-0 text-accent" />
      <span className="flex max-w-20 items-center gap-0.5 text-center">
        {item.label}
        {item.menu && <ChevronDown size={10} aria-hidden />}
      </span>
    </button>
  );
  return item.menu ? <Menu items={item.menu}>{button}</Menu> : button;
}
