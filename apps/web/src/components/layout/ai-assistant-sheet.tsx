"use client";

import * as React from "react";
import {
  ArrowRightIcon,
  PaperAirplaneIcon,
  SparklesIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ChannelPill } from "@/components/console/status-badges";
import {
  NewEventSheet,
  type EventDraftValues,
} from "@/components/events/new-event-sheet";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { useRouter } from "@/i18n/navigation";
import { dataSource, type ChannelId, type EventCategory } from "@/lib/data";
import { cn } from "@/lib/utils";

interface AiAssistantContextValue {
  openAssistant: (seedPrompt?: string) => void;
}

const AiAssistantContext = React.createContext<AiAssistantContextValue>({
  openAssistant: () => {},
});

export function useAiAssistant() {
  return React.useContext(AiAssistantContext);
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  action?: { label: string; href: string };
  draft?: EventDraftValues;
}

function parseDraftFromText(raw: string): EventDraftValues {
  const lower = raw.toLowerCase();
  const channels: ChannelId[] = [];
  if (lower.includes("internet") || lower.includes("ecom") || lower.includes("web")) {
    channels.push("internet");
  }
  if (lower.includes("mobile")) channels.push("mobile");
  if (lower.includes("card") || lower.includes("carte")) channels.push("cards");
  if (lower.includes("pos") || lower.includes("tpe")) channels.push("pos");
  if (lower.includes("atm") || lower.includes("gab")) channels.push("atm");
  if (channels.length === 0) channels.push("internet", "mobile");

  let category: EventCategory = "other";
  if (lower.includes("aadl") || lower.includes("housing") || lower.includes("logement")) {
    category = "housing_deadline";
  } else if (lower.includes("match") || lower.includes("foot")) {
    category = "football_match";
  } else if (lower.includes("payday") || lower.includes("salaire") || lower.includes("salary")) {
    category = "payday";
  } else if (lower.includes("ticket") || lower.includes("billet")) {
    category = "ticket_drop";
  } else if (lower.includes("eid") || lower.includes("aïd")) {
    category = "eid";
  }

  const dayMatch = raw.match(/\b(\d{1,2})\b/);
  const day = dayMatch
    ? Math.max(1, Math.min(31, Number(dayMatch[1])))
    : 19;
  const dayStr = String(day).padStart(2, "0");

  const title =
    category === "housing_deadline"
      ? `AADL installment window (Dec ${day})`
      : category === "football_match"
        ? `Major football match (Dec ${day})`
        : raw.trim().slice(0, 64);

  return {
    title,
    category,
    startAt: `2026-12-${dayStr}T08:00`,
    endAt: `2026-12-${dayStr}T20:00`,
    channels,
    expectedImpact: lower.includes("low") || lower.includes("faible") ? "low" : "high",
    confidence: lower.includes("confirm") ? "confirmed" : "estimated",
    description: raw.trim(),
  };
}

