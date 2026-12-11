"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  ArrowRightIcon,
  InformationCircleIcon,
  SparklesIcon,
  TableCellsIcon,
} from "@heroicons/react/20/solid";
import type { EChartsCoreOption } from "echarts/core";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import {
  dataSource,
  getDemoStepMeta,
  resolveEventTitle,
  type ChannelId,
  type EventItem,
  type ForecastPoint,
} from "@/lib/data";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { useAiAssistant } from "@/components/layout/ai-assistant-sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ALL_BANK_IDS,
  BankCombobox,
  type ConcreteBankId,
} from "@/components/console/bank-combobox";
import {
  ALL_CHANNEL_IDS,
  ChannelCombobox,
} from "@/components/console/channel-combobox";
import { MetricRow, type BareMetricItem } from "@/components/console/metric-row";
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

type ForecastTab = "forecast" | "history" | "quality" | "impact";
type HorizonMode = "1h" | "24h" | "7d" | "custom";

function parseChannelsParam(raw: string | null): ChannelId[] {
  if (!raw) return [];
  const valid = raw
    .split(",")
    .filter((c): c is ChannelId => (ALL_CHANNEL_IDS as string[]).includes(c));
  return valid.length >= ALL_CHANNEL_IDS.length ? [] : valid;
}

function parseBanksParam(raw: string | null): ConcreteBankId[] {
  if (!raw) return [];
  const valid = raw
    .split(",")
    .filter((b): b is ConcreteBankId =>
      (ALL_BANK_IDS as string[]).includes(b)
    );
  return valid.length >= ALL_BANK_IDS.length ? [] : valid;
}

