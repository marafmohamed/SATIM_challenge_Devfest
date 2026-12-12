"use client";

import * as React from "react";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { apiFetch } from "@/lib/api/client";
import { IS_API_MODE } from "@/lib/api/config";
import { isSatimRole } from "@/lib/demo-accounts";
import {
  DEMO_STEPS,
  dataSource,
  getDemoStepMeta,
  isActiveAlert,
  type AuditLogEntry,
  type ChannelId,
  type DataQueryContext,
  type DemoStepId,
  type EventCategory,
  type EventConfidence,
  type EventImpact,
  type EventItem,
  type EventVisibility,
  type RejectedEventRecord,
  type ThresholdOverride,
} from "@/lib/data";
import {
  updateServerEventStatus,
  type ServerEventDto,
} from "@/lib/event-draft";

export interface CreateEventInput {
  title: string;
  description: string;
  category: EventCategory;
  startAt: string;
  endAt: string;
  channels: ChannelId[];
  expectedImpact: EventImpact;
  confidence: EventConfidence;
  visibility: EventVisibility;
}

interface DemoReplayContextValue {
  demoStep: DemoStepId;
  setDemoStep: (step: DemoStepId) => void;
  stepBack: () => void;
  stepForward: () => void;
  approvedEventIds: string[];
  acknowledgedAlertIds: string[];
  approveEvent: (eventId: string) => Promise<void>;
  rejectEvent: (eventId: string, comment: string) => Promise<void>;
  createEvent: (input: CreateEventInput) => EventItem;
  updateEvent: (eventId: string, input: CreateEventInput) => Promise<void>;
  withdrawEvent: (eventId: string, comment?: string) => Promise<void>;
  /** Adds (or refreshes) an event persisted by the API, e.g. declared by the AI agent. */
  ingestServerEvent: (event: ServerEventDto) => EventItem;
  acknowledgeAlert: (alertId: string) => Promise<void>;
  updateThreshold: (
    channel: ChannelId,
    absoluteVolume: number,
    surgePct: number
  ) => Promise<void>;
  resetDemo: () => void;
  queryContext: DataQueryContext;
  pendingApprovalsCount: number;
  activeAlertsCount: number;
  hasHighAlert: boolean;
  apiRevision: number;
  activeReplayStep: DemoStepId | null;
  bumpApiRevision: () => void;
}

const DemoReplayContext = React.createContext<DemoReplayContextValue | null>(
  null
);

const STORAGE_KEY = "satim_demo_replay_v3";

const LIFT_BY_IMPACT: Record<EventImpact, { est: number; low: number; high: number }> = {
  high: { est: 32, low: 24, high: 41 },
  medium: { est: 18, low: 12, high: 24 },
  low: { est: 9, low: 5, high: 13 },
};

function buildEventItem({
  id,
  input,
  status,
  bankId,
  createdBy,
  createdAt,
  source,
}: {
  id: string;
  input: CreateEventInput;
  status: EventItem["status"];
  bankId: EventItem["bankId"];
  createdBy: string;
  createdAt: string;
  source?: EventItem["source"];
}): EventItem {
  const lift = LIFT_BY_IMPACT[input.expectedImpact];
  return {
    id,
    titleKey: "",
    descriptionKey: "",
    customTitle: input.title.trim(),
    customDescription: input.description.trim(),
    category: input.category,
    startAt: input.startAt,
    endAt: input.endAt,
    channels: input.channels,
    expectedImpact: input.expectedImpact,
    confidence: input.confidence,
    visibility: input.visibility,
    status,
    bankId,
    createdBy,
    estimatedLiftPct: lift.est,
    liftRangeLowPct: lift.low,
    liftRangeHighPct: lift.high,
    linkedToPeak: input.expectedImpact === "high" && status === "approved",
    history: [
      {
        id: `h-c-${Date.now()}`,
        action: "created",
        actorEmail: createdBy,
        timestamp: createdAt,
        customComment: input.description.trim() || undefined,
      },
    ],
    ...(source ? { source } : {}),
  };
}

