import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type {
  EmailDetail,
  EmailList,
  EmailSummary,
  Folder,
  SendEmailRequest,
  SendEmailResponse,
  UpdateEmailRequest,
  UploadBlobResponse,
} from '@samail/contracts';
import type { Mailbox } from '@prisma/client';

import { APP_CONFIG } from '../config/config.constants';
import type { AppConfig } from '../config/env';
import { EncryptionService } from '../common/security/encryption.service';
import { ProjectsService } from '../projects/projects.service';
import { PrismaService } from '../prisma/prisma.service';
import type { MailPrincipal, MailTokenPayload } from './mail-principal';
import { JmapSessionService } from './jmap-session.service';
import type { JmapSession } from './jmap-session.service';

type MethodCall = [name: string, args: Record<string, unknown>, tag: string];

interface MailboxContext {
  mailbox: Mailbox;
  session: JmapSession;
  authorization: string;
}

export interface EmailQuery {
  folderId?: string;
  text?: string;
  page?: number;
  limit?: number;
  collapseThreads?: boolean;
}

export interface MailSession {
  token: string;
  mailbox: { id: string; email: string; name: string | null };
}

const SUMMARY_PROPERTIES = [
  'id',
  'threadId',
  'mailboxIds',
  'keywords',
  'from',
  'to',
  'cc',
  'bcc',
  'replyTo',
  'subject',
  'receivedAt',
  'preview',
  'size',
  'hasAttachment',
  'attachments',
  'messageId',
];

const JMAP_USING = [
  'urn:ietf:params:jmap:core',
  'urn:ietf:params:jmap:mail',
  'urn:ietf:params:jmap:submission',
];

const MAIL_TOKEN_TTL = '12h';

