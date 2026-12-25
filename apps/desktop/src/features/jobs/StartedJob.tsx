import { LoaderCircle } from "lucide-react";
import { isOpen, useJobs, type Job } from "./api";

/** The current state of a job that a tool started. */
export function useStartedJob(projectId: string, started: Job | undefined): { running: boolean; job: Job | undefined } {
  const jobs = useJobs(projectId).data;
  const job = started && (jobs?.find((j) => j.id === started.id) ?? started);
  return { running: job !== undefined && isOpen(job), job };
}

/** Shows the progress or the failure of a job next to the button that started it. */
export function StartedJob({ job }: { job: Job | undefined }) {
  if (!job || job.status === "completed") return null;
  if (!isOpen(job)) {
    return (
      <p role="alert" className="text-danger-text">
        {job.message ?? "The job stopped."}
      </p>
    );
  }
  return (
    <p role="status" className="flex items-center gap-2 text-text-muted">
      <LoaderCircle size={14} aria-hidden className="animate-spin" />
      {job.message ?? job.label}
      {job.progress != null && job.progress > 0 && ` (${Math.round(job.progress * 100)}%)`}
    </p>
  );
}
