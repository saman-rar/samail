import { resolve4, resolveMx, resolveTxt, reverse } from 'node:dns/promises';

import { Injectable } from '@nestjs/common';

export interface MxRecord {
  exchange: string;
  priority: number;
}

/** Seam for tests: the verifier only depends on this interface. */
@Injectable()
export class DnsResolver {
  async mx(name: string): Promise<MxRecord[]> {
    return this.guard(() => resolveMx(name));
  }

  /** TXT records joined into single strings (they arrive chunked). */
  async txt(name: string): Promise<string[]> {
    const rows = await this.guard(() => resolveTxt(name));
    return rows.map((chunks) => chunks.join(''));
  }

  async ipv4(name: string): Promise<string[]> {
    return this.guard(() => resolve4(name));
  }

  async ptr(ip: string): Promise<string[]> {
    return this.guard(() => reverse(ip));
  }

  /** Missing records are a normal outcome, not an error. */
  private async guard<T>(lookup: () => Promise<T[]>): Promise<T[]> {
    try {
      return await lookup();
    } catch {
      return [];
    }
  }
}
