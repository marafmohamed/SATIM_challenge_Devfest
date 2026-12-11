"use client";

import { ArrowRightIcon } from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { resolveEventTitle, type EventItem } from "@/lib/data";
import { CategoryIcon } from "./icons";
import { StatusBadge } from "./status-badges";

export function EventRow({ event, onSelect, timestamp, hasPeakAlert }: {
  event: EventItem;
  onSelect: () => void;
  timestamp?: string;
  hasPeakAlert?: boolean;
}) {
  const format = useFormatter();
  const tEvents = useTranslations("eventsData");
  const t = useTranslations("common");

  return (
    <Button
      type="button"
      aria-haspopup="dialog"
      variant="ghost"
      onClick={onSelect}
      className="event-row group/event h-auto min-h-16 w-full justify-start gap-3 whitespace-normal border-border px-3 py-3 text-left"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
        <CategoryIcon category={event.category} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">
          {resolveEventTitle(event, tEvents)}
        </span>
        <span className="block text-xs font-normal tabular-nums text-muted-foreground">
          <time dateTime={timestamp ?? event.startAt}>
            {format.dateTime(new Date(timestamp ?? event.startAt), {
              day: "numeric",
              month: "short",
              timeZone: "Africa/Algiers",
            })}
          </time>
          {" · "}
          {t(`banks.${event.bankId ?? "global"}`)}
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
          <StatusBadge status={event.status} />
          {hasPeakAlert && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-dark">
              <span className="size-1.5 rounded-full bg-brand-primary" aria-hidden="true" />
              {t("status.expectedPeak")}
            </span>
          )}
        </span>
      </span>
      <ArrowRightIcon
        aria-hidden="true"
        className="event-row-arrow shrink-0 text-muted-foreground"
      />
    </Button>
  );
}
