'use client';

import type * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { formatClock, formatDuration, formatLatency } from '@/lib/format';
import type { HealthResult } from '@/lib/types';
import { cn } from '@/lib/utils';

const REFRESH_INTERVAL_MS = 15_000;

async function requestHealth(): Promise<HealthResult> {
  const response = await fetch('/api/health', { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`Health proxy failed with HTTP ${response.status}`);
  }
  return (await response.json()) as HealthResult;
}

function StatusDot({ ok }: { ok: boolean }): React.JSX.Element {
  return (
    <span
      aria-hidden
      className={cn('size-1.5 rounded-full', ok ? 'bg-success' : 'bg-destructive')}
    />
  );
}

export interface HealthPanelProps {
  initial: HealthResult;
}

export function HealthPanel({ initial }: HealthPanelProps): React.JSX.Element {
  const { data, isFetching, refetch, isError } = useQuery<HealthResult>({
    queryKey: ['health'],
    queryFn: requestHealth,
    initialData: initial,
    refetchInterval: REFRESH_INTERVAL_MS,
  });

  const health = data.health;
  const apiStatus = health ? 'ok' : 'unreachable';
  const dbStatus = health ? health.db : 'unknown';

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between space-y-0">
        <div className="space-y-1.5">
          <CardTitle className="text-base">System status</CardTitle>
          <CardDescription>
            Live probe of the control-plane API and its PostgreSQL connection.
          </CardDescription>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void refetch()}
          disabled={isFetching}
          className="shrink-0"
        >
          <RefreshCw className={cn('size-3.5', isFetching && 'animate-spin')} aria-hidden />
          Refresh
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        <p className="text-sm font-medium">{`API: ${apiStatus} · Database: ${dbStatus}`}</p>

        {data.error ? (
          <p className="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {isError ? `Last refresh failed: ${data.error}` : data.error}
          </p>
        ) : null}

        <Separator />

        <dl className="grid gap-3 sm:grid-cols-2">
          <div className="flex items-center justify-between gap-3 text-sm">
            <dt className="text-muted-foreground">Database latency</dt>
            <dd className="font-mono text-xs">{formatLatency(health?.dbLatencyMs ?? null)}</dd>
          </div>
          <div className="flex items-center justify-between gap-3 text-sm">
            <dt className="text-muted-foreground">Process uptime</dt>
            <dd className="font-mono text-xs">{formatDuration(health?.uptimeSeconds ?? 0)}</dd>
          </div>
          <div className="flex items-center justify-between gap-3 text-sm">
            <dt className="text-muted-foreground">API version</dt>
            <dd className="font-mono text-xs">{health?.version ?? '—'}</dd>
          </div>
          <div className="flex items-center justify-between gap-3 text-sm">
            <dt className="text-muted-foreground">Checked at</dt>
            <dd className="font-mono text-xs">{formatClock(data.checkedAt)}</dd>
          </div>
        </dl>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <StatusDot ok={data.ok} />
          {data.ok ? 'All probes green' : 'One or more probes failing'}
          <span className="ml-auto">Auto-refresh every {REFRESH_INTERVAL_MS / 1000}s</span>
        </div>
      </CardContent>
    </Card>
  );
}
