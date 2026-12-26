import { useState } from "react";
import { Button } from "../../components/ui";
import { isDataset } from "./address";
import { useSubmissions } from "./api";
import { KaggleError } from "./KaggleKey";

/** The last submissions of the user with their scores. */
export function Submissions({ address }: { address: string }) {
  const [asked, setAsked] = useState<string | null>(null);
  const list = useSubmissions(asked);
  const text = address.trim();
  return (
    <section aria-label="Submissions" className="flex flex-col gap-2">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="self-start"
        disabled={!text || isDataset(text) || list.isFetching}
        onClick={() => (asked === text ? void list.refetch() : setAsked(text))}
      >
        {list.isFetching ? "Reading the scores…" : "Show my scores"}
      </Button>
      {list.error && <KaggleError message={list.error.message} />}
      {list.data?.length === 0 && <p className="text-xs text-text-muted">You have no submissions in this competition.</p>}
      {list.data && list.data.length > 0 && (
        <div className="max-h-48 overflow-auto">
          <table className="w-full text-xs">
            <thead className="text-left text-text-muted">
              <tr>
                <th className="py-1 pr-3 font-medium">Date</th>
                <th className="py-1 pr-3 font-medium">Note</th>
                <th className="py-1 pr-3 font-medium">Public score</th>
                <th className="py-1 font-medium">Private score</th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((s) => (
                <tr key={`${s.date} ${s.file}`} className="border-t border-border">
                  <td className="py-1 pr-3 whitespace-nowrap">{new Date(s.date).toLocaleString("en")}</td>
                  <td className="py-1 pr-3">{s.note || s.file}</td>
                  <td className="py-1 pr-3 tabular-nums">{s.error ?? s.public_score ?? (s.status === "pending" ? "Kaggle works…" : "—")}</td>
                  <td className="py-1 tabular-nums">{s.private_score ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
