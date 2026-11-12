'use client';

import type * as React from 'react';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, UserRound } from 'lucide-react';
import type { UserSummary } from '@samail/contracts';

import { QueryState } from '@/components/query-state';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFetch, ApiRequestError } from '@/lib/api-client';

const MIN_PASSWORD_LENGTH = 10;

interface FormStatus {
  ok: boolean;
  message: string;
}

function ProfileCard({ profile }: { profile: UserSummary }): React.JSX.Element {
  const queryClient = useQueryClient();
  const [name, setName] = useState(profile.name ?? '');
  const [status, setStatus] = useState<FormStatus | null>(null);

  const updateProfile = useMutation({
    mutationFn: (nextName: string) =>
      apiFetch<UserSummary>('/users/me', {
        method: 'PATCH',
        body: JSON.stringify({ name: nextName }),
      }),
    onSuccess: async () => {
      setStatus({ ok: true, message: 'Profile saved.' });
      await queryClient.invalidateQueries({ queryKey: ['users', 'me'] });
    },
    onError: (caught) => {
      setStatus({
        ok: false,
        message: caught instanceof ApiRequestError ? caught.message : 'Could not save your profile',
      });
    },
  });

  return (
    <Card data-testid="settings-profile">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <UserRound className="size-4 text-muted-foreground" aria-hidden />
          Profile
        </CardTitle>
        <CardDescription>
          The name shown next to your API keys, templates and audit entries.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="muted">{profile.role}</Badge>
          <Badge variant={profile.isActive ? 'success' : 'destructive'}>
            {profile.isActive ? 'Active' : 'Disabled'}
          </Badge>
          <span className="text-xs text-muted-foreground">
            Joined {new Date(profile.createdAt).toLocaleDateString()}
          </span>
        </div>

        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim().length > 0) updateProfile.mutate(name.trim());
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="profile-name">Name</Label>
            <Input
              id="profile-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Ada Lovelace"
              required
              maxLength={120}
              autoComplete="name"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="profile-email">Email</Label>
            <Input
              id="profile-email"
              value={profile.email}
              readOnly
              className="bg-muted/40 text-muted-foreground"
            />
            <p className="text-xs text-muted-foreground">
              Email is your sign-in identity and cannot be changed here.
            </p>
          </div>

          <Button type="submit" disabled={updateProfile.isPending || name.trim().length === 0}>
            {updateProfile.isPending ? 'Saving…' : 'Save profile'}
          </Button>
        </form>

        {status ? (
          <Alert
            variant={status.ok ? 'info' : 'error'}
            className={status.ok ? 'border-success/30 bg-success/5 text-success' : undefined}
          >
            {status.message}
          </Alert>
        ) : null}
      </CardContent>
    </Card>
  );
}

function PasswordCard(): React.JSX.Element {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [status, setStatus] = useState<FormStatus | null>(null);

  const changePassword = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: true }>('/users/me/password', {
        method: 'PATCH',
        body: JSON.stringify({ currentPassword, newPassword }),
      }),
    onSuccess: () => {
      setCurrentPassword('');
      setNewPassword('');
      setStatus({ ok: true, message: 'Password changed. Your other sessions were signed out.' });
    },
    onError: (caught) => {
      setStatus({
        ok: false,
        message:
          caught instanceof ApiRequestError ? caught.message : 'Could not change your password',
      });
    },
  });

  const tooShort = newPassword.length > 0 && newPassword.length < MIN_PASSWORD_LENGTH;
  const canSubmit = currentPassword.length > 0 && newPassword.length >= MIN_PASSWORD_LENGTH;

  return (
    <Card data-testid="settings-password">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="size-4 text-muted-foreground" aria-hidden />
          Password
        </CardTitle>
        <CardDescription>
          Changing your password signs out every other session of this account.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSubmit) changePassword.mutate();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="current-password">Current password</Label>
            <Input
              id="current-password"
              type="password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              autoComplete="current-password"
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="new-password">New password</Label>
            <Input
              id="new-password"
              type="password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              autoComplete="new-password"
              minLength={MIN_PASSWORD_LENGTH}
              required
            />
            <p className={tooShort ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
              At least {MIN_PASSWORD_LENGTH} characters.
            </p>
          </div>

          <Button type="submit" disabled={changePassword.isPending || !canSubmit}>
            {changePassword.isPending ? 'Updating…' : 'Update password'}
          </Button>
        </form>

        {status ? (
          <Alert
            variant={status.ok ? 'info' : 'error'}
            className={status.ok ? 'border-success/30 bg-success/5 text-success' : undefined}
          >
            {status.message}
          </Alert>
        ) : null}
      </CardContent>
    </Card>
  );
}

export default function SettingsPage(): React.JSX.Element {
  const profileQuery = useQuery({
    queryKey: ['users', 'me'],
    queryFn: () => apiFetch<UserSummary>('/users/me'),
  });
  const profile = profileQuery.data;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Your own account. Team membership and roles are managed by an admin.
        </p>
      </div>

      <QueryState
        isLoading={profileQuery.isLoading}
        error={profileQuery.error}
        isEmpty={!profile}
        emptyMessage="Your profile could not be loaded."
      >
        {profile ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <ProfileCard key={profile.id} profile={profile} />
            <PasswordCard />
          </div>
        ) : null}
      </QueryState>
    </div>
  );
}
