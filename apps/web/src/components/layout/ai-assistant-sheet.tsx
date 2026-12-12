"use client";

import * as React from "react";
import {
  ArrowPathIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  BellAlertIcon,
  BookOpenIcon,
  CalendarDaysIcon,
  ChartBarIcon,
  CheckCircleIcon,
  CheckIcon,
  ClipboardDocumentIcon,
  ClockIcon,
  DocumentTextIcon,
  ExclamationCircleIcon,
  MagnifyingGlassIcon,
  MicrophoneIcon,
  PaperAirplaneIcon,
  PencilSquareIcon,
  StopIcon,
  TrashIcon,
  WrenchScrewdriverIcon,
  XMarkIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { AiBotIcon, SatimBotLogo } from "@/components/console/ai-bot-icon";
import { ChannelPill } from "@/components/console/status-badges";
import {
  NewEventSheet,
  type EventDraftValues,
} from "@/components/events/new-event-sheet";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { Marker, MarkerContent } from "@/components/ui/marker";
import {
  Message,
  MessageAvatar,
  MessageContent,
  MessageFooter,
} from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import { usePathname, useRouter } from "@/i18n/navigation";
import {
  AGENT_HISTORY_LIMIT,
  AgentRateLimitError,
  AgentUnavailableError,
  streamAgent,
  type AgentLink,
  type AgentTurn,
} from "@/lib/agent-client";
import {
  chatTitle,
  loadChats,
  newChatId,
  saveChats,
  searchChats,
  upsertChat,
  type StoredChat,
} from "@/lib/assistant-chats";
import {
  buildAssistantSnapshot,
  linkToHref,
  pageFromLocation,
  type AssistantPage,
} from "@/lib/assistant-snapshot";
import { IS_API_MODE } from "@/lib/api/config";
import { dataSource, type ChannelId, type EventCategory } from "@/lib/data";
import { isSatimRole } from "@/lib/demo-accounts";
import { useVoicePrompt } from "@/lib/use-voice-prompt";
import { cn } from "@/lib/utils";

interface AiAssistantContextValue {
  openAssistant: (seedPrompt?: string) => void;
  registerPage: (page: AssistantPage) => () => void;
}

const AiAssistantContext = React.createContext<AiAssistantContextValue>({
  openAssistant: () => {},
  registerPage: () => () => {},
});

export function useAiAssistant() {
  return React.useContext(AiAssistantContext);
}

/** Pass the active page's filters and date window without copying its data. */
export function useAssistantPage(id: AssistantPage["id"], params: AssistantPage["params"]) {
  const { registerPage } = useAiAssistant();
  React.useEffect(() => registerPage({ id, params }), [id, params, registerPage]);
}

const MESSAGE_LIMIT = 1200;
const RUN_TIMEOUT_MS = 60_000;

interface ToolTraceStep {
  id: string;
  tool: string;
  status: "running" | "ok" | "invalid" | "denied" | "error";
  summary?: string;
  durationMs?: number;
}

interface ChatMessage {
  id: string;
  /** `note`: a local status line (draft discarded, submitted); never sent to the agent. */
  role: "user" | "assistant" | "note";
  text: string;
  action?: { label: string; href: string };
  draft?: EventDraftValues;
  links?: { label: string; href: string }[];
  tools?: string[];
  steps?: ToolTraceStep[];
  sources?: { id: string; title: string }[];
  durationMs?: number;
  streaming?: boolean;
  phase?: "analyzing" | "writing";
  stopped?: boolean;
  /** Answered from on-screen data because the agent is offline. */
  offline?: boolean;
}

type FormDraft = Record<string, unknown>;
type SavedChat = StoredChat<ChatMessage>;

function messageId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function toolIconFor(tool: string) {
  switch (tool) {
    case "forecast_overview":
    case "event_impact":
    case "model_quality":
      return ChartBarIcon;
    case "alerts_active":
    case "event_peak_risk":
      return BellAlertIcon;
    case "events_search":
    case "events_history":
    case "event_timing_check":
      return CalendarDaysIcon;
    case "knowledge_search":
      return BookOpenIcon;
    case "event_form_fill":
    case "event_form_close":
      return DocumentTextIcon;
    default:
      return WrenchScrewdriverIcon;
  }
}

function formatDuration(ms?: number): string | null {
  if (!ms || ms < 50) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

/** Offline fallback only: keyword-based draft when the agent is unavailable. */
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
  const day = dayMatch ? Math.max(1, Math.min(31, Number(dayMatch[1]))) : 19;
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

/**
 * The model writes light Markdown. Single line breaks become paragraphs (chat
 * replies are short lines), "•" bullets become list items.
 */
function normalizeReply(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/^\s*•\s+/gm, "- ")
    .replace(/\n(?!\n)(?!\s*(?:[-*+]|\d+[.)])\s)/g, "\n\n");
}

