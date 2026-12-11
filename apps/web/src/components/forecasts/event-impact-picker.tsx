"use client";

import * as React from "react";
import {
  CalendarDaysIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ListBulletIcon,
  MagnifyingGlassIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { CategoryIcon } from "@/components/console/icons";
import { ConfidenceMark } from "@/components/console/status-badges";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { resolveEventTitle, type EventItem } from "@/lib/data";
import { paymentDate } from "@/lib/payment-time";
import { cn } from "@/lib/utils";

export type ImpactTimeScope = "upcoming" | "past";
type PickerViewMode = "list" | "calendar";
type DayTier = "peak" | "pending" | "holiday" | "scheduled" | null;

const PAGE_SIZE = 5;

function dateKeyUTC(year: number, monthIndex: number, day: number) {
  const m = String(monthIndex + 1).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${year}-${m}-${d}`;
}

interface EventImpactPickerProps {
  upcomingEvents: EventItem[];
  pastEvents: EventItem[];
  timeScope: ImpactTimeScope;
  onTimeScopeChange: (scope: ImpactTimeScope) => void;
  selectedEventId: string;
  onSelectEvent: (eventId: string) => void;
  nowIso: string;
}

export function EventImpactPicker({
  upcomingEvents,
  pastEvents,
  timeScope,
  onTimeScopeChange,
  selectedEventId,
  onSelectEvent,
  nowIso,
}: EventImpactPickerProps) {
  const locale = useLocale();
  const format = useFormatter();
  const t = useTranslations("pages.forecasts.impact");
  const tCommon = useTranslations("common");
  const tEvents = useTranslations("eventsData");
  const tCal = useTranslations("pages.events.calendar");

  const [viewMode, setViewMode] = React.useState<PickerViewMode>("list");
  const [search, setSearch] = React.useState("");
  const [page, setPage] = React.useState(1);

  const scopedEvents = timeScope === "upcoming" ? upcomingEvents : pastEvents;

  const filteredEvents = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return scopedEvents;
    return scopedEvents.filter((evt) => {
      const title = resolveEventTitle(evt, tEvents).toLowerCase();
      const cat = tCommon(`categories.${evt.category}`).toLowerCase();
      return title.includes(q) || cat.includes(q);
    });
  }, [scopedEvents, search, tEvents, tCommon]);

  const totalPages = Math.max(1, Math.ceil(filteredEvents.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedEvents = React.useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredEvents.slice(start, start + PAGE_SIZE);
  }, [filteredEvents, safePage]);

  // Reset pagination when search or scope changes
  React.useEffect(() => {
    setPage(1);
  }, [search, timeScope]);

  // Calendar state: anchor month to the selected event (or first event in scope, or nowIso)
  const nowDateKey = paymentDate(nowIso);
  const selectedEvent =
    scopedEvents.find((e) => e.id === selectedEventId) ?? scopedEvents[0];
  const anchorKey = selectedEvent
    ? paymentDate(selectedEvent.startAt)
    : nowDateKey;

  const [viewYear, setViewYear] = React.useState(() =>
    new Date(`${anchorKey}T00:00:00Z`).getUTCFullYear()
  );
  const [viewMonth, setViewMonth] = React.useState(() =>
    new Date(`${anchorKey}T00:00:00Z`).getUTCMonth()
  );

  // Sync calendar month when switching Upcoming <-> Past
  React.useEffect(() => {
    const d = new Date(`${anchorKey}T00:00:00Z`);
    setViewYear(d.getUTCFullYear());
    setViewMonth(d.getUTCMonth());
  }, [timeScope, anchorKey]);

  const weekStartsMonday = locale === "fr";

  const weekdayLabels = React.useMemo(() => {
    const baseDay = weekStartsMonday ? 5 : 4;
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 0, baseDay + i));
      return format.dateTime(d, { weekday: "narrow", timeZone: "UTC" });
    });
  }, [weekStartsMonday, format]);

  const dayEventsMap = React.useMemo(() => {
    const map = new Map<string, { items: EventItem[]; tier: DayTier }>();
    for (const evt of scopedEvents) {
      if (evt.status === "rejected") continue;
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
            : evt.linkedToPeak || evt.expectedImpact === "high"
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
        if (!existing.tier || (evtTier && rank[evtTier] > rank[existing.tier])) {
          existing.tier = evtTier;
        }
        map.set(key, existing);
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }
    }
    return map;
  }, [scopedEvents]);

  const calendarCells = React.useMemo(() => {
    const firstOfMonth = new Date(Date.UTC(viewYear, viewMonth, 1));
    const daysInMonth = new Date(
      Date.UTC(viewYear, viewMonth + 1, 0)
    ).getUTCDate();
    const rawDow = firstOfMonth.getUTCDay();
    const leadingBlanks = weekStartsMonday ? (rawDow + 6) % 7 : rawDow;

    const cells: Array<{ day: number; key: string } | null> = [];
    for (let i = 0; i < leadingBlanks; i++) cells.push(null);
    for (let day = 1; day <= daysInMonth; day++) {
      cells.push({ day, key: dateKeyUTC(viewYear, viewMonth, day) });
    }
    return cells;
  }, [viewYear, viewMonth, weekStartsMonday]);

  const monthLabel = format.dateTime(new Date(Date.UTC(viewYear, viewMonth, 15)), {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

  function shiftMonth(delta: number) {
    const next = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
    setViewYear(next.getUTCFullYear());
    setViewMonth(next.getUTCMonth());
  }

  const selectedDayKey = selectedEvent ? paymentDate(selectedEvent.startAt) : null;
  const monthPrefix = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-`;
  const monthEvents = React.useMemo(
    () => scopedEvents.filter((e) => paymentDate(e.startAt).startsWith(monthPrefix)),
    [scopedEvents, monthPrefix]
  );

  function renderEventRow(evt: EventItem) {
    const selected = evt.id === selectedEventId;
    const isPeakRisk = evt.linkedToPeak || evt.expectedImpact === "high";
    return (
      <li key={evt.id}>
        <button
          type="button"
          onClick={() => onSelectEvent(evt.id)}
          aria-pressed={selected}
          className={cn(
            "flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors",
            selected
              ? "bg-surface-subtle text-foreground"
              : "hover:bg-surface-subtle/50"
          )}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <CategoryIcon
              category={evt.category}
              className={cn(
                "size-4 shrink-0",
                selected ? "text-brand-primary" : "text-muted-foreground"
              )}
            />
            <div className="min-w-0">
              <p
                className={cn(
                  "truncate text-sm text-foreground",
                  selected ? "font-semibold" : "font-medium"
                )}
              >
                {resolveEventTitle(evt, tEvents)}
              </p>
              <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                <span>
                  {format.dateTime(new Date(evt.startAt), {
                    day: "2-digit",
                    month: "short",
                    timeZone: "Africa/Algiers",
                  })}
                  {" · "}
                  {format.dateTime(new Date(evt.startAt), {
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: false,
                    timeZone: "Africa/Algiers",
                  })}
                  –
                  {format.dateTime(new Date(evt.endAt), {
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: false,
                    timeZone: "Africa/Algiers",
                  })}
                </span>
                <ConfidenceMark confidence={evt.confidence} />
                {evt.status === "pending_approval" && (
                  <span className="inline-flex items-center gap-1 font-medium text-status-warn">
                    <span className="size-1.5 rounded-full bg-status-warn" />
                    {tCommon("status.pending")}
                  </span>
                )}
              </p>
            </div>
          </div>

          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums",
              isPeakRisk
                ? "bg-brand-tint text-brand-primary"
                : "bg-surface-subtle text-foreground ring-1 ring-border/70"
            )}
          >
            {isPeakRisk && (
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full bg-brand-primary"
              />
            )}
            +{evt.estimatedLiftPct}%
          </span>
        </button>
      </li>
    );
  }

  return (
    <aside className="overflow-hidden rounded-xl border border-border bg-surface-subtle/85">
      {/* Cloudflare-style header shell */}
      <div className="flex flex-col gap-2.5 px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">
            {t("pickerTitle")}
          </h2>

          {/* List / Calendar view icon toggle */}
          <ToggleGroup
            type="single"
            spacing={0}
            value={viewMode}
            onValueChange={(next) => {
              if (next) setViewMode(next as PickerViewMode);
            }}
            aria-label={t("pickerViewToggle")}
            className="h-7 rounded-md bg-card/80 p-0.5 ring-1 ring-border/80"
          >
            <ToggleGroupItem
              value="list"
              aria-label={t("listView")}
              title={t("listView")}
              className="size-6 rounded-[4px] p-0 text-muted-foreground hover:bg-transparent hover:text-foreground data-[state=on]:bg-surface-subtle data-[state=on]:text-foreground data-[state=on]:shadow-2xs"
            >
              <ListBulletIcon aria-hidden="true" className="size-3.5" />
            </ToggleGroupItem>
            <ToggleGroupItem
              value="calendar"
              aria-label={t("calendarView")}
              title={t("calendarView")}
              className="size-6 rounded-[4px] p-0 text-muted-foreground hover:bg-transparent hover:text-foreground data-[state=on]:bg-surface-subtle data-[state=on]:text-foreground data-[state=on]:shadow-2xs"
            >
              <CalendarDaysIcon aria-hidden="true" className="size-3.5" />
            </ToggleGroupItem>
          </ToggleGroup>
        </div>

        {/* Explicit Upcoming vs Past segmented toggle */}
        <ToggleGroup
          type="single"
          spacing={0}
          value={timeScope}
          onValueChange={(next) => {
            if (next) onTimeScopeChange(next as ImpactTimeScope);
          }}
          aria-label={t("timeScopeLabel")}
          className="grid h-8 w-full grid-cols-2 rounded-lg bg-card/75 p-0.5 ring-1 ring-border/80"
        >
          <ToggleGroupItem
            value="upcoming"
            className="h-7 rounded-md text-xs font-medium text-muted-foreground hover:bg-transparent hover:text-foreground data-[state=on]:bg-surface-subtle data-[state=on]:font-semibold data-[state=on]:text-foreground"
          >
            {t("upcomingScope", { count: upcomingEvents.length })}
          </ToggleGroupItem>
          <ToggleGroupItem
            value="past"
            className="h-7 rounded-md text-xs font-medium text-muted-foreground hover:bg-transparent hover:text-foreground data-[state=on]:bg-surface-subtle data-[state=on]:font-semibold data-[state=on]:text-foreground"
          >
            {t("pastScope", { count: pastEvents.length })}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {/* Curved-top pure-white body */}
      <div className="rounded-t-xl border-t border-border bg-card">
        {viewMode === "list" ? (
          <>
            <div className="border-b border-border/80 px-4 py-2.5">
              <div className="relative">
                <MagnifyingGlassIcon
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("searchPlaceholder")}
                  className="h-8 bg-surface-subtle/40 pl-8 text-xs shadow-none"
                />
              </div>
            </div>

            {pagedEvents.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-muted-foreground">
                {t("noMatchingEvents")}
              </p>
            ) : (
              <ul className="divide-y divide-border/70">
                {pagedEvents.map(renderEventRow)}
              </ul>
            )}

            {/* Compact pagination footer */}
            {filteredEvents.length > PAGE_SIZE && (
              <div className="flex items-center justify-between border-t border-border/80 px-4 py-2 text-xs text-muted-foreground tabular-nums">
                <span>
                  {t("pageStatus", { page: safePage, total: totalPages })}
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    aria-label={t("prevPage")}
                    className="size-7 bg-card shadow-none"
                  >
                    <ChevronLeftIcon aria-hidden="true" className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    aria-label={t("nextPage")}
                    className="size-7 bg-card shadow-none"
                  >
                    <ChevronRightIcon aria-hidden="true" className="size-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="flex flex-col">
            {/* Compact month calendar matching Overview's MiniEventsCalendar */}
            <div className="flex flex-col gap-2.5 p-4">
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
                          ? "bg-emerald-50 font-semibold text-emerald-800 hover:bg-emerald-100"
                          : info?.tier === "scheduled"
                            ? "bg-accent-blue-tint font-semibold text-accent-blue hover:bg-blue-100"
                            : "text-muted-foreground/75";

                  return (
                    <div
                      key={cell.key}
                      className="flex items-center justify-center"
                    >
                      <button
                        type="button"
                        disabled={!hasEvents}
                        title={titleHint}
                        onClick={() => {
                          if (info && info.items.length > 0) {
                            onSelectEvent(info.items[0].id);
                          }
                        }}
                        className={cn(
                          "relative flex size-7 items-center justify-center rounded-full text-xs tabular-nums transition-all focus-visible:outline-2 focus-visible:outline-ring",
                          pillStyle,
                          hasEvents ? "cursor-pointer" : "cursor-default",
                          isToday && !hasEvents && "ring-1 ring-border font-semibold text-foreground",
                          isSelected &&
                            hasEvents &&
                            "ring-2 ring-foreground/85 ring-offset-1"
                        )}
                      >
                        {cell.day}
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Compact tier legend */}
              <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-border/70 pt-2.5 text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <span className="size-2 rounded-full bg-brand-primary" />
                  {t("legendPeak")}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="size-2 rounded-full bg-status-warn" />
                  {t("legendPending")}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="size-2 rounded-full bg-accent-blue" />
                  {t("legendScheduled")}
                </span>
              </div>
            </div>

            {/* Events in the displayed month */}
            <div className="border-t border-border/80">
              {monthEvents.length === 0 ? (
                <p className="px-4 py-4 text-center text-xs text-muted-foreground">
                  {t("noEventsInMonth")}
                </p>
              ) : (
                <ul className="divide-y divide-border/70">
                  {monthEvents.map(renderEventRow)}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
