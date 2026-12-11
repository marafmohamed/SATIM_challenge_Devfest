"use client";

import * as React from "react";
import { ArrowRightIcon, ClockIcon } from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { AiButton } from "@/components/ui/ai-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import {
  checkEventTiming,
  type TimingCheckResult,
  type TimingWindowScore,
} from "@/lib/agent-client";
import { PAYMENT_TIME_ZONE, paymentDate, paymentTime } from "@/lib/payment-time";

export interface TimingWindowFields {
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
}

type CheckState =
  | { status: "idle" | "loading" | "unavailable" }
  | { status: "ready"; result: TimingCheckResult };

/**
 * "Is there a quieter window?" for the event being declared: hypothetical
 * what-if forecast runs on nearby days and times. It only suggests; the user
 * applies a window to the form and still submits it.
 */
export function EventTimingCheck({
  window,
  channels,
  category,
  expectedImpact,
  confidence,
  onApply,
}: {
  /** ISO start and end, or null while the schedule is invalid. */
  window: { start: string; end: string } | null;
  channels: string[];
  category: string;
  expectedImpact: string;
  confidence: string;
  onApply: (fields: TimingWindowFields) => void;
}) {
  const t = useTranslations("pages.events.form.timing");
  const common = useTranslations("common");
  const format = useFormatter();
  const { account, token } = useDemoSession();
  const [state, setState] = React.useState<CheckState>({ status: "idle" });
  const request = React.useRef<AbortController | null>(null);

  // A result describes one draft: changing the dates or channels clears it.
  const inputKey = `${window?.start}|${window?.end}|${channels.join(",")}|${category}|${expectedImpact}`;
  React.useEffect(() => {
    request.current?.abort();
    setState({ status: "idle" });
  }, [inputKey]);
  React.useEffect(() => () => request.current?.abort(), []);

  if (account.role === "BANK_USER") return null;
  const ready = Boolean(window) && channels.length > 0;

  async function runCheck() {
    if (!window) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState({ status: "loading" });
    try {
      const result = await checkEventTiming({
        draft: { startAt: window.start, endAt: window.end, channels, category, expectedImpact, confidence },
        email: account.email,
        token,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]),
      });
      if (!controller.signal.aborted) setState({ status: "ready", result });
    } catch {
      if (!controller.signal.aborted) setState({ status: "unavailable" });
    }
  }

  const range = (score: TimingWindowScore) => {
    const start = new Date(score.startAt);
    const end = new Date(score.endAt);
    const day = { weekday: "short", day: "numeric", month: "short", timeZone: PAYMENT_TIME_ZONE } as const;
    return paymentDate(start) === paymentDate(end)
      ? `${format.dateTime(start, day)}, ${paymentTime(start)}–${paymentTime(end)}`
      : `${format.dateTime(start, day)} ${paymentTime(start)} → ${format.dateTime(end, day)} ${paymentTime(end)}`;
  };
  const byChannel = (score: TimingWindowScore) =>
    format.list(
      Object.entries(score.peakHoursByChannel).map(([channel, hours]) =>
        `${common(`channels.${channel}`)} ${format.number(hours)}`),
      { type: "unit" },
    );

  function apply(score: TimingWindowScore) {
    onApply({
      startDate: paymentDate(score.startAt),
      startTime: paymentTime(score.startAt),
      endDate: paymentDate(score.endAt),
      endTime: paymentTime(score.endAt),
    });
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-surface-subtle/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{t("hint")}</p>
        <AiButton
          type="button"
          size="sm"
          icon={ClockIcon}
          loading={state.status === "loading"}
          disabled={!ready}
          onClick={() => void runCheck()}
        >
          {t("check")}
        </AiButton>
      </div>

      {state.status === "unavailable" && (
        <p role="status" className="text-xs text-muted-foreground">{t("unavailable")}</p>
      )}

      {state.status === "ready" && (
        <div role="status" className="flex flex-col gap-2 text-sm">
          <p>
            <span className="font-medium text-foreground">{t("yourWindow")}</span>{" "}
            {t("peakHours", { count: state.result.original.peakHours })}
            {state.result.original.peakHours > 0 && (
              <span className="text-muted-foreground"> ({byChannel(state.result.original)})</span>
            )}
            {state.result.original.overlapping.length > 0 && (
              <span className="text-muted-foreground">
                {" · "}{t("overlaps", { events: format.list(state.result.original.overlapping, { type: "conjunction" }) })}
              </span>
            )}
          </p>
          {state.result.original.peakHours > 0 && (state.result.original.reasons?.length ?? 0) > 0 && (
            <p className="text-xs text-muted-foreground">
              {t("busyBecause", {
                reasons: format.list(
                  (state.result.original.reasons ?? []).map((key) => t(`reasons.${key}`)),
                  { type: "unit" },
                ),
              })}
            </p>
          )}

          {state.result.suggestions.length === 0 ? (
            <p className="text-muted-foreground">{t("none")}</p>
          ) : (
            <ul aria-label={t("suggestions")} className="flex flex-col gap-1.5">
              {state.result.suggestions.map((score) => (
                <li
                  key={score.startAt}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card px-2.5 py-2"
                >
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="font-medium tabular-nums text-foreground">{range(score)}</span>
                    <span className="text-xs text-muted-foreground">
                      {score.overlapping.length > 0
                        ? t("overlaps", { events: format.list(score.overlapping, { type: "conjunction" }) })
                        : t("noOverlap")}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="secondary" className="tabular-nums">
                      {t("peakHours", { count: score.peakHours })}
                    </Badge>
                    <Button type="button" variant="outline" size="sm" className="h-7 gap-1 bg-card text-xs" onClick={() => apply(score)}>
                      {t("use")}
                      <ArrowRightIcon className="size-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <p className="text-[11px] text-muted-foreground">
            {state.result.engine === "fallback" ? t("footnoteFallback") : t("footnote")}
          </p>
        </div>
      )}
    </div>
  );
}
