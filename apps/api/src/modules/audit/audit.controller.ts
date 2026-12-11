import { BadRequestException, Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../db/database.service';
import { auditEntries, banks, events } from '../../db/schema';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { TenantIsolationGuard } from '../auth/tenant-isolation.guard';
import { tenant } from '../read-context';

const UUID_PATTERN = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

function formatJsonSummary(value: Record<string, unknown> | null): string | undefined {
  if (!value) return undefined;
  const entries = Object.entries(value);
  if (entries.length === 0) return undefined;
  return entries.map(([k, v]) => `${k}: ${String(v)}`).join(' · ');
}

@Controller()
@UseGuards(AuthGuard, TenantIsolationGuard)
export class AuditController {
  constructor(private readonly database: DatabaseService) {}

  @Get('audit')
  @UseGuards(RolesGuard)
  @Roles('OPERATOR')
  async listAudit(@Query() query: Record<string, unknown>) {
    const action = typeof query.action === 'string' && query.action && query.action !== 'all'
      ? query.action.trim()
      : undefined;
    const bankId = typeof query.bankId === 'string' && query.bankId && query.bankId !== 'all'
      ? query.bankId.trim()
      : undefined;
    const search = typeof query.search === 'string' && query.search.trim()
      ? `%${query.search.trim()}%`
      : undefined;
    const limitRaw = Number(query.limit ?? 120);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.round(limitRaw)), 500) : 120;
    const beforeId = query.beforeId;
    if (beforeId !== undefined && (typeof beforeId !== 'string' || !UUID_PATTERN.test(beforeId))) {
      throw new BadRequestException('Invalid audit cursor');
    }

    const page = await this.database.db
      .select()
      .from(auditEntries)
      .where(and(
        action ? eq(auditEntries.action, action) : undefined,
        bankId ? eq(auditEntries.bankId, bankId) : undefined,
        search
          ? or(
              ilike(auditEntries.actorEmail, search),
              ilike(auditEntries.comment, search),
              ilike(auditEntries.targetId, search),
              ilike(auditEntries.action, search),
            )
          : undefined,
        beforeId
          ? sql`(${auditEntries.occurredAt}, ${auditEntries.id}) < (
              select anchor.occurred_at, anchor.id
              from ${auditEntries} as anchor
              where anchor.id = ${beforeId}
            )`
          : undefined,
      ))
      .orderBy(desc(auditEntries.occurredAt), desc(auditEntries.id))
      .limit(limit + 1);
    const rows = page.slice(0, limit);

    // Resolve human-readable event titles for event audit targets
    const uuidEventIds = [
      ...new Set(
        rows
          .filter((r) => r.targetType === 'event' && UUID_PATTERN.test(r.targetId))
          .map((r) => r.targetId),
      ),
    ];
    const eventTitleById = new Map<string, string>();
    if (uuidEventIds.length > 0) {
      const evs = await this.database.db
        .select({ id: events.id, title: events.title })
        .from(events)
        .where(inArray(events.id, uuidEventIds));
      for (const e of evs) eventTitleById.set(e.id, e.title);
    }

    const items = rows.map((row) => {
      const targetEventId = row.targetType === 'event' ? row.targetId : undefined;
      const targetChannel = row.targetType === 'threshold'
        ? row.targetId
        : typeof row.after?.channel === 'string'
          ? row.after.channel
          : undefined;
      const targetLabel =
        (targetEventId ? eventTitleById.get(targetEventId) : undefined)
        ?? (typeof row.after?.title === 'string' ? row.after.title : undefined)
        ?? (row.targetType === 'threshold' ? `${row.targetId.toUpperCase()} threshold` : row.targetId);

      return {
        id: row.id,
        timestamp: row.occurredAt.toISOString(),
        actorEmail: row.actorEmail ?? 'system@satim.demo',
        actorRole: row.actorRole ?? 'SYSTEM',
        action: row.action,
        targetType: row.targetType,
        targetId: row.targetId,
        targetLabel,
        targetEventId,
        targetChannel,
        bankId: row.bankId,
        comment: row.comment ?? undefined,
        beforeValue: formatJsonSummary(row.before),
        afterValue: formatJsonSummary(row.after),
      };
    });

    return {
      items,
      total: items.length,
      nextCursor: page.length > limit ? rows[rows.length - 1].id : null,
    };
  }

  @Get('banks')
  async listBanks(@Req() request: AuthenticatedRequest) {
    const { scope } = tenant(request);
    const rows = await this.database.db
      .select()
      .from(banks)
      .where(!scope.isOperator && scope.bankId ? eq(banks.id, scope.bankId) : undefined)
      .orderBy(asc(banks.id));

    return { items: rows };
  }
}
