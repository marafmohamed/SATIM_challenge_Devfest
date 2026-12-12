"use client";

import * as React from "react";
import * as echarts from "echarts/core";
import type { EChartsCoreOption, EChartsType } from "echarts/core";
import { LineChart, BarChart, PieChart, ScatterChart } from "echarts/charts";
import {
  GridComponent,
  TooltipComponent,
  MarkAreaComponent,
  MarkLineComponent,
  MarkPointComponent,
  LegendComponent,
  DataZoomComponent,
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
  ScatterChart,
  GridComponent,
  TooltipComponent,
  MarkAreaComponent,
  MarkLineComponent,
  MarkPointComponent,
  LegendComponent,
  DataZoomComponent,
  CanvasRenderer,
]);

interface EChartProps {
  option: EChartsCoreOption;
  className?: string;
  height?: number | string;
  onPointClick?: (params: unknown) => void;
  onHoverIndexChange?: (index: number | null) => void;
  highlightedIndex?: number | null;
  highlightedSeriesName?: string | null;
  onZoomChange?: (zoomed: boolean) => void;
  zoomCommand?: { id: number; type: "in" | "out" | "reset" } | null;
}

export function EChart({
  option,
  className,
  height = 320,
  onPointClick,
  onHoverIndexChange,
  highlightedIndex = null,
  highlightedSeriesName = null,
  onZoomChange,
  zoomCommand = null,
}: EChartProps) {
  const t = useTranslations("common");
  const reduceMotion = useReducedMotion();
  const [ready, setReady] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const instanceRef = React.useRef<EChartsType | null>(null);
  const clickHandlerRef = React.useRef(onPointClick);
  const hoverHandlerRef = React.useRef(onHoverIndexChange);
  const zoomHandlerRef = React.useRef(onZoomChange);

  React.useEffect(() => {
    clickHandlerRef.current = onPointClick;
  }, [onPointClick]);

  React.useEffect(() => {
    hoverHandlerRef.current = onHoverIndexChange;
  }, [onHoverIndexChange]);

  React.useEffect(() => {
    zoomHandlerRef.current = onZoomChange;
  }, [onZoomChange]);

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

    chart.on("mouseover", (params) => {
      const idx = (params as { dataIndex?: number }).dataIndex;
      if (typeof idx === "number") {
        hoverHandlerRef.current?.(idx);
      }
    });

    chart.on("mouseout", () => {
      hoverHandlerRef.current?.(null);
    });

    chart.on("datazoom", () => {
      if (!zoomHandlerRef.current) return;
      const opt = chart.getOption() as {
        dataZoom?: Array<{ start?: number; end?: number }>;
      };
      const dz = opt.dataZoom?.[0];
      if (!dz) return;
      const start = dz.start ?? 0;
      const end = dz.end ?? 100;
      zoomHandlerRef.current(start > 0.5 || end < 99.5);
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
    if (!chart || chart.isDisposed()) return;
    // Prepare the new series before the highlight effects below dispatch actions.
    chart.setOption(reduceMotion ? { ...option, animation: false } : option, {
      notMerge: true,
    });
  }, [option, reduceMotion]);

  React.useEffect(() => {
    const chart = instanceRef.current;
    if (!chart || chart.isDisposed()) return;
    const mounted = chart.getOption() as { series?: Array<{ name?: string }> } | undefined;
    if (!Array.isArray(mounted?.series) || mounted.series.length === 0) return;
    try {
      chart.dispatchAction({ type: "downplay", seriesIndex: 0 });
      if (highlightedIndex !== null) {
        chart.dispatchAction({
          type: "highlight",
          seriesIndex: 0,
          dataIndex: highlightedIndex,
        });
      }
    } catch {
      // Ignore transient highlight calls while ECharts reconciles new series
    }
  }, [highlightedIndex, option]);

  React.useEffect(() => {
    const chart = instanceRef.current;
    if (!chart || chart.isDisposed()) return;
    const mounted = chart.getOption() as { series?: Array<{ name?: string }> } | undefined;
    const seriesList = Array.isArray(mounted?.series) ? mounted.series : [];
    if (seriesList.length === 0) return;
    try {
      chart.dispatchAction({ type: "downplay" });
      if (
        highlightedSeriesName &&
        seriesList.some((s) => s && s.name === highlightedSeriesName)
      ) {
        chart.dispatchAction({
          type: "highlight",
          seriesName: highlightedSeriesName,
        });
      }
    } catch {
      // Guard against ECharts "Unknown dataType undefined" when series update mid-hover
    }
  }, [highlightedSeriesName, option]);

  React.useEffect(() => {
    const chart = instanceRef.current;
    if (!chart || chart.isDisposed() || !zoomCommand) return;
    if (zoomCommand.type === "reset") {
      chart.dispatchAction({ type: "dataZoom", start: 0, end: 100 });
      zoomHandlerRef.current?.(false);
      return;
    }
    const opt = chart.getOption() as {
      dataZoom?: Array<{ start?: number; end?: number }>;
    };
    const dz = opt.dataZoom?.[0];
    const start = dz?.start ?? 0;
    const end = dz?.end ?? 100;
    const span = Math.max(10, end - start);

    if (zoomCommand.type === "in") {
      const step = Math.max(6, span * 0.2);
      const nextStart = Math.min(end - 12, start + step);
      const nextEnd = Math.max(nextStart + 12, end - step);
      chart.dispatchAction({ type: "dataZoom", start: nextStart, end: nextEnd });
      zoomHandlerRef.current?.(nextStart > 0.5 || nextEnd < 99.5);
    } else {
      const step = Math.max(8, span * 0.28);
      const nextStart = Math.max(0, start - step);
      const nextEnd = Math.min(100, end + step);
      chart.dispatchAction({ type: "dataZoom", start: nextStart, end: nextEnd });
      zoomHandlerRef.current?.(nextStart > 0.5 || nextEnd < 99.5);
    }
  }, [zoomCommand]);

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
