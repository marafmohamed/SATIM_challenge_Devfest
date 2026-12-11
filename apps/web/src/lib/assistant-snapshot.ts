import type { AgentLink } from "@/lib/agent-client";
import { BANK_OVERVIEW, getBankRoute } from "@/lib/bank-routes";
import {
  dataSource,
  getDemoStepMeta,
  isActiveAlert,
  resolveEventTitle,
  type ChannelId,
  type DataQueryContext,
  type ForecastHorizon,
} from "@/lib/data";

/**
 * Compact, already-scoped snapshot of the demo data the user sees, sent to the
 * `assistant.chat` agent skill with each message (API_CONTRACT §5b). The server
 * re-checks the bank scope of every item. Until forecasts and alerts have API
 * modules, this is how the assistant reads them.
 */

export type AssistantPageId = AgentLink["page"];

export interface AssistantPage {
  id: AssistantPageId;
  params?: Record<string, string>;
}

interface Translators {
  events: (key: string) => string;
  alerts: (key: string, values?: Record<string, string | number>) => string;
  factors: (key: string) => string;
  step: string;
  compact: (value: number) => string;
}

const HORIZONS: ForecastHorizon[] = ["1h", "24h", "7d"];
const PAGE_PARAMS = ["channel", "channels", "horizon", "tab", "status", "event", "focus"] as const;

/** The current route (operator or bank space) as an assistant page id with its filters. */
export function pageFromLocation(pathname: string, search: URLSearchParams): AssistantPage {
  const path = pathname.replace(/^\/(en|fr)(?=\/|$)/, "").replace(/\/$/, "") || "/";
  const base = path.startsWith(BANK_OVERVIEW) ? path.slice(BANK_OVERVIEW.length) || "/" : path;
  const id: AssistantPageId =
    base === "/forecasts/breakdown" ? "forecasts_breakdown"
      : base.startsWith("/forecasts") ? "forecasts"
        : base.startsWith("/events") ? "events"
          : base.startsWith("/alerts") ? "alerts"
            : base.startsWith("/audit") ? "audit"
              : "overview";
  const params: Record<string, string> = {};
  for (const key of PAGE_PARAMS) {
    const value = search.get(key);
    if (value) params[key === "channels" ? "channel" : key] = value.slice(0, 40);
  }
  return Object.keys(params).length ? { id, params } : { id };
}

const PAGE_PATHS: Record<AssistantPageId, string> = {
  overview: "/",
  forecasts: "/forecasts",
  forecasts_breakdown: "/forecasts/breakdown",
  events: "/events",
  alerts: "/alerts",
  audit: "/audit",
};

/** Builds the URL of an agent link, in the bank space for bank roles. Returns null if the role cannot open it. */
export function linkToHref(link: AgentLink, bankAccount: boolean): string | null {
  const path = PAGE_PATHS[link.page];
  if (!path) return null;
  const target = bankAccount ? getBankRoute(path) : path;
  if (!target) return null;

  const params = link.params ?? {};
  const query = new URLSearchParams();
  if (link.page === "forecasts" || link.page === "forecasts_breakdown") {
    if (params.channel && params.channel !== "all") query.set("channel", params.channel);
    if (params.horizon) query.set("horizon", params.horizon);
    if (params.focus) query.set("focus", params.focus);
    if (link.page === "forecasts" && params.tab) {
      const tab = params.tab === "quality" ? "history" : params.tab;
      if (tab === "history" || tab === "impact") query.set("tab", tab);
    }
  }
  if (link.page === "events") {
    if (params.tab === "approvals" || params.status === "pending" || params.status === "pending_approval") query.set("status", "pending");
    if (params.event) query.set("event", params.event);
  }
  const suffix = query.toString();
  return suffix ? `${target}?${suffix}` : target;
}

