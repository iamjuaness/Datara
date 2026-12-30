import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { open, save } from "@tauri-apps/plugin-dialog";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";

// Keep in sync with `ProjectDto` in src-tauri/src/commands/projects.rs.
const projectSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  /** The data of a private project go only to the AI models of the computer. */
  private: z.boolean(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type Project = z.infer<typeof projectSchema>;

export type ProjectInput = {
  name: string;
  description: string | null;
  private: boolean;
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

/** The extension of a complete project in one file. Keep in sync with crates/storage/src/archive.rs. */
export const PROJECT_FILE = "dtr";
const FILTERS = [{ name: "Datara project", extensions: [PROJECT_FILE] }];

/** Asks for a path and saves the complete project there. Gives the path, or `null` if the user cancels. */
export function useSaveProject() {
  return useMutation({
    mutationFn: async ({ id, name }: Pick<Project, "id" | "name">) => {
      const path = await save({ defaultPath: `${name}.${PROJECT_FILE}`, filters: FILTERS });
      if (path) await invokeCommand("project_save_file", z.null(), { projectId: id, path });
      return path;
    },
  });
}

/** Asks for a folder and saves each project there. Gives the number of files, or `null` if the user cancels. */
export function useSaveAllProjects() {
  return useMutation({
    mutationFn: async () => {
      const folder = await open({ directory: true });
      return folder ? invokeCommand("project_save_all", z.number(), { folder }) : null;
    },
  });
}

/** Makes a new project from a project file. */
export function useOpenProjectFile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (path: string) => invokeCommand("project_open_file", projectSchema, { path }),
    onSuccess: () => client.invalidateQueries({ queryKey: projectsKey }),
  });
}

export async function askProjectFile(): Promise<string | null> {
  return open({ filters: FILTERS });
}

/** Writes the sample file in the folder of a project. Gives its path for the import. */
export const importSample = (projectId: string) => invokeCommand("import_sample", z.string(), { projectId });