export function ForecastsView() {
  const t = useTranslations("pages.forecasts");
  const tCommon = useTranslations("common");
  const tEvents = useTranslations("eventsData");
  const tAi = useTranslations("aiAssistant");
  const format = useFormatter();
  const formatPercent = React.useCallback(
    (value: number, signDisplay?: "always") =>
      format.number(value / 100, {
        style: "percent",
        maximumFractionDigits: 1,
        signDisplay,
      }),
    [format]
  );
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const { account } = useDemoSession();
  const { queryContext, approveEvent } = useDemoReplay();
  const { openAssistant } = useAiAssistant();
  const isOperator = account.role === "OPERATOR";

  const initialTab = ((): ForecastTab => {
    const raw = searchParams.get("tab");
    if (raw === "history" || raw === "quality" || raw === "impact") return raw;
    return "forecast";
  })();

  const initialHorizon = ((): HorizonMode => {
    const raw = searchParams.get("horizon");
    if (raw === "1h" || raw === "24h" || raw === "7d" || raw === "custom") {
      return raw;
    }
    return "7d";
  })();

  const focusParam = searchParams.get("focus");
  const [tab, setTab] = React.useState<ForecastTab>(initialTab);
  const [selectedChannels, setSelectedChannels] = React.useState<ChannelId[]>(
    () =>
      parseChannelsParam(
        searchParams.get("channels") ?? searchParams.get("channel")
      )
  );
  const [selectedBanks, setSelectedBanks] = React.useState<ConcreteBankId[]>(
    () => parseBanksParam(searchParams.get("banks"))
  );
  const [horizonMode, setHorizonMode] =
    React.useState<HorizonMode>(initialHorizon);
  const [highlightedTs, setHighlightedTs] = React.useState<string | null>(
    focusParam
  );
  const [selectedEventSheetId, setSelectedEventSheetId] = React.useState<
    string | null
  >(null);

  const forecastFocus = useSeriesFocus();
  const historyFocus = useSeriesFocus();
  const qualityFocus = useSeriesFocus();
  const impactFocus = useSeriesFocus();
  const forecastZoom = useChartZoom();
  const historyZoom = useChartZoom();
  const qualityZoom = useChartZoom();
  const impactZoom = useChartZoom();

  const scopedCtx = React.useMemo(
    () => ({
      ...queryContext,
      channel:
        selectedChannels.length === 1
          ? selectedChannels[0]
          : ("all" as const),
      channels: selectedChannels.length > 0 ? selectedChannels : undefined,
      bankId: isOperator
        ? selectedBanks.length === 1
          ? selectedBanks[0]
          : ("all" as const)
        : ((account.bankId as ConcreteBankId) ?? "bank_a"),
      bankIds:
        isOperator && selectedBanks.length > 0 ? selectedBanks : undefined,
    }),
    [queryContext, selectedChannels, selectedBanks, isOperator, account.bankId]
  );

  // Full daily historical timeline for the dedicated History & Model quality tabs
  const fullTimeline = React.useMemo(
    () => dataSource.getTimelineSeries(scopedCtx),
    [scopedCtx]
  );

  // Coming 7 days (168 hourly buckets from Now onward) for the future-only Forecast tab
  const hourly7d = React.useMemo(
    () => dataSource.getOverviewForecast(scopedCtx, "7d"),
    [scopedCtx]
  );

  const futureHourlySeries: ForecastPoint[] = React.useMemo(() => {
    const nowMs = Date.parse(getDemoStepMeta(queryContext.demoStep).nowIso);
    const future = hourly7d.series.filter(
      (p) => Date.parse(p.timestamp) >= nowMs
    );
    const source = future.length >= 2 ? future : hourly7d.series.slice(-169);
    // Keep Forecast tab strictly future-focused (no past actual series)
    return source.map((p) => ({
      ...p,
      actual: undefined,
    }));
  }, [hourly7d.series, queryContext.demoStep]);

  const maxFutureIdx = Math.max(1, futureHourlySeries.length - 1);

  const [futureStart, setFutureStart] = React.useState<number>(0);
  const [futureEnd, setFutureEnd] = React.useState<number>(() => {
    if (initialHorizon === "1h") return Math.min(1, maxFutureIdx);
    if (initialHorizon === "24h") return Math.min(24, maxFutureIdx);
    return maxFutureIdx;
  });

  React.useEffect(() => {
    setFutureEnd((prev) => Math.min(prev, maxFutureIdx));
    setFutureStart((prev) => Math.min(prev, Math.max(0, maxFutureIdx - 1)));
  }, [maxFutureIdx]);

  const historicalTimeline = React.useMemo(
    () => fullTimeline.filter((p) => p.actual !== undefined),
    [fullTimeline]
  );
  // Dedicated range for History tab (defaults to last 90 observed days)
  const [historyViewStart, setHistoryViewStart] = React.useState<number>(() =>
    Math.max(0, historicalTimeline.length - 90)
  );
  const [historyViewEnd, setHistoryViewEnd] = React.useState<number>(() =>
    Math.max(1, historicalTimeline.length - 1)
  );
  // Separate range for Model quality backtest tab
  const [histStart, setHistStart] = React.useState<number>(() =>
    Math.max(0, historicalTimeline.length - 125)
  );
  const [histEnd, setHistEnd] = React.useState<number>(() =>
    Math.max(1, historicalTimeline.length - 1)
  );

  React.useEffect(() => {
    const maxHist = Math.max(1, historicalTimeline.length - 1);
    setHistoryViewEnd((prev) => Math.min(prev, maxHist));
    setHistoryViewStart((prev) => Math.min(prev, Math.max(0, maxHist - 5)));
    setHistEnd((prev) => Math.min(prev, maxHist));
    setHistStart((prev) => Math.min(prev, Math.max(0, maxHist - 5)));
  }, [historicalTimeline.length]);

  const events = React.useMemo(
    () => dataSource.getEvents(scopedCtx),
    [scopedCtx]
  );

  const [selectedImpactEventId, setSelectedImpactEventId] =
    React.useState<string>("evt-aadl-dec17");

  const impactEventId = events.some((e) => e.id === selectedImpactEventId)
    ? selectedImpactEventId
    : (events[0]?.id ?? "");

  const activeImpact = React.useMemo(
    () =>
      impactEventId ? dataSource.getEventImpact(scopedCtx, impactEventId) : null,
    [scopedCtx, impactEventId]
  );

  function handleTabChange(next: string) {
    const typed = next as ForecastTab;
    setTab(typed);
    const params = new URLSearchParams(searchParams.toString());
    if (typed === "forecast") params.delete("tab");
    else params.set("tab", typed);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  function handleHorizonModeChange(mode: HorizonMode) {
    setHorizonMode(mode);
    if (mode === "1h") {
      setFutureStart(0);
      setFutureEnd(Math.min(1, maxFutureIdx));
    } else if (mode === "24h") {
      setFutureStart(0);
      setFutureEnd(Math.min(24, maxFutureIdx));
    } else if (mode === "7d") {
      setFutureStart(0);
      setFutureEnd(maxFutureIdx);
    } else if (mode === "custom") {
      setFutureStart(Math.min(12, Math.max(0, maxFutureIdx - 48)));
      setFutureEnd(Math.min(72, maxFutureIdx));
    }
  }

  const activeSeries: ForecastPoint[] = React.useMemo(
    () => futureHourlySeries.slice(futureStart, futureEnd + 1),
    [futureHourlySeries, futureStart, futureEnd]
  );

  // Reconcile channel mix volumes to the active future window total
  const scopedChannelMix = React.useMemo(() => {
    const windowTotal = activeSeries.reduce((acc, p) => acc + p.forecast, 0);
    const baseTotal = hourly7d.channelMix.reduce((acc, c) => acc + c.volume, 0);
    if (baseTotal <= 0) return hourly7d.channelMix;
    return hourly7d.channelMix.map((item) => ({
      ...item,
      volume: Math.round((item.volume / baseTotal) * windowTotal),
    }));
  }, [activeSeries, hourly7d.channelMix]);

  // History tab sliced series + stats
  const slicedHistorySeries: ForecastPoint[] = React.useMemo(
    () =>
      historicalTimeline
        .slice(historyViewStart, historyViewEnd + 1)
        .map((d) => ({
          timestamp: d.timestamp,
          actual: d.actual,
          forecast: d.forecast,
          lowerBound: d.lowerBound,
          upperBound: d.upperBound,
          baseline: d.baseline,
          threshold: d.threshold,
          isPeak: d.isPeak,
          eventId: d.eventId,
        })),
    [historicalTimeline, historyViewStart, historyViewEnd]
  );

  const historyMetrics: BareMetricItem[] = React.useMemo(() => {
    const totalObserved = slicedHistorySeries.reduce(
      (acc, p) => acc + (p.actual ?? 0),
      0
    );
    const peakPt = slicedHistorySeries.reduce<ForecastPoint | undefined>(
      (best, p) =>
        !best || (p.actual ?? 0) > (best.actual ?? 0) ? p : best,
      undefined
    );
    const peaksCount = slicedHistorySeries.filter(
      (p) => (p.actual ?? 0) >= p.threshold * 0.96
    ).length;
    const avgDaily =
      slicedHistorySeries.length > 0
        ? Math.round(totalObserved / slicedHistorySeries.length)
        : 0;

    return [
      {
        id: "hist-total",
        label: t("history.totalObserved"),
        tooltip: t("history.totalObservedTip"),
        numericValue: totalObserved,
        hero: true,
        compact: totalObserved >= 100_000_000,
      },
      {
        id: "hist-peak-day",
        label: t("history.peakDay"),
        tooltip: t("history.peakDayTip"),
        numericValue: peakPt?.actual ?? 0,
        tone: peakPt && (peakPt.actual ?? 0) >= peakPt.threshold * 0.96 ? "alert" : "default",
        subline: peakPt
          ? format.dateTime(new Date(peakPt.timestamp), {
              day: "2-digit",
              month: "short",
              timeZone: "Africa/Algiers",
            })
          : undefined,
      },
      {
        id: "hist-peaks",
        label: t("history.historicalPeaks"),
        tooltip: t("history.historicalPeaksTip"),
        numericValue: peaksCount,
        tone: peaksCount > 0 ? "alert" : "positive",
      },
      {
        id: "hist-avg",
        label: t("history.avgDaily"),
        tooltip: t("history.avgDailyTip"),
        numericValue: avgDaily,
      },
    ];
  }, [slicedHistorySeries, t, format]);

  React.useEffect(() => {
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
  }, [focusParam, activeSeries]);

  const peakStats = React.useMemo(() => {
    const total = activeSeries.reduce((acc, p) => acc + p.forecast, 0);
    const peakPt = activeSeries.reduce(
      (best, p) => (p.forecast > best.forecast ? p : best),
      activeSeries[0]
    );
    const peaksInRange = activeSeries.filter((p) => p.isPeak).length;
    const avgUnc =
      activeSeries.length > 0
        ? Number(
            (
              (activeSeries.reduce(
                (acc, p) =>
                  acc +
                  (p.upperBound - p.lowerBound) / (2 * Math.max(1, p.forecast)),
                0
              ) /
                activeSeries.length) *
              100
            ).toFixed(1)
          )
        : 0;
    return { total, peakPt, peaksInRange, avgUnc };
  }, [activeSeries]);

  const forecastMetrics: BareMetricItem[] = React.useMemo(
    () => [
      {
        id: "total-selected",
        label: t("kpi.totalSelected"),
        tooltip: t("kpi.totalSelectedTip"),
        numericValue: peakStats.total,
        hero: true,
        compact: peakStats.total >= 100_000_000,
      },
      {
        id: "peak-volume",
        label: t("kpi.peakVolume"),
        tooltip: t("kpi.peakVolumeTip"),
        numericValue: peakStats.peakPt?.forecast ?? 0,
        tone: peakStats.peakPt?.isPeak ? "alert" : "default",
        subline: peakStats.peakPt
          ? format.dateTime(new Date(peakStats.peakPt.timestamp), {
              day: "2-digit",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
              timeZone: "Africa/Algiers",
            })
          : undefined,
      },
      {
        id: "peaks-in-range",
        label: t("kpi.peaksInRange"),
        tooltip: t("kpi.peaksInRangeTip"),
        numericValue: peakStats.peaksInRange,
        tone: peakStats.peaksInRange > 0 ? "alert" : "positive",
      },
      {
        id: "avg-uncertainty",
        label: t("kpi.uncertainty"),
        tooltip: t("kpi.uncertaintyTip"),
        displayValue: `±${formatPercent(peakStats.avgUnc)}`,
      },
    ],
    [peakStats, t, format, formatPercent]
  );

  const scopeSummaryLabel = React.useMemo(() => {
    const chPart =
      selectedChannels.length === 0
        ? tCommon("channels.all")
        : selectedChannels.map((c) => tCommon(`channels.${c}`)).join(" + ");
    const bkPart = !isOperator
      ? tCommon(`banks.${account.bankId ?? "bank_a"}`)
      : selectedBanks.length === 0
        ? tCommon("banks.all")
        : selectedBanks.map((b) => tCommon(`banks.${b}`)).join(" + ");
    return `${chPart} · ${bkPart}`;
  }, [selectedChannels, selectedBanks, isOperator, account.bankId, tCommon]);

  const topMixChannel = React.useMemo(() => {
    if (scopedChannelMix.length === 0) return tCommon("channels.all");
    const best = scopedChannelMix.reduce((a, b) =>
      b.volume > a.volume ? b : a
    );
    return tCommon(`channels.${best.channel}`);
  }, [scopedChannelMix, tCommon]);

  const breakdownHref = React.useMemo(() => {
    const params = new URLSearchParams();
    params.set("horizon", horizonMode);
    if (selectedChannels.length > 0) {
      params.set("channels", selectedChannels.join(","));
    }
    if (isOperator && selectedBanks.length > 0) {
      params.set("banks", selectedBanks.join(","));
    }
    return `/forecasts/breakdown?${params.toString()}`;
  }, [horizonMode, selectedChannels, isOperator, selectedBanks]);

  const showChannelMix = selectedChannels.length !== 1;

  // Model quality data synced to historical scrubber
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
      subline: t("quality.ratePct", {
        pct: formatPercent(qualityMetrics.peakDetectionRate),
      }),
    },
    {
      id: "false-alarms",
      label: t("quality.falseAlarms"),
      tooltip: t("quality.falseAlarmsTip"),
      numericValue: qualityMetrics.falseAlarms,
      subline: t("quality.ratePct", {
        pct: formatPercent(qualityMetrics.falseAlarmRate),
      }),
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
            <TabsTrigger value="forecast">{t("tabs.forecast")}</TabsTrigger>
            <TabsTrigger value="history">{t("tabs.history")}</TabsTrigger>
            <TabsTrigger value="quality">{t("tabs.quality")}</TabsTrigger>
            <TabsTrigger value="impact">{t("tabs.impact")}</TabsTrigger>
          </TabsList>
        </div>

        {/* ============================================================ */}
        {/* TAB 1: FUTURE FORECAST (+7d HOURLY) + INLINE BANK SEARCH     */}
        {/* ============================================================ */}
        <TabsContent value="forecast" className="mt-0 flex flex-col gap-5">
          {/* Toolbar: Multi-select Channels & Always-visible Bank Search (left) · Horizon + Tooltip + Breakdown (right) */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <ChannelCombobox
                selected={selectedChannels}
                onChange={setSelectedChannels}
              />
              {isOperator && (
                <BankCombobox
                  multiple
                  inlineSearch
                  selected={selectedBanks}
                  onChange={setSelectedBanks}
                />
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Neutral lower-hierarchy horizon segmented pill + horizon cap info tooltip */}
              <div className="inline-flex items-center gap-1.5">
                <div
                  role="group"
                  aria-label={t("title")}
                  className="inline-flex h-9 items-center gap-0.5 rounded-lg bg-surface-subtle p-1 ring-1 ring-border/70"
                >
                  {(["1h", "24h", "7d", "custom"] as const).map((h) => {
                    const active = horizonMode === h;
                    return (
                      <button
                        key={h}
                        type="button"
                        aria-pressed={active}
                        onClick={() => handleHorizonModeChange(h)}
                        className={cn(
                          "h-full rounded-md px-2.5 text-xs font-medium tabular-nums transition-all",
                          active
                            ? "bg-card font-semibold text-foreground shadow-2xs ring-1 ring-border/80"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {tCommon(`horizon.${h}`)}
                      </button>
                    );
                  })}
                </div>

                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label={t("maxHorizonNote")}
                      className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <InformationCircleIcon className="size-4" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">
                    {t("maxHorizonNote")}
                  </TooltipContent>
                </Tooltip>
              </div>

              {/* Clean link button to the dedicated Forecast Breakdown page */}
              <Button
                asChild
                variant="outline"
                size="sm"
                className="h-9 gap-1.5 bg-card px-3 text-xs shadow-2xs"
              >
                <Link href={breakdownHref}>
                  <TableCellsIcon className="size-3.5 text-muted-foreground" />
                  {t("breakdownButton")}
                  <ArrowRightIcon className="size-3.5 text-muted-foreground" />
                </Link>
              </Button>
            </div>
          </div>

          {/* Coming 7-day hourly timeline scrubber (1-hour minimum resolution) */}
          <TimelineRangeScrubber
            granularity="hourly"
            minSpan={1}
            points={futureHourlySeries.map((p) => ({
              date: p.timestamp,
              isPeak: p.isPeak,
            }))}
            startIndex={futureStart}
            endIndex={futureEnd}
            onChange={(nextStart, nextEnd) => {
              setFutureStart(nextStart);
              setFutureEnd(nextEnd);
              setHorizonMode("custom");
            }}
          />

          {/* KPI stats (left) + AI forecast summary filling the space on the right above the chart */}
          <div className="grid grid-cols-1 items-center gap-5 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <MetricRow items={forecastMetrics} />
            </div>

            <section className="flex flex-col gap-2 rounded-xl border border-accent-blue/25 bg-card px-4 py-3 lg:col-span-5">
              <div className="flex items-center justify-between gap-2">
                <span className="ai-badge-sheen inline-flex items-center gap-1 rounded-full border border-accent-blue/25 px-2.5 py-0.5 text-[11px] font-semibold text-accent-blue">
                  <SparklesIcon aria-hidden="true" className="size-3" />
                  {t("aiSummaryTitle")}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => openAssistant()}
                  className="h-7 gap-1 px-2 text-xs font-medium text-accent-blue hover:bg-accent-blue-tint/60 hover:text-accent-blue"
                >
                  <SparklesIcon className="size-3.5" />
                  {tAi("buttonLabel")}
                </Button>
              </div>
              <p className="text-xs leading-relaxed text-foreground">
                {peakStats.peaksInRange > 0
                  ? t("aiSummaryPeak", {
                      scope: scopeSummaryLabel,
                      horizon: tCommon(`horizon.${horizonMode}`),
                      peak: format.number(peakStats.peakPt?.forecast ?? 0, {
                        notation: "compact",
                        maximumFractionDigits: 1,
                      }),
                      peaks: peakStats.peaksInRange,
                      topChannel: topMixChannel,
                    })
                  : t("aiSummaryCalm", {
                      scope: scopeSummaryLabel,
                      horizon: tCommon(`horizon.${horizonMode}`),
                      peak: format.number(peakStats.peakPt?.forecast ?? 0, {
                        notation: "compact",
                        maximumFractionDigits: 1,
                      }),
                      topChannel: topMixChannel,
                    })}
              </p>
            </section>
          </div>

          {/* Main hourly future forecast chart + synced Channel Mix */}
          <div
            className={cn(
              "grid grid-cols-1 gap-5",
              showChannelMix && "lg:grid-cols-12"
            )}
          >
            <ChartCard
              title={t("chartTitle")}
              titleMeta={`${tCommon(`horizon.${horizonMode}`)} · ${scopeSummaryLabel}`}
              infoTooltip={t("chartInfo")}
              fullViewZoomable
              className={cn(showChannelMix && "lg:col-span-8")}
              headerActions={<ChartZoomButtons zoom={forecastZoom} />}
              legend={
                <ForecastChartLegend
                  showActual={false}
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
                  granularity="hourly"
                  thresholdValue={activeSeries[0]?.threshold}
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
                granularity="hourly"
                thresholdValue={activeSeries[0]?.threshold}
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

            {showChannelMix && (
              <ChartCard
                title={t("channelMix.title")}
                titleMeta={tCommon(`horizon.${horizonMode}`)}
                infoTooltip={t("channelMix.info")}
                className="lg:col-span-4"
                renderFullView={() => (
                  <ChannelMixChart
                    items={scopedChannelMix}
                    periodLabel={tCommon(`horizon.${horizonMode}`)}
                    layout="horizontal"
                    hideHeader
                    chartHeight={270}
                    onSelectChannel={(ch) => setSelectedChannels([ch])}
                  />
                )}
              >
                <ChannelMixChart
                  items={scopedChannelMix}
                  periodLabel={tCommon(`horizon.${horizonMode}`)}
                  layout="stacked"
                  hideHeader
                  onSelectChannel={(ch) => setSelectedChannels([ch])}
                />
              </ChartCard>
            )}
          </div>
        </TabsContent>

        {/* ============================================================ */}
        {/* TAB 2: HISTORY (PAST OBSERVED TRANSACTIONS & PEAK EVENTS)    */}
        {/* ============================================================ */}
        <TabsContent value="history" className="mt-0 flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-2">
            <ChannelCombobox
              selected={selectedChannels}
              onChange={setSelectedChannels}
            />
            {isOperator && (
              <BankCombobox
                multiple
                inlineSearch
                selected={selectedBanks}
                onChange={setSelectedBanks}
              />
            )}
          </div>

          <TimelineRangeScrubber
            granularity="daily"
            points={historicalTimeline}
            startIndex={historyViewStart}
            endIndex={historyViewEnd}
            onChange={(s, e) => {
              setHistoryViewStart(s);
              setHistoryViewEnd(e);
            }}
          />

          <MetricRow items={historyMetrics} />

          <ChartCard
            title={t("history.chartTitle")}
            titleMeta={scopeSummaryLabel}
            infoTooltip={t("history.chartInfo")}
            fullViewZoomable
            headerActions={<ChartZoomButtons zoom={historyZoom} />}
            legend={
              <ForecastChartLegend
                showActual
                showUncertainty
                hoveredSeries={historyFocus.hoveredSeries}
                onHoverSeries={historyFocus.setHoveredSeries}
                hiddenSeries={historyFocus.hiddenSeries}
                onToggleSeries={historyFocus.toggleSeries}
              />
            }
            renderFullView={(modalZoom) => (
              <ForecastChart
                series={slicedHistorySeries}
                granularity="daily"
                thresholdValue={slicedHistorySeries[0]?.threshold}
                events={events}
                focusedSeriesKey={historyFocus.hoveredSeries}
                hiddenSeriesKeys={historyFocus.hiddenSeries}
                externalZoom={modalZoom}
                height={460}
                onSelectEvent={(id) => setSelectedEventSheetId(id)}
              />
            )}
          >
            <ForecastChart
              series={slicedHistorySeries}
              granularity="daily"
              thresholdValue={slicedHistorySeries[0]?.threshold}
              events={events}
              focusedSeriesKey={historyFocus.hoveredSeries}
              hiddenSeriesKeys={historyFocus.hiddenSeries}
              externalZoom={historyZoom}
              height={365}
              onSelectEvent={(id) => setSelectedEventSheetId(id)}
            />
          </ChartCard>
        </TabsContent>

        {/* ============================================================ */}
        {/* TAB 3: MODEL QUALITY + HISTORICAL SCRUBBER + HORIZON MATRIX  */}
        {/* ============================================================ */}
        <TabsContent value="quality" className="mt-0 flex flex-col gap-6">
          <div className="flex flex-wrap items-center gap-2">
            <ChannelCombobox
              selected={selectedChannels}
              onChange={setSelectedChannels}
            />
            {isOperator && (
              <BankCombobox
                multiple
                inlineSearch
                selected={selectedBanks}
                onChange={setSelectedBanks}
              />
            )}
          </div>

          <div className="flex items-center gap-2.5 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-4 py-3 text-sm font-medium text-emerald-950">
            <span className="size-2 shrink-0 rounded-full bg-status-ok" />
            <span className="tabular-nums">
              {t("quality.verdict", {
                ratio: (
                  qualityMetrics.baselineMape /
                  Math.max(0.1, qualityMetrics.mape)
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
        {/* TAB 3: EVENT IMPACT + DRIVER ATTRIBUTION                     */}
        {/* ============================================================ */}
        <TabsContent value="impact" className="mt-0">
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            <aside className="overflow-hidden rounded-xl border border-border bg-card lg:col-span-4">
              <div className="border-b border-border bg-surface-subtle/60 px-4 py-3">
                <h2 className="text-sm font-semibold text-foreground">
                  {t("impact.listTitle")}
                </h2>
              </div>
              <ul className="divide-y divide-border/70">
                {events.map((evt) => {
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
                                timeZone: "Africa/Algiers",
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

            {activeImpact && (
              <div className="flex flex-col gap-5 lg:col-span-8">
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
                      isOperator && (
                        <Button
                          size="sm"
                          className="star-action"
                          onClick={() => {
                            approveEvent(activeImpact.event.id);
                            toast.success(tCommon("toasts.eventApproved"), {
                              action: {
                                label: tCommon("actions.viewForecast"),
                                onClick: () => {
                                  setSelectedChannels([
                                    activeImpact.primaryChannel,
                                  ]);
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
