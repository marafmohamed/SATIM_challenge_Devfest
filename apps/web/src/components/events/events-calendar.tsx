"use client";

import * as React from "react";
import FullCalendar, {
  type CalendarRef,
  type DayCellInfo,
  type EventDisplayInfo,
  type EventInput,
} from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import interactionPlugin from "@fullcalendar/react/interaction";
import monarchTheme from "@fullcalendar/react/themes/monarch";
import frenchLocale from "@fullcalendar/react/locales/fr";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/monarch/theme.css";
import "@fullcalendar/react/themes/monarch/palettes/red.css";
import { ChevronLeftIcon, ChevronRightIcon } from "@heroicons/react/20/solid";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import {
  resolveEventTitle,
  type DailyTimelinePoint,
  type EventItem,
} from "@/lib/data";
import { CategoryIcon } from "@/components/console/icons";
import { ConfidenceMark } from "@/components/console/status-badges";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { paymentDate } from "@/lib/payment-time";
import { EventRow } from "@/components/console/event-row";

interface EventsCalendarProps {
  events: EventItem[];
  timeline?: DailyTimelinePoint[];
  activeAlertEventIds?: ReadonlySet<string>;
  nowIso: string;
  onSelectEvent: (eventId: string) => void;
  onSelectDate?: (dateKey: string) => void;
  toolbarFilters?: React.ReactNode;
  className?: string;
  mobileAgenda?: boolean;
}

const DAY_MS = 86_400_000;

function exclusiveCalendarEnd(endAt: string) {
  const localMidnight = Date.parse(`${paymentDate(endAt)}T00:00:00+01:00`);
  if (Date.parse(endAt) === localMidnight) return paymentDate(endAt);
  return new Date(localMidnight + DAY_MS + 3_600_000)
    .toISOString()
    .slice(0, 10);
}

