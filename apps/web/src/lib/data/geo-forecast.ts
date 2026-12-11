import wilayasMetaRaw from "@/data/geo/wilayas-meta.json";
import { getDemoStepMeta, mockDataSource } from "./mock-generator";
import type {
  ChannelId,
  DataQueryContext,
  EventItem,
  ForecastHorizon,
} from "./types";

export type GeoMode = "forecast" | "historical";
export type GeoViewMode = "bubble" | "heatmap";
export type GeoHorizonOption = ForecastHorizon | "custom";
export type WilayaRegion = "north" | "highlands" | "south";

export interface GeoDateRange {
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD
}

export interface WilayaMeta {
  code: string;
  nameEn: string;
  nameFr: string;
  nameAr: string;
  lng: number;
  lat: number;
  capitalLng: number;
  capitalLat: number;
  isNorth: boolean;
}

export interface WilayaSparkPoint {
  timestamp: string;
  actual?: number;
  forecast: number;
  lowerBound: number;
  upperBound: number;
  threshold: number;
  isPeak: boolean;
}

export interface WilayaChannelBreakdown {
  channel: ChannelId;
  volume: number;
  sharePct: number;
  deltaPct: number;
  hasPeak: boolean;
}

export interface WilayaGeoForecast {
  code: string;
  nameEn: string;
  nameFr: string;
  nameAr: string;
  lng: number;
  lat: number;
  isNorth: boolean;
  region: WilayaRegion;
  volume: number;
  baselineVolume: number;
  deltaPct: number;
  thresholdVolume: number;
  isPeak: boolean;
  peakSeverity: "high" | "medium" | "none";
  dominantChannel: ChannelId;
  topEvent: EventItem | null;
  events: EventItem[];
  suggestedActionKey: string;
  channelBreakdown: WilayaChannelBreakdown[];
  sparkline: WilayaSparkPoint[];
}

export interface GeoForecastSnapshot {
  mode: GeoMode;
  horizon: GeoHorizonOption;
  customRange?: GeoDateRange;
  nowIso: string;
  wilayas: WilayaGeoForecast[];
  topSurging: WilayaGeoForecast[];
  totalVolume: number;
  peakWilayaCount: number;
  northPeakCount: number;
  minVolume: number;
  maxVolume: number;
}

export const WILAYAS_META: WilayaMeta[] = wilayasMetaRaw as WilayaMeta[];

const ALL_CHANNELS: ChannelId[] = ["cards", "internet", "mobile", "pos", "atm"];

/**
 * Relative synthetic transaction volume weights across Algeria's 58 wilayas.
 * Reflects urban e-payment density (Algiers/Mitidja corridor, Oran, Constantine,
 * Sétif, Annaba, Béjaïa, Tizi Ouzou), regional commercial poles, and Saharan hubs.
 */
const RAW_WILAYA_WEIGHTS: Record<string, number> = {
  "16": 19.6, // Algiers
  "31": 9.4, // Oran
  "25": 6.1, // Constantine
  "19": 5.0, // Sétif
  "09": 4.7, // Blida
  "23": 3.8, // Annaba
  "06": 3.5, // Béjaïa
  "15": 3.3, // Tizi Ouzou
  "35": 3.0, // Boumerdès
  "42": 2.4, // Tipaza
  "05": 2.3, // Batna
  "13": 2.2, // Tlemcen
  "30": 2.1, // Ouargla
  "02": 1.9, // Chlef
  "21": 1.8, // Skikda
  "17": 1.7, // Djelfa
  "22": 1.6, // Sidi Bel Abbès
  "27": 1.5, // Mostaganem
  "07": 1.5, // Biskra
  "28": 1.4, // M'Sila
  "34": 1.4, // Bordj Bou Arréridj
  "26": 1.3, // Médéa
  "14": 1.3, // Tiaret
  "10": 1.2, // Bouira
  "18": 1.2, // Jijel
  "43": 1.1, // Mila
  "44": 1.1, // Aïn Defla
  "47": 1.1, // Ghardaïa
  "39": 1.0, // El Oued
  "48": 1.0, // Relizane
  "12": 0.95, // Tébessa
  "24": 0.9, // Guelma
  "04": 0.9, // Oum El Bouaghi
  "29": 0.88, // Mascara
  "46": 0.82, // Aïn Témouchent
  "36": 0.78, // El Tarf
  "41": 0.75, // Souk Ahras
  "40": 0.74, // Khenchela
  "03": 0.72, // Laghouat
  "20": 0.65, // Saïda
  "38": 0.6, // Tissemsilt
  "55": 0.58, // Touggourt
  "08": 0.54, // Béchar
  "01": 0.46, // Adrar
  "11": 0.44, // Tamanrasset
  "32": 0.4, // El Bayadh
  "45": 0.36, // Naâma
  "51": 0.3, // Ouled Djellal
  "49": 0.28, // El M'Ghair
  "50": 0.26, // El Meniaa
  "33": 0.25, // Illizi
  "37": 0.24, // Tindouf
  "54": 0.22, // Timimoun
  "53": 0.19, // Béni Abbès
  "57": 0.18, // In Salah
  "56": 0.16, // Djanet
  "52": 0.13, // Bordj Badji Mokhtar
  "58": 0.12, // In Guezzam
};

