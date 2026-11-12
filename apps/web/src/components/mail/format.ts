import type { EmailAddress, EmailDetail, EmailSummary } from '@samail/contracts';

const TIME_FORMAT = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const MONTH_DAY_FORMAT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const FULL_DATE_FORMAT = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});
const SHORT_DATE_FORMAT = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
});

export type ComposeKind = 'new' | 'reply' | 'replyAll' | 'forward';

export interface ComposeInit {
  kind: ComposeKind;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
  inReplyTo?: string;
  references?: string[];
}

export const EMPTY_COMPOSE: ComposeInit = {
  kind: 'new',
  to: '',
  cc: '',
  bcc: '',
  subject: '',
  body: '',
};

export function formatAddress(address: EmailAddress | undefined): string {
  if (!address) return '(unknown sender)';
  const name = address.name?.trim();
  return name && name.length > 0 ? `${name} <${address.email}>` : address.email;
}

export function addressLabel(address: EmailAddress | undefined): string {
  if (!address) return '(unknown sender)';
  const name = address.name?.trim();
  return name && name.length > 0 ? name : address.email;
}

export function addressListLabel(addresses: EmailAddress[]): string {
  if (addresses.length === 0) return '(none)';
  return addresses.map((address) => formatAddress(address)).join(', ');
}

export function isUnread(email: EmailSummary): boolean {
  return !email.keywords.includes('$seen');
}

export function isFlagged(email: EmailSummary): boolean {
  return email.keywords.includes('$flagged');
}

export function formatRelativeDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';

  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);

  if (date.toDateString() === now.toDateString()) return TIME_FORMAT.format(date);
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  if (date.getFullYear() === now.getFullYear()) return MONTH_DAY_FORMAT.format(date);
  return SHORT_DATE_FORMAT.format(date);
}

export function formatFullDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'an unknown date';
  return FULL_DATE_FORMAT.format(date);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;

  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }

  const unit = units[index] ?? 'GB';
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${unit}`;
}

export function splitAddresses(value: string): string[] {
  return value
    .split(/[,;]+/)
    .map((address) => address.trim())
    .filter((address) => address.length > 0);
}

export function replySubject(subject: string, prefix: 'Re' | 'Fwd'): string {
  const clean = subject.trim();
  if (clean.length === 0) return `${prefix}:`;
  const pattern = new RegExp(`^${prefix}\\s*:`, 'i');
  return pattern.test(clean) ? clean : `${prefix}: ${clean}`;
}

export function describeError(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return fallback;
}

function joinEmails(addresses: EmailAddress[]): string {
  return addresses.map((address) => address.email).join(', ');
}

function uniqueAddresses(candidates: EmailAddress[], already: EmailAddress[]): EmailAddress[] {
  const seen = new Set(already.map((address) => address.email.trim().toLowerCase()));
  const result: EmailAddress[] = [];
  for (const candidate of candidates) {
    const key = candidate.email.trim().toLowerCase();
    if (key.length === 0 || seen.has(key)) continue;
    seen.add(key);
    result.push(candidate);
  }
  return result;
}

function plainBody(email: EmailDetail): string {
  if (email.textBody && email.textBody.trim().length > 0) return email.textBody;
  if (email.htmlBody) {
    return email.htmlBody
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return email.preview;
}

function firstMessageId(email: EmailDetail): string | undefined {
  const raw = email.messageId[0];
  if (!raw) return undefined;
  const normalized = raw.trim().replace(/^<+/, '').replace(/>+$/, '').trim();
  return normalized.length > 0 ? normalized : undefined;
}

function quoteOriginal(email: EmailDetail): string {
  const quoted = plainBody(email)
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join('\n');
  const header = `On ${formatFullDate(email.receivedAt)}, ${addressListLabel(email.from)} wrote:`;
  return `\n\n${header}\n${quoted}`;
}

function forwardOriginal(email: EmailDetail): string {
  const header = [
    '---------- Forwarded message ----------',
    `From: ${addressListLabel(email.from)}`,
    `Date: ${formatFullDate(email.receivedAt)}`,
    `Subject: ${email.subject.trim().length > 0 ? email.subject : '(no subject)'}`,
    `To: ${addressListLabel(email.to)}`,
    '',
  ].join('\n');
  return `\n\n${header}${plainBody(email)}`;
}

/**
 * Builds the prefilled compose state for a reply, reply-all or forward. Replies
 * thread through `inReplyTo`/`references`; forwards deliberately do not, so they
 * are not attached to the original conversation on the receiving side.
 */
export function buildComposeInit(
  kind: ComposeKind,
  email: EmailDetail | null,
  selfEmail: string,
): ComposeInit {
  if (kind === 'new' || !email) return { ...EMPTY_COMPOSE, kind };

  if (kind === 'forward') {
    return {
      kind,
      to: '',
      cc: '',
      bcc: '',
      subject: replySubject(email.subject, 'Fwd'),
      body: forwardOriginal(email),
    };
  }

  const own = selfEmail.trim().toLowerCase();
  const withoutSelf = (addresses: EmailAddress[]): EmailAddress[] =>
    addresses.filter((address) => address.email.trim().toLowerCase() !== own);

  const from = withoutSelf(email.from);
  const to = from.length > 0 ? from : withoutSelf(email.to);
  const cc =
    kind === 'replyAll'
      ? uniqueAddresses([...withoutSelf(email.to), ...withoutSelf(email.cc)], to)
      : [];
  const inReplyTo = firstMessageId(email);

  return {
    kind,
    to: joinEmails(to),
    cc: joinEmails(cc),
    bcc: '',
    subject: replySubject(email.subject, 'Re'),
    body: quoteOriginal(email),
    ...(inReplyTo ? { inReplyTo, references: [inReplyTo] } : {}),
  };
}
