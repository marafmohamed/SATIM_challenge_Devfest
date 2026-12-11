"use client";

import * as React from "react";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import {
  dataSource,
  getGeoForecast,
  type AlertItem,
  type AuditLogEntry,
  type ChannelId,
  type ChannelThreshold,
  type DailyTimelinePoint,
  type DataQueryContext,
  type EventHistoryEntry,
  type EventImpactDetail,
  type EventItem,
  type ForecastHorizon,
  type ForecastResponse,
  type GeoDateRange,
  type GeoForecastSnapshot,
  type GeoHorizonOption,
  type GeoMode,
  type ModelMetricsResponse,
} from "@/lib/data";
import { apiFetch } from "./client";
import { IS_API_MODE } from "./config";
import {
  mapApiAlert,
  mapApiAudit,
  mapApiEvent,
  mapApiEventHistory,
  mapApiEventImpact,
  mapApiForecast,
  mapApiGeo,
  type ApiAlertDto,
  type ApiAuditDto,
  type ApiEventDto,
  type ApiEventHistoryDto,
  type ApiEventImpactDto,
  type ApiForecastDto,
  type ApiGeoDto,
  type ApiMetricsDto,
  type ApiThresholdDto,
  type ApiTimelineDto,
} from "./mappers";

function appendScopeParams(
  params: URLSearchParams,
  ctx: DataQueryContext,
  replayStep?: string | null
) {
  if (ctx.channels && ctx.channels.length > 0) {
    params.set("channels", ctx.channels.join(","));
  } else if (ctx.channel && ctx.channel !== "all") {
    params.set("channel", ctx.channel);
  }
  if (ctx.bankIds && ctx.bankIds.length > 0) {
    params.set("bankIds", ctx.bankIds.join(","));
  } else if (ctx.bankId && ctx.bankId !== "all") {
    params.set("bankId", ctx.bankId);
  }
  if (replayStep) {
    params.set("demoStep", replayStep);
  }
}

function useApiQuery<T>(
  enabled: boolean,
  path: string | null,
  fallback: T,
  transform: (raw: unknown) => T,
  revision: number
): T {
  const { token } = useDemoSession();
  const [data, setData] = React.useState<T | null>(null);
  const transformRef = React.useRef(transform);
  transformRef.current = transform;

  React.useEffect(() => {
    if (!enabled || !token || !path) {
      setData(null);
      return;
    }
    const controller = new AbortController();
    apiFetch<unknown>(path, { token, signal: controller.signal })
      .then((raw) => {
        if (!controller.signal.aborted) {
          setData(transformRef.current(raw));
        }
      })
      .catch(() => {
        // Keep last valid snapshot or fallback quietly on abort/transient error
      });
    return () => controller.abort();
  }, [enabled, token, path, revision]);

  return enabled && data !== null ? data : fallback;
}

export function useForecastQuery(
  ctx: DataQueryContext,
  horizon: ForecastHorizon
): ForecastResponse {
  const { apiRevision, activeReplayStep } = useDemoReplay();
  const fallback = React.useMemo(
    () => dataSource.getOverviewForecast(ctx, horizon),
    [ctx, horizon]
  );

  const path = React.useMemo(() => {
    if (!IS_API_MODE) return null;
    const params = new URLSearchParams({ horizon });
    appendScopeParams(params, ctx, activeReplayStep);
    return `/forecasts?${params.toString()}`;
  }, [ctx, horizon, activeReplayStep]);

  return useApiQuery(
    IS_API_MODE,
    path,
    fallback,
    (raw) => mapApiForecast(raw as ApiForecastDto, horizon),
    apiRevision
  );
}

export function useTimelineQuery(
  ctx: DataQueryContext,
  from?: string,
  to?: string
): DailyTimelinePoint[] {
  const { apiRevision, activeReplayStep } = useDemoReplay();
  const fallback = React.useMemo(() => dataSource.getTimelineSeries(ctx), [ctx]);

  const path = React.useMemo(() => {
    if (!IS_API_MODE) return null;
    const params = new URLSearchParams();
    appendScopeParams(params, ctx, activeReplayStep);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    return `/forecasts/timeline?${params.toString()}`;
  }, [ctx, from, to, activeReplayStep]);

  return useApiQuery(
    IS_API_MODE,
    path,
    fallback,
    (raw) => (raw as ApiTimelineDto).items ?? [],
    apiRevision
  );
}

export function useModelMetricsQuery(
  ctx: DataQueryContext,
  startDate?: string,
  endDate?: string
): ModelMetricsResponse {
  const { apiRevision, activeReplayStep } = useDemoReplay();
  const fallback = React.useMemo(
    () => dataSource.getModelMetrics(ctx, startDate, endDate),
    [ctx, startDate, endDate]
  );

  const path = React.useMemo(() => {
    if (!IS_API_MODE) return null;
    const params = new URLSearchParams();
    appendScopeParams(params, ctx, activeReplayStep);
    if (startDate) params.set("startDate", startDate);
    if (endDate) params.set("endDate", endDate);
    return `/forecasts/metrics?${params.toString()}`;
  }, [ctx, startDate, endDate, activeReplayStep]);

  return useApiQuery(
    IS_API_MODE,
    path,
    fallback,
    (raw) => raw as ApiMetricsDto,
    apiRevision
  );
}