export function AiAssistantProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const t = useTranslations("aiAssistant");
  const tCommon = useTranslations("common");
  const tEvents = useTranslations("eventsData");
  const format = useFormatter();
  const router = useRouter();
  const { account } = useDemoSession();
  const { queryContext } = useDemoReplay();

  const [open, setOpen] = React.useState(false);
  const [input, setInput] = React.useState("");
  const [messages, setMessages] = React.useState<ChatMessage[]>([]);
  const [draftOpen, setDraftOpen] = React.useState(false);
  const [activeDraft, setActiveDraft] = React.useState<EventDraftValues | null>(
    null
  );

  const canCreate = account.role !== "BANK_USER";

  const buildReply = React.useCallback(
    (prompt: string): ChatMessage => {
      const lower = prompt.toLowerCase();
      const alerts = dataSource
        .getAlerts(queryContext)
        .filter((a) => a.status === "active");
      const metrics = dataSource.getModelMetrics(queryContext);
      const compact = (n: number) =>
        format.number(n, { notation: "compact", maximumFractionDigits: 1 });

      // 1. Natural-language event drafting
      if (
        lower.includes("draft") ||
        lower.includes("create") ||
        lower.includes("schedule") ||
        lower.includes("declare") ||
        lower.includes("créer") ||
        lower.includes("préparer") ||
        lower.includes("déclarer") ||
        lower.includes("brouillon") ||
        lower.includes("19")
      ) {
        const draft = parseDraftFromText(prompt);
        return {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: t("replyDraft"),
          draft,
        };
      }

      // 2. Why spike / event impact
      if (
        lower.includes("why") ||
        lower.includes("spik") ||
        lower.includes("17") ||
        lower.includes("aadl") ||
        lower.includes("pourquoi") ||
        lower.includes("hausse")
      ) {
        const impact = dataSource.getEventImpact(
          queryContext,
          "evt-aadl-dec17"
        );
        const evtTitle = impact
          ? tEvents(impact.event.titleKey)
          : tEvents("aadlDec17");
        const lift = impact?.event.estimatedLiftPct ?? 38;
        const low = impact?.event.liftRangeLowPct ?? 29;
        const high = impact?.event.liftRangeHighPct ?? 46;
        return {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: t("replySpike", { event: evtTitle, lift, low, high }),
          action: {
            label: t("actionEventImpact"),
            href: "/forecasts?tab=impact",
          },
        };
      }

      // 3. Model accuracy / baseline
      if (
        lower.includes("model") ||
        lower.includes("accur") ||
        lower.includes("mape") ||
        lower.includes("baseline") ||
        lower.includes("précis") ||
        lower.includes("modèle")
      ) {
        return {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: t("replyAccuracy", {
            model: `${metrics.mape}%`,
            baseline: `${metrics.baselineMape}%`,
            caught: metrics.peaksCaught,
            total: metrics.peaksTotal,
          }),
          action: {
            label: t("actionModelQuality"),
            href: "/forecasts?tab=history",
          },
        };
      }

      // 4. Default: Next expected peak grounded in active alerts
      const top = alerts[0];
      if (top) {
        const peakTime = format.dateTime(new Date(top.peakAt), {
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
          timeZone: "Africa/Algiers",
        });
        return {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: t("replyNextPeak", {
            channel: tCommon(`channels.${top.channel}`),
            time: peakTime,
            volume: compact(top.forecastVolume),
            threshold: compact(top.thresholdValue),
            event: tEvents(top.eventTitleKey),
          }),
          action: {
            label: tCommon("actions.inspectPeak"),
            href: `/forecasts?channel=${top.channel}&horizon=${top.horizon}&focus=${encodeURIComponent(top.peakAt)}`,
          },
        };
      }

      return {
        id: `a-${Date.now()}`,
        role: "assistant",
        text: t("replyNoPeaks"),
        action: {
          label: tCommon("actions.viewForecast"),
          href: "/forecasts",
        },
      };
    },
    [queryContext, format, t, tCommon, tEvents]
  );

  const sendPrompt = React.useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const userMsg: ChatMessage = {
        id: `u-${Date.now()}`,
        role: "user",
        text: trimmed,
      };
      const reply = buildReply(trimmed);
      setMessages((prev) => [...prev, userMsg, reply]);
      setInput("");
    },
    [buildReply]
  );

  const openAssistant = React.useCallback(
    (seedPrompt?: string) => {
      setOpen(true);
      if (seedPrompt) {
        sendPrompt(seedPrompt);
      }
    },
    [sendPrompt]
  );

  const quickPrompts = [
    t("quickNextPeak"),
    t("quickWhySpike"),
    t("quickDraftEvent"),
  ];

  return (
    <AiAssistantContext.Provider value={{ openAssistant }}>
      {children}

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="sm:max-w-[460px]">
          <SheetHeader className="border-b border-border px-5 py-4">
            <div className="flex items-center gap-2 pr-8">
              <span className="ai-badge-sheen inline-flex size-7 items-center justify-center rounded-lg border border-accent-blue/25 text-accent-blue">
                <SparklesIcon className="size-4" />
              </span>
              <div>
                <SheetTitle className="text-base font-semibold text-foreground">
                  {t("title")}
                </SheetTitle>
                <SheetDescription className="text-xs text-muted-foreground">
                  {t("subtitle")}
                </SheetDescription>
              </div>
            </div>
          </SheetHeader>

          <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
            {messages.length === 0 ? (
              <div className="flex flex-col gap-3">
                <p className="text-sm text-muted-foreground">{t("intro")}</p>
                <div className="flex flex-col gap-2">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {t("suggestedLabel")}
                  </span>
                  {quickPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => sendPrompt(prompt)}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-subtle/60 px-3 py-2.5 text-left text-xs font-medium text-foreground transition-colors hover:border-accent-blue/40 hover:bg-accent-blue-tint/50"
                    >
                      <span>{prompt}</span>
                      <ArrowRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={cn(
                      "flex flex-col gap-2 rounded-xl px-3.5 py-2.5 text-xs leading-relaxed",
                      msg.role === "user"
                        ? "ml-8 bg-foreground text-background"
                        : "mr-4 border border-border bg-surface-subtle/60 text-foreground"
                    )}
                  >
                    <p>{msg.text}</p>

                    {msg.draft && (
                      <div className="mt-1 flex flex-col gap-2 rounded-lg border border-border bg-card p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-foreground">
                            {msg.draft.title}
                          </span>
                          <span className="rounded-sm bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-status-warn">
                            {t("draftTag")}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {(msg.draft.channels ?? []).map((ch) => (
                            <ChannelPill key={ch} channel={ch} />
                          ))}
                        </div>
                        <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                          {msg.draft.startAt?.replace("T", " ")} →{" "}
                          {msg.draft.endAt?.replace("T", " ")}
                        </p>
                        {canCreate && (
                          <Button
                            type="button"
                            size="sm"
                            className="mt-1 h-8 gap-1.5"
                            onClick={() => {
                              setActiveDraft(msg.draft ?? null);
                              setOpen(false);
                              setDraftOpen(true);
                            }}
                          >
                            {t("openInForm")}
                            <ArrowRightIcon className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    )}

                    {msg.action && (
                      <div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 gap-1.5 bg-card text-xs"
                          onClick={() => {
                            setOpen(false);
                            router.push(msg.action!.href);
                          }}
                        >
                          {msg.action.label}
                          <ArrowRightIcon className="size-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="border-t border-border bg-surface-subtle/50 px-5 py-3.5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendPrompt(input);
              }}
              className="flex items-center gap-2"
            >
              <Input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={t("inputPlaceholder")}
                className="h-9 flex-1 bg-card text-xs shadow-none"
              />
              <Button
                type="submit"
                size="icon-sm"
                disabled={!input.trim()}
                aria-label={t("send")}
                className="size-9 shrink-0"
              >
                <PaperAirplaneIcon className="size-4" />
              </Button>
            </form>
            <p className="mt-2 text-[11px] text-muted-foreground">
              {t("disclaimer")}
            </p>
          </div>
        </SheetContent>
      </Sheet>

      <NewEventSheet
        open={draftOpen}
        onOpenChange={setDraftOpen}
        initialDraft={activeDraft}
      />
    </AiAssistantContext.Provider>
  );
}
