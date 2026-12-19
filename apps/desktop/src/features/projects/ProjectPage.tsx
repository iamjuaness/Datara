import { ArrowLeft, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button, Dialog, DialogClose, DialogContent, DialogTrigger } from "../../components/ui";
import { useDeleteProject, useProject, useUpdateProject, type Project } from "./api";
import { useDatasets } from "../datasets/api";
import { DatasetsCard } from "../datasets/DatasetsCard";
import { ChartsCard } from "../charts/ChartsCard";
import { DashboardsCard } from "../charts/DashboardsCard";
import { JobsCard } from "../jobs/JobsCard";
import { ProjectForm } from "./ProjectForm";

export function ProjectPage() {
  const { projectId = "" } = useParams();
  const project = useProject(projectId);

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <Link to="/" className="inline-flex w-fit items-center gap-1.5 text-text-muted hover:text-text">
        <ArrowLeft size={14} aria-hidden />
        All projects
      </Link>
      {project.isPending && <p className="text-text-muted">Loading project…</p>}
      {project.isError && (
        <p role="alert" className="text-danger-text">
          {project.error.message}
        </p>
      )}
      {project.isSuccess && (
        <>
          <ProjectHeader project={project.data} />
          <DatasetsCard projectId={project.data.id} />
          <ChartsCard projectId={project.data.id} />
          <DashboardsCard projectId={project.data.id} />
          <JobsCard projectId={project.data.id} />
        </>
      )}
    </div>
  );
}

function ProjectHeader({ project }: { project: Project }) {
  return (
    <header className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="truncate text-2xl font-semibold tracking-tight">{project.name}</h1>
        {project.description && <p className="mt-1 text-text-muted">{project.description}</p>}
        <p className="mt-2 text-xs text-text-muted">
          Created {formatDate(project.created_at)} · Updated {formatDate(project.updated_at)}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <EditProjectDialog project={project} />
        <DeleteProjectDialog project={project} />
      </div>
    </header>
  );
}

function EditProjectDialog({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  const update = useUpdateProject(project.id);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) update.reset();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="secondary">
          <Pencil size={14} aria-hidden />
          Edit
        </Button>
      </DialogTrigger>
      <DialogContent title="Edit project">
        <ProjectForm
          initial={{ name: project.name, description: project.description }}
          submitLabel="Save"
          pending={update.isPending}
          error={update.error?.message ?? null}
          onSubmit={(input) => update.mutate(input, { onSuccess: () => setOpen(false) })}
        />
      </DialogContent>
    </Dialog>
  );
}

function DeleteProjectDialog({ project }: { project: Project }) {
  const remove = useDeleteProject();
  const navigate = useNavigate();
  // PR-009: show the dependent datasets before the user confirms.
  const datasets = useDatasets(project.id);
  const count = datasets.data?.length ?? 0;
  const dependents =
    count === 0
      ? ""
      : ` Its ${count} ${count === 1 ? "dataset is" : "datasets are"} deleted too. The original files are not changed.`;

  return (
    <Dialog onOpenChange={(next) => !next && remove.reset()}>
      <DialogTrigger asChild>
        <Button variant="secondary">
          <Trash2 size={14} aria-hidden />
          Delete
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Delete project"
        description={`Delete "${project.name}"?${dependents} You cannot undo this action.`}
      >
        {remove.error && (
          <p role="alert" className="mb-4 text-xs text-danger-text">
            {remove.error.message}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button
            variant="danger"
            disabled={remove.isPending}
            onClick={() => remove.mutate(project.id, { onSuccess: () => void navigate("/") })}
          >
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
