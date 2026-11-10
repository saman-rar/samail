import type * as React from 'react';
import { Mail } from 'lucide-react';

export default function AuthLayout({
  children,
}: Readonly<{ children: React.ReactNode }>): React.JSX.Element {
  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 px-4 py-10">
      <div className="w-full max-w-sm space-y-8">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
            <Mail className="size-5" aria-hidden />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-semibold tracking-tight">Mailstack</h1>
            <p className="text-sm text-muted-foreground">Self-hosted mail platform</p>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}
