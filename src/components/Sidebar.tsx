import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Send,
  PhoneCall,
  Users,
  MessageSquare,
  Globe,
  HardDrive,
  ShieldCheck,
  FileText,
  LogOut,
  PlugZap,
  SlidersHorizontal,
  Sun,
  Moon,
  ChevronDown,
  CheckCircle2,
  User,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { UserAccount, GoogleContactsSync } from '../types';
import { translations, SupportedLanguage } from '../translations';
import { canAccessWorkspaceTab, ROLE_LABELS, getRoleBadgeStyle } from '../utils/rbac';
import { LanguageSelector } from './LanguageSelector';

export type TabId =
  | 'dashboard'
  | 'campaigns'
  | 'integrations'
  | 'phone_filter'
  | 'contacts'
  | 'live_chat'
  | 'wordpress'
  | 'cloud_storage'
  | 'team_rbac'
  | 'audit_logs';

interface SidebarProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  lang: SupportedLanguage;
  currentUser: UserAccount;
  unreadChatCount?: number;
  activeCampaignCount?: number;
  theme?: 'dark' | 'light';
  onToggleTheme?: () => void;
  onOpenAppearance?: () => void;
  onLogout?: () => void;
  width?: number;
  googleSync?: GoogleContactsSync;
  onTriggerGoogleSync?: () => void;
  firebaseUser?: {
    displayName?: string | null;
    email?: string | null;
    photoURL?: string | null;
  } | null;
  onGoogleSignIn?: () => void;
  onGoogleSignOut?: () => void;
  onClearCache?: () => Promise<void> | void;
  onRefreshApp?: () => Promise<void> | void;
  isRefreshingApp?: boolean;
  siteLang?: string;
  onSiteLanguageChange?: (code: string) => void;
  isTranslatingSite?: boolean;
  notificationBell?: React.ReactNode;
  showBrandInSidebar?: boolean;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  currentUser,
  unreadChatCount = 2,
  activeCampaignCount = 1,
  theme = 'dark',
  onToggleTheme,
  onOpenAppearance,
  onLogout,
  width,
  googleSync,
  onTriggerGoogleSync,
  firebaseUser,
  onGoogleSignIn,
  onGoogleSignOut,
  onClearCache,
  onRefreshApp,
  isRefreshingApp = false,
  siteLang,
  onSiteLanguageChange,
  isTranslatingSite = false,
  notificationBell,
  showBrandInSidebar = false,
  mobileOpen = false,
  onCloseMobile,
}) => {
  const [userDropdownOpen, setUserDropdownOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const userDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!mobileOpen || !onCloseMobile) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseMobile();
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [mobileOpen, onCloseMobile]);

  const handleSyncClick = () => {
    if (!onTriggerGoogleSync) return;
    setSyncing(true);
    setTimeout(() => {
      onTriggerGoogleSync();
      setSyncing(false);
    }, 900);
  };

  useEffect(() => {
    if (!userDropdownOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (userDropdownRef.current && !userDropdownRef.current.contains(e.target as Node)) {
        setUserDropdownOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setUserDropdownOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [userDropdownOpen]);

  if (currentUser.role === 'member') {
    return null;
  }

  const t = translations.en;

  const allNavItems: { id: TabId; label: string; icon: React.ElementType; badge?: string | number }[] = [
    { id: 'dashboard', label: t.dashboard, icon: LayoutDashboard },
    { id: 'campaigns', label: 'Broadcast & Campaigns', icon: Send, badge: activeCampaignCount },
    { id: 'integrations', label: 'Integrations', icon: PlugZap },
    { id: 'phone_filter', label: 'Filtering Contacts', icon: PhoneCall },
    {
      id: 'contacts',
      label: t.contactManagement,
      icon: Users,
    },
    {
      id: 'live_chat',
      label: 'Customer Live Chat',
      icon: MessageSquare,
      badge: unreadChatCount,
    },
    { id: 'wordpress', label: t.wordpress, icon: Globe },
    { id: 'cloud_storage', label: t.cloudStorage, icon: HardDrive },
    { id: 'team_rbac', label: t.teamRbac, icon: ShieldCheck },
    { id: 'audit_logs', label: 'Activity & Audit Logs', icon: FileText },
  ];

  const navItems = allNavItems.filter((item) => canAccessWorkspaceTab(currentUser, item.id));
  const roleTitle = `${ROLE_LABELS[currentUser.role] || 'Member'} Console`;

  const sidebarInner = (isMobileDrawer: boolean) => (
    <>
      <div className="flex-1 min-h-0 overflow-y-auto py-4 px-3 space-y-1">
        {/* Compact Top Title shown above the Admin Console bar when the main Header fades out or inside mobile drawer */}
        <div
          aria-hidden={!(isMobileDrawer || showBrandInSidebar)}
          className={`overflow-hidden transition-[max-height,opacity,margin,padding] duration-700 ease-in-out ${
            isMobileDrawer || showBrandInSidebar
              ? 'max-h-20 opacity-100 mb-3 pb-3 border-b border-neutral-200 dark:border-neutral-800'
              : 'max-h-0 opacity-0 mb-0 pb-0 border-b-0 pointer-events-none'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              if (canAccessWorkspaceTab(currentUser, 'dashboard')) onSelectTab('dashboard');
            }}
            title="Go to Dashboard"
            className="w-full flex items-center gap-2.5 px-2 text-left rounded-lg hover:bg-neutral-100/70 dark:hover:bg-neutral-900/60 py-1 transition-colors"
          >
            <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-gradient-to-br from-sky-400 to-sky-600 text-white shadow-sm shadow-sky-500/20 shrink-0">
              <Send className="w-4 h-4 -rotate-12 translate-x-0.5" />
            </div>
            <div className="min-w-0 whitespace-nowrap">
              <div className="font-['Space_Grotesk',sans-serif] font-bold text-base tracking-[0.1em] leading-none text-neutral-900 dark:text-white truncate">
                TELEPLUSE
              </div>
              <div className="mt-1 flex items-center gap-1 font-['Plus_Jakarta_Sans',sans-serif] text-[11px] font-medium tracking-[0.03em] text-neutral-500 dark:text-neutral-400 truncate">
                <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0"></span>
                <span className="truncate">Multi CRM Enterprise</span>
              </div>
            </div>
          </button>
            {isMobileDrawer && onCloseMobile && (
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Close navigation menu"
                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <div className="px-3 pb-2 text-[11px] font-semibold tracking-wider text-neutral-400 dark:text-neutral-500 uppercase">
          {roleTitle}
        </div>

        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => {
                onSelectTab(item.id);
                if (isMobileDrawer && onCloseMobile) onCloseMobile();
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-[13px] font-medium leading-tight transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-sky-50 dark:bg-sky-950/40 text-sky-600 dark:text-sky-400'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0 truncate">
                <Icon className={`w-4 h-4 flex-shrink-0 ${isActive ? 'text-sky-500' : 'text-neutral-400 dark:text-neutral-500'}`} />
                <span className="truncate">{item.label}</span>
              </div>
              {item.badge !== undefined && Number(item.badge) > 0 && (
                <span
                  className={`text-[11px] font-semibold tabular-nums leading-none min-w-[20px] text-center px-1.5 py-0.5 rounded-full shrink-0 ${
                    isActive
                      ? 'bg-sky-500 text-white'
                      : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Footer Controls moved from Header: Live Chat & Utility actions above Customize, Theme, User Profile & Logout */}
      <div className="shrink-0 p-3 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/50 space-y-2">
        {canAccessWorkspaceTab(currentUser, 'live_chat') && (
          <button
            type="button"
            onClick={() => onSelectTab('live_chat')}
            className={`w-full flex items-center justify-center gap-2 px-2.5 py-2 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap ${
              activeTab === 'live_chat'
                ? 'text-emerald-800 dark:text-emerald-200 bg-emerald-100 dark:bg-emerald-900/60 border-emerald-400 dark:border-emerald-600'
                : 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/60'
            }`}
          >
            <MessageSquare className="w-4 h-4 text-emerald-500 shrink-0" />
            <span>Live Chat</span>
          </button>
        )}

        {((currentUser.role === 'super_admin' || currentUser.role === 'admin') ||
          onClearCache ||
          onRefreshApp ||
          (siteLang !== undefined && onSiteLanguageChange) ||
          notificationBell) && (
          <div className="space-y-2 pb-2 border-b border-neutral-200 dark:border-neutral-800">
            {/* Link Admin Google / Linked Badge (Super Admin & Admin) */}
            {(currentUser.role === 'super_admin' || currentUser.role === 'admin') &&
              (currentUser.googleLinked && (currentUser.googleEmail || firebaseUser?.email) ? (
                <button
                  type="button"
                  onClick={onGoogleSignOut}
                  title={`Linked Admin Gmail: ${currentUser.googleEmail || firebaseUser?.email || 'Connected'} (click to unlink)`}
                  className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 transition-colors"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span className="truncate">{currentUser.googleEmail || firebaseUser?.email || 'Admin Google Linked'}</span>
                </button>
              ) : (
                onGoogleSignIn && (
                  <button
                    type="button"
                    onClick={onGoogleSignIn}
                    title="Link your verified Gmail account to this Admin profile"
                    className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors whitespace-nowrap"
                  >
                    <User className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span>Link Admin Google</span>
                  </button>
                )
              ))}

            {/* Google Contacts Sync (Super Admin & Admin) */}
            {(currentUser.role === 'super_admin' || currentUser.role === 'admin') &&
              googleSync &&
              onTriggerGoogleSync && (
                <button
                  type="button"
                  onClick={handleSyncClick}
                  disabled={syncing}
                  title={`Google Contacts Sync: ${googleSync.accountEmail}`}
                  className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-emerald-500 shrink-0 ${syncing ? 'animate-spin' : ''}`} />
                  <span>Google Sync</span>
                </button>
              )}

            {/* Clear Cache & Refresh */}
            {(onClearCache || onRefreshApp) && (
              <div className="grid grid-cols-2 gap-2">
                {onClearCache && (
                  <button
                    type="button"
                    onClick={() => void onClearCache()}
                    title="Clear browser cache and local cached workspace state"
                    className="flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs font-medium rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span className="truncate">Clear Cache</span>
                  </button>
                )}
                {onRefreshApp && (
                  <button
                    type="button"
                    onClick={() => void onRefreshApp()}
                    disabled={isRefreshingApp}
                    title="Refresh live workspace data from server"
                    className="flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs font-medium rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-sky-500 shrink-0 ${isRefreshingApp ? 'animate-spin' : ''}`} />
                    <span className="truncate">Refresh</span>
                  </button>
                )}
              </div>
            )}

            {/* Language Selector & Notification Bell */}
            {((siteLang !== undefined && onSiteLanguageChange) || notificationBell) && (
              <div className="flex items-center gap-2">
                {siteLang !== undefined && onSiteLanguageChange && (
                  <div className="flex-1 min-w-0">
                    <LanguageSelector
                      selectedCode={siteLang}
                      onSelectLanguage={onSiteLanguageChange}
                      isTranslating={isTranslatingSite}
                      variant="header"
                      compact
                      popoverPlacement="right-end"
                      fullWidth
                    />
                  </div>
                )}
                {notificationBell && <div className="shrink-0">{notificationBell}</div>}
              </div>
            )}
          </div>
        )}

        <div className="flex items-center gap-2">
          {onOpenAppearance && (
            <button
              type="button"
              onClick={onOpenAppearance}
              title="Customize themes, toggles, tones, sizing & auto cache clear"
              className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-sky-500 shrink-0" />
              <span>Customize</span>
            </button>
          )}
          {onToggleTheme && (
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle color theme"
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="p-1.5 rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors shrink-0"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4 text-neutral-600" />
              )}
            </button>
          )}
        </div>

        {/* User Profile & Role Dropdown (opens upward so it never clips) */}
        <div className="relative" ref={userDropdownRef}>
          <button
            type="button"
            onClick={() => setUserDropdownOpen(!userDropdownOpen)}
            className="w-full flex items-center justify-between gap-2 pl-2 pr-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
          >
            <div className="flex items-center gap-2 min-w-0">
              <img
                src={currentUser.avatar}
                alt={currentUser.name}
                className="w-6 h-6 rounded-full object-cover ring-1 ring-neutral-300 dark:ring-neutral-700 shrink-0"
              />
              <div className="text-left min-w-0">
                <div className="text-xs font-medium text-neutral-800 dark:text-neutral-200 leading-tight truncate">
                  {currentUser.name}
                </div>
                <div className={`text-[11px] uppercase tracking-wider leading-tight truncate ${getRoleBadgeStyle(currentUser.role)}`}>
                  {ROLE_LABELS[currentUser.role] || currentUser.role}
                </div>
              </div>
            </div>
            <ChevronDown
              className={`w-3.5 h-3.5 text-neutral-400 shrink-0 transition-transform ${
                userDropdownOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {userDropdownOpen && (
            <div className="absolute left-0 bottom-full mb-2 w-64 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-xl py-2 z-50">
              <div className="px-3.5 py-2 border-b border-neutral-100 dark:border-neutral-800">
                <div className="text-xs font-semibold text-neutral-900 dark:text-white flex items-center justify-between gap-2">
                  <span>Active Session</span>
                  <span className="font-mono text-[11px] text-sky-500">@{currentUser.username}</span>
                </div>
                <div className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                  {currentUser.email}
                </div>
                <div className="mt-1 text-[11px] text-neutral-400 dark:text-neutral-500">
                  {currentUser.department}
                </div>
                <div className="mt-1.5 text-[11px] leading-snug font-medium text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 px-2 py-1.5 rounded">
                  {currentUser.role === 'super_admin'
                    ? 'Super Admin: Full website settings, admin provisioning, platform integrations, campaigns, live chat & history'
                    : currentUser.role === 'admin'
                    ? 'Admin: Limited website settings, create Editor/Moderator, integration rules, control ops, live chat & history'
                    : currentUser.role === 'editor'
                    ? 'Editor: Assigned platforms, campaigns, contacts, filtering, broadcast, live chat & permission-based history'
                    : currentUser.role === 'moderator'
                    ? 'Moderator: Campaigns, contacts, filtering, broadcast, live chat, chat history & fullscreen chat'
                    : 'Member: Live chat & fullscreen chat'}
                </div>
              </div>

              <div className="px-3 py-2 text-[11px] text-neutral-500 dark:text-neutral-400">
                Authenticated session verified. To sign in as a different account, log out first.
              </div>
            </div>
          )}
        </div>

        {onLogout && (
          <button
            type="button"
            onClick={onLogout}
            title="Log Out"
            className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md border border-red-200 dark:border-red-900/60 bg-white dark:bg-neutral-950 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Logout</span>
          </button>
        )}
      </div>
    </>
  );

  return (
    <>
      {/* Desktop sidebar rail */}
      <aside
        style={width ? { width: `${width}px` } : undefined}
        className={`hidden md:flex ${width ? '' : 'w-64 '}flex-shrink-0 min-h-0 border-r border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 flex-col justify-between select-none transition-[width] duration-75 relative z-[45]`}
      >
        {sidebarInner(false)}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="md:hidden fixed inset-0 z-[90] flex" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <button
            type="button"
            aria-label="Close navigation menu backdrop"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/55 backdrop-blur-[1px]"
          />
          <aside className="relative z-10 w-[272px] max-w-[85vw] h-full border-r border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 flex flex-col justify-between select-none shadow-2xl">
            {sidebarInner(true)}
          </aside>
        </div>
      )}
    </>
  );
};
