import { Module } from '@nestjs/common';
import { AlertEvaluatorService } from './alert-evaluator.service';
import { DeterministicFallbackEngine } from './deterministic-fallback.engine';
import { ForecastRefreshService } from './forecast-refresh.service';
import { HttpMlForecastEngine } from './http-ml.engine';

@Module({
  providers: [
    DeterministicFallbackEngine,
    HttpMlForecastEngine,
    AlertEvaluatorService,
    ForecastRefreshService,
  ],
  exports: [
    DeterministicFallbackEngine,
    HttpMlForecastEngine,
    AlertEvaluatorService,
    ForecastRefreshService,
  ],
})
export class ForecastEngineModule {}
