'use client';

import type * as React from 'react';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Mailbox as MailboxIcon, Plus, Trash2 } from 'lucide-react';
import type { Domain, Mailbox, Project } from '@samail/contracts';

import { ProjectPicker } from '@/components/project-picker';
import { QueryState } from '@/components/query-state';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { apiFetch, ApiRequestError } from '@/lib/api-client';

function MailboxesContent(): React.JSX.Element {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => apiFetch<Project[]>('/projects'),
  });
  const projects = projectsQuery.data ?? [];
  const selectedProjectId = searchParams.get('project') ?? projects[0]?.id;

  const domainsQuery = useQuery({
    queryKey: ['domains', selectedProjectId],
    queryFn: () => apiFetch<Domain[]>(`/domains?projectId=${selectedProjectId}`),
    enabled: Boolean(selectedProjectId),
  });
  const domains = domainsQuery.data ?? [];

  const mailboxesQuery = useQuery({
    queryKey: ['mailboxes', selectedProjectId],
    queryFn: () => apiFetch<Mailbox[]>(`/mailboxes?projectId=${selectedProjectId}`),
    enabled: Boolean(selectedProjectId),
  });
  const mailboxes = mailboxesQuery.data ?? [];

  const [domainId, setDomainId] = useState('');
  const [localPart, setLocalPart] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [aliases, setAliases] = useState('');
  const [quotaMb, setQuotaMb] = useState('1024');
  const [error, setError] = useState<string | null>(null);

  const effectiveDomainId = domainId || domains[0]?.id || '';

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch<Mailbox>('/mailboxes', {
        method: 'POST',
        body: JSON.stringify({
          projectId: selectedProjectId,
          domainId: effectiveDomainId,
          localPart,
          password,
          displayName: displayName || undefined,
          quotaMb: Number(quotaMb),
          aliases: aliases
            .split(',')
            .map((alias) => alias.trim())
            .filter((alias) => alias.length > 0),
        }),
      }),
    onSuccess: async () => {
      setLocalPart('');
      setPassword('');
      setDisplayName('');
      setAliases('');
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['mailboxes', selectedProjectId] });
    },
    onError: (caught) => {
      setError(caught instanceof ApiRequestError ? caught.message : 'Could not create the mailbox');
    },
  });

  const [resettingId, setResettingId] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');

  const resetMutation = useMutation({
    mutationFn: (mailboxId: string) =>
      apiFetch(`/mailboxes/${mailboxId}/password`, {
        method: 'POST',
        body: JSON.stringify({ password: newPassword }),
      }),
    onSuccess: async () => {
      setResettingId(null);
      setNewPassword('');
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['mailboxes', selectedProjectId] });
    },
    onError: (caught) => {
      setError(caught instanceof ApiRequestError ? caught.message : 'Could not reset the password');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (mailboxId: string) => apiFetch(`/mailboxes/${mailboxId}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['mailboxes', selectedProjectId] });
    },
    onError: (caught) => {
      setError(caught instanceof ApiRequestError ? caught.message : 'Could not delete the mailbox');
    },
  });

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Mailboxes</h1>
        <p className="text-sm text-muted-foreground">
          Real IMAP/SMTP accounts: connect Thunderbird or a phone to the host on port 993 (IMAPS) or
          465 (submissions).
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Project</CardTitle>
          </CardHeader>
          <CardContent>
            <ProjectPicker
              projects={projects}
              value={selectedProjectId}
              onChange={(projectId) => {
                window.location.search = `?project=${projectId}`;
              }}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">New mailbox</CardTitle>
            <CardDescription>
              Stalwart enforces password strength; the address becomes{' '}
              <span className="font-mono">{localPart || 'name'}@domain</span>.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {domains.length === 0 ? (
              <Alert variant="info">
                Add a domain first —{' '}
                <Link href="/domains" className="underline underline-offset-2">
                  go to Domains
                </Link>
                .
              </Alert>
            ) : (
              <form
                className="grid gap-3 sm:grid-cols-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (effectiveDomainId && localPart && password.length >= 8) {
                    createMutation.mutate();
                  }
                }}
              >
                <div className="space-y-1.5">
                  <Label htmlFor="mailbox-domain">Domain</Label>
                  <Select
                    id="mailbox-domain"
                    value={effectiveDomainId}
                    onChange={(event) => setDomainId(event.target.value)}
                  >
                    {domains.map((domain) => (
                      <option key={domain.id} value={domain.id}>
                        {domain.name}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="mailbox-local">Address</Label>
                  <Input
                    id="mailbox-local"
                    value={localPart}
                    onChange={(event) => setLocalPart(event.target.value.toLowerCase())}
                    placeholder="alice"
                    required
                    pattern="[a-z0-9]([a-z0-9._-]*[a-z0-9])?"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="mailbox-name">Display name</Label>
                  <Input
                    id="mailbox-name"
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                    placeholder="Alice Doe"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="mailbox-quota">Quota (MB)</Label>
                  <Input
                    id="mailbox-quota"
                    type="number"
                    min={1}
                    max={102400}
                    value={quotaMb}
                    onChange={(event) => setQuotaMb(event.target.value)}
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="mailbox-aliases">Aliases (optional)</Label>
                  <Input
                    id="mailbox-aliases"
                    value={aliases}
                    onChange={(event) => setAliases(event.target.value)}
                    placeholder={`sales@${domains[0]?.name ?? 'example.com'}, info@${domains[0]?.name ?? 'example.com'}`}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Comma-separated addresses on the same domain; mail is delivered to this mailbox.
                  </p>
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="mailbox-password">Password</Label>
                  <Input
                    id="mailbox-password"
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    minLength={8}
                    required
                    autoComplete="new-password"
                  />
                </div>

                <div className="sm:col-span-2">
                  <Button
                    type="submit"
                    disabled={createMutation.isPending || password.length < 8 || !localPart}
                  >
                    <Plus className="size-4" aria-hidden />
                    {createMutation.isPending ? 'Creating…' : 'Create mailbox'}
                  </Button>
                </div>
              </form>
            )}
            {error ? <Alert className="mt-3">{error}</Alert> : null}
          </CardContent>
        </Card>
      </div>

      <QueryState
        isLoading={projectsQuery.isLoading || mailboxesQuery.isLoading}
        error={projectsQuery.error ?? mailboxesQuery.error}
        isEmpty={mailboxes.length === 0}
        emptyMessage="No mailboxes in this project yet."
      >
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Address</th>
                <th className="px-3 py-2 font-medium">Name</th>
                <th className="px-3 py-2 font-medium">Quota</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {mailboxes.map((mailbox) => (
                <tr key={mailbox.id} className="border-t align-top">
                  <td className="px-3 py-2 font-mono text-xs">
                    {mailbox.email}
                    {mailbox.aliases.length > 0 ? (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {mailbox.aliases.map((alias) => (
                          <Badge key={alias} variant="muted" className="font-mono text-[10px]">
                            {alias}
                          </Badge>
                        ))}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{mailbox.displayName ?? '—'}</td>
                  <td className="px-3 py-2 text-muted-foreground">{mailbox.quotaMb} MB</td>
                  <td className="px-3 py-2">
                    <Badge variant={mailbox.isActive ? 'success' : 'muted'}>
                      {mailbox.isActive ? 'Active' : 'Disabled'}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">
                    {resettingId === mailbox.id ? (
                      <div className="flex items-center justify-end gap-1">
                        <Input
                          value={newPassword}
                          onChange={(event) => setNewPassword(event.target.value)}
                          type="password"
                          placeholder="New password"
                          className="h-8 w-40"
                          autoFocus
                        />
                        <Button
                          size="sm"
                          onClick={() => resetMutation.mutate(mailbox.id)}
                          disabled={newPassword.length < 8 || resetMutation.isPending}
                        >
                          Save
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setResettingId(null);
                            setNewPassword('');
                          }}
                        >
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setResettingId(mailbox.id);
                            setNewPassword('');
                          }}
                        >
                          <KeyRound className="size-3.5" aria-hidden />
                          Reset
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete ${mailbox.email}`}
                          onClick={() => {
                            if (window.confirm(`Delete ${mailbox.email}?`)) {
                              deleteMutation.mutate(mailbox.id);
                            }
                          }}
                        >
                          <Trash2 className="size-4" aria-hidden />
                        </Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </QueryState>

      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <MailboxIcon className="size-3.5" aria-hidden />
        Mailbox passwords are stored encrypted (AES-256-GCM) so the API can send on their behalf.
      </p>
    </div>
  );
}

export default function MailboxesPage(): React.JSX.Element {
  return (
    <Suspense fallback={<div className="h-64 rounded-xl border bg-card" />}>
      <MailboxesContent />
    </Suspense>
  );
}
