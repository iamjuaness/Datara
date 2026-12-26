import { useState } from "react";
import { Button, Dialog, DialogContent, TextField } from "../../components/ui";
import { useInstallPackage, usePackages } from "./api";

const INCLUDED = ["pandas", "numpy", "matplotlib", "seaborn", "scipy", "statsmodels", "scikit-learn", "pyarrow"];

/** Installs a package of PyPI for the notebooks. */
export function PackagesDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const packages = usePackages();
  const install = useInstallPackage();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Packages" description="The notebooks have these packages. The other parts of Datara do not use the packages that you install.">
        <div className="flex flex-col gap-4">
          <section aria-label="Installed packages" className="flex flex-col gap-2 text-xs">
            <p>
              <span className="font-medium">Included: </span>
              {INCLUDED.join(", ")}
            </p>
            {(packages.data ?? []).length > 0 && (
              <p>
                <span className="font-medium">Installed by you: </span>
                {packages.data?.join(", ")}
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
            <Button type="submit" className="self-end" disabled={!name.trim() || install.isPending}>
              {install.isPending ? "Installing…" : "Install"}
            </Button>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}
