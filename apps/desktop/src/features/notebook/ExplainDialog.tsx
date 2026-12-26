import { useState } from "react";
import { Button, Dialog, DialogContent, TextField } from "../../components/ui";
import { conclusionsOf } from "../ai/build";
import { ErrorText, INFO, ModelError, ModelSelect, ProviderPicker, useAiChoice } from "../ai/ModelPicker";
import { resultsText } from "../ai/verify";
import { useWorkspace } from "../workspace/context";
import type { Output } from "./doc";
import { evidenceOf } from "./evidence";

/** Asks a model to explain the output of a cell. Datara removes the texts with a number that is not in the output. */
export function ExplainDialog({ outputs, onText, onClose }: { outputs: Output[]; onText: (markdown: string) => void; onClose: () => void }) {
  const { project } = useWorkspace();
  const choice = useAiChoice();
  const [goal, setGoal] = useState("Explain what the results say, if I can trust them, and what to do next.");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const evidence = evidenceOf(outputs);

  async function explain() {
    setBusy(true);
    setError(null);
    try {
      const { conclusions, nextSteps } = await conclusionsOf({ projectId: project.id, provider: choice.provider, model: choice.model, goal }, evidence);
      const good = conclusions.filter((c) => !c.problem?.startsWith("Not found"));
      if (good.length === 0) throw new Error("The answer has numbers that are not in the output. Try again or select another model.");
      const left = conclusions.length - good.length;
      onText(
        [
          "### Explanation",
          ...good.map((c) => `**${c.title}** ${c.text}`),
          ...(nextSteps.length > 0 ? [`**Next steps**\n${nextSteps.map((s) => `- ${s}`).join("\n")}`] : []),
          `*${INFO[choice.provider].name} (${choice.model}) wrote this text from the output of the cell above. Datara checked its numbers${left > 0 ? ` and left out ${left} with a number that it did not find` : ""}.*`,
        ].join("\n\n"),
      );
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Explain with AI" description="A model reads the output of the cell and writes an explanation below it.">
        <div className="flex flex-col gap-4">
          <ProviderPicker choice={choice} />
          {choice.ready && <ModelSelect choice={choice} />}
          <ModelError choice={choice} />
          <TextField label="What do you want to know? The answer has the language of this text" maxLength={500} value={goal} onChange={(e) => setGoal(e.target.value)} />
          <details className="text-xs">
            <summary className="cursor-pointer font-medium">{choice.provider === "ollama" ? "This text goes to the model on your computer" : `This text goes to ${INFO[choice.provider].name}`}</summary>
            <pre className="mt-2 max-h-48 overflow-auto rounded bg-surface-raised p-2 whitespace-pre-wrap">{resultsText(evidence)}</pre>
          </details>
          {choice.provider !== "ollama" && <p className="text-xs text-text-muted">Caution: read the text before you send it. Do not send the names or the data of persons.</p>}
          {error && <ErrorText message={error} />}
          <Button className="self-end" variant="primary" disabled={busy || !choice.model || !goal.trim() || evidence.length === 0} onClick={() => void explain()}>
            {busy ? "The model writes…" : "Explain"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
