import React, { useMemo, useState } from 'react';
import {
  Search,
  Upload,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  FileSpreadsheet,
  FileText,
  UserPlus,
  RefreshCw,
  Copy,
  Check,
  Sparkles,
  Globe,
  Users,
  Radio,
  ShieldCheck,
  Phone,
  AtSign,
  Send,
  Hash,
  MessageSquare,
  MapPin,
  Mail,
  Layers,
  ExternalLink,
  KeyRound,
  SlidersHorizontal,
  Trash2,
  Eye,
  EyeOff,
  Lock,
  Zap,
  Link2,
  Activity,
  RotateCcw,
  LayoutGrid,
  List,
  BookOpen,
} from 'lucide-react';
import { ContactAvatar } from './ContactAvatar';
import { GlobalPhoneDirectoryView } from './GlobalPhoneDirectoryView';
import { BatchSizeSelector } from './BatchSizeSelector';
import { signInWithPopup } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';
import {
  ChannelScrapeResponse,
  Contact,
  ExtractedPlatformContact,
  ExtractorPlatformCategory,
  MessagingPlatform,
  ScrapedTelegramMember,
  TelegramDialogSummary,
  TelegramLookupResult,
  TelethonQueuedTarget,
  UserAccount,
  UserbotSession,
} from '../types';
import { PlatformLogo, getPlatformMeta } from './PlatformBadge';
import {
  COUNTRY_DIAL_CODES,
  batchFilterPhoneNumbers,
  batchFilterWithMTProto,
  exportMultiSheetExcel,
  exportToCSV,
  exportToExcel,
  fetchMtprotoDialogs,
  getSavedDefaultCountryCode,
  identifyTelegramUsernames,
  parseUploadedSpreadsheet,
  saveDefaultCountryCode,
  scrapeTelegramChannelOrGroup,
  sendMTProtoDirectMessage,
} from '../services/telegramService';
import { SupportedLanguage } from '../translations';
import {
  canUseIntegrationPlatform,
  getEffectiveAssignedPlatforms,
  getOperationalAccess,
} from '../utils/rbac';

interface PhoneFilterViewProps {
  currentUser: UserAccount;
  authToken?: string | null;
  contacts?: Contact[];
  lang: SupportedLanguage;
  userbotSessions?: UserbotSession[];
  onAddContactsToCrm: (newContacts: Partial<Contact>[]) => string[] | void;
  onOpenGoogleSync: () => void;
  onNavigateToBroadcast?: () => void;
  onSendContactsToBroadcast?: (payload: {
    contacts: Partial<Contact>[];
    preferredPlatform?: MessagingPlatform | 'all';
    sourceLabel: string;
  }) => void;
  onStartChatAndNavigate?: (payload: {
    target: string;
    name?: string;
    defaultCountryCode?: string;
    sessionId?: string;
    platform?: MessagingPlatform;
    existingContactId?: string;
  }) => Promise<{ ok: boolean; contact?: Contact; error?: string }>;
  onSendToTelethonEngine?: (targets: TelethonQueuedTarget[]) => void;
  onSendBroadcastToScraped?: (payload: {
    campaignName: string;
    messageText: string;
    groupTag?: string;
    minDelaySeconds: number;
    maxDelaySeconds: number;
    sessionId?: string;
    recipients: Partial<Contact>[];
  }) => Promise<void> | void;
}

const ALL_PLATFORMS: MessagingPlatform[] = [
  'telegram',
  'whatsapp',
  'viber',
  'instagram',
  'messenger',
  'tiktok',
  'snapchat',
  'textnow',
  'google_voice',
  'sms',
];

const ORGANIZED_PLATFORM_SEQUENCE: Array<{
  id: ExtractorPlatformCategory;
  label: string;
  crmPlatform: MessagingPlatform;
  badgePlatform: MessagingPlatform | 'email' | 'facebook';
}> = [
  { id: 'telegram', label: 'Telegram', crmPlatform: 'telegram', badgePlatform: 'telegram' },
  { id: 'whatsapp', label: 'WhatsApp', crmPlatform: 'whatsapp', badgePlatform: 'whatsapp' },
  { id: 'viber', label: 'Viber', crmPlatform: 'viber', badgePlatform: 'viber' },
  { id: 'instagram', label: 'Instagram', crmPlatform: 'instagram', badgePlatform: 'instagram' },
  { id: 'facebook', label: 'Facebook', crmPlatform: 'messenger', badgePlatform: 'facebook' },
  { id: 'tiktok', label: 'TikTok', crmPlatform: 'tiktok', badgePlatform: 'tiktok' },
  { id: 'snapchat', label: 'Snapchat', crmPlatform: 'snapchat', badgePlatform: 'snapchat' },
  { id: 'email', label: 'Email', crmPlatform: 'whatsapp', badgePlatform: 'email' },
];

const PLATFORM_ORDER_INDEX: Record<ExtractorPlatformCategory, number> = {
  telegram: 0,
  whatsapp: 1,
  viber: 2,
  instagram: 3,
  facebook: 4,
  tiktok: 5,
  snapchat: 6,
  email: 7,
};

const resolveCategoryPlatform = (c: ExtractedPlatformContact): ExtractorPlatformCategory => {
  if (c.categoryPlatform && c.categoryPlatform in PLATFORM_ORDER_INDEX) {
    return c.categoryPlatform;
  }
  if (c.platform === 'email') return 'email';
  if (c.platform === 'messenger' || (c.platform as string) === 'facebook') return 'facebook';
  if (
    c.platform === 'whatsapp' ||
    c.platform === 'viber' ||
    c.platform === 'instagram' ||
    c.platform === 'tiktok' ||
    c.platform === 'snapchat'
  ) {
    return c.platform;
  }
  return 'telegram';
};

interface ExtractorBarMargins {
  marginTop: number;
  marginBottom: number;
  marginX: number;
  barGap: number;
  barPadding: number;
}

const EXTRACTOR_MARGINS_STORAGE_KEY = 'telepulse_extractor_bar_margins_v1';
const DEFAULT_BAR_MARGINS: ExtractorBarMargins = {
  marginTop: 0,
  marginBottom: 16,
  marginX: 0,
  barGap: 18,
  barPadding: 18,
};

const ACTIVITY_LABELS: Record<ScrapedTelegramMember['activityStatus'], string> = {
  online: 'Online Now',
  recently: 'Recently Active',
  last_week: 'Last Week',
  last_month: 'Last Month',
  offline: 'Offline / Long Ago',
  hidden: 'Hidden / Unknown',
};

