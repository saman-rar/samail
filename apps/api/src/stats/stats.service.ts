import { Injectable } from '@nestjs/common';
import type { StatsOverview } from '@samail/contracts';

import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { ProjectsService } from '../projects/projects.service';
import { PrismaService } from '../prisma/prisma.service';

interface StatusRow {
  status: string;
  count: number;
}

interface HourRow {
  hour: Date;
  status: string;
  count: number;
}

@Injectable()
export class StatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
  ) {}

  /** Message outcomes and inbound volume for the last `hours` hours. */
  async overview(actor: AuthenticatedUser, projectId: string, hours = 24): Promise<StatsOverview> {
    await this.projects.assertRole(actor, projectId, ['OWNER', 'ADMIN', 'MEMBER']);

    const windowHours = Math.min(Math.max(hours, 1), 24 * 14);
    const to = new Date();
    const from = new Date(to.getTime() - windowHours * 60 * 60 * 1000);

    const [statusRows, hourRows, inbound] = await Promise.all([
      this.prisma.$queryRaw<StatusRow[]>`
        SELECT status, COUNT(*)::int AS count
        FROM messages
        WHERE "projectId" = ${projectId} AND "createdAt" >= ${from}
        GROUP BY status
      `,
      this.prisma.$queryRaw<HourRow[]>`
        SELECT date_trunc('hour', "createdAt") AS hour, status, COUNT(*)::int AS count
        FROM messages
        WHERE "projectId" = ${projectId} AND "createdAt" >= ${from}
        GROUP BY 1, 2
        ORDER BY 1 ASC
      `,
      this.prisma.inboundMessage.count({
        where: { projectId, receivedAt: { gte: from } },
      }),
    ]);

    const totals = { queued: 0, sent: 0, delivered: 0, bounced: 0, failed: 0 };
    for (const row of statusRows) {
      const key = row.status.toLowerCase() as keyof typeof totals;
      if (key in totals) totals[key] = Number(row.count);
    }

    const buckets = new Map<
      string,
      { queued: number; sent: number; delivered: number; bounced: number; failed: number }
    >();
    for (let index = 0; index < windowHours; index += 1) {
      const hour = new Date(from.getTime() + index * 60 * 60 * 1000);
      hour.setUTCMinutes(0, 0, 0);
      buckets.set(hour.toISOString(), {
        queued: 0,
        sent: 0,
        delivered: 0,
        bounced: 0,
        failed: 0,
      });
    }

    for (const row of hourRows) {
      const key = row.status.toLowerCase();
      const bucket = buckets.get(row.hour.toISOString());
      if (bucket && key in bucket) {
        bucket[key as keyof typeof bucket] = Number(row.count);
      }
    }

    return {
      from: from.toISOString(),
      to: to.toISOString(),
      totals: { ...totals, inbound },
      series: [...buckets.entries()].map(([hour, counts]) => ({ hour, ...counts })),
    };
  }
}
