'use client';

import type * as React from 'react';
import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface CopyButtonProps {
  value: string;
  label?: string;
  className?: string;
}

export function CopyButton({
  value,
  label = 'Copy',
  className,
}: CopyButtonProps): React.JSX.Element {
  const [copied, setCopied] = useState(false);

  async function handleCopy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard access can be blocked (insecure context); fail silently and
      // leave the visible text selectable.
    }
  }

  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => void handleCopy()}
      className={cn('h-7 gap-1.5 px-2 text-xs', className)}
      aria-label={copied ? 'Copied' : label}
    >
      {copied ? (
        <Check className="size-3.5" aria-hidden />
      ) : (
        <Copy className="size-3.5" aria-hidden />
      )}
      {copied ? 'Copied' : label}
    </Button>
  );
}
