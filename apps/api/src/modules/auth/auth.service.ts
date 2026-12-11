import { createHash } from 'node:crypto';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { DatabaseService } from '../../db/database.service';
import { users } from '../../db/schema';
import type { AuthenticatedUser, TenantScope } from './auth.types';
import { signDemoToken } from './token.util';

@Injectable()
export class AuthService {
  constructor(private readonly database: DatabaseService) {}

  private hashPassword(plain: string): string {
    return createHash('sha256').update(`satim-demo:${plain}`).digest('hex');
  }

  async login(
    email: string,
    password?: string,
  ): Promise<{ token: string; user: AuthenticatedUser; tenantScope: TenantScope }> {
    const normalizedEmail = email.trim().toLowerCase();
    const [record] = await this.database.db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (!record) {
      throw new UnauthorizedException('Unknown demo account.');
    }

    if (password !== undefined && password !== '') {
      const expectedHash = this.hashPassword(password);
      if (expectedHash !== record.passwordHash) {
        throw new UnauthorizedException('Invalid credentials.');
      }
    }

    const user: AuthenticatedUser = {
      id: record.id,
      email: record.email,
      name: record.name,
      role: record.role,
      bankId: record.bankId ?? null,
    };

    return {
      token: signDemoToken(user),
      user,
      tenantScope: this.resolveTenantScope(user),
    };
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
    const isOperator = user.role === 'OPERATOR';
    const isBankAdmin = user.role === 'BANK_ADMIN';

    return {
      scope: isOperator ? 'global' : 'bank',
      bankId: user.bankId,
      effectiveBankId: isOperator ? (requestedBankId ?? null) : user.bankId,
      isOperator,
      isBankAdmin,
      canDeclareEvents: isOperator || isBankAdmin,
      canApproveEvents: isOperator,
      canConfigureThresholds: isOperator,
    };
  }
}
