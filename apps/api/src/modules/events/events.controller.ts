import {
  BadRequestException, Body, Controller, Get, Headers, Param, Patch, Post, Query, Req, UseGuards,
} from '@nestjs/common';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { DatabaseService } from '../../db/database.service';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { TenantIsolationGuard } from '../auth/tenant-isolation.guard';
import { ForecastRefreshService } from '../forecasts/engine/forecast-refresh.service';
import { readContext, tenant, uuid } from '../read-context';
import { EventReadService } from './event-read.service';
import { EventWriteService } from './event-write.service';
import { eventWindow } from './events.service';
import {
  CreateEventSchema, ListEventsQuerySchema, SetEventStatusSchema, TimingCheckSchema,
  type CreateEventInput, type ListEventsQuery, type SetEventStatusInput, type TimingCheckInput,
} from './events.schemas';

@Controller('events')
@UseGuards(AuthGuard, TenantIsolationGuard)
export class EventsController {
  constructor(
    private readonly database: DatabaseService,
    private readonly reads: EventReadService,
    private readonly writes: EventWriteService,
    private readonly forecasts: ForecastRefreshService,
  ) {}

  @Get()
  list(
    @Req() request: AuthenticatedRequest,
    @Query(new ZodValidationPipe(ListEventsQuerySchema)) query: ListEventsQuery,
    @Query('demoStep') step?: unknown,
  ) {
    const { scope } = tenant(request);
    return this.reads.list(this.database.db, scope, readContext(step), { ...query, ...eventWindow(query) });
  }

  @Get(':id/history')
  history(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Query('demoStep') step?: unknown) {
    return this.reads.history(this.database.db, tenant(request).scope, readContext(step), uuid(id, 'id'));
  }

  @Get(':id')
  detail(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Query('demoStep') step?: unknown) {
    return this.reads.detail(this.database.db, tenant(request).scope, readContext(step), uuid(id, 'id'));
  }

  @Post()
  async create(
    @Req() request: AuthenticatedRequest,
    @Body(new ZodValidationPipe(CreateEventSchema)) body: CreateEventInput,
    @Headers('idempotency-key') key?: string,
    @Query('demoStep') step?: unknown,
  ) {
    if (step !== undefined) throw new BadRequestException('Replay phases are read-only.');
    const { event } = await this.writes.declare(tenant(request).user, body, { origin: 'human', key });
    return event;
  }

  /**
   * Hypothetical what-if: would a nearby window carry fewer expected volume peaks?
   * Read-only, never stores a forecast run or raises an alert.
   */
  @Post('timing-check')
  @UseGuards(RolesGuard)
  @Roles('OPERATOR', 'BANK_ADMIN')
  timingCheck(
    @Req() request: AuthenticatedRequest,
    @Body(new ZodValidationPipe(TimingCheckSchema)) body: TimingCheckInput,
  ) {
    const { user, scope } = tenant(request);
    return this.forecasts.checkEventTiming(
      { ...body, startAt: new Date(body.startAt), endAt: new Date(body.endAt) },
      { bankId: user.bankId, isOperator: scope.isOperator },
    );
  }

  @Patch(':id/status')
  review(
    @Req() request: AuthenticatedRequest, @Param('id') id: string,
    @Body(new ZodValidationPipe(SetEventStatusSchema)) body: SetEventStatusInput,
    @Query('demoStep') step?: unknown,
  ) {
    if (step !== undefined) throw new BadRequestException('Replay phases are read-only.');
    const { scope, user } = tenant(request);
    return this.writes.review(scope, user, uuid(id, 'id'), body);
  }

  @Patch(':id')
  update(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreateEventSchema)) body: CreateEventInput,
    @Query('demoStep') step?: unknown,
  ) {
    if (step !== undefined) throw new BadRequestException('Replay phases are read-only.');
    const { scope, user } = tenant(request);
    return this.writes.update(scope, user, uuid(id, 'id'), body);
  }

  @Post(':id/withdraw')
  withdraw(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body?: Record<string, unknown>,
    @Query('demoStep') step?: unknown,
  ) {
    if (step !== undefined) throw new BadRequestException('Replay phases are read-only.');
    const { scope, user } = tenant(request);
    return this.writes.withdraw(scope, user, uuid(id, 'id'), body);
  }
}
