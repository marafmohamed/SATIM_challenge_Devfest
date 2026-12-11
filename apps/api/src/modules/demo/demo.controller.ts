import { Controller, ForbiddenException, HttpCode, Post, UseGuards } from '@nestjs/common';
import { DatabaseService } from '../../db/database.service';
import { getAppReferenceTime } from '../../db/dataset-mapping';
import { resetMutableLiveState } from '../../db/seed-dataset';
import { AuthGuard } from '../auth/auth.guard';

@Controller('demo')
@UseGuards(AuthGuard)
export class DemoController {
  constructor(private readonly database: DatabaseService) {}

  @Post('reset')
  @HttpCode(200)
  async reset() {
    if (process.env.DEMO_RESET_ENABLED === 'false') {
      throw new ForbiddenException('Demo reset is disabled.');
    }
    const startedAt = Date.now();
    const summary = await resetMutableLiveState(this.database.db);
    return {
      ok: true,
      referenceTime: getAppReferenceTime().toISOString(),
      durationMs: Date.now() - startedAt,
      ...summary,
    };
  }
}
