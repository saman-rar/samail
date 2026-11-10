import { Global, Module } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';

import { APP_CONFIG } from './config.constants';
import type { AppConfig } from './env';

/**
 * Exposes the validated `AppConfig` object to every module without re-reading
 * `process.env` at runtime.
 */
@Global()
@Module({})
export class ConfigModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: ConfigModule,
      global: true,
      providers: [{ provide: APP_CONFIG, useValue: config }],
      exports: [APP_CONFIG],
    };
  }
}
