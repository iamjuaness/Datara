import { useQueries } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { profileQuery, useRunProfile, type DatasetDetail, type Profile } from "../datasets/api";
import { isOpen, useJobs } from "../jobs/api";

/** The profile of the current version of a table. `null` while Datara reads the table. */
export type TableProfile = { profile: Profile | null; error: string | null };

/** The profiles of all tables. It starts the job of each version that has no profile. */
export function useProfiles(projectId: string, datasets: DatasetDetail[]): Record<string, TableProfile> {
  const queries = useQueries({ queries: datasets.map((d) => profileQuery(d.id, null)) });
  const jobs = useJobs(projectId);
  const { mutate } = useRunProfile(projectId);
  const asked = useRef(new Set<string>());
  const jobOf = (d: DatasetDetail) => jobs.data?.find((j) => j.operation === "dataset.profile" && j.label === `Profile ${d.name} version ${d.version_number}`);
  const missing = datasets.filter((d, i) => jobs.isSuccess && queries[i].data === null && !queries[i].isFetching && !jobOf(d));
  const key = missing.map((d) => `${d.id} ${d.version_number}`).join("\n");
  useEffect(() => {
    for (const id of key.split("\n").filter((k) => k !== "" && !asked.current.has(k))) {
      asked.current.add(id);
      mutate({ datasetId: id.split(" ")[0], versionId: null });
    }
  }, [key, mutate]);
  return Object.fromEntries(
    datasets.map((d, i) => {
      const job = jobOf(d);
      const failed = job && !isOpen(job) && job.status !== "completed" ? (job.message ?? "Datara could not read the table.") : null;
      return [d.id, { profile: queries[i].data ?? null, error: queries[i].error?.message ?? failed }];
    }),
  );
}
