import type * as React from 'react';

import { AppSidebar, MobileNav } from '@/components/app-sidebar';
import { AuthGate } from '@/components/auth-gate';
import { SiteHeader } from '@/components/site-header';

export default function DashboardLayout({
  children,
}: Readonly<{ children: React.ReactNode }>): React.JSX.Element {
  return (
    <AuthGate>
      <div className="flex min-h-screen">
        <AppSidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <SiteHeader />
          <MobileNav />
          <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
            {children}
          </main>
        </div>
      </div>
    </AuthGate>
  );
}
