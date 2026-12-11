"use client";

import * as React from "react";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import {
  DEMO_STEPS,
  dataSource,
  type DataQueryContext,
  type DemoStepId,
} from "@/lib/data";

interface DemoReplayContextValue {
  demoStep: DemoStepId;
  setDemoStep: (step: DemoStepId) => void;
  stepBack: () => void;
  stepForward: () => void;
  approvedEventIds: string[];
  acknowledgedAlertIds: string[];
  approveEvent: (eventId: string) => void;
  acknowledgeAlert: (alertId: string) => void;
  resetDemo: () => void;
  queryContext: DataQueryContext;
  pendingApprovalsCount: number;
  activeAlertsCount: number;
  hasHighAlert: boolean;
}

const DemoReplayContext = React.createContext<DemoReplayContextValue | null>(
  null
);

const STORAGE_KEY = "satim_demo_replay_v1";

interface PersistedReplay {
  demoStep: DemoStepId;
  approvedEventIds: string[];
  acknowledgedAlertIds: string[];
}

export function DemoReplayProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { account } = useDemoSession();
  // Default to Day -1 so the first impression immediately highlights an active peak + alert + pending approval
  const [demoStep, setDemoStepState] = React.useState<DemoStepId>("day_m1");
  const [approvedEventIds, setApprovedEventIds] = React.useState<string[]>([]);
  const [acknowledgedAlertIds, setAcknowledgedAlertIds] = React.useState<
    string[]
  >([]);
  const [hydrated, setHydrated] = React.useState(false);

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
        if (Array.isArray(parsed.acknowledgedAlertIds)) {
          setAcknowledgedAlertIds(parsed.acknowledgedAlertIds);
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
        acknowledgedAlertIds,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage errors
    }
  }, [demoStep, approvedEventIds, acknowledgedAlertIds, hydrated]);

  const setDemoStep = React.useCallback((step: DemoStepId) => {
    setDemoStepState(step);
  }, []);

  const stepBack = React.useCallback(() => {
    setDemoStepState((current) => {
      const idx = DEMO_STEPS.findIndex((s) => s.id === current);
      return DEMO_STEPS[Math.max(0, idx - 1)].id;
    });
  }, []);

  const stepForward = React.useCallback(() => {
    setDemoStepState((current) => {
      const idx = DEMO_STEPS.findIndex((s) => s.id === current);
      return DEMO_STEPS[Math.min(DEMO_STEPS.length - 1, idx + 1)].id;
    });
  }, []);

  const approveEvent = React.useCallback((eventId: string) => {
    setApprovedEventIds((prev) =>
      prev.includes(eventId) ? prev : [...prev, eventId]
    );
  }, []);

  const acknowledgeAlert = React.useCallback((alertId: string) => {
    setAcknowledgedAlertIds((prev) =>
      prev.includes(alertId) ? prev : [...prev, alertId]
    );
  }, []);

  const resetDemo = React.useCallback(() => {
    setDemoStepState("day_m7");
    setApprovedEventIds([]);
    setAcknowledgedAlertIds([]);
  }, []);

  const queryContext = React.useMemo<DataQueryContext>(
    () => ({
      demoStep,
      approvedEventIds,
      acknowledgedAlertIds,
      bankId: account.bankId ?? "all",
    }),
    [demoStep, approvedEventIds, acknowledgedAlertIds, account.bankId]
  );

  const liveCounts = React.useMemo(() => {
    const events = dataSource.getEvents(queryContext);
    const alerts = dataSource.getAlerts(queryContext);
    const activeAlerts = alerts.filter((a) => a.status === "active");
    return {
      pendingApprovalsCount: events.filter(
        (e) => e.status === "pending_approval"
      ).length,
      activeAlertsCount: activeAlerts.length,
      hasHighAlert: activeAlerts.some((a) => a.severity === "high"),
    };
  }, [queryContext]);

  const value = React.useMemo<DemoReplayContextValue>(
    () => ({
      demoStep,
      setDemoStep,
      stepBack,
      stepForward,
      approvedEventIds,
      acknowledgedAlertIds,
      approveEvent,
      acknowledgeAlert,
      resetDemo,
      queryContext,
      ...liveCounts,
    }),
    [
      demoStep,
      setDemoStep,
      stepBack,
      stepForward,
      approvedEventIds,
      acknowledgedAlertIds,
      approveEvent,
      acknowledgeAlert,
      resetDemo,
      queryContext,
      liveCounts,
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
