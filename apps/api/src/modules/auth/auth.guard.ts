import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import type { AuthenticatedRequest } from './auth.types';
import { verifyDemoToken } from './token.util';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers.authorization;

    if (!header || !header.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing Bearer token.');
    }

    const token = header.slice('Bearer '.length).trim();
    const user = verifyDemoToken(token);
    if (!user) {
      throw new UnauthorizedException('Invalid or expired session token.');
    }

    request.user = user;
    request.tenantScope = this.authService.resolveTenantScope(user);
    return true;
  }
}
