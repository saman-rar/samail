import type {
  EmailAttachment,
  EmailDetail,
  EmailList,
  Folder,
  MailPushEvent,
  SendEmailRequest,
  SendEmailResponse,
  UpdateEmailRequest,
  UploadBlobResponse,
} from '@samail/contracts';
import { io } from 'socket.io-client';

import { PUBLIC_API_BASE_URL } from './env';

/**
 * Browser-only webmail client.
 *
 * The mail token is minted from mailbox credentials and kept in `sessionStorage`,
 * so nothing in this module may be called from a server component.
 */

export interface MailboxIdentity {
  id: string;
  email: string;
  name: string | null;
}

export interface StoredMailSession {
  token: string;
  mailbox: MailboxIdentity;
}

export const MAIL_SESSION_STORAGE_KEY = 'samail.mail.session';

/** Page size used by the message list; the API caps `limit` at 100. */
export const MAIL_PAGE_SIZE = 25;

export class MailApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'MailApiError';
    this.status = status;
    this.code = code;
  }

  static async fromResponse(response: Response): Promise<MailApiError> {
    try {
      const body = (await response.json()) as { message?: string; code?: string };
      return new MailApiError(
        body.message ?? `Request failed with status ${response.status}`,
        response.status,
        body.code ?? 'INTERNAL_ERROR',
      );
    } catch {
      return new MailApiError(
        `Request failed with status ${response.status}`,
        response.status,
        'INTERNAL_ERROR',
      );
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function toMailboxIdentity(value: unknown): MailboxIdentity | null {
  if (!isRecord(value)) return null;
  const { id, email, name } = value;
  if (typeof id !== 'string' || typeof email !== 'string') return null;
  return { id, email, name: typeof name === 'string' ? name : null };
}

function toStoredSession(value: unknown): StoredMailSession | null {
  if (!isRecord(value)) return null;
  const { token, mailbox } = value;
  const identity = toMailboxIdentity(mailbox);
  if (typeof token !== 'string' || token.length === 0 || !identity) return null;
  return { token, mailbox: identity };
}

let sessionSnapshot: StoredMailSession | null = null;
let sessionSnapshotRaw: string | null | undefined;
const sessionListeners = new Set<() => void>();

function parseSession(raw: string | null): StoredMailSession | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return toStoredSession(parsed);
  } catch {
    return null;
  }
}

/**
 * `useSyncExternalStore` snapshot over `sessionStorage`. The parsed value is
 * cached by raw string so repeated reads are referentially stable.
 */
export function getMailSessionSnapshot(): StoredMailSession | null {
  if (typeof window === 'undefined') return null;

  let raw: string | null = null;
  try {
    raw = window.sessionStorage.getItem(MAIL_SESSION_STORAGE_KEY);
  } catch {
    return null;
  }

  if (raw !== sessionSnapshotRaw) {
    sessionSnapshotRaw = raw;
    sessionSnapshot = parseSession(raw);
  }
  return sessionSnapshot;
}

export function getServerMailSessionSnapshot(): StoredMailSession | null {
  return null;
}

export function subscribeMailSession(listener: () => void): () => void {
  sessionListeners.add(listener);

  const handleStorage = (event: StorageEvent): void => {
    if (event.key === null || event.key === MAIL_SESSION_STORAGE_KEY) listener();
  };
  window.addEventListener('storage', handleStorage);

  return () => {
    sessionListeners.delete(listener);
    window.removeEventListener('storage', handleStorage);
  };
}

function notifySessionChange(): void {
  sessionSnapshotRaw = undefined;
  for (const listener of sessionListeners) listener();
}

export function writeMailSession(session: StoredMailSession): void {
  window.sessionStorage.setItem(MAIL_SESSION_STORAGE_KEY, JSON.stringify(session));
  notifySessionChange();
}

export function clearMailSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(MAIL_SESSION_STORAGE_KEY);
  } catch {
    // Storage can be disabled by the browser; nothing to clean up in that case.
  }
  notifySessionChange();
}

function mailBase(): string {
  return `${PUBLIC_API_BASE_URL.replace(/\/+$/, '')}/api/v1/mail`;
}

export interface MailFetchOptions extends Omit<RequestInit, 'headers'> {
  headers?: Record<string, string>;
}

