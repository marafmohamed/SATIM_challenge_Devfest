import { Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../db/database.service';
import {
  notifications,
  type NotificationRecipientRole,
  type NotificationType,
} from '../../db/schema';
import type { TenantScope } from '../auth/auth.types';

type Transaction = Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0];

export interface CreateNotificationInput {
  recipientRole: NotificationRecipientRole;
  recipientBankId: string | null;
  type: NotificationType;
  title: string;
  body?: string;
  eventId?: string | null;
  actorEmail: string;
  href: string;
}

@Injectable()
export class NotificationsService {
  constructor(private readonly database: DatabaseService) {}

  async createInTx(tx: Transaction, input: CreateNotificationInput) {
    await tx.insert(notifications).values({
      recipientRole: input.recipientRole,
      recipientBankId: input.recipientRole === 'OPERATOR' ? null : input.recipientBankId,
      type: input.type,
      title: input.title,
      body: input.body ?? '',
      eventId: input.eventId ?? null,
      actorEmail: input.actorEmail,
      href: input.href,
      createdAt: new Date(),
    });
  }

  private scopePredicate(scope: TenantScope) {
    if (scope.isOperator) {
      return and(eq(notifications.recipientRole, 'OPERATOR'), isNull(notifications.recipientBankId));
    }
    return and(
      eq(notifications.recipientRole, 'BANK'),
      eq(notifications.recipientBankId, scope.bankId ?? '__none__'),
    );
  }

  async list(scope: TenantScope, limit = 30) {
    const safeLimit = Math.min(Math.max(1, limit), 100);
    const rows = await this.database.db
      .select()
      .from(notifications)
      .where(this.scopePredicate(scope))
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(safeLimit);

    const items = rows.map((row) => ({
      id: row.id,
      type: row.type,
      title: row.title,
      body: row.body,
      eventId: row.eventId,
      actorEmail: row.actorEmail,
      href: row.href,
      readAt: row.readAt ? row.readAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    }));

    return {
      items,
      unreadCount: items.filter((item) => item.readAt === null).length,
    };
  }

  async markRead(scope: TenantScope, id: string) {
    const now = new Date();
    const [updated] = await this.database.db
      .update(notifications)
      .set({ readAt: now })
      .where(and(eq(notifications.id, id), this.scopePredicate(scope)))
      .returning();

    if (!updated) throw new NotFoundException('Notification not found.');
    return {
      id: updated.id,
      readAt: updated.readAt?.toISOString() ?? now.toISOString(),
    };
  }

  async markAllRead(scope: TenantScope) {
    const now = new Date();
    const updated = await this.database.db
      .update(notifications)
      .set({ readAt: now })
      .where(and(this.scopePredicate(scope), isNull(notifications.readAt)))
      .returning({ id: notifications.id });

    return { markedCount: updated.length, readAt: now.toISOString() };
  }
}
