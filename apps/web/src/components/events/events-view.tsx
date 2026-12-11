"use client";

import * as React from "react";
import {
  ArrowsUpDownIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  CheckCircleIcon,
  CheckIcon,
  ChevronRightIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  XMarkIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { flexRender, type SortingState } from "@tanstack/react-table";
import {
  getCoreRowModel,
  getSortedRowModel,
  useLegacyTable,
  type LegacyColumnDef,
} from "@tanstack/react-table/legacy";
import {
  useAlertsQuery,
  useEventsQuery,
  useTimelineQuery,
} from "@/lib/api/hooks";
import { IS_API_MODE } from "@/lib/api/config";
import {
  getDemoStepMeta,
  isActiveAlert,
  resolveEventDescription,
  resolveEventTitle,
  type ChannelId,
  type EventCategory,
  type EventItem,
  type EventStatus,
} from "@/lib/data";
import { PAYMENT_TIME_ZONE, paymentDate } from "@/lib/payment-time";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { isSatimRole } from "@/lib/demo-accounts";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { ConfirmEventApproval } from "@/components/console/confirm-event-approval";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  BankCombobox,
  type ConcreteBankId,
} from "@/components/console/bank-combobox";
import { ChannelCombobox } from "@/components/console/channel-combobox";
import { DataPagination } from "@/components/console/data-pagination";
import { EventSheet } from "@/components/console/event-sheet";
import { CategoryIcon } from "@/components/console/icons";
import { ChannelPill, StatusBadge } from "@/components/console/status-badges";
import { EventRow } from "@/components/console/event-row";
import { EventsCalendar } from "./events-calendar";
import { NewEventSheet, type EventDraftValues } from "./new-event-sheet";

const CATEGORIES: Array<"all" | EventCategory> = [
  "all",
  "housing_deadline",
  "payday",
  "ramadan",
  "football_match",
  "school_start",
  "eid",
  "national_holiday",
  "ticket_drop",
  "other",
];

const STATUSES: Array<"all" | EventStatus> = [
  "all",
  "approved",
  "pending_approval",
  "rejected",
  "withdrawn",
  "org_private",
];

function latestUpdate(event: EventItem) {
  return event.history.reduce(
    (latest, item) => (item.timestamp > latest ? item.timestamp : latest),
    ""
  );
}

function eventCoversDate(evt: EventItem, dateKey: string): boolean {
  const startDay = paymentDate(evt.startAt);
  const lastInstant = new Date(Date.parse(evt.endAt) - 1);
  const endDay = paymentDate(lastInstant);
  return startDay <= dateKey && endDay >= dateKey;
}

