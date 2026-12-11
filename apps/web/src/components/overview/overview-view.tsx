"use client";

import * as React from "react";
import { ArrowRightIcon, CheckCircleIcon, ChevronRightIcon } from "@heroicons/react/20/solid";
import { useInView } from "motion/react";
import { useFormatter, useTranslations } from "next-intl";
import { EventRow } from "@/components/console/event-row";
import { EventSheet } from "@/components/console/event-sheet";
import { ForecastChart } from "@/components/console/forecast-chart";
import { SeverityDot } from "@/components/console/status-badges";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { dataSource } from "@/lib/data";

const DAY_MS = 86_400_000;
const PRIORITY = { high: 0, medium: 1, low: 2 };
const PEAK_TIME = {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
} as const;

export function OverviewView() {
  const t = useTranslations("pages.overview");
  const common = useTranslations("common");
  const alertsCopy = useTranslations("alertsData");
  const eventsCopy = useTranslations("eventsData");
  const format = useFormatter();
  const { queryContext } = useDemoReplay();
  const [selectedEventId, setSelectedEventId] = React.useState<string | null>(null);
  const detailsRef = React.useRef<HTMLDivElement>(null);
  const detailsInView = useInView(detailsRef, { once: true, amount: "some" });

  const forecast = React.useMemo(() => dataSource.getOverviewForecast(queryContext, "24h"), [queryContext]);
  const events = React.useMemo(() => dataSource.getEvents(queryContext), [queryContext]);
  const activeAlerts = React.useMemo(
    () => dataSource.getAlerts(queryContext)
      .filter((alert) => alert.status === "active")
      .sort((a, b) => PRIORITY[a.severity] - PRIORITY[b.severity] || a.peakAt.localeCompare(b.peakAt)),
    [queryContext]
  );
  const featured = activeAlerts[0];
  const pendingCount = events.filter((event) => event.status === "pending_approval").length;
  const now = Date.parse(forecast.nowIso);
  const relatedEvent = featured ? events.find((event) => event.id === featured.eventId) : undefined;
  const nextEvent = events
    .filter((event) => Date.parse(event.startAt) >= now && Date.parse(event.startAt) <= now + 7 * DAY_MS)
    .sort((a, b) => a.startAt.localeCompare(b.startAt))[0];
  const eventToShow = relatedEvent ?? nextEvent;
  const selectedEvent = events.find((event) => event.id === selectedEventId) ?? null;
  const number = (value: number) => format.number(value, { notation: "compact", maximumFractionDigits: 2 });

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-[28px] font-bold tracking-tight">{t("title")}</h1>

      <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-6">
        {featured ? (
          <>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <SeverityDot severity={featured.severity} />
                {common("status.expectedPeak")}
              </div>
              <h2 className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-2xl font-semibold tracking-tight sm:text-3xl">
                {common(`channels.${featured.channel}`)}
                <time dateTime={featured.peakAt} className="text-base font-medium tracking-normal tabular-nums text-muted-foreground sm:text-lg">
                  {format.dateTime(new Date(featured.peakAt), PEAK_TIME)}
                </time>
              </h2>
              <p className="text-sm text-muted-foreground">
                {t("peakEstimate", {
                  event: eventsCopy(featured.eventTitleKey),
                  volume: number(featured.forecastVolume),
                  threshold: number(featured.thresholdValue),
                })}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-t border-border pt-3">
              <p className="max-w-2xl text-sm font-medium leading-relaxed">
                {alertsCopy(featured.suggestedActionKey)}
              </p>
              <Button asChild size="lg" className="star-action">
                <Link href={`/forecasts?channel=${featured.channel}&horizon=${featured.horizon}`}>
                  {common("actions.inspectPeak")}
                  <ArrowRightIcon data-icon="inline-end" />
                </Link>
              </Button>
            </div>
          </>
        ) : (
          <h2 className="flex items-center gap-2 text-xl font-semibold">
            <CheckCircleIcon aria-hidden="true" className="size-5 shrink-0 text-status-ok" />
            {t("noActiveAlerts")}
          </h2>
        )}
      </section>

      <dl className="grid grid-cols-3 gap-3 border-b border-border pb-5 sm:gap-6">
        <div className="min-w-0">
          <dt className="min-h-8 text-xs leading-tight text-muted-foreground sm:min-h-0 sm:text-sm">{t("kpi.forecastVolume")}</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums sm:text-3xl" title={format.number(forecast.summary.totalForecast)}>
            {number(forecast.summary.totalForecast)}
          </dd>
          <dd className="text-xs tabular-nums text-muted-foreground">
            {t("forecastVsUsual", { change: format.number(forecast.summary.deltaPct / 100, { style: "percent", signDisplay: "exceptZero" }) })}
          </dd>
        </div>
        {[
          { href: "/alerts", label: t("activeAlerts"), count: activeAlerts.length },
          { href: "/events?status=pending", label: t("kpi.pendingEvents"), count: pendingCount },
        ].map(({ href, label, count }) => (
          <div key={href} className="relative min-w-0 rounded-sm">
            <dt className="min-h-8 text-xs leading-tight sm:min-h-0 sm:text-sm">
              <Link
                href={href}
                className="font-medium underline decoration-border underline-offset-4 hover:decoration-foreground after:absolute after:inset-0 after:rounded-sm focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
              >
                {label}
                <ChevronRightIcon aria-hidden="true" className="ml-0.5 inline size-3 align-text-bottom text-muted-foreground" />
              </Link>
            </dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums sm:text-3xl">{format.number(count)}</dd>
          </div>
        ))}
      </dl>

      <div ref={detailsRef} className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" data-scroll-enter={detailsInView}>
        <section className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">{t("chartTitle")}</h2>
            <Button asChild variant="ghost" size="sm">
              <Link href="/forecasts?horizon=24h">{t("viewForecast")}</Link>
            </Button>
          </div>
          <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="w-3 border-t-2 border-foreground" />{common("chart.actual")}</span>
            <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="w-3 border-t-2 border-dashed border-muted-foreground" />{common("chart.forecast")}</span>
            <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-sm border border-brand-primary/35 bg-brand-tint" />{common("chart.peakZone")}</span>
          </div>
          <ForecastChart
            series={forecast.series}
            granularity="hourly"
            nowIso={forecast.nowIso}
            thresholdValue={forecast.thresholdValue}
            events={events}
            height={260}
            onSelectEvent={setSelectedEventId}
          />
          {forecast.summary.eventDayAccuracyPct !== undefined && (
            <p className="mt-3 text-sm tabular-nums text-muted-foreground">
              {t("eventDayBanner", { pct: forecast.summary.eventDayAccuracyPct })}
            </p>
          )}
        </section>
        <section>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">{t(relatedEvent ? "associatedEvent" : "upcomingTitle")}</h2>
            <Button asChild variant="ghost" size="sm">
              <Link href="/events">{t("viewAllEvents")}</Link>
            </Button>
          </div>
          {eventToShow ? (
            <EventRow event={eventToShow} onSelect={() => setSelectedEventId(eventToShow.id)} />
          ) : (
            <p className="text-sm text-muted-foreground">{t("noUpcomingEvents")}</p>
          )}
        </section>
      </div>

      <EventSheet event={selectedEvent} open={selectedEvent !== null} onOpenChange={(open) => {
        if (!open) setSelectedEventId(null);
      }} />
    </div>
  );
}
