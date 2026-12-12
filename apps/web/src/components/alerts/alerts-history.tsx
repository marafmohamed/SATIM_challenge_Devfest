"use client";

import * as React from "react";
import type { EChartsCoreOption } from "echarts/core";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { ChartCard } from "@/components/console/chart-card";
import { EChart } from "@/components/console/echart";
import { SeverityDot } from "@/components/console/status-badges";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { AiButton } from "@/components/ui/ai-button";
import { Collapsible } from "@/components/ui/collapsible";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { streamStructuredAi } from "@/lib/agent-client";
import { useAlertsQuery, useEventsQuery } from "@/lib/api/hooks";
import { IS_API_MODE } from "@/lib/api/config";
import { DEMO_STEPS, dataSource, getDemoStepMeta, resolveEventTitle, type AlertItem, type ChannelId, type DataQueryContext, type DemoStepId } from "@/lib/data";
import { PAYMENT_TIME_ZONE } from "@/lib/payment-time";
import { AnalysisCollapseButton, AnalysisDisclosureContent } from "./analysis-disclosure";

const PRIORITIES = ["high", "medium", "low"] as const;
const PRIORITY_COLOR = { high: "#E1251B", medium: "#D97706", low: "#94A3B8" };
const PERIODS = { "24h": 1, "7d": 7, "30d": 30 } as const;
type HistoryPeriod = keyof typeof PERIODS;
const DAY_MS = 86_400_000;

