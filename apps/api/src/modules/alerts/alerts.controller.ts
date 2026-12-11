import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { DatabaseService } from '../../db/database.service';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { TenantIsolationGuard } from '../auth/tenant-isolation.guard';
import { choice, readContext, tenant, uuid } from '../read-context';
import { AlertReadService } from './alert-read.service';

@Controller('alerts')
@UseGuards(AuthGuard, TenantIsolationGuard)
export class AlertsController {
  constructor(private readonly database: DatabaseService, private readonly reads: AlertReadService) {}

  @Get()
  async list(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
    const status = query.status === undefined ? undefined : choice(query.status, ['active', 'acknowledged'] as const, 'status');
    const severity = query.severity === undefined ? undefined : choice(query.severity, ['high', 'medium', 'low'] as const, 'severity');
    const eventId = query.eventId === undefined ? undefined : uuid(query.eventId, 'eventId');
    const items = await this.reads.listPeaks(this.database.db, tenant(request).scope, readContext(query.demoStep), {
      status, severity, eventId,
    });
    return { items, total: items.length };
  }

  @Get(':id')
  detail(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Query('demoStep') step?: unknown) {
    return this.reads.detail(this.database.db, tenant(request).scope, readContext(step), uuid(id, 'id'));
  }
}
