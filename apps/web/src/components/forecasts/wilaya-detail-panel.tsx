"use client";

import * as React from "react";
import type { EChartsCoreOption } from "echarts/core";
import {
  ArrowRightIcon,
  ArrowsRightLeftIcon,
  CheckCircleIcon,
  MapPinIcon,
  ShieldCheckIcon,
  XMarkIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import {
  getWilayaName,
  resolveEventTitle,
  type ChannelId,
  type GeoHorizonOption,
  type GeoMode,
  type WilayaGeoForecast,
} from "@/lib/data";
import { EChart } from "@/components/console/echart";
import { useChartTheme } from "@/lib/use-chart-theme";
import { CategoryIcon, ChannelIcon } from "@/components/console/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const CHANNEL_BAR_COLORS: Record<ChannelId, string> = {
  cards: "#2563EB",
  internet: "#8B5CF6",
  mobile: "#10B981",
  pos: "#F59E0B",
  atm: "#EC4899",
};

interface WilayaDetailPanelProps {
  wilaya: WilayaGeoForecast;
  mode: GeoMode;
  horizon: GeoHorizonOption;
  periodLabel?: string;
  selectedChannels: ChannelId[];
  onClose: () => void;
  onSelectChannel: (channel: ChannelId) => void;
  onOpenEvent?: (eventId: string) => void;
  isCompared?: boolean;
  onToggleCompare?: (code: string) => void;
  className?: string;
}

