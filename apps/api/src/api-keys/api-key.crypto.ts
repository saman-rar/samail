import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import type { ApiKeyScope } from '@mailstack/contracts';

const KEY_PREFIX = 'msk_';
const RANDOM_BYTES = 24;
const PREFIX_LENGTH = 12;

export interface GeneratedApiKey {
  /** Full secret — returned to the caller exactly once. */
  key: string;
  /** Stored and displayed for identification. */
  prefix: string;
  keyHash: string;
}

export function generateApiKey(): GeneratedApiKey {
  const secret = randomBytes(RANDOM_BYTES).toString('base64url');
  const key = `${KEY_PREFIX}${secret}`;
  return {
    key,
    prefix: key.slice(0, PREFIX_LENGTH),
    keyHash: hashApiKey(key),
  };
}

export function hashApiKey(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

/** Constant-time comparison of two hex digests. */
export function apiKeyHashesMatch(expected: string, actual: string): boolean {
  const left = Buffer.from(expected, 'hex');
  const right = Buffer.from(actual, 'hex');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function hasScopes(granted: readonly string[], required: readonly ApiKeyScope[]): boolean {
  return required.every((scope) => granted.includes(scope));
}

@Injectable()
export class ApiKeyHasher {
  generate(): GeneratedApiKey {
    return generateApiKey();
  }

  matches(expectedHash: string, rawKey: string): boolean {
    return apiKeyHashesMatch(expectedHash, hashApiKey(rawKey));
  }
}
