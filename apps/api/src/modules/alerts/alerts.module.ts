import { Module } from '@nestjs/common';
import { ForecastEngineModule } from '../forecasts/engine/forecast-engine.module';
import { AlertReadService } from './alert-read.service';
import { AlertWriteService } from './alert-write.service';
import { AlertsController } from './alerts.controller';

@Module({
  imports: [ForecastEngineModule],
  providers: [AlertReadService, AlertWriteService],
  controllers: [AlertsController],
  exports: [AlertReadService, AlertWriteService],
})
export class AlertsModule {}
