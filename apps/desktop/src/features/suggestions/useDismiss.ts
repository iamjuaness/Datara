import type { Profile } from "../datasets/api";
import { describe } from "../datasets/steps";
import { useWorkspace } from "../workspace/context";
import { journalLines, suggestionKey, type Suggestion } from "./evidence";

/** The dismissed suggestions of the project. A dismissal goes to the journal with its reason. */
export function useDismiss() {
  const { lab, log } = useWorkspace();
  return {
    dismissed: lab.doc.dismissed,
    dismiss: (datasetId: string, suggestion: Suggestion, profile: Profile | null, reason: string) => {
      const key = suggestionKey(datasetId, suggestion.proposed, profile);
      lab.change((doc) => (doc.dismissed.includes(key) ? doc : { ...doc, dismissed: [...doc.dismissed, key] }));
      log({ actor: "you", kind: "dismissed", title: `Dismissed: ${describe(suggestion.step)}`, why: reason, detail: journalLines(suggestion, profile).join("\n"), dataset_id: datasetId });
    },
  };
}
