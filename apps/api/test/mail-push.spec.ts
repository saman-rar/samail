import { JwtService } from '@nestjs/jwt';
import type { MailPushEvent, ProjectRole } from '@samail/contracts';

import type { EncryptionService } from '../src/common/security/encryption.service';
import type { AppConfig } from '../src/config/env';
import type { PrismaService } from '../src/prisma/prisma.service';
import type { JmapSessionService } from '../src/webmail/jmap-session.service';
import { MailboxSocketGuard } from '../src/webmail/mailbox-socket.guard';
import type { MailboxSocketPrincipal } from '../src/webmail/mailbox-socket.guard';
import { MailPushGateway, mailboxRoom } from '../src/webmail/mail-push.gateway';
import { MailPushService } from '../src/webmail/mail-push.service';
import { parseSseChunk } from '../src/webmail/mail-push.sse';

const CONFIG = {
  jwtSecret: 'mail-push-spec-secret-0123456789abcdef',
  corsOrigins: ['http://localhost:3000'],
  stalwart: { baseUrl: 'http://stalwart.internal:8080' },
} as AppConfig;

const MAILBOX_ID = 'mb_1';
const USER_ID = 'user_1';
const PROJECT_ID = 'proj_1';
const ACCOUNT_ID = 'acct_1';
const MAILBOX_PASSWORD = 'mailbox-password';
const EVENT_SOURCE_URL =
  'http://stalwart.internal:8080/jmap/eventsource/?types=*&closeafter=no&ping=30';

const jwt = new JwtService({});

function signToken(payload: Record<string, unknown>): Promise<string> {
  return jwt.signAsync(payload, { secret: CONFIG.jwtSecret });
}

describe('parseSseChunk', () => {
  it('returns every frame held in one chunk', () => {
    const chunk = 'event: state\ndata: {"changed":1}\n\nevent: state\ndata: {"changed":2}\n\n';

    const { frames, rest } = parseSseChunk('', chunk);

    expect(rest).toBe('');
    expect(frames).toEqual([
      { event: 'state', data: '{"changed":1}' },
      { event: 'state', data: '{"changed":2}' },
    ]);
  });

  it('keeps a frame split across two chunks until it is complete', () => {
    const first = parseSseChunk('', 'event: state\ndata: {"changed":');

    expect(first.frames).toEqual([]);
    expect(first.rest).toBe('event: state\ndata: {"changed":');

    const second = parseSseChunk(first.rest, '1}\n\n');

    expect(second.rest).toBe('');
    expect(second.frames).toEqual([{ event: 'state', data: '{"changed":1}' }]);
  });

  it('ignores comment lines such as the ping keep-alive', () => {
    const chunk = ': ping\n\nevent: state\ndata: {}\n\n: ping\n';

    const { frames, rest } = parseSseChunk('', chunk);

    expect(frames).toEqual([{ event: 'state', data: '{}' }]);
    expect(rest).toBe(': ping\n');
  });

  it('accepts CRLF line endings and joins multi-line data', () => {
    const chunk = 'event: state\r\ndata: line one\r\ndata: line two\r\n\r\n';

    const { frames } = parseSseChunk('', chunk);

    expect(frames).toEqual([{ event: 'state', data: 'line one\nline two' }]);
  });
});

interface PrismaMock {
  mailbox: { findUnique: jest.Mock };
  projectMember: { findUnique: jest.Mock };
}

function createPrismaMock(options: { projectId?: string; role?: ProjectRole } = {}): PrismaMock {
  return {
    mailbox: {
      findUnique: jest.fn(async () =>
        options.projectId === undefined ? null : { projectId: options.projectId },
      ),
    },
    projectMember: {
      findUnique: jest.fn(async () => (options.role === undefined ? null : { role: options.role })),
    },
  };
}

function createGuard(prisma: PrismaMock): MailboxSocketGuard {
  return new MailboxSocketGuard(jwt, prisma as unknown as PrismaService, CONFIG);
}

