'use client';

import type * as React from 'react';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Mail } from 'lucide-react';

import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { createMailSession, writeMailSession } from '@/lib/mail-client';

import { describeError } from './format';

export function MailLoginForm(): React.JSX.Element {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const session = await createMailSession(email.trim(), password);
      writeMailSession(session);
      router.replace('/mail');
    } catch (caught) {
      setError(describeError(caught, 'Could not open the mailbox'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      method="post"
      onSubmit={(event) => void handleSubmit(event)}
      className="w-full max-w-sm space-y-4 rounded-xl border bg-card p-6 shadow-sm"
    >
      <div className="flex items-center gap-3">
        <div className="flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <Mail className="size-4" aria-hidden />
        </div>
        <div className="space-y-0.5">
          <h1 className="text-base font-semibold tracking-tight">Webmail</h1>
          <p className="text-xs text-muted-foreground">Sign in with your mailbox credentials.</p>
        </div>
      </div>

      {error ? <Alert>{error}</Alert> : null}

      <div className="space-y-1.5">
        <Label htmlFor="mail-email">Mailbox email</Label>
        <Input
          id="mail-email"
          name="email"
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@example.com"
          autoComplete="username"
          spellCheck={false}
          required
          autoFocus
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="mail-password">Password</Label>
        <Input
          id="mail-password"
          name="password"
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          required
        />
      </div>

      <Button type="submit" className="w-full" disabled={submitting}>
        {submitting ? 'Signing in…' : 'Open mailbox'}
      </Button>

      <p className="text-center text-[11px] text-muted-foreground">
        <Link href="/overview" className="underline decoration-border underline-offset-4">
          Back to the dashboard
        </Link>
      </p>
    </form>
  );
}
