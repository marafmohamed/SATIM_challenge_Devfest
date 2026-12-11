"use client";

import * as React from "react";
import { ChevronDownIcon } from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Link, useRouter } from "@/i18n/navigation";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  dataSource,
  getDemoStepMeta,
  isActiveAlert,
  resolveEventDescription,
  resolveEventTitle,
  type EventImpactDetail,
  type EventItem,
} from "@/lib/data";
import { BANK_PAGE_ROUTES } from "@/lib/bank-routes";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { CategoryIcon } from "./icons";
import { ChannelPill, ConfidenceMark, SeverityDot, StatusBadge } from "./status-badges";
import { EventComparisonLegend, ForecastChart } from "./forecast-chart";
import { ExpandableText } from "./expandable-text";
import { PAYMENT_TIME_ZONE, paymentDate } from "@/lib/payment-time";

interface EventSheetProps {
  event: EventItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function getImpactComparison(impact: EventImpactDetail) {
  const start = Date.parse(impact.event.startAt);
  const end = Date.parse(impact.event.endAt);
  let comparison: { timestamp: string; forecast: number; baseline: number } | undefined;
  let largestIncrease = -Infinity;

  for (const { timestamp, forecast, withoutEvent } of impact.series) {
    const time = Date.parse(timestamp);
    if (withoutEvent === undefined || time < start || time >= end) continue;
    const increase = forecast - withoutEvent;
    if (increase <= largestIncrease) continue;
    largestIncrease = increase;
    comparison = { timestamp, forecast, baseline: withoutEvent };
  }
  return comparison;
}

export function EventSheet({ event, open, onOpenChange }: EventSheetProps) {
  const tEvents = useTranslations("eventsData");
  const tCommon = useTranslations("common");
  const tSheet = useTranslations("eventSheet");
  const tBank = useTranslations("pages.bankSpace");
  const tAlerts = useTranslations("pages.alerts");
  const tAlertContent = useTranslations("alertsData");
  const format = useFormatter();
  const router = useRouter();
  const { queryContext, approveEvent } = useDemoReplay();
  const { account } = useDemoSession();
  const isOperator = account.role === "OPERATOR";
  const showImpact = !event?.sharedOnly && (isOperator || event?.status === "approved");

  const impact = React.useMemo(() => {
    if (!event || !showImpact) return null;
    return dataSource.getEventImpact(queryContext, event.id);
  }, [event, queryContext, showImpact]);

  const linkedAlerts = React.useMemo(() => {
    if (!event || isOperator) return [];
    const nowIso = getDemoStepMeta(queryContext.demoStep).nowIso;
    return dataSource.getAlerts(queryContext)
      .filter((alert) => alert.eventId === event.id && isActiveAlert(alert, nowIso))
      .sort((a, b) => a.peakAt.localeCompare(b.peakAt));
  }, [event, isOperator, queryContext]);

  if (!event) return null;

  const start = new Date(event.startAt);
  const end = new Date(event.endAt);
  const spansDays = paymentDate(start) !== paymentDate(end);
  const history = [...event.history].sort(
    (a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)
  );
  const review = account.bankId && event.bankId === account.bankId
    ? history.find((item) => item.action === "rejected" || item.action === "approved")
    : undefined;
  const comparison = !isOperator && impact && linkedAlerts.length === 0
    ? getImpactComparison(impact)
    : undefined;
  const formatHour = (timestamp: string) => format.dateTime(new Date(timestamp), {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: PAYMENT_TIME_ZONE,
  });

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        aria-describedby={undefined}
        className="sm:max-w-[496px]"
      >
        <SheetHeader className="border-b border-border px-6 py-5">
          <div className="flex items-center gap-2 pr-7">
            <CategoryIcon
              category={event.category}
              className="size-4 text-muted-foreground"
            />
            <span className="text-xs font-medium text-muted-foreground">
              {tCommon(`categories.${event.category}`)}
            </span>
            <StatusBadge status={event.status} className="ml-auto" />
          </div>
          <SheetTitle className="mt-1 text-lg font-semibold tracking-tight text-foreground">
            {resolveEventTitle(event, tEvents)}
          </SheetTitle>
          <ExpandableText
            key={event.id}
            text={resolveEventDescription(event, tEvents)}
            className="text-[13px] text-muted-foreground"
          />
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-6 px-6 py-5">
          {/* Key metadata grid */}
          <dl className="grid grid-cols-2 gap-y-4 gap-x-6 text-xs">
            <div>
              <dt className="text-muted-foreground">{tSheet("schedule")}</dt>
              <dd className="mt-1 font-medium text-foreground tabular-nums">
                {format.dateTime(start, {
                  day: "2-digit",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                  timeZone: PAYMENT_TIME_ZONE,
                })}
                {" – "}
                {format.dateTime(end, {
                  ...(spansDays ? { day: "2-digit", month: "short" } : {}),
                  hour: "2-digit",
                  minute: "2-digit",
                  timeZone: PAYMENT_TIME_ZONE,
                  timeZoneName: "short",
                })}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{tSheet("source")}</dt>
              <dd className="mt-1 font-medium text-foreground">
                {event.bankId
                  ? tCommon(`banks.${event.bankId}`)
                  : tCommon("banks.global")}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">
                {tSheet("affectedChannels")}
              </dt>
              <dd className="mt-1.5 flex flex-wrap gap-1.5">
                {event.channels.map((ch) => (
                  <ChannelPill
                    key={ch}
                    channel={ch}
                    highlight={event.linkedToPeak && ch === event.channels[0]}
                  />
                ))}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">
                {tSheet("confidence")}
              </dt>
              <dd className="mt-1.5 flex items-center gap-1.5 font-medium text-foreground">
                <ConfidenceMark confidence={event.confidence} />
                {tCommon(`confidence.${event.confidence}`)}
              </dd>
            </div>
          </dl>

          {review && (review.customComment || review.commentKey) && (
            <div className="rounded-lg border border-border bg-surface-subtle p-3">
              <p className="mb-1 text-xs font-semibold">{tBank("reviewFeedback")}</p>
              <ExpandableText
                text={review.customComment ?? tEvents(`history.${review.commentKey}`)}
                className="text-sm text-muted-foreground"
              />
            </div>
          )}

          {showImpact && <>
            <Separator />
            <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              {tSheet("estimatedEffect")}
            </span>
            <div className="flex items-baseline gap-2.5">
              <span className="text-2xl font-bold text-brand-primary tabular-nums">
                +{event.estimatedLiftPct}%
              </span>
              <span className="text-xs text-muted-foreground">
                {tSheet("rangeNote", {
                  low: event.liftRangeLowPct,
                  high: event.liftRangeHighPct,
                })}
              </span>
            </div>
            {impact && isOperator && (
              <div className="mt-2">
                <EventComparisonLegend />
                <ForecastChart
                  series={impact.series}
                  granularity="hourly"
                  compareWithoutEvent
                  enableZoom={false}
                  height={165}
                />
              </div>
            )}
            {impact && comparison && (
              <div className="mt-1 rounded-lg border border-border bg-surface-subtle/60 px-3 py-3 sm:px-4">
                <p className="text-sm font-medium text-foreground">{tSheet("largestHourlyIncrease")}</p>
                <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
                  <span>{tCommon(`channels.${impact.primaryChannel}`)}</span>
                  <time dateTime={comparison.timestamp} className="tabular-nums">{formatHour(comparison.timestamp)}</time>
                </p>
                <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-border pt-3">
                  <div>
                    <dt className="text-xs text-muted-foreground">{tCommon("chart.withoutEvent")}</dt>
                    <dd className="mt-0.5 font-semibold tabular-nums text-foreground">{format.number(comparison.baseline)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">{tCommon("chart.withEvent")}</dt>
                    <dd className="mt-0.5 font-semibold tabular-nums text-foreground">{format.number(comparison.forecast)}</dd>
                  </div>
                </dl>
              </div>
            )}
            </div>
          </>}

          {linkedAlerts.length > 0 && (
            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">{tSheet("linkedAlerts")}</h3>
              <div className="divide-y divide-border rounded-lg border border-border">
                {linkedAlerts.map((alert) => (
                  <Collapsible key={alert.id} className="px-3">
                    <CollapsibleTrigger className="group/peak flex w-full items-start justify-between gap-3 rounded-sm py-3 text-left focus-visible:outline-2 focus-visible:outline-ring">
                      <span className="flex min-w-0 flex-col gap-1">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold">
                          {tCommon(`channels.${alert.channel}`)}
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                            <SeverityDot severity={alert.severity} />
                            {tAlerts("priorityLevel", { level: alert.severity })}
                          </span>
                        </span>
                        <time dateTime={alert.peakAt} className="text-xs tabular-nums text-muted-foreground">{formatHour(alert.peakAt)}</time>
                        <span className="flex flex-wrap gap-x-2 gap-y-1 text-xs tabular-nums text-muted-foreground">
                          <span>{tAlerts("bar.forecast", { volume: format.number(alert.forecastVolume) })}</span>
                          <span>{tAlerts("bar.threshold", { threshold: format.number(alert.thresholdValue) })}</span>
                        </span>
                      </span>
                      <ChevronDownIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground motion-safe:transition-transform group-aria-expanded/peak:rotate-180" />
                    </CollapsibleTrigger>
                    <CollapsibleContent className="flex flex-col items-start gap-2 border-t border-border pb-3 pt-2">
                      <p className="text-sm leading-relaxed text-foreground">{tAlertContent(alert.suggestedActionKey)}</p>
                      <Button asChild variant="outline" size="sm">
                        <Link href={`${BANK_PAGE_ROUTES["/alerts"]}#${alert.id}`} onClick={() => onOpenChange(false)}>
                          {tSheet("viewAlert")}
                        </Link>
                      </Button>
                    </CollapsibleContent>
                  </Collapsible>
                ))}
              </div>
            </section>
          )}

          {!event.sharedOnly && <>
            <Separator />
            <details key={event.id} className="group/audit">
            <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 rounded-md px-2 text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
              {tSheet("historyTitle")}
              <ChevronDownIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground group-open/audit:rotate-180"
              />
            </summary>
            {history.length ? (
              <ol className="mt-2 divide-y divide-border px-2">
                {history.map((item) => (
                  <li key={item.id} className="flex flex-col gap-1 py-3 first:pt-1 last:pb-0">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                      <span className="font-medium text-foreground">
                        {tEvents(`history.${item.action}`)}
                      </span>
                      <time dateTime={item.timestamp} className="text-xs tabular-nums text-muted-foreground">
                        {format.dateTime(new Date(item.timestamp), {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZone: PAYMENT_TIME_ZONE,
                          timeZoneName: "short",
                        })}
                      </time>
                    </div>
                    <p className="wrap-anywhere text-xs text-muted-foreground">
                      {item.actorEmail}
                    </p>
                    {(item.customComment || item.commentKey) && (
                      <ExpandableText
                        text={
                          item.customComment ??
                          tEvents(`history.${item.commentKey}`)
                        }
                        className="mt-0.5 text-[13px] text-foreground"
                      />
                    )}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-2 px-2 text-sm text-muted-foreground">{tSheet("historyEmpty")}</p>
            )}
            </details>
          </>}
        </div>

        {event.status === "pending_approval" && account.role === "OPERATOR" && (
          <div className="border-t border-border bg-surface-subtle/60 px-6 py-4">
            <Button
              className="star-action w-full"
              onClick={() => {
                approveEvent(event.id);
                const primaryChannel = event.channels[0] ?? "all";
                toast.success(tCommon("toasts.eventApproved"), {
                  action: {
                    label: tCommon("actions.viewForecast"),
                    onClick: () =>
                      router.push(
                        `/forecasts?channel=${primaryChannel}&horizon=24h`
                      ),
                  },
                });
              }}
            >
              {tCommon("actions.approveEvent")}
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
