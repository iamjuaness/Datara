import { save } from "@tauri-apps/plugin-dialog";
import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { setTheme } from "../../lib/theme";
import { useSaveReport } from "./api";
import { useWorkspace } from "../workspace/context";
import { chartImage } from "./EChart";
import { reportFile } from "./exportFile";
import { filtersOf } from "./filters";
import { COLORS } from "./palette";
import { VisualBody } from "./VisualBody";
import { VisualFrame } from "./VisualFrame";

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

/** Draws all pages of the report on a hidden stage, then prints them or saves them as one HTML file. */
export function ExportStage({ mode, onDone }: { mode: "html" | "print"; onDone: () => void }) {
  const { project, report, notify } = useWorkspace();
  const stage = useRef<HTMLDivElement>(null);
  const file = useSaveReport();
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
      const pages = [...element.querySelectorAll<HTMLElement>("[data-page]")].map((page, i) => ({ name: report.doc.pages[i].name, html: snapshot(page) }));
      const html = reportFile(project.name, pages, styles(), new Date());
      const path = await save({ defaultPath: `${project.name}.html`, filters: [{ name: "HTML report", extensions: ["html"] }] });
      if (!path) return;
      await file.mutateAsync({ path, html });
      notify({ kind: "info", text: "The report is saved. You can open the file in any browser." });
    };
    run()
      .catch((error: unknown) => notify({ kind: "error", text: error instanceof Error ? error.message : "The export failed." }))
      .finally(onDone);
  }, [mode, file, notify, onDone, project.name, report.doc.pages]);

  return createPortal(
    <>
      <div role="status" className="export-cover fixed inset-0 z-50 flex items-center justify-center bg-bg text-lg">
        Preparing the report…
      </div>
      <div ref={stage} aria-hidden className="export-stage">
        <style>{report.doc.pages.map((p, i) => `@page p${i} { size: ${p.width}px ${p.height}px; margin: 0; }`).join("\n")}</style>
        {report.doc.pages.map((page, i) => (
          <div key={page.id} data-page={page.id} className="relative bg-surface" style={{ width: page.width, height: page.height, page: `p${i}`, breakAfter: "page" }}>
            {page.visuals.map((visual) => (
              <div key={visual.id} className="absolute" style={{ left: visual.x, top: visual.y, width: visual.w, height: visual.h }}>
                <VisualFrame visual={visual}>
                  <VisualBody visual={visual} filters={filtersOf(report.doc, page, visual, null)} />
                </VisualFrame>
              </div>
            ))}
          </div>
        ))}
      </div>
    </>,
    document.body,
  );
}
