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
  AuditLog,
  CloudFile,
  UserAccount,
  UserRole,
  MTProtoConfig,
  UserbotSession,
  AudienceList,
  CampaignBackupSnapshot,
  ModeratorRoutingConfig,
} from '../types';
import {
  initialContacts,
  initialCampaigns,
  initialChatMessages,
  initialAutoResponses,
  initialWebhooks,
  initialWebhookLogs,
  initialWordPressConfig,
  initialGoogleSync,
  initialBotConfig,
  initialMTProtoConfig,
  initialCloudFiles,
  initialAuditLogs,
  initialUsers,
  initialUserbotSessions,
  initialAudienceLists,
  initialCampaignBackups,
} from '../data/mockData';

const STORAGE_KEYS = {
  CONTACTS: 'telepulse_contacts',
  CAMPAIGNS: 'telepulse_campaigns',
  CHATS: 'telepulse_chats',
  AUTO_RESPONSES: 'telepulse_auto_responses',
  WEBHOOKS: 'telepulse_webhooks',
  WEBHOOK_LOGS: 'telepulse_webhook_logs',
  WP_CONFIG: 'telepulse_wp_config',
  GOOGLE_SYNC: 'telepulse_google_sync',
  BOT_CONFIG: 'telepulse_bot_config',
  MTPROTO_CONFIG: 'telepulse_mtproto_config',
  USERBOT_SESSIONS: 'telepulse_userbot_sessions',
  AUDIENCE_LISTS: 'telepulse_audience_lists',
  CAMPAIGN_BACKUPS: 'telepulse_campaign_backups',
  CLOUD_FILES: 'telepulse_cloud_files',
  AUDIT_LOGS: 'telepulse_audit_logs',
  USERS: 'telepulse_users',
  IS_LOGGED_IN: 'telepulse_is_logged_in',
  CURRENT_USER_ID: 'telepulse_current_user_id',
  THEME: 'telepulse_theme',
  LANG: 'telepulse_lang',
  MODERATOR_ROUTING: 'telepulse_moderator_routing',
};

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function save<T>(key: string, data: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch (e) {
    console.warn('Storage save skipped (quota):', key, e);
  }
}

function compactChatsForLocalStorage(
  chats: Record<string, ChatMessage[]>,
  maxPerThread = 40,
  maxDataUrlLen = 64 * 1024
): Record<string, ChatMessage[]> {
  const out: Record<string, ChatMessage[]> = {};
  for (const [cid, list] of Object.entries(chats || {})) {
    if (!Array.isArray(list)) continue;
    out[cid] = list.slice(-maxPerThread).map((m) => {
      const stripIfLargeData = (u?: string) =>
        u && u.startsWith('data:') && u.length > maxDataUrlLen ? undefined : u;
      const nextMediaUrl = stripIfLargeData(m.mediaUrl);
      const nextAtt = m.attachment
        ? { ...m.attachment, ...(m.attachment.url ? { url: stripIfLargeData(m.attachment.url) } : {}) }
        : undefined;
      return {
        ...m,
        mediaUrl: nextMediaUrl,
        ...(nextAtt ? { attachment: nextAtt } : {}),
      };
    });
  }
  return out;
}

const DEMO_CONTACT_IDS = new Set(['c_01', 'c_02', 'c_03', 'c_04', 'c_05', 'c_06', 'c_07', 'c_08']);
const DEMO_CAMPAIGN_IDS = new Set(['cmp_101', 'cmp_102', 'cmp_103']);
const DEMO_RULE_IDS = new Set(['rule_01', 'rule_02', 'rule_03', 'rule_04']);
const DEMO_WEBHOOK_IDS = new Set(['wh_01', 'wh_02', 'wh_03']);
const DEMO_WEBHOOK_LOG_IDS = new Set(['log_01', 'log_02', 'log_03']);
const DEMO_FILE_IDS = new Set(['f_01', 'f_02', 'f_03']);
const DEMO_AUDIT_IDS = new Set(['aud_01', 'aud_02', 'aud_03', 'aud_04']);
const DEMO_AUDIENCE_IDS = new Set(['aud_tg_verified', 'aud_vip_orders']);

