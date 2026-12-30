import { useQueries } from "@tanstack/react-query";
import { EllipsisVertical, FileChartColumn, Pencil, Save, Search, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Button, Menu } from "../../components/ui";
import { findItems } from "../../lib/search";
import { datasetsQuery } from "../datasets/api";
import type { Project } from "../projects/api";

/** With more projects than this, the list has a search. */
const MANY = 8;
/** Each project in the list reads its tables, so a long list shows its last projects first. */
const SHOWN = 30;

/** The projects with their state, the last change first. */
export function ProjectList({ projects, onEdit, onSave, onDelete }: { projects: Project[]; onEdit: (project: Project) => void; onSave: (project: Project) => void; onDelete: (project: Project) => void }) {
  const [search, setSearch] = useState("");
  const [all, setAll] = useState(false);
  const sorted = [...projects].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const found = findItems(sorted, search, (p) => ({ label: p.name, more: p.description ?? "" }));
  const list = all ? found : found.slice(0, SHOWN);
  const tables = useQueries({ queries: list.map((p) => ({ ...datasetsQuery(p.id), retry: false })) });
  return (
    <>
      {projects.length > MANY && (
        <label className="mb-2 flex h-9 items-center gap-2 rounded-md border border-control-border bg-surface px-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus">
          <Search size={15} aria-hidden className="text-text-muted" />
          <input type="search" aria-label="Search projects" placeholder="Search projects" className="min-w-0 flex-1 bg-transparent outline-none" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
      )}
      {found.length === 0 && <p className="text-text-muted">No project has these words.</p>}
      {list.length > 0 && (
        <ul className="overflow-hidden rounded-lg border border-border bg-surface">
          {list.map((project, i) => (
            <li key={project.id} className="flex items-center border-t border-border pr-2 first:border-t-0 hover:bg-surface-raised">
              <Link to={`/projects/${project.id}`} className="focus-inset flex min-w-0 flex-1 items-center gap-3 px-4 py-2.5">
                <FileChartColumn size={18} aria-hidden className="shrink-0 text-accent-text" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{project.name}</span>
                  {project.description && <span className="block truncate text-xs text-text-muted">{project.description}</span>}
                </span>
                <span className="w-44 shrink-0 truncate text-xs text-text-muted">{tablesText(tables[i].data)}</span>
                <span className="w-36 shrink-0 text-right text-xs text-text-muted">{formatDate(project.updated_at)}</span>
              </Link>
              <Menu
                align="end"
                items={[
                  { label: "Rename", icon: Pencil, onSelect: () => onEdit(project) },
                  { label: "Save as a file", icon: Save, onSelect: () => onSave(project) },
                  { label: "Delete", icon: Trash2, danger: true, onSelect: () => onDelete(project) },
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
      {found.length > list.length && (
        <Button variant="ghost" size="sm" className="mt-2" onClick={() => setAll(true)}>
          Show all the {found.length} projects
        </Button>
      )}
    </>
  );
}

/** The state of a project. Without tables, it tells what to do next. */
function tablesText(tables: { name: string }[] | undefined): string {
  if (!tables) return "";
  if (tables.length === 0) return "No tables yet: add a source";
  return tables.length === 1 ? tables[0].name : `${tables.length} tables`;
}

function formatDate(value: string): string {
  return new Date(value).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
}
