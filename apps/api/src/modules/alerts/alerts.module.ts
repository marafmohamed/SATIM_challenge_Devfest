import { Module } from '@nestjs/common';
import { AlertReadService } from './alert-read.service';
import { AlertsController } from './alerts.controller';

@Module({
  providers: [AlertReadService],
  controllers: [AlertsController],
  exports: [AlertReadService],
})
export class AlertsModule {}
