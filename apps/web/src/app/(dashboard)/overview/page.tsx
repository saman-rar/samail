import type * as React from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Activity,
  Check,
  Circle,
  Database,
  Gauge,
  PackageCheck,
  Server,
  Terminal,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import { CopyButton } from '@/components/copy-button';
import { HealthPanel } from '@/components/overview/health-panel';
import { StatsPanel } from '@/components/overview/stats-panel';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { fetchHealth } from '@/lib/api';
import { PUBLIC_API_BASE_URL } from '@/lib/env';
import { formatDuration, formatLatency } from '@/lib/format';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Overview' };

// Always probe at request time; the dashboard must never show a cached status.
export const dynamic = 'force-dynamic';

const TONE_CLASSES = {
  success: 'bg-success/10 text-success',
  danger: 'bg-destructive/10 text-destructive',
  neutral: 'bg-muted text-muted-foreground',
} as const;

type Tone = keyof typeof TONE_CLASSES;

interface StatCardProps {
  label: string;
  value: string;
  hint: string;
  icon: LucideIcon;
  tone?: Tone;
}

function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = 'neutral',
}: StatCardProps): React.JSX.Element {
  return (
    <Card>
      <CardContent className="flex items-start gap-3 p-5">
        <div
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-lg',
            TONE_CLASSES[tone],
          )}
        >
          <Icon className="size-4" aria-hidden />
        </div>
        <div className="min-w-0 space-y-0.5">
          <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            {label}
          </div>
          <div className="truncate text-lg font-semibold leading-tight">{value}</div>
          <div className="truncate text-xs text-muted-foreground">{hint}</div>
        </div>
      </CardContent>
    </Card>
  );
}

interface Step {
  title: string;
  body: string;
  status: 'ready' | 'planned';
  badge: string;
  href?: string;
}

const STEPS: Step[] = [
  {
    title: 'Start the local infrastructure',
    body: 'PostgreSQL, Redis and Stalwart Mail Server via Docker Compose.',
    status: 'ready',
    badge: 'Ready',
  },
  {
    title: 'Create your first project',
    body: 'Projects own domains, mailboxes, API keys and templates.',
    status: 'ready',
    badge: 'Ready',
    href: '/projects',
  },
  {
    title: 'Add a domain and verify DNS',
    body: 'MX, SPF, DKIM and DMARC records with live lookups.',
    status: 'ready',
    badge: 'Ready',
    href: '/domains',
  },
  {
    title: 'Create a mailbox',
    body: 'Real IMAP/SMTP accounts for Thunderbird and mobile clients.',
    status: 'ready',
    badge: 'Ready',
    href: '/mailboxes',
  },
  {
    title: 'Send a transactional email',
    body: 'REST API and TypeScript SDK with templates, retries and delivery events.',
    status: 'ready',
    badge: 'Ready',
  },
];

const PACKAGES = [
  {
    name: '@samail/api',
    description: 'NestJS + Fastify control plane, OpenAPI docs and health probes.',
  },
  {
    name: '@samail/contracts',
    description: 'Zod schemas shared by the API, dashboard and SDK.',
  },
  {
    name: '@samail/sdk',
    description: 'Typed client, x-api-key transport and stable error codes.',
  },
  {
    name: '@samail/templates',
    description: 'react-email base layout, OTP and notification templates.',
  },
];

export default async function OverviewPage(): Promise<React.JSX.Element> {
  const result = await fetchHealth();
  const health = result.health;
  const apiUp = health !== null;
  const dbOk = health?.db === 'ok';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">Overview</h1>
          <p className="text-sm text-muted-foreground">
            Control-plane status for your self-hosted mail platform.
          </p>
        </div>
        <Badge variant={apiUp && dbOk ? 'success' : 'destructive'} className="font-mono">
          {`API: ${health ? health.status : 'unreachable'}`}
        </Badge>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="API"
          value={health ? health.status : 'unreachable'}
          hint={PUBLIC_API_BASE_URL}
          icon={Server}
          tone={apiUp ? 'success' : 'danger'}
        />
        <StatCard
          label="Database"
          value={health ? health.db : 'unknown'}
          hint={`PostgreSQL · ${formatLatency(health?.dbLatencyMs ?? null)}`}
          icon={Database}
          tone={dbOk ? 'success' : 'danger'}
        />
        <StatCard
          label="Uptime"
          value={formatDuration(health?.uptimeSeconds ?? 0)}
          hint="Current API process"
          icon={Activity}
          tone="neutral"
        />
        <StatCard
          label="Version"
          value={health?.version ?? '—'}
          hint="Phase 1 scaffold"
          icon={Gauge}
          tone="neutral"
        />
      </div>

      <StatsPanel />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <HealthPanel initial={result} />
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Next steps</CardTitle>
            <CardDescription>What to do once the stack is running.</CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="space-y-4">
              {STEPS.map((step, index) => (
                <li key={step.title} className="flex gap-3">
                  <div
                    className={cn(
                      'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-medium',
                      step.status === 'ready'
                        ? 'border-success/30 bg-success/10 text-success'
                        : 'text-muted-foreground',
                    )}
                  >
                    {step.status === 'ready' ? (
                      <Check className="size-3" aria-hidden />
                    ) : (
                      <span>{index + 1}</span>
                    )}
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {step.href ? (
                        <Link
                          href={step.href}
                          className="text-sm font-medium underline-offset-2 hover:underline"
                        >
                          {step.title}
                        </Link>
                      ) : (
                        <span className="text-sm font-medium">{step.title}</span>
                      )}
                      <Badge
                        variant={step.status === 'ready' ? 'success' : 'muted'}
                        className="text-[10px]"
                      >
                        {step.badge}
                      </Badge>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">{step.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">API endpoint</CardTitle>
            <CardDescription>
              <code className="font-mono text-xs">/health</code> is unprefixed for probes; every
              other route lives under <code className="font-mono text-xs">/api/v1</code>.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2">
              <code className="truncate font-mono text-xs">{`${PUBLIC_API_BASE_URL}/health`}</code>
              <CopyButton value={`${PUBLIC_API_BASE_URL}/health`} label="URL" />
            </div>
            <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2">
              <code className="truncate font-mono text-xs">{`curl -s ${PUBLIC_API_BASE_URL}/health`}</code>
              <CopyButton value={`curl -s ${PUBLIC_API_BASE_URL}/health`} label="cURL" />
            </div>
            <Separator />
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Terminal className="size-3.5" aria-hidden />
              <span>OpenAPI reference</span>
              <Link
                href={`${PUBLIC_API_BASE_URL}/api/docs`}
                target="_blank"
                rel="noreferrer"
                className="ml-auto font-mono text-foreground underline underline-offset-2 hover:text-primary"
              >
                /api/docs
              </Link>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">In this build</CardTitle>
            <CardDescription>Workspace packages compiled and tested together.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-3">
              {PACKAGES.map((pkg) => (
                <li key={pkg.name} className="flex items-start gap-3">
                  <div className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border border-success/30 bg-success/10 text-success">
                    <Check className="size-3" aria-hidden />
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-mono text-xs font-medium">{pkg.name}</div>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {pkg.description}
                    </p>
                  </div>
                  <PackageCheck
                    className="ml-auto size-4 shrink-0 text-muted-foreground/50"
                    aria-hidden
                  />
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Circle className="size-2 fill-current text-muted-foreground/40" aria-hidden />
        Phase 3: transactional sending, templates, OTP, notifications, API keys and delivery logs
        are live; webmail arrives in phase 4.
      </p>
    </div>
  );
}
