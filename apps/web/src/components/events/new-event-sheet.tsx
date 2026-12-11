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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { ChannelId, EventCategory, EventVisibility } from "@/lib/data/types";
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

interface NewEventSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (eventId: string) => void;
}

export function NewEventSheet({ open, onOpenChange, onCreated }: NewEventSheetProps) {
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
      <SheetContent side="right" className="data-[side=right]:sm:max-w-[520px]">
        <SheetHeader className="border-b border-border px-4 py-4 pr-14 sm:px-6 sm:pr-14">
          <SheetTitle className="text-lg font-semibold tracking-tight">{t("title")}</SheetTitle>
          <SheetDescription className="text-xs">{isOperator ? t("subtitleOperator") : t("subtitleBank")}</SheetDescription>
        </SheetHeader>

        <form onSubmit={handleSubmit} className="flex flex-1 flex-col justify-between">
          <div className="flex flex-col gap-5 px-4 py-4 sm:px-6">
            <details className="group/draft rounded-lg border border-border bg-surface-subtle">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg px-3 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                <SparklesIcon aria-hidden="true" className="size-4 shrink-0 text-accent-blue" />
                {t("draft.title")}
                <ChevronDownIcon aria-hidden="true" className="ml-auto size-4 shrink-0 text-muted-foreground group-open/draft:rotate-180" />
              </summary>
              <div className="flex flex-col gap-2.5 border-t border-border p-3">
                <Label htmlFor={`${id}-draft`}>{t("draft.label")}</Label>
                <Textarea
                  id={`${id}-draft`}
                  value={draftText}
                  maxLength={DRAFT_TEXT_LIMIT}
                  onChange={(event) => setDraftText(event.target.value)}
                  placeholder={t("draft.placeholder")}
                  rows={3}
                  className="bg-card"
                />
                <Button type="button" variant="outline" size="lg" className="self-start" onClick={() => void fillFromDraft()} disabled={isDrafting || isSwitching || !draftText.trim()}>
                  {isDrafting && <ArrowPathIcon aria-hidden="true" data-icon="inline-start" className="motion-safe:animate-spin" />}
                  {t(isDrafting ? "draft.filling" : "draft.fill")}
                </Button>
                {draftNotice && (
                  <p role={draftNotice.failed ? "alert" : "status"} className={cn("text-xs", draftNotice.failed ? "text-brand-dark" : "text-muted-foreground")}>
                    {draftNotice.message}
                  </p>
                )}
              </div>
            </details>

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

            <fieldset className="flex min-w-0 flex-col gap-2.5">
              <legend className="mb-1 text-sm font-medium">{t("schedule")}</legend>
              <p className="text-xs text-muted-foreground">{t("algiersTime")}</p>
              {(["start", "end"] as const).map((boundary) => (
                <div key={boundary} className="grid min-w-0 gap-2 min-[351px]:grid-cols-[minmax(0,1fr)_minmax(0,8rem)]">
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <Label htmlFor={`${id}-${boundary}-date`}>{t(`${boundary}Date`)}</Label>
                    <Input id={`${id}-${boundary}-date`} type="date" value={fields[`${boundary}Date`]} onChange={(event) => update(`${boundary}Date`, event.target.value)} className="h-10 bg-card px-2 text-sm tabular-nums" required />
                  </div>
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <Label htmlFor={`${id}-${boundary}-time`}>{t(`${boundary}Time`)}</Label>
                    <Input id={`${id}-${boundary}-time`} type="time" value={fields[`${boundary}Time`]} onChange={(event) => update(`${boundary}Time`, event.target.value)} className="h-10 bg-card px-2 text-sm tabular-nums" required />
                  </div>
                </div>
              ))}
            </fieldset>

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
                description={t(visibility === "global" ? "visibilityReviewHint" : "visibilityPrivateHint")}
                options={[
                  { value: "global", label: tBank("reviewVisibility"), tone: "information", icon: <GlobeAltIcon aria-hidden="true" className="size-3.5 text-accent-blue" /> },
                  { value: "org_private", label: t("visibilityPrivate"), tone: "neutral", icon: <LockClosedIcon aria-hidden="true" className="size-3.5 text-muted-foreground" /> },
                ]}
              />
            )}

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-description`}>{t("description")}</Label>
              <Textarea id={`${id}-description`} value={fields.description} onChange={(event) => update("description", event.target.value)} placeholder={t("descriptionPlaceholder")} rows={3} className="bg-card text-sm" />
            </div>
          </div>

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
