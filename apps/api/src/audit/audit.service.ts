import { Injectable, Logger } from '@nestjs/common';
import type { AuditEvent, Prisma } from '@prisma/client';

import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';

export interface AuditInput {
  actor?: AuthenticatedUser | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  projectId?: string | null;
  ip?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface AuditFilters {
  limit?: number;
  action?: string;
  projectId?: string;
}

/**
 * Append-only audit trail. Recording never throws: losing an audit row must not
 * fail the request that produced it, so failures are logged and swallowed.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(input: AuditInput): Promise<void> {
    try {
      await this.prisma.auditEvent.create({
        data: {
          actorId: input.actor?.id ?? null,
          actorEmail: input.actor?.email ?? null,
          action: input.action,
          targetType: input.targetType ?? null,
          targetId: input.targetId ?? null,
          projectId: input.projectId ?? null,
          ip: input.ip ?? null,
          metadata: (input.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
        },
      });
    } catch (error) {
      this.logger.warn(
        `Could not write the audit event "${input.action}": ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  async list(filters: AuditFilters): Promise<AuditEvent[]> {
    return this.prisma.auditEvent.findMany({
      where: {
        ...(filters.action ? { action: filters.action } : {}),
        ...(filters.projectId ? { projectId: filters.projectId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(filters.limit ?? 50, 1), 200),
    });
  }
}
