import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { algiersJsonReplacer } from './common/algiers-time';

loadEnv();
loadEnv({ path: resolve(process.cwd(), '../../.env') });

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);

  // Spec: timestamps are ISO 8601 in Africa/Algiers (+01:00), never UTC `Z`.
  app.getHttpAdapter().getInstance().set('json replacer', algiersJsonReplacer);

  app.setGlobalPrefix('api');

  const origins = (process.env.CORS_ORIGIN ?? 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.enableCors({
    origin: origins,
    credentials: true,
  });

  app.enableShutdownHooks();

  const port = Number(process.env.API_PORT ?? 4000);
  await app.listen(port);
  console.log(`API listening on http://localhost:${port}/api`);
}

bootstrap().catch((err: unknown) => {
  console.error('Failed to start API:', err);
  process.exit(1);
});
