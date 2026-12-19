import { LayoutDashboard } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { Button, Card, TextField } from "../../components/ui";
import { useDashboards, useSaveDashboard } from "./api";

/** The dashboards of a project, and a form to make a new one. */
export function DashboardsCard({ projectId }: { projectId: string }) {
  const dashboards = useDashboards(projectId);
  const save = useSaveDashboard(projectId);
  const navigate = useNavigate();
  const [name, setName] = useState("");

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate(
      { id: null, projectId, name, layout: { items: [], filter: null } },
      { onSuccess: (dashboard) => void navigate(`/projects/${projectId}/dashboards/${dashboard.id}`) },
    );
  }

  return (
    <Card title="Dashboards" description={dashboards.isSuccess ? `${dashboards.data.length} in total` : undefined}>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <TextField
          label="Dashboard name"
          value={name}
          onChange={(e) => {
            save.reset();
            setName(e.target.value);
          }}
          error={save.error?.message}
        />
        <Button type="submit" variant="secondary" disabled={save.isPending}>
          New dashboard
        </Button>
      </form>
      {dashboards.isError && (
        <p role="alert" className="mt-3 text-danger-text">
          {dashboards.error.message}
        </p>
      )}
      {dashboards.isSuccess && dashboards.data.length > 0 && (
        <ul className="-mx-2 mt-3 flex flex-col" aria-label="Dashboards">
          {dashboards.data.map((dashboard) => (
            <li key={dashboard.id}>
              <Link
                to={`/projects/${projectId}/dashboards/${dashboard.id}`}
                className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-surface-raised"
              >
                <LayoutDashboard size={16} aria-hidden className="shrink-0 text-text-muted" />
                <span className="truncate font-medium">{dashboard.name}</span>
                <span className="text-text-muted">
                  {dashboard.layout.items.length} {dashboard.layout.items.length === 1 ? "chart" : "charts"}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
