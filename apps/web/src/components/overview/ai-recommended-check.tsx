"use client";

import * as React from "react";
import {
  ArrowRightIcon,
  ChevronDownIcon,
  LightBulbIcon,
  SparklesIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import {
  resolveEventTitle,
  type AlertItem,
  type EventItem,
} from "@/lib/data";
import { cn } from "@/lib/utils";
import { AiButton } from "@/components/ui/ai-button";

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
          <span className="ai-badge-sheen inline-flex shrink-0 items-center gap-1 rounded-full border border-accent-blue/25 px-2 py-0.5 text-[11px] font-semibold text-accent-blue">
            <SparklesIcon aria-hidden="true" className="size-3" />
            {t("aiBriefBadge")}
          </span>
        </div>

        {featuredAlert ? (
          <Link
            href={alertsHref}
            className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-brand-primary transition-colors hover:text-brand-dark"
          >
            {t("allAlertsCount", { count: activeAlertsCount })}
            <ArrowRightIcon aria-hidden="true" className="size-3.5" />
          </Link>
        ) : topPendingEvent ? (
          <Link
            href={pendingEventsHref}
            className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-status-warn transition-colors hover:text-amber-700"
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

        {(featuredAlert || (isOperator && topPendingEvent)) && (
          <div>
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
          </div>
        )}

        {/* Expandable grounded explanation (compact stacked rows for right rail) */}
        {expanded && (featuredAlert || (isOperator && topPendingEvent)) && (
          <div className="flex flex-col gap-2 border-t border-border/70 pt-2.5">
            {featuredAlert ? (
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

