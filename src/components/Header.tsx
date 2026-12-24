import React, { useEffect, useRef, useState } from 'react';
import {
  Send,
  Globe2,
  Moon,
  Sun,
  RefreshCw,
  ChevronDown,
  LogOut,
  Trash2,
  SlidersHorizontal,
  Search,
  Menu,
} from 'lucide-react';
import { UserAccount, GoogleContactsSync, TelegramBotConfig } from '../types';
import { translations, SupportedLanguage } from '../translations';
import { LanguageSelector } from './LanguageSelector';
import { ROLE_LABELS, getRoleBadgeStyle } from '../utils/rbac';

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
  autoHidden?: boolean;
  onOpenCommandPalette?: () => void;
  onOpenMobileMenu?: () => void;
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
  autoHidden = false,
  onOpenCommandPalette,
  onOpenMobileMenu,
}) => {
  const [userDropdownOpen, setUserDropdownOpen] = useState(false);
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

  return (
    <div
      aria-hidden={autoHidden}
      className={`shrink-0 relative z-40 transition-[max-height,opacity,transform] duration-700 ease-in-out ${
        autoHidden
          ? 'max-h-0 opacity-0 -translate-y-4 overflow-hidden pointer-events-none'
          : 'max-h-28 opacity-100 translate-y-0 overflow-visible'
      }`}
    >
      <header className="w-full border-b border-neutral-200 dark:border-neutral-800 bg-white/95 dark:bg-neutral-950/95 backdrop-blur-md px-3 sm:px-4 lg:px-6 py-2.5 sm:py-3 transition-colors">
      <div className="flex items-center justify-between gap-2 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:gap-3">
        {/* Left: Mobile Drawer Menu + Quick switcher (Website vs Admin Portal) + Global Search */}
        <div className="flex items-center justify-start gap-1.5 sm:gap-2 min-w-0">
          {currentUser.role !== 'member' && onOpenMobileMenu && (
            <button
              type="button"
              onClick={onOpenMobileMenu}
              aria-label="Open navigation menu"
              className="md:hidden p-1.5 rounded-md border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>
          )}
          <button
            onClick={onToggleViewMode}
            className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-md border transition-all whitespace-nowrap ${
              viewMode === 'website'
                ? 'border-sky-500 text-sky-600 dark:text-sky-400 bg-sky-50/50 dark:bg-sky-950/30'
                : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900'
            }`}
          >
            <Globe2 className="w-3.5 h-3.5 shrink-0" />
            <span>{viewMode === 'website' ? t.adminPortal : t.websiteView}</span>
          </button>
          {onOpenCommandPalette && (
            <button
              type="button"
              onClick={onOpenCommandPalette}
              title="Global Search (Ctrl+K / Cmd+K)"
              className="flex items-center gap-2 px-2 sm:px-2.5 py-1.5 text-xs rounded-md border border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-neutral-900/70 text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:border-sky-500/50 transition-all whitespace-nowrap shrink-0"
            >
              <Search className="w-3.5 h-3.5 text-sky-500 shrink-0" />
              <span className="hidden lg:inline">Search...</span>
              <kbd className="hidden xl:inline-flex items-center px-1 py-0.2 rounded border border-neutral-300 dark:border-neutral-700 text-[10px] font-mono leading-tight text-neutral-400">
                Ctrl+K
              </kbd>
            </button>
          )}
        </div>

        {/* Center: Enlarged Brand Logo with Space Grotesk Wordmark */}
        <div className="flex items-center justify-center gap-2 sm:gap-3 shrink-0 min-w-0">
          <div className="flex items-center justify-center w-8 h-8 sm:w-11 sm:h-11 rounded-lg sm:rounded-xl bg-gradient-to-br from-sky-400 to-sky-600 text-white font-bold shadow-md shadow-sky-500/25 shrink-0">
            <Send className="w-4 h-4 sm:w-6 sm:h-6 -rotate-12 translate-x-0.5" />
          </div>
          <div className="whitespace-nowrap min-w-0">
            <div className="font-['Space_Grotesk',sans-serif] font-bold text-base sm:text-2xl tracking-[0.06em] sm:tracking-[0.12em] leading-none text-neutral-900 dark:text-white whitespace-nowrap">
              TELEPLUSE
            </div>
            <div className="mt-0.5 sm:mt-1 flex items-center gap-1 sm:gap-1.5 font-['Plus_Jakarta_Sans',sans-serif] text-[10px] sm:text-xs font-medium tracking-[0.03em] sm:tracking-[0.06em] text-neutral-500 dark:text-neutral-400 whitespace-nowrap">
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0"></span>
              <span>Multi CRM Enterprise</span>
            </div>
          </div>
        </div>

        {/* Right side controls: Member-only fallback (Sidebar is hidden for members) — other roles have all of these in the left Sidebar footer */}
        <div className="flex items-center justify-end gap-1.5 sm:gap-2.5 min-w-0 overflow-x-auto sm:overflow-visible">
          {currentUser.role === 'member' && (
            <>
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

              <button
                onClick={onToggleTheme}
                aria-label="Toggle color theme"
                className="p-1.5 rounded-md border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-neutral-600" />}
              </button>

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
                    <div className={`text-[11px] uppercase tracking-wider leading-tight ${getRoleBadgeStyle(currentUser.role)}`}>
                      {ROLE_LABELS[currentUser.role] || currentUser.role}
                    </div>
                  </div>
                  <ChevronDown className="w-3.5 h-3.5 text-neutral-400" />
                </button>

                {userDropdownOpen && (
                  <div className="absolute right-0 mt-1.5 w-72 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-xl py-2 z-50">
                    <div className="px-3.5 py-2 border-b border-neutral-100 dark:border-neutral-800">
                      <div className="text-xs font-semibold text-neutral-900 dark:text-white flex items-center justify-between gap-2">
                        <span>Active Session</span>
                        <span className="font-mono text-[11px] text-sky-500">@{currentUser.username}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400 truncate">{currentUser.email}</div>
                      <div className="mt-1 text-[11px] text-neutral-400 dark:text-neutral-500">
                        Port: {currentUser.assignedPort} · {currentUser.department}
                      </div>
                    </div>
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

              <button
                onClick={onLogout}
                title="Log Out"
                className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Logout</span>
              </button>
            </>
          )}
        </div>
      </div>
      </header>
    </div>
  );
};
