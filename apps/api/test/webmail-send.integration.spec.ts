import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  AuthResponse,
  Domain,
  EmailDetail,
  EmailList,
  Folder,
  Mailbox,
  Project,
  SendEmailResponse,
  UploadBlobResponse,
} from '@samail/contracts';

import { createApp } from '../src/app.factory';
import { loadConfig } from '../src/config/env';
import { loadEnvFiles } from '../src/config/env-file';

const ADMIN_EMAIL = 'admin@samail.test';
const ADMIN_PASSWORD = 'correct-horse-battery-staple-42';
const MAILBOX_PASSWORD = 'verdigris-lantern-77-flint';
const SUFFIX = `${Date.now().toString(36)}s`;
const DOMAIN = `s${SUFFIX}.localtest.me`;

/**
 * Phase 4 sending: mailbox-credential login, attachment upload, submission and
 * blob download, all against the real Stalwart instance.
 */
describe('phase 4: webmail sending and attachments', () => {
  let app: NestFastifyApplication;
  let adminToken: string;
  let project: Project;
  let domain: Domain;
  let bob: Mailbox;
  let mailToken: string;
  const subject = `Submission ${SUFFIX}`;
  const attachmentBody = `attachment-payload-${SUFFIX}`;

  const admin = (): Record<string, string> => ({ authorization: `Bearer ${adminToken}` });
  const mail = (): Record<string, string> => ({ authorization: `Bearer ${mailToken}` });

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

  async function folders(token: Record<string, string>): Promise<Folder[]> {
    const response = await api<Folder[]>(
      'GET',
      `/api/v1/mail/folders?mailboxId=${bob.id}`,
      undefined,
      token,
    );
    expect(response.status).toBe(200);
    return response.body;
  }

  async function waitForInbox(subjectToFind: string): Promise<EmailDetail> {
    const deadline = Date.now() + 60_000;
    const inbox = (await folders(mail())).find((folder) => folder.role === 'inbox')!;

    while (Date.now() < deadline) {
      const list = await api<EmailList>(
        'GET',
        `/api/v1/mail/emails?mailboxId=${bob.id}&folderId=${inbox.id}`,
        undefined,
        mail(),
      );
      const found = list.body.emails.find((email) => email.subject === subjectToFind);
      if (found) {
        const detail = await api<EmailDetail>(
          'GET',
          `/api/v1/mail/emails/${found.id}?mailboxId=${bob.id}`,
          undefined,
          mail(),
        );
        return detail.body;
      }
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }

    throw new Error(`Message "${subjectToFind}" never reached the INBOX`);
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
    adminToken = session.body.accessToken;

    project = (await api<Project>('POST', '/api/v1/projects', { name: `Send ${SUFFIX}` }, admin()))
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

    const login = await api<{ token: string }>('POST', '/api/v1/mail/session', {
      email: bob.email,
      password: MAILBOX_PASSWORD,
    });
    expect(login.status).toBe(201);
    mailToken = login.body.token;
  }, 180_000);

  afterAll(async () => {
    if (app && adminToken) {
      if (bob) await api('DELETE', `/api/v1/mailboxes/${bob.id}`, undefined, admin());
      if (domain) await api('DELETE', `/api/v1/domains/${domain.id}`, undefined, admin());
      if (project) await api('DELETE', `/api/v1/projects/${project.id}`, undefined, admin());
    }
    await app?.close();
  }, 120_000);

  it('rejects wrong mailbox credentials', async () => {
    const rejected = await api('POST', '/api/v1/mail/session', {
      email: bob.email,
      password: 'definitely-not-it',
    });
    expect(rejected.status).toBe(401);

    const unknown = await api('POST', '/api/v1/mail/session', {
      email: `nobody@${DOMAIN}`,
      password: MAILBOX_PASSWORD,
    });
    expect(unknown.status).toBe(401);
  });

  it('refuses a mail token for a different mailbox', async () => {
    const other = await api<Mailbox>(
      'POST',
      '/api/v1/mailboxes',
      {
        projectId: project.id,
        domainId: domain.id,
        localPart: 'carol',
        password: 'another-password-42-brass',
      },
      admin(),
    );

    const forbidden = await api(
      'GET',
      `/api/v1/mail/folders?mailboxId=${other.body.id}`,
      undefined,
      mail(),
    );
    expect(forbidden.status).toBe(403);

    await api('DELETE', `/api/v1/mailboxes/${other.body.id}`, undefined, admin());
  }, 60_000);

  it('uploads an attachment and sends it to itself', async () => {
    const upload = await app.inject({
      method: 'POST',
      url: `/api/v1/mail/attachments?mailboxId=${bob.id}&name=note.txt&type=text/plain`,
      payload: Buffer.from(attachmentBody),
      headers: { ...mail(), 'content-type': 'application/octet-stream' },
    });

    expect(upload.statusCode).toBe(201);
    const blob = upload.json<UploadBlobResponse>();
    expect(blob.blobId).toBeTruthy();
    expect(blob.size).toBe(Buffer.byteLength(attachmentBody));

    const sent = await api<SendEmailResponse>(
      'POST',
      '/api/v1/mail/submit',
      {
        mailboxId: bob.id,
        to: [bob.email],
        subject,
        text: 'Plain body from the submission test',
        html: '<p>Plain body from the <em>submission</em> test</p>',
        attachments: [{ blobId: blob.blobId, name: 'note.txt', type: 'text/plain' }],
      },
      mail(),
    );

    if (sent.status !== 201) {
      throw new Error(`submit failed: ${JSON.stringify(sent.body)}`);
    }
    expect(sent.body.emailId).toBeTruthy();
    expect(sent.body.submissionId).toBeTruthy();
  }, 120_000);

  it('keeps the copy in Sent and drops the draft flag', async () => {
    const sentFolder = (await folders(mail())).find((folder) => folder.role === 'sent')!;
    expect(sentFolder).toBeDefined();

    const list = await api<EmailList>(
      'GET',
      `/api/v1/mail/emails?mailboxId=${bob.id}&folderId=${sentFolder.id}`,
      undefined,
      mail(),
    );

    const copy = list.body.emails.find((email) => email.subject === subject);
    expect(copy).toBeDefined();
    expect(copy?.keywords).not.toContain('$draft');
    expect(copy?.hasAttachment).toBe(true);

    const drafts = (await folders(mail())).find((folder) => folder.role === 'drafts')!;
    const draftList = await api<EmailList>(
      'GET',
      `/api/v1/mail/emails?mailboxId=${bob.id}&folderId=${drafts.id}`,
      undefined,
      mail(),
    );
    expect(draftList.body.emails.some((email) => email.subject === subject)).toBe(false);
  }, 60_000);

  it('delivers the message to the recipient INBOX with a working attachment', async () => {
    const detail = await waitForInbox(subject);

    expect(detail.textBody).toContain('Plain body from the submission test');
    expect(detail.htmlBody).toContain('<em>submission</em>');
    expect(detail.attachments).toHaveLength(1);
    expect(detail.attachments[0].name).toBe('note.txt');

    const download = await app.inject({
      method: 'GET',
      url: `/api/v1/mail/blobs/${detail.attachments[0].blobId}?mailboxId=${bob.id}&name=note.txt&type=text/plain`,
      headers: mail(),
    });

    expect(download.statusCode).toBe(200);
    expect(download.headers['content-disposition']).toContain('note.txt');
    expect(download.rawPayload.toString('utf8')).toBe(attachmentBody);
  }, 90_000);
});
