'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Mail } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { NAV_SECTIONS, SETTINGS_ITEM } from '@/lib/navigation';
import type { NavItem } from '@/lib/navigation';
import { cn } from '@/lib/utils';
import { BUILD_PHASE, MAILSTACK_VERSION } from '@/lib/version';

const ROW_BASE =
  'group flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition-colors';

function NavRow({ item, active }: { item: NavItem; active: boolean }): React.JSX.Element {
  const Icon = item.icon;

  if (item.phase !== undefined) {
    return (
      <span
        aria-disabled="true"
        title={`Available in phase ${item.phase}`}
        className={cn(ROW_BASE, 'cursor-not-allowed text-muted-foreground/60')}
      >
        <Icon className="size-4 shrink-0" aria-hidden />
        <span className="truncate">{item.title}</span>
        <Badge variant="muted" className="ml-auto px-1.5 py-0 text-[10px] font-normal">
          Soon
        </Badge>
      </span>
    );
  }

  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        ROW_BASE,
        active
          ? 'bg-secondary font-medium text-foreground'
          : 'text-muted-foreground hover:bg-accent hover:text-foreground',
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      <span className="truncate">{item.title}</span>
    </Link>
  );
}

export function AppSidebar(): React.JSX.Element {
  const pathname = usePathname();

  return (
    <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r bg-card lg:flex">
      <div className="flex h-14 items-center gap-2.5 border-b px-5">
        <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <Mail className="size-4" aria-hidden />
        </div>
        <div className="leading-tight">
          <div className="text-sm font-semibold tracking-tight">Mailstack</div>
          <div className="text-[11px] text-muted-foreground">Self-hosted mail platform</div>
        </div>
      </div>

      <nav aria-label="Main" className="flex-1 space-y-6 overflow-y-auto px-3 py-4">
        {NAV_SECTIONS.map((section) => (
          <div key={section.title} className="space-y-1">
            <div className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70">
              {section.title}
            </div>
            {section.items.map((item) => (
              <NavRow key={item.href} item={item} active={pathname === item.href} />
            ))}
          </div>
        ))}
      </nav>

      <div className="space-y-1 border-t p-3">
        <NavRow item={SETTINGS_ITEM} active={pathname === SETTINGS_ITEM.href} />
        <div className="flex items-center justify-between px-2.5 pt-2 text-[11px] text-muted-foreground">
          <span>{BUILD_PHASE}</span>
          <span className="font-mono">v{MAILSTACK_VERSION}</span>
        </div>
      </div>
    </aside>
  );
}

export function MobileNav(): React.JSX.Element {
  const pathname = usePathname();

  return (
    <div className="border-b bg-card lg:hidden">
      <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-3 py-2">
        {NAV_SECTIONS.flatMap((section) => section.items).map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href;
          const disabled = item.phase !== undefined;

          return disabled ? (
            <span
              key={item.href}
              aria-disabled="true"
              className="flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs text-muted-foreground/60"
            >
              <Icon className="size-3.5" aria-hidden />
              {item.title}
            </span>
          ) : (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors',
                active
                  ? 'bg-secondary font-medium text-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              <Icon className="size-3.5" aria-hidden />
              {item.title}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
