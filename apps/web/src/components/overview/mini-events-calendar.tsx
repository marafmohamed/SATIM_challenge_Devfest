"use client";

import * as React from "react";
import {
  ArrowRightIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PlusIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { EventRow } from "@/components/console/event-row";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { resolveEventTitle, type EventItem } from "@/lib/data";
import { paymentDate } from "@/lib/payment-time";
import { cn } from "@/lib/utils";

interface MiniEventsCalendarProps {
  events: EventItem[];
  nowIso: string;
  defaultEvent: EventItem | undefined;
  defaultEventUpdate?: string;
  associatedEventId?: string;
  eventsHref: string;
  canCreate: boolean;
  connected?: boolean;
  onSelectEvent: (eventId: string) => void;
  onCreateEvent: () => void;
}

type DayTier = "peak" | "pending" | "holiday" | "scheduled" | null;

function dateKeyUTC(year: number, monthIndex: number, day: number) {
  const m = String(monthIndex + 1).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${year}-${m}-${d}`;
}

export function MiniEventsCalendar({
  events,
  nowIso,
  defaultEvent,
  defaultEventUpdate,
  associatedEventId,
  eventsHref,
  canCreate,
  connected = false,
  onSelectEvent,
  onCreateEvent,
}: MiniEventsCalendarProps) {
  const locale = useLocale();
  const format = useFormatter();
  const t = useTranslations("pages.overview");
  const tBank = useTranslations("pages.bankSpace");
  const tCal = useTranslations("pages.events.calendar");
  const tEvents = useTranslations("eventsData");

  const nowDateKey = paymentDate(nowIso);
  const initialDate = new Date(`${nowDateKey}T00:00:00Z`);
  const [viewYear, setViewYear] = React.useState(initialDate.getUTCFullYear());
  const [viewMonth, setViewMonth] = React.useState(initialDate.getUTCMonth());
  const [collapsed, setCollapsed] = React.useState(false);
  const [selectedDayKey, setSelectedDayKey] = React.useState<string | null>(
    null
  );

  // Sync displayed month when demo step changes year/month
  React.useEffect(() => {
    const d = new Date(`${nowDateKey}T00:00:00Z`);
    setViewYear(d.getUTCFullYear());
    setViewMonth(d.getUTCMonth());
    setSelectedDayKey(null);
  }, [nowDateKey]);

  const weekStartsMonday = locale === "fr";

  const weekdayLabels = React.useMemo(() => {
    // 2026-01-04 is Sunday, 2026-01-05 is Monday
    const baseDay = weekStartsMonday ? 5 : 4;
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 0, baseDay + i));
      return format.dateTime(d, { weekday: "narrow", timeZone: "UTC" });
    });
  }, [weekStartsMonday, format]);

  // Map YYYY-MM-DD -> events covering that day + strongest visual tier
  const dayEventsMap = React.useMemo(() => {
    const map = new Map<string, { items: EventItem[]; tier: DayTier }>();
    const active = events.filter((e) => e.status !== "rejected");

    for (const evt of active) {
      const cursor = new Date(`${paymentDate(evt.startAt)}T00:00:00Z`);
      const lastInstant = new Date(Date.parse(evt.endAt) - 1);
      const endDay = new Date(`${paymentDate(lastInstant)}T00:00:00Z`);

      while (cursor <= endDay) {
        const key = cursor.toISOString().slice(0, 10);
        const existing = map.get(key) ?? { items: [], tier: null };
        existing.items.push(evt);

        const evtTier: DayTier =
          evt.status === "pending_approval"
            ? "pending"
            : evt.linkedToPeak
              ? "peak"
              : evt.category === "eid" ||
                  evt.category === "ramadan" ||
                  evt.category === "national_holiday"
                ? "holiday"
                : "scheduled";

        const rank: Record<Exclude<DayTier, null>, number> = {
          peak: 4,
          pending: 3,
          holiday: 2,
          scheduled: 1,
        };
        if (
          !existing.tier ||
          (evtTier && rank[evtTier] > rank[existing.tier])
        ) {
          existing.tier = evtTier;
        }
        map.set(key, existing);
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }
    }
    return map;
  }, [events]);

  const calendarCells = React.useMemo(() => {
    const firstOfMonth = new Date(Date.UTC(viewYear, viewMonth, 1));
    const daysInMonth = new Date(
      Date.UTC(viewYear, viewMonth + 1, 0)
    ).getUTCDate();
    const rawDow = firstOfMonth.getUTCDay(); // 0=Sun..6=Sat
    const leadingBlanks = weekStartsMonday ? (rawDow + 6) % 7 : rawDow;

    const cells: Array<{ day: number; key: string } | null> = [];
    for (let i = 0; i < leadingBlanks; i++) cells.push(null);
    for (let day = 1; day <= daysInMonth; day++) {
      cells.push({ day, key: dateKeyUTC(viewYear, viewMonth, day) });
    }
    return cells;
  }, [viewYear, viewMonth, weekStartsMonday]);

  const monthLabel = format.dateTime(
    new Date(Date.UTC(viewYear, viewMonth, 15)),
    { month: "long", year: "numeric", timeZone: "UTC" }
  );

  function shiftMonth(delta: number) {
    const next = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
    setViewYear(next.getUTCFullYear());
    setViewMonth(next.getUTCMonth());
  }

  const focusedEvent = React.useMemo(() => {
    if (selectedDayKey) {
      const fromDay = dayEventsMap.get(selectedDayKey)?.items[0];
      if (fromDay) return fromDay;
    }
    return defaultEvent;
  }, [selectedDayKey, dayEventsMap, defaultEvent]);

  const showingDeclarationUpdate = defaultEventUpdate && !selectedDayKey;
  const eventSectionLabel =
    selectedDayKey && dayEventsMap.get(selectedDayKey)?.items.length
      ? t("selectedEvent")
      : associatedEventId && focusedEvent?.id === associatedEventId
        ? t("associatedEvent")
        : showingDeclarationUpdate ? tBank("recentDeclarations") : t("upcomingTitle");

  return (
    <section
      className={cn(
        "flex flex-col bg-surface-subtle/85",
        connected
          ? "border-t border-border"
          : "overflow-hidden rounded-xl border border-border"
      )}
    >
      {/* Cloudflare-style subtle gray header band */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2 className="truncate text-sm font-semibold text-foreground">
            {t("eventsCalendarTitle")}
          </h2>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-expanded={!collapsed}
            aria-label={
              collapsed ? t("expandCalendar") : t("collapseCalendar")
            }
            title={collapsed ? t("expandCalendar") : t("collapseCalendar")}
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-card hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ChevronDownIcon
              className={cn(
                "size-4 transition-transform duration-150",
                collapsed && "-rotate-90"
              )}
            />
          </button>
          {canCreate && (
            <Button
              type="button"
              size="sm"
              onClick={onCreateEvent}
              className="star-action h-6 gap-1 px-2 text-[11px]"
            >
              <PlusIcon className="size-3.5" />
              {t("addEvent")}
            </Button>
          )}
        </div>

        <Link
          href={eventsHref}
          className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-brand-primary transition-colors hover:text-brand-dark"
        >
          {t("viewAllEvents")}
          <ArrowRightIcon aria-hidden="true" className="size-3.5" />
        </Link>
      </div>

      {/* Curved-top pure-white body */}
      <div className="flex flex-1 flex-col gap-3.5 rounded-t-xl border-t border-border bg-card p-4">
        {!collapsed && (
          <div className="flex flex-col gap-2.5 border-b border-border/80 pb-3.5">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                aria-label={tCal("previousMonth")}
                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground"
              >
                <ChevronLeftIcon className="size-4" />
              </button>
              <span className="text-xs font-semibold text-foreground first-letter:uppercase">
                {monthLabel}
              </span>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                aria-label={tCal("nextMonth")}
                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground"
              >
                <ChevronRightIcon className="size-4" />
              </button>
            </div>

            <div className="grid grid-cols-7 gap-y-1 text-center">
              {weekdayLabels.map((lbl, idx) => (
                <span
                  key={idx}
                  className="py-0.5 text-[11px] font-medium text-muted-foreground"
                >
                  {lbl}
                </span>
              ))}

              {calendarCells.map((cell, idx) => {
                if (!cell) {
                  return <span key={`blank-${idx}`} className="h-7" />;
                }
                const info = dayEventsMap.get(cell.key);
                const isToday = cell.key === nowDateKey;
                const isSelected = cell.key === selectedDayKey;
                const hasEvents = Boolean(info && info.items.length > 0);
                const titleHint = info?.items
                  .map((e) => resolveEventTitle(e, tEvents))
                  .join(" · ");

                const pillStyle =
                  info?.tier === "peak"
                    ? "bg-brand-primary font-semibold text-white hover:bg-brand-dark"
                    : info?.tier === "pending"
                      ? "bg-status-warn font-semibold text-white hover:bg-amber-600"
                      : info?.tier === "holiday"
                        ? "bg-emerald-50 font-semibold text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-500/18 dark:text-emerald-300 dark:hover:bg-emerald-500/28"
                        : info?.tier === "scheduled"
                          ? "bg-accent-blue-tint font-semibold text-accent-blue hover:bg-blue-100 dark:hover:bg-blue-500/25"
                          : "text-foreground/80 hover:bg-surface-subtle";

                return (
                  <div
                    key={cell.key}
                    className="flex items-center justify-center"
                  >
                    <button
                      type="button"
                      disabled={!hasEvents}
                      aria-pressed={hasEvents ? isSelected : undefined}
                      title={titleHint}
                      onClick={() =>
                        setSelectedDayKey((prev) =>
                          prev === cell.key ? null : cell.key
                        )
                      }
                      className={cn(
                        "inline-flex size-7 items-center justify-center rounded-full text-xs tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                        pillStyle,
                        !hasEvents && "cursor-default hover:bg-transparent",
                        isToday &&
                          !info?.tier &&
                          "font-semibold text-foreground ring-1 ring-foreground/50",
                        isToday &&
                          info?.tier &&
                          "ring-2 ring-foreground/40 ring-offset-1",
                        isSelected &&
                          "ring-2 ring-accent-blue ring-offset-1"
                      )}
                    >
                      {cell.day}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Single focused event preview (keeps rail uncluttered) */}
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-muted-foreground">
            {eventSectionLabel}
          </span>
          {focusedEvent ? (
            <EventRow
              event={focusedEvent}
              timestamp={showingDeclarationUpdate ? defaultEventUpdate : undefined}
              onSelect={() => onSelectEvent(focusedEvent.id)}
            />
          ) : (
            <p className="py-2 text-xs text-muted-foreground">
              {t("noUpcomingEvents")}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
