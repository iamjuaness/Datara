import { Button } from "../../components/ui";
import { useWorkspace } from "../workspace/context";
import { ChartList, TableProcess } from "./evidence";

const EVIDENCE = "evidence";

/** Shows where each number comes from: the file, the rows after each step, and the calculation of each chart. */
export function CheckStep() {
  const { datasets, notify } = useWorkspace();
  const copy = async () => {
    const text = document.getElementById(EVIDENCE)?.innerText ?? "";
    await navigator.clipboard.writeText(text);
    notify({ kind: "info", text: "Copied the process. Paste it in a document." });
  };
  return (
    <div className="flex flex-col gap-4">
      <Button variant="secondary" className="self-end" onClick={() => void copy()}>
        Copy the process as text
      </Button>
      <div id={EVIDENCE} className="flex flex-col gap-4">
        {datasets.map((dataset) => (
          <TableProcess key={dataset.id} dataset={dataset} />
        ))}
        <ChartList />
      </div>
    </div>
  );
}
