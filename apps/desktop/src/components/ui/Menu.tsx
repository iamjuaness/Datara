import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronRight, type LucideIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { cn } from "./cn";

export type MenuItem =
  | {
      label: string;
      icon?: LucideIcon;
      onSelect?: () => void;
      /** The items of a submenu. */
      items?: MenuItem[];
      disabled?: boolean;
      danger?: boolean;
      checked?: boolean;
    }
  | "separator";

const panel = "z-50 max-h-[70vh] min-w-44 overflow-y-auto rounded-md border border-border bg-surface p-1 shadow-lg";
const row =
  "flex cursor-default items-center gap-2 rounded px-2 py-1.5 text-[13px] outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-surface-raised data-[state=open]:bg-surface-raised";

/** A menu that opens from a button. Radix handles the keyboard and the ARIA attributes. */
export function Menu({
  children,
  items,
  align = "start",
}: {
  /** The button that opens the menu. */
  children: ReactNode;
  items: MenuItem[];
  align?: "start" | "end";
}) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>{children}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align={align} sideOffset={2} className={panel}>
          <MenuItems items={items} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function MenuItems({ items }: { items: MenuItem[] }) {
  return items.map((item, index) => {
    if (item === "separator") return <DropdownMenu.Separator key={index} className="my-1 h-px bg-border" />;
    const Icon = item.checked ? Check : item.icon;
    const content = (
      <Fragment>
        <span className="w-4 shrink-0 text-text-muted">{Icon && <Icon size={14} aria-hidden />}</span>
        {item.label}
      </Fragment>
    );
    if (item.items) {
      return (
        <DropdownMenu.Sub key={index}>
          <DropdownMenu.SubTrigger disabled={item.disabled} className={row}>
            {content}
            <ChevronRight size={14} aria-hidden className="ml-auto text-text-muted" />
          </DropdownMenu.SubTrigger>
          <DropdownMenu.Portal>
            <DropdownMenu.SubContent className={panel}>
              <MenuItems items={item.items} />
            </DropdownMenu.SubContent>
          </DropdownMenu.Portal>
        </DropdownMenu.Sub>
      );
    }
    return (
      <DropdownMenu.Item
        key={index}
        disabled={item.disabled}
        onSelect={item.onSelect}
        className={cn(row, item.danger && "text-danger-text")}
      >
        {content}
      </DropdownMenu.Item>
    );
  });
}
