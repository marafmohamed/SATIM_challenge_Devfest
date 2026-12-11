import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import type { AuthenticatedRequest } from './auth.types';
import { TenantIsolationGuard } from './tenant-isolation.guard';

interface LoginDto {
  email?: string;
  password?: string;
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  async login(@Body() body: LoginDto) {
    if (!body?.email || typeof body.email !== 'string') {
      throw new BadRequestException('email is required.');
    }

    return this.authService.login(body.email, body.password);
  }

  @Get('accounts')
  async accounts() {
    const accounts = await this.authService.listDemoAccounts();
    return { accounts };
  }

  @Get('me')
  @UseGuards(AuthGuard, TenantIsolationGuard)
  me(@Req() request: AuthenticatedRequest) {
    return {
      user: request.user,
      tenantScope: request.tenantScope,
    };
  }
}
