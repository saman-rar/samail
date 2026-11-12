'use client';

import type * as React from 'react';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, RefreshCw, RotateCw, Send, Trash2, Webhook } from 'lucide-react';
import type {
  Project,
  WebhookDelivery,
  WebhookEndpoint,
  WebhookTestResult,
} from '@samail/contracts';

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
import { formatRelativeTime } from '@/lib/format';
import { cn } from '@/lib/utils';

const DELIVERY_LIMIT = 25;

/**
 * Kept local instead of importing `WEBHOOK_EVENT_NAMES` so the client bundle
 * never pulls the Zod contracts along with the constant.
 */
const EVENTS = [
  'message.queued',
  'message.sent',
  'message.delivered',
  'message.bounced',
  'message.failed',
  'webhook.test',
] as const;

type EventChoice = (typeof EVENTS)[number] | '*';

const DEFAULT_EVENTS: EventChoice[] = [
  'message.queued',
  'message.sent',
  'message.delivered',
  'message.bounced',
  'message.failed',
];

interface SecretReveal {
  endpointId: string;
  url: string;
  secret: string;
  reason: 'created' | 'rotated';
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function toggleEvent(current: EventChoice[], event: EventChoice): EventChoice[] {
  if (event === '*') {
    return current.includes('*') ? [] : ['*'];
  }

  const withoutWildcard = current.filter((item) => item !== '*');
  return withoutWildcard.includes(event)
    ? withoutWildcard.filter((item) => item !== event)
    : [...withoutWildcard, event];
}

function deliveryVariant(status: WebhookDelivery['status']): 'success' | 'destructive' | 'muted' {
  if (status === 'DELIVERED') return 'success';
  if (status === 'FAILED') return 'destructive';
  return 'muted';
}

function EventBadges({ events }: { events: string[] }): React.JSX.Element {
  if (events.includes('*')) {
    return (
      <div className="flex flex-wrap gap-1">
        <Badge variant="muted" className="font-mono text-[10px]">
          all events (*)
        </Badge>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap gap-1">
      {events.map((event) => (
        <Badge key={event} variant="muted" className="font-mono text-[10px]">
          {event}
        </Badge>
      ))}
    </div>
  );
}

function SecretCallout({
  reveal,
  onDismiss,
}: {
  reveal: SecretReveal;
  onDismiss: () => void;
}): React.JSX.Element {
  return (
    <div
      data-testid="webhook-secret"
      className="space-y-2 rounded-md border border-warning/40 bg-warning/5 p-3"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-warning">
          {reveal.reason === 'created'
            ? 'Copy this signing secret now — the endpoint will not show it again.'
            : 'New signing secret issued — the previous one stopped working.'}
        </p>
        <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded bg-background px-2 py-1 font-mono text-xs">
          {reveal.secret}
        </code>
        <CopyButton value={reveal.secret} label="Copy" />
      </div>
      <p className="break-all text-[11px] text-muted-foreground">
        {reveal.url} · verify each delivery with the{' '}
        <span className="font-mono">x-samail-signature</span> header (
        <span className="font-mono">{'t=<unix>,v1=<hmac-sha256>'}</span>).
      </p>
    </div>
  );
}

function WebhooksContent(): React.JSX.Element {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => apiFetch<Project[]>('/projects'),
  });
  const projects = projectsQuery.data ?? [];
  const selectedProjectId = searchParams.get('project') ?? projects[0]?.id;

  const endpointsQuery = useQuery({
    queryKey: ['webhook-endpoints', selectedProjectId],
    queryFn: () =>
      apiFetch<WebhookEndpoint[]>(`/webhooks/endpoints?projectId=${selectedProjectId}`),
    enabled: Boolean(selectedProjectId),
  });
  const endpoints = endpointsQuery.data ?? [];

  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [events, setEvents] = useState<EventChoice[]>(DEFAULT_EVENTS);
  const [reveal, setReveal] = useState<SecretReveal | null>(null);
  const [testResults, setTestResults] = useState<Record<string, WebhookTestResult>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectedEndpointId =
    selectedId && endpoints.some((endpoint) => endpoint.id === selectedId)
      ? selectedId
      : endpoints[0]?.id;
  const selectedEndpoint = endpoints.find((endpoint) => endpoint.id === selectedEndpointId);

