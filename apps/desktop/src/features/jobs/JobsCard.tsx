import { Card, Button } from "../../components/ui";
import { cn } from "../../components/ui/cn";
import { isOpen, useCancelJob, useJobEvents, useJobs, type Job } from "./api";

export function JobsCard({ projectId }: { projectId: string }) {
  const jobs = useJobs(projectId);
  useJobEvents(projectId);

  return (
    <Card title="Jobs" description="Background work of this project, newest first.">
      {jobs.isError && (
        <p role="alert" className="text-danger-text">
          {jobs.error.message}
        </p>
      )}
      {jobs.isSuccess && jobs.data.length === 0 && <p className="text-text-muted">No jobs yet.</p>}
      {jobs.isSuccess && jobs.data.length > 0 && (
        <ul className="flex flex-col divide-y divide-border">
          {jobs.data.map((job) => (
            <JobRow key={job.id} job={job} />
          ))}
        </ul>
      )}
    </Card>
  );
}

const statusText: Record<Job["status"], string> = {
  pending: "Waiting",
  running: "Running",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
};

function JobRow({ job }: { job: Job }) {
  const cancel = useCancelJob();
  const percent = Math.round((job.progress ?? 0) * 100);

  return (
    <li className="flex flex-col gap-1.5 py-2.5" aria-label={job.label}>
      <div className="flex items-center gap-3">
        <span className="min-w-0 truncate font-medium">{job.label}</span>
        <span
          className={cn(
            "text-xs",
            job.status === "failed" && "text-danger-text",
            job.status === "completed" && "text-success",
            job.status !== "failed" && job.status !== "completed" && "text-text-muted",
          )}
        >
          {statusText[job.status]}
        </span>
        <span className="ml-auto text-xs text-text-muted">{new Date(job.created_at).toLocaleString()}</span>
        {isOpen(job) && (
          <Button variant="secondary" size="sm" disabled={cancel.isPending} onClick={() => cancel.mutate(job.id)}>
            Cancel
          </Button>
        )}
      </div>
      {job.status === "running" && (
        <div
          role="progressbar"
          aria-label={`${job.label} progress`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-1.5 overflow-hidden rounded-full bg-surface-raised"
        >
          <div className="h-full bg-accent transition-[width]" style={{ width: `${percent}%` }} />
        </div>
      )}
      {job.message && (
        <p className={cn("text-xs", job.status === "failed" ? "text-danger-text" : "text-text-muted")}>
          {job.message}
        </p>
      )}
      {cancel.error && (
        <p role="alert" className="text-xs text-danger-text">
          {cancel.error.message}
        </p>
      )}
    </li>
  );
}
