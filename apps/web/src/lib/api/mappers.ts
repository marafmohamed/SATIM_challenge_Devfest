import type {
  AlertItem,
  AuditActionType,
  AuditLogEntry,
  BankId,
  ChannelId,
  ChannelShare,
  ChannelThreshold,
  DailyTimelinePoint,
  EventCategory,
  EventConfidence,
  EventHistoryEntry,
  EventImpact,
  EventImpactDetail,
  EventItem,
  EventStatus,
  EventVisibility,
  ForecastHorizon,
  ForecastPoint,
  ForecastResponse,
  ModelMetricsResponse,
} from "@/lib/data/types";
import type {
  GeoForecastSnapshot,
  GeoHorizonOption,
  GeoMode,
  WilayaGeoForecast,
} from "@/lib/data/geo-forecast";

const VALID_CHANNELS = new Set<ChannelId>(["cards", "mobile", "internet", "pos", "atm"]);
const VALID_CATEGORIES = new Set<EventCategory>([
  "payday",
  "ramadan",
  "eid",
  "school_start",
  "football_match",
  "housing_deadline",
  "ticket_drop",
  "national_holiday",
  "other",
]);
const VALID_BANKS = new Set<BankId>(["bank_a", "bank_b", "bank_c", "bank_d", "bank_e"]);

function asChannel(ch: string): ChannelId {
  return VALID_CHANNELS.has(ch as ChannelId) ? (ch as ChannelId) : "internet";
}

function asCategory(cat: string): EventCategory {
  return VALID_CATEGORIES.has(cat as EventCategory) ? (cat as EventCategory) : "other";
}

function asBankId(bankId: string | null | undefined): BankId | null {
  if (!bankId) return null;
  return VALID_BANKS.has(bankId as BankId) ? (bankId as BankId) : null;
}

export interface ApiEventDto {
  id: string;
  title: string;
  description?: string;
  category: string;
  startAt: string;
  endAt: string;
  channels: string[];
  expectedImpact: EventImpact;
  confidence: EventConfidence;
  visibility: EventVisibility;
  status: EventStatus;
  bankId: string | null;
  createdBy?: string;
  estimatedLiftPct?: number | null;
  liftRangeLowPct?: number;
  liftRangeHighPct?: number;
  linkedToPeak?: boolean;
  sharedOnly?: boolean;
}

export interface ApiEventHistoryDto {
  id: string;
  action: string;
  actorEmail: string;
  timestamp?: string;
  createdAt?: string;
  comment?: string | null;
}

export function mapApiEventHistory(rows: ApiEventHistoryDto[]): EventHistoryEntry[] {
  return rows.map((row) => {
    const action: EventHistoryEntry["action"] =
      row.action === "approved"
        ? "approved"
        : row.action === "rejected"
          ? "rejected"
          : row.action === "updated"
            ? "updated"
            : row.action === "withdrawn"
              ? "withdrawn"
              : row.action === "forecast_updated"
                ? "forecast_updated"
                : "created";
    return {
      id: row.id,
      action,
      actorEmail: row.actorEmail,
      timestamp: row.timestamp ?? row.createdAt ?? new Date().toISOString(),
      customComment: row.comment ?? undefined,
    };
  });
}

export function mapApiEvent(dto: ApiEventDto, history: EventHistoryEntry[] = []): EventItem {
  const est =
    typeof dto.estimatedLiftPct === "number"
      ? dto.estimatedLiftPct
      : dto.expectedImpact === "high"
        ? 32
        : dto.expectedImpact === "medium"
          ? 18
          : 9;
  const spread = Math.max(4, Math.round(Math.abs(est) * 0.25));

  return {
    id: dto.id,
    titleKey: "",
    descriptionKey: "",
    customTitle: dto.title,
    customDescription: dto.description ?? "",
    category: asCategory(dto.category),
    startAt: dto.startAt,
    endAt: dto.endAt,
    channels: (dto.channels ?? []).map(asChannel),
    expectedImpact: dto.expectedImpact,
    confidence: dto.confidence,
    visibility: dto.visibility,
    status: dto.status,
    bankId: asBankId(dto.bankId),
    createdBy: dto.createdBy ?? "operator@satim.demo",
    estimatedLiftPct: est,
    liftRangeLowPct: dto.liftRangeLowPct ?? Math.round((est - spread) * 10) / 10,
    liftRangeHighPct: dto.liftRangeHighPct ?? Math.round((est + spread) * 10) / 10,
    linkedToPeak: Boolean(dto.linkedToPeak),
    history,
    sharedOnly: Boolean(dto.sharedOnly),
    source: "api",
  };
}

