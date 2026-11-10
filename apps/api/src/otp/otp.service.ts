import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type {
  SendOtpRequest,
  SendOtpResponse,
  VerifyOtpRequest,
  VerifyOtpResponse,
} from '@mailstack/contracts';

import { PrismaService } from '../prisma/prisma.service';
import { RateLimitService } from '../redis/rate-limit.service';
import { MailService } from '../mail/mail.service';

const DEFAULT_LENGTH = 6;
const DEFAULT_TTL_SECONDS = 300;
const MAX_ATTEMPTS = 5;

@Injectable()
export class OtpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly rateLimit: RateLimitService,
  ) {}

  async send(projectId: string, input: SendOtpRequest): Promise<SendOtpResponse> {
    const recipient = input.to.toLowerCase();

    const burst = await this.rateLimit.consume(`otp:burst:${projectId}:${recipient}`, 1, 30);
    if (!burst.allowed) {
      throw new HttpException(
        `Wait ${burst.resetSeconds}s before requesting another code`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const hourly = await this.rateLimit.consume(`otp:hour:${projectId}:${recipient}`, 5, 3600);
    if (!hourly.allowed) {
      throw new HttpException(
        'Too many codes requested for this address; try again later',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const length = input.length ?? DEFAULT_LENGTH;
    const ttlSeconds = input.ttlSeconds ?? DEFAULT_TTL_SECONDS;
    const code = generateNumericCode(length);
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

    await this.prisma.otpCode.create({
      data: {
        projectId,
        recipient,
        codeHash: hashOtp(projectId, recipient, code),
        maxAttempts: MAX_ATTEMPTS,
        expiresAt,
      },
    });

    const message = await this.mail.send(
      { projectId },
      {
        to: recipient,
        template: input.template ?? 'otp',
        variables: {
          code,
          expiresInMinutes: Math.max(1, Math.ceil(ttlSeconds / 60)),
        },
        metadata: { purpose: 'otp' },
      },
    );

    return { messageId: message.id, expiresAt: expiresAt.toISOString() };
  }

  async verify(projectId: string, input: VerifyOtpRequest): Promise<VerifyOtpResponse> {
    const recipient = input.to.toLowerCase();

    const record = await this.prisma.otpCode.findFirst({
      where: {
        projectId,
        recipient,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!record || record.attempts >= record.maxAttempts) {
      return { verified: false };
    }

    const matches = constantTimeEquals(hashOtp(projectId, recipient, input.code), record.codeHash);

    await this.prisma.otpCode.update({
      where: { id: record.id },
      data: {
        attempts: { increment: 1 },
        // Single use: a successful verification burns the code immediately.
        ...(matches ? { consumedAt: new Date() } : {}),
      },
    });

    return { verified: matches };
  }
}

function generateNumericCode(length: number): string {
  let code = '';
  for (let index = 0; index < length; index += 1) {
    code += String(randomInt(0, 10));
  }
  return code;
}

export function hashOtp(projectId: string, recipient: string, code: string): string {
  return createHash('sha256').update(`${projectId}:${recipient}:${code}`, 'utf8').digest('hex');
}

function constantTimeEquals(expectedHex: string, actualHex: string): boolean {
  const left = Buffer.from(expectedHex, 'hex');
  const right = Buffer.from(actualHex, 'hex');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
