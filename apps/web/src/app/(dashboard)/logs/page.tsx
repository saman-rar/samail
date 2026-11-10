'use client';

import type * as React from 'react';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, ScrollText } from 'lucide-react';
import type { Message, MessageDetail, MessageStatus, Project } from '@mailstack/contracts';

import { ProjectPicker } from '@/components/project-picker';
import { QueryState } from '@/components/query-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

const STATUSES: Array<MessageStatus | 'ALL'> = [
  'ALL',
  'QUEUED',
  'SENT',
  'DELIVERED',
  'DEFERRED',
  'BOUNCED',
  'FAILED',
];

function statusVariant(status: MessageStatus): 'success' | 'destructive' | 'muted' | 'warning' {
  if (status === 'DELIVERED' || status === 'SENT') return 'success';
  if (status === 'FAILED' || status === 'BOUNCED') return 'destructive';
  if (status === 'DEFERRED') return 'warning';
  return 'muted';
}

function MessageRow({ message }: { message: Message }): React.JSX.Element {
  const [open, setOpen] = useState(false);

  const detailQuery = useQuery({
    queryKey: ['message', message.id],
    queryFn: () => apiFetch<MessageDetail>(`/messages/${message.id}`),
    enabled: open,
  });

  return (
    <>
      <tr className="border-t align-top hover:bg-muted/30">
        <td className="w-8 px-2 py-2">
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            aria-expanded={open}
            aria-label={open ? 'Collapse message' : 'Expand message'}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? (
              <ChevronDown className="size-3.5" aria-hidden />
            ) : (
              <ChevronRight className="size-3.5" aria-hidden />
            )}
          </Button>
        </td>
        <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">
          {new Date(message.createdAt).toLocaleString()}
        </td>
        <td className="px-3 py-2 text-xs">
          <div className="font-mono">{message.to[0]}</div>
          {message.to.length > 1 ? (
            <div className="text-[11px] text-muted-foreground">+{message.to.length - 1} more</div>
          ) : null}
        </td>
        <td className="max-w-[280px] truncate px-3 py-2">{message.subject}</td>
        <td className="px-3 py-2">
          <Badge variant={statusVariant(message.status)}>{message.status}</Badge>
        </td>
        <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">
          {message.template ?? '—'}
        </td>
      </tr>

      {open ? (
        <tr className="border-t bg-muted/20">
          <td colSpan={6} className="px-6 py-4">
            {detailQuery.isLoading ? (
              <Skeleton className="h-16 w-full" />
            ) : detailQuery.error ? (
              <p className="text-sm text-destructive">Could not load the message detail.</p>
            ) : detailQuery.data ? (
              <div className="space-y-3">
                <div className="grid gap-2 text-xs sm:grid-cols-2">
                  <div>
                    <span className="text-muted-foreground">Message-ID: </span>
                    <span className="font-mono">{detailQuery.data.messageId ?? '—'}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">From: </span>
                    <span className="font-mono">{detailQuery.data.from}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Delivered: </span>
                    <span>
                      {detailQuery.data.deliveredAt
                        ? new Date(detailQuery.data.deliveredAt).toLocaleString()
                        : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Error: </span>
                    <span className={cn(detailQuery.data.error && 'text-destructive')}>
                      {detailQuery.data.error ?? '—'}
                    </span>
                  </div>
                </div>

                <div>
                  <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Timeline
                  </p>
                  <ol className="space-y-1.5">
                    {detailQuery.data.events.map((event) => (
                      <li key={event.id} className="flex items-start gap-2 text-xs">
                        <span className="mt-1 size-1.5 shrink-0 rounded-full bg-muted-foreground/40" />
                        <span className="font-mono">{event.type}</span>
                        <span className="text-muted-foreground">{event.detail ?? ''}</span>
                        <span className="ml-auto whitespace-nowrap text-[11px] text-muted-foreground">
                          {new Date(event.createdAt).toLocaleTimeString()}
                        </span>
                      </li>
                    ))}
                  </ol>
                </div>

                {detailQuery.data.html ? (
                  <details className="text-xs">
                    <summary className="cursor-pointer text-muted-foreground">
                      Rendered HTML
                    </summary>
                    <iframe
                      title={`Message ${detailQuery.data.id}`}
                      sandbox=""
                      srcDoc={detailQuery.data.html}
                      className="mt-2 h-64 w-full rounded border bg-white"
                    />
                  </details>
                ) : null}
              </div>
            ) : null}
          </td>
        </tr>
      ) : null}
    </>
  );
}

