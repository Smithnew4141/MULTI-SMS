/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useMemo, useCallback, Suspense, lazy } from 'react';
import { GripVertical, Maximize2, Minimize2, RotateCcw, BellRing, X, AlertTriangle, Move } from 'lucide-react';
import { Header } from './components/Header';
import { Sidebar, TabId } from './components/Sidebar';
import { DashboardOverview } from './components/DashboardOverview';
import {
  buildAudienceFromSelectedContacts,
  buildBroadcastImportFromContacts,
} from './utils/contactActions';
import {
  LoginView,
  BootstrapAdminPayload,
  SignupApplicationPayload,
  AdminBackendLoginPayload,
  OneClickPlatformLoginResult,
  AdminResetCheckEmailResult,
  AdminResetVerifyResult,
  AdminResetRequestCodeResult,
  AdminResetConfirmResult,
} from './components/LoginView';
import type {
  CreateTeamUserPayload,
  UpdateTeamUserPayload,
  UpdateAdminCredentialsPayload,
} from './components/RoleManagementView';
import { NotificationBell } from './components/NotificationBell';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { UndoToastHost, UndoToastItem } from './components/UndoToastHost';
import { HealthAlertBanner } from './components/HealthAlertBanner';
import { MobileBottomNav } from './components/MobileBottomNav';

const CampaignManager = lazy(() =>
  import('./components/CampaignManager').then((m) => ({ default: m.CampaignManager }))
);
const IntegrationsView = lazy(() =>
  import('./components/IntegrationsView').then((m) => ({ default: m.IntegrationsView }))
);
const PhoneFilterView = lazy(() =>
  import('./components/PhoneFilterView').then((m) => ({ default: m.PhoneFilterView }))
);
const ContactManager = lazy(() =>
  import('./components/ContactManager').then((m) => ({ default: m.ContactManager }))
);
const LiveChatView = lazy(() =>
  import('./components/LiveChatView').then((m) => ({ default: m.LiveChatView }))
);
const WordPressIntegration = lazy(() =>
  import('./components/WordPressIntegration').then((m) => ({ default: m.WordPressIntegration }))
);
const CloudStorageView = lazy(() =>
  import('./components/CloudStorageView').then((m) => ({ default: m.CloudStorageView }))
);
const RoleManagementView = lazy(() =>
  import('./components/RoleManagementView').then((m) => ({ default: m.RoleManagementView }))
);
const AuditLogsView = lazy(() =>
  import('./components/AuditLogsView').then((m) => ({ default: m.AuditLogsView }))
);
const LandingPage = lazy(() =>
  import('./components/LandingPage').then((m) => ({ default: m.LandingPage }))
);
const AppearanceSettingsModal = lazy(() =>
  import('./components/AppearanceSettingsModal').then((m) => ({ default: m.AppearanceSettingsModal }))
);

const TabLoadingFallback: React.FC = () => (
  <div className="flex-1 min-h-[280px] h-full w-full flex items-center justify-center">
    <div className="flex items-center gap-2.5 text-xs text-neutral-500 dark:text-neutral-400">
      <div className="w-5 h-5 rounded-full border-2 border-sky-500 border-t-transparent animate-spin" />
      <span>Loading...</span>
    </div>
  </div>
);
import {
  AppearancePreferences,
  AutoCachePreferences,
  AutoChatSyncPreferences,
  applyAppearancePreferences,
  getAppearancePreferences,
  getAutoCachePreferences,
  getAutoChatSyncPreferences,
  saveAutoCachePreferences,
  saveAutoChatSyncPreferences,
} from './services/preferencesService';
import {
  DEFAULT_WORKSPACE_MARGINS,
  WorkspaceFrameMargins,
  getWorkspaceMargins,
  loadAllSectionLayouts,
  resetAllSectionLayouts,
  saveSectionLayout,
  saveWorkspaceMargins,
} from './services/layoutService';
import { storageService } from './services/storageService';
import { getSavedDefaultCountryCode } from './services/telegramService';
import { applySiteLanguage, stopSiteTranslator } from './services/siteTranslator';
import { playLiveChatRingtone, playSystemNotificationRingtone } from './services/soundService';
import { SupportedLanguage } from './translations';
import { openAuthenticatedEventSource } from './utils/sseClient';
import {
  areChatMessagesDuplicate,
  deduplicateMessageList,
  findExistingMatchingContact,
  getContactIdentityKeys,
  mergeContactPair,
  normalizeMediaPlaceholderText,
} from './utils/customerIdentity';
import {
  canAccessBroadcast,
  canAccessContacts,
  canAccessWebsiteSettings,
  canAccessWorkspaceTab,
  canAssignContactsToTeam,
  canManageTeam,
  canUseIntegrationPlatform,
  getDefaultTabForRole,
} from './utils/rbac';
import { onAuthStateChanged, signInWithPopup, signOut, User as FirebaseUser } from 'firebase/auth';
import { auth, googleAuthProvider } from './lib/firebase';
import * as firestoreSync from './services/firestoreSyncService';
import {
  Contact,
  Campaign,
  ChatMessage,
  AutoResponseRule,
  WebhookEndpoint,
  WebhookLog,
  WordPressConfig,
  GoogleContactsSync,
  TelegramBotConfig,
  MTProtoConfig,
  AuditLog,
  CloudFile,
  UserAccount,
  SignupRequest,
  UserbotSession,
  AudienceList,
  CampaignBackupSnapshot,
  CampaignRecipientCheckpoint,
  ModeratorRoutingConfig,
  AppNotification,
  UserRole,
  ConsentRecoveryItem,
  TelethonQueuedTarget,
  MessagingPlatform,
  IntegrationsSection,
  PublicAuthConfig,
  OptInLead,
  AdminTelegramContactConfig,
  SignupPlatform,
  BroadcastImportPayload,
} from './types';

interface IntegrationsRouteState {
  section?: IntegrationsSection;
  platform?: MessagingPlatform;
  telegramSubTab?: 'userbot' | 'bot' | 'bot_system' | 'telegram_settings';
  nonce?: number;
}

interface ParsedAppRoute {
  viewMode?: 'portal' | 'website';
  activeTab?: TabId;
  chatContactId?: string;
  integrations?: IntegrationsRouteState;
}

function parseUrlToState(rawPath: string): ParsedAppRoute {
  const clean = String(rawPath || '/').split('?')[0].replace(/\/+$/, '') || '/';
  const lower = clean.toLowerCase();

  if (lower === '/website') return { viewMode: 'website' };
  if (lower === '/' || lower === '/dashboard') return { viewMode: 'portal', activeTab: 'dashboard' };
  if (lower === '/campaigns' || lower === '/broadcast') return { viewMode: 'portal', activeTab: 'campaigns' };
  if (lower === '/phone-filter' || lower === '/filtering') return { viewMode: 'portal', activeTab: 'phone_filter' };
  if (lower === '/contacts') return { viewMode: 'portal', activeTab: 'contacts' };
  if (lower === '/wordpress' || lower.startsWith('/wordpress/')) {
    return { viewMode: 'portal', activeTab: 'wordpress' };
  }
  if (lower === '/cloud-storage') return { viewMode: 'portal', activeTab: 'cloud_storage' };
  if (lower === '/team-rbac') return { viewMode: 'portal', activeTab: 'team_rbac' };
  if (lower === '/audit-logs') return { viewMode: 'portal', activeTab: 'audit_logs' };

  if (lower === '/live-chat' || lower.startsWith('/live-chat/')) {
    const seg = clean.slice('/live-chat'.length).replace(/^\/+/, '');
    return {
      viewMode: 'portal',
      activeTab: 'live_chat',
      chatContactId: seg ? decodeURIComponent(seg) : undefined,
    };
  }

  if (lower === '/integrations' || lower.startsWith('/integrations/')) {
    const sub = lower.slice('/integrations'.length).replace(/^\/+/, '');
    if (!sub || sub === 'platforms') {
      return {
        viewMode: 'portal',
        activeTab: 'integrations',
        integrations: { section: 'platforms', platform: 'whatsapp', nonce: Date.now() },
      };
    }
    if (sub === 'proxy-pool' || sub === 'proxies') {
      return {
        viewMode: 'portal',
        activeTab: 'integrations',
        integrations: { section: 'proxy_pool', nonce: Date.now() },
      };
    }
    if (sub === 'webhooks' || sub === 'tokens') {
      return {
        viewMode: 'portal',
        activeTab: 'integrations',
        integrations: { section: 'webhooks', nonce: Date.now() },
      };
    }
    if (sub === 'telegram' || sub.startsWith('telegram/')) {
      const tgSub = sub.slice('telegram'.length).replace(/^\/+/, '');
      const tgMap: Record<string, 'userbot' | 'bot' | 'bot_system' | 'telegram_settings'> = {
        userbot: 'userbot',
        bot: 'bot',
        'bot-system': 'bot_system',
        bot_system: 'bot_system',
        settings: 'telegram_settings',
        telegram_settings: 'telegram_settings',
      };
      return {
        viewMode: 'portal',
        activeTab: 'integrations',
        integrations: {
          section: 'platforms',
          platform: 'telegram',
          telegramSubTab: tgMap[tgSub] || 'userbot',
          nonce: Date.now(),
        },
      };
    }
    const platformSlugs: MessagingPlatform[] = [
      'whatsapp',
      'viber',
      'textnow',
      'sms',
      'messenger',
      'tiktok',
      'snapchat',
      'telegram',
    ];
    if (platformSlugs.includes(sub as MessagingPlatform)) {
      return {
        viewMode: 'portal',
        activeTab: 'integrations',
        integrations: {
          section: 'platforms',
          platform: sub as MessagingPlatform,
          nonce: Date.now(),
        },
      };
    }
    return {
      viewMode: 'portal',
      activeTab: 'integrations',
      integrations: { section: 'platforms', nonce: Date.now() },
    };
  }

  return { viewMode: 'portal', activeTab: 'dashboard' };
}

function buildPathFromState(params: {
  viewMode: 'portal' | 'website';
  activeTab: TabId;
  selectedChatContactId: string;
  integrationsRoute: IntegrationsRouteState | null;
}): string {
  if (params.viewMode === 'website') return '/website';
  switch (params.activeTab) {
    case 'dashboard':
      return '/dashboard';
    case 'campaigns':
      return '/campaigns';
    case 'phone_filter':
      return '/phone-filter';
    case 'contacts':
      return '/contacts';
    case 'live_chat':
      return params.selectedChatContactId
        ? `/live-chat/${encodeURIComponent(params.selectedChatContactId)}`
        : '/live-chat';
    case 'wordpress':
      return '/wordpress/overview';
    case 'cloud_storage':
      return '/cloud-storage';
    case 'team_rbac':
      return '/team-rbac';
    case 'audit_logs':
      return '/audit-logs';
    case 'integrations': {
      const sec = params.integrationsRoute?.section || 'platforms';
      if (sec === 'proxy_pool') return '/integrations/proxy-pool';
      if (sec === 'webhooks') return '/integrations/webhooks';
      const plat = params.integrationsRoute?.platform || 'whatsapp';
      if (plat === 'telegram') {
        const tg = params.integrationsRoute?.telegramSubTab || 'userbot';
        if (tg === 'bot') return '/integrations/telegram/bot';
        if (tg === 'bot_system') return '/integrations/telegram/bot-system';
        if (tg === 'telegram_settings') return '/integrations/telegram/settings';
        return '/integrations/telegram/userbot';
      }
      return `/integrations/${plat}`;
    }
    default:
      return '/dashboard';
  }
}

const SESSION_TOKEN_KEY = 'telepulse_tab_auth_token_v1';

function isAdminLoginPath(rawPath: string): boolean {
  const clean = String(rawPath || '/').split('?')[0].replace(/\/+$/, '').toLowerCase() || '/';
  return clean === '/admin' || clean === '/admin/login';
}

const STATUS_RANK: Record<ChatMessage['status'], number> = {
  sent: 1,
  delivered: 2,
  read: 3,
};

function mergeChatMessageLists(
  existingList: ChatMessage[] = [],
  incomingList: ChatMessage[] = []
): ChatMessage[] {
  if (existingList.length === 0) return deduplicateMessageList(incomingList);
  if (incomingList.length === 0) return deduplicateMessageList(existingList);

  const merged: ChatMessage[] = [];

  const upsert = (msg: ChatMessage, fromServer: boolean) => {
    if (!msg || !msg.id) return;
    const matchIdx = merged.findIndex((existing) => areChatMessagesDuplicate(existing, msg));
    if (matchIdx === -1) {
      merged.push(msg);
      return;
    }

    const prevMsg = merged[matchIdx];
    const prevRank = STATUS_RANK[prevMsg.status] || 0;
    const nextRank = STATUS_RANK[msg.status] || 0;
    const bestStatus = nextRank >= prevRank ? msg.status : prevMsg.status;
    const serverConfirmed = fromServer && !msg.deliveryFailed;
    const bestText =
      normalizeMediaPlaceholderText(prevMsg.text) === '__MEDIA_PLACEHOLDER__' &&
      normalizeMediaPlaceholderText(msg.text) !== '__MEDIA_PLACEHOLDER__' &&
      msg.text
        ? msg.text
        : prevMsg.text && normalizeMediaPlaceholderText(prevMsg.text) !== '__MEDIA_PLACEHOLDER__'
        ? prevMsg.text
        : msg.text || prevMsg.text;
    const bestUrl =
      (prevMsg.attachment?.url && !prevMsg.attachment.url.startsWith('data:') ? prevMsg.attachment.url : '') ||
      (msg.attachment?.url && !msg.attachment.url.startsWith('data:') ? msg.attachment.url : '') ||
      msg.attachment?.url ||
      prevMsg.attachment?.url;

    merged[matchIdx] = {
      ...prevMsg,
      ...msg,
      id: prevMsg.id,
      text: bestText,
      status: bestStatus,
      createdAtMs: prevMsg.createdAtMs ?? msg.createdAtMs,
      externalMessageId: msg.externalMessageId || prevMsg.externalMessageId,
      originalText: msg.originalText || prevMsg.originalText,
      translatedLang: msg.translatedLang || prevMsg.translatedLang,
      replyTo: msg.replyTo || prevMsg.replyTo,
      attachment:
        prevMsg.attachment || msg.attachment
          ? {
              ...(prevMsg.attachment || msg.attachment!),
              ...(msg.attachment || {}),
              ...(bestUrl ? { url: bestUrl } : {}),
            }
          : undefined,
      mediaUrl:
        (prevMsg.mediaUrl && !prevMsg.mediaUrl.startsWith('data:') ? prevMsg.mediaUrl : undefined) ||
        msg.mediaUrl ||
        prevMsg.mediaUrl,
      reactions: msg.reactions || prevMsg.reactions,
      isPinned: typeof msg.isPinned === 'boolean' ? msg.isPinned : prevMsg.isPinned,
      deliveryFailed: serverConfirmed ? false : msg.deliveryFailed ?? prevMsg.deliveryFailed,
      deliveryError: serverConfirmed ? undefined : msg.deliveryError ?? prevMsg.deliveryError,
    };
  };

  for (const m of existingList) upsert(m, false);
  for (const m of incomingList) upsert(m, true);

  const hasTimestamps = merged.some((m) => typeof m.createdAtMs === 'number' && m.createdAtMs > 0);
  if (hasTimestamps) {
    return merged
      .map((m, idx) => ({ m, idx }))
      .sort((a, b) => {
        const ta = a.m.createdAtMs || 0;
        const tb = b.m.createdAtMs || 0;
        if (ta > 0 && tb > 0 && ta !== tb) return ta - tb;
        return a.idx - b.idx;
      })
      .map((entry) => entry.m);
  }
  return merged;
}

function mergeChatMaps(
  prev: Record<string, ChatMessage[]>,
  incoming: Record<string, ChatMessage[]>,
  explicitlyCleared = false
): Record<string, ChatMessage[]> {
  if (explicitlyCleared) return {};
  if (!incoming || typeof incoming !== 'object') return prev;
  const allKeys = new Set<string>([...Object.keys(prev || {}), ...Object.keys(incoming)]);
  const next: Record<string, ChatMessage[]> = {};
  for (const contactId of allKeys) {
    const merged = mergeChatMessageLists(prev?.[contactId] || [], incoming?.[contactId] || []);
    if (merged.length > 0) {
      next[contactId] = merged;
    }
  }
  return next;
}

function mergeContactLists(prev: Contact[], incoming: Contact[], explicitlyCleared = false): Contact[] {
  if (explicitlyCleared) return [];
  if (!Array.isArray(incoming)) return prev;
  const kept: Contact[] = [];
  const byIdIdx = new Map<string, number>();
  const byKeyIdx = new Map<string, number>();

  const register = (c: Contact, idx: number) => {
    if (c.id) byIdIdx.set(c.id, idx);
    for (const { key } of getContactIdentityKeys(c)) {
      byKeyIdx.set(key, idx);
    }
  };

  for (const c of prev) {
    if (!c?.id) continue;
    const keys = getContactIdentityKeys(c);
    const matchIdx = byIdIdx.get(c.id) ?? keys.map((k) => byKeyIdx.get(k.key)).find((v) => v !== undefined);
    if (matchIdx !== undefined) {
      const merged = mergeContactPair(kept[matchIdx], c);
      kept[matchIdx] = merged;
      register(merged, matchIdx);
    } else {
      const idx = kept.length;
      kept.push(c);
      register(c, idx);
    }
  }

  for (const c of incoming) {
    if (!c?.id) continue;
    const keys = getContactIdentityKeys(c);
    const matchIdx = byIdIdx.get(c.id) ?? keys.map((k) => byKeyIdx.get(k.key)).find((v) => v !== undefined);
    if (matchIdx !== undefined) {
      const merged = mergeContactPair(c.id === kept[matchIdx].id ? { ...kept[matchIdx], ...c } : kept[matchIdx], c);
      kept[matchIdx] = merged;
      register(merged, matchIdx);
    } else {
      const idx = kept.length;
      kept.push(c);
      register(c, idx);
    }
  }

  return kept;
}