@Injectable()
export class WebmailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly sessions: JmapSessionService,
    private readonly encryption: EncryptionService,
    private readonly jwt: JwtService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Exchanges mailbox credentials for a mail token. The password is verified
   * against Stalwart itself, so this never trusts a caller-supplied identity.
   */
  async createSession(email: string, password: string): Promise<MailSession> {
    const mailbox = await this.prisma.mailbox.findFirst({
      where: { email: email.toLowerCase() },
    });
    if (!mailbox) {
      throw new UnauthorizedException('Mailbox credentials are invalid');
    }

    try {
      await this.sessions.forMailbox(mailbox.id, mailbox.email, password, { cache: false });
    } catch {
      throw new UnauthorizedException('Mailbox credentials are invalid');
    }

    await this.sessions.invalidate(mailbox.id);

    const payload: MailTokenPayload = {
      sub: mailbox.id,
      email: mailbox.email,
      typ: 'mail',
      kind: 'mailbox',
    };

    return {
      token: await this.jwt.signAsync(payload, {
        secret: this.config.jwtSecret,
        expiresIn: MAIL_TOKEN_TTL,
      }),
      mailbox: { id: mailbox.id, email: mailbox.email, name: mailbox.displayName ?? null },
    };
  }

  async listFolders(principal: MailPrincipal, mailboxId: string): Promise<Folder[]> {
    const context = await this.context(principal, mailboxId);

    const responses = await this.call(context, [
      [
        'Mailbox/get',
        {
          accountId: context.session.accountId,
          ids: null,
          properties: [
            'id',
            'name',
            'role',
            'parentId',
            'sortOrder',
            'totalEmails',
            'unreadEmails',
          ],
        },
        'm',
      ],
    ]);

    const list = (responses.get('m')?.list as RawMailbox[] | undefined) ?? [];

    return list
      .map((mailbox) => ({
        id: mailbox.id,
        name: mailbox.name,
        role: mailbox.role ?? null,
        parentId: mailbox.parentId ?? null,
        sortOrder: mailbox.sortOrder ?? 0,
        totalEmails: mailbox.totalEmails ?? 0,
        unreadEmails: mailbox.unreadEmails ?? 0,
      }))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  }

  async listEmails(
    principal: MailPrincipal,
    mailboxId: string,
    query: EmailQuery,
  ): Promise<EmailList> {
    const context = await this.context(principal, mailboxId);
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(Math.max(query.limit ?? 25, 1), 100);

    const filter: Record<string, unknown> = {};
    if (query.folderId) filter.inMailbox = query.folderId;
    if (query.text?.trim()) filter.text = query.text.trim();

    const responses = await this.call(context, [
      [
        'Email/query',
        {
          accountId: context.session.accountId,
          filter,
          sort: [{ property: 'receivedAt', isAscending: false }],
          position: (page - 1) * limit,
          limit,
          collapseThreads: query.collapseThreads ?? false,
          calculateTotal: true,
        },
        'q',
      ],
      [
        'Email/get',
        {
          accountId: context.session.accountId,
          '#ids': { resultOf: 'q', name: 'Email/query', path: '/ids' },
          properties: SUMMARY_PROPERTIES,
        },
        'g',
      ],
    ]);

    const queryResult = responses.get('q') ?? {};
    const emails = ((responses.get('g')?.list as RawEmail[] | undefined) ?? []).map(toSummary);

    return {
      emails,
      total: Number(queryResult.total ?? emails.length),
      position: Number(queryResult.position ?? 0),
    };
  }

  async getEmail(
    principal: MailPrincipal,
    mailboxId: string,
    emailId: string,
  ): Promise<EmailDetail> {
    const context = await this.context(principal, mailboxId);

    const responses = await this.call(context, [
      [
        'Email/get',
        {
          accountId: context.session.accountId,
          ids: [emailId],
          properties: [...SUMMARY_PROPERTIES, 'textBody', 'htmlBody', 'bodyValues'],
          fetchTextBodyValues: true,
          fetchHTMLBodyValues: true,
          bodyProperties: [
            'partId',
            'blobId',
            'size',
            'name',
            'type',
            'charset',
            'disposition',
            'cid',
          ],
        },
        'e',
      ],
    ]);

    const email = (responses.get('e')?.list as RawEmail[] | undefined)?.[0];
    if (!email) {
      throw new NotFoundException('Email not found');
    }

    const bodyValues = email.bodyValues ?? {};

    return {
      ...toSummary(email),
      cc: toAddresses(email.cc),
      bcc: toAddresses(email.bcc),
      replyTo: toAddresses(email.replyTo),
      messageId: Array.isArray(email.messageId) ? email.messageId : [],
      textBody: collectBody(bodyValues, email.textBody),
      htmlBody: collectBody(bodyValues, email.htmlBody),
      attachments: toAttachments(email.attachments),
    };
  }

  async updateEmail(
    principal: MailPrincipal,
    mailboxId: string,
    emailId: string,
    input: UpdateEmailRequest,
  ): Promise<{ ok: true }> {
    const context = await this.context(principal, mailboxId);
    const patch: Record<string, unknown> = {};

    if (input.seen !== undefined) patch['keywords/$seen'] = input.seen;
    if (input.flagged !== undefined) patch['keywords/$flagged'] = input.flagged;

    if (input.mailboxId) {
      const current = await this.currentMailboxIds(context, emailId);
      if (!current.includes(input.mailboxId)) {
        for (const existing of current) {
          patch[`mailboxIds/${existing}`] = null;
        }
        patch[`mailboxIds/${input.mailboxId}`] = true;
      }
    }

    if (Object.keys(patch).length === 0) {
      throw new BadRequestException('Nothing to update');
    }

    const responses = await this.call(context, [
      ['Email/set', { accountId: context.session.accountId, update: { [emailId]: patch } }, 's'],
    ]);

    assertNoFailure(responses.get('s'), 'Email update');
    return { ok: true };
  }

  async destroyEmail(
    principal: MailPrincipal,
    mailboxId: string,
    emailId: string,
  ): Promise<{ ok: true }> {
    const context = await this.context(principal, mailboxId);

    const responses = await this.call(context, [
      ['Email/set', { accountId: context.session.accountId, destroy: [emailId] }, 'd'],
    ]);

    assertNoFailure(responses.get('d'), 'Email delete');
    return { ok: true };
  }

  /**
   * Sends from the mailbox: create the message in Drafts, then submit it and let
   * `onSuccessUpdateEmail` move it to Sent and drop the draft flag.
   */
  async sendEmail(principal: MailPrincipal, input: SendEmailRequest): Promise<SendEmailResponse> {
    const context = await this.context(principal, input.mailboxId);
    const accountId = context.session.accountId;

    const [draftsId, sentId] = await Promise.all([
      this.roleMailbox(context, 'drafts'),
      this.roleMailbox(context, 'sent'),
    ]);

    const identityId = await this.identity(context);
    const text = input.text ?? null;
    const html = input.html ?? null;

    if (!text && !html) {
      throw new BadRequestException('A text or html body is required');
    }

    const bodyValues: Record<string, { value: string }> = {};
    const textBody: Array<{ partId: string; type: string }> = [];
    const htmlBody: Array<{ partId: string; type: string }> = [];

    if (text) {
      bodyValues.t = { value: text };
      textBody.push({ partId: 't', type: 'text/plain' });
    }
    if (html) {
      bodyValues.h = { value: html };
      htmlBody.push({ partId: 'h', type: 'text/html' });
    }

    const message: Record<string, unknown> = {
      mailboxIds: { [draftsId]: true },
      keywords: { $draft: true, $seen: true },
      from: [{ email: context.mailbox.email, name: context.mailbox.displayName ?? null }],
      to: input.to.map((email) => ({ email })),
      cc: (input.cc ?? []).map((email) => ({ email })),
      bcc: (input.bcc ?? []).map((email) => ({ email })),
      subject: input.subject ?? '',
      bodyValues,
      textBody,
      htmlBody,
      attachments: (input.attachments ?? []).map((attachment) => ({
        blobId: attachment.blobId,
        type: attachment.type,
        name: attachment.name,
        disposition: 'attachment',
      })),
    };

    if (input.inReplyTo) {
      message['header:In-Reply-To:asMessageIds'] = [normalizeMessageId(input.inReplyTo)];
    }
    if (input.references?.length) {
      message['header:References:asMessageIds'] = input.references.map(normalizeMessageId);
    }

    const created = await this.createDraft(context, message);
    const emailId = created.id;

    const rcptTo = [...input.to, ...(input.cc ?? []), ...(input.bcc ?? [])].map((email) => ({
      email,
    }));

    const submission = await this.call(context, [
      [
        'EmailSubmission/set',
        {
          accountId,
          create: {
            s1: {
              identityId,
              emailId,
              envelope: { mailFrom: { email: context.mailbox.email }, rcptTo },
            },
          },
          onSuccessUpdateEmail: {
            '#s1': {
              [`mailboxIds/${sentId}`]: true,
              [`mailboxIds/${draftsId}`]: null,
              'keywords/$draft': null,
            },
          },
        },
        'sub',
      ],
    ]);

    assertNoFailure(submission.get('sub'), 'Email submission');

    // Stalwart answers a submission with `updated` (its submission id is derived
    // from the email) instead of `created`; both are accepted here.
    const subResult = submission.get('sub') ?? {};
    const createdIds = Object.values(
      (subResult.created as Record<string, { id?: string }> | undefined) ?? {},
    ) as Array<{ id?: string }>;
    const updatedIds = Object.keys(
      (subResult.updated as Record<string, unknown> | undefined) ?? {},
    );
    const submissionId = createdIds[0]?.id ?? updatedIds[0] ?? null;

    const stored = await this.call(context, [
      ['Email/get', { accountId, ids: [emailId], properties: ['messageId'] }, 'mid'],
    ]);
    const messageIds = (stored.get('mid')?.list as Array<{ messageId?: string[] }> | undefined)?.[0]
      ?.messageId;

    return {
      emailId,
      submissionId,
      messageId: messageIds?.[0] ?? '',
    };
  }

  /** Uploads attachment bytes to Stalwart and returns the blob reference. */
  async uploadAttachment(
    principal: MailPrincipal,
    mailboxId: string,
    name: string,
    type: string,
    body: Buffer,
  ): Promise<UploadBlobResponse> {
    const context = await this.context(principal, mailboxId);

    const response = await fetch(context.session.uploadUrl, {
      method: 'POST',
      headers: { authorization: context.authorization, 'content-type': type },
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(60_000),
    }).catch((error: unknown) => {
      throw new BadGatewayException(`Could not upload the attachment: ${String(error)}`);
    });

    if (!response.ok) {
      throw new BadGatewayException(
        `The mail server rejected the attachment (HTTP ${response.status})`,
      );
    }

    const result = (await response.json()) as { blobId?: string; type?: string; size?: number };
    if (!result.blobId) {
      throw new BadGatewayException('The mail server returned no blob id');
    }

    return {
      blobId: result.blobId,
      type: result.type ?? type,
      size: result.size ?? body.byteLength,
      name,
    };
  }

  async downloadBlob(
    principal: MailPrincipal,
    mailboxId: string,
    blobId: string,
    name: string,
    type: string,
  ): Promise<{ body: Buffer; type: string; name: string }> {
    const context = await this.context(principal, mailboxId);

    const url = context.session.downloadUrl
      .replace('{blobId}', encodeURIComponent(blobId))
      .replace('{name}', encodeURIComponent(name))
      .replace('{type}', encodeURIComponent(type));

    const response = await fetch(url, {
      headers: { authorization: context.authorization },
      signal: AbortSignal.timeout(60_000),
    }).catch((error: unknown) => {
      throw new BadGatewayException(`Could not download the attachment: ${String(error)}`);
    });

    if (!response.ok) {
      throw new BadGatewayException(
        `The mail server rejected the download (HTTP ${response.status})`,
      );
    }

    return {
      body: Buffer.from(await response.arrayBuffer()),
      type: response.headers.get('content-type') ?? type,
      name,
    };
  }

  private async createDraft(
    context: MailboxContext,
    message: Record<string, unknown>,
  ): Promise<{ id: string }> {
    const attempt = async (
      payload: Record<string, unknown>,
    ): Promise<{ id?: string; failure?: string }> => {
      const responses = await this.call(context, [
        ['Email/set', { accountId: context.session.accountId, create: { d1: payload } }, 'c'],
        [
          'Email/get',
          {
            accountId: context.session.accountId,
            '#ids': { resultOf: 'c', name: 'Email/set', path: '/created/d1/id' },
            properties: ['id'],
          },
          'cg',
        ],
      ]).catch((error: unknown) => {
        if (error instanceof BadGatewayException) {
          return new Map<string, Record<string, unknown>>();
        }
        throw error;
      });

      const created = (responses.get('c')?.created as Record<string, { id?: string }> | undefined)
        ?.d1;
      if (created?.id) return { id: created.id };

      const failure = (
        responses.get('c')?.notCreated as Record<string, { description?: string }> | undefined
      )?.d1;

      return { failure: failure?.description ?? 'Email/set did not create the message' };
    };

    const first = await attempt(message);
    if (first.id) return { id: first.id };

    // Reply headers are an optional extension: retry without them rather than
    // failing an otherwise valid send.
    const withoutHeaders = Object.fromEntries(
      Object.entries(message).filter(([key]) => !key.startsWith('header:')),
    );

    if (Object.keys(withoutHeaders).length !== Object.keys(message).length) {
      const second = await attempt(withoutHeaders);
      if (second.id) return { id: second.id };
      throw new BadGatewayException(second.failure ?? 'Could not create the message');
    }

    throw new BadGatewayException(first.failure ?? 'Could not create the message');
  }

  private async roleMailbox(context: MailboxContext, role: string): Promise<string> {
    const responses = await this.call(context, [
      [
        'Mailbox/get',
        { accountId: context.session.accountId, ids: null, properties: ['id', 'role'] },
        'r',
      ],
    ]);

    const list = (responses.get('r')?.list as RawMailbox[] | undefined) ?? [];
    const match = list.find((mailbox) => mailbox.role === role);
    if (!match) {
      throw new BadGatewayException(`This mailbox has no "${role}" folder`);
    }
    return match.id;
  }

  private async identity(context: MailboxContext): Promise<string> {
    const responses = await this.call(context, [
      [
        'Identity/get',
        { accountId: context.session.accountId, ids: null, properties: ['id', 'email'] },
        'i',
      ],
    ]);

    const list =
      (responses.get('i')?.list as Array<{ id: string; email?: string }> | undefined) ?? [];
    const preferred =
      list.find(
        (identity) => identity.email?.toLowerCase() === context.mailbox.email.toLowerCase(),
      ) ?? list[0];

    if (!preferred) {
      throw new BadGatewayException('This mailbox has no sending identity');
    }

    return preferred.id;
  }

  private async currentMailboxIds(context: MailboxContext, emailId: string): Promise<string[]> {
    const responses = await this.call(context, [
      [
        'Email/get',
        { accountId: context.session.accountId, ids: [emailId], properties: ['mailboxIds'] },
        'm',
      ],
    ]);

    const email = (
      responses.get('m')?.list as Array<{ mailboxIds?: Record<string, boolean> }> | undefined
    )?.[0];
    if (!email) throw new NotFoundException('Email not found');

    return Object.entries(email.mailboxIds ?? {})
      .filter(([, active]) => active)
      .map(([id]) => id);
  }

  private async context(principal: MailPrincipal, mailboxId: string): Promise<MailboxContext> {
    let mailbox: Mailbox | null;

    if (principal.kind === 'mailbox') {
      if (mailboxId && mailboxId !== principal.mailboxId) {
        throw new ForbiddenException('This token belongs to a different mailbox');
      }
      mailbox = await this.prisma.mailbox.findUnique({ where: { id: principal.mailboxId } });
    } else {
      mailbox = await this.prisma.mailbox.findUnique({ where: { id: mailboxId } });
    }

    if (!mailbox) {
      throw new NotFoundException('Mailbox not found');
    }

    if (principal.kind === 'user') {
      // Gate B: reading mailbox content is an operator action. Project members
      // (MEMBER) can see metadata elsewhere but must use the mailbox's own
      // credentials for content — they cannot read every mailbox by virtue of
      // membership alone. SUPERADMIN acts as OWNER (ProjectsService.assertRole).
      await this.projects.assertRole(principal.user, mailbox.projectId, ['OWNER', 'ADMIN']);
    }

    const password = this.encryption.decrypt(mailbox.passwordEnc);
    const session = await this.sessions.forMailbox(mailbox.id, mailbox.email, password);

    return {
      mailbox,
      session,
      authorization: `Basic ${Buffer.from(`${mailbox.email}:${password}`).toString('base64')}`,
    };
  }

  private async call(
    context: MailboxContext,
    methodCalls: MethodCall[],
  ): Promise<Map<string, Record<string, unknown>>> {
    let response: Response;
    try {
      response = await fetch(context.session.apiUrl, {
        method: 'POST',
        headers: {
          authorization: context.authorization,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ using: JMAP_USING, methodCalls }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      throw new BadGatewayException(`Could not reach the mail server: ${String(error)}`);
    }

    if (!response.ok) {
      throw new BadGatewayException(`Mail server responded with HTTP ${response.status}`);
    }

    const payload = (await response.json()) as {
      methodResponses?: Array<[string, Record<string, unknown>, string?]>;
    };

    const byTag = new Map<string, Record<string, unknown>>();
    for (const [name, args, tag] of payload.methodResponses ?? []) {
      if (name === 'error') {
        throw new BadGatewayException(
          `Mail server rejected ${String(args.type ?? 'the request')}: ${String(
            args.description ?? 'unknown error',
          )}`,
        );
      }
      if (tag) byTag.set(tag, args);
    }

    return byTag;
  }
}

interface RawMailbox {
  id: string;
  name: string;
  role?: string | null;
  parentId?: string | null;
  sortOrder?: number;
  totalEmails?: number;
  unreadEmails?: number;
}

interface RawAttachment {
  blobId?: string;
  name?: string | null;
  type?: string;
  size?: number;
  disposition?: string | null;
}

interface RawEmail {
  id: string;
  threadId?: string;
  mailboxIds?: Record<string, boolean>;
  keywords?: Record<string, boolean>;
  from?: Array<{ name?: string | null; email?: string }>;
  to?: Array<{ name?: string | null; email?: string }>;
  cc?: Array<{ name?: string | null; email?: string }>;
  bcc?: Array<{ name?: string | null; email?: string }>;
  replyTo?: Array<{ name?: string | null; email?: string }>;
  subject?: string | null;
  receivedAt?: string;
  preview?: string;
  size?: number;
  hasAttachment?: boolean;
  attachments?: RawAttachment[];
  messageId?: string[];
  textBody?: Array<{ partId?: string }>;
  htmlBody?: Array<{ partId?: string }>;
  bodyValues?: Record<string, { value?: string }>;
}

function toSummary(email: RawEmail): EmailSummary {
  return {
    id: email.id,
    threadId: email.threadId ?? email.id,
    mailboxIds: Object.entries(email.mailboxIds ?? {})
      .filter(([, active]) => active)
      .map(([id]) => id),
    keywords: Object.entries(email.keywords ?? {})
      .filter(([, active]) => active)
      .map(([keyword]) => keyword),
    from: toAddresses(email.from),
    to: toAddresses(email.to),
    subject: email.subject ?? '(no subject)',
    receivedAt: email.receivedAt ?? new Date(0).toISOString(),
    preview: email.preview ?? '',
    size: email.size ?? 0,
    hasAttachment: email.hasAttachment ?? false,
  };
}

function toAttachments(attachments: RawAttachment[] | undefined) {
  return (attachments ?? [])
    .filter((attachment) => attachment.blobId)
    .map((attachment) => ({
      blobId: attachment.blobId as string,
      name: attachment.name ?? null,
      type: attachment.type ?? 'application/octet-stream',
      size: attachment.size ?? 0,
      disposition: attachment.disposition ?? null,
    }));
}

function toAddresses(
  addresses: Array<{ name?: string | null; email?: string }> | undefined,
): Array<{ name: string | null; email: string }> {
  return (addresses ?? [])
    .filter((address): address is { name?: string | null; email: string } => Boolean(address.email))
    .map((address) => ({ name: address.name ?? null, email: address.email }));
}

function collectBody(
  bodyValues: Record<string, { value?: string }>,
  parts: Array<{ partId?: string }> | undefined,
): string | null {
  if (!parts || parts.length === 0) return null;

  const values = parts
    .map((part) => (part.partId ? bodyValues[part.partId]?.value : undefined))
    .filter((value): value is string => typeof value === 'string');

  return values.length > 0 ? values.join('\n') : null;
}

function normalizeMessageId(value: string): string {
  return value.replace(/^<|>$/g, '');
}

function assertNoFailure(result: Record<string, unknown> | undefined, label: string): void {
  const failure = (result?.notCreated ?? result?.notUpdated ?? result?.notDestroyed) as
    Record<string, { description?: string }> | undefined;

  if (failure) {
    const first = Object.values(failure)[0];
    throw new BadGatewayException(first?.description ?? `${label} failed`);
  }
}
