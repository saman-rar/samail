'use client';

import type * as React from 'react';
import { useMemo, useState } from 'react';
import type { EmailAttachment, EmailDetail, Folder } from '@samail/contracts';
import {
  Download,
  Forward,
  Loader2,
  Mail,
  MailOpen,
  Paperclip,
  RefreshCw,
  Reply,
  ReplyAll,
  Star,
  Trash2,
} from 'lucide-react';

import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

import {
  addressLabel,
  addressListLabel,
  formatBytes,
  formatFullDate,
  isFlagged,
  isUnread,
} from './format';

const DOCUMENT_STYLES = [
  'html,body{margin:0;padding:0}',
  'body{font:14px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:#18181b;background:#fff;padding:16px;word-break:break-word}',
  'a{color:#2563eb}',
  'img{max-width:100%;height:auto}',
  'table{max-width:100%;border-collapse:collapse}',
  'blockquote{margin:0 0 0 .75rem;padding-left:.75rem;border-left:2px solid #e4e4e7;color:#52525b}',
  'pre{white-space:pre-wrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}',
].join('');

/** Adds `target="_blank"` to every link so nothing navigates inside the frame. */
function forceBlankTargets(html: string): string {
  return html.replace(/<a\b([^>]*)>/gi, (match, attributes: string) =>
    /\btarget\s*=/i.test(attributes)
      ? match
      : `<a${attributes} target="_blank" rel="noopener noreferrer">`,
  );
}