export function EventsCalendar({
  events,
  timeline,
  activeAlertEventIds,
  nowIso,
  onSelectEvent,
  onSelectDate,
  toolbarFilters,
  className,
  mobileAgenda = false,
}: EventsCalendarProps) {
  const locale = useLocale();
  const format = useFormatter();
  const t = useTranslations("pages.events.calendar");
  const tEvents = useTranslations("eventsData");
  const tBank = useTranslations("pages.bankSpace");
  const calendar = React.useRef<CalendarRef>(null);
  const today = paymentDate(nowIso);
  const [month, setMonth] = React.useState(today);
  const demoMonth = today.slice(0, 7);

  const activeYear = Number(month.slice(0, 4));
  const activeMonthIndex = Number(month.slice(5, 7)) - 1; // 0..11

  // Dynamically derive selectable year range from current year, timeline, and events
  const availableYears = React.useMemo(() => {
    const baseYear = Number(today.slice(0, 4));
    const years = new Set<number>([
      baseYear - 2,
      baseYear - 1,
      baseYear,
      baseYear + 1,
      activeYear,
    ]);
    for (const pt of timeline ?? []) {
      const y = Number(pt.date.slice(0, 4));
      if (Number.isFinite(y)) years.add(y);
    }
    for (const evt of events) {
      const y = Number(paymentDate(evt.startAt).slice(0, 4));
      if (Number.isFinite(y)) years.add(y);
    }
    return Array.from(years).sort((a, b) => a - b);
  }, [today, timeline, events, activeYear]);

  const monthOptions = React.useMemo(
    () =>
      Array.from({ length: 12 }, (_, idx) => ({
        value: String(idx),
        label: format.dateTime(new Date(Date.UTC(2026, idx, 15)), {
          month: "long",
          timeZone: "UTC",
        }),
      })),
    [format]
  );

  function jumpTo(year: number, monthIndex: number) {
    const m = String(monthIndex + 1).padStart(2, "0");
    const target = `${year}-${m}-01`;
    setMonth(target);
    calendar.current?.getApi().gotoDate(target);
  }

  // Map YYYY-MM-DD -> load tier so day cells subtly act as a volume load map
  const loadByDate = React.useMemo(() => {
    const map = new Map<string, "high" | "med">();
    for (const pt of timeline ?? []) {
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
      .filter((e) => e.status !== "rejected" && e.status !== "withdrawn")
      .map((evt) => ({
        id: evt.id,
        title: resolveEventTitle(evt, tEvents),
        start: paymentDate(evt.startAt),
        end: exclusiveCalendarEnd(evt.endAt),
        allDay: true,
        extendedProps: { item: evt },
      }));
  }, [events, tEvents]);

  const monthKey = month.slice(0, 7);
  const visibleAgenda = mobileAgenda
    ? events
        .filter(
          (event) =>
            event.status !== "rejected" &&
            event.status !== "withdrawn" &&
            paymentDate(event.startAt).slice(0, 7) <= monthKey &&
            exclusiveCalendarEnd(event.endAt) > `${monthKey}-01`
        )
        .sort((a, b) => a.startAt.localeCompare(b.startAt))
    : [];

  function renderEventContent(arg: EventDisplayInfo) {
    const evt = arg.event.extendedProps.item as EventItem | undefined;
    if (!evt) return null;
    const hasPeak = activeAlertEventIds?.has(evt.id) ?? evt.linkedToPeak;
    const peakLabel = activeAlertEventIds?.has(evt.id)
      ? t("eventWithAlert", { event: arg.event.title })
      : arg.event.title;

    const isPending = evt.status === "pending_approval";
    const isProposed = evt.confidence === "proposed" || isPending;

    const chipStyle = isProposed
      ? "border-dashed border-amber-400/90 bg-amber-50 text-amber-950 dark:border-amber-400/50 dark:bg-amber-500/15 dark:text-amber-200"
      : hasPeak
        ? "border-brand-primary/40 bg-white text-foreground shadow-2xs dark:bg-card"
        : "border-border/90 bg-white text-foreground dark:bg-card";

    return (
      <div
        title={activeAlertEventIds ? peakLabel : undefined}
        className={cn(
          "flex min-h-5 w-full cursor-pointer items-center justify-center gap-1 overflow-hidden rounded-sm border px-0.5 text-[11px] leading-tight font-medium transition-colors hover:border-foreground/35 sm:justify-start sm:px-1.5",
          chipStyle
        )}
      >
        {hasPeak && (
          <span
            aria-hidden="true"
            className="hidden size-1.5 shrink-0 rounded-full bg-brand-primary sm:block"
          />
        )}
        <CategoryIcon
          category={evt.category}
          colored
          className="size-3 shrink-0"
        />
        <span
          aria-hidden={activeAlertEventIds ? true : undefined}
          className="hidden truncate sm:inline"
        >
          {arg.event.title}
        </span>
        {activeAlertEventIds && <span className="sr-only">{peakLabel}</span>}
        <ConfidenceMark
          confidence={evt.confidence}
          className="ml-auto hidden shrink-0 lg:inline-block"
        />
      </div>
    );
  }

  return (
    <section
      className={cn("satim-calendar flex min-w-0 flex-col gap-3", className)}
    >
      {/* Unified filter bar + dynamic Month/Year controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        {toolbarFilters}

        {/* Dynamic Month + Year selector + steppers */}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Select
            value={String(activeMonthIndex)}
            onValueChange={(v) => jumpTo(activeYear, Number(v))}
          >
            <SelectTrigger
              aria-label={t("selectMonth")}
              className="h-9 min-w-[132px] rounded-md border-border/80 bg-card px-2.5 text-xs font-medium capitalize shadow-none hover:bg-surface-subtle"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              <SelectGroup>
                {monthOptions.map((opt) => (
                  <SelectItem
                    key={opt.value}
                    value={opt.value}
                    className="capitalize"
                  >
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>

          <Select
            value={String(activeYear)}
            onValueChange={(v) => jumpTo(Number(v), activeMonthIndex)}
          >
            <SelectTrigger
              aria-label={t("selectYear")}
              className="h-9 w-[84px] rounded-md border-border/80 bg-card px-2.5 font-mono text-xs font-medium tabular-nums shadow-none hover:bg-surface-subtle"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              <SelectGroup>
                {availableYears.map((yr) => (
                  <SelectItem
                    key={yr}
                    value={String(yr)}
                    className="font-mono tabular-nums"
                  >
                    {yr}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>

          <div className="inline-flex items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              className="size-9 bg-card shadow-none"
              aria-label={t("previousMonth")}
              onClick={() => calendar.current?.getApi().prev()}
            >
              <ChevronLeftIcon className="size-4" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              className="size-9 bg-card shadow-none"
              aria-label={t("nextMonth")}
              onClick={() => calendar.current?.getApi().next()}
            >
              <ChevronRightIcon className="size-4" />
            </Button>
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className={cn(
              "h-9 bg-card text-xs shadow-none",
              mobileAgenda && monthKey === demoMonth && "max-sm:hidden"
            )}
            disabled={month.slice(0, 7) === demoMonth}
            onClick={() => calendar.current?.getApi().gotoDate(today)}
          >
            {t("currentMonth")}
          </Button>
        </div>
      </div>

      <div className={cn("min-w-0", mobileAgenda && "hidden sm:block")}>
        <FullCalendar
          ref={calendar}
          plugins={[monarchTheme, dayGridPlugin, interactionPlugin]}
          initialView="dayGridMonth"
          initialDate={today}
          now={today}
          timeZone="UTC"
          locale={locale === "fr" ? frenchLocale : "en"}
          firstDay={locale === "fr" ? 1 : 0}
          height="var(--satim-calendar-height)"
          expandRows
          fixedWeekCount={false}
          showNonCurrentDates={false}
          dayMaxEventRows
          dayHeaderFormat={{ weekday: "short" }}
          headerToolbar={false}
          viewClass="satim-month-grid"
          datesSet={(info) =>
            setMonth(info.view.currentStart.toISOString().slice(0, 10))
          }
          events={calendarEvents}
          eventInteractive
          eventClass="satim-month-event"
          eventColor="transparent"
          eventContent={renderEventContent}
          eventDidMount={(info) => {
            if (!activeAlertEventIds) {
              info.el.title = info.event.title;
              info.el.setAttribute("aria-label", info.event.title);
            }
          }}
          eventClick={(info) => {
            info.jsEvent.preventDefault();
            onSelectEvent(info.event.id);
          }}
          dateClick={(info) => {
            onSelectDate?.(info.dateStr.slice(0, 10));
          }}
          dayCellClass={(arg: DayCellInfo) => {
            const tier = loadByDate.get(arg.date.toISOString().slice(0, 10));
            if (tier === "high") return "satim-day-cell satim-day-load-high";
            if (tier === "med") return "satim-day-cell satim-day-load-med";
            return "satim-day-cell";
          }}
        />
      </div>

      {mobileAgenda && (
        <div className="divide-y divide-border rounded-lg border border-border bg-card sm:hidden">
          {visibleAgenda.map((event) => (
            <EventRow
              key={event.id}
              event={event}
              hasPeakAlert={activeAlertEventIds?.has(event.id)}
              onSelect={() => onSelectEvent(event.id)}
            />
          ))}
          {visibleAgenda.length === 0 && (
            <p className="p-6 text-sm text-muted-foreground">
              {tBank("emptyMonth")}
            </p>
          )}
        </div>
      )}

      {/* Quiet single-line calendar legend */}
      <div
        className={cn(
          "flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground",
          mobileAgenda && "hidden sm:flex"
        )}
      >
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-brand-primary" />
          {t("legendPeak")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-xs border border-dashed border-amber-400 bg-amber-50 dark:border-amber-400/60 dark:bg-amber-500/20" />
          {t("legendProposed")}
        </span>
        {timeline && (
          <span className="inline-flex items-center gap-1.5">
            <span className="size-3 rounded-xs bg-brand-tint ring-1 ring-brand-primary/25" />
            {t("legendLoad")}
          </span>
        )}
      </div>
    </section>
  );
}
