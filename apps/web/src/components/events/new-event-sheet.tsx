"use client";

import * as React from "react";
import {
  ArrowPathIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  ClockIcon,
  DocumentTextIcon,
  GlobeAltIcon,
  LockClosedIcon,
  PaperAirplaneIcon,
} from "@heroicons/react/20/solid";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { CategoryIcon, ChannelIcon } from "@/components/console/icons";
import { SeverityDot } from "@/components/console/status-badges";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { isSatimRole } from "@/lib/demo-accounts";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupTextarea } from "@/components/ui/input-group";
import { AiButton } from "@/components/ui/ai-button";
import { AiBotIcon } from "@/components/console/ai-bot-icon";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Message, MessageAvatar, MessageContent } from "@/components/ui/message";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { IS_API_MODE } from "@/lib/api/config";
import { resolveEventDescription, resolveEventTitle } from "@/lib/data";
import type {
  ChannelId,
  EventCategory,
  EventConfidence,
  EventImpact,
  EventItem,
  EventStatus,
  EventVisibility,
} from "@/lib/data/types";
import { AgentUnavailableError, runAgent, type AgentTurn } from "@/lib/agent-client";
import {
  DRAFT_TEXT_LIMIT,
  EVENT_CATEGORIES,
  EVENT_CHANNELS,
  EVENT_CONFIDENCES,
  EVENT_IMPACTS,
  createServerEvent,
  EventsApiUnavailableError,
  readDraftFields,
  requestEventDraft,
  type EventDraftFields,
} from "@/lib/event-draft";
import { PAYMENT_TIME_OFFSET, paymentDate, paymentTime } from "@/lib/payment-time";
import { cn } from "@/lib/utils";
import { EventDatePicker } from "./event-date-picker";
import { EventTimingCheck, type TimingWindowFields } from "./event-timing-check";

const INITIAL_FIELDS: EventDraftFields = {
  title: "",
  category: "housing_deadline",
  startDate: "2026-12-19",
  startTime: "08:00",
  endDate: "2026-12-19",
  endTime: "20:00",
  channels: ["internet", "mobile"],
  expectedImpact: "high",
  confidence: "estimated",
  description: "",
};

const API_REFERENCE_DATE = "2026-11-01";
const API_DEFAULT_DATE = "2026-11-04";

function defaultFields(today: string): EventDraftFields {
  const baseDate = IS_API_MODE ? API_DEFAULT_DATE : INITIAL_FIELDS.startDate;
  const date = today > baseDate ? today : baseDate;
  return { ...INITIAL_FIELDS, startDate: date, endDate: date };
}

function getEventWindow(fields: EventDraftFields, minDate: string) {
  const start = Date.parse(`${fields.startDate}T${fields.startTime}${PAYMENT_TIME_OFFSET}`);
  const end = Date.parse(`${fields.endDate}T${fields.endTime}${PAYMENT_TIME_OFFSET}`);

  if (fields.startDate < minDate) return { error: "startDatePast" } as const;
  if (fields.endDate < fields.startDate) return { error: "endDateBeforeStart" } as const;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { error: "invalidEventDates" } as const;
  if (end <= start) return { error: "endTimeAfterStart" } as const;
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
}

const IMPACT_TONES = { low: "neutral", medium: "warning", high: "peak" } as const;
const CONFIDENCE_STYLES = {
  confirmed: { tone: "confirmed", Icon: CheckCircleIcon, color: "text-status-ok" },
  estimated: { tone: "information", Icon: ClockIcon, color: "text-accent-blue" },
  proposed: { tone: "warning", Icon: DocumentTextIcon, color: "text-status-warn" },
} as const;

const SCRUBBER_TONES = {
  neutral: "border-foreground/30 bg-background",
  warning: "border-status-warn/50 bg-amber-50 dark:bg-amber-500/15",
  peak: "border-brand-primary/50 bg-brand-tint",
  confirmed: "border-status-ok/45 bg-emerald-50 dark:bg-emerald-500/15",
  information: "border-accent-blue/45 bg-accent-blue-tint",
};

type ChoiceTone = keyof typeof SCRUBBER_TONES;

