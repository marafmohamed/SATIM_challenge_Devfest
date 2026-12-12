"use client";

import * as React from "react";
import type { EChartsCoreOption } from "echarts/core";
import { BeakerIcon } from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { ChartCard } from "@/components/console/chart-card";
import { ChartSkeleton } from "@/components/console/chart-skeleton";
import { EChart } from "@/components/console/echart";
import { MetricRow, type BareMetricItem } from "@/components/console/metric-row";
import { OpsAdviceDialog, RiskDot, useOpsCopy } from "@/components/ops/ops-advice-dialog";
import { AiButton } from "@/components/ui/ai-button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { IS_API_MODE } from "@/lib/api/config";
import { useCapacityOutlook, type CapacityHorizon } from "@/lib/capacity";
import type { DataQueryContext } from "@/lib/data";
import { useChartTheme } from "@/lib/use-chart-theme";
import { cn } from "@/lib/utils";

const TOGGLE_ITEM =
  "h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground tabular-nums hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:font-semibold data-[state=on]:text-foreground data-[state=on]:shadow-2xs data-[state=on]:ring-1 data-[state=on]:ring-border/80";

/**
 * Forecasts → Load risk: expected load against each bank's declared capacity (simulated
 * technical layer), with the AI ops suggestions. Read-only.
 */
