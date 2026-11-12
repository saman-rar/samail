import { execFileSync } from 'node:child_process';

import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  AuthResponse,
  CreatedApiKey,
  Domain,
  Mailbox,
  MessageDetail,
  Project,
} from '@samail/contracts';
import { ImapFlow } from 'imapflow';

import { createApp } from '../src/app.factory';
import { loadConfig } from '../src/config/env';
import { loadEnvFiles } from '../src/config/env-file';
import { PrismaService } from '../src/prisma/prisma.service';

const ADMIN_EMAIL = 'admin@samail.test';
const ADMIN_PASSWORD = 'correct-horse-battery-staple-42';
const MAILBOX_PASSWORD = 'cobalt-tangerine-42-quartz';

const A_DOMAIN = 'a.localtest.me';
const B_DOMAIN = 'b.localtest.me';

const config = loadConfigAfterEnv();

/**
 * Cross-domain delivery proof: a message sent from a service account on
 * `a.localtest.me` to a mailbox on `b.localtest.me` must arrive over IMAP and
 * reach DELIVERED through a **real** Stalwart webhook delivered to this test's
 * own listener. Nothing in this spec posts a webhook payload.
 */
describe('phase 3: two-domain delivery with the real Stalwart webhook', () => {
  let app: NestFastifyApplication;
  let prisma: PrismaService;
  let token: string;
  let project: Project;
  let domainA: Domain;
  let domainB: Domain;
  let bob: Mailbox;
  let apiKey: string;
  let webhookPort: number;
  let previousHookUrl: string | undefined;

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
      headers: { 'content-type': 'application/json', ...headers },
    });

    return {
      status: response.statusCode,
      body: response.body ? (response.json<T>() as T) : (undefined as T),
    };
  }

  async function jmap(
    methodCalls: Array<[string, Record<string, unknown>, string]>,
  ): Promise<Array<[string, Record<string, unknown>]>> {
    const credentials = Buffer.from(
      `${config.stalwart.adminUser}:${config.stalwart.adminPassword}`,
    ).toString('base64');

    const response = await fetch(`${config.stalwart.baseUrl}/jmap/`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${credentials}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        using: ['urn:ietf:params:jmap:core', 'urn:stalwart:jmap'],
        methodCalls,
      }),
    });

    const payload = (await response.json()) as {
      methodResponses?: Array<[string, Record<string, unknown>]>;
    };
    return payload.methodResponses ?? [];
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
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
    throw new Error(`Timed out waiting for ${label}`);
  }

  async function waitForStatus(
    messageId: string,
    expected: MessageDetail['status'],
    timeoutMs: number,
  ): Promise<MessageDetail> {
    return waitFor(
      async () => {
        const { status, body } = await api<MessageDetail>(
          'GET',
          `/api/v1/messages/${messageId}`,
          undefined,
          auth(),
        );
        if (status !== 200) return null;
        return body.status === expected ? body : null;
      },
      timeoutMs,
      `message ${messageId} to reach ${expected}`,
    );
  }

  async function waitForMessage(messageId: string, timeoutMs: number): Promise<MessageDetail> {
    return waitForStatus(messageId, 'DELIVERED', timeoutMs);
  }

  async function fetchInbox(email: string, timeoutMs: number, needle: string): Promise<string> {
    return waitFor(
      async () => {
        const client = new ImapFlow({
          host: '127.0.0.1',
          port: 993,
          secure: true,
          auth: { user: email, pass: MAILBOX_PASSWORD },
          tls: { rejectUnauthorized: false },
          logger: false,
        });

        try {
          await client.connect();
          const lock = await client.getMailboxLock('INBOX');
          try {
            const exists = client.mailbox.exists;
            for (let index = exists; index >= 1; index -= 1) {
              const message = await client.fetchOne(String(index), { source: true });
              const source =
                message && 'source' in message ? (message.source?.toString('utf8') ?? '') : '';
              if (source.includes(needle)) return source;
            }
          } finally {
            lock.release();
          }
        } catch {
          return null;
        } finally {
          await client.logout().catch(() => undefined);
        }

        return null;
      },
      timeoutMs,
      `IMAP arrival for ${email}`,
    );
  }

  /** Removes stale test domains from both Stalwart and the app database. */
  async function resetDomains(): Promise<void> {
    const stale = await prisma.domain.findMany({ where: { name: { in: [A_DOMAIN, B_DOMAIN] } } });
    for (const domain of stale) {
      await prisma.mailbox.deleteMany({ where: { domainId: domain.id } });
      await prisma.domain.delete({ where: { id: domain.id } });
    }

    const [domainsResponse] = await jmap([['x:Domain/get', { ids: null }, '0']]);
    const remoteDomains = (domainsResponse?.[1]?.list as Array<{ id: string; name: string }>) ?? [];
    const [accountsResponse] = await jmap([['x:Account/get', { ids: null }, '1']]);
    const accounts = (accountsResponse?.[1]?.list as Array<{ id: string; domainId: string }>) ?? [];
    const [signaturesResponse] = await jmap([['x:DkimSignature/get', { ids: null }, '2']]);
    const signatures =
      (signaturesResponse?.[1]?.list as Array<{ id: string; domainId: string }>) ?? [];

    for (const name of [A_DOMAIN, B_DOMAIN]) {
      const remote = remoteDomains.find((candidate) => candidate.name === name);
      if (!remote) continue;

      // A domain cannot be destroyed while accounts or DKIM signatures link to it.
      const linkedAccounts = accounts.filter((account) => account.domainId === remote.id);
      if (linkedAccounts.length > 0) {
        const [result] = await jmap([
          ['x:Account/set', { destroy: linkedAccounts.map((account) => account.id) }, '3'],
        ]);
        const failure = result?.[1]?.notDestroyed;
        if (failure) {
          throw new Error(`could not delete accounts of ${name}: ${JSON.stringify(failure)}`);
        }
      }

      const linked = signatures.filter((signature) => signature.domainId === remote.id);
      if (linked.length > 0) {
        const [result] = await jmap([
          ['x:DkimSignature/set', { destroy: linked.map((item) => item.id) }, '4'],
        ]);
        const failure = result?.[1]?.notDestroyed;
        if (failure) {
          throw new Error(
            `could not delete DKIM signatures of ${name}: ${JSON.stringify(failure)}`,
          );
        }
      }

      const [result] = await jmap([['x:Domain/set', { destroy: [remote.id] }, '5']]);
      const failure = result?.[1]?.notDestroyed;
      if (failure) {
        throw new Error(`could not delete domain ${name}: ${JSON.stringify(failure)}`);
      }
    }
  }

  /** Stalwart rejects unknown local recipients at RCPT unless the domain relays. */
  async function setDomainAllowRelaying(name: string, allow: boolean): Promise<void> {
    const [response] = await jmap([['x:Domain/get', { ids: null }, '0']]);
    const remote = ((response?.[1]?.list as Array<{ id: string; name: string }>) ?? []).find(
      (domain) => domain.name === name,
    );
    if (!remote) throw new Error(`domain ${name} not found in Stalwart`);

    const [result] = await jmap([
      ['x:Domain/set', { update: { [remote.id]: { allowRelaying: allow } } }, '1'],
    ]);
    const failure = result?.[1]?.notUpdated;
    if (failure) {
      throw new Error(`could not set allowRelaying on ${name}: ${JSON.stringify(failure)}`);
    }
  }

  async function pointWebhookAtTestListener(): Promise<void> {
    const [listResponse] = await jmap([['x:WebHook/get', { ids: null }, '0']]);
    const hook = (listResponse?.[1]?.list as Array<{ id: string; url: string }> | undefined)?.[0];
    if (!hook) {
      throw new Error('No Stalwart WebHook is configured; run the phase-3 setup first');
    }

    previousHookUrl = hook.url;
    const url = `http://host.docker.internal:${webhookPort}/api/v1/webhooks/stalwart`;

    await jmap([
      [
        'x:WebHook/set',
        {
          update: {
            [hook.id]: {
              url,
              enable: true,
              httpHeaders: { 'x-webhook-secret': config.stalwart.webhookSecret },
            },
          },
        },
        '1',
      ],
    ]);

    // Stalwart loads its WebHook objects at startup: a restart is required for
    // the new URL to take effect (verified against v1.1.0).
    const container = process.env.STALWART_CONTAINER ?? 'samail-stalwart-1';
    execFileSync('docker', ['restart', container], { stdio: 'ignore' });

    await waitFor(
      async () => {
        const response = await fetch(`${config.stalwart.baseUrl}/healthz/ready`).catch(() => null);
        return response?.ok ?? null;
      },
      90_000,
      'Stalwart to become ready after restart',
    );
  }

  beforeAll(async () => {
    loadEnvFiles();
    if (process.env.TEST_DATABASE_URL) {
      process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    }

    // Start a real listener so Stalwart can POST to this test's process.
    app = await createApp(loadConfig());
    await app.init();
    await app.listen({ port: 0, host: '0.0.0.0' });
    const address = app.getHttpServer().address();
    webhookPort = typeof address === 'object' && address ? address.port : 0;
    prisma = app.get(PrismaService);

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

    await resetDomains();

    const projectResponse = await api<Project>(
      'POST',
      '/api/v1/projects',
      { name: `Two domains ${Date.now()}` },
      auth(),
    );
    if (projectResponse.status !== 201) {
      throw new Error(`project creation failed: ${JSON.stringify(projectResponse.body)}`);
    }
    project = projectResponse.body;

    const domainAResponse = await api<Domain>(
      'POST',
      '/api/v1/domains',
      { projectId: project.id, name: A_DOMAIN },
      auth(),
    );
    if (domainAResponse.status !== 201) {
      throw new Error(`domain a creation failed: ${JSON.stringify(domainAResponse.body)}`);
    }
    domainA = domainAResponse.body;

    const domainBResponse = await api<Domain>(
      'POST',
      '/api/v1/domains',
      { projectId: project.id, name: B_DOMAIN },
      auth(),
    );
    if (domainBResponse.status !== 201) {
      throw new Error(`domain b creation failed: ${JSON.stringify(domainBResponse.body)}`);
    }
    domainB = domainBResponse.body;

    const mailboxResponse = await api<Mailbox>(
      'POST',
      '/api/v1/mailboxes',
      { projectId: project.id, domainId: domainB.id, localPart: 'bob', password: MAILBOX_PASSWORD },
      auth(),
    );
    if (mailboxResponse.status !== 201) {
      throw new Error(`mailbox creation failed: ${JSON.stringify(mailboxResponse.body)}`);
    }
    bob = mailboxResponse.body;

    // Unknown local recipients are 550s at RCPT unless the domain relays; the
    // bounce test needs Stalwart to accept and then bounce at delivery time.
    await setDomainAllowRelaying(B_DOMAIN, true);

    const keyResponse = await api<CreatedApiKey>(
      'POST',
      '/api/v1/api-keys',
      { projectId: project.id, name: 'two-domain', scopes: ['mail:send'] },
      auth(),
    );
    if (keyResponse.status !== 201) {
      throw new Error(`api key creation failed: ${JSON.stringify(keyResponse.body)}`);
    }
    apiKey = keyResponse.body.key;

    await pointWebhookAtTestListener();
  }, 180_000);

  afterAll(async () => {
    try {
      if (app && token) {
        if (bob) await api('DELETE', `/api/v1/mailboxes/${bob.id}`, undefined, auth());
        if (domainA) await api('DELETE', `/api/v1/domains/${domainA.id}`, undefined, auth());
        if (domainB) await api('DELETE', `/api/v1/domains/${domainB.id}`, undefined, auth());
        if (project) await api('DELETE', `/api/v1/projects/${project.id}`, undefined, auth());
      }

      // Restore the persisted hook URL (applies at the next restart).
      if (previousHookUrl) {
        const [listResponse] = await jmap([['x:WebHook/get', { ids: null }, '0']]);
        const hook = (listResponse?.[1]?.list as Array<{ id: string }> | undefined)?.[0];
        if (hook) {
          await jmap([['x:WebHook/set', { update: { [hook.id]: { url: previousHookUrl } } }, '0']]);
        }
      }
    } finally {
      await app?.close();
    }
  }, 120_000);

  it('sends from a.localtest.me to b.localtest.me and reaches DELIVERED via Stalwart', async () => {
    const subject = 'two-domain delivery';
    expect(domainA.serviceAccountEmail).toBeTruthy();

    const send = await api<{ id: string; status: string }>(
      'POST',
      '/api/v1/mail/send',
      {
        to: bob.email,
        from: domainA.serviceAccountEmail,
        subject,
        text: 'delivered across two domains',
        html: '<p>delivered across two domains</p>',
      },
      { 'x-api-key': apiKey },
    );
    expect(send.status).toBe(201);

    // No synthetic webhook: the transition must come from Stalwart itself.
    const detail = await waitForMessage(send.body.id, 90_000);
    expect(detail.status).toBe('DELIVERED');
    expect(detail.from).toBe(domainA.serviceAccountEmail);
    expect(detail.to).toEqual([bob.email]);

    const queueEvent = detail.events.find((event) => event.type.startsWith('queue.'));
    expect(queueEvent).toBeDefined();
    // detail carries the payload-derived "queue <id>" and the b.localtest.me recipient.
    expect(queueEvent?.detail).toMatch(/queue \d+/);
    expect(queueEvent?.detail).toContain(bob.email);

    const source = await fetchInbox(bob.email, 60_000, subject);
    expect(source).toContain(subject);
    expect(source).toContain('delivered across two domains');
    expect(source).toContain(`To: ${bob.email}`);
  }, 180_000);

  it('delivers mail sent to an alias into the target mailbox INBOX', async () => {
    const alias = `sales@${B_DOMAIN}`;

    const patched = await api<Mailbox>(
      'PATCH',
      `/api/v1/mailboxes/${bob.id}`,
      { aliases: [alias] },
      auth(),
    );
    expect(patched.status).toBe(200);
    expect(patched.body.aliases).toEqual([alias]);

    const subject = 'alias delivery';
    const send = await api<{ id: string }>(
      'POST',
      '/api/v1/mail/send',
      {
        to: alias,
        from: domainA.serviceAccountEmail,
        subject,
        text: 'delivered to an alias',
      },
      { 'x-api-key': apiKey },
    );
    expect(send.status).toBe(201);

    const detail = await waitForMessage(send.body.id, 60_000);
    expect(detail.status).toBe('DELIVERED');
    expect(detail.to).toEqual([alias]);

    const source = await fetchInbox(bob.email, 60_000, subject);
    expect(source).toContain(subject);
    expect(source).toContain('delivered to an alias');
  }, 180_000);

  it('marks an unknown local mailbox BOUNCED through the real webhook', async () => {
    const subject = 'unknown local mailbox';
    const recipient = `nobody@${B_DOMAIN}`;

    const send = await api<{ id: string }>(
      'POST',
      '/api/v1/mail/send',
      {
        to: recipient,
        from: domainA.serviceAccountEmail,
        subject,
        text: 'this should bounce',
      },
      { 'x-api-key': apiKey },
    );
    expect(send.status).toBe(201);

    // No synthetic payload: Stalwart accepts the message (allowRelaying) and the
    // delivery failure arrives as a real delivery.dsn-perm-fail webhook.
    const detail = await waitForStatus(send.body.id, 'BOUNCED', 90_000);
    const bounceEvent = detail.events.find((event) => event.type === 'delivery.dsn-perm-fail');
    expect(bounceEvent).toBeDefined();
    expect(bounceEvent?.detail).toContain(recipient);
    expect(detail.error).toContain('delivery.dsn-perm-fail');
  }, 180_000);
});

/** Reads config once, after .env is loaded by the spec's beforeAll. */
function loadConfigAfterEnv() {
  loadEnvFiles();
  return loadConfig();
}
