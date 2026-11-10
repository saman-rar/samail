import { Injectable, Logger } from '@nestjs/common';
import type { HealthResponse } from '@mailstack/contracts';

import { MAILSTACK_VERSION } from '../common/version';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(private readonly prisma: PrismaService) {}

  async check(): Promise<HealthResponse> {
    let db: HealthResponse['db'] = 'error';
    let dbLatencyMs: number | null = null;

    try {
      dbLatencyMs = await this.prisma.ping();
      db = 'ok';
    } catch (error) {
      this.logger.warn(`Database health check failed: ${describeError(error)}`);
    }

    return {
      status: db === 'ok' ? 'ok' : 'degraded',
      db,
      dbLatencyMs,
      version: MAILSTACK_VERSION,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