export function LoadRiskView({ queryContext }: { queryContext: DataQueryContext }) {
  const t = useTranslations("pages.forecasts.load");
  const tOps = useTranslations("opsAdvice");
  const tCommon = useTranslations("common");
  const format = useFormatter();
  const theme = useChartTheme();
  const { time, pct, action } = useOpsCopy();
  const [horizon, setHorizon] = React.useState<CapacityHorizon>("7d");
  const [selectedBank, setSelectedBank] = React.useState<string | null>(null);
  const [adviceOpen, setAdviceOpen] = React.useState(false);
  const bankLabel = React.useCallback(
    (id: string, fallback: string) => (tCommon.has(`banks.${id}`) ? tCommon(`banks.${id}`) : fallback),
    [tCommon],
  );

  const bankIds = React.useMemo(
    () => (queryContext.bankIds?.length ? queryContext.bankIds
      : queryContext.bankId && queryContext.bankId !== "all" ? [queryContext.bankId] : undefined),
    [queryContext.bankIds, queryContext.bankId],
  );
  const { data, error, loading } = useCapacityOutlook(horizon, bankIds);
  const bank = data?.banks.find((b) => b.bankId === selectedBank) ?? data?.banks[0] ?? null;
  const hourLabel = React.useCallback(
    (iso: string) => format.dateTime(new Date(iso), {
      weekday: horizon === "7d" ? "short" : undefined, hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Algiers",
    }),
    [format, horizon],
  );

  const metrics = React.useMemo<BareMetricItem[]>(() => {
    if (!data) return [];
    const busiest = data.banks.reduce<typeof data.banks[number] | null>((best, b) => (!best || b.maxLoad > best.maxLoad ? b : best), null);
    const firstRisk = data.banks
      .filter((b) => b.firstRiskyHour)
      .sort((a, b) => Date.parse(a.firstRiskyHour!) - Date.parse(b.firstRiskyHour!))[0];
    const riskyHours = data.banks.reduce((sum, b) => sum + b.highHours + b.mediumHours, 0);
    return [
      {
        id: "maxLoad",
        label: t("kpi.maxLoad"),
        tooltip: t("kpi.maxLoadTip"),
        hero: true,
        numericValue: Math.round((busiest?.maxLoad ?? 0) * 100),
        suffix: " %",
        tone: (busiest?.maxLoad ?? 0) >= data.theta ? "alert" : "default",
        subline: busiest?.peakHour ? t("kpi.maxLoadSub", { bank: bankLabel(busiest.bankId, busiest.bankName), time: time(busiest.peakHour) }) : undefined,
      },
      {
        id: "firstRisk",
        label: t("kpi.firstRisk"),
        tooltip: t("kpi.firstRiskTip"),
        displayValue: firstRisk ? time(firstRisk.firstRiskyHour!) : t("kpi.none"),
        subline: firstRisk ? bankLabel(firstRisk.bankId, firstRisk.bankName) : undefined,
        tone: firstRisk ? "warn" : "positive",
      },
      {
        id: "timeToAct",
        label: t("kpi.timeToAct"),
        tooltip: t("kpi.timeToActTip"),
        displayValue: firstRisk?.timeToActHours != null ? t("kpi.hours", { hours: firstRisk.timeToActHours }) : "—",
      },
      {
        id: "riskyHours",
        label: t("kpi.riskyHours"),
        tooltip: t("kpi.riskyHoursTip"),
        numericValue: riskyHours,
        tone: riskyHours > 0 ? "warn" : "positive",
      },
    ];
  }, [data, t, time, bankLabel]);

  const option = React.useMemo<EChartsCoreOption | null>(() => {
    if (!bank || !data) return null;
    const pts = bank.points;
    const labels = pts.map((p) => hourLabel(p.hour));
    const toPct = (v: number) => Math.round(v * 1000) / 10;
    const maintenanceAreas = bank.maintenance.flatMap((w) => {
      const inside = pts.map((p, i) => ({ i, h: Date.parse(p.hour) }))
        .filter(({ h }) => h < Date.parse(w.end) && h + 3_600_000 > Date.parse(w.start));
      if (!inside.length) return [];
      return [[{ xAxis: labels[inside[0].i], name: t("legend.maintenance") }, { xAxis: labels[inside[inside.length - 1].i] }]];
    });
    const maxY = Math.max(110, ...pts.map((p) => toPct(p.loadUpper) + 10));
    return {
      animationDuration: 300,
      grid: { top: 28, right: 16, bottom: 28, left: 8, containLabel: true },
      legend: {
        top: 0, right: 0, itemWidth: 14, itemHeight: 8,
        textStyle: { color: theme.muted, fontSize: 11 },
        data: [t("legend.load"), t("legend.band")],
      },
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: theme.tooltipBg,
        borderColor: theme.tooltipBorder,
        borderWidth: 1,
        padding: [8, 10],
        textStyle: { color: theme.ink, fontSize: 11 },
        extraCssText: `box-shadow:${theme.tooltipShadow};border-radius:8px;`,
        formatter: (params: unknown) => {
          const idx = (Array.isArray(params) ? (params[0] as { dataIndex?: number }) : undefined)?.dataIndex ?? 0;
          const p = pts[idx];
          if (!p) return "";
          const row = (label: string, value: string) =>
            `<div style="display:flex;justify-content:space-between;gap:14px;"><span style="color:${theme.muted}">${label}</span><strong style="font-variant-numeric:tabular-nums">${value}</strong></div>`;
          return `<div style="font-size:11px;min-width:190px">
            <div style="color:${theme.muted};margin-bottom:4px">${labels[idx]}</div>
            ${row(t("tooltip.load"), `${pct(p.load)} (${pct(p.loadLower)}–${pct(p.loadUpper)})`)}
            ${row(t("tooltip.volume"), `${format.number(p.volume)} tx`)}
            ${p.availability < 1 ? row(t("tooltip.availability"), pct(p.availability)) : ""}
            ${row(t("tooltip.risk"), t(`risk.${p.riskLevel}`))}
            <div style="border-top:1px solid ${theme.tooltipDivider};margin:5px 0"></div>
            ${row(t("tooltip.p95"), `${format.number(p.p95Ms)} ms`)}
            ${row(t("tooltip.errors"), format.number(p.techErrorRate, { style: "percent", maximumFractionDigits: 1 }))}
          </div>`;
        },
      },
      xAxis: {
        type: "category",
        data: labels,
        boundaryGap: false,
        axisLine: { lineStyle: { color: theme.border } },
        axisTick: { show: false },
        axisLabel: { color: theme.muted, fontSize: 10.5, hideOverlap: true },
      },
      yAxis: {
        type: "value",
        max: Math.ceil(maxY / 10) * 10,
        axisLabel: { color: theme.muted, fontSize: 10.5, formatter: "{value} %" },
        splitLine: { lineStyle: { color: theme.splitLine } },
      },
      series: [
        {
          name: "lower", type: "line", stack: "band", symbol: "none", silent: true,
          lineStyle: { opacity: 0 }, data: pts.map((p) => toPct(p.loadLower)),
        },
        {
          name: t("legend.band"), type: "line", stack: "band", symbol: "none", silent: true,
          lineStyle: { opacity: 0 }, areaStyle: { color: theme.forecastBand },
          itemStyle: { color: theme.uncertaintyPurple },
          data: pts.map((p) => Math.max(0, toPct(p.loadUpper) - toPct(p.loadLower))),
        },
        {
          name: t("legend.load"), type: "line", symbol: "none", smooth: 0.2,
          lineStyle: { width: 2, color: theme.forecastBlue }, itemStyle: { color: theme.forecastBlue },
          data: pts.map((p) => toPct(p.load)),
          markLine: {
            silent: true, symbol: "none",
            lineStyle: { color: theme.satimRed, type: "dashed", width: 1.2 },
            label: { formatter: t("legend.threshold"), color: theme.satimRed, fontSize: 10.5, position: "insideEndTop" },
            data: [{ yAxis: data.theta * 100 }],
          },
          markArea: maintenanceAreas.length ? {
            silent: true,
            itemStyle: { color: theme.isDark ? "rgba(148,163,184,0.16)" : "rgba(100,116,139,0.12)" },
            label: { color: theme.muted, fontSize: 10, position: "insideTop" },
            data: maintenanceAreas,
          } : undefined,
        },
      ],
    };
  }, [bank, data, format, hourLabel, pct, t, theme]);

  if (!IS_API_MODE) {
    return <p className="rounded-xl border border-border bg-surface-subtle/60 px-4 py-8 text-center text-sm text-muted-foreground">{t("liveOnly")}</p>;
  }

  const topSuggestions = data?.suggestions.filter((s) => s.effective).slice(0, 2) ?? [];
  const busiest = data?.banks.reduce<NonNullable<typeof data>["banks"][number] | null>((best, b) => (!best || b.maxLoad > best.maxLoad ? b : best), null);

  return (
    <div className="flex flex-col gap-5">
      {/* Toolbar: horizon · simulated layer note */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <ToggleGroup
          type="single"
          spacing={0}
          value={horizon}
          onValueChange={(next) => { if (next) setHorizon(next as CapacityHorizon); }}
          className="h-9 rounded-lg bg-surface-subtle p-1 ring-1 ring-border/70"
        >
          {(["24h", "7d"] as const).map((h) => (
            <ToggleGroupItem key={h} value={h} className={TOGGLE_ITEM}>{tCommon(`horizon.${h}`)}</ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Tooltip>
          <TooltipTrigger asChild>
            <span tabIndex={0} className="inline-flex h-7 cursor-help items-center gap-1.5 rounded-full border border-border bg-card px-2.5 text-[11px] font-medium text-muted-foreground">
              <BeakerIcon aria-hidden="true" className="size-3.5" />
              {t("simulatedBadge")} · {data?.simulatorVersion ?? "tech-sim-v1"}
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-xs">{t("simulatedTip")}</TooltipContent>
        </Tooltip>
      </div>

      {error ? (
        <p className="rounded-xl border border-border bg-surface-subtle/60 px-4 py-8 text-center text-sm text-muted-foreground">{t("error")}</p>
      ) : loading || !data ? (
        <ChartSkeleton className="h-[380px]" />
      ) : data.banks.length === 0 ? (
        <p className="rounded-xl border border-border bg-surface-subtle/60 px-4 py-8 text-center text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <>
          <MetricRow items={metrics} showInfoIcon />

          {/* AI suggestions: one line per simulated option that lowers the risk; details on demand */}
          <section className="flex flex-col overflow-hidden rounded-xl border border-border bg-surface-subtle/85">
            <div className="flex items-center justify-between gap-2 px-4 py-2.5">
              <h2 className="text-sm font-semibold text-foreground">{t("suggestionsTitle")}</h2>
              <AiButton size="sm" aria-haspopup="dialog" onClick={() => setAdviceOpen(true)}>{t("details")}</AiButton>
            </div>
            <div className="flex flex-col gap-2 rounded-t-xl border-t border-border bg-card p-4">
              {topSuggestions.length > 0 ? topSuggestions.map((s) => (
                <p key={s.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-foreground">
                  <RiskDot level={s.before.riskLevel} />
                  <span className="font-medium">{bankLabel(s.bankId, s.bankName)}</span>
                  <span className="text-muted-foreground">·</span>
                  <span>{action(s)}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {tOps("metrics.load")} {pct(s.before.maxLoad)} → {pct(s.after.maxLoad)}
                  </span>
                </p>
              )) : (
                <p className="text-sm text-muted-foreground">
                  {t("noRisk", {
                    load: pct(busiest?.maxLoad ?? 0),
                    bank: busiest ? bankLabel(busiest.bankId, busiest.bankName) : "",
                    time: busiest?.peakHour ? time(busiest.peakHour) : "",
                  })}
                </p>
              )}
            </div>
          </section>

          <div className={cn("grid grid-cols-1 gap-4", data.banks.length > 1 && "xl:grid-cols-[minmax(0,1fr)_280px]")}>
            <ChartCard
              title={t("chartTitle")}
              titleMeta={bank ? `${bankLabel(bank.bankId, bank.bankName)} · ${t("capacity", { capacity: format.number(bank.capacity) })}` : undefined}
              infoTooltip={t("chartInfo")}
            >
              {option && <EChart option={option} height={340} />}
            </ChartCard>

            {data.banks.length > 1 && (
              <section className="flex flex-col overflow-hidden rounded-xl border border-border bg-surface-subtle/85">
                <h2 className="px-4 py-2.5 text-sm font-semibold text-foreground">{t("banksTitle")}</h2>
                <ul className="flex flex-1 flex-col rounded-t-xl border-t border-border bg-card p-1.5">
                  {data.banks.map((b) => (
                    <li key={b.bankId}>
                      <button
                        type="button"
                        aria-pressed={b.bankId === bank?.bankId}
                        onClick={() => setSelectedBank(b.bankId)}
                        className={cn(
                          "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring",
                          b.bankId === bank?.bankId && "bg-surface-subtle font-semibold",
                        )}
                      >
                        <RiskDot level={b.riskLevel} />
                        <span className="min-w-0 flex-1 truncate text-foreground">{bankLabel(b.bankId, b.bankName)}</span>
                        <span className="text-xs text-muted-foreground tabular-nums">{pct(b.maxLoad)}</span>
                        <span className="w-14 text-right text-[11px] text-muted-foreground">{t(`risk.${b.riskLevel}`)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </>
      )}

      <OpsAdviceDialog open={adviceOpen} onOpenChange={setAdviceOpen} />
    </div>
  );
}
