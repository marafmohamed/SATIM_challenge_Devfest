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
  SparklesIcon,
} from "@heroicons/react/20/solid";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { CategoryIcon, ChannelIcon } from "@/components/console/icons";
import { SeverityDot } from "@/components/console/status-badges";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupTextarea } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type {
  ChannelId,
  EventCategory,
  EventConfidence,
  EventImpact,
  EventVisibility,
} from "@/lib/data/types";
import {
  DRAFT_TEXT_LIMIT,
  EVENT_CATEGORIES,
  EVENT_CHANNELS,
  EVENT_CONFIDENCES,
  EVENT_IMPACTS,
  requestEventDraft,
  type EventDraftFields,
} from "@/lib/event-draft";
import { PAYMENT_TIME_OFFSET } from "@/lib/payment-time";
import { cn } from "@/lib/utils";
import { EventDatePicker } from "./event-date-picker";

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

const IMPACT_TONES = { low: "neutral", medium: "warning", high: "peak" } as const;
const CONFIDENCE_STYLES = {
  confirmed: { tone: "confirmed", Icon: CheckCircleIcon, color: "text-status-ok" },
  estimated: { tone: "information", Icon: ClockIcon, color: "text-accent-blue" },
  proposed: { tone: "warning", Icon: DocumentTextIcon, color: "text-status-warn" },
} as const;

const SCRUBBER_TONES = {
  neutral: "border-slate-400/60 bg-muted",
  warning: "border-amber-300 bg-amber-50",
  peak: "border-brand-primary/60 bg-brand-tint",
  confirmed: "border-emerald-400/65 bg-emerald-50",
  information: "border-accent-blue/45 bg-accent-blue-tint",
};

type ChoiceTone = keyof typeof SCRUBBER_TONES;

const OPTION_TONES: Partial<Record<ChoiceTone, string>> = {
  neutral: "data-[state=on]:border-muted-foreground/50 data-[state=on]:bg-muted data-[state=on]:text-foreground",
  information: "data-[state=on]:border-accent-blue/40 data-[state=on]:bg-accent-blue-tint data-[state=on]:text-accent-blue",
};

