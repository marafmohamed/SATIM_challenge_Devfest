import type { Request } from 'express';
import type { UserRole } from '../../db/schema';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  bankId: string | null;
}

export interface TenantScope {
  scope: 'global' | 'bank';
  bankId: string | null;
  effectiveBankId: string | null;
  isOperator: boolean;
  isBankAdmin: boolean;
  canDeclareEvents: boolean;
  canApproveEvents: boolean;
  canConfigureThresholds: boolean;
}

export interface AuthenticatedRequest extends Request {
  sessionExpiresAt?: Date;
  user?: AuthenticatedUser;
  tenantScope?: TenantScope;
}
