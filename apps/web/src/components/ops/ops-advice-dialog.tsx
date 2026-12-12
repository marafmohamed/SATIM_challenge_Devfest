"use client";

import * as React from "react";
import { ArrowRightIcon, CheckCircleIcon, ChevronDownIcon, SparklesIcon } from "@heroicons/react/20/solid";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { AiButton } from "@/components/ui/ai-button";
import { Button } from "@/components/ui/button";
import {
  COLLAPSIBLE_MOTION_CLASS,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  fetchOpsAdvice,
  type CapacityOutlook,
  type OpsAdviceText,
  type OpsSuggestion,
  type RiskLevel,
} from "@/lib/capacity";
import { cn } from "@/lib/utils";

type AdviceState =
  | { key: string; status: "loading" }
  | { key: string; status: "error" }
  | { key: string; status: "ready"; outlook: CapacityOutlook; advice: OpsAdviceText | null };

const RISK_DOT: Record<RiskLevel, string> = {
  low: "bg-status-ok",
  medium: "bg-status-warn",
  high: "bg-brand-primary",
};

export function RiskDot({ level, className }: { level: RiskLevel; className?: string }) {
  return <span aria-hidden="true" className={cn("inline-block size-2 shrink-0 rounded-full", RISK_DOT[level], className)} />;
}

/** Text helpers shared by the dialog and the Load risk tab card. */
export function useOpsCopy() {
  const t = useTranslations("opsAdvice");
  const common = useTranslations("common");
  const format = useFormatter();
  const bankLabel = React.useCallback(
    (id: string, fallback: string) => (common.has(`banks.${id}`) ? common(`banks.${id}`) : fallback),
    [common],
  );
  const time = React.useCallback(
    (iso: string) => format.dateTime(new Date(iso), {
      weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Algiers",
    }),
    [format],
  );
  const pct = React.useCallback(
    (value: number) => format.number(value, { style: "percent", maximumFractionDigits: 0 }),
    [format],
  );
  const action = React.useCallback((s: OpsSuggestion) => {
    if (s.kind === "move_maintenance") return t("kinds.move_maintenance", { title: String(s.params.title), to: time(String(s.params.to)) });
    if (s.kind === "defer_bill_payments") return t("kinds.defer_bill_payments", { pct: Number(s.params.deferPct) });
    return t("kinds.scale_out", { pct: Number(s.params.capacityPct) });
  }, [t, time]);
  return { time, pct, action, bankLabel };
}

/**
 * Ops suggestions (read-only, human-in-the-loop): the simulated options that lower the
 * expected load risk, with before/after numbers from the simulator and the AI's explanation.
 * Opened from the Load risk tab and the Overview's recommended check.
 */