function createdAuditEntry(
  created: EventItem,
  actorEmail: string,
  actorRole: AuditLogEntry["actorRole"],
  timestamp: string
): AuditLogEntry {
  return {
    id: `aud-cr-${Date.now()}`,
    timestamp,
    actorEmail,
    actorRole,
    action: "event_created",
    targetLabel: created.customTitle ?? created.id,
    bankId: created.bankId,
    beforeValue: "—",
    afterValue: created.status,
    comment: created.customDescription || undefined,
  };
}

interface PersistedReplay {
  demoStep: DemoStepId;
  approvedEventIds: string[];
  rejectedEvents: Record<string, RejectedEventRecord>;
  createdEvents: EventItem[];
  acknowledgedAlertIds: string[];
  thresholdOverrides: Partial<Record<ChannelId, ThresholdOverride>>;
  customAuditLogs: AuditLogEntry[];
}

export function DemoReplayProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { account, token } = useDemoSession();
  const [demoStep, setDemoStepState] = React.useState<DemoStepId>("day_m1");
  const [approvedEventIds, setApprovedEventIds] = React.useState<string[]>([]);
  const [rejectedEvents, setRejectedEvents] = React.useState<
    Record<string, RejectedEventRecord>
  >({});
  const [createdEvents, setCreatedEvents] = React.useState<EventItem[]>([]);
  const [acknowledgedAlertIds, setAcknowledgedAlertIds] = React.useState<
    string[]
  >([]);
  const [thresholdOverrides, setThresholdOverrides] = React.useState<
    Partial<Record<ChannelId, ThresholdOverride>>
  >({});
  const [customAuditLogs, setCustomAuditLogs] = React.useState<AuditLogEntry[]>(
    []
  );
  const [apiRevision, setApiRevision] = React.useState(0);
  const [activeReplayStep, setActiveReplayStep] = React.useState<DemoStepId | null>(null);
  const [apiCounts, setApiCounts] = React.useState<{
    pendingApprovalsCount: number;
    activeAlertsCount: number;
    hasHighAlert: boolean;
  } | null>(null);
  const [hydrated, setHydrated] = React.useState(false);

  const bumpApiRevision = React.useCallback(() => {
    setApiRevision((n) => n + 1);
  }, []);

  React.useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedReplay>;
        if (
          parsed.demoStep &&
          DEMO_STEPS.some((s) => s.id === parsed.demoStep)
        ) {
          setDemoStepState(parsed.demoStep);
        }
        if (Array.isArray(parsed.approvedEventIds)) {
          setApprovedEventIds(parsed.approvedEventIds);
        }
        if (parsed.rejectedEvents && typeof parsed.rejectedEvents === "object") {
          setRejectedEvents(parsed.rejectedEvents);
        }
        if (Array.isArray(parsed.createdEvents)) {
          setCreatedEvents(parsed.createdEvents);
        }
        if (Array.isArray(parsed.acknowledgedAlertIds)) {
          setAcknowledgedAlertIds(parsed.acknowledgedAlertIds);
        }
        if (
          parsed.thresholdOverrides &&
          typeof parsed.thresholdOverrides === "object"
        ) {
          setThresholdOverrides(parsed.thresholdOverrides);
        }
        if (Array.isArray(parsed.customAuditLogs)) {
          setCustomAuditLogs(parsed.customAuditLogs);
        }
      }
    } catch {
      // Ignore storage errors
    } finally {
      setHydrated(true);
    }
  }, []);

  React.useEffect(() => {
    if (!hydrated) return;
    try {
      const payload: PersistedReplay = {
        demoStep,
        approvedEventIds,
        rejectedEvents,
        createdEvents,
        acknowledgedAlertIds,
        thresholdOverrides,
        customAuditLogs,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage errors
    }
  }, [
    demoStep,
    approvedEventIds,
    rejectedEvents,
    createdEvents,
    acknowledgedAlertIds,
    thresholdOverrides,
    customAuditLogs,
    hydrated,
  ]);

  const setDemoStep = React.useCallback((step: DemoStepId) => {
    setDemoStepState(step);
    if (IS_API_MODE) setActiveReplayStep(step);
  }, []);

  const stepBack = React.useCallback(() => {
    setDemoStepState((current) => {
      const idx = DEMO_STEPS.findIndex((s) => s.id === current);
      const next = DEMO_STEPS[Math.max(0, idx - 1)].id;
      if (IS_API_MODE) setActiveReplayStep(next);
      return next;
    });
  }, []);

  const stepForward = React.useCallback(() => {
    setDemoStepState((current) => {
      const idx = DEMO_STEPS.findIndex((s) => s.id === current);
      const next = DEMO_STEPS[Math.min(DEMO_STEPS.length - 1, idx + 1)].id;
      if (IS_API_MODE) setActiveReplayStep(next);
      return next;
    });
  }, []);

  const queryContext = React.useMemo<DataQueryContext>(
    () => ({
      demoStep,
      approvedEventIds,
      rejectedEvents,
      createdEvents,
      acknowledgedAlertIds,
      thresholdOverrides,
      customAuditLogs,
      bankId: account.bankId ?? "all",
      viewerBankId: account.bankId,
    }),
    [
      demoStep,
      approvedEventIds,
      rejectedEvents,
      createdEvents,
      acknowledgedAlertIds,
      thresholdOverrides,
      customAuditLogs,
      account.bankId,
    ]
  );

  const approveEvent = React.useCallback(
    async (eventId: string) => {
      if (!isSatimRole(account.role)) return;
      if (IS_API_MODE) {
        if (!token) throw new Error("Authentication required.");
        await apiFetch(`/events/${eventId}/status`, {
          method: "PATCH",
          token,
          body: { status: "approved" },
        });
        bumpApiRevision();
        return;
      }
      const currentEvents = dataSource.getEvents({
        ...queryContext,
        bankId: "all",
        channel: "all",
      });
      const target = currentEvents.find((e) => e.id === eventId);
      if (target?.status !== "pending_approval") return;

      setApprovedEventIds((prev) =>
        prev.includes(eventId) ? prev : [...prev, eventId]
      );
      setRejectedEvents((prev) => {
        if (!prev[eventId]) return prev;
        const copy = { ...prev };
        delete copy[eventId];
        return copy;
      });
      setCustomAuditLogs((prev) => [
        {
          id: `aud-app-${Date.now()}`,
          timestamp: new Date().toISOString(),
          actorEmail: account.email,
          actorRole: account.role,
          action: "event_approved",
          targetEventId: eventId,
          targetLabel: target?.customTitle ?? target?.titleKey ?? eventId,
          targetKey: target?.customTitle ? undefined : target?.titleKey,
          bankId: target?.bankId ?? null,
          beforeValue: "pending_approval",
          afterValue: "approved",
          commentKey: eventId === "evt-aadl-dec17" ? "aadlApproved" : "declarationApproved",
        },
        ...prev,
      ]);
      if (target.source === "api") {
        // Keep Postgres in step; the local decision already applies.
        void updateServerEventStatus({ id: eventId, status: "approved", email: account.email, token }).catch(() => {});
      }
    },
    [queryContext, account.email, account.role, token, bumpApiRevision]
  );

  const rejectEvent = React.useCallback(
    async (eventId: string, comment: string) => {
      if (!isSatimRole(account.role) || !comment.trim()) return;
      if (IS_API_MODE) {
        if (!token) throw new Error("Authentication required.");
        await apiFetch(`/events/${eventId}/status`, {
          method: "PATCH",
          token,
          body: { status: "rejected", comment: comment.trim() },
        });
        bumpApiRevision();
        return;
      }
      const currentEvents = dataSource.getEvents({
        ...queryContext,
        bankId: "all",
        channel: "all",
      });
      const target = currentEvents.find((e) => e.id === eventId);
      if (target?.status !== "pending_approval" || !comment.trim()) return;
      const nowIso = new Date().toISOString();

      setRejectedEvents((prev) => ({
        ...prev,
        [eventId]: {
          comment,
          actorEmail: account.email,
          timestamp: nowIso,
        },
      }));
      setApprovedEventIds((prev) => prev.filter((id) => id !== eventId));
      setCustomAuditLogs((prev) => [
        {
          id: `aud-rej-${Date.now()}`,
          timestamp: nowIso,
          actorEmail: account.email,
          actorRole: account.role,
          action: "event_rejected",
          targetLabel: target?.customTitle ?? target?.titleKey ?? eventId,
          targetKey: target?.customTitle ? undefined : target?.titleKey,
          bankId: target?.bankId ?? null,
          beforeValue: "pending_approval",
          afterValue: "rejected",
          comment,
        },
        ...prev,
      ]);
      if (target.source === "api") {
        void updateServerEventStatus({ id: eventId, status: "rejected", comment, email: account.email, token }).catch(() => {});
      }
    },
    [queryContext, account.email, account.role, token, bumpApiRevision]
  );

  const createEvent = React.useCallback(
    (input: CreateEventInput): EventItem => {
      if (account.role === "BANK_USER") throw new Error("Event declaration requires a write role");
      const isOperator = isSatimRole(account.role);
      const nowIso = new Date().toISOString();
      const status = isOperator
        ? "approved"
        : input.visibility === "org_private"
          ? "org_private"
          : "pending_approval";

      const created = buildEventItem({
        id: `evt-custom-${crypto.randomUUID()}`,
        input,
        status,
        bankId: account.bankId,
        createdBy: account.email,
        createdAt: nowIso,
      });

      if (IS_API_MODE && token) {
        void apiFetch("/events", {
          method: "POST",
          token,
          body: input,
        })
          .then(() => bumpApiRevision())
          .catch(() => {});
        return created;
      }

      setCreatedEvents((prev) => [created, ...prev]);
      setCustomAuditLogs((prev) => [
        createdAuditEntry(created, account.email, account.role, nowIso),
        ...prev,
      ]);

      return created;
    },
    [account.bankId, account.email, account.role, token, bumpApiRevision]
  );

  const updateEvent = React.useCallback(
    async (eventId: string, input: CreateEventInput): Promise<void> => {
      if (account.role === "BANK_USER") {
        throw new Error("Editing events requires a write role");
      }
      if (IS_API_MODE) {
        if (!token) throw new Error("Authentication required.");
        await apiFetch(`/events/${eventId}`, {
          method: "PATCH",
          token,
          body: { ...input, title: input.title.trim() },
        });
        bumpApiRevision();
        return;
      }
      const nowIso = new Date().toISOString();
      const lift = LIFT_BY_IMPACT[input.expectedImpact];
      setCreatedEvents((prev) =>
        prev.map((evt) =>
          evt.id === eventId
            ? {
                ...evt,
                customTitle: input.title.trim(),
                customDescription: input.description.trim(),
                category: input.category,
                startAt: input.startAt,
                endAt: input.endAt,
                channels: input.channels,
                expectedImpact: input.expectedImpact,
                confidence: input.confidence,
                estimatedLiftPct: lift.est,
                liftRangeLowPct: lift.low,
                liftRangeHighPct: lift.high,
                history: [
                  ...evt.history,
                  {
                    id: `h-u-${Date.now()}`,
                    action: "updated",
                    actorEmail: account.email,
                    timestamp: nowIso,
                  },
                ],
              }
            : evt
        )
      );
      setCustomAuditLogs((prev) => [
        {
          id: `aud-upd-${Date.now()}`,
          timestamp: nowIso,
          actorEmail: account.email,
          actorRole: account.role,
          action: "event_updated",
          targetEventId: eventId,
          targetLabel: input.title.trim(),
          bankId: account.bankId,
        },
        ...prev,
      ]);
    },
    [account.bankId, account.email, account.role, token, bumpApiRevision]
  );

  const withdrawEvent = React.useCallback(
    async (eventId: string, comment?: string): Promise<void> => {
      if (account.role === "BANK_USER") {
        throw new Error("Withdrawing events requires a write role");
      }
      const trimmed = comment?.trim() || undefined;
      if (IS_API_MODE) {
        if (!token) throw new Error("Authentication required.");
        await apiFetch(`/events/${eventId}/withdraw`, {
          method: "POST",
          token,
          body: trimmed ? { comment: trimmed } : {},
        });
        bumpApiRevision();
        return;
      }
      const nowIso = new Date().toISOString();
      setCreatedEvents((prev) =>
        prev.map((evt) =>
          evt.id === eventId
            ? {
                ...evt,
                status: "withdrawn",
                history: [
                  ...evt.history,
                  {
                    id: `h-w-${Date.now()}`,
                    action: "withdrawn",
                    actorEmail: account.email,
                    timestamp: nowIso,
                    customComment: trimmed,
                  },
                ],
              }
            : evt
        )
      );
      setCustomAuditLogs((prev) => [
        {
          id: `aud-wdr-${Date.now()}`,
          timestamp: nowIso,
          actorEmail: account.email,
          actorRole: account.role,
          action: "event_withdrawn",
          targetEventId: eventId,
          targetLabel: eventId,
          bankId: account.bankId,
          afterValue: "withdrawn",
          comment: trimmed,
        },
        ...prev,
      ]);
    },
    [account.bankId, account.email, account.role, token, bumpApiRevision]
  );

  const ingestServerEvent = React.useCallback(
    (event: ServerEventDto): EventItem => {
      const item = buildEventItem({
        id: event.id,
        input: {
          title: event.title,
          description: event.description,
          category: event.category,
          startAt: event.startAt,
          endAt: event.endAt,
          channels: event.channels,
          expectedImpact: event.expectedImpact,
          confidence: event.confidence,
          visibility: event.visibility,
        },
        status: event.status,
        bankId: event.bankId,
        createdBy: event.createdBy || account.email,
        createdAt: event.createdAt,
        source: "api",
      });
      if (IS_API_MODE) {
        bumpApiRevision();
        return item;
      }
      const isNew = !createdEvents.some((existing) => existing.id === item.id);

      setCreatedEvents((prev) =>
        prev.some((existing) => existing.id === item.id)
          ? prev.map((existing) => (existing.id === item.id ? item : existing))
          : [item, ...prev]
      );
      if (isNew) {
        setCustomAuditLogs((prev) => [
          createdAuditEntry(item, item.createdBy, account.role, event.createdAt),
          ...prev,
        ]);
      }
      return item;
    },
    [createdEvents, account.email, account.role, bumpApiRevision]
  );

  const acknowledgeAlert = React.useCallback(
    async (alertId: string) => {
      if (!isSatimRole(account.role)) return;
      if (IS_API_MODE) {
        if (!token) throw new Error("Authentication required.");
        await apiFetch(`/alerts/${alertId}/ack`, {
          method: "PATCH",
          token,
        });
        bumpApiRevision();
        return;
      }
      const findAlert = (bankId: DataQueryContext["bankId"]) =>
        dataSource.getAlerts({ ...queryContext, bankId, channel: "all" })
          .find((alert) => alert.id === alertId);
      const target = findAlert("all") ?? findAlert("bank_a") ?? findAlert("bank_b");
      if (target?.status !== "active") return;

      setAcknowledgedAlertIds((prev) =>
        prev.includes(alertId) ? prev : [...prev, alertId]
      );
      setCustomAuditLogs((prev) => [
        {
          id: `aud-ack-${Date.now()}`,
          timestamp: new Date().toISOString(),
          actorEmail: account.email,
          actorRole: account.role,
          action: "alert_acknowledged",
          targetLabel: target ? target.eventTitleKey : alertId,
          targetKey: target?.eventTitleKey,
          targetChannel: target?.channel,
          bankId: target?.bankId ?? null,
          beforeValue: "active",
          afterValue: "acknowledged",
        },
        ...prev,
      ]);
    },
    [queryContext, account.email, account.role, token, bumpApiRevision]
  );

  const updateThreshold = React.useCallback(
    async (channel: ChannelId, absoluteVolume: number, surgePct: number) => {
      if (!isSatimRole(account.role)) return;
      if (IS_API_MODE) {
        if (!token) throw new Error("Authentication required.");
        await apiFetch(`/alerts/thresholds/${channel}`, {
          method: "PUT",
          token,
          body: { absoluteVolume, surgePct },
        });
        bumpApiRevision();
        return;
      }
      const current = dataSource
        .getThresholds(queryContext)
        .find((t) => t.channel === channel);
      const nowIso = new Date().toISOString();

      setThresholdOverrides((prev) => ({
        ...prev,
        [channel]: {
          absoluteVolume,
          surgePct,
          updatedBy: account.email,
          updatedAt: nowIso,
        },
      }));
      setCustomAuditLogs((prev) => [
        {
          id: `aud-thr-${Date.now()}`,
          timestamp: nowIso,
          actorEmail: account.email,
          actorRole: account.role,
          action: "threshold_updated",
          targetLabel: channel,
          targetChannel: channel,
          bankId: null,
          beforeValue: current
            ? `${current.absoluteVolume.toLocaleString("en-US")} / +${current.surgePct}%`
            : undefined,
          afterValue: `${absoluteVolume.toLocaleString("en-US")} / +${surgePct}%`,
        },
        ...prev,
      ]);
    },
    [queryContext, account.email, account.role, token, bumpApiRevision]
  );

  const resetDemo = React.useCallback(() => {
    if (!isSatimRole(account.role)) return;
    if (IS_API_MODE && token) {
      setActiveReplayStep(null);
      void apiFetch("/demo/reset", {
        method: "POST",
        token,
      })
        .then(() => bumpApiRevision())
        .catch(() => {});
      return;
    }
    setDemoStepState("day_m7");
    setApprovedEventIds([]);
    setRejectedEvents({});
    setCreatedEvents([]);
    setAcknowledgedAlertIds([]);
    setThresholdOverrides({});
    setCustomAuditLogs([]);
  }, [account.role, token, bumpApiRevision]);

  React.useEffect(() => {
    if (!IS_API_MODE || !token) {
      setApiCounts(null);
      return;
    }
    const controller = new AbortController();
    const qs = activeReplayStep ? `?demoStep=${activeReplayStep}` : "";
    apiFetch<{
      alerts: { activeCount: number; highCount: number };
      events: { pendingCount: number };
    }>(`/dashboard/overview${qs}`, { token, signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) {
          setApiCounts({
            pendingApprovalsCount: res.events?.pendingCount ?? 0,
            activeAlertsCount: res.alerts?.activeCount ?? 0,
            hasHighAlert: (res.alerts?.highCount ?? 0) > 0,
          });
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [token, apiRevision, activeReplayStep, account.email]);

  const liveCounts = React.useMemo(() => {
    if (IS_API_MODE && apiCounts) return apiCounts;
    const events = dataSource.getEvents(queryContext);
    const alerts = dataSource.getAlerts(queryContext);
    const bankNow = account.bankId ? getDemoStepMeta(queryContext.demoStep).nowIso : undefined;
    const activeAlerts = alerts.filter((alert) => isActiveAlert(alert, bankNow));
    return {
      pendingApprovalsCount: events.filter(
        (e) => e.status === "pending_approval"
      ).length,
      activeAlertsCount: activeAlerts.length,
      hasHighAlert: activeAlerts.some((a) => a.severity === "high"),
    };
  }, [account.bankId, queryContext, apiCounts]);

  const value = React.useMemo<DemoReplayContextValue>(
    () => ({
      demoStep,
      setDemoStep,
      stepBack,
      stepForward,
      approvedEventIds,
      acknowledgedAlertIds,
      approveEvent,
      rejectEvent,
      createEvent,
      updateEvent,
      withdrawEvent,
      ingestServerEvent,
      acknowledgeAlert,
      updateThreshold,
      resetDemo,
      queryContext,
      ...liveCounts,
      apiRevision,
      activeReplayStep,
      bumpApiRevision,
    }),
    [
      demoStep,
      setDemoStep,
      stepBack,
      stepForward,
      approvedEventIds,
      acknowledgedAlertIds,
      approveEvent,
      rejectEvent,
      createEvent,
      updateEvent,
      withdrawEvent,
      ingestServerEvent,
      acknowledgeAlert,
      updateThreshold,
      resetDemo,
      queryContext,
      liveCounts,
      apiRevision,
      activeReplayStep,
      bumpApiRevision,
    ]
  );

  return (
    <DemoReplayContext.Provider value={value}>
      {children}
    </DemoReplayContext.Provider>
  );
}

export function useDemoReplay(): DemoReplayContextValue {
  const ctx = React.useContext(DemoReplayContext);
  if (!ctx) {
    throw new Error("useDemoReplay must be used inside DemoReplayProvider");
  }
  return ctx;
}
