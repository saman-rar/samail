import type { PrismaService } from '../prisma/prisma.service';
import { HealthService } from './health.service';

function createPrisma(ping: () => Promise<number>): PrismaService {
  return { ping } as unknown as PrismaService;
}

describe('HealthService', () => {
  it('reports ok when the database answers', async () => {
    const service = new HealthService(createPrisma(async () => 2.25));
    const health = await service.check();

    expect(health.status).toBe('ok');
    expect(health.db).toBe('ok');
    expect(health.dbLatencyMs).toBe(2.25);
    expect(health.version).toBe('0.1.0');
    expect(Number.isInteger(health.uptimeSeconds)).toBe(true);
    expect(() => new Date(health.timestamp).toISOString()).not.toThrow();
  });

  it('degrades instead of throwing when the database fails', async () => {
    const service = new HealthService(
      createPrisma(async () => {
        throw new Error('connection refused');
      }),
    );

    const health = await service.check();

    expect(health.status).toBe('degraded');
    expect(health.db).toBe('error');
    expect(health.dbLatencyMs).toBeNull();
  });
});
