"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import type { EChartsCoreOption } from "echarts/core";
import {
  ArrowLeftIcon,
  ArrowTrendingUpIcon,
  BellAlertIcon,
  CheckCircleIcon,
  ClockIcon,
  MapPinIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { EChart } from "@/components/console/echart";
import { ChannelIcon } from "@/components/console/icons";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import {
  useAlertsQuery,
  useEventsQuery,
  useForecastQuery,
  useGeoForecastQuery,
} from "@/lib/api/hooks";
import {
  getWilayaName,
  isActiveAlert,
  type ChannelId,
} from "@/lib/data";
import { PAYMENT_TIME_ZONE } from "@/lib/payment-time";
import { cn } from "@/lib/utils";

const TvAlgeriaMiniMap = dynamic(
  () => import("@/components/tv/tv-algeria-mini-map"),
  { ssr: false }
);

const PRIORITY = { high: 0, medium: 1, low: 2 } as const;

const TV_CHANNEL_COLORS: Record<ChannelId, string> = {
  cards: "#3B82F6",
  internet: "#A78BFA",
  mobile: "#10B981",
  pos: "#F59E0B",
  atm: "#EC4899",
};

function useAlgiersClock() {
  const [now, setNow] = React.useState<Date | null>(null);
  React.useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

export function TvWallView() {
  const t = useTranslations("tv");
  const common = useTranslations("common");
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const { queryContext, bumpApiRevision } = useDemoReplay();
  const wallClock = useAlgiersClock();

  // Esc hotkey returns cleanly to the main Operator Overview
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        router.push("/");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router]);

  // 15-second live telemetry refresh while the TV tab is visible
  React.useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        bumpApiRevision();
      }
    }, 15_000);
    return () => window.clearInterval(id);
  }, [bumpApiRevision]);

  const operatorCtx = React.useMemo(
    () => ({
      ...queryContext,
      bankId: "all" as const,
      channel: "all" as const,
    }),
    [queryContext]
  );

  const geoOptions = React.useMemo(
    () => ({ mode: "forecast" as const, horizon: "24h" as const }),
    []
  );
  const forecast24h = useForecastQuery(operatorCtx, "24h");
  const events = useEventsQuery(operatorCtx);
  const alerts = useAlertsQuery(operatorCtx);
  const geo = useGeoForecastQuery(operatorCtx, geoOptions);

  const activeAlerts = React.useMemo(
    () =>
      alerts
        .filter((a) => isActiveAlert(a))
        .sort(
          (a, b) =>
            PRIORITY[a.severity] - PRIORITY[b.severity] ||
            a.peakAt.localeCompare(b.peakAt)
        ),
    [alerts]
  );

  const featured = activeAlerts[0];
  const highCount = activeAlerts.filter((a) => a.severity === "high").length;
  const medCount = activeAlerts.filter((a) => a.severity === "medium").length;
  const lowCount = activeAlerts.filter((a) => a.severity === "low").length;

  const pendingEvents = React.useMemo(
    () => events.filter((e) => e.status === "pending_approval"),
    [events]
  );
  const pendingBanks = React.useMemo(() => {
    const set = new Set(pendingEvents.map((e) => e.bankId ?? "global"));
    return Array.from(set)
      .slice(0, 3)
      .map((b) => common(`banks.${b}`))
      .join(" · ");
  }, [pendingEvents, common]);

  const topWilayas = React.useMemo(
    () =>
      [...geo.wilayas]
        .sort((a, b) => b.deltaPct - a.deltaPct)
        .slice(0, 3),
    [geo.wilayas]
  );

  // Dark high-contrast 48h Observed vs Forecast EChart
  const mainChartOption = React.useMemo<EChartsCoreOption>(() => {
    const series = forecast24h.series;
    const threshold = series[0]?.threshold ?? 0;
    const labels = series.map((p) =>
      format.dateTime(new Date(p.timestamp), {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: PAYMENT_TIME_ZONE,
      })
    );
    const nowIndex = series.findIndex((p) => p.timestamp >= forecast24h.nowIso);

    return {
      backgroundColor: "transparent",
      animationDuration: 350,
      grid: { top: 20, right: 20, bottom: 28, left: 54 },
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: "#0F172A",
        borderColor: "rgba(255,255,255,0.14)",
        borderWidth: 1,
        textStyle: { color: "#F8FAFC", fontSize: 12 },
      },
      xAxis: {
        type: "category",
        data: labels,
        boundaryGap: false,
        axisLine: { lineStyle: { color: "rgba(255,255,255,0.12)" } },
        axisTick: { show: false },
        axisLabel: { color: "#94A3B8", fontSize: 11, hideOverlap: true },
      },
      yAxis: {
        type: "value",
        splitLine: {
          lineStyle: { color: "rgba(255,255,255,0.07)", type: "dashed" },
        },
        axisLabel: {
          color: "#94A3B8",
          fontSize: 11,
          formatter: (val: number) =>
            format.number(val, { notation: "compact", maximumFractionDigits: 1 }),
        },
      },
      series: [
        {
          name: common("chart.uncertainty"),
          type: "line",
          stack: "tv-band",
          silent: true,
          symbol: "none",
          lineStyle: { opacity: 0 },
          data: series.map((p) => p.lowerBound),
        },
        {
          name: "_tv-band-upper",
          type: "line",
          stack: "tv-band",
          silent: true,
          symbol: "none",
          lineStyle: { opacity: 0 },
          areaStyle: { color: "rgba(56, 189, 248, 0.14)" },
          data: series.map((p) => Math.max(0, p.upperBound - p.lowerBound)),
        },
        {
          name: common("chart.actual"),
          type: "line",
          smooth: 0.2,
          showSymbol: false,
          lineStyle: { color: "#F8FAFC", width: 2.25 },
          itemStyle: { color: "#F8FAFC" },
          data: series.map((p) => p.actual ?? null),
        },
        {
          name: common("chart.forecast"),
          type: "line",
          smooth: 0.25,
          showSymbol: false,
          lineStyle: { color: "#38BDF8", width: 2.5, type: "dashed" },
          itemStyle: { color: "#38BDF8" },
          markLine: {
            silent: true,
            symbol: "none",
            data: [
              ...(threshold > 0
                ? [
                    {
                      yAxis: threshold,
                      lineStyle: {
                        color: "rgba(225, 37, 27, 0.85)",
                        type: "dotted",
                        width: 1.75,
                      },
                      label: {
                        formatter: format.number(threshold, {
                          notation: "compact",
                          maximumFractionDigits: 1,
                        }),
                        color: "#FCA5A5",
                        fontSize: 10,
                        position: "insideEndTop",
                      },
                    },
                  ]
                : []),
              ...(nowIndex >= 0
                ? [
                    {
                      xAxis: nowIndex,
                      lineStyle: {
                        color: "rgba(148, 163, 184, 0.55)",
                        type: "dashed",
                        width: 1.25,
                      },
                      label: {
                        formatter: common("chart.now"),
                        color: "#CBD5E1",
                        fontSize: 10,
                      },
                    },
                  ]
                : []),
            ],
          },
          data: series.map((p) => ({
            value: p.forecast,
            ...(p.isPeak
              ? {
                  symbol: "circle",
                  symbolSize: 8,
                  showSymbol: true,
                  itemStyle: {
                    color: "#E1251B",
                    borderColor: "#FFFFFF",
                    borderWidth: 1.5,
                  },
                }
              : {}),
          })),
        },
      ],
    };
  }, [forecast24h.series, forecast24h.nowIso, format, common]);

  const channelMix = forecast24h.channelMix;
  const compactNum = (val: number) =>
    format.number(val, { notation: "compact", maximumFractionDigits: 1 });

  const formattedClock = wallClock
    ? format.dateTime(wallClock, {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
        timeZone: PAYMENT_TIME_ZONE,
      })
    : "--:--:--";

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden bg-[#070D19] text-slate-100 select-none">
      {/* Slim 48px Command Header */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 bg-[#0A1224] px-5">
        <div className="flex items-center gap-3">
          <div className="relative size-6 overflow-hidden rounded ring-1 ring-white/20">
            <Image
              src="/brand/satim-mark-red.jpg"
              alt="SATIM"
              fill
              sizes="24px"
              className="object-cover"
              priority
            />
          </div>
          <span className="text-sm font-bold tracking-wider text-white uppercase">
            {t("title")}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-emerald-400">
            <span className="peak-pulse size-1.5 rounded-full bg-emerald-400" />
            {t("live")}
          </span>
        </div>

        <div className="flex items-center gap-4">
          <span className="hidden rounded-md border border-white/10 bg-white/5 px-2.5 py-0.5 font-mono text-xs text-slate-300 tabular-nums sm:inline-flex">
            {t("banksConnected", { count: 5 })}
          </span>
          <span className="font-mono text-sm font-semibold tracking-wide text-white tabular-nums">
            {formattedClock}{" "}
            <span className="text-xs font-normal text-slate-400">GMT+1</span>
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="hidden text-[11px] font-medium text-slate-400 tabular-nums md:inline">
            {t("refreshRate")}
          </span>
          <button
            type="button"
            onClick={() => router.push("/")}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-sky-400"
          >
            <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
            <span>{t("exit")}</span>
            <kbd className="ml-1 hidden rounded bg-white/10 px-1 py-0.5 font-mono text-[10px] text-slate-300 sm:inline">
              ESC
            </kbd>
          </button>
        </div>
      </header>

      {/* Row 1: 4 Giant Telemetry KPIs */}
      <section className="grid shrink-0 grid-cols-2 gap-3.5 px-5 pt-3.5 lg:grid-cols-4">
        {/* KPI 1: Expected peak */}
        <div className="rounded-xl border border-white/10 bg-[#0E1729] px-4 py-3">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>{t("kpi.nextPeak")}</span>
            {featured ? (
              <ChannelIcon
                channel={featured.channel}
                className="size-4 text-[#E1251B]"
              />
            ) : (
              <CheckCircleIcon className="size-4 text-emerald-400" />
            )}
          </div>
          <p
            className={cn(
              "mt-1 truncate text-2xl font-bold tracking-tight xl:text-3xl",
              featured ? "text-[#FF4D4F]" : "text-emerald-400"
            )}
          >
            {featured ? common(`channels.${featured.channel}`) : t("kpi.clear")}
          </p>
          <p className="mt-0.5 font-mono text-xs text-slate-400 tabular-nums">
            {featured
              ? format.dateTime(new Date(featured.peakAt), {
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                  hour12: false,
                  timeZone: PAYMENT_TIME_ZONE,
                })
              : t("kpi.withinThreshold")}
          </p>
        </div>

        {/* KPI 2: Forecast next 24h */}
        <div className="rounded-xl border border-white/10 bg-[#0E1729] px-4 py-3">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>{t("kpi.forecast24h")}</span>
            <ArrowTrendingUpIcon className="size-4 text-sky-400" />
          </div>
          <p className="mt-1 font-mono text-2xl font-bold tracking-tight text-white tabular-nums xl:text-3xl">
            {compactNum(forecast24h.summary.totalForecast)}
          </p>
          <p
            className={cn(
              "mt-0.5 font-mono text-xs font-semibold tabular-nums",
              forecast24h.summary.deltaPct >= 20
                ? "text-[#FF4D4F]"
                : forecast24h.summary.deltaPct > 0
                  ? "text-sky-400"
                  : "text-emerald-400"
            )}
          >
            {format.number(forecast24h.summary.deltaPct / 100, {
              style: "percent",
              signDisplay: "exceptZero",
            })}{" "}
            <span className="font-sans font-normal text-slate-400">
              {t("kpi.vsUsual")}
            </span>
          </p>
        </div>

        {/* KPI 3: Active peaks */}
        <div className="rounded-xl border border-white/10 bg-[#0E1729] px-4 py-3">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>{t("kpi.activePeaks")}</span>
            <BellAlertIcon
              className={cn(
                "size-4",
                activeAlerts.length > 0 ? "text-[#E1251B]" : "text-emerald-400"
              )}
            />
          </div>
          <p
            className={cn(
              "mt-1 font-mono text-2xl font-bold tracking-tight tabular-nums xl:text-3xl",
              activeAlerts.length > 0 ? "text-white" : "text-emerald-400"
            )}
          >
            {activeAlerts.length}
          </p>
          <div className="mt-0.5 flex items-center gap-3 font-mono text-xs text-slate-300 tabular-nums">
            <span className="inline-flex items-center gap-1">
              <span className="size-2 rounded-full bg-[#E1251B]" />
              {highCount}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-2 rounded-full bg-amber-400" />
              {medCount}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-2 rounded-full bg-sky-400" />
              {lowCount}
            </span>
          </div>
        </div>

        {/* KPI 4: Pending queue */}
        <div className="rounded-xl border border-white/10 bg-[#0E1729] px-4 py-3">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>{t("kpi.pendingQueue")}</span>
            <ClockIcon
              className={cn(
                "size-4",
                pendingEvents.length > 0 ? "text-amber-400" : "text-slate-500"
              )}
            />
          </div>
          <p
            className={cn(
              "mt-1 font-mono text-2xl font-bold tracking-tight tabular-nums xl:text-3xl",
              pendingEvents.length > 0 ? "text-amber-400" : "text-white"
            )}
          >
            {pendingEvents.length}
          </p>
          <p className="mt-0.5 truncate text-xs text-slate-400">
            {pendingEvents.length > 0 ? pendingBanks : t("kpi.queueClear")}
          </p>
        </div>
      </section>

      {/* Row 2: Main 48h Telemetry Chart + Channel Mix */}
      <section className="grid min-h-0 flex-1 grid-cols-1 gap-3.5 px-5 pt-3.5 lg:grid-cols-12">
        {/* 48h Observed vs Forecast */}
        <div className="flex min-h-0 flex-col rounded-xl border border-white/10 bg-[#0E1729] p-4 lg:col-span-8">
          <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
            <h2 className="text-xs font-semibold tracking-wider text-slate-200 uppercase">
              {t("volumeTitle")}
            </h2>
            <div className="flex items-center gap-4 text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-3.5 bg-white" />
                {common("chart.actual")}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0 w-3.5 border-t-2 border-dashed border-sky-400" />
                {common("chart.forecast")}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-[#E1251B]" />
                {common("chart.peakZone")}
              </span>
            </div>
          </div>
          <div className="min-h-0 flex-1">
            <EChart option={mainChartOption} height="100%" />
          </div>
        </div>

        {/* 24h Channel Mix Bars */}
        <div className="flex min-h-0 flex-col rounded-xl border border-white/10 bg-[#0E1729] p-4 lg:col-span-4">
          <div className="mb-3 flex shrink-0 items-baseline justify-between">
            <h2 className="text-xs font-semibold tracking-wider text-slate-200 uppercase">
              {t("channelMixTitle")}
            </h2>
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              {compactNum(forecast24h.summary.totalForecast)}
            </span>
          </div>
          <ul className="flex flex-1 flex-col justify-between gap-2.5">
            {channelMix.map((item) => {
              const barColor = TV_CHANNEL_COLORS[item.channel];
              return (
                <li key={item.channel} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-2 font-medium text-slate-200">
                      <span
                        className="size-2 rounded-full"
                        style={{ backgroundColor: barColor }}
                      />
                      <ChannelIcon
                        channel={item.channel}
                        className="size-3.5 text-slate-400"
                      />
                      <span>{common(`channels.${item.channel}`)}</span>
                      {item.hasPeak && (
                        <span className="rounded bg-[#E1251B]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#FCA5A5]">
                          {t("peakTag")}
                        </span>
                      )}
                    </span>
                    <span className="font-mono text-slate-300 tabular-nums">
                      {compactNum(item.volume)}{" "}
                      <span className="text-slate-500">· {item.sharePct}%</span>
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-white/5">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{
                        width: `${Math.max(4, item.sharePct)}%`,
                        backgroundColor: barColor,
                      }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      {/* Row 3: Live Peak Alerts Ticker + Dark North Algeria Mini-Map */}
      <section className="grid h-[215px] shrink-0 grid-cols-1 gap-3.5 px-5 py-3.5 lg:grid-cols-12 xl:h-[235px]">
        {/* Active Peaks Ticker */}
        <div className="flex min-h-0 flex-col rounded-xl border border-white/10 bg-[#0E1729] p-4 lg:col-span-7">
          <div className="mb-2.5 flex shrink-0 items-center justify-between">
            <h2 className="text-xs font-semibold tracking-wider text-slate-200 uppercase">
              {t("activePeaksTitle")}
            </h2>
            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
              {activeAlerts.length}
            </span>
          </div>
          {activeAlerts.length === 0 ? (
            <div className="flex flex-1 items-center justify-center gap-2 text-sm text-emerald-400">
              <CheckCircleIcon className="size-5" />
              <span>{t("kpi.withinThreshold")}</span>
            </div>
          ) : (
            <ul className="flex flex-1 flex-col justify-center divide-y divide-white/10 overflow-hidden">
              {activeAlerts.slice(0, 4).map((alert) => {
                const ratio = Math.round(
                  (alert.forecastVolume / Math.max(1, alert.thresholdValue)) *
                    100
                );
                return (
                  <li
                    key={alert.id}
                    className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          alert.severity === "high"
                            ? "bg-[#E1251B]"
                            : alert.severity === "medium"
                              ? "bg-amber-400"
                              : "bg-sky-400"
                        )}
                      />
                      <ChannelIcon
                        channel={alert.channel}
                        className="size-4 shrink-0 text-slate-400"
                      />
                      <span className="text-sm font-semibold text-white">
                        {common(`channels.${alert.channel}`)}
                      </span>
                      <span className="truncate text-xs text-slate-400">
                        {common(`banks.${alert.bankId ?? "global"}`)}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-4 font-mono text-xs tabular-nums">
                      <span className="font-semibold text-white">
                        {compactNum(alert.forecastVolume)}
                        <span className="font-normal text-slate-400">
                          {" "}
                          / {compactNum(alert.thresholdValue)}
                        </span>
                      </span>
                      <span
                        className={cn(
                          "rounded px-1.5 py-0.5 text-[11px] font-semibold",
                          alert.severity === "high"
                            ? "bg-[#E1251B]/20 text-[#FCA5A5]"
                            : alert.severity === "medium"
                              ? "bg-amber-500/20 text-amber-300"
                              : "bg-sky-500/20 text-sky-300"
                        )}
                      >
                        {ratio}%
                      </span>
                      <span className="w-12 text-right text-slate-400">
                        {format.dateTime(new Date(alert.peakAt), {
                          hour: "2-digit",
                          minute: "2-digit",
                          hour12: false,
                          timeZone: PAYMENT_TIME_ZONE,
                        })}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Regional Load (North Algeria Mini-Map + Top 3 Wilayas) */}
        <div className="flex min-h-0 flex-col rounded-xl border border-white/10 bg-[#0E1729] p-4 lg:col-span-5">
          <div className="mb-2.5 flex shrink-0 items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-slate-200 uppercase">
              <MapPinIcon className="size-3.5 text-[#E1251B]" />
              {t("regionalLoadTitle")}
            </h2>
            <span className="text-[11px] text-slate-400">{t("northFocus")}</span>
          </div>
          <div className="grid min-h-0 flex-1 grid-cols-12 gap-3">
            <div className="col-span-7 min-h-0">
              <TvAlgeriaMiniMap wilayas={geo.wilayas} />
            </div>
            <ul className="col-span-5 flex flex-col justify-center gap-2">
              {topWilayas.map((w, idx) => (
                <li
                  key={w.code}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-white">
                      {idx + 1}. {getWilayaName(w, locale)}
                    </p>
                    <p className="font-mono text-[10px] text-slate-400 tabular-nums">
                      {compactNum(w.volume)}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums",
                      w.isPeak
                        ? "bg-[#E1251B]/20 text-[#FCA5A5]"
                        : "bg-sky-500/15 text-sky-300"
                    )}
                  >
                    +{Math.round(w.deltaPct)}%
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
}