export function EventsView({
  showPending,
  selectedEventId,
}: {
  showPending: boolean;
  selectedEventId?: string;
}) {
  const t = useTranslations("pages.events");
  const tCommon = useTranslations("common");
  const tEvents = useTranslations("eventsData");
  const tBank = useTranslations("pages.bankSpace");
  const format = useFormatter();
  const router = useRouter();

  const { account } = useDemoSession();
  const { queryContext, approveEvent, rejectEvent } = useDemoReplay();

  const isOperator = isSatimRole(account.role);
  const canCreate = account.role !== "BANK_USER";

  const [activeTab, setActiveTab] = React.useState<
    "calendar" | "list" | "approvals"
  >(showPending ? (isOperator ? "approvals" : "list") : "calendar");
  const [categoryFilter, setCategoryFilter] = React.useState<
    "all" | EventCategory
  >("all");
  const [selectedBanks, setSelectedBanks] = React.useState<ConcreteBankId[]>(
    []
  );
  const [selectedChannels, setSelectedChannels] = React.useState<ChannelId[]>(
    []
  );
  const [statusFilter, setStatusFilter] = React.useState<"all" | EventStatus>(
    showPending && !isOperator ? "pending_approval" : "all"
  );
  const [calendarScope, setCalendarScope] = React.useState("all");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [sorting, setSorting] = React.useState<SortingState>(
    isOperator ? [] : [{ id: "updatedAt", desc: true }]
  );
  const [listPage, setListPage] = React.useState(1);
  const [listPageSize, setListPageSize] = React.useState(10);

  React.useEffect(() => {
    setListPage(1);
  }, [searchQuery, categoryFilter, statusFilter, selectedBanks, selectedChannels, activeTab]);

  // Unified Event / Calendar Day Dialog state
  const [selectedId, setSelectedId] = React.useState<string | null>(
    selectedEventId ?? null
  );
  const [selectedDateKey, setSelectedDateKey] = React.useState<string | null>(
    null
  );

  // New event sheet + optional pre-filled date draft from empty calendar day
  const [newSheetOpen, setNewSheetOpen] = React.useState(false);
  const [newEventDraft, setNewEventDraft] =
    React.useState<EventDraftValues | null>(null);

  // Reject dialog state
  const [rejectTarget, setRejectTarget] = React.useState<EventItem | null>(
    null
  );
  const [rejectComment, setRejectComment] = React.useState("");
  const rejectTrigger = React.useRef<HTMLButtonElement | null>(null);

  const scopedCtx = React.useMemo(
    () => ({
      ...queryContext,
      bankIds: isOperator ? selectedBanks : undefined,
      channels: selectedChannels,
      channel: "all" as const,
    }),
    [queryContext, isOperator, selectedBanks, selectedChannels]
  );

  const allEvents = useEventsQuery(scopedCtx);
  const nowIso = IS_API_MODE
    ? "2026-11-01T00:00:00+01:00"
    : getDemoStepMeta(queryContext.demoStep).nowIso;

  const rawTimeline = useTimelineQuery(scopedCtx);
  const timeline = isOperator ? rawTimeline : undefined;

  const scopedAlerts = useAlertsQuery(scopedCtx);
  const activeAlertEventIds = React.useMemo(() => {
    if (isOperator) return undefined;
    return new Set(
      scopedAlerts
        .filter(
          (alert) =>
            isActiveAlert(alert, nowIso) &&
            (selectedChannels.length === 0 ||
              selectedChannels.includes(alert.channel))
        )
        .map((alert) => alert.eventId)
    );
  }, [isOperator, nowIso, scopedAlerts, selectedChannels]);

  const filteredEvents = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const nowMs = Date.parse(nowIso);
    const list = allEvents.filter((evt) => {
      if (!isOperator && activeTab === "list" && evt.bankId !== account.bankId) {
        return false;
      }
      if (!isOperator && activeTab === "calendar" && calendarScope !== "all") {
        if ((calendarScope === "own") !== (evt.bankId === account.bankId)) {
          return false;
        }
      }
      if (
        isOperator &&
        selectedBanks.length > 0 &&
        evt.bankId !== null &&
        !(selectedBanks as string[]).includes(evt.bankId)
      ) {
        return false;
      }
      if (
        selectedChannels.length > 0 &&
        !evt.channels.some((ch) => selectedChannels.includes(ch))
      ) {
        return false;
      }
      if (categoryFilter !== "all" && evt.category !== categoryFilter) {
        return false;
      }
      if (
        (isOperator || activeTab === "list") &&
        statusFilter !== "all" &&
        evt.status !== statusFilter
      ) {
        return false;
      }
      if (q && activeTab === "list") {
        const title = resolveEventTitle(evt, tEvents).toLowerCase();
        const desc = resolveEventDescription(evt, tEvents).toLowerCase();
        const cat = tCommon(`categories.${evt.category}`).toLowerCase();
        const bankLabel = tCommon(
          `banks.${evt.bankId ?? "global"}`
        ).toLowerCase();
        if (
          !title.includes(q) &&
          !desc.includes(q) &&
          !cat.includes(q) &&
          !bankLabel.includes(q)
        ) {
          return false;
        }
      }
      return true;
    });

    // Upcoming / active-window events lead chronologically; past events follow most-recent-first
    return list.sort((a, b) => {
      const aUpcoming = Date.parse(a.endAt) >= nowMs;
      const bUpcoming = Date.parse(b.endAt) >= nowMs;
      if (aUpcoming !== bUpcoming) return aUpcoming ? -1 : 1;
      return aUpcoming
        ? a.startAt.localeCompare(b.startAt)
        : b.startAt.localeCompare(a.startAt);
    });
  }, [
    account.bankId,
    activeTab,
    allEvents,
    calendarScope,
    categoryFilter,
    isOperator,
    nowIso,
    searchQuery,
    selectedBanks,
    selectedChannels,
    statusFilter,
    tCommon,
    tEvents,
  ]);

  const pendingEvents = React.useMemo(
    () =>
      allEvents
        .filter((e) => e.status === "pending_approval")
        .sort((a, b) => a.startAt.localeCompare(b.startAt)),
    [allEvents]
  );

  const selectedEvent =
    allEvents.find((event) => event.id === selectedId) ?? null;

  const dayEvents = React.useMemo(() => {
    if (!selectedDateKey) return [];
    return filteredEvents
      .filter(
        (evt) =>
          evt.status !== "rejected" &&
          evt.status !== "withdrawn" &&
          eventCoversDate(evt, selectedDateKey)
      )
      .sort((a, b) => a.startAt.localeCompare(b.startAt));
  }, [filteredEvents, selectedDateKey]);

  const dialogOpen = selectedEvent !== null || selectedDateKey !== null;

  function handleCalendarDateClick(dateKey: string) {
    const matches = filteredEvents
      .filter(
        (evt) =>
          evt.status !== "rejected" &&
          evt.status !== "withdrawn" &&
          eventCoversDate(evt, dateKey)
      )
      .sort((a, b) => a.startAt.localeCompare(b.startAt));

    setSelectedDateKey(dateKey);
    if (matches.length === 1) {
      setSelectedId(matches[0].id);
    } else {
      setSelectedId(null);
    }
  }

  function handleCalendarEventClick(eventId: string) {
    setSelectedDateKey(null);
    setSelectedId(eventId);
  }

  function handleDialogOpenChange(open: boolean) {
    if (!open) {
      setSelectedId(null);
      setSelectedDateKey(null);
    }
  }

  function handleAddEventForDate(dateKey: string) {
    setNewEventDraft({
      startAt: `${dateKey}T08:00`,
      endAt: `${dateKey}T20:00`,
    });
    setNewSheetOpen(true);
  }

  function handleApprove(evt: EventItem) {
    approveEvent(evt.id);
    const primaryChannel = evt.channels[0] ?? "all";
    toast.success(tCommon("toasts.eventApproved"), {
      action: {
        label: tCommon("actions.viewForecast"),
        onClick: () =>
          router.push(`/forecasts?channel=${primaryChannel}&horizon=24h`),
      },
    });
  }

  // TanStack Table columns for List tab
  const columns = React.useMemo<LegacyColumnDef<EventItem>[]>(
    () => [
      {
        accessorKey: "titleKey",
        header: t("table.event"),
        cell: ({ row }) => {
          const evt = row.original;
          return (
            <div className="flex items-center gap-2.5">
              <CategoryIcon
                category={evt.category}
                colored
                className="size-4.5 shrink-0"
              />
              <div className="min-w-0">
                <p className="truncate font-medium text-foreground">
                  {resolveEventTitle(evt, tEvents)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {tCommon(`categories.${evt.category}`)}
                </p>
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: "startAt",
        header: t("table.dates"),
        cell: ({ row }) => (
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            {format.dateTimeRange(
              new Date(row.original.startAt),
              new Date(row.original.endAt),
              { day: "numeric", month: "short", timeZone: PAYMENT_TIME_ZONE }
            )}
          </span>
        ),
      },
      {
        id: "channels",
        accessorFn: (row) => row.channels.join(","),
        header: t("table.channels"),
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1">
            {row.original.channels.slice(0, 2).map((ch) => (
              <ChannelPill key={ch} channel={ch} />
            ))}
            {row.original.channels.length > 2 && (
              <span className="inline-flex items-center rounded-md bg-surface-subtle px-1.5 py-0.5 text-xs text-muted-foreground">
                +{row.original.channels.length - 2}
              </span>
            )}
          </div>
        ),
      },
      {
        accessorKey: "estimatedLiftPct",
        header: t("table.impact"),
        cell: ({ row }) => {
          const evt = row.original;
          const isHigh = evt.linkedToPeak || evt.expectedImpact === "high";
          return (
            <span
              className={cn(
                "inline-flex items-center rounded-full px-2 py-0.5 font-mono text-xs font-semibold tabular-nums",
                isHigh
                  ? "bg-brand-tint text-brand-primary"
                  : "bg-surface-subtle text-foreground ring-1 ring-border/70"
              )}
            >
              +{evt.estimatedLiftPct}%
            </span>
          );
        },
      },
      {
        accessorKey: "bankId",
        header: t("table.scope"),
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground">
            {tCommon(`banks.${row.original.bankId ?? "global"}`)}
          </span>
        ),
      },
      {
        accessorKey: "status",
        header: t("table.status"),
        cell: ({ row }) => (
          <div className="flex items-center justify-between gap-2">
            <StatusBadge status={row.original.status} compact />
            <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
          </div>
        ),
      },
      {
        id: "updatedAt",
        accessorFn: latestUpdate,
        header: tBank("lastUpdated"),
        cell: ({ row }) => {
          const timestamp = latestUpdate(row.original);
          return timestamp ? (
            <time
              dateTime={timestamp}
              className="text-xs text-muted-foreground tabular-nums"
            >
              {format.dateTime(new Date(timestamp), {
                day: "numeric",
                month: "short",
                timeZone: PAYMENT_TIME_ZONE,
              })}
            </time>
          ) : (
            "—"
          );
        },
      },
    ],
    [t, tBank, tCommon, tEvents, format]
  );

  const table = useLegacyTable({
    data: filteredEvents,
    columns,
    state: {
      sorting,
      columnVisibility: {
        updatedAt: !isOperator,
        bankId: isOperator,
        estimatedLiftPct: isOperator,
      },
    },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const allTableRows = table.getRowModel().rows;
  const paginatedRows = React.useMemo(() => {
    const start = (listPage - 1) * listPageSize;
    return allTableRows.slice(start, start + listPageSize);
  }, [allTableRows, listPage, listPageSize]);

  function handleConfirmReject() {
    if (!rejectTarget || !rejectComment.trim()) return;
    rejectEvent(rejectTarget.id, rejectComment.trim());
    toast(tCommon("toasts.eventRejected"));
    setRejectTarget(null);
    setRejectComment("");
  }

  const categorySelect = (
    <Select
      value={categoryFilter}
      onValueChange={(v) => setCategoryFilter(v as "all" | EventCategory)}
    >
      <SelectTrigger className="h-9 rounded-md border-border/80 bg-card px-2.5 text-xs font-medium shadow-none hover:bg-surface-subtle sm:px-3">
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="start">
        {CATEGORIES.map((cat) => (
          <SelectItem key={cat} value={cat}>
            {cat === "all" ? (
              t("allCategories")
            ) : (
              <span className="flex items-center gap-2">
                <CategoryIcon category={cat} colored className="size-3.5" />
                {tCommon(`categories.${cat}`)}
              </span>
            )}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <div className="flex flex-col gap-4">
      <Tabs
        value={activeTab}
        onValueChange={(v) =>
          setActiveTab(v as "calendar" | "list" | "approvals")
        }
        className="flex flex-col gap-4"
      >
        <div className="-mx-4 -mt-5 flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2.5 sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10">
          <TabsList className="max-w-full">
            <TabsTrigger value="calendar">{t("tabs.calendar")}</TabsTrigger>
            <TabsTrigger value="list">
              {isOperator ? t("tabs.list") : tBank("declarations")}
            </TabsTrigger>
            {isOperator && (
              <TabsTrigger value="approvals">
                <span>{t("tabs.approvals")}</span>
                {pendingEvents.length > 0 && (
                  <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 tabular-nums">
                    {pendingEvents.length}
                  </span>
                )}
              </TabsTrigger>
            )}
          </TabsList>

          {canCreate && (
            <Button
              size="sm"
              className="star-action gap-1.5"
              onClick={() => {
                setNewEventDraft(null);
                setNewSheetOpen(true);
              }}
            >
              <PlusIcon className="size-4" />
              {isOperator ? t("newEvent") : tBank("declareEvent")}
            </Button>
          )}
        </div>

        {selectedEventId &&
          !allEvents.some((event) => event.id === selectedEventId) && (
            <p
              role="status"
              className="rounded-lg border border-border bg-card px-3 py-2.5 text-sm text-muted-foreground"
            >
              {tBank("eventUnavailable")}
            </p>
          )}

        {/* Filters for List tab */}
        {activeTab === "list" && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-56">
              <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label={t("searchPlaceholder")}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t("searchPlaceholder")}
                className="h-9 bg-card pl-8 text-xs shadow-none"
              />
            </div>

            <ChannelCombobox
              selected={selectedChannels}
              onChange={setSelectedChannels}
            />

            {categorySelect}

            <Select
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(v as "all" | EventStatus)}
            >
              <SelectTrigger className="h-9 rounded-md border-border/80 bg-card px-3 text-xs font-medium shadow-none hover:bg-surface-subtle">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start">
                {STATUSES.map((st) => (
                  <SelectItem key={st} value={st}>
                    {st === "all"
                      ? t("allStatuses")
                      : st === "pending_approval"
                        ? tCommon("status.pending")
                        : tCommon(`status.${st}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {isOperator && (
              <BankCombobox
                multiple
                inlineSearch
                selected={selectedBanks}
                onChange={setSelectedBanks}
              />
            )}
          </div>
        )}

        {/* TAB 1: MONTH CALENDAR */}
        <TabsContent value="calendar" className="mt-0">
          <EventsCalendar
            events={filteredEvents}
            timeline={timeline}
            activeAlertEventIds={activeAlertEventIds}
            mobileAgenda={!isOperator}
            nowIso={nowIso}
            onSelectEvent={handleCalendarEventClick}
            onSelectDate={handleCalendarDateClick}
            toolbarFilters={
              <div className="flex flex-wrap items-center gap-2">
                <ChannelCombobox
                  selected={selectedChannels}
                  onChange={setSelectedChannels}
                />
                {categorySelect}
                {isOperator && (
                  <BankCombobox
                    multiple
                    inlineSearch
                    selected={selectedBanks}
                    onChange={setSelectedBanks}
                  />
                )}
                {!isOperator && (
                  <Select
                    value={calendarScope}
                    onValueChange={setCalendarScope}
                  >
                    <SelectTrigger
                      aria-label={t("table.scope")}
                      className="h-9 rounded-md border-border/80 bg-card px-2.5 text-xs font-medium shadow-none hover:bg-surface-subtle"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="all">{tBank("allEvents")}</SelectItem>
                        <SelectItem value="own">
                          {tBank("declarations")}
                        </SelectItem>
                        <SelectItem value="shared">
                          {tBank("sharedCalendar")}
                        </SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                )}
              </div>
            }
          />
        </TabsContent>

        {/* TAB 2: SORTABLE LIST TABLE */}
        <TabsContent value="list" className="mt-0">
          {!isOperator && (
            <div className="overflow-hidden rounded-lg border border-border bg-card sm:hidden">
              <div className="divide-y divide-border">
                {paginatedRows.map(({ original }) => (
                  <EventRow
                    key={original.id}
                    event={original}
                    onSelect={() => handleCalendarEventClick(original.id)}
                  />
                ))}
                {filteredEvents.length === 0 && (
                  <p className="p-6 text-center text-sm text-muted-foreground">
                    {t("empty")}
                  </p>
                )}
              </div>
              <DataPagination
                totalItems={allTableRows.length}
                page={listPage}
                pageSize={listPageSize}
                pageSizeOptions={[10, 20, 50]}
                onPageChange={setListPage}
                onPageSizeChange={setListPageSize}
              />
            </div>
          )}
          <div
            className={cn(
              "overflow-hidden rounded-xl border border-border bg-card",
              !isOperator && "hidden sm:block"
            )}
          >
            <Table aria-label={t("title")}>
              <TableHeader>
                {table.getHeaderGroups().map((hg) => (
                  <TableRow
                    key={hg.id}
                    className="bg-surface-subtle/50 hover:bg-surface-subtle/50"
                  >
                    {hg.headers.map((header) => {
                      const sorted = header.column.getIsSorted();
                      return (
                        <TableHead
                          key={header.id}
                          className="px-4 text-xs text-muted-foreground"
                        >
                          <button
                            type="button"
                            onClick={header.column.getToggleSortingHandler()}
                            className="inline-flex items-center gap-1 font-medium transition-colors hover:text-foreground"
                          >
                            {flexRender(
                              header.column.columnDef.header,
                              header.getContext()
                            )}
                            {sorted === "asc" ? (
                              <ArrowUpIcon className="size-3.5 text-foreground" />
                            ) : sorted === "desc" ? (
                              <ArrowDownIcon className="size-3.5 text-foreground" />
                            ) : (
                              <ArrowsUpDownIcon className="size-3.5 opacity-40" />
                            )}
                          </button>
                        </TableHead>
                      );
                    })}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {paginatedRows.length === 0 ? (
                  <TableRow className="hover:bg-transparent">
                    <TableCell
                      colSpan={table.getVisibleLeafColumns().length}
                      className="px-4 py-10 text-center text-sm text-muted-foreground"
                    >
                      {t("empty")}
                    </TableCell>
                  </TableRow>
                ) : (
                  paginatedRows.map((row) => (
                    <TableRow
                      key={row.id}
                      onClick={() => handleCalendarEventClick(row.original.id)}
                      className="h-14 cursor-pointer"
                    >
                      {row.getVisibleCells().map((cell) => (
                        <TableCell key={cell.id} className="px-4">
                          {cell.column.id === "titleKey" ? (
                            <button
                              type="button"
                              aria-haspopup="dialog"
                              className="block max-w-full rounded-sm text-left focus-visible:outline-2 focus-visible:outline-ring"
                            >
                              {flexRender(
                                cell.column.columnDef.cell,
                                cell.getContext()
                              )}
                            </button>
                          ) : (
                            flexRender(
                              cell.column.columnDef.cell,
                              cell.getContext()
                            )
                          )}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
            <DataPagination
              totalItems={allTableRows.length}
              page={listPage}
              pageSize={listPageSize}
              pageSizeOptions={[10, 20, 50]}
              onPageChange={setListPage}
              onPageSizeChange={setListPageSize}
            />
          </div>
        </TabsContent>

        {/* TAB 3: SLIM OPERATOR APPROVALS QUEUE */}
        {isOperator && (
          <TabsContent value="approvals" className="mt-0">
            {pendingEvents.length === 0 ? (
              <div className="rounded-xl border border-border bg-card py-10">
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <CheckCircleIcon className="size-6 text-status-ok" />
                    </EmptyMedia>
                    <EmptyTitle>{t("emptyPending")}</EmptyTitle>
                    <EmptyDescription>{t("emptyPendingDesc")}</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              </div>
            ) : (
              <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
                {pendingEvents.map((evt) => {
                  const title = resolveEventTitle(evt, tEvents);
                  const isHigh =
                    evt.linkedToPeak || evt.expectedImpact === "high";
                  const start = new Date(evt.startAt);
                  const end = new Date(evt.endAt);

                  return (
                    <li
                      key={evt.id}
                      onClick={() => handleCalendarEventClick(evt.id)}
                      className="group flex cursor-pointer flex-wrap items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-surface-subtle/50"
                    >
                      {/* Left: Category icon + scannable overview */}
                      <div className="flex min-w-0 flex-1 items-center gap-3.5">
                        <CategoryIcon
                          category={evt.category}
                          colored
                          className="size-5 shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              aria-haspopup="dialog"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCalendarEventClick(evt.id);
                              }}
                              className="truncate text-left text-sm font-semibold text-foreground group-hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                            >
                              {title}
                            </button>
                            <span
                              className={cn(
                                "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums",
                                isHigh
                                  ? "bg-brand-tint text-brand-primary"
                                  : "bg-surface-subtle text-foreground ring-1 ring-border/70"
                              )}
                            >
                              +{evt.estimatedLiftPct}%
                            </span>
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                            <span className="font-medium text-foreground/80">
                              {tCommon(`banks.${evt.bankId ?? "global"}`)}
                            </span>
                            <span>·</span>
                            <span className="font-mono tabular-nums">
                              {format.dateTime(start, {
                                weekday: "short",
                                day: "numeric",
                                month: "short",
                                timeZone: PAYMENT_TIME_ZONE,
                              })}
                              {", "}
                              {format.dateTime(start, {
                                hour: "2-digit",
                                minute: "2-digit",
                                hour12: false,
                                timeZone: PAYMENT_TIME_ZONE,
                              })}
                              –
                              {format.dateTime(end, {
                                hour: "2-digit",
                                minute: "2-digit",
                                hour12: false,
                                timeZone: PAYMENT_TIME_ZONE,
                              })}
                            </span>
                            <span className="hidden sm:inline">·</span>
                            <div className="flex flex-wrap items-center gap-1">
                              {evt.channels.map((ch) => (
                                <ChannelPill key={ch} channel={ch} />
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Right: Compact Reject & Approve buttons with icons */}
                      <div
                        className="flex shrink-0 items-center gap-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="gap-1.5 bg-card shadow-none"
                          onClick={(event) => {
                            rejectTrigger.current = event.currentTarget;
                            setRejectTarget(evt);
                            setRejectComment("");
                          }}
                        >
                          <XMarkIcon aria-hidden="true" className="size-4" />
                          {t("approvals.rejectShort")}
                        </Button>
                        <ConfirmEventApproval
                          eventTitle={title}
                          onConfirm={() => handleApprove(evt)}
                          trigger={
                            <Button
                              type="button"
                              size="sm"
                              className="gap-1.5 bg-status-ok text-white hover:bg-emerald-700"
                            >
                              <CheckIcon aria-hidden="true" className="size-4" />
                              {t("approvals.approveShort")}
                            </Button>
                          }
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </TabsContent>
        )}
      </Tabs>

      <ConfirmAction
        open={rejectTarget !== null}
        returnFocus={rejectTrigger}
        onOpenChange={(open) => {
          if (!open) {
            setRejectTarget(null);
            setRejectComment("");
          }
        }}
        title={t("approvals.rejectDialogTitle")}
        description={rejectTarget
          ? t("approvals.rejectDialogDesc", { title: resolveEventTitle(rejectTarget, tEvents) })
          : ""}
        confirmLabel={t("approvals.rejectConfirm")}
        onConfirm={handleConfirmReject}
        disabled={!rejectComment.trim()}
        destructive
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor="reject-reason">{t("approvals.rejectCommentLabel")}</Label>
          <Textarea
            id="reject-reason"
            value={rejectComment}
            onChange={(e) => setRejectComment(e.target.value)}
            placeholder={t("approvals.rejectCommentPlaceholder")}
            rows={3}
            required
          />
        </div>
      </ConfirmAction>

      <NewEventSheet
        open={newSheetOpen}
        onOpenChange={(open) => {
          setNewSheetOpen(open);
          if (!open) setNewEventDraft(null);
        }}
        initialDraft={newEventDraft}
        onCreated={(id) => {
          setSelectedDateKey(null);
          setSelectedId(id);
        }}
      />

      <EventSheet
        event={selectedEvent}
        open={dialogOpen}
        onOpenChange={handleDialogOpenChange}
        dateKey={selectedDateKey}
        dayEvents={dayEvents}
        onSelectEvent={(id) => setSelectedId(id)}
        onBackToDay={() => setSelectedId(null)}
        onAddEventForDate={handleAddEventForDate}
        onRequestReject={(evt) => {
          setRejectTarget(evt);
          setRejectComment("");
        }}
      />
    </div>
  );
}