export function AlertsHistory({
  context,
  selectedChannels = [],
}: {
  context: DataQueryContext;
  selectedChannels?: ChannelId[];
}) {
  const t = useTranslations("pages.alerts.history");
  const alertsCopy = useTranslations("pages.alerts");
  const eventsCopy = useTranslations("eventsData");
  const format = useFormatter();
  const { account } = useDemoSession();
  const [period, setPeriod] = React.useState<HistoryPeriod>("7d");
  const through = context.demoStep;
  const current = getDemoStepMeta(through);
  const start = Date.parse(current.nowIso) - PERIODS[period] * DAY_MS;
  const phases = DEMO_STEPS.slice(0, current.order + 1);

  const liveAlerts = useAlertsQuery(context);
  const liveEvents = useEventsQuery(context);

  const records = new Map<string, { alert: AlertItem; firstSeen: DemoStepId }>();
  if (IS_API_MODE) {
    for (const alert of liveAlerts) {
      if (selectedChannels.length > 0 && !selectedChannels.includes(alert.channel)) {
        continue;
      }
      records.set(alert.id, { alert, firstSeen: through });
    }
  } else {
    for (const phase of phases) {
      for (const alert of dataSource.getAlerts({ ...context, demoStep: phase.id })) {
        if (selectedChannels.length > 0 && !selectedChannels.includes(alert.channel)) {
          continue;
        }
        records.set(alert.id, { alert, firstSeen: records.get(alert.id)?.firstSeen ?? phase.id });
      }
    }
  }
  const entries = [...records.values()].filter(({ firstSeen }) =>
    Date.parse(getDemoStepMeta(firstSeen).nowIso) >= start);
  const scopedEvents = liveEvents;
  const factors = new Map<string, { label: string; count: number }>();
  for (const { alert } of entries) {
    const event = scopedEvents.find((item) => item.id === alert.eventId);
    const id = event?.id ?? "unknown";
    const label = event ? resolveEventTitle(event, eventsCopy) : t("unknownFactor");
    factors.set(id, { label, count: (factors.get(id)?.count ?? 0) + 1 });
  }
  const factorRows = [...factors.values()].sort((a, b) => b.count - a.count);
  const priorityRows = PRIORITIES.map((level) => ({
    level,
    total: entries.filter(({ alert }) => alert.severity === level).length,
    label: alertsCopy("priorityLevel", { level }),
  }));
  const phaseRows = phases.filter((phase) => Date.parse(phase.nowIso) >= start).map((phase) => ({
    id: phase.id,
    label: format.dateTime(new Date(phase.nowIso), period === "24h"
      ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: PAYMENT_TIME_ZONE }
      : { day: "numeric", month: "short", timeZone: PAYMENT_TIME_ZONE }),
    counts: PRIORITIES.map((level) => entries.filter(({ alert, firstSeen }) =>
      alert.severity === level && firstSeen === phase.id).length),
  }));
  const chart: EChartsCoreOption = {
    animation: false,
    grid: { left: 24, right: 8, top: 12, bottom: 25 },
    xAxis: {
      type: "category", data: phaseRows.map((phase) => phase.label),
      axisTick: { show: false }, axisLabel: { color: "#475569", hideOverlap: true },
    },
    yAxis: { type: "value", min: 0, minInterval: 1, axisLabel: { color: "#475569" }, splitLine: { lineStyle: { color: "#E2E8F0" } } },
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, confine: true, renderMode: "richText" },
    series: priorityRows.map(({ level, label }, index) => ({
      type: "bar", name: label, stack: "alerts", barMaxWidth: 36,
      itemStyle: { color: PRIORITY_COLOR[level], borderRadius: [2, 2, 0, 0] },
      data: phaseRows.map(({ counts }) => counts[index]),
    })),
  };

  return (
    <aside aria-label={t("title")} className="min-w-0">
      <ChartCard
        title={t("title")}
        infoTooltip={t("source")}
        headerActions={
          <ToggleGroup
            type="single"
            spacing={0}
            aria-label={t("periodLabel")}
            value={period}
            onValueChange={(value) => {
              if (value) setPeriod(value as HistoryPeriod);
            }}
            className="h-8 rounded-lg bg-card/75 p-0.5 ring-1 ring-border/80"
          >
            {(Object.keys(PERIODS) as HistoryPeriod[]).map((option) => (
              <ToggleGroupItem
                key={option}
                value={option}
                title={t(`periods.${option}`)}
                aria-label={t(`periods.${option}`)}
                className="h-7 rounded-md px-2 text-xs font-medium text-muted-foreground tabular-nums hover:bg-transparent hover:text-foreground data-[state=on]:bg-surface-subtle data-[state=on]:font-semibold data-[state=on]:text-foreground data-[state=on]:shadow-2xs"
              >
                {t(`periodsShort.${option}`)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        }
      >
        {entries.length === 0 ? (
          <Empty className="px-1 py-8">
            <EmptyHeader><EmptyTitle>{t("empty")}</EmptyTitle></EmptyHeader>
          </Empty>
        ) : (
          <div className="flex min-w-0 flex-col gap-3">
            <figure className="min-w-0">
              <figcaption className="flex flex-wrap items-baseline gap-2">
                <span className="text-2xl font-semibold leading-none tabular-nums">{format.number(entries.length)}</span>
                <span className="text-sm font-medium">{t("received", { count: entries.length })}</span>
              </figcaption>
              <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {priorityRows.map(({ level, total }) => (
                  <li key={level} className="flex items-center gap-1.5">
                    <SeverityDot severity={level} />
                    <span>{t(`priority.${level}`)}</span>
                    <span className="font-semibold text-foreground tabular-nums">{format.number(total)}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-2" aria-hidden="true"><EChart option={chart} height={138} /></div>
              <div className="sr-only">
                <table>
                  <caption>{t("chartTitle")}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t("detected")}</th>
                      {priorityRows.map(({ level, label }) => <th key={level} scope="col">{label}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {phaseRows.map(({ id, label, counts }) => (
                      <tr key={id}>
                        <th scope="row">{label}</th>
                        {counts.map((count, index) => <td key={PRIORITIES[index]}>{format.number(count)}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </figure>
            <section className="min-w-0 border-t border-border pt-3">
              <h3 className="text-sm font-semibold">{t("factors")}</h3>
              <ul className="mt-1 divide-y divide-border">
                {factorRows.map(({ label, count }) => (
                  <li key={label} className="flex items-start justify-between gap-3 py-2 text-xs">
                    <span>{label}</span><span className="font-semibold tabular-nums">{format.number(count)}</span>
                  </li>
                ))}
              </ul>
            </section>
            <HistoryAnalysis
              key={`${account.id}:${through}:${period}:${JSON.stringify(entries.map(({ alert, firstSeen }) => [alert.id, alert.severity, alert.trigger, firstSeen]))}`}
              through={through}
              period={period}
              entries={entries}
              factors={factorRows.map(({ label }) => label)}
              liveFilters={{
                channels: selectedChannels.length > 0
                  ? selectedChannels
                  : context.channels?.length ? context.channels : context.channel && context.channel !== "all" ? [context.channel] : undefined,
                bankIds: context.bankIds?.length ? context.bankIds : context.bankId && context.bankId !== "all" ? [context.bankId] : undefined,
              }}
            />
          </div>
        )}
      </ChartCard>
    </aside>
  );
}

function HistoryAnalysis({ through, period, entries, factors, liveFilters }: {
  through: DemoStepId;
  period: HistoryPeriod;
  entries: Array<{ alert: AlertItem; firstSeen: DemoStepId }>;
  factors: string[];
  /** API mode: the same filters as the alert list, so the server analyzes what is on screen. */
  liveFilters: { channels?: string[]; bankIds?: string[] };
}) {
  const t = useTranslations("pages.alerts.history");
  const alertContent = useTranslations("alertsData");
  const format = useFormatter();
  const locale = useLocale();
  const { account, token } = useDemoSession();
  const { activeReplayStep } = useDemoReplay();
  const controller = React.useRef<AbortController | null>(null);
  const [analysisOpen, setAnalysisOpen] = React.useState(false);
  const [result, setResult] = React.useState<
    | { status: "idle" | "unavailable" }
    | { status: "streaming"; partial: Partial<{ assessment: string; drivers: string; nextCheck: string }> }
    | { status: "ready"; analysis: { assessment: string; drivers: string; nextCheck: string } }
  >({ status: "idle" });
  React.useEffect(() => () => controller.current?.abort(), []);

  async function analyze() {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]);
    setAnalysisOpen(true);
    setResult({ status: "streaming", partial: {} });
    try {
      const payload = await streamStructuredAi<{
        analysis?: Partial<{ assessment: string; drivers: string; nextCheck: string }>;
      }>({
        path: "/ai/analyze-alert-history/stream",
        body: IS_API_MODE
          ? { locale, period, demoStep: activeReplayStep ?? undefined, ...liveFilters }
          : {
              locale,
              through,
              period,
              alerts: entries.map(({ alert, firstSeen }) => ({
                alertId: alert.id,
                bankId: alert.bankId,
                severity: alert.severity,
                trigger: alert.trigger,
                firstSeen,
              })),
            },
        email: account.email,
        token,
        signal,
        onFieldDelta: (field, value) => {
          if (request.signal.aborted) return;
          if (!["assessment", "drivers", "nextCheck"].includes(field)) return;
          setResult((prev) =>
            prev.status === "streaming"
              ? { status: "streaming", partial: { ...prev.partial, [field]: value } }
              : prev,
          );
        },
      });
      const analysis = payload.analysis;
      if (!analysis || !["assessment", "drivers", "nextCheck"].every((field) =>
        typeof analysis[field as keyof typeof analysis] === "string" &&
        analysis[field as keyof typeof analysis]?.trim(),
      )) throw new Error();
      if (!request.signal.aborted) {
        setResult({
          status: "ready",
          analysis: analysis as { assessment: string; drivers: string; nextCheck: string },
        });
      }
    } catch {
      if (!request.signal.aborted) setResult({ status: "unavailable" });
    }
  }

  const isStreaming = result.status === "streaming";
  const hasStreamedAny = isStreaming && Object.keys(result.partial).length > 0;

  const firstCheck = PRIORITIES.flatMap((severity) =>
    entries.filter(({ alert }) => alert.severity === severity))[0]?.alert;
  const analysis =
    result.status === "ready"
      ? result.analysis
      : result.status === "streaming"
        ? result.partial
        : result.status === "unavailable"
          ? {
              assessment: t("fallbackAssessment", {
                count: entries.length,
                high: entries.filter(({ alert }) => alert.severity === "high").length,
              }),
              drivers: format.list(factors, { type: "conjunction" }),
              nextCheck: firstCheck ? alertContent(firstCheck.suggestedActionKey) : "",
            }
          : null;

  return (
    <Collapsible open={analysisOpen} onOpenChange={setAnalysisOpen} className="flex flex-col gap-2 border-t border-border pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <AiButton size="sm" onClick={analyze} loading={isStreaming}>
          {t(isStreaming ? "loading" : result.status === "unavailable" ? "retry" : "analyze")}
        </AiButton>
        {result.status !== "idle" && <AnalysisCollapseButton open={analysisOpen} />}
      </div>
      <AnalysisDisclosureContent busy={isStreaming}>
        {isStreaming && !hasStreamedAny && (
          <p className="border-t border-border/80 pt-3 text-xs text-muted-foreground">
            <span className="shimmer">{t("loading")}</span>
          </p>
        )}
        {result.status === "unavailable" && <p className="pb-2 text-xs text-muted-foreground">{t("unavailable")}</p>}
        {analysis && (!isStreaming || hasStreamedAny) && (
          <dl className="grid gap-2.5 border-t border-border/80 pt-3">
            {(["assessment", "drivers", "nextCheck"] as const).map((field) => {
              const text = analysis[field];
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
                  <dt className="text-xs font-semibold text-foreground">{t(field)}</dt>
                  <dd className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">{text}</dd>
                </div>
              );
            })}
          </dl>
        )}
      </AnalysisDisclosureContent>
    </Collapsible>
  );
}
