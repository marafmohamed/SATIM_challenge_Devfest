import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { TenantIsolationGuard } from '../auth/tenant-isolation.guard';
import { EventsService } from './events.service';
import {
  CreateEventSchema,
  ListEventsQuerySchema,
  SetEventStatusSchema,
  type CreateEventInput,
  type ListEventsQuery,
  type SetEventStatusInput,
} from './events.schemas';

/** Event calendar & governance (API_CONTRACT §3). */
@Controller('events')
@UseGuards(AuthGuard, TenantIsolationGuard)
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Get()
  list(
    @Req() request: AuthenticatedRequest,
    @Query(new ZodValidationPipe(ListEventsQuerySchema)) query: ListEventsQuery,
  ) {
    return this.events.list(request.user!, request.tenantScope!, query);
  }

  @Post()
  async create(
    @Req() request: AuthenticatedRequest,
    @Body(new ZodValidationPipe(CreateEventSchema)) body: CreateEventInput,
  ) {
    const { event } = await this.events.create(request.user!, body, { origin: 'human' });
    return event;
  }

  @Patch(':id/status')
  @UseGuards(RolesGuard)
  @Roles('OPERATOR')
  setStatus(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(SetEventStatusSchema)) body: SetEventStatusInput,
  ) {
    return this.events.setStatus(request.user!, id, body);
  }

  @Get(':id/history')
  history(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.events.history(request.user!, id);
  }
}
