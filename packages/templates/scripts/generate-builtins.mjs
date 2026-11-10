/**
 * Generates `src/generated/builtin-templates.ts` from the react-email components.
 *
 * Run after changing the components:
 *   pnpm --filter @mailstack/templates build   # emits dist/
 *   node packages/templates/scripts/generate-builtins.mjs
 *   pnpm --filter @mailstack/templates build   # re-emits dist/ with the generated module
 *
 * The generated file is committed so the API never renders React at request time.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createElement } from 'react';
import { render } from '@react-email/render';

const here = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(here, '..');

const { OtpEmail, NotificationEmail } = await import(
  pathToFileURL(path.join(packageRoot, 'dist/index.js')).href
);

async function renderPair(element) {
  const html = await render(element, { pretty: false });
  const text = await render(element, { plainText: true, pretty: false });
  return { html, text };
}

const otp = await renderPair(
  createElement(OtpEmail, {
    code: '{{code}}',
    expiresInMinutes: '{{expiresInMinutes}}',
    appName: '{{appName}}',
  }),
);

const notification = await renderPair(
  createElement(NotificationEmail, {
    title: '{{title}}',
    message: '{{message}}',
    action: { label: '{{actionLabel}}', url: '{{actionUrl}}' },
    appName: '{{appName}}',
  }),
);

const templates = [
  {
    name: 'otp',
    subject: 'Your verification code: {{code}}',
    html: otp.html,
    text: otp.text,
    variables: ['appName', 'code', 'expiresInMinutes'],
  },
  {
    name: 'notification',
    subject: '{{title}}',
    html: notification.html,
    text: notification.text,
    variables: ['appName', 'title', 'message', 'actionUrl', 'actionLabel'],
  },
];

const outDir = path.join(packageRoot, 'src/generated');
fs.mkdirSync(outDir, { recursive: true });

const body = `/**
 * AUTO-GENERATED — do not edit by hand.
 * Source: packages/templates/src/templates/{otp-email,notification-email}.tsx
 * Regenerate with: node packages/templates/scripts/generate-builtins.mjs
 */
import type { BuiltInTemplate } from '../builtin-types';

export const builtInTemplates: BuiltInTemplate[] = ${JSON.stringify(templates, null, 2)};
`;

fs.writeFileSync(path.join(outDir, 'builtin-templates.ts'), body, 'utf8');
console.log(`wrote ${templates.length} built-in templates to src/generated/builtin-templates.ts`);