export interface ApiAlertDto {
  id: string;
  type?: string;
  severity: "high" | "medium" | "low";
  horizon: ForecastHorizon;
  channel: string;
  bankId: string | null;
  eventId: string | null;
  eventTitle?: string | null;
  peakAt: string;
  forecastVolume: number;
  thresholdValue: number;
  absoluteThreshold?: number | null;
  surgeThresholdPct?: number | null;
  usualVolume?: number | null;
  lowerBound?: number | null;
  upperBound?: number | null;
  trigger?: "absolute" | "surge" | "both" | null;
  reason?: string;
  suggestedAction?: string;
  /** Channel + event type message key under `alertsData` (server-picked). */
  suggestedActionKey?: string | null;
  peakScore?: number | null;
  status: "active" | "acknowledged";
  acknowledgedBy?: string | null;
  acknowledgedAt?: string | null;
}

function channelActionKey(channel: ChannelId): string {
  switch (channel) {
    case "internet":
      return "internetAction";
    case "mobile":
      return "mobileAction";
    case "atm":
      return "atmAction";
    case "pos":
      return "posAction";
    default:
      return "cardsAction";
  }
}

export function mapApiAlert(dto: ApiAlertDto): AlertItem {
  const channel = asChannel(dto.channel);
  const usual = dto.usualVolume ?? Math.round(dto.thresholdValue * 0.78);
  const surgePct =
    usual > 0
      ? Math.round(((dto.forecastVolume - usual) / usual) * 1000) / 10
      : 28;
  const trigger: AlertItem["trigger"] =
    dto.trigger === "absolute"
      ? "volume"
      : dto.trigger === "surge"
        ? "surge"
        : "both";
  const half = Math.round(dto.forecastVolume * 0.11);

  return {
    id: dto.id,
    type: "expected_volume_peak",
    severity: dto.severity,
    horizon: dto.horizon,
    channel,
    bankId: asBankId(dto.bankId),
    eventId: dto.eventId ?? "",
    eventTitleKey: "aadlTitle",
    customEventTitle: dto.eventTitle ?? undefined,
    peakAt: dto.peakAt,
    forecastVolume: dto.forecastVolume,
    thresholdValue: dto.thresholdValue,
    trigger,
    absoluteThresholdValue: dto.absoluteThreshold ?? dto.thresholdValue,
    surgeThresholdPct: dto.surgeThresholdPct ?? 28,
    surgePct: Math.max(0, surgePct),
    lowerBound: dto.lowerBound ?? Math.max(0, dto.forecastVolume - half),
    upperBound: dto.upperBound ?? dto.forecastVolume + half,
    reasonKey: "genericReason",
    suggestedActionKey: dto.suggestedActionKey ?? channelActionKey(channel),
    peakScore: typeof dto.peakScore === "number" ? dto.peakScore : undefined,
    customReason: dto.reason,
    customSuggestedAction: dto.suggestedAction,
    status: dto.status,
    acknowledgedBy: dto.acknowledgedBy ?? undefined,
    acknowledgedAt: dto.acknowledgedAt ?? undefined,
  };
}

export interface ApiForecastDto {
  provenance?: ForecastResponse["provenance"];
  horizon: ForecastHorizon;
  nowIso?: string;
  asOf?: string;
  thresholdValue: number | null;
  series: Array<{
    timestamp: string;
    actual?: number | null;
    forecast: number | null;
    lowerBound: number | null;
    upperBound: number | null;
    baseline?: number | null;
    usualVolume?: number | null;
    threshold?: number | null;
    isPeak?: boolean;
    thresholdCrossed?: boolean;
    channels?: ForecastResponse["series"][number]["channels"];
    eventId?: string;
    eventIds?: string[];
  }>;
  channelMix?: ChannelShare[];
  summary: {
    totalForecast?: number | null;
    deltaPct?: number | null;
    peakTimestamp?: string | null;
    peakVolume?: number | null;
    peakCount?: number;
    highPeakCount?: number;
    avgUncertaintyPct?: number;
    nextPeakAt?: string;
    nextPeakChannel?: string;
    nextPeakDeltaPct?: number;
  };
}

