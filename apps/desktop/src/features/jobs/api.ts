import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef } from "react";
import { z } from "zod";
import { errorCodeSchema, invokeCommand } from "../../lib/ipc";

// Keep in sync with src-tauri/src/commands/jobs.rs.
export const jobSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  operation: z.string(),
  label: z.string(),
  status: z.enum(["pending", "running", "completed", "failed", "cancelled"]),
  progress: z.number().nullable(),
  message: z.string().nullable(),
  error_code: errorCodeSchema.nullable(),
  result_ref: z.string().nullable(),
  created_at: z.string(),
  started_at: z.string().nullable(),
  finished_at: z.string().nullable(),
});

export type Job = z.infer<typeof jobSchema>;

export const JOB_EVENTS = ["job:started", "job:progress", "job:completed", "job:failed", "job:cancelled"] as const;

export const jobsKey = (projectId: string) => ["projects", projectId, "jobs"] as const;

export function isOpen(job: Job): boolean {
  return job.status === "pending" || job.status === "running";
}

/** Waits for the end of a job and returns it. It throws the message of the job if the job is not complete. */
export async function completed(job: Job, message: string): Promise<Job> {
  while (isOpen(job)) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    job = await invokeCommand("job_get", jobSchema, { jobId: job.id });
  }
  if (job.status !== "completed") throw new Error(job.message ?? message);
  return job;
}

export function useJobs(projectId: string) {
  return useQuery({
    queryKey: jobsKey(projectId),
    queryFn: () => invokeCommand("job_list", z.array(jobSchema), { projectId }),
  });
}

export function useCancelJob() {
  return useMutation({
    mutationFn: (jobId: string) => invokeCommand("job_cancel", z.null(), { jobId }),
  });
}

/** Refreshes the jobs, and the datasets after the end of a job, when the backend sends a job event. */
export function useJobEvents(projectId: string, onFinished?: (job: Job) => void) {
  const client = useQueryClient();
  // A new function on each render must not start the listeners again.
  const finished = useRef(onFinished);
  useEffect(() => {
    finished.current = onFinished;
  });
  useEffect(() => {
    const stops = JOB_EVENTS.map((name) =>
      listen<unknown>(name, (event) => {
        const job = jobSchema.safeParse(event.payload);
        if (!job.success || job.data.project_id !== projectId) return;
        void client.invalidateQueries({ queryKey: jobsKey(projectId) });
        // A refresh of many tables can fail or stop after it changed some of them.
        if (!isOpen(job.data)) {
          finished.current?.(job.data);
          void client.invalidateQueries({ queryKey: ["projects", projectId, "datasets"] });
          // A training job adds a model.
          void client.invalidateQueries({ queryKey: ["projects", projectId, "models"] });
          // A recipe job changes the current version of a dataset.
          void client.invalidateQueries({ queryKey: ["datasets"] });
        }
      }),
    );
    return () => {
      // A listener can outlive the IPC bridge, for example when the window closes. Ignore that error.
      for (const stop of stops) void stop.then((unlisten) => unlisten()).catch(() => undefined);
    };
  }, [client, projectId]);
}
