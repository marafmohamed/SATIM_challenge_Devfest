import { createHash } from 'node:crypto';
import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { and, asc, eq, gt, lte } from 'drizzle-orm';
import { DatabaseService } from '../../db/database.service';
import { authSessions, users } from '../../db/schema';
import { isSatimRole, type AuthenticatedUser, type TenantScope } from './auth.types';
import { createSessionToken, hashSessionToken, SESSION_DURATION_MS } from './token.util';
import { DEMO_LOGINS } from './demo-logins';

@Injectable()
export class AuthService {
  constructor(private readonly database: DatabaseService) {}

  private hashPassword(plain: string): string {
    return createHash('sha256').update(`satim-demo:${plain}`).digest('hex');
  }

  async login(
    email: string,
    password: string,
  ) {
    const identifier = email.trim().toLowerCase();
    const demoLogin = Object.hasOwn(DEMO_LOGINS, identifier)
      ? DEMO_LOGINS[identifier as keyof typeof DEMO_LOGINS]
      : Object.values(DEMO_LOGINS).find(
        (account) => account.loginEmail === identifier || account.email === identifier,
      );
    const normalizedEmail = demoLogin?.email ?? identifier;
    const [record] = await this.database.db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (!record || !password || this.hashPassword(password) !== record.passwordHash) {
      throw new UnauthorizedException('Invalid credentials.');
    }
    if (record.status === 'disabled') {
      throw new UnauthorizedException('This account is disabled.');
    }

    const user: AuthenticatedUser = {
      id: record.id,
      email: record.email,
      name: record.name,
      role: record.role,
      status: record.status,
      bankId: record.bankId ?? null,
    };

    const token = createSessionToken();
    const now = new Date();
    const expiresAt = new Date(+now + SESSION_DURATION_MS);
    await this.database.db.transaction(async (db) => {
      await db.delete(authSessions).where(lte(authSessions.expiresAt, now));
      await db.insert(authSessions).values({ tokenHash: hashSessionToken(token), userId: user.id, expiresAt });
      await db.update(users).set({ lastLoginAt: now }).where(eq(users.id, user.id));
    });
    return { token, expiresAt, user, tenantScope: this.resolveTenantScope(user) };
  }

  async findSession(token: string) {
    const [session] = await this.database.db.select({
      user: {
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        status: users.status,
        bankId: users.bankId,
      },
      expiresAt: authSessions.expiresAt,
    }).from(authSessions)
      .innerJoin(users, eq(users.id, authSessions.userId))
      .where(and(
        eq(authSessions.tokenHash, hashSessionToken(token)),
        gt(authSessions.expiresAt, new Date()),
        eq(users.status, 'active'),
      ))
      .limit(1);
    if (!session) throw new UnauthorizedException('Invalid or expired session.');
    return session;
  }

  async changeOwnPassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
    if (!newPassword || newPassword.length < 4 || newPassword.length > 128) {
      throw new BadRequestException('New password must be between 4 and 128 characters.');
    }
    const [record] = await this.database.db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!record || this.hashPassword(currentPassword) !== record.passwordHash) {
      throw new UnauthorizedException('Current password is incorrect.');
    }
    await this.database.db
      .update(users)
      .set({ passwordHash: this.hashPassword(newPassword) })
      .where(eq(users.id, userId));
  }

  async logout(token: string): Promise<void> {
    await this.database.db.delete(authSessions).where(eq(authSessions.tokenHash, hashSessionToken(token)));
  }

  async listDemoAccounts(): Promise<AuthenticatedUser[]> {
    const records = await this.database.db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        bankId: users.bankId,
      })
      .from(users)
      .orderBy(asc(users.role), asc(users.email));

    return records.map((r) => ({
      ...r,
      bankId: r.bankId ?? null,
    }));
  }

  resolveTenantScope(
    user: AuthenticatedUser,
    requestedBankId?: string | null,
  ): TenantScope {
    const isSatimAdmin = user.role === 'SATIM_ADMIN';
    const isOperator = isSatimRole(user.role);
    const isBankAdmin = user.role === 'BANK_ADMIN';

    return {
      scope: isOperator ? 'global' : 'bank',
      bankId: user.bankId,
      effectiveBankId: isOperator ? (requestedBankId ?? null) : user.bankId,
      isSatimAdmin,
      isOperator,
      isBankAdmin,
      canDeclareEvents: isOperator || isBankAdmin,
      canApproveEvents: isOperator,
      canConfigureThresholds: isOperator,
      canManageUsers: isSatimAdmin || isBankAdmin,
    };
  }
}
