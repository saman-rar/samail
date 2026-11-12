'use client';

import type * as React from 'react';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Ban, Inbox, MailCheck, Send } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Project, StatsOverview } from '@samail/contracts';

import { ProjectPicker } from '@/components/project-picker';
import { QueryState } from '@/components/query-state';
import { Card, CardContent } from '@/components/ui/card';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

const WINDOW_HOURS = 24;

const HOUR_FORMAT = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
  hour12: false,
});

const SEGMENTS = [
  { key: 'delivered', label: 'Delivered', className: 'bg-success' },
  { key: 'sent', label: 'Sent', className: 'bg-primary' },
  { key: 'queued', label: 'Queued', className: 'bg-muted-foreground/25' },
  { key: 'bounced', label: 'Bounced', className: 'bg-destructive' },
  { key: 'failed', label: 'Failed', className: 'bg-warning' },
] as const;

type StatsPoint = StatsOverview['series'][number];

function formatHour(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return '—';
  return HOUR_FORMAT.format(date);
}

function hourTotal(point: StatsPoint): number {
  return point.queued + point.sent + point.delivered + point.bounced + point.failed;
}

function Metric({
  label,
  value,
  hint,
  icon: Icon,
  testId,
}: {
  label: string;
  value: number;
  hint: string;
  icon: LucideIcon;
  testId?: string;
}): React.JSX.Element {
  return (
    <Card>
      <CardContent className="space-y-1 p-5">
        <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          <Icon className="size-3.5" aria-hidden />
          {label}
        </div>
        <div className="text-2xl font-semibold leading-tight tabular-nums" data-testid={testId}>
          {value.toLocaleString()}
        </div>
        <div className="text-xs text-muted-foreground">{hint}</div>
      </CardContent>
    </Card>
  );
}

function HourBars({ series }: { series: StatsOverview['series'] }): React.JSX.Element {
  const peak = series.reduce((max, point) => Math.max(max, hourTotal(point)), 0);
  const first = series[0];
  const last = series[series.length - 1];

  return (
    <div className="space-y-2">
      <div className="flex h-32 items-end gap-1">
        {series.map((point) => {
          const total = hourTotal(point);
          const height = peak === 0 ? 0 : Math.max(3, Math.round((total / peak) * 100));

          return (
            <div
              key={point.hour}
              className="flex h-full flex-1 flex-col justify-end"
              title={`${formatHour(point.hour)} UTC · queued ${point.queued} · sent ${point.sent} · delivered ${point.delivered} · bounced ${point.bounced} · failed ${point.failed}`}
            >
              <div
                className="flex w-full flex-col-reverse overflow-hidden rounded-t-sm"
                style={{ height: `${height}%` }}
              >
                {SEGMENTS.map((segment) => (
                  <div
                    key={segment.key}
                    className={cn('w-full', segment.className)}
                    style={{ flexGrow: point[segment.key] }}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex justify-between text-[10px] text-muted-foreground">
        <span>{first ? formatHour(first.hour) : '—'}</span>
        <span>{last ? formatHour(last.hour) : '—'}</span>
      </div>
    </div>
  );
}

export function StatsPanel(): React.JSX.Element {
  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => apiFetch<Project[]>('/projects'),
  });
  const projects = projectsQuery.data ?? [];

  const [projectId, setProjectId] = useState<string | null>(null);
  const selectedProjectId = projectId ?? projects[0]?.id;
  const selectedProject = projects.find((project) => project.id === selectedProjectId);

  const statsQuery = useQuery({
    queryKey: ['stats-overview', selectedProjectId, WINDOW_HOURS],
    queryFn: () =>
      apiFetch<StatsOverview>(
        `/stats/overview?projectId=${selectedProjectId ?? ''}&hours=${WINDOW_HOURS}`,
      ),
    enabled: Boolean(selectedProjectId),
  });

  const stats = statsQuery.data;
  const totals = stats?.totals;
  const traffic = totals
    ? totals.queued +
      totals.sent +
      totals.delivered +
      totals.bounced +
      totals.failed +
      totals.inbound
    : 0;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base font-semibold tracking-tight">Last 24 hours</h2>
          <p className="text-sm text-muted-foreground">
            Message outcomes per hour for{' '}
            {selectedProject ? selectedProject.name : 'the selected project'} (UTC buckets).
          </p>
        </div>
        <div className="w-full max-w-[220px]">
          <ProjectPicker projects={projects} value={selectedProjectId} onChange={setProjectId} />
        </div>
      </div>

      <QueryState
        isLoading={projectsQuery.isLoading || statsQuery.isLoading}
        error={projectsQuery.error ?? statsQuery.error}
        isEmpty={projects.length === 0}
        emptyMessage="Create a project to see message traffic here."
      >
        {stats && totals ? (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <Metric
                label="Sent"
                value={totals.sent + totals.delivered}
                hint="accepted or delivered by the API"
                icon={Send}
                testId="stats-total-sent"
              />
              <Metric
                label="Delivered"
                value={totals.delivered}
                hint="confirmed by the receiving server"
                icon={MailCheck}
              />
              <Metric
                label="Bounced"
                value={totals.bounced}
                hint="rejected after acceptance"
                icon={Ban}
              />
              <Metric
                label="Inbound"
                value={totals.inbound}
                hint="received by your mailboxes"
                icon={Inbox}
              />
            </div>

            <Card>
              <CardContent className="space-y-3 p-5">
                <div data-testid="stats-bars" className="rounded-md border p-3">
                  {traffic === 0 ? (
                    <p className="py-8 text-center text-sm text-muted-foreground">
                      No traffic in the last {WINDOW_HOURS} hours.
                    </p>
                  ) : (
                    <HourBars series={stats.series} />
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                  {SEGMENTS.map((segment) => (
                    <span key={segment.key} className="flex items-center gap-1.5">
                      <span className={cn('size-2 rounded-sm', segment.className)} />
                      {segment.label}
                    </span>
                  ))}
                  <span className="ml-auto font-mono">
                    {formatHour(stats.from)} – {formatHour(stats.to)} UTC
                  </span>
                </div>
              </CardContent>
            </Card>
          </div>
        ) : null}
      </QueryState>
    </section>
  );
}
