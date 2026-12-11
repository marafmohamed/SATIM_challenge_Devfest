import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, gte, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { algiersDate } from '../../common/algiers-time';
import { DatabaseService } from '../../db/database.service';
import {
  eventHistory,
  events,
  type EventRecord,
  type EventStatus,
} from '../../db/schema';
import type { AuthenticatedUser, TenantScope } from '../auth/auth.types';
import {
  toEventDto,
  toEventHistoryDto,
  type EventDto,
  type EventHistoryDto,
} from './events.dto';
import type {
  CreateEventInput,
  ListEventsQuery,
  SetEventStatusInput,
} from './events.schemas';

export type EventOrigin = 'human' | 'agent';

export interface CreateEventOptions {
  origin: EventOrigin;
  /** Agent run id, recorded in the audit trail. */
  runId?: string;
}

const AGENT_DEDUP_WINDOW_MS = 10 * 60 * 1000;
const uuid = z.uuid();

/**
 * Single source of event rules (status, tenant isolation, audit trail).
 * Used by the REST controller and by AI agent tools alike.
 */
@Injectable()
export class EventsService {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  /** Whether `actor` may see this event (API_CONTRACT §3 visibility rules). */
  canView(actor: AuthenticatedUser, record: EventRecord): boolean {
    if (actor.role === 'OPERATOR') return record.status !== 'org_private';
    if (record.bankId && record.bankId === actor.bankId) return true;
    return record.visibility === 'global' && record.status === 'approved';
  }

  async list(
    actor: AuthenticatedUser,
    scope: TenantScope,
    filters: ListEventsQuery = {},
  ): Promise<EventDto[]> {
    const conditions: SQL[] = [];

    if (actor.role === 'OPERATOR') {
      conditions.push(ne(events.status, 'org_private'));
      if (scope.effectiveBankId) conditions.push(eq(events.bankId, scope.effectiveBankId));
    } else {
      if (!actor.bankId) throw new ForbiddenException('Bank account is missing tenant bank_id.');
      conditions.push(
        or(
          eq(events.bankId, actor.bankId),
          and(eq(events.visibility, 'global'), eq(events.status, 'approved')),
        )!,
      );
    }

    if (filters.from) conditions.push(gte(events.endAt, new Date(filters.from)));
    if (filters.to) conditions.push(lte(events.startAt, new Date(filters.to)));
    if (filters.status) conditions.push(eq(events.status, filters.status));
    if (filters.category) conditions.push(eq(events.category, filters.category));
    if (filters.channel) {
      conditions.push(sql`${events.channels} @> ${JSON.stringify([filters.channel])}::jsonb`);
    }

    const rows = await this.db
      .select()
      .from(events)
      .where(and(...conditions))
      .orderBy(asc(events.startAt))
      .limit(Math.min(filters.limit ?? 200, 500));

    return rows.map(toEventDto);
  }

  async create(
    actor: AuthenticatedUser,
    input: CreateEventInput,
    options: CreateEventOptions,
  ): Promise<{ event: EventDto; deduplicated: boolean }> {
    const isOperator = actor.role === 'OPERATOR';
    if (actor.role === 'BANK_USER') {
      throw new ForbiddenException('Your role can view events but cannot declare them.');
    }
    if (!isOperator && !actor.bankId) {
      throw new ForbiddenException('Bank account is missing tenant bank_id.');
    }

    const startAt = new Date(input.startAt);
    const endAt = new Date(input.endAt);
    if (!(endAt.getTime() > startAt.getTime())) {
      throw new BadRequestException('The event must end after it starts.');
    }
    if (algiersDate(startAt) < algiersDate(new Date())) {
      throw new BadRequestException('The event cannot start in the past.');
    }

    const visibility = isOperator ? 'global' : input.visibility;
    // Only a human operator publishes directly; agent declarations always wait for review.
    const status: EventStatus = isOperator
      ? options.origin === 'human'
        ? 'approved'
        : 'pending_approval'
      : visibility === 'org_private'
        ? 'org_private'
        : 'pending_approval';
    const title = input.title.trim();
    const channels = [...new Set(input.channels)];

    if (options.origin === 'agent') {
      const [existing] = await this.db
        .select()
        .from(events)
        .where(
          and(
            eq(events.createdBy, actor.email),
            sql`lower(${events.title}) = lower(${title})`,
            eq(events.startAt, startAt),
            eq(events.endAt, endAt),
            ne(events.status, 'rejected'),
            gte(events.createdAt, new Date(Date.now() - AGENT_DEDUP_WINDOW_MS)),
          ),
        )
        .limit(1);
      if (existing) return { event: toEventDto(existing), deduplicated: true };
    }

    const record = await this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(events)
        .values({
          title,
          category: input.category,
          startAt,
          endAt,
          channels,
          expectedImpact: input.expectedImpact,
          confidence: input.confidence,
          visibility,
          status,
          bankId: isOperator ? null : actor.bankId,
          description: input.description.trim(),
          createdBy: actor.email,
        })
        .returning();

      await tx.insert(eventHistory).values({
        eventId: created.id,
        action: 'created',
        actorEmail: actor.email,
        actorRole: actor.role,
        previousStatus: null,
        newStatus: status,
        comment:
          options.origin === 'agent'
            ? `Created by AI agent (run ${options.runId ?? 'unknown'}) on behalf of ${actor.email}.`
            : null,
      });

      return created;
    });

    return { event: toEventDto(record), deduplicated: false };
  }

  async setStatus(
    actor: AuthenticatedUser,
    id: string,
    input: SetEventStatusInput,
  ): Promise<EventDto> {
    if (actor.role !== 'OPERATOR') {
      throw new ForbiddenException('Only the operator can approve or reject events.');
    }
    const record = await this.findVisible(actor, id);
    if (record.status !== 'pending_approval') {
      throw new ConflictException(`The event is already ${record.status}.`);
    }
    const comment = input.comment?.trim() || null;
    if (input.status === 'rejected' && !comment) {
      throw new BadRequestException('A comment is required to reject an event.');
    }

    const updated = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(events)
        .set({ status: input.status, updatedAt: new Date() })
        .where(and(eq(events.id, record.id), eq(events.status, 'pending_approval')))
        .returning();
      if (!row) throw new ConflictException('The event status changed in the meantime.');

      await tx.insert(eventHistory).values({
        eventId: row.id,
        action: input.status,
        actorEmail: actor.email,
        actorRole: actor.role,
        previousStatus: record.status,
        newStatus: input.status,
        comment,
      });
      return row;
    });

    return toEventDto(updated);
  }

  async history(actor: AuthenticatedUser, id: string): Promise<EventHistoryDto[]> {
    const record = await this.findVisible(actor, id);
    const rows = await this.db
      .select()
      .from(eventHistory)
      .where(eq(eventHistory.eventId, record.id))
      .orderBy(asc(eventHistory.createdAt));
    return rows.map(toEventHistoryDto);
  }

  private async findVisible(actor: AuthenticatedUser, id: string): Promise<EventRecord> {
    if (!uuid.safeParse(id).success) throw new NotFoundException('Event not found.');
    const [record] = await this.db.select().from(events).where(eq(events.id, id)).limit(1);
    if (!record || !this.canView(actor, record)) throw new NotFoundException('Event not found.');
    return record;
  }
}
