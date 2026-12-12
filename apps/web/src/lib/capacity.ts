"use client";

import * as React from "react";
import { apiFetch } from "@/lib/api/client";
import { IS_API_MODE } from "@/lib/api/config";
import { API_BASE_URL, requestDemoToken } from "@/lib/demo-accounts";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";

/** Technical load layer (tech-sim-v1): load vs declared capacity; latency and errors are simulated. */
export type RiskLevel = "low" | "medium" | "high";
export type CapacityHorizon = "24h" | "7d";

export interface LoadPoint {
  hour: string;
  volume: number;
  lower: number;
  upper: number;
  effectiveCapacity: number;
  availability: number;
  load: number;
  loadLower: number;
  loadUpper: number;
  pOver: number;
  riskLevel: RiskLevel;
  p95Ms: number;
  techErrorRate: number;
}

export interface LoadSummary {
  maxLoad: number;
  peakHour: string | null;
  maxPOver: number;
  highHours: number;
  mediumHours: number;
  riskLevel: RiskLevel;
  firstRiskyHour: string | null;
}

export interface BankLoadOutlook extends LoadSummary {
  bankId: string;
  bankName: string;
  capacity: number;
  timeToActHours: number | null;
  maintenance: Array<{ eventId: string; title: string; kind: "maintenance" | "incident"; start: string; end: string }>;
  points: LoadPoint[];
}

export interface OpsSuggestion {
  id: string;
  kind: "move_maintenance" | "defer_bill_payments" | "scale_out";
  bankId: string;
  bankName: string;
  params: Record<string, string | number | null>;
  before: LoadSummary;
  after: LoadSummary;
  effective: boolean;
}

export interface CapacityOutlook {
  asOf: string;
  horizon: CapacityHorizon;
  windowStart: string;
  windowEnd: string;
  theta: number;
  isSimulated: true;
  simulatorVersion: string;
  modelVersions: string[];
  banks: BankLoadOutlook[];
  suggestions: OpsSuggestion[];
}

export interface OpsAdviceText {
  headline: string;
  reasoning: string;
  firstCheck: string;
}

type QueryState = { key: string; data: CapacityOutlook | null; error: boolean };

/** GET /forecasts/capacity for the caller's scope (API mode only; null while loading). */
export function useCapacityOutlook(horizon: CapacityHorizon, bankIds?: string[]) {
  const { token } = useDemoSession();
  const { apiRevision, activeReplayStep } = useDemoReplay();
  const path = React.useMemo(() => {
    const params = new URLSearchParams({ horizon });
    if (bankIds?.length) params.set("bankIds", bankIds.join(","));
    if (activeReplayStep) params.set("demoStep", activeReplayStep);
    return `/forecasts/capacity?${params.toString()}`;
  }, [horizon, bankIds, activeReplayStep]);
  const key = `${path}:${apiRevision}`;
  const [state, setState] = React.useState<QueryState | null>(null);

  React.useEffect(() => {
    if (!IS_API_MODE || !token) return;
    const controller = new AbortController();
    apiFetch<CapacityOutlook>(path, { token, signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setState({ key, data, error: false }); })
      .catch(() => { if (!controller.signal.aborted) setState({ key, data: null, error: true }); });
    return () => controller.abort();
  }, [path, key, token]);

  const current = state?.key === key ? state : null;
  return { data: current?.data ?? null, error: current?.error ?? false, loading: IS_API_MODE && !current };
}

/** POST /ai/ops-advice: the 7-day outlook, the simulated options and the AI explanation (or null). */
export async function fetchOpsAdvice(
  request: { locale: string; demoStep?: string },
  { email, token, signal }: { email: string; token: string | null; signal?: AbortSignal },
): Promise<{ outlook: CapacityOutlook; advice: OpsAdviceText | null }> {
  const accessToken = token ?? await requestDemoToken(email, signal);
  const response = await fetch(`${API_BASE_URL}/ai/ops-advice`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(request),
    signal,
  });
  if (!response.ok) throw new Error(`Ops advice unavailable (${response.status})`);
  const result = await response.json() as { outlook?: CapacityOutlook; advice?: OpsAdviceText | null };
  if (!result.outlook) throw new Error("Invalid ops advice");
  return { outlook: result.outlook, advice: result.advice ?? null };
}
