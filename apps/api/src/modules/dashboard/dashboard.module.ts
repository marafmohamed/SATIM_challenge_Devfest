import { Module } from '@nestjs/common';
import { AlertsModule } from '../alerts/alerts.module';
import { EventsModule } from '../events/events.module';
import { ForecastsModule } from '../forecasts/forecasts.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

@Module({
  imports: [AlertsModule, EventsModule, ForecastsModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
