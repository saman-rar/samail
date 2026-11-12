/**
 * Local administrator password recovery (runs inside the API image).
 *
 *   infr/scripts/... via the host CLI:
 *     infra/scripts/samail reset-admin-password <email>
 *
 * Deliberately requires shell access to the Docker host: there is no public
 * endpoint that can reset a password without knowing the current one.
 *
 * - generates a cryptographically random password (never reuses one)
 * - hashes with argon2id, the same parameters the API uses
 * - bumps tokenVersion so every existing session/refresh token is revoked
 * - reactivates the account (a locked-out admin is usually "deactivated" too)
 * - never deletes users or touches mail data
 * - prints exactly one machine-readable line: RESET_PASSWORD=<password>
 */
import { randomBytes } from 'node:crypto';

import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';

const email = (process.argv[2] ?? process.env.RESET_EMAIL ?? '').trim().toLowerCase();

if (email.length === 0) {
  console.error('usage: reset-admin-password.mjs <email>');
  process.exit(2);
}

const prisma = new PrismaClient();

try {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    console.error(`No user with that email address: ${email}`);
    process.exit(1);
  }

  const password = randomBytes(18).toString('base64url');
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });

  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash, tokenVersion: { increment: 1 }, isActive: true },
  });

  console.log(`RESET_PASSWORD=${password}`);
} finally {
  await prisma.$disconnect();
}