const MARKDOWN_COMPONENTS: Components = {
  p: ({ children }) => <p className="leading-relaxed">{children}</p>,
  h1: ({ children }) => <p className="pt-1 text-sm font-semibold text-foreground">{children}</p>,
  h2: ({ children }) => <p className="pt-1 text-sm font-semibold text-foreground">{children}</p>,
  h3: ({ children }) => <p className="pt-1 text-sm font-semibold text-foreground">{children}</p>,
  h4: ({ children }) => <p className="text-sm font-semibold text-foreground">{children}</p>,
  ul: ({ children }) => <ul className="flex list-disc flex-col gap-1.5 pl-4 marker:text-muted-foreground">{children}</ul>,
  ol: ({ children }) => <ol className="flex list-decimal flex-col gap-1.5 pl-4 marker:text-muted-foreground">{children}</ol>,
  li: ({ children }) => <li className="pl-0.5 leading-relaxed [&>p]:inline">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  code: ({ children }) => <code className="break-all rounded bg-muted px-1 py-0.5 font-mono text-[12px]">{children}</code>,
  pre: ({ children }) => <pre className="max-w-full overflow-x-auto rounded-md bg-muted p-2 text-[12px] whitespace-pre">{children}</pre>,
  blockquote: ({ children }) => <blockquote className="text-muted-foreground italic">{children}</blockquote>,
  hr: () => <hr className="border-border" />,
  table: ({ children }) => (
    <div className="max-w-full overflow-x-auto rounded-md border border-border">
      <table className="w-full border-collapse text-xs">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border-b border-border bg-surface-subtle px-2 py-1.5 text-left font-semibold break-words">{children}</th>,
  td: ({ children }) => <td className="border-b border-border px-2 py-1.5 tabular-nums break-words">{children}</td>,
  // Pages open through the buttons under the reply, never through model-written links or images.
  a: ({ children }) => <span className="font-medium text-foreground break-words">{children}</span>,
  img: () => null,
};

function AgentMessageText({ text, streaming }: { text: string; streaming?: boolean }) {
  return (
    <div className="flex min-w-0 max-w-full flex-col gap-2 overflow-hidden break-words [overflow-wrap:anywhere]">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={MARKDOWN_COMPONENTS} skipHtml>
        {normalizeReply(text)}
      </ReactMarkdown>
      {streaming && (
        <span
          aria-hidden="true"
          className="inline-block h-3.5 w-1.5 rounded-xs bg-brand-primary/70 motion-safe:animate-pulse"
        />
      )}
    </div>
  );
}

/** Renders live or completed agent tool steps & guide sources via shadcn `Trace`. */
function AssistantActivityTrace({
  msg,
  t,
}: {
  msg: ChatMessage;
  t: ReturnType<typeof useTranslations>;
}) {
  const steps: ToolTraceStep[] = React.useMemo(() => {
    if (msg.steps?.length) return msg.steps;
    if (msg.tools?.length) {
      return msg.tools.map((tool, index) => ({
        id: `${msg.id}-tool-${index}`,
        tool,
        status: "ok",
      }));
    }
    return [];
  }, [msg.id, msg.steps, msg.tools]);

  const sources = msg.sources ?? [];
  const hasTraceItems = steps.length > 0 || sources.length > 0;

  if (msg.streaming) {
    return (
      <Trace className="gap-1.5">
        {steps.map((step) => {
          const Icon = toolIconFor(step.tool);
          const running = step.status === "running";
          const failed = step.status === "error" || step.status === "denied";
          const title = running
            ? t.has(`toolsRunning.${step.tool}`)
              ? t(`toolsRunning.${step.tool}`)
              : t("thinking")
            : t.has(`tools.${step.tool}`)
              ? t(`tools.${step.tool}`)
              : step.tool;
          const dur = formatDuration(step.durationMs);
          return (
            <TraceLine
              key={step.id}
              status={running ? "running" : failed ? "error" : undefined}
              className="text-xs"
            >
              <TraceIcon>
                <Icon />
              </TraceIcon>
              <TraceTitle>{title}</TraceTitle>
              {dur && <TraceDescription>{dur}</TraceDescription>}
            </TraceLine>
          );
        })}

        {(!steps.some((s) => s.status === "running") && !msg.text) && (
          <TraceLine status="running" className="text-xs">
            <TraceIcon>
              <AiBotIcon />
            </TraceIcon>
            <TraceTitle>
              {msg.phase === "writing" ? t("writing") : t("thinking")}
            </TraceTitle>
          </TraceLine>
        )}
      </Trace>
    );
  }

  if (!hasTraceItems) return null;

  const dur = formatDuration(msg.durationMs);
  const summaryParts: string[] = [];
  if (steps.length > 0) summaryParts.push(t("stepsSummary", { count: steps.length }));
  if (sources.length > 0) summaryParts.push(t("sourcesSummary", { count: sources.length }));
  const summaryLabel = summaryParts.join(" · ");

  return (
    <Trace className="gap-1">
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine className="text-xs">
            <TraceIcon>
              <CheckCircleIcon />
            </TraceIcon>
            <TraceTitle>{summaryLabel}</TraceTitle>
            {dur && <TraceDescription>{dur}</TraceDescription>}
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="text-xs">
          <Trace className="gap-1.5">
            {steps.map((step) => {
              const Icon = toolIconFor(step.tool);
              const failed = step.status === "error" || step.status === "denied";
              const label = t.has(`tools.${step.tool}`) ? t(`tools.${step.tool}`) : step.tool;
              const stepDur = formatDuration(step.durationMs);
              const line = (
                <TraceLine status={failed ? "error" : undefined} className="text-xs">
                  <TraceIcon>
                    {failed ? <ExclamationCircleIcon /> : <Icon />}
                  </TraceIcon>
                  <TraceTitle>{label}</TraceTitle>
                  {stepDur && <TraceDescription>{stepDur}</TraceDescription>}
                </TraceLine>
              );

              if (!step.summary) return <React.Fragment key={step.id}>{line}</React.Fragment>;
              return (
                <TraceCollapsible key={step.id}>
                  <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
                  <TraceCollapsibleContent className="text-[11px] text-muted-foreground">
                    {step.summary}
                  </TraceCollapsibleContent>
                </TraceCollapsible>
              );
            })}

            {sources.map((source) => (
              <TraceLine key={source.id} className="text-xs">
                <TraceIcon>
                  <BookOpenIcon />
                </TraceIcon>
                <TraceTitle>{source.title}</TraceTitle>
              </TraceLine>
            ))}
          </Trace>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}

function groupHistoryMatches<T extends { chat: SavedChat }>(
  items: T[],
  now: number,
  labels: { today: string; yesterday: string; earlier: string },
) {
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const todayTs = startOfToday.getTime();
  const yesterdayTs = todayTs - 86_400_000;

  const groups: Array<{ key: string; label: string; items: T[] }> = [
    { key: "today", label: labels.today, items: [] },
    { key: "yesterday", label: labels.yesterday, items: [] },
    { key: "earlier", label: labels.earlier, items: [] },
  ];

  for (const item of items) {
    if (item.chat.updatedAt >= todayTs) groups[0].items.push(item);
    else if (item.chat.updatedAt >= yesterdayTs) groups[1].items.push(item);
    else groups[2].items.push(item);
  }
  return groups.filter((group) => group.items.length > 0);
}

export function AiAssistantProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const t = useTranslations("aiAssistant");
  const tCommon = useTranslations("common");
  const tEvents = useTranslations("eventsData");
  const tAlerts = useTranslations("alertsData");
  const tFactors = useTranslations("pages.forecasts.impact.factors");
  const tDemo = useTranslations("demo.steps");
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const { account, token } = useDemoSession();
  const { queryContext } = useDemoReplay();

  const [open, setOpen] = React.useState(false);
  const [input, setInput] = React.useState("");
  const [messages, setMessages] = React.useState<ChatMessage[]>([]);
  const [pending, setPending] = React.useState(false);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const pendingRun = React.useRef<AbortController | null>(null);
  const activeAssistantId = React.useRef<string | null>(null);

  // Saved chats (this browser, per account) and the one on screen.
  const [chats, setChats] = React.useState<SavedChat[]>([]);
  const [chatId, setChatId] = React.useState(newChatId);
  const [view, setView] = React.useState<"chat" | "history">("chat");
  const [query, setQuery] = React.useState("");
  const chatsOwner = React.useRef<string | null>(null);

  // The Declare event form next to the chat.
  const [formOpen, setFormOpen] = React.useState(false);
  const [activeDraft, setActiveDraft] = React.useState<EventDraftValues | null>(null);
  const formDraft = React.useRef<FormDraft | null>(null);
  const formClosedByAgent = React.useRef(false);
  const formSubmitted = React.useRef(false);

  const canCreate = account.role !== "BANK_USER";
  const isOperator = isSatimRole(account.role);
  const bankAccount = account.bankId !== null;

  React.useEffect(() => () => pendingRun.current?.abort(), []);

  // Load this account's chats; a different account starts on a new chat.
  React.useEffect(() => {
    pendingRun.current?.abort();
    pendingRun.current = null;
    activeAssistantId.current = null;
    chatsOwner.current = account.email;
    setChats(loadChats<ChatMessage>(account.email));
    setChatId(newChatId());
    setMessages([]);
    setPending(false);
    setView("chat");
  }, [account.email]);

  React.useEffect(() => {
    if (chatsOwner.current) saveChats(chatsOwner.current, chats);
  }, [chats]);

  // Persist completed messages (never mid-stream snapshots).
  React.useEffect(() => {
    if (messages.length === 0 || pending) return;
    const cleanMessages = messages.map((msg) =>
      msg.streaming ? { ...msg, streaming: false } : msg,
    );
    setChats((prev) => {
      const saved = prev.find((chat) => chat.id === chatId);
      if (saved?.messages === cleanMessages) return prev;
      return upsertChat(prev, {
        id: chatId,
        title: saved?.title || chatTitle(cleanMessages),
        updatedAt: Date.now(),
        messages: cleanMessages,
      });
    });
  }, [messages, chatId, pending]);

  const compact = React.useCallback(
    (n: number) => format.number(n, { notation: "compact", maximumFractionDigits: 1 }),
    [format],
  );

  const currentPage = React.useRef<AssistantPage | null>(null);
  const registerPage = React.useCallback((page: AssistantPage) => {
    currentPage.current = page;
    return () => {
      if (currentPage.current === page) currentPage.current = null;
    };
  }, []);

  /** Keyword-based replies from the on-screen demo data in mock mode. */
  const buildReply = React.useCallback(
    (prompt: string): ChatMessage => {
      const base = { id: messageId("a"), role: "assistant" as const, offline: true };
      if (IS_API_MODE) return { ...base, offline: false, text: t("unavailable") };

      const lower = prompt.toLowerCase();
      const alerts = dataSource
        .getAlerts(queryContext)
        .filter((a) => a.status === "active");
      const metrics = dataSource.getModelMetrics(queryContext);

      if (
        ["draft", "create", "schedule", "declare", "créer", "préparer", "déclarer", "brouillon"].some((word) => lower.includes(word)) ||
        lower.includes("19")
      ) {
        return { ...base, text: t("replyDraft"), draft: parseDraftFromText(prompt) };
      }

      if (["why", "spik", "17", "aadl", "pourquoi", "hausse"].some((word) => lower.includes(word))) {
        const impact = dataSource.getEventImpact(queryContext, "evt-aadl-dec17");
        const evtTitle = impact ? tEvents(impact.event.titleKey) : tEvents("aadlDec17");
        return {
          ...base,
          text: t("replySpike", {
            event: evtTitle,
            lift: impact?.event.estimatedLiftPct ?? 38,
            low: impact?.event.liftRangeLowPct ?? 29,
            high: impact?.event.liftRangeHighPct ?? 46,
          }),
          action: { label: t("actionEventImpact"), href: "/forecasts?tab=impact" },
        };
      }

      if (["model", "accur", "mape", "baseline", "précis", "modèle"].some((word) => lower.includes(word))) {
        return {
          ...base,
          text: t("replyAccuracy", {
            model: `${metrics.mape}%`,
            baseline: `${metrics.baselineMape}%`,
            caught: metrics.peaksCaught,
            total: metrics.peaksTotal,
          }),
          action: { label: t("actionModelQuality"), href: "/forecasts?tab=history" },
        };
      }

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
          ...base,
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
        ...base,
        text: t("replyNoPeaks"),
        action: { label: tCommon("actions.viewForecast"), href: "/forecasts" },
      };
    },
    [queryContext, format, compact, t, tCommon, tEvents],
  );

  const toLinks = React.useCallback(
    (links: AgentLink[] | undefined) => {
      const seen = new Set<string>();
      return (links ?? []).flatMap((link) => {
        const href = linkToHref(link, bankAccount);
        if (!href || seen.has(href)) return [];
        seen.add(href);
        return [{ label: t(`links.${link.page}`), href }];
      });
    },
    [bankAccount, t],
  );

  const stopGeneration = React.useCallback(() => {
    if (!pendingRun.current) return;
    const assistantId = activeAssistantId.current;
    pendingRun.current.abort();
    pendingRun.current = null;
    activeAssistantId.current = null;
    setPending(false);
    if (assistantId) {
      setMessages((prev) =>
        prev
          .map((msg) =>
            msg.id === assistantId
              ? {
                  ...msg,
                  streaming: false,
                  stopped: true,
                  steps: msg.steps?.map((step) =>
                    step.status === "running" ? { ...step, status: "ok" as const } : step,
                  ),
                }
              : msg,
          )
          .filter((msg) => !(msg.id === assistantId && !msg.text.trim())),
      );
    }
  }, []);

  const sendPrompt = React.useCallback(
    async (text: string, baseMessages?: ChatMessage[]) => {
      const trimmed = text.trim().slice(0, MESSAGE_LIMIT);
      if (!trimmed || pendingRun.current) return;

      const sourceThread = baseMessages ?? messages;
      const history: AgentTurn[] = sourceThread
        .filter((msg): msg is ChatMessage & { role: "user" | "assistant" } =>
          msg.role !== "note" && !msg.offline && Boolean(msg.text) && !msg.streaming,
        )
        .map((msg) => ({ role: msg.role, content: msg.text }))
        .slice(-AGENT_HISTORY_LIMIT);

      const userMsg: ChatMessage = { id: messageId("u"), role: "user", text: trimmed };
      const assistantId = messageId("a");
      const placeholderMsg: ChatMessage = {
        id: assistantId,
        role: "assistant",
        text: "",
        streaming: true,
        phase: "analyzing",
        steps: [],
        sources: [],
      };

      setMessages([...sourceThread, userMsg, placeholderMsg]);
      setInput("");
      setPending(true);

      const request = new AbortController();
      pendingRun.current = request;
      activeAssistantId.current = assistantId;

      const patchAssistant = (updater: (msg: ChatMessage) => ChatMessage) => {
        setMessages((prev) =>
          prev.map((msg) => (msg.id === assistantId ? updater(msg) : msg)),
        );
      };

      try {
        const snapshot = IS_API_MODE ? undefined : buildAssistantSnapshot(queryContext, {
          events: (key) => tEvents(key),
          alerts: (key, values) => tAlerts(key, values),
          factors: (key) => tFactors(key),
          step: `${tDemo(`${queryContext.demoStep}.short`)} · ${tDemo(`${queryContext.demoStep}.label`)}`,
          compact,
        });
        const route = pageFromLocation(pathname, new URLSearchParams(window.location.search));
        const page = currentPage.current?.id === route.id
          ? { ...route, params: { ...route.params, ...currentPage.current.params } }
          : route;
        const run = await streamAgent({
          skill: "assistant.chat",
          message: trimmed,
          locale,
          history,
          context: {
            page,
            ...(snapshot ? { snapshot } : {}),
            ...(formOpen ? { eventForm: { open: true, currentDraft: formDraft.current ?? {} } } : {}),
          },
          email: account.email,
          token,
          clientRequestId: crypto.randomUUID(),
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(RUN_TIMEOUT_MS)]),
          onEvent: (event) => {
            if (request.signal.aborted) return;
            if (event.type === "status") {
              patchAssistant((msg) => ({ ...msg, phase: event.phase }));
            } else if (event.type === "tool_start") {
              patchAssistant((msg) => ({
                ...msg,
                steps: [
                  ...(msg.steps ?? []),
                  { id: event.id, tool: event.tool, status: "running" },
                ],
              }));
            } else if (event.type === "tool_end") {
              patchAssistant((msg) => {
                const existing = msg.steps ?? [];
                const found = existing.some((step) => step.id === event.id);
                const updated: ToolTraceStep = {
                  id: event.id,
                  tool: event.tool,
                  status: event.status,
                  summary: event.summary,
                  durationMs: event.durationMs,
                };
                return {
                  ...msg,
                  steps: found
                    ? existing.map((step) => (step.id === event.id ? updated : step))
                    : [...existing, updated],
                };
              });
            } else if (event.type === "sources") {
              patchAssistant((msg) => ({ ...msg, sources: event.sources }));
            } else if (event.type === "reply_delta") {
              patchAssistant((msg) => ({
                ...msg,
                phase: "writing",
                text: msg.text + event.delta,
              }));
            } else if (event.type === "reply_reset") {
              patchAssistant((msg) => ({ ...msg, text: "" }));
            }
          },
        });
        if (request.signal.aborted) return;

        if (run.status === "failed" || !run.reply) {
          patchAssistant((msg) => ({
            ...msg,
            streaming: false,
            text: t("unavailable"),
          }));
          return;
        }

        const tools = [
          ...new Set(run.actions.filter((action) => action.status === "ok").map((action) => action.tool)),
        ].filter((tool) => t.has(`tools.${tool}`));

        patchAssistant((msg) => {
          const finalSteps = msg.steps?.length
            ? msg.steps.map((step) => (step.status === "running" ? { ...step, status: "ok" as const } : step))
            : run.actions.map((action, index) => ({
                id: `${assistantId}-a-${index}`,
                tool: action.tool,
                status: action.status,
                summary: action.summary,
              }));
          return {
            ...msg,
            streaming: false,
            text: run.reply,
            links: toLinks(run.links),
            tools,
            steps: finalSteps,
            sources: run.sources ?? msg.sources,
            durationMs: run.durationMs,
          };
        });

        if (run.formAction === "close") {
          formClosedByAgent.current = true;
          setFormOpen(false);
        } else if (canCreate && run.draft && (run.status === "proposed" || run.status === "needs_input")) {
          setActiveDraft({ ...run.draft } as EventDraftValues);
          setFormOpen(true);
        }
      } catch (error) {
        if (request.signal.aborted) return;
        if (error instanceof AgentRateLimitError) {
          patchAssistant((msg) => ({
            ...msg,
            streaming: false,
            text: error.message || t("rateLimited"),
          }));
        } else if (error instanceof AgentUnavailableError || !IS_API_MODE) {
          const fallback = buildReply(trimmed);
          setMessages((prev) =>
            prev.map((msg) => (msg.id === assistantId ? { ...fallback, id: assistantId } : msg)),
          );
        } else {
          patchAssistant((msg) => ({
            ...msg,
            streaming: false,
            text: t("unavailable"),
          }));
        }
      } finally {
        if (pendingRun.current === request) {
          pendingRun.current = null;
          activeAssistantId.current = null;
        }
        setPending(false);
      }
    },
    [
      messages,
      queryContext,
      tEvents,
      tAlerts,
      tFactors,
      tDemo,
      compact,
      pathname,
      locale,
      formOpen,
      account.email,
      token,
      t,
      toLinks,
      canCreate,
      buildReply,
    ],
  );

  const voice = useVoicePrompt({
    scope: IS_API_MODE && open && view === "chat" && !pending ? `${account.email}:${chatId}:${pathname}` : "",
    email: account.email,
    token,
    onTranscript: (transcript, send) => {
      const prompt = [input.trim(), transcript].filter(Boolean).join("\n").slice(0, MESSAGE_LIMIT);
      if (send && !pendingRun.current) void sendPrompt(prompt);
      else setInput(prompt);
    },
  });
  const recordingVoice = voice.phase === "recording";
  const transcribingVoice = voice.phase === "transcribing";
  const voiceBusy = voice.phase === "requesting" || transcribingVoice;
  const microphoneLabel = t(recordingVoice ? "voice.review" : "voice.start");

  function submitComposer() {
    if (voiceBusy) return;
    if (recordingVoice) void voice.finish(true);
    else void sendPrompt(input);
  }

  const regenerateLast = React.useCallback(() => {
    if (pending) return;
    let lastUserIdx = -1;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === "user") {
        lastUserIdx = i;
        break;
      }
    }
    if (lastUserIdx === -1) return;
    const prompt = messages[lastUserIdx]!.text;
    const trimmedThread = messages.slice(0, lastUserIdx);
    void sendPrompt(prompt, trimmedThread);
  }, [messages, pending, sendPrompt]);

  const copyMessage = React.useCallback((id: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === id ? null : current));
      }, 1800);
    });
  }, []);

  const openAssistant = React.useCallback(
    (seedPrompt?: string) => {
      setOpen(true);
      setView("chat");
      if (seedPrompt) void sendPrompt(seedPrompt);
    },
    [sendPrompt],
  );

  function showChat(id: string, thread: ChatMessage[]) {
    pendingRun.current?.abort();
    pendingRun.current = null;
    activeAssistantId.current = null;
    setPending(false);
    setChatId(id);
    setMessages(thread);
    setInput("");
    setQuery("");
    setView("chat");
    if (formOpen) {
      formClosedByAgent.current = true;
      setFormOpen(false);
    }
  }

  function newChat() {
    if (messages.length === 0 && view === "chat") return;
    showChat(newChatId(), []);
  }

  function deleteChat(id: string) {
    setChats((prev) => prev.filter((chat) => chat.id !== id));
    if (id === chatId) {
      pendingRun.current?.abort();
      pendingRun.current = null;
      activeAssistantId.current = null;
      setPending(false);
      setChatId(newChatId());
      setMessages([]);
    }
  }

  function clearAllChats() {
    pendingRun.current?.abort();
    pendingRun.current = null;
    activeAssistantId.current = null;
    setPending(false);
    setChats([]);
    setChatId(newChatId());
    setMessages([]);
    setQuery("");
  }

  function openLink(href: string) {
    if (!window.matchMedia("(min-width: 1024px)").matches) setOpen(false);
    router.push(href);
  }

  const handleFormDraft = React.useCallback((draft: FormDraft) => {
    formDraft.current = draft;
  }, []);

  function handleFormOpenChange(next: boolean) {
    setFormOpen(next);
    if (next) return;
    formDraft.current = null;
    window.setTimeout(() => {
      if (formSubmitted.current) {
        formSubmitted.current = false;
        setMessages((prev) => [...prev, { id: messageId("n"), role: "note", text: t("formSubmitted") }]);
      } else if (formClosedByAgent.current) {
        formClosedByAgent.current = false;
      } else {
        setMessages((prev) => [...prev, { id: messageId("n"), role: "note", text: t("formDiscarded") }]);
      }
    }, 0);
  }

  // Page-aware starter prompt first, followed by core prompts.
  const pageSpecificPrompt = React.useMemo(() => {
    if (pathname.includes("/forecasts")) return t("pagePromptForecasts");
    if (pathname.includes("/alerts")) return t("pagePromptAlerts");
    if (pathname.includes("/events")) return t("pagePromptEvents");
    if (pathname.includes("/audit")) return t("pagePromptAudit");
    return null;
  }, [pathname, t]);

  const quickPrompts = React.useMemo(() => {
    const list = [
      ...(pageSpecificPrompt ? [pageSpecificPrompt] : []),
      t("quickNextPeak"),
      t("quickAlerts"),
      isOperator ? t("quickPending") : t("quickMyEvents"),
      ...(canCreate ? [t("quickDraftEvent")] : []),
      t("quickExplainPage"),
    ];
    return [...new Set(list)].slice(0, 5);
  }, [pageSpecificPrompt, t, isOperator, canCreate]);

  const hasConversation = messages.length > 0;
  const matches = React.useMemo(
    () => (view === "history" ? searchChats(chats, query) : []),
    [view, chats, query],
  );
  const now = Date.now();
  const groupedMatches = React.useMemo(
    () =>
      groupHistoryMatches(matches, now, {
        today: t("historyToday"),
        yesterday: t("historyYesterday"),
        earlier: t("historyEarlier"),
      }),
    [matches, now, t],
  );

  const lastAssistantId = React.useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === "assistant") return messages[i]!.id;
    }
    return null;
  }, [messages]);

  return (
    <AiAssistantContext.Provider value={{ openAssistant, registerPage }}>
      {children}

      <Sheet open={open} onOpenChange={setOpen} modal={false}>
        <SheetContent
          side="right"
          className="overflow-hidden overscroll-contain sm:max-w-[460px]"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
          }}
          onInteractOutside={(event) => {
            if (formOpen) event.preventDefault();
          }}
        >
          <SheetHeader className="shrink-0 border-b border-border px-5 py-3.5">
            <div className="flex items-center gap-2.5 pr-9">
              <SatimBotLogo className="size-7 shrink-0 text-foreground" strokeWidth={30} />
              <div className="min-w-0">
                <SheetTitle className="truncate text-base font-semibold text-foreground">
                  {t("title")}
                </SheetTitle>
                <SheetDescription className="sr-only">
                  {t("subtitle")}
                </SheetDescription>
              </div>
              <div className="ml-auto flex shrink-0 items-center gap-0.5">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("history")}
                      aria-pressed={view === "history"}
                      onClick={() => setView(view === "history" ? "chat" : "history")}
                      className={cn(
                        "text-muted-foreground hover:text-foreground",
                        view === "history" && "bg-muted text-foreground",
                      )}
                    >
                      <ClockIcon />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t("history")}</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("newChat")}
                      onClick={newChat}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <PencilSquareIcon />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t("newChat")}</TooltipContent>
                </Tooltip>
              </div>
            </div>
          </SheetHeader>

          {/* Thread / History body */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {view === "history" ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex shrink-0 items-center gap-2 px-5 pt-4 pb-2">
                  <InputGroup className="flex-1 bg-card">
                    <InputGroupAddon>
                      <MagnifyingGlassIcon aria-hidden="true" />
                    </InputGroupAddon>
                    <InputGroupInput
                      type="search"
                      value={query}
                      autoFocus
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={t("searchChats")}
                      aria-label={t("searchChats")}
                    />
                  </InputGroup>
                  {chats.length > 0 && !query.trim() && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={clearAllChats}
                      className="shrink-0 text-xs text-muted-foreground hover:text-foreground"
                    >
                      {t("clearHistory")}
                    </Button>
                  )}
                </div>

                {matches.length === 0 ? (
                  <Empty className="flex-1 border-0 p-6">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <ClockIcon />
                      </EmptyMedia>
                      <EmptyTitle className="text-sm">
                        {query.trim() ? t("noChatMatches") : t("noChats")}
                      </EmptyTitle>
                    </EmptyHeader>
                  </Empty>
                ) : (
                  <div
                    aria-label={t("history")}
                    className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3 pb-4"
                  >
                    {groupedMatches.map((group) => (
                      <div key={group.key} className="flex flex-col gap-1">
                        <Marker variant="separator" className="px-2 py-1 text-[11px]">
                          <MarkerContent>{group.label}</MarkerContent>
                        </Marker>
                        <ul className="flex flex-col gap-0.5">
                          {group.items.map(({ chat, snippet }) => (
                            <li key={chat.id} className="group relative">
                              <button
                                type="button"
                                onClick={() => showChat(chat.id, chat.messages)}
                                aria-current={chat.id === chatId ? "true" : undefined}
                                className={cn(
                                  "flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-2 pr-10 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                                  chat.id === chatId && "bg-muted",
                                )}
                              >
                                <span className="truncate text-sm font-medium text-foreground">
                                  {chat.title}
                                </span>
                                <span className="truncate text-[11px] text-muted-foreground">
                                  {snippet ??
                                    `${format.relativeTime(chat.updatedAt, now)} · ${t("messageCount", {
                                      count: chat.messages.filter((msg) => msg.role !== "note").length,
                                    })}`}
                                </span>
                              </button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                aria-label={t("deleteChat", { title: chat.title })}
                                onClick={() => deleteChat(chat.id)}
                                className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                              >
                                <TrashIcon />
                              </Button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : !hasConversation ? (
              <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-5">
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {t("intro")}
                </p>

                <div className="flex flex-col gap-2">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {t("suggestedLabel")}
                  </span>
                  <div className="flex flex-col gap-1.5">
                    {quickPrompts.map((prompt) => (
                      <Button
                        key={prompt}
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void sendPrompt(prompt)}
                        className="h-auto min-h-9 w-full justify-between gap-2 bg-card px-3 py-2 text-left text-xs font-medium whitespace-normal text-foreground shadow-none hover:border-accent-blue/35 hover:bg-accent-blue-tint/40"
                      >
                        <span className="min-w-0 flex-1 leading-snug">{prompt}</span>
                        <ArrowUpRightIcon
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-muted-foreground"
                        />
                      </Button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <MessageScrollerProvider autoScroll>
                <MessageScroller className="min-h-0 flex-1">
                  <MessageScrollerViewport
                    role="log"
                    aria-live="polite"
                    aria-label={t("conversation")}
                    className="px-5 py-4"
                  >
                    <MessageScrollerContent className="gap-4">
                      {messages.map((msg) => (
                        <MessageScrollerItem
                          key={msg.id}
                          messageId={msg.id}
                          scrollAnchor={msg.role === "user"}
                        >
                          {msg.role === "user" ? (
                            <Message align="end">
                              <MessageContent>
                                <Bubble variant="outline" align="end">
                                  <BubbleContent className="bg-card text-foreground whitespace-pre-wrap">
                                    <span className="sr-only">{t("you")}: </span>
                                    {msg.text}
                                  </BubbleContent>
                                </Bubble>
                              </MessageContent>
                            </Message>
                          ) : msg.role === "note" ? (
                            <Marker variant="separator" className="text-xs">
                              <MarkerContent>{msg.text}</MarkerContent>
                            </Marker>
                          ) : (
                            <Message align="start">
                              <MessageAvatar className="size-7 min-w-7 self-start border border-brand-primary/25 bg-brand-tint text-brand-primary dark:bg-brand-primary/15 group-has-data-[slot=message-footer]/message:translate-y-0">
                                <AiBotIcon className="size-3.5" />
                              </MessageAvatar>
                              <MessageContent className="gap-2">
                                <span className="sr-only">{t("agent")}: </span>

                                <AssistantActivityTrace msg={msg} t={t} />

                                {(msg.text || (!msg.streaming && msg.stopped)) && (
                                  <Bubble variant="ghost" align="start">
                                    <BubbleContent>
                                      {msg.text && (
                                        <AgentMessageText text={msg.text} streaming={msg.streaming} />
                                      )}
                                      {msg.stopped && (
                                        <p className="mt-1 text-[11px] text-muted-foreground">
                                          {t("stopped")}
                                        </p>
                                      )}
                                    </BubbleContent>
                                  </Bubble>
                                )}

                                {msg.offline && (
                                  <Marker className="text-[11px]">
                                    <MarkerContent>{t("offline")}</MarkerContent>
                                  </Marker>
                                )}

                                {msg.draft && (
                                  <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-xs">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-semibold text-foreground">
                                        {msg.draft.title}
                                      </span>
                                      <span className="rounded-sm bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-status-warn dark:bg-amber-500/15">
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
                                          setActiveDraft(msg.draft ? { ...msg.draft } : null);
                                          setFormOpen(true);
                                        }}
                                      >
                                        {t("openInForm")}
                                        <ArrowRightIcon data-icon="inline-end" />
                                      </Button>
                                    )}
                                  </div>
                                )}

                                {(msg.links?.length || msg.action) ? (
                                  <div className="flex flex-wrap gap-1.5">
                                    {[...(msg.links ?? []), ...(msg.action ? [msg.action] : [])].map(
                                      (link) => (
                                        <Button
                                          key={link.href}
                                          type="button"
                                          variant="outline"
                                          size="sm"
                                          className="h-7 gap-1.5 bg-card text-xs shadow-none"
                                          onClick={() => openLink(link.href)}
                                        >
                                          {link.label}
                                          <ArrowRightIcon data-icon="inline-end" />
                                        </Button>
                                      ),
                                    )}
                                  </div>
                                ) : null}

                                {!msg.streaming && msg.text && (
                                  <MessageFooter className="gap-1 px-0 pt-0.5">
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="icon-xs"
                                          aria-label={copiedId === msg.id ? t("copied") : t("copy")}
                                          onClick={() => copyMessage(msg.id, msg.text)}
                                          className="text-muted-foreground hover:text-foreground"
                                        >
                                          {copiedId === msg.id ? <CheckIcon /> : <ClipboardDocumentIcon />}
                                        </Button>
                                      </TooltipTrigger>
                                      <TooltipContent>
                                        {copiedId === msg.id ? t("copied") : t("copy")}
                                      </TooltipContent>
                                    </Tooltip>

                                    {msg.id === lastAssistantId && !pending && (
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon-xs"
                                            aria-label={t("regenerate")}
                                            onClick={regenerateLast}
                                            className="text-muted-foreground hover:text-foreground"
                                          >
                                            <ArrowPathIcon />
                                          </Button>
                                        </TooltipTrigger>
                                        <TooltipContent>{t("regenerate")}</TooltipContent>
                                      </Tooltip>
                                    )}
                                  </MessageFooter>
                                )}
                              </MessageContent>
                            </Message>
                          )}
                        </MessageScrollerItem>
                      ))}
                    </MessageScrollerContent>
                  </MessageScrollerViewport>
                  <MessageScrollerButton aria-label={t("scrollToLatest")} />
                </MessageScroller>
              </MessageScrollerProvider>
            )}
          </div>

          {/* Prompt composer — single clean field with inline send/stop button */}
          <div
            className={cn(
              "shrink-0 border-t border-border bg-surface-subtle/50 px-5 py-3.5",
              view === "history" && "hidden",
            )}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (pending) {
                  stopGeneration();
                } else {
                  submitComposer();
                }
              }}
            >
              {(voice.phase !== "idle" || voice.error) && (
                <div className="mb-2 flex min-h-7 items-center gap-2 px-1">
                  {recordingVoice && (
                    <span aria-hidden="true" className="flex h-4 items-center gap-[3px] text-brand-primary">
                      {[5, 11, 15, 10, 6].map((height, index) => (
                        <span
                          key={index}
                          className="w-[3px] rounded-full bg-current motion-safe:animate-[voice-recording-bar_950ms_ease-in-out_infinite_alternate]"
                          style={{ height, animationDelay: `${index * -145}ms` }}
                        />
                      ))}
                    </span>
                  )}
                  <span
                    role={voice.error ? "alert" : "status"}
                    className={cn("text-xs font-medium", recordingVoice || voice.error ? "text-brand-primary" : "text-muted-foreground")}
                  >
                    {voice.error ? t(`voice.${voice.error}`) : recordingVoice ? t("voice.recording")
                      : transcribingVoice ? t("voice.transcribing") : t("voice.requesting")}
                  </span>
                  {recordingVoice && (
                    <time aria-hidden="true" className="text-xs tabular-nums text-muted-foreground">
                      0:{String(Math.min(voice.elapsed, 30)).padStart(2, "0")}
                    </time>
                  )}
                  {voice.phase !== "idle" && (
                    <Button type="button" variant="ghost" size="icon-sm" className="ml-auto"
                      onClick={voice.cancel} aria-label={t("voice.cancel")} title={t("voice.cancel")}>
                      <XMarkIcon />
                    </Button>
                  )}
                </div>
              )}
              <InputGroup className="h-auto items-end bg-card">
                <InputGroupTextarea
                  value={input}
                  maxLength={MESSAGE_LIMIT}
                  rows={1}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      if (!pending) submitComposer();
                    }
                  }}
                  placeholder={t("inputPlaceholder")}
                  aria-label={t("inputPlaceholder")}
                  className="max-h-[min(7rem,22dvh)] min-h-10 resize-none overflow-y-auto py-2.5 text-sm"
                />
                <InputGroupAddon align="inline-end" className="self-end pb-1.5 pr-1.5">
                  {IS_API_MODE && !pending && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant={recordingVoice ? "secondary" : "ghost"}
                          size="icon-sm"
                          disabled={voiceBusy}
                          aria-label={microphoneLabel}
                          onClick={() => recordingVoice ? void voice.finish(false) : void voice.start()}
                        >
                          <MicrophoneIcon className={cn(recordingVoice && "text-brand-primary")} />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{microphoneLabel}</TooltipContent>
                    </Tooltip>
                  )}
                  {pending ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon-sm"
                          onClick={stopGeneration}
                          aria-label={t("stop")}
                          className="border-brand-primary/35 bg-brand-tint text-brand-primary hover:bg-brand-primary hover:text-white"
                        >
                          <StopIcon />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{t("stop")}</TooltipContent>
                    </Tooltip>
                  ) : (
                    <Button
                      type="submit"
                      size="icon-sm"
                      disabled={voiceBusy || (!recordingVoice && !input.trim())}
                      aria-label={recordingVoice ? t("voice.send") : t("send")}
                    >
                      {transcribingVoice ? <ArrowPathIcon className="motion-safe:animate-spin" /> : <PaperAirplaneIcon />}
                    </Button>
                  )}
                </InputGroupAddon>
              </InputGroup>
            </form>
            <p className="mt-2 text-[11px] text-muted-foreground">{t("disclaimer")}</p>
          </div>
        </SheetContent>
      </Sheet>

      <NewEventSheet
        open={formOpen}
        onOpenChange={handleFormOpenChange}
        onCreated={() => {
          formSubmitted.current = true;
        }}
        initialDraft={activeDraft}
        linked={open}
        onDraftChange={handleFormDraft}
      />
    </AiAssistantContext.Provider>
  );
}
