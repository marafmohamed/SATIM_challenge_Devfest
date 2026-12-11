"use client";

import * as React from "react";
import {
  ArrowRightIcon,
  BookOpenIcon,
  ClockIcon,
  MagnifyingGlassIcon,
  PaperAirplaneIcon,
  PencilSquareIcon,
  SparklesIcon,
  TrashIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AiButton } from "@/components/ui/ai-button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";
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
import { isSatimRole } from "@/lib/demo-accounts";
import { usePathname, useRouter } from "@/i18n/navigation";
import {
  AGENT_HISTORY_LIMIT,
  AgentUnavailableError,
  runAgent,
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
} from "@/lib/assistant-snapshot";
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

const MESSAGE_LIMIT = 1200;
const RUN_TIMEOUT_MS = 60_000;

interface ChatMessage {
  id: string;
  /** `note`: a local status line (draft discarded, submitted); never sent to the agent. */
  role: "user" | "assistant" | "note";
  text: string;
  action?: { label: string; href: string };
  draft?: EventDraftValues;
  links?: { label: string; href: string }[];
  tools?: string[];
  sources?: { id: string; title: string }[];
  /** Answered from on-screen data because the agent is offline. */
  offline?: boolean;
}

type FormDraft = Record<string, unknown>;
type SavedChat = StoredChat<ChatMessage>;

function messageId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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

