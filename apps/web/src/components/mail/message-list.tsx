'use client';

import type * as React from 'react';
import type { EmailSummary } from '@samail/contracts';
import { Loader2, Paperclip, RefreshCw, Search, Star } from 'lucide-react';

import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

import { addressLabel, formatRelativeDate, isFlagged, isUnread } from './format';

export interface MessageListProps {
  emails: EmailSummary[];
  total: number;
  isLoading: boolean;
  isFetching: boolean;
  error: string | null;
  search: string;
  onSearchChange: (value: string) => void;
  collapseThreads: boolean;
  onToggleThreads: () => void;
  openId: string | null;
  highlightIndex: number;
  onSelect: (email: EmailSummary, index: number) => void;
  onLoadMore: () => void;
  hasMore: boolean;
  isLoadingMore: boolean;
  onRefresh: () => void;
}

export function MessageList({
  emails,
  total,
  isLoading,
  isFetching,
  error,
  search,
  onSearchChange,
  collapseThreads,
  onToggleThreads,
  openId,
  highlightIndex,
  onSelect,
  onLoadMore,
  hasMore,
  isLoadingMore,
  onRefresh,
}: MessageListProps): React.JSX.Element {
  const countLabel = total === 1 ? '1 message' : `${total} messages`;

  return (
    <section
      aria-label="Message list"
      className="flex h-full w-[380px] shrink-0 flex-col border-r bg-background"
    >
      <div className="shrink-0 border-b px-3 py-2">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            name="search"
            type="search"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search mail"
            aria-label="Search mail"
            className="h-8 pl-8 text-xs"
          />
        </div>
      </div>

      <div className="flex h-9 shrink-0 items-center gap-2 border-b px-3">
        <Button
          variant={collapseThreads ? 'secondary' : 'ghost'}
          size="sm"
          aria-pressed={collapseThreads}
          onClick={onToggleThreads}
          className="h-7 px-2 text-xs"
        >
          Threads
        </Button>
        <span className="truncate text-[11px] text-muted-foreground">{countLabel}</span>
        <Button
          variant="ghost"
          size="icon"
          className="ml-auto size-7"
          aria-label="Refresh"
          onClick={onRefresh}
        >
          <RefreshCw className={cn('size-3.5', isFetching && 'animate-spin')} aria-hidden />
        </Button>
      </div>

      {error ? (
        <div className="p-3">
          <Alert>{error}</Alert>
        </div>
      ) : null}

      <div data-testid="message-list" className="min-h-0 flex-1 overflow-y-auto">
        {isLoading && emails.length === 0 ? (
          <div className="space-y-1 p-2">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="h-16 w-full" />
            ))}
          </div>
        ) : null}

        {!isLoading && emails.length === 0 && !error ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">No messages here.</p>
        ) : null}

        {emails.map((email, index) => {
          const unread = isUnread(email);
          const flagged = isFlagged(email);
          const open = email.id === openId;
          const highlighted = index === highlightIndex;

          return (
            <button
              key={email.id}
              type="button"
              data-testid="message-row"
              data-email-id={email.id}
              onClick={() => onSelect(email, index)}
              aria-current={open ? 'true' : undefined}
              className={cn(
                'flex w-full flex-col gap-0.5 border-b px-3 py-2 text-left transition-colors',
                open ? 'bg-secondary' : highlighted ? 'bg-accent/70' : 'hover:bg-accent/40',
              )}
            >
              <span className="flex items-baseline gap-2">
                <span
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    unread ? 'bg-primary' : 'bg-transparent',
                  )}
                  aria-hidden
                />
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate text-[13px]',
                    unread ? 'font-semibold text-foreground' : 'text-foreground/90',
                  )}
                >
                  {addressLabel(email.from[0])}
                </span>
                {flagged ? (
                  <Star className="size-3 shrink-0 fill-warning text-warning" aria-hidden />
                ) : null}
                <time
                  dateTime={email.receivedAt}
                  className="shrink-0 text-[11px] tabular-nums text-muted-foreground"
                >
                  {formatRelativeDate(email.receivedAt)}
                </time>
              </span>

              <span className="flex items-center gap-1.5 pl-3.5">
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate text-xs',
                    unread ? 'font-medium text-foreground' : 'text-muted-foreground',
                  )}
                >
                  {email.subject.trim().length > 0 ? email.subject : '(no subject)'}
                </span>
                {email.hasAttachment ? (
                  <Paperclip className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                ) : null}
              </span>

              <span className="truncate pl-3.5 text-[11px] text-muted-foreground">
                {email.preview}
              </span>
            </button>
          );
        })}

        <div className="p-3">
          {hasMore ? (
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              onClick={onLoadMore}
              disabled={isLoadingMore}
            >
              {isLoadingMore ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  Loading…
                </>
              ) : (
                `Load more (${emails.length} of ${total})`
              )}
            </Button>
          ) : emails.length > 0 ? (
            <p className="text-center text-[11px] text-muted-foreground">
              End of list · {countLabel}
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
