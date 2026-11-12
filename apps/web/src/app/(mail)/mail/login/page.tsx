import type * as React from 'react';
import type { Metadata } from 'next';

import { MailLoginForm } from '@/components/mail/mail-login-form';

export const metadata: Metadata = { title: 'Mail sign in' };

export default function MailLoginPage(): React.JSX.Element {
  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/30 px-4 py-10">
      <MailLoginForm />
    </main>
  );
}