export const PhoneFilterView: React.FC<PhoneFilterViewProps> = ({
  currentUser,
  authToken,
  contacts = [],
  userbotSessions = [],
  onAddContactsToCrm,
  onOpenGoogleSync,
  onNavigateToBroadcast,
  onSendContactsToBroadcast,
  onStartChatAndNavigate,
  onSendToTelethonEngine,
  onSendBroadcastToScraped,
}) => {
  const [barMargins, setBarMargins] = useState<ExtractorBarMargins>(() => {
    try {
      const saved = localStorage.getItem(EXTRACTOR_MARGINS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          marginTop: Number.isFinite(Number(parsed?.marginTop)) ? Number(parsed.marginTop) : DEFAULT_BAR_MARGINS.marginTop,
          marginBottom: Number.isFinite(Number(parsed?.marginBottom)) ? Number(parsed.marginBottom) : DEFAULT_BAR_MARGINS.marginBottom,
          marginX: Number.isFinite(Number(parsed?.marginX)) ? Number(parsed.marginX) : DEFAULT_BAR_MARGINS.marginX,
          barGap: Number.isFinite(Number(parsed?.barGap)) ? Math.max(4, Number(parsed.barGap)) : DEFAULT_BAR_MARGINS.barGap,
          barPadding: Number.isFinite(Number(parsed?.barPadding)) ? Math.max(8, Number(parsed.barPadding)) : DEFAULT_BAR_MARGINS.barPadding,
        };
      }
    } catch {}
    return DEFAULT_BAR_MARGINS;
  });
  const [showMarginControls, setShowMarginControls] = useState<boolean>(false);

  React.useEffect(() => {
    try {
      localStorage.setItem(EXTRACTOR_MARGINS_STORAGE_KEY, JSON.stringify(barMargins));
    } catch {}
  }, [barMargins]);

  const operationalAccess = getOperationalAccess(currentUser);
  const allowedPlatforms = useMemo<MessagingPlatform[]>(
    () =>
      operationalAccess === 'assigned'
        ? getEffectiveAssignedPlatforms(currentUser)
        : [...ALL_PLATFORMS],
    [currentUser, operationalAccess]
  );
  const canUseTelegram =
    operationalAccess !== 'assigned' || canUseIntegrationPlatform(currentUser, 'telegram');

  const [viewTab, setViewTab] = useState<
    'platform_extractor' | 'google_maps' | 'phone_checker' | 'channel_scraper' | 'global_directory'
  >('platform_extractor');

  // Multi-Platform Contact Extractor State
  const [selectedPlatforms, setSelectedPlatforms] = useState<MessagingPlatform[]>(() => [...allowedPlatforms]);
  const [extractRawInput, setExtractRawInput] = useState<string>('');
  const [extractIncludeCrm, setExtractIncludeCrm] = useState<boolean>(true);
  const [extractIncludeLiveTg, setExtractIncludeLiveTg] = useState<boolean>(canUseTelegram);
  const [extractUploadedRows, setExtractUploadedRows] = useState<Record<string, any>[]>([]);
  const [isExtractingPlatforms, setIsExtractingPlatforms] = useState<boolean>(false);
  const [platformExtractError, setPlatformExtractError] = useState<string | null>(null);
  const [extractedContacts, setExtractedContacts] = useState<ExtractedPlatformContact[]>([]);
  const [selectedExtractedIds, setSelectedExtractedIds] = useState<string[]>([]);
  const [extractedPlatformFilter, setExtractedPlatformFilter] = useState<'all' | MessagingPlatform>('all');
  const [extractedFieldFilter, setExtractedFieldFilter] = useState<'all' | 'phone' | 'email' | 'username' | 'id'>('all');
  const [extractedSearch, setExtractedSearch] = useState<string>('');
  const [extractedDisplayMode, setExtractedDisplayMode] = useState<'categorized' | 'flat'>('categorized');
  const [extractedSavedMsg, setExtractedSavedMsg] = useState<string | null>(null);

  // Google Maps Places Contact Extractor State
  const [mapsQuery, setMapsQuery] = useState<string>('');
  const [mapsLocation, setMapsLocation] = useState<string>('');
  const [mapsRegionCode, setMapsRegionCode] = useState<string>('');
  const [mapsMaxResults, setMapsMaxResults] = useState<number>(250);
  const [mapsWorldwideSweep, setMapsWorldwideSweep] = useState<boolean>(true);
  const [mapsScrapeWebsites, setMapsScrapeWebsites] = useState<boolean>(true);
  const [mapsRegionsSearched, setMapsRegionsSearched] = useState<string[]>([]);
  const [mapsApiConfigured, setMapsApiConfigured] = useState<boolean | null>(() =>
    Boolean(String((import.meta as any).env?.VITE_GOOGLE_MAPS_API_KEY || '').trim()) ? true : null
  );
  const [mapsStatusLoading, setMapsStatusLoading] = useState<boolean>(false);
  const [mapsConnections, setMapsConnections] = useState<
    Array<{
      id: string;
      label: string;
      email: string;
      provider: string;
      sourceMode: 'google_maps_api' | 'gmail_directory' | 'other_credentials';
      maskedKey: string;
      hasApiKey: boolean;
      status: 'connected' | 'error' | 'quota_exceeded';
      isActive: boolean;
      removable: boolean;
      lastError?: string;
      lastLatencyMs?: number;
      connectedAt: string;
      lastVerifiedAt?: string;
      connectedBy?: string;
    }>
  >([]);
  const [mapsConfigStatus, setMapsConfigStatus] = useState<{
    configured: boolean;
    envConfigured: boolean;
    customKeyConfigured: boolean;
    customKeyMask: string;
    gmailConfigured: boolean;
    gmailEmail: string;
    gmailAuthMode: 'google_oauth' | 'app_password' | null;
    otherCredentialConfigured: boolean;
    otherCredentialProvider: string;
    otherCredentialIdentifier: string;
    preferredSource: 'google_maps_api' | 'gmail_directory' | 'other_credentials';
    activeConnectionId?: string;
    activeConnectionLabel?: string;
    anyMethodReady: boolean;
  } | null>(null);
  const [showMapsConfigPanel, setShowMapsConfigPanel] = useState<boolean>(false);
  const [mapsConfigTab, setMapsConfigTab] = useState<'email_connect' | 'api_key' | 'other'>('email_connect');
  const [mapsSourceMode, setMapsSourceMode] = useState<'auto' | 'google_maps_api' | 'gmail_directory' | 'other_credentials'>('auto');
  const [connectEmailInput, setConnectEmailInput] = useState<string>(() => currentUser?.email || '');
  const [connectPasswordInput, setConnectPasswordInput] = useState<string>('');
  const [showConnectPassword, setShowConnectPassword] = useState<boolean>(false);
  const [connectOptionalApiKeyInput, setConnectOptionalApiKeyInput] = useState<string>('');
  const [customMapsKeyInput, setCustomMapsKeyInput] = useState<string>('');
  const [showCustomMapsKey, setShowCustomMapsKey] = useState<boolean>(false);
  const [otherProviderInput, setOtherProviderInput] = useState<string>('Custom Directory / API');
  const [otherIdentifierInput, setOtherIdentifierInput] = useState<string>('');
  const [otherSecretInput, setOtherSecretInput] = useState<string>('');
  const [isSavingMapsConfig, setIsSavingMapsConfig] = useState<boolean>(false);
  const [testingConnectionId, setTestingConnectionId] = useState<string | null>(null);
  const [mapsConfigMsg, setMapsConfigMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isExtractingMaps, setIsExtractingMaps] = useState<boolean>(false);
  const [mapsError, setMapsError] = useState<string | null>(null);
  const [mapsNeedsApiKey, setMapsNeedsApiKey] = useState<boolean>(false);
  const [mapsContacts, setMapsContacts] = useState<ExtractedPlatformContact[]>([]);
  const [selectedMapsIds, setSelectedMapsIds] = useState<string[]>([]);
  const [mapsFieldFilter, setMapsFieldFilter] = useState<'all' | 'phone' | 'email' | 'username' | 'id'>('all');
  const [mapsPlatformFilter, setMapsPlatformFilter] = useState<'all' | ExtractorPlatformCategory>('all');
  const [mapsDisplayMode, setMapsDisplayMode] = useState<'categorized' | 'flat'>('categorized');
  const [mapsCheckTelegram, setMapsCheckTelegram] = useState<boolean>(canUseTelegram);
  const [mapsDeepSearch, setMapsDeepSearch] = useState<boolean>(true);
  const [filterBatchSize, setFilterBatchSize] = useState<number>(100);

  React.useEffect(() => {
    if (!canUseTelegram && (viewTab === 'phone_checker' || viewTab === 'channel_scraper')) {
      setViewTab('platform_extractor');
    }
    if (!canUseTelegram && extractIncludeLiveTg) {
      setExtractIncludeLiveTg(false);
    }
    if (!canUseTelegram && mapsCheckTelegram) {
      setMapsCheckTelegram(false);
    }
  }, [canUseTelegram, viewTab, extractIncludeLiveTg, mapsCheckTelegram]);

  React.useEffect(() => {
    setSelectedPlatforms((prev) => {
      const next = prev.filter((p) => allowedPlatforms.includes(p));
      if (next.length > 0) return next;
      return [...allowedPlatforms];
    });
    if (extractedPlatformFilter !== 'all' && !allowedPlatforms.includes(extractedPlatformFilter)) {
      setExtractedPlatformFilter('all');
    }
  }, [allowedPlatforms, extractedPlatformFilter]);
  const [mapsSearch, setMapsSearch] = useState<string>('');
  const [mapsSavedMsg, setMapsSavedMsg] = useState<string | null>(null);
  const [startingChatRowId, setStartingChatRowId] = useState<string | null>(null);

  // Phone Filter & Checker State
  const [defaultCountryCode, setDefaultCountryCode] = useState<string>(() =>
    getSavedDefaultCountryCode()
  );
  const [rawInput, setRawInput] = useState<string>(
    `01712345678\n+1 (415) 555-2671\n+33 6 12 34 56 78\n+49 152 01234567\n+971 50 123 4567\n+44 7911 123456\n+81 90 1234 5678\n555-NOT-VALID`
  );
  const [isProcessing, setIsProcessing] = useState(false);
  const [results, setResults] = useState<TelegramLookupResult[]>([]);
  const [activeFilter, setActiveFilter] = useState<
    'all' | 'telegram' | 'with_username' | 'unregistered' | 'unverified' | 'invalid'
  >('all');
  const [selectedFormattedNumbers, setSelectedFormattedNumbers] = useState<string[]>([]);
  const [onlyActiveWithUsername, setOnlyActiveWithUsername] = useState<boolean>(true);
  const [isIdentifyingUsernames, setIsIdentifyingUsernames] = useState(false);
  const [usernameStatusMsg, setUsernameStatusMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [addedSuccess, setAddedSuccess] = useState(false);
  const [useMTProtoEngine, setUseMTProtoEngine] = useState(true);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Channel & Group Scraper State
  const [selectedSessionId, setSelectedSessionId] = useState<string>('');
  const [targetChannel, setTargetChannel] = useState<string>('');
  const [scrapeMode, setScrapeMode] = useState<
    'auto' | 'deep_search' | 'participants' | 'recent_senders'
  >('auto');
  const [scrapeFilter, setScrapeFilter] = useState<'all' | 'admins' | 'search'>('all');
  const [scrapeSearchKeyword, setScrapeSearchKeyword] = useState<string>('');
  const [scrapeLimit, setScrapeLimit] = useState<number>(200);
  const [excludeBots, setExcludeBots] = useState<boolean>(true);
  const [excludeDeleted, setExcludeDeleted] = useState<boolean>(true);
  const [onlyWithUsernameOrPhone, setOnlyWithUsernameOrPhone] = useState<boolean>(false);
  const [autoJoinPublic, setAutoJoinPublic] = useState<boolean>(false);

  const [isLoadingDialogs, setIsLoadingDialogs] = useState<boolean>(false);
  const [dialogs, setDialogs] = useState<TelegramDialogSummary[]>([]);
  const [dialogSearch, setDialogSearch] = useState<string>('');
  const [dialogsLoadedSessionLabel, setDialogsLoadedSessionLabel] = useState<string>('');

  const [isScraping, setIsScraping] = useState<boolean>(false);
  const [scrapeError, setScrapeError] = useState<string | null>(null);
  const [scrapeResponse, setScrapeResponse] = useState<ChannelScrapeResponse | null>(null);
  const [selectedScrapedUids, setSelectedScrapedUids] = useState<string[]>([]);
  const [onlyScrapedWithUsername, setOnlyScrapedWithUsername] = useState<boolean>(true);
  const [memberFilterTab, setMemberFilterTab] = useState<
    'all' | 'username' | 'phone' | 'recent' | 'admins'
  >('all');
  const [memberTableSearch, setMemberTableSearch] = useState<string>('');
  const [copiedUsernames, setCopiedUsernames] = useState<boolean>(false);
  const [addedScrapedSuccess, setAddedScrapedSuccess] = useState<boolean>(false);

  // Direct / Bulk Messaging to Scraped Members State
  const [showBulkComposer, setShowBulkComposer] = useState<boolean>(false);
  const [bulkMessageText, setBulkMessageText] = useState<string>(
    'Hello {{name}}, thanks for connecting on Telegram!'
  );
  const [bulkMinDelay, setBulkMinDelay] = useState<number>(4);
  const [bulkMaxDelay, setBulkMaxDelay] = useState<number>(8);
  const [isDispatchingBulk, setIsDispatchingBulk] = useState<boolean>(false);
  const [bulkDispatchFeedback, setBulkDispatchFeedback] = useState<string | null>(null);

  const [dmTargetMember, setDmTargetMember] = useState<ScrapedTelegramMember | null>(null);
  const [dmText, setDmText] = useState<string>('');
  const [isSendingDm, setIsSendingDm] = useState<boolean>(false);
  const [dmFeedback, setDmFeedback] = useState<string | null>(null);

  const activeUserbotSessions = useMemo(
    () => userbotSessions.filter((u) => u.healthStatus === 'active' || u.isConnected),
    [userbotSessions]
  );

  // Auto-populate CRM Contacts across selected platforms so users see & search contacts immediately
  const crmBaselineContacts = useMemo<ExtractedPlatformContact[]>(() => {
    if (!extractIncludeCrm) return [];
    const platSet = new Set(selectedPlatforms);
    return contacts
      .filter((c) => !c.isArchived && platSet.has((c.platform || 'telegram') as MessagingPlatform))
      .map((c) => {
        const plat = (c.platform || 'telegram') as MessagingPlatform;
        const uname =
          c.telegramUsername ||
          (c.customFields?.username ? String(c.customFields.username).replace(/^@+/, '') : '');
        const platId =
          c.telegramUid ||
          (c.customFields?.platformId ? String(c.customFields.platformId) : '');
        const cleanPhone =
          c.phoneNumber && !c.phoneNumber.includes(':') ? c.phoneNumber : '';
        return {
          id: `crm_${c.id}`,
          platform: plat,
          name: c.name,
          phoneNumber: cleanPhone,
          email: c.email || '',
          username: uname,
          platformId: platId,
          source: `CRM (${c.id})`,
          status:
            c.channelStatus === 'inactive' || c.telegramStatus === 'inactive'
              ? 'inactive'
              : c.channelStatus === 'active' || c.telegramStatus === 'active'
              ? 'active'
              : 'unverified',
          notes: c.notes,
        };
      });
  }, [contacts, selectedPlatforms, extractIncludeCrm]);

  const activeExtractedSourceList =
    extractedContacts.length > 0 ? extractedContacts : crmBaselineContacts;

  const avatarByLookupKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of contacts) {
      if (!c.avatarUrl) continue;
      if (c.id) map.set(`id:${c.id}`, c.avatarUrl);
      const digits = String(c.phoneNumber || '').replace(/\D/g, '');
      if (digits.length >= 7) map.set(`ph:${digits.slice(-8)}`, c.avatarUrl);
      const u = String(c.telegramUsername || '').replace(/^@+/, '').trim().toLowerCase();
      if (u) map.set(`un:${u}`, c.avatarUrl);
      const em = String(c.email || '').trim().toLowerCase();
      if (em) map.set(`em:${em}`, c.avatarUrl);
      const uid = String(c.telegramUid || '').replace(/^(telegram|tg|whatsapp|viber|instagram|messenger|tiktok|snapchat)_/i, '').trim();
      if (uid) map.set(`uid:${uid}`, c.avatarUrl);
    }
    return map;
  }, [contacts]);

  const resolveExtractedAvatar = (row: { id: string; phoneNumber?: string; username?: string; email?: string; platformId?: string }): string | undefined => {
    if (avatarByLookupKey.size === 0) return undefined;
    const byId = avatarByLookupKey.get(`id:${row.id}`);
    if (byId) return byId;
    const digits = String(row.phoneNumber || '').replace(/\D/g, '');
    if (digits.length >= 7) {
      const byPh = avatarByLookupKey.get(`ph:${digits.slice(-8)}`);
      if (byPh) return byPh;
    }
    const u = String(row.username || '').replace(/^@+/, '').trim().toLowerCase();
    if (u) {
      const byUn = avatarByLookupKey.get(`un:${u}`);
      if (byUn) return byUn;
    }
    const em = String(row.email || '').trim().toLowerCase();
    if (em) {
      const byEm = avatarByLookupKey.get(`em:${em}`);
      if (byEm) return byEm;
    }
    const uid = String(row.platformId || '').replace(/^(telegram|tg|whatsapp|viber|instagram|messenger|tiktok|snapchat)_/i, '').trim();
    if (uid) {
      const byUid = avatarByLookupKey.get(`uid:${uid}`);
      if (byUid) return byUid;
    }
    return undefined;
  };

  // Multi-Platform & Google Maps Filtering Helpers
  const filteredExtractedContacts = useMemo(() => {
    const q = extractedSearch.trim().toLowerCase();
    return activeExtractedSourceList
      .filter((c) => {
        if (extractedPlatformFilter !== 'all' && c.platform !== extractedPlatformFilter) return false;
        if (extractedFieldFilter === 'phone' && !c.phoneNumber) return false;
        if (extractedFieldFilter === 'email' && !c.email) return false;
        if (extractedFieldFilter === 'username' && !c.username) return false;
        if (extractedFieldFilter === 'id' && !c.platformId) return false;
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          c.phoneNumber.toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q) ||
          c.username.toLowerCase().includes(q) ||
          c.platformId.toLowerCase().includes(q) ||
          c.platform.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => PLATFORM_ORDER_INDEX[resolveCategoryPlatform(a)] - PLATFORM_ORDER_INDEX[resolveCategoryPlatform(b)]);
  }, [activeExtractedSourceList, extractedPlatformFilter, extractedFieldFilter, extractedSearch]);

  const mapsBaseFilteredContacts = useMemo(() => {
    const q = mapsSearch.trim().toLowerCase();
    return mapsContacts.filter((c) => {
      if (mapsFieldFilter === 'phone' && !c.phoneNumber) return false;
      if (mapsFieldFilter === 'email' && !c.email) return false;
      if (mapsFieldFilter === 'username' && !c.username) return false;
      if (mapsFieldFilter === 'id' && !c.platformId) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.phoneNumber.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.username.toLowerCase().includes(q) ||
        c.platformId.toLowerCase().includes(q) ||
        (c.address || '').toLowerCase().includes(q) ||
        resolveCategoryPlatform(c).includes(q)
      );
    });
  }, [mapsContacts, mapsFieldFilter, mapsSearch]);

  const mapsPlatformCounts = useMemo(() => {
    const counts: Record<ExtractorPlatformCategory, number> = {
      telegram: 0,
      whatsapp: 0,
      viber: 0,
      instagram: 0,
      facebook: 0,
      tiktok: 0,
      snapchat: 0,
      email: 0,
    };
    for (const c of mapsBaseFilteredContacts) {
      const cat = resolveCategoryPlatform(c);
      counts[cat] = (counts[cat] || 0) + 1;
    }
    return counts;
  }, [mapsBaseFilteredContacts]);

  const filteredMapsContacts = useMemo(() => {
    return mapsBaseFilteredContacts
      .filter((c) => {
        if (mapsPlatformFilter !== 'all' && resolveCategoryPlatform(c) !== mapsPlatformFilter) return false;
        return true;
      })
      .sort((a, b) => PLATFORM_ORDER_INDEX[resolveCategoryPlatform(a)] - PLATFORM_ORDER_INDEX[resolveCategoryPlatform(b)]);
  }, [mapsBaseFilteredContacts, mapsPlatformFilter]);

  const mapsContactsByPlatform = useMemo(() => {
    return ORGANIZED_PLATFORM_SEQUENCE.map((plat) => ({
      ...plat,
      items: filteredMapsContacts.filter((c) => resolveCategoryPlatform(c) === plat.id),
    })).filter((group) => {
      if (mapsPlatformFilter !== 'all') return group.id === mapsPlatformFilter;
      return group.items.length > 0;
    });
  }, [filteredMapsContacts, mapsPlatformFilter]);

  const extractedContactsByPlatform = useMemo(() => {
    const seq: Array<{ id: MessagingPlatform; label: string; items: ExtractedPlatformContact[] }> = allowedPlatforms.map(
      (plat) => ({
        id: plat,
        label: getPlatformMeta(plat).name,
        items: filteredExtractedContacts.filter((c) => c.platform === plat),
      })
    );
    return seq.filter((group) => {
      if (extractedPlatformFilter !== 'all') return group.id === extractedPlatformFilter;
      return group.items.length > 0;
    });
  }, [filteredExtractedContacts, extractedPlatformFilter, allowedPlatforms]);

  const handleTogglePlatformSelection = (platform: MessagingPlatform) => {
    setSelectedPlatforms((prev) =>
      prev.includes(platform) ? prev.filter((p) => p !== platform) : [...prev, platform]
    );
  };

  const handleExtractFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPlatformExtractError(null);
    try {
      const rows = await parseUploadedSpreadsheet(file);
      setExtractUploadedRows(rows);
      setExtractedSavedMsg(`Loaded ${rows.length} spreadsheet row(s) from "${file.name}". Click "Extract & Filter Contacts" to process.`);
    } catch (err: any) {
      setPlatformExtractError(err?.message || 'Failed to parse spreadsheet file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleRunPlatformExtract = async () => {
    if (selectedPlatforms.length === 0) {
      setPlatformExtractError('Select at least one messaging platform to extract contacts.');
      return;
    }
    setPlatformExtractError(null);
    setExtractedSavedMsg(null);
    setIsExtractingPlatforms(true);
    try {
      const res = await fetch('/api/filtering/extract-contacts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          platforms: selectedPlatforms,
          rawText: extractRawInput,
          rows: extractUploadedRows,
          defaultCountryCode: defaultCountryCode || '+1',
          includeCrm: extractIncludeCrm,
          includeTelegramLive: extractIncludeLiveTg,
          sessionId: selectedSessionId || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setPlatformExtractError(data?.error || 'Could not extract multi-platform contacts.');
        return;
      }
      const list: ExtractedPlatformContact[] = Array.isArray(data.contacts) ? data.contacts : [];
      setExtractedContacts(list);
      setSelectedExtractedIds(list.map((item) => item.id));
      if (list.length === 0) {
        setPlatformExtractError('No matching phone numbers, emails, usernames, or IDs found. Paste contact lines, upload an Excel/CSV sheet, or enable CRM contacts.');
      }
    } catch (err: any) {
      setPlatformExtractError(err?.message || 'Network error while extracting contacts.');
    } finally {
      setIsExtractingPlatforms(false);
    }
  };

  const hasBundledClientMapsKey = Boolean(String((import.meta as any).env?.VITE_GOOGLE_MAPS_API_KEY || '').trim());

  const applyMapsStatusPayload = (data: any) => {
    if (!data || typeof data !== 'object') return;
    const isKeyConfigured = Boolean(data.configured) || hasBundledClientMapsKey;
    setMapsApiConfigured(isKeyConfigured);
    setMapsConnections(Array.isArray(data.connections) ? data.connections : []);
    setMapsConfigStatus({
      configured: isKeyConfigured,
      envConfigured: Boolean(data.envConfigured) || hasBundledClientMapsKey,
      customKeyConfigured: Boolean(data.customKeyConfigured),
      customKeyMask: String(data.customKeyMask || ''),
      gmailConfigured: Boolean(data.gmailConfigured),
      gmailEmail: String(data.gmailEmail || ''),
      gmailAuthMode: data.gmailAuthMode || null,
      otherCredentialConfigured: Boolean(data.otherCredentialConfigured),
      otherCredentialProvider: String(data.otherCredentialProvider || ''),
      otherCredentialIdentifier: String(data.otherCredentialIdentifier || ''),
      preferredSource:
        data.preferredSource === 'gmail_directory' || data.preferredSource === 'other_credentials'
          ? data.preferredSource
          : 'google_maps_api',
      activeConnectionId: typeof data.activeConnectionId === 'string' ? data.activeConnectionId : undefined,
      activeConnectionLabel: typeof data.activeConnectionLabel === 'string' ? data.activeConnectionLabel : undefined,
      anyMethodReady: Boolean(data.anyMethodReady) || hasBundledClientMapsKey,
    });
    if (data.gmailEmail && !connectEmailInput) {
      setConnectEmailInput(String(data.gmailEmail));
    }
    if (data.otherCredentialIdentifier && !otherIdentifierInput) {
      setOtherIdentifierInput(String(data.otherCredentialIdentifier));
    }
    if (data.otherCredentialProvider) {
      setOtherProviderInput(String(data.otherCredentialProvider));
    }
    if (data.preferredSource === 'gmail_directory' || data.preferredSource === 'other_credentials') {
      setMapsSourceMode((prev) => (prev === 'google_maps_api' && !isKeyConfigured ? 'auto' : prev));
    }
    if (!data.anyMethodReady && !hasBundledClientMapsKey) {
      setShowMapsConfigPanel(true);
    }
  };

  const refreshMapsStatus = React.useCallback(async () => {
    if (!authToken) return;
    setMapsStatusLoading(true);
    try {
      const r = await fetch('/api/maps/status', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (r.ok) {
        const data = await r.json().catch(() => null);
        if (data) applyMapsStatusPayload(data);
      }
    } catch {
      // keep existing state cleanly
    } finally {
      setMapsStatusLoading(false);
    }
  }, [authToken]);

  React.useEffect(() => {
    void refreshMapsStatus();
  }, [refreshMapsStatus, viewTab]);

  const handleConnectEmailPasswordMaps = async () => {
    const cleanEmail = connectEmailInput.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setMapsConfigMsg({ type: 'error', text: 'Enter a valid email address.' });
      return;
    }
    if (!connectPasswordInput || connectPasswordInput.trim().length < 4) {
      setMapsConfigMsg({ type: 'error', text: 'Enter your account password (minimum 4 characters).' });
      return;
    }
    setIsSavingMapsConfig(true);
    setMapsConfigMsg(null);
    try {
      const res = await fetch('/api/maps/connect-account', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          email: cleanEmail,
          password: connectPasswordInput,
          customApiKey: connectOptionalApiKeyInput.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 429 || data?.quotaExceeded) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      if (!res.ok || !data?.success) {
        setMapsConfigMsg({ type: 'error', text: data?.error || 'Could not connect email account to Google Maps API.' });
        return;
      }
      applyMapsStatusPayload(data);
      setConnectPasswordInput('');
      setConnectOptionalApiKeyInput('');
      setMapsNeedsApiKey(false);
      setMapsError(null);
      setMapsSourceMode('auto');
      setMapsConfigMsg({ type: 'success', text: data.message || 'Email verified and Google Maps API connected.' });
    } catch (err: any) {
      setMapsConfigMsg({ type: 'error', text: err?.message || 'Network error connecting Google Maps API.' });
    } finally {
      setIsSavingMapsConfig(false);
    }
  };

  const handleSaveMapsApiKey = async (skipVerify = false) => {
    const cleanKey = customMapsKeyInput.trim();
    if (!cleanKey) {
      setMapsConfigMsg({ type: 'error', text: 'Enter your Google Maps Platform API key first.' });
      return;
    }
    setIsSavingMapsConfig(true);
    setMapsConfigMsg(null);
    try {
      const res = await fetch('/api/maps/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ action: 'save_maps_key', apiKey: cleanKey, skipVerify }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 429 || data?.quotaExceeded) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      if (!res.ok || !data?.success) {
        setMapsConfigMsg({ type: 'error', text: data?.error || 'Could not save Google Maps API key.' });
        return;
      }
      applyMapsStatusPayload(data);
      setCustomMapsKeyInput('');
      setMapsNeedsApiKey(false);
      setMapsError(null);
      setMapsSourceMode('google_maps_api');
      setMapsConfigMsg({ type: 'success', text: data.message || 'Google Maps API key saved.' });
    } catch (err: any) {
      setMapsConfigMsg({ type: 'error', text: err?.message || 'Network error saving Maps API key.' });
    } finally {
      setIsSavingMapsConfig(false);
    }
  };

  const handleConnectGmailOAuthForMaps = async () => {
    setIsSavingMapsConfig(true);
    setMapsConfigMsg(null);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await cred.user.getIdToken();
      const res = await fetch('/api/maps/config/gmail-oauth', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ idToken }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setMapsConfigMsg({ type: 'error', text: data?.error || 'Could not verify Gmail OAuth account.' });
        return;
      }
      applyMapsStatusPayload(data);
      setMapsNeedsApiKey(false);
      setMapsError(null);
      setMapsSourceMode('auto');
      setMapsConfigMsg({ type: 'success', text: data.message || 'Gmail linked & Google Maps API connected.' });
    } catch (err: any) {
      const code = String(err?.code || '');
      const friendly =
        code === 'auth/popup-blocked' || code === 'auth/popup-closed-by-user'
          ? 'Google sign-in popup was blocked or closed. Use the "Email & Password" tab (or enter an App Password / Google Maps API Key) to connect without a popup.'
          : code === 'auth/unauthorized-domain'
          ? 'This preview domain is not whitelisted for Firebase Google OAuth popup. Please use the "Email & Password" tab or "Google Maps API Key" tab.'
          : err?.message || 'Gmail sign-in popup was closed or blocked.';
      setMapsConfigMsg({ type: 'error', text: friendly });
    } finally {
      setIsSavingMapsConfig(false);
    }
  };

  const handleSaveOtherCredentials = async () => {
    setIsSavingMapsConfig(true);
    setMapsConfigMsg(null);
    try {
      const res = await fetch('/api/maps/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          action: 'save_other_credentials',
          provider: otherProviderInput.trim(),
          identifier: otherIdentifierInput.trim(),
          secret: otherSecretInput,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setMapsConfigMsg({ type: 'error', text: data?.error || 'Could not save alternative credentials.' });
        return;
      }
      applyMapsStatusPayload(data);
      setOtherSecretInput('');
      setMapsNeedsApiKey(false);
      setMapsError(null);
      setMapsSourceMode('other_credentials');
      setMapsConfigMsg({ type: 'success', text: data.message || 'Alternative credentials saved.' });
    } catch (err: any) {
      setMapsConfigMsg({ type: 'error', text: err?.message || 'Network error saving alternative credentials.' });
    } finally {
      setIsSavingMapsConfig(false);
    }
  };

  const handleMapsConfigAction = async (payload: Record<string, any>) => {
    setIsSavingMapsConfig(true);
    setMapsConfigMsg(null);
    try {
      const res = await fetch('/api/maps/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setMapsConfigMsg({ type: 'error', text: data?.error || 'Failed updating configuration.' });
        return;
      }
      applyMapsStatusPayload(data);
      setMapsConfigMsg({ type: 'success', text: data.message || 'Updated configuration.' });
    } catch (err: any) {
      setMapsConfigMsg({ type: 'error', text: err?.message || 'Network error.' });
    } finally {
      setIsSavingMapsConfig(false);
    }
  };

  const handleActivateMapsConnection = async (connId: string) => {
    setIsSavingMapsConfig(true);
    setMapsConfigMsg(null);
    try {
      const res = await fetch(`/api/maps/connections/${encodeURIComponent(connId)}/activate`, {
        method: 'POST',
        headers: {
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setMapsConfigMsg({ type: 'error', text: data?.error || 'Failed activating Maps connection.' });
        return;
      }
      applyMapsStatusPayload(data);
      setMapsSourceMode('auto');
      setMapsConfigMsg({ type: 'success', text: data.message || 'Active Maps connection switched.' });
    } catch (err: any) {
      setMapsConfigMsg({ type: 'error', text: err?.message || 'Network error activating connection.' });
    } finally {
      setIsSavingMapsConfig(false);
    }
  };

  const handleTestMapsConnection = async (connId: string) => {
    setTestingConnectionId(connId);
    setMapsConfigMsg(null);
    try {
      const res = await fetch(`/api/maps/connections/${encodeURIComponent(connId)}/test`, {
        method: 'POST',
        headers: {
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
      });
      const data = await res.json().catch(() => null);
      if (res.status === 429 || data?.quotaExceeded) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      if (data?.connections) {
        applyMapsStatusPayload(data);
      }
      if (!res.ok || !data?.success) {
        setMapsConfigMsg({ type: 'error', text: data?.error || 'Maps connection test failed.' });
        return;
      }
      setMapsConfigMsg({ type: 'success', text: data.message || 'Google Maps API connection verified.' });
    } catch (err: any) {
      setMapsConfigMsg({ type: 'error', text: err?.message || 'Network error testing connection.' });
    } finally {
      setTestingConnectionId(null);
    }
  };

  const handleDeleteMapsConnection = async (connId: string) => {
    setIsSavingMapsConfig(true);
    setMapsConfigMsg(null);
    try {
      const res = await fetch(`/api/maps/connections/${encodeURIComponent(connId)}`, {
        method: 'DELETE',
        headers: {
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setMapsConfigMsg({ type: 'error', text: data?.error || 'Failed removing connection.' });
        return;
      }
      applyMapsStatusPayload(data);
      setMapsConfigMsg({ type: 'success', text: data.message || 'Removed connection.' });
    } catch (err: any) {
      setMapsConfigMsg({ type: 'error', text: err?.message || 'Network error removing connection.' });
    } finally {
      setIsSavingMapsConfig(false);
    }
  };

  const handleMessageRowInLiveChat = async (row: ExtractedPlatformContact) => {
    if (!onStartChatAndNavigate) return;
    const rawTarget =
      row.phoneNumber ||
      (row.username ? `@${row.username.replace(/^@+/, '')}` : '') ||
      row.email ||
      row.platformId;
    if (!rawTarget) {
      setPlatformExtractError('This contact has no phone number, @username, email, or ID to message.');
      return;
    }
    const existingCrmId = row.id.startsWith('crm_')
      ? row.id.slice(4)
      : contacts.find(
          (c) =>
            (row.phoneNumber && c.phoneNumber === row.phoneNumber) ||
            (row.email && c.email?.toLowerCase() === row.email.toLowerCase())
        )?.id;
    const cat = resolveCategoryPlatform(row);
    const crmPlatform: MessagingPlatform =
      cat === 'facebook' ? 'messenger' : cat === 'email' ? 'whatsapp' : (row.platform === 'email' ? 'whatsapp' : row.platform);
    setStartingChatRowId(row.id);
    try {
      const res = await onStartChatAndNavigate({
        target: rawTarget,
        name: row.name,
        defaultCountryCode: defaultCountryCode || undefined,
        sessionId: selectedSessionId || undefined,
        platform: crmPlatform,
        existingContactId: existingCrmId,
      });
      if (!res.ok) {
        const msg = res.error || 'Could not open Live Chat for this contact.';
        setPlatformExtractError(msg);
        setMapsError(msg);
      }
    } finally {
      setStartingChatRowId(null);
    }
  };

  const handleRunGoogleMapsExtract = async () => {
    if (!mapsQuery.trim()) {
      setMapsError('Enter a business category or keyword (e.g. "Restaurants", "Dentist", "Real Estate").');
      return;
    }
    setMapsError(null);
    setMapsNeedsApiKey(false);
    setMapsSavedMsg(null);
    setMapsRegionsSearched([]);
    setIsExtractingMaps(true);
    try {
      const res = await fetch('/api/maps/extract-contacts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          query: mapsQuery.trim(),
          location: mapsLocation.trim(),
          regionCode: mapsRegionCode.trim(),
          maxResults: mapsMaxResults,
          worldwideSweep: !mapsLocation.trim() && mapsWorldwideSweep,
          scrapeWebsites: mapsScrapeWebsites,
          checkTelegram: mapsCheckTelegram,
          sessionId: selectedSessionId || undefined,
          sourceMode: mapsSourceMode,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 429 || data?.quotaExceeded) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      if (!res.ok || !data?.success) {
        setMapsNeedsApiKey(Boolean(data?.needsApiKey));
        if (data?.needsApiKey) {
          setShowMapsConfigPanel(true);
        }
        setMapsError(data?.error || 'Google Maps extraction failed.');
        if (Array.isArray(data?.contacts)) setMapsContacts(data.contacts);
        return;
      }
      const list: ExtractedPlatformContact[] = Array.isArray(data.contacts) ? data.contacts : [];
      const regions: string[] = Array.isArray(data.regionsSearched) ? data.regionsSearched : [];
      setMapsContacts(list);
      setMapsPlatformFilter('all');
      setSelectedMapsIds(list.map((c) => c.id));
      setMapsRegionsSearched(regions);
      if (list.length > 0) {
        const placeTotal = Number(data?.placesCount) || list.length;
        setMapsSavedMsg(
          `Extracted ${list.length} platform-categorized contact entry(ies) from ${placeTotal} business place(s)${
            regions.length > 0 ? ` across ${regions.length} hub region(s)` : ''
          } — arranged in Telegram → WhatsApp → Viber → Instagram → Facebook → TikTok → Snapchat → Email order.`
        );
      } else {
        setMapsError(
          'No business phone numbers or social handles matched this query. Try a broader city/country or connect a Google Maps Platform API key for fuller directory coverage.'
        );
      }
    } catch (err: any) {
      setMapsError(err?.message || 'Network error connecting to Google Maps extractor.');
    } finally {
      setIsExtractingMaps(false);
    }
  };

  const toCrmContactsPayload = (items: ExtractedPlatformContact[], defaultSourceTag: string): Partial<Contact>[] =>
    items
      .filter((c) => Boolean(c.phoneNumber || c.email || c.username || c.platformId))
      .map((c, idx) => {
        const cat = resolveCategoryPlatform(c);
        const seqDef = ORGANIZED_PLATFORM_SEQUENCE.find((p) => p.id === cat);
        const crmPlatform: MessagingPlatform =
          cat === 'facebook'
            ? 'messenger'
            : cat === 'email'
            ? 'whatsapp'
            : seqDef?.crmPlatform || (c.platform === 'email' ? 'whatsapp' : (c.platform as MessagingPlatform));
        const cleanPhone = (
          c.phoneNumber ||
          (c.username ? `${cat}:${c.username.replace(/^@+/, '')}` : c.email || `${cat}:${c.platformId}`)
        ).slice(0, 40);
        return {
          id: `c_ext_${cat}_${Date.now()}_${idx}`.slice(0, 60),
          name: (c.name || c.username || c.phoneNumber || c.email || `Contact ${idx + 1}`).slice(0, 150),
          phoneNumber: cleanPhone,
          platform: crmPlatform,
          channelStatus: c.status === 'inactive' ? 'inactive' : 'active',
          email: c.email ? c.email.slice(0, 250) : undefined,
          telegramUsername: cat === 'telegram' && c.username ? c.username.replace(/^@+/, '').slice(0, 75) : undefined,
          telegramUid: cat === 'telegram' ? (c.platformId ? c.platformId.slice(0, 75) : undefined) : undefined,
          hasTelegram: cat === 'telegram',
          telegramStatus: cat === 'telegram' ? (c.status === 'active' ? 'active' : 'unknown') : 'unknown',
          stage: 'lead',
          tags: [defaultSourceTag, seqDef?.label || getPlatformMeta(crmPlatform).name].slice(0, 20),
          optInStatus: 'implicit_opt_in',
          optInDate: new Date().toISOString().slice(0, 10),
          optInSource: (c.source || defaultSourceTag).slice(0, 150),
          googleContactSynced: false,
          assignedToAgentId: currentUser.id,
          customFields: {
            categoryPlatform: cat,
            ...(c.username ? { username: c.username.replace(/^@+/, '').slice(0, 120) } : {}),
            ...(c.platformId ? { platformId: c.platformId.slice(0, 120) } : {}),
            ...(c.address ? { address: c.address.slice(0, 200) } : {}),
            ...(c.websiteUri ? { website: c.websiteUri.slice(0, 200) } : {}),
            ...(c.googleMapsUri ? { googleMapsUrl: c.googleMapsUri.slice(0, 200) } : {}),
          },
          notes: (c.notes || `Extracted via Filtering Contacts (${c.source})`).slice(0, 1900),
        };
      });

  const exportExtractedToExcel = (items: ExtractedPlatformContact[], prefix: string) => {
    if (items.length === 0) return;
    const sortedItems = [...items].sort(
      (a, b) => PLATFORM_ORDER_INDEX[resolveCategoryPlatform(a)] - PLATFORM_ORDER_INDEX[resolveCategoryPlatform(b)]
    );
    const toExcelRow = (c: ExtractedPlatformContact, seqIndex: number) => {
      const cat = resolveCategoryPlatform(c);
      const label = ORGANIZED_PLATFORM_SEQUENCE.find((p) => p.id === cat)?.label || getPlatformMeta(c.platform).name;
      return {
        'Sequence #': seqIndex + 1,
        'Platform': label,
        'Name': c.name,
        'Phone Number': c.phoneNumber || '',
        'Email Address': c.email || '',
        'Username': c.username ? `@${c.username.replace(/^@+/, '')}` : '',
        'ID Number': c.platformId || '',
        'Status': c.status,
        'Address': c.address || '',
        'Website': c.websiteUri || '',
        'Google Maps Link': c.googleMapsUri || '',
        'Source': c.source,
      };
    };

    const masterRows = sortedItems.map((c, idx) => toExcelRow(c, idx));
    const sheets: Array<{ sheetName: string; rows: any[] }> = [
      { sheetName: 'All_Platforms_Ordered', rows: masterRows },
    ];
    for (const seq of ORGANIZED_PLATFORM_SEQUENCE) {
      const bucket = sortedItems.filter((c) => resolveCategoryPlatform(c) === seq.id);
      if (bucket.length > 0) {
        sheets.push({
          sheetName: seq.label,
          rows: bucket.map((c, idx) => toExcelRow(c, idx)),
        });
      }
    }

    exportMultiSheetExcel(sheets, `${prefix}_${Date.now()}.xlsx`);
  };

  const pushExtractedToBroadcast = (
    items: ExtractedPlatformContact[],
    sourceLabel: string,
    preferredCategory?: ExtractorPlatformCategory | MessagingPlatform | 'all'
  ) => {
    if (items.length === 0) return;
    const crmPayload = toCrmContactsPayload(items, sourceLabel);
    let preferredCrmPlatform: MessagingPlatform | 'all' = 'all';
    if (preferredCategory && preferredCategory !== 'all') {
      if (preferredCategory === 'facebook') preferredCrmPlatform = 'messenger';
      else if (preferredCategory === 'email') preferredCrmPlatform = 'whatsapp';
      else preferredCrmPlatform = preferredCategory as MessagingPlatform;
    } else {
      const uniqueCats = Array.from(new Set(items.map((c) => resolveCategoryPlatform(c))));
      if (uniqueCats.length === 1) {
        const only = uniqueCats[0];
        preferredCrmPlatform = only === 'facebook' ? 'messenger' : only === 'email' ? 'whatsapp' : (only as MessagingPlatform);
      }
    }

    if (onSendContactsToBroadcast) {
      onSendContactsToBroadcast({
        contacts: crmPayload,
        preferredPlatform: preferredCrmPlatform,
        sourceLabel,
      });
    } else {
      onAddContactsToCrm(crmPayload);
      onNavigateToBroadcast?.();
    }
  };

  const handleCountryCodeChange = (code: string) => {
    setDefaultCountryCode(code);
    saveDefaultCountryCode(code);
  };

  const handleRunCheck = async () => {
    setUploadError(null);
    const lines = rawInput
      .split(/[\n,;]+/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      setUploadError('Enter or upload at least one phone number before scanning.');
      return;
    }
    setIsProcessing(true);
    setAddedSuccess(false);
    setUsernameStatusMsg(null);
    setSelectedFormattedNumbers([]);
    const dialCode = defaultCountryCode || undefined;

    if (useMTProtoEngine) {
      try {
        let checked = await batchFilterWithMTProto(
          lines,
          dialCode,
          selectedSessionId || undefined
        );

        // Automatically identify @usernames for valid/active numbers missing a username
        const needUsername = checked.filter((r) => r.isValid && !r.telegramUsername);
        if (needUsername.length > 0) {
          try {
            const idRes = await identifyTelegramUsernames(
              needUsername.map((c) => ({
                phoneNumber: c.phoneNumber,
                formattedNumber: c.formattedNumber,
                telegramUid: c.telegramUid,
                telegramUsername: c.telegramUsername,
                profileName: c.profileName,
                hasTelegram: c.hasTelegram,
              })),
              selectedSessionId || undefined
            );
            if (idRes.success && idRes.results.length > 0) {
              const byPhone = new Map(idRes.results.map((item) => [item.formattedNumber, item]));
              checked = checked.map((row) => {
                const hit = byPhone.get(row.formattedNumber);
                if (!hit) return row;
                return {
                  ...row,
                  hasTelegram: row.hasTelegram || hit.hasTelegram,
                  telegramUid: hit.telegramUid || row.telegramUid,
                  telegramUsername: hit.telegramUsername || row.telegramUsername,
                  profileName: hit.profileName || row.profileName,
                  status: row.hasTelegram || hit.hasTelegram ? 'active' : row.status,
                };
              });
            }
          } catch {
            // keep base MTProto check results if username enrichment fails
          }
        }

        setResults(checked);
        const activeWithUsername = checked
          .filter((c) => c.hasTelegram && Boolean(c.telegramUsername))
          .map((c) => c.formattedNumber);
        setSelectedFormattedNumbers(activeWithUsername);
        if (checked.some((c) => c.hasTelegram)) {
          setUsernameStatusMsg(
            `Found ${checked.filter((c) => c.hasTelegram).length} active Telegram account(s), ${activeWithUsername.length} with confirmed @username selected.`
          );
        }
      } catch {
        const checked = batchFilterPhoneNumbers(lines, dialCode);
        setResults(checked);
        setSelectedFormattedNumbers([]);
      } finally {
        setIsProcessing(false);
      }
    } else {
      const checked = batchFilterPhoneNumbers(lines, dialCode);
      setResults(checked);
      setSelectedFormattedNumbers([]);
      setIsProcessing(false);
    }
  };

  const handleIdentifyUsernames = async () => {
    const validWithoutHandle = filteredResults.filter((r) => r.isValid && !r.telegramUsername);
    const candidates =
      validWithoutHandle.length > 0
        ? validWithoutHandle
        : filteredResults.filter((r) => r.isValid);
    if (candidates.length === 0) {
      setUsernameStatusMsg('Filter or paste at least one valid phone number to identify usernames.');
      return;
    }
    setIsIdentifyingUsernames(true);
    setUsernameStatusMsg(null);
    try {
      const res = await identifyTelegramUsernames(
        candidates.map((c) => ({
          phoneNumber: c.phoneNumber,
          formattedNumber: c.formattedNumber,
          telegramUid: c.telegramUid,
          telegramUsername: c.telegramUsername,
          profileName: c.profileName,
          hasTelegram: c.hasTelegram,
        })),
        selectedSessionId || undefined
      );
      if (!res.success) {
        setUsernameStatusMsg(res.error || 'Could not identify Telegram usernames.');
        return;
      }
      const byPhone = new Map(res.results.map((item) => [item.formattedNumber, item]));
      const newlyConfirmed: string[] = [];
      setResults((prev) =>
        prev.map((row) => {
          const hit = byPhone.get(row.formattedNumber);
          if (!hit) return row;
          const nextHasTg = row.hasTelegram || hit.hasTelegram;
          const nextUname = hit.telegramUsername || row.telegramUsername;
          if (nextHasTg && nextUname) {
            newlyConfirmed.push(row.formattedNumber);
          }
          return {
            ...row,
            hasTelegram: nextHasTg,
            telegramUid: hit.telegramUid || row.telegramUid,
            telegramUsername: nextUname,
            profileName: hit.profileName || row.profileName,
            status: nextHasTg ? 'active' : row.status,
            verificationSource:
              hit.telegramUsername && row.verificationSource === 'Format Check Only'
                ? 'MTProto Core Protocol'
                : row.verificationSource,
          };
        })
      );
      if (newlyConfirmed.length > 0) {
        setSelectedFormattedNumbers((prev) => Array.from(new Set([...prev, ...newlyConfirmed])));
      }
      setUsernameStatusMsg(
        res.identifiedCount > 0
          ? `Identified ${res.identifiedCount} Telegram @username(s) across ${res.results.length} filtered contact(s) and auto-selected them.`
          : `Checked ${res.results.length} contact(s) — no public @usernames returned (users may not have a public @username set or phone privacy is restricted).`
      );
    } finally {
      setIsIdentifyingUsernames(false);
    }
  };

  const getEligibleTelethonFilteredRows = () => {
    const basePool =
      selectedFormattedNumbers.length > 0
        ? results.filter((r) => selectedFormattedNumbers.includes(r.formattedNumber))
        : filteredResults;
    return onlyActiveWithUsername
      ? basePool.filter((r) => r.isValid && r.hasTelegram && Boolean(r.telegramUsername && r.telegramUsername.trim()))
      : basePool.filter((r) => r.isValid && r.hasTelegram);
  };

  const handleSendFilteredToTelethon = () => {
    if (!onSendToTelethonEngine) return;
    const picked = getEligibleTelethonFilteredRows();
    if (picked.length === 0) {
      setUsernameStatusMsg(
        onlyActiveWithUsername
          ? 'No selected active Telegram accounts with a @username found. Identify @Usernames first or select active contacts with @usernames.'
          : 'Select at least one active Telegram account to add to Telethon Message Dispatch.'
      );
      return;
    }
    const payload: TelethonQueuedTarget[] = picked.map((r, idx) => ({
      id: `pf_${Date.now()}_${idx}_${r.formattedNumber.replace(/[^a-zA-Z0-9]/g, '')}`,
      phone: r.formattedNumber,
      firstName: r.profileName || `Lead ${r.formattedNumber.slice(-4)}`,
      username: r.telegramUsername ? r.telegramUsername.replace(/^@+/, '') : undefined,
      userId: r.telegramUid,
      source: 'Phone Filter',
    }));
    onSendToTelethonEngine(payload);
  };

  const handleLoadDemoDataset = () => {
    const demo = [
      '01711000001',
      '+14155550199',
      '+447911123456',
      '+33612345678',
      '+4915201234567',
      '+971501234567',
      '+966509876543',
      '+525512345678',
      '+34600123456',
      '+819012345678',
      '+5511987654321',
      '123-INVALID',
    ].join('\n');
    setRawInput(demo);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setIsProcessing(true);
      const rows = await parseUploadedSpreadsheet(file);
      const phoneValues: string[] = [];
      for (const row of rows) {
        const val =
          row.phone ||
          row.Phone ||
          row.phoneNumber ||
          row['Phone Number'] ||
          row.mobile ||
          row.Mobile ||
          row.contact ||
          row.tel ||
          Object.values(row)[0];
        if (val) phoneValues.push(String(val));
      }

      if (phoneValues.length > 0) {
        setRawInput(phoneValues.slice(0, 1000).join('\n'));
      } else {
        setUploadError('No phone numbers were found in the uploaded spreadsheet.');
      }
    } catch (err: any) {
      setUploadError(err?.message || 'Could not parse uploaded file. Check CSV/Excel formatting.');
    } finally {
      setIsProcessing(false);
      e.target.value = '';
    }
  };

  const handleExportExcel = () => {
    const exportData = results.map((r) => ({
      'Raw Input': r.phoneNumber,
      'Formatted E.164': r.formattedNumber,
      'Has Telegram': r.hasTelegram ? 'YES' : r.status === 'unverified' ? 'UNVERIFIED' : 'NO',
      'Telegram Status': r.status,
      'Telegram UID': r.telegramUid || 'N/A',
      'Telegram Handle': r.telegramUsername ? `@${r.telegramUsername}` : 'N/A',
      'Country / Region': r.countryCode,
      'Validation Status': r.isValid ? 'Valid E.164 Format' : 'Invalid Format',
      'Gateway Source': r.verificationSource,
      'Verified At': new Date().toISOString(),
    }));

    exportToExcel(exportData, `TelePulse_Telegram_Filter_${Date.now()}.xlsx`, 'Verified_Numbers');
  };

  const handleExportCSV = () => {
    const exportData = results.map((r) => ({
      raw_phone: r.phoneNumber,
      formatted_e164: r.formattedNumber,
      has_telegram: r.hasTelegram,
      status: r.status,
      telegram_uid: r.telegramUid || '',
      telegram_username: r.telegramUsername || '',
      country: r.countryCode,
    }));
    exportToCSV(exportData, `Telepluse_Telegram_Filter_${Date.now()}.csv`);
  };

  const handleExportOptInCSV = () => {
    const pool = selectedFormattedNumbers.length > 0
      ? results.filter((r) => selectedFormattedNumbers.includes(r.formattedNumber))
      : results.filter((r) => r.isValid);
    const today = new Date().toISOString().slice(0, 10);
    const exportData = pool.map((r) => ({
      phone_number: r.formattedNumber.startsWith('+') ? r.formattedNumber : `+${r.formattedNumber.replace(/^\D+/, '')}`,
      telegram_username: r.telegramUsername ? `@${r.telegramUsername.replace(/^@+/, '')}` : '',
      telegram_uid: r.telegramUid || '',
      country: r.countryCode || '',
      activity_status: r.hasTelegram ? r.status : r.isValid ? 'unverified' : 'invalid',
      opt_in_status: 'explicit_opt_in',
      opt_in_date: today,
      opt_in_source: 'Telepluse CRM Telegram Filtering',
    }));
    if (exportData.length === 0) return;
    exportToCSV(exportData, `Telepluse_Telegram_OptIn_${Date.now()}.csv`);
  };

  const handleAddVerifiedToCRM = () => {
    const verifiedOnly = results.filter((r) => r.hasTelegram);
    if (verifiedOnly.length === 0) return;
    const newContacts: Partial<Contact>[] = verifiedOnly.map((r) => ({
      name: r.profileName || `Lead ${r.formattedNumber.slice(-4)}`,
      phoneNumber: r.formattedNumber,
      telegramUsername: r.telegramUsername,
      telegramUid: r.telegramUid,
      hasTelegram: true,
      telegramStatus: r.status === 'active' ? 'active' : 'inactive',
      lastSeen: r.status === 'active' ? 'Active recently' : 'Inactive',
      stage: 'lead',
      tags: ['Telegram Verified', 'Batch Filter'],
      optInStatus: 'implicit_opt_in',
      optInDate: new Date().toISOString().slice(0, 10),
      optInSource: 'Phone Filter Tool',
      googleContactSynced: false,
      assignedToAgentId: currentUser.id,
      notes: `Verified via MTProto Gateway (Port ${currentUser.assignedPort}).`,
    }));

    onAddContactsToCrm(newContacts);
    setAddedSuccess(true);
    setTimeout(() => setAddedSuccess(false), 3500);
  };

  const handleAddValidFormatToCRM = () => {
    const validOnly = results.filter((r) => r.isValid && !r.hasTelegram && r.status === 'unverified');
    if (validOnly.length === 0) return;
    const newContacts: Partial<Contact>[] = validOnly.map((r) => ({
      name: `Lead ${r.formattedNumber.slice(-4)}`,
      phoneNumber: r.formattedNumber,
      hasTelegram: true,
      telegramStatus: 'unknown',
      lastSeen: 'E.164 Validated (Pending Live Check)',
      stage: 'lead',
      tags: ['E.164 Normalized', 'Batch Filter'],
      optInStatus: 'implicit_opt_in',
      optInDate: new Date().toISOString().slice(0, 10),
      optInSource: 'Phone Filter Tool',
      googleContactSynced: false,
      assignedToAgentId: currentUser.id,
    }));

    onAddContactsToCrm(newContacts);
    setAddedSuccess(true);
    setTimeout(() => setAddedSuccess(false), 3500);
  };

  const handleCopyNumbers = async () => {
    const targetNums = results
      .filter((r) => (activeTelegramCount > 0 ? r.hasTelegram : r.isValid))
      .map((r) => r.formattedNumber)
      .join('\n');
    try {
      await navigator.clipboard.writeText(targetNums);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = targetNums;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } finally {
        document.body.removeChild(ta);
      }
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Channel & Group Scraper Handlers
  const handleLoadJoinedDialogs = async () => {
    setScrapeError(null);
    setIsLoadingDialogs(true);
    try {
      const res = await fetchMtprotoDialogs(selectedSessionId || undefined);
      if (!res.success) {
        setScrapeError(
          res.error ||
            'Connect an active MTProto account in Telegram Accounts to browse joined channels and groups.'
        );
        setDialogs([]);
      } else {
        setDialogs(res.dialogs);
        setDialogsLoadedSessionLabel(res.sessionLabel || 'Active Account');
        if (res.dialogs.length === 0) {
          setScrapeError('No joined channels or groups were found on this Telegram account.');
        }
      }
    } finally {
      setIsLoadingDialogs(false);
    }
  };

  const handleRunChannelScrape = async () => {
    setScrapeError(null);
    setAddedScrapedSuccess(false);
    setBulkDispatchFeedback(null);
    if (!targetChannel.trim()) {
      setScrapeError(
        'Enter a channel/group @username, t.me link, invite link, or select one from your joined chats.'
      );
      return;
    }
    if (scrapeFilter === 'search' && !scrapeSearchKeyword.trim()) {
      setScrapeError(
        'Enter a search keyword when using Filter by Name / Handle, or switch Filter to "All Accessible Members".'
      );
      return;
    }

    setIsScraping(true);
    try {
      const res = await scrapeTelegramChannelOrGroup({
        target: targetChannel.trim(),
        sessionId: selectedSessionId || undefined,
        mode: scrapeMode,
        filter: scrapeFilter,
        searchQuery: scrapeFilter === 'search' ? scrapeSearchKeyword.trim() : undefined,
        limit: scrapeLimit,
        excludeBots,
        excludeDeleted,
        onlyWithUsernameOrPhone,
        autoJoinPublic,
      });
      setScrapeResponse(res);
      if (res.success && Array.isArray(res.members)) {
        setSelectedScrapedUids(
          res.members
            .filter((m) => !m.isBot && Boolean(m.telegramUsername))
            .map((m) => m.telegramUid)
        );
      } else {
        setSelectedScrapedUids([]);
      }
      if (!res.success) {
        setScrapeError(res.error || 'Could not extract members from the target channel/group.');
      }
    } finally {
      setIsScraping(false);
    }
  };

  const scrapedMembers = scrapeResponse?.members || [];

  const filteredScrapedMembers = useMemo(() => {
    const q = memberTableSearch.trim().toLowerCase();
    return scrapedMembers.filter((m) => {
      if (memberFilterTab === 'username' && !m.telegramUsername) return false;
      if (memberFilterTab === 'phone' && !m.hasPhone) return false;
      if (
        memberFilterTab === 'recent' &&
        m.activityStatus !== 'online' &&
        m.activityStatus !== 'recently' &&
        m.activityStatus !== 'last_week'
      ) {
        return false;
      }
      if (memberFilterTab === 'admins' && m.memberRole !== 'admin' && m.memberRole !== 'creator') {
        return false;
      }
      if (q) {
        const hay = `${m.fullName} ${m.telegramUsername || ''} ${m.telegramUid} ${m.phoneNumber}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scrapedMembers, memberFilterTab, memberTableSearch]);

  const filteredDialogs = useMemo(() => {
    const q = dialogSearch.trim().toLowerCase();
    if (!q) return dialogs;
    return dialogs.filter(
      (d) =>
        d.title.toLowerCase().includes(q) ||
        (d.username || '').toLowerCase().includes(q) ||
        d.id.includes(q)
    );
  }, [dialogs, dialogSearch]);

  const buildContactsFromScrapedMembers = (listToSave: ScrapedTelegramMember[]): Partial<Contact>[] => {
    const channelTitle =
      scrapeResponse?.channelInfo?.title || targetChannel.trim() || 'Telegram Channel';
    return listToSave.map((m, idx) => {
      const isRecent =
        m.activityStatus === 'online' ||
        m.activityStatus === 'recently' ||
        m.activityStatus === 'last_week';
      const fallbackIdentifier = `tg:${m.telegramUid}`.slice(0, 40);
      return {
        id: `c_scr_${m.telegramUid}_${Date.now()}_${idx}`.slice(0, 64),
        name: m.fullName,
        phoneNumber: m.hasPhone && m.phoneNumber ? m.phoneNumber : fallbackIdentifier,
        telegramUsername: m.telegramUsername,
        telegramUid: m.telegramUid,
        hasTelegram: true,
        telegramStatus: isRecent ? 'active' : 'inactive',
        lastSeen: `${ACTIVITY_LABELS[m.activityStatus]} (${channelTitle})`,
        stage: 'lead',
        tags: ['Channel Scraper', channelTitle.slice(0, 48)],
        group: channelTitle.slice(0, 80),
        optInStatus: 'implicit_opt_in',
        optInDate: new Date().toISOString().slice(0, 10),
        optInSource: 'Telegram Channel & Group Scraper',
        googleContactSynced: false,
        assignedToAgentId: currentUser.id,
        notes: `Scraped from ${channelTitle} (${m.memberRole}) via MTProto Gateway.`,
      };
    });
  };

  const handleAddScrapedMembersToCRM = () => {
    const listToSave = filteredScrapedMembers.length > 0 ? filteredScrapedMembers : scrapedMembers;
    if (listToSave.length === 0) return;

    onAddContactsToCrm(buildContactsFromScrapedMembers(listToSave));
    setAddedScrapedSuccess(true);
    setTimeout(() => setAddedScrapedSuccess(false), 3500);
  };

  const handleDispatchBulkToScraped = async () => {
    const listToSend = filteredScrapedMembers.length > 0 ? filteredScrapedMembers : scrapedMembers;
    if (listToSend.length === 0 || !bulkMessageText.trim() || !onSendBroadcastToScraped) return;

    setIsDispatchingBulk(true);
    setBulkDispatchFeedback(null);
    try {
      const channelTitle =
        scrapeResponse?.channelInfo?.title || targetChannel.trim() || 'Telegram Group';
      const recipients = buildContactsFromScrapedMembers(listToSend);
      await onSendBroadcastToScraped({
        campaignName: `Scraped Outreach: ${channelTitle.slice(0, 48)}`,
        messageText: bulkMessageText.trim(),
        groupTag: channelTitle.slice(0, 48),
        minDelaySeconds: Math.max(1, bulkMinDelay),
        maxDelaySeconds: Math.max(bulkMinDelay, bulkMaxDelay),
        sessionId: selectedSessionId || scrapeResponse?.sessionId || undefined,
        recipients,
      });
      setBulkDispatchFeedback(
        `Saved ${recipients.length} members to CRM & started MTProto dispatch (check Broadcast Campaigns for live delivery progress).`
      );
    } catch (err: any) {
      setBulkDispatchFeedback(err?.message || 'Failed to launch broadcast.');
    } finally {
      setIsDispatchingBulk(false);
    }
  };

  const handleSendSingleDm = async () => {
    if (!dmTargetMember || !dmText.trim()) return;
    const targetAddr = dmTargetMember.telegramUsername
      ? `@${dmTargetMember.telegramUsername}`
      : dmTargetMember.hasPhone && dmTargetMember.phoneNumber
      ? dmTargetMember.phoneNumber
      : dmTargetMember.telegramUid;

    setIsSendingDm(true);
    setDmFeedback(null);
    try {
      const res = await sendMTProtoDirectMessage(targetAddr, dmText.trim());
      if (res.success) {
        setDmFeedback(`Message delivered to ${dmTargetMember.fullName} (${targetAddr}).`);
        setDmText('');
      } else {
        setDmFeedback(`Failed: ${res.error || 'Could not deliver message.'}`);
      }
    } finally {
      setIsSendingDm(false);
    }
  };

  const handleSendScrapedPhonesToChecker = () => {
    const phones = scrapedMembers
      .filter((m) => m.hasPhone && m.phoneNumber)
      .map((m) => m.phoneNumber);
    if (phones.length === 0) return;
    setRawInput(Array.from(new Set(phones)).join('\n'));
    setViewTab('phone_checker');
  };

  const handleCopyScrapedHandles = async () => {
    const list = filteredScrapedMembers.length > 0 ? filteredScrapedMembers : scrapedMembers;
    const handles = list
      .map((m) => (m.telegramUsername ? `@${m.telegramUsername}` : m.phoneNumber || m.telegramUid))
      .filter(Boolean)
      .join('\n');
    if (!handles) return;
    try {
      await navigator.clipboard.writeText(handles);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = handles;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } finally {
        document.body.removeChild(ta);
      }
    }
    setCopiedUsernames(true);
    setTimeout(() => setCopiedUsernames(false), 2000);
  };

  const handleExportScrapedExcel = () => {
    const list = filteredScrapedMembers.length > 0 ? filteredScrapedMembers : scrapedMembers;
    if (list.length === 0) return;
    const rows = list.map((m) => ({
      'Full Name': m.fullName,
      'Username': m.telegramUsername ? `@${m.telegramUsername}` : 'N/A',
      'Telegram UID': m.telegramUid,
      'Phone Number': m.hasPhone ? m.phoneNumber : 'Hidden',
      'Activity Status': ACTIVITY_LABELS[m.activityStatus],
      'Role': m.memberRole,
      'Premium': m.isPremium ? 'Yes' : 'No',
      'Verified': m.isVerified ? 'Yes' : 'No',
      'Source Channel / Group': m.sourceChannel,
      'Extracted At': new Date().toISOString(),
    }));
    const safeTitle = (scrapeResponse?.channelInfo?.title || 'Channel')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 30);
    exportToExcel(rows, `TelePulse_Scraped_${safeTitle}_${Date.now()}.xlsx`, 'Scraped_Members');
  };

  const handleExportScrapedCSV = () => {
    const list = filteredScrapedMembers.length > 0 ? filteredScrapedMembers : scrapedMembers;
    if (list.length === 0) return;
    const rows = list.map((m) => ({
      full_name: m.fullName,
      username: m.telegramUsername || '',
      telegram_uid: m.telegramUid,
      phone_number: m.hasPhone ? m.phoneNumber : '',
      activity_status: m.activityStatus,
      role: m.memberRole,
      is_premium: m.isPremium,
      source_channel: m.sourceChannel,
    }));
    const safeTitle = (scrapeResponse?.channelInfo?.title || 'Channel')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 30);
    exportToCSV(rows, `TelePulse_Scraped_${safeTitle}_${Date.now()}.csv`);
  };

  const filteredResults = results.filter((r) => {
    if (activeFilter === 'telegram') return r.hasTelegram;
    if (activeFilter === 'with_username') return Boolean(r.telegramUsername);
    if (activeFilter === 'unregistered') return r.isValid && !r.hasTelegram && r.status !== 'unverified';
    if (activeFilter === 'unverified') return r.status === 'unverified';
    if (activeFilter === 'invalid') return !r.isValid;
    return true;
  });

  const totalTested = results.length;
  const activeTelegramCount = results.filter((r) => r.hasTelegram).length;
  const withUsernameCount = results.filter((r) => Boolean(r.telegramUsername)).length;
  const unregisteredCount = results.filter(
    (r) => r.isValid && !r.hasTelegram && r.status !== 'unverified'
  ).length;
  const unverifiedCount = results.filter((r) => r.status === 'unverified').length;
  const invalidCount = results.filter((r) => !r.isValid).length;
  const firstUnverifiedError = results.find((r) => r.status === 'unverified' && r.error)?.error;

  const scrapedWithUsernameCount = scrapedMembers.filter((m) => Boolean(m.telegramUsername)).length;
  const scrapedWithPhoneCount = scrapedMembers.filter((m) => m.hasPhone).length;
  const scrapedRecentCount = scrapedMembers.filter(
    (m) =>
      m.activityStatus === 'online' ||
      m.activityStatus === 'recently' ||
      m.activityStatus === 'last_week'
  ).length;
  const scrapedAdminsCount = scrapedMembers.filter(
    (m) => m.memberRole === 'admin' || m.memberRole === 'creator'
  ).length;

  return (
    <div
      className="flex flex-col"
      style={{
        gap: `${barMargins.barGap}px`,
        marginTop: `${barMargins.marginTop}px`,
        marginBottom: `${barMargins.marginBottom}px`,
        marginLeft: `${barMargins.marginX}px`,
        marginRight: `${barMargins.marginX}px`,
      }}
    >
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-neutral-900 dark:text-white">
              Filtering Contacts
            </h1>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300">
              8 Platforms + Google Maps + Excel Export
            </span>
          </div>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            Extract and filter phone numbers, email addresses, usernames, and ID numbers across Telegram, WhatsApp, Viber, Instagram, Facebook, TikTok, Snapchat, Email, and Google Maps — export organized Excel (.xlsx) or push directly to Broadcast.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setShowMarginControls((v) => !v)}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
              showMarginControls
                ? 'border-sky-500 bg-sky-500/10 text-sky-600 dark:text-sky-300'
                : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900 text-neutral-700 dark:text-neutral-300'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-sky-500" />
            <span>Adjust Margins</span>
          </button>
          <button
            onClick={onOpenGoogleSync}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900 text-neutral-700 dark:text-neutral-300 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5 text-emerald-500" />
            <span>Google Sync</span>
          </button>
        </div>
      </div>

      {/* Adjustable Bar Margins & Spacing Controls Bar */}
      {showMarginControls && (
        <div
          className="rounded-xl border border-sky-200 dark:border-sky-900/60 bg-white dark:bg-neutral-900 shadow-sm space-y-3"
          style={{ padding: `${Math.max(12, barMargins.barPadding - 2)}px` }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-neutral-900 dark:text-white">
              <SlidersHorizontal className="w-4 h-4 text-sky-500" />
              <span>Bar Margins &amp; Spacing Controls (Fully Adjustable)</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setBarMargins({ marginTop: 0, marginBottom: 8, marginX: 0, barGap: 10, barPadding: 12 })}
                className="px-2.5 py-1 text-[11px] font-semibold rounded-md border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                Compact
              </button>
              <button
                type="button"
                onClick={() => setBarMargins(DEFAULT_BAR_MARGINS)}
                className="px-2.5 py-1 text-[11px] font-semibold rounded-md border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                Standard
              </button>
              <button
                type="button"
                onClick={() => setBarMargins({ marginTop: 12, marginBottom: 28, marginX: 12, barGap: 26, barPadding: 24 })}
                className="px-2.5 py-1 text-[11px] font-semibold rounded-md border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                Spacious
              </button>
              <button
                type="button"
                onClick={() => setBarMargins(DEFAULT_BAR_MARGINS)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <label className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-neutral-600 dark:text-neutral-300">
                <span>Top Margin</span>
                <span className="font-mono font-semibold text-sky-600 dark:text-sky-400">{barMargins.marginTop}px</span>
              </div>
              <input
                type="range"
                min={0}
                max={48}
                step={2}
                value={barMargins.marginTop}
                onChange={(e) => setBarMargins((m) => ({ ...m, marginTop: Number(e.target.value) }))}
                className="w-full accent-sky-500"
              />
            </label>
            <label className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-neutral-600 dark:text-neutral-300">
                <span>Bottom Margin</span>
                <span className="font-mono font-semibold text-sky-600 dark:text-sky-400">{barMargins.marginBottom}px</span>
              </div>
              <input
                type="range"
                min={0}
                max={48}
                step={2}
                value={barMargins.marginBottom}
                onChange={(e) => setBarMargins((m) => ({ ...m, marginBottom: Number(e.target.value) }))}
                className="w-full accent-sky-500"
              />
            </label>
            <label className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-neutral-600 dark:text-neutral-300">
                <span>Left / Right Margin</span>
                <span className="font-mono font-semibold text-sky-600 dark:text-sky-400">{barMargins.marginX}px</span>
              </div>
              <input
                type="range"
                min={0}
                max={48}
                step={2}
                value={barMargins.marginX}
                onChange={(e) => setBarMargins((m) => ({ ...m, marginX: Number(e.target.value) }))}
                className="w-full accent-sky-500"
              />
            </label>
            <label className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-neutral-600 dark:text-neutral-300">
                <span>Gap Between Bars</span>
                <span className="font-mono font-semibold text-sky-600 dark:text-sky-400">{barMargins.barGap}px</span>
              </div>
              <input
                type="range"
                min={4}
                max={40}
                step={2}
                value={barMargins.barGap}
                onChange={(e) => setBarMargins((m) => ({ ...m, barGap: Number(e.target.value) }))}
                className="w-full accent-sky-500"
              />
            </label>
            <label className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-neutral-600 dark:text-neutral-300">
                <span>Bar Inner Padding</span>
                <span className="font-mono font-semibold text-sky-600 dark:text-sky-400">{barMargins.barPadding}px</span>
              </div>
              <input
                type="range"
                min={8}
                max={32}
                step={2}
                value={barMargins.barPadding}
                onChange={(e) => setBarMargins((m) => ({ ...m, barPadding: Number(e.target.value) }))}
                className="w-full accent-sky-500"
              />
            </label>
          </div>
        </div>
      )}

      {/* BAR 1: Mode Switcher + MTProto Account */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-1.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setViewTab('platform_extractor')}
            className={`flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 ${
              viewTab === 'platform_extractor'
                ? 'bg-sky-600 text-white shadow-sm'
                : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-900 dark:hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5 shrink-0" />
            <span>Multi-Platform Extractor (8 Platforms)</span>
            {activeExtractedSourceList.length > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-white/20 text-current font-mono">
                {activeExtractedSourceList.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setViewTab('google_maps')}
            className={`flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 ${
              viewTab === 'google_maps'
                ? 'bg-sky-600 text-white shadow-sm'
                : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-900 dark:hover:text-white'
            }`}
          >
            <MapPin className="w-3.5 h-3.5 shrink-0" />
            <span>Google Maps Extractor</span>
            {mapsContacts.length > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-white/20 text-current font-mono">
                {mapsContacts.length}
              </span>
            )}
          </button>
          {canUseTelegram && (
            <>
              <button
                type="button"
                onClick={() => setViewTab('phone_checker')}
                className={`flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 ${
                  viewTab === 'phone_checker'
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-900 dark:hover:text-white'
                }`}
              >
                <Phone className="w-3.5 h-3.5 shrink-0" />
                <span>Telegram Filtering</span>
              </button>
              <button
                type="button"
                onClick={() => setViewTab('channel_scraper')}
                className={`flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 ${
                  viewTab === 'channel_scraper'
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-900 dark:hover:text-white'
                }`}
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                <span>Channel &amp; Group Scraper</span>
                {scrapedMembers.length > 0 && (
                  <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-white/20 text-current font-mono">
                    {scrapedMembers.length}
                  </span>
                )}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setViewTab('global_directory')}
            className={`flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 ${
              viewTab === 'global_directory'
                ? 'bg-sky-600 text-white shadow-sm'
                : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-900 dark:hover:text-white'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5 shrink-0" />
            <span>Global Phone Directory</span>
          </button>
        </div>

        {canUseTelegram && (
          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full xl:pl-2 xl:border-l xl:border-neutral-200 dark:xl:border-neutral-800">
            <span className="text-[11px] text-neutral-500 dark:text-neutral-400 whitespace-nowrap">MTProto Account:</span>
            <select
              value={selectedSessionId}
              onChange={(e) => setSelectedSessionId(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white max-w-full sm:max-w-[260px] truncate"
            >
              <option value="">
                Auto ({activeUserbotSessions.length > 0 ? `${activeUserbotSessions.length} active` : 'First Connected'})
              </option>
              {userbotSessions.map((ub) => (
                <option key={ub.id} value={ub.id}>
                  {ub.label || ub.phone} ({ub.healthStatus})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {viewTab === 'platform_extractor' ? (
        <div className="flex flex-col" style={{ gap: `${barMargins.barGap}px` }}>
          {platformExtractError && (
            <div className="p-3 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
              <span>{platformExtractError}</span>
              <button type="button" onClick={() => setPlatformExtractError(null)} className="underline font-semibold">
                Dismiss
              </button>
            </div>
          )}

          {extractedSavedMsg && (
            <div className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
              <span>{extractedSavedMsg}</span>
              <button type="button" onClick={() => setExtractedSavedMsg(null)} className="underline font-semibold">
                Dismiss
              </button>
            </div>
          )}

          {/* BAR 2: Multi-Platform Selection & Input Bar */}
          <div
            className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm space-y-4"
            style={{ padding: `${barMargins.barPadding}px` }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-bold text-neutral-900 dark:text-white">
                  1. Select Platforms to Extract &amp; Filter Contacts (Phone Numbers, Emails, Usernames, ID Numbers)
                </h2>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Telegram, WhatsApp, Viber, TextNow, Google Voice, SMS, Facebook Messenger, Instagram, TikTok, and Snapchat.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedPlatforms([...allowedPlatforms])}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800"
                >
                  Select All ({allowedPlatforms.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedPlatforms([])}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {allowedPlatforms.map((plat) => {
                const meta = getPlatformMeta(plat);
                const checked = selectedPlatforms.includes(plat);
                return (
                  <button
                    key={plat}
                    type="button"
                    onClick={() => handleTogglePlatformSelection(plat)}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-semibold transition-all ${
                      checked
                        ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300 ring-1 ring-sky-500/30'
                        : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    <PlatformLogo platform={plat} size={18} />
                    <span className="truncate">{meta.name}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 pt-1">
              <div className="lg:col-span-2 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
                    Paste Contact Text, URLs (t.me/, wa.me/, tiktok.com/@, snapchat.com/add/, m.me/), Emails, Phones, or IDs
                  </label>
                  <label className="cursor-pointer inline-flex items-center gap-1.5 text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Import CSV / Excel ({extractUploadedRows.length} rows)</span>
                    <input
                      type="file"
                      accept=".csv,.xlsx,.xls"
                      onChange={handleExtractFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>
                <textarea
                  value={extractRawInput}
                  onChange={(e) => setExtractRawInput(e.target.value)}
                  rows={5}
                  placeholder={`https://t.me/sample_user +14155550199\nwhatsapp: +447911123456 sales@company.com\ntiktok.com/@brand_creator\nsnapchat.com/add/snap_lead\nm.me/10008492817263`}
                  className="w-full font-mono text-xs p-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-1 focus:ring-sky-500"
                />
              </div>

              <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60 space-y-3 flex flex-col justify-between">
                <div className="space-y-2.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">
                    Extraction Sources &amp; Options
                  </div>
                  <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={extractIncludeCrm}
                      onChange={(e) => setExtractIncludeCrm(e.target.checked)}
                      className="rounded border-neutral-300 text-sky-600"
                    />
                    <span>Pull existing CRM Contacts ({contacts.length}) across selected platforms</span>
                  </label>
                  {canUseTelegram && (
                    <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={extractIncludeLiveTg}
                        onChange={(e) => setExtractIncludeLiveTg(e.target.checked)}
                        className="rounded border-neutral-300 text-sky-600"
                      />
                      <span>Live Telegram MTProto verify phones &amp; @usernames</span>
                    </label>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void handleRunPlatformExtract()}
                  disabled={isExtractingPlatforms || selectedPlatforms.length === 0}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold shadow-sm"
                >
                  <Search className={`w-3.5 h-3.5 ${isExtractingPlatforms ? 'animate-spin' : ''}`} />
                  <span>{isExtractingPlatforms ? 'Extracting Contacts...' : 'Extract & Filter Contacts'}</span>
                </button>
              </div>
            </div>
          </div>

          {(activeExtractedSourceList.length > 0 || extractedContacts.length > 0) && (
            <>
              {/* BAR 3A: Separate Filtering & Multi-Select Bar */}
              <div
                className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm space-y-3"
                style={{ padding: `${barMargins.barPadding}px` }}
              >
                {extractedContacts.length === 0 && (
                  <div className="px-3 py-2 rounded-lg bg-sky-500/10 border border-sky-500/25 text-[11px] text-sky-700 dark:text-sky-300 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Showing <strong>{crmBaselineContacts.length}</strong> CRM contact(s) across your selected platforms. Search, message directly in Live Chat, or click <strong>Extract &amp; Filter Contacts</strong> above to parse pasted text/CSV.
                    </span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setExtractedPlatformFilter('all')}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        extractedPlatformFilter === 'all'
                          ? 'bg-sky-600 border-sky-600 text-white'
                          : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                      }`}
                    >
                      All Platforms ({activeExtractedSourceList.length})
                    </button>
                    {allowedPlatforms.map((p) => {
                      const count = activeExtractedSourceList.filter((c) => c.platform === p).length;
                      return (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setExtractedPlatformFilter(p)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                            extractedPlatformFilter === p
                              ? 'bg-sky-600 border-sky-600 text-white'
                              : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                          }`}
                        >
                          <PlatformLogo platform={p} size={14} />
                          <span>{getPlatformMeta(p).name}</span>
                          <span className="px-1.5 py-0.5 leading-none rounded-full bg-black/15 dark:bg-white/15 text-[11px] font-mono">
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="inline-flex items-center rounded-lg border border-neutral-200 dark:border-neutral-700 p-0.5 bg-neutral-50 dark:bg-neutral-950">
                    <button
                      type="button"
                      onClick={() => setExtractedDisplayMode('categorized')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                        extractedDisplayMode === 'categorized'
                          ? 'bg-sky-600 text-white'
                          : 'text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      <LayoutGrid className="w-3 h-3" />
                      <span>Categorized</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setExtractedDisplayMode('flat')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                        extractedDisplayMode === 'flat'
                          ? 'bg-sky-600 text-white'
                          : 'text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      <List className="w-3 h-3" />
                      <span>Flat Table</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={extractedFieldFilter}
                      onChange={(e) => setExtractedFieldFilter(e.target.value as any)}
                      className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
                    >
                      <option value="all">All Fields</option>
                      <option value="phone">Has Phone Number</option>
                      <option value="email">Has Email Address</option>
                      <option value="username">Has Username</option>
                      <option value="id">Has ID Number</option>
                    </select>

                    <input
                      type="text"
                      value={extractedSearch}
                      onChange={(e) => setExtractedSearch(e.target.value)}
                      placeholder="Search name, phone, email, username, ID..."
                      className="px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 w-56"
                    />

                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedExtractedIds((prev) =>
                            Array.from(new Set([...prev, ...filteredExtractedContacts.map((c) => c.id)]))
                          )
                        }
                        className="px-2 py-1 text-[11px] font-semibold rounded border border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                      >
                        Select All ({filteredExtractedContacts.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedExtractedIds([])}
                        className="px-2 py-1 text-[11px] font-semibold rounded border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        Clear ({selectedExtractedIds.length})
                      </button>
                      {[50, 100, 200, 500].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setSelectedExtractedIds(filteredExtractedContacts.slice(0, n).map((c) => c.id))}
                          className="px-2 py-1 text-[11px] font-semibold rounded border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                        >
                          Top {n}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const pool =
                          selectedExtractedIds.length > 0
                            ? activeExtractedSourceList.filter((c) => selectedExtractedIds.includes(c.id))
                            : filteredExtractedContacts;
                        exportExtractedToExcel(pool, 'TelePulse_Filtered_Contacts');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Download Excel (.xlsx)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const pool =
                          selectedExtractedIds.length > 0
                            ? activeExtractedSourceList.filter((c) => selectedExtractedIds.includes(c.id))
                            : filteredExtractedContacts;
                        onAddContactsToCrm(toCrmContactsPayload(pool, 'Filtered Multi-Platform'));
                        setExtractedSavedMsg(`Saved ${pool.length} contact(s) to Contact Management. Ready for messaging in Broadcast!`);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Save Selected ({selectedExtractedIds.length || filteredExtractedContacts.length})</span>
                    </button>
                    {(onSendContactsToBroadcast || onNavigateToBroadcast) && (
                      <button
                        type="button"
                        onClick={() => {
                          const pool =
                            selectedExtractedIds.length > 0
                              ? activeExtractedSourceList.filter((c) => selectedExtractedIds.includes(c.id))
                              : filteredExtractedContacts;
                          pushExtractedToBroadcast(pool, 'Filtered Multi-Platform', extractedPlatformFilter);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 text-xs font-semibold"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Send Selected to Broadcast</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* BAR 3B: Categorized or Flat Extracted Contacts */}
              {extractedDisplayMode === 'categorized' ? (
                <div className="flex flex-col" style={{ gap: `${Math.max(10, Math.round(barMargins.barGap * 0.85))}px` }}>
                  {extractedContactsByPlatform.length === 0 ? (
                    <div
                      className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-center text-xs text-neutral-500"
                      style={{ padding: `${barMargins.barPadding}px` }}
                    >
                      No contacts match "{extractedSearch || extractedPlatformFilter}".
                    </div>
                  ) : (
                    extractedContactsByPlatform.map((group) => {
                      const groupIds = group.items.map((c) => c.id);
                      const allGroupSelected =
                        groupIds.length > 0 && groupIds.every((id) => selectedExtractedIds.includes(id));
                      const selectedInGroup = group.items.filter((c) => selectedExtractedIds.includes(c.id));
                      return (
                        <div
                          key={group.id}
                          className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm overflow-hidden"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-neutral-50 dark:bg-neutral-950/70 border-b border-neutral-200 dark:border-neutral-800">
                            <label className="flex items-center gap-2 text-xs font-bold text-neutral-900 dark:text-white cursor-pointer">
                              <input
                                type="checkbox"
                                checked={allGroupSelected}
                                onChange={(e) => {
                                  setSelectedExtractedIds((prev) =>
                                    e.target.checked
                                      ? Array.from(new Set([...prev, ...groupIds]))
                                      : prev.filter((id) => !groupIds.includes(id))
                                  );
                                }}
                              />
                              <PlatformLogo platform={group.id} size={18} />
                              <span>{group.label}</span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-sky-500/15 text-sky-700 dark:text-sky-300">
                                {group.items.length} contacts
                              </span>
                              {selectedInGroup.length > 0 && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                  {selectedInGroup.length} selected
                                </span>
                              )}
                            </label>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  exportExtractedToExcel(
                                    selectedInGroup.length > 0 ? selectedInGroup : group.items,
                                    `TelePulse_${group.label}`
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold"
                              >
                                <FileSpreadsheet className="w-3 h-3" />
                                <span>Excel (.xlsx)</span>
                              </button>
                              {(onSendContactsToBroadcast || onNavigateToBroadcast) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    pushExtractedToBroadcast(
                                      selectedInGroup.length > 0 ? selectedInGroup : group.items,
                                      `Filtered ${group.label}`,
                                      group.id
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold"
                                >
                                  <Send className="w-3 h-3" />
                                  <span>Broadcast ({selectedInGroup.length || group.items.length})</span>
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="overflow-x-auto max-h-[320px] overflow-y-auto">
                            <table className="w-full text-left text-xs">
                              <thead className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-400 uppercase tracking-wider font-semibold sticky top-0 bg-white dark:bg-neutral-900">
                                <tr>
                                  <th className="py-2 px-3 w-8"></th>
                                  <th className="py-2 px-3">Name</th>
                                  <th className="py-2 px-3">Phone Number</th>
                                  <th className="py-2 px-3">Email Address</th>
                                  <th className="py-2 px-3">Username</th>
                                  <th className="py-2 px-3">ID Number</th>
                                  <th className="py-2 px-3">Source</th>
                                  <th className="py-2 px-3 text-right">Actions</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/60">
                                {group.items.map((c) => (
                                  <tr key={c.id} className="hover:bg-neutral-50/60 dark:hover:bg-neutral-800/40">
                                    <td className="py-2 px-3">
                                      <input
                                        type="checkbox"
                                        checked={selectedExtractedIds.includes(c.id)}
                                        onChange={(e) =>
                                          setSelectedExtractedIds((prev) =>
                                            e.target.checked ? [...prev, c.id] : prev.filter((id) => id !== c.id)
                                          )
                                        }
                                      />
                                    </td>
                                    <td className="py-2 px-3 font-medium text-neutral-900 dark:text-white">
                                      <div className="flex items-center gap-2 min-w-0">
                                        <ContactAvatar id={c.id} name={c.name} avatarUrl={resolveExtractedAvatar(c)} size="xs" />
                                        <span className="truncate">{c.name}</span>
                                      </div>
                                    </td>
                                    <td className="py-2 px-3 font-mono">{c.phoneNumber || '—'}</td>
                                    <td className="py-2 px-3 font-mono text-sky-600 dark:text-sky-400">{c.email || '—'}</td>
                                    <td className="py-2 px-3 font-mono">{c.username ? `@${c.username.replace(/^@+/, '')}` : '—'}</td>
                                    <td className="py-2 px-3 font-mono text-neutral-500">{c.platformId || '—'}</td>
                                    <td className="py-2 px-3 text-[11px] text-neutral-500">{c.source}</td>
                                    <td className="py-2 px-3 text-right">
                                      <div className="inline-flex items-center justify-end gap-1.5">
                                        {onStartChatAndNavigate && (
                                          <button
                                            type="button"
                                            disabled={startingChatRowId === c.id}
                                            onClick={() => void handleMessageRowInLiveChat(c)}
                                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold disabled:opacity-50"
                                          >
                                            <MessageSquare className="w-3 h-3" />
                                            <span>{startingChatRowId === c.id ? '...' : 'Chat'}</span>
                                          </button>
                                        )}
                                        {!c.id.startsWith('crm_') && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              onAddContactsToCrm(toCrmContactsPayload([c], 'Filtered Multi-Platform'));
                                              setExtractedSavedMsg(`Saved "${c.name}" to Contact Management.`);
                                            }}
                                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-[11px] font-semibold"
                                          >
                                            <UserPlus className="w-3 h-3" />
                                            <span>Save</span>
                                          </button>
                                        )}
                                      </div>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              ) : (
                <div
                  className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm"
                  style={{ padding: `${barMargins.barPadding}px` }}
                >
                  <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-400 uppercase tracking-wider font-semibold sticky top-0 bg-white dark:bg-neutral-900">
                        <tr>
                          <th className="py-2.5 px-3 w-8">
                            <input
                              type="checkbox"
                              checked={
                                filteredExtractedContacts.length > 0 &&
                                filteredExtractedContacts.every((c) => selectedExtractedIds.includes(c.id))
                              }
                              onChange={(e) => {
                                const visibleIds = filteredExtractedContacts.map((c) => c.id);
                                setSelectedExtractedIds((prev) =>
                                  e.target.checked
                                    ? Array.from(new Set([...prev, ...visibleIds]))
                                    : prev.filter((id) => !visibleIds.includes(id))
                                );
                              }}
                            />
                          </th>
                          <th className="py-2.5 px-3">Platform</th>
                          <th className="py-2.5 px-3">Name</th>
                          <th className="py-2.5 px-3">Phone Number</th>
                          <th className="py-2.5 px-3">Email Address</th>
                          <th className="py-2.5 px-3">Username</th>
                          <th className="py-2.5 px-3">ID Number</th>
                          <th className="py-2.5 px-3">Source</th>
                          <th className="py-2.5 px-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/60">
                        {filteredExtractedContacts.length === 0 ? (
                          <tr>
                            <td colSpan={9} className="py-6 text-center text-neutral-500">
                              No contacts match "{extractedSearch || extractedPlatformFilter}".
                            </td>
                          </tr>
                        ) : (
                          filteredExtractedContacts.map((c) => (
                            <tr key={c.id} className="hover:bg-neutral-50/60 dark:hover:bg-neutral-800/40">
                              <td className="py-2 px-3">
                                <input
                                  type="checkbox"
                                  checked={selectedExtractedIds.includes(c.id)}
                                  onChange={(e) =>
                                    setSelectedExtractedIds((prev) =>
                                      e.target.checked ? [...prev, c.id] : prev.filter((id) => id !== c.id)
                                    )
                                  }
                                />
                              </td>
                              <td className="py-2 px-3">
                                <div className="inline-flex items-center gap-1.5 font-semibold">
                                  <PlatformLogo platform={c.platform} size={16} />
                                  <span>{getPlatformMeta(c.platform).name}</span>
                                </div>
                              </td>
                              <td className="py-2 px-3 font-medium text-neutral-900 dark:text-white">
                                <div className="flex items-center gap-2 min-w-0">
                                  <ContactAvatar id={c.id} name={c.name} avatarUrl={resolveExtractedAvatar(c)} size="xs" />
                                  <span className="truncate">{c.name}</span>
                                </div>
                              </td>
                              <td className="py-2 px-3 font-mono">{c.phoneNumber || '—'}</td>
                              <td className="py-2 px-3 font-mono text-sky-600 dark:text-sky-400">{c.email || '—'}</td>
                              <td className="py-2 px-3 font-mono">{c.username ? `@${c.username.replace(/^@+/, '')}` : '—'}</td>
                              <td className="py-2 px-3 font-mono text-neutral-500">{c.platformId || '—'}</td>
                              <td className="py-2 px-3 text-[11px] text-neutral-500">{c.source}</td>
                              <td className="py-2 px-3 text-right">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  {onStartChatAndNavigate && (
                                    <button
                                      type="button"
                                      disabled={startingChatRowId === c.id}
                                      onClick={() => void handleMessageRowInLiveChat(c)}
                                      title="Open Live Chat thread with this contact"
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold disabled:opacity-50"
                                    >
                                      <MessageSquare className="w-3 h-3" />
                                      <span>{startingChatRowId === c.id ? '...' : 'Chat'}</span>
                                    </button>
                                  )}
                                  {!c.id.startsWith('crm_') && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onAddContactsToCrm(toCrmContactsPayload([c], 'Filtered Multi-Platform'));
                                        setExtractedSavedMsg(`Saved "${c.name}" to Contact Management.`);
                                      }}
                                      title="Save to Contact Management"
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-[11px] font-semibold"
                                    >
                                      <UserPlus className="w-3 h-3" />
                                      <span>Save</span>
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      ) : viewTab === 'google_maps' ? (
        <div className="flex flex-col" style={{ gap: `${barMargins.barGap}px` }}>
          {mapsError && (
            <div className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-200 flex items-start justify-between gap-2">
              <div className="space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{mapsError}</span>
                </div>
                {mapsNeedsApiKey && (
                  <p className="text-[11px] opacity-90 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>
                      Enter your Google Maps Platform API key in the setup panel below or link Gmail / Alternative Credentials to run extraction immediately.
                    </span>
                    <a
                      href="https://console.cloud.google.com/google/maps-apis/credentials?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 underline font-semibold text-amber-900 dark:text-amber-100 hover:opacity-80"
                    >
                      <span>Get Google Maps API Key</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </p>
                )}
              </div>
              <button type="button" onClick={() => setMapsError(null)} className="underline font-semibold shrink-0">
                Dismiss
              </button>
            </div>
          )}

          {mapsSavedMsg && (
            <div className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
              <span>{mapsSavedMsg}</span>
              <button type="button" onClick={() => setMapsSavedMsg(null)} className="underline font-semibold">
                Dismiss
              </button>
            </div>
          )}

          {/* BAR 2A: Google Maps Extractor Title & Configuration Bar */}
          <div
            className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm space-y-4"
            style={{ padding: `${barMargins.barPadding}px` }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-rose-500" />
                  <span>Google Maps Contact Extractor (Phone Numbers, Email Addresses, Usernames &amp; Place IDs)</span>
                </h2>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Queries Google Places API (New) or Open Directory, identifies Telegram, WhatsApp, Viber, Instagram, Facebook, TikTok, Snapchat, and Email contacts in order, and exports Excel (.xlsx) sheets.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowMapsConfigPanel((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                    mapsApiConfigured || hasBundledClientMapsKey
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25'
                      : mapsConfigStatus?.anyMethodReady
                      ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30 hover:bg-sky-500/25'
                      : mapsApiConfigured === null && mapsStatusLoading
                      ? 'bg-neutral-500/15 text-neutral-600 dark:text-neutral-300 border border-neutral-500/30'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 hover:bg-amber-500/25'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      mapsApiConfigured || hasBundledClientMapsKey
                        ? 'bg-emerald-500'
                        : mapsConfigStatus?.anyMethodReady
                        ? 'bg-sky-500'
                        : mapsApiConfigured === null && mapsStatusLoading
                        ? 'bg-neutral-400 animate-pulse'
                        : 'bg-amber-500'
                    }`}
                  />
                  <span>
                    {mapsApiConfigured || hasBundledClientMapsKey
                      ? `Google Maps API Connected${mapsConnections.length > 0 ? ` (${mapsConnections.length})` : ''}`
                      : mapsConfigStatus?.gmailConfigured
                      ? `Gmail Connected (${mapsConfigStatus.gmailEmail})`
                      : mapsConfigStatus?.otherCredentialConfigured
                      ? `${mapsConfigStatus.otherCredentialProvider} Connected`
                      : mapsApiConfigured === null && mapsStatusLoading
                      ? 'Checking API Status...'
                      : 'Connect API Key / Email'}
                  </span>
                </button>
                <a
                  href="https://console.cloud.google.com/google/maps-apis/credentials?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200 transition-colors"
                  title="Open Google Cloud Console to create or manage your Google Maps API key"
                >
                  <KeyRound className="w-3 h-3 text-sky-500" />
                  <span>API Key Link</span>
                  <ExternalLink className="w-3 h-3 opacity-70" />
                </a>
                <button
                  type="button"
                  onClick={() => setShowMapsConfigPanel((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-sky-500/40 bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-900/50 text-[11px] font-semibold text-sky-700 dark:text-sky-300"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-sky-500" />
                  <span>{showMapsConfigPanel ? 'Hide API & Email Setup' : 'Configure API Key / Email Connect'}</span>
                </button>
              </div>
            </div>

            {showMapsConfigPanel && (
              <div className="p-4 rounded-xl border border-sky-200 dark:border-sky-900/60 bg-sky-50/50 dark:bg-neutral-950/80 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setMapsConfigTab('email_connect');
                        setMapsConfigMsg(null);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1.5 transition-colors ${
                        mapsConfigTab === 'email_connect'
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-800'
                      }`}
                    >
                      <Zap className="w-3.5 h-3.5" />
                      <span>Email &amp; Password Auto-Connect</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMapsConfigTab('api_key');
                        setMapsConfigMsg(null);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1.5 transition-colors ${
                        mapsConfigTab === 'api_key'
                          ? 'bg-sky-600 text-white shadow-sm'
                          : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-800'
                      }`}
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Google Maps API Key</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMapsConfigTab('other');
                        setMapsConfigMsg(null);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1.5 transition-colors ${
                        mapsConfigTab === 'other'
                          ? 'bg-indigo-600 text-white shadow-sm'
                          : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-800'
                      }`}
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>1-Click Gmail &amp; Other Credentials</span>
                    </button>
                  </div>

                  <div className="text-[11px] text-neutral-500 flex flex-wrap items-center gap-2">
                    <span>
                      Cloud Project Key:{' '}
                      <strong className={mapsConfigStatus?.envConfigured || hasBundledClientMapsKey ? 'text-emerald-600 dark:text-emerald-400' : 'text-neutral-400'}>
                        {mapsConfigStatus?.envConfigured || hasBundledClientMapsKey ? 'Ready' : 'Not Set'}
                      </strong>
                    </span>
                    {mapsConfigStatus?.customKeyConfigured && (
                      <span>
                        Custom Key: <strong className="font-mono text-sky-600 dark:text-sky-400">{mapsConfigStatus.customKeyMask}</strong>
                      </span>
                    )}
                    {mapsConfigStatus?.gmailConfigured && (
                      <span>
                        Account: <strong className="text-emerald-600 dark:text-emerald-400">{mapsConfigStatus.gmailEmail}</strong>
                      </span>
                    )}
                  </div>
                </div>

                {mapsConfigMsg && (
                  <div
                    className={`p-2.5 rounded-lg text-[11px] font-medium flex items-center justify-between gap-2 ${
                      mapsConfigMsg.type === 'success'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                        : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30'
                    }`}
                  >
                    <span>{mapsConfigMsg.text}</span>
                    <button type="button" onClick={() => setMapsConfigMsg(null)} className="underline">
                      Dismiss
                    </button>
                  </div>
                )}

                {mapsConfigTab === 'email_connect' ? (
                  <div className="space-y-2.5">
                    <p className="text-[11px] text-neutral-600 dark:text-neutral-400">
                      Enter your Email and Password to verify your account and <strong>automatically connect the Google Maps API key</strong> to your Connected List below (website logins also auto-connect automatically).{' '}
                      <a
                        href="https://console.cloud.google.com/google/maps-apis/credentials?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 text-sky-600 dark:text-sky-400 hover:underline font-semibold"
                      >
                        <span>Get Google Maps API Key</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                      <div className="relative">
                        <Mail className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-2.5" />
                        <input
                          type="email"
                          value={connectEmailInput}
                          onChange={(e) => setConnectEmailInput(e.target.value)}
                          placeholder="Account Email (e.g. you@gmail.com)"
                          className="w-full pl-8 pr-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
                        />
                      </div>
                      <div className="relative">
                        <Lock className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-2.5" />
                        <input
                          type={showConnectPassword ? 'text' : 'password'}
                          value={connectPasswordInput}
                          onChange={(e) => setConnectPasswordInput(e.target.value)}
                          placeholder="Password or Gmail App Password"
                          className="w-full pl-8 pr-9 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => setShowConnectPassword((v) => !v)}
                          className="absolute right-2.5 top-2 text-neutral-400 hover:text-neutral-600"
                          title={showConnectPassword ? 'Hide password' : 'Show password'}
                        >
                          {showConnectPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      <input
                        type="password"
                        value={connectOptionalApiKeyInput}
                        onChange={(e) => setConnectOptionalApiKeyInput(e.target.value)}
                        placeholder="Optional Custom API Key (blank = auto-connect)"
                        className="px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-mono"
                      />
                      <button
                        type="button"
                        disabled={isSavingMapsConfig || !connectEmailInput.trim() || !connectPasswordInput}
                        onClick={() => void handleConnectEmailPasswordMaps()}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold shadow-sm"
                      >
                        <Zap className="w-3.5 h-3.5" />
                        <span>{isSavingMapsConfig ? 'Connecting...' : 'Auto-Connect Google Maps API'}</span>
                      </button>
                    </div>
                  </div>
                ) : mapsConfigTab === 'api_key' ? (
                  <div className="space-y-2.5">
                    <p className="text-[11px] text-neutral-600 dark:text-neutral-400">
                      Save a custom Google Maps Platform API key (with Places API New enabled) securely on the server, or use the provisioned Cloud Project key.
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <a
                        href="https://console.cloud.google.com/google/maps-apis/credentials?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-sky-200 dark:border-sky-800/80 bg-white dark:bg-neutral-900 hover:bg-sky-50 dark:hover:bg-sky-950/50 text-sky-700 dark:text-sky-300 font-semibold transition-colors"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>Get / Manage API Key</span>
                        <ExternalLink className="w-3 h-3 opacity-75" />
                      </a>
                      <a
                        href="https://console.cloud.google.com/apis/library/places.googleapis.com?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 font-medium transition-colors"
                      >
                        <span>Enable Places API (New)</span>
                        <ExternalLink className="w-3 h-3 opacity-70" />
                      </a>
                      <a
                        href="https://docs.cloud.google.com/api-keys/docs/add-restrictions-api-keys?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 font-medium transition-colors"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                        <span>Restrict API Key</span>
                        <ExternalLink className="w-3 h-3 opacity-70" />
                      </a>
                      <a
                        href="https://cloud.google.com/maps-platform/terms?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200 underline ml-auto"
                      >
                        <span>Maps Platform Terms</span>
                        <ExternalLink className="w-3 h-3 opacity-70" />
                      </a>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative flex-1 min-w-[240px]">
                        <input
                          type={showCustomMapsKey ? 'text' : 'password'}
                          value={customMapsKeyInput}
                          onChange={(e) => setCustomMapsKeyInput(e.target.value)}
                          placeholder={
                            mapsConfigStatus?.customKeyConfigured
                              ? `Saved (${mapsConfigStatus.customKeyMask}) — paste new AIza... key to add/replace`
                              : 'Paste Google Maps API Key (AIzaSy...)'
                          }
                          className="w-full pr-9 pl-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-mono"
                        />
                        <button
                          type="button"
                          onClick={() => setShowCustomMapsKey((v) => !v)}
                          className="absolute right-2.5 top-2 text-neutral-400 hover:text-neutral-600"
                          title={showCustomMapsKey ? 'Hide API Key' : 'Show API Key'}
                        >
                          {showCustomMapsKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={isSavingMapsConfig || !customMapsKeyInput.trim()}
                        onClick={() => void handleSaveMapsApiKey(false)}
                        className="px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold"
                      >
                        {isSavingMapsConfig ? 'Verifying...' : 'Verify & Add to Connected List'}
                      </button>
                      {mapsConfigStatus?.customKeyConfigured && (
                        <button
                          type="button"
                          disabled={isSavingMapsConfig}
                          onClick={() => void handleMapsConfigAction({ action: 'clear_maps_key' })}
                          className="px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                          <span>Remove Custom Key</span>
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[11px] text-neutral-600 dark:text-neutral-400">
                        Use <strong>1-Click Gmail Connect</strong> (Google Sign-In popup) or link alternative credentials for Open Map Directory extraction.
                      </p>
                      <button
                        type="button"
                        disabled={isSavingMapsConfig}
                        onClick={() => void handleConnectGmailOAuthForMaps()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold shadow-sm"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        <span>1-Click Connect Gmail &amp; Auto-Link Maps API</span>
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                      <input
                        type="text"
                        value={otherProviderInput}
                        onChange={(e) => setOtherProviderInput(e.target.value)}
                        placeholder="Provider (e.g. Custom API / IMAP)"
                        className="px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
                      />
                      <input
                        type="text"
                        value={otherIdentifierInput}
                        onChange={(e) => setOtherIdentifierInput(e.target.value)}
                        placeholder="Account Email or Username"
                        className="px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
                      />
                      <input
                        type="password"
                        value={otherSecretInput}
                        onChange={(e) => setOtherSecretInput(e.target.value)}
                        placeholder="API Key / Password / Token"
                        className="px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
                      />
                      <button
                        type="button"
                        disabled={isSavingMapsConfig || !otherIdentifierInput.trim() || !otherSecretInput}
                        onClick={() => void handleSaveOtherCredentials()}
                        className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold"
                      >
                        Add Credentials
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* BAR 2B: Separate Google Maps API Connected List Bar */}
          <div
            className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm space-y-3"
            style={{ padding: `${barMargins.barPadding}px` }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-emerald-500" />
                <h3 className="text-xs font-bold text-neutral-900 dark:text-white">
                  Google Maps API Connected List ({mapsConnections.length})
                </h3>
                {mapsConfigStatus?.activeConnectionLabel && (
                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">
                    Active: {mapsConfigStatus.activeConnectionLabel}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={mapsStatusLoading}
                  onClick={() => void refreshMapsStatus()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  <RefreshCw className={`w-3 h-3 ${mapsStatusLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh List</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMapsConfigTab('email_connect');
                    setShowMapsConfigPanel(true);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold"
                >
                  <Zap className="w-3 h-3" />
                  <span>+ Connect Email / API Key</span>
                </button>
              </div>
            </div>

            {mapsConnections.length === 0 ? (
              <div className="p-3 rounded-lg border border-dashed border-neutral-300 dark:border-neutral-700 text-[11px] text-neutral-500 flex flex-wrap items-center justify-between gap-2">
                <span>
                  {hasBundledClientMapsKey
                    ? 'Cloud Project Google Maps API key is bundled. Click Refresh List or connect an email account above.'
                    : 'No Google Maps API accounts connected yet. Enter your Email & Password or API Key above to auto-connect.'}
                </span>
                <a
                  href="https://console.cloud.google.com/google/maps-apis/credentials?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline font-semibold shrink-0"
                >
                  <span>Google Cloud API Key Console</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/40 dark:bg-neutral-950/60">
                <table className="w-full text-left text-xs">
                  <thead className="bg-neutral-100/80 dark:bg-neutral-950 text-[10px] uppercase tracking-wider text-neutral-500 border-b border-neutral-200 dark:border-neutral-800">
                    <tr>
                      <th className="px-3 py-2">Account / Connection</th>
                      <th className="px-3 py-2">Method</th>
                      <th className="px-3 py-2">API Key / Credential</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                    {mapsConnections.map((conn) => {
                      const providerLabel =
                        conn.provider === 'env_project_key'
                          ? 'Cloud Project Default'
                          : conn.provider === 'email_password_auto'
                          ? 'Email & Password Auto'
                          : conn.provider === 'gmail_oauth'
                          ? '1-Click Gmail OAuth'
                          : conn.provider === 'custom_api_key'
                          ? 'Custom Maps API Key'
                          : conn.provider === 'other_credentials'
                          ? 'Other Credentials'
                          : 'Gmail Directory';
                      return (
                        <tr key={conn.id} className="hover:bg-neutral-50/70 dark:hover:bg-neutral-800/40">
                          <td className="px-3 py-2">
                            <div className="font-semibold text-neutral-900 dark:text-white flex items-center gap-1.5">
                              <span>{conn.label}</span>
                              {conn.isActive && (
                                <span className="px-1.5 py-0.5 leading-none rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold uppercase">
                                  Active
                                </span>
                              )}
                            </div>
                            {conn.email && conn.label !== conn.email && (
                              <div className="text-[10px] text-neutral-500">{conn.email}</div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-[11px] text-neutral-600 dark:text-neutral-300">
                            {providerLabel}
                          </td>
                          <td className="px-3 py-2 font-mono text-[11px] text-neutral-700 dark:text-neutral-300">
                            {conn.maskedKey}
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                conn.status === 'connected'
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : conn.status === 'quota_exceeded'
                                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  conn.status === 'connected'
                                    ? 'bg-emerald-500'
                                    : conn.status === 'quota_exceeded'
                                    ? 'bg-amber-500'
                                    : 'bg-rose-500'
                                }`}
                              />
                              <span>
                                {conn.status === 'connected'
                                  ? 'Connected'
                                  : conn.status === 'quota_exceeded'
                                  ? 'Quota Reached'
                                  : 'Error'}
                              </span>
                              {typeof conn.lastLatencyMs === 'number' && (
                                <span className="opacity-75 font-mono">({conn.lastLatencyMs}ms)</span>
                              )}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {!conn.isActive && (
                                <button
                                  type="button"
                                  disabled={isSavingMapsConfig}
                                  onClick={() => void handleActivateMapsConnection(conn.id)}
                                  className="px-2 py-1 rounded border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 text-[10px] font-semibold"
                                >
                                  Use Active
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={testingConnectionId === conn.id}
                                onClick={() => void handleTestMapsConnection(conn.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-[10px] font-semibold text-neutral-700 dark:text-neutral-200"
                              >
                                <Activity className={`w-3 h-3 ${testingConnectionId === conn.id ? 'animate-spin' : ''}`} />
                                <span>{testingConnectionId === conn.id ? 'Testing...' : 'Test'}</span>
                              </button>
                              {conn.removable && (
                                <button
                                  type="button"
                                  disabled={isSavingMapsConfig}
                                  onClick={() => void handleDeleteMapsConnection(conn.id)}
                                  className="p-1 rounded border border-neutral-200 dark:border-neutral-700 text-rose-500 hover:bg-rose-500/10"
                                  title="Remove from Connected List"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* BAR 2C: Separate Google Maps Query & Extraction Options Bar */}
          <div
            className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm space-y-4"
            style={{ padding: `${barMargins.barPadding}px` }}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                  Business / Category Query *
                </label>
                <input
                  type="text"
                  value={mapsQuery}
                  onChange={(e) => setMapsQuery(e.target.value)}
                  placeholder="e.g. Digital Marketing Agency, Dental Clinic"
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                  City / Location (Leave blank for Worldwide Sweep)
                </label>
                <input
                  type="text"
                  value={mapsLocation}
                  onChange={(e) => setMapsLocation(e.target.value)}
                  placeholder="Blank = Worldwide, or New York, London, Dubai..."
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                  Region Code (Optional, 2-letter)
                </label>
                <input
                  type="text"
                  maxLength={2}
                  value={mapsRegionCode}
                  onChange={(e) => setMapsRegionCode(e.target.value.toUpperCase())}
                  placeholder="Global (blank) or US, CA, GB, BD"
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono uppercase"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                  Max Places to Extract (Worldwide)
                </label>
                <select
                  value={mapsMaxResults}
                  onChange={(e) => setMapsMaxResults(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                >
                  <option value={20}>20 places (Quick)</option>
                  <option value={60}>60 places</option>
                  <option value={120}>120 places</option>
                  <option value={250}>250 places</option>
                  <option value={500}>500 places</option>
                  <option value={1000}>1,000 places</option>
                  <option value={5000}>5,000 places (Max Worldwide Sweep)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                  Credential / Source Mode
                </label>
                <select
                  value={mapsSourceMode}
                  onChange={(e) => setMapsSourceMode(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                >
                  <option value="auto">Auto (Active Key / Linked Creds)</option>
                  <option value="google_maps_api">Google Maps API Key</option>
                  <option value="gmail_directory">Gmail Open Directory</option>
                  <option value="other_credentials">Other Credentials Directory</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mapsWorldwideSweep}
                    onChange={(e) => setMapsWorldwideSweep(e.target.checked)}
                    className="rounded border-neutral-300 text-sky-600"
                  />
                  <span>Worldwide Multi-City Sweep (when City/Location is blank)</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mapsScrapeWebsites}
                    onChange={(e) => setMapsScrapeWebsites(e.target.checked)}
                    className="rounded border-neutral-300 text-sky-600"
                  />
                  <span>Extract published emails &amp; social platform contacts (TG/WA/VB/IG/FB/TT/SC) from websites</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-sky-700 dark:text-sky-300 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mapsDeepSearch}
                    onChange={(e) => {
                      setMapsDeepSearch(e.target.checked);
                      if (e.target.checked) {
                        setMapsWorldwideSweep(true);
                        setMapsScrapeWebsites(true);
                      }
                    }}
                    className="rounded border-sky-400 text-sky-600"
                  />
                  <span>Deep Search (expand categories &amp; cross-check all platforms)</span>
                </label>
                {canUseTelegram && (
                  <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mapsCheckTelegram}
                      onChange={(e) => setMapsCheckTelegram(e.target.checked)}
                      className="rounded border-neutral-300 text-sky-600"
                    />
                    <span>Verify Telegram accounts via active MTProto</span>
                  </label>
                )}
                <BatchSizeSelector
                  value={filterBatchSize}
                  onChange={(sz) => {
                    setFilterBatchSize(sz);
                    setMapsMaxResults(Math.min(5000, sz));
                  }}
                  label="Batch"
                  compact
                />
              </div>

              <button
                type="button"
                onClick={() => void handleRunGoogleMapsExtract()}
                disabled={isExtractingMaps || !mapsQuery.trim()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold shadow-sm"
              >
                <MapPin className={`w-3.5 h-3.5 ${isExtractingMaps ? 'animate-pulse' : ''}`} />
                <span>
                  {isExtractingMaps
                    ? 'Extracting Worldwide Places...'
                    : `Extract Up to ${mapsMaxResults.toLocaleString()} Places`}
                </span>
              </button>
            </div>
          </div>

          {mapsContacts.length > 0 && (
            <>
              {/* BAR 3A: Separate Filtering & Multi-Select Bar (Exact 8-Platform Sequence) */}
              <div
                className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm space-y-3"
                style={{ padding: `${barMargins.barPadding}px` }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setMapsPlatformFilter('all')}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        mapsPlatformFilter === 'all'
                          ? 'bg-sky-600 border-sky-600 text-white'
                          : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                      }`}
                    >
                      All Platforms ({mapsBaseFilteredContacts.length})
                    </button>
                    {ORGANIZED_PLATFORM_SEQUENCE.map((plat) => {
                      const count = mapsPlatformCounts[plat.id] || 0;
                      const isActive = mapsPlatformFilter === plat.id;
                      return (
                        <button
                          key={plat.id}
                          type="button"
                          onClick={() => setMapsPlatformFilter(plat.id)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                            isActive
                              ? 'bg-sky-600 border-sky-600 text-white shadow-sm'
                              : count > 0
                              ? 'border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                              : 'border-neutral-200/70 dark:border-neutral-800 text-neutral-400 opacity-65 hover:opacity-100'
                          }`}
                        >
                          <PlatformLogo platform={plat.badgePlatform} size={14} />
                          <span>{plat.label}</span>
                          <span className="px-1.5 py-0.5 leading-none rounded-full bg-black/15 dark:bg-white/15 text-[11px] font-mono">
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="inline-flex items-center rounded-lg border border-neutral-200 dark:border-neutral-700 p-0.5 bg-neutral-50 dark:bg-neutral-950 shrink-0">
                    <button
                      type="button"
                      onClick={() => setMapsDisplayMode('categorized')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                        mapsDisplayMode === 'categorized'
                          ? 'bg-sky-600 text-white'
                          : 'text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      <LayoutGrid className="w-3 h-3" />
                      <span>Categorized</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMapsDisplayMode('flat')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                        mapsDisplayMode === 'flat'
                          ? 'bg-sky-600 text-white'
                          : 'text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      <List className="w-3 h-3" />
                      <span>Combined Table</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={mapsFieldFilter}
                      onChange={(e) => setMapsFieldFilter(e.target.value as any)}
                      className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
                    >
                      <option value="all">All Fields ({mapsContacts.length})</option>
                      <option value="phone">With Phone ({mapsContacts.filter((c) => Boolean(c.phoneNumber)).length})</option>
                      <option value="email">With Email ({mapsContacts.filter((c) => Boolean(c.email)).length})</option>
                      <option value="username">With Username ({mapsContacts.filter((c) => Boolean(c.username)).length})</option>
                      <option value="id">With Place ID ({mapsContacts.filter((c) => Boolean(c.platformId)).length})</option>
                    </select>
                    <input
                      type="text"
                      value={mapsSearch}
                      onChange={(e) => setMapsSearch(e.target.value)}
                      placeholder="Filter business, phone, email, address..."
                      className="px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 w-52"
                    />

                    {/* Multi-Select Controls */}
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedMapsIds((prev) =>
                            Array.from(new Set([...prev, ...filteredMapsContacts.map((c) => c.id)]))
                          )
                        }
                        className="px-2 py-1 text-[11px] font-semibold rounded border border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                      >
                        Select All ({filteredMapsContacts.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedMapsIds([])}
                        className="px-2 py-1 text-[11px] font-semibold rounded border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        Clear ({selectedMapsIds.length})
                      </button>
                      {[50, 100, 200, 500].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setSelectedMapsIds(filteredMapsContacts.slice(0, n).map((c) => c.id))}
                          className="px-2 py-1 text-[11px] font-semibold rounded border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                        >
                          Top {n}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const pool =
                          selectedMapsIds.length > 0
                            ? mapsContacts.filter((c) => selectedMapsIds.includes(c.id))
                            : filteredMapsContacts;
                        exportExtractedToExcel(pool, 'TelePulse_GoogleMaps_Organized_Contacts');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Download Organized Excel (.xlsx)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const pool =
                          selectedMapsIds.length > 0
                            ? mapsContacts.filter((c) => selectedMapsIds.includes(c.id))
                            : filteredMapsContacts;
                        onAddContactsToCrm(toCrmContactsPayload(pool, 'Google Maps Extractor'));
                        setMapsSavedMsg(`Saved ${pool.length} Google Maps contact(s) to Contact Management!`);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Save Selected ({selectedMapsIds.length || filteredMapsContacts.length})</span>
                    </button>
                    {(onSendContactsToBroadcast || onNavigateToBroadcast) && (
                      <button
                        type="button"
                        onClick={() => {
                          const pool =
                            selectedMapsIds.length > 0
                              ? mapsContacts.filter((c) => selectedMapsIds.includes(c.id))
                              : filteredMapsContacts;
                          pushExtractedToBroadcast(pool, 'Google Maps Extractor', mapsPlatformFilter);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 text-xs font-semibold"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Send Selected to Broadcast</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedMapsIds.length > 0) {
                          const removeSet = new Set(selectedMapsIds);
                          setMapsContacts((prev) => prev.filter((c) => !removeSet.has(c.id)));
                          setSelectedMapsIds([]);
                        } else {
                          setMapsContacts([]);
                          setSelectedMapsIds([]);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 hover:bg-red-100 dark:hover:bg-red-900/50 text-red-700 dark:text-red-300 text-xs font-semibold"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>
                        {selectedMapsIds.length > 0
                          ? `Delete Selected (${selectedMapsIds.length})`
                          : 'Delete All'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>

              {/* BAR 3B: Categorized Results Display in Organized 8-Platform Sequence */}
              {mapsDisplayMode === 'categorized' ? (
                <div className="flex flex-col" style={{ gap: `${Math.max(10, Math.round(barMargins.barGap * 0.85))}px` }}>
                  {mapsContactsByPlatform.length === 0 ? (
                    <div
                      className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-center text-xs text-neutral-500"
                      style={{ padding: `${barMargins.barPadding}px` }}
                    >
                      No contacts found for the selected platform/filter criteria.
                    </div>
                  ) : (
                    mapsContactsByPlatform.map((group) => {
                      const groupIds = group.items.map((c) => c.id);
                      const allGroupSelected =
                        groupIds.length > 0 && groupIds.every((id) => selectedMapsIds.includes(id));
                      const selectedInGroup = group.items.filter((c) => selectedMapsIds.includes(c.id));
                      return (
                        <div
                          key={group.id}
                          className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm overflow-hidden"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-neutral-50 dark:bg-neutral-950/70 border-b border-neutral-200 dark:border-neutral-800">
                            <label className="flex items-center gap-2 text-xs font-bold text-neutral-900 dark:text-white cursor-pointer">
                              <input
                                type="checkbox"
                                checked={allGroupSelected}
                                onChange={(e) => {
                                  setSelectedMapsIds((prev) =>
                                    e.target.checked
                                      ? Array.from(new Set([...prev, ...groupIds]))
                                      : prev.filter((id) => !groupIds.includes(id))
                                  );
                                }}
                              />
                              <PlatformLogo platform={group.badgePlatform} size={18} />
                              <span>{group.label}</span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-sky-500/15 text-sky-700 dark:text-sky-300">
                                {group.items.length} contacts
                              </span>
                              {selectedInGroup.length > 0 && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                  {selectedInGroup.length} selected
                                </span>
                              )}
                            </label>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  exportExtractedToExcel(
                                    selectedInGroup.length > 0 ? selectedInGroup : group.items,
                                    `TelePulse_Maps_${group.label}`
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold"
                              >
                                <FileSpreadsheet className="w-3 h-3" />
                                <span>{group.label} Excel (.xlsx)</span>
                              </button>
                              {(onSendContactsToBroadcast || onNavigateToBroadcast) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    pushExtractedToBroadcast(
                                      selectedInGroup.length > 0 ? selectedInGroup : group.items,
                                      `Google Maps · ${group.label}`,
                                      group.id
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold"
                                >
                                  <Send className="w-3 h-3" />
                                  <span>Broadcast ({selectedInGroup.length || group.items.length})</span>
                                </button>
                              )}
                            </div>
                          </div>

                          {group.items.length === 0 ? (
                            <div className="py-5 text-center text-xs text-neutral-500">
                              No {group.label} contacts detected in the current extraction.
                            </div>
                          ) : (
                            <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
                              <table className="w-full text-left text-xs">
                                <thead className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-400 uppercase tracking-wider font-semibold sticky top-0 bg-white dark:bg-neutral-900">
                                  <tr>
                                    <th className="py-2 px-3 w-8"></th>
                                    <th className="py-2 px-3">Business Name</th>
                                    <th className="py-2 px-3">Phone Number</th>
                                    <th className="py-2 px-3">Email Address</th>
                                    <th className="py-2 px-3">Username / Handle</th>
                                    <th className="py-2 px-3">Place ID</th>
                                    <th className="py-2 px-3">Address</th>
                                    <th className="py-2 px-3">Website</th>
                                    <th className="py-2 px-3">Link</th>
                                    <th className="py-2 px-3 text-right">Actions</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/60">
                                  {group.items.map((c) => (
                                    <tr key={c.id} className="hover:bg-neutral-50/60 dark:hover:bg-neutral-800/40">
                                      <td className="py-2 px-3">
                                        <input
                                          type="checkbox"
                                          checked={selectedMapsIds.includes(c.id)}
                                          onChange={(e) =>
                                            setSelectedMapsIds((prev) =>
                                              e.target.checked ? [...prev, c.id] : prev.filter((id) => id !== c.id)
                                            )
                                          }
                                        />
                                      </td>
                                      <td className="py-2 px-3 font-medium text-neutral-900 dark:text-white">
                                        <div className="flex items-center gap-2 min-w-0">
                                          <ContactAvatar id={c.id} name={c.name} avatarUrl={resolveExtractedAvatar(c)} size="xs" />
                                          <span className="truncate">{c.name}</span>
                                        </div>
                                      </td>
                                      <td className="py-2 px-3 font-mono">{c.phoneNumber || '—'}</td>
                                      <td className="py-2 px-3 font-mono text-sky-600 dark:text-sky-400">
                                        {c.email ? (
                                          <span className="inline-flex items-center gap-1">
                                            <Mail className="w-3 h-3" />
                                            {c.email}
                                          </span>
                                        ) : (
                                          '—'
                                        )}
                                      </td>
                                      <td className="py-2 px-3 font-mono">{c.username || '—'}</td>
                                      <td className="py-2 px-3 font-mono text-[11px] text-neutral-500 max-w-[130px] truncate" title={c.platformId}>
                                        {c.platformId || '—'}
                                      </td>
                                      <td className="py-2 px-3 text-[11px] text-neutral-500 max-w-[170px] truncate" title={c.address}>
                                        {c.address || '—'}
                                      </td>
                                      <td className="py-2 px-3 text-[11px] text-neutral-500 max-w-[160px]">
                                        {c.websiteUri ? (
                                          <a
                                            href={c.websiteUri}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="block truncate text-sky-600 dark:text-sky-400 hover:underline"
                                            title={c.websiteUri}
                                          >
                                            {c.websiteUri.replace(/^https?:\/\/(www\.)?/, '')}
                                          </a>
                                        ) : (
                                          '—'
                                        )}
                                      </td>
                                      <td className="py-2 px-3">
                                        {c.googleMapsUri && (
                                          <a
                                            href={c.googleMapsUri}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline text-[11px]"
                                          >
                                            <ExternalLink className="w-3 h-3" />
                                            <span>Maps</span>
                                          </a>
                                        )}
                                      </td>
                                      <td className="py-2 px-3 text-right">
                                        <div className="inline-flex items-center justify-end gap-1.5">
                                          {onStartChatAndNavigate && (c.phoneNumber || c.email || c.username) && (
                                            <button
                                              type="button"
                                              disabled={startingChatRowId === c.id}
                                              onClick={() => void handleMessageRowInLiveChat(c)}
                                              title="Open Live Chat thread"
                                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold disabled:opacity-50"
                                            >
                                              <MessageSquare className="w-3 h-3" />
                                              <span>{startingChatRowId === c.id ? '...' : 'Chat'}</span>
                                            </button>
                                          )}
                                          <button
                                            type="button"
                                            onClick={() => {
                                              onAddContactsToCrm(toCrmContactsPayload([c], 'Google Maps Extractor'));
                                              setMapsSavedMsg(`Saved "${c.name}" to Contact Management.`);
                                            }}
                                            title="Save to Contact Management"
                                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-[11px] font-semibold"
                                          >
                                            <UserPlus className="w-3 h-3" />
                                            <span>Save</span>
                                          </button>
                                        </div>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              ) : (
                <div
                  className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm"
                  style={{ padding: `${barMargins.barPadding}px` }}
                >
                  <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-400 uppercase tracking-wider font-semibold sticky top-0 bg-white dark:bg-neutral-900">
                        <tr>
                          <th className="py-2.5 px-3 w-8">
                            <input
                              type="checkbox"
                              checked={
                                filteredMapsContacts.length > 0 &&
                                filteredMapsContacts.every((c) => selectedMapsIds.includes(c.id))
                              }
                              onChange={(e) => {
                                const visibleIds = filteredMapsContacts.map((c) => c.id);
                                setSelectedMapsIds((prev) =>
                                  e.target.checked
                                    ? Array.from(new Set([...prev, ...visibleIds]))
                                    : prev.filter((id) => !visibleIds.includes(id))
                                );
                              }}
                            />
                          </th>
                          <th className="py-2.5 px-3">Platform</th>
                          <th className="py-2.5 px-3">Business Name</th>
                          <th className="py-2.5 px-3">Phone Number</th>
                          <th className="py-2.5 px-3">Email Address</th>
                          <th className="py-2.5 px-3">Username(s)</th>
                          <th className="py-2.5 px-3">Place ID Number</th>
                          <th className="py-2.5 px-3">Address</th>
                          <th className="py-2.5 px-3">Website / Details</th>
                          <th className="py-2.5 px-3">Link</th>
                          <th className="py-2.5 px-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/60">
                        {filteredMapsContacts.map((c) => {
                          const cat = resolveCategoryPlatform(c);
                          const seqPlat = ORGANIZED_PLATFORM_SEQUENCE.find((p) => p.id === cat);
                          return (
                            <tr key={c.id} className="hover:bg-neutral-50/60 dark:hover:bg-neutral-800/40">
                              <td className="py-2 px-3">
                                <input
                                  type="checkbox"
                                  checked={selectedMapsIds.includes(c.id)}
                                  onChange={(e) =>
                                    setSelectedMapsIds((prev) =>
                                      e.target.checked ? [...prev, c.id] : prev.filter((id) => id !== c.id)
                                    )
                                  }
                                />
                              </td>
                              <td className="py-2 px-3">
                                <div className="inline-flex items-center gap-1.5 font-semibold whitespace-nowrap">
                                  <PlatformLogo platform={seqPlat?.badgePlatform || c.platform} size={15} />
                                  <span>{seqPlat?.label || getPlatformMeta(c.platform).name}</span>
                                </div>
                              </td>
                              <td className="py-2 px-3 font-medium text-neutral-900 dark:text-white">
                                <div className="flex items-center gap-2 min-w-0">
                                  <ContactAvatar id={c.id} name={c.name} avatarUrl={resolveExtractedAvatar(c)} size="xs" />
                                  <span className="truncate">{c.name}</span>
                                </div>
                              </td>
                              <td className="py-2 px-3 font-mono">{c.phoneNumber || '—'}</td>
                              <td className="py-2 px-3 font-mono text-sky-600 dark:text-sky-400">
                                {c.email ? (
                                  <span className="inline-flex items-center gap-1">
                                    <Mail className="w-3 h-3" />
                                    {c.email}
                                  </span>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="py-2 px-3 font-mono">{c.username || '—'}</td>
                              <td className="py-2 px-3 font-mono text-[11px] text-neutral-500 max-w-[140px] truncate" title={c.platformId}>
                                {c.platformId || '—'}
                              </td>
                              <td className="py-2 px-3 text-[11px] text-neutral-500 max-w-[180px] truncate" title={c.address}>
                                {c.address || '—'}
                              </td>
                              <td className="py-2 px-3 text-[11px] text-neutral-500 max-w-[180px]">
                                {c.websiteUri ? (
                                  <a
                                    href={c.websiteUri}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="block truncate text-sky-600 dark:text-sky-400 hover:underline"
                                    title={c.websiteUri}
                                  >
                                    {c.websiteUri.replace(/^https?:\/\/(www\.)?/, '')}
                                  </a>
                                ) : null}
                                {c.notes ? (
                                  <span className="block truncate text-[10px] text-neutral-400" title={c.notes}>
                                    {c.notes}
                                  </span>
                                ) : !c.websiteUri ? (
                                  '—'
                                ) : null}
                              </td>
                              <td className="py-2 px-3">
                                {c.googleMapsUri && (
                                  <a
                                    href={c.googleMapsUri}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline text-[11px]"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                    <span>Maps</span>
                                  </a>
                                )}
                              </td>
                              <td className="py-2 px-3 text-right">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  {onStartChatAndNavigate && (c.phoneNumber || c.email || c.username) && (
                                    <button
                                      type="button"
                                      disabled={startingChatRowId === c.id}
                                      onClick={() => void handleMessageRowInLiveChat(c)}
                                      title="Open Live Chat thread"
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold disabled:opacity-50"
                                    >
                                      <MessageSquare className="w-3 h-3" />
                                      <span>{startingChatRowId === c.id ? '...' : 'Chat'}</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onAddContactsToCrm(toCrmContactsPayload([c], 'Google Maps Extractor'));
                                      setMapsSavedMsg(`Saved "${c.name}" to Contact Management.`);
                                    }}
                                    title="Save to Contact Management"
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-[11px] font-semibold"
                                  >
                                    <UserPlus className="w-3 h-3" />
                                    <span>Save</span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      ) : viewTab === 'phone_checker' && canUseTelegram ? (
        <>
          {uploadError && (
            <div className="p-3 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
              <span>{uploadError}</span>
              <button
                type="button"
                onClick={() => setUploadError(null)}
                className="text-[11px] font-semibold underline"
              >
                Dismiss
              </button>
            </div>
          )}

          {unverifiedCount > 0 && (
            <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">
                  Live Telegram verification unavailable ({unverifiedCount} unverified):{' '}
                </span>
                <span>
                  {firstUnverifiedError ||
                    'Connect at least one active Telegram account in Telegram Accounts to verify live account registration.'}
                </span>
              </div>
            </div>
          )}

          {/* Input / Control Panel */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left 2 Cols: Textarea & Controls */}
            <div className="lg:col-span-2 p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5">
                  <span>Paste Phone Numbers (Local or International, one per line)</span>
                </label>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleLoadDemoDataset}
                    className="text-[11px] text-sky-600 dark:text-sky-400 hover:underline flex items-center gap-1"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>Load Sample Dataset</span>
                  </button>
                  <label className="cursor-pointer text-[11px] text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white flex items-center gap-1">
                    <Upload className="w-3 h-3" />
                    <span>Import TXT/CSV/Excel</span>
                    <input
                      type="file"
                      accept=".txt,.csv,.xlsx,.xls"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60">
                <div className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300">
                  <Globe className="w-3.5 h-3.5 text-sky-500" />
                  <span className="font-medium">
                    Default Country Dial Code (International format +):
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <BatchSizeSelector
                    value={filterBatchSize}
                    onChange={setFilterBatchSize}
                    label="Batch"
                    compact
                  />
                  <select
                    value={defaultCountryCode}
                    onChange={(e) => handleCountryCodeChange(e.target.value)}
                    className="px-2.5 py-1 text-xs rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white font-mono"
                  >
                    <option value="">International Only (+ / 00 required)</option>
                    {COUNTRY_DIAL_CODES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <textarea
                value={rawInput}
                onChange={(e) => setRawInput(e.target.value)}
                rows={6}
                placeholder="01712345678&#10;+14155552671&#10;+447911123456"
                className="w-full font-mono text-xs p-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-1 focus:ring-sky-500"
              />

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setUseMTProtoEngine(!useMTProtoEngine)}
                    className={`flex items-center gap-1.5 px-2.5 py-1 text-[11px] rounded-lg border transition-colors ${
                      useMTProtoEngine
                        ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 font-semibold'
                        : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    <Sparkles className="w-3 h-3 text-amber-500" />
                    <span>
                      {useMTProtoEngine
                        ? 'Engine: Live MTProto Check'
                        : 'Mode: Format Validation Only'}
                    </span>
                  </button>
                  <span className="text-[11px] text-neutral-500">
                    {rawInput.split(/[\n,;]+/).filter((l) => l.trim().length > 0).length} numbers ready
                  </span>
                </div>

                <button
                  onClick={handleRunCheck}
                  disabled={isProcessing || !rawInput.trim()}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:bg-neutral-400 text-white text-xs font-semibold shadow-sm transition-all shadow-sky-600/20"
                >
                  <Search className={`w-3.5 h-3.5 ${isProcessing ? 'animate-spin' : ''}`} />
                  <span>
                    {isProcessing ? 'Scanning Telegram Network...' : 'Verify Telegram Numbers Now'}
                  </span>
                </button>
              </div>
            </div>

            {/* Right Col: Quick Summary & Filter Stats */}
            <div className="p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm space-y-4">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-400">
                Batch Verification Metrics
              </h2>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between p-2 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-100 dark:border-neutral-800/60">
                  <span className="text-xs text-neutral-600 dark:text-neutral-400">Total Scanned</span>
                  <span className="text-xs font-bold text-neutral-900 dark:text-white">{totalTested}</span>
                </div>

                <div className="flex items-center justify-between p-2 rounded-lg bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-100 dark:border-emerald-900/40">
                  <span className="text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                    Active on Telegram
                  </span>
                  <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300">
                    {activeTelegramCount}{' '}
                    {totalTested > 0 && `(${Math.round((activeTelegramCount / totalTested) * 100)}%)`}
                  </span>
                </div>

                <div className="flex items-center justify-between p-2 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-100 dark:border-neutral-800/60">
                  <span className="text-xs text-neutral-600 dark:text-neutral-400 flex items-center gap-1.5">
                    <XCircle className="w-3.5 h-3.5 text-neutral-400" />
                    No Telegram Account
                  </span>
                  <span className="text-xs font-bold text-neutral-800 dark:text-neutral-200">
                    {unregisteredCount}
                  </span>
                </div>

                {unverifiedCount > 0 && (
                  <div className="flex items-center justify-between p-2 rounded-lg bg-sky-50/50 dark:bg-sky-950/20 border border-sky-100 dark:border-sky-900/40">
                    <span className="text-xs text-sky-700 dark:text-sky-400 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-sky-500" />
                      Valid Format (Unverified)
                    </span>
                    <span className="text-xs font-bold text-sky-700 dark:text-sky-300">
                      {unverifiedCount}
                    </span>
                  </div>
                )}

                <div className="flex items-center justify-between p-2 rounded-lg bg-amber-50/40 dark:bg-amber-950/20 border border-amber-100 dark:border-amber-900/40">
                  <span className="text-xs text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                    Invalid Format
                  </span>
                  <span className="text-xs font-bold text-amber-700 dark:text-amber-300">
                    {invalidCount}
                  </span>
                </div>
              </div>

              {results.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                  {activeTelegramCount > 0 ? (
                    <button
                      onClick={handleAddVerifiedToCRM}
                      className="w-full flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors shadow-sm"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Add {activeTelegramCount} Telegram Leads to CRM</span>
                    </button>
                  ) : unverifiedCount > 0 ? (
                    <button
                      onClick={handleAddValidFormatToCRM}
                      className="w-full flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 text-white transition-colors shadow-sm"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Add {unverifiedCount} Normalized Numbers to CRM</span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => void handleIdentifyUsernames()}
                    disabled={isIdentifyingUsernames}
                    className="w-full flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white transition-colors shadow-sm"
                  >
                    <AtSign className={`w-3.5 h-3.5 ${isIdentifyingUsernames ? 'animate-spin' : ''}`} />
                    <span>
                      {isIdentifyingUsernames
                        ? 'Identifying @Usernames...'
                        : `Identify Telegram @Usernames (${withUsernameCount} found)`}
                    </span>
                  </button>

                  {onSendToTelethonEngine && (
                    <div className="space-y-1.5 pt-1 border-t border-neutral-100 dark:border-neutral-800">
                      <label className="flex items-center gap-2 text-[11px] text-neutral-600 dark:text-neutral-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={onlyActiveWithUsername}
                          onChange={(e) => setOnlyActiveWithUsername(e.target.checked)}
                          className="rounded border-neutral-300 text-sky-600 focus:ring-sky-500"
                        />
                        <span>Only active Telegram users with @username</span>
                      </label>
                      <button
                        type="button"
                        onClick={handleSendFilteredToTelethon}
                        disabled={getEligibleTelethonFilteredRows().length === 0}
                        className="w-full flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 disabled:opacity-40 transition-colors"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>
                          Add {getEligibleTelethonFilteredRows().length} to Telethon Dispatch
                        </span>
                      </button>
                    </div>
                  )}

                  {addedSuccess && (
                    <div className="text-[11px] text-emerald-600 dark:text-emerald-400 text-center font-medium">
                      ✓ Contacts successfully saved to TelePulse CRM!
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      onClick={handleExportExcel}
                      className="flex items-center justify-center gap-1 py-1.5 px-2 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-800 dark:text-neutral-200 transition-colors"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Excel (.xlsx)</span>
                    </button>
                    <button
                      onClick={handleExportCSV}
                      className="flex items-center justify-center gap-1 py-1.5 px-2 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-800 dark:text-neutral-200 transition-colors"
                    >
                      <FileText className="w-3.5 h-3.5 text-sky-600" />
                      <span>CSV File</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={handleExportOptInCSV}
                    className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 text-xs font-semibold rounded-lg border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 transition-colors"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Auto-Convert &amp; Export Opt-In CSV</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Verification Results Table */}
          {results.length > 0 && (
            <div className="p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1 p-1 bg-neutral-100 dark:bg-neutral-800 rounded-lg">
                  <button
                    onClick={() => setActiveFilter('all')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      activeFilter === 'all'
                        ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    All ({results.length})
                  </button>
                  <button
                    onClick={() => setActiveFilter('telegram')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      activeFilter === 'telegram'
                        ? 'bg-white dark:bg-neutral-900 text-emerald-600 dark:text-emerald-400 shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    Active ({activeTelegramCount})
                  </button>
                  <button
                    onClick={() => setActiveFilter('with_username')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      activeFilter === 'with_username'
                        ? 'bg-white dark:bg-neutral-900 text-indigo-600 dark:text-indigo-400 shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    @Usernames ({withUsernameCount})
                  </button>
                  <button
                    onClick={() => setActiveFilter('unregistered')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      activeFilter === 'unregistered'
                        ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    Unregistered ({unregisteredCount})
                  </button>
                  {unverifiedCount > 0 && (
                    <button
                      onClick={() => setActiveFilter('unverified')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                        activeFilter === 'unverified'
                          ? 'bg-white dark:bg-neutral-900 text-sky-600 dark:text-sky-400 shadow-sm'
                          : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                      }`}
                    >
                      Unverified ({unverifiedCount})
                    </button>
                  )}
                  <button
                    onClick={() => setActiveFilter('invalid')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      activeFilter === 'invalid'
                        ? 'bg-white dark:bg-neutral-900 text-amber-600 dark:text-amber-400 shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    Invalid ({invalidCount})
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const activeWithHandle = results
                        .filter((r) => r.hasTelegram && Boolean(r.telegramUsername))
                        .map((r) => r.formattedNumber);
                      setSelectedFormattedNumbers(activeWithHandle);
                    }}
                    className="px-2.5 py-1.5 text-[11px] font-semibold rounded-md border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                  >
                    Select Active w/ @Username ({results.filter((r) => r.hasTelegram && Boolean(r.telegramUsername)).length})
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleIdentifyUsernames()}
                    disabled={isIdentifyingUsernames}
                    className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 disabled:opacity-50"
                  >
                    <AtSign className={`w-3.5 h-3.5 ${isIdentifyingUsernames ? 'animate-spin' : ''}`} />
                    <span>{isIdentifyingUsernames ? 'Identifying...' : 'Identify @Usernames'}</span>
                  </button>
                  {onSendToTelethonEngine && (
                    <button
                      type="button"
                      onClick={handleSendFilteredToTelethon}
                      disabled={getEligibleTelethonFilteredRows().length === 0}
                      className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>
                        Add ({getEligibleTelethonFilteredRows().length}) to Telethon Dispatch
                      </span>
                    </button>
                  )}
                  {onSendContactsToBroadcast && (
                    <button
                      type="button"
                      disabled={selectedFormattedNumbers.length === 0 && filteredResults.filter((r) => r.isValid).length === 0}
                      onClick={() => {
                        const pool =
                          selectedFormattedNumbers.length > 0
                            ? results.filter((r) => selectedFormattedNumbers.includes(r.formattedNumber))
                            : filteredResults.filter((r) => r.isValid);
                        const today = new Date().toISOString().slice(0, 10);
                        onSendContactsToBroadcast({
                          preferredPlatform: 'telegram',
                          sourceLabel: 'Telegram Filtering',
                          contacts: pool.map((r) => ({
                            name: r.profileName || (r.telegramUsername ? `@${r.telegramUsername}` : `Lead ${r.formattedNumber.slice(-4)}`),
                            phoneNumber: r.formattedNumber,
                            telegramUsername: r.telegramUsername,
                            telegramUid: r.telegramUid,
                            hasTelegram: r.hasTelegram,
                            telegramStatus: r.status === 'active' ? 'active' : 'inactive',
                            optInStatus: 'explicit_opt_in',
                            optInDate: today,
                            optInSource: 'Telegram Filtering',
                            stage: 'lead',
                          })),
                        });
                      }}
                      className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>
                        Broadcast ({selectedFormattedNumbers.length > 0 ? selectedFormattedNumbers.length : filteredResults.filter((r) => r.isValid).length})
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedFormattedNumbers.length > 0) {
                        const delSet = new Set(selectedFormattedNumbers);
                        setResults((prev) => prev.filter((r) => !delSet.has(r.formattedNumber)));
                        setSelectedFormattedNumbers([]);
                      } else {
                        setResults([]);
                        setSelectedFormattedNumbers([]);
                      }
                    }}
                    className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>
                      {selectedFormattedNumbers.length > 0
                        ? `Delete Selected (${selectedFormattedNumbers.length})`
                        : 'Delete All'}
                    </span>
                  </button>
                  <button
                    onClick={handleCopyNumbers}
                    className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300"
                  >
                    {copied ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {copied
                        ? 'Copied'
                        : activeTelegramCount > 0
                        ? 'Copy Active Numbers'
                        : 'Copy Valid Numbers'}
                    </span>
                  </button>
                </div>
              </div>

              {usernameStatusMsg && (
                <div className="p-2.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-xs text-indigo-700 dark:text-indigo-300">
                  {usernameStatusMsg}
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-400 uppercase tracking-wider font-semibold">
                    <tr>
                      <th className="py-2.5 px-3 w-8">
                        <input
                          type="checkbox"
                          checked={
                            filteredResults.filter((r) => r.isValid).length > 0 &&
                            filteredResults
                              .filter((r) => r.isValid)
                              .every((r) => selectedFormattedNumbers.includes(r.formattedNumber))
                          }
                          onChange={(e) => {
                            const visibleValid = filteredResults
                              .filter((r) => r.isValid)
                              .map((r) => r.formattedNumber);
                            if (e.target.checked) {
                              setSelectedFormattedNumbers((prev) =>
                                Array.from(new Set([...prev, ...visibleValid]))
                              );
                            } else {
                              const visSet = new Set(visibleValid);
                              setSelectedFormattedNumbers((prev) => prev.filter((n) => !visSet.has(n)));
                            }
                          }}
                          className="rounded border-neutral-300"
                        />
                      </th>
                      <th className="py-2.5 px-3">Input Number</th>
                      <th className="py-2.5 px-3">Standardized E.164</th>
                      <th className="py-2.5 px-3">Country</th>
                      <th className="py-2.5 px-3">Telegram Status</th>
                      <th className="py-2.5 px-3">Telegram UID / Handle</th>
                      <th className="py-2.5 px-3">Gateway Source</th>
                      <th className="py-2.5 px-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/60 font-normal">
                    {filteredResults.map((r, idx) => (
                      <tr
                        key={idx}
                        className="hover:bg-neutral-50/50 dark:hover:bg-neutral-800/40 transition-colors"
                      >
                        <td className="py-2.5 px-3">
                          <input
                            type="checkbox"
                            disabled={!r.isValid}
                            checked={selectedFormattedNumbers.includes(r.formattedNumber)}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedFormattedNumbers((prev) =>
                                  prev.includes(r.formattedNumber) ? prev : [...prev, r.formattedNumber]
                                );
                              } else {
                                setSelectedFormattedNumbers((prev) =>
                                  prev.filter((n) => n !== r.formattedNumber)
                                );
                              }
                            }}
                            className="rounded border-neutral-300"
                          />
                        </td>
                        <td className="py-2.5 px-3 font-mono text-neutral-600 dark:text-neutral-400">
                          {r.phoneNumber}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-medium text-neutral-900 dark:text-white">
                          {r.formattedNumber}
                        </td>
                        <td className="py-2.5 px-3 text-neutral-600 dark:text-neutral-300">
                          {r.countryCode}
                        </td>
                        <td className="py-2.5 px-3">
                          {r.hasTelegram ? (
                            <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Has Telegram ({r.status})</span>
                            </div>
                          ) : !r.isValid ? (
                            <div className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-medium">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              <span>Invalid Format</span>
                            </div>
                          ) : r.status === 'unverified' ? (
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-1.5 text-sky-600 dark:text-sky-400 font-medium">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {r.verificationSource === 'Format Check Only'
                                    ? 'Format Valid (Unchecked)'
                                    : 'Unverified (MTProto Offline)'}
                                </span>
                              </div>
                              {r.error && (
                                <div
                                  className="text-[10px] text-amber-600 dark:text-amber-400 max-w-xs truncate"
                                  title={r.error}
                                >
                                  {r.error}
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 text-neutral-500 font-medium">
                              <XCircle className="w-3.5 h-3.5" />
                              <span>No Telegram Account</span>
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-neutral-600 dark:text-neutral-400">
                          {r.hasTelegram ? (
                            <div className="space-y-0.5">
                              {r.telegramUsername && (
                                <span className="text-sky-600 dark:text-sky-400 font-medium">
                                  @{r.telegramUsername}
                                </span>
                              )}
                              <div className="text-[10px] text-neutral-400">{r.telegramUid}</div>
                            </div>
                          ) : (
                            <span>—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-neutral-400 text-[11px]">
                          {r.verificationSource}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            {onStartChatAndNavigate && (
                              <button
                                type="button"
                                onClick={() =>
                                  void onStartChatAndNavigate({
                                    target: r.telegramUsername ? `@${r.telegramUsername.replace(/^@+/, '')}` : r.formattedNumber,
                                    name: r.profileName || r.formattedNumber,
                                    platform: 'telegram',
                                  })
                                }
                                title="Open Live Chat"
                                className="p-1.5 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800 text-sky-500"
                              >
                                <MessageSquare className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setResults((prev) => prev.filter((item) => item.formattedNumber !== r.formattedNumber));
                                setSelectedFormattedNumbers((prev) => prev.filter((n) => n !== r.formattedNumber));
                              }}
                              title="Delete row"
                              className="p-1.5 rounded hover:bg-rose-500/10 text-rose-500"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : viewTab === 'channel_scraper' && canUseTelegram ? (
        /* Channel & Group Scraper View */
        <>
          {scrapeError && (
            <div className="p-3 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
              <span>{scrapeError}</span>
              <button
                type="button"
                onClick={() => setScrapeError(null)}
                className="text-[11px] font-semibold underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {scrapeResponse?.extractionNote && (
            <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <span>{scrapeResponse.extractionNote}</span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left 2 Cols: Target Channel/Group + Joined Dialog Picker + Extraction Settings */}
            <div className="lg:col-span-2 p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-xs font-semibold text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5">
                    <Radio className="w-3.5 h-3.5 text-sky-500" />
                    <span>Target Public Group or Channel (No Admin Permission Required)</span>
                  </h2>
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                    For public Groups/Supergroups, collects members via non-admin search + message/reply/reaction mining. For Broadcast Channels, auto-discovers linked discussion groups &amp; comments.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <BatchSizeSelector
                    value={filterBatchSize}
                    onChange={setFilterBatchSize}
                    label="Batch"
                    compact
                  />
                  <button
                    type="button"
                    onClick={handleLoadJoinedDialogs}
                    disabled={isLoadingDialogs}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/60 transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoadingDialogs ? 'animate-spin' : ''}`} />
                    <span>{isLoadingDialogs ? 'Loading Chats...' : 'Load Joined Channels & Groups'}</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Hash className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={targetChannel}
                    onChange={(e) => setTargetChannel(e.target.value)}
                    placeholder="@public_group_name, https://t.me/group_link, t.me/+invite, or -100123456789"
                    className="w-full pl-8 pr-3 py-2 text-xs font-mono rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-1 focus:ring-sky-500"
                  />
                </div>
              </div>

              {/* Joined Channels & Groups Quick Picker */}
              {dialogs.length > 0 && (
                <div className="p-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
                      Joined Channels &amp; Groups ({dialogs.length}) — {dialogsLoadedSessionLabel}
                    </span>
                    <input
                      type="text"
                      value={dialogSearch}
                      onChange={(e) => setDialogSearch(e.target.value)}
                      placeholder="Filter joined chats..."
                      className="px-2.5 py-1 text-[11px] rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                    />
                  </div>
                  <div className="max-h-44 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-1">
                    {filteredDialogs.map((d) => {
                      const selectVal = d.username ? `@${d.username}` : d.id;
                      const isSelected =
                        targetChannel.trim() === selectVal || targetChannel.trim() === d.id;
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => setTargetChannel(selectVal)}
                          className={`text-left p-2 rounded-lg border text-xs transition-colors flex items-center justify-between gap-2 ${
                            isSelected
                              ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/40 text-sky-900 dark:text-sky-100'
                              : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:border-sky-300 dark:hover:border-sky-700'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-neutral-900 dark:text-white truncate">
                              {d.title}
                            </div>
                            <div className="text-[10px] font-mono text-neutral-500 truncate">
                              {d.username ? `@${d.username}` : d.id}
                              {typeof d.participantsCount === 'number'
                                ? ` • ${d.participantsCount.toLocaleString()} members`
                                : ''}
                            </div>
                          </div>
                          <span
                            className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                              d.type === 'channel'
                                ? 'bg-violet-100 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300'
                                : d.type === 'supergroup'
                                ? 'bg-sky-100 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300'
                                : 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                            }`}
                          >
                            {d.type}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Extraction Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                    Non-Admin Extraction Method
                  </label>
                  <select
                    value={scrapeMode}
                    onChange={(e) => setScrapeMode(e.target.value as any)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white"
                  >
                    <option value="auto">Auto (Members + Linked Group + Comments)</option>
                    <option value="deep_search">Deep A-Z Group Scan (No Admin)</option>
                    <option value="recent_senders">Message, Comment &amp; Reaction Senders</option>
                    <option value="participants">Participants List Only</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                    Filter Inside Results
                  </label>
                  <select
                    value={scrapeFilter}
                    onChange={(e) => setScrapeFilter(e.target.value as any)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white"
                  >
                    <option value="all">All Accessible Members (Recommended)</option>
                    <option value="admins">Admins &amp; Creators Only</option>
                    <option value="search">Filter by Name / Keyword</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                    Max Members Limit
                  </label>
                  <select
                    value={scrapeLimit}
                    onChange={(e) => setScrapeLimit(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white font-mono"
                  >
                    <option value={50}>50 members</option>
                    <option value={100}>100 members</option>
                    <option value={200}>200 members</option>
                    <option value={500}>500 members</option>
                    <option value={1000}>1,000 members</option>
                    <option value={2000}>2,000 members</option>
                  </select>
                </div>
              </div>

              {scrapeFilter === 'search' && (
                <div className="space-y-1">
                  <input
                    type="text"
                    value={scrapeSearchKeyword}
                    onChange={(e) => setScrapeSearchKeyword(e.target.value)}
                    placeholder="Optional keyword to match member names or @usernames (switch Filter above to All to get everyone)..."
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white"
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-neutral-700 dark:text-neutral-300 pt-1">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={excludeBots}
                    onChange={(e) => setExcludeBots(e.target.checked)}
                    className="rounded border-neutral-300 text-sky-600 focus:ring-sky-500"
                  />
                  <span>Exclude Bots</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={excludeDeleted}
                    onChange={(e) => setExcludeDeleted(e.target.checked)}
                    className="rounded border-neutral-300 text-sky-600 focus:ring-sky-500"
                  />
                  <span>Exclude Deleted Accounts</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyWithUsernameOrPhone}
                    onChange={(e) => setOnlyWithUsernameOrPhone(e.target.checked)}
                    className="rounded border-neutral-300 text-sky-600 focus:ring-sky-500"
                  />
                  <span>Only w/ @Username or Phone</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoJoinPublic}
                    onChange={(e) => setAutoJoinPublic(e.target.checked)}
                    className="rounded border-neutral-300 text-sky-600 focus:ring-sky-500"
                  />
                  <span>Auto-join if not a member</span>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                <span className="text-[11px] text-neutral-500 dark:text-neutral-400 max-w-md">
                  Scrapes Telegram User IDs &amp; @usernames (plus public phone numbers if visible) so you can message every extracted member directly via MTProto.
                </span>

                <button
                  type="button"
                  onClick={handleRunChannelScrape}
                  disabled={isScraping || !targetChannel.trim()}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:bg-neutral-400 text-white text-xs font-semibold shadow-sm transition-all shadow-sky-600/20"
                >
                  <Users className={`w-3.5 h-3.5 ${isScraping ? 'animate-pulse' : ''}`} />
                  <span>
                    {isScraping ? 'Scanning Group / Channel...' : 'Scrape Channel / Group Members'}
                  </span>
                </button>
              </div>
            </div>

            {/* Right Col: Scrape Metrics & Export Actions */}
            <div className="p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm space-y-4">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-400">
                Scrape Metrics &amp; Messaging
              </h2>

              {scrapeResponse?.channelInfo && (
                <div className="p-3 rounded-lg border border-sky-200 dark:border-sky-900/60 bg-sky-50/60 dark:bg-sky-950/20 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                      {scrapeResponse.channelInfo.title}
                    </span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase bg-sky-100 dark:bg-sky-900 text-sky-700 dark:text-sky-300">
                      {scrapeResponse.channelInfo.type}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                    {scrapeResponse.channelInfo.username
                      ? `@${scrapeResponse.channelInfo.username}`
                      : scrapeResponse.channelInfo.id}
                    {typeof scrapeResponse.channelInfo.participantsCount === 'number' &&
                      ` • ${scrapeResponse.channelInfo.participantsCount.toLocaleString()} total`}
                  </div>
                  <div className="text-[10px] text-neutral-500">
                    Method:{' '}
                    {scrapeResponse.usedMethod === 'linked_discussion'
                      ? `Linked Group (${scrapeResponse.linkedGroupTitle || 'Discussion'})`
                      : scrapeResponse.usedMethod === 'deep_search'
                      ? 'Non-Admin Deep A-Z Search'
                      : scrapeResponse.usedMethod === 'recent_senders'
                      ? 'Messages, Comments & Reactions'
                      : 'Group Participants List'}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between p-2 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-100 dark:border-neutral-800/60">
                  <span className="text-xs text-neutral-600 dark:text-neutral-400">Extracted Members</span>
                  <span className="text-xs font-bold text-neutral-900 dark:text-white">
                    {scrapedMembers.length}
                  </span>
                </div>

                <div className="flex items-center justify-between p-2 rounded-lg bg-sky-50/50 dark:bg-sky-950/20 border border-sky-100 dark:border-sky-900/40">
                  <span className="text-xs text-sky-700 dark:text-sky-400 flex items-center gap-1.5">
                    <AtSign className="w-3.5 h-3.5 text-sky-500" />
                    With @Username
                  </span>
                  <span className="text-xs font-bold text-sky-700 dark:text-sky-300">
                    {scrapedWithUsernameCount}
                  </span>
                </div>

                <div className="flex items-center justify-between p-2 rounded-lg bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-100 dark:border-emerald-900/40">
                  <span className="text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-emerald-500" />
                    With Public Phone
                  </span>
                  <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300">
                    {scrapedWithPhoneCount}
                  </span>
                </div>

                <div className="flex items-center justify-between p-2 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-100 dark:border-neutral-800/60">
                  <span className="text-xs text-neutral-600 dark:text-neutral-400 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                    Recently Active
                  </span>
                  <span className="text-xs font-bold text-neutral-800 dark:text-neutral-200">
                    {scrapedRecentCount}
                  </span>
                </div>
              </div>

              {scrapedMembers.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                  {onSendBroadcastToScraped && (
                    <button
                      type="button"
                      onClick={() => setShowBulkComposer((v) => !v)}
                      className="w-full flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 text-white transition-colors shadow-sm"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>
                        Send Text Message to {(filteredScrapedMembers.length || scrapedMembers.length).toLocaleString()} Members
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleAddScrapedMembersToCRM}
                    className="w-full flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors shadow-sm"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>
                      Add {(filteredScrapedMembers.length || scrapedMembers.length).toLocaleString()} Members to CRM
                    </span>
                  </button>

                  {onSendToTelethonEngine && (() => {
                    const selectedPool =
                      selectedScrapedUids.length > 0
                        ? scrapedMembers.filter((m) => selectedScrapedUids.includes(m.telegramUid))
                        : filteredScrapedMembers;
                    const eligibleScraped = onlyScrapedWithUsername
                      ? selectedPool.filter((m) => !m.isBot && Boolean(m.telegramUsername))
                      : selectedPool.filter((m) => !m.isBot);
                    return (
                      <div className="space-y-1.5 pt-1 border-t border-neutral-100 dark:border-neutral-800">
                        <label className="flex items-center gap-2 text-[11px] text-neutral-600 dark:text-neutral-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={onlyScrapedWithUsername}
                            onChange={(e) => setOnlyScrapedWithUsername(e.target.checked)}
                            className="rounded border-neutral-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          <span>Only active users with @username</span>
                        </label>
                        <button
                          type="button"
                          disabled={eligibleScraped.length === 0}
                          onClick={() => {
                            if (eligibleScraped.length === 0) return;
                            onSendToTelethonEngine(
                              eligibleScraped.map((m, idx) => ({
                                id: `scr_${m.telegramUid}_${idx}`,
                                phone:
                                  m.hasPhone && m.phoneNumber
                                    ? m.phoneNumber
                                    : m.telegramUsername
                                    ? `@${m.telegramUsername.replace(/^@+/, '')}`
                                    : m.telegramUid,
                                firstName: m.fullName || 'Member',
                                username: m.telegramUsername ? m.telegramUsername.replace(/^@+/, '') : undefined,
                                userId: m.telegramUid,
                                source: 'Channel Scraper',
                              }))
                            );
                          }}
                          className="w-full flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg border border-indigo-500/40 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 disabled:opacity-40 transition-colors"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>
                            Add {eligibleScraped.length.toLocaleString()} to Telethon Dispatch
                          </span>
                        </button>
                      </div>
                    );
                  })()}

                  {scrapedWithPhoneCount > 0 && (
                    <button
                      type="button"
                      onClick={handleSendScrapedPhonesToChecker}
                      className="w-full flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg border border-sky-300 dark:border-sky-800 text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/30 transition-colors"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Verify {scrapedWithPhoneCount} Phones in Checker</span>
                    </button>
                  )}

                  {addedScrapedSuccess && (
                    <div className="text-[11px] text-emerald-600 dark:text-emerald-400 text-center font-medium">
                      ✓ Scraped members saved to TelePulse CRM!
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleExportScrapedExcel}
                      className="flex items-center justify-center gap-1 py-1.5 px-2 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-800 dark:text-neutral-200 transition-colors"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Excel (.xlsx)</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportScrapedCSV}
                      className="flex items-center justify-center gap-1 py-1.5 px-2 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-800 dark:text-neutral-200 transition-colors"
                    >
                      <FileText className="w-3.5 h-3.5 text-sky-600" />
                      <span>CSV File</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Bulk Text Message Composer for Scraped Members */}
          {showBulkComposer && scrapedMembers.length > 0 && onSendBroadcastToScraped && (
            <div className="p-5 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/40 dark:bg-sky-950/20 shadow-sm space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                    <MessageSquare className="w-4 h-4 text-sky-500" />
                    <span>
                      Send Bulk Telegram Text Message to {(filteredScrapedMembers.length || scrapedMembers.length).toLocaleString()} Scraped Members
                    </span>
                  </h3>
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    Automatically routes via @username, Telegram UID, or phone number using your connected MTProto session. Supports <code className="font-mono">{'{{name}}'}</code> personalization.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowBulkComposer(false)}
                  className="text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
                >
                  Close
                </button>
              </div>

              <textarea
                value={bulkMessageText}
                onChange={(e) => setBulkMessageText(e.target.value)}
                rows={3}
                placeholder="Write your Telegram message here..."
                className="w-full text-xs p-3 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-sky-500"
              />

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 text-xs text-neutral-700 dark:text-neutral-300">
                  <label className="flex items-center gap-1.5">
                    <span>Min Delay (s):</span>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={bulkMinDelay}
                      onChange={(e) => setBulkMinDelay(Number(e.target.value) || 2)}
                      className="w-16 px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 font-mono text-xs"
                    />
                  </label>
                  <label className="flex items-center gap-1.5">
                    <span>Max Delay (s):</span>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={bulkMaxDelay}
                      onChange={(e) => setBulkMaxDelay(Number(e.target.value) || 6)}
                      className="w-16 px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 font-mono text-xs"
                    />
                  </label>
                </div>

                <button
                  type="button"
                  onClick={handleDispatchBulkToScraped}
                  disabled={isDispatchingBulk || !bulkMessageText.trim()}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:bg-neutral-400 text-white text-xs font-semibold shadow-sm"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>
                    {isDispatchingBulk ? 'Launching MTProto Dispatch...' : 'Save to CRM & Send Messages Now'}
                  </span>
                </button>
              </div>

              {bulkDispatchFeedback && (
                <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300">
                  {bulkDispatchFeedback}
                </div>
              )}
            </div>
          )}

          {/* Quick Single DM Panel */}
          {dmTargetMember && (
            <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-neutral-900 dark:text-white">
                  Direct Message → {dmTargetMember.fullName}{' '}
                  <span className="font-mono text-sky-600 dark:text-sky-400">
                    ({dmTargetMember.telegramUsername ? `@${dmTargetMember.telegramUsername}` : dmTargetMember.telegramUid})
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setDmTargetMember(null);
                    setDmFeedback(null);
                  }}
                  className="text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
                >
                  Cancel
                </button>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={dmText}
                  onChange={(e) => setDmText(e.target.value)}
                  placeholder="Type direct message..."
                  className="flex-1 px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-white"
                />
                <button
                  type="button"
                  onClick={handleSendSingleDm}
                  disabled={isSendingDm || !dmText.trim()}
                  className="flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-neutral-400 text-white text-xs font-semibold"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{isSendingDm ? 'Sending...' : 'Send DM'}</span>
                </button>
              </div>
              {dmFeedback && (
                <div className="text-[11px] text-neutral-700 dark:text-neutral-300 font-medium">
                  {dmFeedback}
                </div>
              )}
            </div>
          )}

          {/* Scraped Members Table */}
          {scrapedMembers.length > 0 && (
            <div className="p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1 p-1 bg-neutral-100 dark:bg-neutral-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setMemberFilterTab('all')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      memberFilterTab === 'all'
                        ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    All ({scrapedMembers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMemberFilterTab('username')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      memberFilterTab === 'username'
                        ? 'bg-white dark:bg-neutral-900 text-sky-600 dark:text-sky-400 shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    With @Username ({scrapedWithUsernameCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMemberFilterTab('phone')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      memberFilterTab === 'phone'
                        ? 'bg-white dark:bg-neutral-900 text-emerald-600 dark:text-emerald-400 shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    With Phone ({scrapedWithPhoneCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMemberFilterTab('recent')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      memberFilterTab === 'recent'
                        ? 'bg-white dark:bg-neutral-900 text-emerald-600 dark:text-emerald-400 shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    Recently Active ({scrapedRecentCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMemberFilterTab('admins')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      memberFilterTab === 'admins'
                        ? 'bg-white dark:bg-neutral-900 text-violet-600 dark:text-violet-400 shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    Admins ({scrapedAdminsCount})
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedScrapedUids(
                        filteredScrapedMembers
                          .filter((m) => !m.isBot && Boolean(m.telegramUsername))
                          .map((m) => m.telegramUid)
                      )
                    }
                    className="px-2.5 py-1.5 text-[11px] font-semibold rounded-md border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 shrink-0"
                  >
                    Select w/ @Username ({filteredScrapedMembers.filter((m) => !m.isBot && Boolean(m.telegramUsername)).length})
                  </button>
                  {onSendToTelethonEngine && (() => {
                    const selectedPool =
                      selectedScrapedUids.length > 0
                        ? scrapedMembers.filter((m) => selectedScrapedUids.includes(m.telegramUid))
                        : filteredScrapedMembers;
                    const eligibleScraped = onlyScrapedWithUsername
                      ? selectedPool.filter((m) => !m.isBot && Boolean(m.telegramUsername))
                      : selectedPool.filter((m) => !m.isBot);
                    return (
                      <button
                        type="button"
                        disabled={eligibleScraped.length === 0}
                        onClick={() => {
                          if (eligibleScraped.length === 0) return;
                          onSendToTelethonEngine(
                            eligibleScraped.map((m, idx) => ({
                              id: `scr_${m.telegramUid}_${idx}`,
                              phone:
                                m.hasPhone && m.phoneNumber
                                  ? m.phoneNumber
                                  : m.telegramUsername
                                  ? `@${m.telegramUsername.replace(/^@+/, '')}`
                                  : m.telegramUid,
                              firstName: m.fullName || 'Member',
                              username: m.telegramUsername ? m.telegramUsername.replace(/^@+/, '') : undefined,
                              userId: m.telegramUid,
                              source: 'Channel Scraper',
                            }))
                          );
                        }}
                        className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white shrink-0"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Add ({eligibleScraped.length}) to Telethon Dispatch</span>
                      </button>
                    );
                  })()}
                  <input
                    type="text"
                    value={memberTableSearch}
                    onChange={(e) => setMemberTableSearch(e.target.value)}
                    placeholder="Search extracted members..."
                    className="px-2.5 py-1.5 text-xs rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedScrapedUids.length > 0) {
                        const delSet = new Set(selectedScrapedUids);
                        setScrapeResponse((prev) =>
                          prev
                            ? { ...prev, members: prev.members.filter((m) => !delSet.has(m.telegramUid)) }
                            : prev
                        );
                        setSelectedScrapedUids([]);
                      } else {
                        setScrapeResponse((prev) => (prev ? { ...prev, members: [] } : prev));
                        setSelectedScrapedUids([]);
                      }
                    }}
                    className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>
                      {selectedScrapedUids.length > 0
                        ? `Delete Selected (${selectedScrapedUids.length})`
                        : 'Delete All'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyScrapedHandles}
                    className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300 shrink-0"
                  >
                    {copiedUsernames ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedUsernames ? 'Copied' : 'Copy Handles'}</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-400 uppercase tracking-wider font-semibold">
                    <tr>
                      <th className="py-2.5 px-3 w-8">
                        <input
                          type="checkbox"
                          aria-label="Select all scraped members"
                          checked={
                            filteredScrapedMembers.length > 0 &&
                            filteredScrapedMembers.every((m) => selectedScrapedUids.includes(m.telegramUid))
                          }
                          onChange={(e) => {
                            const visibleUids = filteredScrapedMembers.map((m) => m.telegramUid);
                            if (e.target.checked) {
                              setSelectedScrapedUids((prev) => Array.from(new Set([...prev, ...visibleUids])));
                            } else {
                              const visSet = new Set(visibleUids);
                              setSelectedScrapedUids((prev) => prev.filter((id) => !visSet.has(id)));
                            }
                          }}
                          className="rounded border-neutral-300 text-sky-600 focus:ring-sky-500"
                        />
                      </th>
                      <th className="py-2.5 px-3">Member</th>
                      <th className="py-2.5 px-3">@Username</th>
                      <th className="py-2.5 px-3">Telegram UID</th>
                      <th className="py-2.5 px-3">Phone Number</th>
                      <th className="py-2.5 px-3">Activity</th>
                      <th className="py-2.5 px-3">Role</th>
                      <th className="py-2.5 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/60 font-normal">
                    {filteredScrapedMembers.map((m) => (
                      <tr
                        key={m.telegramUid}
                        className="hover:bg-neutral-50/50 dark:hover:bg-neutral-800/40 transition-colors"
                      >
                        <td className="py-2.5 px-3">
                          <input
                            type="checkbox"
                            checked={selectedScrapedUids.includes(m.telegramUid)}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedScrapedUids((prev) =>
                                  prev.includes(m.telegramUid) ? prev : [...prev, m.telegramUid]
                                );
                              } else {
                                setSelectedScrapedUids((prev) =>
                                  prev.filter((id) => id !== m.telegramUid)
                                );
                              }
                            }}
                            className="rounded border-neutral-300 text-sky-600 focus:ring-sky-500"
                          />
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-medium text-neutral-900 dark:text-white">
                              {m.fullName}
                            </span>
                            {m.isPremium && (
                              <span className="px-1.5 py-0.5 text-[10px] rounded bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 font-semibold">
                                Premium
                              </span>
                            )}
                            {m.isVerified && (
                              <span className="px-1.5 py-0.5 text-[10px] rounded bg-sky-100 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 font-semibold">
                                Verified
                              </span>
                            )}
                            {m.isBot && (
                              <span className="px-1.5 py-0.5 text-[10px] rounded bg-neutral-200 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 font-semibold">
                                Bot
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono">
                          {m.telegramUsername ? (
                            <span className="text-sky-600 dark:text-sky-400 font-medium">
                              @{m.telegramUsername}
                            </span>
                          ) : (
                            <span className="text-neutral-400">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-neutral-600 dark:text-neutral-400">
                          {m.telegramUid}
                        </td>
                        <td className="py-2.5 px-3 font-mono">
                          {m.hasPhone ? (
                            <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                              {m.phoneNumber}
                            </span>
                          ) : (
                            <span className="text-neutral-400 text-[11px]">Hidden by privacy</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`text-[11px] font-medium ${
                              m.activityStatus === 'online' || m.activityStatus === 'recently'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : m.activityStatus === 'last_week'
                                ? 'text-sky-600 dark:text-sky-400'
                                : 'text-neutral-500'
                            }`}
                          >
                            {ACTIVITY_LABELS[m.activityStatus]}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                              m.memberRole === 'creator' || m.memberRole === 'admin'
                                ? 'bg-violet-100 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300'
                                : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400'
                            }`}
                          >
                            {m.memberRole === 'sender' ? 'Msg Sender' : m.memberRole}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            {onStartChatAndNavigate && (
                              <button
                                type="button"
                                onClick={() =>
                                  void onStartChatAndNavigate({
                                    target:
                                      m.hasPhone && m.phoneNumber
                                        ? m.phoneNumber
                                        : m.telegramUsername
                                        ? `@${m.telegramUsername.replace(/^@+/, '')}`
                                        : m.telegramUid,
                                    name: m.fullName,
                                    platform: 'telegram',
                                  })
                                }
                                title="Open Live Chat"
                                className="p-1.5 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800 text-sky-500"
                              >
                                <MessageSquare className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setDmTargetMember(m);
                                setDmFeedback(null);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/40"
                            >
                              <Send className="w-3 h-3" />
                              <span>DM</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setScrapeResponse((prev) =>
                                  prev
                                    ? { ...prev, members: prev.members.filter((item) => item.telegramUid !== m.telegramUid) }
                                    : prev
                                );
                                setSelectedScrapedUids((prev) => prev.filter((id) => id !== m.telegramUid));
                              }}
                              title="Delete member"
                              className="p-1.5 rounded hover:bg-rose-500/10 text-rose-500"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : viewTab === 'global_directory' ? (
        <GlobalPhoneDirectoryView
          currentUser={currentUser}
          authToken={authToken}
          onAddContactsToCrm={onAddContactsToCrm}
          onSendContactsToBroadcast={onSendContactsToBroadcast}
          onStartChatAndNavigate={onStartChatAndNavigate}
        />
      ) : null}
    </div>
  );
};
