import { useState } from "react";
import { Button, Dialog, DialogContent, TextField } from "../../components/ui";
import { useWorkspace } from "../workspace/context";
import type { About } from "./doc";

export const EXPORTS = {
  print: "PDF file or printer",
  html: "HTML file",
  pptx: "PowerPoint presentation",
} as const;
export type ExportMode = keyof typeof EXPORTS;

/** Asks for the texts of the cover and of the last pages before an export (stage 16). */
export function ExportReportDialog({ mode, onClose, onExport }: { mode: ExportMode; onClose: () => void; onExport: (about: About) => void }) {
  const { project, model, report } = useWorkspace();
  const [about, setAbout] = useState(report.doc.about);
  const set = (part: Partial<About>) => setAbout((a) => ({ ...a, ...part }));
  const area = "rounded-md border border-border bg-bg px-2.5 py-1.5";
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Export the report" description={EXPORTS[mode]} size="lg">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            onExport(about);
          }}
        >
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5 accent-accent" checked={about.cover} onChange={(e) => set({ cover: e.target.checked })} />
            <span>
              Add a cover
              <span className="block text-xs text-text-muted">The title, the question of the project, the author and the conclusions.</span>
            </span>
          </label>
          {about.cover && (
            <div className="flex flex-col gap-3 pl-6">
              <div className="grid grid-cols-2 gap-3">
                <TextField label="Title" maxLength={120} placeholder={project.name} value={about.title} onChange={(e) => set({ title: e.target.value })} />
                <TextField label="Author" maxLength={120} value={about.author} onChange={(e) => set({ author: e.target.value })} />
              </div>
              {!model.doc.question && <p className="text-xs text-text-muted">The project has no question yet. Write it in the Lab view, and the cover shows it.</p>}
              <label className="flex flex-col gap-1.5">
                <span className="font-medium">Conclusions</span>
                <textarea rows={4} maxLength={1200} placeholder="Write one conclusion on each line." className={area} value={about.conclusions} onChange={(e) => set({ conclusions: e.target.value })} />
              </label>
            </div>
          )}
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5 accent-accent" checked={about.annex} onChange={(e) => set({ annex: e.target.checked })} />
            <span>
              Add the method and the sources
              <span className="block text-xs text-text-muted">The steps of each table, the calculation of each chart, the dictionary and the limits. Datara writes them.</span>
            </span>
          </label>
          {about.annex && (
            <div className="flex flex-col gap-3 pl-6">
              <label className="flex flex-col gap-1.5">
                <span className="font-medium">Other limits</span>
                <textarea rows={2} maxLength={2000} placeholder="What can the data not tell? Write one point on each line." className={area} value={about.limits} onChange={(e) => set({ limits: e.target.value })} />
              </label>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-0.5 accent-accent" checked={about.journal} onChange={(e) => set({ journal: e.target.checked })} />
                <span>
                  Add the journal
                  <span className="block text-xs text-text-muted">Each decision with its date, its author and its reason. Your notes are there too: read them first.</span>
                </span>
              </label>
            </div>
          )}
          <Button type="submit" className="self-end">
            Export
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