export async function mailFetch<T>(
  token: string,
  path: string,
  options: MailFetchOptions = {},
): Promise<T> {
  const { headers, ...init } = options;
  const response = await fetch(`${mailBase()}${path}`, {
    ...init,
    headers: {
      accept: 'application/json',
      authorization: `Bearer ${token}`,
      ...headers,
    },
  });

  if (!response.ok) {
    throw await MailApiError.fromResponse(response);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

/** Exchanges mailbox credentials for a mail token. This is the only anonymous call. */
export async function createMailSession(
  email: string,
  password: string,
): Promise<StoredMailSession> {
  const response = await fetch(`${mailBase()}/session`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });

  if (!response.ok) {
    throw await MailApiError.fromResponse(response);
  }

  const payload: unknown = await response.json();
  const session = toStoredSession(payload);
  if (!session) {
    throw new MailApiError(
      'The API returned an unexpected session payload',
      response.status,
      'INVALID_RESPONSE',
    );
  }
  return session;
}

export function fetchFolders(token: string, mailboxId: string): Promise<Folder[]> {
  const params = new URLSearchParams({ mailboxId });
  return mailFetch<Folder[]>(token, `/folders?${params.toString()}`);
}

export interface EmailListParams {
  mailboxId: string;
  folderId?: string;
  text?: string;
  page?: number;
  limit?: number;
  collapseThreads?: boolean;
}

export function fetchEmails(token: string, params: EmailListParams): Promise<EmailList> {
  const search = new URLSearchParams({ mailboxId: params.mailboxId });
  if (params.folderId) search.set('folderId', params.folderId);
  if (params.text) search.set('text', params.text);
  if (params.page) search.set('page', String(params.page));
  if (params.limit) search.set('limit', String(params.limit));
  if (params.collapseThreads !== undefined) {
    search.set('collapseThreads', String(params.collapseThreads));
  }
  return mailFetch<EmailList>(token, `/emails?${search.toString()}`);
}

export function fetchEmail(
  token: string,
  mailboxId: string,
  emailId: string,
): Promise<EmailDetail> {
  const params = new URLSearchParams({ mailboxId });
  return mailFetch<EmailDetail>(
    token,
    `/emails/${encodeURIComponent(emailId)}?${params.toString()}`,
  );
}

export async function updateEmail(
  token: string,
  mailboxId: string,
  emailId: string,
  patch: UpdateEmailRequest,
): Promise<void> {
  const params = new URLSearchParams({ mailboxId });
  await mailFetch<{ ok: true }>(
    token,
    `/emails/${encodeURIComponent(emailId)}?${params.toString()}`,
    {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    },
  );
}

export async function destroyEmail(
  token: string,
  mailboxId: string,
  emailId: string,
): Promise<void> {
  const params = new URLSearchParams({ mailboxId });
  await mailFetch<{ ok: true }>(
    token,
    `/emails/${encodeURIComponent(emailId)}?${params.toString()}`,
    { method: 'DELETE' },
  );
}

export function sendEmail(token: string, payload: SendEmailRequest): Promise<SendEmailResponse> {
  return mailFetch<SendEmailResponse>(token, '/submit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function uploadAttachment(
  token: string,
  mailboxId: string,
  file: File,
): Promise<UploadBlobResponse> {
  const params = new URLSearchParams({
    mailboxId,
    name: file.name,
    type: file.type || 'application/octet-stream',
  });
  return mailFetch<UploadBlobResponse>(token, `/attachments?${params.toString()}`, {
    method: 'POST',
    // The API parses only application/octet-stream as raw bytes; the real MIME
    // type travels in the `type` query parameter and is what Stalwart stores.
    headers: { 'content-type': 'application/octet-stream' },
    body: file,
  });
}

/**
 * Fetches attachment bytes with the bearer token and hands them to the browser's
 * download machinery; the endpoint is not reachable with a plain `<a href>`.
 */
export async function downloadAttachment(
  token: string,
  mailboxId: string,
  attachment: EmailAttachment,
): Promise<void> {
  const params = new URLSearchParams({ mailboxId, type: attachment.type });
  if (attachment.name) params.set('name', attachment.name);

  const response = await fetch(
    `${mailBase()}/blobs/${encodeURIComponent(attachment.blobId)}?${params.toString()}`,
    { headers: { authorization: `Bearer ${token}` } },
  );

  if (!response.ok) {
    throw await MailApiError.fromResponse(response);
  }

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = attachment.name ?? 'attachment';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
}

export interface MailSocketHandlers {
  onMail: (event: MailPushEvent) => void;
  onConnectionChange?: (connected: boolean) => void;
}

/**
 * Subscribes to the `/mail` namespace. Returns a cleanup function that detaches
 * the listeners and closes the connection.
 */
export function connectMailSocket(token: string, handlers: MailSocketHandlers): () => void {
  const socket = io(`${PUBLIC_API_BASE_URL}/mail`, {
    auth: { token },
    reconnection: true,
  });

  const handleMail = (event: MailPushEvent): void => {
    handlers.onMail(event);
  };
  const handleConnect = (): void => {
    handlers.onConnectionChange?.(true);
  };
  const handleDisconnect = (): void => {
    handlers.onConnectionChange?.(false);
  };

  socket.on('mail:push', handleMail);
  socket.on('connect', handleConnect);
  socket.on('disconnect', handleDisconnect);
  socket.on('connect_error', handleDisconnect);

  return () => {
    socket.off('mail:push', handleMail);
    socket.off('connect', handleConnect);
    socket.off('disconnect', handleDisconnect);
    socket.off('connect_error', handleDisconnect);
    socket.disconnect();
  };
}
