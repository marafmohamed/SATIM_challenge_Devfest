export type ChannelId = "cards" | "mobile" | "internet" | "pos" | "atm";
export type ChannelFilter = "all" | ChannelId;
export type BankId = "bank_a" | "bank_b" | "bank_c" | "bank_d" | "bank_e";
export type BankFilter = "all" | BankId;
export type ForecastHorizon = "1h" | "24h" | "7d";

export type DemoStepId =
  | "day_m7"
  | "day_m6"
  | "day_m5"
  | "day_m1"
  | "event_day";

export interface DemoStepMeta {
  id: DemoStepId;
  order: number;
  nowIso: string;
  hasPeakMarker: boolean;
}

export type EventCategory =
  | "payday"
  | "ramadan"
  | "eid"
  | "school_start"
  | "football_match"
  | "housing_deadline"
  | "ticket_drop"
  | "national_holiday"
  | "other";

export type EventImpact = "low" | "medium" | "high";
export type EventConfidence = "confirmed" | "estimated" | "proposed";
export type EventVisibility = "global" | "org_private";
export type EventStatus =
  | "pending_approval"
  | "approved"
  | "rejected"
  | "org_private"
  | "withdrawn";

export interface EventHistoryEntry {
  id: string;
  action: "created" | "updated" | "approved" | "rejected" | "withdrawn" | "forecast_updated";
  actorEmail: string;
  timestamp: string;
  commentKey?: string;
  customComment?: string;
}

export interface EventItem {
  id: string;
  titleKey: string;
  descriptionKey: string;
  customTitle?: string;
  customDescription?: string;
  category: EventCategory;
  startAt: string;
  endAt: string;
  channels: ChannelId[];
  expectedImpact: EventImpact;
  confidence: EventConfidence;
  visibility: EventVisibility;
  status: EventStatus;
  bankId: BankId | null;
  createdBy: string;
  estimatedLiftPct: number;
  liftRangeLowPct: number;
  liftRangeHighPct: number;
  linkedToPeak: boolean;
  history: EventHistoryEntry[];
  sharedOnly?: boolean;
  /** Set when the event is persisted by the API (e.g. declared by the AI agent). */
  source?: "api";
}

export interface ForecastPoint {
  timestamp: string;
  actual?: number;
  forecast: number;
  lowerBound: number;
  upperBound: number;
  baseline?: number;
  withoutEvent?: number;
  threshold: number;
  thresholdRules?: { absoluteVolume: number; surgeVolume: number; surgePct: number };
  isPeak: boolean;
  thresholdCrossed?: boolean;
  forecastAvailable?: boolean;
  intervalAvailable?: boolean;
  channels?: Record<string, { forecast: number; usual: number; isPeak: boolean }>;
  eventId?: string;
}

export interface ChannelShare {
  channel: ChannelId;
  volume: number;
  sharePct: number;
  deltaPct: number;
  hasPeak: boolean;
}

export interface ForecastSummary {
  totalForecast: number;
  deltaPct: number;
  peakTimestamp: string;
  peakVolume: number;
  peakCount: number;
  highPeakCount: number;
  avgUncertaintyPct: number;
  eventDayAccuracyPct?: number;
  nextPeakAt?: string;
  nextPeakChannel?: ChannelId;
  nextPeakDeltaPct?: number;
}

export interface ForecastProvenance {
  source: "model" | "saved_model" | "fallback" | "mixed" | "replay" | "unavailable";
  issuedAt: string | null;
  modelVersions: string[];
  intervalLevel: number | null;
}

export interface ForecastResponse {
  provenance?: ForecastProvenance;
  status?: "loading" | "unavailable" | "ready" | "stale";
  totalAvailable?: boolean;
  horizon: ForecastHorizon;
  nowIso: string;
  thresholdValue: number;
  series: ForecastPoint[];
  summary: ForecastSummary;
  channelMix: ChannelShare[];
}

export interface DailyTimelinePoint {
  date: string; // YYYY-MM-DD
  timestamp: string;
  actual?: number;
  forecast: number;
  lowerBound: number;
  upperBound: number;
  baseline: number;
  threshold: number;
  isPeak: boolean;
  forecastAvailable?: boolean;
  peakDetected?: "caught" | "missed" | "false_alarm";
  eventId?: string;
}

export interface HorizonMetricRow {
  horizon: ForecastHorizon;
  modelMape: number;
  baselineMape: number;
  peakDetectionRate: number;
  falseAlarmRate: number;
}

export interface ModelMetricsResponse {
  modelName: string;
  baselineName: string;
  mape: number;
  baselineMape: number;
  improvementFactor: number;
  peaksCaught: number;
  peaksTotal: number;
  peakDetectionRate: number;
  falseAlarms: number;
  falseAlarmRate: number;
  lastEvaluatedAt: string;
  byHorizon: HorizonMetricRow[];
  testSeries: DailyTimelinePoint[];
}

export interface DriverFactor {
  id: "event" | "payday_week" | "day_of_week" | "seasonality" | "trend";
  contributionPct: number;
  isPrimaryEvent: boolean;
}

export interface EventImpactChannelSummary {
  channel: ChannelId;
  peakWithEvent: number;
  peakWithoutEvent: number;
  threshold: number;
  hoursAboveThreshold: number;
  crossesThreshold: boolean;
  liftPct: number | null;
  liftRangeLowPct: number | null;
  liftRangeHighPct: number | null;
}