function EventChoice<Value extends string>({ label, value, onChange, options, description, scrubber }: {
  label: string;
  value: Value;
  onChange: (value: Value) => void;
  options: ReadonlyArray<{ value: Value; label: string; icon: React.ReactNode; tone: ChoiceTone }>;
  description?: string;
  scrubber?: boolean;
}) {
  const labelId = React.useId();
  const detailId = React.useId();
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
        aria-describedby={description ? detailId : undefined}
        type="single"
        variant={scrubber ? "default" : "outline"}
        value={value}
        onKeyDownCapture={scrubber ? handleScrubberKey : undefined}
        onPointerDown={scrubber ? startScrub : undefined}
        onPointerMove={scrubber ? moveScrubber : undefined}
        onPointerUp={scrubber ? endScrub : undefined}
        onPointerCancel={scrubber ? endScrub : undefined}
        onLostPointerCapture={scrubber ? endScrub : undefined}
        onClickCapture={scrubber ? preventDragClick : undefined}
        onValueChange={(next) => {
          const option = options.find((item) => item.value === next);
          if (option) onChange(option.value);
        }}
        className={cn(
          "grid w-full",
          scrubber ? "relative isolate touch-pan-y select-none grid-cols-3 gap-0 border border-border bg-surface-subtle p-1" : "grid-cols-2 gap-1.5"
        )}
      >
        {scrubber && selected && (
          <span aria-hidden="true" className="pointer-events-none absolute inset-1">
            <span
              data-slot="event-choice-selection"
              className={cn(
                "absolute inset-y-0 left-0 w-1/3 rounded-md border motion-safe:transition-[transform,background-color,border-color] motion-safe:duration-200 motion-safe:ease-out",
                SCRUBBER_TONES[selected.tone]
              )}
              style={{ transform: `translateX(${selectedIndex * 100}%)` }}
            />
          </span>
        )}
        {options.map((option) => (
          <ToggleGroupItem
            key={option.value}
            value={option.value}
            className={cn(
              "h-full min-h-10 min-w-0 whitespace-normal px-1.5 py-2 text-center text-xs leading-tight",
              scrubber
                ? "relative cursor-grab hover:bg-transparent active:cursor-grabbing data-[state=on]:bg-transparent"
                : cn("cursor-pointer", OPTION_TONES[option.tone])
            )}
          >
            {option.icon}
            {option.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {description && <p id={detailId} className="text-xs text-muted-foreground">{description}</p>}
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
  initialDraft?: EventDraftValues | null;
}

export function NewEventSheet({
  open,
  onOpenChange,
  onCreated,
  initialDraft = null,
}: NewEventSheetProps) {
  const t = useTranslations("pages.events.form");
  const common = useTranslations("common");
  const tBank = useTranslations("pages.bankSpace");
  const locale = useLocale();
  const { account, token, isSwitching } = useDemoSession();
  const { createEvent } = useDemoReplay();
  const isOperator = account.role === "OPERATOR";
  const id = React.useId();
  const [fields, setFields] = React.useState(INITIAL_FIELDS);
  const [visibility, setVisibility] = React.useState<EventVisibility>("global");
  const [error, setError] = React.useState<string | null>(null);
  const [draftText, setDraftText] = React.useState("");
  const [draftNotice, setDraftNotice] = React.useState<{ message: string; failed?: boolean } | null>(null);
  const [isDrafting, setIsDrafting] = React.useState(false);
  const pendingDraft = React.useRef<AbortController | null>(null);

  React.useEffect(() => () => pendingDraft.current?.abort(), []);

  React.useEffect(() => {
    if (!open || !initialDraft) return;
    setFields((previous) => {
      const next: EventDraftFields = { ...previous };
      if (initialDraft.title !== undefined) next.title = initialDraft.title;
      if (initialDraft.category) next.category = initialDraft.category;
      if (initialDraft.startAt) {
        const [datePart, timePart] = initialDraft.startAt.split("T");
        if (datePart) next.startDate = datePart;
        if (timePart) next.startTime = timePart.slice(0, 5);
      }
      if (initialDraft.endAt) {
        const [datePart, timePart] = initialDraft.endAt.split("T");
        if (datePart) next.endDate = datePart;
        if (timePart) next.endTime = timePart.slice(0, 5);
      }
      if (initialDraft.channels && initialDraft.channels.length > 0) {
        next.channels = initialDraft.channels;
      }
      if (initialDraft.expectedImpact) {
        next.expectedImpact = initialDraft.expectedImpact;
      }
      if (initialDraft.confidence) next.confidence = initialDraft.confidence;
      if (initialDraft.description !== undefined) {
        next.description = initialDraft.description;
      }
      return next;
    });
    setError(null);
  }, [open, initialDraft]);

  function update<K extends keyof EventDraftFields>(key: K, value: EventDraftFields[K]) {
    setFields((previous) => ({ ...previous, [key]: value }));
    setError(null);
  }

  function toggleChannel(channel: ChannelId, checked: boolean) {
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
      pendingDraft.current?.abort();
      pendingDraft.current = null;
      setIsDrafting(false);
      setDraftNotice(null);
    }
    onOpenChange(next);
  }

  async function fillFromDraft() {
    const text = draftText.trim();
    if (!text || pendingDraft.current || isSwitching) return;
    const request = new AbortController();
    pendingDraft.current = request;
    setIsDrafting(true);
    setDraftNotice(null);

    try {
      const result = await requestEventDraft({
        email: account.email,
        token,
        text,
        locale,
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]),
      });
      if (request.signal.aborted) return;
      if (!Object.keys(result.fields).length) {
        setDraftNotice({ message: t("draft.empty"), failed: true });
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
      setDraftNotice({ message: result.note ?? t("draft.filled") });
    } catch {
      if (!request.signal.aborted) setDraftNotice({ message: t("draft.unavailable"), failed: true });
    } finally {
      if (pendingDraft.current === request) {
        pendingDraft.current = null;
        setIsDrafting(false);
      }
    }
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (isDrafting) return;
    const { title, description, category, startDate, startTime, endDate, endTime, channels, expectedImpact, confidence } = fields;
    if (!title.trim() || channels.length === 0) {
      setError(t("validationRequired"));
      return;
    }

    const start = Date.parse(`${startDate}T${startTime}${PAYMENT_TIME_OFFSET}`);
    const end = Date.parse(`${endDate}T${endTime}${PAYMENT_TIME_OFFSET}`);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      setError(t("invalidEventDates"));
      return;
    }

    let eventId: string;
    try {
      eventId = createEvent({
        title, description, category, channels, expectedImpact, confidence,
        startAt: new Date(start).toISOString(),
        endAt: new Date(end).toISOString(),
        visibility: isOperator ? "global" : visibility,
      }).id;
    } catch {
      setError(t("eventSaveFailed"));
      return;
    }

    toast.success(isOperator ? common("toasts.eventPublished") : visibility === "org_private" ? tBank("privateSaved") : common("toasts.eventSubmitted"));
    setFields(INITIAL_FIELDS);
    setVisibility("global");
    setDraftText("");
    setError(null);
    handleOpenChange(false);
    onCreated?.(eventId);
  }

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent side="right" className="data-[side=right]:sm:max-w-[520px]" aria-describedby={isOperator ? `${id}-sheet-description` : undefined}>
        <SheetHeader className="border-b border-border px-4 py-4 pr-14 sm:px-6 sm:pr-14">
          <SheetTitle className="text-lg font-semibold tracking-tight">{t("title")}</SheetTitle>
          {isOperator && <SheetDescription id={`${id}-sheet-description`} className="text-xs">{t("subtitleOperator")}</SheetDescription>}
        </SheetHeader>

        <form onSubmit={handleSubmit} className="flex flex-1 flex-col justify-between">
          <FieldGroup className="px-4 py-4 sm:px-6">
            <Collapsible className="rounded-lg border border-border bg-surface-subtle">
              <CollapsibleTrigger asChild>
                <Button type="button" variant="ghost" className="group/draft h-11 w-full justify-start gap-2 px-3">
                  <SparklesIcon data-icon="inline-start" aria-hidden="true" className="text-accent-blue" />
                  {t("draft.title")}
                  <ChevronDownIcon data-icon="inline-end" aria-hidden="true" className="ml-auto text-muted-foreground motion-safe:transition-transform group-aria-expanded/draft:rotate-180" />
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="border-t border-border p-3">
                <Field>
                  <FieldLabel htmlFor={`${id}-draft`}>{t("draft.label")}</FieldLabel>
                  <InputGroup className="bg-card has-disabled:[&:not(:has([popover]_:disabled))]:bg-card has-disabled:[&:not(:has([popover]_:disabled))]:opacity-100">
                    <InputGroupTextarea
                      id={`${id}-draft`}
                      value={draftText}
                      maxLength={DRAFT_TEXT_LIMIT}
                      onChange={(event) => setDraftText(event.target.value)}
                      placeholder={t("draft.placeholder")}
                      className="min-h-24"
                    />
                    <InputGroupAddon align="block-end" className="justify-end border-t border-border bg-surface-subtle/50">
                      <InputGroupButton variant="outline" size="sm" onClick={() => void fillFromDraft()} disabled={isDrafting || isSwitching || !draftText.trim()}>
                        {isDrafting && <ArrowPathIcon aria-hidden="true" data-icon="inline-start" className="motion-safe:animate-spin" />}
                        {t(isDrafting ? "draft.filling" : "draft.fill")}
                      </InputGroupButton>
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
                          <CategoryIcon category={category} className="size-3.5 text-muted-foreground" />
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
              {(["start", "end"] as const).map((boundary) => (
                <div key={boundary} className="grid min-w-0 gap-2 min-[351px]:grid-cols-[minmax(0,1fr)_minmax(0,8rem)]">
                  <Field className="min-w-0">
                    <FieldLabel id={`${id}-${boundary}-date-label`} htmlFor={`${id}-${boundary}-date`}>{t(`${boundary}Date`)}</FieldLabel>
                    <EventDatePicker id={`${id}-${boundary}-date`} value={fields[`${boundary}Date`]} onChange={(date) => update(`${boundary}Date`, date)} />
                  </Field>
                  <Field className="min-w-0">
                    <FieldLabel htmlFor={`${id}-${boundary}-time`}>{t(`${boundary}Time`)}</FieldLabel>
                    <InputGroup className="h-10 bg-card">
                      <InputGroupInput id={`${id}-${boundary}-time`} type="time" value={fields[`${boundary}Time`]} onChange={(event) => update(`${boundary}Time`, event.target.value)} className="h-full text-sm tabular-nums" required />
                    </InputGroup>
                  </Field>
                </div>
              ))}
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

            <EventChoice scrubber label={t("impact")} value={fields.expectedImpact} onChange={(value) => update("expectedImpact", value)} options={EVENT_IMPACTS.map((impact) => ({
              value: impact, label: common(`severity.${impact}`), tone: IMPACT_TONES[impact], icon: <SeverityDot severity={impact} />,
            }))} />
            <EventChoice scrubber label={t("confidence")} value={fields.confidence} onChange={(value) => update("confidence", value)} options={EVENT_CONFIDENCES.map((confidence) => {
              const { tone, Icon, color } = CONFIDENCE_STYLES[confidence];
              return { value: confidence, label: common(`confidence.${confidence}`), tone, icon: <Icon aria-hidden="true" className={cn("size-3.5", color)} /> };
            })} />

            {!isOperator && (
              <EventChoice<EventVisibility> label={t("visibility")} value={visibility} onChange={setVisibility}
                description={visibility === "org_private" ? t("visibilityPrivateHint") : undefined}
                options={[
                  { value: "global", label: tBank("reviewVisibility"), tone: "information", icon: <GlobeAltIcon aria-hidden="true" className="size-3.5 text-accent-blue" /> },
                  { value: "org_private", label: t("visibilityPrivate"), tone: "neutral", icon: <LockClosedIcon aria-hidden="true" className="size-3.5 text-muted-foreground" /> },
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
            <Button type="submit" className="star-action" disabled={isDrafting}>
              {isOperator ? t("submitOperator") : visibility === "org_private" ? tBank("savePrivate") : tBank("submitForReview")}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
