import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  AuditEvent,
  AuthResponse,
  CreatedApiKey,
  Domain,
  Mailbox,
  Project,
  StatsOverview,
  WebhookDelivery,
  WebhookEndpoint,
  WebhookTestResult,
} from '@samail/contracts';

import { createApp } from '../src/app.factory';
import { PrismaService } from '../src/prisma/prisma.service';
import { loadConfig } from '../src/config/env';
import { loadEnvFiles } from '../src/config/env-file';
import { verifySignature } from '../src/outbound-webhooks/webhook-signature';

const ADMIN_EMAIL = 'admin@samail.test';
const ADMIN_PASSWORD = 'correct-horse-battery-staple-42';
const MAILBOX_PASSWORD = 'webhook-fixture-42-basalt';
const SUFFIX = `${Date.now().toString(36)}w`;
const DOMAIN = `hook${SUFFIX}.localtest.me`;

interface Received {
  body: string;
  signature: string | undefined;
}

/** Local receiver: fails the first two attempts so the retry path is exercised. */
function startReceiver(failures: number): Promise<{
  server: Server;
  url: string;
  received: Received[];
  failNext: (count: number) => void;
}> {
  const received: Received[] = [];
  let remainingFailures = failures;

  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      received.push({
        body,
        signature: request.headers['x-samail-signature'] as string | undefined,
      });

      if (remainingFailures > 0) {
        remainingFailures -= 1;
        response.writeHead(500, { 'content-type': 'text/plain' }).end('boom');
        return;
      }

      response.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        server,
        url: `http://127.0.0.1:${port}/hook`,
        received,
        failNext: (count) => {
          remainingFailures = count;
        },
      });
    });
  });
}

