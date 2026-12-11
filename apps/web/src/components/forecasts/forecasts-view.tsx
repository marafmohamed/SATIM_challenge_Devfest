"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  ArrowsUpDownIcon,
  ArrowUpIcon,
  ArrowDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from "@heroicons/react/20/solid";
import { flexRender, type SortingState } from "@tanstack/react-table";
import {
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useLegacyTable,
  type LegacyColumnDef,
} from "@tanstack/react-table/legacy";
import type { EChartsCoreOption } from "echarts/core";
import { usePathname, useRouter } from "@/i18n/navigation";
import {
  dataSource,
  getDemoStepMeta,
  resolveEventTitle,
  type BankFilter,
  type ChannelFilter,
  type EventCategory,
  type EventItem,
  type ForecastPoint,
} from "@/lib/data";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { MetricRow, type BareMetricItem } from "@/components/console/metric-row";
import { FilterBar } from "@/components/console/filter-bar";
import { TimelineRangeScrubber } from "@/components/console/timeline-range-scrubber";
import {
  ChartCard,
  ChartZoomButtons,
  useChartZoom,
} from "@/components/console/chart-card";
import {
  EventComparisonLegend,
  ForecastChart,
  ForecastChartLegend,
  useSeriesFocus,
} from "@/components/console/forecast-chart";
import { ChannelMixChart } from "@/components/console/channel-mix-chart";
import { EChart } from "@/components/console/echart";
import { EventSheet } from "@/components/console/event-sheet";
import { CategoryIcon } from "@/components/console/icons";
import {
  ChannelPill,
  ConfidenceMark,
  StatusBadge,
} from "@/components/console/status-badges";
import { cn } from "@/lib/utils";
import { PAYMENT_TIME_ZONE, paymentDate } from "@/lib/payment-time";

type ForecastTab = "forecast" | "quality" | "impact";
type HorizonMode = "1h" | "24h" | "7d" | "custom";

const BREAKDOWN_PAGE_SIZE = 10;
const HOUR_MS = 3_600_000;

