'use client';

import type * as React from 'react';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ScrollText, ShieldAlert } from 'lucide-react';
import type { AuditEvent } from '@samail/contracts';

import { QueryState } from '@/components/query-state';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFetch, ApiRequestError } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';

const AUDIT_LIMIT = 100;

function RestrictedState(): React.JSX.Element {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-10 text-center">
      <ShieldAlert className="size-5 text-muted-foreground" aria-hidden />
      <p className="text-sm font-medium">Audit log is restricted</p>
      <p className="max-w-md text-sm text-muted-foreground">
        Only superadmins can read privileged actions. Ask an owner to grant your account the
        SUPERADMIN role, then reload this page.
      </p>
    </div>
  );
}

export default function AuditPage(): React.JSX.Element {
  const { user } = useAuth();
  const isSuperadmin = user?.role === 'SUPERADMIN';
  const [action, setAction] = useState('');
  const filter = action.trim();

  const auditQuery = useQuery({
    queryKey: ['audit', filter],
    queryFn: () => {
      const params = new URLSearchParams({ limit: String(AUDIT_LIMIT) });
      if (filter) params.set('action', filter);
      return apiFetch<AuditEvent[]>(`/audit?${params.toString()}`);
    },
    enabled: isSuperadmin,
  });

  const forbidden = auditQuery.error instanceof ApiRequestError && auditQuery.error.status === 403;
  const events = auditQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Audit log</h1>
        <p className="text-sm text-muted-foreground">
          Privileged actions recorded by the control plane, newest first. Superadmin only.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filter</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="max-w-sm space-y-1.5">
            <Label htmlFor="audit-action">Action</Label>
            <Input
              id="audit-action"
              value={action}
              onChange={(event) => setAction(event.target.value)}
              placeholder="webhook"
              autoComplete="off"
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Substring match on the action name, for example{' '}
            <span className="font-mono">user.login</span> or{' '}
            <span className="font-mono">webhook</span>. Up to {AUDIT_LIMIT} events are returned.
          </p>
        </CardContent>
      </Card>

      {!isSuperadmin || forbidden ? (
        <RestrictedState />
      ) : (
        <QueryState
          isLoading={auditQuery.isLoading}
          error={auditQuery.error}
          isEmpty={events.length === 0}
          emptyMessage={
            filter ? 'No audit events match this action filter.' : 'No audit events recorded yet.'
          }
        >
          <div className="overflow-x-auto rounded-md border bg-card">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Time</th>
                  <th className="px-3 py-2 font-medium">Actor</th>
                  <th className="px-3 py-2 font-medium">Action</th>
                  <th className="px-3 py-2 font-medium">Target</th>
                  <th className="px-3 py-2 font-medium">Project</th>
                  <th className="px-3 py-2 font-medium">IP</th>
                </tr>
              </thead>
              <tbody>
                {events.map((event) => (
                  <tr key={event.id} data-testid="audit-row" className="border-t align-top">
                    <td
                      className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground"
                      title={new Date(event.createdAt).toLocaleString()}
                    >
                      <time dateTime={event.createdAt}>{formatRelativeTime(event.createdAt)}</time>
                    </td>
                    <td className="px-3 py-2 text-xs">{event.actorEmail ?? 'system'}</td>
                    <td className="px-3 py-2">
                      <code className="font-mono text-xs">{event.action}</code>
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {event.targetType ? (
                        <span className="font-mono">
                          {event.targetType}
                          {event.targetId ? `:${event.targetId.slice(0, 8)}…` : ''}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">
                      {event.projectId ? `${event.projectId.slice(0, 8)}…` : '—'}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">
                      {event.ip ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </QueryState>
      )}

      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <ScrollText className="size-3.5" aria-hidden />
        Failed requests are audited too; the actor is the signed-in user that made them.
      </p>
    </div>
  );
}
