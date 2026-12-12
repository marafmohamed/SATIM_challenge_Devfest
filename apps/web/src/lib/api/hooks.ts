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
  type NetworkTrendResponse,
  type NotificationItem,
} from "@/lib/data";
import { ApiRequestError, apiFetch } from "./client";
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
  revision: number,
  apiEmpty: T = fallback,
  setStatus?: (data: T, status: "loading" | "unavailable" | "ready" | "stale") => T,
): T {
  const { token } = useDemoSession();
  const [result, setResult] = React.useState<{ path: string; token: string; data: T | null; failed: boolean } | null>(null);
  const transformRef = React.useRef(transform);
  transformRef.current = transform;

  React.useEffect(() => {
    if (!enabled || !token || !path) return;
    const controller = new AbortController();
    apiFetch<unknown>(path, { token, signal: controller.signal })
      .then((raw) => {
        if (!controller.signal.aborted) {
          setResult({ path, token, data: transformRef.current(raw), failed: false });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const denied = error instanceof ApiRequestError && [401, 403, 404].includes(error.status);
        setResult((previous) => ({
          path, token, failed: true,
          data: !denied && previous?.path === path && previous.token === token ? previous.data : null,
        }));
      });
    return () => controller.abort();
  }, [enabled, token, path, revision]);

  if (!enabled) return fallback;
  const current = result?.path === path && result.token === token ? result : null;
  const data = current?.data ?? apiEmpty;
  const status = current?.data != null ? current.failed ? "stale" : "ready"
    : current?.failed ? "unavailable" : "loading";
  return setStatus ? setStatus(data, status) : data;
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
    apiRevision,
    mapApiForecast({ horizon, thresholdValue: null, series: [], summary: {} }, horizon),
    (data, status) => ({ ...data, status }),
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
    apiRevision, []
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
    apiRevision,
    { modelName: "", baselineName: "", mape: 0, baselineMape: 0, improvementFactor: 0,
      peaksCaught: 0, peaksTotal: 0, peakDetectionRate: 0, falseAlarms: 0, falseAlarmRate: 0,
      lastEvaluatedAt: "", byHorizon: [], testSeries: [] }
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
    apiRevision, []
  );

  // Apply client-side multi-channel / multi-bank filter if caller narrowed beyond query params
  return React.useMemo(() => {
    if (!IS_API_MODE) return events;
    return events.filter((ev) => {
      if (ctx.bankIds && ctx.bankIds.length > 0 && ev.bankId !== null && !ctx.bankIds.includes(ev.bankId)) {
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
    apiRevision, null
  );
}

export function useAlertsQuery(ctx: DataQueryContext): AlertItem[] {
  return useAlertFeedQuery(ctx).items;
}

export function useAlertFeedQuery(ctx: DataQueryContext) {
  const { apiRevision, activeReplayStep } = useDemoReplay();
  const fallback = React.useMemo(() => ({
    items: dataSource.getAlerts(ctx),
    asOf: undefined as string | undefined,
  }), [ctx]);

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
      const feed = raw as { items?: ApiAlertDto[]; asOf?: string };
      return { items: (feed.items ?? []).map(mapApiAlert), asOf: feed.asOf };
    },
    apiRevision, { items: [], asOf: undefined }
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

export interface AuditQueryFilters {
  action?: string;
  actorRole?: string;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export interface AuditQueryResult {
  items: AuditLogEntry[];
  total: number;
  page: number;
  pageSize: number;
}

export function useAuditLogsQuery(
  ctx: DataQueryContext,
  filters?: AuditQueryFilters
): AuditQueryResult {
  const { apiRevision } = useDemoReplay();
  const { account } = useDemoSession();
  const canReadAudit = account.role !== "BANK_USER";
  const page = filters?.page ?? 1;
  const pageSize = filters?.pageSize ?? 20;

  const fallback = React.useMemo<AuditQueryResult>(() => {
    const raw = dataSource.getAuditLogs(ctx);
    const scoped =
      account.role === "BANK_ADMIN" && account.bankId
        ? raw.filter((e) => e.bankId === account.bankId)
        : raw;
    const start = (page - 1) * pageSize;
    return {
      items: scoped.slice(start, start + pageSize),
      total: scoped.length,
      page,
      pageSize,
    };
  }, [ctx, account.role, account.bankId, page, pageSize]);

  const path = React.useMemo(() => {
    if (!IS_API_MODE || !canReadAudit) return null;
    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(pageSize),
    });
    if (ctx.bankId && ctx.bankId !== "all" && account.role !== "BANK_ADMIN") {
      params.set("bankId", ctx.bankId);
    }
    if (filters?.action && filters.action !== "all") {
      params.set("action", filters.action);
    }
    if (filters?.actorRole && filters.actorRole !== "all") {
      params.set("actorRole", filters.actorRole);
    }
    if (filters?.search?.trim()) {
      params.set("search", filters.search.trim());
    }
    if (filters?.from) params.set("from", filters.from);
    if (filters?.to) params.set("to", filters.to);
    return `/audit?${params.toString()}`;
  }, [
    canReadAudit,
    ctx.bankId,
    account.role,
    filters?.action,
    filters?.actorRole,
    filters?.search,
    filters?.from,
    filters?.to,
    page,
    pageSize,
  ]);

  return useApiQuery(
    IS_API_MODE && canReadAudit,
    path,
    fallback,
    (raw) => {
      const payload = raw as {
        items?: ApiAuditDto[];
        total?: number;
        page?: number;
        pageSize?: number;
      };
      const items = (payload?.items ?? [])
        .map(mapApiAudit)
        .filter((item): item is AuditLogEntry => item !== null);
      return {
        items,
        total: payload?.total ?? items.length,
        page: payload?.page ?? page,
        pageSize: payload?.pageSize ?? pageSize,
      };
    },
    apiRevision
  );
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
    apiRevision,
    { ...options, nowIso: "", wilayas: [], topSurging: [], totalVolume: 0,
      peakWilayaCount: 0, northPeakCount: 0, minVolume: 0, maxVolume: 0 }
  );
}

export function useNetworkTrendQuery(
  ctx: DataQueryContext,
  horizon: ForecastHorizon
): NetworkTrendResponse {
  const { apiRevision, activeReplayStep } = useDemoReplay();
  const fallback = React.useMemo<NetworkTrendResponse>(() => {
    const net = dataSource.getOverviewForecast(
      { ...ctx, bankId: "all", bankIds: undefined },
      horizon
    );
    return {
      horizon,
      nowIso: net.nowIso,
      deltaPct: net.summary.deltaPct,
      horizons: [
        { horizon: "1h", deltaPct: net.summary.deltaPct },
        { horizon: "24h", deltaPct: net.summary.deltaPct },
        { horizon: "7d", deltaPct: net.summary.deltaPct },
      ],
      series: net.series.map((pt) => {
        const base = pt.baseline && pt.baseline > 0 ? pt.baseline : pt.forecast;
        const indexPct = base > 0 ? Math.round((pt.forecast / base) * 1000) / 10 : 100;
        const deltaPct = base > 0 ? Math.round(((pt.forecast - base) / base) * 1000) / 10 : 0;
        return { timestamp: pt.timestamp, indexPct, deltaPct };
      }),
    };
  }, [ctx, horizon]);

  const path = React.useMemo(() => {
    if (!IS_API_MODE) return null;
    const params = new URLSearchParams({ horizon });
    if (ctx.channels && ctx.channels.length > 0) {
      params.set("channels", ctx.channels.join(","));
    } else if (ctx.channel && ctx.channel !== "all") {
      params.set("channel", ctx.channel);
    }
    if (activeReplayStep) params.set("demoStep", activeReplayStep);
    return `/forecasts/network-trend?${params.toString()}`;
  }, [ctx.channels, ctx.channel, horizon, activeReplayStep]);

  return useApiQuery(
    IS_API_MODE,
    path,
    fallback,
    (raw) => raw as NetworkTrendResponse,
    apiRevision, { horizon, nowIso: "", deltaPct: 0, horizons: [], series: [] }
  );
}

export function useNotificationsQuery() {
  const { token } = useDemoSession();
  const { apiRevision, bumpApiRevision } = useDemoReplay();
  const [items, setItems] = React.useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = React.useState(0);

  const load = React.useCallback(
    async (signal?: AbortSignal) => {
      if (!IS_API_MODE || !token) return;
      try {
        const res = await apiFetch<{ items: NotificationItem[]; unreadCount: number }>(
          "/notifications?limit=30",
          { token, signal }
        );
        if (!signal?.aborted) {
          setItems(res.items ?? []);
          setUnreadCount(res.unreadCount ?? 0);
        }
      } catch {
        // Ignore transient polling failures
      }
    },
    [token]
  );

  React.useEffect(() => {
    if (!IS_API_MODE || !token) {
      setItems([]);
      setUnreadCount(0);
      return;
    }
    const controller = new AbortController();
    void load(controller.signal);

    // Lightweight 10s polling when tab is visible so two-window demos update live
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void load();
      }
    }, 10_000);

    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [token, apiRevision, load]);

  const markRead = React.useCallback(
    async (id: string) => {
      setItems((prev) =>
        prev.map((item) =>
          item.id === id && !item.readAt
            ? { ...item, readAt: new Date().toISOString() }
            : item
        )
      );
      setUnreadCount((c) => Math.max(0, c - 1));
      if (!IS_API_MODE || !token) return;
      try {
        await apiFetch(`/notifications/${id}/read`, { method: "PATCH", token });
        bumpApiRevision();
      } catch {}
    },
    [token, bumpApiRevision]
  );

  const markAllRead = React.useCallback(async () => {
    const now = new Date().toISOString();
    setItems((prev) => prev.map((item) => ({ ...item, readAt: item.readAt ?? now })));
    setUnreadCount(0);
    if (!IS_API_MODE || !token) return;
    try {
      await apiFetch("/notifications/read-all", { method: "PATCH", token });
      bumpApiRevision();
    } catch {}
  }, [token, bumpApiRevision]);

  return { items, unreadCount, markRead, markAllRead };
}
