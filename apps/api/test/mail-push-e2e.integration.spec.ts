import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { AuthResponse, CreatedApiKey, Domain, Mailbox, Project } from '@samail/contracts';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';

import { createApp } from '../src/app.factory';
import { loadConfig } from '../src/config/env';
import { loadEnvFiles } from '../src/config/env-file';
import type { MailPushEvent } from '@samail/contracts';

const ADMIN_EMAIL = 'admin@samail.test';
const ADMIN_PASSWORD = 'correct-horse-battery-staple-42';
const MAILBOX_PASSWORD = 'obsidian-kettle-51-marl';
const SUFFIX = `${Date.now().toString(36)}p`;
const DOMAIN = `p${SUFFIX}.localtest.me`;

/**
 * End-to-end push: a real mailbox socket receives Stalwart's `state` event after
 * mail is delivered. This is the piece the unit tests can only mock — the SSE
 * stream itself, the namespace handshake and the room fan-out.
 */
describe('phase 4: live mail push', () => {
  let app: NestFastifyApplication;
  let baseUrl: string;
  let adminToken: string;
  let project: Project;
  let domain: Domain;
  let bob: Mailbox;
  let mailToken: string;
  let apiKey: string;
  const sockets: Socket[] = [];

  const admin = (): Record<string, string> => ({ authorization: `Bearer ${adminToken}` });

  async function api<T>(
    method: 'GET' | 'POST' | 'DELETE',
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

  beforeAll(async () => {
    loadEnvFiles();
    if (process.env.TEST_DATABASE_URL) {
      process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    }

    app = await createApp(loadConfig());
    await app.listen({ port: 0, host: '127.0.0.1' });

    const address = app.getHttpServer().address();
    if (!address || typeof address === 'string') {
      throw new Error('The server did not expose a TCP port');
    }
    baseUrl = `http://127.0.0.1:${address.port}`;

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
    adminToken = session.body.accessToken;

    project = (await api<Project>('POST', '/api/v1/projects', { name: `Push ${SUFFIX}` }, admin()))
      .body;

    domain = (
      await api<Domain>('POST', '/api/v1/domains', { projectId: project.id, name: DOMAIN }, admin())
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
        admin(),
      )
    ).body;

    apiKey = (
      await api<CreatedApiKey>(
        'POST',
        '/api/v1/api-keys',
        { projectId: project.id, name: 'push', scopes: ['mail:send'] },
        admin(),
      )
    ).body.key;

    mailToken = (
      await api<{ token: string }>('POST', '/api/v1/mail/session', {
        email: bob.email,
        password: MAILBOX_PASSWORD,
      })
    ).body.token;
  }, 120_000);

  afterAll(async () => {
    for (const socket of sockets) socket.disconnect();
    if (app && adminToken) {
      if (bob) await api('DELETE', `/api/v1/mailboxes/${bob.id}`, undefined, admin());
      if (domain) await api('DELETE', `/api/v1/domains/${domain.id}`, undefined, admin());
      if (project) await api('DELETE', `/api/v1/projects/${project.id}`, undefined, admin());
    }
    await app?.close();
  }, 120_000);

  function connect(token: string): Promise<Socket> {
    const socket = io(`${baseUrl}/mail`, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
      timeout: 10_000,
    });
    sockets.push(socket);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Socket did not connect')), 15_000);
      socket.once('connect', () => {
        clearTimeout(timer);
        resolve(socket);
      });
      socket.once('connect_error', (error: Error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  it('refuses a socket without a valid token', async () => {
    await expect(connect('not-a-token')).rejects.toThrow(/Unauthorized|Invalid/);
  }, 30_000);

  it('pushes a state change when mail arrives', async () => {
    const socket = await connect(mailToken);
    expect(socket.connected).toBe(true);

    const received = new Promise<MailPushEvent>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No push event arrived')), 45_000);
      socket.on('mail:push', (event: MailPushEvent) => {
        clearTimeout(timer);
        resolve(event);
      });
    });

    const sent = await api(
      'POST',
      '/api/v1/mail/send',
      {
        to: bob.email,
        from: domain.serviceAccountEmail,
        subject: `Push ${SUFFIX}`,
        text: 'Trigger a state change',
      },
      { 'x-api-key': apiKey },
    );
    expect(sent.status).toBe(201);

    const event = await received;
    expect(event.type).toBe('stateChange');
    expect(event.mailboxId).toBe(bob.id);
    expect(event.accountId).toBeTruthy();
  }, 90_000);
});
