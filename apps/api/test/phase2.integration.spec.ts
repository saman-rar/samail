import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { AuthResponse, Domain, Mailbox, Project } from '@mailstack/contracts';
import { ImapFlow } from 'imapflow';

import { createApp } from '../src/app.factory';
import { loadConfig } from '../src/config/env';
import { loadEnvFiles } from '../src/config/env-file';

const TEST_EMAIL = 'admin@mailstack.test';
const TEST_PASSWORD = 'correct-horse-battery-staple-42';
const MAILBOX_PASSWORD = 'cobalt-tangerine-42-quartz';
const SUFFIX = Date.now().toString(36);

/**
 * End-to-end phase 2 flow against real PostgreSQL and a real Stalwart server.
 *
 * Set TEST_DATABASE_URL to run against a dedicated database (recommended);
 * otherwise the configured DATABASE_URL is used and every created row is
 * removed at the end by the API itself.
 */
describe('phase 2: auth, projects, domains, mailboxes', () => {
  let app: NestFastifyApplication;
  let token: string;
  let project: Project;
  let domain: Domain;
  let mailbox: Mailbox;

  const auth = (): Record<string, string> => ({ authorization: `Bearer ${token}` });

  async function post<T>(
    url: string,
    body: unknown,
    headers: Record<string, string> = {},
  ): Promise<T> {
    const response = await app.inject({
      method: 'POST',
      url,
      payload: JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...headers },
    });
    if (response.statusCode >= 400) {
      throw new Error(`${url} -> ${response.statusCode}: ${response.body}`);
    }
    return response.json<T>();
  }

  beforeAll(async () => {
    loadEnvFiles();
    if (process.env.TEST_DATABASE_URL) {
      process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    }
    app = await createApp(loadConfig());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const statusResponse = await app.inject({ method: 'GET', url: '/api/v1/setup/status' });
    const status = statusResponse.json<{ requiresSetup: boolean }>();

    const session = status.requiresSetup
      ? await post<AuthResponse>('/api/v1/setup', {
          name: 'Test Admin',
          email: TEST_EMAIL,
          password: TEST_PASSWORD,
        })
      : await post<AuthResponse>('/api/v1/auth/login', {
          email: TEST_EMAIL,
          password: TEST_PASSWORD,
        });

    token = session.accessToken;
  });

  afterAll(async () => {
    // Best-effort cleanup in dependency order; the API removes Stalwart objects too.
    if (app && token) {
      if (mailbox) {
        await app.inject({
          method: 'DELETE',
          url: `/api/v1/mailboxes/${mailbox.id}`,
          headers: auth(),
        });
      }
      if (domain) {
        await app.inject({
          method: 'DELETE',
          url: `/api/v1/domains/${domain.id}`,
          headers: auth(),
        });
      }
      if (project) {
        await app.inject({
          method: 'DELETE',
          url: `/api/v1/projects/${project.id}`,
          headers: auth(),
        });
      }
    }
    await app?.close();
  });

  it('exposes the authenticated profile', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: auth() });
    expect(response.statusCode).toBe(200);
    expect(response.json<{ email: string }>().email).toBe(TEST_EMAIL);
  });

  it('rejects unauthenticated access to business routes', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/projects' });
    expect(response.statusCode).toBe(401);
    expect(response.json<{ code: string }>().code).toBe('UNAUTHORIZED');
  });

  it('creates a project owned by the caller', async () => {
    project = await post<Project>('/api/v1/projects', { name: `Acme ${SUFFIX}` }, auth());

    expect(project.id).toBeTruthy();
    expect(project.role).toBe('OWNER');
    expect(project.slug).toContain('acme');
  });

  it('registers the domain in Stalwart and returns its DNS records', async () => {
    domain = await post<Domain>(
      '/api/v1/domains',
      { projectId: project.id, name: `t${SUFFIX}.localtest.me` },
      auth(),
    );

    expect(domain.status).toBe('PENDING');
    expect(domain.serviceAccountEmail).toBe(`noreply@t${SUFFIX}.localtest.me`);

    const types = domain.records.map((record) => record.type);
    expect(new Set(types)).toEqual(new Set(['DKIM', 'DMARC', 'MX', 'PTR', 'SPF']));

    // Stalwart publishes one DKIM record per algorithm (ed25519 + RSA).
    const dkim = domain.records.filter((record) => record.type === 'DKIM');
    expect(dkim.length).toBeGreaterThanOrEqual(1);
    expect(dkim[0]?.expectedValue).toContain('v=DKIM1');
    expect(domain.dkimSelector).not.toBe('default');
  });

  it('creates a mailbox that can authenticate over IMAP', async () => {
    mailbox = await post<Mailbox>(
      '/api/v1/mailboxes',
      {
        projectId: project.id,
        domainId: domain.id,
        localPart: 'alice',
        password: MAILBOX_PASSWORD,
        displayName: 'Alice',
      },
      auth(),
    );

    expect(mailbox.email).toBe(`alice@t${SUFFIX}.localtest.me`);

    const client = new ImapFlow({
      host: '127.0.0.1',
      port: 993,
      secure: true,
      auth: { user: mailbox.email, pass: MAILBOX_PASSWORD },
      tls: { rejectUnauthorized: false },
      logger: false,
    });

    await client.connect();
    const folders = await client.list();
    await client.logout();

    expect(folders.length).toBeGreaterThan(0);
  }, 30_000);

  it('rejects a wrong mailbox password', async () => {
    const client = new ImapFlow({
      host: '127.0.0.1',
      port: 993,
      secure: true,
      auth: { user: mailbox.email, pass: 'definitely-not-the-password' },
      tls: { rejectUnauthorized: false },
      logger: false,
    });

    await expect(client.connect()).rejects.toBeTruthy();
  }, 30_000);

  it('runs live DNS lookups and records per-record statuses', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/v1/domains/${domain.id}/verify`,
      headers: auth(),
    });

    expect(response.statusCode).toBe(201);
    const result = response.json<{
      status: string;
      records: Array<{ type: string; status: string; lastCheckedAt: string | null }>;
    }>();

    // No public DNS records exist for the generated test domain, so verification fails honestly.
    expect(result.status).toBe('FAILED');
    expect(result.records.length).toBeGreaterThanOrEqual(5);
    for (const record of result.records) {
      expect(record.lastCheckedAt).toBeTruthy();
      expect(['PASS', 'FAIL']).toContain(record.status);
    }
  });

  it('deletes mailbox, domain and project', async () => {
    const mailboxDelete = await app.inject({
      method: 'DELETE',
      url: `/api/v1/mailboxes/${mailbox.id}`,
      headers: auth(),
    });
    expect(mailboxDelete.statusCode).toBe(200);

    const domainDelete = await app.inject({
      method: 'DELETE',
      url: `/api/v1/domains/${domain.id}`,
      headers: auth(),
    });
    expect(domainDelete.statusCode).toBe(200);

    const projectDelete = await app.inject({
      method: 'DELETE',
      url: `/api/v1/projects/${project.id}`,
      headers: auth(),
    });
    expect(projectDelete.statusCode).toBe(200);

    mailbox = undefined as unknown as Mailbox;
    domain = undefined as unknown as Domain;
    project = undefined as unknown as Project;
  });
});
