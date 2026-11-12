/**
 * Superadmin credentials for the browser suite.
 *
 * These are read from the environment instead of being committed: the instance
 * under test is a real deployment with a real superadmin, and setup is a one-shot
 * step, so the suite cannot seed its own account.
 *
 *   E2E_ADMIN_EMAIL=... E2E_ADMIN_PASSWORD=... pnpm test:e2e
 */
function required(name: 'E2E_ADMIN_EMAIL' | 'E2E_ADMIN_PASSWORD'): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(
      `${name} is not set. The browser suite signs in as an existing superadmin; ` +
        `export E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD before running it.`,
    );
  }

  return value;
}

export const ADMIN_EMAIL = required('E2E_ADMIN_EMAIL');
export const ADMIN_PASSWORD = required('E2E_ADMIN_PASSWORD');

/** Password given to the mailboxes the suite creates; not a credential of the instance. */
export const MAILBOX_PASSWORD = 'webmail-e2e-42-onyx';