export const storageService = {
  getContacts: (): Contact[] => {
    const items = load<Contact[]>(STORAGE_KEYS.CONTACTS, initialContacts);
    if (!Array.isArray(items)) return [];
    const cleaned = items.filter((c) => c && !DEMO_CONTACT_IDS.has(c.id));
    if (cleaned.length !== items.length) save(STORAGE_KEYS.CONTACTS, cleaned);
    return cleaned;
  },
  setContacts: (contacts: Contact[]) => save(STORAGE_KEYS.CONTACTS, contacts),

  getCampaigns: (): Campaign[] => {
    const items = load<Campaign[]>(STORAGE_KEYS.CAMPAIGNS, initialCampaigns);
    if (!Array.isArray(items)) return [];
    const cleaned = items.filter((c) => c && !DEMO_CAMPAIGN_IDS.has(c.id));
    if (cleaned.length !== items.length) save(STORAGE_KEYS.CAMPAIGNS, cleaned);
    return cleaned;
  },
  setCampaigns: (campaigns: Campaign[]) => save(STORAGE_KEYS.CAMPAIGNS, campaigns),

  getChats: (): Record<string, ChatMessage[]> => {
    const map = load<Record<string, ChatMessage[]>>(STORAGE_KEYS.CHATS, initialChatMessages);
    if (!map || typeof map !== 'object') return {};
    let changed = false;
    const cleaned: Record<string, ChatMessage[]> = {};
    for (const [cid, list] of Object.entries(map)) {
      if (DEMO_CONTACT_IDS.has(cid)) {
        changed = true;
        continue;
      }
      cleaned[cid] = Array.isArray(list) ? list : [];
    }
    if (changed) save(STORAGE_KEYS.CHATS, cleaned);
    return cleaned;
  },
  setChats: (chats: Record<string, ChatMessage[]>) => {
    try {
      localStorage.setItem(STORAGE_KEYS.CHATS, JSON.stringify(compactChatsForLocalStorage(chats, 40, 48 * 1024)));
    } catch {
      try {
        localStorage.setItem(STORAGE_KEYS.CHATS, JSON.stringify(compactChatsForLocalStorage(chats, 15, 0)));
      } catch {
        try {
          localStorage.removeItem(STORAGE_KEYS.CHATS);
        } catch {}
      }
    }
  },

  getAutoResponses: (): AutoResponseRule[] => {
    const items = load<AutoResponseRule[]>(STORAGE_KEYS.AUTO_RESPONSES, initialAutoResponses);
    if (!Array.isArray(items)) return [];
    const cleaned = items.filter((r) => r && !DEMO_RULE_IDS.has(r.id));
    if (cleaned.length !== items.length) save(STORAGE_KEYS.AUTO_RESPONSES, cleaned);
    return cleaned;
  },
  setAutoResponses: (rules: AutoResponseRule[]) => save(STORAGE_KEYS.AUTO_RESPONSES, rules),

  getWebhooks: (): WebhookEndpoint[] => {
    const items = load<WebhookEndpoint[]>(STORAGE_KEYS.WEBHOOKS, initialWebhooks);
    if (!Array.isArray(items)) return [];
    const cleaned = items.filter((w) => w && !DEMO_WEBHOOK_IDS.has(w.id));
    if (cleaned.length !== items.length) save(STORAGE_KEYS.WEBHOOKS, cleaned);
    return cleaned;
  },
  setWebhooks: (webhooks: WebhookEndpoint[]) => save(STORAGE_KEYS.WEBHOOKS, webhooks),

  getWebhookLogs: (): WebhookLog[] => {
    const items = load<WebhookLog[]>(STORAGE_KEYS.WEBHOOK_LOGS, initialWebhookLogs);
    if (!Array.isArray(items)) return [];
    const cleaned = items.filter((l) => l && !DEMO_WEBHOOK_LOG_IDS.has(l.id));
    if (cleaned.length !== items.length) save(STORAGE_KEYS.WEBHOOK_LOGS, cleaned);
    return cleaned;
  },
  setWebhookLogs: (logs: WebhookLog[]) => save(STORAGE_KEYS.WEBHOOK_LOGS, logs),

  getWordPressConfig: (): WordPressConfig => {
    const cfg = load<WordPressConfig>(STORAGE_KEYS.WP_CONFIG, initialWordPressConfig);
    if (cfg?.siteUrl === 'https://enterprise-store.wp-telepulse.com') {
      save(STORAGE_KEYS.WP_CONFIG, initialWordPressConfig);
      return initialWordPressConfig;
    }
    return cfg;
  },
  setWordPressConfig: (cfg: WordPressConfig) => save(STORAGE_KEYS.WP_CONFIG, cfg),

  getGoogleSync: (): GoogleContactsSync => {
    const cfg = load<GoogleContactsSync>(STORAGE_KEYS.GOOGLE_SYNC, initialGoogleSync);
    if (cfg?.accountEmail === 'growth-team@telepulse.enterprise') {
      save(STORAGE_KEYS.GOOGLE_SYNC, initialGoogleSync);
      return initialGoogleSync;
    }
    return cfg;
  },
  setGoogleSync: (sync: GoogleContactsSync) => save(STORAGE_KEYS.GOOGLE_SYNC, sync),

  getBotConfig: (): TelegramBotConfig => {
    const cfg = load<TelegramBotConfig>(STORAGE_KEYS.BOT_CONFIG, initialBotConfig);
    if (cfg.botToken === '7391029481:AAFj90_KlmNopQrsTuvWxyz1234567890') {
      return initialBotConfig;
    }
    return cfg;
  },
  setBotConfig: (cfg: TelegramBotConfig) => save(STORAGE_KEYS.BOT_CONFIG, cfg),

  getMTProtoConfig: (): MTProtoConfig => {
    const cfg = load<MTProtoConfig>(STORAGE_KEYS.MTPROTO_CONFIG, initialMTProtoConfig);
    if (cfg.apiId === '29841024' || cfg.apiId === '37979808') {
      return initialMTProtoConfig;
    }
    return cfg;
  },
  setMTProtoConfig: (cfg: MTProtoConfig) => save(STORAGE_KEYS.MTPROTO_CONFIG, cfg),

  getUserbotSessions: (): UserbotSession[] => load(STORAGE_KEYS.USERBOT_SESSIONS, initialUserbotSessions),
  setUserbotSessions: (sessions: UserbotSession[]) => save(STORAGE_KEYS.USERBOT_SESSIONS, sessions),

  getAudienceLists: (): AudienceList[] => {
    const items = load<AudienceList[]>(STORAGE_KEYS.AUDIENCE_LISTS, initialAudienceLists);
    if (!Array.isArray(items)) return [];
    const cleaned = items.filter((a) => a && !DEMO_AUDIENCE_IDS.has(a.id));
    if (cleaned.length !== items.length) save(STORAGE_KEYS.AUDIENCE_LISTS, cleaned);
    return cleaned;
  },
  setAudienceLists: (lists: AudienceList[]) => save(STORAGE_KEYS.AUDIENCE_LISTS, lists),

  getCampaignBackups: (): CampaignBackupSnapshot[] => load(STORAGE_KEYS.CAMPAIGN_BACKUPS, initialCampaignBackups),
  setCampaignBackups: (backups: CampaignBackupSnapshot[]) => save(STORAGE_KEYS.CAMPAIGN_BACKUPS, backups),

  getCloudFiles: (): CloudFile[] => {
    const items = load<CloudFile[]>(STORAGE_KEYS.CLOUD_FILES, initialCloudFiles);
    if (!Array.isArray(items)) return [];
    const cleaned = items.filter((f) => f && !DEMO_FILE_IDS.has(f.id));
    if (cleaned.length !== items.length) save(STORAGE_KEYS.CLOUD_FILES, cleaned);
    return cleaned;
  },
  setCloudFiles: (files: CloudFile[]) => save(STORAGE_KEYS.CLOUD_FILES, files),

  getAuditLogs: (): AuditLog[] => {
    const items = load<AuditLog[]>(STORAGE_KEYS.AUDIT_LOGS, initialAuditLogs);
    if (!Array.isArray(items)) return [];
    const cleaned = items.filter((a) => a && !DEMO_AUDIT_IDS.has(a.id));
    if (cleaned.length !== items.length) save(STORAGE_KEYS.AUDIT_LOGS, cleaned);
    return cleaned;
  },
  setAuditLogs: (logs: AuditLog[]) => save(STORAGE_KEYS.AUDIT_LOGS, logs),
  removeAuditLogIds: (ids: string[]) => {
    const idSet = new Set(ids);
    const next = load<AuditLog[]>(STORAGE_KEYS.AUDIT_LOGS, initialAuditLogs).filter((l) => !idSet.has(l.id) && !DEMO_AUDIT_IDS.has(l.id));
    save(STORAGE_KEYS.AUDIT_LOGS, next);
    return next;
  },
  clearAuditLogs: () => {
    save(STORAGE_KEYS.AUDIT_LOGS, []);
    return [] as AuditLog[];
  },

  clearAppCache: () => {
    const preserve = new Set([
      'telepulse_auth_token',
      'telepulse_tab_auth_token_v1',
      'telepulse_audio_prefs_v1',
      'telepulse_appearance_prefs_v1',
      'telepulse_auto_cache_prefs_v1',
      'telepulse_notif_sound',
      'telepulse_notif_desktop',
      'telepulse_sidebar_width',
      'telepulse_module_width_pct',
      'telepulse_module_scale',
      STORAGE_KEYS.THEME,
      STORAGE_KEYS.LANG,
      STORAGE_KEYS.CURRENT_USER_ID,
    ]);
    try {
      const keys: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (k && !preserve.has(k)) keys.push(k);
      }
      for (const k of keys) {
        if (
          k.startsWith('telepulse_') ||
          k.startsWith('site_tr_') ||
          k.includes('cache')
        ) {
          localStorage.removeItem(k);
        }
      }
      // Preserve auth session token in sessionStorage when clearing cache
      const savedTabToken = sessionStorage.getItem('telepulse_tab_auth_token_v1');
      sessionStorage.clear();
      if (savedTabToken) {
        sessionStorage.setItem('telepulse_tab_auth_token_v1', savedTabToken);
      }
      if (typeof window !== 'undefined' && 'caches' in window) {
        void window.caches
          .keys()
          .then((names) => Promise.all(names.map((n) => window.caches.delete(n))))
          .catch(() => {});
      }
    } catch (e) {
      console.error('Cache clear error:', e);
    }
  },

  getUsers: (): UserAccount[] => {
    try {
      localStorage.removeItem(STORAGE_KEYS.USERS);
    } catch {}
    return initialUsers;
  },
  setUsers: (_users: UserAccount[]) => {
    try {
      localStorage.removeItem(STORAGE_KEYS.USERS);
    } catch {}
  },

  getIsLoggedIn: (): boolean => false,
  setIsLoggedIn: (_val: boolean) => {
    try {
      localStorage.removeItem(STORAGE_KEYS.IS_LOGGED_IN);
    } catch {}
  },

  getCurrentUserId: (): string => load(STORAGE_KEYS.CURRENT_USER_ID, 'usr_admin'),
  setCurrentUserId: (id: string) => save(STORAGE_KEYS.CURRENT_USER_ID, id),

  getTheme: (): 'dark' | 'light' => load(STORAGE_KEYS.THEME, 'dark'),
  setTheme: (theme: 'dark' | 'light') => save(STORAGE_KEYS.THEME, theme),

  getLanguage: (): string => load(STORAGE_KEYS.LANG, 'en'),
  setLanguage: (lang: string) => save(STORAGE_KEYS.LANG, lang || 'en'),

  getModeratorRouting: (): ModeratorRoutingConfig => {
    const cfg = load<ModeratorRoutingConfig>(STORAGE_KEYS.MODERATOR_ROUTING, {
      enabled: true,
      mode: 'round_robin',
      defaultModeratorId: '',
      autoRouteNewContacts: true,
      autoRouteInboundMessages: true,
      lastRoundRobinIndex: 0,
    });
    if (cfg?.defaultModeratorId === 'usr_mod_1') {
      const cleaned: ModeratorRoutingConfig = {
        ...cfg,
        mode: cfg.mode === 'specific_moderator' ? 'round_robin' : cfg.mode,
        defaultModeratorId: '',
      };
      save(STORAGE_KEYS.MODERATOR_ROUTING, cleaned);
      return cleaned;
    }
    return cfg;
  },
  setModeratorRouting: (cfg: ModeratorRoutingConfig) => save(STORAGE_KEYS.MODERATOR_ROUTING, cfg),

  logAction: (action: string, entity: string, details: string, user: UserAccount) => {
    const logs = load<AuditLog[]>(STORAGE_KEYS.AUDIT_LOGS, initialAuditLogs).filter(
      (a) => a && !DEMO_AUDIT_IDS.has(a.id)
    );
    const newLog: AuditLog = {
      id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      userId: user.id,
      userName: user.name,
      action,
      entity,
      details,
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19),
      ipAddress: 'client-browser',
    };
    save(STORAGE_KEYS.AUDIT_LOGS, [newLog, ...logs.slice(0, 199)]);
  },
};

