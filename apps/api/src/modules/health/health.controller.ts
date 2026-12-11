import { Controller, Get } from '@nestjs/common';
import { DatabaseService } from '../../db/database.service';

@Controller('health')
export class HealthController {
  constructor(private readonly database: DatabaseService) {}

  @Get()
  async check() {
    const dbOk = await this.database.checkConnection();
    const aiAssistantEnabled = process.env.AI_ASSISTANT_ENABLED === 'true';

    return {
      status: dbOk ? 'ok' : 'degraded',
      service: 'transaction-forecast-api',
      database: dbOk ? 'up' : 'down',
      aiAssistantEnabled,
      timestamp: new Date().toISOString(),
    };
  }
}
