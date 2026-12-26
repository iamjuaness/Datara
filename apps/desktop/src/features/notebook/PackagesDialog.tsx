import { useState } from "react";
import { Button, Dialog, DialogContent, Select, TextField } from "../../components/ui";
import { useInstallPackage, usePackages, useSetPython } from "./api";

const INCLUDED = ["pandas", "numpy", "matplotlib", "seaborn", "scipy", "statsmodels", "scikit-learn", "pyarrow"];

// Keep in sync with PYTHON_VERSIONS in crates/domain/src/notebook.rs.
const VERSIONS = { "": "Python of Datara, the same for all the projects", "3.14": "Its own Python 3.14", "3.13": "Its own Python 3.13", "3.12": "Its own Python 3.12" };

/** Installs a package of PyPI for the notebooks, and selects the Python of the project. */
export function PackagesDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const [name, setName] = useState("");
  const packages = usePackages(projectId);
  const install = useInstallPackage(projectId);
  const setPython = useSetPython(projectId);
  const python = packages.data?.python ?? "";
  const [wanted, setWanted] = useState<string | null>(null);
  const changed = wanted !== null && wanted !== python;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Packages" description="The notebooks have these packages. The other parts of Datara do not use the packages that you install.">
        <div className="flex flex-col gap-4">
          <section aria-label="Installed packages" className="flex flex-col gap-2 text-xs">
            <p>
              <span className="font-medium">Included: </span>
              {INCLUDED.join(", ")}
            </p>
            {(packages.data?.packages ?? []).length > 0 && (
              <p>
                <span className="font-medium">Installed by you: </span>
                {packages.data?.packages.join(", ")}
              </p>
            )}
          </section>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              install.mutate(name, { onSuccess: () => setName("") });
            }}
          >
            <TextField label="Package" placeholder="xgboost" value={name} error={install.error?.message} onChange={(e) => setName(e.target.value)} />
            <p className="text-xs text-text-muted">
              Datara downloads the package from PyPI. Anyone can publish a package there, and its code runs with your permissions. Install only a package that you
              know, and check how you write its name.
            </p>
            <Button type="submit" className="self-end" disabled={!name.trim() || install.isPending || setPython.isPending}>
              {install.isPending ? "Installing…" : "Install"}
            </Button>
          </form>
          <section aria-label="Version of Python" className="flex flex-col gap-3 border-t border-border pt-4">
            <Select label="Python of this project" value={wanted ?? python} disabled={!packages.data || setPython.isPending} options={VERSIONS} onChange={setWanted} />
            <p className="text-xs text-text-muted">
              Some packages do not work with the versions of Datara. scikit-survival is an example: it needs Python 3.12 and an older scikit-learn. With its own Python, this
              project can have other versions, and the other projects do not change.
            </p>
            {changed && (
              <>
                <p className="text-xs">
                  {wanted ? "Datara downloads Python and the included packages, about 500 MB on the disk. " : "Datara removes the Python of this project and its packages. "}
                  The notebook starts again without its variables.
                </p>
                <Button
                  variant="secondary"
                  className="self-end"
                  disabled={setPython.isPending || install.isPending}
                  onClick={() => setPython.mutate(wanted || null, { onSuccess: () => setWanted(null) })}
                >
                  {setPython.isPending ? "Changing Python…" : "Change Python"}
                </Button>
              </>
            )}
            {setPython.error && (
              <p role="alert" className="text-xs text-danger-text">
                {setPython.error.message}
              </p>
            )}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
