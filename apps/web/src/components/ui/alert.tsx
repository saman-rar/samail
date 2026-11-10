import type * as React from 'react';

import { cn } from '@/lib/utils';

function Alert({
  variant = 'error',
  className,
  children,
}: {
  variant?: 'error' | 'info';
  className?: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <div
      role={variant === 'error' ? 'alert' : 'status'}
      className={cn(
        'rounded-md border px-3 py-2 text-sm',
        variant === 'error'
          ? 'border-destructive/30 bg-destructive/5 text-destructive'
          : 'border-border bg-muted/50 text-muted-foreground',
        className,
      )}
    >
      {children}
    </div>
  );
}

export { Alert };
