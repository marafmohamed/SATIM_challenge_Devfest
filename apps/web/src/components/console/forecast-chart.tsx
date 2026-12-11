"use client";

import * as React from "react";
import {
  ArrowPathIcon,
  MinusIcon,
  PlusIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import type { EChartsCoreOption } from "echarts/core";
import {
  resolveEventTitle,
  type DailyTimelinePoint,
  type EventItem,
  type ForecastPoint,
} from "@/lib/data";
import { cn } from "@/lib/utils";
import type { ChartZoomState } from "./chart-card";
import { EChart } from "./echart";

export type ChartSeriesKey =
  | "actual"
  | "forecast"
  | "baseline"
  | "withEvent"
  | "withoutEvent";

export function useSeriesFocus() {
  const [hoveredSeries, setHoveredSeries] =
    React.useState<ChartSeriesKey | null>(null);
  const [hiddenSeries, setHiddenSeries] = React.useState<Set<ChartSeriesKey>>(
    () => new Set()
  );

  const toggleSeries = React.useCallback((key: ChartSeriesKey) => {
    setHiddenSeries((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }, []);

  return { hoveredSeries, setHoveredSeries, hiddenSeries, toggleSeries };
}

interface ForecastChartProps {
  series: ForecastPoint[];
  granularity: "hourly" | "daily";
  nowIso?: string;
  thresholdValue?: number;
  events?: EventItem[];
  showBaseline?: boolean;
  compareWithoutEvent?: boolean;
  highlightedTimestamp?: string | null;
  focusedSeriesKey?: ChartSeriesKey | null;
  hiddenSeriesKeys?: ReadonlySet<ChartSeriesKey>;
  enableZoom?: boolean;
  externalZoom?: ChartZoomState;
  peakAnnotations?: DailyTimelinePoint[];
  height?: number;
  onSelectEvent?: (eventId: string) => void;
  className?: string;
}

const INK = "#0F172A";
const SLATE = "#475569";
const FORECAST_BLUE = "#2563EB";
const FORECAST_BAND = "rgba(37, 99, 235, 0.11)";
const SATIM_RED = "#E1251B";
const SATIM_TINT = "rgba(225, 37, 27, 0.09)";
const WARN_AMBER = "#D97706";
const OK_GREEN = "#16A34A";
const COMPACT_CHART_QUERY = "(max-width: 639px)";

function subscribeToCompactChart(onChange: () => void) {
  const query = window.matchMedia(COMPACT_CHART_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function ForecastChartLegend({
  showActual = true,
  showBaseline = false,
  showPeakZone = true,
  showUncertainty = true,
  hoveredSeries = null,
  onHoverSeries,
  hiddenSeries,
  onToggleSeries,
}: {
  showActual?: boolean;
  showBaseline?: boolean;
  showPeakZone?: boolean;
  showUncertainty?: boolean;
  hoveredSeries?: ChartSeriesKey | null;
  onHoverSeries?: (key: ChartSeriesKey | null) => void;
  hiddenSeries?: ReadonlySet<ChartSeriesKey>;
  onToggleSeries?: (key: ChartSeriesKey) => void;
}) {
  const t = useTranslations("common.chart");
  const interactive = Boolean(onHoverSeries || onToggleSeries);

  function renderInteractiveItem(
    key: ChartSeriesKey,
    label: string,
    swatch: React.ReactNode
  ) {
    const isHidden = hiddenSeries?.has(key) ?? false;
    const isDimmed =
      isHidden || (hoveredSeries !== null && hoveredSeries !== key);

    if (!interactive) {
      return (
        <span className="inline-flex items-center gap-1.5">
          {swatch}
          {label}
        </span>
      );
    }

    return (
      <button
        type="button"
        aria-pressed={!isHidden}
        onMouseEnter={() => onHoverSeries?.(key)}
        onMouseLeave={() => onHoverSeries?.(null)}
        onFocus={() => onHoverSeries?.(key)}
        onBlur={() => onHoverSeries?.(null)}
        onClick={() => onToggleSeries?.(key)}
        className={cn(
          "inline-flex cursor-pointer items-center gap-1.5 rounded-sm px-1 py-0.5 transition-opacity hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
          isDimmed && "opacity-40",
          isHidden && "line-through"
        )}
      >
        {swatch}
        {label}
      </button>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {showActual &&
        renderInteractiveItem(
          "actual",
          t("actual"),
          <span
            aria-hidden="true"
            className="w-3.5 border-t-2 border-foreground"
          />
        )}
      {renderInteractiveItem(
        "forecast",
        t("forecast"),
        <span
          aria-hidden="true"
          className="w-3.5 border-t-2 border-dashed border-accent-blue"
        />
      )}
      {showUncertainty && (
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2.5 rounded-[2px] border border-accent-blue/25 bg-accent-blue/12"
          />
          {t("uncertainty")}
        </span>
      )}
      {showPeakZone && !showBaseline && (
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2.5 rounded-[2px] border border-brand-primary/35 bg-brand-tint"
          />
          {t("peakZone")}
        </span>
      )}
      {showBaseline && (
        <>
          {renderInteractiveItem(
            "baseline",
            t("baseline"),
            <span
              aria-hidden="true"
              className="w-3.5 border-t-2 border-dotted border-status-warn"
            />
          )}
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2 rounded-full bg-status-ok"
            />
            {t("caughtPeak")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2 rotate-45 bg-status-warn"
            />
            {t("falseAlarm")}
          </span>
        </>
      )}
    </div>
  );
}

export function EventComparisonLegend({
  hoveredSeries = null,
  onHoverSeries,
  hiddenSeries,
  onToggleSeries,
}: {
  hoveredSeries?: ChartSeriesKey | null;
  onHoverSeries?: (key: ChartSeriesKey | null) => void;
  hiddenSeries?: ReadonlySet<ChartSeriesKey>;
  onToggleSeries?: (key: ChartSeriesKey) => void;
} = {}) {
  const t = useTranslations("common.chart");
  const interactive = Boolean(onHoverSeries || onToggleSeries);

  function renderItem(
    key: "withEvent" | "withoutEvent",
    label: string,
    swatch: React.ReactNode
  ) {
    const isHidden = hiddenSeries?.has(key) ?? false;
    const isDimmed =
      isHidden || (hoveredSeries !== null && hoveredSeries !== key);

    if (!interactive) {
      return (
        <span className="inline-flex items-center gap-1.5">
          {swatch}
          {label}
        </span>
      );
    }

    return (
      <button
        type="button"
        aria-pressed={!isHidden}
        onMouseEnter={() => onHoverSeries?.(key)}
        onMouseLeave={() => onHoverSeries?.(null)}
        onFocus={() => onHoverSeries?.(key)}
        onBlur={() => onHoverSeries?.(null)}
        onClick={() => onToggleSeries?.(key)}
        className={cn(
          "inline-flex cursor-pointer items-center gap-1.5 rounded-sm px-1 py-0.5 transition-opacity hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
          isDimmed && "opacity-40",
          isHidden && "line-through"
        )}
      >
        {swatch}
        {label}
      </button>
    );
  }

  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {renderItem(
        "withEvent",
        t("withEvent"),
        <span
          aria-hidden="true"
          className="w-3.5 border-t-2 border-brand-primary"
        />
      )}
      {renderItem(
        "withoutEvent",
        t("withoutEvent"),
        <span
          aria-hidden="true"
          className="w-3.5 border-t-2 border-dashed border-accent-blue"
        />
      )}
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
  focusedSeriesKey = null,
  hiddenSeriesKeys,
  enableZoom = true,
  externalZoom,
  peakAnnotations,
  height = 330,
  onSelectEvent,
  className,
}: ForecastChartProps) {
  const tChart = useTranslations("common.chart");
  const tEvents = useTranslations("eventsData");
  const format = useFormatter();
  const [internalZoomed, setInternalZoomed] = React.useState(false);
  const [internalZoomCommand, setInternalZoomCommand] = React.useState<{
    id: number;
    type: "in" | "out" | "reset";
  } | null>(null);
  const triggerInternalZoom = React.useCallback(
    (type: "in" | "out" | "reset") => {
      setInternalZoomCommand((prev) => ({ id: (prev?.id ?? 0) + 1, type }));
    },
    []
  );
  const isZoomed = externalZoom ? externalZoom.isZoomed : internalZoomed;
  const setIsZoomed = externalZoom
    ? externalZoom.setIsZoomed
    : setInternalZoomed;
  const activeZoomCommand = externalZoom
    ? externalZoom.zoomCommand
    : internalZoomCommand;
  const compact = React.useSyncExternalStore(
    subscribeToCompactChart,
    () => window.matchMedia(COMPACT_CHART_QUERY).matches,
    () => false
  );

  const highlightedSeriesName = React.useMemo(() => {
    if (!focusedSeriesKey) return null;
    return tChart(focusedSeriesKey);
  }, [focusedSeriesKey, tChart]);

  const eventById = React.useMemo(() => {
    const map = new Map<string, { title: string; event: EventItem }>();
    for (const evt of events) {
      map.set(evt.id, { title: resolveEventTitle(evt, tEvents), event: evt });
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
          hour12: false,
          timeZone: "Africa/Algiers",
        });
      }
      return format.dateTime(d, {
        day: "2-digit",
        month: "short",
        timeZone: "Africa/Algiers",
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

    // Build contiguous peak markArea intervals (plus soft vertical bands for 1-point peaks)
    const peakAreas: Array<[{ xAxis: number }, { xAxis: number }]> = [];
    const singlePointPeakLines: Array<Record<string, unknown>> = [];
    let peakStart: number | null = null;
    const flushPeakRange = (startIdx: number, endIdx: number) => {
      if (endIdx > startIdx) {
        peakAreas.push([{ xAxis: startIdx }, { xAxis: endIdx }]);
      } else {
        singlePointPeakLines.push({
          xAxis: startIdx,
          lineStyle: {
            color: "rgba(225, 37, 27, 0.11)",
            type: "solid",
            width: 22,
          },
          label: { show: false },
        });
      }
    };
    series.forEach((p, idx) => {
      if (p.isPeak && peakStart === null) {
        peakStart = idx;
      } else if (!p.isPeak && peakStart !== null) {
        flushPeakRange(peakStart, idx - 1);
        peakStart = null;
      }
    });
    if (peakStart !== null) {
      flushPeakRange(peakStart, series.length - 1);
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

    // Event flag pins along the forecast series with smart anti-collision positioning & status contrast
    const rawEventPoints: Array<{
      idx: number;
      point: ForecastPoint;
      info: { title: string; event: EventItem };
    }> = [];
    series.forEach((p, idx) => {
      if (p.eventId) {
        const info = eventById.get(p.eventId);
        if (info) rawEventPoints.push({ idx, point: p, info });
      }
    });

    const eventMarkPoints: Array<Record<string, unknown>> = rawEventPoints.map(
      ({ idx, point: p, info }, pos) => {
        const prev = pos > 0 ? rawEventPoints[pos - 1] : null;
        const next =
          pos < rawEventPoints.length - 1 ? rawEventPoints[pos + 1] : null;
        const closeLeft = prev !== null && idx - prev.idx <= 5;
        const closeRight = next !== null && next.idx - idx <= 5;

        let labelPosition: string = "top";
        if (idx >= series.length - 3) {
          labelPosition = "left";
        } else if (idx <= 2) {
          labelPosition = "right";
        } else if (closeRight && !closeLeft) {
          labelPosition = "left";
        } else if (closeLeft && !closeRight) {
          labelPosition = "right";
        } else {
          labelPosition = "top";
        }

        const isPending = info.event.status === "pending_approval";
        const isPeakEvent = p.isPeak && !isPending;

        const dotColor = isPending
          ? WARN_AMBER
          : isPeakEvent
            ? SATIM_RED
            : FORECAST_BLUE;
        const labelColor = isPending
          ? "#92400E"
          : isPeakEvent
            ? "#B51B13"
            : "#1E40AF";
        const labelBg = isPending
          ? "rgba(255, 251, 235, 0.96)"
          : isPeakEvent
            ? "rgba(255, 241, 240, 0.96)"
            : "rgba(239, 246, 255, 0.96)";
        const labelBorder = isPending
          ? "rgba(217, 119, 6, 0.45)"
          : isPeakEvent
            ? "rgba(225, 37, 27, 0.35)"
            : "rgba(37, 99, 235, 0.32)";

        return {
          name: info.title,
          coord: [idx, p.forecast],
          value: info.title,
          eventId: p.eventId,
          symbol: "circle",
          symbolSize: compact ? 11 : 9,
          itemStyle: {
            color: dotColor,
            borderColor: "#FFFFFF",
            borderWidth: 2,
          },
          label: {
            show: !compact,
            position: labelPosition,
            distance: 9,
            formatter: info.title,
            width: 148,
            overflow: "truncate",
            color: labelColor,
            backgroundColor: labelBg,
            borderColor: labelBorder,
            borderWidth: 1,
            borderRadius: 5,
            padding: [3, 7],
            fontSize: 11,
            fontWeight: 500,
          },
        };
      }
    );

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
    if (!showBaseline && singlePointPeakLines.length > 0) {
      markLines.push(...singlePointPeakLines);
    }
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
          position: "insideEndBottom",
          distance: 4,
          formatter: `${tChart("threshold")} · ${format.number(thresholdValue, { notation: "compact" })}`,
          color: SATIM_RED,
          backgroundColor: "rgba(255,255,255,0.9)",
          borderRadius: 3,
          padding: [1, 5],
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

    const focusBlur = {
      emphasis: {
        focus: "series",
        blurScope: "coordinateSystem",
        lineStyle: { width: 3 },
      },
      blur: {
        lineStyle: { opacity: 0.18 },
        areaStyle: { opacity: 0.03 },
        itemStyle: { opacity: 0.22 },
      },
    };

    const primaryKey: ChartSeriesKey = compareWithoutEvent
      ? "withEvent"
      : "forecast";
    const hidePrimary = hiddenSeriesKeys?.has(primaryKey) ?? false;
    const hideActual = hiddenSeriesKeys?.has("actual") ?? false;
    const hideWithout = hiddenSeriesKeys?.has("withoutEvent") ?? false;
    const hideBaseline = hiddenSeriesKeys?.has("baseline") ?? false;

    const chartSeries: Array<Record<string, unknown>> = [
      // Uncertainty band (stacked transparent lower + shaded range)
      ...(!compareWithoutEvent && !hidePrimary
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
              areaStyle: { color: FORECAST_BAND },
              blur: { areaStyle: { opacity: 0.03 } },
              silent: true,
              tooltip: { show: false },
            },
          ]
        : []),

      // Forecast / With-event line
      ...(!hidePrimary
        ? [
            {
              name: compareWithoutEvent
                ? tChart("withEvent")
                : tChart("forecast"),
              type: "line",
              data: forecastData,
              smooth: 0.22,
              showSymbol: false,
              symbolSize: 6,
              triggerEvent: true,
              ...focusBlur,
              lineStyle: {
                color: compareWithoutEvent ? SATIM_RED : FORECAST_BLUE,
                width: 2.25,
                type: compareWithoutEvent ? "solid" : "dashed",
              },
              itemStyle: {
                color: compareWithoutEvent ? SATIM_RED : FORECAST_BLUE,
              },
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
                      labelLayout: { hideOverlap: true },
                      data: eventMarkPoints,
                    }
                  : undefined,
            },
          ]
        : []),
    ];

    if (compareWithoutEvent && !hideWithout) {
      chartSeries.push({
        name: tChart("withoutEvent"),
        type: "line",
        data: withoutEventData,
        smooth: 0.22,
        showSymbol: false,
        triggerEvent: true,
        ...focusBlur,
        lineStyle: {
          color: FORECAST_BLUE,
          width: 2,
          type: "dashed",
        },
        itemStyle: { color: FORECAST_BLUE },
      });
    } else if (!compareWithoutEvent && !hideActual) {
      // Actual observed line (solid deep ink)
      chartSeries.push({
        name: tChart("actual"),
        type: "line",
        data: actualData,
        smooth: 0.22,
        showSymbol: false,
        symbolSize: 6,
        triggerEvent: true,
        ...focusBlur,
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

    if (showBaseline && !hideBaseline) {
      chartSeries.push({
        name: tChart("baseline"),
        type: "line",
        data: baselineData,
        smooth: 0.22,
        showSymbol: false,
        triggerEvent: true,
        ...focusBlur,
        lineStyle: {
          color: WARN_AMBER,
          width: 1.75,
          type: "dotted",
        },
        itemStyle: { color: WARN_AMBER },
      });
    }

    return {
      animationDuration: 320,
      animationEasing: "cubicOut",
      stateAnimation: { duration: 90 },
      ...(enableZoom && series.length > 6
        ? {
            dataZoom: [
              {
                type: "inside",
                xAxisIndex: 0,
                filterMode: "none",
                zoomOnMouseWheel: "shift",
                moveOnMouseMove: true,
                moveOnMouseWheel: false,
                preventDefaultMouseMove: false,
              },
            ],
          }
        : {}),
      grid: {
        top: compact ? 24 : 38,
        right: compact ? 12 : 24,
        bottom: 42,
        left: compact ? 10 : 28,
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
            `<div style="display:flex;justify-content:space-between;gap:18px;margin-top:4px;"><span style="color:#475569;"><span style="display:inline-block;width:8px;height:2px;border-top:2px dashed ${compareWithoutEvent ? SATIM_RED : FORECAST_BLUE};vertical-align:middle;margin-right:6px;"></span>${compareWithoutEvent ? tChart("withEvent") : tChart("forecast")}</span><strong style="font-variant-numeric:tabular-nums;color:${pt.isPeak ? SATIM_RED : FORECAST_BLUE};">${format.number(pt.forecast)}</strong></div>`
          );
          if (compareWithoutEvent && pt.withoutEvent !== undefined) {
            const lift = Math.round(
              ((pt.forecast - pt.withoutEvent) / Math.max(1, pt.withoutEvent)) *
                100
            );
            rows.push(
              `<div style="display:flex;justify-content:space-between;gap:18px;margin-top:4px;"><span style="color:#475569;"><span style="display:inline-block;width:8px;height:2px;border-top:2px dashed ${FORECAST_BLUE};vertical-align:middle;margin-right:6px;"></span>${tChart("withoutEvent")}</span><span style="font-variant-numeric:tabular-nums;">${format.number(pt.withoutEvent)} (${lift >= 0 ? "+" : ""}${lift}%)</span></div>`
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
          if (pt.eventId && eventById.has(pt.eventId)) {
            const info = eventById.get(pt.eventId)!;
            const evColor =
              info.event.status === "pending_approval"
                ? WARN_AMBER
                : pt.isPeak
                  ? SATIM_RED
                  : FORECAST_BLUE;
            rows.push(
              `<div style="margin-top:6px;padding-top:6px;border-top:1px solid #E2E8F0;font-size:11px;font-weight:600;color:${evColor};">${info.title}</div>`
            );
          }

          return `<div style="min-width:190px;"><div style="font-weight:600;font-size:12px;margin-bottom:4px;">${labels[idx]}</div>${rows.join("")}</div>`;
        },
      },
      xAxis: {
        type: "category",
        data: labels,
        boundaryGap: false,
        name: tChart("timeAxis"),
        nameLocation: "middle",
        nameGap: 28,
        nameTextStyle: {
          color: "#64748B",
          fontSize: 11,
          fontWeight: 500,
        },
        axisLine: {
          show: true,
          lineStyle: { color: "#E2E8F0", width: 1 },
        },
        axisTick: {
          show: true,
          length: 4,
          lineStyle: { color: "#CBD5E1" },
        },
        axisLabel: {
          color: "#64748B",
          fontSize: 11,
          margin: 10,
          hideOverlap: true,
        },
      },
      yAxis: {
        type: "value",
        scale: true,
        name: compact
          ? undefined
          : tChart(granularity === "hourly" ? "yAxisHourly" : "yAxisDaily"),
        nameLocation: "middle",
        nameRotate: 90,
        nameGap: 48,
        nameTextStyle: {
          color: "#64748B",
          fontSize: 11,
          fontWeight: 500,
        },
        axisLine: { show: false },
        axisTick: {
          show: true,
          length: 4,
          lineStyle: { color: "#CBD5E1" },
        },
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
    hiddenSeriesKeys,
    enableZoom,
    peakAnnotations,
    eventById,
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

  const canZoom = enableZoom && series.length > 6;
  const showFloatingZoom = canZoom && !externalZoom;

  return (
    <div className={cn("relative w-full min-w-0", className)}>
      {showFloatingZoom && (
        <div className="absolute top-0 right-1 z-10 inline-flex items-center overflow-hidden rounded-md border border-border/90 bg-card/95 shadow-2xs backdrop-blur-xs">
          <button
            type="button"
            onClick={() => triggerInternalZoom("in")}
            aria-label={tChart("zoomIn")}
            title={tChart("zoomIn")}
            className="flex size-6 items-center justify-center text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <PlusIcon className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => triggerInternalZoom("out")}
            disabled={!isZoomed}
            aria-label={tChart("zoomOut")}
            title={tChart("zoomOut")}
            className="flex size-6 items-center justify-center border-l border-border/80 text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground disabled:pointer-events-none disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <MinusIcon className="size-3.5" />
          </button>
          {isZoomed && (
            <button
              type="button"
              onClick={() => triggerInternalZoom("reset")}
              aria-label={tChart("resetZoom")}
              title={tChart("resetZoom")}
              className="flex size-6 items-center justify-center border-l border-border/80 text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <ArrowPathIcon className="size-3" />
            </button>
          )}
        </div>
      )}
      <EChart
        option={option}
        height={height}
        highlightedSeriesName={highlightedSeriesName}
        onZoomChange={canZoom ? setIsZoomed : undefined}
        zoomCommand={activeZoomCommand}
        onPointClick={handleClick}
      />
    </div>
  );
}