  const deliveriesQuery = useQuery({
    queryKey: ['webhook-deliveries', selectedEndpointId],
    queryFn: () =>
      apiFetch<WebhookDelivery[]>(
        `/webhooks/endpoints/${selectedEndpointId ?? ''}/deliveries?limit=${DELIVERY_LIMIT}`,
      ),
    enabled: Boolean(selectedEndpointId),
  });
  const deliveries = deliveriesQuery.data ?? [];

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch<WebhookEndpoint>('/webhooks/endpoints', {
        method: 'POST',
        body: JSON.stringify({
          projectId: selectedProjectId,
          url: url.trim(),
          ...(description.trim() ? { description: description.trim() } : {}),
          events,
        }),
      }),
    onSuccess: async (endpoint) => {
      setError(null);
      setUrl('');
      setDescription('');
      setEvents(DEFAULT_EVENTS);
      setSelectedId(endpoint.id);
      if (endpoint.secret) {
        setReveal({
          endpointId: endpoint.id,
          url: endpoint.url,
          secret: endpoint.secret,
          reason: 'created',
        });
      }
      await queryClient.invalidateQueries({ queryKey: ['webhook-endpoints', selectedProjectId] });
    },
    onError: (caught) => {
      setError(
        caught instanceof ApiRequestError ? caught.message : 'Could not create the endpoint',
      );
    },
  });

  const updateMutation = useMutation({
    mutationFn: (input: { id: string; isActive: boolean }) =>
      apiFetch<WebhookEndpoint>(`/webhooks/endpoints/${input.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: input.isActive }),
      }),
    onSuccess: async () => {
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['webhook-endpoints', selectedProjectId] });
    },
    onError: (caught) => {
      setError(
        caught instanceof ApiRequestError ? caught.message : 'Could not update the endpoint',
      );
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (endpointId: string) =>
      apiFetch<{ ok: true }>(`/webhooks/endpoints/${endpointId}`, { method: 'DELETE' }),
    onSuccess: async (_result, endpointId) => {
      setError(null);
      setReveal((current) => (current && current.endpointId === endpointId ? null : current));
      setTestResults((current) => {
        const next = { ...current };
        delete next[endpointId];
        return next;
      });
      await queryClient.invalidateQueries({ queryKey: ['webhook-endpoints', selectedProjectId] });
    },
    onError: (caught) => {
      setError(
        caught instanceof ApiRequestError ? caught.message : 'Could not delete the endpoint',
      );
    },
  });

  const rotateMutation = useMutation({
    mutationFn: (endpoint: WebhookEndpoint) =>
      apiFetch<{ secret: string }>(`/webhooks/endpoints/${endpoint.id}/rotate-secret`, {
        method: 'POST',
      }),
    onSuccess: (result, endpoint) => {
      setError(null);
      setReveal({
        endpointId: endpoint.id,
        url: endpoint.url,
        secret: result.secret,
        reason: 'rotated',
      });
    },
    onError: (caught) => {
      setError(caught instanceof ApiRequestError ? caught.message : 'Could not rotate the secret');
    },
  });

  const testMutation = useMutation({
    mutationFn: (endpointId: string) =>
      apiFetch<WebhookTestResult>(`/webhooks/endpoints/${endpointId}/test`, { method: 'POST' }),
    onSuccess: async (result, endpointId) => {
      setError(null);
      setTestResults((current) => ({ ...current, [endpointId]: result }));
      await queryClient.invalidateQueries({ queryKey: ['webhook-deliveries', endpointId] });
    },
    onError: async (caught, endpointId) => {
      setError(
        caught instanceof ApiRequestError ? caught.message : 'Could not send the test delivery',
      );
      await queryClient.invalidateQueries({ queryKey: ['webhook-deliveries', endpointId] });
    },
  });

  const canCreate = Boolean(selectedProjectId) && isHttpUrl(url) && events.length > 0;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Webhooks</h1>
        <p className="text-sm text-muted-foreground">
          Signed HTTP callbacks for this project. Every request carries an{' '}
          <span className="font-mono">x-samail-signature</span> header you can verify with the
          endpoint secret.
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
            <CardTitle className="text-base">Add an endpoint</CardTitle>
            <CardDescription>
              Deliveries retry automatically; choose <span className="font-mono">*</span> to receive
              every event.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (canCreate) createMutation.mutate();
              }}
            >
              <div className="grid gap-3 sm:grid-cols-[1fr_220px]">
                <div className="space-y-1.5">
                  <Label htmlFor="webhook-url">Endpoint URL</Label>
                  <Input
                    id="webhook-url"
                    type="url"
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                    placeholder="https://example.com/hooks/samail"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="webhook-description">Description</Label>
                  <Input
                    id="webhook-description"
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    placeholder="Production receiver"
                    maxLength={200}
                  />
                </div>
              </div>

              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Events</legend>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {[...EVENTS, '*' as const].map((event) => {
                    const active = events.includes(event);
                    return (
                      <label
                        key={event}
                        className={cn(
                          'flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors',
                          active ? 'border-primary/40 bg-primary/5' : 'hover:bg-accent',
                        )}
                      >
                        <input
                          type="checkbox"
                          className="size-3.5 accent-primary"
                          checked={active}
                          onChange={() => setEvents((current) => toggleEvent(current, event))}
                        />
                        <span className="font-mono">
                          {event === '*' ? '* (all events)' : event}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              <Button type="submit" disabled={createMutation.isPending || !canCreate}>
                <Plus className="size-4" aria-hidden />
                {createMutation.isPending ? 'Adding…' : 'Add endpoint'}
              </Button>
            </form>

            {error ? <Alert className="mt-3">{error}</Alert> : null}
          </CardContent>
        </Card>
      </div>

      {reveal ? <SecretCallout reveal={reveal} onDismiss={() => setReveal(null)} /> : null}

      <QueryState
        isLoading={projectsQuery.isLoading || endpointsQuery.isLoading}
        error={projectsQuery.error ?? endpointsQuery.error}
        isEmpty={endpoints.length === 0}
        emptyMessage="No webhook endpoints in this project yet."
      >
        <div className="space-y-3">
          {endpoints.map((endpoint) => {
            const result = testResults[endpoint.id];
            const isTesting = testMutation.isPending && testMutation.variables === endpoint.id;
            const isSelected = endpoint.id === selectedEndpointId;

            return (
              <Card
                key={endpoint.id}
                data-testid="webhook-endpoint-row"
                className={cn(isSelected && 'border-primary/40')}
              >
                <CardHeader className="space-y-0">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1.5">
                      <CardTitle className="flex items-center gap-2 text-sm">
                        <Webhook className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                        <span className="break-all font-mono">{endpoint.url}</span>
                      </CardTitle>
                      <CardDescription>
                        {endpoint.description ?? 'No description'} · updated{' '}
                        {formatRelativeTime(endpoint.updatedAt)}
                      </CardDescription>
                      <EventBadges events={endpoint.events} />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={endpoint.isActive ? 'success' : 'muted'}>
                        {endpoint.isActive ? 'Active' : 'Paused'}
                      </Badge>
                      <Button
                        variant="outline"
                        size="sm"
                        data-testid="send-test"
                        onClick={() => testMutation.mutate(endpoint.id)}
                        disabled={isTesting}
                      >
                        <Send
                          className={cn('size-3.5', isTesting && 'animate-pulse')}
                          aria-hidden
                        />
                        {isTesting ? 'Sending…' : 'Send test'}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => rotateMutation.mutate(endpoint)}
                        disabled={rotateMutation.isPending}
                      >
                        <RotateCw className="size-3.5" aria-hidden />
                        Rotate secret
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          updateMutation.mutate({
                            id: endpoint.id,
                            isActive: !endpoint.isActive,
                          })
                        }
                        disabled={updateMutation.isPending}
                      >
                        {endpoint.isActive ? 'Pause' : 'Activate'}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-pressed={isSelected}
                        onClick={() => setSelectedId(endpoint.id)}
                      >
                        Deliveries
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Delete ${endpoint.url}`}
                        onClick={() => {
                          if (
                            window.confirm(
                              `Delete ${endpoint.url}? Its delivery history is removed too.`,
                            )
                          ) {
                            deleteMutation.mutate(endpoint.id);
                          }
                        }}
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    </div>
                  </div>
                </CardHeader>

                {result ? (
                  <CardContent>
                    <Alert
                      variant={result.ok ? 'info' : 'error'}
                      className={
                        result.ok ? 'border-success/30 bg-success/5 text-success' : undefined
                      }
                    >
                      {result.ok ? 'Test delivery accepted' : 'Test delivery failed'} ·{' '}
                      {result.status === null ? 'no HTTP response' : `HTTP ${result.status}`}
                      {result.error ? ` · ${result.error}` : ''}
                    </Alert>
                  </CardContent>
                ) : null}
              </Card>
            );
          })}
        </div>
      </QueryState>

      <Card>
        <CardHeader className="flex-row items-start justify-between space-y-0">
          <div className="min-w-0 space-y-1">
            <CardTitle className="text-base">Deliveries</CardTitle>
            <CardDescription className="break-all font-mono text-xs">
              {selectedEndpoint ? selectedEndpoint.url : 'No endpoint selected'}
            </CardDescription>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={() => void deliveriesQuery.refetch()}
            disabled={!selectedEndpointId || deliveriesQuery.isFetching}
          >
            <RefreshCw
              className={cn('size-3.5', deliveriesQuery.isFetching && 'animate-spin')}
              aria-hidden
            />
            Refresh
          </Button>
        </CardHeader>
        <CardContent>
          <QueryState isLoading={deliveriesQuery.isLoading} error={deliveriesQuery.error}>
            <div data-testid="deliveries-table" className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Event</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Attempts</th>
                    <th className="px-3 py-2 font-medium">Response</th>
                    <th className="px-3 py-2 font-medium">Time</th>
                    <th className="px-3 py-2 font-medium">Error</th>
                  </tr>
                </thead>
                <tbody>
                  {deliveries.length === 0 ? (
                    <tr className="border-t">
                      <td
                        colSpan={6}
                        className="px-3 py-6 text-center text-sm text-muted-foreground"
                      >
                        No deliveries recorded for this endpoint yet.
                      </td>
                    </tr>
                  ) : (
                    deliveries.map((delivery) => (
                      <tr key={delivery.id} className="border-t align-top">
                        <td className="px-3 py-2 font-mono text-xs">{delivery.event}</td>
                        <td className="px-3 py-2">
                          <Badge variant={deliveryVariant(delivery.status)}>
                            {delivery.status}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 text-xs tabular-nums">{delivery.attempts}</td>
                        <td className="px-3 py-2 font-mono text-xs">
                          {delivery.responseStatus ?? '—'}
                        </td>
                        <td
                          className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground"
                          title={new Date(delivery.createdAt).toLocaleString()}
                        >
                          <time dateTime={delivery.createdAt}>
                            {formatRelativeTime(delivery.createdAt)}
                          </time>
                        </td>
                        <td
                          className="max-w-[260px] px-3 py-2 text-xs text-destructive"
                          title={delivery.error ?? undefined}
                        >
                          <span className="line-clamp-2 break-words">{delivery.error ?? '—'}</span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Newest first · last {DELIVERY_LIMIT} deliveries · pending deliveries retry with
              backoff.
            </p>
          </QueryState>
        </CardContent>
      </Card>
    </div>
  );
}

export default function WebhooksPage(): React.JSX.Element {
  return (
    <Suspense fallback={<div className="h-64 rounded-xl border bg-card" />}>
      <WebhooksContent />
    </Suspense>
  );
}
