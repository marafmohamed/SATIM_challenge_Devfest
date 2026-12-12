import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { DatabaseService } from '../../db/database.service';
import { APP_CHANNELS, type AppChannelId } from '../../db/dataset-mapping';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { TenantIsolationGuard } from '../auth/tenant-isolation.guard';
import { forecastHorizons } from '../forecasts/forecast-read.service';
import { choice, readContext, tenant, uuid } from '../read-context';
import { AlertReadService } from './alert-read.service';
import { AlertWriteService } from './alert-write.service';

function parseList(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === '' || raw === 'all') return undefined;
  const items = String(raw).split(',').map((s) => s.trim()).filter((s) => s && s !== 'all');
  return items.length ? [...new Set(items)] : undefined;
}

@Controller('alerts')
@UseGuards(AuthGuard, TenantIsolationGuard)
export class AlertsController {
  constructor(
    private readonly database: DatabaseService,
    private readonly reads: AlertReadService,
    private readonly writes: AlertWriteService,
  ) {}

  @Get()
  async list(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
    const { scope } = tenant(request);
    const status = query.status === undefined ? undefined : choice(query.status, ['active', 'acknowledged'] as const, 'status');
    const severity = query.severity === undefined ? undefined : choice(query.severity, ['high', 'medium', 'low'] as const, 'severity');
    const horizon = query.horizon === undefined ? undefined : choice(query.horizon, forecastHorizons, 'horizon');
    const eventId = query.eventId === undefined ? undefined : uuid(query.eventId, 'eventId');
    const channels = parseList(query.channels ?? query.channel);
    const bankIds = parseList(query.bankIds);

    if (!scope.isOperator && bankIds?.some((id) => id !== scope.bankId)) {
      throw new ForbiddenException('Cross-tenant bank access is forbidden.');
    }

    const context = readContext(query.demoStep);
    const items = await this.reads.listPeaks(this.database.db, scope, context, {
      status,
      severity,
      horizon,
      channels,
      bankIds,
      eventId,
    });
    return { items, total: items.length, asOf: context.asOf.toISOString() };
  }

  @Get('thresholds')
  thresholds() {
    return this.writes.listThresholds();
  }

  @Put('thresholds/:channel')
  @UseGuards(RolesGuard)
  @Roles('OPERATOR')
  updateThreshold(
    @Req() request: AuthenticatedRequest,
    @Param('channel') channel: string,
    @Body() body: { absoluteVolume?: number; surgePct?: number },
  ) {
    if (!APP_CHANNELS.includes(channel as AppChannelId)) {
      throw new BadRequestException(`Invalid channel: ${channel}`);
    }
    if (typeof body?.absoluteVolume !== 'number' || typeof body?.surgePct !== 'number') {
      throw new BadRequestException('Provide numeric absoluteVolume and surgePct.');
    }
    return this.writes.updateThreshold(tenant(request).user, channel as AppChannelId, {
      absoluteVolume: body.absoluteVolume,
      surgePct: body.surgePct,
    });
  }

  @Post('thresholds/preview')
  @UseGuards(RolesGuard)
  @Roles('OPERATOR')
  previewThreshold(@Body() body: { channel?: string; absoluteVolume?: number; surgePct?: number }) {
    if (!body?.channel || !APP_CHANNELS.includes(body.channel as AppChannelId)) {
      throw new BadRequestException('Provide a valid channel.');
    }
    if (typeof body.absoluteVolume !== 'number' || typeof body.surgePct !== 'number') {
      throw new BadRequestException('Provide numeric absoluteVolume and surgePct.');
    }
    return this.writes.previewThreshold(body.channel as AppChannelId, body.absoluteVolume, body.surgePct);
  }

  @Get('history')
  history(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
    const { scope } = tenant(request);
    const period = choice(query.period ?? '7d', ['24h', '7d', '30d'] as const, 'period');
    const channels = parseList(query.channels ?? query.channel);
    const bankIds = parseList(query.bankIds);
    if (!scope.isOperator && bankIds?.some((id) => id !== scope.bankId)) {
      throw new ForbiddenException('Cross-tenant bank access is forbidden.');
    }
    return this.writes.getHistory(scope, readContext(query.demoStep), { period, channels, bankIds });
  }

  @Patch(':id/ack')
  @UseGuards(RolesGuard)
  @Roles('OPERATOR')
  acknowledge(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.writes.acknowledge(tenant(request).user, uuid(id, 'id'));
  }

  @Get(':id')
  detail(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Query('demoStep') step?: unknown) {
    return this.reads.detail(this.database.db, tenant(request).scope, readContext(step), uuid(id, 'id'));
  }
}