/** Agent replies rendered as Markdown: headings, bold labels, lists and small tables, like any chat assistant. */
function AgentMessageText({ text }: { text: string }) {
  return (
    <div className="flex min-w-0 max-w-full flex-col gap-2 overflow-hidden break-words [overflow-wrap:anywhere]">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={MARKDOWN_COMPONENTS} skipHtml>
        {normalizeReply(text)}
      </ReactMarkdown>
    </div>
  );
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
  const pendingRun = React.useRef<AbortController | null>(null);
  const threadRef = React.useRef<HTMLOListElement | null>(null);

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

  // Every change to the thread is saved; reopening a chat (same messages) is not a change.
  React.useEffect(() => {
    if (messages.length === 0) return;
    setChats((prev) => {
      const saved = prev.find((chat) => chat.id === chatId);
      if (saved?.messages === messages) return prev;
      return upsertChat(prev, {
        id: chatId,
        title: saved?.title || chatTitle(messages),
        updatedAt: Date.now(),
        messages,
      });
    });
  }, [messages, chatId]);

  React.useEffect(() => {
    const thread = threadRef.current;
    if (thread) thread.scrollTop = thread.scrollHeight;
  }, [messages.length, pending]);

  const compact = React.useCallback(
    (n: number) => format.number(n, { notation: "compact", maximumFractionDigits: 1 }),
    [format]
  );

  /** Offline fallback: keyword-based replies from the on-screen demo data. */
  const buildReply = React.useCallback(
    (prompt: string): ChatMessage => {
      const lower = prompt.toLowerCase();
      const alerts = dataSource
        .getAlerts(queryContext)
        .filter((a) => a.status === "active");
      const metrics = dataSource.getModelMetrics(queryContext);
      const base = { id: messageId("a"), role: "assistant" as const, offline: true };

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
    [queryContext, format, compact, t, tCommon, tEvents]
  );

  const toLinks = React.useCallback(
    (links: AgentLink[] | undefined) => {
      const seen = new Set<string>();
      return (links ?? []).flatMap((link) => {
        const href = linkToHref(link, bankAccount);
        // Different agent filters can map to the same URL: one button each.
        if (!href || seen.has(href)) return [];
        seen.add(href);
        return [{ label: t(`links.${link.page}`), href }];
      });
    },
    [bankAccount, t]
  );

  const sendPrompt = React.useCallback(
    async (text: string) => {
      const trimmed = text.trim().slice(0, MESSAGE_LIMIT);
      if (!trimmed || pendingRun.current) return;

      const history: AgentTurn[] = messages
        .filter((msg): msg is ChatMessage & { role: "user" | "assistant" } => msg.role !== "note" && !msg.offline && Boolean(msg.text))
        .map((msg) => ({ role: msg.role, content: msg.text }))
        .slice(-AGENT_HISTORY_LIMIT);
      setMessages((prev) => [...prev, { id: messageId("u"), role: "user", text: trimmed }]);
      setInput("");
      setPending(true);

      const request = new AbortController();
      pendingRun.current = request;
      try {
        const snapshot = buildAssistantSnapshot(queryContext, {
          events: (key) => tEvents(key),
          alerts: (key, values) => tAlerts(key, values),
          factors: (key) => tFactors(key),
          step: `${tDemo(`${queryContext.demoStep}.short`)} · ${tDemo(`${queryContext.demoStep}.label`)}`,
          compact,
        });
        const page = pageFromLocation(pathname, new URLSearchParams(window.location.search));
        const run = await runAgent({
          skill: "assistant.chat",
          message: trimmed,
          locale,
          history,
          context: {
            page,
            snapshot,
            ...(formOpen ? { eventForm: { open: true, currentDraft: formDraft.current ?? {} } } : {}),
          },
          email: account.email,
          token,
          clientRequestId: crypto.randomUUID(),
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(RUN_TIMEOUT_MS)]),
        });
        if (request.signal.aborted) return;

        if (run.status === "failed" || !run.reply) {
          setMessages((prev) => [...prev, { id: messageId("a"), role: "assistant", text: t("unavailable") }]);
          return;
        }

        const tools = [
          ...new Set(run.actions.filter((action) => action.status === "ok").map((action) => action.tool)),
        ].filter((tool) => t.has(`tools.${tool}`));
        setMessages((prev) => [
          ...prev,
          {
            id: messageId("a"),
            role: "assistant",
            text: run.reply,
            links: toLinks(run.links),
            tools,
            sources: run.sources,
          },
        ]);

        if (run.formAction === "close") {
          formClosedByAgent.current = true;
          setFormOpen(false);
        } else if (canCreate && run.draft && (run.status === "proposed" || run.status === "needs_input")) {
          // A new object each time, so the open form merges the updated draft.
          setActiveDraft({ ...run.draft } as EventDraftValues);
          setFormOpen(true);
        }
      } catch (error) {
        if (request.signal.aborted) return;
        if (error instanceof AgentUnavailableError) {
          setMessages((prev) => [...prev, buildReply(trimmed)]);
        } else {
          setMessages((prev) => [...prev, { id: messageId("a"), role: "assistant", text: t("unavailable") }]);
        }
      } finally {
        if (pendingRun.current === request) pendingRun.current = null;
        setPending(false);
      }
    },
    [messages, queryContext, tEvents, tAlerts, tFactors, tDemo, compact, pathname, locale, formOpen, account.email, token, t, toLinks, canCreate, buildReply]
  );

  const openAssistant = React.useCallback(
    (seedPrompt?: string) => {
      setOpen(true);
      setView("chat");
      if (seedPrompt) void sendPrompt(seedPrompt);
    },
    [sendPrompt]
  );

  /** Shows another chat (or a new empty one); the current one is already saved. */
  function showChat(id: string, thread: ChatMessage[]) {
    pendingRun.current?.abort();
    pendingRun.current = null;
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
      setPending(false);
      setChatId(newChatId());
      setMessages([]);
    }
  }

  function openLink(href: string) {
    // Large screens keep the chat open next to the page; small screens need the room.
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
    // Submit closes the form first, then reports the new event: wait for it.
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

  const quickPrompts = [
    t("quickNextPeak"),
    t("quickExplainPage"),
    t("quickAlerts"),
    isOperator ? t("quickPending") : t("quickMyEvents"),
    ...(canCreate ? [t("quickDraftEvent")] : []),
  ];
  const hasConversation = messages.length > 0;
  const matches = view === "history" ? searchChats(chats, query) : [];
  const now = Date.now();

  return (
    <AiAssistantContext.Provider value={{ openAssistant }}>
      {children}

      <Sheet open={open} onOpenChange={setOpen} modal={false}>
        <SheetContent
          side="right"
          className="overflow-hidden overscroll-contain sm:max-w-[460px]"
          // The page (and the Declare form) stay usable next to the assistant.
          onInteractOutside={(event) => {
            if (formOpen) event.preventDefault();
          }}
        >
          <SheetHeader className="shrink-0 border-b border-border px-5 py-4">
            <div className="flex items-center gap-2 pr-9">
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
              <div className="ml-auto flex items-center gap-0.5">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("history")}
                      aria-pressed={view === "history"}
                      onClick={() => setView(view === "history" ? "chat" : "history")}
                      className={cn("text-muted-foreground hover:text-foreground", view === "history" && "bg-muted text-foreground")}
                    >
                      <ClockIcon className="size-4" />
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
                      <PencilSquareIcon className="size-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t("newChat")}</TooltipContent>
                </Tooltip>
              </div>
            </div>
          </SheetHeader>

          {/* Only the thread scrolls; the header and the input stay in place. */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {view === "history" ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="shrink-0 px-5 pt-4 pb-2">
                  <InputGroup className="bg-card">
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
                </div>
                {matches.length === 0 ? (
                  <p className="px-5 py-6 text-center text-sm text-muted-foreground">
                    {query.trim() ? t("noChatMatches") : t("noChats")}
                  </p>
                ) : (
                  <ul aria-label={t("history")} className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain px-3 pb-4">
                    {matches.map(({ chat, snippet }) => (
                      <li key={chat.id} className="group relative">
                        <button
                          type="button"
                          onClick={() => showChat(chat.id, chat.messages)}
                          aria-current={chat.id === chatId ? "true" : undefined}
                          className={cn(
                            "flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-2 pr-10 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                            chat.id === chatId && "bg-muted"
                          )}
                        >
                          <span className="truncate text-sm font-medium text-foreground">{chat.title}</span>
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
                          <TrashIcon className="size-3.5" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : !hasConversation ? (
              <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
                <p className="text-sm text-muted-foreground">{t("intro")}</p>
                <div className="flex flex-col gap-2">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {t("suggestedLabel")}
                  </span>
                  {quickPrompts.map((prompt) => (
                    <AiButton
                      key={prompt}
                      type="button"
                      onClick={() => void sendPrompt(prompt)}
                      className="h-auto min-h-8 justify-start whitespace-normal py-2 text-left"
                    >
                      <span>{prompt}</span>
                    </AiButton>
                  ))}
                </div>
              </div>
            ) : (
              // Keep the absolutely positioned screen reader labels inside the scroll area.
              <ol
                ref={threadRef}
                role="log"
                aria-live="polite"
                aria-label={t("conversation")}
                className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-x-hidden overflow-y-auto overscroll-contain px-5 py-4"
              >
                {messages.map((msg) =>
                  msg.role === "user" ? (
                    <li
                      key={msg.id}
                      className="ml-8 max-w-[calc(100%-2rem)] min-w-0 self-end overflow-hidden rounded-lg border border-border bg-card px-3 py-2 text-sm whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                    >
                      <span className="sr-only">{t("you")}: </span>
                      {msg.text}
                    </li>
                  ) : msg.role === "note" ? (
                    <li key={msg.id} className="max-w-full self-center text-center text-xs text-muted-foreground break-words">
                      {msg.text}
                    </li>
                  ) : (
                    <li key={msg.id} className="mr-1 flex min-w-0 max-w-full gap-2 text-sm leading-relaxed">
                      <SparklesIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand-primary" />
                      <div className="flex min-w-0 max-w-full flex-1 flex-col gap-2 overflow-hidden">
                        <span className="sr-only">{t("agent")}: </span>
                        <AgentMessageText text={msg.text} />

                        {msg.offline && (
                          <p className="text-[11px] text-muted-foreground">{t("offline")}</p>
                        )}

                        {(msg.tools?.length || msg.sources?.length) ? (
                          <div className="flex flex-wrap gap-1">
                            {msg.tools?.map((tool) => (
                              <Badge key={tool} variant="secondary" className="max-w-full truncate text-[10px] font-medium">
                                {t(`tools.${tool}`)}
                              </Badge>
                            ))}
                            {msg.sources?.map((source) => (
                              <Badge key={source.id} variant="outline" className="max-w-full gap-1 truncate text-[10px] font-medium">
                                <BookOpenIcon aria-hidden="true" className="size-3 shrink-0" />
                                <span className="sr-only">{t("sources")}: </span>
                                <span className="truncate">{source.title}</span>
                              </Badge>
                            ))}
                          </div>
                        ) : null}

                        {msg.draft && (
                          <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-foreground">{msg.draft.title}</span>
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
                              {msg.draft.startAt?.replace("T", " ")} → {msg.draft.endAt?.replace("T", " ")}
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
                                <ArrowRightIcon className="size-3.5" />
                              </Button>
                            )}
                          </div>
                        )}

                        {(msg.links?.length || msg.action) ? (
                          <div className="flex flex-wrap gap-1.5">
                            {[...(msg.links ?? []), ...(msg.action ? [msg.action] : [])].map((link) => (
                              <Button
                                key={link.href}
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 gap-1.5 bg-card text-xs"
                                onClick={() => openLink(link.href)}
                              >
                                {link.label}
                                <ArrowRightIcon className="size-3.5" />
                              </Button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </li>
                  )
                )}
                {pending && (
                  <li className="mr-2 flex gap-2" aria-label={t("thinking")}>
                    <SparklesIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand-primary motion-safe:animate-pulse" />
                    <div className="flex flex-1 flex-col gap-1.5">
                      <span className="text-xs text-muted-foreground">{t("thinking")}</span>
                      <Skeleton className="h-3 w-4/5" />
                      <Skeleton className="h-3 w-3/5" />
                    </div>
                  </li>
                )}
              </ol>
            )}
          </div>

          <div className={cn("shrink-0 border-t border-border bg-surface-subtle/50 px-5 py-3.5", view === "history" && "hidden")}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendPrompt(input);
              }}
            >
              <InputGroup className="bg-card">
                <InputGroupTextarea
                  value={input}
                  maxLength={MESSAGE_LIMIT}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(event) => {
                    // Enter sends, Shift+Enter adds a line.
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      void sendPrompt(input);
                    }
                  }}
                  placeholder={t("inputPlaceholder")}
                  aria-label={t("inputPlaceholder")}
                  className="max-h-[min(8rem,25dvh)] min-h-12 overflow-y-auto text-sm"
                />
                <InputGroupAddon
                  align="block-end"
                  className="justify-end border-t border-border bg-surface-subtle/50"
                >
                  <AiButton
                    type="submit"
                    size="icon-lg"
                    loading={pending}
                    disabled={!input.trim()}
                    aria-label={t("send")}
                    icon={PaperAirplaneIcon}
                  />
                </InputGroupAddon>
              </InputGroup>
            </form>
            <p className="mt-2 text-[11px] text-muted-foreground">
              {t("disclaimer")}
            </p>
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