describe('MailboxSocketGuard.authenticate', () => {
  it('maps a mail token to its mailbox without touching project membership', async () => {
    const prisma = createPrismaMock();
    const token = await signToken({
      sub: MAILBOX_ID,
      email: 'alice@example.com',
      typ: 'mail',
      kind: 'mailbox',
    });

    const principal = await createGuard(prisma).authenticate({ token });

    expect(principal).toEqual({ mailboxId: MAILBOX_ID, userId: null, via: 'mail-token' });
    expect(prisma.mailbox.findUnique).not.toHaveBeenCalled();
  });

  it('authorises a dashboard token for a project operator (ADMIN)', async () => {
    const prisma = createPrismaMock({ projectId: PROJECT_ID, role: 'ADMIN' });
    const token = await signToken({
      sub: USER_ID,
      email: 'bob@example.com',
      role: 'MEMBER',
      tv: 0,
      typ: 'access',
    });

    const principal = await createGuard(prisma).authenticate({ token, mailboxId: MAILBOX_ID });

    expect(principal).toEqual({
      mailboxId: MAILBOX_ID,
      userId: USER_ID,
      via: 'dashboard-token',
    });
    expect(prisma.projectMember.findUnique).toHaveBeenCalledWith({
      where: { projectId_userId: { projectId: PROJECT_ID, userId: USER_ID } },
      select: { role: true },
    });
  });

  it('rejects a MEMBER dashboard token: membership alone does not grant mailbox content', async () => {
    const prisma = createPrismaMock({ projectId: PROJECT_ID, role: 'MEMBER' });
    const token = await signToken({
      sub: USER_ID,
      email: 'bob@example.com',
      role: 'MEMBER',
      tv: 0,
      typ: 'access',
    });

    await expect(
      createGuard(prisma).authenticate({ token, mailboxId: MAILBOX_ID }),
    ).resolves.toBeNull();
  });

  it('rejects a token that does not verify', async () => {
    const prisma = createPrismaMock({ projectId: PROJECT_ID, role: 'OWNER' });

    await expect(
      createGuard(prisma).authenticate({ token: 'not-a-jwt', mailboxId: MAILBOX_ID }),
    ).resolves.toBeNull();
    await expect(createGuard(prisma).authenticate({})).resolves.toBeNull();
  });

  it('rejects a dashboard token without a mailbox id', async () => {
    const prisma = createPrismaMock({ projectId: PROJECT_ID, role: 'OWNER' });
    const token = await signToken({
      sub: USER_ID,
      email: 'bob@example.com',
      role: 'OWNER',
      tv: 0,
      typ: 'access',
    });

    await expect(createGuard(prisma).authenticate({ token })).resolves.toBeNull();
  });

  it('rejects a dashboard token for a mailbox outside the caller projects', async () => {
    const unknownMailbox = createPrismaMock();
    const notAMember = createPrismaMock({ projectId: PROJECT_ID });
    const token = await signToken({
      sub: USER_ID,
      email: 'bob@example.com',
      role: 'MEMBER',
      tv: 0,
      typ: 'access',
    });

    await expect(
      createGuard(unknownMailbox).authenticate({ token, mailboxId: MAILBOX_ID }),
    ).resolves.toBeNull();
    await expect(
      createGuard(notAMember).authenticate({ token, mailboxId: MAILBOX_ID }),
    ).resolves.toBeNull();
  });
});

describe('MailboxSocketGuard.isOriginAllowed', () => {
  const guard = createGuard(createPrismaMock());

  it('allows the configured dashboard origins and origin-less clients', () => {
    expect(guard.isOriginAllowed('http://localhost:3000')).toBe(true);
    expect(guard.isOriginAllowed(undefined)).toBe(true);
  });

  it('rejects any other origin', () => {
    expect(guard.isOriginAllowed('http://evil.example')).toBe(false);
  });
});

interface FetchRequest {
  url: string;
  init: RequestInit;
}

function createService(): {
  service: MailPushService;
  prisma: { mailbox: { findUnique: jest.Mock } };
  sessions: { forMailbox: jest.Mock };
} {
  const prisma = {
    mailbox: {
      findUnique: jest.fn(async () => ({
        id: MAILBOX_ID,
        email: 'alice@example.com',
        passwordEnc: 'encrypted-password',
      })),
    },
  };

  const encryption = { decrypt: jest.fn(() => MAILBOX_PASSWORD) };

  const sessions = {
    forMailbox: jest.fn(async () => ({
      accountId: ACCOUNT_ID,
      apiUrl: 'http://stalwart.internal:8080/jmap/',
      uploadUrl: `http://stalwart.internal:8080/jmap/upload/${ACCOUNT_ID}/`,
      downloadUrl: `http://stalwart.internal:8080/jmap/download/${ACCOUNT_ID}/{blobId}/{name}`,
    })),
  };

  const service = new MailPushService(
    prisma as unknown as PrismaService,
    encryption as unknown as EncryptionService,
    sessions as unknown as JmapSessionService,
    CONFIG,
  );

  return { service, prisma, sessions };
}

/**
 * Fake event source: emits `chunks` and then either ends (non-empty chunks) or
 * stays open until the request is aborted. Closing on abort is what real
 * `fetch` does, so `release()` can join the read loop.
 */