const TOTAL_RAW_WEIGHT = Object.values(RAW_WILAYA_WEIGHTS).reduce(
  (acc, w) => acc + w,
  0
);

/** Regional channel skew multipliers (normalized per wilaya). */
const URBAN_DIGITAL_CODES = new Set([
  "16",
  "09",
  "35",
  "42",
  "31",
  "25",
  "23",
  "06",
  "15",
]);
const RETAIL_POS_CODES = new Set(["19", "34", "47", "13", "05", "39", "22"]);
const ENERGY_SOUTH_CODES = new Set([
  "30",
  "55",
  "33",
  "11",
  "01",
  "08",
  "37",
  "57",
  "56",
  "50",
  "54",
]);

const BASE_CHANNEL_MIX: Record<ChannelId, number> = {
  cards: 0.34,
  internet: 0.27,
  mobile: 0.18,
  pos: 0.13,
  atm: 0.08,
};

function getWilayaChannelWeights(code: string): Record<ChannelId, number> {
  const w: Record<ChannelId, number> = { ...BASE_CHANNEL_MIX };
  if (URBAN_DIGITAL_CODES.has(code)) {
    w.internet *= 1.24;
    w.mobile *= 1.15;
    w.cards *= 1.02;
    w.pos *= 0.86;
    w.atm *= 0.68;
  } else if (RETAIL_POS_CODES.has(code)) {
    w.pos *= 1.38;
    w.cards *= 1.08;
    w.mobile *= 1.04;
    w.internet *= 0.9;
    w.atm *= 0.85;
  } else if (ENERGY_SOUTH_CODES.has(code)) {
    w.atm *= 1.95;
    w.cards *= 1.18;
    w.mobile *= 0.94;
    w.internet *= 0.72;
    w.pos *= 0.78;
  }
  const sum = ALL_CHANNELS.reduce((acc, ch) => acc + w[ch], 0);
  return {
    cards: w.cards / sum,
    internet: w.internet / sum,
    mobile: w.mobile / sum,
    pos: w.pos / sum,
    atm: w.atm / sum,
  };
}

function classifyRegion(meta: WilayaMeta): WilayaRegion {
  if (meta.lat >= 35.4) return "north";
  if (meta.lat >= 32.8) return "highlands";
  return "south";
}

