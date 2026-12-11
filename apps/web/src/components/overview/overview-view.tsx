"use client";

import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  ArrowRightIcon,
  CheckCircleIcon,
} from "@heroicons/react/20/solid";
import { Link, useRouter } from "@/i18n/navigation";
import {
  dataSource,
  type BankFilter,
  type ChannelFilter,
  type EventItem,
  type ForecastHorizon,
} from "@/lib/data";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { MetricRow, type BareMetricItem } from "@/components/console/metric-row";
import { FilterBar } from "@/components/console/filter-bar";
import { ForecastChart } from "@/components/console/forecast-chart";
import { InsightNote } from "@/components/console/insight-note";
import { EventSheet } from "@/components/console/event-sheet";
import { CategoryIcon } from "@/components/console/icons";
import {
  ChannelPill,
  ConfidenceMark,
  StatusBadge,
} from "@/components/console/status-badges";

export function OverviewView() {
  const t = useTranslations("pages.overview");
  const tCommon = useTranslations("common");
  const tEvents = useTranslations("eventsData");
  const tAlerts = useTranslations("alertsData");
  const format = useFormatter();
  const router = useRouter();

  const { account } = useDemoSession();
  const { queryContext, acknowledgeAlert } = useDemoReplay();

  const [channel, setChannel] = React.useState<ChannelFilter>("all");
  const [bank, setBank] = React.useState<BankFilter>("all");
  const [horizon, setHorizon] = React.useState<ForecastHorizon>("24h");
  const [selectedEventId, setSelectedEventId] = React.useState<string | null>(
    null
  );

  // Enforce bank isolation automatically if demo switcher is on a bank account
  const effectiveBank: BankFilter =
    account.role === "OPERATOR"
      ? bank
      : ((account.bankId as BankFilter) ?? "bank_a");

  const scopedCtx = React.useMemo(
    () => ({
      ...queryContext,
      channel,
      bankId: effectiveBank,
    }),
    [queryContext, channel, effectiveBank]
  );

  // Always compute the 24h headline forecast for KPI consistency, plus active chart horizon
  const headlineForecast = React.useMemo(
    () => dataSource.getOverviewForecast(scopedCtx, "24h"),
    [scopedCtx]
  );
  const chartForecast = React.useMemo(
    () =>
      horizon === "24h"
        ? headlineForecast
        : dataSource.getOverviewForecast(scopedCtx, horizon),
    [scopedCtx, horizon, headlineForecast]
  );

  const allEvents = React.useMemo(
    () => dataSource.getEvents(scopedCtx),
    [scopedCtx]
  );
  const activeAlerts = React.useMemo(
    () =>
      dataSource
        .getAlerts(scopedCtx)
        .filter((a) => a.status === "active")
        .sort((a, b) =>
          a.severity === "high" ? -1 : b.severity === "high" ? 1 : 0
        ),
    [scopedCtx]
  );

  const pendingEvents = React.useMemo(
    () => allEvents.filter((e) => e.status === "pending_approval"),
    [allEvents]
  );

  const upcomingEvents = React.useMemo(
    () =>
      allEvents
        .filter((e) => e.startAt >= "2026-12-10T00:00:00Z")
        .sort((a, b) => a.startAt.localeCompare(b.startAt))
        .slice(0, 4),
    [allEvents]
  );

  const selectedEvent: EventItem | null = React.useMemo(
    () => allEvents.find((e) => e.id === selectedEventId) ?? null,
    [allEvents, selectedEventId]
  );

  const nextPeak = activeAlerts[0];

  // 4 operational KPIs — bare on the white canvas
  const metricItems: BareMetricItem[] = [
    {
      id: "forecast-24h",
      label: t("kpi.forecastVolume"),
      tooltip: t("kpi.forecastVolumeTip"),
      numericValue: headlineForecast.summary.totalForecast,
      hero: true,
      subline: (
        <span
          className={
            headlineForecast.summary.highPeakCount > 0
              ? "font-semibold text-brand-primary"
              : "font-medium text-muted-foreground"
          }
        >
          {t("kpi.deltaVsUsual", { pct: headlineForecast.summary.deltaPct })}
        </span>
      ),
    },
    {
      id: "expected-peaks",
      label: t("kpi.peakRisk"),
      tooltip: t("kpi.peakRiskTip"),
      numericValue: activeAlerts.length,
      tone:
        headlineForecast.summary.highPeakCount > 0
          ? "alert"
          : activeAlerts.length > 0
            ? "warn"
            : "positive",
      subline:
        activeAlerts.length > 0 ? (
          <span>
            {t("kpi.peakBreakdown", {
              high: headlineForecast.summary.highPeakCount,
              total: activeAlerts.length,
            })}
          </span>
        ) : (
          <span className="text-status-ok">{t("kpi.noPeaks")}</span>
        ),
      onClick: () => router.push("/alerts"),
    },
    {
      id: "pending-approvals",
      label: t("kpi.pendingEvents"),
      tooltip: t("kpi.pendingEventsTip"),
      numericValue: pendingEvents.length,
      tone: pendingEvents.length > 0 ? "warn" : "default",
      subline:
        pendingEvents.length > 0 ? (
          <span className="inline-flex items-center gap-1 font-medium text-foreground">
            {tCommon("actions.reviewApprovals")}
            <ArrowRightIcon className="size-3" />
          </span>
        ) : (
          <span>{t("kpi.pendingNone")}</span>
        ),
      onClick: () => router.push("/events"),
    },
    {
      id: "next-peak",
      label: t("kpi.nextPeak"),
      tooltip: t("kpi.nextPeakTip"),
      displayValue: nextPeak
        ? format.dateTime(new Date(nextPeak.peakAt), {
            day: "2-digit",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
            timeZone: "UTC",
          })
        : t("kpi.nextPeakNone"),
      tone: nextPeak?.severity === "high" ? "alert" : nextPeak ? "default" : "positive",
      subline: nextPeak ? (
        <span>
          {t("kpi.nextPeakSub", {
            channel: tCommon(`channels.${nextPeak.channel}`),
            pct: nextPeak.surgePct,
          })}
        </span>
      ) : (
        <span className="text-status-ok">{t("kpi.noPeaks")}</span>
      ),
      onClick: nextPeak
        ? () =>
            router.push(
              `/forecasts?channel=${nextPeak.channel}&horizon=${nextPeak.horizon}`
            )
        : undefined,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      {/* Page header + compact filter pills directly underneath (bare on canvas) */}
      <div className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h1 className="text-[28px] font-bold tracking-tight text-foreground">
            {t("title")}
          </h1>

          {headlineForecast.summary.eventDayAccuracyPct !== undefined && (
            <div className="inline-flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50/80 px-3 py-1.5 text-xs font-medium text-emerald-800">
              <CheckCircleIcon className="size-4 shrink-0 text-status-ok" />
              <span className="tabular-nums">
                {t("eventDayBanner", {
                  pct: headlineForecast.summary.eventDayAccuracyPct,
                })}
              </span>
            </div>
          )}
        </div>

        <FilterBar
          channel={channel}
          onChannelChange={setChannel}
          bank={effectiveBank}
          onBankChange={setBank}
          showBankFilter={account.role === "OPERATOR"}
        />
      </div>

      {/* Bare open-canvas KPI row */}
      <MetricRow items={metricItems} className="pt-1" />

      {/* Main asymmetric grid: contained operational cards (left) + contained hero chart (right) */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        {/* Left rail (5 cols): Active alert cards + Upcoming events card */}
        <div className="flex flex-col gap-5 lg:col-span-5">
          {/* Operational focus — contained alert cards */}
          <section className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between">
              <h2 className="text-sm font-semibold text-foreground">
                {t("insightsTitle")}
              </h2>
              <Link
                href="/alerts"
                className="text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                {t("viewAllAlerts")}
              </Link>
            </div>

            {activeAlerts.length === 0 ? (
              <div className="flex items-start gap-2.5 rounded-xl border border-border bg-card p-4 text-[13px] text-muted-foreground">
                <CheckCircleIcon className="mt-0.5 size-4 shrink-0 text-status-ok" />
                <div>
                  <p className="font-medium text-foreground">
                    {t("noAlertsTitle")}
                  </p>
                  <p className="mt-0.5">{t("noAlertsBody")}</p>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {activeAlerts.slice(0, 2).map((alert) => (
                  <InsightNote
                    key={alert.id}
                    title={tCommon("status.expectedPeak")}
                    severity={alert.severity}
                    pulse={alert.severity === "high"}
                    meta={`${tCommon(`horizon.${alert.horizon}`)} · ${format.dateTime(
                      new Date(alert.peakAt),
                      {
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                        timeZone: "UTC",
                      }
                    )}`}
                    actions={
                      <>
                        <Link
                          href={`/forecasts?channel=${alert.channel}&horizon=${alert.horizon}`}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-brand-primary transition-opacity hover:opacity-80"
                        >
                          {tCommon("actions.inspectPeak")}
                          <ArrowRightIcon className="size-3" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => {
                            acknowledgeAlert(alert.id);
                            toast.success(tCommon("toasts.alertAcknowledged"));
                          }}
                          className="text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                        >
                          {tCommon("actions.acknowledge")}
                        </button>
                      </>
                    }
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <ChannelPill
                        channel={alert.channel}
                        highlight={alert.severity === "high"}
                      />
                      <button
                        type="button"
                        onClick={() => setSelectedEventId(alert.eventId)}
                        className="rounded-md bg-background px-1.5 py-0.5 text-xs font-medium text-foreground ring-1 ring-border transition-colors hover:bg-muted"
                      >
                        {tEvents(alert.eventTitleKey)}
                      </button>
                    </div>
                    <p>
                      {tAlerts(alert.reasonKey, {
                        volume: format.number(alert.forecastVolume, {
                          notation: "compact",
                          maximumFractionDigits: 2,
                        }),
                        threshold: format.number(alert.thresholdValue, {
                          notation: "compact",
                          maximumFractionDigits: 2,
                        }),
                      })}
                    </p>
                    <p className="font-medium text-foreground">
                      {tAlerts(alert.suggestedActionKey)}
                    </p>
                  </InsightNote>
                ))}
              </div>
            )}
          </section>

          {/* Upcoming events — crisp bordered card with zero truncation */}
          <section className="rounded-xl border border-border bg-card p-4">
            <div className="mb-2 flex items-baseline justify-between">
              <div className="flex items-baseline gap-2">
                <h2 className="text-sm font-semibold text-foreground">
                  {t("upcomingTitle")}
                </h2>
                <span className="text-xs text-muted-foreground">
                  {t("upcomingWindow")}
                </span>
              </div>
              <Link
                href="/events"
                className="text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                {t("viewAllEvents")}
              </Link>
            </div>

            <ul className="divide-y divide-border/70">
              {upcomingEvents.map((evt) => (
                <li key={evt.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedEventId(evt.id)}
                    className="group flex w-full items-center justify-between gap-3 py-2.5 text-left transition-colors hover:bg-surface-subtle/70"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span className="mt-0.5 w-11 shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                        {format.dateTime(new Date(evt.startAt), {
                          day: "2-digit",
                          month: "short",
                          timeZone: "UTC",
                        })}
                      </span>
                      <CategoryIcon
                        category={evt.category}
                        className="mt-0.5 size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
                      />
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                          <span className="leading-snug">
                            {tEvents(evt.titleKey)}
                          </span>
                          <ConfidenceMark confidence={evt.confidence} />
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {evt.bankId
                            ? tCommon(`banks.${evt.bankId}`)
                            : tCommon("banks.global")}
                          {" · +"}
                          {evt.estimatedLiftPct}%
                        </p>
                      </div>
                    </div>
                    {evt.status === "pending_approval" && (
                      <StatusBadge status={evt.status} className="shrink-0" />
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>

        {/* Right hero (7 cols): Framed chart container */}
        <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col gap-1.5">
              <h2 className="text-sm font-semibold text-foreground">
                {t("chartTitle")}
              </h2>
              <div className="flex flex-wrap items-center gap-3.5 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0.5 w-3.5 bg-foreground" />
                  {tCommon("chart.actual")}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0.5 w-3.5 border-t-2 border-dashed border-slate-500" />
                  {tCommon("chart.forecast")}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2.5 rounded-[2px] bg-brand-tint ring-1 ring-brand-primary/35" />
                  {tCommon("chart.peakZone")}
                </span>
              </div>
            </div>

            <ToggleGroup
              type="single"
              spacing={0}
              value={horizon}
              onValueChange={(v) => {
                if (v) setHorizon(v as ForecastHorizon);
              }}
              variant="outline"
              size="sm"
            >
              {(["1h", "24h", "7d"] as const).map((h) => (
                <ToggleGroupItem
                  key={h}
                  value={h}
                  className="px-2.5 text-xs font-medium tabular-nums data-[state=on]:bg-foreground data-[state=on]:text-background"
                >
                  {tCommon(`horizon.${h}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>

          <ForecastChart
            series={chartForecast.series}
            granularity={horizon === "7d" ? "daily" : "hourly"}
            nowIso={chartForecast.nowIso}
            thresholdValue={chartForecast.thresholdValue}
            events={allEvents}
            height={415}
            onSelectEvent={(id) => setSelectedEventId(id)}
          />
        </section>
      </div>

      <EventSheet
        event={selectedEvent}
        open={selectedEvent !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedEventId(null);
        }}
      />
    </div>
  );
}
