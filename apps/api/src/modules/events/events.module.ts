import { Module } from '@nestjs/common';
import { EventsDeclareSkill } from './events-declare.skill';
import { EventsCreateTool, EventsListTool } from './events.agent-tools';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';

/**
 * Core event calendar & governance. The agent tools and skill declared here
 * are inert unless the agent module is loaded and enabled.
 */
@Module({
  controllers: [EventsController],
  providers: [EventsService, EventsCreateTool, EventsListTool, EventsDeclareSkill],
  exports: [EventsService],
})
export class EventsModule {}