export function mapApiForecast(dto: ApiForecastDto, fallbackHorizon: ForecastHorizon): ForecastResponse {
  const threshold = dto.thresholdValue ?? 0;
  const series: ForecastPoint[] = (dto.series ?? [])
    .map((pt) => {
      return {
        timestamp: pt.timestamp,
        ...(pt.actual !== null && pt.actual !== undefined ? { actual: pt.actual } : {}),
        forecast: pt.forecast ?? 0,
        forecastAvailable: pt.forecast != null,
        lowerBound: pt.lowerBound ?? 0,
        upperBound: pt.upperBound ?? 0,
        intervalAvailable: pt.lowerBound != null && pt.upperBound != null,
        thresholdCrossed: pt.thresholdCrossed,
        channels: pt.channels,
        ...(pt.baseline !== null && pt.baseline !== undefined
          ? { baseline: pt.baseline }
          : pt.usualVolume !== null && pt.usualVolume !== undefined
            ? { baseline: pt.usualVolume }
            : {}),
        threshold: pt.threshold ?? threshold,
        isPeak: Boolean(pt.isPeak),
        ...(pt.eventId ? { eventId: pt.eventId } : pt.eventIds?.[0] ? { eventId: pt.eventIds[0] } : {}),
      };
    });

  const channelMix: ChannelShare[] = (dto.channelMix ?? []).map((item) => ({
    channel: asChannel(item.channel),
    volume: item.volume,
    sharePct: item.sharePct,
    deltaPct: item.deltaPct,
    hasPeak: Boolean(item.hasPeak),
  }));

  return {
    horizon: dto.horizon ?? fallbackHorizon,
    provenance: dto.provenance,
    totalAvailable: dto.summary?.totalForecast != null,
    nowIso: dto.nowIso ?? dto.asOf ?? new Date().toISOString(),
    thresholdValue: threshold,
    series,
    channelMix,
    summary: {
      totalForecast: dto.summary?.totalForecast ?? 0,
      deltaPct: dto.summary?.deltaPct ?? 0,
      peakTimestamp: dto.summary?.peakTimestamp ?? series[0]?.timestamp ?? new Date().toISOString(),
      peakVolume: dto.summary?.peakVolume ?? 0,
      peakCount: dto.summary?.peakCount ?? series.filter((p) => p.isPeak).length,
      highPeakCount: dto.summary?.highPeakCount ?? 0,
      avgUncertaintyPct: dto.summary?.avgUncertaintyPct ?? 0,
      nextPeakAt: dto.summary?.nextPeakAt,
      nextPeakChannel: dto.summary?.nextPeakChannel ? asChannel(dto.summary.nextPeakChannel) : undefined,
      nextPeakDeltaPct: dto.summary?.nextPeakDeltaPct,
    },
  };
}

export interface ApiEventImpactDto {
  modelVersion?: string | null;
  eventId: string;
  isHypothetical?: boolean;
  primaryChannel: string;
  selectedChannel: string;
  series: ForecastPoint[];
  channelSummaries: EventImpactDetail["channelSummaries"];
  peakComposition: EventImpactDetail["peakComposition"];
  factors: EventImpactDetail["factors"];
}

export function mapApiEventImpact(dto: ApiEventImpactDto, event: EventItem): EventImpactDetail {
  return {
    event,
    primaryChannel: asChannel(dto.primaryChannel),
    selectedChannel: asChannel(dto.selectedChannel),
    series: dto.series ?? [],
    channelSummaries: (dto.channelSummaries ?? []).map((s) => ({
      ...s,
      channel: asChannel(s.channel),
    })),
    peakComposition: dto.peakComposition,
    modelVersion: dto.modelVersion,
    factors: dto.factors ?? [],
    isHypothetical: Boolean(dto.isHypothetical),
  };
}

export interface ApiGeoDto {
  mode: GeoMode;
  horizon: GeoHorizonOption;
  customRange?: { from: string; to: string };
  nowIso: string;
  wilayas: Array<{
    code: string;
    nameEn: string;
    nameFr: string;
    nameAr: string;
    lng: number;
    lat: number;
    isNorth: boolean;
    region: "north" | "highlands" | "south";
    volume: number;
    baselineVolume: number;
    deltaPct: number;
    thresholdVolume: number;
    isPeak: boolean;
    peakSeverity: "high" | "medium" | "none";
    dominantChannel: string;
    topEvent: ApiEventDto | null;
    events: ApiEventDto[];
    channelBreakdown: WilayaGeoForecast["channelBreakdown"];
    sparkline: WilayaGeoForecast["sparkline"];
  }>;
  topSurging: Array<{ code: string }>;
  totalVolume: number;
  peakWilayaCount: number;
  northPeakCount: number;
  minVolume: number;
  maxVolume: number;
}