export function OpsAdviceDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("opsAdvice");
  const tLoad = useTranslations("pages.forecasts.load");
  const overview = useTranslations("pages.overview");
  const locale = useLocale();
  const format = useFormatter();
  const { account, token } = useDemoSession();
  const { activeReplayStep, apiRevision } = useDemoReplay();
  const { time, pct, action, bankLabel } = useOpsCopy();
  const key = `${account.email}:${locale}:${activeReplayStep ?? ""}:${apiRevision}`;
  const [state, setState] = React.useState<AdviceState | null>(null);
  const request = React.useRef<AbortController | null>(null);

  const load = React.useCallback(() => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState({ key, status: "loading" });
    fetchOpsAdvice(
      { locale, demoStep: activeReplayStep ?? undefined },
      { email: account.email, token, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]) },
    )
      .then((result) => { if (!controller.signal.aborted) setState({ key, status: "ready", ...result }); })
      .catch(() => { if (!controller.signal.aborted) setState({ key, status: "error" }); });
  }, [key, locale, activeReplayStep, account.email, token]);

  React.useEffect(() => {
    if (!open) return;
    if (state?.key === key && state.status !== "error") return;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, key]);
  React.useEffect(() => () => request.current?.abort(), []);

  const current = state?.key === key ? state : null;
  const ready = current?.status === "ready" ? current : null;
  const outlook = ready?.outlook;
  const top = outlook?.suggestions.find((s) => s.effective) ?? outlook?.suggestions[0] ?? null;
  const others = outlook?.suggestions.filter((s) => s !== top && s.bankId === top?.bankId) ?? [];
  const busiest = outlook?.banks.reduce<CapacityOutlook["banks"][number] | null>(
    (best, bank) => (!best || bank.maxLoad > best.maxLoad ? bank : best), null) ?? null;
  const referenceBank = outlook?.banks.find((bank) => bank.bankId === top?.bankId) ?? busiest;
  const advice = ready?.advice ?? null;

  const headline = advice?.headline ?? (top ? `${bankLabel(top.bankId, top.bankName)} · ${action(top)}` : null);
  const why = top
    ? advice?.reasoning ?? t(`fallbackWhy.${top.kind}`, { load: pct(top.before.maxLoad), after: pct(top.after.maxLoad) })
    : null;
  const check = top ? advice?.firstCheck ?? t(`fallbackCheck.${top.kind}`, { bank: bankLabel(top.bankId, top.bankName) }) : null;

  const metricRows = (s: OpsSuggestion) => [
    { label: t("metrics.load"), before: pct(s.before.maxLoad), after: pct(s.after.maxLoad), beforeLevel: s.before.riskLevel, afterLevel: s.after.riskLevel },
    { label: t("metrics.risk"), before: tLoad(`risk.${s.before.riskLevel}`), after: tLoad(`risk.${s.after.riskLevel}`), beforeLevel: s.before.riskLevel, afterLevel: s.after.riskLevel },
    { label: t("metrics.hours"), before: String(s.before.highHours + s.before.mediumHours), after: String(s.after.highHours + s.after.mediumHours), beforeLevel: s.before.riskLevel, afterLevel: s.after.riskLevel },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader className="gap-1.5 pr-8">
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle className="text-lg leading-snug font-semibold tracking-tight">{t("title")}</DialogTitle>
            <span className="ai-badge-sheen inline-flex shrink-0 items-center gap-1 rounded-full border border-accent-blue/25 px-2 py-0.5 text-[11px] font-semibold text-accent-blue">
              <SparklesIcon aria-hidden="true" className="size-3" />
              {overview("aiBriefBadge")}
            </span>
          </div>
          <DialogDescription className="text-xs">
            {ready ? t(advice ? "generated" : "fallbackNote") : t("subtitle")}
          </DialogDescription>
        </DialogHeader>

        <div aria-live="polite" aria-busy={current?.status === "loading"} className="flex max-h-[68dvh] flex-col gap-5 overflow-y-auto pr-0.5">
          {current?.status === "error" ? (
            <div className="flex flex-col items-start gap-3">
              <p className="text-sm text-muted-foreground">{t("error")}</p>
              <AiButton size="sm" onClick={load}>{t("retry")}</AiButton>
            </div>
          ) : !ready ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-5 w-4/5" />
              <Skeleton className="h-24 w-full rounded-xl" />
              <Skeleton className="h-3.5 w-full" />
              <Skeleton className="h-3.5 w-2/3" />
            </div>
          ) : !top ? (
            <div className="flex items-start gap-3 rounded-xl border border-border bg-surface-subtle/60 p-4">
              <CheckCircleIcon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-status-ok" />
              <div className="flex flex-col gap-1 text-sm">
                <p className="font-medium text-foreground">{t("allClear", { theta: pct(outlook!.theta) })}</p>
                {busiest?.peakHour && (
                  <p className="text-muted-foreground">
                    {t("allClearPeak", { bank: bankLabel(busiest.bankId, busiest.bankName), load: pct(busiest.maxLoad), time: time(busiest.peakHour) })}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <>
              <p className="text-base leading-snug font-semibold text-foreground">{headline}</p>

              <ul className="grid list-disc gap-2 pl-4 text-sm leading-relaxed text-muted-foreground">
                <li>
                  <span className="block text-xs font-semibold text-foreground">{t("why")}</span>
                  {why}
                </li>
                <li>
                  <span className="block text-xs font-semibold text-foreground">{t("firstCheck")}</span>
                  {check}
                </li>
              </ul>

              {/* Recommended option: before → after from the simulator */}
              <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-status-ok/12 px-2 py-0.5 text-[11px] font-semibold text-status-ok">{t("recommended")}</span>
                  <span className="text-sm font-medium text-foreground">{action(top)}</span>
                </div>
                <dl className="grid grid-cols-3 gap-3">
                  {metricRows(top).map((row) => (
                    <div key={row.label} className="flex flex-col gap-1">
                      <dt className="text-[11px] text-muted-foreground">{row.label}</dt>
                      <dd className="flex items-center gap-1.5 text-sm font-semibold tabular-nums">
                        <span className="text-muted-foreground line-through decoration-muted-foreground/50">{row.before}</span>
                        <ArrowRightIcon aria-hidden="true" className="size-3 text-muted-foreground" />
                        <span className="inline-flex items-center gap-1 text-foreground">
                          <RiskDot level={row.afterLevel} />
                          {row.after}
                        </span>
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>

              {others.length > 0 && (
                <section className="flex flex-col gap-2">
                  <h3 className="text-xs font-semibold text-foreground">{t("alsoSimulated")}</h3>
                  <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
                    {others.map((s) => (
                      <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
                        <span className="min-w-0 text-foreground">{action(s)}</span>
                        <span className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
                          {pct(s.before.maxLoad)}
                          <ArrowRightIcon aria-hidden="true" className="size-3" />
                          <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                            <RiskDot level={s.after.riskLevel} />
                            {pct(s.after.maxLoad)}
                          </span>
                          {!s.effective && (
                            <span className="rounded-full border border-border px-1.5 py-0.5 text-[10.5px] font-medium">{t("notEnough")}</span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}

          {outlook && (
            <Collapsible className="border-t border-border pt-2">
              <h3>
                <CollapsibleTrigger asChild>
                  <Button type="button" variant="ghost" size="sm" className="w-full justify-between px-2 text-xs font-semibold">
                    {t("basedOn")}
                    <ChevronDownIcon aria-hidden="true" className="size-4 text-muted-foreground motion-safe:transition-transform group-aria-expanded/button:rotate-180" />
                  </Button>
                </CollapsibleTrigger>
              </h3>
              <CollapsibleContent className={COLLAPSIBLE_MOTION_CLASS}>
                <ul className="grid list-disc gap-1 py-2 pr-2 pl-6 text-xs leading-relaxed text-muted-foreground">
                  <li>{t("inputs.forecast")}</li>
                  {referenceBank && (
                    <>
                      <li>{t("inputs.capacity", {
                        bank: bankLabel(referenceBank.bankId, referenceBank.bankName),
                        capacity: format.number(referenceBank.capacity),
                      })}</li>
                      <li>{t("inputs.maintenance", { count: referenceBank.maintenance.length })}</li>
                    </>
                  )}
                  <li>{t("inputs.threshold", { threshold: pct(outlook.theta) })}</li>
                </ul>
              </CollapsibleContent>
            </Collapsible>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
