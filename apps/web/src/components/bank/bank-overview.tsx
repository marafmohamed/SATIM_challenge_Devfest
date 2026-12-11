"use client";

import * as React from "react";
import { ArrowRightIcon, CheckCircleIcon } from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { BANK_PAGE_ROUTES } from "@/lib/bank-routes";
import { dataSource, getDemoStepMeta, isActiveAlert } from "@/lib/data";
import { PAYMENT_TIME_ZONE } from "@/lib/payment-time";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { ChartCard } from "@/components/console/chart-card";
import { EventRow } from "@/components/console/event-row";
import { EventSheet } from "@/components/console/event-sheet";
import { ForecastChart, ForecastChartLegend } from "@/components/console/forecast-chart";
import { ChannelIcon } from "@/components/console/icons";
import { SeverityDot } from "@/components/console/status-badges";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";

const PRIORITY = { high: 0, medium: 1, low: 2 } as const;

export function BankOverview() {
  const t = useTranslations("pages.bankSpace");
  const common = useTranslations("common");
  const actions = useTranslations("alertsData");
  const format = useFormatter();
  const { account } = useDemoSession();
  const { queryContext } = useDemoReplay();
  const [selectedEventId, setSelectedEventId] = React.useState<string | null>(null);

  const forecast = React.useMemo(() => dataSource.getOverviewForecast(queryContext, "24h"), [queryContext]);
  const events = React.useMemo(() => dataSource.getEvents(queryContext), [queryContext]);
  const alerts = React.useMemo(() => dataSource.getAlerts(queryContext)
    .filter((alert) => isActiveAlert(alert, getDemoStepMeta(queryContext.demoStep).nowIso))
    .sort((a, b) => PRIORITY[a.severity] - PRIORITY[b.severity] || a.peakAt.localeCompare(b.peakAt)), [queryContext]);

  const featured = alerts[0];
  const declarations = events.filter((event) => event.bankId === account.bankId);
  const recentDeclarations = declarations.map((event) => ({
    event,
    updatedAt: event.history.reduce((latest, item) =>
      item.timestamp > latest ? item.timestamp : latest, ""),
  })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 3);
  const upcoming = events.filter((event) =>
    event.status === "approved" && event.endAt >= forecast.nowIso
    && Date.parse(event.startAt) <= Date.parse(forecast.nowIso) + 7 * 86_400_000)
    .sort((a, b) => a.startAt.localeCompare(b.startAt)).slice(0, 3);
  const selectedEvent = events.find((event) => event.id === selectedEventId) ?? null;
  const pending = declarations.filter((event) => event.status === "pending_approval").length;
  const metrics = [
    {
      label: t("next24Hours"),
      value: forecast.summary.totalForecast,
      href: BANK_PAGE_ROUTES["/forecasts"],
    },
    { label: t("activeAlerts"), value: alerts.length, href: BANK_PAGE_ROUTES["/alerts"] },
    { label: t("pendingReview"), value: pending, href: `${BANK_PAGE_ROUTES["/events"]}?status=pending` },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {featured ? (
        <section aria-labelledby="bank-priority-heading" className="grid gap-4 rounded-xl border border-border bg-card p-4 sm:p-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
          <div className="flex min-w-0 flex-col gap-2.5">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-muted-foreground">
              <SeverityDot severity={featured.severity} />
              {common("status.expectedPeak")}
            </p>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 id="bank-priority-heading" className="flex items-center gap-2 text-xl font-semibold tracking-tight sm:text-2xl">
                <ChannelIcon channel={featured.channel} className="size-5 text-brand-primary" aria-hidden="true" />
                {common(`channels.${featured.channel}`)}
              </h2>
              <time dateTime={featured.peakAt} className="text-sm font-medium text-muted-foreground tabular-nums">
                {format.dateTimeRange(new Date(featured.peakAt), new Date(Date.parse(featured.peakAt) + 3_600_000), {
                  weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: PAYMENT_TIME_ZONE,
                })}
              </time>
            </div>
            <p className="text-xs text-muted-foreground tabular-nums">
              {t("peakEstimate", { forecast: format.number(featured.forecastVolume), threshold: format.number(featured.thresholdValue) })}
            </p>
            <p className="max-w-prose text-sm text-foreground">{actions(featured.suggestedActionKey)}</p>
          </div>
          <Button asChild size="sm" variant="outline" className="w-fit">
            <Link href={`${BANK_PAGE_ROUTES["/alerts"]}#${featured.id}`}>
              {t("viewAlert")}
              <ArrowRightIcon data-icon="inline-end" aria-hidden="true" />
            </Link>
          </Button>
        </section>
      ) : (
        <section className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-4 sm:px-5">
          <CheckCircleIcon className="size-5 shrink-0 text-status-ok" aria-hidden="true" />
          <h2 className="text-sm font-semibold">{t("noActiveAlerts")}</h2>
        </section>
      )}

      <dl className="grid grid-cols-3 gap-3 border-b border-border pb-5 sm:gap-8">
        {metrics.map(({ label, value, href }) => (
          <div key={href} className="flex min-w-0 flex-col gap-1.5">
            <dt className="text-xs font-medium leading-snug text-muted-foreground sm:text-sm">
              <Link className="rounded-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring" href={href}>{label}</Link>
            </dt>
            <dd className="text-xl font-semibold tracking-tight tabular-nums sm:text-3xl">
              {format.number(value, { notation: "compact", maximumFractionDigits: 2 })}
            </dd>
          </div>
        ))}
      </dl>

      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <ChartCard
          title={t("forecastPreview")}
          legend={<ForecastChartLegend showPeakZone={false} />}
          headerActions={<Button asChild size="sm" variant="ghost"><Link href={BANK_PAGE_ROUTES["/forecasts"]}>{t("viewForecasts")}</Link></Button>}
          className="min-w-0"
        >
          <ForecastChart series={forecast.series} events={events} granularity="hourly" nowIso={forecast.nowIso}
            enableZoom={false} height={238} onSelectEvent={setSelectedEventId} />
        </ChartCard>

        <section className="flex min-w-0 flex-col self-start overflow-hidden rounded-xl border border-border bg-card" aria-labelledby="bank-event-updates-heading">
          <div className="flex flex-wrap items-center justify-between gap-1 border-b border-border px-3 py-2.5 sm:px-4">
            <h2 id="bank-event-updates-heading" className="text-sm font-semibold">
              {recentDeclarations.length ? t("recentDeclarations") : t("upcomingEvents")}
            </h2>
            <Button asChild variant="ghost" size="sm"><Link href={BANK_PAGE_ROUTES["/events"]}>{t("viewEvents")}</Link></Button>
          </div>
          {recentDeclarations.length || upcoming.length ? (
            <div className="flex flex-col divide-y divide-border">
              {(recentDeclarations.length ? recentDeclarations : upcoming.map((event) => ({ event, updatedAt: "" }))).map(({ event, updatedAt }) => (
                <EventRow key={event.id} event={event} timestamp={updatedAt || undefined} onSelect={() => setSelectedEventId(event.id)} />
              ))}
            </div>
          ) : (
            <Empty className="p-5">
              <EmptyHeader>
                <EmptyTitle>{t("noUpcomingEvents")}</EmptyTitle>
                {account.role === "BANK_ADMIN" && <EmptyDescription>{t("createInEvents")}</EmptyDescription>}
              </EmptyHeader>
            </Empty>
          )}
        </section>
      </div>

      <EventSheet event={selectedEvent} open={selectedEvent !== null} onOpenChange={(open) => { if (!open) setSelectedEventId(null); }} />
    </div>
  );
}
