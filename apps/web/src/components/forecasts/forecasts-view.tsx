"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  ArrowRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  InformationCircleIcon,
  SparklesIcon,
  TableCellsIcon,
} from "@heroicons/react/20/solid";
import type { EChartsCoreOption } from "echarts/core";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import {
  useEventImpactQuery,
  useEventsQuery,
  useForecastQuery,
  useModelMetricsQuery,
  useNetworkTrendQuery,
  useTimelineQuery,
} from "@/lib/api/hooks";
import {
  resolveEventTitle,
  type ChannelId,
  type EventItem,
  type ForecastPoint,
} from "@/lib/data";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { isSatimRole } from "@/lib/demo-accounts";
import { IS_API_MODE } from "@/lib/api/config";
import { fetchForecastSummary } from "@/lib/ai-summaries";
import { useAiAssistant, useAssistantPage } from "@/components/layout/ai-assistant-sheet";
import { SatimBotLogo } from "@/components/console/ai-bot-icon";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { ConfirmEventApproval } from "@/components/console/confirm-event-approval";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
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
  ForecastSourceLabel,
  useSeriesFocus,
} from "@/components/console/forecast-chart";
import { ChannelMixChart } from "@/components/console/channel-mix-chart";
import { EChart } from "@/components/console/echart";
import { EventSheet } from "@/components/console/event-sheet";
import { StatusBadge } from "@/components/console/status-badges";
import {
  EventImpactPicker,
  type ImpactTimeScope,
} from "@/components/forecasts/event-impact-picker";
import { GeoForecastView } from "@/components/forecasts/geo-forecast-view";
import { LoadRiskView } from "@/components/forecasts/load-risk-view";
import { useChartTheme } from "@/lib/use-chart-theme";
import { cn } from "@/lib/utils";

