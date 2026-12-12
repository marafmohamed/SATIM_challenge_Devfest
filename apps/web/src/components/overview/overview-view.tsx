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
import { EventSheet } from "@/components/console/event-sheet";
import {
  ForecastChart,
  ForecastChartLegend,
  ForecastSourceLabel,
  useSeriesFocus,
} from "@/components/console/forecast-chart";
import { ChannelIcon } from "@/components/console/icons";
import { NewEventSheet } from "@/components/events/new-event-sheet";
import { AiRecommendedCheck } from "@/components/overview/ai-recommended-check";
import { MiniEventsCalendar } from "@/components/overview/mini-events-calendar";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { isSatimRole } from "@/lib/demo-accounts";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { BANK_PAGE_ROUTES } from "@/lib/bank-routes";
import {
  useAlertsQuery,
  useEventsQuery,
  useForecastQuery,
  useNetworkTrendQuery,
} from "@/lib/api/hooks";
import { isActiveAlert } from "@/lib/data";
import { PAYMENT_TIME_ZONE } from "@/lib/payment-time";
import { cn } from "@/lib/utils";

const DAY_MS = 86_400_000;
const PRIORITY = { high: 0, medium: 1, low: 2 };
const KPI_LABEL_CLASS = "flex items-center gap-1.5 text-xs leading-tight max-sm:min-h-8 sm:text-sm";
const KPI_LINK_CLASS = "min-w-0 font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground after:absolute after:inset-0 after:rounded-sm focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring";
const PEAK_TIME = {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: PAYMENT_TIME_ZONE,
} as const;

