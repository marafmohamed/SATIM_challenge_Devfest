"use client";

import * as React from "react";
import {
  ArrowRightIcon,
  ChevronDownIcon,
  LightBulbIcon,
  SparklesIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import {
  resolveEventTitle,
  type AlertItem,
  type EventItem,
} from "@/lib/data";
import { cn } from "@/lib/utils";
import { AiButton } from "@/components/ui/ai-button";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { fetchAlertDetection } from "@/lib/ai-summaries";
import { IS_API_MODE } from "@/lib/api/config";
import { DailyBriefSheet } from "@/components/overview/daily-brief-sheet";
import { OpsAdviceDialog } from "@/components/ops/ops-advice-dialog";

type AiDetection = { alertId: string; status: "loading" | "failed" } | { alertId: string; status: "ready"; text: string };

interface AiRecommendedCheckProps {
  featuredAlert?: AlertItem;
  relatedEvent?: EventItem;
  activeAlertsCount: number;
  topPendingEvent?: EventItem;
  pendingCount: number;
  isOperator: boolean;
  alertsHref: string;
  pendingEventsHref: string;
  /** When true, renders as a flush top section inside a shared parent card */
  connected?: boolean;
}

/**
 * Explainable AI-assisted operational brief (human-in-the-loop, read-only).
 * Formats the top verification check clearly and reveals grounded forecast evidence on demand.
 */
export function AiRecommendedCheck({
  featuredAlert,
  relatedEvent,
  activeAlertsCount,
  topPendingEvent,
  pendingCount,
  isOperator,
  alertsHref,
  pendingEventsHref,
  connected = false,
}: AiRecommendedCheckProps) {
  const t = useTranslations("pages.overview");
  const tBank = useTranslations("pages.bankSpace");
  const common = useTranslations("common");
  const alertsCopy = useTranslations("alertsData");
  const eventsCopy = useTranslations("eventsData");
  const format = useFormatter();
  const [expanded, setExpanded] = React.useState(false);
  const [briefOpen, setBriefOpen] = React.useState(false);
  const [opsOpen, setOpsOpen] = React.useState(false);
  const opsCopy = useTranslations("opsAdvice");
  const locale = useLocale();
  const { account, token } = useDemoSession();
  const { activeReplayStep } = useDemoReplay();
  const [aiDetection, setAiDetection] = React.useState<AiDetection | null>(null);

  // On "Why?", add the AI explanation of the featured alert (same source as the alert's
  // "Explain with AI"). The evidence rows stay as they are; a failure adds nothing.
  const alertKey = featuredAlert ? `${featuredAlert.id}:${locale}:${activeReplayStep ?? ""}` : null;
  React.useEffect(() => {
    if (!expanded || !featuredAlert || !alertKey) return;
    if (aiDetection?.alertId === alertKey && aiDetection.status === "ready") return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]);
    setAiDetection({ alertId: alertKey, status: "loading" });
    fetchAlertDetection(
      featuredAlert,
      { locale, demoStep: activeReplayStep ?? undefined },
      { email: account.email, token, signal },
    )
      .then((text) => {
        if (!controller.signal.aborted) setAiDetection({ alertId: alertKey, status: "ready", text });
      })
      .catch(() => {
        if (!controller.signal.aborted) setAiDetection({ alertId: alertKey, status: "failed" });
      });
    return () => controller.abort();
    // aiDetection is read only to skip a repeat fetch for the same alert.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, alertKey]);
  const detection = aiDetection?.alertId === alertKey ? aiDetection : null;

  const compact = (value: number) =>
    format.number(value, { notation: "compact", maximumFractionDigits: 2 });

  const overPct = featuredAlert
    ? Math.round(
        ((featuredAlert.forecastVolume - featuredAlert.thresholdValue) /
          Math.max(1, featuredAlert.thresholdValue)) *
          100
      )
    : 0;

  return (
    <section
      className={cn(
        "flex flex-col bg-surface-subtle/85",
        !connected && "overflow-hidden rounded-xl border border-border"
      )}
    >
      {/* Subtle gray top header band */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate text-sm font-semibold text-foreground">
            {t("recommendedCheck")}
          </h2>
          {/* Ops suggestions (load risk + simulated options): live data only */}
          {IS_API_MODE && (
            <AiButton size="xs" aria-haspopup="dialog" icon={SparklesIcon} onClick={() => setOpsOpen(true)}>
              {opsCopy("button")}
            </AiButton>
          )}
        </div>

        {featuredAlert ? (
          <Link
            href={alertsHref}
            className="ml-auto inline-flex shrink-0 items-center gap-1 text-xs font-medium text-brand-primary transition-colors hover:text-brand-dark"
          >
            {t("allAlertsCount", { count: activeAlertsCount })}
            <ArrowRightIcon aria-hidden="true" className="size-3.5" />
          </Link>
        ) : topPendingEvent ? (
          <Link
            href={pendingEventsHref}
            className="ml-auto inline-flex shrink-0 items-center gap-1 text-xs font-medium text-status-warn transition-colors hover:text-amber-700"
          >
            {isOperator ? common("actions.reviewApprovals") : tBank("viewDeclarations")}
            <ArrowRightIcon aria-hidden="true" className="size-3.5" />
          </Link>
        ) : null}
      </div>

      {/* Curved-top pure-white body */}
      <div className="flex flex-col gap-2.5 rounded-t-xl border-t border-border bg-card p-4">
        <p className="text-sm leading-relaxed text-foreground">
          {featuredAlert
            ? alertsCopy(featuredAlert.suggestedActionKey)
            : topPendingEvent
              ? isOperator
                ? t("pendingHeroBody", {
                    bank: common(`banks.${topPendingEvent.bankId ?? "global"}`),
                    event: resolveEventTitle(topPendingEvent, eventsCopy),
                    pct: topPendingEvent.estimatedLiftPct,
                  })
                : tBank("pendingReviewCheck", { event: resolveEventTitle(topPendingEvent, eventsCopy) })
              : t("allClearDesc")}
        </p>

        {((featuredAlert || (isOperator && topPendingEvent)) || IS_API_MODE) && (
          <div className="flex flex-wrap items-center gap-2">
            {(featuredAlert || (isOperator && topPendingEvent)) && (
              <AiButton
                icon={LightBulbIcon}
                aria-expanded={expanded}
                onClick={() => setExpanded((prev) => !prev)}
              >
                {t("aiExplainToggle")}
                <ChevronDownIcon
                  aria-hidden="true"
                  className={cn(
                    "size-3.5 transition-transform duration-150",
                    expanded && "rotate-180"
                  )}
                />
              </AiButton>
            )}
            {/* Daily brief: live data only (API mode), opens in a side sheet */}
            {IS_API_MODE && (
              <AiButton aria-haspopup="dialog" onClick={() => setBriefOpen(true)}>
                {t("brief.button")}
              </AiButton>
            )}
          </div>
        )}
        {IS_API_MODE && <DailyBriefSheet open={briefOpen} onOpenChange={setBriefOpen} />}
        {IS_API_MODE && <OpsAdviceDialog open={opsOpen} onOpenChange={setOpsOpen} />}

        {/* Expandable grounded explanation (compact stacked rows for right rail) */}
        {expanded && (featuredAlert || (isOperator && topPendingEvent)) && (
          <div className="flex flex-col gap-2 border-t border-border/70 pt-2.5">
            {featuredAlert ? (
              <>
              <dl className="flex flex-col gap-1.5 text-xs">
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="text-muted-foreground">
                    {t("aiEvidenceTrigger")}
                  </dt>
                  <dd className="font-semibold text-foreground tabular-nums">
                    {common(`channels.${featuredAlert.channel}`)} ·{" "}
                    {compact(featuredAlert.forecastVolume)} /{" "}
                    {compact(featuredAlert.thresholdValue)}{" "}
                    {overPct > 0 && (
                      <span className="text-brand-primary">
                        ({format.number(overPct / 100, { style: "percent", signDisplay: "always" })})
                      </span>
                    )}
                  </dd>
                </div>
                {relatedEvent && (
                  <div className="flex items-baseline justify-between gap-2">
                    <dt className="text-muted-foreground">{t("aiEvidenceDriver")}</dt>
                    <dd className="min-w-0 text-right font-semibold text-foreground">
                      {resolveEventTitle(relatedEvent, eventsCopy)}
                    </dd>
                  </div>
                )}
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="text-muted-foreground">
                    {t("aiEvidenceRange")}
                  </dt>
                  <dd className="font-semibold text-foreground tabular-nums">
                    {compact(featuredAlert.lowerBound)} –{" "}
                    {compact(featuredAlert.upperBound)}
                  </dd>
                </div>
                {typeof featuredAlert.peakScore === "number" && (
                  <div className="flex items-baseline justify-between gap-2">
                    <dt className="text-muted-foreground">
                      {t("aiEvidenceModelScore")}
                    </dt>
                    <dd className="font-semibold text-foreground tabular-nums">
                      {t("aiEvidenceModelScoreValue", {
                        score: format.number(featuredAlert.peakScore, {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        }),
                        cutoff: format.number(0.3, { minimumFractionDigits: 2 }),
                      })}
                    </dd>
                  </div>
                )}
              </dl>
              {detection && detection.status !== "failed" && (
                <div aria-live="polite" aria-busy={detection.status === "loading"} className="flex flex-col gap-0.5 text-xs">
                  <span className="inline-flex items-center gap-1 font-semibold text-accent-blue">
                    <SparklesIcon aria-hidden="true" className="size-3" />
                    {t("aiExplainAi")}
                  </span>
                  <p className={cn("leading-relaxed", detection.status === "ready" ? "text-foreground" : "text-muted-foreground")}>
                    {detection.status === "ready" ? detection.text : t("aiExplainLoading")}
                  </p>
                </div>
              )}
              </>
            ) : (
              topPendingEvent && (
                <dl className="flex flex-col gap-1.5 text-xs">
                  <div className="flex items-baseline justify-between gap-2">
                    <dt className="text-muted-foreground">
                      {t("aiEvidencePending")}
                    </dt>
                    <dd className="font-semibold text-foreground tabular-nums">
                      {pendingCount} ·{" "}
                      {common(`banks.${topPendingEvent.bankId ?? "global"}`)}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <dt className="text-muted-foreground">
                      {t("aiEvidenceDriver")}
                    </dt>
                    <dd className="truncate font-semibold text-foreground">
                      {resolveEventTitle(topPendingEvent, eventsCopy)}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <dt className="text-muted-foreground">
                      {t("aiEvidenceLift")}
                    </dt>
                    <dd className="font-semibold text-status-warn tabular-nums">
                      +{topPendingEvent.estimatedLiftPct}% (+
                      {topPendingEvent.liftRangeLowPct}% – +
                      {topPendingEvent.liftRangeHighPct}%)
                    </dd>
                  </div>
                </dl>
              )
            )}

            <p className="text-[11px] leading-snug text-muted-foreground">
              {t("aiHumanInLoopNote")}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

