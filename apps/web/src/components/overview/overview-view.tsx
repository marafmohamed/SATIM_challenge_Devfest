"use client";

import * as React from "react";
import {
  ArrowRightIcon,
  ArrowTrendingUpIcon,
  BellAlertIcon,
  CheckCircleIcon,
  ChevronRightIcon,
  ClockIcon,
} from "@heroicons/react/20/solid";
import { useInView } from "motion/react";
import { useFormatter, useTranslations } from "next-intl";
import {
  ChartCard,
  ChartZoomButtons,
  useChartZoom,
} from "@/components/console/chart-card";
import { EventRow } from "@/components/console/event-row";
import { EventSheet } from "@/components/console/event-sheet";
import {
  ForecastChart,
  ForecastChartLegend,
  useSeriesFocus,
} from "@/components/console/forecast-chart";
import { ChannelIcon } from "@/components/console/icons";
import { SeverityDot } from "@/components/console/status-badges";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { dataSource } from "@/lib/data";
import { cn } from "@/lib/utils";

const DAY_MS = 86_400_000;
const PRIORITY = { high: 0, medium: 1, low: 2 };
const PEAK_TIME = {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
} as const;

export function OverviewView() {
  const t = useTranslations("pages.overview");
  const common = useTranslations("common");
  const alertsCopy = useTranslations("alertsData");
  const format = useFormatter();
  const { account } = useDemoSession();
  const { queryContext } = useDemoReplay();
  const [selectedEventId, setSelectedEventId] = React.useState<string | null>(
    null
  );
  const detailsRef = React.useRef<HTMLDivElement>(null);
  const detailsInView = useInView(detailsRef, { once: true, amount: "some" });
  const chartFocus = useSeriesFocus();
  const chartZoom = useChartZoom();

  const isOperator = account.role === "OPERATOR";
  const forecast = React.useMemo(
    () => dataSource.getOverviewForecast(queryContext, "24h"),
    [queryContext]
  );
  const events = React.useMemo(
    () => dataSource.getEvents(queryContext),
    [queryContext]
  );
  const activeAlerts = React.useMemo(
    () =>
      dataSource
        .getAlerts(queryContext)
        .filter((alert) => alert.status === "active")
        .sort(
          (a, b) =>
            PRIORITY[a.severity] - PRIORITY[b.severity] ||
            a.peakAt.localeCompare(b.peakAt)
        ),
    [queryContext]
  );

  const featured = activeAlerts[0];
  const highAlertsCount = activeAlerts.filter(
    (a) => a.severity === "high"
  ).length;
  const pendingEvents = events.filter(
    (event) => event.status === "pending_approval"
  );
  const pendingCount = pendingEvents.length;
  const pendingBanksLabel = React.useMemo(() => {
    const uniqueBanks = Array.from(
      new Set(pendingEvents.map((e) => e.bankId ?? "global"))
    );
    return uniqueBanks.map((b) => common(`banks.${b}`)).join(", ");
  }, [pendingEvents, common]);

  const now = Date.parse(forecast.nowIso);
  const relatedEvent = featured
    ? events.find((event) => event.id === featured.eventId)
    : undefined;
  const nextEvent = events
    .filter(
      (event) =>
        Date.parse(event.startAt) >= now &&
        Date.parse(event.startAt) <= now + 7 * DAY_MS
    )
    .sort((a, b) => a.startAt.localeCompare(b.startAt))[0];
  const eventToShow = relatedEvent ?? pendingEvents[0] ?? nextEvent;
  const selectedEvent =
    events.find((event) => event.id === selectedEventId) ?? null;
  const number = (value: number) =>
    format.number(value, { notation: "compact", maximumFractionDigits: 2 });

  const peakHref = featured
    ? `/forecasts?channel=${featured.channel}&horizon=${featured.horizon}&focus=${encodeURIComponent(featured.peakAt)}`
    : "/forecasts";

  return (
    <div className="flex flex-col gap-6">
      {/* Open-canvas 4-KPI strip directly on canvas (clickable titles, colored icons) */}
      <dl className="grid grid-cols-2 gap-x-5 gap-y-6 border-b border-border pb-6 lg:grid-cols-4 lg:gap-x-8">
        {/* 1. Expected peak (replaces bulky top alert card; title click inspects peak) */}
        <div className="relative min-w-0 rounded-sm">
          <dt className="flex items-center gap-1.5 text-xs leading-tight sm:text-sm">
            {featured ? (
              <ChannelIcon
                channel={featured.channel}
                aria-hidden="true"
                className="size-4 shrink-0 text-brand-primary"
              />
            ) : (
              <CheckCircleIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-status-ok"
              />
            )}
            <Link
              href={peakHref}
              className="truncate font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground after:absolute after:inset-0 after:rounded-sm focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
            >
              {t("expectedPeak")}
              <ChevronRightIcon
                aria-hidden="true"
                className="ml-0.5 inline size-3 align-text-bottom text-muted-foreground"
              />
            </Link>
          </dt>
          <dd
            className={cn(
              "mt-1.5 truncate text-xl font-semibold tracking-tight sm:text-2xl",
              featured ? "text-brand-primary" : "text-status-ok"
            )}
          >
            {featured
              ? common(`channels.${featured.channel}`)
              : t("kpi.nextPeakNone")}
          </dd>
          <dd className="mt-0.5 truncate text-xs text-muted-foreground tabular-nums">
            {featured ? (
              <time dateTime={featured.peakAt}>
                {format.dateTime(new Date(featured.peakAt), PEAK_TIME)}
              </time>
            ) : (
              t("kpi.noPeaks")
            )}
          </dd>
        </div>

        {/* 2. Forecast, next 24h */}
        <div className="relative min-w-0 rounded-sm">
          <dt className="flex items-center gap-1.5 text-xs leading-tight sm:text-sm">
            <ArrowTrendingUpIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-accent-blue"
            />
            <Link
              href="/forecasts?horizon=24h"
              className="truncate font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground after:absolute after:inset-0 after:rounded-sm focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
            >
              {t("kpi.forecastVolume")}
              <ChevronRightIcon
                aria-hidden="true"
                className="ml-0.5 inline size-3 align-text-bottom text-muted-foreground"
              />
            </Link>
          </dt>
          <dd
            className="mt-1.5 text-xl font-semibold text-foreground tabular-nums sm:text-2xl"
            title={format.number(forecast.summary.totalForecast)}
          >
            {number(forecast.summary.totalForecast)}
          </dd>
          <dd
            className={cn(
              "mt-0.5 text-xs font-medium tabular-nums",
              forecast.summary.deltaPct >= 20
                ? "text-brand-primary"
                : forecast.summary.deltaPct > 0
                  ? "text-accent-blue"
                  : "text-status-ok"
            )}
          >
            {t("forecastVsUsual", {
              change: format.number(forecast.summary.deltaPct / 100, {
                style: "percent",
                signDisplay: "exceptZero",
              }),
            })}
          </dd>
        </div>

        {/* 3. Pending approvals (bank names only, no event title) */}
        <div className="relative min-w-0 rounded-sm">
          <dt className="flex items-center gap-1.5 text-xs leading-tight sm:text-sm">
            <ClockIcon
              aria-hidden="true"
              className={cn(
                "size-4 shrink-0",
                pendingCount > 0 ? "text-status-warn" : "text-muted-foreground"
              )}
            />
            <Link
              href={isOperator ? "/events?status=pending" : "/events"}
              className="truncate font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground after:absolute after:inset-0 after:rounded-sm focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
            >
              {t("kpi.pendingEvents")}
              <ChevronRightIcon
                aria-hidden="true"
                className="ml-0.5 inline size-3 align-text-bottom text-muted-foreground"
              />
            </Link>
          </dt>
          <dd
            className={cn(
              "mt-1.5 text-xl font-semibold tabular-nums sm:text-2xl",
              pendingCount > 0 ? "text-status-warn" : "text-foreground"
            )}
          >
            {format.number(pendingCount)}
          </dd>
          <dd className="mt-0.5 truncate text-xs text-muted-foreground">
            {pendingCount > 0 ? pendingBanksLabel : t("kpi.pendingNone")}
          </dd>
        </div>

        {/* 4. Active alerts */}
        <div className="relative min-w-0 rounded-sm">
          <dt className="flex items-center gap-1.5 text-xs leading-tight sm:text-sm">
            <BellAlertIcon
              aria-hidden="true"
              className={cn(
                "size-4 shrink-0",
                activeAlerts.length > 0
                  ? "text-brand-primary"
                  : "text-status-ok"
              )}
            />
            <Link
              href="/alerts"
              className="truncate font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground after:absolute after:inset-0 after:rounded-sm focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
            >
              {t("activeAlerts")}
              <ChevronRightIcon
                aria-hidden="true"
                className="ml-0.5 inline size-3 align-text-bottom text-muted-foreground"
              />
            </Link>
          </dt>
          <dd
            className={cn(
              "mt-1.5 text-xl font-semibold tabular-nums sm:text-2xl",
              activeAlerts.length > 0
                ? "text-brand-primary"
                : "text-status-ok"
            )}
          >
            {format.number(activeAlerts.length)}
          </dd>
          <dd className="mt-0.5 truncate text-xs text-muted-foreground tabular-nums">
            {activeAlerts.length > 0
              ? t("kpi.peakBreakdown", {
                  high: highAlertsCount,
                  total: activeAlerts.length,
                })
              : t("kpi.noPeaks")}
          </dd>
        </div>
      </dl>

      {/* Main Overview Chart (2/3) + Recommended check & Associated event (1/3) */}
      <div
        ref={detailsRef}
        className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"
        data-scroll-enter={detailsInView}
      >
        <ChartCard
          title={t("chartTitle")}
          infoTooltip={t("chartInfo")}
          fullViewZoomable
          headerActions={
            <>
              <ChartZoomButtons zoom={chartZoom} />
              <Button
                asChild
                variant="outline"
                size="sm"
                className="h-7 gap-1.5 bg-card px-2.5 text-xs shadow-2xs"
              >
                <Link href="/forecasts?horizon=24h">
                  {t("viewForecast")}
                  <ArrowRightIcon aria-hidden="true" className="size-3.5" />
                </Link>
              </Button>
            </>
          }
          legend={
            <ForecastChartLegend
              showUncertainty
              hoveredSeries={chartFocus.hoveredSeries}
              onHoverSeries={chartFocus.setHoveredSeries}
              hiddenSeries={chartFocus.hiddenSeries}
              onToggleSeries={chartFocus.toggleSeries}
            />
          }
          footer={
            forecast.summary.eventDayAccuracyPct !== undefined ? (
              <p className="inline-flex items-center gap-1.5 text-sm font-medium text-status-ok tabular-nums">
                <CheckCircleIcon
                  aria-hidden="true"
                  className="size-4 shrink-0"
                />
                {t("eventDayBanner", {
                  pct: forecast.summary.eventDayAccuracyPct,
                })}
              </p>
            ) : undefined
          }
          renderFullView={(modalZoom) => (
            <ForecastChart
              series={forecast.series}
              granularity="hourly"
              nowIso={forecast.nowIso}
              thresholdValue={forecast.thresholdValue}
              events={events}
              focusedSeriesKey={chartFocus.hoveredSeries}
              hiddenSeriesKeys={chartFocus.hiddenSeries}
              externalZoom={modalZoom}
              height={460}
              onSelectEvent={setSelectedEventId}
            />
          )}
        >
          <ForecastChart
            series={forecast.series}
            granularity="hourly"
            nowIso={forecast.nowIso}
            thresholdValue={forecast.thresholdValue}
            events={events}
            focusedSeriesKey={chartFocus.hoveredSeries}
            hiddenSeriesKeys={chartFocus.hiddenSeries}
            externalZoom={chartZoom}
            height={300}
            onSelectEvent={setSelectedEventId}
          />
        </ChartCard>

        <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
          {featured && (
            <div className="flex flex-col gap-2 border-b border-border pb-4">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
                  <SeverityDot
                    severity={featured.severity}
                    pulse={featured.severity === "high"}
                  />
                  {t("recommendedCheck")}
                </span>
                <Button asChild variant="ghost" size="sm" className="h-7 px-2 text-xs">
                  <Link href="/alerts">{t("viewAllAlerts")}</Link>
                </Button>
              </div>
              <p className="text-sm leading-relaxed text-foreground">
                {alertsCopy(featured.suggestedActionKey)}
              </p>
            </div>
          )}

          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">
                {t(relatedEvent ? "associatedEvent" : "upcomingTitle")}
              </h2>
              <Button asChild variant="ghost" size="sm">
                <Link href="/events">{t("viewAllEvents")}</Link>
              </Button>
            </div>
            {eventToShow ? (
              <EventRow
                event={eventToShow}
                onSelect={() => setSelectedEventId(eventToShow.id)}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                {t("noUpcomingEvents")}
              </p>
            )}
          </div>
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
