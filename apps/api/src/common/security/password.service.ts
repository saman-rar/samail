import * as argon2 from 'argon2';
import { Injectable } from '@nestjs/common';

/** OWASP-recommended argon2id parameters (19 MiB, t=2, p=1). */
const HASH_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

@Injectable()
export class PasswordService {
  hash(password: string): Promise<string> {
    return argon2.hash(password, HASH_OPTIONS);
  }

  async verify(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      // Malformed hash in the database: treat as a failed login, never a 500.
      return false;
    }
  }
}
