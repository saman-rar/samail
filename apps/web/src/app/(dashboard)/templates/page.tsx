'use client';

import type * as React from 'react';
import { Suspense, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, FileCode, Save } from 'lucide-react';
import type { PreviewTemplateResponse, Project, Template } from '@mailstack/contracts';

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

const SAMPLE_VALUES: Record<string, string> = {
  appName: 'Mailstack',
  code: '428913',
  expiresInMinutes: '5',
  title: 'Deploy finished',
  message: 'Build 42 is live in production.',
  actionUrl: 'https://example.com',
  actionLabel: 'Open dashboard',
};

/**
 * Editor state is initialised from the selected template and the component is
 * keyed by template id, so switching templates remounts it instead of syncing
 * props into state inside an effect.
 */
function TemplateEditor({ template }: { template: Template }): React.JSX.Element {
  const queryClient = useQueryClient();
  const [subject, setSubject] = useState(template.subject);
  const [html, setHtml] = useState(template.html);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewTemplateResponse | null>(null);

  const saveMutation = useMutation({
    mutationFn: () =>
      apiFetch<Template>(`/templates/${template.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ subject, html }),
      }),
    onSuccess: async () => {
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['templates', template.projectId] });
    },
    onError: (caught) => {
      setError(caught instanceof ApiRequestError ? caught.message : 'Could not save the template');
    },
  });

  const previewMutation = useMutation({
    mutationFn: () =>
      apiFetch<PreviewTemplateResponse>(`/templates/${template.id}/preview`, {
        method: 'POST',
        body: JSON.stringify({ data: SAMPLE_VALUES }),
      }),
    onSuccess: (result) => {
      setPreview(result);
      setError(null);
    },
    onError: (caught) => {
      setError(caught instanceof ApiRequestError ? caught.message : 'Could not render the preview');
    },
  });

  const dirty = subject !== template.subject || html !== template.html;

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between space-y-0">
        <div className="space-y-1">
          <CardTitle className="text-base">
            {template.name}
            {template.isBuiltIn ? (
              <Badge variant="muted" className="ml-2 text-[10px]">
                built-in
              </Badge>
            ) : null}
          </CardTitle>
          <CardDescription>Variables: {template.variables.join(', ') || 'none'}</CardDescription>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => previewMutation.mutate()}
            disabled={previewMutation.isPending}
          >
            <Eye className="size-3.5" aria-hidden />
            {previewMutation.isPending ? 'Rendering…' : 'Preview'}
          </Button>
          <Button
            size="sm"
            onClick={() => saveMutation.mutate()}
            disabled={!dirty || saveMutation.isPending}
          >
            <Save className="size-3.5" aria-hidden />
            {saveMutation.isPending ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {error ? <Alert>{error}</Alert> : null}

        <div className="space-y-1.5">
          <Label htmlFor="template-subject">Subject</Label>
          <Input
            id="template-subject"
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
            maxLength={300}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="template-html">HTML body</Label>
          <textarea
            id="template-html"
            value={html}
            onChange={(event) => setHtml(event.target.value)}
            spellCheck={false}
            className="h-72 w-full resize-y rounded-md border bg-muted/20 p-3 font-mono text-xs leading-relaxed focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
        </div>

        <p className={cn('text-xs', dirty ? 'text-warning' : 'text-muted-foreground')}>
          {dirty ? 'Unsaved changes.' : 'Saved.'}
        </p>

        {preview ? (
          <div className="space-y-2">
            {preview.missingVariables.length > 0 ? (
              <Alert variant="info">
                Missing sample values for: {preview.missingVariables.join(', ')}
              </Alert>
            ) : null}
            <div className="rounded-md border">
              <div className="border-b bg-muted/40 px-3 py-1.5 text-xs">
                <span className="text-muted-foreground">Subject: </span>
                {preview.subject}
              </div>
              <iframe
                title="Template preview"
                sandbox=""
                srcDoc={preview.html}
                className="h-80 w-full bg-white"
              />
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function TemplatesContent(): React.JSX.Element {
  const searchParams = useSearchParams();

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => apiFetch<Project[]>('/projects'),
  });
  const projects = projectsQuery.data ?? [];
  const selectedProjectId = searchParams.get('project') ?? projects[0]?.id;

  const templatesQuery = useQuery({
    queryKey: ['templates', selectedProjectId],
    queryFn: () => apiFetch<Template[]>(`/templates?projectId=${selectedProjectId}`),
    enabled: Boolean(selectedProjectId),
  });
  const templates = useMemo(() => templatesQuery.data ?? [], [templatesQuery.data]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = templates.find((template) => template.id === selectedId) ?? templates[0];

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Templates</h1>
        <p className="text-sm text-muted-foreground">
          HTML with <span className="font-mono">{'{{variable}}'}</span> placeholders. Built-ins are
          seeded per project and can be edited.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Project</CardTitle>
        </CardHeader>
        <CardContent className="max-w-xs">
          <ProjectPicker
            projects={projects}
            value={selectedProjectId}
            onChange={(projectId) => {
              window.location.search = `?project=${projectId}`;
            }}
          />
        </CardContent>
      </Card>

      <QueryState
        isLoading={projectsQuery.isLoading || templatesQuery.isLoading}
        error={projectsQuery.error ?? templatesQuery.error}
        isEmpty={templates.length === 0}
        emptyMessage="No templates in this project yet."
      >
        <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Templates</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1">
              {templates.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  onClick={() => setSelectedId(template.id)}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors',
                    selected?.id === template.id
                      ? 'bg-secondary font-medium'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  <FileCode className="size-3.5 shrink-0" aria-hidden />
                  <span className="truncate font-mono text-xs">{template.name}</span>
                  {template.isBuiltIn ? (
                    <Badge variant="muted" className="ml-auto text-[10px]">
                      built-in
                    </Badge>
                  ) : null}
                </button>
              ))}
            </CardContent>
          </Card>

          {selected ? <TemplateEditor key={selected.id} template={selected} /> : null}
        </div>
      </QueryState>
    </div>
  );
}

export default function TemplatesPage(): React.JSX.Element {
  return (
    <Suspense fallback={<div className="h-64 rounded-xl border bg-card" />}>
      <TemplatesContent />
    </Suspense>
  );
}
