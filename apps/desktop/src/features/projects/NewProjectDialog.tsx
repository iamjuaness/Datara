import { Plus } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { Button, Dialog, DialogContent, DialogTrigger } from "../../components/ui";
import { useCreateProject } from "./api";
import { ProjectForm } from "./ProjectForm";

export function NewProjectDialog() {
  const [open, setOpen] = useState(false);
  const create = useCreateProject();
  const navigate = useNavigate();

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) create.reset();
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button variant="secondary">
          <Plus size={16} aria-hidden />
          New project
        </Button>
      </DialogTrigger>
      <DialogContent title="New project" description="Organize your data, analyses and reports.">
        <ProjectForm
          submitLabel="Create project"
          pending={create.isPending}
          error={create.error?.message ?? null}
          onSubmit={(input) =>
            create.mutate(input, {
              onSuccess: (project) => {
                setOpen(false);
                void navigate(`/projects/${project.id}`);
              },
            })
          }
        />
      </DialogContent>
    </Dialog>
  );
}
