import type * as React from 'react';
import type { Metadata } from 'next';

import { MailWorkspace } from '@/components/mail/mail-workspace';

export const metadata: Metadata = { title: 'Mail' };

export default function MailPage(): React.JSX.Element {
  return <MailWorkspace />;
}
