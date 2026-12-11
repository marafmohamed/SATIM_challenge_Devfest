"use client";

import * as React from "react";
import { ChevronDownIcon } from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { useRouter } from "@/i18n/navigation";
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
  resolveEventDescription,
  resolveEventTitle,
  type EventItem,
} from "@/lib/data";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { CategoryIcon } from "./icons";
import { ChannelPill, ConfidenceMark, StatusBadge } from "./status-badges";
import { EventComparisonLegend, ForecastChart } from "./forecast-chart";
import { ExpandableText } from "./expandable-text";
import { PAYMENT_TIME_ZONE, paymentDate } from "@/lib/payment-time";

interface EventSheetProps {
  event: EventItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function EventSheet({ event, open, onOpenChange }: EventSheetProps) {
  const tEvents = useTranslations("eventsData");
  const tCommon = useTranslations("common");
  const tSheet = useTranslations("eventSheet");
  const tBank = useTranslations("pages.bankSpace");
  const format = useFormatter();
  const router = useRouter();
  const { queryContext, approveEvent } = useDemoReplay();
  const { account } = useDemoSession();
  const showImpact = !event?.sharedOnly && (account.role === "OPERATOR" || event?.status === "approved");

  const impact = React.useMemo(() => {
    if (!event || !showImpact) return null;
    return dataSource.getEventImpact(queryContext, event.id);
  }, [event, queryContext, showImpact]);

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
            {impact && (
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
            </div>
          </>}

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