function eventSourceResponse(signal: AbortSignal | undefined, chunks: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      if (chunks.length > 0) {
        controller.close();
      }

      signal?.addEventListener('abort', () => {
        try {
          controller.close();
        } catch {
          // Already closed by the fixture above.
        }
      });
    },
  });

  return { ok: true, status: 200, body } as unknown as Response;
}

function headersOf(init: RequestInit): Record<string, string> {
  return init.headers as Record<string, string>;
}

function firstRequest(requests: FetchRequest[]): FetchRequest {
  const request = requests[0];
  if (!request) throw new Error('fetch was never called');
  return request;
}

/** Lets the detached read loop catch up with the fixture before asserting. */
async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (condition()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }

  throw new Error('condition was never met');
}

describe('MailPushService subscriptions', () => {
  const originalFetch = global.fetch;
  let requests: FetchRequest[];

  beforeEach(() => {
    requests = [];
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  function mockEventSource(chunks: string[] = []): void {
    global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      requests.push({ url, init: init ?? {} });
      return eventSourceResponse(init?.signal ?? undefined, chunks);
    }) as unknown as typeof fetch;
  }

  it('opens one event source per mailbox and closes it with the last subscriber', async () => {
    mockEventSource();
    const { service } = createService();

    await service.acquire(MAILBOX_ID, jest.fn());
    await service.acquire(MAILBOX_ID, jest.fn());

    expect(requests).toHaveLength(1);
    const request = firstRequest(requests);
    expect(request.url).toBe(EVENT_SOURCE_URL);
    expect(headersOf(request.init)).toEqual({
      authorization: `Basic ${Buffer.from(`alice@example.com:${MAILBOX_PASSWORD}`).toString(
        'base64',
      )}`,
      accept: 'text/event-stream',
    });

    const signal = request.init.signal as AbortSignal;

    await service.release(MAILBOX_ID);
    expect(requests).toHaveLength(1);
    expect(signal.aborted).toBe(false);

    await service.release(MAILBOX_ID);
    expect(signal.aborted).toBe(true);
  });

  it('emits a stateChange event for a state frame', async () => {
    mockEventSource(['event: state\ndata: {"@type":"StateChange"}\n\n']);
    const { service } = createService();
    const publish = jest.fn();

    await service.acquire(MAILBOX_ID, publish);
    await waitFor(() => publish.mock.calls.length > 1);

    // Call 1 is the catch-up signal sent when the feed comes up; call 2 is the
    // state frame itself.
    expect(publish).toHaveBeenCalledTimes(2);
    expect((publish.mock.calls[0]?.[0] as MailPushEvent).type).toBe('stateChange');
    const event = publish.mock.calls[1]?.[0] as MailPushEvent;
    expect(event).toMatchObject({
      type: 'stateChange',
      mailboxId: MAILBOX_ID,
      accountId: ACCOUNT_ID,
    });
    expect(Number.isNaN(Date.parse(event.at))).toBe(false);

    await service.release(MAILBOX_ID);
  });

  it('starts a fresh event source for the next subscriber after a full release', async () => {
    mockEventSource();
    const { service } = createService();

    await service.acquire(MAILBOX_ID, jest.fn());
    await service.release(MAILBOX_ID);
    await service.acquire(MAILBOX_ID, jest.fn());

    expect(requests).toHaveLength(2);

    await service.release(MAILBOX_ID);
  });

  it('falls back to polling after three failed event source attempts', async () => {
    jest.useFakeTimers();
    let unread = 3;

    global.fetch = jest.fn(async (url: string) => {
      if (url.includes('/jmap/eventsource/')) {
        throw new Error('event source unavailable');
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          methodResponses: [
            ['Mailbox/get', { list: [{ unreadEmails: unread, totalEmails: 10 }] }, 'm'],
          ],
        }),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    try {
      const { service } = createService();
      const publish = jest.fn();

      await service.acquire(MAILBOX_ID, publish);

      // The catch-up stateChange fires as soon as the feed is up; backoffs of 1s
      // and 2s then lead to the first poll, which only records the baseline.
      await jest.advanceTimersByTimeAsync(3_100);
      expect(publish).toHaveBeenCalledTimes(1);
      expect(publish.mock.calls[0]?.[0]).toMatchObject({ type: 'stateChange' });

      unread = 7;
      await jest.advanceTimersByTimeAsync(10_000);

      expect(publish).toHaveBeenCalledTimes(2);
      expect(publish.mock.calls[1]?.[0]).toMatchObject({
        type: 'unread',
        mailboxId: MAILBOX_ID,
        accountId: ACCOUNT_ID,
      });

      await service.release(MAILBOX_ID);
    } finally {
      jest.useRealTimers();
    }
  });
});

interface FakeNamespace {
  use: jest.Mock;
  to: jest.Mock;
}

interface FakeSocket {
  data: Record<string, unknown>;
  handshake: { auth: Record<string, unknown>; headers: Record<string, string | undefined> };
  nsp: FakeNamespace;
  join: jest.Mock;
  disconnect: jest.Mock;
}

function createSocket(namespace: FakeNamespace, mailboxId: string | null = MAILBOX_ID): FakeSocket {
  return {
    data: mailboxId === null ? {} : { mailboxId },
    handshake: { auth: {}, headers: {} },
    nsp: namespace,
    join: jest.fn(async () => undefined),
    disconnect: jest.fn(),
  };
}

function createGateway(principal: MailboxSocketPrincipal | null): {
  gateway: MailPushGateway;
  push: { acquire: jest.Mock; release: jest.Mock };
  namespace: FakeNamespace;
  emit: jest.Mock;
} {
  const emit = jest.fn();
  const namespace: FakeNamespace = {
    use: jest.fn(),
    to: jest.fn(() => ({ emit })),
  };

  const push = {
    acquire: jest.fn(async () => undefined),
    release: jest.fn(async () => undefined),
  };

  const guard = {
    authenticate: jest.fn(async () => principal),
    isOriginAllowed: jest.fn(() => true),
  };

  const gateway = new MailPushGateway(
    push as unknown as MailPushService,
    guard as unknown as MailboxSocketGuard,
  );

  return { gateway, push, namespace, emit };
}

/** Invokes the middleware registered in `afterInit` and waits for `next`. */
async function runHandshake(
  gateway: MailPushGateway,
  namespace: FakeNamespace,
  socket: FakeSocket,
): Promise<jest.Mock> {
  gateway.afterInit(namespace as unknown as Parameters<MailPushGateway['afterInit']>[0]);

  const middleware = namespace.use.mock.calls[0]?.[0] as
    ((socket: unknown, next: jest.Mock) => void) | undefined;
  if (!middleware) throw new Error('handshake middleware was not registered');

  const next = jest.fn();
  middleware(socket, next);
  await waitFor(() => next.mock.calls.length > 0);

  return next;
}

describe('MailPushGateway', () => {
  it('accepts a handshake and remembers the mailbox on the socket', async () => {
    const { gateway, namespace } = createGateway({
      mailboxId: MAILBOX_ID,
      userId: null,
      via: 'mail-token',
    });
    const socket = createSocket(namespace, null);

    const next = await runHandshake(gateway, namespace, socket);

    expect(next).toHaveBeenCalledWith();
    expect(socket.data.mailboxId).toBe(MAILBOX_ID);
  });

  it('fails the handshake with an error when the guard rejects the client', async () => {
    const { gateway, namespace } = createGateway(null);
    const socket = createSocket(namespace, null);

    const next = await runHandshake(gateway, namespace, socket);

    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0]?.[0]).toBeInstanceOf(Error);
    expect(socket.data.mailboxId).toBeUndefined();
  });

  it('joins the mailbox room and forwards push events to it', async () => {
    const { gateway, push, namespace, emit } = createGateway(null);
    const socket = createSocket(namespace);

    await gateway.handleConnection(
      socket as unknown as Parameters<MailPushGateway['handleConnection']>[0],
    );

    expect(socket.join).toHaveBeenCalledWith('mailbox:mb_1');
    expect(push.acquire).toHaveBeenCalledWith(MAILBOX_ID, expect.any(Function));

    const publish = push.acquire.mock.calls[0]?.[1] as (event: MailPushEvent) => void;
    const event: MailPushEvent = {
      type: 'stateChange',
      mailboxId: MAILBOX_ID,
      accountId: ACCOUNT_ID,
      at: '2026-11-11T00:00:00.000Z',
    };
    publish(event);

    expect(namespace.to).toHaveBeenCalledWith(mailboxRoom(MAILBOX_ID));
    expect(emit).toHaveBeenCalledWith('mail:push', event);
  });

  it('releases the subscription when the socket disconnects', async () => {
    const { gateway, push, namespace } = createGateway(null);
    const socket = createSocket(namespace);

    await gateway.handleDisconnect(
      socket as unknown as Parameters<MailPushGateway['handleDisconnect']>[0],
    );

    expect(push.release).toHaveBeenCalledWith(MAILBOX_ID);
  });
});
