import { HttpException } from '@nestjs/common';

import type { MailService } from '../mail/mail.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { RateLimitService } from '../redis/rate-limit.service';
import { OtpService, hashOtp } from './otp.service';

interface OtpRecord {
  id: string;
  projectId: string;
  recipient: string;
  codeHash: string;
  attempts: number;
  maxAttempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
}

function createService(
  options: {
    record?: OtpRecord | null;
    allowed?: boolean;
  } = {},
) {
  const prisma = {
    otpCode: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'otp_1',
        ...data,
      })),
      findFirst: jest.fn(async () => options.record ?? null),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        ...options.record,
        ...data,
      })),
    },
  } as unknown as PrismaService;

  const mail = {
    send: jest.fn(async () => ({ id: 'msg_1', status: 'QUEUED', messageId: '<m@x>' })),
  } as unknown as MailService;

  const rateLimit = {
    consume: jest.fn(async () => ({
      allowed: options.allowed ?? true,
      remaining: 1,
      resetSeconds: 30,
    })),
  } as unknown as RateLimitService;

  return { service: new OtpService(prisma, mail, rateLimit), prisma, mail, rateLimit };
}

const PROJECT = 'proj_1';
const RECIPIENT = 'alice@example.com';

describe('OtpService', () => {
  it('stores only a hash and emails the generated code', async () => {
    const { service, prisma, mail } = createService();

    const result = await service.send(PROJECT, { to: RECIPIENT, length: 6, ttlSeconds: 120 });

    expect(result.messageId).toBe('msg_1');
    expect(new Date(result.expiresAt).getTime()).toBeGreaterThan(Date.now());

    const createArgs = (prisma.otpCode.create as jest.Mock).mock.calls[0]![0] as {
      data: { codeHash: string; recipient: string; maxAttempts: number };
    };
    expect(createArgs.data.recipient).toBe(RECIPIENT);
    expect(createArgs.data.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(createArgs.data.maxAttempts).toBe(5);

    const sendArgs = (mail.send as jest.Mock).mock.calls[0]![1] as {
      variables: { code: string; expiresInMinutes: number };
      template: string;
    };
    expect(sendArgs.template).toBe('otp');
    expect(sendArgs.variables.code).toMatch(/^\d{6}$/);
    expect(sendArgs.variables.expiresInMinutes).toBe(2);

    // The code itself must never be stored in clear text.
    expect(createArgs.data.codeHash).not.toContain(sendArgs.variables.code);
  });

  it('rejects a resend inside the 30 second window', async () => {
    const { service } = createService({ allowed: false });

    await expect(service.send(PROJECT, { to: RECIPIENT })).rejects.toBeInstanceOf(HttpException);
  });

  it('returns false when no live code exists', async () => {
    const { service } = createService({ record: null });
    await expect(service.verify(PROJECT, { to: RECIPIENT, code: '123456' })).resolves.toEqual({
      verified: false,
    });
  });

  it('refuses to verify once the attempt budget is spent', async () => {
    const { service, prisma } = createService({
      record: {
        id: 'otp_1',
        projectId: PROJECT,
        recipient: RECIPIENT,
        codeHash: hashOtp(PROJECT, RECIPIENT, '123456'),
        attempts: 5,
        maxAttempts: 5,
        expiresAt: new Date(Date.now() + 60_000),
        consumedAt: null,
      },
    });

    await expect(service.verify(PROJECT, { to: RECIPIENT, code: '123456' })).resolves.toEqual({
      verified: false,
    });
    expect(prisma.otpCode.update).not.toHaveBeenCalled();
  });

  it('consumes the code on success and counts failed attempts', async () => {
    const record: OtpRecord = {
      id: 'otp_1',
      projectId: PROJECT,
      recipient: RECIPIENT,
      codeHash: hashOtp(PROJECT, RECIPIENT, '654321'),
      attempts: 0,
      maxAttempts: 5,
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
    };

    const { service, prisma } = createService({ record });

    const wrong = await service.verify(PROJECT, { to: RECIPIENT, code: '111111' });
    expect(wrong.verified).toBe(false);
    const wrongUpdate = (prisma.otpCode.update as jest.Mock).mock.calls[0]![0] as {
      data: { attempts: { increment: number }; consumedAt?: Date };
    };
    expect(wrongUpdate.data.attempts).toEqual({ increment: 1 });
    expect(wrongUpdate.data.consumedAt).toBeUndefined();

    const right = await service.verify(PROJECT, { to: RECIPIENT, code: '654321' });
    expect(right.verified).toBe(true);
    const rightUpdate = (prisma.otpCode.update as jest.Mock).mock.calls[1]![0] as {
      data: { consumedAt?: Date };
    };
    expect(rightUpdate.data.consumedAt).toBeInstanceOf(Date);
  });
});
