import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import type { AuthenticatedRequest } from './auth.types';
import { Roles } from './roles.decorator';
import { RolesGuard } from './roles.guard';
import { TenantIsolationGuard } from './tenant-isolation.guard';
import { readBearerToken } from './token.util';

interface LoginDto {
  email?: string;
  password?: string;
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  @Header('Cache-Control', 'no-store')
  async login(@Body() body: LoginDto) {
    if (typeof body?.email !== 'string' || !body.email.trim() || body.email.length > 255) {
      throw new BadRequestException('Provide an email or demo username.');
    }
    if (typeof body.password !== 'string' || !body.password || body.password.length > 1024) {
      throw new BadRequestException('Provide a password.');
    }

    return this.authService.login(body.email, body.password);
  }

  @Get('accounts')
  @Header('Cache-Control', 'no-store')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('SATIM_ADMIN')
  async accounts() {
    const accounts = await this.authService.listDemoAccounts();
    return { accounts };
  }

  @Get('me')
  @Header('Cache-Control', 'no-store')
  @UseGuards(AuthGuard, TenantIsolationGuard)
  me(@Req() request: AuthenticatedRequest) {
    return {
      user: request.user,
      tenantScope: request.tenantScope,
      expiresAt: request.sessionExpiresAt,
    };
  }

  @Post('logout')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  logout(@Headers('authorization') authorization?: string) {
    return this.authService.logout(readBearerToken(authorization));
  }

  @Patch('password')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  @UseGuards(AuthGuard, TenantIsolationGuard)
  async changePassword(
    @Req() request: AuthenticatedRequest,
    @Body() body: { currentPassword?: string; newPassword?: string },
  ) {
    if (typeof body?.currentPassword !== 'string' || typeof body?.newPassword !== 'string') {
      throw new BadRequestException('Provide currentPassword and newPassword.');
    }
    await this.authService.changeOwnPassword(
      request.user!.id,
      body.currentPassword,
      body.newPassword,
    );
  }
}
