import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { and, asc, count, desc, eq, gte, ilike, inArray, isNull, lte, or } from 'drizzle-orm';
import { DatabaseService } from '../../db/database.service';
import { auditEntries, banks, events, users, type UserRole } from '../../db/schema';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { TenantIsolationGuard } from '../auth/tenant-isolation.guard';
import { tenant } from '../read-context';

function formatJsonSummary(value: Record<string, unknown> | null): string | undefined {
  if (!value) return undefined;
  const entries = Object.entries(value).filter(([, v]) => v !== null && v !== undefined);
  if (entries.length === 0) return undefined;
  return entries.map(([k, v]) => `${k}: ${String(v)}`).join(' · ');
}

function parseBoundaryDate(raw: unknown, endOfDay: boolean): Date | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const suffix = endOfDay ? 'T23:59:59.999+01:00' : 'T00:00:00.000+01:00';
    const parsed = new Date(`${trimmed}${suffix}`);
    return Number.isFinite(parsed.getTime()) ? parsed : undefined;
  }
  const parsed = new Date(trimmed);
  return Number.isFinite(parsed.getTime()) ? parsed : undefined;
}

@Controller()
@UseGuards(AuthGuard, TenantIsolationGuard)
export class AuditController {
  constructor(private readonly database: DatabaseService) {}

  @Get('audit')
  @UseGuards(RolesGuard)
  @Roles('SATIM_ADMIN', 'OPERATOR', 'BANK_ADMIN')
  async listAudit(
    @Req() request: AuthenticatedRequest,
    @Query() query: Record<string, unknown>,
  ) {
    const { scope } = tenant(request);
    const action = typeof query.action === 'string' && query.action && query.action !== 'all'
      ? query.action.trim()
      : undefined;
    const actorRole = typeof query.actorRole === 'string' && query.actorRole && query.actorRole !== 'all'
      ? query.actorRole.trim()
      : undefined;

    // BANK_ADMIN is strictly pinned to their own bank's audit entries
    const bankId = scope.isOperator
      ? typeof query.bankId === 'string' && query.bankId && query.bankId !== 'all'
        ? query.bankId.trim()
        : undefined
      : scope.bankId ?? undefined;

    const search = typeof query.search === 'string' && query.search.trim()
      ? `%${query.search.trim()}%`
      : undefined;
    const from = parseBoundaryDate(query.from, false);
    const to = parseBoundaryDate(query.to, true);

    const hasPaging = query.page !== undefined || query.pageSize !== undefined;
    const page = hasPaging ? Math.max(1, Math.round(Number(query.page ?? 1) || 1)) : 1;
    const pageSize = hasPaging
      ? Math.min(Math.max(1, Math.round(Number(query.pageSize ?? 20) || 20)), 200)
      : Math.min(Math.max(1, Math.round(Number(query.limit ?? 200) || 200)), 500);

    const VALID_ACTOR_ROLES: UserRole[] = ['SATIM_ADMIN', 'OPERATOR', 'BANK_ADMIN', 'BANK_USER'];
    const actorRoleCondition = actorRole === 'SYSTEM'
      ? isNull(auditEntries.actorRole)
      : actorRole && VALID_ACTOR_ROLES.includes(actorRole as UserRole)
        ? eq(auditEntries.actorRole, actorRole as UserRole)
        : undefined;

    const where = and(
      action ? eq(auditEntries.action, action) : undefined,
      actorRoleCondition,
      bankId ? eq(auditEntries.bankId, bankId) : undefined,
      from ? gte(auditEntries.occurredAt, from) : undefined,
      to ? lte(auditEntries.occurredAt, to) : undefined,
      search
        ? or(
            ilike(auditEntries.actorEmail, search),
            ilike(auditEntries.comment, search),
            ilike(auditEntries.targetId, search),
            ilike(auditEntries.action, search),
          )
        : undefined,
    );

    const [totalRow] = await this.database.db
      .select({ total: count() })
      .from(auditEntries)
      .where(where);

    const rows = await this.database.db
      .select()
      .from(auditEntries)
      .where(where)
      .orderBy(desc(auditEntries.occurredAt), desc(auditEntries.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize);

    // Resolve human-readable event & user titles for audit targets
    const uuidPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
    const uuidEventIds = [
      ...new Set(
        rows
          .filter((r) => r.targetType === 'event' && uuidPattern.test(r.targetId))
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

    const uuidUserIds = [
      ...new Set(
        rows
          .filter((r) => r.targetType === 'user' && uuidPattern.test(r.targetId))
          .map((r) => r.targetId),
      ),
    ];
    const userLabelById = new Map<string, string>();
    if (uuidUserIds.length > 0) {
      const us = await this.database.db
        .select({ id: users.id, email: users.email, name: users.name })
        .from(users)
        .where(inArray(users.id, uuidUserIds));
      for (const u of us) userLabelById.set(u.id, `${u.name} (${u.email})`);
    }

    const items = rows.map((row) => {
      const targetEventId = row.targetType === 'event' ? row.targetId : undefined;
      const targetChannel = row.targetType === 'threshold'
        ? row.targetId
        : typeof row.after?.channel === 'string'
          ? row.after.channel
          : undefined;
      const afterEmail = typeof row.after?.email === 'string' ? row.after.email : undefined;
      const beforeEmail = typeof row.before?.email === 'string' ? row.before.email : undefined;
      const targetLabel =
        (targetEventId ? eventTitleById.get(targetEventId) : undefined)
        ?? (row.targetType === 'user'
          ? userLabelById.get(row.targetId) ?? afterEmail ?? beforeEmail
          : undefined)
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
      total: Number(totalRow?.total ?? items.length),
      page,
      pageSize,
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
