import type * as React from 'react';
import { redirect } from 'next/navigation';

import { fetchSetupStatus } from '@/lib/api-client';
import { SetupForm } from './setup-form';

export const metadata = { title: 'Setup' };
export const dynamic = 'force-dynamic';

export default async function SetupPage(): Promise<React.JSX.Element> {
  // A failed probe must not hide the form; the API rejects a second setup with
  // 409 and the form surfaces that message.
  const status = await fetchSetupStatus().catch(() => null);

  if (status && !status.requiresSetup) {
    redirect('/login');
  }

  return <SetupForm requiresSetupToken={status?.requiresSetupToken ?? false} />;
}
