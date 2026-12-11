import { Global, Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { RolesGuard } from './roles.guard';
import { TenantIsolationGuard } from './tenant-isolation.guard';

@Global()
@Module({
  controllers: [AuthController],
  providers: [AuthService, AuthGuard, RolesGuard, TenantIsolationGuard],
  exports: [AuthService, AuthGuard, RolesGuard, TenantIsolationGuard],
})
export class AuthModule {}