function LogsContent(): React.JSX.Element {
  const searchParams = useSearchParams();

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => apiFetch<Project[]>('/projects'),
  });
  const projects = projectsQuery.data ?? [];
  const selectedProjectId = searchParams.get('project') ?? projects[0]?.id;

  const [status, setStatus] = useState<string>('ALL');
  const [recipient, setRecipient] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const messagesQuery = useQuery({
    queryKey: ['messages', selectedProjectId, status, recipient, fromDate, toDate],
    queryFn: () => {
      const params = new URLSearchParams({ projectId: selectedProjectId ?? '' });
      if (status !== 'ALL') params.set('status', status);
      if (recipient.trim()) params.set('recipient', recipient.trim());
      // Date inputs are local days; the API takes inclusive ISO instants.
      if (fromDate) params.set('from', new Date(`${fromDate}T00:00:00`).toISOString());
      if (toDate) params.set('to', new Date(`${toDate}T23:59:59.999`).toISOString());
      return apiFetch<Message[]>(`/messages?${params.toString()}`);
    },
    enabled: Boolean(selectedProjectId),
    refetchInterval: 10_000,
  });

  const messages = messagesQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Logs</h1>
        <p className="text-sm text-muted-foreground">
          Every message the pipeline accepted, with its delivery timeline. Refreshes every 10
          seconds.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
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
            <CardTitle className="text-base">Status</CardTitle>
          </CardHeader>
          <CardContent>
            <Label htmlFor="status-filter" className="sr-only">
              Status
            </Label>
            <Select
              id="status-filter"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              {STATUSES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </Select>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Recipient</CardTitle>
          </CardHeader>
          <CardContent>
            <Label htmlFor="recipient-filter" className="sr-only">
              Recipient
            </Label>
            <Input
              id="recipient-filter"
              value={recipient}
              onChange={(event) => setRecipient(event.target.value)}
              placeholder="alice@example.com"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">From date</CardTitle>
          </CardHeader>
          <CardContent>
            <Label htmlFor="from-filter" className="sr-only">
              From date
            </Label>
            <Input
              id="from-filter"
              type="date"
              value={fromDate}
              max={toDate || undefined}
              onChange={(event) => setFromDate(event.target.value)}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">To date</CardTitle>
          </CardHeader>
          <CardContent>
            <Label htmlFor="to-filter" className="sr-only">
              To date
            </Label>
            <Input
              id="to-filter"
              type="date"
              value={toDate}
              min={fromDate || undefined}
              onChange={(event) => setToDate(event.target.value)}
            />
          </CardContent>
        </Card>
      </div>

      {fromDate || toDate ? (
        <p className="text-xs text-muted-foreground">
          Showing messages created {fromDate ? `from ${fromDate}` : 'from the beginning'}{' '}
          {toDate ? `to ${toDate}` : 'until now'}.
        </p>
      ) : null}

      <QueryState
        isLoading={projectsQuery.isLoading || messagesQuery.isLoading}
        error={projectsQuery.error ?? messagesQuery.error}
        isEmpty={messages.length === 0}
        emptyMessage="No messages match these filters yet."
      >
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="w-8 px-2 py-2" />
                <th className="px-3 py-2 font-medium">Created</th>
                <th className="px-3 py-2 font-medium">To</th>
                <th className="px-3 py-2 font-medium">Subject</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Template</th>
              </tr>
            </thead>
            <tbody>
              {messages.map((message) => (
                <MessageRow key={message.id} message={message} />
              ))}
            </tbody>
          </table>
        </div>
      </QueryState>

      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <ScrollText className="size-3.5" aria-hidden />
        Delivery status comes from Stalwart webhooks; local recipients are confirmed on queue
        acceptance.
      </p>
    </div>
  );
}

export default function LogsPage(): React.JSX.Element {
  return (
    <Suspense fallback={<div className="h-64 rounded-xl border bg-card" />}>
      <LogsContent />
    </Suspense>
  );
}
