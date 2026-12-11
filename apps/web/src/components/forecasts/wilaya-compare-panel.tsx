"use client";

import * as React from "react";
import type { EChartsCoreOption } from "echarts/core";
import {
  ArrowsRightLeftIcon,
  PlusIcon,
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
import { ChannelIcon } from "@/components/console/icons";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

const COMPARE_PALETTE = ["#2563EB", "#E1251B", "#10B981", "#F59E0B"] as const;
const CHANNELS_ORDER: ChannelId[] = ["internet", "mobile", "atm", "pos", "cards"];

interface WilayaComparePanelProps {
  allWilayas: WilayaGeoForecast[];
  comparedWilayas: WilayaGeoForecast[];
  mode: GeoMode;
  horizon: GeoHorizonOption;
  periodLabel: string;
  onAddWilaya: (code: string) => void;
  onRemoveWilaya: (code: string) => void;
  onClear: () => void;
}

export function WilayaComparePanel({
  allWilayas,
  comparedWilayas,
  mode,
  horizon,
  periodLabel,
  onAddWilaya,
  onRemoveWilaya,
  onClear,
}: WilayaComparePanelProps) {
  const locale = useLocale();
  const format = useFormatter();
  const chartTheme = useChartTheme();
  const t = useTranslations("pages.forecasts.geo.compare");
  const tCommon = useTranslations("common");
  const tEvents = useTranslations("eventsData");

  const [pickerValue, setPickerValue] = React.useState<string>("");

  const availableToAdd = React.useMemo(() => {
    const selectedSet = new Set(comparedWilayas.map((w) => w.code));
    return [...allWilayas]
      .filter((w) => !selectedSet.has(w.code))
      .sort((a, b) => b.volume - a.volume);
  }, [allWilayas, comparedWilayas]);

  const compactNum = React.useCallback(
    (val: number) =>
      format.number(val, { notation: "compact", maximumFractionDigits: 1 }),
    [format]
  );

  // Overlaid trend sparkline comparison EChart
  const trendOption = React.useMemo<EChartsCoreOption>(() => {
    if (comparedWilayas.length < 2) return {};
    const basePts = comparedWilayas[0]?.sparkline ?? [];
    const isDailyCustom = mode === "historical" && horizon === "custom";
    const labels = basePts.map((p) =>
      format.dateTime(new Date(p.timestamp), {
        day: isDailyCustom || horizon === "7d" ? "2-digit" : undefined,
        month: isDailyCustom || horizon === "7d" ? "short" : undefined,
        hour: isDailyCustom ? undefined : "2-digit",
        minute: isDailyCustom ? undefined : "2-digit",
        hour12: false,
        timeZone: "Africa/Algiers",
      })
    );

    return {
      animationDuration: 280,
      grid: { top: 20, right: 16, bottom: 28, left: 50 },
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: chartTheme.tooltipBg,
        borderColor: chartTheme.tooltipBorder,
        borderWidth: 1,
        textStyle: { color: chartTheme.ink, fontSize: 11.5 },
      },
      xAxis: {
        type: "category",
        data: labels,
        boundaryGap: false,
        axisLine: { lineStyle: { color: chartTheme.border } },
        axisTick: { show: false },
        axisLabel: { color: chartTheme.muted, fontSize: 10.5, hideOverlap: true },
      },
      yAxis: {
        type: "value",
        splitLine: { lineStyle: { color: chartTheme.splitLine, type: "dashed" } },
        axisLabel: {
          color: chartTheme.muted,
          fontSize: 10.5,
          formatter: (val: number) => compactNum(val),
        },
      },
      series: comparedWilayas.map((w, idx) => {
        const color = COMPARE_PALETTE[idx % COMPARE_PALETTE.length];
        return {
          name: `${getWilayaName(w, locale)} (${w.code})`,
          type: "line",
          smooth: 0.25,
          showSymbol: false,
          lineStyle: { color, width: 2.25 },
          itemStyle: { color },
          data: w.sparkline.map((pt) => pt.actual ?? pt.forecast),
        };
      }),
    };
  }, [comparedWilayas, mode, horizon, format, locale, compactNum, chartTheme]);

  // Grouped channel mix comparison bar EChart
  const channelCompareOption = React.useMemo<EChartsCoreOption>(() => {
    if (comparedWilayas.length < 2) return {};
    const channelLabels = CHANNELS_ORDER.map((c) => tCommon(`channels.${c}`));

    return {
      animationDuration: 280,
      grid: { top: 20, right: 14, bottom: 28, left: 42 },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        confine: true,
        backgroundColor: chartTheme.tooltipBg,
        borderColor: chartTheme.tooltipBorder,
        borderWidth: 1,
        textStyle: { color: chartTheme.ink, fontSize: 11.5 },
        valueFormatter: (val: unknown) => `${Number(val ?? 0)}%`,
      },
      xAxis: {
        type: "category",
        data: channelLabels,
        axisLine: { lineStyle: { color: chartTheme.border } },
        axisTick: { show: false },
        axisLabel: { color: chartTheme.slate, fontSize: 11 },
      },
      yAxis: {
        type: "value",
        max: 100,
        splitNumber: 4,
        splitLine: { lineStyle: { color: chartTheme.splitLine, type: "dashed" } },
        axisLabel: {
          color: chartTheme.muted,
          fontSize: 10.5,
          formatter: "{value}%",
        },
      },
      series: comparedWilayas.map((w, idx) => {
        const color = COMPARE_PALETTE[idx % COMPARE_PALETTE.length];
        const shareByCh = new Map(
          w.channelBreakdown.map((ch) => [ch.channel, Math.round(ch.sharePct)])
        );
        return {
          name: getWilayaName(w, locale),
          type: "bar",
          barMaxWidth: 18,
          itemStyle: { color, borderRadius: [3, 3, 0, 0] },
          data: CHANNELS_ORDER.map((ch) => shareByCh.get(ch) ?? 0),
        };
      }),
    };
  }, [comparedWilayas, locale, tCommon, chartTheme]);

  return (
    <section
      aria-label={t("title")}
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      {/* Header bar with pinned wilaya chips + quick add dropdown + clear */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border/80 bg-surface-subtle/50 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <ArrowsRightLeftIcon
              aria-hidden="true"
              className="size-3.5 text-accent-blue"
            />
            {t("title")}
          </span>
          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
            · {periodLabel} · {comparedWilayas.length}/4
          </span>

          <div className="flex flex-wrap items-center gap-1.5">
            {comparedWilayas.map((w, idx) => {
              const color = COMPARE_PALETTE[idx % COMPARE_PALETTE.length];
              return (
                <span
                  key={w.code}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card py-0.5 pr-1.5 pl-2 text-xs font-medium text-foreground"
                >
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full"
                    style={{ backgroundColor: color }}
                  />
                  <span>{getWilayaName(w, locale)}</span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {w.code}
                  </span>
                  <button
                    type="button"
                    aria-label={t("remove", { name: getWilayaName(w, locale) })}
                    onClick={() => onRemoveWilaya(w.code)}
                    className="rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground"
                  >
                    <XMarkIcon className="size-3" />
                  </button>
                </span>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {comparedWilayas.length < 4 && (
            <Select
              value={pickerValue}
              onValueChange={(code) => {
                if (code) {
                  onAddWilaya(code);
                  setPickerValue("");
                }
              }}
            >
              <SelectTrigger className="h-8 w-44 rounded-md border-border/80 bg-card px-2.5 text-xs font-medium shadow-none">
                <span className="inline-flex items-center gap-1.5 truncate text-muted-foreground">
                  <PlusIcon className="size-3.5 shrink-0" />
                  <SelectValue placeholder={t("addWilaya")} />
                </span>
              </SelectTrigger>
              <SelectContent align="end" className="max-h-64">
                {availableToAdd.map((w) => (
                  <SelectItem key={w.code} value={w.code}>
                    <span className="flex items-center gap-2">
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {w.code}
                      </span>
                      <span>{getWilayaName(w, locale)}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={onClear}
          >
            {t("clear")}
          </Button>
        </div>
      </div>

      {/* Body: prompt if < 2 wilayas, otherwise full side-by-side comparison */}
      {comparedWilayas.length < 2 ? (
        <div className="px-4 py-6 text-center text-xs text-muted-foreground">
          {t("selectPrompt")}
        </div>
      ) : (
        <div className="flex flex-col gap-5 p-4">
          {/* Side-by-side KPI cards */}
          <div
            className={cn(
              "grid grid-cols-1 gap-3 sm:grid-cols-2",
              comparedWilayas.length === 3 && "lg:grid-cols-3",
              comparedWilayas.length >= 4 && "lg:grid-cols-4"
            )}
          >
            {comparedWilayas.map((w, idx) => {
              const color = COMPARE_PALETTE[idx % COMPARE_PALETTE.length];
              const topChannel = [...w.channelBreakdown].sort(
                (a, b) => b.volume - a.volume
              )[0];
              const deltaStr = format.number(w.deltaPct / 100, {
                style: "percent",
                signDisplay: "always",
                maximumFractionDigits: 0,
              });
              const topEvent = w.events[0];

              return (
                <div
                  key={w.code}
                  className="flex flex-col gap-2.5 rounded-xl border border-border/80 bg-surface-subtle/35 p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="size-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: color }}
                      />
                      <span className="truncate text-sm font-semibold text-foreground">
                        {getWilayaName(w, locale)}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {w.code}
                      </span>
                    </div>
                    {w.isPeak && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-tint px-2 py-0.5 text-[10px] font-semibold text-brand-primary">
                        <span className="size-1.5 rounded-full bg-brand-primary" />
                        {t("peakBadge")}
                      </span>
                    )}
                  </div>

                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-2xl font-bold tracking-tight text-foreground tabular-nums">
                      {compactNum(w.volume)}
                    </span>
                    <span
                      className={cn(
                        "font-mono text-xs font-semibold tabular-nums",
                        w.isPeak
                          ? "text-brand-primary"
                          : w.deltaPct > 0
                            ? "text-status-ok"
                            : "text-muted-foreground"
                      )}
                    >
                      {deltaStr}
                    </span>
                  </div>

                  <div className="flex flex-col gap-1 border-t border-border/70 pt-2 text-[11px] text-muted-foreground">
                    {topChannel && (
                      <div className="flex items-center justify-between gap-2">
                        <span>{t("topChannel")}</span>
                        <span className="inline-flex items-center gap-1 font-medium text-foreground">
                          <ChannelIcon
                            channel={topChannel.channel}
                            className="size-3 text-muted-foreground"
                          />
                          {tCommon(`channels.${topChannel.channel}`)} (
                          {Math.round(topChannel.sharePct)}%)
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span>{t("drivingEvent")}</span>
                      <span className="truncate font-medium text-foreground">
                        {topEvent
                          ? resolveEventTitle(topEvent, tEvents)
                          : t("noEvent")}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Synchronized Trend + Channel Mix Comparison Charts */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="rounded-xl border border-border/80 bg-card p-3.5 lg:col-span-7">
              <p className="mb-2 text-xs font-semibold text-foreground">
                {t("trendChartTitle")}
              </p>
              <EChart option={trendOption} height={220} />
            </div>
            <div className="rounded-xl border border-border/80 bg-card p-3.5 lg:col-span-5">
              <p className="mb-2 text-xs font-semibold text-foreground">
                {t("channelChartTitle")}
              </p>
              <EChart option={channelCompareOption} height={220} />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