/** Snapshot of forecasts, alerts, event impact, calendar and model quality for the agent. */
export function buildAssistantSnapshot(ctx: DataQueryContext, translate: Translators) {
  const nowIso = getDemoStepMeta(ctx.demoStep).nowIso;
  const viewerBank = ctx.viewerBankId ?? null;

  const forecasts = HORIZONS.map((horizon) => {
    const response = dataSource.getOverviewForecast(ctx, horizon);
    const { summary } = response;
    const peakPoint = response.series.find((point) => point.timestamp === summary.peakTimestamp);
    return {
      horizon,
      channel: "all" as const,
      bankId: viewerBank,
      totalForecast: whole(summary.totalForecast),
      deltaPct: round(summary.deltaPct),
      peakAt: summary.peakTimestamp,
      peakVolume: whole(summary.peakVolume),
      ...(peakPoint ? { lowerBound: whole(peakPoint.lowerBound), upperBound: whole(peakPoint.upperBound), threshold: whole(peakPoint.threshold) } : {}),
      peakCount: summary.peakCount,
      ...(summary.nextPeakAt ? { nextPeakAt: summary.nextPeakAt } : {}),
      ...(summary.nextPeakChannel ? { nextPeakChannel: summary.nextPeakChannel } : {}),
      avgUncertaintyPct: round(summary.avgUncertaintyPct),
      channels: response.channelMix.slice(0, 5).map((mix) => ({
        channel: mix.channel,
        volume: whole(mix.volume),
        sharePct: round(mix.sharePct),
        deltaPct: round(mix.deltaPct),
        hasPeak: mix.hasPeak,
      })),
    };
  });

  const allEvents = dataSource.getEvents(ctx);
  const eventTitles = new Map(allEvents.map((event) => [event.id, resolveEventTitle(event, translate.events)]));

  const alerts = dataSource
    .getAlerts(ctx)
    .filter((alert) => isActiveAlert(alert, nowIso) || alert.status === "acknowledged")
    .sort((a, b) => Number(b.status === "active") - Number(a.status === "active") || a.peakAt.localeCompare(b.peakAt))
    .slice(0, 12)
    .map((alert) => {
      const values = { volume: translate.compact(alert.forecastVolume), threshold: translate.compact(alert.thresholdValue) };
      return {
        id: alert.id,
        severity: alert.severity,
        status: isActiveAlert(alert, nowIso) ? "active" as const : "acknowledged" as const,
        horizon: alert.horizon,
        channel: alert.channel,
        bankId: alert.bankId,
        peakAt: alert.peakAt,
        forecastVolume: whole(alert.forecastVolume),
        thresholdValue: whole(alert.thresholdValue),
        surgePct: round(alert.surgePct),
        lowerBound: whole(alert.lowerBound),
        upperBound: whole(alert.upperBound),
        trigger: alert.trigger,
        eventId: alert.eventId,
        eventTitle: clip(eventTitles.get(alert.eventId) ?? safe(() => translate.events(alert.eventTitleKey)), 200),
        reason: clip(safe(() => translate.alerts(alert.reasonKey, values)), 400),
        suggestedAction: clip(safe(() => translate.alerts(alert.suggestedActionKey)), 400),
      };
    });

  const impacts = allEvents
    .filter((event) => event.estimatedLiftPct > 0 && event.status !== "rejected")
    .sort((a, b) => Number(b.linkedToPeak) - Number(a.linkedToPeak) || a.startAt.localeCompare(b.startAt))
    .slice(0, 5)
    .flatMap((event) => {
      const detail = dataSource.getEventImpact(ctx, event.id);
      if (!detail) return [];
      const primary = detail.channelSummaries.find((item) => item.channel === detail.primaryChannel);
      return [{
        eventId: event.id,
        eventTitle: clip(eventTitles.get(event.id) ?? event.id, 200),
        bankId: event.bankId,
        liftPct: round(primary?.liftPct ?? event.estimatedLiftPct),
        liftLowPct: round(primary?.liftRangeLowPct ?? event.liftRangeLowPct),
        liftHighPct: round(primary?.liftRangeHighPct ?? event.liftRangeHighPct),
        primaryChannel: detail.primaryChannel,
        peakAt: detail.peakComposition.peakTimestamp,
        peakWithEvent: whole(detail.peakComposition.forecastWithEvent),
        peakWithoutEvent: whole(detail.peakComposition.forecastWithoutEvent),
        drivers: detail.factors.slice(0, 6).map((factor) => ({
          label: clip(safe(() => translate.factors(factor.id)) || factor.id, 80),
          sharePct: round(factor.contributionPct),
        })),
      }];
    });

  const recentFrom = Date.parse(nowIso) - 14 * 86_400_000;
  const events = allEvents
    .filter((event) => Date.parse(event.endAt) >= recentFrom)
    .sort((a, b) => a.startAt.localeCompare(b.startAt))
    .slice(0, 20)
    .map((event) => ({
      id: event.id,
      title: clip(eventTitles.get(event.id) ?? event.id, 200),
      category: event.category,
      startAt: event.startAt,
      endAt: event.endAt,
      channels: event.channels.slice(0, 5) as ChannelId[],
      status: event.status,
      visibility: event.visibility,
      bankId: event.bankId,
      expectedImpact: event.expectedImpact,
      confidence: event.confidence,
      createdBy: clip(event.createdBy, 120),
    }));

  const metrics = dataSource.getModelMetrics(ctx);
  const model = {
    modelName: clip(metrics.modelName, 80),
    baselineName: clip(metrics.baselineName, 80),
    mape: round(metrics.mape),
    baselineMape: round(metrics.baselineMape),
    peaksCaught: metrics.peaksCaught,
    peaksTotal: metrics.peaksTotal,
    peakDetectionRate: round(metrics.peakDetectionRate),
    falseAlarmRate: round(metrics.falseAlarmRate),
    lastEvaluatedAt: metrics.lastEvaluatedAt,
  };

  return { asOf: nowIso, step: clip(translate.step, 80), forecasts, alerts, impacts, events, model };
}

function round(value: number) {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : 0;
}

function clip(value: string, max: number) {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function safe(read: () => string) {
  try {
    return read();
  } catch {
    return "";
  }
}

function whole(value: number) {
  return Number.isFinite(value) ? Math.round(value) : 0;
}
