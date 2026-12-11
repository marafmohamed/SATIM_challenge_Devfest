import { Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, count, desc, eq, gt, gte, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import type { DatabaseReader } from '../../db/database.service';
import { eventHistory, events, eventVersions, type EventStatus } from '../../db/schema';
import type { TenantScope } from '../auth/auth.types';
import type { ReadContext } from '../read-context';

const preview = {
  id: events.id,
  title: events.title,
  category: events.category,
  startAt: events.startAt,
  endAt: events.endAt,
  channels: events.channels,
  expectedImpact: events.expectedImpact,
  confidence: events.confidence,
  status: events.status,
  visibility: events.visibility,
  bankId: events.bankId,
  sourceType: events.sourceType,
  scopeRegion: events.scopeRegion,
  estimatedLiftPct: events.estimatedLiftPct,
};

function enrichLift<T extends { expectedImpact: string; estimatedLiftPct: number | null; status: string }>(
  row: T,
  sharedOnly: boolean,
) {
  const est = row.estimatedLiftPct ?? (row.expectedImpact === 'high' ? 32 : row.expectedImpact === 'medium' ? 18 : 9);
  const spread = Math.max(4, Math.round(Math.abs(est) * 0.25));
  return {
    ...row,
    ...(sharedOnly
      ? { estimatedLiftPct: null }
      : {
          estimatedLiftPct: est,
          liftRangeLowPct: Math.round((est - spread) * 10) / 10,
          liftRangeHighPct: Math.round((est + spread) * 10) / 10,
        }),
    linkedToPeak: row.expectedImpact === 'high' && (row.status === 'approved' || row.status === 'org_private'),
    sharedOnly,
  };
}

function statusAt(context: ReadContext) {
  if (!context.demoStep) return sql<EventStatus>`${events.status}`;
  return sql<EventStatus>`(
    select history.new_status from event_history as history
    where history.event_id = "events"."id" and history.created_at <= ${context.asOf}
    order by history.created_at desc, history.id desc limit 1
  )`;
}

export function visibleEvent(scope: TenantScope, context: ReadContext) {
  const bankId = scope.effectiveBankId;
  const published = and(eq(events.visibility, 'global'), eq(statusAt(context), 'approved'));
  let access;

  if (!scope.isOperator) {
    access = or(published, bankId ? eq(events.bankId, bankId) : undefined);
  } else {
    access = and(
      eq(events.visibility, 'global'),
      bankId ? or(published, eq(events.bankId, bankId), isNull(events.bankId)) : undefined,
    );
  }
  return and(
    access,
    eq(events.isReplay, Boolean(context.demoStep)),
    context.demoStep ? lte(events.createdAt, context.asOf) : undefined,
  );
}

type EventFilters = {
  from?: Date; to?: Date; status?: EventStatus; category?: string; channel?: string; limit?: number;
};

@Injectable()
export class EventReadService {
  async findPreview(db: DatabaseReader, scope: TenantScope, context: ReadContext, eventId: string) {
    const [event] = await db.select({ ...preview, status: statusAt(context) }).from(events)
      .where(and(eq(events.id, eventId), visibleEvent(scope, context)))
      .limit(1);
    return event ?? null;
  }

  async list(db: DatabaseReader, scope: TenantScope, context: ReadContext, filters: EventFilters) {
    const status = statusAt(context);
    const rows = await db.select({
      ...preview,
      status,
      description: events.description,
      createdBy: events.createdBy,
    }).from(events)
      .where(and(
        visibleEvent(scope, context),
        filters.status ? eq(status, filters.status) : undefined,
        filters.category ? eq(events.category, filters.category) : undefined,
        filters.channel ? sql`${events.channels} ? ${filters.channel}` : undefined,
        filters.to ? lt(events.startAt, filters.to) : undefined,
        filters.from ? gt(events.endAt, filters.from) : undefined,
        (filters.from || filters.to) && !filters.status ? and(ne(status, 'rejected'), ne(status, 'withdrawn')) : undefined,
      ))
      .orderBy(asc(filters.status === 'pending_approval' ? events.createdAt : events.startAt), asc(events.id))
      .limit(Math.min(filters.limit ?? 200, 500));

    return rows.map((row) => {
      const sharedOnly = !scope.isOperator && row.bankId !== scope.bankId && row.bankId !== null;
      const { description, createdBy, ...publicFields } = row;
      return enrichLift(
        {
          ...publicFields,
          ...(sharedOnly ? {} : { description, createdBy }),
        },
        sharedOnly,
      );
    });
  }

  async detail(db: DatabaseReader, scope: TenantScope, context: ReadContext, id: string) {
    const [event] = await db.select({
      ...preview, status: statusAt(context), description: events.description, createdBy: events.createdBy,
    }).from(events).where(and(eq(events.id, id), visibleEvent(scope, context))).limit(1);
    if (!event) throw new NotFoundException('Event not found.');
    const sharedOnly = !scope.isOperator && event.bankId !== scope.bankId && event.bankId !== null;
    const { description, createdBy, ...publicFields } = event;
    const [version] = sharedOnly ? [] : await db.select({ number: eventVersions.version })
      .from(eventVersions)
      .where(and(
        eq(eventVersions.eventId, id),
        context.demoStep ? lte(eventVersions.recordedAt, context.asOf) : undefined,
      ))
      .orderBy(desc(eventVersions.version)).limit(1);
    const canReview = !context.demoStep && scope.canApproveEvents && event.status === 'pending_approval';
    const canEdit = !context.demoStep && (
      scope.isOperator
        ? event.visibility === 'global' && event.status !== 'withdrawn'
        : scope.canDeclareEvents && event.bankId === scope.bankId && (event.status === 'pending_approval' || event.status === 'org_private')
    );
    const canWithdraw = !context.demoStep && (
      scope.isOperator
        ? event.visibility === 'global' && event.status !== 'withdrawn'
        : scope.canDeclareEvents && event.bankId === scope.bankId && event.status !== 'withdrawn'
    );
    return {
      ...enrichLift(publicFields, sharedOnly),
      ...(sharedOnly ? {} : { description, createdBy, version: version?.number ?? null }),
      actions: { canReview, canEdit, canWithdraw, canViewHistory: !sharedOnly },
    };
  }

  async history(db: DatabaseReader, scope: TenantScope, context: ReadContext, eventId: string) {
    const event = await this.detail(db, scope, context, eventId);
    if (!event.actions.canViewHistory) throw new NotFoundException('Event history not found.');
    return db.select({
      id: eventHistory.id, eventId: eventHistory.eventId,
      action: eventHistory.action, actorEmail: eventHistory.actorEmail,
      actorRole: eventHistory.actorRole, timestamp: eventHistory.createdAt, createdAt: eventHistory.createdAt,
      previousStatus: eventHistory.previousStatus, newStatus: eventHistory.newStatus,
      comment: eventHistory.comment,
    }).from(eventHistory)
      .where(and(
        eq(eventHistory.eventId, eventId),
        context.demoStep ? lte(eventHistory.createdAt, context.asOf) : undefined,
      ))
      .orderBy(desc(eventHistory.createdAt), desc(eventHistory.id));
  }

  async getOverview(db: DatabaseReader, scope: TenantScope, context: ReadContext, upcomingEnd: Date) {
    const { asOf } = context;
    const status = statusAt(context);
    const selection = { ...preview, status };
    const pending = and(
      visibleEvent(scope, context), eq(status, 'pending_approval'),
    );
    const pendingByBank = await db.select({ bankId: events.bankId, total: count() })
      .from(events).where(pending).groupBy(events.bankId).orderBy(asc(events.bankId));
    const [topPending] = await db.select(selection).from(events).where(pending)
      .orderBy(asc(events.createdAt), asc(events.id)).limit(1);
    const [nextUpcoming] = await db.select(selection).from(events)
      .where(and(
        visibleEvent(scope, context),
        ne(status, 'rejected'),
        ne(status, 'withdrawn'),
        gte(events.startAt, asOf),
        lte(events.startAt, upcomingEnd),
      ))
      .orderBy(asc(events.startAt), asc(events.id)).limit(1);
    const [latestOwnUpdate] = scope.bankId
      ? await db.select({ event: selection, updatedAt: eventHistory.createdAt })
        .from(eventHistory)
        .innerJoin(events, eq(eventHistory.eventId, events.id))
        .where(and(
          visibleEvent(scope, context),
          eq(events.bankId, scope.bankId),
          context.demoStep ? lte(eventHistory.createdAt, asOf) : undefined,
        ))
        .orderBy(desc(eventHistory.createdAt), desc(eventHistory.id)).limit(1)
      : [];

    return {
      pendingCount: pendingByBank.reduce((total, row) => total + row.total, 0),
      pendingBankIds: pendingByBank.flatMap(({ bankId }) => bankId ? [bankId] : []),
      topPending: topPending ?? null,
      latestOwnUpdate: latestOwnUpdate ?? null,
      nextUpcoming: nextUpcoming ?? null,
    };
  }
}
