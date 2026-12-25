import {
  BarChart,
  BoxplotChart,
  FunnelChart,
  HeatmapChart,
  LineChart,
  PieChart,
  ScatterChart,
  TreemapChart,
} from "echarts/charts";
import { GridComponent, LegendComponent, MarkLineComponent, TooltipComponent, VisualMapComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useRef } from "react";

echarts.use([
  BarChart,
  BoxplotChart,
  FunnelChart,
  HeatmapChart,
  LineChart,
  PieChart,
  ScatterChart,
  TreemapChart,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TooltipComponent,
  VisualMapComponent,
  CanvasRenderer,
]);

/** Draws an ECharts option in the space of its parent. `onPick` gets the mark that the user selects. */
export function EChart({
  option,
  label,
  onPick,
}: {
  /** Use a memo: a new object draws the chart again. */
  option: Record<string, unknown>;
  label: string;
  onPick?: (seriesIndex: number, dataIndex: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pick = useRef(onPick);
  useEffect(() => {
    pick.current = onPick;
  });

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    // The page can show the canvas larger than its size, so the image has more pixels.
    const chart = echarts.init(element, null, { devicePixelRatio: Math.max(2, window.devicePixelRatio) });
    chart.on("click", (event) => pick.current?.(event.seriesIndex ?? 0, event.dataIndex));
    const resize = new ResizeObserver(() => chart.resize());
    resize.observe(element);
    return () => {
      resize.disconnect();
      chart.dispose();
    };
  }, []);

  useEffect(() => {
    if (ref.current) echarts.getInstanceByDom(ref.current)?.setOption(option, true);
  }, [option]);

  return <div ref={ref} role="img" aria-label={label} className="h-full min-h-0 w-full" />;
}

/** The PNG image of the first chart in an element, as a data URL. */
export function chartImage(element: HTMLElement, background: string): string | null {
  const holder = element.querySelector<HTMLElement>("[_echarts_instance_]");
  const chart = holder && echarts.getInstanceByDom(holder);
  return chart ? chart.getDataURL({ type: "png", pixelRatio: 2, backgroundColor: background }) : null;
}
