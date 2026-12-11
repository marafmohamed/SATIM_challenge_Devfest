"use client";

import * as React from "react";
import {
  ArrowsUpDownIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  CheckCircleIcon,
  ChevronRightIcon,
  MagnifyingGlassIcon,
  PlusIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { useRouter } from "@/i18n/navigation";
import { flexRender, type SortingState } from "@tanstack/react-table";
import {
  getCoreRowModel,
  getSortedRowModel,
  useLegacyTable,
  type LegacyColumnDef,
} from "@tanstack/react-table/legacy";
import {
  dataSource,
  getDemoStepMeta,
  resolveEventDescription,
  resolveEventTitle,
  type BankFilter,
  type EventCategory,
  type EventItem,
  type EventStatus,
} from "@/lib/data";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { BankCombobox } from "@/components/console/bank-combobox";
import { EventSheet } from "@/components/console/event-sheet";
import {
  EventComparisonLegend,
  ForecastChart,
} from "@/components/console/forecast-chart";
import { CategoryIcon } from "@/components/console/icons";
import {
  ChannelPill,
  ConfidenceMark,
  StatusBadge,
} from "@/components/console/status-badges";
import { EventsCalendar } from "./events-calendar";
import { NewEventSheet } from "./new-event-sheet";

const CATEGORIES: Array<"all" | EventCategory> = [
  "all",
  "housing_deadline",
  "payday",
  "football_match",
  "school_start",
  "eid",
  "national_holiday",
  "other",
];

const STATUSES: Array<"all" | EventStatus> = [
  "all",
  "approved",
  "pending_approval",
  "rejected",
  "org_private",
];

export function EventsView({ showPending }: { showPending: boolean }) {
  const t = useTranslations("pages.events");
  const tCommon = useTranslations("common");
  const tEvents = useTranslations("eventsData");
  const format = useFormatter();
  const router = useRouter();

  const { account } = useDemoSession();
  const { queryContext, approveEvent, rejectEvent } = useDemoReplay();

  const isOperator = account.role === "OPERATOR";
  const canCreate = account.role !== "BANK_USER";

  const [activeTab, setActiveTab] = React.useState<
    "calendar" | "list" | "approvals"
  >(showPending && isOperator ? "approvals" : "calendar");
  const [categoryFilter, setCategoryFilter] = React.useState<
    "all" | EventCategory
  >("all");
  const [bankFilter, setBankFilter] = React.useState<BankFilter>("all");
  const [statusFilter, setStatusFilter] = React.useState<"all" | EventStatus>(
    "all"
  );
  const [searchQuery, setSearchQuery] = React.useState("");
  const [sorting, setSorting] = React.useState<SortingState>([
    { id: "startAt", desc: true },
  ]);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [newSheetOpen, setNewSheetOpen] = React.useState(false);

  // Reject dialog state
  const [rejectTarget, setRejectTarget] = React.useState<EventItem | null>(null);
  const [rejectComment, setRejectComment] = React.useState("");

  const effectiveBank: BankFilter = isOperator
    ? bankFilter
    : ((account.bankId as BankFilter) ?? "bank_a");

  const scopedCtx = React.useMemo(
    () => ({
      ...queryContext,
      bankId: effectiveBank,
      channel: "all" as const,
    }),
    [queryContext, effectiveBank]
  );

  const allEvents = React.useMemo(
    () => dataSource.getEvents(scopedCtx),
    [scopedCtx]
  );

  const timeline = React.useMemo(
    () => dataSource.getTimelineSeries(scopedCtx),
    [scopedCtx]
  );

  const filteredEvents = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allEvents.filter((evt) => {
      if (categoryFilter !== "all" && evt.category !== categoryFilter) {
        return false;
      }
      if (statusFilter !== "all" && evt.status !== statusFilter) {
        return false;
      }
      if (q) {
        const title = resolveEventTitle(evt, tEvents).toLowerCase();
        const desc = resolveEventDescription(evt, tEvents).toLowerCase();
        const cat = tCommon(`categories.${evt.category}`).toLowerCase();
        const bankLabel = tCommon(`banks.${evt.bankId ?? "global"}`).toLowerCase();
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
  }, [allEvents, categoryFilter, statusFilter, searchQuery, tEvents, tCommon]);

  const pendingEvents = React.useMemo(
    () =>
      allEvents
        .filter((e) => e.status === "pending_approval")
        .sort((a, b) => a.startAt.localeCompare(b.startAt)),
    [allEvents]
  );

  const selectedEvent =
    allEvents.find((event) => event.id === selectedId) ?? null;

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
              <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-surface-subtle text-muted-foreground">
                <CategoryIcon category={evt.category} className="size-4" />
              </span>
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
              { day: "numeric", month: "short", timeZone: "UTC" }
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
        cell: ({ row }) => (
          <div className="flex items-center gap-2 text-xs">
            <span className="font-mono font-semibold text-foreground tabular-nums">
              +{row.original.estimatedLiftPct}%
            </span>
            <ConfidenceMark confidence={row.original.confidence} />
            <span className="hidden text-muted-foreground xl:inline">
              {tCommon(`confidence.${row.original.confidence}`)}
            </span>
          </div>
        ),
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
            <StatusBadge status={row.original.status} />
            <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
          </div>
        ),
      },
    ],
    [t, tCommon, tEvents, format]
  );

  const table = useLegacyTable({
    data: filteredEvents,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  function handleConfirmReject() {
    if (!rejectTarget || !rejectComment.trim()) return;
    rejectEvent(rejectTarget.id, rejectComment.trim());
    toast(tCommon("toasts.eventRejected"));
    setRejectTarget(null);
    setRejectComment("");
  }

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
            <TabsTrigger value="list">{t("tabs.list")}</TabsTrigger>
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
              onClick={() => setNewSheetOpen(true)}
            >
              <PlusIcon className="size-4" />
              {t("newEvent")}
            </Button>
          )}
        </div>

        {/* Filters for List tab (Calendar tab places its filters inline in the month toolbar) */}
        {activeTab === "list" && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-64">
              <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t("searchPlaceholder")}
                className="h-9 bg-card pl-8 text-xs shadow-none"
              />
            </div>

            <Select
              value={categoryFilter}
              onValueChange={(v) =>
                setCategoryFilter(v as "all" | EventCategory)
              }
            >
              <SelectTrigger className="h-9 rounded-md border-border/80 bg-card px-2 text-xs font-medium shadow-none hover:bg-surface-subtle sm:px-3">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start">
                {CATEGORIES.map((cat) => (
                  <SelectItem key={cat} value={cat}>
                    {cat === "all"
                      ? t("allCategories")
                      : tCommon(`categories.${cat}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {isOperator && (
              <BankCombobox value={bankFilter} onChange={setBankFilter} />
            )}

            <Select
              value={statusFilter}
              onValueChange={(v) =>
                setStatusFilter(v as "all" | EventStatus)
              }
            >
              <SelectTrigger className="h-9 rounded-md border-border/80 bg-card px-3 text-xs font-medium shadow-none hover:bg-surface-subtle">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start">
                {STATUSES.map((st) => (
                  <SelectItem key={st} value={st}>
                    {st === "all"
                      ? t("allStatuses")
                      : tCommon(`status.${st}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {/* TAB 1: MONTH CALENDAR */}
        <TabsContent value="calendar" className="mt-0">
          <EventsCalendar
            events={filteredEvents}
            timeline={timeline}
            nowIso={getDemoStepMeta(queryContext.demoStep).nowIso}
            onSelectEvent={(id) => setSelectedId(id)}
            toolbarFilters={
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={categoryFilter}
                  onValueChange={(v) =>
                    setCategoryFilter(v as "all" | EventCategory)
                  }
                >
                  <SelectTrigger className="h-8 rounded-md border-border/80 bg-card px-2.5 text-xs font-medium shadow-none hover:bg-surface-subtle">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent align="start">
                    {CATEGORIES.map((cat) => (
                      <SelectItem key={cat} value={cat}>
                        {cat === "all"
                          ? t("allCategories")
                          : tCommon(`categories.${cat}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {isOperator && (
                  <BankCombobox
                    value={bankFilter}
                    onChange={setBankFilter}
                    className="h-8"
                  />
                )}
              </div>
            }
          />
        </TabsContent>

        {/* TAB 2: SORTABLE LIST TABLE */}
        <TabsContent value="list" className="mt-0">
          <div className="overflow-hidden rounded-xl border border-border bg-card">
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
                {table.getRowModel().rows.length === 0 ? (
                  <TableRow className="hover:bg-transparent">
                    <TableCell
                      colSpan={6}
                      className="px-4 py-10 text-center text-sm text-muted-foreground"
                    >
                      {t("empty")}
                    </TableCell>
                  </TableRow>
                ) : (
                  table.getRowModel().rows.map((row) => (
                    <TableRow
                      key={row.id}
                      onClick={() => setSelectedId(row.original.id)}
                      className="h-14 cursor-pointer"
                    >
                      {row.getVisibleCells().map((cell) => (
                        <TableCell key={cell.id} className="px-4">
                          {flexRender(
                            cell.column.columnDef.cell,
                            cell.getContext()
                          )}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </TabsContent>

        {/* TAB 3: OPERATOR APPROVALS QUEUE WITH FORECAST PREVIEW */}
        {isOperator && (
          <TabsContent value="approvals" className="mt-0 flex flex-col gap-4">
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
              pendingEvents.map((evt) => {
                const impact = dataSource.getEventImpact(scopedCtx, evt.id);
                const title = resolveEventTitle(evt, tEvents);
                const description = resolveEventDescription(evt, tEvents);

                return (
                  <article
                    key={evt.id}
                    className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-subtle text-muted-foreground">
                          <CategoryIcon
                            category={evt.category}
                            className="size-4"
                          />
                        </span>
                        <div className="flex flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold text-muted-foreground">
                              {tCommon(`banks.${evt.bankId ?? "global"}`)}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              ·
                            </span>
                            <span className="font-mono text-xs text-muted-foreground tabular-nums">
                              {format.dateTime(new Date(evt.startAt), {
                                weekday: "short",
                                day: "numeric",
                                month: "short",
                                hour: "2-digit",
                                minute: "2-digit",
                                timeZone: "UTC",
                              })}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setSelectedId(evt.id)}
                            className="text-left text-base font-semibold text-foreground hover:underline"
                          >
                            {title}
                          </button>
                          <p className="max-w-2xl text-[13px] text-muted-foreground">
                            {description}
                          </p>
                        </div>
                      </div>
                      <StatusBadge status={evt.status} />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {evt.channels.map((ch) => (
                        <ChannelPill key={ch} channel={ch} />
                      ))}
                      <span className="ml-1 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                        <ConfidenceMark confidence={evt.confidence} />
                        {tCommon(`confidence.${evt.confidence}`)} ·{" "}
                        {tCommon(`impact.${evt.expectedImpact}`)}
                      </span>
                    </div>

                    {/* Inline before/after forecast preview */}
                    {impact && (
                      <div className="rounded-lg border border-border/80 bg-surface-subtle/50 p-4">
                        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium text-foreground">
                            {t("approvals.forecastPreview", {
                              channel: tCommon(
                                `channels.${impact.primaryChannel}`
                              ),
                              pct: evt.estimatedLiftPct,
                            })}
                          </span>
                          <EventComparisonLegend />
                        </div>
                        <ForecastChart
                          series={impact.series}
                          granularity="hourly"
                          compareWithoutEvent
                          enableZoom={false}
                          height={135}
                        />
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3">
                      <span className="font-mono text-xs text-muted-foreground">
                        {t("approvals.submittedBy", { email: evt.createdBy })}
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setRejectTarget(evt);
                            setRejectComment("");
                          }}
                        >
                          {t("approvals.reject")}
                        </Button>
                        <Button
                          size="sm"
                          className="star-action"
                          onClick={() => {
                            approveEvent(evt.id);
                            const primaryChannel = evt.channels[0] ?? "all";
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
                          {t("approvals.approve")}
                        </Button>
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </TabsContent>
        )}
      </Tabs>

      {/* Reject event dialog with required comment */}
      <Dialog
        open={rejectTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setRejectTarget(null);
            setRejectComment("");
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("approvals.rejectDialogTitle")}</DialogTitle>
            <DialogDescription>
              {rejectTarget
                ? t("approvals.rejectDialogDesc", {
                    title: resolveEventTitle(rejectTarget, tEvents),
                  })
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2 py-2">
            <Label htmlFor="reject-reason" className="text-xs font-medium">
              {t("approvals.rejectCommentLabel")}
            </Label>
            <Textarea
              id="reject-reason"
              value={rejectComment}
              onChange={(e) => setRejectComment(e.target.value)}
              placeholder={t("approvals.rejectCommentPlaceholder")}
              rows={3}
              className="bg-card text-sm"
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setRejectTarget(null);
                setRejectComment("");
              }}
            >
              {t("approvals.cancel")}
            </Button>
            <Button
              disabled={!rejectComment.trim()}
              onClick={handleConfirmReject}
              className="bg-foreground text-background hover:bg-foreground/90"
            >
              {t("approvals.rejectConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <NewEventSheet
        open={newSheetOpen}
        onOpenChange={setNewSheetOpen}
        onCreated={(id) => setSelectedId(id)}
      />

      <EventSheet
        event={selectedEvent}
        open={selectedEvent !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
      />
    </div>
  );
}
