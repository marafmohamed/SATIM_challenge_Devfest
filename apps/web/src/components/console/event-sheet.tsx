"use client";

import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { dataSource, type EventItem } from "@/lib/data";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { CategoryIcon } from "./icons";
import { ChannelPill, ConfidenceMark, StatusBadge } from "./status-badges";
import { ForecastChart } from "./forecast-chart";

interface EventSheetProps {
  event: EventItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function EventSheet({ event, open, onOpenChange }: EventSheetProps) {
  const tEvents = useTranslations("eventsData");
  const tCommon = useTranslations("common");
  const tSheet = useTranslations("eventSheet");
  const format = useFormatter();
  const { queryContext, approveEvent } = useDemoReplay();

  const impact = React.useMemo(() => {
    if (!event) return null;
    return dataSource.getEventImpact(queryContext, event.id);
  }, [event, queryContext]);

  if (!event) return null;

  const start = new Date(event.startAt);
  const end = new Date(event.endAt);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-[480px]"
      >
        <SheetHeader className="border-b border-border px-6 py-5">
          <div className="flex items-center gap-2">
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
            {tEvents(event.titleKey)}
          </SheetTitle>
          <SheetDescription className="text-[13px] leading-relaxed text-muted-foreground">
            {tEvents(event.descriptionKey)}
          </SheetDescription>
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
                  timeZone: "UTC",
                })}
                {" – "}
                {format.dateTime(end, {
                  hour: "2-digit",
                  minute: "2-digit",
                  timeZone: "UTC",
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
                {tCommon(`impact.${event.expectedImpact}`)}
              </dt>
              <dd className="mt-1.5 flex items-center gap-1.5 font-medium text-foreground">
                <ConfidenceMark confidence={event.confidence} />
                {tCommon(`confidence.${event.confidence}`)}
              </dd>
            </div>
          </dl>

          <Separator />

          {/* Estimated impact + mini with/without preview */}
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
              <div className="mt-1">
                <ForecastChart
                  series={impact.series}
                  granularity="hourly"
                  compareWithoutEvent
                  height={165}
                />
              </div>
            )}
          </div>

          <Separator />

          {/* Audit history timeline */}
          <div className="flex flex-col gap-3">
            <h4 className="text-xs font-semibold text-foreground">
              {tSheet("historyTitle")}
            </h4>
            <ol className="flex flex-col gap-3.5 border-l border-border pl-4">
              {event.history.map((item) => (
                <li key={item.id} className="relative flex flex-col gap-0.5">
                  <span
                    aria-hidden="true"
                    className="absolute -left-[21px] top-1.5 size-2 rounded-full bg-foreground/70 ring-4 ring-background"
                  />
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-xs font-medium text-foreground">
                      {tEvents(`history.${item.action}`)} ·{" "}
                      <span className="font-mono text-[11px] font-normal text-muted-foreground">
                        {item.actorEmail}
                      </span>
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                      {format.dateTime(new Date(item.timestamp), {
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                        timeZone: "UTC",
                      })}
                    </span>
                  </div>
                  {item.commentKey && (
                    <p className="text-xs text-muted-foreground">
                      {tEvents(`history.${item.commentKey}`)}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          </div>
        </div>

        {event.status === "pending_approval" && (
          <div className="border-t border-border bg-surface-subtle/60 px-6 py-4">
            <Button
              className="w-full bg-brand-primary text-white hover:bg-brand-dark"
              onClick={() => {
                approveEvent(event.id);
                toast.success(tCommon("toasts.eventApproved"));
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
