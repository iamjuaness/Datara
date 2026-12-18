import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";

// Keep in sync with `ProjectDto` in src-tauri/src/commands/projects.rs.
const projectSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type Project = z.infer<typeof projectSchema>;

export type ProjectInput = {
  name: string;
  description: string | null;
};

const projectsKey = ["projects"] as const;

export function useProjects() {
  return useQuery({
    queryKey: projectsKey,
    queryFn: () => invokeCommand("project_list", z.array(projectSchema)),
  });
}

export function useProject(projectId: string) {
  return useQuery({
    queryKey: [...projectsKey, projectId],
    queryFn: () => invokeCommand("project_get", projectSchema, { projectId }),
    retry: false,
  });
}

export function useCreateProject() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: ProjectInput) => invokeCommand("project_create", projectSchema, { input }),
    onSuccess: () => client.invalidateQueries({ queryKey: projectsKey }),
  });
}

export function useUpdateProject(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: ProjectInput) =>
      invokeCommand("project_update", projectSchema, { projectId, input }),
    onSuccess: () => client.invalidateQueries({ queryKey: projectsKey }),
  });
}

export function useDeleteProject() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (projectId: string) => invokeCommand("project_delete", z.null(), { projectId }),
    onSuccess: (_data, projectId) => {
      client.removeQueries({ queryKey: [...projectsKey, projectId] });
      return client.invalidateQueries({ queryKey: projectsKey });
    },
  });
}
