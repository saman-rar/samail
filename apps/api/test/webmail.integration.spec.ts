import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  AuthResponse,
  CreatedApiKey,
  Domain,
  EmailDetail,
  EmailList,
  Folder,
  Mailbox,
  Project,
} from '@samail/contracts';

import { createApp } from '../src/app.factory';
import { loadConfig } from '../src/config/env';
import { loadEnvFiles } from '../src/config/env-file';

const ADMIN_EMAIL = 'admin@samail.test';
const ADMIN_PASSWORD = 'correct-horse-battery-staple-42';
const MAILBOX_PASSWORD = 'cobalt-tangerine-42-quartz';
const SUFFIX = `${Date.now().toString(36)}w`;
const DOMAIN = `w${SUFFIX}.localtest.me`;

/**
 * Phase 4 proxy: every webmail endpoint against the real Stalwart JMAP API,
 * authenticated as the mailbox itself (not as the admin).
 */
describe('phase 4: JMAP webmail proxy', () => {
  let app: NestFastifyApplication;
  let token: string;
  let project: Project;
  let domain: Domain;
  let bob: Mailbox;
  let apiKey: string;
  let inbox: Folder;
  let trash: Folder;
  const subject = `Webmail ${SUFFIX}`;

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

  async function waitFor<T>(
    probe: () => Promise<T | null>,
    timeoutMs: number,
    label: string,
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = await probe().catch(() => null);
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
    throw new Error(`Timed out waiting for ${label}`);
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

    project = (
      await api<Project>('POST', '/api/v1/projects', { name: `Webmail ${SUFFIX}` }, auth())
    ).body;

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
        { projectId: project.id, name: 'webmail', scopes: ['mail:send'] },
        auth(),
      )
    ).body.key;

    // Seed one message through the real send pipeline.
    await api(
      'POST',
      '/api/v1/mail/send',
      {
        to: bob.email,
        from: domain.serviceAccountEmail,
        subject,
        text: 'Hello from the webmail test',
        html: '<p>Hello from the <strong>webmail</strong> test</p>',
      },
      { 'x-api-key': apiKey },
    );

    const folders = await waitFor(
      async () => {
        const { status: code, body } = await api<Folder[]>(
          'GET',
          `/api/v1/mail/folders?mailboxId=${bob.id}`,
          undefined,
          auth(),
        );
        if (code !== 200) return null;
        const inboxFolder = body.find((folder) => folder.role === 'inbox');
        return inboxFolder && inboxFolder.totalEmails > 0 ? body : null;
      },
      60_000,
      'the INBOX to contain the seeded message',
    );

    inbox = folders.find((folder) => folder.role === 'inbox')!;
    trash = folders.find((folder) => folder.role === 'trash')!;
    expect(trash).toBeDefined();
  }, 180_000);

  afterAll(async () => {
    if (app && token) {
      if (bob) await api('DELETE', `/api/v1/mailboxes/${bob.id}`, undefined, auth());
      if (domain) await api('DELETE', `/api/v1/domains/${domain.id}`, undefined, auth());
      if (project) await api('DELETE', `/api/v1/projects/${project.id}`, undefined, auth());
    }
    await app?.close();
  }, 120_000);

  it('lists folders with unread counters', () => {
    expect(inbox.role).toBe('inbox');
    expect(inbox.unreadEmails).toBeGreaterThanOrEqual(1);
    expect(inbox.totalEmails).toBeGreaterThanOrEqual(1);
  });

  it('lists messages with pagination and search', async () => {
    const list = await api<EmailList>(
      'GET',
      `/api/v1/mail/emails?mailboxId=${bob.id}&folderId=${inbox.id}&limit=10`,
      undefined,
      auth(),
    );

    expect(list.status).toBe(200);
    expect(list.body.total).toBeGreaterThanOrEqual(1);

    const found = list.body.emails.find((email) => email.subject === subject);
    expect(found).toBeDefined();
    expect(found?.from[0]?.email).toBe(domain.serviceAccountEmail);
    expect(found?.to[0]?.email).toBe(bob.email);

    const search = await api<EmailList>(
      'GET',
      `/api/v1/mail/emails?mailboxId=${bob.id}&folderId=${inbox.id}&text=${encodeURIComponent('webmail test')}`,
      undefined,
      auth(),
    );
    expect(search.body.emails.some((email) => email.subject === subject)).toBe(true);
  }, 60_000);

  it('returns decoded bodies and metadata for one message', async () => {
    const list = await api<EmailList>(
      'GET',
      `/api/v1/mail/emails?mailboxId=${bob.id}&folderId=${inbox.id}`,
      undefined,
      auth(),
    );
    const summary = list.body.emails.find((email) => email.subject === subject)!;

    const detail = await api<EmailDetail>(
      'GET',
      `/api/v1/mail/emails/${summary.id}?mailboxId=${bob.id}`,
      undefined,
      auth(),
    );

    expect(detail.status).toBe(200);
    expect(detail.body.textBody).toContain('Hello from the webmail test');
    expect(detail.body.htmlBody).toContain('<strong>webmail</strong>');
    expect(detail.body.attachments).toEqual([]);
  }, 60_000);

  it('flags a message as seen and reports it in keywords', async () => {
    const list = await api<EmailList>(
      'GET',
      `/api/v1/mail/emails?mailboxId=${bob.id}&folderId=${inbox.id}`,
      undefined,
      auth(),
    );
    const summary = list.body.emails.find((email) => email.subject === subject)!;

    const patched = await api<{ ok: true }>(
      'PATCH',
      `/api/v1/mail/emails/${summary.id}?mailboxId=${bob.id}`,
      { seen: true, flagged: true },
      auth(),
    );
    expect(patched.status).toBe(200);

    const after = await api<EmailList>(
      'GET',
      `/api/v1/mail/emails?mailboxId=${bob.id}&folderId=${inbox.id}`,
      undefined,
      auth(),
    );
    const updated = after.body.emails.find((email) => email.id === summary.id)!;
    expect(updated.keywords).toContain('$seen');
    expect(updated.keywords).toContain('$flagged');
  }, 60_000);

  it('moves a message to Trash and deletes it permanently', async () => {
    const list = await api<EmailList>(
      'GET',
      `/api/v1/mail/emails?mailboxId=${bob.id}&folderId=${inbox.id}`,
      undefined,
      auth(),
    );
    const summary = list.body.emails.find((email) => email.subject === subject)!;

    const moved = await api<{ ok: true }>(
      'PATCH',
      `/api/v1/mail/emails/${summary.id}?mailboxId=${bob.id}`,
      { mailboxId: trash.id },
      auth(),
    );
    expect(moved.status).toBe(200);

    const inTrash = await api<EmailList>(
      'GET',
      `/api/v1/mail/emails?mailboxId=${bob.id}&folderId=${trash.id}`,
      undefined,
      auth(),
    );
    expect(inTrash.body.emails.some((email) => email.id === summary.id)).toBe(true);

    const deleted = await api<{ ok: true }>(
      'DELETE',
      `/api/v1/mail/emails/${summary.id}?mailboxId=${bob.id}`,
      undefined,
      auth(),
    );
    expect(deleted.status).toBe(200);

    const after = await api<EmailList>(
      'GET',
      `/api/v1/mail/emails?mailboxId=${bob.id}&folderId=${trash.id}`,
      undefined,
      auth(),
    );
    expect(after.body.emails.some((email) => email.id === summary.id)).toBe(false);
  }, 60_000);

  it('rejects unauthenticated access and unknown mailboxes', async () => {
    const anonymous = await app.inject({
      method: 'GET',
      url: `/api/v1/mail/folders?mailboxId=${bob.id}`,
    });
    expect(anonymous.statusCode).toBe(401);

    const missing = await api(
      'GET',
      '/api/v1/mail/folders?mailboxId=does-not-exist',
      undefined,
      auth(),
    );
    expect(missing.status).toBe(404);
  });
});