export interface PeakComposition {
  peakTimestamp: string;
  usualVolume: number;
  otherCalendarEffect: number;
  selectedEventLift: number;
  forecastWithEvent: number;
  forecastWithoutEvent: number;
  threshold: number;
  hoursAboveThreshold: number;
}

export interface EventImpactDetail {
  modelVersion?: string | null;
  event: EventItem;
  primaryChannel: ChannelId;
  selectedChannel: ChannelId;
  series: ForecastPoint[];
  channelSummaries: EventImpactChannelSummary[];
  peakComposition: PeakComposition;
  factors: DriverFactor[];
  isHypothetical?: boolean;
}

export type AlertSeverity = "high" | "medium" | "low";
export type AlertStatus = "active" | "acknowledged";
export type AlertTrigger = "volume" | "surge" | "both";

export interface AlertItem {
  id: string;
  type: "expected_volume_peak";
  severity: AlertSeverity;
  horizon: ForecastHorizon;
  channel: ChannelId;
  bankId: BankId | null;
  eventId: string;
  eventTitleKey: string;
  peakAt: string;
  forecastVolume: number;
  thresholdValue: number;
  trigger: AlertTrigger;
  absoluteThresholdValue: number;
  surgeThresholdPct: number;
  surgePct: number;
  lowerBound: number;
  upperBound: number;
  reasonKey: string;
  suggestedActionKey: string;
  /** Peak model score of the alert hour (0–1; API mode only). */
  peakScore?: number;
  customReason?: string;
  customSuggestedAction?: string;
  customEventTitle?: string;
  status: AlertStatus;
  acknowledgedBy?: string;
  acknowledgedAt?: string;
}

export interface ChannelThreshold {
  channel: ChannelId;
  absoluteVolume: number;
  surgePct: number;
  updatedBy: string;
  updatedAt: string;
}

export type AuditActionType =
  | "event_created"
  | "event_updated"
  | "event_approved"
  | "event_rejected"
  | "event_withdrawn"
  | "alert_acknowledged"
  | "threshold_updated"
  | "forecast_recalculated"
  | "user_created"
  | "user_updated"
  | "user_status_changed"
  | "user_deleted";

export type UserAccountStatus = "active" | "disabled";

export interface ManagedUser {
  id: string;
  email: string;
  name: string;
  role: "SATIM_ADMIN" | "OPERATOR" | "BANK_ADMIN" | "BANK_USER";
  status: UserAccountStatus;
  bankId: BankId | null;
  lastLoginAt: string | null;
  createdAt: string;
}

export type NotificationType =
  | "event_submitted"
  | "event_updated"
  | "event_withdrawn"
  | "event_approved"
  | "event_rejected";

export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  eventId: string | null;
  actorEmail: string;
  href: string;
  readAt: string | null;
  createdAt: string;
}

export interface NetworkTrendPoint {
  timestamp: string;
  indexPct: number;
  deltaPct: number;
}

export interface NetworkTrendResponse {
  horizon: ForecastHorizon;
  nowIso: string;
  deltaPct: number;
  horizons: Array<{ horizon: ForecastHorizon; deltaPct: number }>;
  series: NetworkTrendPoint[];
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actorEmail: string;
  actorRole: "SATIM_ADMIN" | "OPERATOR" | "BANK_ADMIN" | "BANK_USER" | "SYSTEM";
  action: AuditActionType;
  targetLabel: string;
  targetEventId?: string;
  targetKey?: string;
  targetChannel?: ChannelId;
  bankId: BankId | null;
  comment?: string;
  commentKey?: string;
  beforeValue?: string;
  afterValue?: string;
}

export interface ThresholdOverride {
  absoluteVolume: number;
  surgePct: number;
  updatedBy: string;
  updatedAt: string;
}

export interface RejectedEventRecord {
  comment: string;
  actorEmail: string;
  timestamp: string;
}

export interface DataQueryContext {
  demoStep: DemoStepId;
  approvedEventIds: string[];
  rejectedEvents?: Record<string, RejectedEventRecord>;
  createdEvents?: EventItem[];
  acknowledgedAlertIds: string[];
  thresholdOverrides?: Partial<Record<ChannelId, ThresholdOverride>>;
  customAuditLogs?: AuditLogEntry[];
  bankId?: BankFilter;
  bankIds?: Array<Exclude<BankFilter, "all">>;
  viewerBankId?: Exclude<BankFilter, "all"> | null;
  channel?: ChannelFilter;
  channels?: ChannelId[];
}

export interface ConsoleDataSource {
  readonly mode: "mock" | "api";
  getOverviewForecast(
    ctx: DataQueryContext,
    horizon: ForecastHorizon
  ): ForecastResponse;
  getTimelineSeries(ctx: DataQueryContext): DailyTimelinePoint[];
  getModelMetrics(
    ctx: DataQueryContext,
    startDate?: string,
    endDate?: string
  ): ModelMetricsResponse;
  getEvents(ctx: DataQueryContext): EventItem[];
  getEventImpact(
    ctx: DataQueryContext,
    eventId: string,
    channel?: ChannelId
  ): EventImpactDetail | null;
  getAlerts(ctx: DataQueryContext): AlertItem[];
  getThresholds(ctx: DataQueryContext): ChannelThreshold[];
  estimateAlertsForThreshold(
    ctx: DataQueryContext,
    channel: ChannelId,
    absoluteVolume: number,
    surgePct: number
  ): number;
  getAuditLogs(ctx: DataQueryContext): AuditLogEntry[];
}
