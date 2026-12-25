import { EllipsisVertical, FileChartColumn, FolderOpen, Moon, Pencil, Sun, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Button, Dialog, DialogClose, DialogContent, Menu } from "../../components/ui";
import { setTheme, useTheme } from "../../lib/theme";
import { useAppInfo } from "../app/app-info";
import { useDatasets } from "../datasets/api";
import { PluginsCard } from "../plugins/PluginsCard";
import { useCreateProject, useDeleteProject, useProjects, useUpdateProject, type Project } from "../projects/api";
import { NewProjectDialog } from "../projects/NewProjectDialog";
import { ProjectForm } from "../projects/ProjectForm";
import { useFiles } from "../workspace/getData";

/** `C:\data\ventas.csv` gives `ventas`. */
function fileStem(path: string): string {
  return path.slice(Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/")) + 1).replace(/\.[^.]+$/, "").slice(0, 100);
}

/** The start page: open a data file, make a report or continue a project. */
export function HomePage() {
  const projects = useProjects();
  const appInfo = useAppInfo();
  const theme = useTheme();
  const navigate = useNavigate();
  const files = useFiles();
  const { mutate: create, error } = useCreateProject();
  const [editing, setEditing] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState<Project | null>(null);

  // A data file makes a project with the name of the file and starts the import there.
  const { paths } = files;
  const opened = useRef(false);
  useEffect(() => {
    if (paths.length === 0 || opened.current) return;
    opened.current = true;
    create(
      { name: fileStem(paths[0]) || "New project", description: null },
      {
        onSuccess: (project) => void navigate(`/projects/${project.id}`, { state: { files: paths } }),
        onError: () => (opened.current = false),
      },
    );
  }, [paths, create, navigate]);

  return (
    <main className="mx-auto flex h-full max-w-5xl flex-col gap-8 overflow-y-auto p-8">
      <header className="flex items-start gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Datara</h1>
          <p className="mt-1 text-text-muted">Open a data file, find what it says and build a report with goals.</p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto"
          aria-label={theme === "dark" ? "Use the light theme" : "Use the dark theme"}
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
        >
          {theme === "dark" ? <Sun size={16} aria-hidden /> : <Moon size={16} aria-hidden />}
        </Button>
      </header>

      <section aria-label="Start" className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface p-6">
        <FileChartColumn size={36} aria-hidden className="text-accent" />
        <div className="min-w-60 flex-1">
          <h2 className="text-base font-semibold">Start with your data</h2>
          <p className="text-text-muted">Select a CSV, Excel, Parquet or SQLite file, or drop it on this window.</p>
        </div>
        <Button onClick={() => void files.select()}>
          <FolderOpen size={16} aria-hidden />
          Open a data file
        </Button>
        <NewProjectDialog />
      </section>
      {error && (
        <p role="alert" className="text-danger-text">
          {error.message}
        </p>
      )}

      <section aria-label="Projects">
        <h2 className="mb-2 text-base font-semibold">Recent projects</h2>
        {projects.isPending && <p className="text-text-muted">Loading projects…</p>}
        {projects.isError && (
          <p role="alert" className="text-danger-text">
            {projects.error.message}
          </p>
        )}
        {projects.data?.length === 0 && <p className="text-text-muted">No projects yet. Open a data file to start.</p>}
        {!!projects.data?.length && (
          <ul className="overflow-hidden rounded-lg border border-border bg-surface">
            {projects.data.map((project) => (
              <li key={project.id} className="flex items-center border-t border-border pr-2 first:border-t-0 hover:bg-surface-raised">
                <Link to={`/projects/${project.id}`} className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3">
                  <FileChartColumn size={18} aria-hidden className="shrink-0 text-accent" />
                  <span className="truncate font-medium">{project.name}</span>
                  <span className="min-w-0 flex-1 truncate text-text-muted">{project.description}</span>
                  <span className="shrink-0 text-xs text-text-muted">{formatDate(project.updated_at)}</span>
                </Link>
                <Menu
                  align="end"
                  items={[
                    { label: "Rename", icon: Pencil, onSelect: () => setEditing(project) },
                    { label: "Delete", icon: Trash2, danger: true, onSelect: () => setDeleting(project) },
                  ]}
                >
                  <button type="button" aria-label={`Actions for ${project.name}`} className="rounded p-1.5 text-text-muted hover:text-text">
                    <EllipsisVertical size={16} aria-hidden />
                  </button>
                </Menu>
              </li>
            ))}
          </ul>
        )}
      </section>

      <PluginsCard />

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
      {editing && <EditProjectDialog project={editing} onClose={() => setEditing(null)} />}
      {deleting && <DeleteProjectDialog project={deleting} onClose={() => setDeleting(null)} />}
    </main>
  );
}

function EditProjectDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const update = useUpdateProject(project.id);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Rename project">
        <ProjectForm
          initial={{ name: project.name, description: project.description }}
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

function formatDate(value: string): string {
  return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
