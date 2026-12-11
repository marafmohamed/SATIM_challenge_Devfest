import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { TenantIsolationGuard } from '../auth/tenant-isolation.guard';
import { tenant, uuid } from '../read-context';
import { UsersService } from './users.service';

@Controller('users')
@UseGuards(AuthGuard, TenantIsolationGuard, RolesGuard)
@Roles('SATIM_ADMIN', 'BANK_ADMIN')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  list(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
    const { scope } = tenant(request);
    return this.usersService.list(scope, {
      search: typeof query.search === 'string' ? query.search : undefined,
      role: typeof query.role === 'string' ? query.role : undefined,
      status: typeof query.status === 'string' ? query.status : undefined,
      bankId: typeof query.bankId === 'string' ? query.bankId : undefined,
      page: query.page !== undefined ? Number(query.page) : undefined,
      pageSize: query.pageSize !== undefined ? Number(query.pageSize) : undefined,
    });
  }

  @Post()
  create(@Req() request: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    const { scope, user } = tenant(request);
    return this.usersService.create(scope, user, body ?? {});
  }

  @Patch(':id')
  update(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const { scope, user } = tenant(request);
    return this.usersService.update(scope, user, uuid(id, 'id'), body ?? {});
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    const { scope, user } = tenant(request);
    await this.usersService.remove(scope, user, uuid(id, 'id'));
  }
}
