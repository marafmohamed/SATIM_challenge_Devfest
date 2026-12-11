import { Controller, Get, Param, Patch, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { TenantIsolationGuard } from '../auth/tenant-isolation.guard';
import { tenant, uuid } from '../read-context';
import { NotificationsService } from './notifications.service';

@Controller('notifications')
@UseGuards(AuthGuard, TenantIsolationGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@Req() request: AuthenticatedRequest, @Query('limit') limit?: string) {
    const parsed = limit ? Number.parseInt(limit, 10) : 30;
    return this.notifications.list(
      tenant(request).scope,
      Number.isFinite(parsed) ? parsed : 30,
    );
  }

  @Patch('read-all')
  markAllRead(@Req() request: AuthenticatedRequest) {
    return this.notifications.markAllRead(tenant(request).scope);
  }

  @Patch(':id/read')
  markRead(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.notifications.markRead(tenant(request).scope, uuid(id, 'id'));
  }
}
