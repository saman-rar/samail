'use client';

import type * as React from 'react';
import type { Folder } from '@samail/contracts';
import {
  AlertOctagon,
  Archive,
  FileText,
  Folder as FolderIcon,
  Inbox,
  LogOut,
  Mail,
  PenLine,
  Send,
  Trash2,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import type { MailboxIdentity } from '@/lib/mail-client';
import { cn } from '@/lib/utils';

const ROLE_ICONS: Record<string, LucideIcon> = {
  inbox: Inbox,
  sent: Send,
  drafts: FileText,
  trash: Trash2,
  junk: AlertOctagon,
  archive: Archive,
};

function iconForRole(role: string | null): LucideIcon {
  if (!role) return FolderIcon;
  return ROLE_ICONS[role] ?? FolderIcon;
}

function sortedFolders(folders: Folder[]): Folder[] {
  return [...folders].sort(
    (left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name),
  );
}

function depthOf(folder: Folder, byId: Map<string, Folder>): number {
  let depth = 0;
  let current: Folder | undefined = folder;
  const visited = new Set<string>();
  while (current?.parentId && depth < 3 && !visited.has(current.id)) {
    visited.add(current.id);
    current = byId.get(current.parentId);
    if (current) depth += 1;
  }
  return depth;
}

export interface FolderSidebarProps {
  mailbox: MailboxIdentity;
  folders: Folder[];
  activeFolderId: string | null;
  isLoading: boolean;
  error: string | null;
  onSelectFolder: (folderId: string) => void;
  onCompose: () => void;
  onSignOut: () => void;
}

export function FolderSidebar({
  mailbox,
  folders,
  activeFolderId,
  isLoading,
  error,
  onSelectFolder,
  onCompose,
  onSignOut,
}: FolderSidebarProps): React.JSX.Element {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));

  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-r bg-card">
      <div className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
        <div className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <Mail className="size-3.5" aria-hidden />
        </div>
        <div className="min-w-0 leading-tight">
          <div className="truncate text-sm font-semibold">{mailbox.name ?? mailbox.email}</div>
          <div className="truncate text-[11px] text-muted-foreground">{mailbox.email}</div>
        </div>
      </div>

      <div className="shrink-0 p-3">
        <Button className="w-full justify-start gap-2" onClick={onCompose}>
          <PenLine className="size-4" aria-hidden />
          Compose
        </Button>
      </div>

      <nav aria-label="Folders" className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
        {isLoading && folders.length === 0 ? (
          <div className="space-y-1">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </div>
        ) : null}

        {sortedFolders(folders).map((folder) => {
          const active = folder.id === activeFolderId;
          const Icon = iconForRole(folder.role);
          const depth = depthOf(folder, byId);

          return (
            <button
              key={folder.id}
              type="button"
              onClick={() => onSelectFolder(folder.id)}
              aria-current={active ? 'true' : undefined}
              className={cn(
                'flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-sm transition-colors',
                depth === 0 ? 'pl-2.5' : 'pl-6',
                active
                  ? 'bg-secondary font-medium text-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              <Icon className="size-4 shrink-0" aria-hidden />
              <span className="truncate">{folder.name}</span>
              <span className="ml-auto flex shrink-0 items-center gap-1.5">
                {folder.unreadEmails > 0 ? (
                  <Badge
                    variant={active ? 'default' : 'secondary'}
                    className="h-5 min-w-5 justify-center px-1.5 text-[10px] tabular-nums"
                  >
                    {folder.unreadEmails}
                  </Badge>
                ) : null}
                <span className="text-[11px] tabular-nums text-muted-foreground/80">
                  {folder.totalEmails}
                </span>
              </span>
            </button>
          );
        })}

        {error ? <p className="px-2 py-2 text-xs text-destructive">{error}</p> : null}
      </nav>

      <div className="shrink-0 space-y-1 border-t p-3">
        <p className="truncate px-1 text-[11px] text-muted-foreground">j/k · Enter · r · c</p>
        <Button
          variant="ghost"
          size="sm"
          className="w-full justify-start gap-2 text-muted-foreground"
          onClick={onSignOut}
        >
          <LogOut className="size-3.5" aria-hidden />
          Sign out
        </Button>
      </div>
    </aside>
  );
}
