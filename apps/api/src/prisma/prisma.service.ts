import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

import { APP_CONFIG } from '../config/config.constants';
import type { AppConfig } from '../config/env';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    super({
      datasourceUrl: config.databaseUrl,
      log: config.isProduction ? ['warn', 'error'] : ['warn', 'error'],
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log('Connected to PostgreSQL');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /**
   * Round-trips a trivial query and returns the measured latency in
   * milliseconds. Used by the health endpoint, which must never throw.
   */
  async ping(): Promise<number> {
    const startedAt = performance.now();
    await this.$queryRaw`SELECT 1`;
    return Math.round((performance.now() - startedAt) * 100) / 100;
  }
}
