import { save } from "@tauri-apps/plugin-dialog";
import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { setTheme } from "../../lib/theme";
import { useSavePresentation, useSaveReport } from "./api";
import { useWorkspace } from "../workspace/context";
import { chartImage } from "./EChart";
import type { ExportMode } from "./ExportReportDialog";
import { reportFile } from "./exportFile";
import { filtersOf } from "./filters";
import { COLORS } from "./palette";
import { deckOf, writeDeck } from "./presentation";
import { ReportAnnex, ReportCover } from "./ReportCover";
import { VisualBody } from "./VisualBody";
import { VisualFrame } from "./VisualFrame";

/** The size of the cover in pixels. */
const COVER = { width: 1280, height: 720 };
const PAUSE = 150;
/** The longest wait for the data of all pages. */
const MAX_WAIT = 60_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until all visuals have their data and the charts end their animation. */
async function ready(stage: HTMLElement) {
  let quiet = 0;
  for (let waited = 0; quiet < 4 && waited < MAX_WAIT; waited += PAUSE) {
    await sleep(PAUSE);
    quiet = stage.querySelector("[data-busy]") ? 0 : quiet + 1;
  }
}

/** The HTML of a page with an image for each chart. */
function snapshot(page: HTMLElement): string {
  const copy = page.cloneNode(true) as HTMLElement;
  const copies = copy.querySelectorAll<HTMLElement>("[_echarts_instance_]");
  page.querySelectorAll<HTMLElement>("[_echarts_instance_]").forEach((chart, i) => {
    const image = document.createElement("img");
    image.src = chartImage(chart.parentElement ?? chart, COLORS.light.surface) ?? "";
    image.alt = chart.getAttribute("aria-label") ?? "";
    image.style.cssText = "width:100%;height:100%";
    copies[i].replaceChildren(image);
  });
  // A copy of a control does not have its state.
  const controls = copy.querySelectorAll<HTMLInputElement>("input");
  page.querySelectorAll<HTMLInputElement>("input").forEach((input, i) => {
    controls[i].toggleAttribute("checked", input.checked);
    controls[i].setAttribute("value", input.value);
    controls[i].setAttribute("disabled", "");
  });
  return copy.outerHTML;
}

function styles(): string {
  return [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText)).join("\n");
}

/** Draws all pages of the report on a hidden stage, then prints them or saves them as one file. */
export function ExportStage({ mode, onDone }: { mode: ExportMode; onDone: () => void }) {
  const { project, report, notify } = useWorkspace();
  const stage = useRef<HTMLDivElement>(null);
  const file = useSaveReport();
  const presentation = useSavePresentation();
  const { about, pages } = report.doc;
  const title = about.title.trim() || project.name;
  const started = useRef(false);

  // Paper is light, so the export always uses the light theme.
  useLayoutEffect(() => {
    const before = document.documentElement.dataset.theme;
    setTheme("light", false);
    return () => setTheme(before === "dark" ? "dark" : "light", false);
  }, []);

  useEffect(() => {
    const element = stage.current;
    if (!element || started.current) return;
    started.current = true;
    const run = async () => {
      await ready(element);
      if (mode === "print") {
        window.print();
        return;
      }
      if (mode === "pptx") {
        const bytes = await writeDeck(deckOf(element, title, about.author.trim()));
        const path = await save({ defaultPath: `${project.name}.pptx`, filters: [{ name: "PowerPoint presentation", extensions: ["pptx"] }] });
        if (!path) return;
        await presentation.mutateAsync({ path, bytes: Array.from(bytes) });
        notify({ kind: "info", text: "The presentation is saved. You can change its texts and tables in PowerPoint." });
        return;
      }
      const sections = [...element.querySelectorAll<HTMLElement>("[data-page]")].map((page) => ({ name: page.dataset.name ?? "", html: snapshot(page) }));
      const html = reportFile(title, sections, styles(), new Date());
      const path = await save({ defaultPath: `${project.name}.html`, filters: [{ name: "HTML report", extensions: ["html"] }] });
      if (!path) return;
      await file.mutateAsync({ path, html });
      notify({ kind: "info", text: "The report is saved. You can open the file in any browser." });
    };
    run()
      .catch((error: unknown) => notify({ kind: "error", text: error instanceof Error ? error.message : "The export failed." }))
      .finally(onDone);
  }, [mode, file, presentation, notify, onDone, project.name, title, about.author]);

  return createPortal(
    <>
      <div role="status" className="export-cover fixed inset-0 z-50 flex items-center justify-center bg-bg text-lg">
        Preparing the report…
      </div>
      <div ref={stage} aria-hidden className="export-stage">
        <style>{[...pages, COVER].map((p, i) => `@page p${i} { size: ${p.width}px ${p.height}px; margin: 0; }`).join("\n")}</style>
        {about.cover && (
          <div data-page="cover" data-name="Cover" className="bg-surface" style={{ ...COVER, page: `p${pages.length}`, breakAfter: "page" }}>
            <ReportCover />
          </div>
        )}
        {pages.map((page, i) => (
          <div key={page.id} data-page={page.id} data-name={page.name} className="relative bg-surface" style={{ width: page.width, height: page.height, page: `p${i}`, breakAfter: "page" }}>
            {page.visuals.map((visual) => (
              <div key={visual.id} className="absolute" style={{ left: visual.x, top: visual.y, width: visual.w, height: visual.h }}>
                <VisualFrame visual={visual}>
                  <VisualBody visual={visual} filters={filtersOf(report.doc, page, visual, null)} />
                </VisualFrame>
              </div>
            ))}
          </div>
        ))}
        {about.annex && (
          <div data-page="annex" data-name="Method and sources" data-flow className="export-annex flex w-[1080px] flex-col gap-4 bg-surface p-6 text-sm">
            <ReportAnnex />
          </div>
        )}
      </div>
    </>,
    document.body,
  );
}
