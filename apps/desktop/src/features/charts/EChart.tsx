import { BarChart, LineChart, PieChart, ScatterChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useRef } from "react";

echarts.use([BarChart, LineChart, PieChart, ScatterChart, GridComponent, TooltipComponent, CanvasRenderer]);

/** Draws an ECharts option. The canvas renderer can make a PNG image (spec 11.13). */
export function EChart({ option, label }: { option: object; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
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
  return <div ref={ref} role="img" aria-label={label} className="h-80 w-full" />;
}
