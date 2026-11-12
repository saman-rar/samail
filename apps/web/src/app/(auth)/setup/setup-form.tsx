'use client';

import type * as React from 'react';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiRequestError } from '@/lib/api-client';
import { useAuth } from '@/providers/auth-provider';

export function SetupForm({
  requiresSetupToken,
}: {
  requiresSetupToken: boolean;
}): React.JSX.Element {
  const { setup } = useAuth();
  const router = useRouter();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);

    if (password !== confirmation) {
      setError('Passwords do not match');
      return;
    }

    setSubmitting(true);
    try {
      await setup({
        name,
        email,
        password,
        setupToken: setupToken.length > 0 ? setupToken : undefined,
      });
      router.replace('/overview');
    } catch (caught) {
      setError(caught instanceof ApiRequestError ? caught.message : 'Could not complete setup');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      className="space-y-4 rounded-xl border bg-card p-6 shadow-sm"
    >
      <div className="space-y-1">
        <h2 className="text-base font-semibold">Create the administrator account</h2>
        <p className="text-xs text-muted-foreground">
          This runs once. The first account receives the superadmin role.
        </p>
      </div>

      {error ? <Alert>{error}</Alert> : null}

      {requiresSetupToken ? (
        <div className="space-y-1.5">
          <Label htmlFor="setup-token">Setup token</Label>
          <Input
            id="setup-token"
            value={setupToken}
            onChange={(event) => setSetupToken(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            required
          />
          <p className="text-[11px] text-muted-foreground">
            Printed by the installer — see the last lines of `infra/scripts/setup.sh`.
          </p>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="name">Your name</Label>
        <Input
          id="name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          autoComplete="name"
          required
          maxLength={120}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          autoComplete="email"
          required
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="password">Password</Label>
        <Input
          id="password"
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="new-password"
          minLength={10}
          required
        />
        <p className="text-[11px] text-muted-foreground">At least 10 characters.</p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="confirmation">Confirm password</Label>
        <Input
          id="confirmation"
          type="password"
          value={confirmation}
          onChange={(event) => setConfirmation(event.target.value)}
          autoComplete="new-password"
          required
        />
      </div>

      <Button type="submit" className="w-full" disabled={submitting}>
        {submitting ? 'Creating account…' : 'Create account'}
      </Button>
    </form>
  );
}
