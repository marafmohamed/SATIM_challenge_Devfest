import type { AppBankId, AppChannelId } from '../../../db/dataset-mapping';
import type { EventImpact, EventSourceType, PeakDriver } from '../../../db/schema';

export interface EligibleEngineEvent {
  id: string;
  version: number;
  title: string;
  sourceType: EventSourceType;
  mlEventType: string | null;
  category: string;
  startAt: Date;
  endAt: Date;
  channels: string[];
  scopeRegion: string;
  bankId: string | null;
  expectedImpact: EventImpact;
  confidence: string;
  status: string;
  eligibleAt: Date | null;
}

export interface EngineHistoryPoint {
  hourStart: Date;
  volume: number;
}

export interface EnginePredictRequest {
  bankId: AppBankId;
  channel: AppChannelId;
  bankRegions: string[];
  issuedAt: Date;
  forecastStart: Date;
  horizonHours: number;
  eligibleEvents: EligibleEngineEvent[];
  history: EngineHistoryPoint[];
}

export interface EngineForecastPoint {
  hourStart: Date;
  leadHour: number;
  forecastVolume: number;
  lowerBound: number;
  upperBound: number;
  intervalLevel: number;
  usualVolume: number;
  peakScore: number;
  peakThreshold: number;
  isPeak: boolean;
  peakDrivers: PeakDriver[];
  primaryEventId: string | null;
}

export interface EnginePredictResponse {
  bankId: AppBankId;
  channel: AppChannelId;
  issuedAt: Date;
  forecastStart: Date;
  horizonHours: number;
  modelVersion: string;
  intervalLevel: number;
  points: EngineForecastPoint[];
}

export interface ForecastEnginePort {
  predictSeries(request: EnginePredictRequest): Promise<EnginePredictResponse>;
}
