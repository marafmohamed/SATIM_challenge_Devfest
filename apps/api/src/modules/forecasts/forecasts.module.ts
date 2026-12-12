import { Module } from '@nestjs/common';
import { AlertsModule } from '../alerts/alerts.module';
import { EventsModule } from '../events/events.module';
import { ForecastEngineModule } from './engine/forecast-engine.module';
import { ForecastAnalyticsService } from './forecast-analytics.service';
import { ForecastReadService } from './forecast-read.service';
import { ForecastsController } from './forecasts.controller';
import { GeoForecastService } from './geo-forecast.service';
import { CapacityService } from './capacity.service';

@Module({
  imports: [EventsModule, AlertsModule, ForecastEngineModule],
  controllers: [ForecastsController],
  providers: [ForecastReadService, ForecastAnalyticsService, GeoForecastService, CapacityService],
  exports: [ForecastReadService, ForecastAnalyticsService, GeoForecastService, CapacityService, ForecastEngineModule],
})
export class ForecastsModule {}