function geoSuggestedActionKey(
  dominantChannel: ChannelId,
  topEvent: EventItem | null,
  isPeak: boolean
): string {
  if (!isPeak) return "routineMonitoring";
  if (topEvent?.category === "housing_deadline") return "verify3dsFreezeDeploys";
  if (topEvent?.category === "ticket_drop" || topEvent?.category === "football_match") {
    return "verifyGatewayQueue";
  }
  if (dominantChannel === "internet") return "verify3dsFreezeDeploys";
  if (dominantChannel === "mobile") return "checkMobileQueue";
  if (dominantChannel === "atm") return "verifyAtmCashSwitch";
  if (dominantChannel === "pos") return "monitorPosAcquiring";
  return "verifyCardSwitchHeadroom";
}

export function mapApiGeo(dto: ApiGeoDto): GeoForecastSnapshot {
  const wilayas: WilayaGeoForecast[] = (dto.wilayas ?? []).map((w) => {
    const dominantChannel = asChannel(w.dominantChannel);
    const topEvent = w.topEvent ? mapApiEvent(w.topEvent) : null;
    const events = (w.events ?? []).map((e) => mapApiEvent(e));
    return {
      code: w.code,
      nameEn: w.nameEn,
      nameFr: w.nameFr,
      nameAr: w.nameAr,
      lng: w.lng,
      lat: w.lat,
      isNorth: w.isNorth,
      region: w.region,
      volume: w.volume,
      baselineVolume: w.baselineVolume,
      deltaPct: w.deltaPct,
      thresholdVolume: w.thresholdVolume,
      isPeak: w.isPeak,
      peakSeverity: w.peakSeverity,
      dominantChannel,
      topEvent,
      events,
      suggestedActionKey: geoSuggestedActionKey(dominantChannel, topEvent, w.isPeak),
      channelBreakdown: (w.channelBreakdown ?? []).map((cb) => ({
        ...cb,
        channel: asChannel(cb.channel),
      })),
      sparkline: w.sparkline ?? [],
    };
  });

  const byCode = new Map(wilayas.map((w) => [w.code, w]));
  const topSurging = (dto.topSurging ?? [])
    .map((item) => byCode.get(item.code))
    .filter((item): item is WilayaGeoForecast => Boolean(item));

  return {
    mode: dto.mode,
    horizon: dto.horizon,
    customRange: dto.customRange,
    nowIso: dto.nowIso,
    wilayas,
    topSurging: topSurging.length ? topSurging : [...wilayas].sort((a, b) => b.deltaPct - a.deltaPct).slice(0, 5),
    totalVolume: dto.totalVolume,
    peakWilayaCount: dto.peakWilayaCount,
    northPeakCount: dto.northPeakCount,
    minVolume: dto.minVolume,
    maxVolume: dto.maxVolume,
  };
}

export interface ApiAuditDto {
  id: string;
  timestamp: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetLabel: string;
  targetEventId?: string;
  targetChannel?: string;
  bankId: string | null;
  comment?: string;
  beforeValue?: string;
  afterValue?: string;
}

const VALID_AUDIT_ACTIONS = new Set<AuditActionType>([
  "event_created",
  "event_updated",
  "event_approved",
  "event_rejected",
  "event_withdrawn",
  "alert_acknowledged",
  "threshold_updated",
  "forecast_recalculated",
  "user_created",
  "user_updated",
  "user_status_changed",
  "user_deleted",
]);

export function mapApiAudit(dto: ApiAuditDto): AuditLogEntry | null {
  const action: AuditActionType = VALID_AUDIT_ACTIONS.has(dto.action as AuditActionType)
    ? (dto.action as AuditActionType)
    : "threshold_updated";

  const role =
    dto.actorRole === "SATIM_ADMIN" ||
    dto.actorRole === "OPERATOR" ||
    dto.actorRole === "BANK_ADMIN" ||
    dto.actorRole === "BANK_USER" ||
    dto.actorRole === "SYSTEM"
      ? dto.actorRole
      : "SYSTEM";

  return {
    id: dto.id,
    timestamp: dto.timestamp,
    actorEmail: dto.actorEmail,
    actorRole: role,
    action,
    targetLabel: dto.targetLabel,
    targetEventId: dto.targetEventId,
    targetChannel: dto.targetChannel && VALID_CHANNELS.has(dto.targetChannel as ChannelId)
      ? (dto.targetChannel as ChannelId)
      : undefined,
    bankId: asBankId(dto.bankId),
    comment: dto.comment,
    beforeValue: dto.beforeValue,
    afterValue: dto.afterValue,
  };
}

export type ApiThresholdDto = ChannelThreshold;
export type ApiTimelineDto = { asOf: string; items: DailyTimelinePoint[] };
export type ApiMetricsDto = ModelMetricsResponse;
