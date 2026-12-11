import {
  CanActivate,
  BadRequestException,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { isSatimRole, type AuthenticatedRequest } from './auth.types';

/**
 * Enforces strict bank_id tenant isolation across member banks.
 * - OPERATOR can inspect global data or filter by any bankId.
 * - BANK_ADMIN / BANK_USER are strictly pinned to their own bankId and
 *   receive 403 Forbidden if they request or submit a different bankId.
 */
@Injectable()
export class TenantIsolationGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;

    if (!user) {
      throw new UnauthorizedException('Authentication required before tenant check.');
    }

    if (request.query?.bankId !== undefined && (
      typeof request.query.bankId !== 'string' || !request.query.bankId.trim()
      || request.query.bankId.trim().length > 64
    )) {
      throw new BadRequestException('Provide one valid bankId.');
    }
    const queryBankId =
      typeof request.query?.bankId === 'string' && request.query.bankId.trim() !== ''
        ? request.query.bankId.trim()
        : null;

    const bodyRecord = request.body as Record<string, unknown> | undefined;
    const bodyBankId =
      typeof bodyRecord?.bankId === 'string' && bodyRecord.bankId.trim() !== ''
        ? bodyRecord.bankId.trim()
        : null;

    const requestedBankId = queryBankId ?? bodyBankId;

    if (!isSatimRole(user.role)) {
      if (!user.bankId) {
        throw new ForbiddenException('Bank account is missing tenant bank_id.');
      }

      if (requestedBankId && requestedBankId !== user.bankId) {
        throw new ForbiddenException(
          'Tenant isolation violation: cross-bank access is forbidden.',
        );
      }
    }

    request.tenantScope = this.authService.resolveTenantScope(
      user,
      requestedBankId,
    );
    return true;
  }
}
