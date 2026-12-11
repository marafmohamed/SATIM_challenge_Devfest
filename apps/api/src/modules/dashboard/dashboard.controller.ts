import { Controller, Get, Header, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { TenantIsolationGuard } from '../auth/tenant-isolation.guard';
import { readContext, tenant } from '../read-context';
import { DashboardService } from './dashboard.service';

@Controller('dashboard')
@UseGuards(AuthGuard, TenantIsolationGuard)
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('overview')
  @Header('Cache-Control', 'no-store')
  overview(@Req() request: AuthenticatedRequest, @Query('demoStep') demoStep?: unknown) {
    return this.dashboard.getOverview(tenant(request).scope, readContext(demoStep));
  }
}
