import { expect, test } from '@playwright/test';

const ADMIN_EMAIL = 'e2e-admin@mailstack.test';
const ADMIN_PASSWORD = 'correct-horse-battery-staple-42';
const MAILBOX_PASSWORD = 'cobalt-tangerine-42-quartz';

/**
 * Phase-3 dashboard coverage: API key creation, a real send through the pipeline,
 * the log view with its date filter, and template preview.
 */
test('api keys, logs with date filter, templates', async ({ page, request }) => {
  const suffix = Date.now().toString(36);
  const projectName = `Phase3 UI ${suffix}`;
  const domainName = `logs${suffix}.localtest.me`;
  const subject = `Logs filter ${suffix}`;

  const sidebarLink = (name: string) =>
    page.getByRole('complementary').getByRole('link', { name, exact: true });

  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  await page.getByLabel('Email').fill(ADMIN_EMAIL);
  await page.getByLabel('Password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/overview/, { timeout: 30_000 });

  // --- project ------------------------------------------------------------------
  await sidebarLink('Projects').click();
  await page.getByLabel('Name').fill(projectName);
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByText(projectName).first()).toBeVisible();

  // --- domain + mailbox (needed to send) ----------------------------------------
  await sidebarLink('Domains').click();
  await page.getByLabel('Domain name').fill(domainName);
  await page.getByRole('button', { name: 'Add domain' }).click();
  await expect(page.getByText(domainName).first()).toBeVisible({ timeout: 40_000 });

  await sidebarLink('Mailboxes').click();
  await page.getByLabel('Address').fill('bob');
  await page.getByLabel('Password').fill(MAILBOX_PASSWORD);
  await page.getByRole('button', { name: 'Create mailbox' }).click();
  await expect(page.getByText(`bob@${domainName}`)).toBeVisible({ timeout: 40_000 });

  // --- API key -------------------------------------------------------------------
  await sidebarLink('API keys').click();
  await expect(page.getByRole('heading', { name: 'API keys' })).toBeVisible();

  await page.getByLabel('Name').fill(`e2e-key-${suffix}`);
  await page.getByRole('button', { name: 'Create key' }).click();

  await expect(page.getByText('Copy this key now')).toBeVisible();
  const secret = await page.locator('code').filter({ hasText: /^msk_/ }).first().innerText();
  expect(secret).toMatch(/^msk_[A-Za-z0-9_-]{20,}$/);

  // --- send a real message through the pipeline ---------------------------------
  const sent = await request.post('http://127.0.0.1:4000/api/v1/mail/send', {
    headers: { 'x-api-key': secret, 'content-type': 'application/json' },
    data: { to: `bob@${domainName}`, subject, text: 'hello from the logs e2e' },
  });
  expect(sent.status()).toBe(201);

  // --- logs: the message appears, and its timeline is readable -------------------
  await sidebarLink('Logs').click();
  await expect(page.getByRole('heading', { name: 'Logs' })).toBeVisible();
  await expect(page.getByText(subject)).toBeVisible({ timeout: 30_000 });

  await page.getByRole('button', { name: 'Expand message' }).first().click();
  await expect(page.getByText('queued', { exact: true })).toBeVisible();

  // --- date filter: a future "from" excludes today's message --------------------
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  await page.getByLabel('From date').fill(tomorrow);
  await expect(page.getByText('No messages match these filters yet.')).toBeVisible({
    timeout: 20_000,
  });

  await page.getByLabel('From date').fill('');
  await expect(page.getByText(subject)).toBeVisible({ timeout: 20_000 });

  // Also exercise the upper bound: a "to" before the message hides it again.
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  await page.getByLabel('To date').fill(yesterday);
  await expect(page.getByText('No messages match these filters yet.')).toBeVisible({
    timeout: 20_000,
  });
  await page.getByLabel('To date').fill('');
  await expect(page.getByText(subject)).toBeVisible({ timeout: 20_000 });

  // --- templates preview ---------------------------------------------------------
  await sidebarLink('Templates').click();
  await expect(page.getByRole('heading', { name: 'Templates' })).toBeVisible();

  await page.getByRole('button', { name: /otp/ }).click();
  await page.getByRole('button', { name: 'Preview' }).click();

  const previewFrame = page.locator('iframe[title="Template preview"]');
  await expect(previewFrame).toBeVisible({ timeout: 20_000 });
  await expect(page.frameLocator('iframe[title="Template preview"]').locator('body')).toContainText(
    'Your verification code',
    { timeout: 20_000 },
  );

  // --- revoke the key ------------------------------------------------------------
  await sidebarLink('API keys').click();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: `Revoke e2e-key-${suffix}` }).click();
  await expect(page.getByText('Revoked').first()).toBeVisible();
});
