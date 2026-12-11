import { createHash } from 'node:crypto';
import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gte, inArray, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../db/database.service';
import { estimatedLiftForEvent, getAppReferenceTime } from '../../db/dataset-mapping';
import {
  auditEntries, eventDeclarationRequests, eventForecastRefreshes, eventHistory, events,
  eventVersions, paymentChannels, type EventRecord,
} from '../../db/schema';
import { isSatimRole, type AuthenticatedUser, type TenantScope } from '../auth/auth.types';
import { ForecastRefreshService } from '../forecasts/engine/forecast-refresh.service';
import { NotificationsService } from '../notifications/notifications.service';
import { declarationInput, decisionInput, optionalText, validateDeclarationStart } from './event-input';
import { visibleEvent } from './event-read.service';
import { toEventDto } from './events.dto';

export type CreateEventOptions = {
  origin: 'human' | 'agent';
  runId?: string;
  key?: string;
};

type Transaction = Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0];

export async function recordEventChange(
  db: Transaction, event: EventRecord, version: number, actor: AuthenticatedUser,
  previousStatus: EventRecord['status'] | null, comment: string | null,
  explicitAction?: 'created' | 'updated' | 'approved' | 'rejected' | 'withdrawn',
) {
  const action = explicitAction
    ?? (previousStatus === null
      ? 'created'
      : event.status === 'approved'
        ? 'approved'
        : event.status === 'withdrawn'
          ? 'withdrawn'
          : 'rejected');
  const eligibleAt =
    (event.status === 'approved' || event.status === 'org_private') && event.confidence !== 'proposed'
      ? event.updatedAt
      : null;
  await db.insert(eventVersions).values({
    eventId: event.id,
    version,
    recordedAt: event.updatedAt,
    eligibleAt,
    snapshot: {
      title: event.title, category: event.category, start_at: event.startAt.toISOString(),
      end_at: event.endAt.toISOString(), channels: event.channels, expected_impact: event.expectedImpact,
      confidence: event.confidence, visibility: event.visibility, status: event.status,
      bank_id: event.bankId, description: event.description,
    },
  });
  await db.insert(eventHistory).values({
    eventId: event.id, action, actorEmail: actor.email, actorRole: actor.role,
    previousStatus, newStatus: event.status, comment, createdAt: event.updatedAt,
  });
  await db.insert(auditEntries).values({
    action: `event_${action}`, targetType: 'event', targetId: event.id, bankId: event.bankId,
    actorId: actor.id, actorEmail: actor.email, actorRole: actor.role,
    before: previousStatus ? { status: previousStatus } : null, after: { status: event.status },
    comment, occurredAt: event.updatedAt,
  });
  if (eligibleAt && !event.isReplay) {
    await db.insert(eventForecastRefreshes).values({
      eventId: event.id, version, requestedAt: eligibleAt,
    });
  }
}

@Injectable()
export class EventWriteService {
  constructor(
    private readonly database: DatabaseService,
    private readonly forecastRefresh: ForecastRefreshService,
    private readonly notifications: NotificationsService,
  ) {}

