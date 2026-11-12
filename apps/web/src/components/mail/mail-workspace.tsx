'use client';

import type * as React from 'react';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type { EmailAttachment, EmailDetail, EmailSummary } from '@samail/contracts';

import {
  MAIL_PAGE_SIZE,
  MailApiError,
  clearMailSession,
  connectMailSocket,
  destroyEmail,
  downloadAttachment,
  fetchEmail,
  fetchEmails,
  fetchFolders,
  getMailSessionSnapshot,
  getServerMailSessionSnapshot,
  subscribeMailSession,
  updateEmail,
} from '@/lib/mail-client';

import { ComposePane } from './compose-pane';
import { FolderSidebar } from './folder-sidebar';
import { MessageList } from './message-list';
import { ReadingPane } from './reading-pane';
import type { ComposeInit, ComposeKind } from './format';
import { buildComposeInit, describeError, isFlagged, isUnread } from './format';
import { useDebouncedValue } from './hooks';

const subscribeToNothing = (): (() => void) => () => undefined;
const clientSnapshot = (): boolean => true;
const serverSnapshot = (): boolean => false;

export function MailWorkspace(): React.JSX.Element {
  const router = useRouter();
  const queryClient = useQueryClient();

  const session = useSyncExternalStore(
    subscribeMailSession,
    getMailSessionSnapshot,
    getServerMailSessionSnapshot,
  );
  // False during SSR and hydration, true once the browser snapshot is live.
  const isHydrated = useSyncExternalStore(subscribeToNothing, clientSnapshot, serverSnapshot);

  const [folderId, setFolderId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [collapseThreads, setCollapseThreads] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [compose, setCompose] = useState<ComposeInit | null>(null);
  const [composeKey, setComposeKey] = useState(0);
  const [socketConnected, setSocketConnected] = useState(false);

  const debouncedSearch = useDebouncedValue(search.trim(), 300);

  useEffect(() => {
    if (isHydrated && !session) {
      router.replace('/mail/login');
    }
  }, [isHydrated, session, router]);

  const mailboxId = session?.mailbox.id ?? '';
  const token = session?.token ?? '';

  const foldersQuery = useQuery({
    queryKey: ['mail', 'folders', mailboxId],
    queryFn: () => fetchFolders(token, mailboxId),
    enabled: Boolean(session),
    // Push is authoritative; without it, poll so counts and arrivals still update.
    refetchInterval: socketConnected ? false : 10_000,
  });

  const folders = foldersQuery.data ?? [];
  const explicitFolder = folderId ? folders.find((folder) => folder.id === folderId) : undefined;
  const activeFolder =
    explicitFolder ?? folders.find((folder) => folder.role === 'inbox') ?? folders[0] ?? null;
  const activeFolderId = activeFolder?.id ?? null;

  const emailsQuery = useInfiniteQuery({
    queryKey: ['mail', 'emails', mailboxId, activeFolderId, debouncedSearch, collapseThreads],
    queryFn: ({ pageParam }) =>
      fetchEmails(token, {
        mailboxId,
        ...(activeFolderId ? { folderId: activeFolderId } : {}),
        ...(debouncedSearch ? { text: debouncedSearch } : {}),
        page: pageParam,
        limit: MAIL_PAGE_SIZE,
        collapseThreads,
      }),
    initialPageParam: 1,
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((count, page) => count + page.emails.length, 0);
      return loaded < lastPage.total ? allPages.length + 1 : undefined;
    },
    enabled: Boolean(session && activeFolderId),
  });

  const emails = useMemo(
    () => emailsQuery.data?.pages.flatMap((page) => page.emails) ?? [],
    [emailsQuery.data],
  );
  const total = emailsQuery.data?.pages[0]?.total ?? 0;

  const detailQuery = useQuery({
    queryKey: ['mail', 'email', mailboxId, openId],
    queryFn: () => fetchEmail(token, mailboxId, openId ?? ''),
    enabled: Boolean(session && openId),
  });
  const email = detailQuery.data ?? null;

  const safeIndex =
    emails.length === 0 ? -1 : Math.min(Math.max(highlightIndex, 0), emails.length - 1);
  const highlighted = safeIndex >= 0 ? emails[safeIndex] : undefined;

  // A push notification means server state moved; refetch folders, list and detail.
  useEffect(() => {
    if (!session) return;
    return connectMailSocket(session.token, {
      onMail: (event) => {
        if (event.mailboxId !== session.mailbox.id) return;
        if (event.type === 'stateChange' || event.type === 'unread' || event.type === 'newMail') {
          void queryClient.invalidateQueries({ queryKey: ['mail'] });
        }
      },
      onConnectionChange: setSocketConnected,
    });
  }, [session, queryClient]);

  useEffect(() => {
    const failure = foldersQuery.error ?? emailsQuery.error ?? detailQuery.error;
    if (failure instanceof MailApiError && failure.status === 401) {
      clearMailSession();
      router.replace('/mail/login');
    }
  }, [foldersQuery.error, emailsQuery.error, detailQuery.error, router]);

  useEffect(() => {
    if (safeIndex < 0) return;
    const rows = document.querySelectorAll<HTMLElement>('[data-testid="message-row"]');
    rows[safeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [safeIndex, emails.length]);

  const refreshMail = useCallback(async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: ['mail'] });
  }, [queryClient]);

  const runAction = useCallback(async (action: () => Promise<void>): Promise<void> => {
    setActionError(null);
    setPending(true);
    try {
      await action();
    } catch (caught) {
      setActionError(describeError(caught, 'The action could not be completed'));
    } finally {
      setPending(false);
    }
  }, []);

  const openEmail = useCallback(
    (target: EmailSummary): void => {
      setOpenId(target.id);
      if (!isUnread(target)) return;
      void runAction(async () => {
        await updateEmail(token, mailboxId, target.id, { seen: true });
        await refreshMail();
      });
    },
    [token, mailboxId, refreshMail, runAction],
  );

  const startCompose = useCallback((init: ComposeInit): void => {
    setCompose(init);
    setComposeKey((current) => current + 1);
  }, []);

  const composeFrom = useCallback(
    (kind: ComposeKind, source: EmailDetail | null): void => {
      startCompose(buildComposeInit(kind, source, session?.mailbox.email ?? ''));
    },
    [startCompose, session],
  );

  const trashFolder = folders.find((folder) => folder.role === 'trash') ?? null;
  const inTrash = activeFolder?.role === 'trash';

  const handleDelete = useCallback((): void => {
    const targetId = openId ?? highlighted?.id;
    if (!targetId) return;

    // Deleting inside Trash is permanent, so it needs an explicit confirmation;
    // everywhere else the same button only moves the message to Trash.
    if (
      activeFolder?.role === 'trash' &&
      !window.confirm('Delete this message permanently? This cannot be undone.')
    ) {
      return;
    }

    void runAction(async () => {
      if (activeFolder?.role === 'trash') {
        await destroyEmail(token, mailboxId, targetId);
      } else if (trashFolder) {
        await updateEmail(token, mailboxId, targetId, { mailboxId: trashFolder.id });
      } else {
        throw new Error('No Trash folder is available for this mailbox.');
      }
      if (openId === targetId) setOpenId(null);
      await refreshMail();
    });
  }, [openId, highlighted, activeFolder, trashFolder, token, mailboxId, refreshMail, runAction]);

  useEffect(() => {
    function isEditing(target: EventTarget | null): boolean {
      if (!(target instanceof HTMLElement)) return false;
      if (target.isContentEditable) return true;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    }

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        if (compose) {
          event.preventDefault();
          setCompose(null);
        }
        return;
      }

      if (compose) return;
      if (isEditing(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;

      switch (event.key) {
        case 'j':
          if (emails.length === 0) return;
          event.preventDefault();
          setHighlightIndex((current) => Math.min(Math.max(current, 0) + 1, emails.length - 1));
          break;
        case 'k':
          if (emails.length === 0) return;
          event.preventDefault();
          setHighlightIndex((current) => Math.max(current - 1, 0));
          break;
        case 'Enter':
          if (!highlighted) return;
          event.preventDefault();
          openEmail(highlighted);
          break;
        case 'r':
          if (!email) return;
          event.preventDefault();
          composeFrom('reply', email);
          break;
        case 'c':
          event.preventDefault();
          composeFrom('new', null);
          break;
        case 'Delete':
          event.preventDefault();
          handleDelete();
          break;
        default:
          break;
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [compose, emails.length, highlighted, openEmail, email, composeFrom, handleDelete]);

  if (!isHydrated || !session) {
    return (
      <div className="flex h-screen items-center justify-center bg-background text-sm text-muted-foreground">
        {isHydrated ? 'Redirecting to mailbox sign-in…' : 'Loading mailbox…'}
      </div>
    );
  }

  function resetSelection(): void {
    setHighlightIndex(0);
    setOpenId(null);
  }

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <FolderSidebar
        mailbox={session.mailbox}
        folders={folders}
        activeFolderId={activeFolderId}
        isLoading={foldersQuery.isLoading}
        error={
          foldersQuery.error
            ? describeError(foldersQuery.error, 'Could not load the folders')
            : null
        }
        onSelectFolder={(nextFolderId) => {
          resetSelection();
          setFolderId(nextFolderId);
        }}
        onCompose={() => composeFrom('new', null)}
        onSignOut={() => {
          clearMailSession();
          router.replace('/mail/login');
        }}
      />

      <MessageList
        emails={emails}
        total={total}
        isLoading={emailsQuery.isLoading}
        isFetching={emailsQuery.isFetching || foldersQuery.isFetching}
        error={
          emailsQuery.error ? describeError(emailsQuery.error, 'Could not load the messages') : null
        }
        search={search}
        onSearchChange={(value) => {
          resetSelection();
          setSearch(value);
        }}
        collapseThreads={collapseThreads}
        onToggleThreads={() => {
          resetSelection();
          setCollapseThreads((current) => !current);
        }}
        openId={openId}
        highlightIndex={safeIndex}
        onSelect={(selected, index) => {
          setHighlightIndex(index);
          openEmail(selected);
        }}
        onLoadMore={() => void emailsQuery.fetchNextPage()}
        hasMore={emailsQuery.hasNextPage ?? false}
        isLoadingMore={emailsQuery.isFetchingNextPage}
        onRefresh={() => void refreshMail()}
      />

      <ReadingPane
        email={email}
        folders={folders}
        isLoading={detailQuery.isLoading}
        error={
          detailQuery.error ? describeError(detailQuery.error, 'Could not load the message') : null
        }
        actionError={actionError}
        isMutating={pending}
        inTrash={inTrash}
        onReply={() => composeFrom('reply', email)}
        onReplyAll={() => composeFrom('replyAll', email)}
        onForward={() => composeFrom('forward', email)}
        onToggleSeen={() => {
          if (!email) return;
          void runAction(async () => {
            await updateEmail(token, mailboxId, email.id, { seen: isUnread(email) });
            await refreshMail();
          });
        }}
        onToggleFlag={() => {
          if (!email) return;
          void runAction(async () => {
            await updateEmail(token, mailboxId, email.id, { flagged: !isFlagged(email) });
            await refreshMail();
          });
        }}
        onMove={(targetFolderId) => {
          if (!email) return;
          void runAction(async () => {
            await updateEmail(token, mailboxId, email.id, { mailboxId: targetFolderId });
            setOpenId(null);
            await refreshMail();
          });
        }}
        onDelete={handleDelete}
        onRefresh={() => void refreshMail()}
        onDownload={(attachment: EmailAttachment) => {
          void runAction(async () => {
            await downloadAttachment(token, mailboxId, attachment);
          });
        }}
      />

      {compose ? (
        <ComposePane
          key={composeKey}
          token={token}
          mailboxId={mailboxId}
          init={compose}
          onClose={() => setCompose(null)}
          onSent={() => {
            setCompose(null);
            void refreshMail();
          }}
        />
      ) : null}
    </div>
  );
}
