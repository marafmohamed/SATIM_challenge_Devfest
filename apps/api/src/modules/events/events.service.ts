import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { toAlgiersIso } from '../../common/algiers-time';
import { DatabaseService } from '../../db/database.service';
import type { AuthenticatedUser, TenantScope } from '../auth/auth.types';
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
  ) {}

  list(_actor: AuthenticatedUser, scope: TenantScope, filters: ListEventsQuery = {}) {
    return this.reads.list(this.database.db, scope, readContext(), { ...filters, ...eventWindow(filters) });
  }

  /** Audit trail of one event, with the same visibility rules as the detail view. */
  history(_actor: AuthenticatedUser, scope: TenantScope, eventId: string) {
    if (!UUID.test(eventId)) throw new NotFoundException('Event not found.');
    return this.reads.history(this.database.db, scope, readContext(), eventId);
  }

  create(actor: AuthenticatedUser, input: CreateEventInput, options: CreateEventOptions) {
    return this.writes.declare(actor, input, options);
  }
}
