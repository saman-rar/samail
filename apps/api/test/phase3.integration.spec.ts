import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { MailstackApiError, MailstackClient } from '@mailstack/sdk';
import type {
  AuthResponse,
  CreatedApiKey,
  Domain,
  Mailbox,
  MessageDetail,
  Project,
} from '@mailstack/contracts';
import { ImapFlow } from 'imapflow';

import { createApp } from '../src/app.factory';
import { loadConfig } from '../src/config/env';
import { loadEnvFiles } from '../src/config/env-file';

const ADMIN_EMAIL = 'admin@mailstack.test';
const ADMIN_PASSWORD = 'correct-horse-battery-staple-42';
const MAILBOX_PASSWORD = 'cobalt-tangerine-42-quartz';
const SUFFIX = `${Date.now().toString(36)}p3`;
const DOMAIN = `t${SUFFIX}.localtest.me`;

/**
 * Phase 3 flow against real PostgreSQL, Redis, Stalwart (SMTP 587 + IMAP 993)
 * and the BullMQ worker running inside the same Nest process.
 */
describe('phase 3: send, templates, otp, notifications', () => {
  let app: NestFastifyApplication;
  let token: string;
  let project: Project;
  let domain: Domain;
  let bob: Mailbox;
  let carol: Mailbox;
  let apiKey: string;

  const auth = (): Record<string, string> => ({ authorization: `Bearer ${token}` });

  async function api<T>(
    method: 'GET' | 'POST' | 'DELETE' | 'PATCH',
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

  async function waitForMessageStatus(
    messageId: string,
    expected: string[],
    timeoutMs = 30_000,
  ): Promise<MessageDetail> {
    const deadline = Date.now() + timeoutMs;
    let last: MessageDetail | undefined;

    while (Date.now() < deadline) {
      const { status, body } = await api<MessageDetail>(
        'GET',
        `/api/v1/messages/${messageId}`,
        undefined,
        auth(),
      );
      if (status === 200) {
        last = body;
        if (expected.includes(body.status)) return body;
        if (body.status === 'FAILED' || body.status === 'BOUNCED') {
          throw new Error(`Message ended in ${body.status}: ${body.error ?? 'no detail'}`);
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 800));
    }

    throw new Error(`Timed out waiting for ${expected.join('/')}; last status was ${last?.status}`);
  }

  async function waitForInbox(email: string, matcher: RegExp, timeoutMs = 30_000): Promise<string> {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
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
            const normalized = source.replace(/=\r?\n/g, '');
            if (matcher.test(normalized)) return normalized;
          }
        } finally {
          lock.release();
        }
      } catch {
        // Mailbox may not be reachable yet; retry.
      } finally {
        await client.logout().catch(() => undefined);
      }

      await new Promise((resolve) => setTimeout(resolve, 1_500));
    }

    throw new Error(`No matching email arrived for ${email} within ${timeoutMs}ms`);
  }

  beforeAll(async () => {
    loadEnvFiles();
    if (process.env.TEST_DATABASE_URL) {
      process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    }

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

    const createdProject = await api<Project>(
      'POST',
      '/api/v1/projects',
      { name: `Phase3 ${SUFFIX}` },
      auth(),
    );
    project = createdProject.body;

    const createdDomain = await api<Domain>(
      'POST',
      '/api/v1/domains',
      { projectId: project.id, name: DOMAIN },
      auth(),
    );
    domain = createdDomain.body;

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

    carol = (
      await api<Mailbox>(
        'POST',
        '/api/v1/mailboxes',
        {
          projectId: project.id,
          domainId: domain.id,
          localPart: 'carol',
          password: MAILBOX_PASSWORD,
        },
        auth(),
      )
    ).body;

    const key = await api<CreatedApiKey>(
      'POST',
      '/api/v1/api-keys',
      {
        projectId: project.id,
        name: 'phase3',
        scopes: ['mail:send', 'otp:send', 'otp:verify', 'notifications:send'],
      },
      auth(),
    );
    apiKey = key.body.key;
  }, 120_000);

  afterAll(async () => {
    if (app && token) {
      if (bob) await api('DELETE', `/api/v1/mailboxes/${bob.id}`, undefined, auth());
      if (carol) await api('DELETE', `/api/v1/mailboxes/${carol.id}`, undefined, auth());
      if (domain) await api('DELETE', `/api/v1/domains/${domain.id}`, undefined, auth());
      if (project) await api('DELETE', `/api/v1/projects/${project.id}`, undefined, auth());
    }
    await app?.close();
  }, 120_000);

  it('seeds the built-in templates from packages/templates', async () => {
    const { status, body } = await api<
      Array<{
        name: string;
        isBuiltIn: boolean;
        html: string;
        text: string | null;
        variables: string[];
      }>
    >('GET', `/api/v1/templates?projectId=${project.id}`, undefined, auth());

    expect(status).toBe(200);
    expect(body.map((template) => template.name).sort()).toEqual(['notification', 'otp']);
    expect(body.every((template) => template.isBuiltIn)).toBe(true);

    const otp = body.find((template) => template.name === 'otp');
    // The HTML comes from the react-email component, with placeholders preserved.
    expect(otp?.html).toContain('Your verification code');
    expect(otp?.html).toContain('<!DOCTYPE html');
    expect(otp?.html).toContain('{{code}}');
    expect(otp?.html).toContain('{{expiresInMinutes}}');
    expect(otp?.text).toContain('{{code}}');
    expect(otp?.variables).toEqual(['appName', 'code', 'expiresInMinutes']);
  });

  it('rejects sending without an API key', async () => {
    const { status } = await api('POST', '/api/v1/mail/send', {
      to: bob.email,
      subject: 'nope',
      html: '<p>nope</p>',
    });
    expect(status).toBe(401);
  });

  it('sends an email through Stalwart and delivers it to the mailbox', async () => {
    const subject = `Phase3 hello ${SUFFIX}`;
    const { status, body } = await api<{ id: string; status: string }>(
      'POST',
      '/api/v1/mail/send',
      {
        to: bob.email,
        subject,
        html: '<p>Hello from the pipeline</p>',
        text: 'Hello from the pipeline',
      },
      { 'x-api-key': apiKey },
    );

    expect(status).toBe(201);
    expect(body.status).toBe('QUEUED');

    const message = await waitForMessageStatus(body.id, ['SENT', 'DELIVERED']);
    expect(message.messageId).toContain('@');

    const source = await waitForInbox(bob.email, new RegExp(subject));
    expect(source).toContain(subject);
    expect(source).toContain('Hello from the pipeline');
  }, 90_000);

  it('sends an OTP, and verifies it once with attempt accounting', async () => {
    const { status, body } = await api<{ messageId: string; expiresAt: string }>(
      'POST',
      '/api/v1/otp/send',
      { to: bob.email, length: 6, ttlSeconds: 300 },
      { 'x-api-key': apiKey },
    );

    expect(status).toBe(201);
    expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(Date.now());

    const source = await waitForInbox(bob.email, /verification code/i);
    const match = /code:\s*(\d{6})/i.exec(source);
    expect(match).not.toBeNull();
    const code = match![1]!;

    const wrong = await api<{ verified: boolean }>(
      'POST',
      '/api/v1/otp/verify',
      { to: bob.email, code: code === '000000' ? '111111' : '000000' },
      { 'x-api-key': apiKey },
    );
    expect(wrong.body.verified).toBe(false);

    const right = await api<{ verified: boolean }>(
      'POST',
      '/api/v1/otp/verify',
      { to: bob.email, code },
      { 'x-api-key': apiKey },
    );
    expect(right.body.verified).toBe(true);

    // Single use: the second attempt must fail.
    const replay = await api<{ verified: boolean }>(
      'POST',
      '/api/v1/otp/verify',
      { to: bob.email, code },
      { 'x-api-key': apiKey },
    );
    expect(replay.body.verified).toBe(false);
  }, 90_000);

  it('enforces the OTP resend throttle', async () => {
    const first = await api(
      'POST',
      '/api/v1/otp/send',
      { to: carol.email },
      { 'x-api-key': apiKey },
    );
    const second = await api(
      'POST',
      '/api/v1/otp/send',
      { to: carol.email },
      { 'x-api-key': apiKey },
    );

    expect([200, 201]).toContain(first.status);
    expect(second.status).toBe(429);
  }, 60_000);

  it('queues one message per notification recipient', async () => {
    const { status, body } = await api<{ queued: number; messageIds: string[] }>(
      'POST',
      '/api/v1/notifications/send',
      {
        template: 'notification',
        variables: {
          title: 'Deploy finished',
          message: 'Build 42 is live',
          actionUrl: 'https://example.com',
          actionLabel: 'Open',
        },
        recipients: [{ to: bob.email }, { to: carol.email }],
      },
      { 'x-api-key': apiKey },
    );

    expect(status).toBe(201);
    expect(body.queued).toBe(2);
    expect(body.messageIds).toHaveLength(2);

    const [first, second] = await Promise.all(
      body.messageIds.map((id) => waitForMessageStatus(id, ['SENT', 'DELIVERED'], 60_000)),
    );
    expect(first.subject).toBe('Deploy finished');
    expect(second.to).toEqual([carol.email]);
  }, 90_000);

  it('records a message timeline', async () => {
    const { body: sent } = await api<{ id: string }>(
      'POST',
      '/api/v1/mail/send',
      { to: bob.email, subject: `Timeline ${SUFFIX}`, text: 'timeline' },
      { 'x-api-key': apiKey },
    );

    await waitForMessageStatus(sent.id, ['SENT', 'DELIVERED']);

    const { body } = await api<MessageDetail>(
      'GET',
      `/api/v1/messages/${sent.id}`,
      undefined,
      auth(),
    );
    const types = body.events.map((event) => event.type);
    expect(types).toContain('queued');
    expect(types).toContain('sent');
  }, 60_000);

  it('rejects a sender domain outside the project', async () => {
    const { status } = await api(
      'POST',
      '/api/v1/mail/send',
      { to: bob.email, from: `someone@not-this-project.test`, subject: 'x', text: 'x' },
      { 'x-api-key': apiKey },
    );
    expect(status).toBe(400);
  });

  it('marks a local message delivered from a Stalwart queue event', async () => {
    const subject = `Webhook correlation ${SUFFIX}`;
    const { body: sent } = await api<{ id: string; messageId: string }>(
      'POST',
      '/api/v1/mail/send',
      { to: bob.email, subject, text: 'correlate me' },
      { 'x-api-key': apiKey },
    );

    await waitForMessageStatus(sent.id, ['SENT', 'DELIVERED']);

    // Shape captured from a live Stalwart v1.1.0 webhook batch.
    const payload = {
      events: [
        {
          id: '17943213742365',
          createdAt: new Date().toISOString(),
          type: 'queue.authenticated-message-queued',
          data: {
            queueId: 339825393213112320,
            from: 'noreply@' + DOMAIN,
            to: [bob.email],
            size: 596,
            listenerId: 'submission',
            localPort: 587,
          },
        },
      ],
    };

    const unauthorized = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/stalwart',
      payload: JSON.stringify(payload),
      headers: { 'content-type': 'application/json' },
    });
    expect(unauthorized.statusCode).toBe(401);

    const accepted = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/stalwart',
      payload: JSON.stringify(payload),
      headers: {
        'content-type': 'application/json',
        'x-webhook-secret': process.env.STALWART_WEBHOOK_SECRET ?? '',
      },
    });
    expect(accepted.statusCode).toBe(201);
    expect(accepted.json<{ processed: number }>().processed).toBe(1);

    const detail = await waitForMessageStatus(sent.id, ['DELIVERED'], 15_000);
    expect(detail.status).toBe('DELIVERED');
    expect(detail.events.map((event) => event.type)).toContain(
      'queue.authenticated-message-queued',
    );
  }, 60_000);

  it('drives the API through the published SDK', async () => {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.getHttpServer().address();
    const port = typeof address === 'object' && address ? address.port : 0;

    const client = new MailstackClient({ baseUrl: `http://127.0.0.1:${port}`, apiKey });

    await expect(client.health()).resolves.toMatchObject({ status: 'ok', db: 'ok' });

    const sent = await client.sendMail({
      to: bob.email,
      subject: `SDK ${SUFFIX}`,
      text: 'via sdk',
    });
    expect(sent.status).toBe('QUEUED');
    expect(sent.messageId).toContain('@');

    const sdkRecipient = `sdk-${SUFFIX}@${DOMAIN}`;
    const otp = await client.sendOtp({ to: sdkRecipient });
    expect(otp.messageId).toBeTruthy();
    await expect(client.verifyOtp({ to: sdkRecipient, code: '000000' })).resolves.toEqual({
      verified: false,
    });

    const notifications = await client.sendNotifications({
      template: 'notification',
      variables: { title: 'SDK batch', message: 'hello', actionUrl: 'https://example.com' },
      recipients: [{ to: bob.email }],
    });
    expect(notifications.queued).toBe(1);
  }, 60_000);

  it('surfaces a typed SDK error when the scope is missing', async () => {
    const readOnly = await api<CreatedApiKey>(
      'POST',
      '/api/v1/api-keys',
      { projectId: project.id, name: 'read-only', scopes: ['inbox:read'] },
      auth(),
    );

    const address = app.getHttpServer().address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const client = new MailstackClient({
      baseUrl: `http://127.0.0.1:${port}`,
      apiKey: readOnly.body.key,
    });

    const error = await client
      .sendMail({ to: bob.email, subject: 'nope', text: 'nope' })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MailstackApiError);
    expect((error as MailstackApiError).code).toBe('FORBIDDEN');
  }, 30_000);
});
