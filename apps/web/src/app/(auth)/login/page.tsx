import type * as React from 'react';
import { Suspense } from 'react';
import { redirect } from 'next/navigation';

import { fetchSetupStatus } from '@/lib/api-client';
import { LoginForm } from './login-form';

export const metadata = { title: 'Sign in' };
export const dynamic = 'force-dynamic';

export default async function LoginPage(): Promise<React.JSX.Element> {
  // If the API cannot be reached we still render the form: the submit handler
  // surfaces the real error, which beats a dead-end page.
  const requiresSetup = await fetchSetupStatus()
    .then((status) => status.requiresSetup)
    .catch(() => false);

  if (requiresSetup) {
    redirect('/setup');
  }

  return (
    <Suspense fallback={<div className="h-64 rounded-xl border bg-card" />}>
      <LoginForm />
    </Suspense>
  );
}
