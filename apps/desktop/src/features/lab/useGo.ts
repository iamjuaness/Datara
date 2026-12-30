import { useNavigate } from "react-router";
import { useWorkspace } from "../workspace/context";

/** Opens a view of the project, for example `guide?step=clean`, with a table. */
export function useGo() {
  const { project, selectTable } = useWorkspace();
  const navigate = useNavigate();
  return (to: string, table?: string) => {
    if (table) selectTable(table);
    void navigate(`/projects/${project.id}/${to}`);
  };
}
