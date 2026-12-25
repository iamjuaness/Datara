import { CircleAlert, CircleCheck, LoaderCircle } from "lucide-react";
import { Popover } from "../../components/ui";
import { useAppInfo } from "../app/app-info";
import { isOpen, useJobs } from "../jobs/api";
import { JobList } from "../jobs/JobList";

/** The last line of the window: the facts of the view, the background work and the version. */
export function StatusBar({ projectId, children }: { projectId: string; children?: React.ReactNode }) {
  const jobs = useJobs(projectId).data ?? [];
  const appInfo = useAppInfo();
  const open = jobs.filter(isOpen);
  const failed = jobs[0]?.status === "failed";
  const text =
    open.length > 0
      ? `${open[0].label}${open.length > 1 ? ` and ${open.length - 1} more` : ""}`
      : failed
        ? "The last job failed"
        : "Ready";

  return (
    <footer className="flex h-7 shrink-0 items-center gap-4 border-t border-border bg-surface px-3 text-xs text-text-muted">
      {children}
      <span className="ml-auto">
        <Popover
          label="Jobs"
          align="end"
          className="max-h-[60vh] w-96 overflow-y-auto"
          trigger={
            <button type="button" className="flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-surface-raised">
              {open.length > 0 ? (
                <LoaderCircle size={13} aria-hidden className="animate-spin" />
              ) : failed ? (
                <CircleAlert size={13} aria-hidden className="text-danger-text" />
              ) : (
                <CircleCheck size={13} aria-hidden className="text-success" />
              )}
              <span role="status">{text}</span>
            </button>
          }
        >
          <JobList projectId={projectId} />
        </Popover>
      </span>
      {appInfo.data && <span>Version {appInfo.data.version}</span>}
    </footer>
  );
}