export function OverviewView() {
  const t = useTranslations("pages.overview");
  const tBank = useTranslations("pages.bankSpace");
  const common = useTranslations("common");
  const format = useFormatter();
  const { account } = useDemoSession();
  const { queryContext } = useDemoReplay();
  const [selectedEventId, setSelectedEventId] = React.useState<string | null>(
    null
  );
  const [newEventOpen, setNewEventOpen] = React.useState(false);
  const detailsRef = React.useRef<HTMLDivElement>(null);
  const detailsInView = useInView(detailsRef, { once: true, amount: "some" });
  const chartFocus = useSeriesFocus();
  const chartZoom = useChartZoom();

  const isOperator = isSatimRole(account.role);
  const canCreate = account.role !== "BANK_USER";
  const forecastsHref = isOperator ? "/forecasts" : BANK_PAGE_ROUTES["/forecasts"];
  const alertsHref = isOperator ? "/alerts" : BANK_PAGE_ROUTES["/alerts"];
  const eventsHref = isOperator ? "/events" : BANK_PAGE_ROUTES["/events"];

  const forecast1h = useForecastQuery(queryContext, "1h");
  const forecast = useForecastQuery(queryContext, "24h");
  const forecast7d = useForecastQuery(queryContext, "7d");
  const networkTrend = useNetworkTrendQuery(queryContext, "24h");

  const horizonGlances = React.useMemo(
    () => [
      {
        horizon: "1h" as const,
        total: forecast1h.summary.totalForecast,
        deltaPct: forecast1h.summary.deltaPct,
      },
      {
        horizon: "24h" as const,
        total: forecast.summary.totalForecast,
        deltaPct: forecast.summary.deltaPct,
      },
      {
        horizon: "7d" as const,
        total: forecast7d.summary.totalForecast,
        deltaPct: forecast7d.summary.deltaPct,
      },
    ],
    [forecast1h.summary, forecast.summary, forecast7d.summary]
  );

  const events = useEventsQuery(queryContext);
  const allAlerts = useAlertsQuery(queryContext);
  const activeAlerts = React.useMemo(
    () =>
      allAlerts
        .filter((alert) => isActiveAlert(alert, isOperator ? undefined : forecast.nowIso))
        .sort(
          (a, b) =>
            PRIORITY[a.severity] - PRIORITY[b.severity] ||
            a.peakAt.localeCompare(b.peakAt)
        ),
    [allAlerts, isOperator, forecast.nowIso]
  );

  // Recommended check: most severe first, then the hour the peak model scores highest.
  const featured = React.useMemo(
    () =>
      [...activeAlerts].sort(
        (a, b) =>
          PRIORITY[a.severity] - PRIORITY[b.severity] ||
          (b.peakScore ?? 0) - (a.peakScore ?? 0) ||
          a.peakAt.localeCompare(b.peakAt)
      )[0],
    [activeAlerts]
  );
  const highAlertsCount = activeAlerts.filter(
    (a) => a.severity === "high"
  ).length;
  const pendingEvents = events.filter(
    (event) => event.status === "pending_approval" && (isOperator || event.bankId === account.bankId)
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
        event.status !== "rejected" &&
        Date.parse(event.startAt) >= now &&
        Date.parse(event.startAt) <= now + 7 * DAY_MS
    )
    .sort((a, b) => a.startAt.localeCompare(b.startAt))[0];
  const latestDeclaration = !isOperator && !relatedEvent && pendingEvents.length === 0 ? events
    .filter((event) => event.bankId === account.bankId)
    .flatMap((event) => event.history.map(({ timestamp }) => ({ event, timestamp })))
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))[0] : undefined;
  const defaultEvent = relatedEvent ?? pendingEvents[0] ?? latestDeclaration?.event ?? nextEvent;
  const selectedEvent =
    events.find((event) => event.id === selectedEventId) ?? null;
  const number = (value: number) =>
    format.number(value, { notation: "compact", maximumFractionDigits: 1 });

  const peakHref = featured
    ? `${forecastsHref}?channel=${featured.channel}&horizon=${featured.horizon}&focus=${encodeURIComponent(featured.peakAt)}`
    : forecastsHref;

  return (
    <div className="flex flex-col gap-6">
      {/* Open-canvas 4-KPI strip directly on canvas (clickable titles, colored icons) */}
      <dl className="grid grid-cols-2 gap-x-5 gap-y-6 border-b border-border pb-6 lg:grid-cols-4 lg:gap-x-8">
        {/* 1. Expected peak */}
        <div className="relative min-w-0 rounded-sm">
          <dt className={KPI_LABEL_CLASS}>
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
              className={KPI_LINK_CLASS}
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
          <dt className={KPI_LABEL_CLASS}>
            <ArrowTrendingUpIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-accent-blue"
            />
            <Link
              href={`${forecastsHref}?horizon=24h`}
              className={KPI_LINK_CLASS}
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
            {forecast.totalAvailable === false ? "—" : number(forecast.summary.totalForecast)}
          </dd>
          <dd
            className={cn(
              "mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs font-medium tabular-nums",
              forecast.summary.deltaPct >= 20
                ? "text-brand-primary"
                : forecast.summary.deltaPct > 0
                  ? "text-accent-blue"
                  : "text-status-ok"
            )}
          >
            <span>
              {forecast.totalAvailable === false ? "—" : t("forecastVsUsual", {
                change: format.number(forecast.summary.deltaPct / 100, {
                  style: "percent",
                  signDisplay: "exceptZero",
                }),
              })}
            </span>
            {!isOperator && networkTrend && (
              <span className="font-normal text-muted-foreground">
                ·{" "}
                {tBank("networkTrendInline", {
                  change: format.number(networkTrend.deltaPct / 100, {
                    style: "percent",
                    signDisplay: "exceptZero",
                  }),
                })}
              </span>
            )}
          </dd>
        </div>

        {/* 3. Pending approvals (bank names only) */}
        <div className="relative min-w-0 rounded-sm">
          <dt className={KPI_LABEL_CLASS}>
            <ClockIcon
              aria-hidden="true"
              className={cn(
                "size-4 shrink-0",
                pendingCount > 0 ? "text-status-warn" : "text-muted-foreground"
              )}
            />
            <Link
              href={`${eventsHref}?status=pending`}
              className={KPI_LINK_CLASS}
            >
              {isOperator ? t("kpi.pendingEvents") : tBank("pendingReview")}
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
          <dt className={KPI_LABEL_CLASS}>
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
              href={alertsHref}
              className={KPI_LINK_CLASS}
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

      {/* Balanced 2/3 Left (Chart + Horizon Glance) & 1/3 Right (Connected AI Check + Mini Calendar) */}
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
                <Link href={`${forecastsHref}?horizon=24h`}>
                  {t("viewForecast")}
                  <ArrowRightIcon aria-hidden="true" className="size-3.5" />
                </Link>
              </Button>
            </>
          }
          legend={
            <div className="flex flex-wrap items-center gap-2"><ForecastSourceLabel forecast={forecast} /><ForecastChartLegend
              showUncertainty
              hoveredSeries={chartFocus.hoveredSeries}
              onHoverSeries={chartFocus.setHoveredSeries}
              hiddenSeries={chartFocus.hiddenSeries}
              onToggleSeries={chartFocus.toggleSeries}
            /></div>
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
          fullViewFooter={
            <div className="flex flex-col gap-3">
              {/* Short-term Horizon glance (1h · 24h · 7d) — shown in expanded full view */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  {t("horizonGlanceLabel")}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {horizonGlances.map((item) => (
                    <Link
                      key={item.horizon}
                      href={`${forecastsHref}?horizon=${item.horizon}`}
                      className="group inline-flex items-center gap-2 rounded-lg border border-border/80 bg-surface-subtle/60 px-2.5 py-1 text-xs transition-colors hover:border-accent-blue/40 hover:bg-accent-blue-tint/50"
                    >
                      <span className="font-mono font-semibold text-muted-foreground group-hover:text-foreground">
                        {common(`horizon.${item.horizon}`)}
                      </span>
                      <span className="font-semibold text-foreground tabular-nums">
                        {number(item.total)}
                      </span>
                      <span
                        className={cn(
                          "font-medium tabular-nums",
                          item.deltaPct >= 20
                            ? "text-brand-primary"
                            : item.deltaPct > 0
                              ? "text-accent-blue"
                              : "text-status-ok"
                        )}
                      >
                        {format.number(item.deltaPct / 100, {
                          style: "percent",
                          signDisplay: "exceptZero",
                        })}
                      </span>
                      <ChevronRightIcon
                        aria-hidden="true"
                        className="size-3 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                      />
                    </Link>
                  ))}
                </div>
              </div>

              {forecast.summary.eventDayAccuracyPct !== undefined && (
                <p className="inline-flex items-center gap-1.5 text-sm font-medium text-status-ok tabular-nums">
                  <CheckCircleIcon
                    aria-hidden="true"
                    className="size-4 shrink-0"
                  />
                  {t("eventDayBanner", {
                    pct: forecast.summary.eventDayAccuracyPct,
                  })}
                </p>
              )}
            </div>
          }
          renderFullView={(modalZoom) => (
            <ForecastChart
              series={forecast.series}
                status={forecast.status}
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
                status={forecast.status}
            granularity="hourly"
            nowIso={forecast.nowIso}
            thresholdValue={forecast.thresholdValue}
            events={events}
            focusedSeriesKey={chartFocus.hoveredSeries}
            hiddenSeriesKeys={chartFocus.hiddenSeries}
            externalZoom={chartZoom}
            height={360}
            onSelectEvent={setSelectedEventId}
          />
        </ChartCard>

        {/* Connected right-rail panel: AI Recommended Check seamlessly on top of Events Calendar */}
        <div className="flex flex-col overflow-hidden rounded-xl border border-border bg-surface-subtle/85">
          <AiRecommendedCheck
            connected
            featuredAlert={featured}
            relatedEvent={relatedEvent}
            activeAlertsCount={activeAlerts.length}
            topPendingEvent={pendingEvents[0]}
            pendingCount={pendingCount}
            isOperator={isOperator}
            alertsHref={alertsHref}
            pendingEventsHref={`${eventsHref}?status=pending`}
          />
          <MiniEventsCalendar
            connected
            events={events}
            nowIso={forecast.nowIso}
            defaultEvent={defaultEvent}
            defaultEventUpdate={latestDeclaration?.timestamp}
            associatedEventId={relatedEvent?.id}
            eventsHref={eventsHref}
            canCreate={canCreate}
            onSelectEvent={setSelectedEventId}
            onCreateEvent={() => setNewEventOpen(true)}
          />
        </div>
      </div>

      {canCreate && (
        <NewEventSheet
          open={newEventOpen}
          onOpenChange={setNewEventOpen}
          onCreated={(id) => setSelectedEventId(id)}
        />
      )}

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