function EventChoice<Value extends string>({ label, value, onChange, options, draggable }: {
  label: string;
  value: Value;
  onChange: (value: Value) => void;
  options: ReadonlyArray<{ value: Value; label: string; icon: React.ReactNode; tone: ChoiceTone }>;
  draggable?: boolean;
}) {
  const labelId = React.useId();
  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = options[selectedIndex];
  const drag = React.useRef<{ pointerId: number; startX: number; index: number; moved: boolean } | null>(null);
  const suppressClick = React.useRef(false);

  function focusOption(group: HTMLDivElement, index: number) {
    group.querySelectorAll<HTMLButtonElement>('[role="radio"]')[index]?.focus({ preventScroll: true });
  }

  function handleScrubberKey(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.key === "ArrowLeft" ? -1 : 1;
    const nextIndex = Math.max(0, Math.min(options.length - 1, selectedIndex + step));
    const next = options[nextIndex];
    if (!next) return;
    onChange(next.value);
    focusOption(event.currentTarget, nextIndex);
  }

  function startScrub(event: React.PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return;
    const button = event.target.closest('button[role="radio"]');
    if (!button) return;

    suppressClick.current = false;
    drag.current = { pointerId: event.pointerId, startX: event.clientX, index: selectedIndex, moved: false };
    button.setPointerCapture(event.pointerId);
  }

  function moveScrubber(event: React.PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (!gesture.moved && Math.abs(event.clientX - gesture.startX) < 5) return;

    gesture.moved = true;
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const position = (event.clientX - left) / width;
    const index = Math.max(0, Math.min(options.length - 1, Math.floor(position * options.length)));
    if (index === gesture.index) return;

    gesture.index = index;
    onChange(options[index].value);
  }

  function endScrub(event: React.PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;

    drag.current = null;
    suppressClick.current = gesture.moved;
    if (gesture.moved && event.type === "pointerup") focusOption(event.currentTarget, gesture.index);
  }

  function preventDragClick(event: React.MouseEvent<HTMLDivElement>) {
    if (!suppressClick.current || event.detail === 0) return;
    suppressClick.current = false;
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label id={labelId}>{label}</Label>
      <ToggleGroup
        aria-labelledby={labelId}
        type="single"
        size="lg"
        value={value}
        onKeyDownCapture={handleScrubberKey}
        onPointerDown={draggable ? startScrub : undefined}
        onPointerMove={draggable ? moveScrubber : undefined}
        onPointerUp={draggable ? endScrub : undefined}
        onPointerCancel={draggable ? endScrub : undefined}
        onLostPointerCapture={draggable ? endScrub : undefined}
        onClickCapture={draggable ? preventDragClick : undefined}
        onValueChange={(next) => {
          const option = options.find((item) => item.value === next);
          if (option) onChange(option.value);
        }}
        className={cn(
          "relative isolate grid w-full select-none gap-0 rounded-xl border border-border bg-surface-subtle p-1",
          options.length === 2 ? "grid-cols-2" : "grid-cols-3",
          draggable && "touch-pan-y"
        )}
      >
        {selected && (
          <span aria-hidden="true" className="pointer-events-none absolute inset-1">
            <span
              data-slot="event-choice-selection"
              className={cn(
                "absolute inset-y-0 left-0 rounded-lg shadow-2xs motion-safe:transition-transform motion-safe:duration-[240ms] motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]",
                options.length === 2 ? "w-1/2" : "w-1/3"
              )}
              style={{ transform: `translateX(${selectedIndex * 100}%)` }}
            >
              {options.map((option) => (
                <span
                  key={option.value}
                  className={cn(
                    "absolute inset-0 rounded-lg border motion-safe:transition-opacity motion-safe:duration-[240ms] motion-safe:ease-out",
                    SCRUBBER_TONES[option.tone],
                    option.value === selected.value ? "opacity-100" : "opacity-0"
                  )}
                />
              ))}
            </span>
          </span>
        )}
        {options.map((option) => (
          <ToggleGroupItem
            key={option.value}
            value={option.value}
            className={cn(
              "relative h-full min-h-14 min-w-0 flex-col gap-1.5 whitespace-normal px-1 py-2 text-center text-sm leading-tight text-muted-foreground motion-safe:transition-colors motion-safe:duration-[240ms] hover:bg-transparent hover:text-foreground data-[state=on]:bg-transparent data-[state=on]:font-semibold data-[state=on]:text-foreground sm:min-h-12 sm:flex-row sm:gap-2 sm:px-2",
              draggable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"
            )}
          >
            <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center">{option.icon}</span>
            <span>{option.label}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

export interface EventDraftValues {
  title?: string;
  category?: EventCategory;
  startAt?: string;
  endAt?: string;
  channels?: ChannelId[];
  expectedImpact?: EventImpact;
  confidence?: EventConfidence;
  description?: string;
}

interface NewEventSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (eventId: string) => void;
  onUpdated?: (eventId: string) => void;
  initialDraft?: EventDraftValues | null;
  editEvent?: EventItem | null;
  /**
   * Opened from the navbar assistant: the sheet sits next to the chat, stays
   * non-modal so the user can keep chatting, and hides its own AI box.
   */
  linked?: boolean;
  /** Reports the fields set so far (by the agent or by hand), for the next chat round. */
  onDraftChange?: (draft: Partial<EventDraftFields> & { visibility: EventVisibility }) => void;
}

export function NewEventSheet({
  open,
  onOpenChange,
  onCreated,
  onUpdated,
  initialDraft = null,
  editEvent = null,
  linked = false,
  onDraftChange,
}: NewEventSheetProps) {
  const t = useTranslations("pages.events.form");
  const tEventsData = useTranslations("eventsData");
  const common = useTranslations("common");
  const confirmation = useTranslations("common.confirmations");
  const tBank = useTranslations("pages.bankSpace");
  const locale = useLocale();
  const { account, token } = useDemoSession();
  const { createEvent, updateEvent, ingestServerEvent } = useDemoReplay();
  const isOperator = isSatimRole(account.role);
  const isEditing = editEvent !== null;
  const id = React.useId();
  const today = IS_API_MODE ? API_REFERENCE_DATE : paymentDate(new Date());
  const editStartDate = editEvent ? paymentDate(editEvent.startAt) : null;
  const minAllowedDate =
    editStartDate && editStartDate < today ? editStartDate : today;
  const [fields, setFields] = React.useState(() => defaultFields(today));
  const [visibility, setVisibility] = React.useState<EventVisibility>("global");
  const [error, setError] = React.useState<string | null>(null);
  const [draftText, setDraftText] = React.useState("");
  const [draftNotice, setDraftNotice] = React.useState<{ message: string; failed?: boolean } | null>(null);
  const [isDrafting, setIsDrafting] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const submitButton = React.useRef<HTMLButtonElement>(null);
  const pendingDraft = React.useRef<AbortController | null>(null);
  const isSubmitting = React.useRef(false);
  // Fields set by the agent or by hand: only these are reported back, never untouched defaults.
  const touched = React.useRef(new Set<keyof EventDraftFields>());
  // The conversation with the agent, kept until the event is submitted, the sheet closes, or the user starts over.
  const [conversation, setConversation] = React.useState<AgentTurn[]>([]);
  const threadRef = React.useRef<HTMLOListElement | null>(null);
  const isFollowUp = conversation.some((turn) => turn.role === "assistant");
  const eventWindow = getEventWindow(fields, minAllowedDate);
  const dateError = eventWindow.error === "startDatePast" || eventWindow.error === "endDateBeforeStart";
  const timeError = eventWindow.error === "endTimeAfterStart";
  const hasScheduleError = dateError || timeError;
  const scheduleErrorId = `${id}-schedule-error`;

  React.useEffect(() => () => pendingDraft.current?.abort(), []);

  React.useEffect(() => {
    const thread = threadRef.current;
    if (thread) thread.scrollTop = thread.scrollHeight;
  }, [conversation.length]);

  React.useEffect(() => {
    if (!open) return;
    if (editEvent) {
      setFields({
        title: resolveEventTitle(editEvent, tEventsData),
        category: editEvent.category,
        startDate: paymentDate(editEvent.startAt),
        startTime: paymentTime(editEvent.startAt),
        endDate: paymentDate(editEvent.endAt),
        endTime: paymentTime(editEvent.endAt),
        channels: [...editEvent.channels],
        expectedImpact: editEvent.expectedImpact,
        confidence: editEvent.confidence,
        description: resolveEventDescription(editEvent, tEventsData),
      });
      setVisibility(editEvent.visibility);
      setError(null);
      return;
    }
    if (initialDraft) {
      const draftFields = readDraftFields(initialDraft);
      for (const key of Object.keys(draftFields)) touched.current.add(key as keyof EventDraftFields);
      setFields((previous) => ({ ...previous, ...draftFields }));
      if ((initialDraft as { visibility?: unknown }).visibility === "org_private") setVisibility("org_private");
      setError(null);
    }
  }, [open, editEvent, initialDraft, tEventsData]);

  React.useEffect(() => {
    if (!open || !onDraftChange) return;
    const reported: Partial<EventDraftFields> = {};
    for (const key of touched.current) Object.assign(reported, { [key]: fields[key] });
    onDraftChange({ ...reported, visibility });
  }, [open, fields, visibility, onDraftChange]);

  function update<K extends keyof EventDraftFields>(key: K, value: EventDraftFields[K]) {
    touched.current.add(key);
    setFields((previous) => ({ ...previous, [key]: value }));
    setError(null);
  }

  function updateStartDate(date: string) {
    touched.current.add("startDate");
    touched.current.add("endDate");
    setFields((previous) => ({
      ...previous,
      startDate: date,
      endDate: previous.endDate < date ? date : previous.endDate,
    }));
    setError(null);
  }

  /** A quieter window picked from the timing check: only the schedule changes. */
  function applyTimingWindow(window: TimingWindowFields) {
    for (const key of Object.keys(window) as Array<keyof TimingWindowFields>) touched.current.add(key);
    setFields((previous) => ({ ...previous, ...window }));
    setError(null);
  }

  function toggleChannel(channel: ChannelId, checked: boolean) {
    touched.current.add("channels");
    setFields((previous) => ({
      ...previous,
      channels: checked
        ? [...new Set([...previous.channels, channel])]
        : previous.channels.filter((item) => item !== channel),
    }));
    setError(null);
  }

  function handleOpenChange(next: boolean) {
    if (!next) {
      setConfirmOpen(false);
      pendingDraft.current?.abort();
      pendingDraft.current = null;
      setConversation([]);
      setIsDrafting(false);
      setDraftNotice(null);
      if (linked) {
        // A draft opened from the chat is discarded with the sheet.
        touched.current.clear();
        setFields(defaultFields(today));
        setVisibility("global");
        setError(null);
      }
    }
    onOpenChange(next);
  }

  /** Clears the conversation; the form keeps its current values. */
  function restartConversation() {
    if (pendingDraft.current) return;
    setConversation([]);
    setDraftText("");
    setDraftNotice(null);
  }

  async function fillFromDraft() {
    const text = draftText.trim();
    if (!text || pendingDraft.current) return;
    const request = new AbortController();
    pendingDraft.current = request;
    const history = conversation;
    const userTurn: AgentTurn = { role: "user", content: text };
    // Show the message right away; it is taken back if the agent cannot answer.
    setConversation([...history, userTurn]);
    setDraftText("");
    setIsDrafting(true);
    setDraftNotice(null);
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]);
    const takeBack = () => {
      setConversation(history);
      setDraftText(text);
    };

    try {
      let result: { fields: Partial<EventDraftFields>; note?: string; failed?: boolean };
      let fromAgent = false;
      try {
        // The agent only proposes: it fills the form, and the user reviews, edits and submits it.
        const run = await runAgent<Record<string, unknown>>({
          skill: "events.declare",
          message: text,
          locale,
          context: {
            visibility: isOperator ? "global" : visibility,
            // Once the conversation has started, the agent builds on the form as the user left it.
            ...(history.length ? { currentDraft: fields } : {}),
          },
          history,
          email: account.email,
          token,
          clientRequestId: crypto.randomUUID(),
          signal,
        });
        if (request.signal.aborted) return;
        if (run.status === "failed" || !run.reply) {
          takeBack();
          setDraftNotice({ message: t("draft.unavailable"), failed: true });
          return;
        }
        fromAgent = true;
        setConversation([...history, userTurn, { role: "assistant", content: run.reply }]);
        // A question, explanation or refusal: the answer is in the thread and the form stays as it is.
        if (run.status === "answered") return;
        if (run.draft?.visibility === "org_private" && !isOperator) setVisibility("org_private");
        result = { fields: readDraftFields(run.draft) };
      } catch (agentError) {
        if (!(agentError instanceof AgentUnavailableError)) throw agentError;
        // Agent disabled: fall back to the one-shot draft endpoint, without a conversation.
        takeBack();
        result = await requestEventDraft({ email: account.email, token, text, locale, signal });
      }
      if (request.signal.aborted) return;
      if (!Object.keys(result.fields).length) {
        if (!fromAgent) setDraftNotice({ message: result.note ?? t("draft.empty"), failed: result.failed ?? !result.note });
        return;
      }
      setFields((current) => ({
        ...current,
        ...Object.fromEntries(Object.entries(result.fields).filter(([key]) => {
          const field = key as keyof EventDraftFields;
          return current[field] === fields[field];
        })),
      }));
      setError(null);
      if (!fromAgent) setDraftNotice({ message: result.note ?? t("draft.filled"), failed: result.failed });
    } catch {
      if (!request.signal.aborted) {
        takeBack();
        setDraftNotice({ message: t("draft.unavailable"), failed: true });
      }
    } finally {
      if (pendingDraft.current === request) {
        pendingDraft.current = null;
        setIsDrafting(false);
      }
    }
  }

  function submitEvent(needsConfirmation: boolean) {
    if (isDrafting || isSubmitting.current) return;
    const { title, description, category, channels, expectedImpact, confidence } = fields;
    if (!title.trim() || channels.length === 0) {
      setError(t("validationRequired"));
      return;
    }

    const schedule = getEventWindow(fields, minAllowedDate);
    if (schedule.error) {
      setError(t(schedule.error));
      return;
    }

    if (isEditing && editEvent) {
      void saveEditedEvent(editEvent.id, {
        title,
        description,
        category,
        channels,
        expectedImpact,
        confidence,
        startAt: schedule.start,
        endAt: schedule.end,
        visibility: editEvent.visibility,
      });
      return;
    }

    if (needsConfirmation && (isOperator || visibility === "global")) {
      setError(null);
      setConfirmOpen(true);
      return;
    }

    void saveEvent({
      title, description, category, channels, expectedImpact, confidence,
      startAt: schedule.start,
      endAt: schedule.end,
      visibility: isOperator ? "global" : visibility,
    });
  }

  async function saveEditedEvent(
    eventId: string,
    input: Parameters<typeof createEvent>[0]
  ) {
    isSubmitting.current = true;
    try {
      await updateEvent(eventId, input);
      toast.success(common("toasts.eventUpdated"), {
        description: input.title.trim(),
        position: "top-center",
        duration: 4500,
      });
      setError(null);
      handleOpenChange(false);
      onUpdated?.(eventId);
    } catch {
      setError(t("eventSaveFailed"));
    } finally {
      isSubmitting.current = false;
    }
  }

  /** Saves the reviewed form in Postgres; keeps the browser-only save when the API is unreachable. */
  async function saveEvent(input: Parameters<typeof createEvent>[0]) {
    isSubmitting.current = true;
    try {
      try {
        const saved = await createServerEvent({
          input: { ...input, title: input.title.trim() },
          email: account.email,
          token,
        });
        const item = ingestServerEvent(saved);
        finishCreated(saved.title, saved.status, item.id);
        return;
      } catch (apiError) {
        if (!(apiError instanceof EventsApiUnavailableError)) {
          setError(t("eventSaveFailed"));
          return;
        }
      }

      let created: { id: string; status: EventStatus };
      try {
        created = createEvent(input);
      } catch {
        setError(t("eventSaveFailed"));
        return;
      }
      finishCreated(input.title, created.status, created.id);
    } finally {
      isSubmitting.current = false;
    }
  }

  function finishCreated(title: string, status: EventStatus, eventId: string) {
    const confirmation = status === "approved"
      ? common("toasts.eventPublished")
      : status === "org_private"
        ? tBank("privateSaved")
        : common("toasts.eventSubmitted");
    toast.success(confirmation, {
      description: title.trim(),
      position: "top-center",
      duration: 5500,
      classNames: { description: "wrap-anywhere" },
    });
    setFields(defaultFields(today));
    setVisibility("global");
    setDraftText("");
    setError(null);
    touched.current.clear();
    handleOpenChange(false);
    onCreated?.(eventId);
  }

  return (
    <Sheet open={open} onOpenChange={handleOpenChange} modal={!linked}>
      <SheetContent
        side="right"
        overlayClassName="bg-black/50 backdrop-blur-sm"
        className={cn(
          "data-[side=right]:sm:max-w-[520px]",
          // Next to the assistant chat (460px wide + gaps) on large screens.
          linked && "data-[side=right]:lg:right-[476px] data-[side=right]:lg:max-w-[480px]",
        )}
        aria-describedby={isOperator ? `${id}-sheet-description` : undefined}
        {...(linked && {
          // Keep chatting: focus stays in the chat, and clicks there do not close the form.
          onOpenAutoFocus: (event: Event) => event.preventDefault(),
          onInteractOutside: (event: Event) => event.preventDefault(),
        })}
      >
        <SheetHeader className="border-b border-border px-4 py-4 pr-14 sm:px-6 sm:pr-14">
          <SheetTitle className="text-lg font-semibold tracking-tight">
            {isEditing ? t("editTitle") : t("title")}
          </SheetTitle>
          {isOperator && !isEditing && (
            <SheetDescription id={`${id}-sheet-description`} className="text-xs">
              {t("subtitleOperator")}
            </SheetDescription>
          )}
        </SheetHeader>

        <form onSubmit={(event) => {
          event.preventDefault();
          submitEvent(true);
        }} className="flex flex-1 flex-col justify-between">
          <FieldGroup className="px-4 py-4 sm:px-6">
            {!isEditing && !linked && (
            <Collapsible className="rounded-lg border border-border bg-surface-subtle">
              <CollapsibleTrigger asChild>
                <AiButton className="group/draft w-full justify-start">
                  {t("draft.title")}
                  <ChevronDownIcon data-icon="inline-end" aria-hidden="true" className="ml-auto text-muted-foreground motion-safe:transition-transform group-aria-expanded/draft:rotate-180" />
                </AiButton>
              </CollapsibleTrigger>
              <CollapsibleContent className="border-t border-border p-3">
                {(conversation.length > 0 || isDrafting) && (
                  <ol
                    ref={threadRef}
                    role="log"
                    aria-live="polite"
                    aria-label={t("draft.conversation")}
                    className="mb-3 flex max-h-72 flex-col gap-2.5 overflow-y-auto pr-1"
                  >
                    {conversation.map((turn, index) => (
                      <li key={index}>
                        {turn.role === "user" ? (
                          <Message align="end">
                            <MessageContent>
                              <Bubble variant="outline" align="end">
                                <BubbleContent className="bg-card text-foreground whitespace-pre-wrap">
                                  <span className="sr-only">{t("draft.you")}: </span>
                                  {turn.content}
                                </BubbleContent>
                              </Bubble>
                            </MessageContent>
                          </Message>
                        ) : (
                          <Message align="start">
                            <MessageAvatar className="size-6 min-w-6 self-start border border-brand-primary/25 bg-brand-tint text-brand-primary dark:bg-brand-primary/15">
                              <AiBotIcon className="size-3.5" />
                            </MessageAvatar>
                            <MessageContent>
                              <Bubble variant="ghost" align="start">
                                <BubbleContent className="wrap-anywhere">
                                  <span className="sr-only">{t("draft.agent")}: </span>
                                  {turn.content}
                                </BubbleContent>
                              </Bubble>
                            </MessageContent>
                          </Message>
                        )}
                      </li>
                    ))}
                    {isDrafting && (
                      <li>
                        <Message align="start">
                          <MessageAvatar className="size-6 min-w-6 self-start border border-brand-primary/25 bg-brand-tint text-brand-primary dark:bg-brand-primary/15">
                            <AiBotIcon className="size-3.5" />
                          </MessageAvatar>
                          <MessageContent>
                            <span className="shimmer text-xs text-muted-foreground">
                              {t(isFollowUp ? "draft.sending" : "draft.filling")}
                            </span>
                          </MessageContent>
                        </Message>
                      </li>
                    )}
                  </ol>
                )}
                <Field>
                  <FieldLabel htmlFor={`${id}-draft`} className={cn(conversation.length > 0 && "sr-only")}>{t("draft.label")}</FieldLabel>
                  <InputGroup className="bg-card has-disabled:[&:not(:has([popover]_:disabled))]:bg-card has-disabled:[&:not(:has([popover]_:disabled))]:opacity-100">
                    <InputGroupTextarea
                      id={`${id}-draft`}
                      value={draftText}
                      maxLength={DRAFT_TEXT_LIMIT}
                      onChange={(event) => setDraftText(event.target.value)}
                      onKeyDown={(event) => {
                        // Enter sends, Shift+Enter adds a line.
                        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                          event.preventDefault();
                          void fillFromDraft();
                        }
                      }}
                      placeholder={t(isFollowUp ? "draft.followUpPlaceholder" : "draft.placeholder")}
                      className={isFollowUp ? "min-h-16" : "min-h-24"}
                    />
                    <InputGroupAddon align="block-end" className={cn("border-t border-border bg-surface-subtle/50", isFollowUp ? "justify-between" : "justify-end")}>
                      {isFollowUp && (
                        <Button type="button" variant="ghost" size="sm" onClick={restartConversation} disabled={isDrafting}>
                          <ArrowPathIcon data-icon="inline-start" aria-hidden="true" />
                          {t("draft.restart")}
                        </Button>
                      )}
                      <AiButton
                        icon={PaperAirplaneIcon}
                        onClick={() => void fillFromDraft()}
                        loading={isDrafting}
                        disabled={!draftText.trim()}
                      >
                        {t(isDrafting ? (isFollowUp ? "draft.sending" : "draft.filling") : isFollowUp ? "draft.send" : "draft.fill")}
                      </AiButton>
                    </InputGroupAddon>
                  </InputGroup>
                  {draftNotice && (
                    <p role={draftNotice.failed ? "alert" : "status"} className={cn("text-xs", draftNotice.failed ? "text-brand-dark" : "text-muted-foreground")}>
                      {draftNotice.message}
                    </p>
                  )}
                </Field>
              </CollapsibleContent>
            </Collapsible>
            )}

            {error && <p role="alert" className="rounded-md border border-brand-primary/30 bg-brand-tint px-3 py-2 text-xs font-medium text-brand-dark">{error}</p>}

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-title`}>{t("eventTitle")}</Label>
              <Input id={`${id}-title`} value={fields.title} onChange={(event) => update("title", event.target.value)} placeholder={t("eventTitlePlaceholder")} className="h-10 bg-card" required />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-category`}>{t("category")}</Label>
              <Select value={fields.category} onValueChange={(value) => update("category", value as EventCategory)}>
                <SelectTrigger id={`${id}-category`} className="h-10 w-full bg-card"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {EVENT_CATEGORIES.map((category) => (
                      <SelectItem key={category} value={category}>
                        <span className="flex items-center gap-2">
                          <CategoryIcon category={category} colored className="size-3.5" />
                          {common(`categories.${category}`)}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            <FieldSet className="min-w-0 gap-3">
              <FieldLegend variant="label">{t("schedule")}</FieldLegend>
              {(["start", "end"] as const).map((boundary) => {
                const isStart = boundary === "start";
                const invalidDate = eventWindow.error === (isStart ? "startDatePast" : "endDateBeforeStart");
                const invalidTime = !isStart && timeError;
                return (
                  <div key={boundary} className="grid min-w-0 gap-2 min-[351px]:grid-cols-[minmax(0,1fr)_minmax(0,8rem)]">
                    <Field className="min-w-0" data-invalid={invalidDate || undefined}>
                      <FieldLabel id={`${id}-${boundary}-date-label`} htmlFor={`${id}-${boundary}-date`}>{t(`${boundary}Date`)}</FieldLabel>
                      <EventDatePicker
                        id={`${id}-${boundary}-date`}
                        value={fields[`${boundary}Date`]}
                        minDate={!isStart && fields.startDate > minAllowedDate ? fields.startDate : minAllowedDate}
                        errorId={invalidDate ? scheduleErrorId : undefined}
                        onChange={isStart ? updateStartDate : (date) => update("endDate", date)}
                      />
                    </Field>
                    <Field className="min-w-0" data-invalid={invalidTime || undefined}>
                      <FieldLabel htmlFor={`${id}-${boundary}-time`}>{t(`${boundary}Time`)}</FieldLabel>
                      <InputGroup className="h-10 bg-card">
                        <InputGroupInput
                          id={`${id}-${boundary}-time`}
                          type="time"
                          value={fields[`${boundary}Time`]}
                          onChange={(event) => update(`${boundary}Time`, event.target.value)}
                          min={!isStart && fields.startDate === fields.endDate ? fields.startTime : undefined}
                          aria-invalid={invalidTime || undefined}
                          aria-describedby={invalidTime ? scheduleErrorId : undefined}
                          className="h-full text-sm tabular-nums"
                          required
                        />
                      </InputGroup>
                    </Field>
                  </div>
                );
              })}
              {hasScheduleError && (
                <p id={scheduleErrorId} role="alert" className="text-sm text-destructive">{t(eventWindow.error)}</p>
              )}
            </FieldSet>

            <fieldset className="min-w-0">
              <legend className="mb-2 text-sm font-medium">{t("channels")}</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {EVENT_CHANNELS.map((channel) => (
                  <label key={channel} className="flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-2 text-xs font-medium hover:bg-surface-subtle">
                    <Checkbox checked={fields.channels.includes(channel)} onCheckedChange={(state) => toggleChannel(channel, state === true)} />
                    <ChannelIcon channel={channel} className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span>{common(`channels.${channel}`)}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <EventTimingCheck
              window={eventWindow.start && eventWindow.end ? { start: eventWindow.start, end: eventWindow.end } : null}
              channels={fields.channels}
              category={fields.category}
              expectedImpact={fields.expectedImpact}
              confidence={fields.confidence}
              onApply={applyTimingWindow}
            />

            <EventChoice draggable label={t("impact")} value={fields.expectedImpact} onChange={(value) => update("expectedImpact", value)} options={EVENT_IMPACTS.map((impact) => ({
              value: impact, label: common(`severity.${impact}`), tone: IMPACT_TONES[impact], icon: <SeverityDot severity={impact} className="size-3.5" />,
            }))} />
            <EventChoice draggable label={t("confidence")} value={fields.confidence} onChange={(value) => update("confidence", value)} options={EVENT_CONFIDENCES.map((confidence) => {
              const { tone, Icon, color } = CONFIDENCE_STYLES[confidence];
              return { value: confidence, label: common(`confidence.${confidence}`), tone, icon: <Icon className={cn("size-5", color)} /> };
            })} />

            {!isOperator && !isEditing && (
              <EventChoice<EventVisibility> label={t("visibility")} value={visibility} onChange={setVisibility}
                options={[
                  { value: "global", label: tBank("reviewVisibility"), tone: "information", icon: <GlobeAltIcon className="size-5 text-accent-blue" /> },
                  { value: "org_private", label: t("visibilityPrivate"), tone: "neutral", icon: <LockClosedIcon className="size-5 text-muted-foreground" /> },
                ]}
              />
            )}

            <Field>
              <FieldLabel htmlFor={`${id}-description`}>{t("description")}</FieldLabel>
              <Textarea id={`${id}-description`} value={fields.description} onChange={(event) => update("description", event.target.value)} placeholder={t("descriptionPlaceholder")} className="min-h-24 resize-y bg-surface-subtle/40" />
            </Field>
          </FieldGroup>

          <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-border bg-surface-subtle px-4 py-3 sm:px-6">
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>{t("cancel")}</Button>
            <Button ref={submitButton} type="submit" className="star-action" disabled={isDrafting || hasScheduleError}>
              {isEditing
                ? t("saveChanges")
                : isOperator
                  ? t("submitOperator")
                  : visibility === "org_private"
                    ? tBank("savePrivate")
                    : tBank("submitForReview")}
            </Button>
          </div>
        </form>
        <ConfirmAction
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          returnFocus={submitButton}
          title={confirmation(isOperator ? "publishTitle" : "submitTitle")}
          description={confirmation(isOperator ? "publishDescription" : "submitDescription", { event: fields.title.trim() })}
          confirmLabel={isOperator ? t("submitOperator") : tBank("submitForReview")}
          onConfirm={() => submitEvent(false)}
        />
      </SheetContent>
    </Sheet>
  );
}
