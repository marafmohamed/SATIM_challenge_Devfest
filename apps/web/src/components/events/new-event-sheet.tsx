"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { CategoryIcon, ChannelIcon } from "@/components/console/icons";
import type {
  ChannelId,
  EventCategory,
  EventConfidence,
  EventImpact,
  EventVisibility,
} from "@/lib/data";

const CATEGORIES: EventCategory[] = [
  "housing_deadline",
  "payday",
  "ramadan",
  "eid",
  "school_start",
  "football_match",
  "ticket_drop",
  "national_holiday",
  "other",
];

const CHANNELS: ChannelId[] = ["internet", "mobile", "cards", "pos", "atm"];

interface NewEventSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (eventId: string) => void;
}

export function NewEventSheet({
  open,
  onOpenChange,
  onCreated,
}: NewEventSheetProps) {
  const t = useTranslations("pages.events.form");
  const tCommon = useTranslations("common");
  const tBank = useTranslations("pages.bankSpace");
  const { account } = useDemoSession();
  const { createEvent } = useDemoReplay();

  const isOperator = account.role === "OPERATOR";

  const [title, setTitle] = React.useState("");
  const [category, setCategory] =
    React.useState<EventCategory>("housing_deadline");
  const [startAt, setStartAt] = React.useState("2026-12-19T08:00");
  const [endAt, setEndAt] = React.useState("2026-12-19T20:00");
  const [channels, setChannels] = React.useState<ChannelId[]>([
    "internet",
    "mobile",
  ]);
  const [expectedImpact, setExpectedImpact] =
    React.useState<EventImpact>("high");
  const [confidence, setConfidence] =
    React.useState<EventConfidence>("estimated");
  const [visibility, setVisibility] =
    React.useState<EventVisibility>("global");
  const [description, setDescription] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  function toggleChannel(ch: ChannelId, checked: boolean) {
    setChannels((prev) =>
      checked
        ? prev.includes(ch)
          ? prev
          : [...prev, ch]
        : prev.filter((item) => item !== ch)
    );
  }

  function resetForm() {
    setTitle("");
    setDescription("");
    setVisibility("global");
    setError(null);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || channels.length === 0) {
      setError(t("validationRequired"));
      return;
    }

    const offset = isOperator ? "Z" : "+01:00";
    const start = Date.parse(`${startAt}${offset}`);
    const end = Date.parse(`${endAt}${offset}`);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      setError(tBank("invalidEventDates"));
      return;
    }

    let eventId: string;
    try {
      eventId = createEvent({
        title,
        description,
        category,
        startAt: new Date(start).toISOString(),
        endAt: new Date(end).toISOString(),
        channels,
        expectedImpact,
        confidence,
        visibility: isOperator ? "global" : visibility,
      }).id;
    } catch {
      setError(tBank("eventSaveFailed"));
      return;
    }

    toast.success(
      isOperator
        ? tCommon("toasts.eventPublished")
        : visibility === "org_private" ? tBank("privateSaved") : tCommon("toasts.eventSubmitted")
    );
    resetForm();
    onOpenChange(false);
    onCreated?.(eventId);
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="sm:max-w-[496px]"
      >
        <SheetHeader className="border-b border-border px-6 py-5">
          <SheetTitle className="text-lg font-semibold tracking-tight text-foreground">
            {t("title")}
          </SheetTitle>
          <SheetDescription className="text-xs text-muted-foreground">
            {isOperator ? t("subtitleOperator") : t("subtitleBank")}
          </SheetDescription>
        </SheetHeader>

        <form
          onSubmit={handleSubmit}
          className="flex flex-1 flex-col justify-between"
        >
          <div className="flex flex-col gap-5 px-6 py-5">
            {error && (
              <p role="alert" className="rounded-md border border-brand-primary/30 bg-brand-tint px-3 py-2 text-xs font-medium text-brand-primary">
                {error}
              </p>
            )}

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="evt-title" className="text-xs font-medium">
                {t("eventTitle")}
              </Label>
              <Input
                id="evt-title"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={t("eventTitlePlaceholder")}
                className="h-9 bg-card"
                required
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label className="text-xs font-medium">{t("category")}</Label>
              <Select
                value={category}
                onValueChange={(v) => setCategory(v as EventCategory)}
              >
                <SelectTrigger className="h-9 w-full bg-card text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CATEGORIES.map((cat) => (
                    <SelectItem key={cat} value={cat}>
                      <span className="flex items-center gap-2">
                        <CategoryIcon
                          category={cat}
                          className="size-3.5 text-muted-foreground"
                        />
                        {tCommon(`categories.${cat}`)}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="evt-start" className="text-xs font-medium">
                  {t("startAt")}
                </Label>
                <Input
                  id="evt-start"
                  type="datetime-local"
                  value={startAt}
                  onChange={(e) => setStartAt(e.target.value)}
                  className="h-9 bg-card font-mono text-xs tabular-nums"
                  required
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="evt-end" className="text-xs font-medium">
                  {t("endAt")}
                </Label>
                <Input
                  id="evt-end"
                  type="datetime-local"
                  value={endAt}
                  onChange={(e) => setEndAt(e.target.value)}
                  className="h-9 bg-card font-mono text-xs tabular-nums"
                  required
                />
              </div>
            </div>

            {!isOperator && <p className="-mt-3 text-xs text-muted-foreground">{tBank("algiersTime")}</p>}

            <div className="flex flex-col gap-2">
              <Label className="text-xs font-medium">{t("channels")}</Label>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {CHANNELS.map((ch) => {
                  const checked = channels.includes(ch);
                  return (
                    <label
                      key={ch}
                      className="flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-2 text-xs font-medium transition-colors hover:bg-surface-subtle"
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(state) =>
                          toggleChannel(ch, state === true)
                        }
                      />
                      <ChannelIcon
                        channel={ch}
                        className="size-3.5 text-muted-foreground"
                      />
                      <span>{tCommon(`channels.${ch}`)}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label className="text-xs font-medium">{t("impact")}</Label>
                <ToggleGroup
                  type="single"
                  spacing={0}
                  value={expectedImpact}
                  onValueChange={(v) => {
                    if (v) setExpectedImpact(v as EventImpact);
                  }}
                  variant="outline"
                  size="sm"
                  className="w-full"
                >
                  {(["low", "medium", "high"] as const).map((lvl) => (
                    <ToggleGroupItem
                      key={lvl}
                      value={lvl}
                      className="flex-1 bg-card text-xs data-[state=on]:bg-foreground data-[state=on]:text-background"
                    >
                      {tCommon(`severity.${lvl}`)}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label className="text-xs font-medium">{t("confidence")}</Label>
                <ToggleGroup
                  type="single"
                  spacing={0}
                  value={confidence}
                  onValueChange={(v) => {
                    if (v) setConfidence(v as EventConfidence);
                  }}
                  variant="outline"
                  size="sm"
                  className="w-full"
                >
                  {(["confirmed", "estimated", "proposed"] as const).map((c) => (
                    <ToggleGroupItem
                      key={c}
                      value={c}
                      className="flex-1 bg-card px-2 text-xs data-[state=on]:bg-foreground data-[state=on]:text-background"
                    >
                      {tCommon(`confidence.${c}`)}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
            </div>

            {!isOperator && (
              <div className="flex flex-col gap-1.5">
                <Label className="text-xs font-medium">{t("visibility")}</Label>
                <ToggleGroup
                  type="single"
                  spacing={0}
                  value={visibility}
                  onValueChange={(v) => {
                    if (v) setVisibility(v as EventVisibility);
                  }}
                  variant="outline"
                  size="sm"
                  className="w-full"
                >
                  <ToggleGroupItem
                    value="global"
                    className="flex-1 bg-card text-xs data-[state=on]:bg-foreground data-[state=on]:text-background"
                  >
                    {tBank("reviewVisibility")}
                  </ToggleGroupItem>
                  <ToggleGroupItem
                    value="org_private"
                    className="flex-1 bg-card text-xs data-[state=on]:bg-foreground data-[state=on]:text-background"
                  >
                    {t("visibilityPrivate")}
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="evt-desc" className="text-xs font-medium">
                {t("description")}
              </Label>
              <Textarea
                id="evt-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t("descriptionPlaceholder")}
                rows={3}
                className="bg-card text-sm"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-border bg-surface-subtle/60 px-6 py-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("cancel")}
            </Button>
            <Button
              type="submit"
              className="star-action bg-brand-primary text-white hover:bg-brand-dark"
            >
              {isOperator ? t("submitOperator") : visibility === "org_private" ? tBank("savePrivate") : tBank("submitForReview")}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
