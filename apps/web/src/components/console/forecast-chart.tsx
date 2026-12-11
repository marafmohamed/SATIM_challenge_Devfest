"use client";

import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import type { EChartsCoreOption } from "echarts/core";
import {
  resolveEventTitle,
  type DailyTimelinePoint,
  type EventItem,
  type ForecastPoint,
} from "@/lib/data";
import { EChart } from "./echart";

interface ForecastChartProps {
  series: ForecastPoint[];
  granularity: "hourly" | "daily";
  nowIso?: string;
  thresholdValue?: number;
  events?: EventItem[];
  showBaseline?: boolean;
  compareWithoutEvent?: boolean;
  highlightedTimestamp?: string | null;
  peakAnnotations?: DailyTimelinePoint[];
  height?: number;
  onSelectEvent?: (eventId: string) => void;
  className?: string;
}

const INK = "#0F172A";
const SLATE = "#475569";
const SATIM_RED = "#E1251B";
const SATIM_TINT = "rgba(225, 37, 27, 0.08)";
const WARN_AMBER = "#D97706";
const OK_GREEN = "#16A34A";
const COMPACT_CHART_QUERY = "(max-width: 639px)";

function subscribeToCompactChart(onChange: () => void) {
  const query = window.matchMedia(COMPACT_CHART_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function EventComparisonLegend() {
  const t = useTranslations("common.chart");

  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="w-3.5 border-t-2 border-brand-primary" />
        {t("withEvent")}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="w-3.5 border-t-2 border-dashed border-muted-foreground" />
        {t("withoutEvent")}
      </span>
    </div>
  );
}

export function ForecastChart({
  series,
  granularity,
  nowIso,
  thresholdValue,
  events = [],
  showBaseline = false,
  compareWithoutEvent = false,
  highlightedTimestamp = null,
  peakAnnotations,
  height = 330,
  onSelectEvent,
  className,
}: ForecastChartProps) {
  const tChart = useTranslations("common.chart");
  const tEvents = useTranslations("eventsData");
  const format = useFormatter();
  const compact = React.useSyncExternalStore(
    subscribeToCompactChart,
    () => window.matchMedia(COMPACT_CHART_QUERY).matches,
    () => false
  );

  const eventTitleById = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const evt of events) {
      map.set(evt.id, resolveEventTitle(evt, tEvents));
    }
    return map;
  }, [events, tEvents]);

  const option = React.useMemo<EChartsCoreOption>(() => {
    const labels = series.map((pt) => {
      const d = new Date(pt.timestamp);
      if (granularity === "hourly") {
        return format.dateTime(d, {
          day: "2-digit",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "UTC",
        });
      }
      return format.dateTime(d, {
        day: "2-digit",
        month: "short",
        timeZone: "UTC",
      });
    });

    const actualData = series.map((p) => p.actual ?? null);
    const forecastData = series.map((p) => p.forecast);
    const lowerBand = series.map((p) => p.lowerBound);
    const bandDelta = series.map((p) =>
      Math.max(0, p.upperBound - p.lowerBound)
    );
    const baselineData = series.map((p) => p.baseline ?? null);
    const withoutEventData = series.map((p) => p.withoutEvent ?? null);

    // Build contiguous peak markArea intervals
    const peakAreas: Array<[{ xAxis: number }, { xAxis: number }]> = [];
    let peakStart: number | null = null;
    series.forEach((p, idx) => {
      if (p.isPeak && peakStart === null) {
        peakStart = idx;
      } else if (!p.isPeak && peakStart !== null) {
        peakAreas.push([
          { xAxis: Math.max(0, peakStart - 0.35) },
          { xAxis: idx - 0.65 },
        ]);
        peakStart = null;
      }
    });
    if (peakStart !== null) {
      peakAreas.push([
        { xAxis: Math.max(0, peakStart - 0.35) },
        { xAxis: series.length - 1 },
      ]);
    }

    // Find "Now" index closest to nowIso
    let nowIdx = -1;
    if (nowIso && series.length > 0) {
      const target = new Date(nowIso).getTime();
      let bestDist = Infinity;
      series.forEach((p, idx) => {
        const dist = Math.abs(new Date(p.timestamp).getTime() - target);
        if (dist < bestDist) {
          bestDist = dist;
          nowIdx = idx;
        }
      });
      // Only show Now line if within range
      const firstMs = new Date(series[0].timestamp).getTime();
      const lastMs = new Date(series[series.length - 1].timestamp).getTime();
      if (target < firstMs || target > lastMs) {
        nowIdx = -1;
      }
    }

    // Event flag pins along the forecast series
    const eventMarkPoints: Array<Record<string, unknown>> = [];
    series.forEach((p, idx) => {
      if (p.eventId && eventTitleById.has(p.eventId)) {
        eventMarkPoints.push({
          name: eventTitleById.get(p.eventId),
          coord: [idx, p.forecast],
          value: eventTitleById.get(p.eventId),
          eventId: p.eventId,
          symbol: "circle",
          symbolSize: compact ? 12 : 8,
          itemStyle: {
            color: p.isPeak ? SATIM_RED : INK,
            borderColor: "#FFFFFF",
            borderWidth: 2,
          },
          label: {
            show: !compact,
            position:
              idx >= series.length - 4
                ? "insideTopRight"
                : idx <= 2
                  ? "insideTopLeft"
                  : "top",
            distance: 8,
            formatter: eventTitleById.get(p.eventId),
            color: p.isPeak ? SATIM_RED : INK,
            backgroundColor: "rgba(255,255,255,0.92)",
            borderColor: p.isPeak
              ? "rgba(225,37,27,0.35)"
              : "rgba(226,232,240,0.95)",
            borderWidth: 1,
            borderRadius: 4,
            padding: [3, 6],
            fontSize: 11,
            fontWeight: 500,
          },
        });
      }
    });

    // Optional backtest caught-peak / false-alarm markers
    const qualityMarkPoints: Array<Record<string, unknown>> = [];
    if (peakAnnotations) {
      peakAnnotations.forEach((pt, idx) => {
        if (pt.peakDetected === "caught" && pt.actual !== undefined) {
          qualityMarkPoints.push({
            coord: [idx, pt.actual],
            symbol: "circle",
            symbolSize: 8,
            itemStyle: {
              color: OK_GREEN,
              borderColor: "#FFFFFF",
              borderWidth: 1.5,
            },
          });
        } else if (pt.peakDetected === "false_alarm") {
          qualityMarkPoints.push({
            coord: [idx, pt.forecast],
            symbol: "diamond",
            symbolSize: 9,
            itemStyle: {
              color: WARN_AMBER,
              borderColor: "#FFFFFF",
              borderWidth: 1.5,
            },
          });
        }
      });
    }

    // Highlighted row marker from Forecasts drill-down table
    const highlightIdx = highlightedTimestamp
      ? series.findIndex((p) => p.timestamp === highlightedTimestamp)
      : -1;

    const markLines: Array<Record<string, unknown>> = [];
    if (thresholdValue && !showBaseline) {
      markLines.push({
        yAxis: thresholdValue,
        name: tChart("threshold"),
        lineStyle: {
          color: SATIM_RED,
          type: "dotted",
          width: 1.2,
          opacity: 0.75,
        },
        label: {
          show: true,
          position: "insideEndTop",
          formatter: `${tChart("threshold")} · ${format.number(thresholdValue, { notation: "compact" })}`,
          color: SATIM_RED,
          fontSize: 11,
          fontWeight: 500,
        },
      });
    }
    if (nowIdx >= 0) {
      markLines.push({
        xAxis: nowIdx,
        lineStyle: {
          color: INK,
          type: "dashed",
          width: 1,
          opacity: 0.35,
        },
        label: {
          show: true,
          position: "insideEndTop",
          formatter: tChart("now"),
          color: SLATE,
          fontSize: 11,
          fontWeight: 600,
        },
      });
    }
    if (highlightIdx >= 0) {
      markLines.push({
        xAxis: highlightIdx,
        lineStyle: {
          color: SATIM_RED,
          type: "solid",
          width: 1.5,
          opacity: 0.7,
        },
        label: { show: false },
      });
    }

    const chartSeries: Array<Record<string, unknown>> = [
      // Uncertainty band (stacked transparent lower + shaded range)
      ...(!compareWithoutEvent
        ? [
            {
              name: "_lower",
              type: "line",
              data: lowerBand,
              stack: "confidence",
              symbol: "none",
              lineStyle: { opacity: 0 },
              areaStyle: { opacity: 0 },
              silent: true,
              tooltip: { show: false },
            },
            {
              name: tChart("uncertainty"),
              type: "line",
              data: bandDelta,
              stack: "confidence",
              symbol: "none",
              lineStyle: { opacity: 0 },
              areaStyle: { color: "rgba(71, 85, 105, 0.10)" },
              silent: true,
              tooltip: { show: false },
            },
          ]
        : []),

      // Forecast / With-event line
      {
        name: compareWithoutEvent ? tChart("withEvent") : tChart("forecast"),
        type: "line",
        data: forecastData,
        smooth: 0.22,
        showSymbol: false,
        symbolSize: 6,
        lineStyle: {
          color: compareWithoutEvent ? SATIM_RED : SLATE,
          width: 2,
          type: compareWithoutEvent ? "solid" : "dashed",
        },
        itemStyle: { color: compareWithoutEvent ? SATIM_RED : SLATE },
        areaStyle: compareWithoutEvent
          ? {
              color: "rgba(225, 37, 27, 0.08)",
            }
          : undefined,
        markArea:
          peakAreas.length > 0 && !showBaseline
            ? {
                silent: true,
                itemStyle: {
                  color: SATIM_TINT,
                  borderColor: "rgba(225, 37, 27, 0.25)",
                  borderWidth: 0,
                },
                data: peakAreas,
              }
            : undefined,
        markLine:
          markLines.length > 0
            ? {
                silent: true,
                symbol: ["none", "none"],
                data: markLines,
              }
            : undefined,
        markPoint:
          eventMarkPoints.length > 0
            ? {
                data: eventMarkPoints,
              }
            : undefined,
      },
    ];

    if (compareWithoutEvent) {
      chartSeries.push({
        name: tChart("withoutEvent"),
        type: "line",
        data: withoutEventData,
        smooth: 0.22,
        showSymbol: false,
        lineStyle: {
          color: SLATE,
          width: 1.75,
          type: "dashed",
        },
        itemStyle: { color: SLATE },
      });
    } else {
      // Actual observed line (solid deep ink)
      chartSeries.push({
        name: tChart("actual"),
        type: "line",
        data: actualData,
        smooth: 0.22,
        showSymbol: false,
        symbolSize: 6,
        lineStyle: {
          color: INK,
          width: 2.25,
          type: "solid",
        },
        itemStyle: { color: INK },
        markPoint:
          qualityMarkPoints.length > 0
            ? {
                silent: true,
                data: qualityMarkPoints,
              }
            : undefined,
      });
    }

    if (showBaseline) {
      chartSeries.push({
        name: tChart("baseline"),
        type: "line",
        data: baselineData,
        smooth: 0.22,
        showSymbol: false,
        lineStyle: {
          color: WARN_AMBER,
          width: 1.75,
          type: "dotted",
        },
        itemStyle: { color: WARN_AMBER },
      });
    }

    return {
      animationDuration: 360,
      animationEasing: "cubicOut",
      grid: {
        top: compact ? 24 : 38,
        right: compact ? 12 : 24,
        bottom: 28,
        left: 10,
        containLabel: true,
      },
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: "#FFFFFF",
        borderColor: "#E2E8F0",
        borderWidth: 1,
        padding: [10, 12],
        textStyle: {
          color: INK,
          fontSize: 12,
          fontFamily: "var(--font-plus-jakarta), sans-serif",
        },
        extraCssText:
          "box-shadow: 0 10px 25px -5px rgba(15, 23, 42, 0.12); border-radius: 8px;",
        axisPointer: {
          type: "line",
          lineStyle: {
            color: "rgba(15, 23, 42, 0.22)",
            width: 1,
            type: "dashed",
          },
        },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const first = list[0] as { dataIndex?: number } | undefined;
          const idx = first?.dataIndex ?? 0;
          const pt = series[idx];
          if (!pt) return "";

          const rows: string[] = [];
          if (pt.actual !== undefined) {
            rows.push(
              `<div style="display:flex;justify-content:space-between;gap:18px;margin-top:4px;"><span style="color:#475569;"><span style="display:inline-block;width:8px;height:2px;background:${INK};vertical-align:middle;margin-right:6px;"></span>${tChart("actual")}</span><strong style="font-variant-numeric:tabular-nums;">${format.number(pt.actual)}</strong></div>`
            );
          }
          rows.push(
            `<div style="display:flex;justify-content:space-between;gap:18px;margin-top:4px;"><span style="color:#475569;"><span style="display:inline-block;width:8px;height:2px;border-top:2px dashed ${compareWithoutEvent ? SATIM_RED : SLATE};vertical-align:middle;margin-right:6px;"></span>${compareWithoutEvent ? tChart("withEvent") : tChart("forecast")}</span><strong style="font-variant-numeric:tabular-nums;color:${pt.isPeak ? SATIM_RED : INK};">${format.number(pt.forecast)}</strong></div>`
          );
          if (compareWithoutEvent && pt.withoutEvent !== undefined) {
            const lift = Math.round(
              ((pt.forecast - pt.withoutEvent) / Math.max(1, pt.withoutEvent)) *
                100
            );
            rows.push(
              `<div style="display:flex;justify-content:space-between;gap:18px;margin-top:4px;"><span style="color:#475569;">${tChart("withoutEvent")}</span><span style="font-variant-numeric:tabular-nums;">${format.number(pt.withoutEvent)} (${lift >= 0 ? "+" : ""}${lift}%)</span></div>`
            );
          }
          if (showBaseline && pt.baseline !== undefined) {
            rows.push(
              `<div style="display:flex;justify-content:space-between;gap:18px;margin-top:4px;"><span style="color:#475569;"><span style="display:inline-block;width:8px;height:2px;border-top:2px dotted ${WARN_AMBER};vertical-align:middle;margin-right:6px;"></span>${tChart("baseline")}</span><span style="font-variant-numeric:tabular-nums;">${format.number(pt.baseline)}</span></div>`
            );
          }
          rows.push(
            `<div style="display:flex;justify-content:space-between;gap:18px;margin-top:4px;font-size:11px;color:#64748B;"><span>${tChart("uncertainty")}</span><span style="font-variant-numeric:tabular-nums;">${format.number(pt.lowerBound, { notation: "compact" })} – ${format.number(pt.upperBound, { notation: "compact" })}</span></div>`
          );
          if (pt.eventId && eventTitleById.has(pt.eventId)) {
            rows.push(
              `<div style="margin-top:6px;padding-top:6px;border-top:1px solid #E2E8F0;font-size:11px;font-weight:600;color:${SATIM_RED};">${eventTitleById.get(pt.eventId)}</div>`
            );
          }

          return `<div style="min-width:190px;"><div style="font-weight:600;font-size:12px;margin-bottom:4px;">${labels[idx]}</div>${rows.join("")}</div>`;
        },
      },
      xAxis: {
        type: "category",
        data: labels,
        boundaryGap: false,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: "#64748B",
          fontSize: 11,
          margin: 12,
          hideOverlap: true,
        },
      },
      yAxis: {
        type: "value",
        scale: true,
        axisLine: { show: false },
        axisTick: { show: false },
        splitNumber: 4,
        splitLine: {
          lineStyle: {
            color: "#E2E8F0",
            type: "dotted",
            width: 1,
          },
        },
        axisLabel: {
          color: "#64748B",
          fontSize: 11,
          formatter: (val: number) =>
            format.number(val, {
              notation: "compact",
              maximumFractionDigits: 1,
            }),
        },
      },
      series: chartSeries,
    };
  }, [
    series,
    granularity,
    nowIso,
    thresholdValue,
    showBaseline,
    compareWithoutEvent,
    highlightedTimestamp,
    peakAnnotations,
    eventTitleById,
    tChart,
    format,
    compact,
  ]);

  const handleClick = React.useCallback(
    (params: unknown) => {
      if (!onSelectEvent || !params || typeof params !== "object") return;
      const p = params as { data?: { eventId?: string } };
      if (p.data?.eventId) {
        onSelectEvent(p.data.eventId);
      }
    },
    [onSelectEvent]
  );

  return (
    <EChart
      option={option}
      height={height}
      onPointClick={handleClick}
      className={className}
    />
  );
}
