'use client';

import type * as React from 'react';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus, Trash2 } from 'lucide-react';
import type { ApiKey, ApiKeyScope, CreatedApiKey, Project } from '@mailstack/contracts';

import { CopyButton } from '@/components/copy-button';
import { ProjectPicker } from '@/components/project-picker';
import { QueryState } from '@/components/query-state';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFetch, ApiRequestError } from '@/lib/api-client';
import { cn } from '@/lib/utils';

const SCOPES: ApiKeyScope[] = [
  'mail:send',
  'otp:send',
  'otp:verify',
  'notifications:send',
  'inbox:read',
  'inbox:write',
  'webhooks:manage',
];

const DEFAULT_SCOPES: ApiKeyScope[] = ['mail:send', 'otp:send', 'otp:verify', 'notifications:send'];

function ApiKeysContent(): React.JSX.Element {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => apiFetch<Project[]>('/projects'),
  });
  const projects = projectsQuery.data ?? [];
  const selectedProjectId = searchParams.get('project') ?? projects[0]?.id;

  const keysQuery = useQuery({
    queryKey: ['api-keys', selectedProjectId],
    queryFn: () => apiFetch<ApiKey[]>(`/api-keys?projectId=${selectedProjectId}`),
    enabled: Boolean(selectedProjectId),
  });

  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<ApiKeyScope[]>(DEFAULT_SCOPES);
  const [expiresInDays, setExpiresInDays] = useState('90');
  const [created, setCreated] = useState<CreatedApiKey | null>(null);
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch<CreatedApiKey>('/api-keys', {
        method: 'POST',
        body: JSON.stringify({
          projectId: selectedProjectId,
          name,
          scopes,
          expiresInDays: Number(expiresInDays) || undefined,
        }),
      }),
    onSuccess: async (key) => {
      setCreated(key);
      setName('');
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['api-keys', selectedProjectId] });
    },
    onError: (caught) => {
      setError(caught instanceof ApiRequestError ? caught.message : 'Could not create the key');
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (keyId: string) => apiFetch(`/api-keys/${keyId}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['api-keys', selectedProjectId] });
    },
    onError: (caught) => {
      setError(caught instanceof ApiRequestError ? caught.message : 'Could not revoke the key');
    },
  });

  const keys = keysQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">API keys</h1>
        <p className="text-sm text-muted-foreground">
          Keys authenticate external applications through the{' '}
          <span className="font-mono">x-api-key</span> header. The secret is shown once and stored
          hashed.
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
            <CardTitle className="text-base">Create a key</CardTitle>
            <CardDescription>Grant only the scopes the integration needs.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (name.trim().length >= 2 && scopes.length > 0) createMutation.mutate();
              }}
            >
              <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
                <div className="space-y-1.5">
                  <Label htmlFor="key-name">Name</Label>
                  <Input
                    id="key-name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="Production backend"
                    required
                    minLength={2}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="key-expiry">Expires in (days)</Label>
                  <Input
                    id="key-expiry"
                    type="number"
                    min={1}
                    max={365}
                    value={expiresInDays}
                    onChange={(event) => setExpiresInDays(event.target.value)}
                  />
                </div>
              </div>

              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Scopes</legend>
                <div className="flex flex-wrap gap-2">
                  {SCOPES.map((scope) => {
                    const active = scopes.includes(scope);
                    return (
                      <button
                        key={scope}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setScopes((current) =>
                            current.includes(scope)
                              ? current.filter((item) => item !== scope)
                              : [...current, scope],
                          )
                        }
                        className={cn(
                          'rounded-md border px-2 py-1 font-mono text-xs transition-colors',
                          active
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'text-muted-foreground hover:bg-accent',
                        )}
                      >
                        {scope}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <Button
                type="submit"
                disabled={createMutation.isPending || name.trim().length < 2 || scopes.length === 0}
              >
                <Plus className="size-4" aria-hidden />
                {createMutation.isPending ? 'Creating…' : 'Create key'}
              </Button>
            </form>

            {error ? <Alert>{error}</Alert> : null}

            {created ? (
              <div className="space-y-2 rounded-md border border-success/30 bg-success/5 p-3">
                <p className="text-xs font-medium text-success">
                  Copy this key now — it will not be shown again.
                </p>
                <div className="flex items-center gap-2">
                  <code className="min-w-0 flex-1 break-all rounded bg-background px-2 py-1 font-mono text-xs">
                    {created.key}
                  </code>
                  <CopyButton value={created.key} label="Copy" />
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <QueryState
        isLoading={projectsQuery.isLoading || keysQuery.isLoading}
        error={projectsQuery.error ?? keysQuery.error}
        isEmpty={keys.length === 0}
        emptyMessage="No API keys in this project yet."
      >
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Name</th>
                <th className="px-3 py-2 font-medium">Prefix</th>
                <th className="px-3 py-2 font-medium">Scopes</th>
                <th className="px-3 py-2 font-medium">Last used</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {keys.map((key) => (
                <tr key={key.id} className="border-t align-top">
                  <td className="px-3 py-2 font-medium">
                    <span className="flex items-center gap-2">
                      <KeyRound className="size-3.5 text-muted-foreground" aria-hidden />
                      {key.name}
                    </span>
                  </td>
                  <td className="px-3 py-2 font-mono text-xs">{key.prefix}…</td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {key.scopes.map((scope) => (
                        <Badge key={scope} variant="muted" className="font-mono text-[10px]">
                          {scope}
                        </Badge>
                      ))}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {key.lastUsedAt ? new Date(key.lastUsedAt).toLocaleString() : 'never'}
                  </td>
                  <td className="px-3 py-2">
                    <Badge variant={key.revokedAt ? 'destructive' : 'success'}>
                      {key.revokedAt ? 'Revoked' : 'Active'}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 text-right">
                    {key.revokedAt ? null : (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Revoke ${key.name}`}
                        onClick={() => {
                          if (
                            window.confirm(
                              `Revoke ${key.name}? Applications using it will stop working.`,
                            )
                          ) {
                            revokeMutation.mutate(key.id);
                          }
                        }}
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </QueryState>
    </div>
  );
}

export default function ApiKeysPage(): React.JSX.Element {
  return (
    <Suspense fallback={<div className="h-64 rounded-xl border bg-card" />}>
      <ApiKeysContent />
    </Suspense>
  );
}
