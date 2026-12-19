import { save } from "@tauri-apps/plugin-dialog";
import { BarChart, LineChart, PieChart, ScatterChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useRef } from "react";
import { Button } from "../../components/ui";
import { dataUrlBytes, useExportPng } from "./api";

echarts.use([BarChart, LineChart, PieChart, ScatterChart, GridComponent, TooltipComponent, CanvasRenderer]);

/** Draws an ECharts option. With `fileName`, a button saves the chart as a PNG image (spec 11.13). */
export function EChart({ option, label, fileName }: { option: object; label: string; fileName?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const exportPng = useExportPng();
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const chart = echarts.init(element);
    const resize = new ResizeObserver(() => chart.resize());
    resize.observe(element);
    return () => {
      resize.disconnect();
      chart.dispose();
    };
  }, []);
  // The text form keeps a new object with the same content from a new draw.
  const json = JSON.stringify(option);
  useEffect(() => {
    if (ref.current) echarts.getInstanceByDom(ref.current)?.setOption(JSON.parse(json) as echarts.EChartsCoreOption, true);
  }, [json]);

  async function savePng() {
    const chart = ref.current && echarts.getInstanceByDom(ref.current);
    if (!chart) return;
    const background = getComputedStyle(document.documentElement).getPropertyValue("--color-surface").trim();
    const url = chart.getDataURL({ type: "png", pixelRatio: 2, backgroundColor: background || "#161a20" });
    const path = await save({ defaultPath: `${fileName}.png`, filters: [{ name: "PNG image", extensions: ["png"] }] });
    if (path) exportPng.mutate({ path, bytes: dataUrlBytes(url) });
  }

  return (
    <div className="flex flex-col gap-2">
      <div ref={ref} role="img" aria-label={label} className="h-80 w-full" />
      {fileName !== undefined && (
        <div className="flex items-center gap-3">
          <Button size="sm" variant="secondary" disabled={exportPng.isPending} onClick={() => void savePng()}>
            Export PNG
          </Button>
          {exportPng.isSuccess && (
            <p role="status" className="text-text-muted">
              Saved the image.
            </p>
          )}
          {exportPng.error && (
            <p role="alert" className="text-danger-text">
              {exportPng.error.message}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