  async declare(user: AuthenticatedUser, body: unknown, options: CreateEventOptions) {
    const isOperator = isSatimRole(user.role);
    if (user.role === 'BANK_USER' || (!isOperator && !user.bankId)) {
      throw new ForbiddenException('Event declaration requires a write role.');
    }
    const { key, origin, runId } = options;
    if (key !== undefined && !/^[!-~]{1,128}$/.test(key)) throw new BadRequestException('Invalid Idempotency-Key.');
    const input = declarationInput(body);
    const visibility = isOperator ? 'global' : input.visibility;
    const outcome = await this.database.db.transaction(async (db) => {
      const request = key ? and(eq(eventDeclarationRequests.actorId, user.id), eq(eventDeclarationRequests.key, key))
        : undefined;
      if (key && request) {
        const fingerprint = createHash('sha256').update(JSON.stringify({ ...input, visibility })).digest('hex');
        const [claim] = await db.insert(eventDeclarationRequests)
          .values({ actorId: user.id, key, fingerprint }).onConflictDoNothing().returning();
        if (!claim) {
          const [prior] = await db.select().from(eventDeclarationRequests).where(request);
          if (!prior?.eventId || prior.fingerprint !== fingerprint) {
            throw new ConflictException('This Idempotency-Key was used for another declaration.');
          }
          const [initial] = await db.select({ snapshot: eventVersions.snapshot, event: events }).from(eventVersions)
            .innerJoin(events, eq(events.id, eventVersions.eventId))
            .where(and(eq(eventVersions.eventId, prior.eventId), eq(eventVersions.version, 1)));
          if (!initial) throw new ConflictException('The original declaration is unavailable.');
          const event = toEventDto(initial.event);
          return {
            event: { ...event, status: initial.snapshot.status, updatedAt: event.createdAt, version: 1 },
            deduplicated: true,
          };
        }
      }

      const now = new Date();
      validateDeclarationStart(input.startAt, getAppReferenceTime());
      const catalog = await db.select({ code: paymentChannels.code }).from(paymentChannels)
        .where(inArray(paymentChannels.code, input.channels));
      if (catalog.length !== input.channels.length || input.channels.includes('all')) {
        throw new BadRequestException('Unknown payment channel.');
      }
      if (origin === 'agent') {
        await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${user.id}, 0))`);
        const [existing] = await db.select().from(events).where(and(
          eq(events.isReplay, false), eq(events.createdBy, user.email), eq(events.visibility, visibility),
          sql`lower(${events.title}) = lower(${input.title})`,
          eq(events.startAt, input.startAt), eq(events.endAt, input.endAt),
          ne(events.status, 'rejected'), gte(events.createdAt, new Date(+now - 10 * 60 * 1000)),
        )).orderBy(desc(events.createdAt), desc(events.id)).limit(1);
        if (existing) return { event: toEventDto(existing), deduplicated: true };
      }
      const status = visibility === 'org_private' ? 'org_private'
        : isOperator && origin === 'human' ? 'approved' : 'pending_approval';
      const [event] = await db.insert(events).values({
        ...input,
        visibility,
        status,
        bankId: user.bankId,
        sourceType: isOperator ? 'calendar' : 'declared',
        estimatedLiftPct: estimatedLiftForEvent(input.expectedImpact),
        createdBy: user.email,
        createdAt: now,
        updatedAt: now,
      }).returning();
      const comment = origin === 'agent' ? `Created by AI agent (run ${runId ?? 'unknown'}) on behalf of ${user.email}.` : null;
      await recordEventChange(db, event, 1, user, null, comment);
      if (event.status === 'pending_approval') {
        await this.notifications.createInTx(db, {
          recipientRole: 'OPERATOR',
          recipientBankId: null,
          type: 'event_submitted',
          title: event.title,
          body: `${event.bankId ?? 'Member bank'} submitted a declaration for approval.`,
          eventId: event.id,
          actorEmail: user.email,
          href: '/events?status=pending',
        });
      }
      if (request) await db.update(eventDeclarationRequests).set({ eventId: event.id }).where(request);
      return { event: { ...toEventDto(event), version: 1 }, deduplicated: false, saved: event };
    });

    if (!outcome.deduplicated && 'saved' in outcome && outcome.saved && (outcome.saved.status === 'approved' || outcome.saved.status === 'org_private')) {
      await this.forecastRefresh.refreshForEvent(outcome.saved);
    }

    return { event: outcome.event, deduplicated: outcome.deduplicated };
  }

  async review(scope: TenantScope, user: AuthenticatedUser, id: string, body: unknown) {
    if (!scope.canApproveEvents) throw new ForbiddenException('Operator review is required.');
    const { status, comment, expectedVersion } = decisionInput(body);
    const outcome = await this.database.db.transaction(async (db) => {
      const [event] = await db.select().from(events).where(and(eq(events.id, id),
        visibleEvent(scope, { asOf: getAppReferenceTime(), demoStep: null }),
      )).for('update');
      if (!event) throw new NotFoundException('Event not found.');
      const [current] = await db.select({ version: eventVersions.version }).from(eventVersions)
        .where(eq(eventVersions.eventId, id)).orderBy(desc(eventVersions.version)).limit(1);
      if (!current) throw new ConflictException('Event is missing its version.');
      if (event.status !== 'pending_approval') {
        const [lastAction] = await db.select().from(eventHistory).where(and(
          eq(eventHistory.eventId, id), eq(eventHistory.action, status),
        ))
          .orderBy(desc(eventHistory.createdAt), desc(eventHistory.id)).limit(1);
        if (expectedVersion !== undefined && event.status === status && current.version === expectedVersion + 1
            && lastAction?.actorEmail === user.email && lastAction.comment === comment) {
          return { ...toEventDto(event), version: current.version };
        }
        throw new ConflictException('Event was already reviewed.');
      }
      if (expectedVersion !== undefined && current.version !== expectedVersion) {
        throw new ConflictException('Event version has changed.');
      }
      const [updated] = await db.update(events).set({ status, updatedAt: new Date() })
        .where(eq(events.id, id)).returning();
      const version = current.version + 1;
      await recordEventChange(db, updated, version, user, event.status, comment);
      if (updated.bankId) {
        await this.notifications.createInTx(db, {
          recipientRole: 'BANK',
          recipientBankId: updated.bankId,
          type: status === 'approved' ? 'event_approved' : 'event_rejected',
          title: updated.title,
          body:
            comment
            ?? (status === 'approved'
              ? 'Approved by SATIM operations and included in the forecast.'
              : 'Rejected during SATIM governance review.'),
          eventId: updated.id,
          actorEmail: user.email,
          href: '/bank-space/events',
        });
      }
      return { dto: { ...toEventDto(updated), version }, updated, changed: true };
    });

    if ('changed' in outcome && outcome.changed && outcome.updated && outcome.updated.status === 'approved') {
      await this.forecastRefresh.refreshForEvent(outcome.updated);
    }
    return 'dto' in outcome ? outcome.dto : outcome;
  }

  async update(scope: TenantScope, user: AuthenticatedUser, id: string, body: unknown) {
    if (user.role === 'BANK_USER') {
      throw new ForbiddenException('Editing events requires a write role.');
    }
    const input = declarationInput(body);
    const outcome = await this.database.db.transaction(async (db) => {
      const [event] = await db
        .select()
        .from(events)
        .where(and(eq(events.id, id), eq(events.isReplay, false)))
        .for('update');
      if (!event) throw new NotFoundException('Event not found.');

      const canEdit = scope.isOperator
        ? event.visibility === 'global' && event.status !== 'withdrawn'
        : event.bankId === user.bankId && (event.status === 'pending_approval' || event.status === 'org_private');
      if (!canEdit) {
        throw new ForbiddenException('You cannot edit this event in its current status.');
      }

      const catalog = await db.select({ code: paymentChannels.code }).from(paymentChannels)
        .where(inArray(paymentChannels.code, input.channels));
      if (catalog.length !== input.channels.length || input.channels.includes('all')) {
        throw new BadRequestException('Unknown payment channel.');
      }

      const [current] = await db.select({ version: eventVersions.version }).from(eventVersions)
        .where(eq(eventVersions.eventId, id)).orderBy(desc(eventVersions.version)).limit(1);
      const version = (current?.version ?? 1) + 1;
      const now = new Date();

      const [updated] = await db
        .update(events)
        .set({
          title: input.title,
          description: input.description,
          category: input.category,
          startAt: input.startAt,
          endAt: input.endAt,
          channels: input.channels,
          expectedImpact: input.expectedImpact,
          confidence: input.confidence,
          estimatedLiftPct: estimatedLiftForEvent(input.expectedImpact, event.mlEventType),
          updatedAt: now,
        })
        .where(eq(events.id, id))
        .returning();

      await recordEventChange(db, updated, version, user, event.status, 'Updated event details.', 'updated');

      if (!scope.isOperator && updated.status === 'pending_approval') {
        await this.notifications.createInTx(db, {
          recipientRole: 'OPERATOR',
          recipientBankId: null,
          type: 'event_updated',
          title: updated.title,
          body: `${updated.bankId ?? 'Member bank'} updated a pending declaration.`,
          eventId: updated.id,
          actorEmail: user.email,
          href: '/events?status=pending',
        });
      }

      return { dto: { ...toEventDto(updated), version }, updated, previousChannels: event.channels };
    });

    if (outcome.updated.status === 'approved' || outcome.updated.status === 'org_private') {
      const mergedChannels = [...new Set([...outcome.previousChannels, ...outcome.updated.channels])];
      await this.forecastRefresh.refreshForEvent({ ...outcome.updated, channels: mergedChannels });
    }

    return outcome.dto;
  }

  async withdraw(scope: TenantScope, user: AuthenticatedUser, id: string, body?: Record<string, unknown>) {
    if (user.role === 'BANK_USER') {
      throw new ForbiddenException('Withdrawing events requires a write role.');
    }
    const comment = optionalText(body?.comment, 'comment', 2_000) ?? 'Withdrawn by declarant.';
    const outcome = await this.database.db.transaction(async (db) => {
      const [event] = await db
        .select()
        .from(events)
        .where(and(eq(events.id, id), eq(events.isReplay, false)))
        .for('update');
      if (!event) throw new NotFoundException('Event not found.');

      const canWithdraw = scope.isOperator
        ? event.visibility === 'global' && event.status !== 'withdrawn'
        : event.bankId === user.bankId && event.status !== 'withdrawn';
      if (!canWithdraw) {
        throw new ForbiddenException('You cannot withdraw this event.');
      }

      const [current] = await db.select({ version: eventVersions.version }).from(eventVersions)
        .where(eq(eventVersions.eventId, id)).orderBy(desc(eventVersions.version)).limit(1);
      const version = (current?.version ?? 1) + 1;
      const now = new Date();

      const [updated] = await db
        .update(events)
        .set({ status: 'withdrawn', updatedAt: now })
        .where(eq(events.id, id))
        .returning();

      await recordEventChange(db, updated, version, user, event.status, comment, 'withdrawn');

      if (!scope.isOperator && event.visibility === 'global') {
        await this.notifications.createInTx(db, {
          recipientRole: 'OPERATOR',
          recipientBankId: null,
          type: 'event_withdrawn',
          title: updated.title,
          body: `${updated.bankId ?? 'Member bank'} withdrew its declaration.`,
          eventId: updated.id,
          actorEmail: user.email,
          href: '/events',
        });
      } else if (scope.isOperator && updated.bankId) {
        await this.notifications.createInTx(db, {
          recipientRole: 'BANK',
          recipientBankId: updated.bankId,
          type: 'event_withdrawn',
          title: updated.title,
          body: comment,
          eventId: updated.id,
          actorEmail: user.email,
          href: '/bank-space/events',
        });
      }

      return { dto: { ...toEventDto(updated), version }, updated, wasEligible: event.status === 'approved' || event.status === 'org_private' };
    });

    if (outcome.wasEligible) {
      await this.forecastRefresh.refreshForEvent(outcome.updated);
    }

    return outcome.dto;
  }
}
