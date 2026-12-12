import { API_BASE_URL, requestDemoToken } from "@/lib/demo-accounts";
import { IS_API_MODE } from "@/lib/api/config";
import type { AlertItem } from "@/lib/data";

interface AuthOptions {
  email: string;
  token: string | null;
  signal?: AbortSignal;
}

async function postAi<T>(path: string, body: unknown, { email, token, signal }: AuthOptions): Promise<T> {
  const accessToken = token ?? await requestDemoToken(email, signal);
  const response = await fetch(`${API_BASE_URL}/ai/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw new Error(`AI ${path} unavailable (${response.status})`);
  return await response.json() as T;
}

/**
 * Forecasts page summary. Only the scope and the window on screen are sent:
 * the server reads every number itself (API mode only).
 */
export async function fetchForecastSummary(
  request: {
    locale: string;
    horizon: string;
    from?: string;
    to?: string;
    channels?: string[];
    bankIds?: string[];
    demoStep?: string;
  },
  auth: AuthOptions,
): Promise<string> {
  const result = await postAi<{ summary?: unknown }>("summarize-forecast", request, auth);
  if (typeof result.summary !== "string" || !result.summary.trim()) throw new Error("Invalid forecast summary");
  return result.summary.trim();
}

/**
 * The detection sentence of the alert explanation (same route as the alert
 * detail's "Explain with AI"). Live alerts are read on the server.
 */
export async function fetchAlertDetection(
  alert: AlertItem,
  { locale, demoStep }: { locale: string; demoStep?: string },
  auth: AuthOptions,
): Promise<string> {
  const result = await postAi<{ alertId?: string; explanation?: { detection?: unknown } }>(
    "summarize-alert",
    IS_API_MODE
      ? { alertId: alert.id, locale, demoStep }
      : {
          alertId: alert.id, bankId: alert.bankId, horizon: alert.horizon, locale,
          trigger: alert.trigger, forecastVolume: alert.forecastVolume,
          thresholdValue: alert.thresholdValue, absoluteThresholdValue: alert.absoluteThresholdValue,
          surgePct: alert.surgePct, surgeThresholdPct: alert.surgeThresholdPct,
          lowerBound: alert.lowerBound, upperBound: alert.upperBound,
        },
    auth,
  );
  const detection = result.explanation?.detection;
  if (result.alertId !== alert.id || typeof detection !== "string" || !detection.trim()) {
    throw new Error("Invalid alert explanation");
  }
  return detection.trim();
}

export interface DailyBriefFacts {
  next24h: { peakHours: number; alerts: number; channels: string[]; highest: { at: string; volume: number } | null };
  approvals: { count: number; items: Array<{ id: string; title: string; bankId: string | null; startAt: string }> };
  accuracy: { date: string; hours: number; errorPct: number; baselineErrorPct: number } | null;
  firstCheck: {
    alertId: string; channel: string; bankId: string | null; peakAt: string;
    suggestedActionKey: string; suggestedAction: string; eventTitle: string | null;
  } | null;
}

export const DAILY_BRIEF_SECTIONS = ["next24h", "approvals", "accuracy", "firstCheck"] as const;
export type DailyBriefText = Record<(typeof DAILY_BRIEF_SECTIONS)[number], string>;

/**
 * Overview "Daily brief". The server reads every fact for the caller's own scope;
 * `brief` is the AI wording, or null when the AI is off (the facts still render).
 */
export async function fetchDailyBrief(
  request: { locale: string; demoStep?: string },
  auth: AuthOptions,
): Promise<{ facts: DailyBriefFacts; brief: DailyBriefText | null }> {
  const result = await postAi<{ facts?: DailyBriefFacts; brief?: Partial<DailyBriefText> | null }>("daily-brief", request, auth);
  if (!result.facts?.next24h || !result.facts.approvals) throw new Error("Invalid daily brief");
  const brief = result.brief;
  const complete = brief && DAILY_BRIEF_SECTIONS.every((key) => typeof brief[key] === "string" && brief[key]!.trim());
  return { facts: result.facts, brief: complete ? (brief as DailyBriefText) : null };
}
