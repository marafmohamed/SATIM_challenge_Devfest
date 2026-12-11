import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, count, desc, eq, ilike, or } from 'drizzle-orm';
import { DatabaseService } from '../../db/database.service';
import {
  auditEntries,
  authSessions,
  banks,
  users,
  type UserRole,
  type UserStatus,
} from '../../db/schema';
import type { AuthenticatedUser, TenantScope } from '../auth/auth.types';

const VALID_ROLES: UserRole[] = ['SATIM_ADMIN', 'OPERATOR', 'BANK_ADMIN', 'BANK_USER'];
const BANK_ROLES: UserRole[] = ['BANK_ADMIN', 'BANK_USER'];
const VALID_STATUSES: UserStatus[] = ['active', 'disabled'];

function hashPassword(plain: string): string {
  return createHash('sha256').update(`satim-demo:${plain}`).digest('hex');
}

export interface UserSummaryDto {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  status: UserStatus;
  bankId: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}

function toDto(row: typeof users.$inferSelect): UserSummaryDto {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    status: row.status,
    bankId: row.bankId ?? null,
    lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class UsersService {
  constructor(private readonly database: DatabaseService) {}

  async list(
    scope: TenantScope,
    query: {
      search?: string;
      role?: string;
      status?: string;
      bankId?: string;
      page?: number;
      pageSize?: number;
    },
  ) {
    const page = Math.max(1, Math.round(query.page ?? 1));
    const pageSize = Math.min(Math.max(1, Math.round(query.pageSize ?? 10)), 100);
    const search = query.search?.trim() ? `%${query.search.trim()}%` : undefined;
    const role = query.role && query.role !== 'all' && VALID_ROLES.includes(query.role as UserRole)
      ? (query.role as UserRole)
      : undefined;
    const status = query.status && query.status !== 'all' && VALID_STATUSES.includes(query.status as UserStatus)
      ? (query.status as UserStatus)
      : undefined;

    // Strict tenant isolation: BANK_ADMIN is pinned to their own bank_id
    const effectiveBankId = scope.isSatimAdmin
      ? query.bankId && query.bankId !== 'all'
        ? query.bankId.trim()
        : undefined
      : scope.bankId ?? undefined;

    const bankFilter = effectiveBankId === 'global'
      ? or(eq(users.role, 'SATIM_ADMIN'), eq(users.role, 'OPERATOR'))
      : effectiveBankId
        ? eq(users.bankId, effectiveBankId)
        : undefined;

    const where = and(
      bankFilter,
      role ? eq(users.role, role) : undefined,
      status ? eq(users.status, status) : undefined,
      search ? or(ilike(users.name, search), ilike(users.email, search)) : undefined,
    );

    const [totalRow] = await this.database.db
      .select({ total: count() })
      .from(users)
      .where(where);

    const rows = await this.database.db
      .select()
      .from(users)
      .where(where)
      .orderBy(desc(users.createdAt), users.email)
      .limit(pageSize)
      .offset((page - 1) * pageSize);

    return {
      items: rows.map(toDto),
      total: Number(totalRow?.total ?? 0),
      page,
      pageSize,
    };
  }

  async create(
    scope: TenantScope,
    actor: AuthenticatedUser,
    body: Record<string, unknown>,
  ): Promise<UserSummaryDto> {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const role = typeof body.role === 'string' ? (body.role as UserRole) : null;
    const rawBankId = typeof body.bankId === 'string' && body.bankId.trim() ? body.bankId.trim() : null;

    if (!name || name.length > 120) {
      throw new BadRequestException('Provide a valid user name.');
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255) {
      throw new BadRequestException('Provide a valid email address.');
    }
    if (!password || password.length < 4 || password.length > 128) {
      throw new BadRequestException('Password must be between 4 and 128 characters.');
    }
    if (!role || !VALID_ROLES.includes(role)) {
      throw new BadRequestException('Provide a valid role.');
    }

    let resolvedBankId: string | null = null;
    if (scope.isSatimAdmin) {
      if (BANK_ROLES.includes(role)) {
        if (!rawBankId) throw new BadRequestException('Bank roles require a bankId.');
        const [bank] = await this.database.db.select({ id: banks.id }).from(banks).where(eq(banks.id, rawBankId)).limit(1);
        if (!bank) throw new BadRequestException('Unknown bankId.');
        resolvedBankId = bank.id;
      } else {
        resolvedBankId = null;
      }
    } else if (scope.isBankAdmin && scope.bankId) {
      if (!BANK_ROLES.includes(role)) {
        throw new ForbiddenException('Bank admins can only assign Bank Admin or Bank User roles.');
      }
      if (rawBankId && rawBankId !== scope.bankId) {
        throw new ForbiddenException('Cross-bank user creation is forbidden.');
      }
      resolvedBankId = scope.bankId;
    } else {
      throw new ForbiddenException('User management permission required.');
    }

    const [existing] = await this.database.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    if (existing) {
      throw new ConflictException('A user with this email already exists.');
    }

    const created = await this.database.db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(users)
        .values({
          name,
          email,
          passwordHash: hashPassword(password),
          role,
          status: 'active',
          bankId: resolvedBankId,
        })
        .returning();

      await tx.insert(auditEntries).values({
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'user_created',
        targetType: 'user',
        targetId: inserted.id,
        bankId: inserted.bankId,
        before: null,
        after: { email: inserted.email, name: inserted.name, role: inserted.role, status: inserted.status },
        comment: `Created account ${inserted.email} (${inserted.role}).`,
      });

      return inserted;
    });

    return toDto(created);
  }

  async update(
    scope: TenantScope,
    actor: AuthenticatedUser,
    id: string,
    body: Record<string, unknown>,
  ): Promise<UserSummaryDto> {
    const [target] = await this.database.db
      .select()
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    if (!target) {
      throw new NotFoundException('User not found.');
    }

    if (!scope.isSatimAdmin) {
      if (!scope.isBankAdmin || !scope.bankId || target.bankId !== scope.bankId) {
        throw new ForbiddenException('You can only manage users within your own bank.');
      }
    }

    const nextName = typeof body.name === 'string' ? body.name.trim() : target.name;
    if (!nextName || nextName.length > 120) {
      throw new BadRequestException('Provide a valid user name.');
    }

    const nextRole = typeof body.role === 'string' ? (body.role as UserRole) : target.role;
    if (!VALID_ROLES.includes(nextRole)) {
      throw new BadRequestException('Provide a valid role.');
    }

    const nextStatus = typeof body.status === 'string' ? (body.status as UserStatus) : target.status;
    if (!VALID_STATUSES.includes(nextStatus)) {
      throw new BadRequestException('Provide a valid status.');
    }

    const newPassword = typeof body.password === 'string' && body.password.length > 0 ? body.password : undefined;
    if (newPassword !== undefined && (newPassword.length < 4 || newPassword.length > 128)) {
      throw new BadRequestException('Password must be between 4 and 128 characters.');
    }

    if (target.id === actor.id) {
      if (nextStatus === 'disabled') {
        throw new BadRequestException('You cannot disable your own account.');
      }
      if (nextRole !== target.role) {
        throw new BadRequestException('You cannot change your own role.');
      }
    }

    let nextBankId: string | null = target.bankId ?? null;
    if (scope.isSatimAdmin) {
      if (BANK_ROLES.includes(nextRole)) {
        const requestedBank = typeof body.bankId === 'string' && body.bankId.trim()
          ? body.bankId.trim()
          : target.bankId;
        if (!requestedBank) {
          throw new BadRequestException('Bank roles require a bankId.');
        }
        const [bank] = await this.database.db.select({ id: banks.id }).from(banks).where(eq(banks.id, requestedBank)).limit(1);
        if (!bank) throw new BadRequestException('Unknown bankId.');
        nextBankId = bank.id;
      } else {
        nextBankId = null;
      }
    } else {
      if (!BANK_ROLES.includes(nextRole)) {
        throw new ForbiddenException('Bank admins can only assign Bank Admin or Bank User roles.');
      }
      nextBankId = scope.bankId;
    }

    const statusChanged = nextStatus !== target.status;

    const updated = await this.database.db.transaction(async (tx) => {
      const [row] = await tx
        .update(users)
        .set({
          name: nextName,
          role: nextRole,
          status: nextStatus,
          bankId: nextBankId,
          ...(newPassword ? { passwordHash: hashPassword(newPassword) } : {}),
        })
        .where(eq(users.id, id))
        .returning();

      // Immediately revoke sessions if account is disabled or password is reset
      if (nextStatus === 'disabled' || newPassword) {
        await tx.delete(authSessions).where(eq(authSessions.userId, id));
      }

      await tx.insert(auditEntries).values({
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: statusChanged ? 'user_status_changed' : 'user_updated',
        targetType: 'user',
        targetId: row.id,
        bankId: row.bankId,
        before: { name: target.name, role: target.role, status: target.status, bankId: target.bankId },
        after: { email: row.email, name: row.name, role: row.role, status: row.status, bankId: row.bankId },
        comment: newPassword
          ? `Reset password and updated account ${row.email}.`
          : statusChanged
            ? `Changed account status for ${row.email} to ${row.status}.`
            : `Updated account details for ${row.email}.`,
      });

      return row;
    });

    return toDto(updated);
  }

  async remove(scope: TenantScope, actor: AuthenticatedUser, id: string): Promise<void> {
    if (id === actor.id) {
      throw new BadRequestException('You cannot delete your own account.');
    }

    const [target] = await this.database.db
      .select()
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    if (!target) {
      throw new NotFoundException('User not found.');
    }

    if (!scope.isSatimAdmin) {
      if (!scope.isBankAdmin || !scope.bankId || target.bankId !== scope.bankId) {
        throw new ForbiddenException('You can only delete users within your own bank.');
      }
    }

    await this.database.db.transaction(async (tx) => {
      await tx.delete(authSessions).where(eq(authSessions.userId, id));
      await tx.delete(users).where(eq(users.id, id));
      await tx.insert(auditEntries).values({
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'user_deleted',
        targetType: 'user',
        targetId: target.id,
        bankId: target.bankId,
        before: { email: target.email, name: target.name, role: target.role, status: target.status },
        after: null,
        comment: `Deleted user account ${target.email}.`,
      });
    });
  }
}
