import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { expect, test } from '@playwright/test';

import { ADMIN_EMAIL, ADMIN_PASSWORD } from './support/credentials';

const API = 'http://localhost:4000/api/v1';

/**
 * Phase 5 dashboard coverage: outbound webhook CRUD + signed test delivery,
 * the delivery log, the audit trail, settings and the overview stats.
 *
 * The receiver runs inside this process, so the API's real dispatcher signs and
 * POSTs to it over loopback — nothing is stubbed.
 */
test('webhooks, audit, settings and stats', async ({ page, request }) => {
  const suffix = Date.now().toString(36);
  const projectName = `Phase5 UI ${suffix}`;
  let receiver: Server | undefined;
  const received: string[] = [];

  try {
    receiver = createServer((incoming, response) => {
      const chunks: Buffer[] = [];
      incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
      incoming.on('end', () => {
        received.push(Buffer.concat(chunks).toString('utf8'));
        response.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
      });
    });

    await new Promise<void>((resolve) => receiver!.listen(0, '127.0.0.1', () => resolve()));
    const receiverUrl = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/hook`;

    const login = await request.post(`${API}/auth/login`, {
      data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
    });
    expect(login.ok(), await login.text()).toBeTruthy();
    const { accessToken } = (await login.json()) as { accessToken: string };
    const auth = { authorization: `Bearer ${accessToken}` };

    const projectResponse = await request.post(`${API}/projects`, {
      data: { name: projectName },
      headers: auth,
    });
    expect(projectResponse.ok(), await projectResponse.text()).toBeTruthy();
    const project = (await projectResponse.json()) as { id: string };
    const profileBefore = (await (
      await request.get(`${API}/users/me`, { headers: auth })
    ).json()) as { name: string };

    // --- sign in ------------------------------------------------------------------
    await page.goto('/login');
    await page.getByLabel('Email').fill(ADMIN_EMAIL);
    await page.getByLabel('Password').fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/overview/, { timeout: 30_000 });

    // --- webhooks -----------------------------------------------------------------
    await page.goto(`/webhooks?projectId=${project.id}`);
    await expect(page.getByRole('heading', { name: /webhook/i }).first()).toBeVisible();

    await page.getByLabel('Endpoint URL').fill(receiverUrl);
    await page.getByLabel('All events').check();
    await page.getByRole('button', { name: /add endpoint|create endpoint|register/i }).click();

    await expect(page.getByTestId('webhook-secret')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('webhook-endpoint-row')).toHaveCount(1);

    await page.getByTestId('send-test').first().click();
    await expect(page.getByText(/HTTP 200/)).toBeVisible({ timeout: 20_000 });
    expect(received.some((body) => body.includes('webhook.test'))).toBe(true);

    // The delivery log records the test that was just sent.
    const table = page.getByTestId('deliveries-table');
    await expect(table).toBeVisible({ timeout: 20_000 });
    await expect(table.getByText('webhook.test').first()).toBeVisible();

    // --- audit --------------------------------------------------------------------
    await page.goto('/audit');
    await expect(page.getByTestId('audit-row').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('webhook.create').first()).toBeVisible();

    // --- settings -----------------------------------------------------------------
    await page.goto('/settings');
    try {
      const profile = page.getByTestId('settings-profile');
      await expect(profile).toBeVisible();
      await profile.getByLabel('Name').fill(`Saman ${suffix}`);
      await profile.getByRole('button', { name: /save|update/i }).click();
      await expect(page.getByText(/saved|updated/i).first()).toBeVisible({ timeout: 20_000 });

      const passwordCard = page.getByTestId('settings-password');
      await expect(passwordCard).toBeVisible();
      // Too-short input keeps submit disabled; the real password is never changed
      // here, so the suite stays idempotent.
      await passwordCard.getByLabel(/new password/i).fill('short');
      await expect(
        passwordCard.getByRole('button', { name: /change password|update password/i }),
      ).toBeDisabled();
    } finally {
      // Restore the display name even if an assertion above failed, so repeated
      // runs do not accumulate suffixes on the real account.
      await request.patch(`${API}/users/me`, {
        data: { name: profileBefore.name },
        headers: auth,
      });
    }

    // --- overview stats ------------------------------------------------------------
    await page.goto(`/overview?projectId=${project.id}`);
    await expect(page.getByTestId('stats-bars')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('stats-total-sent')).toBeVisible();
  } finally {
    await new Promise<void>((resolve) => (receiver ? receiver.close(() => resolve()) : resolve()));
  }
});
