import { Module } from '@nestjs/common';
import { ForecastEngineModule } from '../forecasts/engine/forecast-engine.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { EventsDeclareSkill } from './events-declare.skill';
import {
  EventFormCloseTool,
  EventFormFillTool,
  EventsCreateTool,
  EventsHistoryTool,
  EventsListTool,
  EventPeakRiskTool,
  EventTimingCheckTool,
} from './events.agent-tools';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';
import { EventReadService } from './event-read.service';
import { EventWriteService } from './event-write.service';

/**
 * Core event calendar & governance. The agent tools and skill declared here
 * are inert unless the agent module is loaded and enabled.
 */
@Module({
  imports: [ForecastEngineModule, NotificationsModule],
  controllers: [EventsController],
  providers: [
    EventReadService,
    EventWriteService,
    EventsService,
    EventsCreateTool,
    EventsListTool,
    EventsHistoryTool,
    EventFormFillTool,
    EventFormCloseTool,
    EventTimingCheckTool,
    EventPeakRiskTool,
    EventsDeclareSkill,
  ],
  exports: [EventsService, EventReadService],
})
export class EventsModule {}
