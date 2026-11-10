import { randomBytes } from 'node:crypto';

/**
 * Generates a high-entropy password for mailbox/service accounts.
 * Stalwart enforces a zxcvbn-style strength check, so length and character
 * variety matter more than "complexity" rules.
 */
export function generatePassword(length = 24): string {
  const alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789-_';
  const bytes = randomBytes(length);
  let password = '';
  for (let index = 0; index < length; index += 1) {
    password += alphabet[bytes[index]! % alphabet.length];
  }
  return password;
}