type ForecastTab = "forecast" | "history" | "impact" | "geo" | "load";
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
  const tBank = useTranslations("pages.bankSpace");
  const tCommon = useTranslations("common");
  const tEvents = useTranslations("eventsData");
  const tAi = useTranslations("aiAssistant");
  const format = useFormatter();
  const chartTheme = useChartTheme();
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

  const { account, token } = useDemoSession();
  const { queryContext, approveEvent, activeReplayStep } = useDemoReplay();
  const locale = useLocale();
  const { openAssistant } = useAiAssistant();
  const isOperator = isSatimRole(account.role);

  const initialTab = ((): ForecastTab => {
    const raw = searchParams.get("tab");
    if (raw === "history" || raw === "quality") return "history";
    if (raw === "impact") return "impact";
    if (raw === "geo" || raw === "geographic") return "geo";
    if (raw === "load") return "load";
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
  React.useEffect(() => setTab(initialTab), [initialTab]);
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
  const [bankTrendScope, setBankTrendScope] = React.useState<"mine" | "network">("mine");

  const forecastFocus = useSeriesFocus();
  const historyFocus = useSeriesFocus(["uncertainty"]);
  const impactFocus = useSeriesFocus(["uncertainty"]);
  const forecastZoom = useChartZoom();
  const historyZoom = useChartZoom();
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

  // Full multi-year daily historical timeline (2025–2026) for History & Model quality tabs
  const fullTimeline = useTimelineQuery(scopedCtx, "2025-01-01");

  // Hourly window (past 24h .. Now .. +7d) for Forecast tab
  const hourly7d = useForecastQuery(scopedCtx, "7d");
  const networkTrend = useNetworkTrendQuery(
    scopedCtx,
    horizonMode === "custom" ? "7d" : horizonMode
  );
  const showingNetworkTrend = !isOperator && bankTrendScope === "network";
  const nowIso = hourly7d.nowIso;

  const forecastHourlyWindow: ForecastPoint[] = hourly7d.series;
  const maxHourlyIdx = Math.max(1, forecastHourlyWindow.length - 1);
  const nowIdx = React.useMemo(() => {
    const idx = forecastHourlyWindow.findIndex((p) => Date.parse(p.timestamp) >= Date.parse(nowIso));
    return idx >= 0 ? idx : Math.floor(maxHourlyIdx / 2);
  }, [forecastHourlyWindow, nowIso, maxHourlyIdx]);

  const computeHorizonBounds = React.useCallback(
    (mode: HorizonMode): { start: number; end: number } => {
      if (mode === "1h") {
        return {
          start: Math.max(0, nowIdx - 3),
          end: Math.min(maxHourlyIdx, nowIdx),
        };
      }
      if (mode === "24h") {
        return {
          start: Math.max(0, nowIdx - 24),
          end: Math.min(maxHourlyIdx, nowIdx + 23),
        };
      }
      if (mode === "custom") {
        return {
          start: Math.max(0, nowIdx - 24),
          end: Math.min(maxHourlyIdx, nowIdx + 72),
        };
      }
      // 7d default: symmetric -7d to +7d around Now
      return { start: 0, end: maxHourlyIdx };
    },
    [nowIdx, maxHourlyIdx]
  );

  const [windowStart, setWindowStart] = React.useState<number>(
    () => computeHorizonBounds(initialHorizon).start
  );
  const [windowEnd, setWindowEnd] = React.useState<number>(
    () => computeHorizonBounds(initialHorizon).end
  );

  React.useEffect(() => {
    if (forecastHourlyWindow.length === 0) return;
    if (horizonMode !== "custom") {
      const bounds = computeHorizonBounds(horizonMode);
      setWindowStart(bounds.start);
      setWindowEnd(bounds.end);
    } else {
      setWindowStart((previous) => Math.min(previous, nowIdx));
      setWindowEnd((previous) => Math.max(nowIdx, Math.min(previous, maxHourlyIdx)));
    }
  }, [computeHorizonBounds, forecastHourlyWindow.length, horizonMode, maxHourlyIdx, nowIdx]);

  const historicalTimeline = React.useMemo(
    () => fullTimeline.filter((p) => p.actual !== undefined),
    [fullTimeline]
  );

  // Dynamic History tab selectors: Year + Month (All months or 01..12)
  const availableYears = React.useMemo(() => {
    const years = Array.from(
      new Set(historicalTimeline.map((p) => p.date.slice(0, 4)))
    );
    return years.sort((a, b) => Number(b) - Number(a));
  }, [historicalTimeline]);

  const latestHistoryDate =
    historicalTimeline[historicalTimeline.length - 1]?.date;

  const [historyYear, setHistoryYear] = React.useState<string>(
    () => latestHistoryDate?.slice(0, 4) ?? availableYears[0] ?? "2026"
  );
  const [historyMonth, setHistoryMonth] = React.useState<string>(
    () => latestHistoryDate?.slice(5, 7) ?? "all"
  );
  const historyDefaultSyncedRef = React.useRef<boolean>(Boolean(latestHistoryDate));

  // Once async timeline data first resolves, default History cleanly to the latest observed month
  React.useEffect(() => {
    if (!historyDefaultSyncedRef.current && latestHistoryDate) {
      historyDefaultSyncedRef.current = true;
      setHistoryYear(latestHistoryDate.slice(0, 4));
      setHistoryMonth(latestHistoryDate.slice(5, 7));
    }
  }, [latestHistoryDate]);

  const activeHistoryYear = availableYears.includes(historyYear)
    ? historyYear
    : (availableYears[0] ?? "2026");

  const availableMonthsForYear = React.useMemo(() => {
    const months = Array.from(
      new Set(
        historicalTimeline
          .filter((p) => p.date.startsWith(`${activeHistoryYear}-`))
          .map((p) => p.date.slice(5, 7))
      )
    );
    return months.sort();
  }, [historicalTimeline, activeHistoryYear]);

  const activeHistoryMonth =
    historyMonth === "all" || availableMonthsForYear.includes(historyMonth)
      ? historyMonth
      : (availableMonthsForYear[availableMonthsForYear.length - 1] ?? "all");

  const historyScopedTimeline = React.useMemo(() => {
    const prefix =
      activeHistoryMonth === "all"
        ? `${activeHistoryYear}-`
        : `${activeHistoryYear}-${activeHistoryMonth}-`;
    return historicalTimeline.filter((p) => p.date.startsWith(prefix));
  }, [historicalTimeline, activeHistoryYear, activeHistoryMonth]);

  // Default to the last 7 observed days on initial load
  const [historyViewStart, setHistoryViewStart] = React.useState<number>(() =>
    Math.max(0, historyScopedTimeline.length - 7)
  );
  const [historyViewEnd, setHistoryViewEnd] = React.useState<number>(() =>
    Math.max(1, historyScopedTimeline.length - 1)
  );

  const prevHistoryScopeRef = React.useRef<string>(
    `${activeHistoryYear}-${activeHistoryMonth}`
  );

  // Re-frame the History scrubber when the user switches Year or Month;
  // keep initial 7-day window on mount and safely clamp if timeline length changes
  React.useEffect(() => {
    const scopeKey = `${activeHistoryYear}-${activeHistoryMonth}`;
    const maxIdx = Math.max(1, historyScopedTimeline.length - 1);
    if (scopeKey !== prevHistoryScopeRef.current) {
      prevHistoryScopeRef.current = scopeKey;
      setHistoryViewStart(0);
      setHistoryViewEnd(maxIdx);
    } else {
      setHistoryViewEnd((prev) => Math.min(prev, maxIdx));
      setHistoryViewStart((prev) => Math.min(prev, Math.max(0, maxIdx - 1)));
    }
  }, [activeHistoryYear, activeHistoryMonth, historyScopedTimeline.length]);

  const historyPeriodNav = React.useMemo(() => {
    const sortedYearsAsc = [...availableYears].sort(
      (a, b) => Number(a) - Number(b)
    );
    const yearIdx = sortedYearsAsc.indexOf(activeHistoryYear);

    if (activeHistoryMonth === "all") {
      return {
        canPrev: yearIdx > 0,
        canNext: yearIdx >= 0 && yearIdx < sortedYearsAsc.length - 1,
        goPrev: () => {
          if (yearIdx > 0) setHistoryYear(sortedYearsAsc[yearIdx - 1]);
        },
        goNext: () => {
          if (yearIdx >= 0 && yearIdx < sortedYearsAsc.length - 1) {
            setHistoryYear(sortedYearsAsc[yearIdx + 1]);
          }
        },
      };
    }

    const allYearMonths = Array.from(
      new Set(historicalTimeline.map((p) => p.date.slice(0, 7)))
    ).sort();
    const currentKey = `${activeHistoryYear}-${activeHistoryMonth}`;
    const idx = allYearMonths.indexOf(currentKey);
    return {
      canPrev: idx > 0,
      canNext: idx >= 0 && idx < allYearMonths.length - 1,
      goPrev: () => {
        if (idx > 0) {
          const [y, m] = allYearMonths[idx - 1].split("-");
          setHistoryYear(y);
          setHistoryMonth(m);
        }
      },
      goNext: () => {
        if (idx >= 0 && idx < allYearMonths.length - 1) {
          const [y, m] = allYearMonths[idx + 1].split("-");
          setHistoryYear(y);
          setHistoryMonth(m);
        }
      },
    };
  }, [availableYears, activeHistoryYear, activeHistoryMonth, historicalTimeline]);

  const events = useEventsQuery(scopedCtx);
  const allScopedEventsCtx = React.useMemo(
    () => ({ ...scopedCtx, channel: "all" as const, channels: undefined }),
    [scopedCtx]
  );
  const allUnfilteredChannelEvents = useEventsQuery(allScopedEventsCtx);

  // Split authorized events cleanly into Upcoming vs Past relative to nowIso
  const { upcomingImpactEvents, pastImpactEvents, allImpactEvents } =
    React.useMemo(() => {
      const nowMs = Date.parse(nowIso);
      const all = allUnfilteredChannelEvents.filter((evt) => !evt.sharedOnly);

      const upcoming = all
        .filter((evt) => Date.parse(evt.endAt) >= nowMs)
        .sort((a, b) => {
          const aPending = a.status === "pending_approval" ? 0 : 1;
          const bPending = b.status === "pending_approval" ? 0 : 1;
          if (aPending !== bPending) return aPending - bPending;
          return Date.parse(a.startAt) - Date.parse(b.startAt);
        });

      const past = all
        .filter((evt) => Date.parse(evt.endAt) < nowMs)
        .sort((a, b) => Date.parse(b.startAt) - Date.parse(a.startAt));

      return {
        upcomingImpactEvents: upcoming,
        pastImpactEvents: past,
        allImpactEvents: [...upcoming, ...past],
      };
    }, [allUnfilteredChannelEvents, nowIso]);

  const [impactTimeScope, setImpactTimeScope] =
    React.useState<ImpactTimeScope>("upcoming");
  const scopedImpactList =
    impactTimeScope === "upcoming" ? upcomingImpactEvents : pastImpactEvents;

  const [selectedImpactEventId, setSelectedImpactEventId] =
    React.useState<string>("evt-aadl-dec17");
  const [selectedImpactChannel, setSelectedImpactChannel] =
    React.useState<ChannelId | null>(null);

  const linkedImpactId = searchParams.get("event");
  const linkedImpactIsPast = linkedImpactId && pastImpactEvents.some((event) => event.id === linkedImpactId);
  const linkedImpactExists = linkedImpactId && allImpactEvents.some((event) => event.id === linkedImpactId);
  React.useEffect(() => {
    if (tab !== "impact" || !linkedImpactId || !linkedImpactExists) return;
    setSelectedImpactEventId(linkedImpactId);
    setImpactTimeScope(linkedImpactIsPast ? "past" : "upcoming");
    setSelectedImpactChannel(null);
  }, [tab, linkedImpactId, linkedImpactExists, linkedImpactIsPast]);

  const impactEventId = scopedImpactList.some(
    (e) => e.id === selectedImpactEventId
  )
    ? selectedImpactEventId
    : (scopedImpactList[0]?.id ?? allImpactEvents[0]?.id ?? "");

  const activeImpactEventObj = React.useMemo(
    () => allImpactEvents.find((e) => e.id === impactEventId) ?? null,
    [allImpactEvents, impactEventId]
  );

  const activeImpact = useEventImpactQuery(
    scopedCtx,
    activeImpactEventObj,
    selectedImpactChannel ?? undefined
  );

  function handleImpactTimeScopeChange(next: ImpactTimeScope) {
    setImpactTimeScope(next);
    const list = next === "upcoming" ? upcomingImpactEvents : pastImpactEvents;
    if (list[0]) {
      setSelectedImpactEventId(list[0].id);
      setSelectedImpactChannel(null);
    }
  }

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
    const bounds = computeHorizonBounds(mode);
    setWindowStart(bounds.start);
    setWindowEnd(bounds.end);
  }

  const activeSeries: ForecastPoint[] = React.useMemo(
    () => forecastHourlyWindow.slice(windowStart, windowEnd + 1),
    [forecastHourlyWindow, windowStart, windowEnd]
  );

  const hasPastInWindow = React.useMemo(
    () => activeSeries.some((p) => p.actual !== undefined),
    [activeSeries]
  );

  // KPIs, Channel Mix, and AI Summary calculate strictly over the future forecast portion (> Now)
  const activeFuturePoints: ForecastPoint[] = React.useMemo(() => {
    return activeSeries.filter((p) => Date.parse(p.timestamp) >= Date.parse(nowIso) && p.forecastAvailable !== false);
  }, [activeSeries, nowIso]);

  // Reconcile channel mix volumes to the selected future forecast window total
  const scopedChannelMix = React.useMemo(() => {
    if (!activeFuturePoints.some((point) => point.channels)) return hourly7d.channelMix;
    const windowTotal = activeFuturePoints.reduce((sum, point) => sum + point.forecast, 0);
    return hourly7d.channelMix.map((item) => {
      const entries = activeFuturePoints.flatMap((point) => point.channels?.[item.channel] ?? []);
      const volume = entries.reduce((sum, entry) => sum + entry.forecast, 0);
      const usual = entries.reduce((sum, entry) => sum + entry.usual, 0);
      return {
        ...item, volume, sharePct: windowTotal > 0 ? Math.round(volume / windowTotal * 100) : 0,
        deltaPct: usual > 0 ? Math.round((volume / usual - 1) * 1000) / 10 : 0,
        hasPeak: entries.some((entry) => entry.isPeak),
      };
    }).sort((a, b) => b.volume - a.volume);
  }, [activeFuturePoints, hourly7d.channelMix]);

  // History tab sliced timeline (retains DailyTimelinePoint peakDetected annotations)
  const slicedHistoryTimeline = React.useMemo(
    () => historyScopedTimeline.slice(historyViewStart, historyViewEnd + 1),
    [historyScopedTimeline, historyViewStart, historyViewEnd]
  );

  const slicedHistorySeries: ForecastPoint[] = React.useMemo(
    () =>
      slicedHistoryTimeline.map((d) => ({
        timestamp: d.timestamp,
        actual: d.actual,
        forecastAvailable: d.forecastAvailable,
        intervalAvailable: d.forecastAvailable,
        forecast: d.forecast,
        lowerBound: d.lowerBound,
        upperBound: d.upperBound,
        baseline: d.baseline,
        threshold: d.threshold,
        isPeak: d.isPeak,
        eventId: d.eventId,
      })),
    [slicedHistoryTimeline]
  );

  // Model quality metrics dynamically synced to History filters, Year/Month & Scrubber
  const historyStartDate = slicedHistoryTimeline[0]?.date;
  const historyEndDate = slicedHistoryTimeline[slicedHistoryTimeline.length - 1]?.date;
  const qualityMetrics = useModelMetricsQuery(
    scopedCtx,
    historyStartDate,
    historyEndDate
  );
  const assistantPageParams = React.useMemo(() => ({
    tab,
    channels: selectedChannels.join(","),
    banks: isOperator ? selectedBanks.join(",") : "",
    horizon: tab === "forecast" ? horizonMode : "",
    from: tab === "forecast" ? activeSeries[0]?.timestamp ?? "" : "",
    to: tab === "forecast" ? activeSeries.at(-1)?.timestamp ?? "" : "",
    startDate: tab === "history" ? historyStartDate ?? "" : "",
    endDate: tab === "history" ? historyEndDate ?? "" : "",
    event: tab === "impact" ? impactEventId : "",
    channel: tab === "impact" ? selectedImpactChannel ?? "" : "",
  }), [tab, selectedChannels, isOperator, selectedBanks, horizonMode, activeSeries,
    historyStartDate, historyEndDate, impactEventId, selectedImpactChannel]);
  useAssistantPage("forecasts", assistantPageParams);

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
    const peaksCount = slicedHistorySeries.filter((p) => p.isPeak).length;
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
        tone: peakPt?.isPeak ? "alert" : "default",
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
    const total = activeFuturePoints.reduce((acc, p) => acc + p.forecast, 0);
    const peakPt = activeFuturePoints.reduce(
      (best, p) => (p.forecast > best.forecast ? p : best),
      activeFuturePoints[0]
    );
    const peaksInRange = activeFuturePoints.filter((p) => p.isPeak).length;
    const avgUnc =
      activeFuturePoints.length > 0
        ? Number(
            (
              (activeFuturePoints.reduce(
                (acc, p) =>
                  acc +
                  (p.upperBound - p.lowerBound) / (2 * Math.max(1, p.forecast)),
                0
              ) /
                activeFuturePoints.length) *
              100
            ).toFixed(1)
          )
        : 0;
    return { total, peakPt, peaksInRange, avgUnc };
  }, [activeFuturePoints]);

  const forecastMetrics: BareMetricItem[] = React.useMemo(
    () => [
      {
        id: "total-selected",
        label: t("kpi.totalSelected"),
        tooltip: t("kpi.totalSelectedTip"),
        numericValue: activeFuturePoints.length ? peakStats.total : undefined,
        displayValue: activeFuturePoints.length ? undefined : "—",
        hero: true,
        compact: peakStats.total >= 100_000_000,
      },
      {
        id: "peak-volume",
        label: t("kpi.peakVolume"),
        tooltip: t("kpi.peakVolumeTip"),
        numericValue: peakStats.peakPt?.forecast,
        displayValue: peakStats.peakPt ? undefined : "—",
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
        numericValue: activeFuturePoints.length ? peakStats.peaksInRange : undefined,
        displayValue: activeFuturePoints.length ? undefined : "—",
        tone: peakStats.peaksInRange > 0 ? "alert" : "positive",
      },
      {
        id: "avg-uncertainty",
        label: t("kpi.uncertainty"),
        tooltip: t("kpi.uncertaintyTip"),
        displayValue: `±${formatPercent(peakStats.avgUnc)}`,
      },
    ],
    [peakStats, activeFuturePoints, t, format, formatPercent]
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

  // AI-written forecast summary (API mode). Only the scope and the window on screen
  // are sent; the server reads the numbers. The sentence above stays until it arrives,
  // and whenever the AI is off or fails.
  const summaryRequest = React.useMemo(() => {
    if (!IS_API_MODE || activeFuturePoints.length === 0) return null;
    if (activeFuturePoints.some((p) => p.actual !== undefined)) return null;
    const first = new Date(activeFuturePoints[0].timestamp);
    const last = new Date(activeFuturePoints[activeFuturePoints.length - 1].timestamp);
    return {
      locale,
      horizon: horizonMode,
      from: first.toISOString(),
      to: new Date(last.getTime() + 3_600_000).toISOString(),
      channels: selectedChannels.length > 0 ? [...selectedChannels] : undefined,
      bankIds: isOperator && selectedBanks.length > 0 ? [...selectedBanks] : undefined,
      demoStep: activeReplayStep ?? undefined,
    };
  }, [activeFuturePoints, locale, horizonMode, selectedChannels, isOperator, selectedBanks, activeReplayStep]);
  const summaryKey = summaryRequest ? JSON.stringify(summaryRequest) : null;
  const [aiSummary, setAiSummary] = React.useState<{ key: string; text: string } | null>(null);
  React.useEffect(() => {
    if (!summaryRequest || !summaryKey) return;
    const controller = new AbortController();
    // Wait for the filters and the window scrubber to settle before asking.
    const timer = window.setTimeout(() => {
      fetchForecastSummary(summaryRequest, {
        email: account.email,
        token,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]),
      })
        .then((text) => {
          if (!controller.signal.aborted) setAiSummary({ key: summaryKey, text });
        })
        .catch(() => undefined);
    }, 700);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // summaryKey captures every field of summaryRequest.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summaryKey, account.email, token]);
  const aiSummaryText = aiSummary && aiSummary.key === summaryKey ? aiSummary.text : null;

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

  const activeChannelSummary = React.useMemo(() => {
    if (!activeImpact) return null;
    return (
      activeImpact.channelSummaries.find(
        (c) => c.channel === activeImpact.selectedChannel
      ) ?? activeImpact.channelSummaries[0] ?? null
    );
  }, [activeImpact]);

  const compactNum = React.useCallback(
    (n: number) =>
      format.number(n, { notation: "compact", maximumFractionDigits: 1 }),
    [format]
  );

  const impactMetrics: BareMetricItem[] = React.useMemo(() => {
    if (!activeImpact || !activeChannelSummary) return [];
    const comp = activeImpact.peakComposition;
    const peakTimeLabel = format.dateTime(new Date(comp.peakTimestamp), {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Africa/Algiers",
    });

    return [
      {
        id: "impact-lift",
        label: t("impact.kpi.estimatedLift"),
        tooltip: t("impact.kpi.estimatedLiftTip"),
        displayValue: activeChannelSummary.liftPct === null ? "—" : formatPercent(activeChannelSummary.liftPct, "always"),
        hero: true,
        tone: activeChannelSummary.crossesThreshold ? "alert" : "default",
        subline: t("impact.kpi.pairedDifference", { delta: compactNum(comp.selectedEventLift) }),
      },
      {
        id: "impact-before-after",
        label: t("impact.kpi.peakCompare"),
        tooltip: t("impact.kpi.peakCompareTip"),
        displayValue: `${compactNum(comp.forecastWithoutEvent)} → ${compactNum(comp.forecastWithEvent)}`,
        subline: `${peakTimeLabel} · GMT+1`,
      },
      {
        id: "impact-threshold",
        label: t("impact.kpi.thresholdImpact"),
        tooltip: t("impact.kpi.thresholdImpactTip"),
        displayValue:
          comp.hoursAboveThreshold > 0
            ? t("impact.kpi.crossesCutoff", { hours: comp.hoursAboveThreshold })
            : t("impact.kpi.withinCutoff"),
        tone: comp.hoursAboveThreshold > 0 ? "alert" : "positive",
        subline: t("impact.kpi.cutoffSub", {
          threshold: compactNum(comp.threshold),
        }),
      },
    ];
  }, [activeImpact, activeChannelSummary, compactNum, format, formatPercent, t]);

  // "What drives this forecast" horizontal attribution bar chart (tuned for compact left rail)
  const driversOption = React.useMemo<EChartsCoreOption>(() => {
    if (!activeImpact) return {};
    const reversed = [...activeImpact.factors].reverse();
    return {
      animationDuration: 300,
      grid: { top: 6, right: 44, bottom: 6, left: 4, containLabel: true },
      tooltip: {
        trigger: "item",
        confine: true,
        backgroundColor: chartTheme.tooltipBg,
        borderColor: chartTheme.tooltipBorder,
        borderWidth: 1,
        padding: [8, 12],
        textStyle: {
          color: chartTheme.ink,
          fontSize: 12,
          fontFamily: "var(--font-plus-jakarta), sans-serif",
        },
        extraCssText:
          `box-shadow: ${chartTheme.tooltipShadow}; border-radius: 8px;`,
        formatter: (params: unknown) => {
          const p = params as { name?: string; value?: number };
          return `<div style="font-weight:600;">${p.name ?? ""}</div><div style="margin-top:2px;color:${chartTheme.slate};font-variant-numeric:tabular-nums;">+${p.value ?? 0}% ${t("impact.driverTooltipSuffix")}</div>`;
        },
      },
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
          color: chartTheme.ink,
          fontSize: 11,
          fontWeight: 500,
          width: 112,
          overflow: "truncate",
        },
      },
      series: [
        {
          type: "bar",
          barWidth: 12,
          data: reversed.map((f) => ({
            value: f.contributionPct,
            itemStyle: {
              color: f.isPrimaryEvent ? chartTheme.satimRed : chartTheme.forecastBlue,
              borderRadius: [0, 4, 4, 0],
            },
          })),
          label: {
            show: true,
            position: "right",
            formatter: "+{c}%",
            color: chartTheme.ink,
            fontSize: 11,
            fontWeight: 600,
          },
        },
      ],
    };
  }, [activeImpact, t, chartTheme]);

  const networkTrendChartOption = React.useMemo<EChartsCoreOption>(() => {
    const pts = networkTrend?.series ?? [];
    const labels = pts.map((p) =>
      format.dateTime(new Date(p.timestamp), {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Africa/Algiers",
      })
    );
    return {
      animationDuration: 300,
      grid: { top: 24, right: 20, bottom: 38, left: 56 },
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: chartTheme.tooltipBg,
        borderColor: chartTheme.tooltipBorder,
        borderWidth: 1,
        padding: [8, 12],
        textStyle: { color: chartTheme.ink, fontSize: 12 },
        extraCssText: `box-shadow: ${chartTheme.tooltipShadow}; border-radius: 8px;`,
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const first = list[0] as { dataIndex?: number } | undefined;
          const pt = first?.dataIndex !== undefined ? pts[first.dataIndex] : undefined;
          if (!pt) return "";
          const sign = pt.deltaPct > 0 ? "+" : "";
          return `<div style="font-weight:600;">${labels[first?.dataIndex ?? 0] ?? ""}</div><div style="margin-top:3px;font-variant-numeric:tabular-nums;">${tBank("networkIndexLabel")}: <b>${pt.indexPct}</b> (${sign}${pt.deltaPct}%)</div>`;
        },
      },
      xAxis: {
        type: "category",
        data: labels,
        boundaryGap: false,
        axisLine: { lineStyle: { color: chartTheme.border } },
        axisTick: { show: false },
        axisLabel: { color: chartTheme.muted, fontSize: 11, hideOverlap: true },
      },
      yAxis: {
        type: "value",
        name: tBank("networkIndexAxis"),
        nameLocation: "middle",
        nameGap: 40,
        nameTextStyle: { color: chartTheme.muted, fontSize: 11 },
        splitLine: { lineStyle: { color: chartTheme.splitLine, type: "dashed" } },
        axisLabel: { color: chartTheme.muted, fontSize: 11 },
      },
      series: [
        {
          name: tBank("networkIndexLabel"),
          type: "line",
          smooth: 0.25,
          showSymbol: false,
          lineStyle: { color: chartTheme.forecastBlue, width: 2.25 },
          itemStyle: { color: chartTheme.forecastBlue },
          areaStyle: {
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: chartTheme.isDark ? "rgba(96, 165, 250, 0.2)" : "rgba(37, 99, 235, 0.14)" },
                { offset: 1, color: chartTheme.isDark ? "rgba(96, 165, 250, 0.01)" : "rgba(37, 99, 235, 0.01)" },
              ],
            },
          },
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { color: chartTheme.muted, type: "dashed", width: 1.25 },
            label: {
              formatter: "100",
              color: chartTheme.muted,
              fontSize: 10,
              position: "insideEndTop",
            },
            data: [{ yAxis: 100 }],
          },
          data: pts.map((p) => ({
            value: p.indexPct,
            ...(p.deltaPct >= 25
              ? {
                  symbol: "circle",
                  symbolSize: 7,
                  showSymbol: true,
                  itemStyle: { color: chartTheme.satimRed, borderColor: chartTheme.cardBg, borderWidth: 1.5 },
                }
              : {}),
          })),
        },
      ],
    };
  }, [networkTrend, format, tBank, chartTheme]);

  const sheetEvent: EventItem | null = React.useMemo(
    () =>
      events.find((e) => e.id === selectedEventSheetId) ??
      allImpactEvents.find((e) => e.id === selectedEventSheetId) ??
      null,
    [events, allImpactEvents, selectedEventSheetId]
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
            <TabsTrigger value="impact">{t("tabs.impact")}</TabsTrigger>
            <TabsTrigger value="geo">{t("tabs.geo")}</TabsTrigger>
            <TabsTrigger value="load">{t("tabs.load")}</TabsTrigger>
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
              {isOperator ? (
                <BankCombobox
                  multiple
                  inlineSearch
                  selected={selectedBanks}
                  onChange={setSelectedBanks}
                />
              ) : (
                <ToggleGroup
                  type="single"
                  spacing={0}
                  aria-label={tBank("trendScopeLabel")}
                  value={bankTrendScope}
                  onValueChange={(next) => {
                    if (next === "mine" || next === "network") {
                      setBankTrendScope(next);
                    }
                  }}
                  className="h-9 rounded-lg bg-surface-subtle p-1 ring-1 ring-border/70"
                >
                  <ToggleGroupItem
                    value="mine"
                    className="h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:font-semibold data-[state=on]:text-foreground data-[state=on]:shadow-2xs data-[state=on]:ring-1 data-[state=on]:ring-border/80"
                  >
                    {tBank("myBankScope")}
                  </ToggleGroupItem>
                  <ToggleGroupItem
                    value="network"
                    className="h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:font-semibold data-[state=on]:text-foreground data-[state=on]:shadow-2xs data-[state=on]:ring-1 data-[state=on]:ring-border/80"
                  >
                    {tBank("networkTrendScope")}
                  </ToggleGroupItem>
                </ToggleGroup>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Neutral lower-hierarchy horizon ToggleGroup + horizon cap info tooltip */}
              <div className="inline-flex items-center gap-1.5">
                <ToggleGroup
                  type="single"
                  spacing={0}
                  aria-label={t("title")}
                  value={horizonMode}
                  onValueChange={(next) => {
                    if (next) handleHorizonModeChange(next as HorizonMode);
                  }}
                  className="h-9 rounded-lg bg-surface-subtle p-1 ring-1 ring-border/70"
                >
                  {(["1h", "24h", "7d", "custom"] as const).map((h) => (
                    <ToggleGroupItem
                      key={h}
                      value={h}
                      className="h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground tabular-nums hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:font-semibold data-[state=on]:text-foreground data-[state=on]:shadow-2xs data-[state=on]:ring-1 data-[state=on]:ring-border/80"
                    >
                      {tCommon(`horizon.${h}`)}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>

                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("maxHorizonNote")}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <InformationCircleIcon aria-hidden="true" />
                    </Button>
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
                  <TableCellsIcon data-icon="inline-start" className="text-muted-foreground" />
                  {t("breakdownButton")}
                  <ArrowRightIcon data-icon="inline-end" className="text-muted-foreground" />
                </Link>
              </Button>
            </div>
          </div>

          {/* Centered-Now (-7d .. +7d) hourly scrubber — drag left handle up to Now for future-only */}
          <TimelineRangeScrubber
            granularity="hourly"
            minSpan={1}
            nowDate={nowIso}
            maxStartIndex={nowIdx}
            minEndIndex={Math.min(maxHourlyIdx, nowIdx + 1)}
            points={forecastHourlyWindow.map((p) => ({
              date: p.timestamp,
              isPeak: p.isPeak,
            }))}
            startIndex={windowStart}
            endIndex={windowEnd}
            onChange={(nextStart, nextEnd) => {
              setWindowStart(nextStart);
              setWindowEnd(nextEnd);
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
                  <SatimBotLogo className="size-4 text-foreground" strokeWidth={36} />
                  {tAi("buttonLabel")}
                </Button>
              </div>
              <p className="text-xs leading-relaxed text-foreground">
                {activeFuturePoints.length === 0 ? tCommon("chart.unavailable") : aiSummaryText ?? (peakStats.peaksInRange > 0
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
                    }))}
              </p>
            </section>
          </div>

          {/* Main hourly future forecast chart + synced Channel Mix */}
          {showingNetworkTrend ? (
            <ChartCard
              title={tBank("networkTrendChartTitle")}
              titleMeta={`${tCommon(`horizon.${horizonMode === "custom" ? "7d" : horizonMode}`)} · ${tBank("networkTrendMeta", { banks: 5 })}`}
              infoTooltip={tBank("networkTrendTooltip")}
              renderFullView={() => (
                <EChart option={networkTrendChartOption} height={460} />
              )}
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-4 text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-0.5 w-4 rounded-full bg-accent-blue" />
                    {tBank("networkIndexLabel")}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-0 w-4 border-t border-dashed border-slate-400" />
                    {tBank("networkBaseline100")}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block size-2 rounded-full bg-brand-primary" />
                    {tCommon("chart.peakZone")}
                  </span>
                </div>
                {networkTrend && (
                  <span
                    className={cn(
                      "font-mono font-semibold tabular-nums",
                      networkTrend.deltaPct >= 20
                        ? "text-brand-primary"
                        : networkTrend.deltaPct > 0
                          ? "text-accent-blue"
                          : "text-status-ok"
                    )}
                  >
                    {tBank("networkTrendSummary", {
                      change: formatPercent(networkTrend.deltaPct, "always"),
                    })}
                  </span>
                )}
              </div>
              <EChart option={networkTrendChartOption} height={340} />
            </ChartCard>
          ) : (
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
              headerActions={<><ForecastSourceLabel forecast={hourly7d} /><ChartZoomButtons zoom={forecastZoom} /></>}
              legend={
                <ForecastChartLegend
                  showActual={hasPastInWindow}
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
                  status={hourly7d.status}
                  granularity="hourly"
                  nowIso={nowIso}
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
                status={hourly7d.status}
                granularity="hourly"
                nowIso={nowIso}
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
          )}
        </TabsContent>

        {/* ============================================================ */}
        {/* TAB 2: HISTORY (DYNAMIC YEAR + MONTH + ADAPTIVE SCRUBBER)    */}
        {/* ============================================================ */}
        <TabsContent value="history" className="mt-0 flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <ChannelCombobox
                selected={selectedChannels}
                onChange={setSelectedChannels}
              />
              {isOperator ? (
                <BankCombobox
                  multiple
                  inlineSearch
                  selected={selectedBanks}
                  onChange={setSelectedBanks}
                />
              ) : (
                <ToggleGroup
                  type="single"
                  spacing={0}
                  aria-label={tBank("trendScopeLabel")}
                  value={bankTrendScope}
                  onValueChange={(next) => {
                    if (next === "mine" || next === "network") {
                      setBankTrendScope(next);
                    }
                  }}
                  className="h-9 rounded-lg bg-surface-subtle p-1 ring-1 ring-border/70"
                >
                  <ToggleGroupItem
                    value="mine"
                    className="h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:font-semibold data-[state=on]:text-foreground data-[state=on]:shadow-2xs data-[state=on]:ring-1 data-[state=on]:ring-border/80"
                  >
                    {tBank("myBankScope")}
                  </ToggleGroupItem>
                  <ToggleGroupItem
                    value="network"
                    className="h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:font-semibold data-[state=on]:text-foreground data-[state=on]:shadow-2xs data-[state=on]:ring-1 data-[state=on]:ring-border/80"
                  >
                    {tBank("networkTrendScope")}
                  </ToggleGroupItem>
                </ToggleGroup>
              )}
            </div>

            {/* Dynamic Year + Month scope selector with steppers */}
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label={t("history.previousPeriod")}
                disabled={!historyPeriodNav.canPrev}
                onClick={historyPeriodNav.goPrev}
                className="size-9 bg-card shadow-2xs"
              >
                <ChevronLeftIcon aria-hidden="true" />
              </Button>

              <Select value={activeHistoryYear} onValueChange={setHistoryYear}>
                <SelectTrigger
                  aria-label={t("history.yearLabel")}
                  className="h-9 w-24 bg-card text-xs font-medium tabular-nums shadow-2xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper" align="end">
                  <SelectGroup>
                    {availableYears.map((yr) => (
                      <SelectItem
                        key={yr}
                        value={yr}
                        className="text-xs tabular-nums"
                      >
                        {yr}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>

              <Select
                value={activeHistoryMonth}
                onValueChange={setHistoryMonth}
              >
                <SelectTrigger
                  aria-label={t("history.monthLabel")}
                  className="h-9 w-36 bg-card text-xs font-medium shadow-2xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper" align="end">
                  <SelectGroup>
                    <SelectItem value="all" className="text-xs">
                      {t("history.allMonths")}
                    </SelectItem>
                    {availableMonthsForYear.map((m) => (
                      <SelectItem key={m} value={m} className="text-xs">
                        {format.dateTime(
                          new Date(
                            Date.UTC(Number(activeHistoryYear), Number(m) - 1, 15)
                          ),
                          { month: "long", timeZone: "UTC" }
                        )}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>

              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label={t("history.nextPeriod")}
                disabled={!historyPeriodNav.canNext}
                onClick={historyPeriodNav.goNext}
                className="size-9 bg-card shadow-2xs"
              >
                <ChevronRightIcon aria-hidden="true" />
              </Button>
            </div>
          </div>

          <TimelineRangeScrubber
            granularity="daily"
            axisScale={activeHistoryMonth === "all" ? "months" : "days"}
            minSpan={activeHistoryMonth === "all" ? 5 : 2}
            points={historyScopedTimeline}
            startIndex={historyViewStart}
            endIndex={historyViewEnd}
            onChange={(s, e) => {
              setHistoryViewStart(s);
              setHistoryViewEnd(e);
            }}
          />

          <MetricRow items={historyMetrics} />

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <ChartCard
              title={t("history.chartTitle")}
              titleMeta={`${activeHistoryMonth === "all" ? activeHistoryYear : format.dateTime(new Date(Date.UTC(Number(activeHistoryYear), Number(activeHistoryMonth) - 1, 15)), { month: "short", year: "numeric", timeZone: "UTC" })} · ${scopeSummaryLabel}`}
              infoTooltip={t("history.chartInfo")}
              fullViewZoomable
              className="lg:col-span-8"
              headerActions={<ChartZoomButtons zoom={historyZoom} />}
              legend={
                <ForecastChartLegend
                  showActual
                  showBaseline
                  showForecast={slicedHistorySeries.some((p) => p.forecastAvailable !== false)}
                  showUncertainty={slicedHistorySeries.some((p) => p.forecastAvailable !== false)}
                  showQualityMarkers={slicedHistoryTimeline.some((p) => p.peakDetected !== undefined)}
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
                  showBaseline
                  thresholdValue={slicedHistorySeries[0]?.threshold}
                  events={events}
                  peakAnnotations={slicedHistoryTimeline}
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
                showBaseline
                thresholdValue={slicedHistorySeries[0]?.threshold}
                events={events}
                peakAnnotations={slicedHistoryTimeline}
                focusedSeriesKey={historyFocus.hoveredSeries}
                hiddenSeriesKeys={historyFocus.hiddenSeries}
                externalZoom={historyZoom}
                height={365}
                onSelectEvent={(id) => setSelectedEventSheetId(id)}
              />
            </ChartCard>

            {/* Live Model Quality side panel synced to filters, Year/Month & Scrubber */}
            <ChartCard
              title={t("quality.title")}
              titleMeta={t("quality.heldOut")}
              infoTooltip={t("quality.info")}
              className="lg:col-span-4"
              bodyClassName="flex flex-col justify-center px-5 py-6"
            >
              <div className="flex flex-col gap-6">
                <div className="grid grid-cols-2 gap-x-6 gap-y-5">
                  {/* Model error (MAPE) */}
                  <div className="flex flex-col gap-1.5">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          className="inline-flex w-fit cursor-help items-center gap-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <span className="metric-label-dotted">
                            {t("quality.ourModel")}
                          </span>
                          <InformationCircleIcon
                            aria-hidden="true"
                            className="size-3.5 shrink-0 text-muted-foreground/70"
                          />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="top" className="max-w-xs">
                        {t("quality.ourModelTip")}
                      </TooltipContent>
                    </Tooltip>
                    <span className="text-3xl font-bold leading-none tracking-tight text-status-ok tabular-nums">
                      {qualityMetrics.byHorizon.length ? formatPercent(qualityMetrics.mape) : "—"}
                    </span>
                  </div>

                  {/* Baseline error (MAPE) */}
                  <div className="flex flex-col gap-1.5">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          className="inline-flex w-fit cursor-help items-center gap-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <span className="metric-label-dotted">
                            {t("quality.baseline")}
                          </span>
                          <InformationCircleIcon
                            aria-hidden="true"
                            className="size-3.5 shrink-0 text-muted-foreground/70"
                          />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="top" className="max-w-xs">
                        {t("quality.baselineTip")}
                      </TooltipContent>
                    </Tooltip>
                    <span className="text-2xl font-semibold leading-none tracking-tight text-foreground tabular-nums sm:text-[26px]">
                      {qualityMetrics.byHorizon.length ? formatPercent(qualityMetrics.baselineMape) : "—"}
                    </span>
                  </div>
                </div>

                <div className="border-t border-border/70" />

                <div className="grid grid-cols-2 gap-x-6 gap-y-5">
                  {/* Peaks caught */}
                  <div className="flex flex-col gap-1.5">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          className="inline-flex w-fit cursor-help items-center gap-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <span className="metric-label-dotted">
                            {t("quality.peaksCaught")}
                          </span>
                          <InformationCircleIcon
                            aria-hidden="true"
                            className="size-3.5 shrink-0 text-muted-foreground/70"
                          />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="top" className="max-w-xs">
                        {t("quality.peaksCaughtTip")}
                      </TooltipContent>
                    </Tooltip>
                    <span className="text-2xl font-semibold leading-none tracking-tight text-foreground tabular-nums sm:text-[26px]">
                      {qualityMetrics.byHorizon.length ? formatPercent(qualityMetrics.peakDetectionRate) : "—"}
                    </span>
                  </div>

                  {/* False alarms */}
                  <div className="flex flex-col gap-1.5">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          className="inline-flex w-fit cursor-help items-center gap-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <span className="metric-label-dotted">
                            {t("quality.falseAlarms")}
                          </span>
                          <InformationCircleIcon
                            aria-hidden="true"
                            className="size-3.5 shrink-0 text-muted-foreground/70"
                          />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="top" className="max-w-xs">
                        {t("quality.falseAlarmsTip")}
                      </TooltipContent>
                    </Tooltip>
                    <span
                      className={cn(
                        "text-2xl font-semibold leading-none tracking-tight tabular-nums sm:text-[26px]",
                        qualityMetrics.falseAlarms > 0
                          ? "text-status-warn"
                          : "text-foreground"
                      )}
                    >
                      {qualityMetrics.byHorizon.length ? formatPercent(qualityMetrics.falseAlarmRate) : "—"}
                    </span>
                  </div>
                </div>
              </div>
            </ChartCard>
          </div>
        </TabsContent>

        {/* ============================================================ */}
        {/* TAB 3: EVENT IMPACT (EVENT PICKER + DRIVERS | IMPACT CHART)  */}
        {/* ============================================================ */}
        <TabsContent value="impact" className="mt-0">
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            {/* Left Column: Event Picker + What drives this forecast */}
            <div className="flex flex-col gap-5 lg:col-span-4">
              <EventImpactPicker
                upcomingEvents={upcomingImpactEvents}
                pastEvents={pastImpactEvents}
                timeScope={impactTimeScope}
                onTimeScopeChange={handleImpactTimeScopeChange}
                selectedEventId={impactEventId}
                onSelectEvent={(id) => {
                  setSelectedImpactEventId(id);
                  setSelectedImpactChannel(null);
                }}
                nowIso={nowIso}
              />

              {!!activeImpact?.factors.length && (
                <ChartCard
                  title={t("impact.driversTitle")}
                  infoTooltip={t("impact.driversInfo")}
                  renderFullView={() => (
                    <EChart option={driversOption} height={260} />
                  )}
                >
                  <EChart option={driversOption} height={148} />
                </ChartCard>
              )}
            </div>

            {/* Right Column: Event Identity, Channel Selector, Impact KPIs & Counterfactual Chart */}
            {activeImpactEventObj && (!activeImpact || !activeChannelSummary) && (
              <div className="grid min-h-48 place-items-center rounded-xl border bg-card px-5 text-sm text-muted-foreground lg:col-span-8">
                {t("impact.comparisonPending")}
              </div>
            )}
            {activeImpact && activeChannelSummary && (
              <div className="flex flex-col gap-5 lg:col-span-8">
                {/* 1. Event Title + Status (left) · Approve, View forecast & Details inline on the right */}
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <h2 className="truncate text-xl font-semibold tracking-tight text-foreground">
                        {resolveEventTitle(activeImpact.event, tEvents)}
                      </h2>
                      <StatusBadge
                        status={activeImpact.event.status}
                        compact
                      />
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {activeImpact.event.status === "pending_approval" &&
                        isOperator && (
                          <ConfirmEventApproval
                            eventTitle={resolveEventTitle(activeImpact.event, tEvents)}
                            trigger={
                              <Button
                                size="sm"
                                className="h-8 bg-status-ok px-2.5 text-xs text-white hover:bg-emerald-700"
                              >
                                {tCommon("actions.approveEvent")}
                              </Button>
                            }
                            onConfirm={async () => {
                              try {
                                await approveEvent(activeImpact.event.id);
                                toast.success(tCommon("toasts.eventApproved"), {
                                  action: {
                                    label: tCommon("actions.viewForecast"),
                                    onClick: () => {
                                      setSelectedChannels([
                                        activeImpact.selectedChannel,
                                      ]);
                                      if (activeImpact.event.bankId) setSelectedBanks([activeImpact.event.bankId]);
                                      setHighlightedTs(
                                        activeImpact.peakComposition.peakTimestamp
                                      );
                                      handleTabChange("forecast");
                                    },
                                  },
                                });
                              } catch {
                                toast.error(tCommon("toasts.actionFailed"));
                              }
                            }}
                          />
                        )}
                      {Date.parse(activeImpact.event.endAt) >=
                        Date.parse(nowIso) && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 gap-1 bg-card px-2.5 text-xs shadow-2xs"
                          onClick={() => {
                            setSelectedChannels([activeImpact.selectedChannel]);
                            if (isOperator && activeImpact.event.bankId) setSelectedBanks([activeImpact.event.bankId]);
                            setHighlightedTs(
                              activeImpact.peakComposition.peakTimestamp
                            );
                            handleTabChange("forecast");
                          }}
                        >
                          {tCommon("actions.viewForecast")}
                          <ArrowRightIcon
                            data-icon="inline-end"
                            className="text-muted-foreground"
                          />
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 bg-card px-2.5 text-xs shadow-2xs"
                        onClick={() =>
                          setSelectedEventSheetId(activeImpact.event.id)
                        }
                      >
                        {tCommon("actions.viewDetails")}
                      </Button>
                    </div>
                  </div>

                  {/* Channel combobox directly below title row (consistent with Forecast & History tabs) */}
                  <div className="flex items-center gap-2">
                    <ChannelCombobox
                      singleSelect
                      options={activeImpact.event.channels}
                      selected={[activeImpact.selectedChannel]}
                      onChange={(next) => {
                        if (next[0]) setSelectedImpactChannel(next[0]);
                      }}
                    />
                  </div>
                </div>

                {/* 2. Headline Impact KPIs (Left -> Right: Lift %, Before->After Volume, Threshold Check) */}
                <MetricRow items={impactMetrics} showInfoIcon />

                {/* 3. Counterfactual Chart with Peak Threshold & Lift Band */}
                <ChartCard
                  title={t("impact.chartTitle")}
                  titleMeta={`${tCommon(`channels.${activeImpact.selectedChannel}`)} · ${
                    activeImpact.event.bankId || !isOperator
                      ? tCommon(`banks.${activeImpact.event.bankId ?? account.bankId ?? "bank_a"}`)
                      : selectedBanks.length === 0
                        ? tCommon("banks.all")
                        : selectedBanks
                            .map((b) => tCommon(`banks.${b}`))
                            .join(" + ")
                  }`}
                  infoTooltip={t("impact.chartInfo")}
                  fullViewZoomable
                  headerActions={<>
                    <span className="text-xs text-muted-foreground" title={activeImpact.modelVersion ?? undefined}>
                      {activeImpact.modelVersion?.startsWith("fallback") ? tCommon("chart.source.fallback")
                        : activeImpact.modelVersion?.startsWith("synthetic-replay") ? tCommon("chart.source.replay")
                        : activeImpact.isHypothetical ? tCommon("chart.hypothetical")
                        : tCommon("chart.source.model")}
                    </span>
                    <ChartZoomButtons zoom={impactZoom} />
                  </>}
                  legend={
                    <EventComparisonLegend
                      showUncertainty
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
                      thresholdValue={activeImpact.peakComposition.threshold}
                      focusedSeriesKey={impactFocus.hoveredSeries}
                      hiddenSeriesKeys={impactFocus.hiddenSeries}
                      externalZoom={modalZoom}
                      height={460}
                    />
                  )}
                >
                  <ForecastChart
                    series={activeImpact.series}
                    granularity="hourly"
                    compareWithoutEvent
                    thresholdValue={activeImpact.peakComposition.threshold}
                    focusedSeriesKey={impactFocus.hoveredSeries}
                    hiddenSeriesKeys={impactFocus.hiddenSeries}
                    externalZoom={impactZoom}
                    height={365}
                  />
                </ChartCard>
              </div>
            )}
          </div>
        </TabsContent>

        {/* ============================================================ */}
        {/* TAB 4: GEOGRAPHIC FORECAST (ALGERIA 58 WILAYAS)              */}
        {/* ============================================================ */}
        <TabsContent value="geo" className="mt-0 flex flex-col gap-5">
          <GeoForecastView
            queryContext={scopedCtx}
            selectedChannels={selectedChannels}
            onChannelsChange={setSelectedChannels}
            onOpenEvent={(eventId) => setSelectedEventSheetId(eventId)}
          />
        </TabsContent>

        {/* TAB 5: LOAD RISK (expected load vs declared capacity, simulated technical layer) */}
        <TabsContent value="load" className="mt-0 flex flex-col gap-5">
          <LoadRiskView queryContext={scopedCtx} />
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
