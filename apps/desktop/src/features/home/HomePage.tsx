import { FolderOpen } from "lucide-react";
import { Link } from "react-router";
import { Card } from "../../components/ui";
import { PluginsCard } from "../plugins/PluginsCard";
import { useProjects } from "../projects/api";
import { NewProjectDialog } from "../projects/NewProjectDialog";

export function HomePage() {
  const projects = useProjects();

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <header className="flex items-end justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Welcome back</h1>
          <p className="mt-1 text-text-muted">Your data analysis workspace</p>
        </div>
        <NewProjectDialog />
      </header>

      <Card title="Projects" description={projects.isSuccess ? `${projects.data.length} in total` : undefined}>
        {projects.isPending && <p className="text-text-muted">Loading projects…</p>}
        {projects.isError && (
          <p role="alert" className="text-danger-text">
            {projects.error.message}
          </p>
        )}
        {projects.isSuccess && projects.data.length === 0 && (
          <p className="text-text-muted">No projects yet. Create a project to start.</p>
        )}
        {projects.isSuccess && projects.data.length > 0 && (
          <ul className="-mx-2 flex flex-col">
            {projects.data.map((project) => (
              <li key={project.id}>
                <Link
                  to={`/projects/${project.id}`}
                  className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-surface-raised"
                >
                  <FolderOpen size={16} aria-hidden className="shrink-0 text-text-muted" />
                  <span className="truncate font-medium">{project.name}</span>
                  {project.description && (
                    <span className="truncate text-text-muted">{project.description}</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <PluginsCard />
    </div>
  );
}