function deterministicNoise(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

/**
 * Spatial event intensity map (0..1+) describing how strongly each calendar event
 * concentrates in specific Algerian wilayas.
 */
const EVENT_WILAYA_AFFINITY: Record<string, Record<string, number>> = {
  // AADL housing installment poles: Greater Algiers belt + major northern metros
  "evt-aadl-dec17": {
    "16": 1.18,
    "09": 1.14,
    "35": 1.05,
    "42": 0.98,
    "31": 0.94,
    "25": 0.86,
    "19": 0.82,
    "23": 0.78,
    "06": 0.68,
    "15": 0.64,
    "13": 0.52,
    "05": 0.48,
    "21": 0.45,
    "02": 0.44,
    "27": 0.42,
    "34": 0.4,
  },
  // Monthly salary payout: nationwide lift, heaviest in administrative & energy payroll hubs
  "evt-payday-dec20": {
    "16": 0.95,
    "31": 0.88,
    "25": 0.84,
    "30": 1.12, // Hassi Messaoud / Ouargla energy payroll
    "19": 0.78,
    "23": 0.74,
    "05": 0.72,
    "09": 0.7,
    "07": 0.66,
    "13": 0.64,
    "55": 0.78,
    "33": 0.82,
    "11": 0.68,
    "47": 0.62,
  },
  // Algeria vs Egypt match: stadium & urban digital ticketing surge
  "evt-match-dec22": {
    "16": 1.1,
    "09": 0.92,
    "15": 0.95,
    "31": 0.98,
    "25": 0.85,
    "23": 0.76,
    "06": 0.74,
    "19": 0.7,
    "35": 0.68,
    "42": 0.64,
  },
};

function eventAffinityForWilaya(event: EventItem, code: string): number {
  const customMap = EVENT_WILAYA_AFFINITY[event.id];
  if (customMap) {
    if (customMap[code] !== undefined) return customMap[code];
    // Payday is nationwide with mild baseline lift everywhere
    if (event.category === "payday") return 0.34;
    if (event.category === "housing_deadline") return 0.14;
    return 0.16;
  }
  if (event.category === "payday" || event.category === "national_holiday") {
    return URBAN_DIGITAL_CODES.has(code) ? 0.82 : 0.48;
  }
  if (event.category === "housing_deadline") {
    return URBAN_DIGITAL_CODES.has(code) ? 0.9 : 0.2;
  }
  return URBAN_DIGITAL_CODES.has(code) ? 0.7 : 0.28;
}

function resolveSuggestedActionKey(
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

function resolveActiveChannels(ctx: DataQueryContext): ChannelId[] {
  if (ctx.channels && ctx.channels.length > 0) return ctx.channels;
  if (ctx.channel && ctx.channel !== "all") return [ctx.channel];
  return ALL_CHANNELS;
}

export function getWilayaName(meta: Pick<WilayaMeta, "nameEn" | "nameFr">, locale: string): string {
  return locale === "fr" ? meta.nameFr : meta.nameEn;
}

export function getGeoForecast(
  ctx: DataQueryContext,
  options: {
    mode: GeoMode;
    horizon: GeoHorizonOption;
    customRange?: GeoDateRange;
  }
): GeoForecastSnapshot {
  const { mode, customRange } = options;
  // Forecast mode is strictly capped to 1h | 24h | 7d (max +7 days)
  const effectiveHorizon: GeoHorizonOption =
    mode === "forecast" && options.horizon === "custom" ? "7d" : options.horizon;
  const isCustomHistorical =
    mode === "historical" &&
    effectiveHorizon === "custom" &&
    Boolean(customRange?.from && customRange?.to);

  const stepMeta = getDemoStepMeta(ctx.demoStep);
  const nowIso = stepMeta.nowIso;
  const nowMs = Date.parse(nowIso);

  const baseHorizon: ForecastHorizon =
    effectiveHorizon === "custom" ? "7d" : effectiveHorizon;

  // Anchor total volume directly to the existing forecast / timeline engine
  const overview = mockDataSource.getOverviewForecast(ctx, baseHorizon);
  const futurePoints = overview.series.filter((p) => p.actual === undefined);
  const pastPoints = overview.series.filter((p) => p.actual !== undefined);

  const fullTimeline = isCustomHistorical
    ? mockDataSource.getTimelineSeries(ctx)
    : [];
  const customSlice = isCustomHistorical
    ? fullTimeline.filter(
        (pt) =>
          pt.actual !== undefined &&
          pt.date >= customRange!.from &&
          pt.date <= customRange!.to
      )
    : [];

  const customDays = Math.max(1, customSlice.length);
  const horizonScaleHours = isCustomHistorical
    ? customDays * 24
    : baseHorizon === "1h"
      ? 1
      : baseHorizon === "24h"
        ? 24
        : 168;

  const networkFutureTotal =
    futurePoints.length > 0
      ? futurePoints.reduce((acc, p) => acc + p.forecast, 0)
      : Math.round(overview.summary.totalForecast);
  const networkPastTotal = isCustomHistorical
    ? customSlice.reduce((acc, p) => acc + (p.actual ?? p.forecast), 0) ||
      Math.round(networkFutureTotal * (customDays / 7))
    : pastPoints.length > 0
      ? pastPoints.reduce((acc, p) => acc + (p.actual ?? p.forecast), 0)
      : Math.round(networkFutureTotal * 0.91);

  const networkTotal =
    mode === "forecast"
      ? Math.max(120_000, networkFutureTotal)
      : Math.max(110_000, networkPastTotal);

  const activeChannels = resolveActiveChannels(ctx);
  const activeChannelSet = new Set(activeChannels);
  const allEvents = mockDataSource
    .getEvents({ ...ctx, channel: "all", channels: undefined })
    .filter((e) => !e.sharedOnly);

  // Events overlapping the active forecast or historical window
  const windowEndMs = isCustomHistorical
    ? Date.parse(`${customRange!.to}T23:59:59Z`)
    : nowMs + horizonScaleHours * 3_600_000;
  const windowStartMs = isCustomHistorical
    ? Date.parse(`${customRange!.from}T00:00:00Z`)
    : nowMs - horizonScaleHours * 3_600_000;

  const relevantEvents = allEvents.filter((evt) => {
    if (evt.status === "rejected") return false;
    const s = Date.parse(evt.startAt);
    const e = Date.parse(evt.endAt);
    if (mode === "forecast") {
      const isActiveStatus =
        evt.status === "approved" || evt.status === "org_private";
      if (!isActiveStatus) return false;
      const effectiveEnd = Math.max(windowEndMs, nowMs + 36 * 3_600_000);
      return e >= nowMs && s <= effectiveEnd;
    }
    if (isCustomHistorical) {
      return s <= windowEndMs && e >= windowStartMs;
    }
    // Historical preset: past events within trailing 30d window
    return s <= nowMs && e >= Math.min(windowStartMs, nowMs - 30 * 86_400_000);
  });

  const customRangeSeedOffset = isCustomHistorical
    ? Array.from(`${customRange!.from}${customRange!.to}`).reduce(
        (acc, ch) => acc + ch.charCodeAt(0),
        0
      ) % 97
    : 0;

  // Historical baseline surges per wilaya so Historical mode tells a genuine story
  const HISTORICAL_SURGE_MAP: Record<string, number> = {
    "16": 26,
    "31": 24,
    "19": 28,
    "25": 21,
    "30": 31, // Energy payroll historical peak
    "09": 18,
    "23": 16,
    "06": 19,
    "47": 23,
    "05": 15,
  };

  const wilayas: WilayaGeoForecast[] = WILAYAS_META.map((meta) => {
    const codeNum = Number(meta.code);
    const baseWeight = (RAW_WILAYA_WEIGHTS[meta.code] ?? 0.2) / TOTAL_RAW_WEIGHT;
    const chWeights = getWilayaChannelWeights(meta.code);

    // Adjust weight when user filters down to specific channels so geographic mix responds!
    const selectedChannelMass = activeChannels.reduce(
      (acc, ch) => acc + chWeights[ch],
      0
    );
    const baselineChannelMass = activeChannels.reduce(
      (acc, ch) => acc + BASE_CHANNEL_MIX[ch],
      0
    );
    const channelTilt =
      baselineChannelMass > 0 ? selectedChannelMass / baselineChannelMass : 1;

    const baselineVolume = Math.max(
      120,
      Math.round(networkTotal * baseWeight * channelTilt * 0.92)
    );

    // Evaluate event lifts for this wilaya & active channels
    let eventLiftPct = 0;
    const matchedEvents: Array<{ event: EventItem; lift: number }> = [];

    for (const evt of relevantEvents) {
      const overlapsChannel = evt.channels.some((c) => activeChannelSet.has(c));
      if (!overlapsChannel) continue;
      const affinity = eventAffinityForWilaya(evt, meta.code);
      if (affinity < 0.2) continue;

      // Horizon attenuation: AADL is centered on Dec 17 (within 24h at day_m1, within 7d at day_m5)
      const distHours = Math.max(0, (Date.parse(evt.startAt) - nowMs) / 3_600_000);
      let horizonFactor = 1;
      if (mode === "forecast") {
        if (baseHorizon === "1h") {
          horizonFactor = distHours <= 28 ? 0.92 : 0.45;
        } else if (baseHorizon === "24h") {
          horizonFactor = distHours <= 36 ? 1.0 : 0.55;
        } else {
          horizonFactor = 0.94;
        }
      } else {
        horizonFactor = isCustomHistorical ? 0.85 : 0.72;
      }

      const channelBoost =
        evt.channels.filter((c) => activeChannelSet.has(c)).length /
        Math.max(1, activeChannels.length);
      const lift =
        evt.estimatedLiftPct *
        affinity *
        horizonFactor *
        (0.55 + 0.45 * channelBoost);

      if (lift >= 4.5) {
        matchedEvents.push({ event: evt, lift });
        eventLiftPct += lift;
      }
    }

    matchedEvents.sort((a, b) => b.lift - a.lift);
    const topEvent = matchedEvents[0]?.event ?? null;

    // Small deterministic organic regional variation (-6% .. +9%)
    const seed =
      codeNum * 31 +
      stepMeta.order * 17 +
      (mode === "forecast" ? 7 : 101) +
      horizonScaleHours +
      customRangeSeedOffset;
    const organicPct = deterministicNoise(seed) * 6.5 + (meta.isNorth ? 2.2 : -1.2);

    let deltaPct: number;
    if (mode === "forecast") {
      deltaPct = Math.round(organicPct + Math.min(48, eventLiftPct));
    } else {
      const histBase = HISTORICAL_SURGE_MAP[meta.code] ?? 0;
      const histMod = isCustomHistorical
        ? 0.88 + deterministicNoise(seed + 5) * 0.14
        : baseHorizon === "1h"
          ? 0.85
          : baseHorizon === "24h"
            ? 1.0
            : 0.92;
      deltaPct = Math.round(organicPct + histBase * histMod + eventLiftPct * 0.28);
    }

    const volume = Math.max(
      100,
      Math.round(baselineVolume * (1 + deltaPct / 100))
    );

    // Threshold: ~+22% above seasonal baseline (slightly tighter for high-density northern hubs)
    const thresholdMultiplier = URBAN_DIGITAL_CODES.has(meta.code) ? 1.22 : 1.25;
    const thresholdVolume = Math.round(baselineVolume * thresholdMultiplier);
    const isPeak = volume >= thresholdVolume && deltaPct >= 22;
    const peakSeverity: "high" | "medium" | "none" = !isPeak
      ? "none"
      : deltaPct >= 30 || (URBAN_DIGITAL_CODES.has(meta.code) && deltaPct >= 25)
        ? "high"
        : "medium";

    // Build 5-channel breakdown for the Wilaya detail drawer
    const rawChannelVols = ALL_CHANNELS.map((ch) => {
      let chLift = 1;
      if (topEvent && topEvent.channels.includes(ch)) {
        chLift += Math.max(0.08, (deltaPct / 100) * 1.15);
      } else {
        chLift += (deltaPct / 100) * 0.45;
      }
      const chNoise = 1 + deterministicNoise(seed + ALL_CHANNELS.indexOf(ch) * 13) * 0.06;
      return {
        channel: ch,
        raw: chWeights[ch] * chLift * chNoise,
        chDelta: Math.round((chLift - 1) * 100),
      };
    });

    const rawChSum = rawChannelVols.reduce((acc, item) => acc + item.raw, 0);
    const channelBreakdown: WilayaChannelBreakdown[] = rawChannelVols
      .map((item) => {
        const sharePct = Math.round((item.raw / rawChSum) * 100);
        const chVol = Math.round((item.raw / rawChSum) * volume);
        const chPeak =
          isPeak &&
          (topEvent ? topEvent.channels.includes(item.channel) : item.chDelta >= 22);
        return {
          channel: item.channel,
          volume: chVol,
          sharePct,
          deltaPct: item.chDelta,
          hasPeak: chPeak,
        };
      })
      .sort((a, b) => b.volume - a.volume);

    const dominantChannel =
      channelBreakdown.find((c) => c.hasPeak)?.channel ??
      channelBreakdown[0]?.channel ??
      "internet";

    const suggestedActionKey = resolveSuggestedActionKey(
      dominantChannel,
      topEvent,
      isPeak
    );

    // Build sparkline: custom historical samples real timeline dates; standard modes show 24-pt around Now
    const sparkPoints: WilayaSparkPoint[] = [];
    if (isCustomHistorical && customSlice.length > 0) {
      const maxPts = 24;
      const stride = Math.max(1, Math.ceil(customSlice.length / maxPts));
      const sampled = customSlice.filter((_, idx) => idx % stride === 0);
      if (
        sampled[sampled.length - 1] !== customSlice[customSlice.length - 1]
      ) {
        sampled.push(customSlice[customSlice.length - 1]);
      }
      const scaleToWilaya = baseWeight * channelTilt;
      const perDayThreshold = Math.max(
        20,
        Math.round((thresholdVolume / Math.max(1, customDays)))
      );
      for (let i = 0; i < sampled.length; i++) {
        const pt = sampled[i];
        const localVar = 1 + deterministicNoise(seed + i * 11) * 0.06;
        const obs = Math.max(
          10,
          Math.round((pt.actual ?? pt.forecast) * scaleToWilaya * localVar)
        );
        const fc = Math.max(
          10,
          Math.round(pt.forecast * scaleToWilaya * localVar)
        );
        const band = Math.max(8, Math.round(fc * 0.08));
        sparkPoints.push({
          timestamp: pt.timestamp,
          actual: obs,
          forecast: fc,
          lowerBound: Math.max(5, fc - band),
          upperBound: fc + band,
          threshold: perDayThreshold,
          isPeak: obs >= perDayThreshold,
        });
      }
    } else {
      const stepMs =
        baseHorizon === "1h"
          ? 15 * 60_000
          : baseHorizon === "24h"
            ? 2 * 3_600_000
            : 12 * 3_600_000;
      const perStepBase = Math.max(20, Math.round(baselineVolume / 12));
      const perStepThreshold = Math.round(perStepBase * thresholdMultiplier);

      for (let i = -11; i <= 12; i++) {
        const ts = new Date(nowMs + i * stepMs).toISOString();
        const hourOfDay = new Date(ts).getUTCHours();
        const diurnal =
          0.72 + 0.34 * Math.sin(((hourOfDay - 7) / 24) * Math.PI * 2);
        const localNoise = deterministicNoise(seed + i * 7) * 0.05;

        let crestBoost = 0;
        if (mode === "forecast" && i > 0) {
          const dist = (i - 6) / 3.2;
          crestBoost =
            Math.max(0, deltaPct / 100) * Math.exp(-0.5 * dist * dist) * 1.35;
        } else if (mode === "historical" && i <= 0) {
          const dist = (i + 5) / 3.0;
          crestBoost =
            Math.max(0, deltaPct / 100) * Math.exp(-0.5 * dist * dist) * 1.25;
        }

        const forecastVal = Math.max(
          10,
          Math.round(perStepBase * diurnal * (1 + crestBoost + localNoise * 0.6))
        );
        const bandWidth = Math.max(
          8,
          Math.round(forecastVal * (i > 0 ? 0.09 + i * 0.005 : 0.06))
        );
        const actualVal =
          i <= 0
            ? Math.max(
                10,
                Math.round(
                  forecastVal * (1 + deterministicNoise(seed + i * 19) * 0.045)
                )
              )
            : undefined;

        sparkPoints.push({
          timestamp: ts,
          actual: actualVal,
          forecast: forecastVal,
          lowerBound: Math.max(5, forecastVal - bandWidth),
          upperBound: forecastVal + bandWidth,
          threshold: perStepThreshold,
          isPeak: (actualVal ?? forecastVal) >= perStepThreshold,
        });
      }
    }

    return {
      code: meta.code,
      nameEn: meta.nameEn,
      nameFr: meta.nameFr,
      nameAr: meta.nameAr,
      lng: meta.lng,
      lat: meta.lat,
      isNorth: meta.isNorth,
      region: classifyRegion(meta),
      volume,
      baselineVolume,
      deltaPct,
      thresholdVolume,
      isPeak,
      peakSeverity,
      dominantChannel,
      topEvent,
      events: matchedEvents.map((m) => m.event),
      suggestedActionKey,
      channelBreakdown,
      sparkline: sparkPoints,
    };
  });

  const totalVolume = wilayas.reduce((acc, w) => acc + w.volume, 0);
  const peakWilayaCount = wilayas.filter((w) => w.isPeak).length;
  const northPeakCount = wilayas.filter((w) => w.isPeak && w.isNorth).length;
  const volumes = wilayas.map((w) => w.volume);
  const minVolume = Math.min(...volumes);
  const maxVolume = Math.max(...volumes);

  // Top 5 Surging Wilayas: prioritize expected peaks first, then highest deltaPct, then volume
  const topSurging = [...wilayas]
    .sort((a, b) => {
      if (a.isPeak !== b.isPeak) return a.isPeak ? -1 : 1;
      if (b.deltaPct !== a.deltaPct) return b.deltaPct - a.deltaPct;
      return b.volume - a.volume;
    })
    .slice(0, 5);

  return {
    mode,
    horizon: effectiveHorizon,
    customRange: isCustomHistorical ? customRange : undefined,
    nowIso,
    wilayas,
    topSurging,
    totalVolume,
    peakWilayaCount,
    northPeakCount,
    minVolume,
    maxVolume,
  };
}
