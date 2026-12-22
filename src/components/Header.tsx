import React, { useEffect, useRef, useState } from 'react';
import {
  Send,
  Users,
  Search,
  CheckCircle2,
  Clock,
  PhoneCall,
  Globe2,
  Lock,
  Moon,
  Sun,
  Bell,
  RefreshCw,
  ExternalLink,
  ChevronDown,
  ShieldCheck,
  Zap,
  MessageSquare,
  User,
  LogOut,
  Trash2,
  SlidersHorizontal,
} from 'lucide-react';
import { UserAccount, UserRole, GoogleContactsSync, TelegramBotConfig } from '../types';
import { translations, SupportedLanguage } from '../translations';
import { LanguageSelector } from './LanguageSelector';
import { canAccessWorkspaceTab, ROLE_LABELS } from '../utils/rbac';

interface HeaderProps {
  currentUser: UserAccount;
  onLogout: () => void;
  lang: SupportedLanguage;
  onLanguageChange: (lang: SupportedLanguage) => void;
  siteLang: string;
  onSiteLanguageChange: (code: string) => void;
  isTranslatingSite?: boolean;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  botConfig: TelegramBotConfig;
  googleSync: GoogleContactsSync;
  onTriggerGoogleSync: () => void;
  viewMode: 'portal' | 'website';
  onToggleViewMode: () => void;
  onOpenQuickFilter: () => void;
  onOpenQuickCampaign: () => void;
  onNavigateToContacts?: () => void;
  onNavigateToCrmInbox: () => void;
  firebaseUser?: {
    displayName?: string | null;
    email?: string | null;
    photoURL?: string | null;
  } | null;
  onGoogleSignIn?: () => void;
  onGoogleSignOut?: () => void;
  onClearCache?: () => Promise<void> | void;
  onOpenAppearance?: () => void;
  onRefreshApp?: () => Promise<void> | void;
  isRefreshingApp?: boolean;
  notificationBell?: React.ReactNode;
}

