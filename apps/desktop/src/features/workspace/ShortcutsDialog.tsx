import { Dialog, DialogContent, Keys } from "../../components/ui";
import { SHORTCUTS } from "./shortcuts";

/** The list of the keyboard shortcuts. */
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Keyboard shortcuts" description="The shortcuts do not work while you type in a field or in the code editor." size="lg">
        <div className="columns-2 gap-8">
          {[...new Set(SHORTCUTS.map((s) => s.group))].map((group) => (
            <section key={group} aria-label={group} className="mb-5 break-inside-avoid">
              <h3 className="mb-1 font-semibold">{group}</h3>
              <dl>
                {SHORTCUTS.filter((s) => s.group === group).map(({ keys, also, text }) => (
                  <div key={keys} className="flex items-center gap-3 border-t border-border py-1.5 first:border-t-0">
                    <dt className="min-w-0 flex-1">{text}</dt>
                    <dd className="flex shrink-0 gap-1">
                      <Keys keys={keys} />
                      {also && <Keys keys={also} />}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
