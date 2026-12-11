import type { Request } from 'express';
import type { UserRole, UserStatus } from '../../db/schema';

export function isSatimRole(role: UserRole): boolean {
  return role === 'SATIM_ADMIN' || role === 'OPERATOR';
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  status?: UserStatus;
  bankId: string | null;
}

export interface TenantScope {
  scope: 'global' | 'bank';
  bankId: string | null;
  effectiveBankId: string | null;
  isSatimAdmin: boolean;
  isOperator: boolean;
  isBankAdmin: boolean;
  canDeclareEvents: boolean;
  canApproveEvents: boolean;
  canConfigureThresholds: boolean;
  canManageUsers: boolean;
}

export interface AuthenticatedRequest extends Request {
  sessionExpiresAt?: Date;
  user?: AuthenticatedUser;
  tenantScope?: TenantScope;
}
