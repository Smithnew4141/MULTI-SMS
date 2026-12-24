import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  MessageSquare,
  Users,
  Send,
  Settings,
  LayoutDashboard,
  PlugZap,
  PhoneCall,
  Globe,
  HardDrive,
  ShieldCheck,
  FileText,
  Moon,
  Sun,
  Trash2,
  SlidersHorizontal,
  ArrowRight,
  X,
} from 'lucide-react';
import { Campaign, Contact, UserAccount } from '../types';
import { TabId } from './Sidebar';
import { canAccessWorkspaceTab } from '../utils/rbac';
import { ContactAvatar } from './ContactAvatar';

interface CommandPaletteModalProps {
  open: boolean;
  onClose: () => void;
  currentUser: UserAccount;
  contacts: Contact[];
  campaigns: Campaign[];
  chatsCountByContact: Record<string, number>;
  theme: 'dark' | 'light';
  onSelectTab: (tab: TabId) => void;
  onOpenChat: (contactId: string) => void;
  onToggleTheme: () => void;
  onOpenAppearance: () => void;
  onClearCache?: () => void;
}

type SearchResultItem = {
  id: string;
  group: 'Navigation' | 'Contacts' | 'Campaigns' | 'Quick Actions';
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  onSelect: () => void;
};

const NAV_ITEMS: Array<{ id: TabId; label: string; keywords: string; icon: React.ElementType }> = [
  { id: 'dashboard', label: 'Dashboard', keywords: 'home overview analytics stats kpi', icon: LayoutDashboard },
  { id: 'campaigns', label: 'Broadcast & Campaigns', keywords: 'send bulk message template rotation', icon: Send },
  { id: 'integrations', label: 'Integrations', keywords: 'telegram bot userbot proxy webhook whatsapp api', icon: PlugZap },
  { id: 'phone_filter', label: 'Filtering Contacts', keywords: 'extractor google maps scraper verify directory', icon: PhoneCall },
  { id: 'contacts', label: 'Contact Management', keywords: 'crm leads audience groups import export', icon: Users },
  { id: 'live_chat', label: 'Customer Live Chat', keywords: 'inbox reply messages conversations support', icon: MessageSquare },
  { id: 'wordpress', label: 'WordPress CMS Bridge', keywords: 'plugin webhook woocommerce forms', icon: Globe },
  { id: 'cloud_storage', label: 'Secure Cloud Storage', keywords: 'files uploads media backups', icon: HardDrive },
  { id: 'team_rbac', label: 'Team & RBAC Security', keywords: 'users roles admin moderator member permissions', icon: ShieldCheck },
  { id: 'audit_logs', label: 'Activity & Audit Logs', keywords: 'history security events trail', icon: FileText },
];

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  open,
  onClose,
  currentUser,
  contacts,
  campaigns,
  chatsCountByContact,
  theme,
  onSelectTab,
  onOpenChat,
  onToggleTheme,
  onOpenAppearance,
  onClearCache,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const t = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(t);
  }, [open]);

  const results = useMemo<SearchResultItem[]>(() => {
    const q = query.trim().toLowerCase();
    const items: SearchResultItem[] = [];

    // Navigation (RBAC-filtered)
    for (const nav of NAV_ITEMS) {
      if (!canAccessWorkspaceTab(currentUser, nav.id)) continue;
      if (!q || nav.label.toLowerCase().includes(q) || nav.keywords.includes(q)) {
        const Icon = nav.icon;
        items.push({
          id: `nav_${nav.id}`,
          group: 'Navigation',
          title: nav.label,
          subtitle: 'Go to section',
          icon: <Icon className="w-4 h-4 text-sky-500" />,
          onSelect: () => {
            onSelectTab(nav.id);
            onClose();
          },
        });
      }
    }

    // Contacts & Live Chat threads
    if (canAccessWorkspaceTab(currentUser, 'live_chat') || canAccessWorkspaceTab(currentUser, 'contacts')) {
      const matchedContacts = contacts
        .filter((c) => {
          if (c.isArchived) return false;
          if (!q) return (chatsCountByContact[c.id] || 0) > 0;
          return (
            c.name.toLowerCase().includes(q) ||
            (c.phoneNumber || '').toLowerCase().includes(q) ||
            (c.email || '').toLowerCase().includes(q) ||
            (c.company || '').toLowerCase().includes(q) ||
            (c.telegramUsername || '').toLowerCase().includes(q)
          );
        })
        .slice(0, q ? 8 : 4);

      for (const c of matchedContacts) {
        const msgCount = chatsCountByContact[c.id] || 0;
        items.push({
          id: `contact_${c.id}`,
          group: 'Contacts',
          title: c.name,
          subtitle: `${c.phoneNumber}${c.company ? ` · ${c.company}` : ''}${msgCount > 0 ? ` · ${msgCount} msg(s)` : ''}`,
          icon: <ContactAvatar id={c.id} name={c.name} avatarUrl={c.avatarUrl} size="xs" />,
          onSelect: () => {
            if (canAccessWorkspaceTab(currentUser, 'live_chat')) {
              onOpenChat(c.id);
            } else {
              onSelectTab('contacts');
            }
            onClose();
          },
        });
      }
    }

    // Campaigns
    if (canAccessWorkspaceTab(currentUser, 'campaigns')) {
      const matchedCamps = campaigns
        .filter((camp) => !q || camp.name.toLowerCase().includes(q) || (camp.messageText || '').toLowerCase().includes(q))
        .slice(0, q ? 5 : 2);
      for (const camp of matchedCamps) {
        items.push({
          id: `camp_${camp.id}`,
          group: 'Campaigns',
          title: camp.name,
          subtitle: `${camp.status.toUpperCase()} · ${camp.recipientCount} recipient(s)`,
          icon: <Send className="w-4 h-4 text-emerald-500" />,
          onSelect: () => {
            onSelectTab('campaigns');
            onClose();
          },
        });
      }
    }

    // Quick Actions
    const quickActions: SearchResultItem[] = [
      {
        id: 'qa_theme',
        group: 'Quick Actions',
        title: `Switch to ${theme === 'dark' ? 'Light' : 'Dark'} Theme`,
        subtitle: 'Toggle workspace appearance mode',
        icon: theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-sky-500" />,
        onSelect: () => {
          onToggleTheme();
          onClose();
        },
      },
      {
        id: 'qa_appearance',
        group: 'Quick Actions',
        title: 'Customize Appearance & Sizing',
        subtitle: 'Themes, margins, fonts & auto cache clear',
        icon: <SlidersHorizontal className="w-4 h-4 text-sky-500" />,
        onSelect: () => {
          onOpenAppearance();
          onClose();
        },
      },
    ];
    if (onClearCache) {
      quickActions.push({
        id: 'qa_cache',
        group: 'Quick Actions',
        title: 'Clear Browser Cache',
        subtitle: 'Refresh cached workspace state',
        icon: <Trash2 className="w-4 h-4 text-amber-500" />,
        onSelect: () => {
          onClearCache();
          onClose();
        },
      });
    }
    for (const qa of quickActions) {
      if (!q || qa.title.toLowerCase().includes(q) || (qa.subtitle || '').toLowerCase().includes(q)) {
        items.push(qa);
      }
    }

    return items;
  }, [
    query,
    currentUser,
    contacts,
    campaigns,
    chatsCountByContact,
    theme,
    onSelectTab,
    onOpenChat,
    onToggleTheme,
    onOpenAppearance,
    onClearCache,
    onClose,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (results.length === 0 ? 0 : (prev + 1) % results.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => (results.length === 0 ? 0 : (prev - 1 + results.length) % results.length));
      } else if (e.key === 'Enter' && results[activeIndex]) {
        e.preventDefault();
        results[activeIndex].onSelect();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, results, activeIndex, onClose]);

  if (!open) return null;

  const groups: SearchResultItem['group'][] = ['Navigation', 'Contacts', 'Campaigns', 'Quick Actions'];

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/55 backdrop-blur-xs flex items-start justify-center pt-[10vh] px-3 sm:px-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Global Search"
        className="w-full max-w-xl rounded-2xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 shadow-2xl overflow-hidden flex flex-col max-h-[75vh]"
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-neutral-200 dark:border-neutral-800">
          <Search className="w-4 h-4 text-sky-500 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search contacts, chats, campaigns, pages or settings..."
            className="flex-1 bg-transparent text-sm text-neutral-900 dark:text-white placeholder:text-neutral-400 focus:outline-none"
          />
          <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono rounded border border-neutral-200 dark:border-neutral-700 text-neutral-500">
            ESC
          </kbd>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="p-1 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-2">
          {results.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-1.5">
              <Settings className="w-6 h-6 text-neutral-400 mx-auto" />
              <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                No matching results for &ldquo;{query}&rdquo;
              </p>
              <p className="text-[11px] text-neutral-500">
                Try searching by contact name, phone number, campaign title, or page name.
              </p>
            </div>
          ) : (
            groups.map((grp) => {
              const groupItems = results
                .map((item, globalIdx) => ({ item, globalIdx }))
                .filter((x) => x.item.group === grp);
              if (groupItems.length === 0) return null;
              return (
                <div key={grp}>
                  <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                    {grp}
                  </div>
                  <div className="space-y-0.5">
                    {groupItems.map(({ item, globalIdx }) => {
                      const active = globalIdx === activeIndex;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onMouseEnter={() => setActiveIndex(globalIdx)}
                          onClick={item.onSelect}
                          className={`w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl text-left transition-colors ${
                            active
                              ? 'bg-sky-600/15 text-sky-900 dark:text-sky-100'
                              : 'hover:bg-neutral-100 dark:hover:bg-neutral-800/70 text-neutral-800 dark:text-neutral-200'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="shrink-0">{item.icon}</span>
                            <div className="min-w-0">
                              <div className="text-xs font-semibold truncate">{item.title}</div>
                              {item.subtitle && (
                                <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                                  {item.subtitle}
                                </div>
                              )}
                            </div>
                          </div>
                          {active && <ArrowRight className="w-3.5 h-3.5 text-sky-500 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60 flex items-center justify-between text-[10px] text-neutral-500">
          <div className="flex items-center gap-3">
            <span>↑↓ Navigate</span>
            <span>↵ Select</span>
            <span>Esc Close</span>
          </div>
          <span>Ctrl+K / ⌘K</span>
        </div>
      </div>
    </div>
  );
};
