import 'reflect-metadata';

import { Logger } from 'nestjs-pino';

import { createApp } from './app.factory';
import { loadEnvFiles } from './config/env-file';
import { EnvValidationError, loadConfig } from './config/env';

async function bootstrap(): Promise<void> {
  loadEnvFiles();
  const config = loadConfig();
  const app = await createApp(config);

  await app.listen({ port: config.port, host: '0.0.0.0' });

  const logger = app.get(Logger);
  logger.log(`Mailstack API listening on ${config.appBaseUrl} (env: ${config.nodeEnv})`);
  logger.log(`OpenAPI docs available at ${config.appBaseUrl}/api/docs`);
}

bootstrap().catch((error: unknown) => {
  if (error instanceof EnvValidationError) {
    process.stderr.write(`${error.message}\n`);
  } else {
    const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
    process.stderr.write(`Fatal error during bootstrap: ${detail}\n`);
  }

  process.exitCode = 1;
});