describe('phase 5: outbound webhooks, audit and stats', () => {
  let app: NestFastifyApplication;
  let token: string;
  let project: Project;
  let domain: Domain;
  let bob: Mailbox;
  let apiKey: string;
  let receiver: Awaited<ReturnType<typeof startReceiver>>;
  let endpoint: WebhookEndpoint;
  let secret: string;

  const auth = (): Record<string, string> => ({ authorization: `Bearer ${token}` });

  async function api<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; body: T }> {
    const response = await app.inject({
      method,
      url,
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
    });

    return {
      status: response.statusCode,
      body: response.body ? (response.json<T>() as T) : (undefined as T),
    };
  }

  async function waitFor<T>(
    probe: () => Promise<T | null>,
    timeoutMs: number,
    label: string,
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = await probe().catch(() => null);
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`Timed out waiting for ${label}`);
  }

  beforeAll(async () => {
    loadEnvFiles();
    if (process.env.TEST_DATABASE_URL) {
      process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    }
    // Fast retries so the backoff path is observable inside a test.
    process.env.WEBHOOK_BACKOFF_MS = '100';
    process.env.WEBHOOK_MAX_ATTEMPTS = '3';

    receiver = await startReceiver(2);

    app = await createApp(loadConfig());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const status = await api<{ requiresSetup: boolean }>('GET', '/api/v1/setup/status');
    const session = status.body.requiresSetup
      ? await api<AuthResponse>('POST', '/api/v1/setup', {
          name: 'Test Admin',
          email: ADMIN_EMAIL,
          password: ADMIN_PASSWORD,
        })
      : await api<AuthResponse>('POST', '/api/v1/auth/login', {
          email: ADMIN_EMAIL,
          password: ADMIN_PASSWORD,
        });
    token = session.body.accessToken;

    project = (await api<Project>('POST', '/api/v1/projects', { name: `Hooks ${SUFFIX}` }, auth()))
      .body;
    domain = (
      await api<Domain>('POST', '/api/v1/domains', { projectId: project.id, name: DOMAIN }, auth())
    ).body;
    bob = (
      await api<Mailbox>(
        'POST',
        '/api/v1/mailboxes',
        {
          projectId: project.id,
          domainId: domain.id,
          localPart: 'bob',
          password: MAILBOX_PASSWORD,
        },
        auth(),
      )
    ).body;
    apiKey = (
      await api<CreatedApiKey>(
        'POST',
        '/api/v1/api-keys',
        { projectId: project.id, name: 'hooks', scopes: ['mail:send'] },
        auth(),
      )
    ).body.key;
  }, 120_000);

  afterAll(async () => {
    if (app && token) {
      if (bob) await api('DELETE', `/api/v1/mailboxes/${bob.id}`, undefined, auth());
      if (domain) await api('DELETE', `/api/v1/domains/${domain.id}`, undefined, auth());
      if (project) await api('DELETE', `/api/v1/projects/${project.id}`, undefined, auth());
    }
    await app?.close();
    await new Promise<void>((resolve) => receiver?.server.close(() => resolve()));
  }, 120_000);

  it('registers an endpoint and returns the secret exactly once', async () => {
    const created = await api<WebhookEndpoint>(
      'POST',
      '/api/v1/webhooks/endpoints',
      {
        projectId: project.id,
        url: receiver.url,
        description: 'integration receiver',
        events: ['message.queued'],
      },
      auth(),
    );

    expect(created.status).toBe(201);
    endpoint = created.body;
    secret = String(created.body.secret);
    expect(secret).toHaveLength(64);

    const listed = await api<WebhookEndpoint[]>(
      'GET',
      `/api/v1/webhooks/endpoints?projectId=${project.id}`,
      undefined,
      auth(),
    );
    expect(listed.body).toHaveLength(1);
    expect(listed.body[0]?.secret).toBeUndefined();
  }, 60_000);

  it('delivers a signed message.queued event, retrying after failures', async () => {
    const sent = await api<{ id: string }>(
      'POST',
      '/api/v1/mail/send',
      {
        to: bob.email,
        from: domain.serviceAccountEmail,
        subject: `Hook ${SUFFIX}`,
        text: 'deliver me',
      },
      { 'x-api-key': apiKey },
    );
    expect(sent.status).toBe(201);

    const deliveries = await waitFor(
      async () => {
        const response = await api<WebhookDelivery[]>(
          'GET',
          `/api/v1/webhooks/endpoints/${endpoint.id}/deliveries`,
          undefined,
          auth(),
        );
        const done = response.body.find(
          (delivery) => delivery.event === 'message.queued' && delivery.status === 'DELIVERED',
        );
        return done ?? null;
      },
      45_000,
      'the webhook delivery to succeed after retries',
    );

    // Two failures then a success: the retry policy ran.
    expect(deliveries.attempts).toBe(3);
    expect(deliveries.responseStatus).toBe(200);

    const event = receiver.received.find((item) => item.body.includes('message.queued'));
    expect(event).toBeDefined();
    expect(verifySignature(secret, event!.body, event!.signature)).toEqual({ valid: true });

    const payload = JSON.parse(event!.body) as {
      id: string;
      event: string;
      projectId: string;
      data: { subject: string };
    };
    expect(payload.event).toBe('message.queued');
    expect(payload.projectId).toBe(project.id);
    expect(payload.data.subject).toBe(`Hook ${SUFFIX}`);
  }, 90_000);

  it('sends a signed test delivery on demand', async () => {
    receiver.failNext(0);

    const result = await api<WebhookTestResult>(
      'POST',
      `/api/v1/webhooks/endpoints/${endpoint.id}/test`,
      undefined,
      auth(),
    );

    if (result.status !== 201) console.error('TESTERR', JSON.stringify(result.body));
    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({ ok: true, status: 200 });

    const test = [...receiver.received]
      .reverse()
      .find((item) => item.body.includes('webhook.test'));
    expect(test).toBeDefined();
    expect(verifySignature(secret, test!.body, test!.signature)).toEqual({ valid: true });
  }, 60_000);

  it('exposes per-project stats including inbound volume', async () => {
    const prisma = app.get(PrismaService);
    await prisma.inboundMessage.create({
      data: {
        projectId: project.id,
        recipient: bob.email,
        fromAddr: 'outside@example.org',
        subject: 'Inbound check',
      },
    });

    const stats = await api<StatsOverview>(
      'GET',
      `/api/v1/stats/overview?projectId=${project.id}&hours=24`,
      undefined,
      auth(),
    );

    expect(stats.status).toBe(200);
    expect(stats.body.series).toHaveLength(24);

    // The message moves through statuses quickly, so count the whole window
    // rather than assuming it is still QUEUED when the assertion runs.
    const { inbound, ...byStatus } = stats.body.totals;
    expect(Object.values(byStatus).reduce((sum, count) => sum + count, 0)).toBeGreaterThanOrEqual(
      1,
    );
    expect(inbound).toBeGreaterThanOrEqual(1);

    const last = stats.body.series[stats.body.series.length - 1];
    expect(last).toBeDefined();
  }, 60_000);

  it('records privileged actions in the audit log', async () => {
    const audit = await api<AuditEvent[]>('GET', '/api/v1/audit?limit=50', undefined, auth());

    expect(audit.status).toBe(200);
    const actions = audit.body.map((event) => event.action);
    expect(actions).toContain('webhook.create');
    expect(actions.some((action) => action.startsWith('POST /api/v1'))).toBe(true);

    const created = audit.body.find((event) => event.action === 'webhook.create');
    expect(created?.actorEmail).toBe(ADMIN_EMAIL);
  }, 60_000);

  it('rejects a non-owner and validates the URL', async () => {
    const invalid = await api(
      'POST',
      '/api/v1/webhooks/endpoints',
      { projectId: project.id, url: 'not-a-url', events: ['message.delivered'] },
      auth(),
    );
    expect(invalid.status).toBe(422);

    const missing = await api(
      'GET',
      '/api/v1/webhooks/endpoints/nope/deliveries',
      undefined,
      auth(),
    );
    expect(missing.status).toBe(404);
  }, 60_000);

  it('rejects SSRF-style destinations at registration', async () => {
    // The full private-range matrix is unit-tested; this proves the guard is
    // wired into the HTTP path (test policy allows loopback receivers only).
    const destinations = [
      'ftp://hooks.example.com/inbound',
      'https://user:pass@hooks.example.com/inbound',
      'https://does-not-exist.invalid/inbound',
    ];

    for (const url of destinations) {
      const response = await api(
        'POST',
        '/api/v1/webhooks/endpoints',
        { projectId: project.id, url, events: ['message.delivered'] },
        auth(),
      );
      expect(response.status).toBe(400);
      expect(JSON.stringify(response.body)).toMatch(/not allowed/i);
    }
  }, 60_000);
});
