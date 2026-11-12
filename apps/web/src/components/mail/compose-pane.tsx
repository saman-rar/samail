'use client';

import type * as React from 'react';
import { useState } from 'react';
import type { OutgoingAttachment } from '@samail/contracts';
import { Loader2, Paperclip, Send, X } from 'lucide-react';

import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { sendEmail, uploadAttachment } from '@/lib/mail-client';

import type { ComposeInit, ComposeKind } from './format';
import { describeError, splitAddresses } from './format';

const TITLES: Record<ComposeKind, string> = {
  new: 'New message',
  reply: 'Reply',
  replyAll: 'Reply all',
  forward: 'Forward',
};

export interface ComposePaneProps {
  token: string;
  mailboxId: string;
  init: ComposeInit;
  onClose: () => void;
  onSent: () => void;
}

export function ComposePane({
  token,
  mailboxId,
  init,
  onClose,
  onSent,
}: ComposePaneProps): React.JSX.Element {
  const [to, setTo] = useState(init.to);
  const [cc, setCc] = useState(init.cc);
  const [bcc, setBcc] = useState(init.bcc);
  const [subject, setSubject] = useState(init.subject);
  const [body, setBody] = useState(init.body);
  const [attachments, setAttachments] = useState<OutgoingAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleFiles(event: React.ChangeEvent<HTMLInputElement>): Promise<void> {
    const files = Array.from(event.target.files ?? []);
    if (files.length === 0) return;

    setError(null);
    setUploading(true);
    try {
      const uploaded: OutgoingAttachment[] = [];
      for (const file of files) {
        const blob = await uploadAttachment(token, mailboxId, file);
        uploaded.push({ blobId: blob.blobId, name: blob.name, type: blob.type });
      }
      setAttachments((current) => [...current, ...uploaded]);
    } catch (caught) {
      setError(describeError(caught, 'Could not upload the attachment'));
    } finally {
      setUploading(false);
      event.target.value = '';
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);

    const recipients = splitAddresses(to);
    if (recipients.length === 0) {
      setError('Add at least one recipient.');
      return;
    }

    setSending(true);
    try {
      const ccList = splitAddresses(cc);
      const bccList = splitAddresses(bcc);
      await sendEmail(token, {
        mailboxId,
        to: recipients,
        ...(ccList.length > 0 ? { cc: ccList } : {}),
        ...(bccList.length > 0 ? { bcc: bccList } : {}),
        subject,
        text: body,
        ...(init.inReplyTo ? { inReplyTo: init.inReplyTo } : {}),
        ...(init.references ? { references: init.references } : {}),
        ...(attachments.length > 0 ? { attachments } : {}),
      });
      onSent();
    } catch (caught) {
      setError(describeError(caught, 'Could not send the message'));
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      role="presentation"
      className="fixed inset-0 z-40 flex items-end justify-end bg-black/20 p-3 sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <form
        data-testid="compose"
        onSubmit={(event) => void handleSubmit(event)}
        className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border bg-card shadow-xl"
      >
        <div className="flex h-10 shrink-0 items-center border-b px-3">
          <span className="text-sm font-semibold">{TITLES[init.kind]}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="ml-auto size-7"
            aria-label="Close compose"
            onClick={onClose}
          >
            <X className="size-4" aria-hidden />
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {error ? (
            <div className="px-3 pt-3">
              <Alert>{error}</Alert>
            </div>
          ) : null}

          <div className="grid gap-2 p-3">
            <div className="grid grid-cols-[3rem_1fr] items-center gap-2">
              <Label htmlFor="compose-to" className="text-xs text-muted-foreground">
                To
              </Label>
              <Input
                id="compose-to"
                name="to"
                value={to}
                onChange={(event) => setTo(event.target.value)}
                placeholder="recipient@example.com"
                autoComplete="off"
                className="h-8 text-sm"
                required
              />
            </div>

            <div className="grid grid-cols-[3rem_1fr] items-center gap-2">
              <Label htmlFor="compose-cc" className="text-xs text-muted-foreground">
                Cc
              </Label>
              <Input
                id="compose-cc"
                name="cc"
                value={cc}
                onChange={(event) => setCc(event.target.value)}
                placeholder="cc@example.com"
                autoComplete="off"
                className="h-8 text-sm"
              />
            </div>

            <div className="grid grid-cols-[3rem_1fr] items-center gap-2">
              <Label htmlFor="compose-bcc" className="text-xs text-muted-foreground">
                Bcc
              </Label>
              <Input
                id="compose-bcc"
                name="bcc"
                value={bcc}
                onChange={(event) => setBcc(event.target.value)}
                placeholder="bcc@example.com"
                autoComplete="off"
                className="h-8 text-sm"
              />
            </div>

            <div className="grid grid-cols-[3rem_1fr] items-center gap-2">
              <Label htmlFor="compose-subject" className="text-xs text-muted-foreground">
                Subject
              </Label>
              <Input
                id="compose-subject"
                name="subject"
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                placeholder="Subject"
                className="h-8 text-sm"
              />
            </div>
          </div>

          <div className="border-t">
            <textarea
              id="compose-body"
              name="body"
              value={body}
              onChange={(event) => setBody(event.target.value)}
              aria-label="Message body"
              placeholder="Write your message…"
              className="block min-h-[220px] w-full resize-y bg-transparent px-3 py-2 font-sans text-sm leading-relaxed focus-visible:outline-none"
            />
          </div>

          {attachments.length > 0 ? (
            <ul className="space-y-1 border-t px-3 py-2">
              {attachments.map((attachment) => (
                <li
                  key={attachment.blobId}
                  className="flex items-center gap-2 rounded-md border px-2 py-1 text-xs"
                >
                  <Paperclip className="size-3.5 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{attachment.name}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${attachment.name}`}
                    className="text-muted-foreground hover:text-foreground"
                    onClick={() =>
                      setAttachments((current) =>
                        current.filter((item) => item.blobId !== attachment.blobId),
                      )
                    }
                  >
                    <X className="size-3.5" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2 border-t px-3 py-2">
          <Button type="submit" size="sm" disabled={sending || uploading}>
            {sending ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <Send className="size-3.5" aria-hidden />
            )}
            {sending ? 'Sending…' : 'Send'}
          </Button>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground">
            <Paperclip className="size-3.5" aria-hidden />
            {uploading ? 'Uploading…' : 'Attach'}
            <input
              type="file"
              name="attachments"
              multiple
              className="sr-only"
              onChange={(event) => void handleFiles(event)}
            />
          </label>

          <span className="ml-auto text-[11px] text-muted-foreground">Esc to close</span>
        </div>
      </form>
    </div>
  );
}
