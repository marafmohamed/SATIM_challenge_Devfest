"use client";

import * as React from "react";
import { SparklesIcon } from "@heroicons/react/20/solid";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { AiButton } from "@/components/ui/ai-button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DAILY_BRIEF_SECTIONS,
  fetchDailyBrief,
  type DailyBriefFacts,
  type DailyBriefText,
} from "@/lib/ai-summaries";

type BriefState =
  | { key: string; status: "loading" }
  | { key: string; status: "error" }
  | { key: string; status: "ready"; facts: DailyBriefFacts; brief: DailyBriefText | null };

/**
 * One-click shift brief for the Overview (read-only): next 24 h, pending approvals,
 * yesterday's accuracy and the first check. Opens in a side sheet so the page itself
 * does not change.
 */
export function DailyBriefSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("pages.overview.brief");
  const overview = useTranslations("pages.overview");
  const common = useTranslations("common");
  const alertsCopy = useTranslations("alertsData");
  const format = useFormatter();
  const locale = useLocale();
  const { account, token } = useDemoSession();
  const { activeReplayStep } = useDemoReplay();
  const key = `${account.email}:${locale}:${activeReplayStep ?? ""}`;
  const [state, setState] = React.useState<BriefState | null>(null);
  const request = React.useRef<AbortController | null>(null);

  const load = React.useCallback(() => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState({ key, status: "loading" });
    fetchDailyBrief(
      { locale, demoStep: activeReplayStep ?? undefined },
      { email: account.email, token, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]) },
    )
      .then((result) => {
        if (!controller.signal.aborted) setState({ key, status: "ready", ...result });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ key, status: "error" });
      });
  }, [key, locale, activeReplayStep, account.email, token]);

  // Fetch on open; keep the last brief for the same account, locale and demo step.
  React.useEffect(() => {
    if (!open) return;
    if (state?.key === key && state.status !== "error") return;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, key]);
  React.useEffect(() => () => request.current?.abort(), []);

  const current = state?.key === key ? state : null;
  const time = (iso: string) =>
    format.dateTime(new Date(iso), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Algiers" });
  const bank = (id: string | null) => common(`banks.${id ?? "global"}`);
  const percent = (value: number) => format.number(value / 100, { style: "percent", maximumFractionDigits: 1 });

  // Key figures, written from the server's facts when the AI wording is unavailable.
  const fallback = (facts: DailyBriefFacts): DailyBriefText => ({
    next24h: facts.next24h.highest
      ? t("fallback.next24h", {
          peaks: facts.next24h.peakHours,
          alerts: facts.next24h.alerts,
          volume: format.number(facts.next24h.highest.volume, { notation: "compact", maximumFractionDigits: 1 }),
          time: time(facts.next24h.highest.at),
        })
      : t("fallback.next24hNone"),
    approvals: facts.approvals.items[0]
      ? t("fallback.approvals", {
          count: facts.approvals.count,
          title: facts.approvals.items[0].title,
          bank: bank(facts.approvals.items[0].bankId),
        })
      : t("fallback.approvalsNone"),
    accuracy: facts.accuracy
      ? t("fallback.accuracy", {
          error: percent(facts.accuracy.errorPct),
          baseline: percent(facts.accuracy.baselineErrorPct),
          hours: facts.accuracy.hours,
        })
      : t("fallback.accuracyNone"),
    firstCheck: facts.firstCheck
      ? t("fallback.firstCheck", {
          action: alertsCopy(facts.firstCheck.suggestedActionKey),
          channel: common(`channels.${facts.firstCheck.channel}`),
          bank: bank(facts.firstCheck.bankId),
          time: time(facts.firstCheck.peakAt),
        })
      : t("fallback.firstCheckNone"),
  });

  const text = current?.status === "ready" ? current.brief ?? fallback(current.facts) : null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        overlayClassName="bg-black/50 backdrop-blur-sm"
        className="data-[side=right]:sm:max-w-[420px]"
      >
        <SheetHeader className="border-b border-border px-4 py-4 pr-14 sm:px-6 sm:pr-14">
          <div className="flex items-center gap-2">
            <SheetTitle className="text-lg font-semibold tracking-tight">{t("title")}</SheetTitle>
            <span className="ai-badge-sheen inline-flex shrink-0 items-center gap-1 rounded-full border border-accent-blue/25 px-2 py-0.5 text-[11px] font-semibold text-accent-blue">
              <SparklesIcon aria-hidden="true" className="size-3" />
              {overview("aiBriefBadge")}
            </span>
          </div>
          <SheetDescription className="text-xs">
            {current?.status === "ready" ? t(current.brief ? "generated" : "fallbackNote") : t("subtitle")}
          </SheetDescription>
        </SheetHeader>

        <div aria-live="polite" aria-busy={current?.status === "loading"} className="flex flex-1 flex-col gap-5 overflow-y-auto px-4 py-5 sm:px-6">
          {current?.status === "error" ? (
            <div className="flex flex-col items-start gap-3">
              <p className="text-sm text-muted-foreground">{t("error")}</p>
              <AiButton size="sm" onClick={load}>{t("retry")}</AiButton>
            </div>
          ) : (
            <dl className="flex flex-col gap-5">
              {DAILY_BRIEF_SECTIONS.map((section) => (
                <div key={section} className="flex flex-col gap-1">
                  <dt className="text-xs font-semibold text-foreground">{t(`sections.${section}`)}</dt>
                  <dd className="text-sm leading-relaxed text-muted-foreground">
                    {text ? text[section] : (
                      <span className="flex flex-col gap-1.5 pt-0.5">
                        <Skeleton className="h-3.5 w-full" />
                        <Skeleton className="h-3.5 w-2/3" />
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          <p className="mt-auto text-[11px] leading-snug text-muted-foreground">{overview("aiHumanInLoopNote")}</p>
        </div>
      </SheetContent>
    </Sheet>
  );
}
