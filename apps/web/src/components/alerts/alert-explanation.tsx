"use client";

import * as React from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { AiButton } from "@/components/ui/ai-button";
import { Collapsible } from "@/components/ui/collapsible";
import { streamStructuredAi } from "@/lib/agent-client";
import { IS_API_MODE } from "@/lib/api/config";
import type { AlertItem } from "@/lib/data";
import { AnalysisCollapseButton, AnalysisDisclosureContent } from "./analysis-disclosure";

const sections = ["detection", "trigger", "uncertainty", "firstCheck"] as const;
type SectionKey = (typeof sections)[number];
type Explanation = Record<SectionKey, string>;
type ExplanationState =
  | { status: "idle" | "fallback" }
  | { status: "streaming"; partial: Partial<Explanation> }
  | { status: "generated"; explanation: Explanation };

export function AlertExplanation({
  alert,
  children,
  className,
}: {
  alert: AlertItem;
  children?: React.ReactNode;
  className?: string;
}) {
  const t = useTranslations("pages.alerts.explanation");
  const alertCopy = useTranslations("pages.alerts");
  const common = useTranslations("common");
  const content = useTranslations("alertsData");
  const format = useFormatter();
  const locale = useLocale();
  const { account, token } = useDemoSession();
  const { activeReplayStep } = useDemoReplay();
  const request = React.useRef<AbortController | null>(null);
  const [explanationOpen, setExplanationOpen] = React.useState(false);
  const [state, setState] = React.useState<ExplanationState>({ status: "idle" });

  React.useEffect(() => () => request.current?.abort(), []);

  async function explain() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]);
    setExplanationOpen(true);
    setState({ status: "streaming", partial: {} });
    try {
      const result = await streamStructuredAi<{
        alertId?: string;
        explanation?: Partial<Explanation>;
      }>({
        path: "/ai/summarize-alert/stream",
        body: IS_API_MODE
          ? { alertId: alert.id, locale, demoStep: activeReplayStep ?? undefined }
          : {
              alertId: alert.id,
              bankId: alert.bankId,
              horizon: alert.horizon,
              locale,
              trigger: alert.trigger,
              forecastVolume: alert.forecastVolume,
              thresholdValue: alert.thresholdValue,
              absoluteThresholdValue: alert.absoluteThresholdValue,
              surgePct: alert.surgePct,
              surgeThresholdPct: alert.surgeThresholdPct,
              lowerBound: alert.lowerBound,
              upperBound: alert.upperBound,
            },
        email: account.email,
        token,
        signal,
        onFieldDelta: (field, value) => {
          if (controller.signal.aborted) return;
          if (!sections.includes(field as SectionKey)) return;
          setState((prev) =>
            prev.status === "streaming"
              ? { status: "streaming", partial: { ...prev.partial, [field]: value } }
              : prev,
          );
        },
      });
      const explanation = result.explanation;
      if (
        result.alertId !== alert.id ||
        !explanation ||
        !sections.every((field) => typeof explanation[field] === "string" && explanation[field].trim())
      ) {
        throw new Error("Invalid alert explanation");
      }
      if (!controller.signal.aborted) {
        setState({ status: "generated", explanation: explanation as Explanation });
      }
    } catch {
      if (!controller.signal.aborted) setState({ status: "fallback" });
    }
  }

  const isStreaming = state.status === "streaming";
  const hasStreamedAny = isStreaming && Object.keys(state.partial).length > 0;

  const explanation: Partial<Explanation> | undefined =
    state.status === "generated"
      ? state.explanation
      : state.status === "streaming"
        ? state.partial
        : state.status === "fallback"
          ? {
              detection: t("fallbackDetection", {
                channel: common(`channels.${alert.channel}`),
                horizon: common(`horizon.${alert.horizon}`),
              }),
              trigger: alertCopy(`triggerSummary.${alert.trigger}`, {
                forecast: format.number(alert.forecastVolume),
                threshold: format.number(alert.absoluteThresholdValue),
                surge: format.number(alert.surgePct / 100, { style: "percent", maximumFractionDigits: 1 }),
                surgeThreshold: format.number(alert.surgeThresholdPct / 100, { style: "percent", maximumFractionDigits: 1 }),
              }),
              uncertainty: t("fallbackUncertainty", {
                low: format.number(alert.lowerBound),
                high: format.number(alert.upperBound),
                relation:
                  alert.lowerBound > alert.thresholdValue
                    ? "above"
                    : alert.upperBound < alert.thresholdValue
                      ? "below"
                      : "overlap",
              }),
              firstCheck: content(alert.suggestedActionKey),
            }
          : undefined;

  return (
    <Collapsible
      open={explanationOpen}
      onOpenChange={setExplanationOpen}
      className={
        className ??
        "flex flex-col gap-3 rounded-lg border border-border/80 bg-surface-subtle/50 px-4 py-3.5"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-foreground">
          {alertCopy("contextTitle")}
        </h3>
        <div className="flex items-center gap-2">
          <AiButton size="sm" onClick={explain} loading={isStreaming}>
            {t(
              isStreaming
                ? "loading"
                : state.status === "fallback"
                  ? "retry"
                  : "generate"
            )}
          </AiButton>
          {state.status !== "idle" && <AnalysisCollapseButton open={explanationOpen} />}
        </div>
      </div>
      {children}
      <AnalysisDisclosureContent
        busy={isStreaming}
        className="border-t border-border/80 pt-3"
      >
        {isStreaming && !hasStreamedAny && (
          <p className="text-xs text-muted-foreground">
            <span className="shimmer">{t("loading")}</span>
          </p>
        )}
        {explanation && (!isStreaming || hasStreamedAny) && (
          <>
            <p className="mb-2.5 text-[11px] text-muted-foreground">
              {isStreaming ? (
                <span className="shimmer">{t("loading")}</span>
              ) : (
                t(state.status === "generated" ? "generated" : "fallback")
              )}
            </p>
            <dl className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
              {sections.map((field) => {
                const text = explanation[field];
                if (!text && isStreaming) {
                  return (
                    <div key={field}>
                      <dt className="text-xs font-semibold text-foreground">{t(field)}</dt>
                      <dd className="mt-1 text-xs text-muted-foreground">
                        <span className="shimmer">…</span>
                      </dd>
                    </div>
                  );
                }
                if (!text) return null;
                return (
                  <div key={field}>
                    <dt className="text-xs font-semibold text-foreground">
                      {t(field)}
                    </dt>
                    <dd className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">
                      {text}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </>
        )}
      </AnalysisDisclosureContent>
    </Collapsible>
  );
}
