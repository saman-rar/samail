import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { HealthResponseSchema } from '@mailstack/contracts';

import { createApp } from '../src/app.factory';
import { loadEnvFiles } from '../src/config/env-file';
import { loadConfig } from '../src/config/env';

/**
 * Runs against a real PostgreSQL instance (see `.env`: DATABASE_URL must point
 * at the mailstack database, not Stalwart's).
 */
describe('GET /health (integration, real PostgreSQL)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    loadEnvFiles();
    app = await createApp(loadConfig());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns 200 with db:ok', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    const body = HealthResponseSchema.parse(response.json());
    expect(body.status).toBe('ok');
    expect(body.db).toBe('ok');
    expect(body.dbLatencyMs).not.toBeNull();
  });

  it('does not serve business routes without the version prefix', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(response.statusCode).toBe(404);
  });

  it('serves the OpenAPI document and the Swagger UI', async () => {
    const document = await app.inject({ method: 'GET', url: '/api/docs/openapi.json' });
    expect(document.statusCode).toBe(200);
    expect(document.json()).toMatchObject({
      openapi: expect.stringContaining('3.'),
      info: { title: 'Mailstack API' },
    });

    const ui = await app.inject({ method: 'GET', url: '/api/docs' });
    expect(ui.statusCode).toBe(200);
    expect(ui.headers['content-type']).toContain('text/html');
    expect(ui.body).toContain('swagger-ui');
  });

  it('returns the ApiError contract for unknown routes', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/does-not-exist' });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({
      statusCode: 404,
      code: 'NOT_FOUND',
    });
    expect(response.headers['x-request-id']).toBeDefined();
  });
});