/**
 * RBAC Permission Checker (5-Role Matrix)
 * Super Admin: Full access across Website Settings, Team Creation (incl. Admin), Integrations, Operations, Live Chat, Chat History, Fullscreen Chat
 * Admin: Limited Website Settings (no root creds / audit wipes), Create Editor/Moderator/Member, Rules for Integrations, Control for Operations, Live Chat, Chat History, Fullscreen Chat
 * Editor: Assigned Platforms/Operations, Live Chat, Conditional Chat History (Permission), Fullscreen Chat
 * Moderator: Campaign, Contact Management, Filtering, Broadcast, Live Chat, Chat History, Fullscreen Chat
 * Member: Live Chat & Fullscreen Chat ONLY
 */
export type AppAction =
  | 'manage_users'
  | 'create_admin'
  | 'manage_webhooks'
  | 'manage_bot_gateway'
  | 'manage_wordpress_config'
  | 'create_campaign'
  | 'edit_contacts'
  | 'delete_contacts'
  | 'send_live_chat'
  | 'view_chat_history'
  | 'delete_chat_history'
  | 'delete_audit_logs'
  | 'assign_conversations'
  | 'run_phone_filter'
  | 'export_data'
  | 'upload_cloud_files'
  | 'view_analytics';

export function canPerform(
  roleOrUser: UserRole | { role: UserRole; permissions?: { chatHistory?: boolean } },
  action: AppAction
): boolean {
  const rawRole = typeof roleOrUser === 'string' ? roleOrUser : roleOrUser.role;
  const role = rawRole === ('viewer' as any) ? 'member' : rawRole;
  const perms = typeof roleOrUser === 'object' ? roleOrUser.permissions : undefined;

  if (role === 'super_admin') return true;

  if (role === 'admin') {
    return action !== 'create_admin' && action !== 'delete_audit_logs';
  }

  if (role === 'editor') {
    if (action === 'view_chat_history') return Boolean(perms?.chatHistory);
    return [
      'manage_webhooks',
      'manage_bot_gateway',
      'create_campaign',
      'edit_contacts',
      'send_live_chat',
      'run_phone_filter',
      'export_data',
    ].includes(action);
  }

  if (role === 'moderator') {
    return [
      'create_campaign',
      'edit_contacts',
      'send_live_chat',
      'view_chat_history',
      'run_phone_filter',
      'export_data',
    ].includes(action);
  }

  if (role === 'member') {
    return action === 'send_live_chat';
  }

  return false;
}