export function useEventsQuery(ctx: DataQueryContext): EventItem[] {
  const { apiRevision, activeReplayStep } = useDemoReplay();
  const fallback = React.useMemo(() => dataSource.getEvents(ctx), [ctx]);

  const path = React.useMemo(() => {
    if (!IS_API_MODE) return null;
    const params = new URLSearchParams({ limit: "300" });
    if (ctx.bankId && ctx.bankId !== "all") params.set("bankId", ctx.bankId);
    if (ctx.channel && ctx.channel !== "all") params.set("channel", ctx.channel);
    if (activeReplayStep) params.set("demoStep", activeReplayStep);
    return `/events?${params.toString()}`;
  }, [ctx.bankId, ctx.channel, activeReplayStep]);

  const events = useApiQuery(
    IS_API_MODE,
    path,
    fallback,
    (raw) => (Array.isArray(raw) ? (raw as ApiEventDto[]).map((d) => mapApiEvent(d)) : []),
    apiRevision
  );

  // Apply client-side multi-channel / multi-bank filter if caller narrowed beyond query params
  return React.useMemo(() => {
    if (!IS_API_MODE) return events;
    return events.filter((ev) => {
      if (ctx.bankIds && ctx.bankIds.length > 0 && ev.bankId !== null && !ctx.bankIds.includes(ev.bankId as "bank_a" | "bank_b")) {
        return false;
      }
      if (ctx.channels && ctx.channels.length > 0 && !ev.channels.some((c) => ctx.channels!.includes(c))) {
        return false;
      }
      return true;
    });
  }, [events, ctx.bankIds, ctx.channels]);
}

export function useEventHistoryQuery(
  event: EventItem | null
): EventHistoryEntry[] {
  const { apiRevision, activeReplayStep } = useDemoReplay();
  const fallback = event?.history ?? [];

  const path = React.useMemo(() => {
    if (!IS_API_MODE || !event || event.sharedOnly || event.source !== "api") return null;
    const params = new URLSearchParams();
    if (activeReplayStep) params.set("demoStep", activeReplayStep);
    const qs = params.toString();
    return `/events/${event.id}/history${qs ? `?${qs}` : ""}`;
  }, [event, activeReplayStep]);

  return useApiQuery(
    IS_API_MODE,
    path,
    fallback,
    (raw) => (Array.isArray(raw) ? mapApiEventHistory(raw as ApiEventHistoryDto[]) : fallback),
    apiRevision
  );
}

export function useEventImpactQuery(
  ctx: DataQueryContext,
  event: EventItem | null,
  channel?: ChannelId
): EventImpactDetail | null {
  const { apiRevision, activeReplayStep } = useDemoReplay();
  const fallback = React.useMemo(
    () => (event ? dataSource.getEventImpact(ctx, event.id, channel) : null),
    [ctx, event, channel]
  );

  const path = React.useMemo(() => {
    if (!IS_API_MODE || !event || event.sharedOnly || event.source !== "api") return null;
    const params = new URLSearchParams({ eventId: event.id });
    if (channel) params.set("channel", channel);
    if (ctx.bankIds && ctx.bankIds.length > 0) {
      params.set("bankIds", ctx.bankIds.join(","));
    } else if (ctx.bankId && ctx.bankId !== "all") {
      params.set("bankId", ctx.bankId);
    }
    if (activeReplayStep) params.set("demoStep", activeReplayStep);
    return `/forecasts/event-impact?${params.toString()}`;
  }, [event, channel, ctx.bankIds, ctx.bankId, activeReplayStep]);

  return useApiQuery(
    IS_API_MODE,
    path,
    fallback,
    (raw) => (event ? mapApiEventImpact(raw as ApiEventImpactDto, event) : null),
    apiRevision
  );
}

export function useAlertsQuery(ctx: DataQueryContext): AlertItem[] {
  const { apiRevision, activeReplayStep } = useDemoReplay();
  const fallback = React.useMemo(() => dataSource.getAlerts(ctx), [ctx]);

  const path = React.useMemo(() => {
    if (!IS_API_MODE) return null;
    const params = new URLSearchParams();
    appendScopeParams(params, ctx, activeReplayStep);
    const qs = params.toString();
    return `/alerts${qs ? `?${qs}` : ""}`;
  }, [ctx, activeReplayStep]);

  return useApiQuery(
    IS_API_MODE,
    path,
    fallback,
    (raw) => {
      const items = (raw as { items?: ApiAlertDto[] })?.items ?? [];
      return items.map(mapApiAlert);
    },
    apiRevision
  );
}

