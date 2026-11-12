import {
  FileCode,
  FolderKanban,
  Globe,
  Inbox,
  KeyRound,
  LayoutDashboard,
  Mailbox,
  ScrollText,
  Settings,
  Webhook,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export interface NavItem {
  title: string;
  href: string;
  icon: LucideIcon;
  /** Phase in which the page becomes available. `undefined` means available now. */
  phase?: number;
}

export interface NavSection {
  title: string;
  items: NavItem[];
}

export const NAV_SECTIONS: NavSection[] = [
  {
    title: 'Platform',
    items: [
      { title: 'Overview', href: '/overview', icon: LayoutDashboard },
      { title: 'Projects', href: '/projects', icon: FolderKanban },
      { title: 'Domains', href: '/domains', icon: Globe },
      { title: 'Mailboxes', href: '/mailboxes', icon: Mailbox },
      { title: 'Webmail', href: '/mail', icon: Inbox },
    ],
  },
  {
    title: 'Operations',
    items: [
      { title: 'Templates', href: '/templates', icon: FileCode },
      { title: 'Logs', href: '/logs', icon: ScrollText },
      { title: 'API keys', href: '/api-keys', icon: KeyRound },
      { title: 'Webhooks', href: '/webhooks', icon: Webhook },
    ],
  },
];

export const SETTINGS_ITEM: NavItem = {
  title: 'Settings',
  href: '/settings',
  icon: Settings,
};

export function findNavItem(pathname: string): NavItem | undefined {
  const all = [...NAV_SECTIONS.flatMap((section) => section.items), SETTINGS_ITEM];
  return all.find((item) => item.href === pathname);
}
