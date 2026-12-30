import { useMutation } from "@tanstack/react-query";
import { Copy, FileChartColumn, FlaskConical, FolderInput, FolderOpen, Settings } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Button, Dialog, DialogClose, DialogContent } from "../../components/ui";
import { useAppInfo } from "../app/app-info";
import { useAssistantActions } from "../assistant/api";
import { useDatasets } from "../datasets/api";
import {
  askProjectFile,
  importSample,
  PROJECT_FILE,
  useCreateProject,
  useDeleteProject,
  useOpenProjectFile,
  useProjects,
  useSaveAllProjects,
  useSaveProject,
  useUpdateProject,
  type Project,
} from "../projects/api";
import { NewProjectDialog } from "../projects/NewProjectDialog";
import { ProjectForm } from "../projects/ProjectForm";
import { useFiles } from "../workspace/getData";
import { ProjectList } from "./ProjectList";
import { SettingsDialog } from "./SettingsDialog";

/** `C:\data\ventas.csv` gives `ventas`. */
function fileStem(path: string): string {
  return path.slice(Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/")) + 1).replace(/\.[^.]+$/, "").slice(0, 100);
}

const PROJECT_FILES = [PROJECT_FILE];

/** The start page: open a data file, make a report or continue a project. */
export function HomePage() {
  const projects = useProjects();
  const appInfo = useAppInfo();
  const navigate = useNavigate();
  const files = useFiles([], PROJECT_FILES);
  const { mutate: create, mutateAsync: createAsync, error: createError } = useCreateProject();
  const { mutate: openFile, isPending: opening, error: openError } = useOpenProjectFile();
  const saveProject = useSaveProject();
  const saveAll = useSaveAllProjects();
  const sample = useMutation({
    mutationFn: async () => {
      const project = await createAsync({ name: "Sample: shop orders", description: "The orders of a shop with errors to correct", private: false });
      return { project, path: await importSample(project.id) };
    },
    onSuccess: ({ project, path }) => void navigate(`/projects/${project.id}`, { state: { files: [path] } }),
  });
  // The assistant can make a project while this page is open.
  useAssistantActions();
  const [settings, setSettings] = useState(false);
  const error = sample.error ?? createError ?? openError ?? saveProject.error ?? saveAll.error;
  const working = opening ? "Opening the project…" : saveProject.isPending || saveAll.isPending ? "Saving…" : null;
  const [saved, setSaved] = useState<string | null>(null);
  const [editing, setEditing] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState<Project | null>(null);

  // A project file opens as a new project. A data file makes a project with the name of the file and
  // starts the import there.
  const { paths, next } = files;
  const opened = useRef(false);
  useEffect(() => {
    if (paths.length === 0 || opened.current) return;
    opened.current = true;
    if (paths[0].toLowerCase().endsWith(`.${PROJECT_FILE}`)) {
      openFile(paths[0], {
        onSuccess: (project) => void navigate(`/projects/${project.id}`),
        onError: () => {
          opened.current = false;
          next();
        },
      });
      return;
    }
    create(
      { name: fileStem(paths[0]) || "New project", description: null, private: false },
      {
        onSuccess: (project) => void navigate(`/projects/${project.id}`, { state: { files: paths } }),
        onError: () => (opened.current = false),
      },
    );
  }, [paths, next, create, openFile, navigate]);

  return (
    <main className="mx-auto flex h-full max-w-5xl flex-col gap-6 overflow-y-auto p-8">
      <header className="flex items-start gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Datara</h1>
          <p className="mt-1 text-text-muted">Open a data file, find what it says and build a report with goals.</p>
        </div>
        <Button variant="ghost" size="sm" className="ml-auto" title="The theme, the assistant and the plugins" onClick={() => setSettings(true)}>
          <Settings size={16} aria-hidden />
          Settings
        </Button>
      </header>

      <section aria-label="Start" className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface p-6">
        <FileChartColumn size={36} aria-hidden className="text-accent-text" />
        <div className="min-w-60 flex-1">
          <h2 className="text-base font-semibold">Start with your data</h2>
          <p className="text-text-muted">Select a CSV, Excel, JSON, Parquet, SQLite or ZIP file, or drop it on this window.</p>
        </div>
        <Button onClick={() => void files.select()}>
          <FolderOpen size={16} aria-hidden />
          Open a data file
        </Button>
        <NewProjectDialog />
        <p className="flex w-full items-center gap-2 border-t border-border pt-3 text-text-muted">
          <FlaskConical size={16} aria-hidden className="shrink-0" />
          <span>No data now? Try the orders of a shop, with the usual problems.</span>
          <Button variant="ghost" size="sm" className="ml-auto shrink-0" disabled={sample.isPending} onClick={() => sample.mutate()}>
            Open the sample project
          </Button>
        </p>
      </section>
      {appInfo.data?.restored && (
        <p role="alert" className="rounded-md border border-danger bg-surface px-4 py-3">
          The list of projects was damaged. Datara opened its copy of {appInfo.data.restored}. The changes after that copy are not there. The
          damaged file stays in the folder of the application.
        </p>
      )}
      {error && (
        <p role="alert" className="text-danger-text">
          {error.message}
        </p>
      )}
      {(working ?? saved) && <p role="status">{working ?? saved}</p>}

      <section aria-label="Projects">
        <div className="mb-2 flex items-center gap-2">
          <h2 className="mr-auto text-base font-semibold">Recent projects</h2>
          <Button
            variant="ghost"
            size="sm"
            disabled={opening}
            title="A project file has the extension .dtr"
            onClick={() => void askProjectFile().then((path) => path && files.add(path))}
          >
            <FolderInput size={16} aria-hidden />
            Open a project file
          </Button>
          {!!projects.data?.length && (
            <Button
              variant="ghost"
              size="sm"
              disabled={saveAll.isPending}
              title="Save each project as a file in a folder, for example on another disk"
              onClick={() => {
                setSaved(null);
                saveAll.mutate(undefined, {
                  onSuccess: (count) => count !== null && setSaved(count === 1 ? "Datara saved 1 project." : `Datara saved ${count} projects.`),
                });
              }}
            >
              <Copy size={16} aria-hidden />
              Copy all the projects
            </Button>
          )}
        </div>
        {projects.isPending && <p className="text-text-muted">Loading projects…</p>}
        {projects.isError && (
          <p role="alert" className="text-danger-text">
            {projects.error.message}
          </p>
        )}
        {projects.data?.length === 0 && <p className="text-text-muted">No projects yet. Open a data file to start.</p>}
        {!!projects.data?.length && (
          <ProjectList
            projects={projects.data}
            onEdit={setEditing}
            onDelete={setDeleting}
            onSave={(project) => {
              setSaved(null);
              saveProject.mutate(project, { onSuccess: (path) => path && setSaved(`The project is in ${path}.`) });
            }}
          />
        )}
      </section>

      <footer className="mt-auto text-xs text-text-muted">
        {appInfo.isSuccess && (
          <span>
            Version {appInfo.data.version} · Tauri {appInfo.data.tauri_version}
          </span>
        )}
        {appInfo.isError && (
          <span role="alert" className="text-danger-text">
            {appInfo.error.message}
          </span>
        )}
      </footer>
      {files.dragging && (
        <div className="pointer-events-none fixed inset-3 z-50 flex items-center justify-center rounded-xl border-4 border-dashed border-accent bg-accent-soft/80 text-lg font-semibold">
          Drop the file to start a project
        </div>
      )}
      {settings && <SettingsDialog onClose={() => setSettings(false)} />}
      {editing && <EditProjectDialog project={editing} onClose={() => setEditing(null)} />}
      {deleting && <DeleteProjectDialog project={deleting} onClose={() => setDeleting(null)} />}
    </main>
  );
}

function EditProjectDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const update = useUpdateProject(project.id);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Edit project">
        <ProjectForm
          initial={{ name: project.name, description: project.description, private: project.private }}
          submitLabel="Save"
          pending={update.isPending}
          error={update.error?.message ?? null}
          onSubmit={(input) => update.mutate(input, { onSuccess: onClose })}
        />
      </DialogContent>
    </Dialog>
  );
}

function DeleteProjectDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const remove = useDeleteProject();
  // PR-009: show the dependent tables before the user confirms.
  const count = useDatasets(project.id).data?.length ?? 0;
  const dependents = count === 0 ? "" : ` Its report and its ${count === 1 ? "table are" : `${count} tables are`} deleted too. The original files are not changed.`;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Delete project" description={`Delete "${project.name}"?${dependents} You cannot undo this action.`}>
        {remove.error && (
          <p role="alert" className="mb-4 text-xs text-danger-text">
            {remove.error.message}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate(project.id, { onSuccess: onClose })}>
            Delete project
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
