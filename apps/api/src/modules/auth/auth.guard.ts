import {
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import type { AuthenticatedRequest } from './auth.types';
import { readBearerToken } from './token.util';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = readBearerToken(request.headers.authorization);
    const { user, expiresAt } = await this.authService.findSession(token);
    request.user = user;
    request.tenantScope = this.authService.resolveTenantScope(user);
    request.sessionExpiresAt = expiresAt;
    return true;
  }
}
