import { TriangleAlert } from "lucide-react";
import { Button } from "../../components/ui";
import { useVersions, type Step } from "../datasets/api";
import { lineage } from "../datasets/lineage";
import { leaksOf } from "../datasets/origin";

/**
 * Warns when a column to learn from was calculated from the column to predict, or the opposite.
 * The model then copies the answer, and its score is false. The warning does not stop the training.
 */
export function Leaks({
  datasetId,
  versionId,
  steps,
  target,
  features,
  onRemove,
}: {
  datasetId: string;
  versionId: string | null;
  /** The steps after the version. */
  steps: Step[];
  target: string;
  features: string[];
  /** Without it, the warning has no button. */
  onRemove?: (columns: string[]) => void;
}) {
  const versions = useVersions(datasetId).data ?? [];
  // The first version of the list is the current one. A version that is not in the list has no recipe.
  const line = lineage(versionId === null ? versions : versions.slice(versions.findIndex((v) => v.id === versionId)));
  // A table that comes from another table has its recipe in its first version.
  const recipe = [...(line && !line.base.opaque ? line.base.steps : []), ...(line?.steps ?? []), ...steps];
  const { fromTarget, ofTarget } = leaksOf(recipe, target, features);
  const columns = [...new Set([...fromTarget, ...ofTarget])];
  if (columns.length === 0) return null;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2">
      <TriangleAlert size={16} aria-hidden className="shrink-0 text-warning" />
      <p className="min-w-48 flex-1">
        {fromTarget.length > 0 && `These columns were calculated from ${target}: ${fromTarget.join(", ")}. `}
        {ofTarget.length > 0 && `${target} was calculated from these columns: ${ofTarget.join(", ")}. `}
        The model can copy the answer, so its score can be false.
      </p>
      {onRemove && (
        <Button type="button" variant="secondary" size="sm" onClick={() => onRemove(columns)}>
          Remove these columns
        </Button>
      )}
    </div>
  );
}