function buildDocument(html: string, showRemoteImages: boolean): string {
  // Gate C: a sandboxed iframe stops scripts, but an <img src="https://tracker">
  // still leaks a read receipt. Remote resources stay blocked unless the user
  // explicitly asks for them; inline/data/cid images are always allowed.
  const imageSources = showRemoteImages ? 'data: blob: cid: https: http:' : 'data: blob: cid:';
  const policy = `default-src 'none'; img-src ${imageSources}; style-src 'unsafe-inline'; font-src data:`;
  const head = `<base target="_blank"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${policy}"><style>${DOCUMENT_STYLES}</style>`;
  const linked = forceBlankTargets(html);

  if (/<head[^>]*>/i.test(linked)) {
    return linked.replace(/<head([^>]*)>/i, `<head$1>${head}`);
  }
  if (/<html[^>]*>/i.test(linked)) {
    return linked.replace(/<html([^>]*)>/i, `<html$1><head>${head}</head>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8">${head}</head><body>${linked}</body></html>`;
}

function MailHtmlBody({ html }: { html: string }): React.JSX.Element {
  const [showRemoteImages, setShowRemoteImages] = useState(false);
  const documentSource = useMemo(
    () => buildDocument(html, showRemoteImages),
    [html, showRemoteImages],
  );

  return (
    <div className="space-y-2">
      {!showRemoteImages ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-2.5 py-1.5 text-[11px] text-muted-foreground">
          <span>Remote images are blocked to prevent tracking pixels.</span>
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto p-0 text-[11px]"
            onClick={() => setShowRemoteImages(true)}
          >
            Show images
          </Button>
        </div>
      ) : null}
      <iframe
        title="Message body"
        sandbox=""
        referrerPolicy="no-referrer"
        srcDoc={documentSource}
        className="h-[60vh] min-h-[320px] w-full border-0 bg-transparent"
      />
    </div>
  );
}

export interface ReadingPaneProps {
  email: EmailDetail | null;
  folders: Folder[];
  isLoading: boolean;
  error: string | null;
  actionError: string | null;
  isMutating: boolean;
  inTrash: boolean;
  onReply: () => void;
  onReplyAll: () => void;
  onForward: () => void;
  onToggleSeen: () => void;
  onToggleFlag: () => void;
  onMove: (folderId: string) => void;
  onDelete: () => void;
  onRefresh: () => void;
  onDownload: (attachment: EmailAttachment) => void;
}

export function ReadingPane({
  email,
  folders,
  isLoading,
  error,
  actionError,
  isMutating,
  inTrash,
  onReply,
  onReplyAll,
  onForward,
  onToggleSeen,
  onToggleFlag,
  onMove,
  onDelete,
  onRefresh,
  onDownload,
}: ReadingPaneProps): React.JSX.Element {
  const unread = email ? isUnread(email) : false;
  const flagged = email ? isFlagged(email) : false;
  const disabled = !email || isMutating;

  return (
    <section
      data-testid="reading-pane"
      className="flex h-full min-w-0 flex-1 flex-col bg-background"
    >
      <div className="flex h-11 shrink-0 items-center gap-0.5 border-b px-2">
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label="Reply"
          title="Reply (r)"
          disabled={disabled}
          onClick={onReply}
        >
          <Reply className="size-4" aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label="Reply all"
          title="Reply all"
          disabled={disabled}
          onClick={onReplyAll}
        >
          <ReplyAll className="size-4" aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label="Forward"
          title="Forward"
          disabled={disabled}
          onClick={onForward}
        >
          <Forward className="size-4" aria-hidden />
        </Button>

        <Separator orientation="vertical" className="mx-1 h-5" />

        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label={unread ? 'Mark as read' : 'Mark as unread'}
          title={unread ? 'Mark as read' : 'Mark as unread'}
          disabled={disabled}
          onClick={onToggleSeen}
        >
          {unread ? (
            <MailOpen className="size-4" aria-hidden />
          ) : (
            <Mail className="size-4" aria-hidden />
          )}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label={flagged ? 'Unflag' : 'Flag'}
          title={flagged ? 'Unflag' : 'Flag'}
          disabled={disabled}
          onClick={onToggleFlag}
        >
          <Star
            className={cn('size-4', flagged ? 'fill-warning text-warning' : undefined)}
            aria-hidden
          />
        </Button>

        <Select
          aria-label="Move to folder"
          className="mx-1 h-8 w-36 text-xs"
          value=""
          disabled={disabled || folders.length === 0}
          onChange={(event) => {
            if (event.target.value) onMove(event.target.value);
          }}
        >
          <option value="">Move to…</option>
          {folders.map((folder) => (
            <option key={folder.id} value={folder.id}>
              {folder.name}
            </option>
          ))}
        </Select>

        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label="Delete"
          title={inTrash ? 'Delete permanently' : 'Move to Trash'}
          disabled={disabled}
          onClick={onDelete}
        >
          {isMutating ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Trash2 className="size-4" aria-hidden />
          )}
        </Button>

        <Button
          variant="ghost"
          size="icon"
          className="ml-auto size-8"
          aria-label="Refresh message"
          title="Refresh"
          onClick={onRefresh}
        >
          <RefreshCw className="size-3.5" aria-hidden />
        </Button>
      </div>

      {actionError ? (
        <div className="border-b p-3">
          <Alert>{actionError}</Alert>
        </div>
      ) : null}

      {error ? (
        <div className="p-3">
          <Alert>{error}</Alert>
        </div>
      ) : null}

      {isLoading ? (
        <div className="space-y-3 p-5">
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : null}

      {!isLoading && !email && !error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <MailOpen className="size-8 text-muted-foreground/50" aria-hidden />
          <p className="text-sm font-medium">No message selected</p>
          <p className="max-w-xs text-xs text-muted-foreground">
            Pick a message from the list, or press Enter on the highlighted row.
          </p>
        </div>
      ) : null}

      {email && !isLoading ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <header className="border-b px-5 py-4">
            <h2 className="text-lg font-semibold leading-snug tracking-tight">
              {email.subject.trim().length > 0 ? email.subject : '(no subject)'}
            </h2>

            <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span className="text-sm font-medium text-foreground">
                {addressLabel(email.from[0])}
              </span>
              <span aria-hidden>·</span>
              <time dateTime={email.receivedAt}>{formatFullDate(email.receivedAt)}</time>
              {email.hasAttachment ? (
                <span className="inline-flex items-center gap-1">
                  <Paperclip className="size-3" aria-hidden />
                  Attachment
                </span>
              ) : null}
              {flagged ? (
                <span className="inline-flex items-center gap-1 text-warning">
                  <Star className="size-3 fill-warning" aria-hidden />
                  Flagged
                </span>
              ) : null}
            </div>

            <dl className="mt-3 space-y-0.5 text-xs text-muted-foreground">
              <div className="flex gap-1.5">
                <dt className="shrink-0 font-medium text-foreground/80">From</dt>
                <dd className="min-w-0 truncate">{addressListLabel(email.from)}</dd>
              </div>
              <div className="flex gap-1.5">
                <dt className="shrink-0 font-medium text-foreground/80">To</dt>
                <dd className="min-w-0 truncate">{addressListLabel(email.to)}</dd>
              </div>
              {email.cc.length > 0 ? (
                <div className="flex gap-1.5">
                  <dt className="shrink-0 font-medium text-foreground/80">Cc</dt>
                  <dd className="min-w-0 truncate">{addressListLabel(email.cc)}</dd>
                </div>
              ) : null}
              {email.bcc.length > 0 ? (
                <div className="flex gap-1.5">
                  <dt className="shrink-0 font-medium text-foreground/80">Bcc</dt>
                  <dd className="min-w-0 truncate">{addressListLabel(email.bcc)}</dd>
                </div>
              ) : null}
            </dl>
          </header>

          <div className="p-5">
            {email.htmlBody ? (
              <MailHtmlBody html={email.htmlBody} />
            ) : email.textBody ? (
              <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">
                {email.textBody}
              </pre>
            ) : (
              <p className="text-sm text-muted-foreground">This message has no body.</p>
            )}
          </div>

          {email.attachments.length > 0 ? (
            <div className="border-t px-5 py-4">
              <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                {email.attachments.length === 1
                  ? '1 attachment'
                  : `${email.attachments.length} attachments`}
              </h3>
              <ul className="space-y-1">
                {email.attachments.map((attachment) => (
                  <li key={attachment.blobId}>
                    <button
                      type="button"
                      onClick={() => onDownload(attachment)}
                      className="flex w-full items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-accent"
                    >
                      <Paperclip className="size-3.5 shrink-0" aria-hidden />
                      <span className="min-w-0 flex-1 truncate">
                        {attachment.name ?? 'attachment'}
                      </span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {formatBytes(attachment.size)}
                      </span>
                      <Download className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
