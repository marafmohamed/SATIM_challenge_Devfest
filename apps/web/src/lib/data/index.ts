import { mockDataSource } from "./mock-generator";
import type { AlertItem, ConsoleDataSource, EventItem } from "./types";

/**
 * Decoupled data source switch.
 * Today this serves deterministic mock data matching docs/API_CONTRACT.md.
 * Later, swap in `apiDataSource` when NEXT_PUBLIC_DATA_SOURCE=api without changing page components.
 */
export const dataSource: ConsoleDataSource = mockDataSource;

export function isActiveAlert(alert: AlertItem, nowIso?: string) {
  return alert.status === "active" && (!nowIso || Date.parse(alert.peakAt) + 3_600_000 > Date.parse(nowIso));
}

export function resolveEventTitle(
  event: EventItem,
  tEvents: (key: string) => string
): string {
  return event.customTitle ?? tEvents(event.titleKey);
}

export function resolveEventDescription(
  event: EventItem,
  tEvents: (key: string) => string
): string {
  return event.customDescription ?? tEvents(event.descriptionKey);
}

export * from "./types";
export * from "./geo-forecast";
export { DEMO_STEPS, getDemoStepMeta } from "./mock-generator";
