import { Card, cn, Dialog, DialogContent } from "../../components/ui";
import { setTheme, useThemeChoice, type ThemeChoice } from "../../lib/theme";
import { AssistantCard } from "../assistant/AssistantCard";
import { PluginsCard } from "../plugins/PluginsCard";

const THEMES: Record<ThemeChoice, string> = { light: "Light", dark: "Dark", system: "Same as Windows" };

/** The options of the app for all the projects: the theme, the assistant and the plugins. */
export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const choice = useThemeChoice();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Settings" size="lg">
        <div className="flex flex-col gap-4">
          <Card title="Theme">
            <div role="radiogroup" aria-label="Theme" className="flex flex-wrap gap-2">
              {(Object.keys(THEMES) as ThemeChoice[]).map((theme) => (
                <label key={theme} className={cn("flex min-h-9 items-center gap-2 rounded-md border px-3", theme === choice ? "border-accent bg-accent-soft font-medium" : "border-control-border")}>
                  <input type="radio" name="theme" className="accent-accent" checked={theme === choice} onChange={() => setTheme(theme)} />
                  {THEMES[theme]}
                </label>
              ))}
            </div>
          </Card>
          <AssistantCard />
          <PluginsCard />
        </div>
      </DialogContent>
    </Dialog>
  );
}
