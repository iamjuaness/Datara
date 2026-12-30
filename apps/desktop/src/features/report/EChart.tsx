import {
  BarChart,
  BoxplotChart,
  FunnelChart,
  HeatmapChart,
  LineChart,
  MapChart,
  PieChart,
  ScatterChart,
  TreemapChart,
} from "echarts/charts";
import { GeoComponent, GridComponent, LegendComponent, MarkLineComponent, TooltipComponent, VisualMapComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useRef } from "react";

echarts.use([
  BarChart,
  BoxplotChart,
  FunnelChart,
  HeatmapChart,
  LineChart,
  MapChart,
  PieChart,
  ScatterChart,
  TreemapChart,
  GeoComponent,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TooltipComponent,
  VisualMapComponent,
  CanvasRenderer,
]);

/** Makes the shapes of a map available to the charts. */
export const registerMap = (name: string, shapes: object) => echarts.registerMap(name, shapes as never);

/**
 * Draws an ECharts option in the space of its parent. `onPick` gets the mark that the user selects, and
 * `onOpen` gets the mark of a double click.
 */
export function EChart({
  option,
  label,
  onPick,
  onOpen,
}: {
  /** Use a memo: a new object draws the chart again. */
  option: Record<string, unknown>;
  label: string;
  onPick?: (seriesIndex: number, dataIndex: number) => void;
  onOpen?: (seriesIndex: number, dataIndex: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const actions = useRef({ onPick, onOpen });
  useEffect(() => {
    actions.current = { onPick, onOpen };
  });

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    // The page can show the canvas larger than its size, so the image has more pixels.
    const chart = echarts.init(element, null, { devicePixelRatio: Math.max(2, window.devicePixelRatio) });
    chart.on("click", (event) => actions.current.onPick?.(event.seriesIndex ?? 0, event.dataIndex));
    chart.on("dblclick", (event) => actions.current.onOpen?.(event.seriesIndex ?? 0, event.dataIndex));
    const resize = new ResizeObserver(() => chart.resize());
    resize.observe(element);
    return () => {
      resize.disconnect();
      chart.dispose();
    };
  }, []);

  useEffect(() => {
    // jsdom has no `matchMedia`.
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (ref.current) echarts.getInstanceByDom(ref.current)?.setOption(still ? { ...option, animation: false } : option, true);
  }, [option]);

  return <div ref={ref} role="img" aria-label={label} className="h-full min-h-0 w-full" />;
}

/** The PNG image of the first chart in an element, as a data URL. */
export function chartImage(element: HTMLElement, background: string): string | null {
  const holder = element.querySelector<HTMLElement>("[_echarts_instance_]");
  const chart = holder && echarts.getInstanceByDom(holder);
  return chart ? chart.getDataURL({ type: "png", pixelRatio: 2, backgroundColor: background }) : null;
}