export default function App() {
  const initialParsedRoute = useMemo(
    () =>
      typeof window !== 'undefined'
        ? parseUrlToState(window.location.pathname)
        : ({ viewMode: 'portal', activeTab: 'dashboard' } as ParsedAppRoute),
    []
  );
  const [theme, setTheme] = useState<'dark' | 'light'>(() => storageService.getTheme());
  const [lang, setLang] = useState<SupportedLanguage>('en');
  const [siteLang, setSiteLang] = useState<string>(() => storageService.getLanguage());
  const [isTranslatingSite, setIsTranslatingSite] = useState(false);
  const [viewMode, setViewMode] = useState<'portal' | 'website'>(
    initialParsedRoute.viewMode || 'portal'
  );
  const [activeTab, setActiveTab] = useState<TabId>(
    initialParsedRoute.activeTab || 'dashboard'
  );
  const [selectedChatContactId, setSelectedChatContactId] = useState<string>(
    initialParsedRoute.chatContactId || ''
  );
  const [telethonTargets, setTelethonTargets] = useState<TelethonQueuedTarget[]>(() => {
    try {
      const saved = localStorage.getItem('telepulse_telethon_targets_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });
  useEffect(() => {
    try {
      localStorage.setItem('telepulse_telethon_targets_v1', JSON.stringify(telethonTargets));
    } catch {}
  }, [telethonTargets]);
  const [pendingBroadcastImport, setPendingBroadcastImport] = useState<BroadcastImportPayload | null>(null);
  const [broadcastQueueContactIds, setBroadcastQueueContactIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('telepulse_broadcast_queue_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return Array.from(new Set(parsed.map(String).filter(Boolean)));
      }
    } catch {}
    return [];
  });
  useEffect(() => {
    try {
      localStorage.setItem('telepulse_broadcast_queue_v1', JSON.stringify(broadcastQueueContactIds));
    } catch {}
  }, [broadcastQueueContactIds]);
  const [broadcastCampaignMap, setBroadcastCampaignMap] = useState<Record<string, string[]>>(() => {
    try {
      const raw = localStorage.getItem('telepulse_broadcast_campaign_map_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {}
    return {};
  });
  const broadcastCampaignMapRef = useRef<Record<string, string[]>>(broadcastCampaignMap);
  useEffect(() => {
    broadcastCampaignMapRef.current = broadcastCampaignMap;
    try {
      localStorage.setItem('telepulse_broadcast_campaign_map_v1', JSON.stringify(broadcastCampaignMap));
    } catch {}
  }, [broadcastCampaignMap]);
  const [broadcastCompletionNotice, setBroadcastCompletionNotice] = useState<string | null>(null);

  const handleAddToBroadcastQueue = useCallback((ids: string[]) => {
    const clean = Array.from(new Set(ids.map(String).filter(Boolean)));
    if (clean.length === 0) return;
    setBroadcastQueueContactIds((prev) => Array.from(new Set([...prev, ...clean])));
  }, []);

  const handleRemoveFromBroadcastQueue = useCallback((ids: string[]) => {
    const removeSet = new Set(ids.map(String).filter(Boolean));
    if (removeSet.size === 0) return;
    setBroadcastQueueContactIds((prev) => prev.filter((id) => !removeSet.has(id)));
  }, []);

  const handleClearBroadcastQueue = useCallback(() => {
    setBroadcastQueueContactIds([]);
  }, []);
  const [integrationsRouting, setIntegrationsRouting] = useState<IntegrationsRouteState | null>(
    initialParsedRoute.integrations || null
  );
  const [liveIntegrationsRoute, setLiveIntegrationsRoute] = useState<IntegrationsRouteState | null>(
    initialParsedRoute.integrations || { section: 'platforms', platform: 'whatsapp', telegramSubTab: 'userbot' }
  );
  const suppressNextPushRef = useRef(false);
  const [isFullScreen, setIsFullScreen] = useState<boolean>(false);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('telepulse_sidebar_width'));
      return saved >= 190 && saved <= 420 ? saved : 256;
    } catch {
      return 256;
    }
  });
  const [moduleWidthPct, setModuleWidthPct] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('telepulse_module_width_pct'));
      return saved >= 55 && saved <= 100 ? saved : 100;
    } catch {
      return 100;
    }
  });
  const [moduleScale, setModuleScale] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('telepulse_module_scale'));
      return saved >= 80 && saved <= 120 ? saved : 100;
    } catch {
      return 100;
    }
  });
  const [activeDragHandle, setActiveDragHandle] = useState<'sidebar' | 'module' | 'ws_left' | 'ws_right' | 'ws_top' | 'ws_bottom' | null>(null);
  const [workspaceMargins, setWorkspaceMargins] = useState<WorkspaceFrameMargins>(() => getWorkspaceMargins());
  const [layoutEditMode, setLayoutEditMode] = useState<boolean>(false);
  const mainContentRef = useRef<HTMLElement>(null);

  // Users, Per-Tab Server Session & Strict RBAC
  // Session token is stored per browser tab in sessionStorage (never shared/wiped across users on logout)
  const [allUsers, setAllUsers] = useState<UserAccount[]>(() => storageService.getUsers());
  const [signupRequests, setSignupRequests] = useState<SignupRequest[]>([]);
  const [authenticatedUser, setAuthenticatedUser] = useState<UserAccount | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(() => {
    try {
      return typeof window !== 'undefined' ? window.sessionStorage.getItem(SESSION_TOKEN_KEY) : null;
    } catch {
      return null;
    }
  });
  const authTokenRef = useRef<string | null>(null);
  authTokenRef.current = authToken;
  const [sessionChecking, setSessionChecking] = useState<boolean>(true);
  const [showAppearanceModal, setShowAppearanceModal] = useState<boolean>(false);
  const [appearance, setAppearance] = useState<AppearancePreferences>(() => getAppearancePreferences());
  const [autoCache, setAutoCache] = useState<AutoCachePreferences>(() => getAutoCachePreferences());
  const [autoChatSync, setAutoChatSync] = useState<AutoChatSyncPreferences>(() => getAutoChatSyncPreferences());
  const [isAdminLoginRoute, setIsAdminLoginRoute] = useState<boolean>(() =>
    typeof window !== 'undefined' ? isAdminLoginPath(window.location.pathname) : false
  );
  const [adminPasswordConfigured, setAdminPasswordConfigured] = useState<boolean>(true);
  const [authorizedAdminEmail, setAuthorizedAdminEmail] = useState<string>('');
  const [publicAuthConfig, setPublicAuthConfig] = useState<PublicAuthConfig>({
    adminTelegramContact: {
      handle: 'telepulse_admin',
      url: 'https://t.me/telepulse_admin',
      label: 'Contact Admin on Telegram',
    },
    telegramBotUsername: '',
    adminPasswordConfigured: true,
    googleAdminConfigured: false,
  });
  const [optInLeads, setOptInLeads] = useState<OptInLead[]>([]);
  const [isRefreshingApp, setIsRefreshingApp] = useState<boolean>(false);
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState<boolean>(false);
  const [gmpQuotaDismissed, setGmpQuotaDismissed] = useState<boolean>(false);
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(false);
  const currentUser: UserAccount = authenticatedUser || {
    id: '',
    username: '',
    name: '',
    email: '',
    role: 'member',
    status: 'suspended',
    googleLinked: false,
    avatar: '',
    department: '',
    assignedPort: 0,
  };

  // Universal Notification Center State
  const [liveNotifications, setLiveNotifications] = useState<AppNotification[]>([]);
  const [notifReadIds, setNotifReadIds] = useState<string[]>([]);
  const [notifDismissedIds, setNotifDismissedIds] = useState<string[]>([]);
  const [notifSoundEnabled, setNotifSoundEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('telepulse_notif_sound') !== 'false';
    } catch {
      return true;
    }
  });
  const [notifDesktopEnabled, setNotifDesktopEnabled] = useState<boolean>(() => {
    try {
      return (
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted' &&
        localStorage.getItem('telepulse_notif_desktop') === 'true'
      );
    } catch {
      return false;
    }
  });
  const [toastNotification, setToastNotification] = useState<AppNotification | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const notifSoundRef = useRef(notifSoundEnabled);
  notifSoundRef.current = notifSoundEnabled;
  const notifDesktopRef = useRef(notifDesktopEnabled);
  notifDesktopRef.current = notifDesktopEnabled;
  const seenPendingReqIdsRef = useRef<Set<string>>(new Set());
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [undoItems, setUndoItems] = useState<UndoToastItem[]>([]);
  const undoTimersRef = useRef<Map<string, number>>(new Map());
  const pendingUndoDeletesRef = useRef<Map<string, UndoToastItem>>(new Map());

  const enqueueUndoDelete = useCallback(
    (payload: { label: string; detail?: string; onUndo: () => void; onCommit: () => void }) => {
      const id = `undo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const durationMs = 5000;
      const item: UndoToastItem = {
        id,
        label: payload.label,
        detail: payload.detail,
        createdAt: Date.now(),
        durationMs,
        onUndo: payload.onUndo,
        onCommit: payload.onCommit,
      };
      pendingUndoDeletesRef.current.set(id, item);
      setUndoItems((prev) => [...prev.slice(-2), item]);
      const timer = window.setTimeout(() => {
        undoTimersRef.current.delete(id);
        const pending = pendingUndoDeletesRef.current.get(id);
        pendingUndoDeletesRef.current.delete(id);
        setUndoItems((prev) => prev.filter((x) => x.id !== id));
        if (pending) pending.onCommit();
      }, durationMs);
      undoTimersRef.current.set(id, timer);
    },
    []
  );

  const handleUndoToast = useCallback((id: string) => {
    const timer = undoTimersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      undoTimersRef.current.delete(id);
    }
    const pending = pendingUndoDeletesRef.current.get(id);
    pendingUndoDeletesRef.current.delete(id);
    setUndoItems((prev) => prev.filter((x) => x.id !== id));
    if (pending) pending.onUndo();
  }, []);

  const handleDismissUndoToast = useCallback((id: string) => {
    const timer = undoTimersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      undoTimersRef.current.delete(id);
    }
    const pending = pendingUndoDeletesRef.current.get(id);
    pendingUndoDeletesRef.current.delete(id);
    setUndoItems((prev) => prev.filter((x) => x.id !== id));
    if (pending) pending.onCommit();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  useEffect(() => {
    return () => {
      undoTimersRef.current.forEach((t) => window.clearTimeout(t));
      undoTimersRef.current.clear();
    };
  }, []);

  // Core Data
  const [contacts, setContacts] = useState<Contact[]>(() => storageService.getContacts());
  const [campaigns, setCampaigns] = useState<Campaign[]>(() => storageService.getCampaigns());
  const [chats, setChats] = useState<Record<string, ChatMessage[]>>(() => storageService.getChats());
  const [autoResponses, setAutoResponses] = useState<AutoResponseRule[]>(() => storageService.getAutoResponses());
  const [webhooks, setWebhooks] = useState<WebhookEndpoint[]>(() => storageService.getWebhooks());
  const [webhookLogs, setWebhookLogs] = useState<WebhookLog[]>(() => storageService.getWebhookLogs());
  const [wpConfig, setWpConfig] = useState<WordPressConfig>(() => storageService.getWordPressConfig());
  const [googleSync, setGoogleSync] = useState<GoogleContactsSync>(() => storageService.getGoogleSync());
  const [botConfig, setBotConfig] = useState<TelegramBotConfig>(() => storageService.getBotConfig());
  const [mtprotoConfig, setMtprotoConfig] = useState<MTProtoConfig>(() => storageService.getMTProtoConfig());
  const [userbotSessions, setUserbotSessions] = useState<UserbotSession[]>(() => storageService.getUserbotSessions());
  const [audienceLists, setAudienceLists] = useState<AudienceList[]>(() => storageService.getAudienceLists());
  const [campaignBackups, setCampaignBackups] = useState<CampaignBackupSnapshot[]>(() =>
    storageService.getCampaignBackups()
  );
  const [cloudFiles, setCloudFiles] = useState<CloudFile[]>(() => storageService.getCloudFiles());
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(() => storageService.getAuditLogs());
  const [moderatorRouting, setModeratorRouting] = useState<ModeratorRoutingConfig>(() =>
    storageService.getModeratorRouting()
  );

  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [firebaseAuthLoading, setFirebaseAuthLoading] = useState<boolean>(false);
  const [firebaseAuthError, setFirebaseAuthError] = useState<string | null>(null);
  const firebaseUidRef = useRef<string | null>(null);
  firebaseUidRef.current = firebaseUser?.uid || null;

  const contactsRef = useRef(contacts);
  contactsRef.current = contacts;
  const chatsRef = useRef(chats);
  chatsRef.current = chats;
  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;
  const allUsersRef = useRef(allUsers);
  allUsersRef.current = allUsers;
  const moderatorRoutingRef = useRef(moderatorRouting);
  moderatorRoutingRef.current = moderatorRouting;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const selectedChatContactIdRef = useRef(selectedChatContactId);
  selectedChatContactIdRef.current = selectedChatContactId;
  const recentlyDeletedContactIdsRef = useRef<Set<string>>(new Set());
  const markContactsDeletedLocally = useCallback((ids: string[]) => {
    ids.forEach((id) => {
      if (!id) return;
      recentlyDeletedContactIdsRef.current.add(id);
      window.setTimeout(() => {
        recentlyDeletedContactIdsRef.current.delete(id);
      }, 60_000);
    });
  }, []);
  const initialStateRef = useRef({
    contacts,
    campaigns,
    chats,
    autoResponses,
    webhooks,
    userbotSessions,
    audienceLists,
    cloudFiles,
    wpConfig,
    googleSync,
    botConfig,
    mtprotoConfig,
    moderatorRouting,
  });

  // Firebase Auth & Real-Time Firestore Subscription (only active once auth is ready & signed in)
  useEffect(() => {
    let unsubFirestore: (() => void) | null = null;
    let cancelled = false;

    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      if (unsubFirestore) {
        unsubFirestore();
        unsubFirestore = null;
      }
      setFirebaseUser(user);
      setAuthReady(true);

      if (!user || cancelled) return;

      try {
        await firestoreSync.ensureFirebaseUserProfile(user);
        await firestoreSync.seedWorkspaceIfEmpty(user.uid, initialStateRef.current);
        if (cancelled) return;

        unsubFirestore = firestoreSync.subscribeWorkspaceCollections(user.uid, {
          onContacts: (incomingContacts) => {
            const cleaned = incomingContacts.filter((c) => !recentlyDeletedContactIdsRef.current.has(c.id));
            setContacts((prev) => mergeContactLists(prev, cleaned).filter((c) => !recentlyDeletedContactIdsRef.current.has(c.id)));
          },
          onCampaigns: setCampaigns,
          onChats: (incomingChats) => {
            const cleanedChats: Record<string, ChatMessage[]> = {};
            for (const [cid, list] of Object.entries(incomingChats)) {
              if (!recentlyDeletedContactIdsRef.current.has(cid)) cleanedChats[cid] = list;
            }
            setChats((prev) => {
              const merged = mergeChatMaps(prev, cleanedChats);
              for (const delId of recentlyDeletedContactIdsRef.current) {
                delete merged[delId];
              }
              return merged;
            });
          },
          onAutoResponses: setAutoResponses,
          onWebhooks: setWebhooks,
          onWebhookLogs: setWebhookLogs,
          onUserbotSessions: setUserbotSessions,
          onAudienceLists: setAudienceLists,
          onCampaignBackups: setCampaignBackups,
          onCloudFiles: setCloudFiles,
          onAuditLogs: setAuditLogs,
          onSetting: (key, payload) => {
            if (key === 'wordpress') setWpConfig((prev) => ({ ...prev, ...payload }));
            else if (key === 'googleSync') setGoogleSync((prev) => ({ ...prev, ...payload }));
            else if (key === 'botConfig') setBotConfig((prev) => ({ ...prev, ...payload }));
            else if (key === 'mtprotoConfig') setMtprotoConfig((prev) => ({ ...prev, ...payload }));
            else if (key === 'moderatorRouting') setModeratorRouting((prev) => ({ ...prev, ...payload }));
          },
        });
      } catch (err: any) {
        console.error('Firestore initialization error:', err);
      }
    });

    return () => {
      cancelled = true;
      unsubAuth();
      if (unsubFirestore) unsubFirestore();
    };
  }, []);

  const refreshPublicAuthConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/public-config');
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setPublicAuthConfig({
          adminTelegramContact: data.adminTelegramContact || {
            handle: 'telepulse_admin',
            url: 'https://t.me/telepulse_admin',
            label: 'Contact Admin on Telegram',
          },
          telegramBotUsername: data.telegramBotUsername || '',
          adminPasswordConfigured: Boolean(data.adminPasswordConfigured),
          googleAdminConfigured: Boolean(data.googleAdminConfigured),
        });
        setAdminPasswordConfigured(Boolean(data.adminPasswordConfigured));
      }
    } catch {}
  }, []);

  const fetchOptInLeads = useCallback(async (tokenOverride?: string | null) => {
    const token = tokenOverride ?? authTokenRef.current;
    if (!token) return;
    try {
      const res = await fetch('/api/optin-leads', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && Array.isArray(data.leads)) {
        setOptInLeads(data.leads);
      }
    } catch {}
  }, []);

  const fetchServerAuditLogs = useCallback(async (tokenOverride?: string | null) => {
    const token = tokenOverride ?? authTokenRef.current;
    if (!token) return;
    try {
      const res = await fetch('/api/audit-logs', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && Array.isArray(data.logs)) {
        const mapped: AuditLog[] = data.logs.map((entry: any) => ({
          id: String(entry.id),
          userId: String(entry.userId || ''),
          userName: String(entry.userName || 'System'),
          action: String(entry.action || 'SYSTEM_EVENT'),
          entity: String(entry.entity || entry.resource || 'System'),
          details: String(entry.details || ''),
          timestamp: String(entry.timestamp || ''),
          ipAddress: String(entry.ipAddress || '127.0.0.1'),
        }));
        const localLogs = storageService.getAuditLogs();
        const merged = new Map<string, AuditLog>();
        for (const item of [...mapped, ...localLogs]) {
          if (item?.id && !merged.has(item.id)) {
            merged.set(item.id, item);
          }
        }
        setAuditLogs(
          Array.from(merged.values())
            .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
            .slice(0, 500)
        );
      }
    } catch {}
  }, []);

  useEffect(() => {
    const onQuotaExceeded = () => {
      setGmpQuotaExceeded(true);
      setGmpQuotaDismissed(false);
    };
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  useEffect(() => {
    let active = true;
    void refreshPublicAuthConfig();
    fetch('/api/auth/status')
      .then((r) => r.json())
      .then((data) => {
        if (active && data?.success) {
          setAdminPasswordConfigured(Boolean(data.adminPasswordConfigured));
        }
      })
      .catch(() => {});

    let savedToken: string | null = null;
    try {
      savedToken = window.sessionStorage.getItem(SESSION_TOKEN_KEY);
    } catch {}
    // Always query /api/auth/me with HttpOnly cookie credentials so sessions persist across reloads/restarts
    fetch('/api/auth/me', {
      credentials: 'include',
      headers: savedToken ? { Authorization: `Bearer ${savedToken}` } : undefined,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active) return;
        if (data?.success && data?.user) {
          // Always land admins/super admins on Dashboard and members on full-screen Live Chat on initial load
          applyAuthenticatedSession(data.user, data.token || savedToken || '', false);
        } else {
          try {
            window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
          } catch {}
          try {
            (window as any).__telepluseAuthToken = '';
          } catch {}
          authTokenRef.current = null;
          setAuthToken(null);
          setAuthenticatedUser(null);
          setIsLoggedIn(false);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setSessionChecking(false);
      });

    return () => {
      active = false;
    };
  }, [refreshPublicAuthConfig]);

  useEffect(() => {
    applyAppearancePreferences(appearance);
  }, [appearance]);

  const playNotificationChime = useCallback((category: AppNotification['category'] = 'system') => {
    if (!notifSoundRef.current) return;
    if (category === 'chat') {
      playLiveChatRingtone();
    } else {
      playSystemNotificationRingtone();
    }
  }, []);

  const pushLiveNotification = useCallback(
    (notif: Omit<AppNotification, 'id' | 'timestamp'> & { id?: string; timestamp?: string }) => {
      const item: AppNotification = {
        id: notif.id || `live_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: notif.timestamp || new Date().toISOString(),
        category: notif.category,
        severity: notif.severity,
        title: notif.title,
        message: notif.message,
        targetTab: notif.targetTab,
        targetContactId: notif.targetContactId,
      };
      setLiveNotifications((prev) => [item, ...prev.filter((p) => p.id !== item.id)].slice(0, 40));
      setToastNotification(item);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => {
        setToastNotification(null);
      }, 5000);

      playNotificationChime(item.category);

      if (notifDesktopRef.current && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          new Notification(item.title, { body: item.message });
        } catch {}
      }
    },
    [playNotificationChime]
  );

  // Load read/dismissed notification state per logged-in user
  useEffect(() => {
    if (!authenticatedUser?.id) return;
    try {
      const savedRead = JSON.parse(localStorage.getItem(`telepulse_notif_read_${authenticatedUser.id}`) || '[]');
      const savedDismissed = JSON.parse(
        localStorage.getItem(`telepulse_notif_dismissed_${authenticatedUser.id}`) || '[]'
      );
      setNotifReadIds(Array.isArray(savedRead) ? savedRead : []);
      setNotifDismissedIds(Array.isArray(savedDismissed) ? savedDismissed : []);
    } catch {
      setNotifReadIds([]);
      setNotifDismissedIds([]);
    }
  }, [authenticatedUser?.id]);

  useEffect(() => {
    if (!authenticatedUser?.id) return;
    try {
      localStorage.setItem(
        `telepulse_notif_read_${authenticatedUser.id}`,
        JSON.stringify(notifReadIds.slice(-300))
      );
    } catch {}
  }, [authenticatedUser?.id, notifReadIds]);

  useEffect(() => {
    if (!authenticatedUser?.id) return;
    try {
      localStorage.setItem(
        `telepulse_notif_dismissed_${authenticatedUser.id}`,
        JSON.stringify(notifDismissedIds.slice(-300))
      );
    } catch {}
  }, [authenticatedUser?.id, notifDismissedIds]);

  const fetchAdminUsers = async (tokenOverride?: string | null, announceNewSignups = false) => {
    const token = tokenOverride ?? authTokenRef.current;
    if (!token) return;
    try {
      const res = await fetch('/api/auth/users', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && Array.isArray(data.users)) {
        setAllUsers(data.users);
        const nextReqs: SignupRequest[] = Array.isArray(data.signupRequests) ? data.signupRequests : [];
        setSignupRequests(nextReqs);
        if (data.authorizedAdminEmail) setAuthorizedAdminEmail(String(data.authorizedAdminEmail));
        if (typeof data.adminPasswordConfigured === 'boolean') {
          setAdminPasswordConfigured(data.adminPasswordConfigured);
        }

        const pendingReqs = nextReqs.filter((r) => r.status === 'pending');
        if (announceNewSignups) {
          for (const reqItem of pendingReqs) {
            if (!seenPendingReqIdsRef.current.has(reqItem.id)) {
              pushLiveNotification({
                id: `live_signup_${reqItem.id}`,
                category: 'approval',
                severity: 'warning',
                title: 'New Account Approval Request',
                message: `${reqItem.name} (@${reqItem.username}) applied for ${reqItem.requestedRole} access.`,
                targetTab: 'team_rbac',
                timestamp: reqItem.createdAt,
              });
            }
          }
        }
        seenPendingReqIdsRef.current = new Set(pendingReqs.map((r) => r.id));
      }
    } catch {}
  };

  useEffect(() => {
    if (!isLoggedIn || !canManageTeam(authenticatedUser) || !authToken) {
      return;
    }
    const intervalId = window.setInterval(() => {
      if (document.hidden) return;
      void fetchAdminUsers(authTokenRef.current, true);
    }, 25000);
    return () => window.clearInterval(intervalId);
  }, [isLoggedIn, authenticatedUser?.role, authToken]);

  // Keep user Online/Offline presence active via heartbeat every 20s (paused when tab hidden)
  useEffect(() => {
    if (!isLoggedIn || !authToken) return;
    const sendHeartbeat = () => {
      if (document.hidden) return;
      const token = authTokenRef.current;
      if (!token) return;
      void fetch('/api/auth/heartbeat', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    };
    const handleVisibility = () => {
      if (!document.hidden) sendHeartbeat();
    };
    sendHeartbeat();
    const timer = window.setInterval(sendHeartbeat, 20000);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isLoggedIn, authToken]);

  const syncContactsToServer = async (nextContacts: Contact[]) => {
    const token = authTokenRef.current;
    if (!token || !canAccessContacts(currentUserRef.current)) return;
    try {
      await fetch('/api/crm/contacts', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ contacts: nextContacts }),
      });
    } catch {}
  };

  const fetchSharedCrmState = async (
    tokenOverride?: string | null,
    userRoleOverride?: UserRole,
    allowBootstrap = false,
    forceReplace = false
  ) => {
    const token = tokenOverride ?? authTokenRef.current;
    if (!token) return;
    const role = userRoleOverride ?? currentUserRef.current?.role;
    const hasScopedContacts = canAccessContacts({ role: role || 'member' });
    try {
      const res = await fetch('/api/crm/state', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) return;

      if (
        Array.isArray(data.assigneeDirectory) &&
        data.assigneeDirectory.length > 0 &&
        !canManageTeam({ role: role || 'member' })
      ) {
        setAllUsers(data.assigneeDirectory);
      }

      if (
        allowBootstrap &&
        !data.initialized &&
        !data.contactsExplicitlyCleared &&
        hasScopedContacts
      ) {
        const bootRes = await fetch('/api/crm/bootstrap', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            contacts: contactsRef.current,
            chats: chatsRef.current,
            moderatorRouting: moderatorRoutingRef.current,
          }),
        });
        const bootData = await bootRes.json().catch(() => ({}));
        if (bootRes.ok && bootData?.success) {
          if (Array.isArray(bootData.contacts)) setContacts(bootData.contacts);
          if (bootData.chats && typeof bootData.chats === 'object') setChats(bootData.chats);
          if (bootData.moderatorRouting) setModeratorRouting(bootData.moderatorRouting);
        }
        return;
      }

      const replaceDirectly =
        forceReplace || role === 'editor' || role === 'moderator' || role === 'member';
      if (Array.isArray(data.contacts) && (data.initialized || data.contactsExplicitlyCleared || replaceDirectly)) {
        setContacts((prev) => {
          if (data.contactsExplicitlyCleared) return [];
          if (replaceDirectly) return data.contacts;
          return mergeContactLists(prev, data.contacts);
        });
      }
      if (data.chats && typeof data.chats === 'object' && (data.initialized || data.contactsExplicitlyCleared || replaceDirectly)) {
        setChats((prev) => {
          if (data.contactsExplicitlyCleared) return {};
          if (replaceDirectly) {
            const cleanMap: Record<string, ChatMessage[]> = {};
            for (const [cid, list] of Object.entries(data.chats as Record<string, ChatMessage[]>)) {
              const deduped = deduplicateMessageList(list || []);
              if (deduped.length > 0) cleanMap[cid] = deduped;
            }
            return cleanMap;
          }
          return mergeChatMaps(prev, data.chats);
        });
      }
      if (data.moderatorRouting && typeof data.moderatorRouting === 'object') {
        setModeratorRouting((prev) => ({
          ...prev,
          ...data.moderatorRouting,
          contactsExplicitlyCleared: Boolean(data.contactsExplicitlyCleared),
        }));
      }
    } catch {}
  };

  const applyAuthenticatedSession = (user: UserAccount, token: string, preserveRoute = false) => {
    try {
      if (token) {
        window.sessionStorage.setItem(SESSION_TOKEN_KEY, token);
      }
      (window as any).__telepluseAuthToken = token || '';
    } catch {}
    authTokenRef.current = token;
    setAuthToken(token);
    setAuthenticatedUser(user);
    setIsLoggedIn(true);
    setFirebaseAuthError(null);
    const memberFullScreen = user.role === 'member';
    if (!preserveRoute) {
      setIsAdminLoginRoute(false);
      setActiveTab(getDefaultTabForRole(user) as TabId);
      setIsFullScreen(memberFullScreen);
      setViewMode('portal');
    } else if (!canAccessWorkspaceTab(user, activeTab)) {
      setActiveTab(getDefaultTabForRole(user) as TabId);
      setIsFullScreen(memberFullScreen);
      setViewMode('portal');
    } else if (memberFullScreen) {
      setIsFullScreen(true);
      setViewMode('portal');
    }

    storageService.logAction('USER_LOGGED_IN', 'Auth System', `User @${user.username} logged in as ${user.role}.`, user);
    setAuditLogs(storageService.getAuditLogs());
    if (canManageTeam(user)) {
      void fetchAdminUsers(token);
    }
    if (canAccessBroadcast(user)) {
      void fetchOptInLeads(token);
    }
    if (canAccessWebsiteSettings(user) !== 'none') {
      void fetchServerAuditLogs(token);
    }
    void fetchSharedCrmState(token, user.role, canAccessContacts(user));
  };

  const handleCredentialLogin = async (
    username: string,
    password: string
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success || !data?.token || !data?.user) {
        return { ok: false, error: data?.error || 'Invalid ID/username or password.' };
      }
      if (typeof data.adminPasswordConfigured === 'boolean') {
        setAdminPasswordConfigured(data.adminPasswordConfigured);
      }
      applyAuthenticatedSession(data.user, data.token);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Unable to reach authentication server.' };
    }
  };

  const handleAdminBackendLogin = async (
    payload: AdminBackendLoginPayload
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await fetch('/api/auth/admin-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success || !data?.token || !data?.user) {
        return { ok: false, error: data?.error || 'Invalid Administrator email, username, or password.' };
      }
      if (typeof data.adminPasswordConfigured === 'boolean') {
        setAdminPasswordConfigured(data.adminPasswordConfigured);
      }
      applyAuthenticatedSession(data.user, data.token);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Unable to reach Administrator authentication endpoint.' };
    }
  };

  const handleOneClickPlatformLogin = async (payload: {
    platform: SignupPlatform;
    identifier?: string;
    email?: string;
    phoneNumber?: string;
    password?: string;
    reuseActivePlatformSession?: boolean;
  }): Promise<OneClickPlatformLoginResult> => {
    try {
      if (payload.platform === 'gmail' && !payload.password) {
        try {
          const cred = await signInWithPopup(auth, googleAuthProvider);
          if (!cred.user) {
            return { ok: false, error: 'Google sign-in did not return an account.' };
          }
          const idToken = await cred.user.getIdToken();
          const res = await fetch('/api/auth/one-click-login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ platform: 'gmail', idToken }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data?.success && data?.token && data?.user) {
            if (typeof data.adminPasswordConfigured === 'boolean') {
              setAdminPasswordConfigured(data.adminPasswordConfigured);
            }
            applyAuthenticatedSession(data.user, data.token);
            return { ok: true };
          }
          await signOut(auth).catch(() => {});
          return {
            ok: false,
            needsSignup: Boolean(data?.needsSignup),
            prefill: data?.prefill,
            error: data?.error || 'Could not sign in with Gmail.',
          };
        } catch (err: any) {
          return {
            ok: false,
            error: err?.message || 'Google popup sign-in was cancelled or unavailable.',
          };
        }
      }

      const res = await fetch('/api/auth/one-click-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && data?.token && data?.user) {
        if (typeof data.adminPasswordConfigured === 'boolean') {
          setAdminPasswordConfigured(data.adminPasswordConfigured);
        }
        applyAuthenticatedSession(data.user, data.token);
        return { ok: true };
      }
      return {
        ok: false,
        error: data?.error,
        requiresCredentials: Boolean(data?.requiresCredentials),
        needsSignup: Boolean(data?.needsSignup),
        hasActivePlatformSession: Boolean(data?.hasActivePlatformSession),
        activeSessionPreview: data?.activeSessionPreview ?? null,
        message: data?.message,
        prefill: data?.prefill,
      };
    } catch {
      return { ok: false, error: 'Unable to reach 1-Click authentication service.' };
    }
  };

  const handleSignupRequest = async (
    payload: SignupApplicationPayload
  ): Promise<{ ok: boolean; message?: string; request?: SignupRequest; telegramDeepLink?: string; error?: string }> => {
    try {
      const res = await fetch('/api/auth/signup-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        return { ok: false, error: data?.error || 'Failed to submit signup application.' };
      }
      return {
        ok: true,
        message: data.message,
        request: data.request,
        telegramDeepLink: data.telegramDeepLink || data.telegramBotUrl,
      };
    } catch {
      return { ok: false, error: 'Unable to submit signup application.' };
    }
  };

  const handleBootstrapAdmin = async (
    payload: BootstrapAdminPayload
  ): Promise<{ ok: boolean; error?: string }> => {
    setFirebaseAuthError(null);
    setFirebaseAuthLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      if (!cred.user) {
        return { ok: false, error: 'Google sign-in did not return an account.' };
      }
      const idToken = await cred.user.getIdToken();
      const res = await fetch('/api/auth/bootstrap-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idToken,
          username: payload.username,
          password: payload.password,
          name: payload.name,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success || !data?.token || !data?.user) {
        await signOut(auth).catch(() => {});
        const msg = data?.error || 'Failed to configure Administrator credentials.';
        setFirebaseAuthError(msg);
        return { ok: false, error: msg };
      }
      setAdminPasswordConfigured(true);
      applyAuthenticatedSession(data.user, data.token);
      return { ok: true };
    } catch (err: any) {
      const msg = err?.message || 'Google verification or Admin setup failed.';
      setFirebaseAuthError(msg);
      return { ok: false, error: msg };
    } finally {
      setFirebaseAuthLoading(false);
    }
  };

  const formatGoogleAuthError = (err: any, fallback: string): string => {
    const code = String(err?.code || '');
    if (code === 'auth/popup-blocked') {
      return 'Browser blocked the Google sign-in popup. Please allow popups for this site and try again.';
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return 'Google sign-in popup was closed before completing.';
    }
    if (code === 'auth/unauthorized-domain') {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      return `Domain "${host}" is not yet added to Firebase Authentication Authorized Domains. Add it in Firebase Console → Authentication → Settings → Authorized domains.`;
    }
    if (code === 'auth/network-request-failed') {
      return 'Network error contacting Google Authentication. Check your connection and try again.';
    }
    return err?.message || fallback;
  };

  const handleGoogleSignIn = async (): Promise<{ ok: boolean; error?: string }> => {
    setFirebaseAuthError(null);
    setFirebaseAuthLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      if (!cred.user) {
        return { ok: false, error: 'Google sign-in did not return an account.' };
      }
      const idToken = await cred.user.getIdToken();
      const res = await fetch('/api/auth/google-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success || !data?.token || !data?.user) {
        await signOut(auth).catch(() => {});
        const msg =
          data?.error ||
          'Google Sign-In is restricted to linked Super Admin or Admin Gmail accounts.';
        setFirebaseAuthError(msg);
        return { ok: false, error: msg };
      }
      if (typeof data.adminPasswordConfigured === 'boolean') {
        setAdminPasswordConfigured(data.adminPasswordConfigured);
      }
      applyAuthenticatedSession(data.user, data.token);
      return { ok: true };
    } catch (err: any) {
      const msg = formatGoogleAuthError(err, 'Google sign-in failed.');
      setFirebaseAuthError(msg);
      return { ok: false, error: msg };
    } finally {
      setFirebaseAuthLoading(false);
    }
  };

  const handleLinkAdminGoogle = async () => {
    const token = authTokenRef.current;
    if (!token) {
      pushLiveNotification({
        id: `glink_noauth_${Date.now()}`,
        category: 'system',
        severity: 'warning',
        title: 'Admin Session Required',
        message: 'Sign in as Super Admin or Admin before linking a Gmail account.',
      });
      return;
    }
    setFirebaseAuthError(null);
    setFirebaseAuthLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      if (!cred.user) {
        throw new Error('Google sign-in did not return an account.');
      }
      const idToken = await cred.user.getIdToken();
      const res = await fetch('/api/auth/google-admin/link', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ idToken }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success || !data?.user) {
        await signOut(auth).catch(() => {});
        const msg = data?.error || 'Could not link this Gmail account.';
        setFirebaseAuthError(msg);
        pushLiveNotification({
          id: `glink_err_${Date.now()}`,
          category: 'system',
          severity: 'warning',
          title: 'Gmail Link Failed',
          message: msg,
        });
        return;
      }
      setAuthenticatedUser(data.user);
      setPublicAuthConfig((prev) => ({
        ...prev,
        googleAdminConfigured: Boolean(data.googleAdminConfigured ?? true),
      }));
      pushLiveNotification({
        id: `glink_ok_${Date.now()}`,
        category: 'system',
        severity: 'info',
        title: 'Admin Gmail Linked',
        message: `Connected ${data.googleEmail} to your Admin account.`,
      });
    } catch (err: any) {
      const msg = formatGoogleAuthError(err, 'Could not link Gmail account.');
      setFirebaseAuthError(msg);
      pushLiveNotification({
        id: `glink_exc_${Date.now()}`,
        category: 'system',
        severity: 'warning',
        title: 'Gmail Link Failed',
        message: msg,
      });
    } finally {
      setFirebaseAuthLoading(false);
    }
  };

  const handleUnlinkAdminGoogle = async () => {
    const token = authTokenRef.current;
    try {
      if (token) {
        const res = await fetch('/api/auth/google-admin/unlink', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.success && data?.user) {
          setAuthenticatedUser(data.user);
          setPublicAuthConfig((prev) => ({
            ...prev,
            googleAdminConfigured: Boolean(data.googleAdminConfigured),
          }));
        }
      }
      await signOut(auth).catch(() => {});
      pushLiveNotification({
        id: `gunlink_${Date.now()}`,
        category: 'system',
        severity: 'info',
        title: 'Admin Gmail Unlinked',
        message: 'Gmail unlinked. Your password login and all platform integrations remain active.',
      });
    } catch (err) {
      console.error('Google unlink failed:', err);
    }
  };

  // Super Admin & Admin Password Recovery Handlers
  const handleAdminResetCheckEmail = async (email: string): Promise<AdminResetCheckEmailResult> => {
    try {
      const res = await fetch('/api/auth/admin-password-reset/check-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        return {
          ok: false,
          forbiddenRole: Boolean(data?.forbiddenRole),
          error: data?.error || 'Could not verify email eligibility.',
        };
      }
      return {
        ok: true,
        role: data.role,
        roleLabel: data.roleLabel,
        maskedUsername: data.maskedUsername,
        maskedEmail: data.maskedEmail,
        googleVerificationAvailable: Boolean(data.googleVerificationAvailable),
        emailCodeAvailable: Boolean(data.emailCodeAvailable),
      };
    } catch {
      return { ok: false, error: 'Unable to reach password recovery service.' };
    }
  };

  const handleAdminResetVerifyGoogle = async (email?: string): Promise<AdminResetVerifyResult> => {
    setFirebaseAuthError(null);
    setFirebaseAuthLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      if (!cred.user) {
        return { ok: false, error: 'Google sign-in did not return an account.' };
      }
      const idToken = await cred.user.getIdToken();
      const res = await fetch('/api/auth/admin-password-reset/verify-google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken, email: email || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success || !data?.resetToken || !data?.account) {
        await signOut(auth).catch(() => {});
        return {
          ok: false,
          forbiddenRole: Boolean(data?.forbiddenRole),
          error: data?.error || 'Google email verification failed.',
        };
      }
      return {
        ok: true,
        resetToken: data.resetToken,
        account: data.account,
      };
    } catch (err: any) {
      return {
        ok: false,
        error: err?.message || 'Google popup verification was cancelled or unavailable.',
      };
    } finally {
      setFirebaseAuthLoading(false);
    }
  };

  const handleAdminResetRequestCode = async (email: string): Promise<AdminResetRequestCodeResult> => {
    try {
      const res = await fetch('/api/auth/admin-password-reset/request-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        return {
          ok: false,
          deliveryUnavailable: Boolean(data?.deliveryUnavailable),
          error: data?.error || 'Could not send verification code.',
        };
      }
      return {
        ok: true,
        channel: data.channel,
        expiresInSeconds: data.expiresInSeconds,
        maskedDestination: data.maskedDestination,
      };
    } catch {
      return { ok: false, error: 'Unable to reach verification code service.' };
    }
  };

  const handleAdminResetVerifyCode = async (
    email: string,
    code: string
  ): Promise<AdminResetVerifyResult> => {
    try {
      const res = await fetch('/api/auth/admin-password-reset/verify-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success || !data?.resetToken || !data?.account) {
        return { ok: false, error: data?.error || 'Invalid or expired verification code.' };
      }
      return {
        ok: true,
        resetToken: data.resetToken,
        account: data.account,
      };
    } catch {
      return { ok: false, error: 'Unable to verify code.' };
    }
  };

  const handleAdminResetConfirm = async (
    resetToken: string,
    newPassword: string
  ): Promise<AdminResetConfirmResult> => {
    try {
      const res = await fetch('/api/auth/admin-password-reset/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resetToken, newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success || !data?.token || !data?.user) {
        return { ok: false, error: data?.error || 'Failed to reset Administrator password.' };
      }
      return {
        ok: true,
        token: data.token,
        user: data.user,
        adminPasswordConfigured: data.adminPasswordConfigured,
      };
    } catch {
      return { ok: false, error: 'Unable to confirm password reset.' };
    }
  };

  const handleCompletePasswordResetSession = (
    user: UserAccount,
    token: string,
    adminPwdConfigured?: boolean
  ) => {
    if (typeof adminPwdConfigured === 'boolean') {
      setAdminPasswordConfigured(adminPwdConfigured);
    }
    applyAuthenticatedSession(user, token);
  };

  // Apply theme
  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    storageService.setTheme(theme);
  }, [theme]);

  // Apply global website translation for any of the 249+ supported languages
  useEffect(() => {
    storageService.setLanguage(siteLang);
    applySiteLanguage(siteLang, ({ translating }) => {
      setIsTranslatingSite(translating);
    });
  }, [siteLang]);

  useEffect(() => {
    return () => {
      stopSiteTranslator();
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('telepulse_sidebar_width', String(sidebarWidth));
    } catch {}
  }, [sidebarWidth]);

  useEffect(() => {
    try {
      localStorage.setItem('telepulse_module_width_pct', String(moduleWidthPct));
    } catch {}
  }, [moduleWidthPct]);

  useEffect(() => {
    try {
      localStorage.setItem('telepulse_module_scale', String(moduleScale));
    } catch {}
  }, [moduleScale]);

  useEffect(() => {
    if (!isFullScreen || currentUser.role === 'member') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFullScreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullScreen, currentUser.role]);

  const startSidebarResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const initialWidth = sidebarWidth;
    setActiveDragHandle('sidebar');

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const nextWidth = Math.max(190, Math.min(420, Math.round(initialWidth + dx)));
      setSidebarWidth(nextWidth);
    };

    const onUp = () => {
      setActiveDragHandle(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startModuleResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const initialPct = moduleWidthPct;
    const containerWidth = mainContentRef.current?.clientWidth || 1200;
    setActiveDragHandle('module');

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      // Multiply by 2 when centered so right edge tracks pointer smoothly
      const deltaPct = ((dx * 2) / Math.max(400, containerWidth)) * 100;
      const nextPct = Math.max(55, Math.min(100, Math.round(initialPct + deltaPct)));
      setModuleWidthPct(nextPct);
    };

    const onUp = () => {
      setActiveDragHandle(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.setAttribute('data-layout-edit-mode', layoutEditMode ? 'true' : 'false');
    return () => {
      document.documentElement.removeAttribute('data-layout-edit-mode');
    };
  }, [layoutEditMode]);

  // Apply persisted global card layouts whenever activeTab changes (skipped when none exist)
  useEffect(() => {
    const saved = loadAllSectionLayouts();
    const prefix = `auto_${activeTab}_`;
    const hasSavedForTab = Object.keys(saved).some((k) => k.startsWith(prefix));
    if (!hasSavedForTab && !layoutEditMode) return;

    const timer = window.setTimeout(() => {
      const container = mainContentRef.current;
      if (!container) return;
      const cards = container.querySelectorAll<HTMLElement>(
        '.rounded-2xl.border, .rounded-xl.border'
      );
      cards.forEach((el, idx) => {
        if (el.closest('[data-tp-resizable="true"]') || el.hasAttribute('data-tp-resizable')) return;
        if (el.tagName === 'BUTTON' || el.tagName === 'INPUT' || el.tagName === 'SELECT') return;
        const key = `${prefix}${idx}`;
        el.dataset.tpAutoLayoutKey = key;
        const cfg = saved[key];
        if (cfg) {
          el.style.marginTop = cfg.marginTop ? `${cfg.marginTop}px` : '';
          el.style.marginRight = cfg.marginRight ? `${cfg.marginRight}px` : '';
          el.style.marginBottom = cfg.marginBottom ? `${cfg.marginBottom}px` : '';
          el.style.marginLeft = cfg.marginLeft ? `${cfg.marginLeft}px` : '';
          if (cfg.heightPx) el.style.minHeight = `${cfg.heightPx}px`;
        }
      });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [activeTab, layoutEditMode]);

  // Global drag-to-move/resize handler for any card edge when Layout Edit Mode is ON
  useEffect(() => {
    if (!layoutEditMode) return;
    const container = mainContentRef.current;
    if (!container) return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || target.closest('[data-tp-resizable="true"]') || target.closest('.tp-edge-handle')) return;
      if (target.closest('button, input, select, textarea, a')) return;

      const card = target.closest<HTMLElement>('.rounded-2xl.border, .rounded-xl.border');
      if (!card || !container.contains(card) || card.closest('.tp-no-margin')) return;
      const key = card.dataset.tpAutoLayoutKey;
      if (!key) return;

      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const rect = card.getBoundingClientRect();
      const relX = startX - rect.left;
      const relY = startY - rect.top;
      const existing = loadAllSectionLayouts()[key] || {
        marginTop: 0,
        marginRight: 0,
        marginBottom: 0,
        marginLeft: 0,
      };
      const startH = rect.height;
      const nearBottom = rect.bottom - startY < 24;
      const nearRight = rect.right - startX < 28;
      const nearLeft = relX < 28;
      const nearTop = relY < 24;
      let latest = { ...existing };

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (nearBottom && ev.shiftKey) {
          latest.marginBottom = Math.max(0, Math.min(160, Math.round(existing.marginBottom + dy)));
          card.style.marginBottom = `${latest.marginBottom}px`;
        } else if (nearBottom) {
          latest.heightPx = Math.max(120, Math.min(1200, Math.round(startH + dy)));
          card.style.minHeight = `${latest.heightPx}px`;
        } else if (nearRight) {
          latest.marginRight = Math.max(0, Math.min(160, Math.round(existing.marginRight - dx)));
          card.style.marginRight = `${latest.marginRight}px`;
        } else if (nearLeft) {
          latest.marginLeft = Math.max(0, Math.min(160, Math.round(existing.marginLeft + dx)));
          card.style.marginLeft = `${latest.marginLeft}px`;
        } else if (nearTop) {
          latest.marginTop = Math.max(0, Math.min(160, Math.round(existing.marginTop + dy)));
          card.style.marginTop = `${latest.marginTop}px`;
        } else {
          // Dragging body of card moves left & top margins freely!
          latest.marginLeft = Math.max(0, Math.min(160, Math.round(existing.marginLeft + dx)));
          latest.marginTop = Math.max(0, Math.min(160, Math.round(existing.marginTop + dy)));
          card.style.marginLeft = `${latest.marginLeft}px`;
          card.style.marginTop = `${latest.marginTop}px`;
        }
      };

      const onUp = () => {
        saveSectionLayout(key, latest);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    };

    container.addEventListener('pointerdown', onPointerDown);
    return () => container.removeEventListener('pointerdown', onPointerDown);
  }, [layoutEditMode]);

  const startWorkspaceEdgeDrag = (side: 'left' | 'right' | 'top' | 'bottom', e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const initial = { ...workspaceMargins };
    setActiveDragHandle(`ws_${side}` as any);
    let latest = initial;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (side === 'left') {
        latest = { ...latest, left: Math.max(0, Math.min(280, Math.round(initial.left + dx))) };
      } else if (side === 'right') {
        latest = { ...latest, right: Math.max(0, Math.min(280, Math.round(initial.right - dx))) };
      } else if (side === 'top') {
        latest = { ...latest, top: Math.max(0, Math.min(160, Math.round(initial.top + dy))) };
      } else if (side === 'bottom') {
        latest = { ...latest, bottom: Math.max(0, Math.min(160, Math.round(initial.bottom - dy))) };
      }
      setWorkspaceMargins(latest);
    };

    const onUp = () => {
      setActiveDragHandle(null);
      saveWorkspaceMargins(latest);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const resetWorkspaceDimensions = () => {
    setSidebarWidth(256);
    setModuleWidthPct(100);
    setModuleScale(100);
    setWorkspaceMargins({ ...DEFAULT_WORKSPACE_MARGINS });
    saveWorkspaceMargins({ ...DEFAULT_WORKSPACE_MARGINS });
    resetAllSectionLayouts();
    // Clear inline styles on auto-layout cards
    mainContentRef.current
      ?.querySelectorAll<HTMLElement>('[data-tp-auto-layout-key]')
      .forEach((el) => {
        el.style.marginTop = '';
        el.style.marginRight = '';
        el.style.marginBottom = '';
        el.style.marginLeft = '';
        el.style.minHeight = '';
      });
  };

  // Strict RBAC Tab Enforcement per 5-Role Permission Matrix
  useEffect(() => {
    if (currentUser.role === 'member') {
      if (activeTab !== 'live_chat') {
        setActiveTab('live_chat');
      }
      if (!isFullScreen) {
        setIsFullScreen(true);
      }
      if (viewMode !== 'portal') {
        setViewMode('portal');
      }
      return;
    }
    if (!canAccessWorkspaceTab(currentUser, activeTab)) {
      setActiveTab(getDefaultTabForRole(currentUser) as TabId);
    }
    if (canAccessWebsiteSettings(currentUser) === 'none' && viewMode !== 'portal') {
      setViewMode('portal');
    }
  }, [currentUser, activeTab, viewMode, isFullScreen]);

  // Hydrate Multi-Session Userbots & Backups from server + Subscribe to SSE Live Events
  useEffect(() => {
    if (!isLoggedIn || !authToken) return;
    let mounted = true;
    if (currentUser.role !== 'member') {
      fetch('/api/userbots', {
        headers: { Authorization: `Bearer ${authToken}` },
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!mounted || !data) return;
          if (Array.isArray(data.userbots)) {
            setUserbotSessions(data.userbots);
          }
          if (Array.isArray(data.backups)) {
            setCampaignBackups(data.backups);
          }
        })
        .catch(() => {});
    }

    const closeSse = openAuthenticatedEventSource(
      authToken,
      (evtSource) => {

    evtSource.addEventListener('userbot:updated', (e) => {
      try {
        const updatedSession: UserbotSession = JSON.parse((e as MessageEvent).data);
        setUserbotSessions((prev) => {
          const exists = prev.some((s) => s.id === updatedSession.id);
          return exists
            ? prev.map((s) => (s.id === updatedSession.id ? updatedSession : s))
            : [updatedSession, ...prev];
        });
        if (
          updatedSession.healthStatus === 'flagged_spambot' ||
          updatedSession.healthStatus === 'flood_wait' ||
          updatedSession.healthStatus === 'user_deactivated'
        ) {
          pushLiveNotification({
            id: `live_ub_${updatedSession.id}_${updatedSession.healthStatus}`,
            category: 'session',
            severity: 'critical',
            title: `Session Alert: ${updatedSession.label}`,
            message: `${updatedSession.phone} reported ${updatedSession.healthStatus.replace(/_/g, ' ')}.`,
            targetTab: 'integrations',
          });
        }
      } catch {}
    });

    evtSource.addEventListener('userbots:bulk_updated', (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as { userbots?: UserbotSession[] };
        if (Array.isArray(payload.userbots)) {
          setUserbotSessions(payload.userbots);
        }
      } catch {}
    });

    evtSource.addEventListener('userbot:deleted', (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as { id?: string };
        if (payload.id) {
          setUserbotSessions((prev) => prev.filter((u) => u.id !== payload.id));
        }
      } catch {}
    });

    evtSource.addEventListener('campaign:progress', (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as {
          campaignId: string;
          checkpoint: CampaignRecipientCheckpoint;
          session?: UserbotSession;
        };
        if (payload.session) {
          setUserbotSessions((prev) =>
            prev.map((s) => (s.id === payload.session!.id ? payload.session! : s))
          );
        }
        setCampaigns((prev) =>
          prev.map((camp) => {
            if (camp.id !== payload.campaignId) return camp;
            const existingCps = camp.checkpoints || [];
            const nextCps = existingCps.some((c) => c.contactId === payload.checkpoint.contactId)
              ? existingCps.map((c) => (c.contactId === payload.checkpoint.contactId ? payload.checkpoint : c))
              : [...existingCps, payload.checkpoint];

            const sentCount = nextCps.filter((c) => c.status === 'sent' || c.status === 'replied').length;
            const failedCount = nextCps.filter((c) => c.status === 'failed').length;
            const unsubscribedCount = nextCps.filter((c) => c.status === 'opted_out').length;
            const breakdown = { ...(camp.failureBreakdown || {}) };
            if (payload.checkpoint.failureReason) {
              breakdown[payload.checkpoint.failureReason] = (breakdown[payload.checkpoint.failureReason] || 0) + 1;
            }
            return {
              ...camp,
              pausedReason: payload.checkpoint.status === 'sent' ? undefined : camp.pausedReason,
              checkpoints: nextCps,
              sentCount,
              deliveredCount: sentCount,
              failedCount,
              unsubscribedCount,
              failureBreakdown: breakdown,
            };
          })
        );
      } catch {}
    });

    evtSource.addEventListener('campaign:session_flood_wait', (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as {
          campaignId: string;
          sessionId: string;
          sessionLabel: string;
          waitSeconds: number;
          rawWaitSeconds?: number;
        };
        pushLiveNotification({
          id: `live_sess_fw_${payload.campaignId}_${payload.sessionId}`,
          category: 'campaign',
          severity: 'warning',
          title: `Session Paused (FLOOD_WAIT ${payload.waitSeconds}s)`,
          message: `${payload.sessionLabel || payload.sessionId} paused for ${payload.waitSeconds}s per Telegram rate limit; rotating/waiting safely.`,
          targetTab: 'campaigns',
        });
      } catch {}
    });

    evtSource.addEventListener('campaign:flood_wait', (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as {
          campaignId: string;
          remainingSec?: number;
          waitSeconds?: number;
          message?: string;
        };
        setCampaigns((prev) =>
          prev.map((c) =>
            c.id === payload.campaignId
              ? {
                  ...c,
                  status: 'running',
                  pausedReason:
                    payload.message ||
                    `Telegram FLOOD_WAIT active (${payload.remainingSec ?? payload.waitSeconds ?? 0}s remaining) — session paused & auto-resuming.`,
                }
              : c
          )
        );
      } catch {}
    });

    evtSource.addEventListener('campaign:flood_wait_resumed', (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as {
          campaignId: string;
        };
        setCampaigns((prev) =>
          prev.map((c) =>
            c.id === payload.campaignId
              ? {
                  ...c,
                  status: 'running',
                  pausedReason: undefined,
                }
              : c
          )
        );
      } catch {}
    });

    evtSource.addEventListener('campaign:paused_failover', (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as {
          campaignId: string;
          pausedReason: string;
          flaggedSessionId?: string;
          backup?: CampaignBackupSnapshot;
        };
        setCampaigns((prev) =>
          prev.map((c) =>
            c.id === payload.campaignId
              ? {
                  ...c,
                  status: 'paused',
                  pausedReason: payload.pausedReason,
                  flaggedSessionId: payload.flaggedSessionId,
                }
              : c
          )
        );
        if (payload.backup) {
          setCampaignBackups((prev) => [
            payload.backup!,
            ...prev.filter((b) => b.id !== payload.backup!.id),
          ]);
        }
        pushLiveNotification({
          id: `live_failover_${payload.campaignId}_${Date.now()}`,
          category: 'campaign',
          severity: 'warning',
          title: 'Campaign Auto-Paused (Failover Guard)',
          message: payload.pausedReason || 'Campaign paused with backup snapshot saved.',
          targetTab: 'campaigns',
        });
        storageService.logAction(
          'CAMPAIGN_AUTO_FAILOVER_PAUSE',
          'MTProto Resilience',
          `Campaign paused (${payload.pausedReason}). Backup snapshot saved.`,
          currentUserRef.current
        );
        setAuditLogs(storageService.getAuditLogs());
      } catch {}
    });

    evtSource.addEventListener('campaign:backup_deleted', (e) => {
      try {
        const { id } = JSON.parse((e as MessageEvent).data) as { id?: string };
        if (id) {
          setCampaignBackups((prev) => prev.filter((b) => b.id !== id));
        }
      } catch {}
    });

    evtSource.addEventListener('campaign:backups_cleared', (e) => {
      try {
        const { onlyResumed } = JSON.parse((e as MessageEvent).data) as { onlyResumed?: boolean };
        setCampaignBackups((prev) => (onlyResumed ? prev.filter((b) => !b.restoredAt) : []));
      } catch {}
    });

    evtSource.addEventListener('campaign:completed', (e) => {
      try {
        const { campaignId } = JSON.parse((e as MessageEvent).data);
        setCampaigns((prev) =>
          prev.map((c) => (c.id === campaignId ? { ...c, status: 'completed' } : c))
        );
        const mappedIds = broadcastCampaignMapRef.current[campaignId];
        if (Array.isArray(mappedIds) && mappedIds.length > 0) {
          const removeSet = new Set(mappedIds.map(String));
          setBroadcastQueueContactIds((prev) => prev.filter((id) => !removeSet.has(id)));
          setBroadcastCampaignMap((prev) => {
            if (!(campaignId in prev)) return prev;
            const next = { ...prev };
            delete next[campaignId];
            return next;
          });
          setBroadcastCompletionNotice(
            `Broadcast completed! ${mappedIds.length} contact(s) cleared from Broadcast Contact List. They remain safely saved in Contact Management.`
          );
        }
        pushLiveNotification({
          id: `live_cmp_done_${campaignId}`,
          category: 'campaign',
          severity: 'success',
          title: 'Campaign Broadcast Completed',
          message:
            Array.isArray(mappedIds) && mappedIds.length > 0
              ? `Campaign ${campaignId} finished. ${mappedIds.length} contact(s) cleared from Broadcast (kept in Contact Management).`
              : `Campaign ${campaignId} finished dispatching.`,
          targetTab: 'campaigns',
        });
      } catch {}
    });

    evtSource.addEventListener('unlimited:paused', (e) => {
      try {
        const job = JSON.parse((e as MessageEvent).data);
        pushLiveNotification({
          id: `live_unlim_pause_${job.jobId}_${Date.now()}`,
          category: 'campaign',
          severity: 'warning',
          title: `Dispatch Paused: ${job.name || job.jobId}`,
          message: `${job.sentCount || 0}/${job.totalTargets || 0} dispatched before pause.`,
          targetTab: 'campaigns',
        });
      } catch {}
    });

    evtSource.addEventListener('unlimited:completed', (e) => {
      try {
        const job = JSON.parse((e as MessageEvent).data);
        pushLiveNotification({
          id: `live_unlim_done_${job.jobId}`,
          category: 'campaign',
          severity: 'success',
          title: `Dispatch Completed: ${job.name || job.jobId}`,
          message: `Sent ${job.sentCount || 0} of ${job.totalTargets || 0} targets.`,
          targetTab: 'campaigns',
        });
      } catch {}
    });

    evtSource.addEventListener('crm:sync', (e) => {
      if (!authTokenRef.current) return;
      let shouldForceReplace = false;
      try {
        const meta = JSON.parse((e as MessageEvent).data || '{}') as {
          reason?: string;
          deletedContactId?: string;
          removedContactIds?: string[];
        };
        if (meta?.deletedContactId) {
          markContactsDeletedLocally([meta.deletedContactId]);
          setChats((prev) => {
            if (!(meta.deletedContactId! in prev)) return prev;
            const next = { ...prev };
            delete next[meta.deletedContactId!];
            return next;
          });
        }
        if (Array.isArray(meta?.removedContactIds) && meta.removedContactIds.length > 0) {
          markContactsDeletedLocally(meta.removedContactIds);
          const remSet = new Set(meta.removedContactIds);
          setContacts((prev) => prev.filter((c) => !remSet.has(c.id)));
          setChats((prev) => {
            const next = { ...prev };
            let changed = false;
            meta.removedContactIds!.forEach((id) => {
              if (id in next) {
                delete next[id];
                changed = true;
              }
            });
            return changed ? next : prev;
          });
          if (remSet.has(selectedChatContactIdRef.current)) {
            setSelectedChatContactId('');
          }
        }
        if (
          meta?.reason === 'thread_deleted' ||
          meta?.reason === 'chat_history_deleted' ||
          meta?.reason === 'chat_history_cleared' ||
          meta?.reason === 'cache_cleared' ||
          meta?.reason === 'contacts_deduplicated' ||
          meta?.reason === 'contacts_deleted' ||
          meta?.reason === 'contacts_deleted_all'
        ) {
          shouldForceReplace = true;
        }
      } catch {}
      void fetchSharedCrmState(authTokenRef.current, currentUserRef.current?.role, false, shouldForceReplace);
    });

    evtSource.addEventListener('auth:config_updated', () => {
      void refreshPublicAuthConfig();
    });

    evtSource.addEventListener('auth:signup_request', () => {
      if (authTokenRef.current && canManageTeam(currentUserRef.current)) {
        void fetchAdminUsers(authTokenRef.current, true);
      }
      if (authTokenRef.current && canAccessBroadcast(currentUserRef.current)) {
        void fetchOptInLeads(authTokenRef.current);
      }
    });

    evtSource.addEventListener('signup:telegram_started', (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as { request?: SignupRequest };
        if (payload.request && canManageTeam(currentUserRef.current)) {
          pushLiveNotification({
            id: `live_tg_start_${payload.request.id}`,
            category: 'approval',
            severity: 'info',
            title: 'Telegram /start Verified for Signup',
            message: `${payload.request.name} (@${payload.request.telegramUsername || payload.request.username}) started the bot — awaiting Admin approval.`,
            targetTab: 'team_rbac',
          });
        }
        if (authTokenRef.current && canManageTeam(currentUserRef.current)) {
          void fetchAdminUsers(authTokenRef.current, false);
        }
        if (authTokenRef.current && canAccessBroadcast(currentUserRef.current)) {
          void fetchOptInLeads(authTokenRef.current);
        }
      } catch {}
    });

    evtSource.addEventListener('optin:updated', () => {
      if (authTokenRef.current && canAccessBroadcast(currentUserRef.current)) {
        void fetchOptInLeads(authTokenRef.current);
      }
    });

    evtSource.addEventListener('team:presence', (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as {
          userId?: string;
          isOnline?: boolean;
          lastActiveAt?: string;
        };
        if (payload.userId) {
          setAllUsers((prev) =>
            prev.map((u) =>
              u.id === payload.userId
                ? {
                    ...u,
                    isOnline: Boolean(payload.isOnline),
                    lastActiveAt: payload.lastActiveAt || u.lastActiveAt,
                  }
                : u
            )
          );
        }
      } catch {}
    });

    evtSource.addEventListener('bot:consent_captured', (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as {
          contact?: Contact;
          isOptOut?: boolean;
          subscriber?: { displayName?: string; chatId?: string; telegramUsername?: string };
        };
        if (payload.contact) {
          const synced = payload.contact;
          setContacts((prev) => {
            const exists = prev.some((c) => c.id === synced.id);
            return exists ? prev.map((c) => (c.id === synced.id ? { ...c, ...synced } : c)) : [synced, ...prev];
          });
          if (firebaseUidRef.current) {
            void firestoreSync.saveContactToFirestore(firebaseUidRef.current, synced);
          }
        }
        const label =
          payload.contact?.name ||
          payload.subscriber?.displayName ||
          (payload.subscriber?.telegramUsername ? `@${payload.subscriber.telegramUsername}` : payload.subscriber?.chatId || 'Subscriber');
        pushLiveNotification({
          id: `live_bot_consent_${payload.subscriber?.chatId || Date.now()}_${Date.now()}`,
          category: 'compliance',
          severity: payload.isOptOut ? 'warning' : 'success',
          title: payload.isOptOut ? `Bot Opt-Out: ${label}` : `Bot Opt-In Captured: ${label}`,
          message: payload.isOptOut
            ? `${label} unsubscribed via Telegram Bot.`
            : `${label} started your Bot and is ready for automated delivery.`,
          targetTab: 'integrations',
        });
      } catch {}
    });

    evtSource.addEventListener('campaign:consent_recovered', (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as {
          item?: ConsentRecoveryItem;
          campaignId?: string;
          contactId?: string;
        };
        const cid = payload.campaignId || payload.item?.campaignId;
        const contactId = payload.contactId || payload.item?.contactId;
        if (cid && contactId) {
          setCampaigns((prev) =>
            prev.map((camp) => {
              if (camp.id !== cid) return camp;
              const existingCps = camp.checkpoints || [];
              const nextCp: CampaignRecipientCheckpoint = {
                contactId,
                name: payload.item?.name || 'Customer',
                phoneNumber: payload.item?.phoneNumber || '',
                status: 'sent',
                assignedSessionId: payload.item?.botSlotId || 'bot_recovery',
                assignedSessionLabel: payload.item?.deliveredViaBot || 'Consent Recovery Bot',
                sentAt: payload.item?.deliveredAt || new Date().toISOString(),
              };
              const nextCps = existingCps.some((c) => c.contactId === contactId)
                ? existingCps.map((c) => (c.contactId === contactId ? { ...c, ...nextCp } : c))
                : [...existingCps, nextCp];
              const sentCount = nextCps.filter((c) => c.status === 'sent' || c.status === 'replied').length;
              const failedCount = nextCps.filter((c) => c.status === 'failed').length;
              const unsubscribedCount = nextCps.filter((c) => c.status === 'opted_out').length;
              return {
                ...camp,
                checkpoints: nextCps,
                sentCount,
                deliveredCount: sentCount,
                failedCount,
                unsubscribedCount,
              };
            })
          );
        }
        pushLiveNotification({
          id: `live_bot_rec_${cid}_${contactId}_${Date.now()}`,
          category: 'campaign',
          severity: 'success',
          title: `Consent Auto-Delivered: ${payload.item?.name || contactId}`,
          message: `Pending message for "${payload.item?.campaignName || cid}" delivered upon /start opt-in.`,
          targetTab: 'campaigns',
        });
      } catch {}
    });

    evtSource.addEventListener('bot:recovery_queued', (e) => {
      try {
        const item = JSON.parse((e as MessageEvent).data) as ConsentRecoveryItem;
        pushLiveNotification({
          id: `live_bot_queued_${item.campaignId}`,
          category: 'campaign',
          severity: 'info',
          title: `Consent Recovery Link Queued`,
          message: `${item.name} queued for "${item.campaignName}" — awaiting /start opt-in.`,
          targetTab: 'integrations',
        });
      } catch {}
    });

    evtSource.addEventListener('inbox:new_message', (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as {
          messageId?: string;
          externalMessageId?: string;
          matchedContactId?: string;
          assignedModeratorId?: string;
          assignedToAgentId?: string;
          contact?: Contact;
          sessionId: string;
          sessionLabel: string;
          platform?: MessagingPlatform;
          connectionId?: string;
          connectionLabel?: string;
          sender?: 'contact' | 'agent' | 'bot';
          senderId: string;
          senderUsername?: string;
          senderPhone?: string;
          senderEmail?: string;
          senderName?: string;
          text: string;
          attachment?: ChatMessage['attachment'];
          mediaUrl?: string;
          isOptOut: boolean;
          timestamp: string;
        };

        const safeText =
          String(payload.text ?? '').trim() ||
          (payload.attachment
            ? payload.attachment.type === 'video'
              ? `[Video: ${payload.attachment.name}]`
              : payload.attachment.type === 'audio'
              ? `[Audio: ${payload.attachment.name}]`
              : payload.attachment.type === 'voice'
              ? '[Voice message]'
              : payload.attachment.type === 'gif'
              ? '[GIF]'
              : payload.attachment.type === 'sticker'
              ? '[Sticker]'
              : payload.attachment.type === 'photo'
              ? `[Photo: ${payload.attachment.name}]`
              : `[Attachment: ${payload.attachment.name}]`
            : payload.mediaUrl
            ? '[Media Attachment]'
            : '');
        if (!safeText) return;

        const cleanSenderId = String(payload.senderId || '').trim();
        const cleanUsername = String(payload.senderUsername || '').replace(/^@+/, '').trim().toLowerCase();
        const cleanDigits = String(payload.senderPhone || '').replace(/\D/g, '');
        const cleanEmail = String(payload.senderEmail || '').trim().toLowerCase();

        let matched = contactsRef.current.find((c) => {
          if (payload.matchedContactId && c.id === payload.matchedContactId) return true;
          const cUid = String(c.telegramUid || '').replace(/^tg_/, '').trim();
          if (cleanSenderId && (c.telegramUid === cleanSenderId || cUid === cleanSenderId)) return true;
          if (cleanUsername && c.telegramUsername && c.telegramUsername.replace(/^@+/, '').trim().toLowerCase() === cleanUsername) {
            return true;
          }
          if (cleanEmail && c.email && c.email.trim().toLowerCase() === cleanEmail) {
            return true;
          }
          if (cleanDigits.length >= 7) {
            const cDigits = String(c.phoneNumber || '').replace(/\D/g, '');
            if (cDigits && (cDigits === cleanDigits || (cleanDigits.length >= 8 && cDigits.endsWith(cleanDigits.slice(-8))))) {
              return true;
            }
          }
          return false;
        });

        const activeRole = currentUserRef.current?.role;
        const activeUserId = currentUserRef.current?.id;
        const isAssignedToMe = (c?: { assignedModeratorId?: string; assignedToAgentId?: string }) =>
          Boolean(activeUserId && (c?.assignedModeratorId === activeUserId || c?.assignedToAgentId === activeUserId));

        if (
          (activeRole === 'moderator' || activeRole === 'member') &&
          !isAssignedToMe(matched || payload.contact)
        ) {
          return;
        }

        if (!matched) {
          if (
            payload.contact &&
            (activeRole === 'super_admin' ||
              activeRole === 'admin' ||
              activeRole === 'editor' ||
              isAssignedToMe(payload.contact))
          ) {
            matched = payload.contact;
            setContacts((prev) => (prev.some((c) => c.id === matched!.id) ? prev : [matched!, ...prev]));
            if (firebaseUidRef.current) {
              void firestoreSync.saveContactToFirestore(firebaseUidRef.current, matched);
            }
          } else {
            return;
          }
        }

        const msgSender: ChatMessage['sender'] =
          payload.sender === 'agent' || payload.sender === 'bot' ? payload.sender : 'contact';
        const isThreadCurrentlyOpen =
          activeTabRef.current === 'live_chat' && selectedChatContactIdRef.current === matched.id;
        if (!isThreadCurrentlyOpen && msgSender === 'contact') {
          pushLiveNotification({
            id: `live_msg_${matched.id}_${Date.now()}`,
            category: payload.isOptOut ? 'compliance' : 'chat',
            severity: payload.isOptOut ? 'warning' : 'info',
            title: payload.isOptOut
              ? `Opt-Out Request: ${matched.name}`
              : `Inbound Message (${(payload.platform || matched.platform || 'telegram').toUpperCase()}): ${matched.name}`,
            message: safeText.slice(0, 140),
            targetTab: payload.isOptOut ? 'contacts' : 'live_chat',
            targetContactId: matched.id,
          });
        }
        const parsedMs = payload.timestamp ? Date.parse(payload.timestamp) : NaN;
        const msgCreatedAtMs = Number.isFinite(parsedMs) ? parsedMs : Date.now();
        const msgTimeDisplay = Number.isFinite(parsedMs)
          ? new Date(parsedMs).toTimeString().slice(0, 8)
          : new Date().toTimeString().slice(0, 8);
        const msgId = payload.messageId || `m_sse_${Date.now()}`;
        const msg: ChatMessage = {
          id: msgId,
          contactId: matched.id,
          sender: msgSender,
          senderName:
            msgSender === 'agent'
              ? payload.senderName || 'Agent'
              : msgSender === 'bot'
              ? payload.senderName || 'Bot'
              : matched.name || payload.senderName || 'Customer',
          text: safeText,
          timestamp: msgTimeDisplay,
          createdAtMs: msgCreatedAtMs,
          ...(payload.externalMessageId ? { externalMessageId: payload.externalMessageId } : {}),
          status: msgSender === 'contact' ? (isThreadCurrentlyOpen ? 'read' : 'delivered') : 'delivered',
          sessionId: payload.sessionId,
          sessionLabel: payload.sessionLabel,
          platform: payload.platform || matched.platform,
          connectionId: payload.connectionId || matched.platformConnectionId,
          connectionLabel: payload.connectionLabel || matched.platformConnectionLabel,
          ...(payload.attachment ? { attachment: payload.attachment } : {}),
          ...(payload.mediaUrl ? { mediaUrl: payload.mediaUrl } : {}),
        };
        const alreadyHadMsg = (chatsRef.current[matched.id] || []).some((m) =>
          areChatMessagesDuplicate(m, msg)
        );
        setChats((prev) => {
          const existingList = prev[matched!.id] || [];
          return {
            ...prev,
            [matched!.id]: mergeChatMessageLists(
              existingList.map((m) =>
                msgSender === 'contact' && m.sender === 'agent' && m.status !== 'read'
                  ? { ...m, status: 'read' as const }
                  : m
              ),
              [msg]
            ),
          };
        });
        if (firebaseUidRef.current && !alreadyHadMsg) {
          void firestoreSync.saveChatMessageToFirestore(firebaseUidRef.current, msg, matched);
        }

        if (payload.isOptOut) {
          setContacts((prev) =>
            prev.map((c) =>
              c.id === matched!.id
                ? {
                    ...c,
                    isArchived: false,
                    optInStatus: 'opted_out',
                    optOutTimestamp: new Date().toISOString(),
                    optOutReason: 'Inbound STOP / Unsubscribe',
                  }
                : c
            )
          );
        } else if (msgSender === 'contact') {
          const cfg = moderatorRoutingRef.current;
          const allowedRoles = new Set<UserRole>(
            cfg.targetRoles && cfg.targetRoles.length > 0
              ? cfg.targetRoles
              : ['member', 'moderator', 'editor', 'admin', 'super_admin']
          );
          const eligibleUsers = allUsersRef.current.filter(
            (u) => u.status !== 'suspended' && allowedRoles.has(u.role)
          );
          let autoModId: string | undefined = payload.assignedModeratorId;
          if (!matched.assignedModeratorId && !autoModId && cfg.enabled && cfg.autoRouteInboundMessages && cfg.mode !== 'manual' && eligibleUsers.length > 0) {
            if (cfg.mode === 'specific_moderator') {
              autoModId = eligibleUsers.find((m) => m.id === cfg.defaultModeratorId)?.id || eligibleUsers[0].id;
            } else if (cfg.mode === 'round_robin') {
              const idx = cfg.lastRoundRobinIndex % eligibleUsers.length;
              autoModId = eligibleUsers[idx].id;
              setModeratorRouting((prevCfg) => ({ ...prevCfg, lastRoundRobinIndex: idx + 1 }));
            }
          }
          if (!matched.initialSessionId || autoModId || payload.platform || matched.isArchived || payload.contact?.avatarUrl) {
            setContacts((prev) =>
              prev.map((c) =>
                c.id === matched!.id
                  ? {
                      ...c,
                      isArchived: false,
                      channelStatus: 'active',
                      platform: c.platform || payload.platform,
                      initialSessionId: c.initialSessionId || payload.sessionId,
                      assignedModeratorId: c.assignedModeratorId || autoModId,
                      ...(payload.contact?.avatarUrl && payload.contact.avatarUrl !== c.avatarUrl
                        ? {
                            avatarUrl: payload.contact.avatarUrl,
                            avatarUpdatedAt: payload.contact.avatarUpdatedAt || new Date().toISOString(),
                          }
                        : {}),
                    }
                  : c
              )
            );
          }
        }
      } catch {}
    });

    evtSource.addEventListener('contact:avatar_updated', (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data || '{}') as {
          contactId?: string;
          avatarUrl?: string;
          avatarUpdatedAt?: string;
        };
        if (!data.contactId || !data.avatarUrl) return;
        setContacts((prev) =>
          prev.map((c) =>
            c.id === data.contactId && c.avatarUrl !== data.avatarUrl
              ? {
                  ...c,
                  avatarUrl: data.avatarUrl,
                  avatarUpdatedAt: data.avatarUpdatedAt || new Date().toISOString(),
                }
              : c
          )
        );
      } catch {}
    });

      },
      {
        onOpen: () => {
          if (authTokenRef.current) {
            void fetchSharedCrmState(authTokenRef.current, currentUserRef.current?.role, false);
            void fetch('/api/contacts/avatars/refresh', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${authTokenRef.current}`,
              },
              body: JSON.stringify({ limit: 35 }),
            }).catch(() => {});
          }
        },
      }
    );

    return () => {
      mounted = false;
      closeSse();
    };
  }, [isLoggedIn, authToken]);

  // Debounced persistence — gate shared CRM localStorage writes to Super Admin & Admin sessions
  // and batch JSON.stringify writes so typing/SSE events never stall the main thread.
  const canPersistSharedLocalCrm =
    isLoggedIn &&
    (currentUser.role === 'super_admin' || currentUser.role === 'admin');
  useEffect(() => {
    if (!canPersistSharedLocalCrm) return;
    const t = window.setTimeout(() => {
      storageService.setContacts(contacts);
      storageService.setCampaigns(campaigns);
      storageService.setChats(chats);
      storageService.setAutoResponses(autoResponses);
      storageService.setWebhooks(webhooks);
      storageService.setWebhookLogs(webhookLogs);
      storageService.setWordPressConfig(wpConfig);
      storageService.setGoogleSync(googleSync);
      storageService.setBotConfig(botConfig);
      storageService.setUserbotSessions(userbotSessions);
      storageService.setAudienceLists(audienceLists);
      storageService.setCampaignBackups(campaignBackups);
      storageService.setCloudFiles(cloudFiles);
      storageService.setModeratorRouting(moderatorRouting);
    }, 600);
    return () => window.clearTimeout(t);
  }, [
    canPersistSharedLocalCrm,
    contacts,
    campaigns,
    chats,
    autoResponses,
    webhooks,
    webhookLogs,
    wpConfig,
    googleSync,
    botConfig,
    userbotSessions,
    audienceLists,
    campaignBackups,
    cloudFiles,
    moderatorRouting,
  ]);

  const handleLanguageChange = (_newLang: SupportedLanguage) => {
    setLang('en');
  };

  const handleSiteLanguageChange = (code: string) => {
    setSiteLang(code);
  };

  const handleLogout = () => {
    const tokenToClose = authTokenRef.current;
    const loggedOutUser = authenticatedUser;
    void fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: tokenToClose ? { Authorization: `Bearer ${tokenToClose}` } : undefined,
    }).catch(() => {});
    try {
      window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
      (window as any).__telepluseAuthToken = '';
    } catch {}
    storageService.logAction('USER_LOGGED_OUT', 'Auth System', `User @${currentUser.username} logged out.`, currentUser);
    authTokenRef.current = null;
    setAuthToken(null);
    setAuthenticatedUser(null);
    setSignupRequests([]);
    setIsLoggedIn(false);
    setIsFullScreen(false);
    setActiveTab('dashboard');
    setViewMode('portal');
    setAuditLogs(storageService.getAuditLogs());
    // Do NOT wipe shared CRM/chats/localStorage on logout, and ONLY signOut Firebase if Google-linked Super Admin/Admin logs out.
    if ((loggedOutUser?.role === 'super_admin' || loggedOutUser?.role === 'admin') && loggedOutUser?.googleLinked) {
      void signOut(auth).catch(() => {});
    }
  };

  const handleCreateUser = async (
    payload: CreateTeamUserPayload
  ): Promise<{ ok: boolean; error?: string }> => {
    const token = authTokenRef.current;
    if (!token || !canManageTeam(currentUser)) {
      return { ok: false, error: 'Super Admin or Admin session required.' };
    }
    try {
      const res = await fetch('/api/auth/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success || !data?.user) {
        return { ok: false, error: data?.error || 'Failed to create team user.' };
      }
      await fetchAdminUsers(token);
      storageService.logAction(
        'USER_CREATED',
        'RBAC Security',
        `Created approved account @${data.user.username} (${data.user.role})`,
        currentUser
      );
      setAuditLogs(storageService.getAuditLogs());
      return { ok: true };
    } catch {
      return { ok: false, error: 'Failed to connect to auth service.' };
    }
  };

  const handleUpdateUser = async (
    userId: string,
    updates: UpdateTeamUserPayload
  ): Promise<{ ok: boolean; error?: string }> => {
    const token = authTokenRef.current;
    if (!token || !canManageTeam(currentUser)) {
      return { ok: false, error: 'Super Admin or Admin session required.' };
    }
    try {
      const res = await fetch(`/api/auth/users/${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(updates),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        return { ok: false, error: data?.error || 'Failed to update user.' };
      }
      await fetchAdminUsers(token);
      storageService.logAction('USER_UPDATED', 'RBAC Security', `Updated user ${userId}`, currentUser);
      setAuditLogs(storageService.getAuditLogs());
      return { ok: true };
    } catch {
      return { ok: false, error: 'Failed to connect to auth service.' };
    }
  };

  const handleDeleteUser = async (userId: string): Promise<{ ok: boolean; error?: string }> => {
    const token = authTokenRef.current;
    if (!token || !canManageTeam(currentUser)) {
      return { ok: false, error: 'Super Admin or Admin session required.' };
    }
    try {
      const res = await fetch(`/api/auth/users/${encodeURIComponent(userId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        return { ok: false, error: data?.error || 'Failed to delete user.' };
      }
      await fetchAdminUsers(token);
      storageService.logAction('USER_DELETED', 'RBAC Security', `Deleted user ${userId}`, currentUser);
      setAuditLogs(storageService.getAuditLogs());
      return { ok: true };
    } catch {
      return { ok: false, error: 'Failed to connect to auth service.' };
    }
  };

  const handleApproveSignup = async (
    requestId: string,
    role: 'admin' | 'moderator' | 'editor' | 'member',
    options?: {
      permissions?: { chatHistory?: boolean };
      assignedPlatforms?: MessagingPlatform[];
    }
  ): Promise<{ ok: boolean; error?: string }> => {
    const token = authTokenRef.current;
    if (!token || !canManageTeam(currentUser)) {
      return { ok: false, error: 'Super Admin or Admin session required.' };
    }
    try {
      const res = await fetch(`/api/auth/requests/${encodeURIComponent(requestId)}/approve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          role,
          ...(options?.permissions ? { permissions: options.permissions } : {}),
          ...(Array.isArray(options?.assignedPlatforms)
            ? { assignedPlatforms: options.assignedPlatforms }
            : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        return { ok: false, error: data?.error || 'Failed to approve signup request.' };
      }
      await fetchAdminUsers(token);
      storageService.logAction(
        'SIGNUP_APPROVED',
        'RBAC Security',
        `Approved @${data.user?.username || requestId} as ${role}`,
        currentUser
      );
      setAuditLogs(storageService.getAuditLogs());
      return { ok: true };
    } catch {
      return { ok: false, error: 'Failed to connect to auth service.' };
    }
  };

  const handleRejectSignup = async (requestId: string): Promise<{ ok: boolean; error?: string }> => {
    const token = authTokenRef.current;
    if (!token || !canManageTeam(currentUser)) {
      return { ok: false, error: 'Super Admin or Admin session required.' };
    }
    try {
      const res = await fetch(`/api/auth/requests/${encodeURIComponent(requestId)}/reject`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        return { ok: false, error: data?.error || 'Failed to decline signup request.' };
      }
      await fetchAdminUsers(token);
      storageService.logAction('SIGNUP_DECLINED', 'RBAC Security', `Declined signup request ${requestId}`, currentUser);
      setAuditLogs(storageService.getAuditLogs());
      return { ok: true };
    } catch {
      return { ok: false, error: 'Failed to connect to auth service.' };
    }
  };

  const handleUpdateAdminCredentials = async (
    payload: UpdateAdminCredentialsPayload
  ): Promise<{ ok: boolean; error?: string }> => {
    const token = authTokenRef.current;
    if (!token || currentUser.role !== 'super_admin') {
      return { ok: false, error: 'Super Admin session required.' };
    }
    try {
      const res = await fetch('/api/auth/admin/credentials', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success || !data?.token || !data?.user) {
        return { ok: false, error: data?.error || 'Failed to update Administrator credentials.' };
      }
      try {
        window.sessionStorage.setItem(SESSION_TOKEN_KEY, data.token);
      } catch {}
      authTokenRef.current = data.token;
      setAuthToken(data.token);
      setAuthenticatedUser(data.user);
      if (typeof data.adminPasswordConfigured === 'boolean') {
        setAdminPasswordConfigured(data.adminPasswordConfigured);
      }
      await fetchAdminUsers(data.token);
      storageService.logAction('ADMIN_CREDENTIALS_UPDATED', 'RBAC Security', 'Super Admin updated ID/password.', data.user);
      setAuditLogs(storageService.getAuditLogs());
      return { ok: true };
    } catch {
      return { ok: false, error: 'Failed to connect to auth service.' };
    }
  };

  const handleUpdateAdminTelegramContact = async (
    payload: AdminTelegramContactConfig
  ): Promise<{ ok: boolean; error?: string }> => {
    const token = authTokenRef.current;
    if (!token || currentUser.role !== 'super_admin') {
      return { ok: false, error: 'Super Admin session required.' };
    }
    try {
      const res = await fetch('/api/auth/admin/telegram-contact', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        return { ok: false, error: data?.error || 'Failed to save Telegram Contact link.' };
      }
      if (data.adminTelegramContact) {
        setPublicAuthConfig((prev) => ({
          ...prev,
          adminTelegramContact: data.adminTelegramContact,
        }));
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Failed to connect to auth service.' };
    }
  };

  const handleCreateOptInLead = async (
    payload: Partial<OptInLead>
  ): Promise<{ ok: boolean; error?: string }> => {
    const token = authTokenRef.current;
    if (!token) return { ok: false, error: 'Authentication required.' };
    try {
      const res = await fetch('/api/optin-leads', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        return { ok: false, error: data?.error || 'Failed to save opt-in lead.' };
      }
      await fetchOptInLeads(token);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error saving opt-in lead.' };
    }
  };

  const handleDeleteOptInLead = async (leadId: string): Promise<{ ok: boolean; error?: string }> => {
    const token = authTokenRef.current;
    if (!token) return { ok: false, error: 'Authentication required.' };
    try {
      const res = await fetch(`/api/optin-leads/${encodeURIComponent(leadId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        return { ok: false, error: data?.error || 'Failed to remove opt-in lead.' };
      }
      await fetchOptInLeads(token);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error removing opt-in lead.' };
    }
  };

  const handleApproveOptInLead = async (
    leadId: string,
    action: 'approve' | 'reject'
  ): Promise<{ ok: boolean; error?: string }> => {
    const token = authTokenRef.current;
    if (!token) return { ok: false, error: 'Authentication required.' };
    try {
      const res = await fetch(`/api/optin-leads/${encodeURIComponent(leadId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        return { ok: false, error: data?.error || 'Failed to update opt-in application.' };
      }
      await fetchOptInLeads(token);
      if (data.approvedUser) {
        await fetchAdminUsers(token);
      }
      storageService.logAction(
        action === 'approve' ? 'OPTIN_LEAD_APPROVED' : 'OPTIN_LEAD_REJECTED',
        'Opt-In List',
        `${action === 'approve' ? 'Approved' : 'Rejected'} opt-in lead ${leadId}.`,
        currentUser
      );
      setAuditLogs(storageService.getAuditLogs());
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error updating opt-in application.' };
    }
  };

  const handleUseOptInLeadsAsContacts = async (
    leadIds?: string[]
  ): Promise<{ ok: boolean; count?: number; error?: string }> => {
    const token = authTokenRef.current;
    if (!token) return { ok: false, error: 'Authentication required.' };
    try {
      const res = await fetch('/api/optin-leads/use-as-contacts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ leadIds }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        return { ok: false, error: data?.error || 'Failed to add opt-in leads as promotional contacts.' };
      }
      if (Array.isArray(data.contacts)) {
        setContacts(data.contacts);
        if (firebaseUidRef.current) {
          const uid = firebaseUidRef.current;
          for (const item of data.contacts.slice(0, 60)) {
            void firestoreSync.saveContactToFirestore(uid, item);
          }
        }
      }
      await fetchOptInLeads(token);
      const count = Number(data.totalSynced || data.addedCount || 0);
      storageService.logAction(
        'OPTIN_PROMOTED_TO_CONTACTS',
        'CRM Engine',
        `Imported ${count} opt-in user(s) into CRM promotional contacts list.`,
        currentUser
      );
      setAuditLogs(storageService.getAuditLogs());
      return { ok: true, count };
    } catch {
      return { ok: false, error: 'Network error importing opt-in leads.' };
    }
  };

  const handleDeleteChatHistoryIds = async (
    ids: string[],
    entries?: { id: string; contactId: string }[]
  ) => {
    const token = authTokenRef.current;
    if (
      !token ||
      (currentUser.role !== 'super_admin' && currentUser.role !== 'admin') ||
      !Array.isArray(ids) ||
      ids.length === 0
    ) {
      return;
    }
    try {
      const res = await fetch('/api/crm/chat-history', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ ids }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        if (data.chats && typeof data.chats === 'object') {
          setChats(data.chats);
        } else {
          const idSet = new Set(ids);
          setChats((prev) => {
            const next: Record<string, ChatMessage[]> = {};
            for (const [cid, list] of Object.entries(prev)) {
              const kept = list.filter((m) => !idSet.has(m.id));
              if (kept.length > 0) next[cid] = kept;
            }
            return next;
          });
        }
        if (firebaseUidRef.current) {
          void firestoreSync.deleteChatMessagesFromFirestore(firebaseUidRef.current, ids);
        }
        storageService.logAction(
          'CHAT_HISTORY_SELECTED_DELETED',
          'Live Chat',
          `Admin deleted ${ids.length} message(s) from Live Chat History.`,
          currentUser
        );
        setAuditLogs(storageService.getAuditLogs());
      }
    } catch {}
  };

  const handleClearAllChatHistory = async () => {
    const token = authTokenRef.current;
    if (!token || (currentUser.role !== 'super_admin' && currentUser.role !== 'admin')) return;
    try {
      const res = await fetch('/api/crm/chat-history', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ all: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setChats({});
        if (firebaseUidRef.current) {
          void firestoreSync.clearAllChatMessagesFromFirestore(firebaseUidRef.current);
        }
        storageService.logAction(
          'CHAT_HISTORY_CLEARED_ALL',
          'Live Chat',
          `Admin cleared entire Live Chat History (${Number(data.removedCount || 0)} messages).`,
          currentUser
        );
        setAuditLogs(storageService.getAuditLogs());
      }
    } catch {}
  };

  const handleDeleteAuditLogs = async (ids: string[]) => {
    if (currentUser.role !== 'super_admin' || !Array.isArray(ids) || ids.length === 0) return;
    const token = authTokenRef.current;
    if (token) {
      await fetch('/api/audit-logs', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ ids }),
      }).catch(() => {});
    }
    storageService.removeAuditLogIds(ids);
    const idSet = new Set(ids);
    setAuditLogs((prev) => prev.filter((l) => !idSet.has(l.id)));
    if (firebaseUidRef.current) {
      void firestoreSync.deleteAuditLogsFromFirestore(firebaseUidRef.current, ids);
    }
  };

  const handleClearAllAuditLogs = async () => {
    if (currentUser.role !== 'super_admin') return;
    const token = authTokenRef.current;
    if (token) {
      await fetch('/api/audit-logs', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ all: true }),
      }).catch(() => {});
    }
    storageService.clearAuditLogs();
    setAuditLogs([]);
    if (firebaseUidRef.current) {
      void firestoreSync.clearAllAuditLogsFromFirestore(firebaseUidRef.current);
    }
  };

  const handleRefreshApp = async () => {
    if (isRefreshingApp) return;
    setIsRefreshingApp(true);
    try {
      const token = authTokenRef.current;
      await Promise.allSettled([
        refreshPublicAuthConfig(),
        token && currentUser.role !== 'member'
          ? fetch('/api/userbots', { headers: { Authorization: `Bearer ${token}` } })
              .then((r) => (r.ok ? r.json() : null))
              .then((data) => {
                if (Array.isArray(data?.userbots)) setUserbotSessions(data.userbots);
                if (Array.isArray(data?.backups)) setCampaignBackups(data.backups);
              })
          : Promise.resolve(),
        token ? fetchSharedCrmState(token, currentUser.role, canAccessContacts(currentUser)) : Promise.resolve(),
        token && canAccessBroadcast(currentUser) ? fetchOptInLeads(token) : Promise.resolve(),
        token && canAccessWebsiteSettings(currentUser) !== 'none' ? fetchServerAuditLogs(token) : Promise.resolve(),
        token && canManageTeam(currentUser) ? fetchAdminUsers(token) : Promise.resolve(),
      ]);
    } finally {
      setIsRefreshingApp(false);
    }
  };

  const handleClearCache = useCallback(async () => {
    storageService.clearAppCache();
    try {
      await fetch('/api/cache/clear', {
        method: 'POST',
        credentials: 'include',
        headers: authTokenRef.current ? { Authorization: `Bearer ${authTokenRef.current}` } : undefined,
      });
    } catch {}
    const updatedAuto = saveAutoCachePreferences({ lastClearedAt: new Date().toISOString() });
    setAutoCache(updatedAuto);
    await handleRefreshApp();
    if (canAccessWebsiteSettings(currentUserRef.current || currentUser) !== 'none') {
      storageService.logAction(
        'APP_CACHE_CLEARED',
        'System Performance',
        'Cleared temporary client and server cache while keeping active login session.',
        currentUserRef.current || currentUser
      );
      setAuditLogs(storageService.getAuditLogs());
    }
  }, [currentUser]);

  const autoCacheRanOnLoadRef = useRef(false);
  useEffect(() => {
    if (!isLoggedIn) return;
    if (autoCache.clearOnLoad && !autoCacheRanOnLoadRef.current) {
      autoCacheRanOnLoadRef.current = true;
      void handleClearCache();
    }
    if (!autoCache.enabled) return;
    const ms = Math.max(5, autoCache.intervalMinutes || 60) * 60_000;
    const timer = window.setInterval(() => {
      void handleClearCache();
    }, ms);
    return () => window.clearInterval(timer);
  }, [isLoggedIn, autoCache.enabled, autoCache.intervalMinutes, autoCache.clearOnLoad, handleClearCache]);

  const handleDeleteChatThread = async (
    contactId: string,
    deleteContact = false
  ): Promise<{ ok: boolean; error?: string }> => {
    const token = authTokenRef.current;
    if (!token || !contactId) return { ok: false, error: 'Authentication required.' };
    const prevContactsSnapshot = contactsRef.current;
    const prevChatsSnapshot = chatsRef.current;
    const prevSelectedId = selectedChatContactIdRef.current;
    const targetContact = prevContactsSnapshot.find((c) => c.id === contactId);
    const deletedMsgIds = (prevChatsSnapshot[contactId] || []).map((m) => m.id);

    setChats((prev) => {
      const next = { ...prev };
      delete next[contactId];
      return next;
    });
    if (deleteContact) {
      setContacts((prev) => prev.filter((c) => c.id !== contactId));
      if (selectedChatContactIdRef.current === contactId) {
        setSelectedChatContactId('');
      }
    }

    const commitThreadDelete = async () => {
      try {
        const res = await fetch(
          `/api/crm/threads/${encodeURIComponent(contactId)}?deleteContact=${deleteContact ? 'true' : 'false'}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          }
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.success) {
          setChats(prevChatsSnapshot);
          if (deleteContact) setContacts(prevContactsSnapshot);
          return;
        }
        if (deleteContact) {
          markContactsDeletedLocally([contactId]);
          if (firebaseUidRef.current) {
            void firestoreSync.deleteContactFromFirestore(firebaseUidRef.current, contactId);
          }
        }
        if (firebaseUidRef.current && deletedMsgIds.length > 0) {
          void firestoreSync.deleteChatMessagesFromFirestore(firebaseUidRef.current, deletedMsgIds);
        }
        storageService.logAction(
          deleteContact ? 'CHAT_AND_CONTACT_DELETED' : 'CHAT_THREAD_DELETED',
          'Live Chat',
          deleteContact
            ? `Deleted conversation and contact (${contactId}).`
            : `Cleared conversation thread (${deletedMsgIds.length} message(s)) for contact (${contactId}).`,
          currentUserRef.current || currentUser
        );
        setAuditLogs(storageService.getAuditLogs());
      } catch {
        // restore on hard network failure
        setChats(prevChatsSnapshot);
        if (deleteContact) setContacts(prevContactsSnapshot);
      }
    };

    enqueueUndoDelete({
      label: deleteContact
        ? `Deleted "${targetContact?.name || 'Contact'}" & chat`
        : `Cleared chat with "${targetContact?.name || 'Contact'}"`,
      detail: 'Click Undo within 5s to restore',
      onUndo: () => {
        setChats((prev) => ({ ...prev, ...(contactId in prevChatsSnapshot ? { [contactId]: prevChatsSnapshot[contactId] } : {}) }));
        if (deleteContact) {
          setContacts(prevContactsSnapshot);
          setSelectedChatContactId(prevSelectedId);
        }
      },
      onCommit: () => {
        void commitThreadDelete();
      },
    });
    return { ok: true };
  };

  const canAssignContacts = canAssignContactsToTeam(currentUser);

  const pickNextModeratorId = (
    cfg: ModeratorRoutingConfig,
    usersList: UserAccount[],
    targetRoles?: UserRole[]
  ): { moderatorId?: string; nextIndex: number } => {
    const allowedRoles = new Set<UserRole>(
      targetRoles && targetRoles.length > 0
        ? targetRoles
        : cfg.targetRoles && cfg.targetRoles.length > 0
        ? cfg.targetRoles
        : ['member', 'moderator', 'editor', 'admin']
    );
    const eligible = usersList.filter((u) => u.status !== 'suspended' && allowedRoles.has(u.role));
    if (!cfg.enabled || cfg.mode === 'manual' || eligible.length === 0) {
      return { moderatorId: undefined, nextIndex: cfg.lastRoundRobinIndex };
    }
    if (cfg.mode === 'specific_moderator') {
      const target = eligible.find((m) => m.id === cfg.defaultModeratorId) || eligible[0];
      return { moderatorId: target.id, nextIndex: cfg.lastRoundRobinIndex };
    }
    const idx = cfg.lastRoundRobinIndex % eligible.length;
    return { moderatorId: eligible[idx].id, nextIndex: cfg.lastRoundRobinIndex + 1 };
  };

  // Contacts & Smart Deduplication (Preserving Opt-Out Status!)
  const handleAddContact = (contactData: Omit<Contact, 'id' | 'createdAt'>) => {
    const existingMatch = findExistingMatchingContact(contactsRef.current, contactData);
    if (existingMatch) {
      const merged = mergeContactPair(existingMatch, {
        ...existingMatch,
        ...contactData,
        id: existingMatch.id,
        createdAt: existingMatch.createdAt,
      });
      const nextContacts = contactsRef.current.map((c) => (c.id === existingMatch.id ? merged : c));
      setContacts(nextContacts);
      void syncContactsToServer(nextContacts);
      if (firebaseUidRef.current) {
        void firestoreSync.saveContactToFirestore(firebaseUidRef.current, merged);
      }
      pushLiveNotification({
        id: `dup_prevented_${existingMatch.id}_${Date.now()}`,
        category: 'system',
        severity: 'info',
        title: 'Duplicate Contact Prevented',
        message: `Updated existing contact "${merged.name}" instead of creating a duplicate entry.`,
        targetTab: 'contacts',
      });
      return;
    }

    let assignedModeratorId = canAssignContacts ? contactData.assignedModeratorId : undefined;
    if (!assignedModeratorId && moderatorRouting.enabled && moderatorRouting.autoRouteNewContacts && moderatorRouting.mode !== 'manual') {
      const picked = pickNextModeratorId(moderatorRouting, allUsers);
      assignedModeratorId = picked.moderatorId;
      if (picked.nextIndex !== moderatorRouting.lastRoundRobinIndex) {
        setModeratorRouting((prev) => ({ ...prev, lastRoundRobinIndex: picked.nextIndex }));
      }
    }
    const newContact: Contact = {
      ...contactData,
      assignedModeratorId,
      id: `c_${Date.now()}`,
      createdAt: new Date().toISOString(),
    };
    const nextContacts = [newContact, ...contactsRef.current];
    setContacts(nextContacts);
    void syncContactsToServer(nextContacts);
    if (firebaseUidRef.current) {
      void firestoreSync.saveContactToFirestore(firebaseUidRef.current, newContact);
    }
  };

  const handleUpdateContact = (id: string, updates: Partial<Contact>) => {
    const safeUpdates = canAssignContacts ? updates : (({ assignedModeratorId: _omit, ...rest }) => rest)(updates);
    let updatedContact: Contact | undefined;
    const nextContacts = contactsRef.current.map((c) => {
      if (c.id !== id) return c;
      updatedContact = { ...c, ...safeUpdates };
      return updatedContact;
    });
    setContacts(nextContacts);
    void syncContactsToServer(nextContacts);
    if (firebaseUidRef.current && updatedContact) {
      void firestoreSync.saveContactToFirestore(firebaseUidRef.current, updatedContact);
    }
  };

  const handleDeleteContact = (id: string) => {
    if (!canAssignContacts || !id) return;
    const prevContactsSnapshot = contactsRef.current;
    const prevChatsSnapshot = chatsRef.current;
    const prevSelectedId = selectedChatContactIdRef.current;
    const targetContact = prevContactsSnapshot.find((c) => c.id === id);
    const nextContacts = prevContactsSnapshot.filter((c) => c.id !== id);
    setContacts(nextContacts);
    setChats((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    if (selectedChatContactIdRef.current === id) {
      setSelectedChatContactId(nextContacts[0]?.id || '');
    }

    enqueueUndoDelete({
      label: `Deleted "${targetContact?.name || 'Contact'}"`,
      detail: 'Click Undo within 5s to restore contact & chat',
      onUndo: () => {
        setContacts(prevContactsSnapshot);
        if (id in prevChatsSnapshot) {
          setChats((prev) => ({ ...prev, [id]: prevChatsSnapshot[id] }));
        }
        setSelectedChatContactId(prevSelectedId);
      },
      onCommit: () => {
        markContactsDeletedLocally([id]);
        const latestContacts = contactsRef.current.filter((c) => c.id !== id);
        const token = authTokenRef.current;
        if (token) {
          void fetch(`/api/crm/threads/${encodeURIComponent(id)}?deleteContact=true`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          }).catch(() => {
            void syncContactsToServer(latestContacts);
          });
        } else {
          void syncContactsToServer(latestContacts);
        }
        if (firebaseUidRef.current) {
          void firestoreSync.deleteContactFromFirestore(firebaseUidRef.current, id);
        }
        storageService.logAction(
          'CONTACT_DELETED',
          'CRM Engine',
          `Permanently deleted contact (${id}) and its Live Chat thread.`,
          currentUser
        );
        setAuditLogs(storageService.getAuditLogs());
      },
    });
  };

  const handleDeleteSelectedContacts = (ids: string[]) => {
    if (!canAssignContacts || !Array.isArray(ids) || ids.length === 0) return;
    const cleanIds = Array.from(new Set(ids.filter(Boolean)));
    const idSet = new Set(cleanIds);
    const prevContactsSnapshot = contactsRef.current;
    const prevChatsSnapshot = chatsRef.current;
    const prevSelectedId = selectedChatContactIdRef.current;
    const nextContacts = prevContactsSnapshot.filter((c) => !idSet.has(c.id));
    setContacts(nextContacts);
    setChats((prev) => {
      const next = { ...prev };
      let changed = false;
      cleanIds.forEach((cid) => {
        if (cid in next) {
          delete next[cid];
          changed = true;
        }
      });
      return changed ? next : prev;
    });
    if (idSet.has(selectedChatContactIdRef.current)) {
      setSelectedChatContactId(nextContacts[0]?.id || '');
    }

    enqueueUndoDelete({
      label: `Deleted ${cleanIds.length} selected contact(s)`,
      detail: 'Click Undo within 5s to restore contacts & chats',
      onUndo: () => {
        setContacts(prevContactsSnapshot);
        setChats((prev) => {
          const restored = { ...prev };
          cleanIds.forEach((cid) => {
            if (cid in prevChatsSnapshot) restored[cid] = prevChatsSnapshot[cid];
          });
          return restored;
        });
        setSelectedChatContactId(prevSelectedId);
      },
      onCommit: () => {
        markContactsDeletedLocally(cleanIds);
        const latestContacts = contactsRef.current.filter((c) => !idSet.has(c.id));
        const token = authTokenRef.current;
        if (token) {
          void fetch('/api/crm/contacts/delete-bulk', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ contactIds: cleanIds }),
          }).catch(() => {
            void syncContactsToServer(latestContacts);
          });
        } else {
          void syncContactsToServer(latestContacts);
        }
        if (firebaseUidRef.current) {
          const uid = firebaseUidRef.current;
          cleanIds.forEach((cid) => {
            void firestoreSync.deleteContactFromFirestore(uid, cid);
          });
        }
        storageService.logAction(
          'CONTACTS_SELECTED_DELETED',
          'CRM Engine',
          `Permanently deleted ${cleanIds.length} selected contact(s) and their Live Chat threads.`,
          currentUser
        );
        setAuditLogs(storageService.getAuditLogs());
      },
    });
  };

  const handleDeduplicateContacts = async (
    groups: Array<{ keepId: string; removeIds: string[] }>
  ): Promise<{ ok: boolean; removedCount: number; error?: string }> => {
    if (!canAssignContacts || groups.length === 0) {
      return { ok: false, removedCount: 0, error: 'Insufficient permissions or no duplicates selected.' };
    }
    const validGroups = groups
      .map((g) => ({
        keepId: g.keepId,
        removeIds: g.removeIds.filter((id) => id && id !== g.keepId),
      }))
      .filter((g) => g.keepId && g.removeIds.length > 0);
    if (validGroups.length === 0) {
      return { ok: false, removedCount: 0, error: 'No duplicate contacts selected for removal.' };
    }

    const removedIds: string[] = [];
    const removedToKeep = new Map<string, string>();
    const contactById = new Map<string, Contact>(contactsRef.current.map((c) => [c.id, c]));
    const nextChats: Record<string, ChatMessage[]> = { ...chatsRef.current };

    for (const grp of validGroups) {
      let keep = contactById.get(grp.keepId);
      if (!keep) continue;
      for (const remId of grp.removeIds) {
        const dup = contactById.get(remId);
        if (!dup) continue;
        keep = mergeContactPair(keep, dup);
        contactById.set(grp.keepId, keep);
        const dupMsgs = nextChats[remId];
        if (Array.isArray(dupMsgs) && dupMsgs.length > 0) {
          const keepMsgs = nextChats[grp.keepId] || [];
          const combined = [...keepMsgs, ...dupMsgs.map((m) => ({ ...m, contactId: grp.keepId }))].sort(
            (a, b) => (a.createdAtMs || Date.parse(a.timestamp) || 0) - (b.createdAtMs || Date.parse(b.timestamp) || 0)
          );
          nextChats[grp.keepId] = deduplicateMessageList(combined);
        }
        delete nextChats[remId];
        removedIds.push(remId);
        removedToKeep.set(remId, grp.keepId);
      }
    }

    const removedSet = new Set(removedIds);
    const nextContacts = contactsRef.current
      .filter((c) => !removedSet.has(c.id))
      .map((c) => contactById.get(c.id) || c);

    if (authTokenRef.current) {
      try {
        const res = await fetch('/api/crm/contacts/deduplicate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authTokenRef.current}`,
          },
          body: JSON.stringify({ groups: validGroups }),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.success) {
          if (Array.isArray(data.contacts)) {
            setContacts(data.contacts);
          } else {
            setContacts(nextContacts);
          }
          if (data.chats && typeof data.chats === 'object') {
            const cleanChats: Record<string, ChatMessage[]> = {};
            for (const [cid, list] of Object.entries(data.chats as Record<string, ChatMessage[]>)) {
              cleanChats[cid] = deduplicateMessageList(list || []);
            }
            setChats(cleanChats);
          } else {
            setChats(nextChats);
          }
        } else {
          return { ok: false, removedCount: 0, error: data?.error || 'Server failed to deduplicate contacts.' };
        }
      } catch (err: any) {
        return { ok: false, removedCount: 0, error: err?.message || 'Network error while deduplicating contacts.' };
      }
    } else {
      setContacts(nextContacts);
      setChats(nextChats);
    }

    const curSelected = selectedChatContactIdRef.current;
    if (removedSet.has(curSelected)) {
      setSelectedChatContactId(removedToKeep.get(curSelected) || nextContacts[0]?.id || '');
    }

    if (firebaseUidRef.current) {
      const uid = firebaseUidRef.current;
      removedIds.forEach((cid) => {
        void firestoreSync.deleteContactFromFirestore(uid, cid);
      });
      validGroups.forEach((g) => {
        const kept = contactById.get(g.keepId);
        if (kept) void firestoreSync.saveContactToFirestore(uid, kept);
      });
    }

    storageService.logAction(
      'CONTACTS_DEDUPLICATED',
      'CRM Engine',
      `Merged and removed ${removedIds.length} duplicate contact(s) across ${validGroups.length} group(s), preserving one original per person.`,
      currentUser
    );
    setAuditLogs(storageService.getAuditLogs());
    return { ok: true, removedCount: removedIds.length };
  };

  const handleBulkOptContacts = async (
    optInStatus: 'explicit_opt_in' | 'opted_out',
    contactIds?: string[]
  ) => {
    if (!canAssignContacts) return;
    const idSet = contactIds && contactIds.length > 0 ? new Set(contactIds) : null;
    const nowIso = new Date().toISOString();
    const nowDate = nowIso.slice(0, 10);

    const nextContacts = contactsRef.current.map((c) => {
      if (idSet && !idSet.has(c.id)) return c;
      if (optInStatus === 'explicit_opt_in') {
        return {
          ...c,
          optInStatus: 'explicit_opt_in' as const,
          optInDate: c.optInDate || nowDate,
          optOutTimestamp: undefined,
          optOutReason: undefined,
        };
      }
      return {
        ...c,
        optInStatus: 'opted_out' as const,
        optOutTimestamp: nowIso,
        optOutReason: `Bulk Opt-Out by ${currentUser.name}`,
      };
    });

    setContacts(nextContacts);
    if (firebaseUidRef.current) {
      const uid = firebaseUidRef.current;
      for (const item of nextContacts.slice(0, 100)) {
        void firestoreSync.saveContactToFirestore(uid, item);
      }
    }

    const token = authTokenRef.current;
    if (token) {
      try {
        await fetch('/api/crm/contacts/bulk-opt', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ optInStatus, contactIds }),
        });
      } catch {}
    }

    storageService.logAction(
      optInStatus === 'explicit_opt_in' ? 'BULK_OPT_IN_ALL' : 'BULK_OPT_OUT_ALL',
      'Compliance Guard',
      `Updated ${idSet ? idSet.size : nextContacts.length} contact(s) to ${optInStatus}`,
      currentUser
    );
    setAuditLogs(storageService.getAuditLogs());
  };

  const handleDeleteAllContacts = async () => {
    if (!canAssignContacts) return;
    const allIds = contactsRef.current.map((c) => c.id);
    const removedCount = allIds.length;
    markContactsDeletedLocally(allIds);
    setContacts([]);
    setChats({});
    setSelectedChatContactId('');
    const nextRouting: ModeratorRoutingConfig = {
      ...moderatorRoutingRef.current,
      contactsExplicitlyCleared: true,
    };
    setModeratorRouting(nextRouting);

    const token = authTokenRef.current;
    if (token) {
      try {
        await fetch('/api/crm/contacts/all', {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {}
    }

    if (firebaseUidRef.current) {
      const uid = firebaseUidRef.current;
      void firestoreSync.saveWorkspaceSettingToFirestore(uid, 'moderatorRouting', nextRouting);
      void firestoreSync.deleteAllContactsFromFirestore(uid);
    }

    storageService.logAction(
      'CONTACTS_DELETE_ALL',
      'CRM Engine',
      `Deleted all ${removedCount} processed contacts from workspace.`,
      currentUser
    );
    setAuditLogs(storageService.getAuditLogs());
  };

  const handleBulkAddContacts = (newContacts: Partial<Contact>[]): string[] => {
    let rrIndex = moderatorRouting.lastRoundRobinIndex;
    const allowedRoles = new Set<UserRole>(
      moderatorRouting.targetRoles && moderatorRouting.targetRoles.length > 0
        ? moderatorRouting.targetRoles
        : ['member', 'moderator', 'editor', 'admin']
    );
    const mods = allUsers.filter((u) => u.status !== 'suspended' && allowedRoles.has(u.role));
    const shouldAutoRoute =
      moderatorRouting.enabled && moderatorRouting.autoRouteNewContacts && moderatorRouting.mode !== 'manual' && mods.length > 0;

    const resolveModeratorForContact = (explicit?: string) => {
      if (explicit) return explicit;
      if (!shouldAutoRoute) return undefined;
      if (moderatorRouting.mode === 'specific_moderator') {
        return (mods.find((m) => m.id === moderatorRouting.defaultModeratorId) || mods[0]).id;
      }
      const chosen = mods[rrIndex % mods.length].id;
      rrIndex += 1;
      return chosen;
    };

    const normalizeKey = (p: string) => p.replace(/\D/g, '') || p.trim();
    const baseStamp = Date.now();
    const existingByDigits = new Map<string, string>();
    for (const ec of contactsRef.current) {
      const k = normalizeKey(ec.phoneNumber || '');
      if (k) existingByDigits.set(k, ec.id);
    }

    const resolvedIds: string[] = [];
    const preparedContacts: Partial<Contact>[] = newContacts.map((c, idx) => {
      const phone = c.phoneNumber || '';
      const key = normalizeKey(phone);
      const matchedId = key ? existingByDigits.get(key) : undefined;
      if (matchedId) {
        resolvedIds.push(matchedId);
        return c;
      }
      const assignedId = c.id || `c_${baseStamp}_${idx}`;
      if (key) existingByDigits.set(key, assignedId);
      resolvedIds.push(assignedId);
      return { ...c, id: assignedId };
    });

    setContacts((prev) => {
      const byDigits = new Map(prev.map((c) => [normalizeKey(c.phoneNumber), c]));
      const added: Contact[] = [];

      preparedContacts.forEach((c, idx) => {
        const phone = c.phoneNumber || '';
        const key = normalizeKey(phone);
        const existing = key ? byDigits.get(key) : undefined;
        if (existing) {
          // Strict compliance merge:
          // 1) Never re-opt-in an existing opted_out or dnc_suppressed contact
          // 2) Apply incoming opted_out / dnc_suppressed flag if CSV explicitly opts them out
          const existingSuppressed =
            existing.optInStatus === 'opted_out' || existing.optInStatus === 'dnc_suppressed';
          const incomingSuppressed =
            c.optInStatus === 'opted_out' || c.optInStatus === 'dnc_suppressed';

          let mergedOptIn: Contact['optInStatus'] = existing.optInStatus;
          if (existingSuppressed) {
            mergedOptIn = existing.optInStatus;
          } else if (incomingSuppressed && c.optInStatus) {
            mergedOptIn = c.optInStatus;
          } else if (
            c.optInStatus === 'explicit_opt_in' &&
            existing.optInStatus === 'implicit_opt_in'
          ) {
            mergedOptIn = 'explicit_opt_in';
          }

          const incomingNameClean =
            c.name && !/^Lead\s+/i.test(c.name.trim()) ? c.name.trim() : '';

          byDigits.set(key, {
            ...existing,
            name: incomingNameClean || existing.name,
            company: c.company?.trim() || existing.company,
            email: c.email?.trim() || existing.email,
            group: c.group?.trim() || existing.group,
            platform: c.platform || existing.platform,
            channelStatus: c.channelStatus || existing.channelStatus,
            platformConnectionId: c.platformConnectionId || existing.platformConnectionId,
            platformConnectionLabel: c.platformConnectionLabel || existing.platformConnectionLabel,
            telegramUsername: c.telegramUsername || existing.telegramUsername,
            telegramUid: c.telegramUid || existing.telegramUid,
            hasTelegram: existing.hasTelegram || Boolean(c.hasTelegram),
            assignedModeratorId:
              existing.assignedModeratorId || resolveModeratorForContact(c.assignedModeratorId),
            customFields: { ...(existing.customFields || {}), ...(c.customFields || {}) },
            tags: Array.from(new Set([...(existing.tags || []), ...(c.tags || [])])),
            notes: existing.notes || c.notes,
            optInStatus: mergedOptIn,
            optOutTimestamp: existingSuppressed
              ? existing.optOutTimestamp
              : incomingSuppressed
              ? c.optOutTimestamp || new Date().toISOString()
              : existing.optOutTimestamp,
            optOutReason: existingSuppressed
              ? existing.optOutReason
              : incomingSuppressed
              ? c.optOutReason || 'CSV Import Opt-Out Compliance'
              : existing.optOutReason,
          });
        } else {
          const created: Contact = {
            id: c.id || `c_${baseStamp}_${idx}`,
            name: c.name || `Lead ${idx + 1}`,
            phoneNumber: phone || '+8801700000000',
            platform: c.platform,
            channelStatus: c.channelStatus,
            platformConnectionId: c.platformConnectionId,
            platformConnectionLabel: c.platformConnectionLabel,
            telegramUsername: c.telegramUsername,
            telegramUid: c.telegramUid || `tg_${Math.floor(Math.random() * 900000000 + 100000000)}`,
            hasTelegram: c.hasTelegram ?? true,
            telegramStatus: c.telegramStatus || 'active',
            lastSeen: 'Verified via Ingestion',
            company: c.company || '',
            email: c.email || '',
            group: c.group,
            stage: c.stage || 'lead',
            tags: c.tags || ['Batch Import'],
            optInStatus: c.optInStatus || 'explicit_opt_in',
            optInMethod: c.optInMethod || 'auto_assigned',
            optInDate: new Date().toISOString().slice(0, 10),
            optInSource: c.optInSource || 'CSV/Excel Smart Ingest',
            optOutTimestamp:
              c.optInStatus === 'opted_out' || c.optInStatus === 'dnc_suppressed'
                ? c.optOutTimestamp || new Date().toISOString()
                : undefined,
            optOutReason:
              c.optInStatus === 'opted_out' || c.optInStatus === 'dnc_suppressed'
                ? c.optOutReason || 'Imported as Opted-Out'
                : undefined,
            googleContactSynced: false,
            assignedToAgentId: currentUser.id,
            assignedModeratorId: resolveModeratorForContact(c.assignedModeratorId),
            customFields: c.customFields || {},
            notes: c.notes || 'Imported via TelePulse Smart Ingest.',
            createdAt: new Date().toISOString(),
          };
          byDigits.set(normalizeKey(created.phoneNumber), created);
          added.push(created);
        }
      });

      const mergedExisting = prev.map((c) => byDigits.get(normalizeKey(c.phoneNumber)) || c);
      const resultList = [...added, ...mergedExisting];
      void syncContactsToServer(resultList);
      if (firebaseUidRef.current) {
        const uid = firebaseUidRef.current;
        for (const item of [...added, ...mergedExisting.slice(0, 50)]) {
          void firestoreSync.saveContactToFirestore(uid, item);
        }
      }
      return resultList;
    });

    if (rrIndex !== moderatorRouting.lastRoundRobinIndex) {
      setModeratorRouting((prev) => ({ ...prev, lastRoundRobinIndex: rrIndex }));
    }

    storageService.logAction('BULK_CONTACT_INGEST', 'CRM Engine', `Merged/imported ${newContacts.length} contacts with Opt-In/Opt-Out compliance enforcement`, currentUser);
    setAuditLogs(storageService.getAuditLogs());
    return Array.from(new Set(resolvedIds));
  };

  const handleSendExtractedToBroadcast = (payload: {
    contacts: Partial<Contact>[];
    preferredPlatform?: MessagingPlatform | 'all';
    sourceLabel: string;
  }) => {
    const resolvedIds = handleBulkAddContacts(payload.contacts);
    if (resolvedIds.length > 0) {
      handleAddToBroadcastQueue(resolvedIds);
    }
    setPendingBroadcastImport({
      nonce: Date.now(),
      sourceLabel: payload.sourceLabel,
      preferredPlatform: payload.preferredPlatform,
      contactIds: resolvedIds,
      rowCount: payload.contacts.length,
    });
    if (canAccessTab('campaigns')) {
      setActiveTab('campaigns');
    }
  };

  const handleSendContactsToBroadcast = (selectedContacts: Contact[]) => {
    const payload = buildBroadcastImportFromContacts(selectedContacts, {
      targetMode: 'broadcast',
      sourceLabel: `Contact Management (${selectedContacts.length} selected)`,
    });
    if (!payload) return;
    handleAddToBroadcastQueue(payload.contactIds);
    setPendingBroadcastImport(payload);
    if (canAccessTab('campaigns')) {
      setActiveTab('campaigns');
    }
  };

  const handleSendContactsToCampaign = (selectedContacts: Contact[]) => {
    if (!selectedContacts || selectedContacts.length === 0) return;
    const newAudience = buildAudienceFromSelectedContacts(selectedContacts, 'CRM Selected');
    setAudienceLists((prev) => [newAudience, ...prev]);
    if (firebaseUidRef.current) {
      void firestoreSync.saveAudienceListToFirestore(firebaseUidRef.current, newAudience);
    }
    const payload = buildBroadcastImportFromContacts(selectedContacts, {
      targetMode: 'campaign',
      audienceId: newAudience.id,
      sourceLabel: newAudience.name,
    });
    if (!payload) return;
    setPendingBroadcastImport(payload);
    if (canAccessTab('campaigns')) {
      setActiveTab('campaigns');
    }
  };

  // Campaign Creation & Live Load-Balanced Dispatch
  const handleCreateCampaign = async (campData: any) => {
    const seg = String(campData.targetSegment || 'all');
    let targetPool: Contact[] = contacts;
    if (Array.isArray(campData.explicitRecipients) && campData.explicitRecipients.length > 0) {
      targetPool = campData.explicitRecipients;
    } else if (Array.isArray(campData.recipientContactIds) && campData.recipientContactIds.length > 0) {
      const idSet = new Set<string>(campData.recipientContactIds);
      targetPool = contacts.filter((c) => idSet.has(c.id));
    } else if (seg === 'telegram_verified') targetPool = contacts.filter((c) => c.hasTelegram);
    else if (seg === 'stage:customer') targetPool = contacts.filter((c) => c.stage === 'customer');
    else if (seg === 'tag:VIP') targetPool = contacts.filter((c) => c.tags.some((t) => t.toLowerCase().includes('vip')));
    else if (seg.startsWith('group:')) {
      const grpName = seg.slice(6);
      targetPool = contacts.filter((c) => c.group === grpName || c.tags.includes(grpName));
    } else if (seg.startsWith('audience:')) {
      const aud = audienceLists.find((a) => a.id === seg.replace('audience:', ''));
      targetPool = aud ? contacts.filter((c) => aud.contactIds.includes(c.id)) : [];
    } else if (seg !== 'all') {
      targetPool = contacts.filter((c) => c.group === seg || c.tags.includes(seg));
    }

    const checkpoints: CampaignRecipientCheckpoint[] = targetPool.map((c) => ({
      contactId: c.id,
      name: c.name,
      phoneNumber: c.phoneNumber,
      status: c.optInStatus === 'opted_out' || c.optInStatus === 'dnc_suppressed' ? 'opted_out' : 'pending',
    }));

    const campaignId = `cmp_${Date.now()}`;
    const newCamp: Campaign = {
      ...campData,
      id: campaignId,
      createdAt: new Date().toISOString(),
      sentCount: 0,
      deliveredCount: 0,
      readCount: 0,
      clickedCount: 0,
      failedCount: 0,
      unsubscribedCount: checkpoints.filter((c) => c.status === 'opted_out').length,
      checkpoints,
    };

    setCampaigns((prev) => [newCamp, ...prev]);
    if (campData.clearFromBroadcastOnComplete) {
      const queuedIdsForCamp = targetPool.map((c) => c.id).filter(Boolean);
      if (queuedIdsForCamp.length > 0) {
        setBroadcastCampaignMap((prev) => ({
          ...prev,
          [campaignId]: queuedIdsForCamp,
        }));
      }
    }
    if (firebaseUidRef.current) {
      void firestoreSync.saveCampaignToFirestore(firebaseUidRef.current, newCamp);
    }
    storageService.logAction('CAMPAIGN_CREATED', 'Broadcast Engine', `Dispatched "${newCamp.name}" via ${campData.sendingEngine || 'mtproto'}`, currentUser);
    setAuditLogs(storageService.getAuditLogs());

    if (newCamp.status === 'running') {
      try {
        const res = await fetch('/api/campaigns/dispatch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            campaignId,
            campaignName: newCamp.name,
            messageText: newCamp.messageText,
            messageVariants: Array.isArray(campData.messageVariants)
              ? campData.messageVariants
              : undefined,
            recipients: targetPool,
            sessionIds: campData.assignedSessionIds,
            sendingEngine: campData.sendingEngine || 'mtproto',
            botToken: botConfig.botToken || undefined,
            defaultCountryCode: getSavedDefaultCountryCode() || undefined,
            minDelaySec: campData.minDelaySeconds ?? 3,
            maxDelaySec: campData.maxDelaySeconds ?? 6,
            autoAppendOptOutFooter: campData.autoAppendOptOutFooter ?? true,
          }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || data?.status === 'paused') {
          const pausedReason =
            data?.pausedReason || data?.error || 'No healthy Telegram session available.';
          const pausedCamp: Campaign = {
            ...newCamp,
            status: 'paused',
            pausedReason,
          };
          setCampaigns((prev) => prev.map((c) => (c.id === campaignId ? pausedCamp : c)));
          if (firebaseUidRef.current) {
            void firestoreSync.saveCampaignToFirestore(firebaseUidRef.current, pausedCamp);
          }
          pushLiveNotification({
            id: `cmp_pause_${campaignId}_${Date.now()}`,
            category: 'campaign',
            severity: 'warning',
            title: `Campaign Paused: ${newCamp.name}`,
            message: pausedReason,
            targetTab: 'campaigns',
          });
        }
      } catch (err) {
        console.warn('Dispatch trigger failed:', err);
      }
    }
  };

  const handleTriggerFailover = async (
    camp: Campaign,
    sessionId: string,
    reason: 'UserDeactivated' | 'AuthKeyUnregistered'
  ) => {
    const pendingRecipients = (camp.checkpoints || []).filter((c) => c.status === 'pending');
    const fallbackPending =
      pendingRecipients.length > 0
        ? pendingRecipients
        : contacts
            .filter((c) => c.optInStatus !== 'opted_out')
            .slice(0, 4)
            .map((c) => ({
              contactId: c.id,
              name: c.name,
              phoneNumber: c.phoneNumber,
              status: 'pending' as const,
            }));

    try {
      await fetch(`/api/campaigns/${camp.id}/trigger-failover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaignName: camp.name,
          sessionId,
          reason,
          pendingRecipients: fallbackPending,
        }),
      });
    } catch (err) {
      console.warn('Failover trigger error:', err);
    }
  };

  const handleResumeFromBackup = async (backup: CampaignBackupSnapshot, newSessionId: string) => {
    const targetCamp = campaigns.find((c) => c.id === backup.campaignId);
    try {
      const res = await fetch(`/api/campaigns/${backup.campaignId}/resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          backupId: backup.id,
          newSessionId,
          campaignName: backup.campaignName,
          messageText: targetCamp?.messageText || 'Hello {{name}}, following up on your request!',
          pendingRecipients: backup.pendingRecipients,
        }),
      });
      if (res.ok) {
        setCampaignBackups((prev) =>
          prev.map((b) =>
            b.id === backup.id
              ? { ...b, restoredAt: new Date().toISOString(), restoredWithSessionId: newSessionId }
              : b
          )
        );
        setCampaigns((prev) =>
          prev.map((c) =>
            c.id === backup.campaignId
              ? {
                  ...c,
                  status: 'running',
                  pausedReason: undefined,
                  assignedSessionIds: [newSessionId],
                }
              : c
          )
        );
        storageService.logAction('CAMPAIGN_HOTSWAP_RESUMED', 'MTProto Resilience', `Resumed "${backup.campaignName}" with session ${newSessionId}`, currentUser);
        setAuditLogs(storageService.getAuditLogs());
      }
    } catch (err) {
      console.warn('Resume backup failed:', err);
    }
  };

  const handleRecoverViaConsentBot = async (backup: CampaignBackupSnapshot) => {
    const targetCamp = campaigns.find((c) => c.id === backup.campaignId);
    try {
      const res = await fetch(`/api/campaigns/${encodeURIComponent(backup.campaignId)}/recover-via-bot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          backupId: backup.id,
          campaignName: backup.campaignName,
          messageText: targetCamp?.messageText || 'Hello {{name}}, following up on your request!',
          pendingRecipients: backup.pendingRecipients,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        return {
          ok: false,
          error: data?.error || 'Connect at least one Telegram Bot Token in Bot System & Recovery first.',
        };
      }
      setCampaignBackups((prev) =>
        prev.map((b) =>
          b.id === backup.id
            ? { ...b, restoredAt: new Date().toISOString(), restoredWithSessionId: 'bot_consent_recovery' }
            : b
        )
      );
      setCampaigns((prev) =>
        prev.map((c) =>
          c.id === backup.campaignId
            ? {
                ...c,
                status: data.queuedForConsent > 0 ? 'paused' : 'completed',
                pausedReason:
                  data.queuedForConsent > 0
                    ? `Routed to Consent Recovery: ${data.immediateDelivered || 0} sent via Bot, ${data.queuedForConsent} awaiting /start opt-in.`
                    : undefined,
              }
            : c
        )
      );
      storageService.logAction(
        'CAMPAIGN_BOT_CONSENT_RECOVERY',
        'Bot Consent Recovery',
        `Routed "${backup.campaignName}" via Consent Bot (${data.immediateDelivered || 0} sent, ${data.queuedForConsent || 0} queued).`,
        currentUser
      );
      setAuditLogs(storageService.getAuditLogs());
      return {
        ok: true,
        immediateDelivered: data.immediateDelivered || 0,
        queuedForConsent: data.queuedForConsent || 0,
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Failed to route backup via Consent Bot.' };
    }
  };

  const handleDeleteBackup = async (backupId: string) => {
    try {
      const res = await fetch(`/api/campaigns/backups/${encodeURIComponent(backupId)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (Array.isArray(data?.backups)) {
          setCampaignBackups(data.backups);
        } else {
          setCampaignBackups((prev) => prev.filter((b) => b.id !== backupId));
        }
        storageService.logAction(
          'CAMPAIGN_BACKUP_DELETED',
          'Broadcast Campaigns',
          `Deleted failover backup snapshot (${backupId}).`,
          currentUser
        );
        setAuditLogs(storageService.getAuditLogs());
      }
    } catch (err) {
      console.warn('Delete backup failed:', err);
    }
  };

  const handleDeleteAllBackups = async (onlyResumed: boolean) => {
    try {
      const res = await fetch(`/api/campaigns/backups?onlyResumed=${onlyResumed ? 'true' : 'false'}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (Array.isArray(data?.backups)) {
          setCampaignBackups(data.backups);
        } else {
          setCampaignBackups((prev) => (onlyResumed ? prev.filter((b) => !b.restoredAt) : []));
        }
        storageService.logAction(
          'CAMPAIGN_BACKUPS_CLEARED',
          'Broadcast Campaigns',
          onlyResumed ? 'Cleared resumed failover backup snapshots.' : 'Deleted all failover backup snapshots.',
          currentUser
        );
        setAuditLogs(storageService.getAuditLogs());
      }
    } catch (err) {
      console.warn('Delete all backups failed:', err);
    }
  };

  const handleUpdateCampaignStatus = async (id: string, status: Campaign['status']) => {
    const targetCamp = campaigns.find((c) => c.id === id);
    if (!targetCamp) return;

    if (status === 'paused' || status === 'running' || status === 'stopped') {
      const healthyIds = userbotSessions
        .filter(
          (s) =>
            (s.isConnected || Boolean(s.isLiveTelegramClient)) &&
            s.healthStatus === 'active' &&
            s.spambotStatus !== 'banned' &&
            s.spambotStatus !== 'limited'
        )
        .map((s) => s.id);
      const assignedHealthy = (targetCamp.assignedSessionIds || []).filter((sid) =>
        healthyIds.includes(sid)
      );
      const effectiveSessionIds = assignedHealthy.length > 0 ? assignedHealthy : healthyIds;

      try {
        const res = await fetch(`/api/campaigns/${id}/control`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: status === 'paused' ? 'pause' : status === 'stopped' ? 'stop' : 'resume',
            sessionIds: status === 'running' && effectiveSessionIds.length > 0 ? effectiveSessionIds : undefined,
          }),
        });
        const data = await res.json().catch(() => null);

        if (status === 'running' && res.status === 404) {
          // Job not in memory (e.g. after server restart) -> re-dispatch pending checkpoints with full CRM fields
          const pendingCheckpoints = (targetCamp.checkpoints || []).filter((c) => c.status === 'pending');
          const dRes = await fetch('/api/campaigns/dispatch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              campaignId: targetCamp.id,
              campaignName: targetCamp.name,
              messageText: targetCamp.messageText,
              recipients: pendingCheckpoints.map((cp) => {
                const digits = String(cp.phoneNumber || '').replace(/\D/g, '');
                const fullContact = contactsRef.current.find(
                  (c) =>
                    c.id === cp.contactId ||
                    (digits.length >= 6 && c.phoneNumber.replace(/\D/g, '') === digits)
                );
                return {
                  id: cp.contactId,
                  name: fullContact?.name || cp.name,
                  phoneNumber: fullContact?.phoneNumber || cp.phoneNumber,
                  telegramUsername: fullContact?.telegramUsername,
                  telegramUid: fullContact?.telegramUid,
                  customFields: fullContact?.customFields || {},
                  company: fullContact?.company,
                  optInStatus: fullContact?.optInStatus || 'explicit_opt_in',
                };
              }),
              sessionIds: effectiveSessionIds.length > 0 ? effectiveSessionIds : targetCamp.assignedSessionIds,
              sendingEngine: targetCamp.sendingEngine || 'mtproto',
              botToken: botConfig.botToken || undefined,
              defaultCountryCode: getSavedDefaultCountryCode() || undefined,
              minDelaySec: targetCamp.minDelaySeconds ?? 15,
              maxDelaySec: targetCamp.maxDelaySeconds ?? 25,
              autoAppendOptOutFooter: targetCamp.autoAppendOptOutFooter ?? true,
            }),
          });
          const dData = await dRes.json().catch(() => null);
          if (!dRes.ok || dData?.status === 'paused') {
            const pausedMsg = dData?.pausedReason || dData?.error || 'Cannot resume: no healthy active Userbot session available.';
            setCampaigns((prev) =>
              prev.map((c) =>
                c.id === id ? { ...c, status: 'paused', pausedReason: pausedMsg } : c
              )
            );
            pushLiveNotification({
              id: `cmp_resume_err_${id}_${Date.now()}`,
              category: 'campaign',
              severity: 'warning',
              title: `Cannot Resume: ${targetCamp.name}`,
              message: pausedMsg,
              targetTab: 'campaigns',
            });
            return;
          }
        } else if (status === 'running' && !res.ok) {
          const errMsg = data?.error || 'Cannot resume: assigned Userbot is restricted or disconnected.';
          setCampaigns((prev) =>
            prev.map((c) => (c.id === id ? { ...c, status: 'paused', pausedReason: errMsg } : c))
          );
          pushLiveNotification({
            id: `cmp_resume_err_${id}_${Date.now()}`,
            category: 'campaign',
            severity: 'warning',
            title: `Cannot Resume: ${targetCamp.name}`,
            message: errMsg,
            targetTab: 'campaigns',
          });
          return;
        }
      } catch (err) {
        console.warn('Campaign control sync failed:', err);
      }
    }

    let nextCamp: Campaign | undefined;
    setCampaigns((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        nextCamp = {
          ...c,
          status,
          pausedReason: status === 'running' ? undefined : c.pausedReason,
        };
        return nextCamp;
      })
    );
    if (firebaseUidRef.current && nextCamp) {
      void firestoreSync.saveCampaignToFirestore(firebaseUidRef.current, nextCamp);
    }
  };

  const handleDeleteCampaign = (id: string) => {
    setCampaigns((prev) => prev.filter((c) => c.id !== id));
    setBroadcastCampaignMap((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    if (firebaseUidRef.current) {
      void firestoreSync.deleteCampaignFromFirestore(firebaseUidRef.current, id);
    }
  };

  const handleStartPhoneChat = async (payload: {
    target: string;
    name?: string;
    defaultCountryCode?: string;
    sessionId?: string;
    platform?: MessagingPlatform;
  }): Promise<{ ok: boolean; contact?: Contact; error?: string }> => {
    const token = authTokenRef.current;
    if (!token) {
      return { ok: false, error: 'Authentication session required.' };
    }
    try {
      const res = await fetch('/api/crm/contacts/start-chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success || !data?.contact) {
        return { ok: false, error: data?.error || 'Could not start live chat for this contact.' };
      }
      const contact = data.contact as Contact;
      const mergedList = [
        contact,
        ...contactsRef.current.filter((c) => c.id !== contact.id),
      ];
      contactsRef.current = mergedList;
      setContacts(mergedList);
      setSelectedChatContactId(contact.id);
      if (firebaseUidRef.current) {
        void firestoreSync.saveContactToFirestore(firebaseUidRef.current, contact);
      }
      return { ok: true, contact };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Network error while opening chat.' };
    }
  };

  const handleStartChatAndNavigate = async (payload: {
    target: string;
    name?: string;
    defaultCountryCode?: string;
    sessionId?: string;
    platform?: MessagingPlatform;
    existingContactId?: string;
  }): Promise<{ ok: boolean; contact?: Contact; error?: string }> => {
    if (payload.existingContactId) {
      const existing = contactsRef.current.find((c) => c.id === payload.existingContactId);
      if (existing) {
        setSelectedChatContactId(existing.id);
        if (canAccessTab('live_chat')) setActiveTab('live_chat');
        return { ok: true, contact: existing };
      }
    }
    const res = await handleStartPhoneChat(payload);
    if (res.ok && res.contact && canAccessTab('live_chat')) {
      setSelectedChatContactId(res.contact.id);
      setActiveTab('live_chat');
    }
    return res;
  };

  // Shared Inbox Thread-Continuous Messaging
  const handleSendMessage = async (
    contactId: string,
    text: string,
    options?: {
      replyTo?: ChatMessage['replyTo'];
      attachment?: ChatMessage['attachment'];
      originalText?: string;
      translatedLang?: string;
      platformOverride?: MessagingPlatform;
      connectionIdOverride?: string;
    }
  ): Promise<{ ok: boolean; simulated?: boolean; warning?: string; error?: string; message?: ChatMessage }> => {
    const contact =
      contactsRef.current.find((c) => c.id === contactId) ||
      contacts.find((c) => c.id === contactId);
    if (!contact) return { ok: false, error: 'Contact not found.' };
    if (contact.optInStatus === 'opted_out' || contact.optInStatus === 'dnc_suppressed') {
      return { ok: false, error: 'Contact has opted out. Outbound messages are blocked.' };
    }

    const effectivePlatform = options?.platformOverride || contact.platform || 'telegram';
    // Strictly preserve the exact number/session/connection that started or last received this conversation
    const threadMsgs = chatsRef.current[contactId] || [];
    const lastInboundLine = [...threadMsgs]
      .reverse()
      .find((m) => m.sender === 'contact' && (m.connectionId || m.sessionId));
    const lastAnyLine = [...threadMsgs].reverse().find((m) => m.connectionId || m.sessionId);
    const effectiveConnectionId =
      options?.connectionIdOverride ??
      (contact.platformConnectionId || lastInboundLine?.connectionId || lastAnyLine?.connectionId);
    const sessionId =
      options?.connectionIdOverride ||
      contact.initialSessionId ||
      contact.platformConnectionId ||
      lastInboundLine?.sessionId ||
      lastInboundLine?.connectionId ||
      lastAnyLine?.sessionId ||
      lastAnyLine?.connectionId ||
      undefined;
    const sessionObj = userbotSessions.find((u) => u.id === sessionId);
    const nowMs = Date.now();

    const newMsg: ChatMessage = {
      id: `m_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      contactId,
      sender: 'agent',
      senderName: currentUser.name,
      text,
      timestamp: new Date(nowMs).toTimeString().slice(0, 8),
      createdAtMs: nowMs,
      status: 'sent',
      sessionId,
      sessionLabel: contact.platformConnectionLabel || lastInboundLine?.sessionLabel || lastAnyLine?.sessionLabel || sessionObj?.label,
      platform: effectivePlatform,
      connectionId: effectiveConnectionId,
      connectionLabel: contact.platformConnectionLabel || lastInboundLine?.connectionLabel || lastAnyLine?.connectionLabel,
      originalText: options?.originalText,
      translatedLang: options?.translatedLang,
      replyTo: options?.replyTo,
      attachment: options?.attachment,
    };

    setChats((prev) => ({
      ...prev,
      [contactId]: mergeChatMessageLists(prev[contactId] || [], [newMsg]),
    }));

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authTokenRef.current) {
        headers.Authorization = `Bearer ${authTokenRef.current}`;
      }
      const replyRes = await fetch('/api/inbox/reply', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          contactId,
          contactName: contact.name,
          clientMessageId: newMsg.id,
          phoneNumber: contact.phoneNumber,
          telegramUsername: contact.telegramUsername,
          telegramUid: contact.telegramUid,
          initialSessionId: sessionId,
          platform: effectivePlatform,
          platformConnectionId: effectiveConnectionId,
          defaultCountryCode: getSavedDefaultCountryCode() || undefined,
          text: text || (options?.attachment ? `[Attachment: ${options.attachment.name}]` : ''),
          ...(options?.attachment ? { attachment: options.attachment } : {}),
          ...(botConfig.botToken && !botConfig.botToken.includes('•')
            ? { botToken: botConfig.botToken }
            : {}),
          moderatorId: currentUser.id,
          moderatorName: currentUser.name,
        }),
      });
      const replyData = await replyRes.json().catch(() => null);
      if (replyRes.ok && replyData?.success) {
        const isSimulated = Boolean(replyData?.simulated || replyData?.deliveredLive === false);
        const confirmedMsg: ChatMessage = {
          ...newMsg,
          ...(replyData?.message || {}),
          id: newMsg.id,
          externalMessageId:
            replyData?.message?.externalMessageId ||
            (replyData?.messageId ? String(replyData.messageId) : undefined) ||
            newMsg.externalMessageId,
          status: isSimulated ? ('sent' as const) : ('delivered' as const),
          platform: (replyData?.platform as MessagingPlatform) || effectivePlatform,
          connectionId: replyData?.connectionId || effectiveConnectionId,
          connectionLabel: replyData?.connectionLabel || newMsg.connectionLabel,
          replyTo: newMsg.replyTo,
          attachment: replyData?.message?.attachment || newMsg.attachment,
          mediaUrl: replyData?.message?.mediaUrl || newMsg.mediaUrl,
          originalText: newMsg.originalText,
          translatedLang: newMsg.translatedLang,
          deliveryFailed: false,
          deliveryError: undefined,
        };
        setChats((prev) => ({
          ...prev,
          [contactId]: deduplicateMessageList(
            (prev[contactId] || []).map((m) => (m.id === newMsg.id ? confirmedMsg : m))
          ),
        }));
        // Persist the confirmed sending line/number onto the contact so future replies stay on the active line and never remain stuck on a deleted ID
        const confirmedSessionId = replyData?.sessionId || replyData?.connectionId;
        const confirmedSessionLabel = replyData?.sessionLabel || replyData?.connectionLabel;
        if (
          confirmedSessionId &&
          (!contact.initialSessionId ||
            !contact.platformConnectionId ||
            contact.platformConnectionId !== confirmedSessionId ||
            options?.connectionIdOverride)
        ) {
          handleUpdateContact(contactId, {
            initialSessionId:
              options?.connectionIdOverride ||
              (contact.platformConnectionId && contact.platformConnectionId !== confirmedSessionId
                ? confirmedSessionId
                : contact.initialSessionId || confirmedSessionId),
            platformConnectionId: confirmedSessionId,
            platformConnectionLabel: confirmedSessionLabel || contact.platformConnectionLabel,
          });
        }
        if (firebaseUidRef.current) {
          void firestoreSync.saveChatMessageToFirestore(firebaseUidRef.current, confirmedMsg, contact);
        }
        if (isSimulated) {
          pushLiveNotification({
            id: `reply_sim_${contactId}_${Date.now()}`,
            category: 'chat',
            severity: 'warning',
            title: `${(effectivePlatform || 'Channel').toUpperCase()} Logged Locally (${contact.name})`,
            message:
              replyData?.warning ||
              'Saved locally only — attach an API token or Custom Bridge / Webhook URL under Integrations for external delivery.',
            targetTab: 'live_chat',
            targetContactId: contactId,
          });
        }
        return {
          ok: true,
          simulated: isSimulated,
          warning: replyData?.warning,
          message: confirmedMsg,
        };
      }

      const errMsg = replyData?.error || 'No active connection delivered this message.';
      setChats((prev) => ({
        ...prev,
        [contactId]: (prev[contactId] || []).map((m) =>
          m.id === newMsg.id ? { ...m, deliveryFailed: true, deliveryError: errMsg } : m
        ),
      }));
      pushLiveNotification({
        id: `reply_err_${contactId}_${Date.now()}`,
        category: 'chat',
        severity: 'warning',
        title: `${(effectivePlatform || 'Telegram').toUpperCase()} Delivery Failed (${contact.name})`,
        message: errMsg,
        targetTab: 'live_chat',
        targetContactId: contactId,
      });
      return { ok: false, error: errMsg };
    } catch (err: any) {
      const errMsg = err?.message || 'Could not reach the server to deliver your reply.';
      setChats((prev) => ({
        ...prev,
        [contactId]: (prev[contactId] || []).map((m) =>
          m.id === newMsg.id ? { ...m, deliveryFailed: true, deliveryError: errMsg } : m
        ),
      }));
      pushLiveNotification({
        id: `reply_net_${contactId}_${Date.now()}`,
        category: 'chat',
        severity: 'warning',
        title: `Reply Request Failed (${contact.name})`,
        message: errMsg,
        targetTab: 'live_chat',
        targetContactId: contactId,
      });
      return { ok: false, error: errMsg };
    }
  };

  const handleRetryFailedMessage = async (
    contactId: string,
    failedMsg: ChatMessage
  ): Promise<{ ok: boolean; error?: string; warning?: string }> => {
    const contact =
      contactsRef.current.find((c) => c.id === contactId) ||
      contacts.find((c) => c.id === contactId);
    if (!contact) return { ok: false, error: 'Contact not found.' };

    setChats((prev) => ({
      ...prev,
      [contactId]: (prev[contactId] || []).map((m) =>
        m.id === failedMsg.id ? { ...m, deliveryFailed: false, deliveryError: undefined } : m
      ),
    }));

    const sessionId =
      failedMsg.sessionId ||
      contact.initialSessionId ||
      userbotSessions.find((u) => u.healthStatus === 'active')?.id;
    const effectivePlatform = failedMsg.platform || contact.platform || 'telegram';

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authTokenRef.current) headers.Authorization = `Bearer ${authTokenRef.current}`;
      const replyRes = await fetch('/api/inbox/reply', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          contactId,
          clientMessageId: failedMsg.id,
          phoneNumber: contact.phoneNumber,
          telegramUsername: contact.telegramUsername,
          telegramUid: contact.telegramUid,
          initialSessionId: sessionId,
          platform: effectivePlatform,
          platformConnectionId: failedMsg.connectionId || contact.platformConnectionId,
          defaultCountryCode: getSavedDefaultCountryCode() || undefined,
          text:
            failedMsg.text ||
            (failedMsg.attachment ? `[Attachment: ${failedMsg.attachment.name}]` : ''),
          ...(failedMsg.attachment ? { attachment: failedMsg.attachment } : {}),
          ...(botConfig.botToken && !botConfig.botToken.includes('•')
            ? { botToken: botConfig.botToken }
            : {}),
          moderatorId: currentUser.id,
          moderatorName: currentUser.name,
        }),
      });
      const replyData = await replyRes.json().catch(() => null);
      if (replyRes.ok && replyData?.success) {
        const isSimulated = Boolean(replyData?.simulated || replyData?.deliveredLive === false);
        const confirmedConnectionId = replyData?.connectionId || replyData?.sessionId;
        const confirmedConnectionLabel = replyData?.connectionLabel || replyData?.sessionLabel;
        const confirmedMsg: ChatMessage = {
          ...failedMsg,
          ...(replyData?.message || {}),
          id: failedMsg.id,
          status: isSimulated ? ('sent' as const) : ('delivered' as const),
          platform: (replyData?.platform as MessagingPlatform) || effectivePlatform,
          connectionId: confirmedConnectionId || failedMsg.connectionId,
          connectionLabel: confirmedConnectionLabel || failedMsg.connectionLabel,
          sessionId: replyData?.sessionId || confirmedConnectionId || failedMsg.sessionId,
          sessionLabel: replyData?.sessionLabel || confirmedConnectionLabel || failedMsg.sessionLabel,
          attachment: replyData?.message?.attachment || failedMsg.attachment,
          mediaUrl: replyData?.message?.mediaUrl || failedMsg.mediaUrl,
          deliveryFailed: false,
          deliveryError: undefined,
        };
        setChats((prev) => ({
          ...prev,
          [contactId]: (prev[contactId] || []).map((m) => (m.id === failedMsg.id ? confirmedMsg : m)),
        }));
        if (confirmedConnectionId && contact.platformConnectionId !== confirmedConnectionId) {
          handleUpdateContact(contactId, {
            initialSessionId: confirmedConnectionId,
            platformConnectionId: confirmedConnectionId,
            platformConnectionLabel: confirmedConnectionLabel || contact.platformConnectionLabel,
          });
        }
        if (firebaseUidRef.current) {
          void firestoreSync.saveChatMessageToFirestore(firebaseUidRef.current, confirmedMsg, contact);
        }
        return { ok: true, warning: replyData?.warning };
      }
      const errMsg = replyData?.error || 'Retry delivery failed.';
      setChats((prev) => ({
        ...prev,
        [contactId]: (prev[contactId] || []).map((m) =>
          m.id === failedMsg.id ? { ...m, deliveryFailed: true, deliveryError: errMsg } : m
        ),
      }));
      return { ok: false, error: errMsg };
    } catch (err: any) {
      const errMsg = err?.message || 'Network error while retrying.';
      setChats((prev) => ({
        ...prev,
        [contactId]: (prev[contactId] || []).map((m) =>
          m.id === failedMsg.id ? { ...m, deliveryFailed: true, deliveryError: errMsg } : m
        ),
      }));
      return { ok: false, error: errMsg };
    }
  };

  const lastLiveSyncAtRef = useRef<number>(0);
  const handleSyncLiveMessages = useCallback(
    async (silent = false): Promise<{
      ok: boolean;
      syncedCount?: number;
      errors?: string[];
      notices?: string[];
      error?: string;
    }> => {
      const token = authTokenRef.current;
      const role = currentUserRef.current?.role;
      if (!token) return { ok: false, error: 'Authentication required.' };
      lastLiveSyncAtRef.current = Date.now();
      try {
        if (role) {
          const syncRes = await fetch('/api/inbox/sync-live', {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
          });
          const syncData = await syncRes.json().catch(() => null);
          await fetchSharedCrmState(token, role, false);
          if (!syncRes.ok || !syncData?.success) {
            return { ok: false, error: syncData?.error || 'Live inbox sync failed.' };
          }
          if (!silent && Number(syncData.syncedCount || 0) > 0) {
            pushLiveNotification({
              id: `live_sync_${Date.now()}`,
              category: 'chat',
              severity: 'success',
              title: 'Live Messages Synced',
              message: `Fetched ${syncData.syncedCount} new message(s) across connected accounts.`,
              targetTab: 'live_chat',
            });
          }
          return {
            ok: true,
            syncedCount: Number(syncData.syncedCount || 0),
            errors: Array.isArray(syncData.errors) ? syncData.errors : undefined,
            notices: Array.isArray(syncData.notices) ? syncData.notices : undefined,
          };
        }
        await fetchSharedCrmState(token, role, false);
        return { ok: true, syncedCount: 0 };
      } catch (err: any) {
        return { ok: false, error: err?.message || 'Could not reach live sync endpoint.' };
      }
    },
    []
  );

  const autoSyncInFlightRef = useRef(false);
  const handleUpdateAutoChatSync = useCallback((updates: Partial<AutoChatSyncPreferences>) => {
    const next = saveAutoChatSyncPreferences(updates);
    setAutoChatSync(next);
  }, []);

  useEffect(() => {
    if (!isLoggedIn || !authToken || activeTab !== 'live_chat') return;
    if (Date.now() - lastLiveSyncAtRef.current >= 25000) {
      void handleSyncLiveMessages(true).then(() => {
        const next = saveAutoChatSyncPreferences({ lastSyncedAt: new Date().toISOString() });
        setAutoChatSync(next);
      });
    }
    if (!autoChatSync.enabled) return;
    const ms = Math.max(15, autoChatSync.intervalSeconds || 30) * 1000;
    const timer = window.setInterval(() => {
      if (autoSyncInFlightRef.current) return;
      autoSyncInFlightRef.current = true;
      void handleSyncLiveMessages(true)
        .then(() => {
          const next = saveAutoChatSyncPreferences({ lastSyncedAt: new Date().toISOString() });
          setAutoChatSync(next);
        })
        .finally(() => {
          autoSyncInFlightRef.current = false;
        });
    }, ms);
    return () => window.clearInterval(timer);
  }, [isLoggedIn, authToken, activeTab, autoChatSync.enabled, autoChatSync.intervalSeconds, handleSyncLiveMessages]);

  const handleUpdateMessageStatus = (
    contactId: string,
    messageId: string,
    status: ChatMessage['status']
  ) => {
    setChats((prev) => ({
      ...prev,
      [contactId]: (prev[contactId] || []).map((m) => (m.id === messageId ? { ...m, status } : m)),
    }));
  };

  const handleMarkThreadRead = (contactId: string) => {
    setChats((prev) => ({
      ...prev,
      [contactId]: (prev[contactId] || []).map((m) =>
        m.sender === 'agent' && m.status !== 'read' ? { ...m, status: 'read' as const } : m
      ),
    }));
  };

  const handleMarkIncomingRead = (contactId: string) => {
    setChats((prev) => {
      const list = prev[contactId] || [];
      if (!list.some((m) => m.sender === 'contact' && m.status !== 'read')) return prev;
      return {
        ...prev,
        [contactId]: list.map((m) =>
          m.sender === 'contact' && m.status !== 'read' ? { ...m, status: 'read' as const } : m
        ),
      };
    });
    if (authTokenRef.current) {
      void fetch(`/api/crm/chats/${encodeURIComponent(contactId)}/read`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${authTokenRef.current}` },
      }).catch(() => {});
    }
  };

  const handleMarkIncomingUnread = (contactId: string) => {
    setChats((prev) => {
      const list = prev[contactId] || [];
      const lastContactIdx = [...list].reverse().findIndex((m) => m.sender === 'contact');
      if (lastContactIdx === -1) return prev;
      const targetIdx = list.length - 1 - lastContactIdx;
      return {
        ...prev,
        [contactId]: list.map((m, idx) =>
          idx === targetIdx ? { ...m, status: 'delivered' as const } : m
        ),
      };
    });
  };

  const handleToggleArchiveThread = (contactId: string, archive: boolean) => {
    setContacts((prev) =>
      prev.map((c) =>
        c.id === contactId
          ? {
              ...c,
              isArchived: archive,
              archivedAt: archive ? new Date().toISOString() : undefined,
            }
          : c
      )
    );
    storageService.logAction(
      archive ? 'CHAT_THREAD_ARCHIVED' : 'CHAT_THREAD_UNARCHIVED',
      'Shared Inbox',
      `${archive ? 'Archived' : 'Restored'} conversation for contact ${contactId}`,
      currentUser
    );
    setAuditLogs(storageService.getAuditLogs());
  };

  const handleArchiveInactiveThreads = (contactIds: string[]) => {
    if (contactIds.length === 0) return;
    const idSet = new Set(contactIds);
    const now = new Date().toISOString();
    setContacts((prev) =>
      prev.map((c) => (idSet.has(c.id) ? { ...c, isArchived: true, archivedAt: now } : c))
    );
    storageService.logAction(
      'INACTIVE_CHATS_ARCHIVED',
      'Shared Inbox',
      `Archived ${contactIds.length} inactive chat thread(s).`,
      currentUser
    );
    setAuditLogs(storageService.getAuditLogs());
  };

  const handleReactMessage = (contactId: string, messageId: string, emoji: string) => {
    setChats((prev) => {
      const list = prev[contactId] || [];
      return {
        ...prev,
        [contactId]: list.map((m) => {
          if (m.id !== messageId) return m;
          const nextReactions = { ...(m.reactions || {}) };
          if (nextReactions[emoji]) {
            delete nextReactions[emoji];
          } else {
            nextReactions[emoji] = 1;
          }
          return { ...m, reactions: nextReactions };
        }),
      };
    });
  };

  const handleTogglePinMessage = (contactId: string, messageId: string) => {
    setChats((prev) => {
      const list = prev[contactId] || [];
      return {
        ...prev,
        [contactId]: list.map((m) =>
          m.id === messageId ? { ...m, isPinned: !m.isPinned } : { ...m, isPinned: false }
        ),
      };
    });
  };

  const handleSimulateInboundMessage = (contactId: string, incomingText: string) => {
    const contact = contacts.find((c) => c.id === contactId);
    const isThreadOpen = activeTabRef.current === 'live_chat' && selectedChatContactIdRef.current === contactId;
    const newMsg: ChatMessage = {
      id: `m_in_${Date.now()}`,
      contactId,
      sender: 'contact',
      senderName: contact ? contact.name : 'Customer',
      text: incomingText,
      timestamp: new Date().toTimeString().slice(0, 8),
      status: isThreadOpen ? 'read' : 'delivered',
      platform: contact?.platform,
      connectionId: contact?.platformConnectionId,
      connectionLabel: contact?.platformConnectionLabel,
    };

    const lower = incomingText.trim().toLowerCase();
    const isOptOutKeyword = ['stop', 'unsubscribe', '/unsubscribe'].some((kw) => lower.includes(kw));
    const matchedRule = autoResponses.find((r) => {
      if (!r.isActive) return false;
      const kw = r.triggerKeyword.toLowerCase();
      if (r.matchType === 'exact') return lower === kw;
      if (r.matchType === 'starts_with') return lower.startsWith(kw);
      return lower.includes(kw);
    });

    setChats((prev) => {
      const updated = [
        ...(prev[contactId] || []).map((m) =>
          m.sender === 'agent' && m.status !== 'read' ? { ...m, status: 'read' as const } : m
        ),
        newMsg,
      ];
      if (isOptOutKeyword || matchedRule?.action === 'opt_out') {
        const confirmReply: ChatMessage = {
          id: `m_bot_${Date.now() + 5}`,
          contactId,
          sender: 'bot',
          senderName: 'TelePulse Compliance Bot',
          text: 'You have been unsubscribed (Opt-Out). You will receive no further messages.',
          timestamp: new Date().toTimeString().slice(0, 8),
          status: 'read',
        };
        return { ...prev, [contactId]: [...updated, confirmReply] };
      }
      if (matchedRule) {
        const botReply: ChatMessage = {
          id: `m_bot_${Date.now() + 10}`,
          contactId,
          sender: 'bot',
          senderName: 'TelePulse Auto-Responder',
          text: matchedRule.replyText,
          timestamp: new Date().toTimeString().slice(0, 8),
          status: 'read',
        };
        return { ...prev, [contactId]: [...updated, botReply] };
      }
      return { ...prev, [contactId]: updated };
    });

    if (contact && contact.channelStatus !== 'active') {
      handleUpdateContact(contactId, { channelStatus: 'active' });
    }

    if (authTokenRef.current) {
      void fetch('/api/omnichannel/inbound', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authTokenRef.current}`,
        },
        body: JSON.stringify({
          contactId,
          platform: contact?.platform || 'telegram',
          senderName: contact?.name,
          senderPhone: contact?.phoneNumber,
          senderUsername: contact?.telegramUsername,
          text: incomingText,
          connectionId: contact?.platformConnectionId,
          connectionLabel: contact?.platformConnectionLabel,
        }),
      }).catch(() => {});
    }

    if (isOptOutKeyword || matchedRule?.action === 'opt_out') {
      handleUpdateContact(contactId, {
        optInStatus: 'opted_out',
        optOutTimestamp: new Date().toISOString(),
        optOutReason: `Customer replied "${incomingText}"`,
      });
      storageService.logAction('LEAD_OPTED_OUT', 'Compliance Guard', `${contact?.phoneNumber} opted out via STOP.`, currentUser);
      setAuditLogs(storageService.getAuditLogs());
    } else if (
      contact &&
      !contact.assignedModeratorId &&
      moderatorRouting.enabled &&
      moderatorRouting.autoRouteInboundMessages &&
      moderatorRouting.mode !== 'manual'
    ) {
      const picked = pickNextModeratorId(moderatorRouting, allUsers);
      if (picked.moderatorId) {
        handleUpdateContact(contactId, { assignedModeratorId: picked.moderatorId });
        if (picked.nextIndex !== moderatorRouting.lastRoundRobinIndex) {
          setModeratorRouting((prev) => ({ ...prev, lastRoundRobinIndex: picked.nextIndex }));
        }
      }
    }
  };

  const handleAssignModerator = (contactId: string, moderatorId: string) => {
    if (!canAssignContacts) return;
    handleUpdateContact(contactId, { assignedModeratorId: moderatorId || undefined, isArchived: false });
    const mod = allUsers.find((u) => u.id === moderatorId);
    if (authTokenRef.current) {
      void fetch('/api/crm/contacts/assign', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authTokenRef.current}`,
        },
        body: JSON.stringify({ scope: 'single', contactId, targetUserId: moderatorId || '' }),
      }).catch(() => {});
    }
    storageService.logAction(
      'INBOX_MODERATOR_ASSIGNED',
      'Shared Inbox',
      `Assigned contact ${contactId} to ${mod ? `${mod.name} (${mod.role})` : 'Unassigned'}`,
      currentUser
    );
    setAuditLogs(storageService.getAuditLogs());
  };

  const handleUpdateModeratorRouting = (updates: Partial<ModeratorRoutingConfig>) => {
    if (!canAssignContacts) return;
    setModeratorRouting((prev) => {
      const next = { ...prev, ...updates };
      storageService.setModeratorRouting(next);
      if (authTokenRef.current) {
        void fetch('/api/crm/routing', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authTokenRef.current}`,
          },
          body: JSON.stringify({ moderatorRouting: next }),
        }).catch(() => {});
      }
      if (firebaseUidRef.current) {
        void firestoreSync.saveWorkspaceSettingToFirestore(firebaseUidRef.current, 'moderatorRouting', next);
      }
      return next;
    });
    storageService.logAction(
      'MODERATOR_ROUTING_UPDATED',
      'Moderator Routing',
      `Updated routing configuration (${JSON.stringify(updates)})`,
      currentUser
    );
    setAuditLogs(storageService.getAuditLogs());
  };

  const handleRouteContactsToModerator = (moderatorId: string, scope: 'all' | 'unassigned' | string[]) => {
    if (!canAssignContacts || !moderatorId) return 0;
    const mod = allUsers.find((u) => u.id === moderatorId);
    let routedCount = 0;

    const nextContacts = contactsRef.current.map((c) => {
      const matches =
        scope === 'all'
          ? true
          : scope === 'unassigned'
          ? !c.assignedModeratorId
          : scope.includes(c.id);
      if (!matches) return c;
      routedCount += 1;
      return { ...c, assignedModeratorId: moderatorId, isArchived: false };
    });

    setContacts(nextContacts);
    if (firebaseUidRef.current) {
      const uid = firebaseUidRef.current;
      for (const c of nextContacts.slice(0, 100)) {
        if (c.assignedModeratorId === moderatorId) {
          void firestoreSync.saveContactToFirestore(uid, c);
        }
      }
    }
    if (authTokenRef.current) {
      void fetch('/api/crm/contacts/assign', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authTokenRef.current}`,
        },
        body: JSON.stringify({
          scope: Array.isArray(scope) ? 'selected' : scope,
          contactIds: Array.isArray(scope) ? scope : undefined,
          targetUserId: moderatorId,
        }),
      }).catch(() => {});
    }

    storageService.logAction(
      'BULK_MODERATOR_ROUTING',
      'Contact Assignment',
      `Assigned ${scope === 'all' ? 'all' : scope === 'unassigned' ? 'unassigned' : scope.length} contact(s) to ${mod ? `${mod.name} (${mod.role})` : moderatorId}`,
      currentUser
    );
    setAuditLogs(storageService.getAuditLogs());
    return routedCount;
  };

  const handleDistributeContactsRoundRobin = (
    scope: 'all' | 'unassigned',
    targetRoles?: UserRole[]
  ) => {
    if (!canAssignContacts) return 0;
    const activeRoles: UserRole[] =
      targetRoles && targetRoles.length > 0
        ? targetRoles
        : ['member', 'moderator', 'editor', 'admin'];
    const pool = allUsers.filter((u) => u.status !== 'suspended' && activeRoles.includes(u.role));
    if (pool.length === 0) return 0;

    let rrIdx = moderatorRouting.lastRoundRobinIndex;
    let distributed = 0;

    const nextContacts = contactsRef.current.map((c) => {
      const matches = scope === 'all' ? true : !c.assignedModeratorId;
      if (!matches) return c;
      const assignee = pool[rrIdx % pool.length];
      rrIdx += 1;
      distributed += 1;
      return { ...c, assignedModeratorId: assignee.id, isArchived: false };
    });

    setContacts(nextContacts);
    setModeratorRouting((prev) => ({
      ...prev,
      lastRoundRobinIndex: rrIdx,
      targetRoles: activeRoles,
    }));

    if (firebaseUidRef.current) {
      const uid = firebaseUidRef.current;
      for (const c of nextContacts.slice(0, 100)) {
        void firestoreSync.saveContactToFirestore(uid, c);
      }
    }
    if (authTokenRef.current) {
      void fetch('/api/crm/contacts/assign', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authTokenRef.current}`,
        },
        body: JSON.stringify({
          scope: 'distribute',
          onlyUnassigned: scope === 'unassigned',
          targetRoles: activeRoles,
        }),
      }).catch(() => {});
    }

    storageService.logAction(
      'ROUND_ROBIN_ROLE_DISTRIBUTION',
      'Contact Assignment',
      `Distributed ${scope} contacts evenly across ${pool.length} user(s) in roles: ${activeRoles.join(', ')}`,
      currentUser
    );
    setAuditLogs(storageService.getAuditLogs());
    return distributed;
  };

  // Auto-response / Google Sync / Webhooks / Cloud Files / WP handlers
  const handleAddAutoRule = (rule: Omit<AutoResponseRule, 'id'>) => {
    const newRule: AutoResponseRule = { ...rule, id: `rule_${Date.now()}` };
    setAutoResponses((prev) => [...prev, newRule]);
    if (firebaseUidRef.current) {
      void firestoreSync.saveAutoResponseToFirestore(firebaseUidRef.current, newRule);
    }
  };
  const handleToggleAutoRule = (id: string) => {
    let nextRule: AutoResponseRule | undefined;
    setAutoResponses((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        nextRule = { ...r, isActive: !r.isActive };
        return nextRule;
      })
    );
    if (firebaseUidRef.current && nextRule) {
      void firestoreSync.saveAutoResponseToFirestore(firebaseUidRef.current, nextRule);
    }
  };
  const handleDeleteAutoRule = (id: string) => {
    setAutoResponses((prev) => prev.filter((r) => r.id !== id));
    if (firebaseUidRef.current) {
      void firestoreSync.deleteAutoResponseFromFirestore(firebaseUidRef.current, id);
    }
  };

  const handleTriggerGoogleSync = () => {
    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const nextSync = { ...googleSync, lastSyncedAt: now, syncedContactsCount: contacts.length };
    setGoogleSync(nextSync);
    setContacts((prev) => prev.map((c) => ({ ...c, googleContactSynced: true })));
    if (firebaseUidRef.current) {
      void firestoreSync.saveWorkspaceSettingToFirestore(firebaseUidRef.current, 'googleSync', nextSync);
    }
  };

  const handleDispatchTestWebhook = async (webhookId: string, eventName: string, payload: any): Promise<WebhookLog> => {
    const hook = webhooks.find((w) => w.id === webhookId);
    let responseStatus = 400;
    let responseBody = 'No webhook endpoint selected.';
    let executionTimeMs = 0;

    if (hook?.endpointUrl) {
      try {
        const res = await fetch('/api/webhooks/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            endpointUrl: hook.endpointUrl,
            secretToken: hook.secretToken,
            eventName,
            payload,
          }),
        });
        const data = await res.json().catch(() => ({}));
        responseStatus = Number(data?.status) || res.status || 200;
        responseBody = typeof data?.body === 'string' ? data.body : JSON.stringify(data);
        executionTimeMs = Number(data?.executionTimeMs) || 25;
      } catch (err: any) {
        responseStatus = 502;
        responseBody = err?.message || 'Webhook dispatch failed';
      }
    }

    const newLog: WebhookLog = {
      id: `log_${Date.now()}`,
      webhookId,
      event: eventName,
      payload: JSON.stringify(payload, null, 2),
      responseStatus,
      responseBody,
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19),
      executionTimeMs,
    };
    setWebhookLogs((prev) => [newLog, ...prev].slice(0, 100));
    let updatedHook: WebhookEndpoint | undefined;
    setWebhooks((prev) =>
      prev.map((w) => {
        if (w.id !== webhookId) return w;
        const nextTotal = w.totalCalls + 1;
        const ok = responseStatus >= 200 && responseStatus < 300;
        const nextRate = Math.round(((w.successRate * w.totalCalls + (ok ? 100 : 0)) / nextTotal) * 10) / 10;
        updatedHook = { ...w, totalCalls: nextTotal, successRate: nextRate };
        return updatedHook;
      })
    );
    if (firebaseUidRef.current) {
      void firestoreSync.saveWebhookLogToFirestore(firebaseUidRef.current, newLog);
      if (updatedHook) {
        void firestoreSync.saveWebhookToFirestore(firebaseUidRef.current, updatedHook);
      }
    }
    return newLog;
  };

  const handleCreateWebhook = (hook: any) => {
    const newHook: WebhookEndpoint = { ...hook, id: `wh_${Date.now()}`, totalCalls: 0, successRate: 100 };
    setWebhooks((prev) => [...prev, newHook]);
    if (firebaseUidRef.current) {
      void firestoreSync.saveWebhookToFirestore(firebaseUidRef.current, newHook);
    }
  };
  const handleDeleteWebhook = (id: string) => {
    setWebhooks((prev) => prev.filter((w) => w.id !== id));
    if (firebaseUidRef.current) {
      void firestoreSync.deleteWebhookFromFirestore(firebaseUidRef.current, id);
    }
  };

  const handleUploadFile = (fileData: any) => {
    const newFile: CloudFile = { ...fileData, id: `f_${Date.now()}`, uploadedAt: new Date().toISOString().slice(0, 10) };
    setCloudFiles((prev) => [newFile, ...prev]);
    if (firebaseUidRef.current) {
      void firestoreSync.saveCloudFileToFirestore(firebaseUidRef.current, newFile);
    }
  };
  const handleDeleteFile = (id: string) => {
    setCloudFiles((prev) => prev.filter((f) => f.id !== id));
    if (firebaseUidRef.current) {
      void firestoreSync.deleteCloudFileFromFirestore(firebaseUidRef.current, id);
    }
  };

  const handleTestWordPress = async (override?: {
    siteUrl: string;
    consumerKey: string;
    consumerSecret: string;
  }): Promise<{ ok: boolean; error?: string }> => {
    const cleanUrl = (override?.siteUrl ?? wpConfig.siteUrl ?? '').trim();
    const cleanKey = (override?.consumerKey ?? wpConfig.consumerKey ?? '').trim();
    const cleanSecret = (override?.consumerSecret ?? wpConfig.consumerSecret ?? '').trim();
    if (!/^https?:\/\/[^/]+/i.test(cleanUrl) || !cleanKey || !cleanSecret) {
      setWpConfig((prev) => ({ ...prev, connected: false }));
      return {
        ok: false,
        error: 'Enter a valid HTTP/HTTPS WordPress Site URL, Consumer Key, and Consumer Secret.',
      };
    }
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authTokenRef.current) headers.Authorization = `Bearer ${authTokenRef.current}`;
      const res = await fetch('/api/wordpress/test', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          siteUrl: cleanUrl,
          consumerKey: cleanKey,
          consumerSecret: cleanSecret,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setWpConfig((prev) => ({ ...prev, connected: false }));
        return {
          ok: false,
          error: data?.error || `WordPress connection test failed (HTTP ${res.status}).`,
        };
      }
      setWpConfig((prev) => ({
        ...prev,
        siteUrl: cleanUrl,
        consumerKey: cleanKey,
        consumerSecret: cleanSecret,
        connected: true,
        lastSyncTimestamp: new Date().toISOString(),
      }));
      return { ok: true };
    } catch (err: any) {
      setWpConfig((prev) => ({ ...prev, connected: false }));
      return { ok: false, error: err?.message || 'Network error testing WordPress endpoint.' };
    }
  };

  const handleSendTestNotification = () => {
    storageService.logAction('TELEGRAM_ADMIN_ALERT', 'Telegram Bot API', `Test alert sent to ${botConfig.adminChatId}`, currentUser);
    setAuditLogs(storageService.getAuditLogs());
  };

  const canAccessTab = (tab: TabId): boolean => canAccessWorkspaceTab(currentUser, tab);

  const handleAddTargetsToTelethon = useCallback(
    (incoming: TelethonQueuedTarget[]) => {
      if (!Array.isArray(incoming) || incoming.length === 0) return;
      setTelethonTargets((prev) => {
        const merged = [...prev];
        const existingKeys = new Set(
          merged.map((t) =>
            `${(t.phone || '').replace(/\s+/g, '')}|${(t.username || '').replace(/^@/, '').toLowerCase()}|${t.userId || ''}`
          )
        );
        for (const item of incoming) {
          const cleanPhone = (item.phone || '').replace(/\s+/g, '');
          const cleanUsername = (item.username || '').replace(/^@/, '').toLowerCase();
          const key = `${cleanPhone}|${cleanUsername}|${item.userId || ''}`;
          if (!cleanPhone && !cleanUsername && !item.userId) continue;
          const idxByPhone = cleanPhone
            ? merged.findIndex((m) => (m.phone || '').replace(/\s+/g, '') === cleanPhone)
            : -1;
          if (idxByPhone >= 0) {
            merged[idxByPhone] = {
              ...merged[idxByPhone],
              username: item.username || merged[idxByPhone].username,
              userId: item.userId || merged[idxByPhone].userId,
              firstName:
                merged[idxByPhone].firstName && merged[idxByPhone].firstName !== 'there'
                  ? merged[idxByPhone].firstName
                  : item.firstName,
            };
          } else if (!existingKeys.has(key)) {
            existingKeys.add(key);
            merged.push({
              ...item,
              phone: cleanPhone || (cleanUsername ? `@${cleanUsername}` : String(item.userId || '')),
              username: cleanUsername || undefined,
            });
          }
        }
        return merged;
      });
      if (canUseIntegrationPlatform(currentUser, 'telegram')) {
        setIntegrationsRouting({
          platform: 'telegram',
          telegramSubTab: 'telegram_settings',
          nonce: Date.now(),
        });
        setActiveTab('integrations');
      }
    },
    [currentUser]
  );

  const effectiveTab: TabId = canAccessTab(activeTab)
    ? activeTab
    : (getDefaultTabForRole(currentUser) as TabId);

  const effectiveTabRef = useRef<TabId>(effectiveTab);
  effectiveTabRef.current = effectiveTab;
  const prevEffectiveTabRef = useRef<TabId>(effectiveTab);
  const [headerAutoHidden, setHeaderAutoHidden] = useState<boolean>(
    () => effectiveTab !== 'dashboard'
  );

  // Keep Header visible on Dashboard; open without header on other tabs and slowly hide when leaving Dashboard
  useEffect(() => {
    if (effectiveTab === 'dashboard') {
      setHeaderAutoHidden(false);
      prevEffectiveTabRef.current = effectiveTab;
      return;
    }
    const wasDashboard = prevEffectiveTabRef.current === 'dashboard';
    prevEffectiveTabRef.current = effectiveTab;
    if (wasDashboard) {
      const hideTimer = window.setTimeout(() => setHeaderAutoHidden(true), 120);
      return () => window.clearTimeout(hideTimer);
    }
    setHeaderAutoHidden(true);
  }, [effectiveTab]);

  // On non-dashboard pages: reappear after 30s idle, then smoothly hide again on any click
  useEffect(() => {
    if (viewMode !== 'portal' || effectiveTab === 'dashboard') return;

    const IDLE_REAPPEAR_MS = 30_000;
    let idleTimer: number | undefined;

    if (headerAutoHidden) {
      const scheduleReappear = () => {
        if (idleTimer !== undefined) window.clearTimeout(idleTimer);
        idleTimer = window.setTimeout(() => {
          if (effectiveTabRef.current !== 'dashboard') {
            setHeaderAutoHidden(false);
          }
        }, IDLE_REAPPEAR_MS);
      };

      scheduleReappear();
      let lastActivityTs = Date.now();
      const onActivity = () => {
        const now = Date.now();
        if (now - lastActivityTs < 1000) return;
        lastActivityTs = now;
        scheduleReappear();
      };
      const activityEvents: (keyof WindowEventMap)[] = [
        'pointerdown',
        'keydown',
        'mousemove',
        'wheel',
        'touchstart',
        'scroll',
      ];
      activityEvents.forEach((evt) =>
        window.addEventListener(evt, onActivity, { passive: true, capture: true })
      );
      return () => {
        if (idleTimer !== undefined) window.clearTimeout(idleTimer);
        activityEvents.forEach((evt) =>
          window.removeEventListener(evt, onActivity, { capture: true })
        );
      };
    }

    const onAnyClick = () => {
      window.setTimeout(() => {
        if (effectiveTabRef.current !== 'dashboard') {
          setHeaderAutoHidden(true);
        }
      }, 0);
    };
    window.addEventListener('click', onAnyClick, false);
    return () => {
      if (idleTimer !== undefined) window.clearTimeout(idleTimer);
      window.removeEventListener('click', onAnyClick, false);
    };
  }, [viewMode, effectiveTab, headerAutoHidden]);

  const applyModuleRoutePath = useCallback(
    (routePath: string) => {
      const parsed = parseUrlToState(routePath);
      if (parsed.viewMode) setViewMode(parsed.viewMode);
      if (parsed.activeTab && canAccessTab(parsed.activeTab)) {
        setActiveTab(parsed.activeTab);
      }
      if (parsed.chatContactId) {
        setSelectedChatContactId(parsed.chatContactId);
      }
      if (parsed.integrations) {
        setIntegrationsRouting(parsed.integrations);
        setLiveIntegrationsRoute(parsed.integrations);
      }
    },
    [currentUser]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      setIsAdminLoginRoute(isAdminLoginPath(window.location.pathname));
      suppressNextPushRef.current = true;
      const parsed = parseUrlToState(window.location.pathname);
      if (parsed.viewMode) setViewMode(parsed.viewMode);
      if (parsed.activeTab && canAccessTab(parsed.activeTab)) {
        setActiveTab(parsed.activeTab);
      }
      if (parsed.chatContactId) {
        setSelectedChatContactId(parsed.chatContactId);
      }
      if (parsed.integrations) {
        setIntegrationsRouting(parsed.integrations);
        setLiveIntegrationsRoute(parsed.integrations);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [currentUser]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!isLoggedIn && viewMode !== 'website') {
      const targetAuthPath = isAdminLoginRoute ? '/admin' : '/';
      if (window.location.pathname !== targetAuthPath) {
        window.history.replaceState(null, '', targetAuthPath);
      }
      return;
    }
    const nextPath = buildPathFromState({
      viewMode,
      activeTab: effectiveTab,
      selectedChatContactId,
      integrationsRoute: liveIntegrationsRoute,
    });
    if (suppressNextPushRef.current) {
      suppressNextPushRef.current = false;
      if (window.location.pathname !== nextPath) {
        window.history.replaceState(null, '', nextPath);
      }
      return;
    }
    if (window.location.pathname !== nextPath) {
      window.history.pushState(null, '', nextPath);
    }
  }, [isLoggedIn, isAdminLoginRoute, viewMode, effectiveTab, selectedChatContactId, liveIntegrationsRoute]);

  const allNotifications = useMemo<AppNotification[]>(() => {
    const role = currentUser.role;
    const list: AppNotification[] = [];

    // 1. Live push notifications filtered by RBAC permissions
    for (const ln of liveNotifications) {
      if (!ln.targetTab || canAccessTab(ln.targetTab)) {
        list.push(ln);
      }
    }

    // 2. Pending Signup Approvals (Super Admin & Admin ONLY)
    if (canManageTeam(currentUser)) {
      for (const reqItem of signupRequests) {
        if (reqItem.status === 'pending') {
          list.push({
            id: `approval_${reqItem.id}`,
            category: 'approval',
            severity: 'warning',
            title: `Pending Signup Approval: ${reqItem.name}`,
            message: `@${reqItem.username} (${reqItem.email}) requested ${reqItem.requestedRole} role access.`,
            timestamp: reqItem.createdAt,
            targetTab: 'team_rbac',
          });
        }
      }
    }

    // 3. Unread Customer Messages (All 5 Live Chat roles, respecting server-scoped contacts)
    if (canAccessTab('live_chat')) {
      for (const c of contacts) {
        if (c.isArchived) continue;
        const thread = chats[c.id];
        if (!thread || thread.length === 0) continue;
        let unreadCount = 0;
        let latest: ChatMessage | null = null;
        for (let i = 0; i < thread.length; i++) {
          const m = thread[i];
          if (m.sender === 'contact' && m.status !== 'read') {
            unreadCount += 1;
            latest = m;
          }
        }
        if (unreadCount > 0 && latest) {
          list.push({
            id: `chat_unread_${c.id}_${latest.id}`,
            category: 'chat',
            severity: 'info',
            title: `${unreadCount} Unread Message${unreadCount > 1 ? 's' : ''} · ${c.name}`,
            message: latest.text,
            timestamp: latest.timestamp,
            targetTab: 'live_chat',
            targetContactId: c.id,
          });
        }
      }
    }

    // 4. Campaign Alerts & Failover Backups (Admin & Editor)
    if (canAccessTab('campaigns')) {
      for (const camp of campaigns) {
        if (camp.status === 'paused' || camp.status === 'failed') {
          list.push({
            id: `camp_alert_${camp.id}_${camp.status}`,
            category: 'campaign',
            severity: camp.status === 'failed' ? 'critical' : 'warning',
            title: `Campaign ${camp.status === 'failed' ? 'Failed' : 'Paused'}: ${camp.name}`,
            message: camp.pausedReason || 'Broadcast requires review before resuming.',
            timestamp: camp.createdAt,
            targetTab: 'campaigns',
          });
        }
      }
      for (const bkp of campaignBackups) {
        if (!bkp.restoredAt) {
          list.push({
            id: `bkp_ready_${bkp.id}`,
            category: 'campaign',
            severity: 'warning',
            title: `Failover Backup Snapshot: ${bkp.campaignName}`,
            message: `${bkp.pendingCount} pending recipients backed up from ${bkp.triggeredBySessionLabel}.`,
            timestamp: bkp.createdAt,
            targetTab: 'campaigns',
          });
        }
      }
    }

    // 5. Userbot Session Health Alerts (Admin & Editor)
    if (canAccessTab('campaigns')) {
      for (const sess of userbotSessions) {
        if (sess.healthStatus !== 'active') {
          list.push({
            id: `sess_health_${sess.id}_${sess.healthStatus}`,
            category: 'session',
            severity:
              sess.healthStatus === 'flagged_spambot' || sess.healthStatus === 'user_deactivated'
                ? 'critical'
                : 'warning',
            title: `Session ${sess.healthStatus.replace(/_/g, ' ')}: ${sess.label}`,
            message: sess.spambotMessage || `${sess.phone} requires attention.`,
            timestamp: sess.lastSpambotCheckAt || sess.createdAt,
            targetTab: 'integrations',
          });
        }
      }

      // Failed Webhook Deliveries
      for (const log of webhookLogs.slice(0, 10)) {
        if (log.responseStatus >= 400 || log.responseStatus === 0) {
          list.push({
            id: `wh_fail_${log.id}`,
            category: 'webhook',
            severity: 'warning',
            title: `Webhook Error (${log.responseStatus || 'Network'}) · ${log.event}`,
            message: log.responseBody.slice(0, 140),
            timestamp: log.timestamp,
            targetTab: 'audit_logs',
          });
        }
      }
    }

    // 6. Opt-Out Compliance Events (Admin & Editor)
    if (canAccessTab('contacts')) {
      const optedOutContacts = contacts.filter((c) => c.optInStatus === 'opted_out').slice(0, 6);
      for (const c of optedOutContacts) {
        list.push({
          id: `optout_${c.id}`,
          category: 'compliance',
          severity: 'info',
          title: `Opt-Out Suppressed: ${c.name}`,
          message: c.optOutReason || `${c.phoneNumber} opted out of bulk outreach.`,
          timestamp: c.optOutTimestamp || c.optInDate,
          targetTab: 'contacts',
        });
      }
    }

    // 7. Recent Security & System Audit Events (Admin & Editor)
    if (canAccessTab('audit_logs')) {
      for (const log of auditLogs.slice(0, 6)) {
        list.push({
          id: `audit_${log.id}`,
          category: 'system',
          severity: 'info',
          title: log.action.replace(/_/g, ' '),
          message: `${log.userName}: ${log.details}`,
          timestamp: log.timestamp,
          targetTab: 'audit_logs',
        });
      }
    }

    const deduped = new Map<string, AppNotification>();
    for (const item of list) {
      if (!deduped.has(item.id)) deduped.set(item.id, item);
    }
    return Array.from(deduped.values()).sort((a, b) => {
      const ta = Date.parse(a.timestamp) || 0;
      const tb = Date.parse(b.timestamp) || 0;
      return tb - ta;
    });
  }, [
    currentUser.id,
    currentUser.role,
    liveNotifications,
    signupRequests,
    contacts,
    chats,
    campaigns,
    campaignBackups,
    userbotSessions,
    webhookLogs,
    auditLogs,
  ]);

  if (!isLoggedIn || !authenticatedUser) {
    if (sessionChecking) {
      return (
        <div className="min-h-screen bg-neutral-950 text-neutral-200 flex items-center justify-center">
          <div className="flex flex-col items-center gap-3">
            <div className="w-9 h-9 rounded-full border-2 border-sky-500 border-t-transparent animate-spin" />
            <span className="text-xs text-neutral-400">Restoring your Telepluse CRM session...</span>
          </div>
        </div>
      );
    }
    return (
      <LoginView
        isAdminRoute={isAdminLoginRoute}
        onNavigateLoginRoute={(adminRoute) => {
          setIsAdminLoginRoute(adminRoute);
          if (typeof window !== 'undefined') {
            window.history.pushState(null, '', adminRoute ? '/admin' : '/');
          }
        }}
        onCredentialLogin={handleCredentialLogin}
        onAdminBackendLogin={handleAdminBackendLogin}
        onGoogleAdminSignIn={handleGoogleSignIn}
        onOneClickPlatformLogin={handleOneClickPlatformLogin}
        onSignupRequest={handleSignupRequest}
        onBootstrapAdmin={handleBootstrapAdmin}
        onAdminResetCheckEmail={handleAdminResetCheckEmail}
        onAdminResetVerifyGoogle={handleAdminResetVerifyGoogle}
        onAdminResetRequestCode={handleAdminResetRequestCode}
        onAdminResetVerifyCode={handleAdminResetVerifyCode}
        onAdminResetConfirm={handleAdminResetConfirm}
        onCompletePasswordResetSession={handleCompletePasswordResetSession}
        publicAuthConfig={publicAuthConfig}
        adminPasswordConfigured={adminPasswordConfigured}
        firebaseAuthLoading={firebaseAuthLoading}
        firebaseAuthError={firebaseAuthError}
        lang={lang}
        onLanguageChange={handleLanguageChange}
        siteLang={siteLang}
        onSiteLanguageChange={handleSiteLanguageChange}
        isTranslatingSite={isTranslatingSite}
      />
    );
  }

  const handleToggleDesktopAlerts = async () => {
    if (notifDesktopEnabled) {
      setNotifDesktopEnabled(false);
      try {
        localStorage.setItem('telepulse_notif_desktop', 'false');
      } catch {}
      return;
    }
    if (typeof Notification === 'undefined') return;
    try {
      const perm =
        Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      const allowed = perm === 'granted';
      setNotifDesktopEnabled(allowed);
      localStorage.setItem('telepulse_notif_desktop', String(allowed));
    } catch {}
  };

  const handleToggleSoundAlerts = () => {
    setNotifSoundEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('telepulse_notif_sound', String(next));
      } catch {}
      return next;
    });
  };

  const handleSelectNotification = (notif: AppNotification) => {
    setViewMode('portal');
    if (notif.targetContactId) {
      setSelectedChatContactId(notif.targetContactId);
    }
    if (notif.targetTab && canAccessTab(notif.targetTab)) {
      setActiveTab(notif.targetTab);
    }
  };

  const renderNotificationBell = (
    variant: 'header' | 'dark',
    popoverPlacement: 'bottom-right' | 'right-end' | 'top-left' = 'bottom-right'
  ) => (
    <NotificationBell
      variant={variant}
      popoverPlacement={popoverPlacement}
      notifications={allNotifications}
      readIds={notifReadIds}
      dismissedIds={notifDismissedIds}
      onMarkRead={(id) => setNotifReadIds((prev) => (prev.includes(id) ? prev : [...prev, id]))}
      onMarkAllRead={() =>
        setNotifReadIds((prev) => Array.from(new Set([...prev, ...allNotifications.map((n) => n.id)])))
      }
      onDismiss={(id) => setNotifDismissedIds((prev) => (prev.includes(id) ? prev : [...prev, id]))}
      onDismissAll={() =>
        setNotifDismissedIds((prev) =>
          Array.from(new Set([...prev, ...allNotifications.map((n) => n.id)]))
        )
      }
      onRestoreDismissed={() => setNotifDismissedIds([])}
      onSelectNotification={handleSelectNotification}
      desktopEnabled={notifDesktopEnabled}
      onToggleDesktopAlerts={() => void handleToggleDesktopAlerts()}
      soundEnabled={notifSoundEnabled}
      onToggleSound={handleToggleSoundAlerts}
    />
  );

  if (viewMode === 'website') {
    return (
      <>
        <Suspense fallback={<TabLoadingFallback />}>
          <LandingPage
            lang={lang}
            onLanguageChange={handleLanguageChange}
            siteLang={siteLang}
            onSiteLanguageChange={handleSiteLanguageChange}
            isTranslatingSite={isTranslatingSite}
            notificationBell={renderNotificationBell('dark')}
            onEnterPortal={() => setViewMode('portal')}
            onOpenQuickFilter={() => {
              setViewMode('portal');
              if (canAccessTab('phone_filter')) setActiveTab('phone_filter');
            }}
          />
        </Suspense>
        {toastNotification && (
          <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[100] w-[calc(100vw-2rem)] max-w-md rounded-xl border border-sky-500/40 bg-neutral-900/95 text-white p-3.5 shadow-2xl backdrop-blur-md flex items-start gap-3">
            <BellRing className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
            <button
              type="button"
              onClick={() => {
                setNotifReadIds((prev) =>
                  prev.includes(toastNotification.id) ? prev : [...prev, toastNotification.id]
                );
                handleSelectNotification(toastNotification);
                setToastNotification(null);
              }}
              className="text-left flex-1 min-w-0"
            >
              <div className="text-xs font-bold truncate">{toastNotification.title}</div>
              <div className="text-[11px] text-neutral-300 line-clamp-2 mt-0.5">
                {toastNotification.message}
              </div>
            </button>
            <button
              type="button"
              onClick={() => setToastNotification(null)}
              className="text-neutral-400 hover:text-white"
              aria-label="Dismiss notification toast"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </>
    );
  }

  const hasCustomLayoutSize =
    sidebarWidth !== 256 ||
    moduleWidthPct !== 100 ||
    moduleScale !== 100 ||
    workspaceMargins.left !== DEFAULT_WORKSPACE_MARGINS.left ||
    workspaceMargins.right !== DEFAULT_WORKSPACE_MARGINS.right ||
    workspaceMargins.top !== DEFAULT_WORKSPACE_MARGINS.top ||
    workspaceMargins.bottom !== DEFAULT_WORKSPACE_MARGINS.bottom;
  const isMemberLockedFullScreen = currentUser.role === 'member';
  const effectiveFullScreen = isMemberLockedFullScreen || isFullScreen;
  const hideWorkspaceChrome = effectiveFullScreen;

  return (
    <div className="h-screen overflow-hidden bg-neutral-100 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 flex flex-col font-sans transition-colors">
      {!hideWorkspaceChrome && (
        <Header
          currentUser={currentUser}
          onLogout={handleLogout}
          lang={lang}
          onLanguageChange={handleLanguageChange}
          siteLang={siteLang}
          onSiteLanguageChange={handleSiteLanguageChange}
          isTranslatingSite={isTranslatingSite}
          theme={theme}
          onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
          botConfig={botConfig}
          googleSync={googleSync}
          onTriggerGoogleSync={handleTriggerGoogleSync}
          viewMode={viewMode}
          onToggleViewMode={() => setViewMode((prev) => (prev === 'portal' ? 'website' : 'portal'))}
          onOpenQuickFilter={() => {
            if (canAccessTab('phone_filter')) setActiveTab('phone_filter');
          }}
          onOpenQuickCampaign={() => {
            if (canAccessTab('campaigns')) setActiveTab('campaigns');
          }}
          onNavigateToContacts={() => {
            if (canAccessTab('contacts')) setActiveTab('contacts');
          }}
          onNavigateToCrmInbox={() => {
            if (canAccessTab('live_chat')) setActiveTab('live_chat');
          }}
          firebaseUser={authReady ? firebaseUser : null}
          onGoogleSignIn={
            currentUser.role === 'super_admin' || currentUser.role === 'admin' ? handleLinkAdminGoogle : undefined
          }
          onGoogleSignOut={
            currentUser.role === 'super_admin' || currentUser.role === 'admin' ? handleUnlinkAdminGoogle : undefined
          }
          onClearCache={handleClearCache}
          onOpenAppearance={() => setShowAppearanceModal(true)}
          onRefreshApp={handleRefreshApp}
          isRefreshingApp={isRefreshingApp}
          notificationBell={renderNotificationBell('header')}
          autoHidden={headerAutoHidden}
          onOpenCommandPalette={() => setCommandPaletteOpen(true)}
          onOpenMobileMenu={() => setMobileSidebarOpen(true)}
        />
      )}

      <div className="flex-1 min-h-0 flex overflow-hidden">
        {!hideWorkspaceChrome && (
          <>
            <Sidebar
              activeTab={effectiveTab}
              onSelectTab={(tab) => {
                if (canAccessTab(tab)) setActiveTab(tab);
              }}
              lang={lang}
              currentUser={currentUser}
              width={sidebarWidth}
              unreadChatCount={
                contacts.filter(
                  (c) =>
                    !c.isArchived &&
                    (chats[c.id] || []).some((m) => m.sender === 'contact' && m.status !== 'read')
                ).length
              }
              activeCampaignCount={campaigns.filter((c) => c.status === 'running').length}
              theme={theme}
              onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
              onOpenAppearance={() => setShowAppearanceModal(true)}
              onLogout={handleLogout}
              showBrandInSidebar={headerAutoHidden}
              googleSync={googleSync}
              onTriggerGoogleSync={handleTriggerGoogleSync}
              firebaseUser={authReady ? firebaseUser : null}
              onGoogleSignIn={
                currentUser.role === 'super_admin' || currentUser.role === 'admin' ? handleLinkAdminGoogle : undefined
              }
              onGoogleSignOut={
                currentUser.role === 'super_admin' || currentUser.role === 'admin' ? handleUnlinkAdminGoogle : undefined
              }
              onClearCache={handleClearCache}
              onRefreshApp={handleRefreshApp}
              isRefreshingApp={isRefreshingApp}
              siteLang={siteLang}
              onSiteLanguageChange={handleSiteLanguageChange}
              isTranslatingSite={isTranslatingSite}
              notificationBell={renderNotificationBell('header', 'right-end')}
              mobileOpen={mobileSidebarOpen}
              onCloseMobile={() => setMobileSidebarOpen(false)}
            />

            {/* Sidebar-to-Main Content Vertical Drag Handle */}
            <div
              role="separator"
              aria-orientation="vertical"
              onPointerDown={startSidebarResize}
              onDoubleClick={() => setSidebarWidth(256)}
              title="Drag horizontally to resize sidebar & workspace width · Double-click to reset"
              className={`hidden md:flex w-1.5 flex-shrink-0 cursor-col-resize items-center justify-center border-r border-neutral-200 dark:border-neutral-800 transition-colors group ${
                activeDragHandle === 'sidebar'
                  ? 'bg-sky-500/25'
                  : 'bg-neutral-100/70 dark:bg-neutral-900/60 hover:bg-sky-500/15'
              }`}
            >
              <GripVertical className="w-3 h-4 text-neutral-400 group-hover:text-sky-500 transition-colors" />
            </div>
          </>
        )}

        <main
          ref={mainContentRef}
          className={
            effectiveTab === 'live_chat'
              ? 'flex-1 min-w-0 min-h-0 overflow-hidden flex flex-col bg-neutral-50/60 dark:bg-neutral-950/60 relative'
              : 'flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden flex flex-col bg-neutral-50/60 dark:bg-neutral-950/60 relative'
          }
        >
          {/* Sticky Dismissible Google Maps Quota Exceeded Banner (Case A Demo Project Guard) */}
          {gmpQuotaExceeded && !gmpQuotaDismissed && (
            <div
              role="alert"
              className="sticky top-0 z-40 shrink-0 px-4 py-2.5 bg-amber-500/15 border-b border-amber-500/40 text-amber-900 dark:text-amber-200 backdrop-blur-md flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                <span className="font-semibold">
                  Google Maps API quota exceeded or request limit reached for the current key.
                </span>
                <a
                  href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline font-semibold text-amber-700 dark:text-amber-300 hover:text-amber-500"
                >
                  Learn how to resolve Maps quota errors
                </a>
              </div>
              <button
                type="button"
                onClick={() => setGmpQuotaDismissed(true)}
                aria-label="Dismiss Google Maps quota warning"
                className="p-1 rounded hover:bg-amber-500/20 text-amber-700 dark:text-amber-300"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Automated Connection Health Alert Banner (Userbots, Bots, Omnichannel, Proxies) */}
          {!isMemberLockedFullScreen && (
            <HealthAlertBanner
              authToken={authToken}
              userbotSessions={userbotSessions}
              canManageIntegrations={canAccessTab('integrations')}
              onOpenIntegrations={() => {
                if (canAccessTab('integrations')) setActiveTab('integrations');
              }}
              onRefreshState={() => {
                void handleRefreshApp();
              }}
            />
          )}

          {/* Main Dashboard Workspace Controls: Hidden on Live Chat (merged into Live Chat bar) and Member locked full-screen chat mode */}
          {!isMemberLockedFullScreen && effectiveTab !== 'live_chat' && (
            <div className="shrink-0 px-4 sm:px-5 py-2 border-b border-neutral-200/80 dark:border-neutral-800/80 bg-white/90 dark:bg-neutral-950/90 backdrop-blur-sm flex flex-wrap items-center justify-between gap-2 text-xs z-20">
              <div className="flex items-center gap-2 text-neutral-600 dark:text-neutral-300">
                <span className="font-semibold text-neutral-800 dark:text-neutral-100">
                  {({
                    dashboard: 'Dashboard',
                    campaigns: 'Broadcast & Campaigns',
                    integrations: 'Integrations',
                    phone_filter: 'Filtering Contacts',
                    contacts: 'Contact Management',
                    live_chat: 'Customer Live Chat',
                    wordpress: 'WordPress CMS Bridge',
                    cloud_storage: 'Secure Cloud Storage',
                    team_rbac: 'Team & RBAC Security',
                    audit_logs: 'Activity & Audit Logs',
                  } as Record<string, string>)[effectiveTab] || effectiveTab.replace(/_/g, ' ')}
                </span>
                <span className="text-neutral-300 dark:text-neutral-700">|</span>
                <span className="text-[11px] font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
                  Width: {moduleWidthPct}%
                </span>

                <div className="hidden sm:flex items-center gap-1 ml-1">
                  <span className="text-[11px] text-neutral-400">Scale:</span>
                  <button
                    type="button"
                    onClick={() => setModuleScale((s) => Math.max(80, s - 5))}
                    title="Decrease module scale"
                    className="px-1.5 py-0.5 rounded border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900 text-[11px] font-semibold"
                  >
                    -
                  </button>
                  <span className="text-[11px] font-mono tabular-nums min-w-[36px] text-center">
                    {moduleScale}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setModuleScale((s) => Math.min(120, s + 5))}
                    title="Increase module scale"
                    className="px-1.5 py-0.5 rounded border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900 text-[11px] font-semibold"
                  >
                    +
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setLayoutEditMode((v) => !v)}
                  aria-pressed={layoutEditMode}
                  title="Turn on drag handles on every card/section edge (Top, Right, Bottom, Left) to resize or adjust margins"
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded border text-[11px] font-semibold transition-colors ${
                    layoutEditMode
                      ? 'bg-sky-600 text-white border-sky-500 shadow-sm'
                      : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900'
                  }`}
                >
                  <Move className="w-3 h-3" />
                  <span>{layoutEditMode ? 'Done Editing Layout' : 'Edit Layout'}</span>
                </button>

                {(hasCustomLayoutSize || layoutEditMode) && (
                  <button
                    type="button"
                    onClick={resetWorkspaceDimensions}
                    title="Reset workspace width, scale, sidebar, outer margins, and all dragged section margins"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setIsFullScreen((prev) => !prev)}
                aria-pressed={isFullScreen}
                title={
                  isFullScreen
                    ? 'Exit Full Screen Mode (Esc)'
                    : 'Enter Full Screen Mode (hide Sidebar & Header)'
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                  isFullScreen
                    ? 'bg-sky-600 text-white border-sky-600 hover:bg-sky-500 shadow-sm'
                    : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                {isFullScreen ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span>Exit Full Screen (Esc)</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5 text-sky-500" />
                    <span>Full Screen</span>
                  </>
                )}
              </button>
            </div>
          )}

          <div
            style={
              effectiveFullScreen || effectiveTab === 'live_chat'
                ? undefined
                : {
                    paddingTop: `${workspaceMargins.top}px`,
                    paddingRight: `${workspaceMargins.right}px`,
                    paddingBottom: `${workspaceMargins.bottom}px`,
                    paddingLeft: `${workspaceMargins.left}px`,
                  }
            }
            className={
              effectiveTab === 'live_chat'
                ? 'tp-workspace-frame flex-1 min-h-0 flex justify-center overflow-hidden relative'
                : 'tp-workspace-frame flex-1 flex justify-center relative'
            }
          >
            <div
              style={{
                width: effectiveFullScreen ? '100%' : `${moduleWidthPct}%`,
                ...(!effectiveFullScreen && moduleScale !== 100
                  ? { zoom: moduleScale / 100 }
                  : {}),
              }}
              className={
                effectiveTab === 'live_chat'
                  ? 'w-full h-full min-h-0 flex flex-col relative transition-[width] duration-75'
                  : 'w-full relative transition-[width] duration-75'
              }
            >
              {/* 4-Sided Outer Workspace Drag Handles (Left / Right / Top / Bottom) */}
              {!isMemberLockedFullScreen && (
                <>
                  {/* LEFT Edge Handle — Drag horizontally to adjust LEFT margin */}
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    onPointerDown={(e) => startWorkspaceEdgeDrag('left', e)}
                    onDoubleClick={() => {
                      const next = { ...workspaceMargins, left: DEFAULT_WORKSPACE_MARGINS.left };
                      setWorkspaceMargins(next);
                      saveWorkspaceMargins(next);
                    }}
                    title="Drag left/right to adjust LEFT outer margin · Double-click to reset"
                    className={`hidden md:flex absolute top-0 bottom-0 -left-3.5 w-3 cursor-ew-resize items-center justify-center z-30 group ${
                      activeDragHandle === 'ws_left' ? 'opacity-100' : 'opacity-70 hover:opacity-100'
                    }`}
                  >
                    <div
                      className={`w-1.5 h-14 rounded-full border shadow-xs flex items-center justify-center transition-colors ${
                        activeDragHandle === 'ws_left'
                          ? 'bg-sky-500 border-sky-400 text-white'
                          : 'bg-white dark:bg-neutral-800 border-neutral-300 dark:border-neutral-700 text-neutral-400 group-hover:border-sky-500 group-hover:text-sky-500'
                      }`}
                    >
                      <GripVertical className="w-2.5 h-3.5" />
                    </div>
                    {activeDragHandle === 'ws_left' && (
                      <div className="pointer-events-none absolute left-4 top-4 px-2 py-0.5 rounded bg-sky-600 text-white text-[10px] font-mono tabular-nums whitespace-nowrap shadow-md">
                        Left: {workspaceMargins.left}px
                      </div>
                    )}
                  </div>

                  {/* RIGHT Edge Handle — Drag horizontally to adjust RIGHT margin */}
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    onPointerDown={(e) => startWorkspaceEdgeDrag('right', e)}
                    onDoubleClick={() => {
                      const next = { ...workspaceMargins, right: DEFAULT_WORKSPACE_MARGINS.right };
                      setWorkspaceMargins(next);
                      saveWorkspaceMargins(next);
                    }}
                    title="Drag left/right to adjust RIGHT outer margin · Double-click to reset"
                    className={`hidden md:flex absolute top-0 bottom-0 -right-3.5 w-3 cursor-ew-resize items-center justify-center z-30 group ${
                      activeDragHandle === 'ws_right' ? 'opacity-100' : 'opacity-70 hover:opacity-100'
                    }`}
                  >
                    <div
                      className={`w-1.5 h-14 rounded-full border shadow-xs flex items-center justify-center transition-colors ${
                        activeDragHandle === 'ws_right'
                          ? 'bg-sky-500 border-sky-400 text-white'
                          : 'bg-white dark:bg-neutral-800 border-neutral-300 dark:border-neutral-700 text-neutral-400 group-hover:border-sky-500 group-hover:text-sky-500'
                      }`}
                    >
                      <GripVertical className="w-2.5 h-3.5" />
                    </div>
                    {activeDragHandle === 'ws_right' && (
                      <div className="pointer-events-none absolute right-4 top-4 px-2 py-0.5 rounded bg-sky-600 text-white text-[10px] font-mono tabular-nums whitespace-nowrap shadow-md">
                        Right: {workspaceMargins.right}px
                      </div>
                    )}
                  </div>

                  {/* TOP Edge Handle — Drag vertically to adjust TOP margin */}
                  <div
                    role="separator"
                    aria-orientation="horizontal"
                    onPointerDown={(e) => startWorkspaceEdgeDrag('top', e)}
                    onDoubleClick={() => {
                      const next = { ...workspaceMargins, top: DEFAULT_WORKSPACE_MARGINS.top };
                      setWorkspaceMargins(next);
                      saveWorkspaceMargins(next);
                    }}
                    title="Drag up/down to adjust TOP outer margin · Double-click to reset"
                    className={`hidden md:flex absolute -top-3 left-8 right-8 h-3 cursor-ns-resize items-center justify-center z-30 group ${
                      activeDragHandle === 'ws_top' ? 'opacity-100' : 'opacity-65 hover:opacity-100'
                    }`}
                  >
                    <div
                      className={`h-1.5 w-16 rounded-full border shadow-xs transition-colors ${
                        activeDragHandle === 'ws_top'
                          ? 'bg-sky-500 border-sky-400'
                          : 'bg-white dark:bg-neutral-800 border-neutral-300 dark:border-neutral-700 group-hover:border-sky-500'
                      }`}
                    />
                    {activeDragHandle === 'ws_top' && (
                      <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded bg-sky-600 text-white text-[10px] font-mono tabular-nums whitespace-nowrap shadow-md">
                        Top: {workspaceMargins.top}px
                      </div>
                    )}
                  </div>

                  {/* BOTTOM Edge Handle — Drag vertically to adjust BOTTOM margin */}
                  <div
                    role="separator"
                    aria-orientation="horizontal"
                    onPointerDown={(e) => startWorkspaceEdgeDrag('bottom', e)}
                    onDoubleClick={() => {
                      const next = { ...workspaceMargins, bottom: DEFAULT_WORKSPACE_MARGINS.bottom };
                      setWorkspaceMargins(next);
                      saveWorkspaceMargins(next);
                    }}
                    title="Drag up/down to adjust BOTTOM outer margin · Double-click to reset"
                    className={`hidden md:flex absolute -bottom-3 left-8 right-8 h-3 cursor-ns-resize items-center justify-center z-30 group ${
                      activeDragHandle === 'ws_bottom' ? 'opacity-100' : 'opacity-65 hover:opacity-100'
                    }`}
                  >
                    <div
                      className={`h-1.5 w-16 rounded-full border shadow-xs transition-colors ${
                        activeDragHandle === 'ws_bottom'
                          ? 'bg-sky-500 border-sky-400'
                          : 'bg-white dark:bg-neutral-800 border-neutral-300 dark:border-neutral-700 group-hover:border-sky-500'
                      }`}
                    />
                    {activeDragHandle === 'ws_bottom' && (
                      <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded bg-sky-600 text-white text-[10px] font-mono tabular-nums whitespace-nowrap shadow-md">
                        Bottom: {workspaceMargins.bottom}px
                      </div>
                    )}
                  </div>
                </>
              )}
            {effectiveTab === 'dashboard' && canAccessTab('dashboard') && (
              <DashboardOverview
                campaigns={campaigns}
                contacts={contacts}
                botConfig={botConfig}
                wpConfig={wpConfig}
                googleSync={googleSync}
                currentUser={currentUser}
                allUsers={allUsers}
                userbotSessions={userbotSessions}
                campaignBackups={campaignBackups}
                chats={chats}
                lang={lang}
                onNavigateToCampaigns={() => canAccessTab('campaigns') && setActiveTab('campaigns')}
                onNavigateToPhoneFilter={() => canAccessTab('phone_filter') && setActiveTab('phone_filter')}
                onNavigateToContacts={() => canAccessTab('contacts') && setActiveTab('contacts')}
                onNavigateToWordPress={() => canAccessTab('wordpress') && setActiveTab('wordpress')}
                onNavigateToMtproto={() => canAccessTab('integrations') && setActiveTab('integrations')}
              />
            )}

            <Suspense fallback={<TabLoadingFallback />}>
            {effectiveTab === 'campaigns' && canAccessTab('campaigns') && (
              <CampaignManager
                campaigns={campaigns}
                contacts={contacts}
                cloudFiles={cloudFiles}
                userbotSessions={userbotSessions}
                audienceLists={audienceLists}
                campaignBackups={campaignBackups}
                currentUser={currentUser}
                allUsers={allUsers}
                authToken={authToken}
                optInLeads={optInLeads}
                onRefreshOptInLeads={() => void fetchOptInLeads()}
                lang={lang}
                onCreateCampaign={handleCreateCampaign}
                onUpdateCampaignStatus={handleUpdateCampaignStatus}
                onDeleteCampaign={handleDeleteCampaign}
                onTriggerFailover={handleTriggerFailover}
                onResumeFromBackup={handleResumeFromBackup}
                onDeleteBackup={handleDeleteBackup}
                onDeleteAllBackups={handleDeleteAllBackups}
                onNavigateToUserbots={() => canAccessTab('integrations') && setActiveTab('integrations')}
                onNavigateToIntegrations={() => canAccessTab('integrations') && setActiveTab('integrations')}
                onNavigateToBotHub={
                  canAccessTab('integrations')
                    ? () => {
                        setIntegrationsRouting({
                          platform: 'telegram',
                          telegramSubTab: 'bot_system',
                          nonce: Date.now(),
                        });
                        setActiveTab('integrations');
                      }
                    : undefined
                }
                onNavigateToLiveChat={(contactId) => {
                  if (contactId) setSelectedChatContactId(contactId);
                  if (canAccessTab('live_chat')) setActiveTab('live_chat');
                }}
                onRouteContactsToModerator={handleRouteContactsToModerator}
                onUpdateContact={handleUpdateContact}
                onAddContactsToCrm={handleBulkAddContacts}
                pendingBroadcastImport={pendingBroadcastImport}
                onConsumePendingBroadcastImport={() => setPendingBroadcastImport(null)}
                broadcastQueueContactIds={broadcastQueueContactIds}
                onAddToBroadcastQueue={handleAddToBroadcastQueue}
                onRemoveFromBroadcastQueue={handleRemoveFromBroadcastQueue}
                onClearBroadcastQueue={handleClearBroadcastQueue}
                broadcastCompletionNotice={broadcastCompletionNotice}
                onDismissBroadcastCompletionNotice={() => setBroadcastCompletionNotice(null)}
                onCrmSyncedFromServer={(payload) => {
                  if (Array.isArray(payload.contacts)) {
                    setContacts((prev) => mergeContactLists(prev, payload.contacts!));
                  }
                  if (payload.chats && typeof payload.chats === 'object') {
                    setChats((prev) => mergeChatMaps(prev, payload.chats!));
                  }
                }}
                onRecoverViaConsentBot={handleRecoverViaConsentBot}
                onUserbotUpdated={(sess) => {
                  setUserbotSessions((prev) => {
                    const exists = prev.some((u) => u.id === sess.id);
                    return exists ? prev.map((u) => (u.id === sess.id ? sess : u)) : [sess, ...prev];
                  });
                }}
              />
            )}

            {effectiveTab === 'integrations' && canAccessTab('integrations') && (
              <IntegrationsView
                currentUser={currentUser}
                authToken={authToken}
                userbotSessions={userbotSessions}
                onUpsertUserbot={(sess) => {
                  setUserbotSessions((prev) => {
                    const exists = prev.some((u) => u.id === sess.id);
                    return exists ? prev.map((u) => (u.id === sess.id ? sess : u)) : [sess, ...prev];
                  });
                  if (firebaseUidRef.current) {
                    void firestoreSync.saveUserbotSessionToFirestore(firebaseUidRef.current, sess);
                  }
                }}
                onBulkUpsertUserbots={(list) => {
                  setUserbotSessions(list);
                  if (firebaseUidRef.current) {
                    const uid = firebaseUidRef.current;
                    void (async () => {
                      for (const sess of list) {
                        await firestoreSync.saveUserbotSessionToFirestore(uid, sess);
                      }
                    })();
                  }
                }}
                onDeleteUserbot={(id) => {
                  setUserbotSessions((prev) => prev.filter((u) => u.id !== id));
                  if (firebaseUidRef.current) {
                    void firestoreSync.deleteUserbotSessionFromFirestore(firebaseUidRef.current, id);
                  }
                }}
                contacts={contacts}
                botConfig={botConfig}
                onUpdateBotConfig={(updates) => {
                  setBotConfig((prev) => {
                    const next = { ...prev, ...updates };
                    if (firebaseUidRef.current) {
                      void firestoreSync.saveWorkspaceSettingToFirestore(firebaseUidRef.current, 'botConfig', next);
                    }
                    return next;
                  });
                }}
                onBulkAddContacts={handleBulkAddContacts}
                onCampaignLogCreated={(log) => {
                  storageService.logAction(
                    'BOT_VERIFIED_BROADCAST',
                    'Campaign Logs',
                    `Sent ${log.sent}/${log.totalTargets} (${log.parseMode}), failed ${log.failed}, auto-unsubscribed ${log.autoUnsubscribed}`,
                    currentUser
                  );
                  if (firebaseUidRef.current) {
                    void firestoreSync
                      .saveCampaignLogToFirestore(firebaseUidRef.current, log)
                      .catch(() => {});
                  }
                }}
                onNavigateToContacts={() => {
                  if (canAccessTab('contacts')) setActiveTab('contacts');
                }}
                queuedTargets={telethonTargets}
                onSetQueuedTargets={setTelethonTargets}
                audienceLists={audienceLists}
                initialRouting={integrationsRouting}
                onRouteChange={(next) => {
                  setLiveIntegrationsRoute(next);
                }}
                onNavigateToModuleRoute={applyModuleRoutePath}
              />
            )}

            {effectiveTab === 'phone_filter' && canAccessTab('phone_filter') && (
              <PhoneFilterView
                currentUser={currentUser}
                authToken={authToken}
                contacts={contacts}
                lang={lang}
                userbotSessions={userbotSessions}
                onAddContactsToCrm={handleBulkAddContacts}
                onStartChatAndNavigate={handleStartChatAndNavigate}
                onOpenGoogleSync={handleTriggerGoogleSync}
                onNavigateToBroadcast={() => {
                  if (canAccessTab('campaigns')) setActiveTab('campaigns');
                }}
                onSendContactsToBroadcast={handleSendExtractedToBroadcast}
                onSendToTelethonEngine={handleAddTargetsToTelethon}
                onSendBroadcastToScraped={async (payload) => {
                  handleBulkAddContacts(payload.recipients);
                  const normalizedRecipients: Contact[] = payload.recipients.map((c, idx) => ({
                    id: c.id || `c_scr_${Date.now()}_${idx}`,
                    name: c.name || `Telegram User ${idx + 1}`,
                    phoneNumber: c.phoneNumber || `tg:${c.telegramUid || idx}`,
                    telegramUsername: c.telegramUsername,
                    telegramUid: c.telegramUid,
                    hasTelegram: true,
                    telegramStatus: c.telegramStatus || 'active',
                    lastSeen: c.lastSeen || 'Scraped via MTProto',
                    stage: c.stage || 'lead',
                    tags: c.tags || ['Channel Scraper'],
                    group: c.group,
                    optInStatus: c.optInStatus || 'implicit_opt_in',
                    optInDate: c.optInDate || new Date().toISOString().slice(0, 10),
                    optInSource: c.optInSource || 'Telegram Channel & Group Scraper',
                    googleContactSynced: false,
                    assignedToAgentId: currentUser.id,
                    createdAt: new Date().toISOString(),
                  }));
                  await handleCreateCampaign({
                    name: payload.campaignName,
                    messageText: payload.messageText,
                    targetSegment: payload.groupTag || 'Channel Scraper',
                    recipientCount: normalizedRecipients.length,
                    status: 'running',
                    sendRatePerSecond: 1,
                    tags: ['Channel Scraper', ...(payload.groupTag ? [payload.groupTag] : [])],
                    sendingEngine: 'mtproto',
                    minDelaySeconds: payload.minDelaySeconds,
                    maxDelaySeconds: payload.maxDelaySeconds,
                    assignedSessionIds: payload.sessionId ? [payload.sessionId] : undefined,
                    autoAppendOptOutFooter: false,
                    explicitRecipients: normalizedRecipients,
                  });
                }}
              />
            )}

            {effectiveTab === 'contacts' && canAccessTab('contacts') && (
              <ContactManager
                contacts={contacts}
                chats={chats}
                currentUser={currentUser}
                allUsers={allUsers}
                googleSync={googleSync}
                lang={lang}
                audienceLists={audienceLists}
                onSaveAudienceList={(aud) => {
                  setAudienceLists((prev) => [aud, ...prev]);
                  if (firebaseUidRef.current) {
                    void firestoreSync.saveAudienceListToFirestore(firebaseUidRef.current, aud);
                  }
                }}
                onAddContact={handleAddContact}
                onUpdateContact={handleUpdateContact}
                onDeleteContact={handleDeleteContact}
                onDeleteSelectedContacts={handleDeleteSelectedContacts}
                onDeduplicateContacts={handleDeduplicateContacts}
                onBulkAddContacts={handleBulkAddContacts}
                onTriggerGoogleSync={handleTriggerGoogleSync}
                onSendMessage={handleSendMessage}
                onSimulateCustomerReply={handleSimulateInboundMessage}
                onNavigateToLiveChat={(contactId) => {
                  if (contactId) setSelectedChatContactId(contactId);
                  if (canAccessTab('live_chat')) setActiveTab('live_chat');
                }}
                onCreateCampaign={handleCreateCampaign}
                moderatorRouting={moderatorRouting}
                onAssignModerator={handleAssignModerator}
                onRouteContactsToModerator={handleRouteContactsToModerator}
                onDistributeRoundRobin={handleDistributeContactsRoundRobin}
                onBulkOptContacts={handleBulkOptContacts}
                onDeleteAllContacts={handleDeleteAllContacts}
                onSendToBroadcast={handleSendContactsToBroadcast}
                onSendToCampaign={handleSendContactsToCampaign}
                onSendToTelethonEngine={handleAddTargetsToTelethon}
                onScheduleUndo={enqueueUndoDelete}
              />
            )}

            {effectiveTab === 'live_chat' && canAccessTab('live_chat') && (
              <LiveChatView
                contacts={contacts}
                chats={chats}
                currentUser={currentUser}
                allUsers={allUsers}
                userbotSessions={userbotSessions}
                authToken={authToken}
                lang={lang}
                onSendMessage={handleSendMessage}
                onRetryFailedMessage={handleRetryFailedMessage}
                onSyncLiveMessages={() => handleSyncLiveMessages(false)}
                onSimulateCustomerReply={handleSimulateInboundMessage}
                onAssignModerator={handleAssignModerator}
                moderatorRouting={moderatorRouting}
                onUpdateModeratorRouting={handleUpdateModeratorRouting}
                onRouteContactsToModerator={handleRouteContactsToModerator}
                onDistributeRoundRobin={handleDistributeContactsRoundRobin}
                onReactMessage={handleReactMessage}
                onTogglePinMessage={handleTogglePinMessage}
                onUpdateMessageStatus={handleUpdateMessageStatus}
                onMarkThreadRead={handleMarkThreadRead}
                onMarkIncomingRead={handleMarkIncomingRead}
                onMarkIncomingUnread={handleMarkIncomingUnread}
                onToggleArchiveThread={handleToggleArchiveThread}
                onArchiveInactiveThreads={handleArchiveInactiveThreads}
                selectedContactId={selectedChatContactId}
                onSelectContact={setSelectedChatContactId}
                onStartPhoneChat={handleStartPhoneChat}
                onUpdateContact={handleUpdateContact}
                onDeleteChatHistoryIds={handleDeleteChatHistoryIds}
                onClearAllChatHistory={handleClearAllChatHistory}
                onDeleteChatThread={handleDeleteChatThread}
                autoChatSync={autoChatSync}
                onUpdateAutoChatSync={handleUpdateAutoChatSync}
                autoCache={autoCache}
                onClearCache={handleClearCache}
                isFullScreen={effectiveFullScreen}
                isFullScreenLocked={isMemberLockedFullScreen}
                onToggleFullScreen={
                  isMemberLockedFullScreen ? undefined : () => setIsFullScreen((prev) => !prev)
                }
                onLogout={handleLogout}
              />
            )}

            {effectiveTab === 'wordpress' && canAccessTab('wordpress') && (
              <WordPressIntegration
                wpConfig={wpConfig}
                currentUser={currentUser}
                onUpdateWpConfig={(updates) => {
                  setWpConfig((prev) => {
                    const next = { ...prev, ...updates };
                    if (firebaseUidRef.current) {
                      void firestoreSync.saveWorkspaceSettingToFirestore(firebaseUidRef.current, 'wordpress', next);
                    }
                    return next;
                  });
                }}
                onTestConnection={handleTestWordPress}
                lang={lang}
              />
            )}

            {effectiveTab === 'cloud_storage' && canAccessTab('cloud_storage') && (
              <CloudStorageView
                cloudFiles={cloudFiles}
                currentUser={currentUser}
                onUploadFile={handleUploadFile}
                onDeleteFile={handleDeleteFile}
              />
            )}

            {effectiveTab === 'team_rbac' && canAccessTab('team_rbac') && (
              <RoleManagementView
                allUsers={allUsers}
                signupRequests={signupRequests}
                currentUser={currentUser}
                authorizedAdminEmail={authorizedAdminEmail || currentUser.email}
                adminPasswordConfigured={adminPasswordConfigured}
                contacts={contacts}
                moderatorRouting={moderatorRouting}
                publicAuthConfig={publicAuthConfig}
                optInLeads={optInLeads}
                onUpdateAdminTelegramContact={handleUpdateAdminTelegramContact}
                onRefreshOptInLeads={() => void fetchOptInLeads()}
                onCreateOptInLead={handleCreateOptInLead}
                onApproveOptInLead={handleApproveOptInLead}
                onDeleteOptInLead={handleDeleteOptInLead}
                onUseOptInLeadsAsContacts={handleUseOptInLeadsAsContacts}
                onStartChatWithLead={handleStartChatAndNavigate}
                onUpdateModeratorRouting={handleUpdateModeratorRouting}
                onRouteContactsToModerator={handleRouteContactsToModerator}
                onDistributeRoundRobin={handleDistributeContactsRoundRobin}
                onOpenModeratorInbox={(modId) => {
                  const firstAssigned = contacts.find((c) => c.assignedModeratorId === modId && !c.isArchived);
                  if (firstAssigned) setSelectedChatContactId(firstAssigned.id);
                  if (canAccessTab('live_chat')) setActiveTab('live_chat');
                }}
                onCreateUser={handleCreateUser}
                onUpdateUser={handleUpdateUser}
                onDeleteUser={handleDeleteUser}
                onApproveSignup={handleApproveSignup}
                onRejectSignup={handleRejectSignup}
                onUpdateAdminCredentials={handleUpdateAdminCredentials}
                onRefreshUsers={() => fetchAdminUsers()}
              />
            )}

            {effectiveTab === 'audit_logs' && canAccessTab('audit_logs') && (
              <AuditLogsView
                logs={auditLogs}
                currentUser={currentUser}
                onDeleteSelectedLogs={handleDeleteAuditLogs}
                onClearAllLogs={handleClearAllAuditLogs}
              />
            )}
            </Suspense>
            </div>
          </div>
        </main>
      </div>

      {/* Mobile Bottom Navigation (visible below md breakpoint, hidden for member role) */}
      {!hideWorkspaceChrome && (
        <MobileBottomNav
          activeTab={effectiveTab}
          onSelectTab={(tab) => {
            if (canAccessTab(tab)) setActiveTab(tab);
          }}
          currentUser={currentUser}
          unreadChatCount={
            contacts.filter(
              (c) =>
                !c.isArchived &&
                (chats[c.id] || []).some((m) => m.sender === 'contact' && m.status !== 'read')
            ).length
          }
          activeCampaignCount={campaigns.filter((c) => c.status === 'running').length}
        />
      )}

      {/* 5-Second Undo Toast Stack for accidental deletions */}
      <UndoToastHost
        items={undoItems}
        onUndo={handleUndoToast}
        onDismiss={handleDismissUndoToast}
      />

      {/* Global Search & Command Palette (Ctrl+K / Cmd+K) */}
      <CommandPaletteModal
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        currentUser={currentUser}
        contacts={contacts}
        campaigns={campaigns}
        chatsCountByContact={Object.fromEntries(
          Object.entries(chats).map(([cid, list]) => [cid, list.length])
        )}
        theme={theme}
        onSelectTab={(tab) => {
          if (canAccessTab(tab)) setActiveTab(tab);
        }}
        onOpenChat={(contactId) => {
          setSelectedChatContactId(contactId);
          if (canAccessTab('live_chat')) setActiveTab('live_chat');
        }}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        onOpenAppearance={() => setShowAppearanceModal(true)}
        onClearCache={() => void handleClearCache()}
      />

      {/* Top-Center Live Notification Popup */}
      {toastNotification && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[100] w-[calc(100vw-2rem)] max-w-md rounded-xl border border-sky-500/40 bg-neutral-900/95 text-white p-3.5 shadow-2xl backdrop-blur-md flex items-start gap-3">
          <BellRing className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
          <button
            type="button"
            onClick={() => {
              setNotifReadIds((prev) =>
                prev.includes(toastNotification.id) ? prev : [...prev, toastNotification.id]
              );
              handleSelectNotification(toastNotification);
              setToastNotification(null);
            }}
            className="text-left flex-1 min-w-0"
          >
            <div className="text-xs font-bold truncate">{toastNotification.title}</div>
            <div className="text-[11px] text-neutral-300 line-clamp-2 mt-0.5">
              {toastNotification.message}
            </div>
          </button>
          <button
            type="button"
            onClick={() => setToastNotification(null)}
            className="text-neutral-400 hover:text-white"
            aria-label="Dismiss notification toast"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Custom Theme, Toggle, Tone, Sizing & Auto Cache Clear Modal (Top-Center) */}
      {showAppearanceModal && (
        <Suspense fallback={null}>
          <AppearanceSettingsModal
            open={showAppearanceModal}
            onClose={() => setShowAppearanceModal(false)}
            appearance={appearance}
            onAppearanceChange={setAppearance}
            autoCache={autoCache}
            onAutoCacheChange={setAutoCache}
            onClearCacheNow={handleClearCache}
            onApplyThemeMode={(mode) => setTheme(mode)}
          />
        </Suspense>
      )}
    </div>
  );
}