export const Header: React.FC<HeaderProps> = ({
  currentUser,
  onLogout,
  lang,
  onLanguageChange,
  siteLang,
  onSiteLanguageChange,
  isTranslatingSite = false,
  theme,
  onToggleTheme,
  botConfig,
  googleSync,
  onTriggerGoogleSync,
  viewMode,
  onToggleViewMode,
  onOpenQuickFilter,
  onOpenQuickCampaign,
  onNavigateToContacts,
  onNavigateToCrmInbox,
  firebaseUser,
  onGoogleSignIn,
  onGoogleSignOut,
  onClearCache,
  onOpenAppearance,
  onRefreshApp,
  isRefreshingApp = false,
  notificationBell,
}) => {
  const [userDropdownOpen, setUserDropdownOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const userDropdownRef = useRef<HTMLDivElement>(null);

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

  const t = translations.en;

  const handleSyncClick = () => {
    setSyncing(true);
    setTimeout(() => {
      onTriggerGoogleSync();
      setSyncing(false);
    }, 900);
  };

  const getRoleBadgeStyle = (role: UserRole) => {
    switch (role) {
      case 'super_admin':
      case 'admin':
        return 'text-amber-500 dark:text-amber-400 font-semibold';
      case 'moderator':
        return 'text-purple-500 dark:text-purple-400 font-semibold';
      case 'editor':
        return 'text-cyan-500 dark:text-cyan-400 font-semibold';
      case 'member':
        return 'text-emerald-500 dark:text-emerald-400 font-semibold';
    }
  };

  return (
    <header className="sticky top-0 z-40 w-full border-b border-neutral-200 dark:border-neutral-800 bg-white/95 dark:bg-neutral-950/95 backdrop-blur-md px-4 lg:px-6 py-2.5 transition-colors">
      <div className="flex items-center justify-between gap-3">
        {/* Left: Brand & Gateway Badge */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-sky-500 text-white font-bold shadow-sm shadow-sky-500/20 shrink-0">
              <Send className="w-5 h-5 -rotate-12 translate-x-0.5" />
            </div>
            <div className="whitespace-nowrap">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-base tracking-tight text-neutral-900 dark:text-white whitespace-nowrap">
                  Telepluse CRM
                </span>
                <span className="text-xs uppercase tracking-wider text-sky-600 dark:text-sky-400 font-medium whitespace-nowrap">
                  Omnichannel
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400 whitespace-nowrap">
                <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0"></span>
                <span>Port {currentUser.assignedPort} Gateway</span>
                <span aria-hidden="true">·</span>
                <span>WP Bridge Active</span>
              </div>
            </div>
          </div>

          {/* Quick switcher: Website vs Admin Portal */}
          <button
            onClick={onToggleViewMode}
            className={`hidden md:flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border transition-all ${
              viewMode === 'website'
                ? 'border-sky-500 text-sky-600 dark:text-sky-400 bg-sky-50/50 dark:bg-sky-950/30'
                : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900'
            }`}
          >
            <Globe2 className="w-3.5 h-3.5" />
            <span>{viewMode === 'website' ? t.adminPortal : t.websiteView}</span>
          </button>
        </div>

        {/* Center: Quick action buttons filtered by Role Permission Matrix */}
        <div className="hidden xl:flex items-center gap-2">
          {canAccessWorkspaceTab(currentUser, 'campaigns') && (
            <button
              onClick={onOpenQuickCampaign}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md text-white bg-sky-600 hover:bg-sky-500 shadow-sm shadow-sky-600/20 transition-all whitespace-nowrap shrink-0"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>{t.newCampaign}</span>
            </button>
          )}

          {canAccessWorkspaceTab(currentUser, 'phone_filter') && (
            <button
              onClick={onOpenQuickFilter}
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md text-neutral-700 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-900 hover:bg-neutral-200 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap shrink-0"
            >
              <PhoneCall className="w-3.5 h-3.5 text-sky-500" />
              <span>{t.filterPhones}</span>
            </button>
          )}

          {canAccessWorkspaceTab(currentUser, 'contacts') && onNavigateToContacts && (
            <button
              onClick={onNavigateToContacts}
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md text-neutral-700 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-900 hover:bg-neutral-200 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Users className="w-3.5 h-3.5 text-indigo-500" />
              <span>{t.contacts}</span>
            </button>
          )}

          {canAccessWorkspaceTab(currentUser, 'live_chat') && (
            <button
              onClick={onNavigateToCrmInbox}
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 transition-colors whitespace-nowrap shrink-0"
            >
              <MessageSquare className="w-3.5 h-3.5 text-emerald-500" />
              <span>Live Chat</span>
            </button>
          )}
        </div>

        {/* Right side: Sync, Language, Theme, Role Switcher, Logout */}
        <div className="flex items-center gap-2 sm:gap-3">
          {/* Linked Google AI Studio Account Badge / Sign-In (Super Admin / Admin) */}
          {(currentUser.role === 'super_admin' || currentUser.role === 'admin') &&
            (firebaseUser ? (
              <button
                type="button"
                onClick={onGoogleSignOut}
                title={`Linked Google AI Studio Admin: ${firebaseUser.email || firebaseUser.displayName || 'Connected'} (click to unlink)`}
                className="flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 transition-colors whitespace-nowrap shrink-0"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                <span className="hidden lg:inline max-w-[160px] truncate">
                  {firebaseUser.email || 'Admin Google Linked'}
                </span>
              </button>
            ) : (
              onGoogleSignIn && (
                <button
                  type="button"
                  onClick={onGoogleSignIn}
                  title="Link authorized Google AI Studio Admin account for workspace sync"
                  className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors whitespace-nowrap shrink-0"
                >
                  <User className="w-3.5 h-3.5 text-amber-500" />
                  <span className="hidden sm:inline">Link Admin Google</span>
                </button>
              )
            ))}

          {/* Google Contacts Sync Indicator (Super Admin & Admin) */}
          {(currentUser.role === 'super_admin' || currentUser.role === 'admin') && (
            <button
              onClick={handleSyncClick}
              disabled={syncing}
              title={`Google Contacts Sync: ${googleSync.accountEmail}`}
              className="flex items-center gap-1.5 px-2 py-1 text-xs rounded-md border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:border-neutral-300 dark:hover:border-neutral-700 transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-emerald-500 ${syncing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Google Sync</span>
            </button>
          )}

          {/* Clear Cache & Refresh Controls for Fast Workspace Performance */}
          {onClearCache && (
            <button
              type="button"
              onClick={() => void onClearCache()}
              title="Clear browser cache and local cached workspace state"
              className="flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5 text-amber-500" />
              <span className="hidden lg:inline">Clear Cache</span>
            </button>
          )}

          {onRefreshApp && (
            <button
              type="button"
              onClick={() => void onRefreshApp()}
              disabled={isRefreshingApp}
              title="Refresh live workspace data from server"
              className="flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-sky-500 ${isRefreshingApp ? 'animate-spin' : ''}`} />
              <span className="hidden lg:inline">Refresh</span>
            </button>
          )}

          {/* Global Website Language Selector */}
          <LanguageSelector
            selectedCode={siteLang}
            onSelectLanguage={onSiteLanguageChange}
            isTranslating={isTranslatingSite}
            variant="header"
            compact
          />

          {/* Universal Notification Center Button */}
          {notificationBell}

          {/* Custom Themes, Toggles, Tones, Sizing & Auto Cache Modal */}
          {onOpenAppearance && (
            <button
              type="button"
              onClick={onOpenAppearance}
              title="Customize themes, toggles, tones, sizing & auto cache clear"
              className="flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-sky-500" />
              <span className="hidden lg:inline">Customize</span>
            </button>
          )}

          {/* Theme Toggle */}
          <button
            onClick={onToggleTheme}
            aria-label="Toggle color theme"
            className="p-1.5 rounded-md border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-neutral-600" />}
          </button>

          {/* User & Role Switcher */}
          <div className="relative" ref={userDropdownRef}>
            <button
              onClick={() => setUserDropdownOpen(!userDropdownOpen)}
              className="flex items-center gap-2 pl-2 pr-2.5 py-1 rounded-md border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
            >
              <img
                src={currentUser.avatar}
                alt={currentUser.name}
                className="w-6 h-6 rounded-full object-cover ring-1 ring-neutral-300 dark:ring-neutral-700"
              />
              <div className="text-left hidden sm:block">
                <div className="text-xs font-medium text-neutral-800 dark:text-neutral-200 leading-tight">
                  {currentUser.name}
                </div>
                <div className={`text-[10px] uppercase tracking-wider ${getRoleBadgeStyle(currentUser.role)}`}>
                  {ROLE_LABELS[currentUser.role] || currentUser.role}
                </div>
              </div>
              <ChevronDown className="w-3.5 h-3.5 text-neutral-400" />
            </button>

            {userDropdownOpen && (
              <div className="absolute right-0 mt-1.5 w-72 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-xl py-2 z-50">
                <div className="px-3 py-1.5 border-b border-neutral-100 dark:border-neutral-800">
                  <div className="text-xs font-semibold text-neutral-900 dark:text-white flex items-center justify-between">
                    <span>Active Session</span>
                    <span className="font-mono text-[10px] text-sky-500">@{currentUser.username}</span>
                  </div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">{currentUser.email}</div>
                  <div className="mt-1 text-[10px] text-neutral-400 dark:text-neutral-500">
                    Port: {currentUser.assignedPort} · {currentUser.department}
                  </div>
                  <div className="mt-1.5 text-[10px] font-medium text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 px-2 py-1 rounded">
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

                {/* Logout Option */}
                <div className="mt-2 pt-2 px-2 border-t border-neutral-100 dark:border-neutral-800">
                  <button
                    onClick={() => {
                      setUserDropdownOpen(false);
                      onLogout();
                    }}
                    className="w-full flex items-center justify-center gap-2 px-3 py-1.5 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Log Out</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Quick Logout Button in Header Bar */}
          <button
            onClick={onLogout}
            title="Log Out"
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Logout</span>
          </button>
        </div>
      </div>
    </header>
  );
};
