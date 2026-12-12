"use client";

import * as React from "react";
import {
  ArrowPathIcon,
  MinusIcon,
  PlusIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";
import type { ForecastResponse } from "@/lib/data/types";
import type { EChartsCoreOption } from "echarts/core";
import {
  resolveEventTitle,
  type DailyTimelinePoint,
  type EventItem,
  type ForecastPoint,
} from "@/lib/data";
import { Checkbox } from "@/components/ui/checkbox";
import { useChartTheme } from "@/lib/use-chart-theme";
import { cn } from "@/lib/utils";
import type { ChartZoomState } from "./chart-card";
import { EChart } from "./echart";

export type ChartSeriesKey =
  | "actual"
  | "forecast"
  | "uncertainty"
  | "baseline"
  | "caughtPeak"
  | "falseAlarm"
  | "withEvent"
  | "withoutEvent";

export function useSeriesFocus(
  initialHidden?: ReadonlyArray<ChartSeriesKey>
) {
  const [hoveredSeries, setHoveredSeries] =
    React.useState<ChartSeriesKey | null>(null);
  const [hiddenSeries, setHiddenSeries] = React.useState<Set<ChartSeriesKey>>(
    () => new Set(initialHidden)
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
  status?: ForecastResponse["status"];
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

const COMPACT_CHART_QUERY = "(max-width: 639px)";

function subscribeToCompactChart(onChange: () => void) {
  const query = window.matchMedia(COMPACT_CHART_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function ForecastChartLegend({
  showActual = true,
  showForecast = true,
  showBaseline = false,
  showPeakZone = true,
  showUncertainty = true,
  showQualityMarkers,
  hoveredSeries = null,
  onHoverSeries,
  hiddenSeries,
  onToggleSeries,
}: {
  showActual?: boolean;
  showForecast?: boolean;
  showBaseline?: boolean;
  showPeakZone?: boolean;
  showUncertainty?: boolean;
  showQualityMarkers?: boolean;
  hoveredSeries?: ChartSeriesKey | null;
  onHoverSeries?: (key: ChartSeriesKey | null) => void;
  hiddenSeries?: ReadonlySet<ChartSeriesKey>;
  onToggleSeries?: (key: ChartSeriesKey) => void;
}) {
  const t = useTranslations("common.chart");
  const interactive = Boolean(onHoverSeries || onToggleSeries);
  const includeQualityMarkers = showQualityMarkers ?? showBaseline;

  function renderInteractiveItem(
    key: ChartSeriesKey,
    label: string,
    swatch: React.ReactNode
  ) {
    const isHidden = hiddenSeries?.has(key) ?? false;
    const isDimmed =
      !isHidden && hoveredSeries !== null && hoveredSeries !== key;

    if (!interactive) {
      return (
        <span className="inline-flex items-center gap-1.5">
          {swatch}
          {label}
        </span>
      );
    }

    return (
      <label
        onMouseEnter={() => {
          if (!isHidden) onHoverSeries?.(key);
        }}
        onMouseLeave={() => onHoverSeries?.(null)}
        className={cn(
          "inline-flex cursor-pointer select-none items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-all",
          isHidden
            ? "border-border/65 bg-transparent text-muted-foreground/65 hover:border-border hover:bg-surface-subtle/50 hover:text-muted-foreground"
            : "border-border/80 bg-surface-subtle/40 text-foreground hover:border-border hover:bg-surface-subtle/80",
          isDimmed && "opacity-45"
        )}
      >
        <Checkbox
          checked={!isHidden}
          onCheckedChange={() => {
            onHoverSeries?.(null);
            onToggleSeries?.(key);
          }}
          className="size-3.5 rounded-[3px] border-slate-300 bg-card after:hidden data-checked:border-accent-blue data-checked:bg-accent-blue data-checked:text-white dark:border-slate-600 dark:data-checked:border-accent-blue dark:data-checked:bg-accent-blue [&_[data-slot=checkbox-indicator]>svg]:size-3"
        />
        <span className={cn("inline-flex items-center", isHidden && "opacity-45")}>
          {swatch}
        </span>
        <span className="font-medium leading-none">{label}</span>
      </label>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      {showActual &&
        renderInteractiveItem(
          "actual",
          t("actual"),
          <span
            aria-hidden="true"
            className="w-3.5 border-t-2 border-foreground"
          />
        )}
      {showForecast && renderInteractiveItem(
        "forecast",
        t("forecast"),
        <span
          aria-hidden="true"
          className="w-3.5 border-t-2 border-dashed border-accent-blue"
        />
      )}
      {showBaseline &&
        renderInteractiveItem(
          "baseline",
          t("baseline"),
          <span
            aria-hidden="true"
            className="w-3.5 border-t-2 border-dotted border-status-warn"
          />
        )}
      {showUncertainty &&
        renderInteractiveItem(
          "uncertainty",
          t("uncertainty"),
          <span
            aria-hidden="true"
            className="size-2.5 rounded-[2px] border border-violet-500/45 bg-violet-500/20"
          />
        )}
      {includeQualityMarkers && (
        <>
          {renderInteractiveItem(
            "caughtPeak",
            t("caughtPeak"),
            <span
              aria-hidden="true"
              className="size-2 rounded-full bg-status-ok"
            />
          )}
          {renderInteractiveItem(
            "falseAlarm",
            t("falseAlarm"),
            <span
              aria-hidden="true"
              className="size-2 rotate-45 bg-status-warn"
            />
          )}
        </>
      )}
      {showPeakZone && !showBaseline && (
        <span className="inline-flex items-center gap-1.5 px-1.5 py-1 text-xs text-muted-foreground">
          <span
            aria-hidden="true"
            className="size-2.5 rounded-[2px] border border-brand-primary/35 bg-brand-tint"
          />
          {t("peakZone")}
        </span>
      )}
    </div>
  );
}

export function EventComparisonLegend({
  showUncertainty = true,
  hoveredSeries = null,
  onHoverSeries,
  hiddenSeries,
  onToggleSeries,
}: {
  showUncertainty?: boolean;
  hoveredSeries?: ChartSeriesKey | null;
  onHoverSeries?: (key: ChartSeriesKey | null) => void;
  hiddenSeries?: ReadonlySet<ChartSeriesKey>;
  onToggleSeries?: (key: ChartSeriesKey) => void;
} = {}) {
  const t = useTranslations("common.chart");
  const interactive = Boolean(onHoverSeries || onToggleSeries);

  function renderItem(
    key: "withEvent" | "withoutEvent" | "uncertainty",
    label: string,
    swatch: React.ReactNode
  ) {
    const isHidden = hiddenSeries?.has(key) ?? false;
    const isDimmed =
      !isHidden && hoveredSeries !== null && hoveredSeries !== key;

    if (!interactive) {
      return (
        <span className="inline-flex items-center gap-1.5">
          {swatch}
          {label}
        </span>
      );
    }

    return (
      <label
        onMouseEnter={() => {
          if (!isHidden) onHoverSeries?.(key);
        }}
        onMouseLeave={() => onHoverSeries?.(null)}
        className={cn(
          "inline-flex cursor-pointer select-none items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-all",
          isHidden
            ? "border-border/65 bg-transparent text-muted-foreground/65 hover:border-border hover:bg-surface-subtle/50 hover:text-muted-foreground"
            : "border-border/80 bg-surface-subtle/40 text-foreground hover:border-border hover:bg-surface-subtle/80",
          isDimmed && "opacity-45"
        )}
      >
        <Checkbox
          checked={!isHidden}
          onCheckedChange={() => {
            onHoverSeries?.(null);
            onToggleSeries?.(key);
          }}
          className="size-3.5 rounded-[3px] border-slate-300 bg-card after:hidden data-checked:border-accent-blue data-checked:bg-accent-blue data-checked:text-white dark:border-slate-600 dark:data-checked:border-accent-blue dark:data-checked:bg-accent-blue [&_[data-slot=checkbox-indicator]>svg]:size-3"
        />
        <span className={cn("inline-flex items-center", isHidden && "opacity-45")}>
          {swatch}
        </span>
        <span className="font-medium leading-none">{label}</span>
      </label>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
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
      {showUncertainty &&
        renderItem(
          "uncertainty",
          t("uncertainty"),
          <span
            aria-hidden="true"
            className="size-2.5 rounded-[2px] border border-violet-500/45 bg-violet-500/20"
          />
        )}
    </div>
  );
}

export function ForecastSourceLabel({ forecast }: { forecast: ForecastResponse }) {
  const t = useTranslations("common.chart.source");
  const format = useFormatter();
  const provenance = forecast.provenance;
  const source = forecast.status === "stale" ? "saved_view" : provenance?.source
    ?? (forecast.status === "loading" ? "loading" : forecast.status === "unavailable" ? "unavailable" : "replay");
  const issued = provenance?.issuedAt
    ? format.dateTime(new Date(provenance.issuedAt), { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Algiers" })
    : null;
  return (
    <span className="inline-flex items-center rounded-full border border-border bg-surface-subtle px-2 py-0.5 text-[11px] font-medium text-muted-foreground"
      title={[...(provenance?.modelVersions ?? []), issued,
        provenance?.intervalLevel && provenance.source !== "fallback" && provenance.source !== "mixed"
          ? t("interval", { value: format.number(provenance.intervalLevel, { style: "percent" }) }) : null
      ].filter(Boolean).join(" · ") || undefined}>
      {t(source)}
    </span>
  );
}

export function ForecastChart({
  series,
  status,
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
  const chartTheme = useChartTheme();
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
    const forecastData = series.map((p) => p.forecastAvailable === false ? null : p.forecast);
    const lowerBand = series.map((p) => p.intervalAvailable === false || p.forecastAvailable === false ? null : p.lowerBound);
    const bandDelta = series.map((p) =>
      p.intervalAvailable === false || p.forecastAvailable === false ? null : Math.max(0, p.upperBound - p.lowerBound)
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

    // Event flag pins along the forecast series:
    // 1. Deduplicate per eventId (keep the highest-volume point of each event)
    // 2. Cap & space out inline pins on wide timelines so badges never stack into a wall
    //    (all events remain readable in hover tooltips).
    const bestPointByEvent = new Map<
      string,
      { idx: number; point: ForecastPoint; info: { title: string; event: EventItem } }
    >();
    series.forEach((p, idx) => {
      if (!p.eventId) return;
      const info = eventById.get(p.eventId);
      if (!info) return;
      const current = bestPointByEvent.get(p.eventId);
      const metric = p.actual ?? p.forecast;
      const prevMetric = current ? (current.point.actual ?? current.point.forecast) : -1;
      if (!current || metric > prevMetric) {
        bestPointByEvent.set(p.eventId, { idx, point: p, info });
      }
    });

    const maxInlinePins = series.length > 60 ? 4 : series.length > 24 ? 5 : 6;
    const minPinGap = Math.max(2, Math.floor(series.length / (maxInlinePins + 2)));
    const prioritizedCandidates = Array.from(bestPointByEvent.values()).sort((a, b) => {
      const aPriority =
        (a.info.event.status === "pending_approval" ? 3 : 0) +
        (a.point.isPeak ? 2 : 0) +
        (a.info.event.expectedImpact === "high" ? 1 : 0);
      const bPriority =
        (b.info.event.status === "pending_approval" ? 3 : 0) +
        (b.point.isPeak ? 2 : 0) +
        (b.info.event.expectedImpact === "high" ? 1 : 0);
      if (bPriority !== aPriority) return bPriority - aPriority;
      return (b.point.actual ?? b.point.forecast) - (a.point.actual ?? a.point.forecast);
    });

    const selectedEventPoints: typeof prioritizedCandidates = [];
    for (const candidate of prioritizedCandidates) {
      if (selectedEventPoints.length >= maxInlinePins) break;
      const tooClose = selectedEventPoints.some(
        (chosen) => Math.abs(chosen.idx - candidate.idx) < minPinGap
      );
      if (!tooClose) selectedEventPoints.push(candidate);
    }
    const rawEventPoints = selectedEventPoints.sort((a, b) => a.idx - b.idx);

    const {
      ink: INK,
      slate: SLATE,
      muted: MUTED,
      border: BORDER,
      cardBg: CARD_BG,
      tooltipBg: TOOLTIP_BG,
      tooltipBorder: TOOLTIP_BORDER,
      tooltipShadow: TOOLTIP_SHADOW,
      tooltipDivider: TOOLTIP_DIVIDER,
      forecastBlue: FORECAST_BLUE,
      forecastBand: FORECAST_BAND,
      uncertaintyPurple: UNCERTAINTY_PURPLE,
      satimRed: SATIM_RED,
      satimTint: SATIM_TINT,
      warnAmber: WARN_AMBER,
      okGreen: OK_GREEN,
    } = chartTheme;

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
          ? chartTheme.eventPendingText
          : isPeakEvent
            ? chartTheme.eventPeakText
            : chartTheme.eventDefaultText;
        const labelBg = isPending
          ? chartTheme.eventPendingBg
          : isPeakEvent
            ? chartTheme.eventPeakBg
            : chartTheme.eventDefaultBg;
        const labelBorder = isPending
          ? chartTheme.eventPendingBorder
          : isPeakEvent
            ? chartTheme.eventPeakBorder
            : chartTheme.eventDefaultBorder;

        return {
          name: info.title,
          coord: [idx, p.forecast],
          value: info.title,
          eventId: p.eventId,
          symbol: "circle",
          symbolSize: compact ? 11 : 9,
          itemStyle: {
            color: dotColor,
            borderColor: CARD_BG,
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

    // Optional backtest caught-peak / false-alarm scatter layers (independently toggleable)
    const caughtPeakPoints: Array<[number, number]> = [];
    const falseAlarmPoints: Array<[number, number]> = [];
    if (peakAnnotations) {
      peakAnnotations.forEach((pt, idx) => {
        if (pt.peakDetected === "caught" && pt.actual !== undefined) {
          caughtPeakPoints.push([idx, pt.actual]);
        } else if (pt.peakDetected === "false_alarm") {
          falseAlarmPoints.push([idx, pt.forecast]);
        }
      });
    }

    // Highlighted row marker from Forecasts drill-down table
    const highlightIdx = highlightedTimestamp
      ? series.findIndex((p) => p.timestamp === highlightedTimestamp)
      : -1;

    const markLines: Array<Record<string, unknown>> = [];
    if (!showBaseline && !compareWithoutEvent && singlePointPeakLines.length > 0) {
      markLines.push(...singlePointPeakLines);
    }
    if (thresholdValue) {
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
          backgroundColor: chartTheme.thresholdPillBg,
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
    const hideUncertainty = hiddenSeriesKeys?.has("uncertainty") ?? false;
    const hideWithout = hiddenSeriesKeys?.has("withoutEvent") ?? false;
    const hideBaseline = hiddenSeriesKeys?.has("baseline") ?? false;
    const hideCaughtPeak = hiddenSeriesKeys?.has("caughtPeak") ?? false;
    const hideFalseAlarm = hiddenSeriesKeys?.has("falseAlarm") ?? false;

    const liftDeltaData = series.map((p) =>
      p.withoutEvent !== undefined ? Math.max(0, p.forecast - p.withoutEvent) : 0
    );

    const chartSeries: Array<Record<string, unknown>> = [
      // Uncertainty band (stacked transparent lower + shaded range)
      ...(!hidePrimary && !hideUncertainty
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

      // Counterfactual event-lift fill strictly between Without-event and With-event curves
      ...(compareWithoutEvent && !hidePrimary && !hideWithout
        ? [
            {
              name: "_liftBase",
              type: "line",
              data: withoutEventData,
              smooth: 0.22,
              stack: "eventLift",
              symbol: "none",
              lineStyle: { opacity: 0 },
              areaStyle: { opacity: 0 },
              silent: true,
              tooltip: { show: false },
            },
            {
              name: "_liftDelta",
              type: "line",
              data: liftDeltaData,
              smooth: 0.22,
              stack: "eventLift",
              symbol: "none",
              lineStyle: { opacity: 0 },
              areaStyle: { color: "rgba(225, 37, 27, 0.13)" },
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
              markArea:
                peakAreas.length > 0 && !showBaseline && !compareWithoutEvent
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
        markLine:
          hidePrimary && markLines.length > 0
            ? {
                silent: true,
                symbol: ["none", "none"],
                data: markLines,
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

    if (caughtPeakPoints.length > 0 && !hideCaughtPeak) {
      chartSeries.push({
        name: tChart("caughtPeak"),
        type: "scatter",
        data: caughtPeakPoints,
        symbol: "circle",
        symbolSize: 9,
        z: 6,
        emphasis: {
          focus: "series",
          blurScope: "coordinateSystem",
          scale: 1.35,
        },
        blur: { itemStyle: { opacity: 0.2 } },
        itemStyle: {
          color: OK_GREEN,
          borderColor: CARD_BG,
          borderWidth: 1.75,
        },
      });
    }

    if (falseAlarmPoints.length > 0 && !hideFalseAlarm) {
      chartSeries.push({
        name: tChart("falseAlarm"),
        type: "scatter",
        data: falseAlarmPoints,
        symbol: "diamond",
        symbolSize: 10,
        z: 6,
        emphasis: {
          focus: "series",
          blurScope: "coordinateSystem",
          scale: 1.35,
        },
        blur: { itemStyle: { opacity: 0.2 } },
        itemStyle: {
          color: WARN_AMBER,
          borderColor: CARD_BG,
          borderWidth: 1.75,
        },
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
        backgroundColor: TOOLTIP_BG,
        borderColor: TOOLTIP_BORDER,
        borderWidth: 1,
        padding: [10, 12],
        textStyle: {
          color: INK,
          fontSize: 12,
          fontFamily: "var(--font-plus-jakarta), sans-serif",
        },
        extraCssText:
          `box-shadow: ${TOOLTIP_SHADOW}; border-radius: 8px;`,
        axisPointer: {
          type: "line",
          lineStyle: {
            color: chartTheme.isDark
              ? "rgba(241, 245, 249, 0.24)"
              : "rgba(15, 23, 42, 0.22)",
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
          if (!hideActual && pt.actual !== undefined) {
            rows.push(
              `<div style="display:flex;justify-content:space-between;gap:18px;margin-top:4px;"><span style="color:${SLATE};"><span style="display:inline-block;width:8px;height:2px;background:${INK};vertical-align:middle;margin-right:6px;"></span>${tChart("actual")}</span><strong style="font-variant-numeric:tabular-nums;">${format.number(pt.actual)}</strong></div>`
            );
          }
          if (!hidePrimary && pt.forecastAvailable !== false) {
            rows.push(
              `<div style="display:flex;justify-content:space-between;gap:18px;margin-top:4px;"><span style="color:${SLATE};"><span style="display:inline-block;width:8px;height:2px;border-top:2px dashed ${compareWithoutEvent ? SATIM_RED : FORECAST_BLUE};vertical-align:middle;margin-right:6px;"></span>${compareWithoutEvent ? tChart("withEvent") : tChart("forecast")}</span><strong style="font-variant-numeric:tabular-nums;color:${pt.isPeak ? SATIM_RED : FORECAST_BLUE};">${format.number(pt.forecast)}</strong></div>`
            );
          }
          if (compareWithoutEvent && !hideWithout && pt.withoutEvent !== undefined) {
            const delta = pt.forecast - pt.withoutEvent;
            const lift = Math.round(
              (delta / Math.max(1, pt.withoutEvent)) * 100
            );
            rows.push(
              `<div style="display:flex;justify-content:space-between;gap:18px;margin-top:4px;"><span style="color:${SLATE};"><span style="display:inline-block;width:8px;height:2px;border-top:2px dashed ${FORECAST_BLUE};vertical-align:middle;margin-right:6px;"></span>${tChart("withoutEvent")}</span><span style="font-variant-numeric:tabular-nums;">${format.number(pt.withoutEvent)}</span></div>`
            );
            if (!hidePrimary && delta > 0) {
              rows.push(
                `<div style="display:flex;justify-content:space-between;gap:18px;margin-top:4px;font-size:11px;color:${SATIM_RED};font-weight:600;"><span>${tChart("gap")}</span><span style="font-variant-numeric:tabular-nums;">+${format.number(delta, { notation: "compact", maximumFractionDigits: 1 })} (+${lift}%)</span></div>`
              );
            }
          }
          if (showBaseline && !hideBaseline && pt.baseline !== undefined) {
            rows.push(
              `<div style="display:flex;justify-content:space-between;gap:18px;margin-top:4px;"><span style="color:${SLATE};"><span style="display:inline-block;width:8px;height:2px;border-top:2px dotted ${WARN_AMBER};vertical-align:middle;margin-right:6px;"></span>${tChart("baseline")}</span><span style="font-variant-numeric:tabular-nums;">${format.number(pt.baseline)}</span></div>`
            );
          }
          if (!hidePrimary && !hideUncertainty && pt.intervalAvailable !== false && pt.forecastAvailable !== false) {
            rows.push(
              `<div style="display:flex;justify-content:space-between;gap:18px;margin-top:4px;font-size:11px;color:${MUTED};"><span><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:rgba(124,58,237,0.2);border:1px solid ${UNCERTAINTY_PURPLE};vertical-align:middle;margin-right:6px;"></span>${tChart("uncertainty")}</span><span style="font-variant-numeric:tabular-nums;">${format.number(pt.lowerBound, { notation: "compact" })} – ${format.number(pt.upperBound, { notation: "compact" })}</span></div>`
            );
          }
          if (pt.thresholdCrossed) {
            rows.push(`<div style="margin-top:4px;color:${WARN_AMBER};">${tChart("thresholdCrossed")}</div>`);
          }
          const ann = peakAnnotations?.[idx]?.peakDetected;
          if (ann === "caught" && !hideCaughtPeak) {
            rows.push(
              `<div style="display:flex;align-items:center;gap:6px;margin-top:5px;font-size:11px;font-weight:600;color:${OK_GREEN};"><span style="display:inline-block;width:7px;height:7px;border-radius:9999px;background:${OK_GREEN};"></span>${tChart("caughtPeak")}</div>`
            );
          } else if (ann === "false_alarm" && !hideFalseAlarm) {
            rows.push(
              `<div style="display:flex;align-items:center;gap:6px;margin-top:5px;font-size:11px;font-weight:600;color:${WARN_AMBER};"><span style="display:inline-block;width:7px;height:7px;transform:rotate(45deg);background:${WARN_AMBER};"></span>${tChart("falseAlarm")}</div>`
            );
          }
          if (pt.eventId && eventById.has(pt.eventId)) {
            const info = eventById.get(pt.eventId)!;
            const evColor =
              info.event.status === "pending_approval"
                ? WARN_AMBER
                : pt.isPeak
                  ? SATIM_RED
                  : FORECAST_BLUE;
            rows.push(
              `<div style="margin-top:6px;padding-top:6px;border-top:1px solid ${TOOLTIP_DIVIDER};font-size:11px;font-weight:600;color:${evColor};">${info.title}</div>`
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
          color: MUTED,
          fontSize: 11,
          fontWeight: 500,
        },
        axisLine: {
          show: true,
          lineStyle: { color: BORDER, width: 1 },
        },
        axisTick: {
          show: true,
          length: 4,
          lineStyle: { color: BORDER },
        },
        axisLabel: {
          color: MUTED,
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
          color: MUTED,
          fontSize: 11,
          fontWeight: 500,
        },
        axisLine: { show: false },
        axisTick: {
          show: true,
          length: 4,
          lineStyle: { color: BORDER },
        },
        splitNumber: 4,
        splitLine: {
          lineStyle: {
            color: chartTheme.isDark ? chartTheme.splitLine : "#E2E8F0",
            type: "dotted",
            width: 1,
          },
        },
        axisLabel: {
          color: MUTED,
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
    chartTheme,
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

  if (!series.some((point) => point.actual !== undefined || point.forecastAvailable !== false)) {
    return status === "loading" ? <Skeleton className="w-full" style={{ height }} />
      : <div className="grid place-items-center text-sm text-muted-foreground" style={{ height }}>
          {tChart("unavailable")}
        </div>;
  }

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
