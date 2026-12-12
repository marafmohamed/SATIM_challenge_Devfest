import { Injectable, Logger } from '@nestjs/common';
import {
  APP_TO_DATASET_BANK,
  APP_TO_DATASET_CHANNEL,
} from '../../../db/dataset-mapping';
import { DeterministicFallbackEngine } from './deterministic-fallback.engine';
import type {
  EnginePredictRequest,
  EnginePredictResponse,
  ForecastEnginePort,
} from './forecast-engine.port';

interface RawMlForecastRow {
  timestamp_hour: string;
  lead_hour?: number;
  forecast_tx_count: number;
  lower_tx_count: number;
  upper_tx_count: number;
  interval_level?: number;
  usual_tx_count?: number;
  peak_score?: number;
  peak_threshold?: number;
  is_peak?: boolean;
  peak_drivers?: Array<{ name: string; points: number }>;
}

interface RawMlResponse {
  model_version?: string;
  forecasts?: RawMlForecastRow[];
}

/**
 * Adapter for the Python ML engine (count-v2 + peak-v2 per docs/BACKEND_DASHBOARD_HANDOFF.md).
 * Active when ML_ENGINE_MODE=http and ML_SERVICE_URL is reachable; gracefully falls back to
 * DeterministicFallbackEngine otherwise so demos never break.
 */
@Injectable()
export class HttpMlForecastEngine implements ForecastEnginePort {
  private readonly logger = new Logger(HttpMlForecastEngine.name);

  modelAvailable: boolean | null = process.env.ML_ENGINE_MODE?.trim().toLowerCase() === 'http' ? null : false;

  async checkAvailability(): Promise<boolean> {
    const baseUrl = process.env.ML_SERVICE_URL?.trim();
    if ((process.env.ML_ENGINE_MODE ?? 'fallback').trim().toLowerCase() !== 'http' || !baseUrl) {
      return this.modelAvailable = false;
    }
    try {
      const response = await fetch(`${baseUrl.replace(/\/$/, '')}/health`, { signal: AbortSignal.timeout(3000) });
      const health = response.ok ? await response.json() as { modelLoaded?: boolean } : null;
      return this.modelAvailable = health?.modelLoaded === true;
    } catch {
      return this.modelAvailable = false;
    }
  }

  constructor(private readonly fallback: DeterministicFallbackEngine) {}

  async predictSeries(request: EnginePredictRequest): Promise<EnginePredictResponse> {
    const mode = (process.env.ML_ENGINE_MODE ?? 'fallback').trim().toLowerCase();
    const baseUrl = process.env.ML_SERVICE_URL?.trim();

    if (mode !== 'http' || !baseUrl) {
      return this.fallback.predictSeries(request);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Number(process.env.ML_REQUEST_TIMEOUT_MS ?? 25000));

    try {
      const payload = {
        bank_id: APP_TO_DATASET_BANK[request.bankId],
        channel: APP_TO_DATASET_CHANNEL[request.channel],
        issued_at: request.issuedAt.toISOString(),
        forecast_start: request.forecastStart.toISOString(),
        horizon_hours: request.horizonHours,
        eligible_events: request.eligibleEvents.map((ev) => ({
          id: ev.id,
          version: ev.version,
          title: ev.title,
          source: ev.sourceType,
          type: ev.mlEventType ?? ev.category,
          confidence: ev.confidence,
          start: ev.startAt.toISOString(),
          end: ev.endAt.toISOString(),
          channels: ev.channels.map((ch) => APP_TO_DATASET_CHANNEL[ch as keyof typeof APP_TO_DATASET_CHANNEL] ?? ch),
          scope: ev.scopeRegion,
          bank_id: ev.bankId ? APP_TO_DATASET_BANK[ev.bankId as keyof typeof APP_TO_DATASET_BANK] : null,
          impact: ev.expectedImpact === 'high' ? 3 : ev.expectedImpact === 'medium' ? 2 : 1,
          status: ev.status,
          eligible_at: ev.eligibleAt?.toISOString() ?? null,
        })),
      };

      const res = await fetch(`${baseUrl.replace(/\/$/, '')}/predict`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new Error(`ML service returned HTTP ${res.status}`);
      }

      const data = (await res.json()) as RawMlResponse;
      if (!Array.isArray(data.forecasts) || data.forecasts.length !== request.horizonHours
        || !data.model_version || data.forecasts.some((row, index) =>
          Date.parse(row.timestamp_hour) !== +request.forecastStart + index * 3_600_000
          || ![row.forecast_tx_count, row.lower_tx_count, row.upper_tx_count].every(Number.isFinite))) {
        throw new Error('Incomplete or invalid model forecast');
      }

      const points = data.forecasts.map((row, idx) => {
        const forecastVolume = Math.max(0, Math.round(row.forecast_tx_count));
        const lowerBound = Math.max(0, Math.min(forecastVolume, Math.round(row.lower_tx_count)));
        const upperBound = Math.max(forecastVolume, Math.round(row.upper_tx_count));
        const peakScore = row.peak_score ?? (row.is_peak ? 0.8 : 0.05);
        return {
          hourStart: new Date(row.timestamp_hour),
          leadHour: row.lead_hour ?? idx + 1,
          forecastVolume,
          lowerBound,
          upperBound,
          intervalLevel: row.interval_level ?? 0.8,
          usualVolume: Math.max(0, Math.round(row.usual_tx_count ?? forecastVolume)),
          peakScore,
          peakThreshold: row.peak_threshold ?? 0.3,
          isPeak: Boolean(row.is_peak),
          peakDrivers: row.peak_drivers ?? [],
          primaryEventId: null,
        };
      });

      const modelVersion = data.model_version;
      this.modelAvailable = true;
      this.logger.log(
        `ML ${modelVersion} scored ${request.bankId}/${request.channel} (${points.length}h, ${request.eligibleEvents.length} events)`,
      );

      return {
        bankId: request.bankId,
        channel: request.channel,
        issuedAt: request.issuedAt,
        forecastStart: request.forecastStart,
        horizonHours: request.horizonHours,
        modelVersion,
        intervalLevel: points[0]?.intervalLevel ?? 0.8,
        points,
      };
    } catch (err) {
      this.modelAvailable = false;
      this.logger.warn(
        `ML service call failed for ${request.bankId}/${request.channel}, using fallback engine: ${(err as Error).message}`,
      );
      return this.fallback.predictSeries(request);
    } finally {
      clearTimeout(timeout);
    }
  }
}
