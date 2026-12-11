"use client";

import * as React from "react";
import * as echarts from "echarts/core";
import type { EChartsCoreOption, EChartsType } from "echarts/core";
import { LineChart, BarChart, PieChart } from "echarts/charts";
import {
  GridComponent,
  TooltipComponent,
  MarkAreaComponent,
  MarkLineComponent,
  MarkPointComponent,
  LegendComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { useReducedMotion } from "motion/react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { ChartSkeleton } from "./chart-skeleton";

echarts.use([
  LineChart,
  BarChart,
  PieChart,
  GridComponent,
  TooltipComponent,
  MarkAreaComponent,
  MarkLineComponent,
  MarkPointComponent,
  LegendComponent,
  CanvasRenderer,
]);

interface EChartProps {
  option: EChartsCoreOption;
  className?: string;
  height?: number | string;
  onPointClick?: (params: unknown) => void;
}

export function EChart({
  option,
  className,
  height = 320,
  onPointClick,
}: EChartProps) {
  const t = useTranslations("common");
  const reduceMotion = useReducedMotion();
  const [ready, setReady] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const instanceRef = React.useRef<EChartsType | null>(null);
  const clickHandlerRef = React.useRef(onPointClick);

  React.useEffect(() => {
    clickHandlerRef.current = onPointClick;
  }, [onPointClick]);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = echarts.init(el, undefined, { renderer: "canvas" });
    instanceRef.current = chart;

    function showChart() {
      chart.off("rendered", showChart);
      setReady(true);
    }
    chart.on("rendered", showChart);

    chart.on("click", (params) => {
      clickHandlerRef.current?.(params);
    });

    const observer = new ResizeObserver(() => {
      chart.resize();
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.dispose();
      instanceRef.current = null;
    };
  }, []);

  React.useEffect(() => {
    const chart = instanceRef.current;
    if (!chart) return;
    chart.setOption(reduceMotion ? { ...option, animation: false } : option, {
      notMerge: true,
      lazyUpdate: true,
    });
  }, [option, reduceMotion]);

  return (
    <div
      style={{ height: typeof height === "number" ? `${height}px` : height }}
      aria-busy={!ready}
      className={cn("relative w-full min-w-0", className)}
    >
      <div ref={containerRef} className="h-full w-full" />
      {!ready && (
        <div role="status" className="absolute inset-0">
          <span className="sr-only">{t("loadingForecast")}</span>
          <ChartSkeleton className="h-full" />
        </div>
      )}
    </div>
  );
}
