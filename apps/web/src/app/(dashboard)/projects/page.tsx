'use client';

import type * as React from 'react';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { FolderKanban, Globe, Mailbox as MailboxIcon, Plus } from 'lucide-react';

import { QueryState } from '@/components/query-state';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFetch, ApiRequestError } from '@/lib/api-client';
import type { Project } from '@mailstack/contracts';

export default function ProjectsPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => apiFetch<Project[]>('/projects'),
  });

  const createMutation = useMutation({
    mutationFn: (projectName: string) =>
      apiFetch<Project>('/projects', {
        method: 'POST',
        body: JSON.stringify({ name: projectName }),
      }),
    onSuccess: async () => {
      setName('');
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (caught) => {
      setError(caught instanceof ApiRequestError ? caught.message : 'Could not create the project');
    },
  });

  const projects = projectsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Projects</h1>
        <p className="text-sm text-muted-foreground">
          A project is the tenant boundary: it owns domains, mailboxes and (later) API keys and
          templates.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">New project</CardTitle>
          <CardDescription>You become the owner; invite teammates afterwards.</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim().length >= 2) createMutation.mutate(name.trim());
            }}
          >
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="project-name">Name</Label>
              <Input
                id="project-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Acme Inc"
                maxLength={80}
                required
                minLength={2}
              />
            </div>
            <Button type="submit" disabled={createMutation.isPending || name.trim().length < 2}>
              <Plus className="size-4" aria-hidden />
              {createMutation.isPending ? 'Creating…' : 'Create project'}
            </Button>
          </form>
          {error ? <Alert className="mt-3">{error}</Alert> : null}
        </CardContent>
      </Card>

      <QueryState
        isLoading={projectsQuery.isLoading}
        error={projectsQuery.error}
        isEmpty={projects.length === 0}
        emptyMessage="No projects yet. Create one above to add your first domain."
      >
        <div className="grid gap-4 md:grid-cols-2">
          {projects.map((project) => (
            <Card key={project.id}>
              <CardHeader className="flex-row items-start justify-between space-y-0">
                <div className="space-y-1">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <FolderKanban className="size-4 text-muted-foreground" aria-hidden />
                    {project.name}
                  </CardTitle>
                  <CardDescription className="font-mono text-xs">{project.slug}</CardDescription>
                </div>
                <Badge variant={project.role === 'OWNER' ? 'success' : 'muted'}>
                  {project.role}
                </Badge>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-md border bg-muted/30 py-2">
                    <div className="text-sm font-semibold">{project.domainCount ?? 0}</div>
                    <div className="text-[11px] text-muted-foreground">Domains</div>
                  </div>
                  <div className="rounded-md border bg-muted/30 py-2">
                    <div className="text-sm font-semibold">{project.mailboxCount ?? 0}</div>
                    <div className="text-[11px] text-muted-foreground">Mailboxes</div>
                  </div>
                  <div className="rounded-md border bg-muted/30 py-2">
                    <div className="text-sm font-semibold">{project.memberCount ?? 0}</div>
                    <div className="text-[11px] text-muted-foreground">Members</div>
                  </div>
                </div>

                <div className="flex gap-2">
                  <Link
                    href={`/domains?project=${project.id}`}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent"
                  >
                    <Globe className="size-3.5" aria-hidden />
                    Domains
                  </Link>
                  <Link
                    href={`/mailboxes?project=${project.id}`}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent"
                  >
                    <MailboxIcon className="size-3.5" aria-hidden />
                    Mailboxes
                  </Link>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </QueryState>
    </div>
  );
}
