import { expect, test } from '@playwright/test';
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';

import { ADMIN_EMAIL, ADMIN_PASSWORD, MAILBOX_PASSWORD } from './support/credentials';

const API = 'http://localhost:4000/api/v1';

interface Created {
  id: string;
  email: string;
}

/**
 * Phase 4 end-to-end: two real mailboxes, a real SMTP hop, a real IMAP check.
 *
 * user2 → SMTP → user1's INBOX, which must appear in the open webmail tab
 * *without a reload* (that is the push assertion), then user1 replies in the UI
 * and the reply must be readable in user2's INBOX over IMAP.
 */
test('webmail: push delivery, reply, and IMAP verification', async ({ page, request }) => {
  const suffix = Date.now().toString(36);
  const domainName = `wm${suffix}.localtest.me`;
  const subject = `Push check ${suffix}`;
  const replyBody = `Reply body ${suffix}`;

  // --- fixture: project, domain, two mailboxes ----------------------------------
  const login = await request.post(`${API}/auth/login`, {
    data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  expect(login.ok(), await login.text()).toBeTruthy();
  const { accessToken } = (await login.json()) as { accessToken: string };
  const auth = { authorization: `Bearer ${accessToken}` };

  const projectResponse = await request.post(`${API}/projects`, {
    data: { name: `Webmail ${suffix}` },
    headers: auth,
  });
  expect(projectResponse.ok(), await projectResponse.text()).toBeTruthy();
  const project = (await projectResponse.json()) as { id: string };

  const domainResponse = await request.post(`${API}/domains`, {
    data: { projectId: project.id, name: domainName },
    headers: auth,
  });
  expect(domainResponse.ok(), await domainResponse.text()).toBeTruthy();
  const domain = (await domainResponse.json()) as { id: string };

  const mailbox = async (localPart: string): Promise<Created> => {
    const response = await request.post(`${API}/mailboxes`, {
      data: {
        projectId: project.id,
        domainId: domain.id,
        localPart,
        password: MAILBOX_PASSWORD,
      },
      headers: auth,
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()) as Created;
  };

  const user1 = await mailbox('alice');
  const user2 = await mailbox('bob');

  // --- user1 signs in to webmail ------------------------------------------------

  await page.goto('/mail/login');
  await page.getByLabel('Mailbox email').fill(user1.email);
  await page.getByLabel('Password').fill(MAILBOX_PASSWORD);
  await page.getByRole('button', { name: 'Open mailbox' }).click();

  await expect(page).toHaveURL(/\/mail$/, { timeout: 30_000 });
  await expect(page.getByTestId('message-list')).toBeVisible();

  // Count document loads after sign-in: the incoming message must show up
  // without one, otherwise this is polling-driven reloading, not push.
  let loads = 0;
  page.on('load', () => {
    loads += 1;
  });

  // --- user2 sends over SMTP ----------------------------------------------------
  const transport = nodemailer.createTransport({
    host: '127.0.0.1',
    port: 587,
    secure: false,
    requireTLS: true,
    auth: { user: user2.email, pass: MAILBOX_PASSWORD },
    tls: { rejectUnauthorized: false },
    connectionTimeout: 20_000,
  });

  try {
    const info = await transport.sendMail({
      from: user2.email,
      to: user1.email,
      subject,
      text: 'Hello from user2 over SMTP',
      html: '<p>Hello from user2 over <strong>SMTP</strong></p>',
    });
    expect(info.accepted.length).toBeGreaterThan(0);
  } finally {
    transport.close();
  }

  // --- the message appears through push, without a reload -----------------------
  const row = page.getByTestId('message-row').filter({ hasText: subject });
  await expect(row).toBeVisible({ timeout: 45_000 });
  expect(loads).toBe(0);

  // --- open it and reply --------------------------------------------------------
  await row.click();
  const reading = page.getByTestId('reading-pane');
  await expect(reading).toContainText(subject);
  // The HTML body lives in a sandboxed iframe, so it is asserted through a
  // frame locator rather than as text of the page.
  await expect(reading.frameLocator('iframe').locator('body')).toContainText(
    'Hello from user2 over SMTP',
  );

  await page.keyboard.press('r');
  const compose = page.getByTestId('compose');
  await expect(compose).toBeVisible();
  await expect(compose.locator('input[name="to"]')).toHaveValue(user2.email);

  await compose.locator('textarea[name="body"], [contenteditable="true"]').first().fill(replyBody);
  await compose.getByRole('button', { name: 'Send' }).click();
  await expect(compose).toBeHidden({ timeout: 30_000 });

  // --- the reply reaches user2's INBOX over IMAP --------------------------------
  const imap = new ImapFlow({
    host: '127.0.0.1',
    port: 993,
    secure: true,
    auth: { user: user2.email, pass: MAILBOX_PASSWORD },
    tls: { rejectUnauthorized: false },
    logger: false,
  });

  await imap.connect();
  try {
    await imap.mailboxOpen('INBOX');
    const deadline = Date.now() + 60_000;
    let found = false;

    while (Date.now() < deadline && !found) {
      for await (const message of imap.fetch({ seen: false }, { source: true, envelope: true })) {
        const source = message.source?.toString('utf8') ?? '';
        if (source.includes(`Subject: Re: ${subject}`) || source.includes(replyBody)) {
          found = true;
          break;
        }
      }
      if (!found) await new Promise((resolve) => setTimeout(resolve, 2_000));
    }

    expect(found, 'the reply never arrived in user2 INBOX over IMAP').toBe(true);
  } finally {
    await imap.logout().catch(() => undefined);
  }

  // --- cleanup ------------------------------------------------------------------
  await request.delete(`${API}/mailboxes/${user2.id}`, { headers: auth });
  await request.delete(`${API}/mailboxes/${user1.id}`, { headers: auth });
  await request.delete(`${API}/domains/${domain.id}`, { headers: auth });
  await request.delete(`${API}/projects/${project.id}`, { headers: auth });
});
