import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { toAlgiersIso } from '../../common/algiers-time';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../db/database.service';
import { events } from '../../db/schema';
import type { AuthenticatedUser, TenantScope } from '../auth/auth.types';
import { ForecastRefreshService, type TimingDraft } from '../forecasts/engine/forecast-refresh.service';
import { readContext } from '../read-context';
import { EventReadService } from './event-read.service';
import { EventWriteService, type CreateEventOptions } from './event-write.service';
import type { CreateEventInput, ListEventsQuery } from './events.schemas';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function eventWindow(filters: ListEventsQuery) {
  const from = filters.from
    ? new Date(filters.from.length === 10 ? toAlgiersIso(filters.from, '00:00') : filters.from)
    : undefined;
  const to = filters.to
    ? new Date(filters.to.length === 10 ? +new Date(toAlgiersIso(filters.to, '00:00')) + 86_400_000 : filters.to)
    : undefined;
  if (from && to && from >= to) throw new BadRequestException('Provide from and to in chronological order.');
  return { from, to };
}

/** Domain operations available to event agent tools. */
@Injectable()
export class EventsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly reads: EventReadService,
    private readonly writes: EventWriteService,
    private readonly forecasts: ForecastRefreshService,
  ) {}

  list(_actor: AuthenticatedUser, scope: TenantScope, filters: ListEventsQuery = {}) {
    return this.reads.list(this.database.db, scope, readContext(), { ...filters, ...eventWindow(filters) });
  }

  /** Audit trail of one event, with the same visibility rules as the detail view. */
  history(_actor: AuthenticatedUser, scope: TenantScope, eventId: string) {
    if (!UUID.test(eventId)) throw new NotFoundException('Event not found.');
    return this.reads.history(this.database.db, scope, readContext(), eventId);
  }

  /** Hypothetical timing check for a draft window (read-only). */
  timingCheck(actor: AuthenticatedUser, scope: TenantScope, draft: TimingDraft) {
    return this.forecasts.checkEventTiming(draft, { bankId: actor.bankId, isOperator: scope.isOperator });
  }

  /**
   * Peak risk of a saved event (read-only what-if). The operator scores the
   * event's own banks; a bank admin scores only their own bank, for their own
   * declarations or shared calendar events.
   */
  async peakRisk(actor: AuthenticatedUser, scope: TenantScope, eventId: string) {
    if (!UUID.test(eventId)) throw new NotFoundException('Event not found.');
    const visible = await this.reads.findPreview(this.database.db, scope, readContext(), eventId);
    if (!visible) throw new NotFoundException('Event not found.');
    const [event] = await this.database.db.select().from(events).where(eq(events.id, eventId)).limit(1);
    if (!event) throw new NotFoundException('Event not found.');
    if (!scope.isOperator && event.sourceType === 'declared' && event.bankId !== actor.bankId) {
      throw new NotFoundException('Event not found.');
    }
    const result = await this.forecasts.checkStoredEventTiming(event, {
      bankId: actor.bankId,
      isOperator: scope.isOperator,
    });
    return { event: { id: event.id, title: event.title, status: visible.status }, result };
  }

  create(actor: AuthenticatedUser, input: CreateEventInput, options: CreateEventOptions) {
    return this.writes.declare(actor, input, options);
  }
}
