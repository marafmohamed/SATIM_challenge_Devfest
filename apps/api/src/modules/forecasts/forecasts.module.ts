import { Module } from '@nestjs/common';
import { ForecastReadService } from './forecast-read.service';
import { ForecastsController } from './forecasts.controller';
import { EventsModule } from '../events/events.module';
import { AlertsModule } from '../alerts/alerts.module';

@Module({
  providers: [ForecastReadService],
  imports: [EventsModule, AlertsModule],
  controllers: [ForecastsController],
  exports: [ForecastReadService],
})
export class ForecastsModule {}
