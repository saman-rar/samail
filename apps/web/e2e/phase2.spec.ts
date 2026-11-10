import { expect, test } from '@playwright/test';

const ADMIN_EMAIL = 'e2e-admin@mailstack.test';
const ADMIN_PASSWORD = 'correct-horse-battery-staple-42';
const MAILBOX_PASSWORD = 'cobalt-tangerine-42-quartz';

/**
 * Phase 2 acceptance flow: first-run setup (or login on a provisioned instance),
 * create a project, register a domain and create a mailbox.
 */
test('setup → project → domain → mailbox', async ({ page }) => {
  const suffix = Date.now().toString(36);
  const projectName = `E2E ${suffix}`;
  const domainName = `e2e${suffix}.localtest.me`;

  // The sidebar and the project cards both link to these pages; scope to the sidebar.
  const sidebarLink = (name: string) =>
    page.getByRole('complementary').getByRole('link', { name, exact: true });

  await page.goto('/');
  await page.waitForURL(/\/(setup|login|overview)/, { timeout: 40_000 });

  // First run lands on /setup; an already-provisioned instance on /login.
  const pathname = new URL(page.url()).pathname;
  if (pathname === '/setup') {
    // The submit button is disabled until the session probe settles; waiting for
    // it also guarantees React has hydrated before we fill controlled inputs.
    await expect(page.getByRole('button', { name: 'Create account' })).toBeEnabled();
    await page.getByLabel('Your name').fill('E2E Admin');
    await page.getByLabel('Email').fill(ADMIN_EMAIL);
    await page.getByLabel('Password', { exact: true }).fill(ADMIN_PASSWORD);
    await page.getByLabel('Confirm password').fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
  } else {
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    await page.getByLabel('Email').fill(ADMIN_EMAIL);
    await page.getByLabel('Password').fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
  }

  await expect(page).toHaveURL(/\/overview/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await expect(page.getByText('API: ok', { exact: true })).toBeVisible();

  // --- project -----------------------------------------------------------------
  await sidebarLink('Projects').click();
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();

  await page.getByLabel('Name').fill(projectName);
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByText(projectName).first()).toBeVisible();

  // --- domain ------------------------------------------------------------------
  await sidebarLink('Domains').click();
  await expect(page.getByRole('heading', { name: 'Domains' })).toBeVisible();

  await page.getByLabel('Domain name').fill(domainName);
  await page.getByRole('button', { name: 'Add domain' }).click();

  await expect(page.getByText(domainName).first()).toBeVisible({ timeout: 40_000 });
  // Stalwart generated the DNS records we must publish.
  await expect(page.getByText('DKIM', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('DMARC', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('SPF', { exact: true }).first()).toBeVisible();

  // --- mailbox -----------------------------------------------------------------
  await sidebarLink('Mailboxes').click();
  await expect(page.getByRole('heading', { name: 'Mailboxes' })).toBeVisible();

  await page.getByLabel('Address').fill('alice');
  await page.getByLabel('Password').fill(MAILBOX_PASSWORD);
  await page.getByRole('button', { name: 'Create mailbox' }).click();

  await expect(page.getByText(`alice@${domainName}`)).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText('Active').first()).toBeVisible();
});
