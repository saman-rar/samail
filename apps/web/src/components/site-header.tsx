'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ChevronRight, LogOut } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { PUBLIC_API_BASE_URL } from '@/lib/env';
import { findNavItem } from '@/lib/navigation';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';

export function SiteHeader(): React.JSX.Element {
  const pathname = usePathname();
  const current = findNavItem(pathname);
  const { user, logout } = useAuth();
  const router = useRouter();

  async function handleLogout(): Promise<void> {
    await logout();
    router.replace('/login');
  }

  return (
    <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b bg-background/85 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/70 sm:px-6 lg:px-8">
      <div className="flex items-center gap-2 lg:hidden">
        <span className="text-sm font-semibold tracking-tight">Mailstack</span>
        <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
        <span className="text-sm text-muted-foreground">{current?.title ?? 'Overview'}</span>
      </div>

      <nav aria-label="Breadcrumb" className="hidden items-center gap-2 text-sm lg:flex">
        <span className="text-muted-foreground">Control plane</span>
        <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
        <span className="font-medium">{current?.title ?? 'Overview'}</span>
      </nav>

      <div className="ml-auto flex items-center gap-2">
        <Badge variant="outline" className="hidden font-mono text-[11px] sm:inline-flex">
          {process.env.NODE_ENV}
        </Badge>
        <Link
          href={`${PUBLIC_API_BASE_URL}/api/docs`}
          target="_blank"
          rel="noreferrer"
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'sm' }),
            'hidden text-muted-foreground sm:inline-flex',
          )}
        >
          API docs
          <ChevronRight className="size-3.5 -rotate-45" aria-hidden />
        </Link>

        {user ? (
          <div className="flex items-center gap-2 border-l pl-2">
            <span className="hidden max-w-[180px] truncate text-xs text-muted-foreground sm:inline">
              {user.email}
            </span>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => void handleLogout()}
              aria-label="Sign out"
            >
              <LogOut className="size-4" aria-hidden />
            </Button>
          </div>
        ) : null}
      </div>
    </header>
  );
}