export function useThresholdsQuery(ctx: DataQueryContext): ChannelThreshold[] {
  const { apiRevision } = useDemoReplay();
  const fallback = React.useMemo(() => dataSource.getThresholds(ctx), [ctx]);

  return useApiQuery(
    IS_API_MODE,
    IS_API_MODE ? "/alerts/thresholds" : null,
    fallback,
    (raw) => (Array.isArray(raw) ? (raw as ApiThresholdDto[]) : fallback),
    apiRevision
  );
}

export function useThresholdPreviewQuery(
  ctx: DataQueryContext,
  channel: ChannelId | null,
  absoluteVolume: number,
  surgePct: number
): number {
  const { token } = useDemoSession();
  const fallback = React.useMemo(
    () =>
      channel
        ? dataSource.estimateAlertsForThreshold(ctx, channel, absoluteVolume, surgePct)
        : 0,
    [ctx, channel, absoluteVolume, surgePct]
  );
  const [estimate, setEstimate] = React.useState<number | null>(null);

  React.useEffect(() => {
    if (!IS_API_MODE || !token || !channel) {
      setEstimate(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      apiFetch<{ estimatedAlerts: number }>("/alerts/thresholds/preview", {
        method: "POST",
        token,
        body: { channel, absoluteVolume, surgePct },
        signal: controller.signal,
      })
        .then((res) => {
          if (!controller.signal.aborted && typeof res.estimatedAlerts === "number") {
            setEstimate(res.estimatedAlerts);
          }
        })
        .catch(() => {});
    }, 180);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [token, channel, absoluteVolume, surgePct]);

  return IS_API_MODE && estimate !== null ? estimate : fallback;
}

export function useAuditLogsQuery(ctx: DataQueryContext) {
  const { apiRevision } = useDemoReplay();
  const { account, token } = useDemoSession();
  const liveToken = IS_API_MODE && account.role === "OPERATOR" ? token : null;
  const [attempt, setAttempt] = React.useState(0);
  const [snapshot, setSnapshot] = React.useState<{
    token: string;
    revision: number;
    attempt: number;
    items: AuditLogEntry[] | null;
  } | null>(null);

  React.useEffect(() => {
    if (!liveToken) return;
    const controller = new AbortController();
    const request = { token: liveToken, revision: apiRevision, attempt };

    async function loadAudit() {
      const items: AuditLogEntry[] = [];
      const params = new URLSearchParams({ limit: "500" });
      do {
        const page = await apiFetch<{ items: ApiAuditDto[]; nextCursor: string | null }>(
          `/audit?${params.toString()}`,
          { token: request.token, signal: controller.signal }
        );
        for (const row of page.items) {
          const entry = mapApiAudit(row);
          if (entry) items.push(entry);
        }
        if (!page.nextCursor) break;
        params.set("beforeId", page.nextCursor);
      } while (!controller.signal.aborted);

      if (!controller.signal.aborted) setSnapshot({ ...request, items });
    }

    void loadAudit().catch(() => {
      if (!controller.signal.aborted) setSnapshot({ ...request, items: null });
    });

    return () => controller.abort();
  }, [liveToken, apiRevision, attempt]);

  const current = snapshot?.token === liveToken && snapshot.revision === apiRevision &&
    snapshot.attempt === attempt ? snapshot : null;
  const items = React.useMemo(() => {
    if (!liveToken) return dataSource.getAuditLogs(ctx);
    const entries = current?.items ?? [];
    return ctx.bankId && ctx.bankId !== "all"
      ? entries.filter((entry) => entry.bankId === ctx.bankId)
      : entries;
  }, [liveToken, current, ctx]);

  return {
    items,
    loading: Boolean(liveToken && !current),
    failed: current?.items === null,
    retry: () => setAttempt((previous) => previous + 1),
  };
}

export function useGeoForecastQuery(
  ctx: DataQueryContext,
  options: {
    mode: GeoMode;
    horizon: GeoHorizonOption;
    customRange?: GeoDateRange;
  }
): GeoForecastSnapshot {
  const { apiRevision, activeReplayStep } = useDemoReplay();
  const fallback = React.useMemo(
    () => getGeoForecast(ctx, options),
    [ctx, options]
  );

  const path = React.useMemo(() => {
    if (!IS_API_MODE) return null;
    const params = new URLSearchParams({
      mode: options.mode,
      horizon: options.horizon,
    });
    appendScopeParams(params, ctx, activeReplayStep);
    if (options.horizon === "custom" && options.customRange) {
      params.set("from", options.customRange.from);
      params.set("to", options.customRange.to);
    }
    return `/forecasts/geo?${params.toString()}`;
  }, [ctx, options, activeReplayStep]);

  return useApiQuery(
    IS_API_MODE,
    path,
    fallback,
    (raw) => mapApiGeo(raw as ApiGeoDto),
    apiRevision
  );
}