export function WilayaDetailPanel({
  wilaya,
  mode,
  horizon,
  periodLabel,
  selectedChannels,
  onClose,
  onSelectChannel,
  onOpenEvent,
  isCompared = false,
  onToggleCompare,
  className,
}: WilayaDetailPanelProps) {
  const locale = useLocale();
  const format = useFormatter();
  const chartTheme = useChartTheme();
  const t = useTranslations("pages.forecasts.geo");
  const tCommon = useTranslations("common");
  const tEvents = useTranslations("eventsData");

  const localizedName = getWilayaName(wilaya, locale);

  const deltaLabel = format.number(wilaya.deltaPct / 100, {
    style: "percent",
    signDisplay: "always",
    maximumFractionDigits: 0,
  });

  const compactVol = format.number(wilaya.volume, {
    notation: "compact",
    maximumFractionDigits: 1,
  });

  const exactVol = format.number(wilaya.volume);

  const sparkOption = React.useMemo<EChartsCoreOption>(() => {
    const pts = wilaya.sparkline;
    const isDailyCustom = mode === "historical" && horizon === "custom";
    const labels = pts.map((p) =>
      format.dateTime(new Date(p.timestamp), {
        day: isDailyCustom || horizon === "7d" ? "2-digit" : undefined,
        month: isDailyCustom || horizon === "7d" ? "short" : undefined,
        hour: isDailyCustom ? undefined : "2-digit",
        minute: isDailyCustom ? undefined : "2-digit",
        hour12: false,
        timeZone: "Africa/Algiers",
      })
    );
    const nowIdx = pts.findIndex((p) => p.actual === undefined);
    const allObserved = nowIdx === -1;
    const splitIdx = nowIdx > 0 ? nowIdx - 1 : Math.floor(pts.length / 2);

    // Bridge forecast seamlessly from the last observed point (or compare past forecast over full custom history)
    const observedData = pts.map((p) => p.actual ?? null);
    const forecastData = pts.map((p, idx) =>
      allObserved || idx >= splitIdx ? p.forecast : null
    );
    const lowerBand = pts.map((p, idx) =>
      !allObserved && idx >= splitIdx ? p.lowerBound : null
    );
    const bandHeight = pts.map((p, idx) =>
      !allObserved && idx >= splitIdx
        ? Math.max(0, p.upperBound - p.lowerBound)
        : null
    );
    const threshold = pts[0]?.threshold ?? 0;

    return {
      animationDuration: 260,
      grid: { top: 12, right: 8, bottom: 20, left: 6, containLabel: true },
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: chartTheme.tooltipBg,
        borderColor: chartTheme.tooltipBorder,
        borderWidth: 1,
        padding: [6, 10],
        textStyle: {
          color: chartTheme.ink,
          fontSize: 11,
          fontFamily: "var(--font-plus-jakarta), sans-serif",
        },
        extraCssText:
          `box-shadow:${chartTheme.tooltipShadow};border-radius:8px;`,
        formatter: (params: unknown) => {
          const items = Array.isArray(params) ? params : [];
          const first = items[0] as { dataIndex?: number } | undefined;
          const idx = first?.dataIndex ?? 0;
          const pt = pts[idx];
          if (!pt) return "";
          const timeStr = labels[idx] ?? "";
          const val = pt.actual ?? pt.forecast;
          const kind =
            pt.actual !== undefined
              ? t("panel.sparkObserved")
              : t("panel.sparkForecast");
          return `<div style="font-size:11px;">
            <div style="color:${chartTheme.muted};margin-bottom:2px;">${timeStr}</div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
              <span>${kind}</span>
              <strong style="font-variant-numeric:tabular-nums;">${format.number(val)}</strong>
            </div>
          </div>`;
        },
      },
      xAxis: {
        type: "category",
        data: labels,
        boundaryGap: false,
        axisLine: { lineStyle: { color: chartTheme.border } },
        axisTick: { show: false },
        axisLabel: {
          color: chartTheme.muted,
          fontSize: 10,
          interval: Math.max(1, Math.floor(labels.length / 3) - 1),
          hideOverlap: true,
        },
      },
      yAxis: {
        type: "value",
        splitNumber: 3,
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { lineStyle: { color: chartTheme.splitLine, type: "dashed" } },
        axisLabel: {
          color: chartTheme.muted,
          fontSize: 10,
          formatter: (val: number) =>
            format.number(val, {
              notation: "compact",
              maximumFractionDigits: 1,
            }),
        },
      },
      series: [
        {
          name: "lower",
          type: "line",
          stack: "unc",
          data: lowerBand,
          symbol: "none",
          lineStyle: { opacity: 0 },
          silent: true,
        },
        {
          name: "range",
          type: "line",
          stack: "unc",
          data: bandHeight,
          symbol: "none",
          lineStyle: { opacity: 0 },
          areaStyle: {
            color: chartTheme.isDark
              ? "rgba(96, 165, 250, 0.16)"
              : "rgba(37, 99, 235, 0.12)",
          },
          silent: true,
        },
        {
          name: "observed",
          type: "line",
          data: observedData,
          smooth: 0.25,
          symbol: "none",
          lineStyle: { color: chartTheme.ink, width: 2 },
          markLine: {
            silent: true,
            symbol: "none",
            data: [
              ...(threshold > 0
                ? [
                    {
                      yAxis: threshold,
                      lineStyle: {
                        color: chartTheme.satimRed,
                        type: "dotted" as const,
                        width: 1.2,
                      },
                      label: { show: false },
                    },
                  ]
                : []),
              ...(!allObserved && splitIdx >= 0
                ? [
                    {
                      xAxis: splitIdx,
                      lineStyle: {
                        color: chartTheme.muted,
                        type: "dashed" as const,
                        width: 1,
                      },
                      label: { show: false },
                    },
                  ]
                : []),
            ],
          },
        },
        {
          name: "forecast",
          type: "line",
          data: forecastData,
          smooth: 0.25,
          symbol: "none",
          lineStyle: {
            color: wilaya.isPeak ? chartTheme.satimRed : chartTheme.forecastBlue,
            width: 2,
            type: "dashed",
          },
        },
      ],
    };
  }, [wilaya, mode, horizon, format, t, chartTheme]);

  return (
    <aside
      aria-label={localizedName}
      className={cn(
        "flex h-full flex-col overflow-hidden rounded-xl border border-border bg-card",
        className
      )}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b border-border/80 bg-surface-subtle/60 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-5 items-center rounded-md border border-border bg-card px-1.5 font-mono text-[11px] font-semibold text-muted-foreground tabular-nums">
              {wilaya.code}
            </span>
            <h3 className="truncate text-base font-bold tracking-tight text-foreground">
              {localizedName}
            </h3>
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <MapPinIcon className="size-3 shrink-0" aria-hidden="true" />
            <span>{t(`regions.${wilaya.region}`)}</span>
            <span aria-hidden="true">·</span>
            <span dir="rtl" className="truncate">
              {wilaya.nameAr}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {onToggleCompare && (
            <Button
              type="button"
              variant={isCompared ? "secondary" : "outline"}
              size="sm"
              onClick={() => onToggleCompare(wilaya.code)}
              className={cn(
                "h-7 gap-1 px-2 text-[11px] font-medium shadow-none",
                isCompared &&
                  "border-accent-blue/40 bg-accent-blue-tint text-accent-blue hover:bg-accent-blue-tint"
              )}
            >
              <ArrowsRightLeftIcon aria-hidden="true" className="size-3" />
              {isCompared ? t("compare.comparing") : t("compare.button")}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label={tCommon("actions.close")}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <XMarkIcon className="size-4" />
          </Button>
        </div>
      </div>

      {/* Scrollable inspector body */}
      <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-4">
        {/* Hero KPI + Expected Peak Badge */}
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              {mode === "forecast"
                ? t("panel.forecastVolume")
                : t("panel.observedVolume")}
            </span>
            <span className="rounded-md bg-surface-subtle px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-muted-foreground tabular-nums">
              {periodLabel ?? tCommon(`horizon.${horizon}`)}
            </span>
          </div>

          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span
              title={exactVol}
              className="text-3xl font-bold tracking-tight text-foreground tabular-nums"
            >
              {compactVol}
            </span>
            <span
              className={cn(
                "text-xs font-semibold tabular-nums",
                wilaya.isPeak
                  ? "text-brand-primary"
                  : wilaya.deltaPct > 0
                    ? "text-status-ok"
                    : "text-muted-foreground"
              )}
            >
              {t("panel.deltaVsBaseline", { delta: deltaLabel })}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {wilaya.isPeak ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-primary/25 bg-brand-tint px-2.5 py-0.5 text-[11px] font-semibold text-brand-primary">
                <span
                  aria-hidden="true"
                  className="peak-pulse size-1.5 rounded-full bg-brand-primary"
                />
                {tCommon("status.expectedPeak")}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-subtle px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                <CheckCircleIcon
                  aria-hidden="true"
                  className="size-3.5 text-status-ok"
                />
                {t("panel.withinThreshold")}
              </span>
            )}
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {t("panel.thresholdLabel", {
                threshold: format.number(wilaya.thresholdVolume, {
                  notation: "compact",
                  maximumFractionDigits: 1,
                }),
              })}
            </span>
          </div>
        </div>

        {/* Mini Historical vs Forecast Sparkline */}
        <section className="flex flex-col gap-1.5 border-t border-border/70 pt-4">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-foreground">
              {t("panel.sparklineTitle")}
            </h4>
            <div className="flex items-center gap-2.5 text-[10.5px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <span
                  aria-hidden="true"
                  className="h-0.5 w-2.5 rounded-full bg-foreground"
                />
                {t("panel.sparkObserved")}
              </span>
              <span className="inline-flex items-center gap-1">
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-0.5 w-2.5 border-t-2 border-dashed",
                    wilaya.isPeak ? "border-brand-primary" : "border-accent-blue"
                  )}
                />
                {t("panel.sparkForecast")}
              </span>
            </div>
          </div>
          <EChart option={sparkOption} height={116} />
        </section>

        {/* Channel Breakdown */}
        <section className="flex flex-col gap-2.5 border-t border-border/70 pt-4">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-foreground">
              {t("panel.channelBreakdown")}
            </h4>
            <span className="text-[10.5px] text-muted-foreground">
              {t("panel.clickToFilter")}
            </span>
          </div>

          <ul className="flex flex-col gap-1.5">
            {wilaya.channelBreakdown.map((ch) => {
              const isSelectedCh =
                selectedChannels.length === 1 &&
                selectedChannels[0] === ch.channel;
              const barColor = ch.hasPeak
                ? "#E1251B"
                : CHANNEL_BAR_COLORS[ch.channel];
              return (
                <li key={ch.channel}>
                  <button
                    type="button"
                    onClick={() => onSelectChannel(ch.channel)}
                    className={cn(
                      "flex w-full flex-col gap-1 rounded-lg border px-2.5 py-1.5 text-left transition-colors",
                      isSelectedCh
                        ? "border-accent-blue/50 bg-accent-blue-tint/40"
                        : "border-transparent hover:border-border/80 hover:bg-surface-subtle/70"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="flex items-center gap-1.5 font-medium text-foreground">
                        <ChannelIcon
                          channel={ch.channel}
                          colored={!ch.hasPeak}
                          className={cn(
                            "size-3.5 shrink-0",
                            ch.hasPeak && "text-brand-primary"
                          )}
                        />
                        <span>{tCommon(`channels.${ch.channel}`)}</span>
                        {ch.hasPeak && (
                          <span className="rounded-sm bg-brand-tint px-1 py-0.2 text-[10px] font-semibold text-brand-primary">
                            {t("panel.peakTag")}
                          </span>
                        )}
                      </span>
                      <span className="flex items-center gap-2 tabular-nums">
                        <span className="text-[11px] text-muted-foreground">
                          {format.number(ch.volume, {
                            notation: "compact",
                            maximumFractionDigits: 1,
                          })}
                        </span>
                        <span className="w-8 text-right font-semibold text-foreground">
                          {ch.sharePct}%
                        </span>
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle">
                      <div
                        className="h-full rounded-full transition-all duration-200"
                        style={{
                          width: `${Math.max(4, ch.sharePct)}%`,
                          backgroundColor: barColor,
                        }}
                      />
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        {/* Active / Upcoming Events affecting this Wilaya */}
        <section className="flex flex-col gap-2 border-t border-border/70 pt-4">
          <h4 className="text-xs font-semibold text-foreground">
            {t("panel.affectingEvents")}
          </h4>

          {wilaya.events.length > 0 ? (
            <ul className="flex flex-col gap-1.5">
              {wilaya.events.slice(0, 3).map((evt) => {
                const title = resolveEventTitle(evt, (k) => tEvents(k));
                const dateRange = format.dateTime(new Date(evt.startAt), {
                  day: "2-digit",
                  month: "short",
                  timeZone: "Africa/Algiers",
                });
                return (
                  <li key={evt.id}>
                    <button
                      type="button"
                      onClick={() => onOpenEvent?.(evt.id)}
                      className="group flex w-full items-center justify-between gap-2 rounded-lg border border-border/80 bg-card px-2.5 py-2 text-left transition-colors hover:bg-surface-subtle/80"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <CategoryIcon
                          category={evt.category}
                          colored
                          className="size-4 shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-foreground">
                            {title}
                          </p>
                          <p className="text-[11px] text-muted-foreground tabular-nums">
                            {dateRange} · +{evt.estimatedLiftPct}%{" "}
                            {t("panel.estSuffix")}
                          </p>
                        </div>
                      </div>
                      <ArrowRightIcon
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t("panel.noEvents")}
            </p>
          )}
        </section>

        {/* Suggested Verification Action (Channel + Event -> Action, NO left accent border) */}
        <section className="rounded-lg border border-border bg-surface-subtle/75 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
              <ShieldCheckIcon
                aria-hidden="true"
                className={cn(
                  "size-3.5 shrink-0",
                  wilaya.isPeak ? "text-brand-primary" : "text-status-ok"
                )}
              />
              {t("panel.suggestedAction")}
            </span>
            <span className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-card px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              <ChannelIcon
                channel={wilaya.dominantChannel}
                colored
                className="size-3"
              />
              {tCommon(`channels.${wilaya.dominantChannel}`)}
            </span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-foreground">
            {t(`actions.${wilaya.suggestedActionKey}`)}
          </p>
        </section>
      </div>
    </aside>
  );
}
