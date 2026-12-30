import { ChevronDown, Ellipsis, type LucideIcon } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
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

/** The ribbon of a view: tabs with groups of buttons, like Power BI. The groups without space go to a menu. */
export function Ribbon({ tabs, end }: { tabs: RibbonTab[]; end?: ReactNode }) {
  const [name, setName] = useState(tabs[0]?.name);
  const tab = tabs.find((t) => t.name === name) ?? tabs[0];
  const id = useId();
  const row = useRef<HTMLDivElement>(null);
  /** The number of groups that have space. */
  const [fit, setFit] = useState(Infinity);

  // A group without space wraps to the next line, which the row hides.
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    const measure = () => {
      const groups = [...element.children] as HTMLElement[];
      const wrapped = groups.findIndex((g) => g.offsetTop > groups[0].offsetTop);
      setFit(wrapped === -1 ? Infinity : wrapped);
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(element);
    return () => resize.disconnect();
  }, [tab?.name, tab?.groups.length]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const at = tabs.indexOf(tab);
    const next = { ArrowRight: (at + 1) % tabs.length, ArrowLeft: (at + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined || !(event.target instanceof HTMLElement) || event.target.role !== "tab") return;
    event.preventDefault();
    setName(tabs[next].name);
    event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next].focus();
  };

  const rest = tab?.groups.slice(fit) ?? [];
  return (
    <div className="border-b border-border bg-surface">
      <div className="flex items-center gap-1 px-2" onKeyDown={onKeyDown}>
        <div role="tablist" aria-label="Ribbon" className="flex gap-1">
          {tabs.map((t) => (
            <button
              key={t.name}
              type="button"
              role="tab"
              id={`${id}-${t.name}`}
              aria-selected={t === tab}
              aria-controls={`${id}-panel`}
              tabIndex={t === tab ? 0 : -1}
              onClick={() => setName(t.name)}
              className={cn(
                "focus-inset border-b-2 px-3 py-1.5 text-[13px]",
                t === tab ? "border-accent font-semibold" : "border-transparent text-text-muted hover:text-text",
              )}
            >
              {t.name}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2 py-1">{end}</div>
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab?.name}`} className="flex h-[74px] px-1 pb-1">
        <div ref={row} className="flex min-w-0 flex-1 flex-wrap items-stretch overflow-hidden">
          {tab?.groups.map((group, index) => (
            <div
              key={group.name}
              role="group"
              aria-label={group.name}
              className={cn("flex h-full flex-col border-r border-border px-1", index === tab.groups.length - 1 && "border-r-0", index >= fit && "invisible")}
            >
              <div className="flex flex-1 items-start">
                {group.items.map((item) => (
                  <RibbonButton key={item.label} item={item} />
                ))}
              </div>
              <span aria-hidden className="text-center text-[11px] leading-4 text-text-muted">
                {group.name}
              </span>
            </div>
          ))}
        </div>
        {rest.length > 0 && (
          <div className="flex shrink-0 items-start border-l border-border px-1">
            <Menu align="end" items={rest.flatMap((group, i) => [...(i > 0 ? ["separator" as const] : []), ...group.items.map(menuItem)])}>
              <RibbonButton item={{ label: "More", icon: Ellipsis, menu: [], hint: `More actions: ${rest.map((g) => g.name).join(", ")}` }} plain />
            </Menu>
          </div>
        )}
      </div>
    </div>
  );
}

const menuItem = ({ label, icon, onClick, menu, disabled, active }: RibbonItem): MenuItem => ({ label, icon, onSelect: onClick, items: menu, disabled, checked: active });

/** `plain` gives only the button, for a menu around it. */
function RibbonButton({ item, plain, ...props }: { item: RibbonItem; plain?: boolean } & ComponentProps<"button">) {
  const button = (
    <button
      {...props}
      type="button"
      title={item.hint ?? item.label}
      disabled={item.disabled}
      aria-pressed={item.active}
      onClick={plain ? props.onClick : item.menu ? undefined : item.onClick}
      className={cn(
        "focus-inset flex h-[54px] min-w-14 flex-col items-center gap-1 rounded px-2 pt-1.5 text-[11px] leading-tight hover:bg-surface-raised disabled:pointer-events-none disabled:opacity-40",
        item.active && "bg-accent-soft",
      )}
    >
      <item.icon size={18} aria-hidden className="shrink-0 text-accent-text" />
      <span className="flex max-w-20 items-center gap-0.5 text-center">
        {item.label}
        {item.menu && <ChevronDown size={10} aria-hidden />}
      </span>
    </button>
  );
  return item.menu && !plain ? <Menu items={item.menu}>{button}</Menu> : button;
}
