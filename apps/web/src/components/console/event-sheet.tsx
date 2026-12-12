"use client";

import * as React from "react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUturnLeftIcon,
  CalendarDaysIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  PencilSquareIcon,
  PlusIcon,
  XMarkIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Link, useRouter } from "@/i18n/navigation";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { ConfirmEventApproval } from "@/components/console/confirm-event-approval";
import { Textarea } from "@/components/ui/textarea";
import {
  useAlertsQuery,
  useEventHistoryQuery,
  useEventImpactQuery,
} from "@/lib/api/hooks";
import { IS_API_MODE } from "@/lib/api/config";
import {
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
import { isSatimRole } from "@/lib/demo-accounts";
import { CategoryIcon } from "./icons";
import {
  ChannelPill,
  ConfidenceMark,
  SeverityDot,
  StatusBadge,
} from "./status-badges";
import { ExpandableText } from "./expandable-text";
import { NewEventSheet } from "@/components/events/new-event-sheet";
import { PAYMENT_TIME_ZONE, paymentDate } from "@/lib/payment-time";
import { cn } from "@/lib/utils";

interface EventSheetProps {
  event: EventItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Optional YYYY-MM-DD when opened by clicking a calendar day cell */
  dateKey?: string | null;
  /** Events occurring on `dateKey` (used when viewing a day cell overview) */
  dayEvents?: EventItem[];
  /** Callback when picking an event from a multi-event day list */
  onSelectEvent?: (eventId: string) => void;
  /** Callback to return from a single event back to the multi-event day list */
  onBackToDay?: () => void;
  /** Callback to open NewEventSheet pre-filled with `dateKey` */
  onAddEventForDate?: (dateKey: string) => void;
  /** Optional parent handler for Reject (e.g. EventsView's Reject dialog) */
  onRequestReject?: (event: EventItem) => void;
}

function getImpactComparison(impact: EventImpactDetail) {
  const start = Date.parse(impact.event.startAt);
  const end = Date.parse(impact.event.endAt);
  let comparison:
    | { timestamp: string; forecast: number; baseline: number }
    | undefined;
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

export function EventSheet({
  event,
  open,
  onOpenChange,
  dateKey = null,
  dayEvents = [],
  onSelectEvent,
  onBackToDay,
  onAddEventForDate,
  onRequestReject,
}: EventSheetProps) {
  const tEvents = useTranslations("eventsData");
  const tCommon = useTranslations("common");
  const tSheet = useTranslations("eventSheet");
  const tBank = useTranslations("pages.bankSpace");
  const tAlerts = useTranslations("pages.alerts");
  const tAlertContent = useTranslations("alertsData");
  const tApprovals = useTranslations("pages.events.approvals");
  const format = useFormatter();
  const router = useRouter();
  const { queryContext, approveEvent, rejectEvent, withdrawEvent } = useDemoReplay();
  const { account } = useDemoSession();

  const [inlineRejectOpen, setInlineRejectOpen] = React.useState(false);
  const rejectTrigger = React.useRef<HTMLButtonElement | null>(null);
  const [inlineRejectReason, setInlineRejectReason] = React.useState("");
  const [withdrawOpen, setWithdrawOpen] = React.useState(false);
  const [withdrawReason, setWithdrawReason] = React.useState("");
  const withdrawTrigger = React.useRef<HTMLButtonElement | null>(null);
  const [editingEvent, setEditingEvent] = React.useState<EventItem | null>(null);

  React.useEffect(() => {
    setInlineRejectOpen(false);
    setInlineRejectReason("");
    setWithdrawOpen(false);
    setWithdrawReason("");
  }, [open, event?.id, dateKey]);

  const isOperator = isSatimRole(account.role);
  const canCreate = account.role !== "BANK_USER";
  const showImpact =
    !event?.sharedOnly && (isOperator || event?.status === "approved");

  const impact = useEventImpactQuery(
    queryContext,
    open && event && showImpact ? event : null
  );
  const liveHistory = useEventHistoryQuery(open && event ? event : null);
  const resolvedEvent = React.useMemo(
    () => (event ? { ...event, history: liveHistory.length ? liveHistory : event.history } : null),
    [event, liveHistory]
  );

  const allAlerts = useAlertsQuery(queryContext);
  const linkedAlerts = React.useMemo(() => {
    if (!event || isOperator) return [];
    const nowIso = IS_API_MODE
      ? "2026-11-01T00:00:00+01:00"
      : getDemoStepMeta(queryContext.demoStep).nowIso;
    return allAlerts
      .filter((alert) => alert.eventId === event.id && isActiveAlert(alert, nowIso))
      .sort((a, b) => a.peakAt.localeCompare(b.peakAt));
  }, [event, isOperator, allAlerts, queryContext.demoStep]);

  const editSheetElement = (
    <NewEventSheet
      open={editingEvent !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) setEditingEvent(null);
      }}
      editEvent={editingEvent}
    />
  );

  if (!event && !dateKey) return editSheetElement;

  const formattedDayHeading = dateKey
    ? format.dateTime(new Date(`${dateKey}T12:00:00Z`), {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      })
    : "";

  const formattedDayShort = dateKey
    ? format.dateTime(new Date(`${dateKey}T12:00:00Z`), {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      })
    : "";

  // Mode 1: Day overview (0 events or multiple events on a clicked calendar date)
  if (!event && dateKey) {
    const isEmpty = dayEvents.length === 0;
    return (
      <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          aria-describedby={undefined}
          className={isEmpty ? "sm:max-w-md" : "sm:max-w-lg"}
        >
          <DialogHeader className="pr-8">
            <DialogTitle className="text-base font-semibold tracking-tight text-foreground first-letter:uppercase">
              {formattedDayHeading}
            </DialogTitle>
            <p className="text-xs text-muted-foreground">
              {isEmpty
                ? tSheet("dayEmptyTitle")
                : tSheet("dayEventCount", { count: dayEvents.length })}
            </p>
          </DialogHeader>

          {isEmpty ? (
            <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border bg-surface-subtle/45 px-5 py-7 text-center">
              <span className="inline-flex size-10 items-center justify-center rounded-full bg-card text-muted-foreground ring-1 ring-border">
                <CalendarDaysIcon aria-hidden="true" className="size-5" />
              </span>
              <p className="max-w-xs text-xs text-muted-foreground">
                {tSheet("dayEmptyDesc")}
              </p>
              {canCreate && onAddEventForDate && (
                <Button
                  type="button"
                  size="sm"
                  className="star-action mt-1 gap-1.5"
                  onClick={() => {
                    onOpenChange(false);
                    onAddEventForDate(dateKey);
                  }}
                >
                  <PlusIcon aria-hidden="true" className="size-4" />
                  {tSheet("addEventOnDay")}
                </Button>
              )}
            </div>
          ) : (
            <>
              <ul className="max-h-[55dvh] divide-y divide-border/75 overflow-y-auto rounded-lg border border-border bg-card">
                {dayEvents.map((item) => {
                  const isPeak =
                    item.linkedToPeak || item.expectedImpact === "high";
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => onSelectEvent?.(item.id)}
                        className="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors hover:bg-surface-subtle/60 focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <CategoryIcon
                            category={item.category}
                            colored
                            className="size-4.5 shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-foreground">
                              {resolveEventTitle(item, tEvents)}
                            </p>
                            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                              <span>
                                {format.dateTime(new Date(item.startAt), {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                  hour12: false,
                                  timeZone: PAYMENT_TIME_ZONE,
                                })}
                                –
                                {format.dateTime(new Date(item.endAt), {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                  hour12: false,
                                  timeZone: PAYMENT_TIME_ZONE,
                                })}
                              </span>
                              <span>·</span>
                              <span>
                                {tCommon(`banks.${item.bankId ?? "global"}`)}
                              </span>
                              {item.status === "pending_approval" && (
                                <StatusBadge
                                  status={item.status}
                                  compact
                                  className="px-1.5 py-0 text-[11px]"
                                />
                              )}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <span
                            className={cn(
                              "inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums",
                              isPeak
                                ? "bg-brand-tint text-brand-primary"
                                : "bg-surface-subtle text-foreground ring-1 ring-border/70"
                            )}
                          >
                            {tCommon(`impact.${item.expectedImpact}`)}
                          </span>
                          <ChevronRightIcon
                            aria-hidden="true"
                            className="size-4 text-muted-foreground"
                          />
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>

              {canCreate && onAddEventForDate && (
                <DialogFooter>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="gap-1.5 bg-card shadow-none"
                    onClick={() => {
                      onOpenChange(false);
                      onAddEventForDate(dateKey);
                    }}
                  >
                    <PlusIcon aria-hidden="true" className="size-4" />
                    {tSheet("addEventOnDay")}
                  </Button>
                </DialogFooter>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
      {editSheetElement}
      </>
    );
  }

  // Mode 2: Single Event Overview Dialog
  if (!event) return editSheetElement;

  const start = new Date(event.startAt);
  const end = new Date(event.endAt);
  const spansDays = paymentDate(start) !== paymentDate(end);
  const history = [...(resolvedEvent?.history ?? event.history)].sort(
    (a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)
  );
  const review =
    account.bankId && event.bankId === account.bankId
      ? history.find(
          (item) => item.action === "rejected" || item.action === "approved"
        )
      : undefined;
  const comparison =
    !isOperator && impact && linkedAlerts.length === 0
      ? getImpactComparison(impact)
      : undefined;

  const formatHour = (timestamp: string) =>
    format.dateTime(new Date(timestamp), {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: PAYMENT_TIME_ZONE,
    });

  const isPendingOperator =
    event.status === "pending_approval" && isOperator;
  const canEdit =
    !event.sharedOnly &&
    event.status !== "withdrawn" &&
    (isOperator
      ? event.visibility === "global"
      : account.role === "BANK_ADMIN" &&
        event.bankId === account.bankId &&
        (event.status === "pending_approval" || event.status === "org_private"));
  const canWithdraw =
    !event.sharedOnly &&
    event.status !== "withdrawn" &&
    (isOperator
      ? event.visibility === "global"
      : account.role === "BANK_ADMIN" && event.bankId === account.bankId);
  const showViewForecast =
    event.status === "approved" && !event.sharedOnly && isOperator;
  const showFooter =
    isPendingOperator || canEdit || canWithdraw || showViewForecast;
  const isHighLift = event.linkedToPeak || event.expectedImpact === "high";
  const pairedLift = impact?.channelSummaries.find((entry) => entry.channel === impact.selectedChannel)?.liftPct;
  const primaryChannel = event.channels[0] ?? "all";

  const formattedWindow = spansDays
    ? `${format.dateTime(start, {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: PAYMENT_TIME_ZONE,
      })} – ${format.dateTime(end, {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: PAYMENT_TIME_ZONE,
      })}`
    : `${format.dateTime(start, {
        day: "numeric",
        month: "short",
        timeZone: PAYMENT_TIME_ZONE,
      })} · ${format.dateTime(start, {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: PAYMENT_TIME_ZONE,
      })}–${format.dateTime(end, {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: PAYMENT_TIME_ZONE,
      })}`;

  async function handleApprove() {
    if (!event) return;
    try {
      await approveEvent(event.id);
      onOpenChange(false);
      toast.success(tCommon("toasts.eventApproved"), {
        action: {
          label: tCommon("actions.viewForecast"),
          onClick: () =>
            router.push(`/forecasts?channel=${primaryChannel}&horizon=24h`),
        },
      });
    } catch {
      toast.error(tCommon("toasts.actionFailed"));
    }
  }

  function handleRejectClick() {
    if (!event) return;
    if (onRequestReject) {
      onOpenChange(false);
      onRequestReject(event);
    } else {
      setInlineRejectOpen(true);
    }
  }

  async function handleConfirmInlineReject() {
    if (!event || !inlineRejectReason.trim()) return;
    try {
      await rejectEvent(event.id, inlineRejectReason.trim());
      toast(tCommon("toasts.eventRejected"));
      setInlineRejectOpen(false);
      setInlineRejectReason("");
      onOpenChange(false);
    } catch {
      toast.error(tCommon("toasts.actionFailed"));
    }
  }

  async function handleConfirmWithdraw() {
    if (!event) return;
    try {
      await withdrawEvent(event.id, withdrawReason);
      toast.success(tCommon("toasts.eventWithdrawn"));
      setWithdrawOpen(false);
      setWithdrawReason("");
      onOpenChange(false);
    } catch {
      toast.error(tCommon("toasts.actionFailed"));
    }
  }

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-xl">
        <div className="flex max-h-[78dvh] flex-col gap-4 overflow-y-auto pr-0.5">
          {/* Optional back link when opened from a multi-event calendar day */}
          {dateKey && dayEvents.length > 1 && onBackToDay && (
            <button
              type="button"
              onClick={onBackToDay}
              className="inline-flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
              {tSheet("backToDay", { date: formattedDayShort })}
            </button>
          )}

          {/* Header: Category icon + title + status */}
          <DialogHeader className="gap-2 pr-8">
            <div className="flex items-start gap-3">
              <CategoryIcon
                category={event.category}
                colored
                className="mt-1 size-5 shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    {tCommon(`categories.${event.category}`)}
                  </span>
                  <StatusBadge status={event.status} compact />
                </div>
                <DialogTitle className="mt-1 text-lg leading-snug font-semibold tracking-tight text-foreground">
                  {resolveEventTitle(event, tEvents)}
                </DialogTitle>
              </div>
            </div>
            <ExpandableText
              key={event.id}
              text={resolveEventDescription(event, tEvents)}
              className="text-[13px] leading-relaxed text-muted-foreground"
            />
          </DialogHeader>

          {/* Structured metadata strip (crisp, non-wrapping) */}
          <dl className="grid grid-cols-1 gap-x-5 gap-y-3 border-t border-border/80 pt-3.5 text-xs sm:grid-cols-3">
            <div>
              <dt className="text-muted-foreground">{tSheet("schedule")}</dt>
              <dd className="mt-1 font-medium text-foreground tabular-nums">
                {formattedWindow}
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
              <dt className="text-muted-foreground">{tSheet("confidence")}</dt>
              <dd className="mt-1 flex items-center gap-1.5 font-medium text-foreground">
                <ConfidenceMark confidence={event.confidence} />
                {tCommon(`confidence.${event.confidence}`)}
              </dd>
            </div>
          </dl>

          {/* Affected channels row */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground">
              {tSheet("affectedChannels")}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {event.channels.map((ch) => (
                <ChannelPill
                  key={ch}
                  channel={ch}
                  highlight={event.linkedToPeak && ch === event.channels[0]}
                />
              ))}
            </div>
          </div>

          {review && (review.customComment || review.commentKey) && (
            <div className="rounded-lg border border-border bg-surface-subtle/70 p-3">
              <p className="mb-1 text-xs font-semibold text-foreground">
                {tBank("reviewFeedback")}
              </p>
              <ExpandableText
                text={
                  review.customComment ??
                  tEvents(`history.${review.commentKey}`)
                }
                className="text-xs text-muted-foreground"
              />
            </div>
          )}

          {/* Slim impact summary strip */}
          {showImpact && (
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/80 bg-surface-subtle/60 px-4 py-3">
                <div className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {pairedLift != null ? tSheet("estimatedEffect") : tCommon("chart.declaredImpact")}
                  </span>
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span
                      className={cn(
                        "text-xl font-bold tabular-nums",
                        isHighLift ? "text-brand-primary" : "text-foreground"
                      )}
                    >
                      {pairedLift != null
                        ? format.number(pairedLift / 100, { style: "percent", signDisplay: "exceptZero" })
                        : tCommon(`impact.${event.expectedImpact}`)}
                    </span>
                  </div>
                </div>

                {isOperator && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="gap-1.5 bg-card text-xs shadow-none"
                    onClick={() => {
                      onOpenChange(false);
                      router.push(`/forecasts?tab=impact&event=${event.id}`);
                    }}
                  >
                    {tSheet("viewImpact")}
                    <ArrowRightIcon aria-hidden="true" className="size-3.5" />
                  </Button>
                )}
              </div>

              {/* Bank-role hourly comparison when no active linked alerts */}
              {impact && comparison && (
                <div className="rounded-lg border border-border/80 bg-surface-subtle/40 px-4 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-xs font-medium text-foreground">
                      {tSheet("largestHourlyIncrease")}
                    </p>
                    <p className="flex items-baseline gap-1.5 text-xs text-muted-foreground">
                      <span>{tCommon(`channels.${impact.primaryChannel}`)}</span>
                      <span>·</span>
                      <time dateTime={comparison.timestamp} className="tabular-nums">
                        {formatHour(comparison.timestamp)}
                      </time>
                    </p>
                  </div>
                  <dl className="mt-2.5 grid grid-cols-2 gap-3 border-t border-border/70 pt-2.5">
                    <div>
                      <dt className="text-[11px] text-muted-foreground">
                        {tCommon("chart.withoutEvent")}
                      </dt>
                      <dd className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">
                        {format.number(comparison.baseline)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-muted-foreground">
                        {tCommon("chart.withEvent")}
                      </dt>
                      <dd className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">
                        {format.number(comparison.forecast)}
                      </dd>
                    </div>
                  </dl>
                </div>
              )}
            </div>
          )}

          {/* Bank-role linked active peak alerts */}
          {linkedAlerts.length > 0 && (
            <section className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold text-foreground">
                {tSheet("linkedAlerts")}
              </h3>
              <div className="divide-y divide-border rounded-lg border border-border">
                {linkedAlerts.map((alert) => (
                  <Collapsible key={alert.id} className="px-3">
                    <CollapsibleTrigger className="group/peak flex w-full items-start justify-between gap-3 rounded-sm py-2.5 text-left focus-visible:outline-2 focus-visible:outline-ring">
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold">
                          {tCommon(`channels.${alert.channel}`)}
                          <span className="inline-flex items-center gap-1.5 font-medium">
                            <SeverityDot severity={alert.severity} />
                            {tAlerts("priorityLevel", { level: alert.severity })}
                          </span>
                        </span>
                        <time
                          dateTime={alert.peakAt}
                          className="text-xs text-muted-foreground tabular-nums"
                        >
                          {formatHour(alert.peakAt)}
                        </time>
                        <span className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                          <span>
                            {tAlerts("bar.forecast", {
                              volume: format.number(alert.forecastVolume),
                            })}
                          </span>
                          <span>
                            {tAlerts("bar.threshold", {
                              threshold: format.number(alert.thresholdValue),
                            })}
                          </span>
                        </span>
                      </span>
                      <ChevronDownIcon
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0 text-muted-foreground motion-safe:transition-transform group-aria-expanded/peak:rotate-180"
                      />
                    </CollapsibleTrigger>
                    <CollapsibleContent className="flex flex-col items-start gap-2 border-t border-border py-2.5">
                      <p className="text-xs leading-relaxed text-foreground">
                        {tAlertContent(alert.suggestedActionKey)}
                      </p>
                      <Button asChild variant="outline" size="sm">
                        <Link
                          href={`${BANK_PAGE_ROUTES["/alerts"]}#${alert.id}`}
                          onClick={() => onOpenChange(false)}
                        >
                          {tSheet("viewAlert")}
                        </Link>
                      </Button>
                    </CollapsibleContent>
                  </Collapsible>
                ))}
              </div>
            </section>
          )}

          {/* Inline reject box (when opened outside EventsView) */}
          <ConfirmAction
            open={inlineRejectOpen}
            onOpenChange={setInlineRejectOpen}
            returnFocus={rejectTrigger}
            title={tApprovals("rejectDialogTitle")}
            description={tApprovals("rejectDialogDesc", { title: resolveEventTitle(event, tEvents) })}
            confirmLabel={tApprovals("rejectConfirm")}
            onConfirm={handleConfirmInlineReject}
            disabled={!inlineRejectReason.trim()}
            destructive
          >
            <div className="flex flex-col gap-2">
              <label htmlFor="event-dialog-reject-reason" className="text-sm font-medium">
                {tApprovals("rejectCommentLabel")}
              </label>
              <Textarea
                id="event-dialog-reject-reason"
                value={inlineRejectReason}
                onChange={(e) => setInlineRejectReason(e.target.value)}
                placeholder={tApprovals("rejectCommentPlaceholder")}
                rows={3}
                required
              />
            </div>
          </ConfirmAction>

          <ConfirmAction
            open={withdrawOpen}
            onOpenChange={setWithdrawOpen}
            returnFocus={withdrawTrigger}
            title={tSheet("withdrawDialogTitle")}
            description={tSheet("withdrawDialogDesc", {
              title: resolveEventTitle(event, tEvents),
            })}
            confirmLabel={tSheet("withdrawConfirm")}
            onConfirm={() => void handleConfirmWithdraw()}
            destructive
          >
            <div className="flex flex-col gap-2">
              <label
                htmlFor="event-dialog-withdraw-reason"
                className="text-sm font-medium"
              >
                {tSheet("withdrawReasonLabel")}
              </label>
              <Textarea
                id="event-dialog-withdraw-reason"
                value={withdrawReason}
                onChange={(e) => setWithdrawReason(e.target.value)}
                placeholder={tSheet("withdrawReasonPlaceholder")}
                rows={2}
              />
            </div>
          </ConfirmAction>

          {/* Collapsible Audit History */}
          {!event.sharedOnly && (
            <details
              key={event.id}
              className="group/audit border-t border-border/80 pt-2"
            >
              <summary className="flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 rounded-md px-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                <span className="flex items-center gap-2">
                  {tSheet("historyTitle")}
                  {history.length > 0 && (
                    <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground tabular-nums">
                      {history.length}
                    </span>
                  )}
                </span>
                <ChevronDownIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open/audit:rotate-180"
                />
              </summary>
              {history.length ? (
                <ol className="mt-2 divide-y divide-border/70 px-1.5">
                  {history.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-col gap-0.5 py-2.5 first:pt-1 last:pb-0"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <span className="text-xs font-medium text-foreground">
                          {tEvents(`history.${item.action}`)}
                        </span>
                        <time
                          dateTime={item.timestamp}
                          className="text-[11px] text-muted-foreground tabular-nums"
                        >
                          {format.dateTime(new Date(item.timestamp), {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                            hour12: false,
                            timeZone: PAYMENT_TIME_ZONE,
                          })}
                        </time>
                      </div>
                      <p className="wrap-anywhere text-[11px] text-muted-foreground">
                        {item.actorEmail}
                      </p>
                      {(item.customComment || item.commentKey) && (
                        <ExpandableText
                          text={
                            item.customComment ??
                            tEvents(`history.${item.commentKey}`)
                          }
                          className="mt-0.5 text-xs text-foreground"
                        />
                      )}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="mt-2 px-1.5 text-xs text-muted-foreground">
                  {tSheet("historyEmpty")}
                </p>
              )}
            </details>
          )}
        </div>

        {/* Footer actions */}
        {showFooter && (
          <DialogFooter className="flex-wrap gap-2 sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              {canEdit && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="gap-1.5 bg-card shadow-none"
                  onClick={() => {
                    const target = event;
                    onOpenChange(false);
                    setEditingEvent(target);
                  }}
                >
                  <PencilSquareIcon aria-hidden="true" className="size-4" />
                  {tSheet("editEvent")}
                </Button>
              )}
              {canWithdraw && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="gap-1.5 border-brand-primary/30 bg-card text-brand-primary shadow-none hover:bg-brand-tint hover:text-brand-dark"
                  onClick={(click) => {
                    withdrawTrigger.current = click.currentTarget;
                    setWithdrawOpen(true);
                  }}
                >
                  <ArrowUturnLeftIcon aria-hidden="true" className="size-4" />
                  {tSheet("withdrawEvent")}
                </Button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isPendingOperator ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="gap-1.5 bg-card shadow-none"
                    onClick={(click) => {
                      rejectTrigger.current = click.currentTarget;
                      handleRejectClick();
                    }}
                  >
                    <XMarkIcon aria-hidden="true" className="size-4" />
                    {tApprovals("rejectShort")}
                  </Button>
                  <ConfirmEventApproval
                    eventTitle={resolveEventTitle(event, tEvents)}
                    onConfirm={handleApprove}
                    trigger={
                      <Button
                        type="button"
                        size="sm"
                        className="gap-1.5 bg-status-ok text-white hover:bg-emerald-700"
                      >
                        <CheckIcon aria-hidden="true" className="size-4" />
                        {tApprovals("approveShort")}
                      </Button>
                    }
                  />
                </>
              ) : showViewForecast ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="gap-1.5 bg-card shadow-none"
                  onClick={() => {
                    onOpenChange(false);
                    router.push(
                      `/forecasts?channel=${primaryChannel}&horizon=24h`
                    );
                  }}
                >
                  {tCommon("actions.viewForecast")}
                  <ArrowRightIcon aria-hidden="true" className="size-3.5" />
                </Button>
              ) : null}
            </div>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
    {editSheetElement}
    </>
  );
}
