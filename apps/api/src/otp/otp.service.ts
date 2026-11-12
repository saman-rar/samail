import { createHmac, hkdfSync, randomInt, timingSafeEqual } from 'node:crypto';

import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  SendOtpRequest,
  SendOtpResponse,
  VerifyOtpRequest,
  VerifyOtpResponse,
} from '@samail/contracts';

import { APP_CONFIG } from '../config/config.constants';
import type { AppConfig } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { RateLimitService } from '../redis/rate-limit.service';
import { MailService } from '../mail/mail.service';

const DEFAULT_LENGTH = 6;
const DEFAULT_TTL_SECONDS = 300;
const MAX_ATTEMPTS = 5;

/**
 * Derives the OTP key from ENCRYPTION_KEY with HKDF-SHA256 (info: "otp").
 *
 * A keyed MAC (rather than a bare SHA-256) means an attacker who reads the
 * database cannot brute-force 6-digit codes offline without also holding the
 * application's encryption key.
 */
export function deriveOtpKey(encryptionKeyHex: string): Buffer {
  return Buffer.from(
    hkdfSync(
      'sha256',
      Buffer.from(encryptionKeyHex, 'hex'),
      Buffer.from('samail'),
      Buffer.from('otp'),
      32,
    ),
  );
}

/** HMAC-SHA256 over `project:recipient:code`, hex encoded. */
export function hashOtp(
  otpKey: Buffer,
  projectId: string,
  recipient: string,
  code: string,
): string {
  return createHmac('sha256', otpKey)
    .update(`${projectId}:${recipient}:${code}`, 'utf8')
    .digest('hex');
}

@Injectable()
export class OtpService {
  private readonly otpKey: Buffer;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly rateLimit: RateLimitService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.otpKey = deriveOtpKey(config.encryptionKey);
  }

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
        codeHash: hashOtp(this.otpKey, projectId, recipient, code),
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

    const matches = constantTimeEquals(
      hashOtp(this.otpKey, projectId, recipient, input.code),
      record.codeHash,
    );

    // Atomic single-use: the UPDATE only wins while the row is still unconsumed
    // and under the attempt limit. Two concurrent correct verifications
    // therefore cannot both succeed — the loser sees count = 0.
    const claim = await this.prisma.otpCode.updateMany({
      where: { id: record.id, consumedAt: null, attempts: { lt: record.maxAttempts } },
      data: matches
        ? { consumedAt: new Date(), attempts: { increment: 1 } }
        : { attempts: { increment: 1 } },
    });

    return { verified: matches && claim.count === 1 };
  }
}

function generateNumericCode(length: number): string {
  let code = '';
  for (let index = 0; index < length; index += 1) {
    code += String(randomInt(0, 10));
  }
  return code;
}

function constantTimeEquals(expectedHex: string, actualHex: string): boolean {
  const left = Buffer.from(expectedHex, 'hex');
  const right = Buffer.from(actualHex, 'hex');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
