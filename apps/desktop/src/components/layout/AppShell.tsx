import { House } from "lucide-react";
import type { ReactNode } from "react";
import { NavLink } from "react-router";
import { cn } from "../ui";

export type AppShellProps = {
  children: ReactNode;
  status?: ReactNode;
};

/** The main window layout: sidebar, content area and status bar. */
export function AppShell({ children, status }: AppShellProps) {
  return (
    <div className="grid h-full grid-cols-[220px_1fr] grid-rows-[1fr_auto]">
      <aside className="row-span-2 flex flex-col border-r border-border bg-surface">
        <div className="px-4 py-4 text-base font-semibold tracking-tight">Datara</div>
        <nav aria-label="Main" className="flex flex-col gap-0.5 px-2">
          <NavLink
            to="/"
            end
            className={({ isActive }) =>
              cn(
                "flex items-center gap-2 rounded-md px-2.5 py-1.5",
                isActive ? "bg-surface-raised text-text" : "text-text-muted hover:bg-surface-raised hover:text-text",
              )
            }
          >
            <House size={16} aria-hidden />
            Home
          </NavLink>
        </nav>
      </aside>
      <main className="overflow-auto p-8">{children}</main>
      <footer className="flex h-7 items-center border-t border-border px-4 text-xs text-text-muted">{status}</footer>
    </div>
  );
}
