import type { Redis } from 'ioredis';

import type { EncryptionService } from '../common/security/encryption.service';
import type { AppConfig } from '../config/env';
import type { PrismaService } from '../prisma/prisma.service';
import { MailProcessor } from './mail.processor';
import type { MailTransportService } from './mail-transport.service';

interface FakeJob {
  data: { messageId: string };
  attemptsMade: number;
  opts: { attempts?: number };
}

type HandleFn = (job: FakeJob) => Promise<void>;

const MESSAGE = {
  id: 'msg_1',
  projectId: 'proj_1',
  fromAddress: 'noreply@example.com',
  fromName: null,
  to: ['bob@example.com'],
  cc: [],
  bcc: [],
  subject: 'Hello',
  html: '<p>hi</p>',
  text: 'hi',
  status: 'QUEUED',
  messageId: '<m1@example.com>',
};

function createProcessor(
  options: {
    message?: Partial<typeof MESSAGE> | null;
    domain?: { serviceAccountEmail: string | null; serviceAccountPassword: string | null } | null;
    sendError?: Error;
  } = {},
) {
  const prisma = {
    message: {
      findUnique: jest.fn(async () => ('message' in options ? options.message : MESSAGE)),
      update: jest.fn(async () => ({})),
    },
    messageEvent: { create: jest.fn(async () => ({})) },
    domain: {
      findFirst: jest.fn(async () =>
        'domain' in options
          ? options.domain
          : {
              serviceAccountEmail: 'noreply@example.com',
              serviceAccountPassword: 'encrypted',
            },
      ),
    },
  } as unknown as PrismaService;

  const transport = {
    send: jest.fn(async () => {
      if (options.sendError) throw options.sendError;
      return {
        messageId: '<m1@example.com>',
        accepted: ['bob@example.com'],
        rejected: [],
        response: '250 OK',
      };
    }),
    newMessageId: jest.fn(() => '<generated@example.com>'),
  } as unknown as MailTransportService;

  const encryption = { decrypt: jest.fn(() => 'smtp-password') } as unknown as EncryptionService;

  const processor = new MailProcessor(
    prisma,
    transport,
    encryption,
    {} as Redis,
    {
      nodeEnv: 'test',
    } as AppConfig,
  );
  const handle = (processor as unknown as { handle: HandleFn }).handle.bind(processor);

  return { processor, handle, prisma, transport, encryption };
}

function jobFor(attemptsMade = 0, attempts = 3): FakeJob {
  return { data: { messageId: 'msg_1' }, attemptsMade, opts: { attempts } };
}

describe('MailProcessor', () => {
  it('sends the message and records SENT', async () => {
    const { handle, prisma, transport, encryption } = createProcessor();

    await handle(jobFor());

    expect(transport.send).toHaveBeenCalledWith(
      expect.objectContaining({ to: ['bob@example.com'], subject: 'Hello' }),
      { user: 'noreply@example.com', pass: 'smtp-password' },
    );
    expect(encryption.decrypt).toHaveBeenCalledWith('encrypted');

    const updates = (prisma.message.update as jest.Mock).mock.calls.map(
      (call) => (call[0] as { data: { status?: string } }).data.status,
    );
    expect(updates).toContain('SENDING');
    expect(updates).toContain('SENT');

    const events = (prisma.messageEvent.create as jest.Mock).mock.calls.map(
      (call) => (call[0] as { data: { type: string } }).data.type,
    );
    expect(events).toContain('sent');
  });

  it('fails permanently when the sender has no service account', async () => {
    const { handle, prisma, transport } = createProcessor({ domain: null });

    await handle(jobFor());

    expect(transport.send).not.toHaveBeenCalled();
    const lastUpdate = (prisma.message.update as jest.Mock).mock.calls.at(-1)![0] as {
      data: { status: string; error: string };
    };
    expect(lastUpdate.data.status).toBe('FAILED');
    expect(lastUpdate.data.error).toMatch(/sending account/i);
  });

  it('requeues and rethrows while attempts remain', async () => {
    const { handle, prisma } = createProcessor({ sendError: new Error('421 try later') });

    await expect(handle(jobFor(0, 3))).rejects.toThrow('421 try later');

    const updates = (prisma.message.update as jest.Mock).mock.calls.map(
      (call) => (call[0] as { data: { status?: string } }).data.status,
    );
    expect(updates.at(-1)).toBe('QUEUED');

    const events = (prisma.messageEvent.create as jest.Mock).mock.calls.map(
      (call) => (call[0] as { data: { type: string } }).data.type,
    );
    expect(events).toContain('retry');
    expect(events).not.toContain('failed');
  });

  it('marks FAILED without throwing on the last attempt', async () => {
    const { handle, prisma } = createProcessor({ sendError: new Error('550 rejected') });

    await expect(handle(jobFor(2, 3))).resolves.toBeUndefined();

    const lastUpdate = (prisma.message.update as jest.Mock).mock.calls.at(-1)![0] as {
      data: { status: string; error: string };
    };
    expect(lastUpdate.data.status).toBe('FAILED');

    const events = (prisma.messageEvent.create as jest.Mock).mock.calls.map(
      (call) => (call[0] as { data: { type: string } }).data.type,
    );
    expect(events).toContain('failed');
  });

  it('ignores messages that were already delivered', async () => {
    const { handle, prisma, transport } = createProcessor({
      message: { ...MESSAGE, status: 'DELIVERED' },
    });

    await handle(jobFor());

    expect(transport.send).not.toHaveBeenCalled();
    expect(prisma.message.update).not.toHaveBeenCalled();
  });

  it('ignores a missing message (deleted between enqueue and run)', async () => {
    const { handle, transport } = createProcessor({ message: null });

    await handle(jobFor());

    expect(transport.send).not.toHaveBeenCalled();
  });
});
