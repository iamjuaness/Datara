import { Bell, TriangleAlert } from "lucide-react";
import { useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { cn, Popover, PopoverClose } from "../../components/ui";
import { useWorkspace } from "../workspace/context";
import { useAlerts } from "./alerts";

/** The alerts of the report, for all the views of a project. A notice tells when new data start one. */
export function AlertBell({ className }: { className: string }) {
  const { project, notify } = useWorkspace();
  const navigate = useNavigate();
  const { alerts, ready } = useAlerts();
  const active = alerts.filter((a) => a.active);
  /** The last state of each limit. A change of the limit or of a filter is a new key, so it gives no notice. */
  const known = useRef(new Map<string, boolean>());
  const state = JSON.stringify(alerts.map((a) => [a.key, a.active]));
  useEffect(() => {
    if (!ready) return;
    const fresh = alerts.filter((a) => a.active && known.current.get(a.key) === false);
    for (const a of alerts) known.current.set(a.key, a.active);
    if (fresh.length > 0) notify({ kind: "error", text: `Alert: ${fresh.map((a) => `${a.title} is ${a.value}. ${a.text}`).join(". ")}.` });
    // `state` has the content of the alerts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, ready]);

  if (alerts.length === 0) return null;
  const label = active.length === 0 ? "No active alerts" : active.length === 1 ? "1 active alert" : `${active.length} active alerts`;
  return (
    <Popover
      label="Alerts"
      align="end"
      className="w-80"
      trigger={
        <button type="button" aria-label={label} title={label} className={cn(className, "flex items-center gap-1", active.length > 0 && "text-danger-text!")}>
          <Bell size={16} aria-hidden />
          {active.length > 0 && <span className="text-xs font-semibold">{active.length}</span>}
        </button>
      }
    >
      {active.length === 0 && <p className="text-xs text-text-muted">All the values with an alert are inside their limits.</p>}
      <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto text-xs">
        {active.map((a) => (
          <li key={a.id}>
            <PopoverClose className="flex w-full items-start gap-2 rounded p-1.5 text-left hover:bg-surface-raised" onClick={() => void navigate(`/projects/${project.id}/report?page=${a.page.id}`)}>
              <TriangleAlert size={14} aria-hidden className="mt-0.5 shrink-0 text-danger-text" />
              <span>
                <span className="block font-semibold">
                  {a.title}: {a.value}
                </span>
                <span className="text-text-muted">
                  {a.text}. Page {a.page.name}.
                </span>
              </span>
            </PopoverClose>
          </li>
        ))}
      </ul>
    </Popover>
  );
}
