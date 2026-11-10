import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { config as parseDotenv } from 'dotenv';

const MAX_LEVELS_UP = 4;

/**
 * Loads the first `.env` found at or above `startDir`.
 *
 * The monorepo keeps a single `.env` at the repository root (see `.env.example`)
 * so that the API, Prisma CLI and Docker Compose read the same values.
 *
 * @returns absolute paths of the files that were loaded, in order.
 */
export function loadEnvFiles(startDir: string = process.cwd()): string[] {
  const loaded: string[] = [];
  let current = resolve(startDir);

  for (let level = 0; level <= MAX_LEVELS_UP; level += 1) {
    const candidate = join(current, '.env');
    if (existsSync(candidate)) {
      parseDotenv({ path: candidate, quiet: true });
      loaded.push(candidate);
      break;
    }

    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }

  return loaded;
}