export function ForecastsView() {
  const t = useTranslations("pages.forecasts");
  const tCommon = useTranslations("common");
  const tEvents = useTranslations("eventsData");
  const tBank = useTranslations("pages.bankSpace");
  const format = useFormatter();
  const formatPercent = React.useCallback(
    (value: number, signDisplay?: "always") =>
      format.number(value / 100, { style: "percent", maximumFractionDigits: 1, signDisplay }),
    [format]
  );
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const { account } = useDemoSession();
  const isBank = account.bankId !== null;
  const { queryContext, approveEvent } = useDemoReplay();

  const initialTab = ((): ForecastTab => {
    const raw = searchParams.get("tab");
    if (raw === "quality" || raw === "impact") return raw;
    return "forecast";
  })();

  const initialChannel = ((): ChannelFilter => {
    const raw = searchParams.get("channel");
    if (
      raw === "cards" ||
      raw === "internet" ||
      raw === "mobile" ||
      raw === "pos" ||
      raw === "atm"
    ) {
      return raw;
    }
    return "all";
  })();

  const initialHorizon = ((): HorizonMode => {
    const raw = searchParams.get("horizon");
    if (raw === "1h" || raw === "24h" || raw === "7d") return raw;
    return isBank ? "24h" : "custom";
  })();

  const focusParam = searchParams.get("focus");
  const [tab, setTab] = React.useState<ForecastTab>(initialTab);
  const [channel, setChannel] = React.useState<ChannelFilter>(initialChannel);
  const [bank, setBank] = React.useState<BankFilter>("all");
  const [horizonMode, setHorizonMode] =
    React.useState<HorizonMode>(initialHorizon);
  const [tableFilter, setTableFilter] = React.useState<"all" | "peaks">("all");
  const [eventCategory, setEventCategory] = React.useState<EventCategory | "all">("all");
  const breakdownTitleId = React.useId();
  const [highlightedTs, setHighlightedTs] = React.useState<string | null>(
    focusParam
  );
  React.useEffect(() => {
    setChannel(initialChannel);
    setHorizonMode(initialHorizon);
  }, [initialChannel, initialHorizon]);
  const [sorting, setSorting] = React.useState<SortingState>([
    { id: "timestamp", desc: true },
  ]);
  const [selectedEventSheetId, setSelectedEventSheetId] = React.useState<
    string | null
  >(null);
  const forecastFocus = useSeriesFocus();
  const qualityFocus = useSeriesFocus();
  const impactFocus = useSeriesFocus();
  const forecastZoom = useChartZoom();
  const qualityZoom = useChartZoom();
  const impactZoom = useChartZoom();

  const effectiveBank: BankFilter =
    account.role === "OPERATOR"
      ? bank
      : queryContext.bankId ?? "all";

  const scopedCtx = React.useMemo(
    () => ({
      ...queryContext,
      channel,
      bankId: effectiveBank,
    }),
    [queryContext, channel, effectiveBank]
  );

  // Full 7-month daily timeline for the TimelineRangeScrubber
  const fullTimeline = React.useMemo(
    () => dataSource.getTimelineSeries(scopedCtx),
    [scopedCtx]
  );
  const nowDate = paymentDate(getDemoStepMeta(queryContext.demoStep).nowIso);

  const defaultDailyRange = React.useMemo(() => {
    const nowIdx = fullTimeline.findIndex((p) => p.date >= nowDate);
    const anchor = nowIdx >= 0 ? nowIdx : fullTimeline.length - 20;
    if (initialHorizon === "7d") {
      return {
        start: Math.max(0, anchor - 5),
        end: Math.min(fullTimeline.length - 1, anchor + 7),
      };
    }
    return {
      start: Math.max(0, anchor - 14),
      end: Math.min(fullTimeline.length - 1, anchor + 14),
    };
  }, [fullTimeline, nowDate, initialHorizon]);

  const [rangeStart, setRangeStart] = React.useState<number>(
    defaultDailyRange.start
  );
  const [rangeEnd, setRangeEnd] = React.useState<number>(defaultDailyRange.end);

  // Historical backtest scrubber (Model quality tab) — default Aug 15 → Dec 16 so Mawlid & Back-to-School peaks appear immediately!
  const historicalTimeline = React.useMemo(
    () => fullTimeline.filter((p) => p.actual !== undefined),
    [fullTimeline]
  );

  const [histStart, setHistStart] = React.useState<number>(() => {
    const aug15 = historicalTimeline.findIndex((p) => p.date >= "2026-08-15");
    return aug15 >= 0 ? aug15 : Math.max(0, historicalTimeline.length - 120);
  });
  const [histEnd, setHistEnd] = React.useState<number>(() =>
    Math.max(1, historicalTimeline.length - 1)
  );

  React.useEffect(() => {
    const maxH = Math.max(1, historicalTimeline.length - 1);
    setHistEnd((prev) => Math.min(prev, maxH));
    setHistStart((prev) => Math.min(prev, Math.max(0, maxH - 14)));
  }, [historicalTimeline.length]);

  const events = React.useMemo(
    () => dataSource.getEvents({ ...scopedCtx, channel: "all" }),
    [scopedCtx]
  );

  const [selectedImpactEventId, setSelectedImpactEventId] =
    React.useState<string>("evt-aadl-dec17");
  const impactEvents = events.filter((event) => !event.sharedOnly);
  const impactEventId = impactEvents.find((event) => event.id === selectedImpactEventId)?.id ?? impactEvents[0]?.id;

  const activeImpact = React.useMemo(
    () => impactEventId ? dataSource.getEventImpact(scopedCtx, impactEventId) : null,
    [scopedCtx, impactEventId]
  );

  function handleTabChange(next: string) {
    const nextTab = next as ForecastTab;
    setTab(nextTab);
    const params = new URLSearchParams(searchParams.toString());
    if (nextTab === "forecast") params.delete("tab");
    else params.set("tab", nextTab);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  function handleHorizonModeChange(mode: HorizonMode) {
    setHorizonMode(mode);
    setHighlightedTs(null);
    if (mode === "7d") {
      const nowIdx = fullTimeline.findIndex((p) => p.date >= nowDate);
      const anchor = nowIdx >= 0 ? nowIdx : fullTimeline.length - 15;
      setRangeStart(Math.max(0, anchor - 5));
      setRangeEnd(Math.min(fullTimeline.length - 1, anchor + 7));
    } else if (mode === "custom") {
      const nowIdx = fullTimeline.findIndex((p) => p.date >= nowDate);
      const anchor = nowIdx >= 0 ? nowIdx : fullTimeline.length - 15;
      setRangeStart(Math.max(0, anchor - 14));
      setRangeEnd(Math.min(fullTimeline.length - 1, anchor + 14));
    }
  }

  const isHourly = horizonMode === "1h" || horizonMode === "24h" || (isBank && horizonMode === "7d");

  // Hourly response for 1h / 24h modes + ChannelMix source
  const hourlyForecast = React.useMemo(
    () =>
      dataSource.getOverviewForecast(
        scopedCtx,
        horizonMode === "1h" ? "1h" : isBank && horizonMode === "7d" ? "7d" : "24h"
      ),
    [scopedCtx, horizonMode, isBank]
  );

  // Daily slice for 7d / Custom modes
  const slicedDaily = React.useMemo(
    () => fullTimeline.slice(rangeStart, rangeEnd + 1),
    [fullTimeline, rangeStart, rangeEnd]
  );

  const activeSeries: ForecastPoint[] = React.useMemo(() => {
    if (isHourly) return hourlyForecast.series;
    return slicedDaily.map((d) => ({
      timestamp: d.timestamp,
      actual: d.actual,
      forecast: d.forecast,
      lowerBound: d.lowerBound,
      upperBound: d.upperBound,
      baseline: d.baseline,
      threshold: d.threshold,
      isPeak: d.isPeak,
      eventId: d.eventId,
    }));
  }, [isHourly, hourlyForecast.series, slicedDaily]);

  const focusedAlertTime = isBank && channel === initialChannel && horizonMode === initialHorizon
    && focusParam && Number.isFinite(Date.parse(focusParam)) ? focusParam : null;

  // Resolve `?focus=` peak timestamp to the closest point in the active series
  React.useEffect(() => {
    if (isBank) {
      if (!focusedAlertTime) return;
      const target = activeSeries.find((point) => Date.parse(point.timestamp) === Date.parse(focusedAlertTime));
      setHighlightedTs(target?.timestamp ?? null);
      return;
    }
    if (!focusParam || activeSeries.length === 0) return;
    const targetMs = Date.parse(focusParam);
    if (Number.isNaN(targetMs)) return;
    let bestTs = activeSeries[0].timestamp;
    let bestDist = Infinity;
    for (const pt of activeSeries) {
      const dist = Math.abs(Date.parse(pt.timestamp) - targetMs);
      if (dist < bestDist) {
        bestDist = dist;
        bestTs = pt.timestamp;
      }
    }
    setHighlightedTs(bestTs);
  }, [focusParam, focusedAlertTime, activeSeries, isBank]);

  const showMix = channel === "all" && (!isBank || isHourly);
  const highlightedPoint = activeSeries.find((row) => row.timestamp === highlightedTs);
  const chartThreshold = isBank && channel !== "all" && isHourly ? undefined : activeSeries[0]?.threshold;

  // Live metrics for active horizon / scrubbed range
  const forecastMetrics: BareMetricItem[] = React.useMemo(() => {
    const metricSeries = isBank && isHourly ? activeSeries.filter((point) => point.actual === undefined) : activeSeries;
    const total = metricSeries.reduce((acc, p) => acc + p.forecast, 0);
    const peakPt = metricSeries.reduce(
      (best, p) => (p.forecast > best.forecast ? p : best),
      metricSeries[0]
    );
    const peaksInRange = metricSeries.filter((p) => p.isPeak).length;
    const avgUnc =
      metricSeries.length > 0
        ? Number(
            (
              (metricSeries.reduce(
                (acc, p) =>
                  acc +
                  (p.upperBound - p.lowerBound) / (2 * Math.max(1, p.forecast)),
                0
              ) /
              metricSeries.length) *
              100
            ).toFixed(1)
          )
        : 0;

    return [
      {
        id: "total-selected",
        label: t("kpi.totalSelected"),
        tooltip: t("kpi.totalSelectedTip"),
        numericValue: total,
        hero: true,
        compact: total >= 100_000_000,
      },
      {
        id: "peak-volume",
        label: t("kpi.peakVolume"),
        tooltip: t("kpi.peakVolumeTip"),
        numericValue: peakPt?.forecast ?? 0,
        tone: peakPt?.isPeak ? "alert" : "default",
        subline: peakPt
          ? format.dateTime(
              new Date(peakPt.timestamp),
              isHourly
                ? {
                    day: "2-digit",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                    timeZone: PAYMENT_TIME_ZONE,
                  }
                : { day: "2-digit", month: "short", timeZone: PAYMENT_TIME_ZONE }
            )
          : undefined,
      },
      {
        id: "peaks-in-range",
        label: t("kpi.peaksInRange"),
        tooltip: t("kpi.peaksInRangeTip"),
        numericValue: peaksInRange,
        tone: peaksInRange > 0 ? "alert" : "positive",
      },
      {
        id: "avg-uncertainty",
        label: t("kpi.uncertainty"),
        tooltip: t("kpi.uncertaintyTip"),
        displayValue: `±${formatPercent(avgUnc)}`,
      },
    ];
  }, [activeSeries, isBank, isHourly, t, format, formatPercent]);

  const categoryEvents = React.useMemo(
    () => events.filter((event) => event.status !== "rejected" && (
      channel === "all" || event.channels.includes(channel)
    )),
    [events, channel]
  );
  const eventCategories = React.useMemo(
    () => Array.from(new Set(categoryEvents.map((event) => event.category))),
    [categoryEvents]
  );
  const activeCategory = eventCategory !== "all" && eventCategories.includes(eventCategory)
    ? eventCategory
    : "all";
  const allRows = React.useMemo(() => {
    if (activeCategory === "all") return activeSeries;

    const windows = categoryEvents
      .filter((event) => event.category === activeCategory)
      .map((event) => ({ start: Date.parse(event.startAt), end: Date.parse(event.endAt) }));
    const interval = isHourly ? HOUR_MS : 24 * HOUR_MS;

    return activeSeries.filter((point) => {
      const timestamp = Date.parse(point.timestamp);
      // Daily chart points are stamped at noon, but represent the full UTC day.
      const start = isHourly ? timestamp : Math.floor(timestamp / interval) * interval;
      return windows.some((event) => event.start < start + interval && event.end > start);
    });
  }, [activeCategory, activeSeries, categoryEvents, isHourly]);
  const peaksCount = React.useMemo(
    () => allRows.filter((r) => r.isPeak).length,
    [allRows]
  );

  const filteredRows = React.useMemo(
    () => (tableFilter === "peaks" ? allRows.filter((r) => r.isPeak) : allRows),
    [allRows, tableFilter]
  );

  const columns = React.useMemo<LegacyColumnDef<ForecastPoint>[]>(
    () => [
      {
        accessorKey: "timestamp",
        header: t("table.time"),
        cell: ({ row }) => (
          <span className="font-mono text-xs text-foreground tabular-nums">
            {format.dateTime(
              new Date(row.original.timestamp),
              isHourly
                ? {
                    day: "2-digit",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                    timeZone: PAYMENT_TIME_ZONE,
                  }
                : {
                    weekday: "short",
                    day: "2-digit",
                    month: "short",
                    timeZone: PAYMENT_TIME_ZONE,
                  }
            )}
          </span>
        ),
      },
      {
        accessorKey: "forecast",
        header: t("table.forecast"),
        cell: ({ row }) => (
          <span
            className={cn(
              "font-semibold tabular-nums",
              row.original.isPeak ? "text-brand-primary" : "text-foreground"
            )}
          >
            {format.number(row.original.forecast)}
          </span>
        ),
      },
      {
        id: "range",
        accessorFn: (row) => row.upperBound - row.lowerBound,
        header: t("table.range"),
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground tabular-nums">
            {format.number(row.original.lowerBound, { notation: "compact" })}
            {" – "}
            {format.number(row.original.upperBound, { notation: "compact" })}
          </span>
        ),
      },
      {
        accessorKey: "actual",
        header: t("table.actual"),
        cell: ({ row }) =>
          row.original.actual !== undefined ? (
            <span className="tabular-nums text-foreground">
              {format.number(row.original.actual)}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: "gap",
        accessorFn: (row) =>
          row.actual !== undefined
            ? ((row.actual - row.forecast) / Math.max(1, row.forecast)) * 100
            : null,
        header: t("table.gap"),
        cell: ({ row }) => {
          if (row.original.actual === undefined) {
            return <span className="text-muted-foreground">—</span>;
          }
          const pct =
            ((row.original.actual - row.original.forecast) /
              Math.max(1, row.original.forecast)) *
            100;
          return (
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {formatPercent(pct, "always")}
            </span>
          );
        },
      },
      {
        accessorKey: "isPeak",
        header: t("table.status"),
        cell: ({ row }) =>
          row.original.isPeak ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-primary">
              <span className="size-1.5 rounded-full bg-brand-primary" />
              {t("table.peak")}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">
              {t("table.normal")}
            </span>
          ),
      },
    ],
    [t, format, formatPercent, isHourly]
  );

  const table = useLegacyTable({
    data: filteredRows,
    columns,
    getRowId: (row) => row.timestamp,
    initialState: { pagination: { pageSize: BREAKDOWN_PAGE_SIZE, pageIndex: 0 } },
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    autoResetPageIndex: true,
  });
  const { pageIndex, pageSize } = table.getState().pagination;
  const pageCount = table.getPageCount();
  const pageNumbers = table.getPageOptions().filter(
    (index) => index === 0 || index === pageCount - 1 || Math.abs(index - pageIndex) <= 1
  );

  // Model quality data synced to historical scrubber (default Aug 15 → Dec 16)
  const qualityMetrics = React.useMemo(() => {
    const sDate = historicalTimeline[histStart]?.date;
    const eDate = historicalTimeline[histEnd]?.date;
    return dataSource.getModelMetrics(scopedCtx, sDate, eDate);
  }, [scopedCtx, historicalTimeline, histStart, histEnd]);

  const qualityKpis: BareMetricItem[] = [
    {
      id: "our-model",
      label: t("quality.ourModel"),
      tooltip: t("quality.ourModelTip"),
      displayValue: formatPercent(qualityMetrics.mape),
      hero: true,
      tone: "positive",
    },
    {
      id: "baseline",
      label: t("quality.baseline"),
      tooltip: t("quality.baselineTip"),
      displayValue: formatPercent(qualityMetrics.baselineMape),
    },
    {
      id: "peaks-caught",
      label: t("quality.peaksCaught"),
      tooltip: t("quality.peaksCaughtTip"),
      displayValue: t("quality.ofTotal", {
        caught: qualityMetrics.peaksCaught,
        total: qualityMetrics.peaksTotal,
      }),
      subline: t("quality.ratePct", { pct: formatPercent(qualityMetrics.peakDetectionRate) }),
    },
    {
      id: "false-alarms",
      label: t("quality.falseAlarms"),
      tooltip: t("quality.falseAlarmsTip"),
      numericValue: qualityMetrics.falseAlarms,
      subline: t("quality.ratePct", { pct: formatPercent(qualityMetrics.falseAlarmRate) }),
    },
  ];

  // Driver attribution ECharts horizontal bar option
  const driversOption = React.useMemo<EChartsCoreOption>(() => {
    if (!activeImpact) return {};
    const reversed = [...activeImpact.factors].reverse();
    return {
      animationDuration: 300,
      grid: { top: 8, right: 48, bottom: 8, left: 10, containLabel: true },
      xAxis: {
        type: "value",
        show: false,
        max: Math.max(45, ...reversed.map((f) => f.contributionPct + 6)),
      },
      yAxis: {
        type: "category",
        data: reversed.map((f) => t(`impact.factors.${f.id}`)),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: "#0F172A",
          fontSize: 12,
          fontWeight: 500,
        },
      },
      series: [
        {
          type: "bar",
          barWidth: 14,
          data: reversed.map((f) => ({
            value: f.contributionPct,
            itemStyle: {
              color: f.isPrimaryEvent ? "#E1251B" : "#2563EB",
              borderRadius: [0, 4, 4, 0],
            },
          })),
          label: {
            show: true,
            position: "right",
            formatter: "+{c}%",
            color: "#0F172A",
            fontSize: 12,
            fontWeight: 600,
          },
        },
      ],
    };
  }, [activeImpact, t]);

  const sheetEvent: EventItem | null = React.useMemo(
    () => events.find((e) => e.id === selectedEventSheetId) ?? null,
    [events, selectedEventSheetId]
  );

  return (
    <div className="flex flex-col gap-6">
      <Tabs
        value={tab}
        onValueChange={handleTabChange}
        className="flex flex-col gap-6"
      >
        <div className="-mx-4 -mt-5 border-b border-border px-4 py-2.5 sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10">
          <TabsList className="w-full sm:w-fit">
            <TabsTrigger value="forecast" className="max-sm:px-2 max-sm:text-xs">{t("tabs.forecast")}</TabsTrigger>
            <TabsTrigger value="quality" className="max-sm:px-2 max-sm:text-xs">{t("tabs.quality")}</TabsTrigger>
            <TabsTrigger value="impact" className="max-sm:px-2 max-sm:text-xs">{t("tabs.impact")}</TabsTrigger>
          </TabsList>
        </div>

        {/* ============================================================ */}
        {/* TAB 1: FORECAST + HORIZONS + SCRUBBER + CONTAINED CHART/TABLE*/}
        {/* ============================================================ */}
        <TabsContent value="forecast" className="mt-0 flex flex-col gap-6">
          <FilterBar
            channel={channel}
            onChannelChange={(next) => {
              setChannel(next);
              setHighlightedTs(null);
            }}
            bank={effectiveBank}
            onBankChange={setBank}
            showBankFilter={account.role === "OPERATOR"}
            trailing={
              <ToggleGroup
                type="single"
                spacing={0}
                value={horizonMode}
                onValueChange={(v) => {
                  if (v) handleHorizonModeChange(v as HorizonMode);
                }}
                variant="outline"
                size="sm"
              >
                {(["1h", "24h", "7d", "custom"] as const).map((h) => (
                  <ToggleGroupItem
                    key={h}
                    value={h}
                    className="px-2.5 text-xs font-medium tabular-nums data-[state=on]:bg-foreground data-[state=on]:text-background"
                  >
                    {tCommon(`horizon.${h}`)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            }
          />

          {focusedAlertTime && (
            <p className="rounded-lg border border-border bg-card px-3 py-2.5 text-sm font-medium text-foreground">
              {highlightedPoint ? tBank("focusedPeak", {
                time: format.dateTime(new Date(highlightedPoint.timestamp), {
                  day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: PAYMENT_TIME_ZONE,
                }),
                forecast: format.number(highlightedPoint.forecast),
                threshold: format.number(highlightedPoint.threshold),
              }) : tBank("timeNotInRange")}
            </p>
          )}

          {/* Timeline range scrubber shown for daily multi-day/custom horizons (bare on canvas) */}
          {!isHourly && (
            <TimelineRangeScrubber
              points={fullTimeline}
              startIndex={rangeStart}
              endIndex={rangeEnd}
              nowDate={nowDate}
              onChange={(nextStart, nextEnd) => {
                setRangeStart(nextStart);
                setRangeEnd(nextEnd);
                setHorizonMode("custom");
              }}
            />
          )}

          {/* Bare KPI row synced to active horizon or scrubbed range */}
          <MetricRow items={forecastMetrics} />

          {/* Main chart + Channel Mix side-by-side when viewing All channels */}
          <div
            className={cn(
              "grid grid-cols-1 gap-5",
              showMix && "xl:grid-cols-12"
            )}
          >
            <ChartCard
              title={t("chartTitle")}
              titleMeta={`${tCommon(`horizon.${horizonMode}`)} · ${tCommon(`channels.${channel}`)}`}
              infoTooltip={t("chartInfo")}
              fullViewZoomable
              className={cn("min-w-0", showMix && "xl:col-span-8")}
              headerActions={<ChartZoomButtons zoom={forecastZoom} />}
              legend={
                <ForecastChartLegend
                  showUncertainty
                  hoveredSeries={forecastFocus.hoveredSeries}
                  onHoverSeries={forecastFocus.setHoveredSeries}
                  hiddenSeries={forecastFocus.hiddenSeries}
                  onToggleSeries={forecastFocus.toggleSeries}
                />
              }
              renderFullView={(modalZoom) => (
                <ForecastChart
                  series={activeSeries}
                  granularity={isHourly ? "hourly" : "daily"}
                  nowIso={getDemoStepMeta(queryContext.demoStep).nowIso}
                  thresholdValue={chartThreshold}
                  events={events}
                  highlightedTimestamp={
                    activeSeries.some((row) => row.timestamp === highlightedTs)
                      ? highlightedTs
                      : null
                  }
                  focusedSeriesKey={forecastFocus.hoveredSeries}
                  hiddenSeriesKeys={forecastFocus.hiddenSeries}
                  externalZoom={modalZoom}
                  height={460}
                  onSelectEvent={(id) => setSelectedEventSheetId(id)}
                />
              )}
            >
              <ForecastChart
                series={activeSeries}
                granularity={isHourly ? "hourly" : "daily"}
                nowIso={getDemoStepMeta(queryContext.demoStep).nowIso}
                thresholdValue={chartThreshold}
                events={events}
                highlightedTimestamp={
                  activeSeries.some((row) => row.timestamp === highlightedTs)
                    ? highlightedTs
                    : null
                }
                focusedSeriesKey={forecastFocus.hoveredSeries}
                hiddenSeriesKeys={forecastFocus.hiddenSeries}
                externalZoom={forecastZoom}
                height={365}
                onSelectEvent={(id) => setSelectedEventSheetId(id)}
              />
            </ChartCard>

            {showMix && (
              <ChartCard
                title={t("channelMix.title")}
                titleMeta={tCommon(`horizon.${horizonMode}`)}
                infoTooltip={t("channelMix.info")}
                className="min-w-0 xl:col-span-4"
                renderFullView={() => (
                  <ChannelMixChart
                    items={hourlyForecast.channelMix}
                    periodLabel={tCommon(`horizon.${horizonMode}`)}
                    layout="horizontal"
                    hideHeader
                    chartHeight={270}
                    onSelectChannel={(ch) => setChannel(ch)}
                  />
                )}
              >
                <ChannelMixChart
                  items={hourlyForecast.channelMix}
                  periodLabel={tCommon(`horizon.${horizonMode}`)}
                  layout="stacked"
                  hideHeader
                  onSelectChannel={(ch) => setChannel(ch)}
                />
              </ChartCard>
            )}
          </div>

          <section aria-labelledby={breakdownTitleId} className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-subtle/60 px-4 py-3">
              <h2 id={breakdownTitleId} className="text-sm font-semibold">
                {t("table.title")}
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={activeCategory}
                  onValueChange={(value) => setEventCategory(value as EventCategory | "all")}
                >
                  <SelectTrigger aria-label={t("table.eventCategory")} size="sm" className="bg-background">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper" align="start">
                    <SelectGroup>
                      <SelectItem value="all">{t("table.allCategories")}</SelectItem>
                      {eventCategories.map((category) => (
                        <SelectItem key={category} value={category}>
                          {tCommon(`categories.${category}`)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <ToggleGroup
                  aria-label={t("table.peakFilter")}
                  type="single"
                  spacing={0}
                  value={tableFilter}
                  onValueChange={(v) => {
                    if (v) setTableFilter(v as "all" | "peaks");
                  }}
                  variant="outline"
                  size="sm"
                >
                  <ToggleGroupItem
                    value="all"
                    className="bg-background px-3 text-xs font-medium tabular-nums data-[state=on]:bg-foreground data-[state=on]:text-background"
                  >
                    {t("table.allPeriods", { count: allRows.length })}
                  </ToggleGroupItem>
                  <ToggleGroupItem
                    value="peaks"
                    className="bg-background px-3 text-xs font-medium tabular-nums data-[state=on]:bg-brand-primary data-[state=on]:text-white"
                  >
                    {t("table.peaksOnly", { count: peaksCount })}
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>
            </div>

            {filteredRows.length === 0 ? (
              <div className="px-6 py-10 text-center text-sm text-muted-foreground">
                {t(tableFilter === "peaks" && activeCategory === "all" ? "table.noPeaksInRange" : "table.noMatchingPeriods")}
              </div>
            ) : (
              <Table aria-labelledby={breakdownTitleId}>
                <TableHeader>
                  {table.getHeaderGroups().map((headerGroup) => (
                    <TableRow
                      key={headerGroup.id}
                      className="bg-surface-subtle/30 hover:bg-surface-subtle/30"
                    >
                      {headerGroup.headers.map((header) => {
                        const sorted = header.column.getIsSorted();
                        return (
                          <TableHead
                            key={header.id}
                            aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                            className="px-4 text-xs text-muted-foreground"
                          >
                            <button
                              type="button"
                              onClick={header.column.getToggleSortingHandler()}
                              className="inline-flex items-center gap-1 font-medium transition-colors hover:text-foreground"
                            >
                              {flexRender(
                                header.column.columnDef.header,
                                header.getContext()
                              )}
                              {sorted === "asc" ? (
                                <ArrowUpIcon className="size-3.5 text-foreground" />
                              ) : sorted === "desc" ? (
                                <ArrowDownIcon className="size-3.5 text-foreground" />
                              ) : (
                                <ArrowsUpDownIcon className="size-3.5 opacity-40" />
                              )}
                            </button>
                          </TableHead>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableHeader>
                <TableBody>
                  {table.getRowModel().rows.map((row) => {
                    const isHighlighted =
                      highlightedTs === row.original.timestamp;
                    return (
                      <TableRow
                        key={row.id}
                        onClick={() =>
                          setHighlightedTs((prev) =>
                            prev === row.original.timestamp
                              ? null
                              : row.original.timestamp
                          )
                        }
                        className={cn(
                          "h-10 cursor-pointer",
                          isHighlighted &&
                            "bg-brand-tint/60 hover:bg-brand-tint/80"
                        )}
                      >
                        {row.getVisibleCells().map((cell) => {
                          const content = flexRender(cell.column.columnDef.cell, cell.getContext());
                          return (
                            <TableCell key={cell.id} className="px-4">
                              {cell.column.id === "timestamp" ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  aria-pressed={isHighlighted}
                                  title={t("table.clickHint")}
                                  className="-mx-2 px-2"
                                >
                                  {content}
                                </Button>
                              ) : content}
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
            {filteredRows.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5">
                <p role="status" className="text-xs tabular-nums text-muted-foreground">
                  {t("table.resultRange", {
                    first: pageIndex * pageSize + 1,
                    last: Math.min((pageIndex + 1) * pageSize, filteredRows.length),
                    total: filteredRows.length,
                  })}
                </p>
                {pageCount > 1 && (
                  <nav aria-label={t("table.pagination")} className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      aria-label={t("table.previousPage")}
                      disabled={!table.getCanPreviousPage()}
                      onClick={() => table.previousPage()}
                    >
                      <ChevronLeftIcon aria-hidden="true" />
                    </Button>
                    {pageNumbers.map((index, position) => (
                      <React.Fragment key={index}>
                        {position > 0 && index - pageNumbers[position - 1] > 1 && (
                          <span aria-hidden="true" className="px-0.5 text-xs text-muted-foreground">…</span>
                        )}
                        <Button
                          type="button"
                          variant={index === pageIndex ? "secondary" : "ghost"}
                          size="icon-sm"
                          aria-label={t("table.pageNumber", { page: index + 1 })}
                          aria-current={index === pageIndex ? "page" : undefined}
                          onClick={() => table.setPageIndex(index)}
                          className="tabular-nums aria-[current=page]:border-border"
                        >
                          {format.number(index + 1)}
                        </Button>
                      </React.Fragment>
                    ))}
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      aria-label={t("table.nextPage")}
                      disabled={!table.getCanNextPage()}
                      onClick={() => table.nextPage()}
                    >
                      <ChevronRightIcon aria-hidden="true" />
                    </Button>
                  </nav>
                )}
              </div>
            )}
          </section>
        </TabsContent>

        {/* ============================================================ */}
        {/* TAB 2: MODEL QUALITY + HISTORICAL SCRUBBER + HORIZON MATRIX  */}
        {/* ============================================================ */}
        <TabsContent value="quality" className="mt-0 flex flex-col gap-6">
          <div className="flex flex-wrap items-baseline justify-between gap-4">
            <FilterBar
              channel={channel}
              onChannelChange={setChannel}
              bank={effectiveBank}
              onBankChange={setBank}
              showBankFilter={account.role === "OPERATOR"}
            />
          </div>

          {/* Bold 1-line model-vs-baseline verdict for immediate comprehension */}
          <div className="flex items-center gap-2.5 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-4 py-3 text-sm font-medium text-emerald-950">
            <span className="size-2 shrink-0 rounded-full bg-status-ok" />
            <span className="tabular-nums">
              {t("quality.verdict", {
                ratio: (
                  qualityMetrics.baselineMape / Math.max(0.1, qualityMetrics.mape)
                ).toFixed(1),
                model: formatPercent(qualityMetrics.mape),
                baseline: formatPercent(qualityMetrics.baselineMape),
              })}
            </span>
          </div>

          <TimelineRangeScrubber
            points={historicalTimeline}
            startIndex={histStart}
            endIndex={histEnd}
            onChange={(s, e) => {
              setHistStart(s);
              setHistEnd(e);
            }}
          />

          <MetricRow items={qualityKpis} />

          {/* Framed backtest chart container */}
          <ChartCard
            title={t("quality.chartTitle")}
            infoTooltip={t("quality.chartInfo")}
            fullViewZoomable
            headerActions={<ChartZoomButtons zoom={qualityZoom} />}
            legend={
              <ForecastChartLegend
                showBaseline
                showUncertainty={false}
                hoveredSeries={qualityFocus.hoveredSeries}
                onHoverSeries={qualityFocus.setHoveredSeries}
                hiddenSeries={qualityFocus.hiddenSeries}
                onToggleSeries={qualityFocus.toggleSeries}
              />
            }
            renderFullView={(modalZoom) => (
              <ForecastChart
                series={qualityMetrics.testSeries.map((d) => ({
                  timestamp: d.timestamp,
                  actual: d.actual,
                  forecast: d.forecast,
                  lowerBound: d.lowerBound,
                  upperBound: d.upperBound,
                  baseline: d.baseline,
                  threshold: d.threshold,
                  isPeak: d.isPeak,
                }))}
                granularity="daily"
                showBaseline
                focusedSeriesKey={qualityFocus.hoveredSeries}
                hiddenSeriesKeys={qualityFocus.hiddenSeries}
                externalZoom={modalZoom}
                peakAnnotations={qualityMetrics.testSeries}
                height={460}
              />
            )}
          >
            <ForecastChart
              series={qualityMetrics.testSeries.map((d) => ({
                timestamp: d.timestamp,
                actual: d.actual,
                forecast: d.forecast,
                lowerBound: d.lowerBound,
                upperBound: d.upperBound,
                baseline: d.baseline,
                threshold: d.threshold,
                isPeak: d.isPeak,
              }))}
              granularity="daily"
              showBaseline
              focusedSeriesKey={qualityFocus.hoveredSeries}
              hiddenSeriesKeys={qualityFocus.hiddenSeries}
              externalZoom={qualityZoom}
              peakAnnotations={qualityMetrics.testSeries}
              height={360}
            />
          </ChartCard>

          {/* Framed horizon accuracy matrix */}
          <section className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="border-b border-border bg-surface-subtle/60 px-4 py-3">
              <h2 className="text-sm font-semibold text-foreground">
                {t("quality.matrixTitle")}
              </h2>
            </div>
            <Table>
              <TableHeader>
                <TableRow className="bg-surface-subtle/30 hover:bg-surface-subtle/30">
                  <TableHead className="px-4 text-xs text-muted-foreground">
                    {t("quality.horizonCol")}
                  </TableHead>
                  <TableHead className="px-4 text-xs text-muted-foreground">
                    {t("quality.modelCol")}
                  </TableHead>
                  <TableHead className="px-4 text-xs text-muted-foreground">
                    {t("quality.baselineCol")}
                  </TableHead>
                  <TableHead className="px-4 text-xs text-muted-foreground">
                    {t("quality.peakRateCol")}
                  </TableHead>
                  <TableHead className="px-4 text-xs text-muted-foreground">
                    {t("quality.falseAlarmCol")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {qualityMetrics.byHorizon.map((row) => (
                  <TableRow key={row.horizon} className="h-11">
                    <TableCell className="px-4 font-mono text-xs font-semibold text-foreground">
                      {tCommon(`horizon.${row.horizon}`)}
                    </TableCell>
                    <TableCell className="px-4 font-semibold text-status-ok tabular-nums">
                      {formatPercent(row.modelMape)}
                    </TableCell>
                    <TableCell className="px-4 text-muted-foreground tabular-nums">
                      {formatPercent(row.baselineMape)}
                    </TableCell>
                    <TableCell className="px-4 font-medium text-foreground tabular-nums">
                      {formatPercent(row.peakDetectionRate)}
                    </TableCell>
                    <TableCell className="px-4 text-muted-foreground tabular-nums">
                      {formatPercent(row.falseAlarmRate)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
        </TabsContent>

        {/* ============================================================ */}
        {/* TAB 3: EVENT IMPACT + DRIVER ATTRIBUTION (CONTAINED CARDS)   */}
        {/* ============================================================ */}
        <TabsContent value="impact" className="mt-0">
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            {/* Master event list container (4 cols) */}
            <aside className="overflow-hidden rounded-xl border border-border bg-card lg:col-span-4">
              <div className="border-b border-border bg-surface-subtle/60 px-4 py-3">
                <h2 className="text-sm font-semibold text-foreground">
                  {t("impact.listTitle")}
                </h2>
              </div>
              <ul className="divide-y divide-border/70">
                {impactEvents.map((evt) => {
                  const selected = evt.id === impactEventId;
                  return (
                    <li key={evt.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedImpactEventId(evt.id)}
                        aria-pressed={selected}
                        className={cn(
                          "flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors",
                          selected
                            ? "bg-surface-subtle text-foreground"
                            : "hover:bg-surface-subtle/60"
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <CategoryIcon
                            category={evt.category}
                            className={cn(
                              "size-4 shrink-0",
                              selected
                                ? "text-brand-primary"
                                : "text-muted-foreground"
                            )}
                          />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-foreground">
                              {resolveEventTitle(evt, tEvents)}
                            </p>
                            <p className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                              {format.dateTime(new Date(evt.startAt), {
                                day: "2-digit",
                                month: "short",
                                timeZone: "UTC",
                              })}
                              <ConfidenceMark confidence={evt.confidence} />
                              {evt.status === "pending_approval" && (
                                <span className="font-medium text-status-warn">
                                  · {tCommon("status.pending_approval")}
                                </span>
                              )}
                            </p>
                          </div>
                        </div>
                        <span
                          className={cn(
                            "shrink-0 font-mono text-xs font-semibold tabular-nums",
                            evt.linkedToPeak
                              ? "text-brand-primary"
                              : "text-foreground"
                          )}
                        >
                          +{evt.estimatedLiftPct}%
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </aside>

            {/* Detail pane (8 cols) — framed chart + driver cards */}
            {activeImpact && (
              <div className="flex flex-col gap-5 lg:col-span-8">
                {/* Summary header directly on canvas + direct approval action if pending */}
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-lg font-semibold tracking-tight text-foreground">
                        {resolveEventTitle(activeImpact.event, tEvents)}
                      </h2>
                      <StatusBadge status={activeImpact.event.status} />
                    </div>
                    <p className="text-sm font-medium text-brand-primary tabular-nums">
                      {t("impact.estimateSummary", {
                        pct: activeImpact.event.estimatedLiftPct,
                        channel: tCommon(
                          `channels.${activeImpact.primaryChannel}`
                        ),
                        low: activeImpact.event.liftRangeLowPct,
                        high: activeImpact.event.liftRangeHighPct,
                      })}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {activeImpact.event.channels.map((ch) => (
                        <ChannelPill
                          key={ch}
                          channel={ch}
                          highlight={
                            activeImpact.event.linkedToPeak &&
                            ch === activeImpact.primaryChannel
                          }
                        />
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {activeImpact.event.status === "pending_approval" &&
                      account.role === "OPERATOR" && (
                        <Button
                          size="sm"
                          className="star-action"
                          onClick={() => {
                            approveEvent(activeImpact.event.id);
                            toast.success(tCommon("toasts.eventApproved"), {
                              action: {
                                label: tCommon("actions.viewForecast"),
                                onClick: () => {
                                  setChannel(activeImpact.primaryChannel);
                                  handleTabChange("forecast");
                                },
                              },
                            });
                          }}
                        >
                          {tCommon("actions.approveEvent")}
                        </Button>
                      )}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setSelectedEventSheetId(activeImpact.event.id)
                      }
                    >
                      {tCommon("actions.viewDetails")}
                    </Button>
                  </div>
                </div>

                {/* Framed With vs without event chart */}
                <ChartCard
                  title={t("impact.chartTitle")}
                  infoTooltip={t("impact.chartInfo")}
                  fullViewZoomable
                  headerActions={<ChartZoomButtons zoom={impactZoom} />}
                  legend={
                    <EventComparisonLegend
                      hoveredSeries={impactFocus.hoveredSeries}
                      onHoverSeries={impactFocus.setHoveredSeries}
                      hiddenSeries={impactFocus.hiddenSeries}
                      onToggleSeries={impactFocus.toggleSeries}
                    />
                  }
                  renderFullView={(modalZoom) => (
                    <ForecastChart
                      series={activeImpact.series}
                      granularity="hourly"
                      compareWithoutEvent
                      focusedSeriesKey={impactFocus.hoveredSeries}
                      hiddenSeriesKeys={impactFocus.hiddenSeries}
                      externalZoom={modalZoom}
                      height={440}
                    />
                  )}
                >
                  <ForecastChart
                    series={activeImpact.series}
                    granularity="hourly"
                    compareWithoutEvent
                    focusedSeriesKey={impactFocus.hoveredSeries}
                    hiddenSeriesKeys={impactFocus.hiddenSeries}
                    externalZoom={impactZoom}
                    height={275}
                  />
                </ChartCard>

                {/* Framed Factor attribution card */}
                <ChartCard
                  title={t("impact.driversTitle")}
                  infoTooltip={t("impact.driversInfo")}
                  footer={
                    <p className="text-xs text-muted-foreground">
                      {t("impact.disclaimer")}
                    </p>
                  }
                  renderFullView={() => (
                    <EChart option={driversOption} height={300} />
                  )}
                >
                  <EChart option={driversOption} height={150} />
                </ChartCard>
              </div>
            )}
          </div>
        </TabsContent>
      </Tabs>

      <EventSheet
        event={sheetEvent}
        open={sheetEvent !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedEventSheetId(null);
        }}
      />
    </div>
  );
}
