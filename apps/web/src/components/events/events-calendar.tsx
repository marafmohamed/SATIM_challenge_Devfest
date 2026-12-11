"use client";

import * as React from "react";
import FullCalendar, {
  type DayCellInfo,
  type EventDisplayInfo,
  type EventInput,
} from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import monarchTheme from "@fullcalendar/react/themes/monarch";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/monarch/theme.css";
import "@fullcalendar/react/themes/monarch/palettes/red.css";
import { useLocale, useTranslations } from "next-intl";
import {
  resolveEventTitle,
  type DailyTimelinePoint,
  type EventItem,
} from "@/lib/data";
import { CategoryIcon } from "@/components/console/icons";
import { ConfidenceMark } from "@/components/console/status-badges";
import { cn } from "@/lib/utils";

interface EventsCalendarProps {
  events: EventItem[];
  timeline: DailyTimelinePoint[];
  onSelectEvent: (eventId: string) => void;
  className?: string;
}

export function EventsCalendar({
  events,
  timeline,
  onSelectEvent,
  className,
}: EventsCalendarProps) {
  const locale = useLocale();
  const t = useTranslations("pages.events.calendar");
  const tEvents = useTranslations("eventsData");

  // Map YYYY-MM-DD -> load tier so day cells subtly act as a volume load map
  const loadByDate = React.useMemo(() => {
    const map = new Map<string, "high" | "med">();
    for (const pt of timeline) {
      if (pt.isPeak) {
        map.set(pt.date, "high");
      } else if (pt.forecast >= pt.threshold * 0.84) {
        map.set(pt.date, "med");
      }
    }
    return map;
  }, [timeline]);

  const calendarEvents = React.useMemo<EventInput[]>(() => {
    return events
      .filter((e) => e.status !== "rejected")
      .map((evt) => ({
        id: evt.id,
        title: resolveEventTitle(evt, tEvents),
        start: evt.startAt.slice(0, 10),
        end: evt.endAt.slice(0, 10),
        allDay: true,
        extendedProps: { item: evt },
      }));
  }, [events, tEvents]);

  function renderEventContent(arg: EventDisplayInfo) {
    const evt = arg.event.extendedProps.item as EventItem | undefined;
    if (!evt) return null;

    const isPending = evt.status === "pending_approval";
    const isProposed = evt.confidence === "proposed" || isPending;

    return (
      <div
        className={cn(
          "flex w-full cursor-pointer items-center gap-1.5 overflow-hidden rounded-md border px-1.5 py-1 text-[11px] font-medium transition-colors",
          isProposed
            ? "border-dashed border-amber-400/80 bg-amber-50/70 text-foreground"
            : evt.linkedToPeak
              ? "border-brand-primary/30 bg-brand-tint/80 text-foreground"
              : "border-border bg-surface-subtle text-foreground"
        )}
      >
        {evt.linkedToPeak && (
          <span
            aria-hidden="true"
            className="size-1.5 shrink-0 rounded-full bg-brand-primary"
          />
        )}
        <CategoryIcon
          category={evt.category}
          className={cn(
            "size-3 shrink-0",
            evt.linkedToPeak ? "text-brand-primary" : "text-muted-foreground"
          )}
        />
        <span className="truncate">{arg.event.title}</span>
        <ConfidenceMark
          confidence={evt.confidence}
          className="ml-auto shrink-0"
        />
      </div>
    );
  }

  return (
    <div
      className={cn(
        "satim-calendar flex flex-col gap-4 rounded-xl border border-border bg-card p-5",
        className
      )}
    >
      <FullCalendar
        plugins={[monarchTheme, dayGridPlugin]}
        initialView="dayGridMonth"
        initialDate="2026-12-01"
        locale={locale}
        firstDay={0}
        height="auto"
        dayMaxEvents={3}
        headerToolbar={{
          left: "title",
          center: "",
          right: "today prev,next",
        }}
        events={calendarEvents}
        eventContent={renderEventContent}
        eventClick={(info) => {
          info.jsEvent.preventDefault();
          onSelectEvent(info.event.id);
        }}
        dayCellClass={(arg: DayCellInfo) => {
          const y = arg.date.getFullYear();
          const m = String(arg.date.getMonth() + 1).padStart(2, "0");
          const d = String(arg.date.getDate()).padStart(2, "0");
          const tier = loadByDate.get(`${y}-${m}-${d}`);
          if (tier === "high") return "satim-day-load-high";
          if (tier === "med") return "satim-day-load-med";
          return "";
        }}
      />

      {/* Quiet single-line calendar legend */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border pt-3 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <ConfidenceMark confidence="confirmed" />
          {t("legendConfirmed")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <ConfidenceMark confidence="estimated" />
          {t("legendEstimated")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <ConfidenceMark confidence="proposed" />
          {t("legendProposed")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-brand-primary" />
          {t("legendPeak")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-3 rounded-xs bg-brand-tint ring-1 ring-brand-primary/25" />
          {t("legendLoad")}
        </span>
      </div>
    </div>
  );
}
