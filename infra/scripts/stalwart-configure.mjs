/**
 * Idempotently ensures the Stalwart objects samail depends on:
 *
 *   1. the 587 submission listener (STARTTLS),
 *   2. the delivery WebHook pointing at our API, subscribed to every event the
 *      message status machine consumes.
 *
 * Stalwart v1.1.0 loads listeners and WebHooks at startup, so the container is
 * restarted — but only when something actually changed.
 *
 * Usage:
 *   node infra/scripts/stalwart-configure.mjs
 *   node infra/scripts/stalwart-configure.mjs --check   # exit 1 if changes are needed
 *
 * Environment (falls back to the repo-root .env):
 *   STALWART_BASE_URL, STALWART_ADMIN_USER, STALWART_ADMIN_PASSWORD,
 *   STALWART_WEBHOOK_SECRET, STALWART_WEBHOOK_URL, STALWART_CONTAINER,
 *   STALWART_LISTENER_PORT
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');

const LISTENER_NAME = 'submission';
const WEBHOOK_EVENTS = [
  'queue.authenticated-message-queued',
  'delivery.delivered',
  'delivery.failed',
  'delivery.dsn-temp-fail',
  'delivery.dsn-perm-fail',
  'delivery.rcpt-to-rejected',
  'delivery.message-rejected',
];

function loadDotEnv() {
  for (const candidate of [path.join(repoRoot, '.env'), path.join(repoRoot, 'infra/.env')]) {
    if (!fs.existsSync(candidate)) continue;
    for (const line of fs.readFileSync(candidate, 'utf8').split(/\r?\n/)) {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (!match) continue;
      const [, key, rawValue] = match;
      if (process.env[key] !== undefined) continue;
      process.env[key] = rawValue.replace(/^"|"$/g, '');
    }
  }
}

loadDotEnv();

const config = {
  baseUrl: (process.env.STALWART_BASE_URL ?? 'http://localhost:8080').replace(/\/+$/, ''),
  adminUser: process.env.STALWART_ADMIN_USER ?? 'admin',
  adminPassword: process.env.STALWART_ADMIN_PASSWORD ?? '',
  webhookSecret: process.env.STALWART_WEBHOOK_SECRET ?? '',
  webhookUrl:
    process.env.STALWART_WEBHOOK_URL ?? 'http://host.docker.internal:4000/api/v1/webhooks/stalwart',
  container: process.env.STALWART_CONTAINER ?? 'samail-stalwart-1',
  listenerPort: Number(process.env.STALWART_LISTENER_PORT ?? '587'),
  checkOnly: process.argv.includes('--check'),
  // Used from inside the compose network, where the Docker CLI is unavailable:
  // the host-side installer restarts Stalwart instead.
  noRestart: process.argv.includes('--no-restart'),
};

const authorization = `Basic ${Buffer.from(`${config.adminUser}:${config.adminPassword}`).toString('base64')}`;

async function jmap(methodCalls) {
  const response = await fetch(`${config.baseUrl}/jmap/`, {
    method: 'POST',
    headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify({
      using: ['urn:ietf:params:jmap:core', 'urn:stalwart:jmap'],
      methodCalls,
    }),
  });

  if (!response.ok) {
    throw new Error(
      `JMAP request failed with HTTP ${response.status}${
        response.status === 401 ? ' (check STALWART_ADMIN_USER/PASSWORD)' : ''
      }`,
    );
  }

  return (await response.json()).methodResponses ?? [];
}

function equalsBind(a, b) {
  return JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});
}

async function ensureListener() {
  const [response] = await jmap([['x:NetworkListener/get', { ids: null }, '0']]);
  const listeners = response?.[1]?.list ?? [];
  const existing = listeners.find((listener) => listener.name === LISTENER_NAME);
  const bind = { [`[::]:${config.listenerPort}`]: true };

  if (
    existing &&
    existing.protocol === 'smtp' &&
    existing.useTls === true &&
    existing.implicitTls === false &&
    equalsBind(existing.bind, bind)
  ) {
    return { changed: false, action: 'unchanged', id: existing.id };
  }

  if (existing) {
    const [result] = await jmap([
      [
        'x:NetworkListener/set',
        {
          update: {
            [existing.id]: { bind, protocol: 'smtp', useTls: true, implicitTls: false },
          },
        },
        '1',
      ],
    ]);
    assertNoFailure(result, 'NetworkListener update');
    return { changed: true, action: 'updated', id: existing.id };
  }

  const [result] = await jmap([
    [
      'x:NetworkListener/set',
      {
        create: {
          new: {
            name: LISTENER_NAME,
            protocol: 'smtp',
            bind,
            useTls: true,
            implicitTls: false,
            socketBacklog: 1024,
            socketNoDelay: true,
            socketReuseAddress: true,
            socketReusePort: true,
            tlsTimeout: 60_000,
            tlsIgnoreClientOrder: true,
          },
        },
      },
      '1',
    ],
  ]);
  assertNoFailure(result, 'NetworkListener create');
  return { changed: true, action: 'created', id: result?.[1]?.created?.new?.id };
}

async function ensureWebhook() {
  const [response] = await jmap([['x:WebHook/get', { ids: null }, '0']]);
  const hooks = response?.[1]?.list ?? [];
  const existing = hooks[0];
  const events = Object.fromEntries(WEBHOOK_EVENTS.map((event) => [event, true]));

  const desired = {
    url: config.webhookUrl,
    enable: true,
    events,
    eventsPolicy: 'include',
    level: 'info',
    httpHeaders: { 'x-webhook-secret': config.webhookSecret },
    throttle: 1000,
    timeout: 30000,
    lossy: false,
  };

  if (
    existing &&
    existing.url === desired.url &&
    existing.enable === true &&
    existing.eventsPolicy === 'include' &&
    Object.keys(existing.events ?? {})
      .sort()
      .join(',') === [...WEBHOOK_EVENTS].sort().join(',') &&
    (existing.httpHeaders ?? {})['x-webhook-secret'] === config.webhookSecret
  ) {
    return { changed: false, action: 'unchanged', id: existing.id };
  }

  if (existing) {
    const [result] = await jmap([['x:WebHook/set', { update: { [existing.id]: desired } }, '1']]);
    assertNoFailure(result, 'WebHook update');
    return { changed: true, action: 'updated', id: existing.id };
  }

  const [result] = await jmap([['x:WebHook/set', { create: { new: desired } }, '1']]);
  assertNoFailure(result, 'WebHook create');
  return { changed: true, action: 'created', id: result?.[1]?.created?.new?.id };
}

function assertNoFailure(result, label) {
  const failure =
    result?.[1]?.notCreated ?? result?.[1]?.notUpdated ?? result?.[1]?.notDestroyed ?? null;
  if (failure) {
    throw new Error(`${label} failed: ${JSON.stringify(failure)}`);
  }
}

async function waitForReady(timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await fetch(`${config.baseUrl}/healthz/ready`).catch(() => null);
    if (response?.ok) return;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error('Stalwart did not become ready after the restart');
}

async function main() {
  if (!config.adminPassword) throw new Error('STALWART_ADMIN_PASSWORD is not set');
  if (!config.webhookSecret) throw new Error('STALWART_WEBHOOK_SECRET is not set');

  const listener = await ensureListener();
  const webhook = await ensureWebhook();
  const changed = listener.changed || webhook.changed;
  const shouldRestart = changed && !config.checkOnly && !config.noRestart;

  if (shouldRestart) {
    execFileSync('docker', ['restart', config.container], { stdio: 'ignore' });
    await waitForReady();
  }

  const summary = {
    changed,
    listener,
    webhook,
    restarted: shouldRestart,
    restartDeferred: changed && config.noRestart,
    checkOnly: config.checkOnly,
  };
  console.log(JSON.stringify(summary, null, 2));

  if (config.checkOnly && changed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`stalwart-configure failed: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
