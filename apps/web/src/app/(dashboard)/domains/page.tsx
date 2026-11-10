'use client';

import type * as React from 'react';
import { Suspense, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Copy, Globe, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { Domain, Project } from '@mailstack/contracts';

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

function statusVariant(status: string): 'success' | 'destructive' | 'muted' {
  if (status === 'VERIFIED' || status === 'PASS') return 'success';
  if (status === 'FAILED' || status === 'FAIL') return 'destructive';
  return 'muted';
}

function CopyValue({ value }: { value: string }): React.JSX.Element {
  const [copied, setCopied] = useState(false);

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked; the value stays selectable.
    }
  }

  return (
    <button
      type="button"
      onClick={() => void copy()}
      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      aria-label="Copy value"
    >
      {copied ? (
        <CheckCircle2 className="size-3.5" aria-hidden />
      ) : (
        <Copy className="size-3.5" aria-hidden />
      )}
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

function DomainsContent(): React.JSX.Element {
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

  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: (domainName: string) =>
      apiFetch<Domain>('/domains', {
        method: 'POST',
        body: JSON.stringify({ projectId: selectedProjectId, name: domainName }),
      }),
    onSuccess: async () => {
      setName('');
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['domains', selectedProjectId] });
    },
    onError: (caught) => {
      setError(caught instanceof ApiRequestError ? caught.message : 'Could not add the domain');
    },
  });

  const verifyMutation = useMutation({
    mutationFn: (domainId: string) => apiFetch(`/domains/${domainId}/verify`, { method: 'POST' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['domains', selectedProjectId] });
    },
    onError: (caught) => {
      setError(caught instanceof ApiRequestError ? caught.message : 'Verification failed');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (domainId: string) => apiFetch(`/domains/${domainId}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['domains', selectedProjectId] });
    },
    onError: (caught) => {
      setError(caught instanceof ApiRequestError ? caught.message : 'Could not delete the domain');
    },
  });

  const domains = useMemo(() => domainsQuery.data ?? [], [domainsQuery.data]);

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Domains</h1>
        <p className="text-sm text-muted-foreground">
          Register a domain, publish the records below, then verify — the lookups are live DNS
          queries, not cached guesses.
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
            <CardTitle className="text-base">Add a domain</CardTitle>
            <CardDescription>
              Stalwart creates the domain, DKIM keys and a hidden sending account.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="flex flex-col gap-3 sm:flex-row sm:items-end"
              onSubmit={(event) => {
                event.preventDefault();
                if (selectedProjectId && name.trim()) createMutation.mutate(name.trim());
              }}
            >
              <div className="flex-1 space-y-1.5">
                <Label htmlFor="domain-name">Domain name</Label>
                <Input
                  id="domain-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="example.com"
                  required
                />
              </div>
              <Button
                type="submit"
                disabled={!selectedProjectId || createMutation.isPending || name.trim().length < 4}
              >
                <Plus className="size-4" aria-hidden />
                {createMutation.isPending ? 'Adding…' : 'Add domain'}
              </Button>
            </form>
            {error ? <Alert className="mt-3">{error}</Alert> : null}
          </CardContent>
        </Card>
      </div>

      <QueryState
        isLoading={projectsQuery.isLoading || domainsQuery.isLoading}
        error={projectsQuery.error ?? domainsQuery.error}
        isEmpty={domains.length === 0}
        emptyMessage="No domains in this project yet."
      >
        <div className="space-y-4">
          {domains.map((domain) => (
            <Card key={domain.id}>
              <CardHeader className="flex-row items-start justify-between space-y-0">
                <div className="space-y-1">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Globe className="size-4 text-muted-foreground" aria-hidden />
                    {domain.name}
                  </CardTitle>
                  <CardDescription className="font-mono text-xs">
                    DKIM selector: {domain.dkimSelector} · {domain.mailboxCount ?? 0} mailboxes
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={statusVariant(domain.status)}>{domain.status}</Badge>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => verifyMutation.mutate(domain.id)}
                    disabled={verifyMutation.isPending}
                  >
                    <RefreshCw
                      className={cn('size-3.5', verifyMutation.isPending && 'animate-spin')}
                      aria-hidden
                    />
                    Verify
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete ${domain.name}`}
                    onClick={() => {
                      if (
                        window.confirm(`Delete ${domain.name}? This removes its mailboxes too.`)
                      ) {
                        deleteMutation.mutate(domain.id);
                      }
                    }}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 font-medium">Type</th>
                        <th className="px-3 py-2 font-medium">Name</th>
                        <th className="px-3 py-2 font-medium">Value</th>
                        <th className="px-3 py-2 font-medium">Status</th>
                        <th className="px-3 py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {domain.records.map((record) => (
                        <tr key={record.id} className="border-t align-top">
                          <td className="px-3 py-2">
                            <Badge variant="outline" className="font-mono text-[11px]">
                              {record.type}
                            </Badge>
                          </td>
                          <td className="max-w-[220px] break-all px-3 py-2 font-mono text-xs">
                            {record.name}
                          </td>
                          <td className="max-w-[420px] break-all px-3 py-2 font-mono text-xs text-muted-foreground">
                            {record.expectedValue}
                            {record.actualValue && record.status !== 'PASS' ? (
                              <div className="mt-1 text-[11px] text-destructive">
                                found: {record.actualValue}
                              </div>
                            ) : null}
                          </td>
                          <td className="px-3 py-2">
                            <Badge variant={statusVariant(record.status)} className="text-[11px]">
                              {record.status}
                            </Badge>
                          </td>
                          <td className="px-3 py-2 text-right">
                            <CopyValue value={record.expectedValue} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  PTR is advisory: it points {domain.name} traffic back at the server hostname.
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      </QueryState>
    </div>
  );
}

export default function DomainsPage(): React.JSX.Element {
  return (
    <Suspense fallback={<div className="h-64 rounded-xl border bg-card" />}>
      <DomainsContent />
    </Suspense>
  );
}
