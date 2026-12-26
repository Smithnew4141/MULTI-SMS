import React, { useState, useEffect, useMemo } from 'react';
import { openAuthenticatedEventSource } from '../utils/sseClient';
import {
  PlugZap,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Search,
  RefreshCw,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  RotateCcw,
  ShieldCheck,
  Bot,
  Smartphone,
  CheckSquare,
  Square,
  Power,
  Activity,
  Settings,
  Shield,
  Mail,
  Globe,
  Sparkles,
  Copy,
  Send,
  X,
  ExternalLink,
  ShieldAlert,
  ClipboardPaste,
  Webhook,
  Layers,
} from 'lucide-react';
import {
  AudienceList,
  Contact,
  IntegrationsSection,
  MessagingPlatform,
  OmnichannelConnection,
  OmnichannelPlatform,
  PlatformConnectionState,
  StatusReportItem,
  StatusVerificationReport,
  TelegramBotConfig,
  TelethonQueuedTarget,
  TextNowProxyNode,
  UserAccount,
  UserbotSession,
  VerifiedBroadcastLog,
} from '../types';
import {
  OMNICHANNEL_PLATFORMS,
  PlatformLogo,
  getPlatformMeta,
} from './PlatformBadge';
import { TelegramAccountsView } from './TelegramAccountsView';
import { BotMessagingHubView } from './BotMessagingHubView';
import { TelethonHubView } from './TelethonHubView';
import { ProxyPoolPanel } from './ProxyPoolPanel';
import { ModuleWebhooksPanel, InlineModuleWebhookCard } from './ModuleWebhooksPanel';
import { AutomationAndVaultPanel } from './AutomationAndVaultPanel';
import { SmsGatewayDirectory } from './SmsGatewayDirectory';
import { WhatsAppConsentPanel } from './WhatsAppConsentPanel';
import {
  PLATFORM_INTEGRATION_LINKS,
  PLATFORM_ORDER_10,
} from '../data/integrationLinksAndSmsGateways';
import {
  ROLE_LABELS,
  canManageGlobalIntegrationRules,
  canUseIntegrationPlatform,
  getEffectiveAssignedPlatforms,
  getPlatformIntegrationAccess,
} from '../utils/rbac';

interface BotPoolSlot {
  id: string;
  label: string;
  type: 'bot_api' | string;
  botUsername?: string;
  botToken?: string;
  enabled: boolean;
  status: string;
  sentCount: number;
  dailyLimit: number;
  lastError?: string;
  lastVerifiedAt?: string;
}

interface TelethonSessionSummary {
  id: string;
  label: string;
  phone?: string;
  apiId?: string;
  dcId?: number | null;
  isConnected: boolean;
  lastVerifiedAt?: string;
  lastError?: string;
  account?: {
    id?: string;
    firstName?: string;
    lastName?: string;
    username?: string;
    phone?: string;
  };
}

interface UnifiedAccountRow {
  uid: string;
  sourceKind: 'omnichannel' | 'telegram_userbot' | 'telegram_bot' | 'telethon';
  rawId: string;
  platform: MessagingPlatform;
  label: string;
  identifier: string;
  modeOrType: string;
  state: PlatformConnectionState;
  isActive: boolean;
  statusText: string;
  detailText: string;
  lastCheckedAt?: string;
  latencyMs?: number;
  statsText: string;
  omnichannelConn?: OmnichannelConnection;
  userbotSession?: UserbotSession;
  botSlot?: BotPoolSlot;
  telethonSession?: TelethonSessionSummary;
}

interface IntegrationsViewProps {
  currentUser: UserAccount;
  authToken: string | null;
  userbotSessions: UserbotSession[];
  onUpsertUserbot: (session: UserbotSession) => void;
  onBulkUpsertUserbots: (sessions: UserbotSession[]) => void;
  onDeleteUserbot: (sessionId: string) => void;
  // Props for embedded Bot System & Recovery + Telegram Settings
  contacts?: Contact[];
  botConfig?: TelegramBotConfig;
  onUpdateBotConfig?: (updates: Partial<TelegramBotConfig>) => void;
  onBulkAddContacts?: (newContacts: Partial<Contact>[]) => void;
  onCampaignLogCreated?: (log: VerifiedBroadcastLog) => void;
  onNavigateToContacts?: () => void;
  queuedTargets?: TelethonQueuedTarget[];
  onSetQueuedTargets?: React.Dispatch<React.SetStateAction<TelethonQueuedTarget[]>>;
  audienceLists?: AudienceList[];
  initialRouting?: {
    section?: IntegrationsSection;
    platform?: MessagingPlatform;
    telegramSubTab?: 'userbot' | 'bot' | 'bot_system' | 'telegram_settings';
    nonce?: number;
  } | null;
  onRouteChange?: (next: {
    section: IntegrationsSection;
    platform: MessagingPlatform;
    telegramSubTab: 'userbot' | 'bot' | 'bot_system' | 'telegram_settings';
  }) => void;
  onNavigateToModuleRoute?: (routePath: string) => void;
}

const ALL_PLATFORM_CARDS: Array<{
  id: MessagingPlatform;
  name: string;
  description: string;
}> = [
  {
    id: 'telegram' as MessagingPlatform,
    name: 'Telegram',
    description: 'MTProto Userbots, Bot API Tokens, Bot System & Recovery, and Telegram Settings.',
  },
  ...OMNICHANNEL_PLATFORMS.map((p) => ({
    id: p.id as MessagingPlatform,
    name: p.name,
    description: p.description,
  })),
].sort((a, b) => {
  const ai = PLATFORM_ORDER_10.indexOf(a.id);
  const bi = PLATFORM_ORDER_10.indexOf(b.id);
  return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
});

const US_CA_AREA_CODES: Record<'US' | 'CA', Array<{ code: string; label: string }>> = {
  US: [
    { code: '415', label: '415 · San Francisco, CA (US)' },
    { code: '646', label: '646 · New York, NY (US)' },
    { code: '312', label: '312 · Chicago, IL (US)' },
    { code: '305', label: '305 · Miami, FL (US)' },
    { code: '214', label: '214 · Dallas, TX (US)' },
  ],
  CA: [
    { code: '416', label: '416 · Toronto, ON (CA)' },
    { code: '647', label: '647 · Greater Toronto, ON (CA)' },
    { code: '514', label: '514 · Montreal, QC (CA)' },
    { code: '604', label: '604 · Vancouver, BC (CA)' },
    { code: '403', label: '403 · Calgary, AB (CA)' },
  ],
};

function parseTextNowPastePreview(rawInput: string): {
  connectSid: string;
  xsrfToken: string;
  username: string;
  detectedFormat: 'curl' | 'cookie_header' | 'sid_only' | 'none';
} {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    return { connectSid: '', xsrfToken: '', username: '', detectedFormat: 'none' };
  }

  let username = '';
  const urlUserMatch = trimmed.match(/textnow\.com\/api\/users\/([^\/\s'"?&#]+)/i);
  if (urlUserMatch?.[1]) {
    try {
      username = decodeURIComponent(urlUserMatch[1]).trim();
    } catch {
      username = urlUserMatch[1].trim();
    }
  }

  const isCurl = /^\s*curl\b/i.test(trimmed) || /(?:^|\s)(?:-H|--header|-b|--cookie)\s+['"]/i.test(trimmed);
  let cookieSource = trimmed;
  const curlCookieMatch =
    trimmed.match(/(?:-H|--header)\s+['"]cookie:\s*([^'"]+)['"]/i) ||
    trimmed.match(/(?:-b|--cookie)\s+['"]([^'"]+)['"]/i) ||
    trimmed.match(/^cookie:\s*(.+)$/im);
  if (curlCookieMatch?.[1]) {
    cookieSource = curlCookieMatch[1].trim();
  }

  const jar: Record<string, string> = {};
  const headerXsrfMatch = trimmed.match(/(?:-H|--header)\s+['"]x-(?:xsrf|csrf)-token:\s*([^'"]+)['"]/i);
  if (headerXsrfMatch?.[1]) {
    jar['XSRF-TOKEN'] = headerXsrfMatch[1].trim();
  }

  if (cookieSource.includes('=')) {
    for (const part of cookieSource.split(';')) {
      const eq = part.indexOf('=');
      if (eq > 0) {
        const k = part.slice(0, eq).trim();
        const v = part.slice(eq + 1).trim();
        if (k && v && !k.includes(' ') && k !== 'curl') {
          jar[k] = v;
        }
      }
    }
  } else {
    jar['connect.sid'] = cookieSource;
  }

  if (!jar['connect.sid']) {
    const sidFallback = trimmed.match(/connect\.sid=([^;\s'"]+)/i);
    if (sidFallback?.[1]) jar['connect.sid'] = sidFallback[1].trim();
  }
  if (!jar['XSRF-TOKEN']) {
    const xsrfFallback = trimmed.match(/XSRF-TOKEN=([^;\s'"]+)/i);
    if (xsrfFallback?.[1]) jar['XSRF-TOKEN'] = xsrfFallback[1].trim();
  }
  if (!jar['_csrf']) {
    const csrfFallback = trimmed.match(/_csrf=([^;\s'"]+)/i);
    if (csrfFallback?.[1]) jar['_csrf'] = csrfFallback[1].trim();
  }

  const rawXsrf = jar['XSRF-TOKEN'] || jar['_csrf'] || '';
  let decodedXsrf = rawXsrf;
  if (rawXsrf) {
    try {
      decodedXsrf = decodeURIComponent(rawXsrf);
    } catch {
      decodedXsrf = rawXsrf;
    }
  }

  return {
    connectSid: jar['connect.sid'] || '',
    xsrfToken: decodedXsrf,
    username,
    detectedFormat: isCurl ? 'curl' : cookieSource.includes('=') ? 'cookie_header' : 'sid_only',
  };
}

export const IntegrationsView: React.FC<IntegrationsViewProps> = ({
  currentUser,
  authToken,
  userbotSessions,
  onUpsertUserbot,
  onBulkUpsertUserbots,
  onDeleteUserbot,
  contacts = [],
  botConfig,
  onUpdateBotConfig,
  onBulkAddContacts,
  onCampaignLogCreated,
  onNavigateToContacts,
  queuedTargets,
  onSetQueuedTargets,
  audienceLists = [],
  initialRouting,
  onRouteChange,
  onNavigateToModuleRoute,
}) => {
  const integrationAccess = getPlatformIntegrationAccess(currentUser);
  const isTeamManager = integrationAccess !== 'none';
  const canManageRules = canManageGlobalIntegrationRules(currentUser);
  const assignedPlatforms = useMemo(() => getEffectiveAssignedPlatforms(currentUser), [currentUser]);
  const visiblePlatformCards = useMemo(
    () => ALL_PLATFORM_CARDS.filter((p) => canUseIntegrationPlatform(currentUser, p.id)),
    [currentUser]
  );

  // Active section inside Integrations & active platform
  const normalizeSection = (
    sec?: IntegrationsSection
  ): 'platforms' | 'proxy_pool' | 'webhooks' | 'automation_vault' => {
    if (sec === 'automation_vault' && isTeamManager) return 'automation_vault';
    if (canManageRules && (sec === 'proxy_pool' || sec === 'webhooks')) return sec;
    return 'platforms';
  };

  const [activeSection, setActiveSection] = useState<
    'platforms' | 'proxy_pool' | 'webhooks' | 'automation_vault'
  >(normalizeSection(initialRouting?.section));
  const [selectedPlatform, setSelectedPlatform] = useState<MessagingPlatform>(() => {
    const requested = initialRouting?.platform || 'whatsapp';
    if (canUseIntegrationPlatform(currentUser, requested)) return requested;
    return visiblePlatformCards[0]?.id || 'whatsapp';
  });
  const [telegramSubMode, setTelegramSubMode] = useState<
    'userbot' | 'bot' | 'bot_system' | 'telegram_settings'
  >(initialRouting?.telegramSubTab || 'userbot');

  // Connected data state
  const [connections, setConnections] = useState<OmnichannelConnection[]>([]);
  const [botSlots, setBotSlots] = useState<BotPoolSlot[]>([]);
  const [telethonSessions, setTelethonSessions] = useState<TelethonSessionSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [verifyingAllStatuses, setVerifyingAllStatuses] = useState(false);
  const [lastVerificationReport, setLastVerificationReport] = useState<StatusVerificationReport | null>(null);
  const [showReportDetails, setShowReportDetails] = useState(true);
  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null);

  // Omnichannel account add/edit form
  const [editingConnId, setEditingConnId] = useState<string | null>(null);
  const [connLabel, setConnLabel] = useState('');
  const [connStatus, setConnStatus] = useState<'active' | 'inactive'>('active');
  const [connDeliveryMode, setConnDeliveryMode] = useState<'live_api' | 'custom_webhook' | 'sandbox_test' | 'direct_login'>('live_api');
  const [connDailyLimit, setConnDailyLimit] = useState<number>(5000);
  const [connCreds, setConnCreds] = useState<Record<string, string>>({});
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, boolean>>({});
  const [savingConn, setSavingConn] = useState(false);
  const [showSetupGuide, setShowSetupGuide] = useState(false);

  // TextNow Email Account Creation (Built-in Server US/Canada Proxy Pool & Tunnel Relay)
  const [tnProxyNodes, setTnProxyNodes] = useState<TextNowProxyNode[]>([]);
  const [tnRefreshingProxies, setTnRefreshingProxies] = useState(false);
  const [tnEmail, setTnEmail] = useState('');
  const [tnPassword, setTnPassword] = useState('');
  const [tnShowPassword, setTnShowPassword] = useState(false);
  const [tnLabel, setTnLabel] = useState('');
  const [tnRegion, setTnRegion] = useState<'AUTO' | 'US' | 'CA'>('AUTO');
  const [tnAreaCode, setTnAreaCode] = useState('415');
  const [tnProxyMode, setTnProxyMode] = useState<'auto_us_ca' | 'custom_proxy'>('auto_us_ca');
  const [tnSelectedProxyId, setTnSelectedProxyId] = useState('');
  const [tnCustomProxyUrl, setTnCustomProxyUrl] = useState('');
  const [tnSavingCustomNode, setTnSavingCustomNode] = useState(false);
  const [creatingTextNow, setCreatingTextNow] = useState(false);
  const [tnChallengeInfo, setTnChallengeInfo] = useState<{
    message: string;
    challengeReason?: string;
    proxyUsed?: TextNowProxyNode | null;
  } | null>(null);
  const [tnVerifyModalOpen, setTnVerifyModalOpen] = useState(false);
  const [tnModalTab, setTnModalTab] = useState<'browser_captcha' | 'proxy_switch'>('browser_captcha');
  const [tnSmartPasteText, setTnSmartPasteText] = useState('');
  const [tnModalError, setTnModalError] = useState<string | null>(null);
  const [tnConnectSid, setTnConnectSid] = useState('');
  const [tnCsrfToken, setTnCsrfToken] = useState('');
  const [tnAssignedNumber, setTnAssignedNumber] = useState('');
  const parsedPastePreview = useMemo(() => parseTextNowPastePreview(tnSmartPasteText), [tnSmartPasteText]);

  // 1-Click Automated connect.sid Retrieval (Login -> Session Cookie) & US/CA Test SMS
  const [tnFetchId, setTnFetchId] = useState('');
  const [tnFetchPassword, setTnFetchPassword] = useState('');
  const [tnFetchShowPwd, setTnFetchShowPwd] = useState(false);
  const [tnFetchPhoneOverride, setTnFetchPhoneOverride] = useState('');
  const [tnFetchLabel, setTnFetchLabel] = useState('');
  const [tnFetchingSession, setTnFetchingSession] = useState(false);
  const [tnOtpChallengeId, setTnOtpChallengeId] = useState<string | null>(null);
  const [tnOtpCode, setTnOtpCode] = useState('');
  const [tnOtpMessage, setTnOtpMessage] = useState('');
  const [tnExtractedSession, setTnExtractedSession] = useState<{
    connectSid: string;
    xsrfToken: string;
    username: string;
    phoneNumber: string;
    autoSaved: boolean;
  } | null>(null);
  const [tnShowExtractedSid, setTnShowExtractedSid] = useState(false);

  const [tnTestConnId, setTnTestConnId] = useState('');
  const [tnTestToPhone, setTnTestToPhone] = useState('');
  const [tnTestMessage, setTnTestMessage] = useState('Hello! Test SMS from TelePulse via TextNow.');
  const [tnSendingTestSms, setTnSendingTestSms] = useState(false);

  // Google Voice 1-Click US/Canada Proxy Account Creation State
  const [gvEmail, setGvEmail] = useState('');
  const [gvPassword, setGvPassword] = useState('');
  const [gvShowPassword, setGvShowPassword] = useState(false);
  const [gvLabel, setGvLabel] = useState('');
  const [gvRegion, setGvRegion] = useState<'AUTO' | 'US' | 'CA'>('AUTO');
  const [gvAreaCode, setGvAreaCode] = useState('415');
  const [gvProxyMode, setGvProxyMode] = useState<'auto_us_ca' | 'custom_proxy'>('auto_us_ca');
  const [gvSelectedProxyId, setGvSelectedProxyId] = useState('');
  const [gvCustomProxyUrl, setGvCustomProxyUrl] = useState('');
  const [creatingGoogleVoice, setCreatingGoogleVoice] = useState(false);

  // Instagram Account Login (Bulk Messaging) State
  const [igUsername, setIgUsername] = useState('');
  const [igEmail, setIgEmail] = useState('');
  const [igPassword, setIgPassword] = useState('');
  const [igShowPassword, setIgShowPassword] = useState(false);
  const [igLabel, setIgLabel] = useState('');
  const [igUserId, setIgUserId] = useState('');
  const [igAccessToken, setIgAccessToken] = useState('');
  const [igWebhookUrl, setIgWebhookUrl] = useState('');
  const [loggingInInstagram, setLoggingInInstagram] = useState(false);

  // Telegram Bot API add/edit form
  const [editingBotId, setEditingBotId] = useState<string | null>(null);
  const [botLabel, setBotLabel] = useState('');
  const [botTokenInput, setBotTokenInput] = useState('');
  const [showBotToken, setShowBotToken] = useState(false);
  const [botDailyLimit, setBotDailyLimit] = useState(50000);
  const [savingBot, setSavingBot] = useState(false);

  // Unified Connected Accounts Table Filters & Multi-Select
  const [searchQuery, setSearchQuery] = useState('');
  const [platformFilter, setPlatformFilter] = useState<'all' | MessagingPlatform>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [selectedRowUids, setSelectedRowUids] = useState<string[]>([]);
  const [busyRowUid, setBusyRowUid] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  useEffect(() => {
    if (!canManageRules && activeSection !== 'platforms') {
      setActiveSection('platforms');
    }
  }, [canManageRules, activeSection]);

  useEffect(() => {
    if (!canUseIntegrationPlatform(currentUser, selectedPlatform) && visiblePlatformCards.length > 0) {
      setSelectedPlatform(visiblePlatformCards[0].id);
    }
  }, [currentUser, selectedPlatform, visiblePlatformCards]);

  useEffect(() => {
    if (!initialRouting) return;
    if (initialRouting.section) {
      setActiveSection(normalizeSection(initialRouting.section));
    }
    if (initialRouting.platform && canUseIntegrationPlatform(currentUser, initialRouting.platform)) {
      setSelectedPlatform(initialRouting.platform);
    }
    if (initialRouting.telegramSubTab && canUseIntegrationPlatform(currentUser, 'telegram')) {
      setSelectedPlatform('telegram');
      setTelegramSubMode(initialRouting.telegramSubTab);
    }
  }, [initialRouting?.section, initialRouting?.platform, initialRouting?.telegramSubTab, initialRouting?.nonce, canManageRules, currentUser]);

  const emitRoute = (
    nextSection: IntegrationsSection,
    nextPlatform: MessagingPlatform,
    nextTgSub: 'userbot' | 'bot' | 'bot_system' | 'telegram_settings'
  ) => {
    onRouteChange?.({ section: nextSection, platform: nextPlatform, telegramSubTab: nextTgSub });
  };

  const fetchAllIntegrations = async () => {
    setLoading(true);
    try {
      const reqs: Promise<void>[] = [];
      if (authToken) {
        reqs.push(
          fetch('/api/omnichannel/state', {
            headers: { Authorization: `Bearer ${authToken}` },
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
              if (data?.success && Array.isArray(data.connections)) {
                setConnections(data.connections);
              }
            })
            .catch(() => {})
        );
        reqs.push(
          fetch('/api/omnichannel/textnow/proxy-nodes', {
            headers: { Authorization: `Bearer ${authToken}` },
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
              if (data?.success && Array.isArray(data.nodes)) {
                setTnProxyNodes(data.nodes);
              }
            })
            .catch(() => {})
        );
        reqs.push(
          fetch('/api/telethon/sessions', {
            headers: { Authorization: `Bearer ${authToken}` },
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
              if (data?.success && Array.isArray(data.sessions)) {
                setTelethonSessions(data.sessions);
              }
            })
            .catch(() => {})
        );
      }
      reqs.push(
        fetch('/api/api-pool', {
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (Array.isArray(data?.apis)) {
              setBotSlots(data.apis.filter((s: BotPoolSlot) => s.type === 'bot_api'));
            }
          })
          .catch(() => {})
      );
      await Promise.all(reqs);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchAllIntegrations();
  }, [authToken]);

  const handleGenerateTextNowPassword = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$';
    let pwd = '';
    for (let i = 0; i < 14; i++) {
      pwd += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    setTnPassword(pwd);
    setTnShowPassword(true);
  };

  const handleRefreshTextNowProxies = async () => {
    if (!authToken || !canManageRules) return;
    setTnRefreshingProxies(true);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/omnichannel/textnow/refresh-proxies', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
        signal: AbortSignal.timeout(15000),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && Array.isArray(data.nodes)) {
        setTnProxyNodes(data.nodes);
        setStatusBanner({
          type: data.verifiedCount > 0 ? 'success' : 'error',
          text:
            data.verifiedCount > 0
              ? `Verified ${data.verifiedCount} live US/Canada proxy node(s) on the server backend.`
              : 'No public US/Canada proxies responded right now. Direct HTTPS routing will be used automatically, or add a SOCKS5/HTTP proxy.',
        });
      }
    } catch (err: any) {
      setStatusBanner({
        type: 'error',
        text: err?.message || 'Proxy scan timed out. Direct HTTPS fallback remains active.',
      });
    } finally {
      setTnRefreshingProxies(false);
    }
  };

  const handleSaveCustomProxyNode = async () => {
    if (!authToken || !canManageRules || !tnCustomProxyUrl.trim()) return;
    setTnSavingCustomNode(true);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/omnichannel/textnow/proxy-nodes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          proxyUrl: tnCustomProxyUrl.trim(),
          region: tnRegion === 'CA' ? 'CA' : 'US',
        }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setStatusBanner({
          type: 'error',
          text: data?.error || 'Could not verify and save custom US/CA proxy node.',
        });
        return;
      }
      if (Array.isArray(data.nodes)) setTnProxyNodes(data.nodes);
      if (data.node?.id) {
        setTnProxyMode('auto_us_ca');
        setTnSelectedProxyId(data.node.id);
      }
      setTnCustomProxyUrl('');
      setStatusBanner({
        type: 'success',
        text: `Verified & saved backend proxy node: ${data.node?.city || data.node?.host} (${data.node?.exitIp}, ${data.node?.latencyMs}ms).`,
      });
    } catch (err: any) {
      setStatusBanner({
        type: 'error',
        text: err?.message || 'Custom proxy verification timed out.',
      });
    } finally {
      setTnSavingCustomNode(false);
    }
  };

  useEffect(() => {
    if (!tnVerifyModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTnVerifyModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tnVerifyModalOpen]);

  const handleSmartPasteChange = (rawText: string) => {
    setTnSmartPasteText(rawText);
    setTnModalError(null);
    const parsed = parseTextNowPastePreview(rawText);
    if (parsed.connectSid) setTnConnectSid(parsed.connectSid);
    if (parsed.xsrfToken) setTnCsrfToken(parsed.xsrfToken);
    if (parsed.username && !tnEmail.trim()) setTnEmail(parsed.username);
  };

  const submitTextNowProvision = async (provisionMode: 'live_tunnel' | 'session_link' | 'sandbox_profile') => {
    if (!authToken || !isTeamManager) return;
    setTnModalError(null);
    const effectiveRawSession = tnSmartPasteText.trim() || tnConnectSid.trim();
    const parsedForSession = parseTextNowPastePreview(effectiveRawSession);
    const effectiveEmail = tnEmail.trim() || parsedForSession.username || tnFetchId.trim();

    if (provisionMode !== 'session_link' && !effectiveEmail) {
      setStatusBanner({
        type: 'error',
        text: 'Enter an Email Address for TextNow account setup.',
      });
      return;
    }
    if (provisionMode !== 'session_link' && tnPassword.trim().length < 6) {
      setStatusBanner({
        type: 'error',
        text: 'Enter a Password (minimum 6 characters).',
      });
      return;
    }
    if (provisionMode === 'session_link' && !effectiveRawSession) {
      const msg = 'Paste your Copy-as-cURL command, Cookie header, or connect.sid value to verify & link your live TextNow account.';
      setTnModalError(msg);
      setStatusBanner({ type: 'error', text: msg });
      return;
    }

    setCreatingTextNow(true);
    setStatusBanner(null);
    if (provisionMode === 'live_tunnel') {
      setTnChallengeInfo(null);
    }
    try {
      const res = await fetch('/api/omnichannel/textnow/create-account', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          email: effectiveEmail,
          password: tnPassword,
          label: tnLabel.trim() || undefined,
          region: tnRegion,
          areaCode: tnAreaCode,
          proxyMode: tnProxyMode,
          proxyNodeId: tnSelectedProxyId || undefined,
          customProxyUrl: tnProxyMode === 'custom_proxy' ? tnCustomProxyUrl.trim() : undefined,
          provisionMode,
          connectSid: provisionMode === 'session_link' ? effectiveRawSession : undefined,
          csrfToken: provisionMode === 'session_link' && tnCsrfToken.trim() ? tnCsrfToken.trim() : undefined,
          assignedPhoneNumber: provisionMode === 'session_link' ? tnAssignedNumber.trim() : undefined,
        }),
        signal: AbortSignal.timeout(25000),
      });
      const data = await res.json().catch(() => null);
      if (data?.challengeRequired) {
        if (data.retrievedConnectSid) setTnConnectSid(String(data.retrievedConnectSid));
        if (data.retrievedCsrfToken) setTnCsrfToken(String(data.retrievedCsrfToken));
        const challengeMsg =
          data.error ||
          'TextNow requested interactive CAPTCHA / Cloudflare verification. Complete verification in the Pop-Up below.';
        setTnChallengeInfo({
          message: challengeMsg,
          challengeReason: data.challengeReason,
          proxyUsed: data.proxyUsed || null,
        });
        setTnModalError(challengeMsg);
        setTnModalTab('browser_captcha');
        setTnVerifyModalOpen(true);
        return;
      }
      if (!res.ok || !data?.success) {
        const errMsg = data?.error || 'Could not provision TextNow account.';
        setTnModalError(errMsg);
        setStatusBanner({
          type: 'error',
          text: errMsg,
        });
        return;
      }
      await fetchAllIntegrations();
      if (data.connection?.id) {
        setTnTestConnId(data.connection.id);
      }
      setStatusBanner({
        type: 'success',
        text: `${data.notice} Line: ${data.connection?.credentials?.fromNumber || 'Assigned'}.`,
      });
      setTnChallengeInfo(null);
      setTnVerifyModalOpen(false);
      setTnModalError(null);
      setTnSmartPasteText('');
      setTnEmail('');
      setTnPassword('');
      setTnLabel('');
      setTnConnectSid('');
      setTnCsrfToken('');
      setTnAssignedNumber('');
    } catch (err: any) {
      const errMsg =
        err?.name === 'TimeoutError'
          ? 'Request timed out after 25s. Please try again or use the Verification Pop-Up.'
          : err?.message || 'Network error while provisioning TextNow account.';
      setTnModalError(errMsg);
      setStatusBanner({
        type: 'error',
        text: errMsg,
      });
    } finally {
      setCreatingTextNow(false);
    }
  };

  const handleCreateTextNowEmailAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitTextNowProvision('live_tunnel');
  };

  const handleOneClickFetchConnectSid = async (useOtp = false) => {
    if (!authToken || !isTeamManager) return;
    if (!useOtp) {
      if (!tnFetchId.trim() || tnFetchPassword.length < 4) {
        setStatusBanner({
          type: 'error',
          text: 'Enter your TextNow Email/Username and Password for 1-click connect.sid retrieval.',
        });
        return;
      }
    } else if (!tnOtpCode.trim() || !tnOtpChallengeId) {
      setStatusBanner({
        type: 'error',
        text: 'Enter the verification OTP code sent to your email by TextNow.',
      });
      return;
    }

    setTnFetchingSession(true);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/omnichannel/textnow/login-fetch-session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(
          useOtp
            ? {
                challengeId: tnOtpChallengeId,
                otpCode: tnOtpCode.trim(),
                assignedPhoneNumber: tnFetchPhoneOverride.trim() || undefined,
                saveConnection: true,
              }
            : {
                emailOrUsername: tnFetchId.trim(),
                password: tnFetchPassword,
                label: tnFetchLabel.trim() || undefined,
                region: tnRegion,
                areaCode: tnAreaCode,
                assignedPhoneNumber: tnFetchPhoneOverride.trim() || undefined,
                proxyMode: tnProxyMode,
                proxyNodeId: tnSelectedProxyId || undefined,
                customProxyUrl: tnProxyMode === 'custom_proxy' ? tnCustomProxyUrl.trim() : undefined,
                saveConnection: true,
              }
        ),
        signal: AbortSignal.timeout(25000),
      });

      const data = await res.json().catch(() => null);
      if (data?.otpRequired && data?.challengeId) {
        setTnOtpChallengeId(String(data.challengeId));
        setTnOtpMessage(
          data.message || data.error || 'Enter the TextNow email verification OTP code below to extract connect.sid.'
        );
        return;
      }
      if (data?.challengeRequired) {
        const challengeMsg =
          data.error ||
          'TextNow requested browser Cloudflare/CAPTCHA verification. Complete login once in the Pop-Up and paste Copy-as-cURL or connect.sid.';
        setTnChallengeInfo({
          message: challengeMsg,
          challengeReason: data.challengeReason,
          proxyUsed: data.proxyUsed || null,
        });
        setTnModalError(challengeMsg);
        setTnModalTab('browser_captcha');
        setTnVerifyModalOpen(true);
        setStatusBanner({ type: 'error', text: challengeMsg });
        return;
      }
      if (!res.ok || !data?.success) {
        setStatusBanner({
          type: 'error',
          text: data?.error || 'Could not retrieve connect.sid cookie from TextNow.',
        });
        return;
      }

      const sr = data.sessionResult || {};
      const sid = String(sr.connectSid || '');
      const xsrf = String(sr.xsrfToken || '');
      const uname = String(sr.username || tnFetchId.trim());
      const phoneNum = String(sr.phoneNumber || tnFetchPhoneOverride.trim() || '');

      setTnOtpChallengeId(null);
      setTnOtpCode('');
      setTnOtpMessage('');
      setTnExtractedSession({
        connectSid: sid,
        xsrfToken: xsrf,
        username: uname,
        phoneNumber: phoneNum,
        autoSaved: Boolean(data.connection),
      });

      // Auto-populate both challenge link & manual Existing TextNow Account forms
      if (sid) setTnConnectSid(sid);
      if (xsrf) setTnCsrfToken(xsrf);
      if (phoneNum) setTnAssignedNumber(phoneNum);
      setConnDeliveryMode('live_api');
      if (!connLabel.trim()) {
        setConnLabel(tnFetchLabel.trim() || `TextNow Live (${phoneNum || uname})`);
      }
      setConnCreds((prev) => ({
        ...prev,
        username: uname || prev.username || '',
        fromNumber: phoneNum || prev.fromNumber || '',
        apiKey: sid || prev.apiKey || '',
        ...(xsrf ? { csrfToken: xsrf } : {}),
      }));

      await fetchAllIntegrations();
      if (data.connection?.id) {
        setTnTestConnId(data.connection.id);
      }

      setStatusBanner({
        type: 'success',
        text: data.notice || 'Retrieved TextNow connect.sid cookie & auto-filled credentials!',
      });
    } catch (err: any) {
      setStatusBanner({
        type: 'error',
        text:
          err?.name === 'TimeoutError'
            ? '1-Click connect.sid retrieval timed out. Retry or switch US/CA proxy node.'
            : err?.message || 'Error retrieving TextNow connect.sid cookie.',
      });
    } finally {
      setTnFetchingSession(false);
    }
  };

  const handleSendTestUsCaSms = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isTeamManager) return;
    if (!tnTestToPhone.trim()) {
      setStatusBanner({ type: 'error', text: 'Enter a US or Canada recipient phone number (+1NXXNXXXXXX).' });
      return;
    }
    if (!tnTestMessage.trim()) {
      setStatusBanner({ type: 'error', text: 'Enter a test SMS message body.' });
      return;
    }
    setTnSendingTestSms(true);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/omnichannel/textnow/test-sms', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          connectionId: tnTestConnId || undefined,
          toPhone: tnTestToPhone.trim(),
          messageText: tnTestMessage.trim(),
        }),
        signal: AbortSignal.timeout(25000),
      });
      const data = await res.json().catch(() => null);
      await fetchAllIntegrations();
      if (!res.ok || !data?.success) {
        setStatusBanner({
          type: 'error',
          text: data?.error || 'Test US/Canada SMS dispatch failed.',
        });
        return;
      }
      if (data.simulated) {
        setStatusBanner({
          type: 'error',
          text: data.warning || 'Sandbox profile only — retrieve a live connect.sid cookie first.',
        });
        return;
      }
      setStatusBanner({
        type: 'success',
        text: data.notice || `Live SMS sent to ${data.toPhone}!`,
      });
    } catch (err: any) {
      setStatusBanner({
        type: 'error',
        text: err?.message || 'Network error sending test US/CA SMS.',
      });
    } finally {
      setTnSendingTestSms(false);
    }
  };

  const handleOneClickCreateGoogleVoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isTeamManager) return;
    const cleanEmail = gvEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setStatusBanner({ type: 'error', text: 'Enter a valid Google / Gmail email address for Google Voice setup.' });
      return;
    }
    setCreatingGoogleVoice(true);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/omnichannel/google-voice/create-account', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          email: cleanEmail,
          password: gvPassword.trim() || undefined,
          label: gvLabel.trim() || undefined,
          region: gvRegion,
          areaCode: gvAreaCode,
          proxyMode: gvProxyMode,
          proxyNodeId: gvSelectedProxyId || undefined,
          customProxyUrl: gvProxyMode === 'custom_proxy' ? gvCustomProxyUrl.trim() : undefined,
        }),
        signal: AbortSignal.timeout(25000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setStatusBanner({
          type: 'error',
          text: data?.error || 'Could not create Google Voice account via US/Canada proxy.',
        });
        return;
      }
      await fetchAllIntegrations();
      setGvEmail('');
      setGvPassword('');
      setGvLabel('');
      setStatusBanner({
        type: 'success',
        text: `${data.notice || 'Google Voice account connected.'} Line: ${data.connection?.credentials?.fromNumber || 'Active US/CA'}.`,
      });
    } catch (err: any) {
      setStatusBanner({
        type: 'error',
        text: err?.message || 'Network error while setting up Google Voice account.',
      });
    } finally {
      setCreatingGoogleVoice(false);
    }
  };

  const handleInstagramLoginConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isTeamManager) return;
    if (!igUsername.trim() && !igEmail.trim() && !igUserId.trim()) {
      setStatusBanner({ type: 'error', text: 'Enter an Instagram username or email address.' });
      return;
    }
    if (!igPassword.trim() && !igAccessToken.trim()) {
      setStatusBanner({ type: 'error', text: 'Enter your Instagram password or Graph API access token.' });
      return;
    }
    setLoggingInInstagram(true);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/omnichannel/instagram/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          username: igUsername.trim() || undefined,
          email: igEmail.trim() || undefined,
          password: igPassword.trim() || undefined,
          label: igLabel.trim() || undefined,
          igUserId: igUserId.trim() || undefined,
          accessToken: igAccessToken.trim() || undefined,
          webhookUrl: igWebhookUrl.trim() || undefined,
        }),
        signal: AbortSignal.timeout(25000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setStatusBanner({
          type: 'error',
          text: data?.error || 'Could not log in to Instagram account.',
        });
        return;
      }
      await fetchAllIntegrations();
      setIgPassword('');
      setIgAccessToken('');
      setIgLabel('');
      setStatusBanner({
        type: 'success',
        text: data.notice || `Instagram account connected & ready for bulk messaging.`,
      });
    } catch (err: any) {
      setStatusBanner({
        type: 'error',
        text: err?.message || 'Network error while connecting Instagram account.',
      });
    } finally {
      setLoggingInInstagram(false);
    }
  };

  useEffect(() => {
    return openAuthenticatedEventSource(authToken, (evt) => {
      const refresh = () => {
        void fetchAllIntegrations();
      };
      evt.addEventListener('omnichannel:sync', refresh);
      evt.addEventListener('api_pool:updated', refresh);
    });
  }, [authToken]);

  const isEmailLoginPlatform = (plat: MessagingPlatform): boolean =>
    plat === 'messenger' || plat === 'tiktok' || plat === 'snapchat';

  const resetOmniForm = (platformOverride?: OmnichannelPlatform) => {
    setEditingConnId(null);
    const targetPlat = platformOverride || selectedPlatform;
    if (platformOverride) setSelectedPlatform(platformOverride);
    setConnLabel('');
    setConnStatus('active');
    setConnDeliveryMode(
      isEmailLoginPlatform(targetPlat) ? 'direct_login' : 'live_api'
    );
    setConnDailyLimit(5000);
    setConnCreds({});
    setRevealedSecrets({});
  };

  const resetBotForm = () => {
    setEditingBotId(null);
    setBotLabel('');
    setBotTokenInput('');
    setBotDailyLimit(50000);
  };

  const handleSelectPlatformCard = (platform: MessagingPlatform) => {
    if (!canUseIntegrationPlatform(currentUser, platform)) return;
    setActiveSection('platforms');
    setSelectedPlatform(platform);
    emitRoute('platforms', platform, telegramSubMode);
    setEditingConnId(null);
    setConnLabel('');
    setConnCreds({});
    setRevealedSecrets({});
    if (platform !== 'telegram') {
      setConnStatus('active');
      setConnDeliveryMode(
        isEmailLoginPlatform(platform) ? 'direct_login' : 'live_api'
      );
      setConnDailyLimit(5000);
    }
  };

  // Save Omnichannel Account
  const handleSaveOmnichannelAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isTeamManager || selectedPlatform === 'telegram') return;
    const isDirect = isEmailLoginPlatform(selectedPlatform);
    const emailVal = String(connCreds.email || '').trim();
    const passwordVal = String(connCreds.password || '');
    const effectiveLabel = connLabel.trim() || (isDirect ? emailVal : '');

    if (isDirect) {
      if (!emailVal || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal)) {
        setStatusBanner({
          type: 'error',
          text: `Enter a valid email address for ${getPlatformMeta(selectedPlatform).name} login.`,
        });
        return;
      }
      if (!editingConnId && passwordVal.trim().length < 4) {
        setStatusBanner({
          type: 'error',
          text: `Enter a valid password (at least 4 characters) for ${getPlatformMeta(selectedPlatform).name}.`,
        });
        return;
      }
    } else {
      if (!effectiveLabel) {
        setStatusBanner({
          type: 'error',
          text: 'Please enter an account / connection label.',
        });
        return;
      }
      if (!editingConnId && activePlatformDef) {
        const missingField = activePlatformDef.credentialFields.find(
          (f) => f.required && !String(connCreds[f.key] || '').trim()
        );
        if (missingField) {
          setStatusBanner({
            type: 'error',
            text: `Required field missing: ${missingField.label}.`,
          });
          return;
        }
      }
    }

    const resolvedDeliveryMode: 'live_api' | 'custom_webhook' | 'sandbox_test' | 'direct_login' =
      connCreds.webhookUrl?.trim() || connCreds.endpointUrl?.trim()
        ? connDeliveryMode === 'sandbox_test'
          ? 'sandbox_test'
          : 'custom_webhook'
        : connCreds.accessToken?.trim() || connCreds.pageAccessToken?.trim()
        ? connDeliveryMode === 'sandbox_test'
          ? 'sandbox_test'
          : 'live_api'
        : isDirect
        ? 'direct_login'
        : connDeliveryMode;

    setSavingConn(true);
    setStatusBanner(null);
    try {
      const url = editingConnId
        ? `/api/omnichannel/connections/${encodeURIComponent(editingConnId)}`
        : '/api/omnichannel/connections';
      const method = editingConnId ? 'PATCH' : 'POST';
      const sanitizedCreds: Record<string, string> = {};
      for (const [k, v] of Object.entries(connCreds)) {
        const trimmed = String(v ?? '').trim();
        if (!trimmed) continue;
        // Skip unchanged masked secrets when editing so saved server credentials stay intact
        if (editingConnId && trimmed.includes('••••')) continue;
        sanitizedCreds[k] = trimmed;
      }
      const res = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          platform: selectedPlatform,
          label: effectiveLabel,
          status: connStatus,
          deliveryMode: resolvedDeliveryMode,
          dailyLimit: connDailyLimit,
          credentials: sanitizedCreds,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setStatusBanner({ type: 'error', text: data?.error || 'Failed to save platform account.' });
        return;
      }
      await fetchAllIntegrations();
      const missingLiveTransport =
        resolvedDeliveryMode === 'direct_login' &&
        !connCreds.webhookUrl?.trim() &&
        !connCreds.accessToken?.trim() &&
        !connCreds.pageAccessToken?.trim();
      setStatusBanner({
        type: 'success',
        text: editingConnId
          ? `Updated ${getPlatformMeta(selectedPlatform).name} account "${effectiveLabel}" (${resolvedDeliveryMode}). Credentials remain saved and active after logout.`
          : missingLiveTransport
          ? `Connected ${getPlatformMeta(selectedPlatform).name} account "${effectiveLabel}". To send & receive live messages in Live Chat, also paste your Access Token or Bridge Webhook URL below or configure the incoming Webhook.`
          : `Connected ${getPlatformMeta(selectedPlatform).name} account "${effectiveLabel}" (${resolvedDeliveryMode}). Credentials are saved on the server and remain active even after Admin logout.`,
      });
      resetOmniForm(selectedPlatform);
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Network error saving account.' });
    } finally {
      setSavingConn(false);
    }
  };

  // Save Telegram Bot API Account
  const handleSaveTelegramBot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isTeamManager) return;
    const trimmedToken = botTokenInput.trim();
    if (!botLabel.trim()) {
      setStatusBanner({ type: 'error', text: 'Please enter a label for this Telegram Bot.' });
      return;
    }
    if (!editingBotId && !trimmedToken) {
      setStatusBanner({ type: 'error', text: 'Please enter a valid Telegram Bot Token.' });
      return;
    }
    setSavingBot(true);
    setStatusBanner(null);
    try {
      let botUsername: string | undefined;
      if (trimmedToken && !trimmedToken.includes('•')) {
        const authHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        };
        const vRes = await fetch('/api/bot/verify', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ botToken: trimmedToken }),
        });
        const vData = await vRes.json().catch(() => null);
        if (!vRes.ok || !vData?.valid) {
          setStatusBanner({
            type: 'error',
            text: vData?.error || 'Invalid Telegram Bot token. Verify token from @BotFather.',
          });
          setSavingBot(false);
          return;
        }
        botUsername = vData.bot?.username;
      } else if (editingBotId) {
        const prevSlot = botSlots.find((b) => b.id === editingBotId);
        botUsername = prevSlot?.botUsername;
      }

      const saveRes = await fetch('/api/api-pool', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          id: editingBotId || undefined,
          label: botLabel.trim(),
          type: 'bot_api',
          botToken: trimmedToken && !trimmedToken.includes('•') ? trimmedToken : undefined,
          botUsername,
          dailyLimit: botDailyLimit,
        }),
      });
      const saveData = await saveRes.json().catch(() => null);
      if (!saveRes.ok || !saveData?.success) {
        setStatusBanner({ type: 'error', text: saveData?.error || 'Failed to save Telegram Bot.' });
        return;
      }
      await fetchAllIntegrations();
      setStatusBanner({
        type: 'success',
        text: editingBotId
          ? `Updated Telegram Bot "${botLabel.trim()}"${botUsername ? ` (@${botUsername})` : ''}.`
          : `Connected Telegram Bot "${botLabel.trim()}"${botUsername ? ` (@${botUsername})` : ''}.`,
      });
      resetBotForm();
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Error connecting Telegram Bot.' });
    } finally {
      setSavingBot(false);
    }
  };

  const handleVerifyAllLiveStatuses = async () => {
    if (!authToken) return;
    setVerifyingAllStatuses(true);
    setStatusBanner(null);
    const nowIso = new Date().toISOString();
    const authHeaders = { Authorization: `Bearer ${authToken}` };
    const reportItems: StatusReportItem[] = [];

    try {
      // 1) Verify all Omnichannel accounts via unified backend probe
      const omniPromise = fetch('/api/omnichannel/connections/verify-all', {
        method: 'POST',
        headers: authHeaders,
      })
        .then(async (res) => {
          const data = await res.json().catch(() => null);
          if (res.ok && data?.success) {
            if (Array.isArray(data.connections)) setConnections(data.connections);
            if (Array.isArray(data.items)) {
              for (const item of data.items) {
                reportItems.push({
                  uid: `oc:${item.id}`,
                  platform: item.platform,
                  sourceKind: 'omnichannel',
                  label: item.label || item.id,
                  state: (item.state || (item.ok ? 'connected' : 'error')) as PlatformConnectionState,
                  ok: Boolean(item.ok),
                  verifiedLive: Boolean(item.verifiedLive),
                  latencyMs: typeof item.latencyMs === 'number' ? item.latencyMs : undefined,
                  httpStatus: typeof item.httpStatus === 'number' ? item.httpStatus : undefined,
                  detail: String(item.detail || ''),
                  checkedAt: item.checkedAt || nowIso,
                });
              }
            }
          }
        })
        .catch(() => {});

      // 2) Verify all Telegram Bot API slots with real getMe checks
      const allowedTelegram = canUseIntegrationPlatform(currentUser, 'telegram');
      const botPromises = allowedTelegram
        ? botSlots.map(async (b) => {
            if (!b.enabled) {
              reportItems.push({
                uid: `bot:${b.id}`,
                platform: 'telegram',
                sourceKind: 'telegram_bot',
                label: b.label,
                state: 'inactive',
                ok: false,
                verifiedLive: false,
                detail: 'Bot slot is manually disabled.',
                checkedAt: nowIso,
              });
              return;
            }
            const t0 = Date.now();
            try {
              const res = await fetch(`/api/api-pool/${encodeURIComponent(b.id)}/verify`, {
                method: 'POST',
                headers: authHeaders,
              });
              const data = await res.json().catch(() => null);
              const state: PlatformConnectionState = res.ok && data?.success
                ? ((data.state as PlatformConnectionState) || 'connected')
                : ((data?.state as PlatformConnectionState) || 'disconnected');
              reportItems.push({
                uid: `bot:${b.id}`,
                platform: 'telegram',
                sourceKind: 'telegram_bot',
                label: b.label,
                state,
                ok: Boolean(res.ok && data?.success),
                verifiedLive: Boolean(res.ok && data?.success),
                latencyMs: typeof data?.latencyMs === 'number' ? data.latencyMs : Date.now() - t0,
                httpStatus: typeof data?.httpStatus === 'number' ? data.httpStatus : undefined,
                detail: data?.message || data?.error || (res.ok ? 'Bot verified.' : 'Bot verification failed.'),
                checkedAt: data?.checkedAt || nowIso,
              });
            } catch (err: any) {
              reportItems.push({
                uid: `bot:${b.id}`,
                platform: 'telegram',
                sourceKind: 'telegram_bot',
                label: b.label,
                state: 'disconnected',
                ok: false,
                verifiedLive: false,
                latencyMs: Date.now() - t0,
                detail: err?.message || 'Could not reach Telegram Bot API.',
                checkedAt: nowIso,
              });
            }
          })
        : [];

      // 3) Verify all Telegram Userbot MTProto sessions
      const ubPromises = allowedTelegram
        ? userbotSessions.map(async (s) => {
            const t0 = Date.now();
            try {
              const res = await fetch(`/api/userbots/${encodeURIComponent(s.id)}/spambot-check`, {
                method: 'POST',
                headers: authHeaders,
              });
              const data = await res.json().catch(() => null);
              const updatedUb: UserbotSession | undefined = data?.userbot || data?.session;
              if (updatedUb) onUpsertUserbot(updatedUb);
              const h = updatedUb?.healthStatus || s.healthStatus;
              const isHealthy = Boolean(
                data?.liveChecked && updatedUb?.isConnected && h === 'active' && updatedUb?.spambotStatus !== 'limited' && updatedUb?.spambotStatus !== 'banned'
              );
              const state: PlatformConnectionState = isHealthy
                ? 'connected'
                : h === 'flood_wait' || h === 'flagged_spambot' || updatedUb?.spambotStatus === 'limited'
                ? 'rate_limited'
                : 'disconnected';
              reportItems.push({
                uid: `ub:${s.id}`,
                platform: 'telegram',
                sourceKind: 'telegram_userbot',
                label: s.label || s.phone,
                state,
                ok: isHealthy,
                verifiedLive: Boolean(data?.liveChecked),
                latencyMs: Date.now() - t0,
                detail:
                  data?.detail ||
                  updatedUb?.spambotMessage ||
                  data?.error ||
                  (isHealthy ? 'Live MTProto session healthy.' : 'MTProto session unreachable.'),
                checkedAt: updatedUb?.lastSpambotCheckAt || nowIso,
              });
            } catch (err: any) {
              reportItems.push({
                uid: `ub:${s.id}`,
                platform: 'telegram',
                sourceKind: 'telegram_userbot',
                label: s.label || s.phone,
                state: 'disconnected',
                ok: false,
                verifiedLive: false,
                latencyMs: Date.now() - t0,
                detail: err?.message || 'Userbot verification failed.',
                checkedAt: nowIso,
              });
            }
          })
        : [];

      // 4) Verify all Telethon StringSession accounts
      const tlPromises = allowedTelegram
        ? telethonSessions.map(async (ts) => {
            const t0 = Date.now();
            try {
              const res = await fetch(`/api/telethon/sessions/${encodeURIComponent(ts.id)}/verify`, {
                method: 'POST',
                headers: authHeaders,
              });
              const data = await res.json().catch(() => null);
              const ok = Boolean(res.ok && data?.success);
              reportItems.push({
                uid: `tl:${ts.id}`,
                platform: 'telegram',
                sourceKind: 'telethon',
                label: ts.label || ts.phone || ts.id,
                state: ok ? 'connected' : 'disconnected',
                ok,
                verifiedLive: ok,
                latencyMs: typeof data?.latencyMs === 'number' ? data.latencyMs : Date.now() - t0,
                detail: ok
                  ? `Telethon session verified${data?.account?.username ? ` (@${data.account.username})` : ''}.`
                  : data?.error || 'Telethon session verification failed.',
                checkedAt: nowIso,
              });
            } catch (err: any) {
              reportItems.push({
                uid: `tl:${ts.id}`,
                platform: 'telegram',
                sourceKind: 'telethon',
                label: ts.label || ts.phone || ts.id,
                state: 'disconnected',
                ok: false,
                verifiedLive: false,
                latencyMs: Date.now() - t0,
                detail: err?.message || 'Telethon verification failed.',
                checkedAt: nowIso,
              });
            }
          })
        : [];

      await Promise.all([omniPromise, ...botPromises, ...ubPromises, ...tlPromises]);
      await fetchAllIntegrations();

      const summary = {
        total: reportItems.length,
        connected: reportItems.filter((i) => i.state === 'connected').length,
        sandbox: reportItems.filter((i) => i.state === 'sandbox').length,
        unverified: reportItems.filter((i) => i.state === 'unverified').length,
        rateLimited: reportItems.filter((i) => i.state === 'rate_limited').length,
        disconnected: reportItems.filter((i) => i.state === 'disconnected').length,
        error: reportItems.filter((i) => i.state === 'error').length,
        inactive: reportItems.filter((i) => i.state === 'inactive').length,
        checkedAt: nowIso,
      };
      setLastVerificationReport({ summary, items: reportItems });
      setShowReportDetails(true);

      const failCount = summary.disconnected + summary.error + summary.rateLimited;
      const warnCount = summary.unverified + summary.sandbox;
      const bannerType: 'success' | 'warning' | 'error' =
        failCount > 0 && summary.connected === 0
          ? 'error'
          : failCount > 0 || warnCount > 0
          ? 'warning'
          : 'success';

      setStatusBanner({
        type: bannerType,
        text: `Status Report (${summary.total} account(s)): ${summary.connected} verified live, ${summary.unverified} unverified, ${summary.sandbox} sandbox, ${summary.rateLimited} rate limited, ${summary.disconnected + summary.error} disconnected/error, ${summary.inactive} inactive.`,
      });
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Live status verification failed.' });
    } finally {
      setVerifyingAllStatuses(false);
    }
  };

  // Build Unified Account Rows across ALL platforms with truthful live status
  const unifiedRows = useMemo<UnifiedAccountRow[]>(() => {
    const rows: UnifiedAccountRow[] = [];

    for (const s of userbotSessions) {
      const connectedHealthy =
        (s.isConnected || Boolean(s.isLiveTelegramClient)) &&
        s.healthStatus === 'active' &&
        s.spambotStatus !== 'banned' &&
        s.spambotStatus !== 'limited';
      const state: PlatformConnectionState = connectedHealthy
        ? 'connected'
        : s.healthStatus === 'flood_wait' || s.healthStatus === 'flagged_spambot' || s.spambotStatus === 'limited'
        ? 'rate_limited'
        : 'disconnected';
      const statusText =
        state === 'connected'
          ? 'Connected (Live)'
          : state === 'rate_limited'
          ? 'Rate Limited'
          : 'Disconnected';
      rows.push({
        uid: `ub:${s.id}`,
        sourceKind: 'telegram_userbot',
        rawId: s.id,
        platform: 'telegram',
        label: s.label || s.phone,
        identifier: s.account?.username ? `@${s.account.username} · ${s.phone}` : s.phone,
        modeOrType: 'Telegram Userbot (MTProto)',
        state,
        isActive: state === 'connected',
        statusText,
        detailText: s.spambotMessage || (connectedHealthy ? 'MTProto live session verified' : 'Socket disconnected — click Reconnect'),
        lastCheckedAt: s.lastSpambotCheckAt,
        statsText: `${s.messagesSentToday}/${s.dailyLimit} today`,
        userbotSession: s,
      });
    }

    for (const ts of telethonSessions) {
      const ok = Boolean(ts.isConnected && !ts.lastError);
      const state: PlatformConnectionState = ok ? 'connected' : 'disconnected';
      const ident = ts.account?.username
        ? `@${ts.account.username}${ts.phone ? ` · ${ts.phone}` : ''}`
        : ts.phone || `API #${ts.apiId || '—'}`;
      rows.push({
        uid: `tl:${ts.id}`,
        sourceKind: 'telethon',
        rawId: ts.id,
        platform: 'telegram',
        label: ts.label || ts.phone || 'Telethon Session',
        identifier: ident,
        modeOrType: `Telethon StringSession${ts.dcId ? ` (DC${ts.dcId})` : ''}`,
        state,
        isActive: ok,
        statusText: ok ? 'Connected (Live)' : 'Disconnected',
        detailText: ts.lastError || (ok ? 'Telethon MTProto StringSession verified' : 'Session not verified — click Reconnect'),
        lastCheckedAt: ts.lastVerifiedAt,
        statsText: ts.dcId ? `DC${ts.dcId}` : 'MTProto',
        telethonSession: ts,
      });
    }

    for (const b of botSlots) {
      const isDisabled = !b.enabled;
      const state: PlatformConnectionState = isDisabled
        ? 'inactive'
        : b.status === 'rate_limited'
        ? 'rate_limited'
        : b.lastError || b.status === 'error'
        ? 'disconnected'
        : b.lastVerifiedAt && b.status === 'active'
        ? 'connected'
        : 'unverified';
      const statusText =
        state === 'connected'
          ? 'Connected (Live)'
          : state === 'unverified'
          ? 'Unverified'
          : state === 'rate_limited'
          ? 'Rate Limited'
          : state === 'disconnected'
          ? 'Disconnected'
          : 'Inactive';
      rows.push({
        uid: `bot:${b.id}`,
        sourceKind: 'telegram_bot',
        rawId: b.id,
        platform: 'telegram',
        label: b.label,
        identifier: b.botUsername ? `@${b.botUsername}` : 'Bot API Slot',
        modeOrType: 'Telegram Bot API',
        state,
        isActive: state === 'connected',
        statusText,
        detailText:
          b.lastError ||
          (state === 'connected'
            ? 'Telegram getMe verified & ready'
            : state === 'unverified'
            ? 'Token saved — click Check Status to verify live'
            : 'Disabled — click Reconnect to enable & verify'),
        lastCheckedAt: b.lastVerifiedAt,
        statsText: `${b.sentCount}/${b.dailyLimit} sent`,
        botSlot: b,
      });
    }

    for (const c of connections) {
      const isDirect = isEmailLoginPlatform(c.platform) || c.deliveryMode === 'direct_login';
      const hasBridgeOrToken = Boolean(
        c.credentials.webhookUrl ||
          c.credentials.endpointUrl ||
          c.credentials.accessToken ||
          c.credentials.pageAccessToken
      );
      const errLower = (c.lastError || '').toLowerCase();
      const hasError = c.lastTestOk === false || Boolean(c.lastError);

      let state: PlatformConnectionState;
      if (c.status === 'inactive') {
        state = 'inactive';
      } else if (c.lastState) {
        state = c.lastState;
      } else if (hasError) {
        if (/rate.?limit|429|flood|quota/.test(errLower)) state = 'rate_limited';
        else if (/disconnect|expired|invalid|unauthorized|401|403|token|cookie|sid/.test(errLower)) state = 'disconnected';
        else state = 'error';
      } else if (c.deliveryMode === 'sandbox_test') {
        state = 'sandbox';
      } else if ((isDirect || c.platform === 'google_voice' || c.platform === 'tiktok' || c.platform === 'snapchat') && !hasBridgeOrToken) {
        state = 'unverified';
      } else if (c.lastTestOk === true) {
        state = 'connected';
      } else {
        state = 'unverified';
      }

      const statusText =
        state === 'connected'
          ? 'Connected (Live)'
          : state === 'sandbox'
          ? 'Sandbox'
          : state === 'unverified'
          ? 'Unverified'
          : state === 'rate_limited'
          ? 'Rate Limited'
          : state === 'disconnected'
          ? 'Disconnected'
          : state === 'error'
          ? 'Error'
          : 'Inactive';

      const idHint =
        c.credentials.email ||
        c.credentials.phoneNumberId ||
        c.credentials.fromNumber ||
        c.credentials.senderId ||
        c.credentials.senderName ||
        c.credentials.username ||
        c.deliveryMode.replace(/_/g, ' ');
      const perfSuffix = [
        typeof c.lastHttpStatus === 'number' ? `HTTP ${c.lastHttpStatus}` : '',
        typeof c.lastLatencyMs === 'number' && c.lastLatencyMs > 0 ? `${c.lastLatencyMs}ms` : '',
      ]
        .filter(Boolean)
        .join(' · ');

      rows.push({
        uid: `oc:${c.id}`,
        sourceKind: 'omnichannel',
        rawId: c.id,
        platform: c.platform,
        label: c.label,
        identifier: String(idHint || 'Configured'),
        modeOrType: isDirect && !hasBridgeOrToken
          ? 'Email & Password'
          : c.deliveryMode === 'live_api'
          ? 'Live API'
          : c.deliveryMode === 'custom_webhook'
          ? 'Custom Bridge'
          : 'Sandbox (Simulated)',
        state,
        isActive: state === 'connected',
        statusText,
        detailText: c.lastError
          ? `${c.lastError}${perfSuffix ? ` (${perfSuffix})` : ''}`
          : state === 'sandbox'
          ? 'Sandbox Test Mode — simulates locally only (no real delivery)'
          : state === 'unverified'
          ? 'Credentials saved — NOT live-verified (add API Token/Bridge URL or run Check Status)'
          : state === 'connected'
          ? `Live connection verified${perfSuffix ? ` (${perfSuffix})` : ''}`
          : 'Manually disabled',
        lastCheckedAt: c.lastTestedAt,
        latencyMs: c.lastLatencyMs,
        statsText: `${c.sentToday}/${c.dailyLimit} today`,
        omnichannelConn: c,
      });
    }

    return rows.filter((row) => canUseIntegrationPlatform(currentUser, row.platform));
  }, [userbotSessions, telethonSessions, botSlots, connections, currentUser]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unifiedRows.filter((row) => {
      if (platformFilter !== 'all' && row.platform !== platformFilter) return false;
      if (statusFilter === 'active' && !row.isActive) return false;
      if (statusFilter === 'inactive' && row.isActive) return false;
      if (!q) return true;
      return (
        row.label.toLowerCase().includes(q) ||
        row.identifier.toLowerCase().includes(q) ||
        row.modeOrType.toLowerCase().includes(q) ||
        row.statusText.toLowerCase().includes(q) ||
        getPlatformMeta(row.platform).name.toLowerCase().includes(q)
      );
    });
  }, [unifiedRows, platformFilter, statusFilter, searchQuery]);

  const selectedSet = useMemo(() => new Set(selectedRowUids), [selectedRowUids]);

  const platformCounts = useMemo(() => {
    const counts: Record<string, { total: number; active: number; unverified: number; issues: number }> = {};
    for (const p of visiblePlatformCards) {
      counts[p.id] = { total: 0, active: 0, unverified: 0, issues: 0 };
    }
    for (const row of unifiedRows) {
      if (!counts[row.platform]) counts[row.platform] = { total: 0, active: 0, unverified: 0, issues: 0 };
      counts[row.platform].total += 1;
      if (row.state === 'connected') counts[row.platform].active += 1;
      else if (row.state === 'unverified' || row.state === 'sandbox') counts[row.platform].unverified += 1;
      else counts[row.platform].issues += 1;
    }
    return counts;
  }, [unifiedRows, visiblePlatformCards]);

  // Individual Row Actions: Check Status, Reconnect, Edit, Delete
  const handleCheckRowStatus = async (row: UnifiedAccountRow) => {
    setBusyRowUid(row.uid);
    setStatusBanner(null);
    const headers = authToken ? { Authorization: `Bearer ${authToken}` } : undefined;
    try {
      if (row.sourceKind === 'omnichannel' && authToken) {
        const res = await fetch(`/api/omnichannel/connections/${encodeURIComponent(row.rawId)}/test`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}` },
        });
        const data = await res.json().catch(() => null);
        await fetchAllIntegrations();
        const st: PlatformConnectionState = data?.state || (data?.success ? 'connected' : 'error');
        setStatusBanner({
          type: st === 'connected' ? 'success' : st === 'unverified' || st === 'sandbox' ? 'warning' : 'error',
          text: `${row.label} [${st.replace('_', ' ').toUpperCase()}]: ${data?.detail || (data?.success ? 'Healthy & Live' : 'Verification failed.')}`,
        });
      } else if (row.sourceKind === 'telegram_bot') {
        const res = await fetch(`/api/api-pool/${encodeURIComponent(row.rawId)}/verify`, {
          method: 'POST',
          headers,
        });
        const data = await res.json().catch(() => null);
        await fetchAllIntegrations();
        setStatusBanner({
          type: res.ok && data?.success ? 'success' : 'error',
          text: data?.message || data?.error || `Checked status for ${row.label}.`,
        });
      } else if (row.sourceKind === 'telegram_userbot') {
        const res = await fetch(`/api/userbots/${encodeURIComponent(row.rawId)}/spambot-check`, {
          method: 'POST',
          headers,
        });
        const data = await res.json().catch(() => null);
        const updatedUb: UserbotSession | undefined = data?.userbot || data?.session;
        if (updatedUb) onUpsertUserbot(updatedUb);
        const isLiveOk = Boolean(data?.liveChecked && updatedUb?.isConnected && updatedUb?.healthStatus === 'active');
        setStatusBanner({
          type: isLiveOk ? 'success' : updatedUb?.healthStatus === 'flood_wait' || updatedUb?.healthStatus === 'flagged_spambot' ? 'warning' : 'error',
          text: `${row.label}: ${data?.detail || updatedUb?.spambotMessage || data?.error || updatedUb?.healthStatus || 'Checked'}`,
        });
      } else if (row.sourceKind === 'telethon') {
        const res = await fetch(`/api/telethon/sessions/${encodeURIComponent(row.rawId)}/verify`, {
          method: 'POST',
          headers,
        });
        const data = await res.json().catch(() => null);
        await fetchAllIntegrations();
        setStatusBanner({
          type: res.ok && data?.success ? 'success' : 'error',
          text: res.ok && data?.success
            ? `${row.label}: Telethon session verified${data?.latencyMs ? ` (${data.latencyMs}ms)` : ''}.`
            : `${row.label}: ${data?.error || 'Telethon session verification failed.'}`,
        });
      }
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Status check failed.' });
    } finally {
      setBusyRowUid(null);
    }
  };

  const handleReconnectRow = async (row: UnifiedAccountRow) => {
    if (!isTeamManager) return;
    setBusyRowUid(row.uid);
    setStatusBanner(null);
    const authHeaders: Record<string, string> = authToken ? { Authorization: `Bearer ${authToken}` } : {};
    try {
      if (row.sourceKind === 'omnichannel' && authToken) {
        const res = await fetch(`/api/omnichannel/connections/${encodeURIComponent(row.rawId)}/reconnect`, {
          method: 'POST',
          headers: authHeaders,
        });
        const data = await res.json().catch(() => null);
        await fetchAllIntegrations();
        const st: PlatformConnectionState = data?.state || (data?.success ? 'connected' : 'error');
        setStatusBanner({
          type: st === 'connected' ? 'success' : st === 'unverified' || st === 'sandbox' ? 'warning' : 'error',
          text: `${row.label} reconnect [${st.replace('_', ' ').toUpperCase()}]: ${data?.detail || data?.error || (data?.success ? 'Connected.' : 'Failed to reconnect.')}`,
        });
      } else if (row.sourceKind === 'telegram_bot') {
        // First enable slot, then verify live against Telegram getMe so reconnect never fakes success
        const toggleRes = await fetch(`/api/api-pool/${encodeURIComponent(row.rawId)}/toggle`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({ enabled: true, resetErrors: true }),
        });
        if (!toggleRes.ok) {
          const td = await toggleRes.json().catch(() => null);
          await fetchAllIntegrations();
          setStatusBanner({ type: 'error', text: td?.error || `Failed to enable Telegram Bot "${row.label}".` });
          return;
        }
        const verifyRes = await fetch(`/api/api-pool/${encodeURIComponent(row.rawId)}/verify`, {
          method: 'POST',
          headers: authHeaders,
        });
        const verifyData = await verifyRes.json().catch(() => null);
        await fetchAllIntegrations();
        setStatusBanner({
          type: verifyRes.ok && verifyData?.success ? 'success' : 'error',
          text: verifyRes.ok && verifyData?.success
            ? `Reconnected & verified ${verifyData.message || row.label}`
            : `Reconnect failed for "${row.label}": ${verifyData?.error || 'Telegram Bot token verification failed.'}`,
        });
      } else if (row.sourceKind === 'telegram_userbot') {
        const res = await fetch(`/api/userbots/${encodeURIComponent(row.rawId)}/recover`, {
          method: 'POST',
          headers: authHeaders,
        });
        const data = await res.json().catch(() => null);
        const updatedUb: UserbotSession | undefined = data?.userbot || data?.session;
        if (updatedUb) onUpsertUserbot(updatedUb);
        setStatusBanner({
          type: res.ok && data?.success ? 'success' : 'error',
          text: res.ok && data?.success
            ? `Reconnected & verified Telegram Userbot "${row.label}".`
            : data?.error || 'Could not reconnect Userbot MTProto socket.',
        });
      } else if (row.sourceKind === 'telethon') {
        const res = await fetch(`/api/telethon/sessions/${encodeURIComponent(row.rawId)}/verify`, {
          method: 'POST',
          headers: authHeaders,
        });
        const data = await res.json().catch(() => null);
        await fetchAllIntegrations();
        setStatusBanner({
          type: res.ok && data?.success ? 'success' : 'error',
          text: res.ok && data?.success
            ? `Reconnected & verified Telethon session "${row.label}"${data?.latencyMs ? ` (${data.latencyMs}ms)` : ''}.`
            : `Reconnect failed for Telethon "${row.label}": ${data?.error || 'Verification failed.'}`,
        });
      }
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Reconnect failed.' });
    } finally {
      setBusyRowUid(null);
    }
  };

  const handleEditRow = (row: UnifiedAccountRow) => {
    if (!isTeamManager) return;
    if (row.sourceKind === 'omnichannel' && row.omnichannelConn) {
      const c = row.omnichannelConn;
      const isDirect = isEmailLoginPlatform(c.platform);
      setSelectedPlatform(c.platform);
      setEditingConnId(c.id);
      setConnLabel(c.label);
      setConnStatus(c.status);
      setConnDeliveryMode(c.deliveryMode || (isDirect ? 'direct_login' : 'live_api'));
      setConnDailyLimit(c.dailyLimit);
      setConnCreds({ ...(c.credentials || {}) });
      setRevealedSecrets({});
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (row.sourceKind === 'telegram_bot' && row.botSlot) {
      setSelectedPlatform('telegram');
      setTelegramSubMode('bot');
      setEditingBotId(row.botSlot.id);
      setBotLabel(row.botSlot.label);
      setBotTokenInput(row.botSlot.botToken || '');
      setBotDailyLimit(row.botSlot.dailyLimit || 50000);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (row.sourceKind === 'telegram_userbot' || row.sourceKind === 'telethon') {
      setSelectedPlatform('telegram');
      setTelegramSubMode('userbot');
      setStatusBanner({
        type: 'warning',
        text: `Use the Telegram panel above to edit, re-authenticate, or inspect "${row.label}".`,
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleDeleteRow = async (row: UnifiedAccountRow) => {
    if (!isTeamManager) return;
    setBusyRowUid(row.uid);
    const authHeaders = authToken ? { Authorization: `Bearer ${authToken}` } : undefined;
    try {
      if (row.sourceKind === 'omnichannel' && authToken) {
        await fetch(`/api/omnichannel/connections/${encodeURIComponent(row.rawId)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${authToken}` },
        });
        await fetchAllIntegrations();
      } else if (row.sourceKind === 'telegram_bot') {
        await fetch(`/api/api-pool/${encodeURIComponent(row.rawId)}`, {
          method: 'DELETE',
          headers: authHeaders,
        });
        await fetchAllIntegrations();
      } else if (row.sourceKind === 'telegram_userbot') {
        await fetch(`/api/userbots/${encodeURIComponent(row.rawId)}`, {
          method: 'DELETE',
          headers: authHeaders,
        }).catch(() => {});
        onDeleteUserbot(row.rawId);
      } else if (row.sourceKind === 'telethon') {
        await fetch(`/api/telethon/sessions/${encodeURIComponent(row.rawId)}`, {
          method: 'DELETE',
          headers: authHeaders,
        });
        await fetchAllIntegrations();
      }
      setSelectedRowUids((prev) => prev.filter((id) => id !== row.uid));
      setStatusBanner({ type: 'success', text: `Removed account "${row.label}".` });
    } finally {
      setBusyRowUid(null);
    }
  };

  // Admin Bulk Selection Actions
  const handleBulkAction = async (action: 'activate' | 'deactivate' | 'delete') => {
    if (!isTeamManager || selectedRowUids.length === 0) return;
    setBulkBusy(true);
    setStatusBanner(null);
    const authHeaders: Record<string, string> = authToken ? { Authorization: `Bearer ${authToken}` } : {};
    let succeeded = 0;
    let failed = 0;
    try {
      const selectedRows = unifiedRows.filter((r) => selectedSet.has(r.uid));
      const omniIds = selectedRows.filter((r) => r.sourceKind === 'omnichannel').map((r) => r.rawId);
      const botRows = selectedRows.filter((r) => r.sourceKind === 'telegram_bot');
      const ubRows = selectedRows.filter((r) => r.sourceKind === 'telegram_userbot');
      const tlRows = selectedRows.filter((r) => r.sourceKind === 'telethon');

      if (omniIds.length > 0 && authToken) {
        const bulkRes = await fetch('/api/omnichannel/connections/bulk-action', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders,
          },
          body: JSON.stringify({ ids: omniIds, action }),
        });
        const bulkData = await bulkRes.json().catch(() => null);
        if (action === 'activate') {
          succeeded += Number(bulkData?.activated || 0);
          failed += Number(bulkData?.failed || 0);
        } else {
          succeeded += Number(bulkData?.affected || (bulkRes.ok ? omniIds.length : 0));
          if (!bulkRes.ok) failed += omniIds.length;
        }
      }

      for (const br of botRows) {
        if (action === 'delete') {
          const r = await fetch(`/api/api-pool/${encodeURIComponent(br.rawId)}`, { method: 'DELETE', headers: authHeaders });
          if (r.ok) succeeded += 1;
          else failed += 1;
        } else if (action === 'deactivate') {
          const r = await fetch(`/api/api-pool/${encodeURIComponent(br.rawId)}/toggle`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({ enabled: false }),
          });
          if (r.ok) succeeded += 1;
          else failed += 1;
        } else {
          const tRes = await fetch(`/api/api-pool/${encodeURIComponent(br.rawId)}/toggle`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({ enabled: true, resetErrors: true }),
          });
          if (!tRes.ok) {
            failed += 1;
            continue;
          }
          const vRes = await fetch(`/api/api-pool/${encodeURIComponent(br.rawId)}/verify`, {
            method: 'POST',
            headers: authHeaders,
          });
          if (vRes.ok) succeeded += 1;
          else failed += 1;
        }
      }

      for (const ur of ubRows) {
        if (action === 'delete') {
          const r = await fetch(`/api/userbots/${encodeURIComponent(ur.rawId)}`, {
            method: 'DELETE',
            headers: authHeaders,
          }).catch(() => null);
          onDeleteUserbot(ur.rawId);
          if (r?.ok) succeeded += 1;
          else failed += 1;
        } else if (action === 'activate') {
          const r = await fetch(`/api/userbots/${encodeURIComponent(ur.rawId)}/recover`, {
            method: 'POST',
            headers: authHeaders,
          }).catch(() => null);
          const d = r ? await r.json().catch(() => null) : null;
          const updatedUb: UserbotSession | undefined = d?.userbot || d?.session;
          if (updatedUb) onUpsertUserbot(updatedUb);
          if (r?.ok && d?.success) succeeded += 1;
          else failed += 1;
        }
      }

      for (const tr of tlRows) {
        if (action === 'delete') {
          const r = await fetch(`/api/telethon/sessions/${encodeURIComponent(tr.rawId)}`, {
            method: 'DELETE',
            headers: authHeaders,
          }).catch(() => null);
          if (r?.ok) succeeded += 1;
          else failed += 1;
        } else if (action === 'activate') {
          const r = await fetch(`/api/telethon/sessions/${encodeURIComponent(tr.rawId)}/verify`, {
            method: 'POST',
            headers: authHeaders,
          }).catch(() => null);
          if (r?.ok) succeeded += 1;
          else failed += 1;
        }
      }

      await fetchAllIntegrations();
      if (action === 'delete') setSelectedRowUids([]);
      setStatusBanner({
        type: failed > 0 && succeeded === 0 ? 'error' : failed > 0 ? 'warning' : 'success',
        text: `Applied "${action}" across ${selectedRows.length} account(s): ${succeeded} succeeded, ${failed} failed verification.`,
      });
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Bulk action failed.' });
    } finally {
      setBulkBusy(false);
    }
  };

  const activePlatformDef = useMemo(
    () => (selectedPlatform === 'telegram' ? null : OMNICHANNEL_PLATFORMS.find((p) => p.id === selectedPlatform)),
    [selectedPlatform]
  );

  return (
    <div className="p-4 sm:p-6 max-w-full mx-auto space-y-5">
      {/* Top Integrations Section Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setActiveSection('platforms');
              emitRoute('platforms', selectedPlatform, telegramSubMode);
            }}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
              activeSection === 'platforms'
                ? 'bg-sky-600 text-white shadow-sm'
                : 'text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800'
            }`}
          >
            <Layers className="w-3.5 h-3.5 shrink-0" />
            <span>Platform Channels</span>
            <span className="text-[10px] opacity-80 tabular-nums">({unifiedRows.length})</span>
          </button>

          {canManageRules && (
            <>
              <button
                type="button"
                onClick={() => {
                  setActiveSection('proxy_pool');
                  emitRoute('proxy_pool', selectedPlatform, telegramSubMode);
                }}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeSection === 'proxy_pool'
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                <Globe className="w-3.5 h-3.5 shrink-0" />
                <span>Internal Proxy Pool</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveSection('webhooks');
                  emitRoute('webhooks', selectedPlatform, telegramSubMode);
                }}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeSection === 'webhooks'
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                <Webhook className="w-3.5 h-3.5 shrink-0" />
                <span>Webhooks &amp; Tokens</span>
              </button>
            </>
          )}

          {isTeamManager && (
            <button
              type="button"
              onClick={() => {
                setActiveSection('automation_vault');
                emitRoute('automation_vault', selectedPlatform, telegramSubMode);
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                activeSection === 'automation_vault'
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              <Bot className="w-3.5 h-3.5 shrink-0" />
              <span>Vault, Auto-Reconnect &amp; AI Agent</span>
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => void handleVerifyAllLiveStatuses()}
          disabled={verifyingAllStatuses || !authToken}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 transition-colors whitespace-nowrap disabled:opacity-50"
        >
          <Activity className={`w-3.5 h-3.5 shrink-0 ${verifyingAllStatuses ? 'animate-pulse' : ''}`} />
          <span>{verifyingAllStatuses ? 'Checking Live Status...' : 'Verify All Live Statuses'}</span>
        </button>
      </div>

      {/* Main Integrations Workspace */}
      <div className="space-y-6 w-full">
          {activeSection === 'automation_vault' && isTeamManager ? (
            <AutomationAndVaultPanel
              authToken={authToken}
              currentUser={currentUser}
              userbotSessions={userbotSessions}
              connections={connections}
              onSwitchToTelegram={() => {
                setActiveSection('platforms');
                setSelectedPlatform('telegram');
                setTelegramSubMode('userbot');
                emitRoute('platforms', 'telegram', 'userbot');
              }}
            />
          ) : canManageRules && activeSection === 'proxy_pool' ? (
            <ProxyPoolPanel authToken={authToken} isTeamManager={canManageRules} />
          ) : canManageRules && activeSection === 'webhooks' ? (
            <ModuleWebhooksPanel
              authToken={authToken}
              isTeamManager={canManageRules}
              onNavigateToModuleRoute={onNavigateToModuleRoute}
            />
          ) : (
            <>
              {/* Header */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-xl font-bold text-neutral-900 dark:text-white flex items-center gap-2.5">
                      <PlugZap className="w-5 h-5 text-sky-500" />
                      <span>Platform Integrations &amp; Connected Accounts</span>
                    </h1>
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30">
                      {ROLE_LABELS[currentUser.role]} ·{' '}
                      {integrationAccess === 'full'
                        ? 'Full Access'
                        : integrationAccess === 'rules'
                        ? 'Rules Access'
                        : `Assigned (${assignedPlatforms.length})`}
                    </span>
                  </div>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                    {integrationAccess === 'assigned'
                      ? `Showing only platforms assigned to your Editor account (${assignedPlatforms.map((p) => getPlatformMeta(p).name).join(', ')}).`
                      : 'Connect and manage multiple accounts for Telegram, WhatsApp, Viber, TextNow, Google Voice, Instagram, SMS, Facebook Messenger, TikTok, and Snapchat on one page.'}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <div className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs">
                    <span className="text-neutral-500">Total Accounts:</span>{' '}
                    <span className="font-bold text-neutral-900 dark:text-white tabular-nums">{unifiedRows.length}</span>
                    <span className="mx-1.5 text-neutral-300 dark:text-neutral-700">|</span>
                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold tabular-nums">
                      {unifiedRows.filter((r) => r.isActive).length} Active
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void fetchAllIntegrations()}
                    disabled={loading}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                </div>
              </div>

              {/* Persistent Credentials & Quick-Navigation Summary Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-4 py-2.5 text-xs">
                <div className="flex items-center gap-2.5 min-w-0">
                  <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                  <span className="text-neutral-700 dark:text-neutral-200">
                    <strong>Persistent Server Storage:</strong> All saved tokens, API keys, and connected accounts stay active even after Super Admin or Admin logs out so team members can keep using Live Chat uninterrupted.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const el = document.getElementById('connected-accounts-section');
                    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold whitespace-nowrap shrink-0 transition-colors"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>View Connected ({unifiedRows.length})</span>
                </button>
              </div>

              {/* Single-Page Platform Selector Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                {visiblePlatformCards.map((p) => {
                  const stat = platformCounts[p.id] || { total: 0, active: 0 };
                  const isSelected = selectedPlatform === p.id;
                  const primaryLink = PLATFORM_INTEGRATION_LINKS[p.id]?.links?.[0];
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleSelectPlatformCard(p.id)}
                      className={`p-3 rounded-xl border text-left transition-all ${
                        isSelected
                          ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/30 ring-2 ring-sky-500/30'
                          : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 hover:border-neutral-300 dark:hover:border-neutral-700'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <PlatformLogo platform={p.id} size={22} />
                        <div className="flex items-center gap-1.5">
                          {primaryLink && (
                            <a
                              href={primaryLink.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              title={`Open ${primaryLink.label}`}
                              className="p-1 rounded hover:bg-sky-500/15 text-sky-600 dark:text-sky-400"
                            >
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                          <span
                            className={`w-2.5 h-2.5 rounded-full ${
                              stat.active > 0
                                ? 'bg-emerald-500'
                                : stat.issues > 0
                                ? 'bg-red-500/80'
                                : stat.unverified > 0
                                ? 'bg-amber-400'
                                : 'bg-neutral-400/70'
                            }`}
                            title={
                              stat.active > 0
                                ? `${stat.active} verified live account(s)`
                                : stat.issues > 0
                                ? `${stat.issues} disconnected/error account(s)`
                                : stat.unverified > 0
                                ? `${stat.unverified} unverified/sandbox account(s)`
                                : 'No connected accounts'
                            }
                          />
                        </div>
                      </div>
                      <div className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                        {p.name}
                      </div>
                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5 tabular-nums">
                        {stat.active} live · {stat.total} total
                        {stat.issues > 0 ? (
                          <span className="text-red-500 ml-1">· {stat.issues} err</span>
                        ) : stat.unverified > 0 ? (
                          <span className="text-amber-500 ml-1">· {stat.unverified} unv</span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>

              {statusBanner && (
                <div
                  className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border text-xs font-medium ${
                    statusBanner.type === 'success'
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                      : statusBanner.type === 'warning'
                      ? 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300'
                      : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    {statusBanner.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0" />
                    )}
                    <span>{statusBanner.text}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStatusBanner(null)}
                    className="text-[11px] opacity-75 hover:opacity-100 shrink-0"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {lastVerificationReport && (
                <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Activity className="w-4 h-4 text-sky-500" />
                      <h3 className="text-xs font-bold text-neutral-900 dark:text-white">
                        Connection Status Report
                      </h3>
                      <span className="text-[11px] text-neutral-500 tabular-nums">
                        Checked {new Date(lastVerificationReport.summary.checkedAt).toLocaleTimeString()}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowReportDetails((v) => !v)}
                        className="text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline"
                      >
                        {showReportDetails ? 'Hide Details' : 'Show Details'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setLastVerificationReport(null)}
                        className="p-1 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500"
                        title="Close Report"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-center">
                    <div className="rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 px-2.5 py-2">
                      <div className="text-sm font-bold text-neutral-900 dark:text-white tabular-nums">
                        {lastVerificationReport.summary.total}
                      </div>
                      <div className="text-[10px] text-neutral-500">Total</div>
                    </div>
                    <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-2">
                      <div className="text-sm font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                        {lastVerificationReport.summary.connected}
                      </div>
                      <div className="text-[10px] text-emerald-700 dark:text-emerald-400">Verified Live</div>
                    </div>
                    <div className="rounded-lg bg-sky-500/10 border border-sky-500/30 px-2.5 py-2">
                      <div className="text-sm font-bold text-sky-700 dark:text-sky-300 tabular-nums">
                        {lastVerificationReport.summary.unverified}
                      </div>
                      <div className="text-[10px] text-sky-700 dark:text-sky-400">Unverified</div>
                    </div>
                    <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-2.5 py-2">
                      <div className="text-sm font-bold text-amber-700 dark:text-amber-300 tabular-nums">
                        {lastVerificationReport.summary.sandbox}
                      </div>
                      <div className="text-[10px] text-amber-700 dark:text-amber-400">Sandbox</div>
                    </div>
                    <div className="rounded-lg bg-orange-500/10 border border-orange-500/30 px-2.5 py-2">
                      <div className="text-sm font-bold text-orange-700 dark:text-orange-300 tabular-nums">
                        {lastVerificationReport.summary.rateLimited}
                      </div>
                      <div className="text-[10px] text-orange-700 dark:text-orange-400">Rate Limited</div>
                    </div>
                    <div className="rounded-lg bg-red-500/10 border border-red-500/30 px-2.5 py-2">
                      <div className="text-sm font-bold text-red-700 dark:text-red-300 tabular-nums">
                        {lastVerificationReport.summary.disconnected + lastVerificationReport.summary.error}
                      </div>
                      <div className="text-[10px] text-red-700 dark:text-red-400">Disc. / Error</div>
                    </div>
                    <div className="rounded-lg bg-neutral-100 dark:bg-neutral-800/70 border border-neutral-200 dark:border-neutral-700 px-2.5 py-2">
                      <div className="text-sm font-bold text-neutral-700 dark:text-neutral-300 tabular-nums">
                        {lastVerificationReport.summary.inactive}
                      </div>
                      <div className="text-[10px] text-neutral-500">Inactive</div>
                    </div>
                  </div>

                  {showReportDetails && lastVerificationReport.items.length > 0 && (
                    <div className="max-h-60 overflow-y-auto rounded-xl border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-200 dark:divide-neutral-800">
                      {lastVerificationReport.items.map((item) => (
                        <div
                          key={item.uid}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 text-[11px] bg-neutral-50/40 dark:bg-neutral-950/40"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <PlatformLogo platform={item.platform} size={15} />
                            <span className="font-semibold text-neutral-900 dark:text-white truncate">
                              {item.label}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded font-semibold shrink-0 ${
                                item.state === 'connected'
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : item.state === 'unverified'
                                  ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                  : item.state === 'sandbox' || item.state === 'rate_limited'
                                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                  : item.state === 'inactive'
                                  ? 'bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                                  : 'bg-red-500/15 text-red-700 dark:text-red-300'
                              }`}
                            >
                              {item.state.replace('_', ' ')}
                            </span>
                            {typeof item.latencyMs === 'number' && item.latencyMs > 0 && (
                              <span className="text-neutral-400 tabular-nums shrink-0">{item.latencyMs}ms</span>
                            )}
                            {typeof item.httpStatus === 'number' && (
                              <span className="text-neutral-400 tabular-nums shrink-0">HTTP {item.httpStatus}</span>
                            )}
                          </div>
                          <div className="text-neutral-600 dark:text-neutral-400 sm:text-right truncate max-w-md" title={item.detail}>
                            {item.detail}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Add / Edit Platform Account Section */}
              {selectedPlatform === 'telegram' ? (
                <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 pb-3">
                    <div className="flex items-center gap-2.5">
                      <PlatformLogo platform="telegram" size={22} />
                      <div>
                        <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
                          Telegram Account Integrations, Bot System &amp; Settings
                        </h2>
                        <p className="text-[11px] text-neutral-500">
                          Manage MTProto Userbot accounts, Bot API tokens, Bot System &amp; Recovery, and Telegram Settings in one unified section.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 bg-neutral-100 dark:bg-neutral-800/80 p-1 rounded-lg">
                      <button
                        type="button"
                        onClick={() => {
                          setTelegramSubMode('userbot');
                          emitRoute('platforms', 'telegram', 'userbot');
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                          telegramSubMode === 'userbot'
                            ? 'bg-sky-600 text-white'
                            : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-700/60'
                        }`}
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                        <span>MTProto Userbot Accounts</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTelegramSubMode('bot');
                          emitRoute('platforms', 'telegram', 'bot');
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                          telegramSubMode === 'bot'
                            ? 'bg-sky-600 text-white'
                            : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-700/60'
                        }`}
                      >
                        <Bot className="w-3.5 h-3.5" />
                        <span>Telegram Bot API Tokens</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTelegramSubMode('bot_system');
                          emitRoute('platforms', 'telegram', 'bot_system');
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                          telegramSubMode === 'bot_system'
                            ? 'bg-sky-600 text-white'
                            : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-700/60'
                        }`}
                      >
                        <Shield className="w-3.5 h-3.5" />
                        <span>Bot System &amp; Recovery</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTelegramSubMode('telegram_settings');
                          emitRoute('platforms', 'telegram', 'telegram_settings');
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                          telegramSubMode === 'telegram_settings'
                            ? 'bg-sky-600 text-white'
                            : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-700/60'
                        }`}
                      >
                        <Settings className="w-3.5 h-3.5" />
                        <span>Telegram Settings</span>
                      </button>
                    </div>
                  </div>

                  {/* Direct Official Integration Links for Telegram */}
                  {(() => {
                    const bundle = PLATFORM_INTEGRATION_LINKS.telegram;
                    return (
                      <div className="rounded-xl border border-sky-500/25 bg-sky-500/5 p-3.5 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-xs font-bold text-sky-700 dark:text-sky-300 flex items-center gap-1.5">
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Official Telegram Integration Links &amp; Setup Guide</span>
                          </div>
                          <span className="text-[10px] text-neutral-600 dark:text-neutral-300">
                            Min Required: <strong>{bundle.minInputs}</strong>
                          </span>
                        </div>
                        <p className="text-[11px] text-neutral-600 dark:text-neutral-400">{bundle.shortNote}</p>
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {bundle.links.map((lnk) => (
                            <a
                              key={lnk.url}
                              href={lnk.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-sky-500/35 bg-white dark:bg-neutral-900 hover:bg-sky-50 dark:hover:bg-sky-950/50 text-sky-700 dark:text-sky-300 text-[11px] font-semibold transition-colors"
                            >
                              <span>{lnk.label}</span>
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  <InlineModuleWebhookCard
                    slug={telegramSubMode === 'bot' || telegramSubMode === 'bot_system' ? 'telegram_bot' : 'telegram_userbot'}
                    authToken={authToken}
                    isTeamManager={canManageRules}
                    compact
                  />

                  {telegramSubMode === 'userbot' ? (
            <TelegramAccountsView
              authToken={authToken}
              userbotSessions={userbotSessions}
              onUpsertUserbot={onUpsertUserbot}
              onBulkUpsertUserbots={onBulkUpsertUserbots}
              onDeleteUserbot={onDeleteUserbot}
            />
          ) : telegramSubMode === 'bot' ? (
            <form onSubmit={handleSaveTelegramBot} className="max-w-2xl space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-neutral-800 dark:text-neutral-100 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-sky-500" />
                  <span>{editingBotId ? 'Edit Telegram Bot Connection' : 'Add New Telegram Bot Token'}</span>
                </h3>
                {editingBotId && (
                  <button
                    type="button"
                    onClick={resetBotForm}
                    className="text-xs text-sky-500 hover:underline"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                    Bot Label *
                  </label>
                  <input
                    type="text"
                    value={botLabel}
                    onChange={(e) => setBotLabel(e.target.value)}
                    placeholder="e.g. Support Bot #1"
                    required
                    disabled={!isTeamManager}
                    className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                    Daily Message Limit
                  </label>
                  <input
                    type="number"
                    min={50}
                    max={1000000}
                    value={botDailyLimit}
                    onChange={(e) => setBotDailyLimit(Number(e.target.value) || 50000)}
                    disabled={!isTeamManager}
                    className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                  Bot Token from @BotFather {editingBotId ? '(leave masked/blank to keep existing)' : '*'}
                </label>
                <div className="relative">
                  <input
                    type={showBotToken ? 'text' : 'password'}
                    value={botTokenInput}
                    onChange={(e) => setBotTokenInput(e.target.value)}
                    placeholder="1234567890:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                    required={!editingBotId}
                    disabled={!isTeamManager}
                    className="w-full pl-3 pr-9 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowBotToken((s) => !s)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-200"
                  >
                    {showBotToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={savingBot || !isTeamManager}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{savingBot ? 'Verifying & Saving...' : editingBotId ? 'Update Telegram Bot' : 'Connect Telegram Bot'}</span>
              </button>
            </form>
          ) : telegramSubMode === 'bot_system' && botConfig && onUpdateBotConfig ? (
            <BotMessagingHubView
              contacts={contacts}
              botConfig={botConfig}
              currentUser={currentUser}
              onUpdateBotConfig={onUpdateBotConfig}
              onBulkAddContacts={onBulkAddContacts}
              onCampaignLogCreated={onCampaignLogCreated}
              onNavigateToContacts={onNavigateToContacts}
            />
          ) : (
            <TelethonHubView
              queuedTargets={queuedTargets}
              onSetQueuedTargets={onSetQueuedTargets}
              contacts={contacts}
              audienceLists={audienceLists}
            />
          )}
        </div>
      ) : activePlatformDef ? (
        <div className="space-y-5">
          {selectedPlatform === 'textnow' && (
            <div className="rounded-2xl border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-indigo-200/70 dark:border-indigo-900/50 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
                    <Globe className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                      <span>Create TextNow Account via Email</span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                        Auto US / Canada VPN &amp; Proxy
                      </span>
                    </h2>
                    <p className="text-[11px] text-neutral-600 dark:text-neutral-400">
                      Automatically routes TextNow account creation through a US or Canada VPN/Proxy exit node and connects the virtual line directly to Integrations.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] text-neutral-600 dark:text-neutral-300 font-mono">
                    {tnProxyNodes.filter((n) => n.verified).length} Verified Live US/CA Proxy Node(s)
                  </span>
                  <button
                    type="button"
                    onClick={handleRefreshTextNowProxies}
                    disabled={tnRefreshingProxies || !canManageRules}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-neutral-900 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${tnRefreshingProxies ? 'animate-spin' : ''}`} />
                    <span>{tnRefreshingProxies ? 'Scanning...' : 'Refresh Live Proxies'}</span>
                  </button>
                </div>
              </div>

              <form onSubmit={handleCreateTextNowEmailAccount} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Signup Email Address *
                    </label>
                    <div className="relative">
                      <Mail className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        value={tnEmail}
                        onChange={(e) => setTnEmail(e.target.value)}
                        placeholder="outreach.us@example.com"
                        required
                        disabled={!isTeamManager}
                        className="w-full pl-8 pr-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
                        Account Password *
                      </label>
                      <button
                        type="button"
                        onClick={handleGenerateTextNowPassword}
                        className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-0.5"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>Generate</span>
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={tnShowPassword ? 'text' : 'password'}
                        value={tnPassword}
                        onChange={(e) => setTnPassword(e.target.value)}
                        placeholder="Min 6 characters"
                        required
                        disabled={!isTeamManager}
                        className="w-full pl-3 pr-9 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setTnShowPassword((s) => !s)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-200"
                      >
                        {tnShowPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Connection Label (Optional)
                    </label>
                    <input
                      type="text"
                      value={tnLabel}
                      onChange={(e) => setTnLabel(e.target.value)}
                      placeholder="e.g. TextNow US Sales Line"
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      VPN / Proxy Region
                    </label>
                    <select
                      value={tnRegion}
                      onChange={(e) => {
                        const r = e.target.value as 'AUTO' | 'US' | 'CA';
                        setTnRegion(r);
                        setTnAreaCode(r === 'CA' ? '416' : '415');
                      }}
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                    >
                      <option value="AUTO">Auto Select (US / Canada)</option>
                      <option value="US">United States (US VPN/Proxy)</option>
                      <option value="CA">Canada (CA VPN/Proxy)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      US / Canada Area Code
                    </label>
                    <select
                      value={tnAreaCode}
                      onChange={(e) => setTnAreaCode(e.target.value)}
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                    >
                      {(tnRegion === 'CA'
                        ? US_CA_AREA_CODES.CA
                        : tnRegion === 'US'
                        ? US_CA_AREA_CODES.US
                        : [...US_CA_AREA_CODES.US, ...US_CA_AREA_CODES.CA]
                      ).map((ac) => (
                        <option key={ac.code} value={ac.code}>
                          {ac.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      VPN / Proxy Routing Mode
                    </label>
                    <select
                      value={tnProxyMode}
                      onChange={(e) => setTnProxyMode(e.target.value as 'auto_us_ca' | 'custom_proxy')}
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                    >
                      <option value="auto_us_ca">Auto US/Canada Proxy Pool</option>
                      <option value="custom_proxy">Custom US/CA SOCKS5/HTTP Proxy</option>
                    </select>
                  </div>

                  {tnProxyMode === 'auto_us_ca' ? (
                    <div>
                      <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                        Gateway Node
                      </label>
                      <select
                        value={tnSelectedProxyId}
                        onChange={(e) => setTnSelectedProxyId(e.target.value)}
                        disabled={!isTeamManager}
                        className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                      >
                        <option value="">Auto Fastest Verified Node (US / Canada)</option>
                        {tnProxyNodes
                          .filter((n) => tnRegion === 'AUTO' || n.region === tnRegion)
                          .map((n) => (
                            <option key={n.id} value={n.id}>
                              {n.region} · {n.city} ({n.exitIp || n.host}, {n.latencyMs ? `${n.latencyMs}ms` : 'live'})
                            </option>
                          ))}
                      </select>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                        Add / Use US/CA Proxy URL *
                      </label>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={tnCustomProxyUrl}
                          onChange={(e) => setTnCustomProxyUrl(e.target.value)}
                          placeholder="socks5://user:pass@us-proxy:1080"
                          required
                          disabled={!isTeamManager}
                          className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs font-mono"
                        />
                        <button
                          type="button"
                          onClick={handleSaveCustomProxyNode}
                          disabled={tnSavingCustomNode || !tnCustomProxyUrl.trim() || !canManageRules}
                          className="px-2.5 py-2 rounded-lg bg-neutral-800 dark:bg-neutral-700 text-white text-[11px] font-semibold hover:bg-neutral-700 disabled:opacity-50 shrink-0"
                        >
                          {tnSavingCustomNode ? 'Testing...' : 'Verify & Save'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {tnChallengeInfo && (
                  <div className="rounded-xl border border-amber-400/50 bg-amber-500/10 p-3.5 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-xs text-amber-800 dark:text-amber-200 space-y-1">
                        <div className="font-bold flex items-center gap-1.5">
                          <AlertCircle className="w-4 h-4 shrink-0" />
                          <span>Cloudflare Interactive Verification Requested by TextNow.com</span>
                        </div>
                        <p className="text-[11px] leading-relaxed">{tnChallengeInfo.message}</p>
                        {tnChallengeInfo.proxyUsed && (
                          <div className="text-[11px] font-mono text-amber-700 dark:text-amber-300">
                            Verified Tunnel Exit: {tnChallengeInfo.proxyUsed.exitIp || tnChallengeInfo.proxyUsed.host} · {tnChallengeInfo.proxyUsed.city} ({tnChallengeInfo.proxyUsed.region}) · {tnChallengeInfo.proxyUsed.latencyMs ?? 0}ms
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                      <input
                        type="text"
                        value={tnConnectSid}
                        onChange={(e) => setTnConnectSid(e.target.value)}
                        placeholder="Paste connect.sid cookie from browser *"
                        className="px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-neutral-950 text-xs font-mono"
                      />
                      <input
                        type="text"
                        value={tnCsrfToken}
                        onChange={(e) => setTnCsrfToken(e.target.value)}
                        placeholder="XSRF / _csrf cookie (optional)"
                        className="px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-neutral-950 text-xs font-mono"
                      />
                      <input
                        type="text"
                        value={tnAssignedNumber}
                        onChange={(e) => setTnAssignedNumber(e.target.value)}
                        placeholder="Assigned TextNow Phone (e.g. +14155550199)"
                        className="px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-neutral-950 text-xs font-mono"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={creatingTextNow || !tnConnectSid.trim()}
                        onClick={() => void submitTextNowProvision('session_link')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Verify &amp; Save Live TextNow Account</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTnModalTab('browser_captcha');
                          setTnVerifyModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                        <span>Open CAPTCHA Verification Pop-Up</span>
                      </button>
                      <button
                        type="button"
                        disabled={creatingTextNow}
                        onClick={() => void submitTextNowProvision('sandbox_profile')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-xs font-semibold text-neutral-800 dark:text-neutral-200"
                      >
                        <span>Save Sandbox Profile (Simulated Only)</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    For real SMS delivery to US &amp; Canada phones, retrieve or link a live TextNow <code className="font-mono">connect.sid</code> session or attach a Bridge URL below. Sandbox accounts only simulate locally.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setTnModalTab('browser_captcha');
                        setTnVerifyModalOpen(true);
                      }}
                      disabled={!isTeamManager}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-indigo-400/60 dark:border-indigo-700 bg-indigo-500/10 hover:bg-indigo-500/20 disabled:opacity-50 text-indigo-700 dark:text-indigo-300 text-xs font-semibold"
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                      <span>Solve CAPTCHA / Verify Session (Pop-Up)</span>
                    </button>
                    <button
                      type="button"
                      disabled={creatingTextNow || !isTeamManager}
                      onClick={() => void submitTextNowProvision('sandbox_profile')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-400/60 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-950/50 disabled:opacity-50 text-amber-800 dark:text-amber-300 text-xs font-semibold"
                    >
                      <span>Create Sandbox Account (No Real SMS)</span>
                    </button>
                    <button
                      type="submit"
                      disabled={creatingTextNow || !isTeamManager}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold shadow-sm"
                    >
                      <Globe className={`w-3.5 h-3.5 ${creatingTextNow ? 'animate-spin' : ''}`} />
                      <span>
                        {creatingTextNow
                          ? 'Connecting to TextNow...'
                          : 'Create TextNow Account via Email'}
                      </span>
                    </button>
                  </div>
                </div>
              </form>
            </div>
          )}

          {selectedPlatform === 'textnow' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* 1-Click Automated connect.sid Cookie / Session Retrieval */}
              <div className="lg:col-span-7 rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 p-5 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-200/70 dark:border-emerald-900/50 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                      <KeyRound className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                        <span>1-Click Fetch connect.sid &amp; Auto-Connect</span>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                          Automated Login Cookie Extractor
                        </span>
                      </h3>
                      <p className="text-[11px] text-neutral-600 dark:text-neutral-400">
                        Enter your TextNow Email/Username &amp; Password to automatically extract <code className="font-mono">connect.sid</code> + <code className="font-mono">XSRF-TOKEN</code> and activate US/Canada SMS in one click.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      TextNow Email or Username *
                    </label>
                    <input
                      type="text"
                      value={tnFetchId}
                      onChange={(e) => setTnFetchId(e.target.value)}
                      placeholder="your.email@gmail.com or username"
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      TextNow Password *
                    </label>
                    <div className="relative">
                      <input
                        type={tnFetchShowPwd ? 'text' : 'password'}
                        value={tnFetchPassword}
                        onChange={(e) => setTnFetchPassword(e.target.value)}
                        placeholder="Your TextNow login password"
                        disabled={!isTeamManager}
                        className="w-full pl-3 pr-9 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setTnFetchShowPwd((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-200"
                      >
                        {tnFetchShowPwd ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      TextNow US/CA Number (Optional Auto-Fallback)
                    </label>
                    <input
                      type="text"
                      value={tnFetchPhoneOverride}
                      onChange={(e) => setTnFetchPhoneOverride(e.target.value)}
                      placeholder="+14155550199 (auto-detected if on profile)"
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Connection Label (Optional)
                    </label>
                    <input
                      type="text"
                      value={tnFetchLabel}
                      onChange={(e) => setTnFetchLabel(e.target.value)}
                      placeholder="e.g. TextNow US Live Line"
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                    />
                  </div>
                </div>

                {tnOtpChallengeId && (
                  <div className="p-3 rounded-xl border border-sky-400/50 bg-sky-500/10 space-y-2">
                    <div className="text-xs font-semibold text-sky-800 dark:text-sky-200">
                      {tnOtpMessage || 'TextNow requested an Email OTP verification code:'}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={tnOtpCode}
                        onChange={(e) => setTnOtpCode(e.target.value)}
                        placeholder="Enter 6-digit email OTP code"
                        className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg border border-sky-300 dark:border-sky-700 bg-white dark:bg-neutral-950 text-xs font-mono"
                      />
                      <button
                        type="button"
                        disabled={tnFetchingSession || !tnOtpCode.trim()}
                        onClick={() => void handleOneClickFetchConnectSid(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{tnFetchingSession ? 'Verifying OTP...' : 'Verify OTP & Extract connect.sid'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {tnExtractedSession && (
                  <div className="p-3 rounded-xl border border-emerald-400/50 bg-emerald-500/10 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-emerald-800 dark:text-emerald-200">
                        Extracted connect.sid {tnExtractedSession.autoSaved ? '& Auto-Connected!' : '(Auto-filled below)'}
                      </span>
                      <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-300">
                        @{tnExtractedSession.username} {tnExtractedSession.phoneNumber ? `· ${tnExtractedSession.phoneNumber}` : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type={tnShowExtractedSid ? 'text' : 'password'}
                        readOnly
                        value={tnExtractedSession.connectSid}
                        className="flex-1 px-2.5 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-neutral-950 text-[11px] font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setTnShowExtractedSid((v) => !v)}
                        className="p-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300"
                        title={tnShowExtractedSid ? 'Hide connect.sid' : 'Reveal connect.sid'}
                      >
                        {tnShowExtractedSid ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (navigator.clipboard) {
                            void navigator.clipboard.writeText(tnExtractedSession.connectSid);
                            setStatusBanner({ type: 'success', text: 'Copied connect.sid cookie to clipboard.' });
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-500"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Copy</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setTnModalTab('browser_captcha');
                      setTnVerifyModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:underline"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>Open CAPTCHA / Copy-as-cURL Verification Pop-Up</span>
                  </button>
                  <button
                    type="button"
                    disabled={tnFetchingSession || !isTeamManager}
                    onClick={() => void handleOneClickFetchConnectSid(false)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold shadow-sm"
                  >
                    <Sparkles className={`w-3.5 h-3.5 ${tnFetchingSession ? 'animate-spin' : ''}`} />
                    <span>
                      {tnFetchingSession ? 'Extracting connect.sid...' : '1-Click Retrieve connect.sid & Connect'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Quick US & Canada TextNow Test SMS Panel */}
              <form
                onSubmit={handleSendTestUsCaSms}
                className="lg:col-span-5 rounded-2xl border border-sky-200 dark:border-sky-900/60 bg-sky-50/40 dark:bg-sky-950/20 p-5 space-y-3 flex flex-col justify-between"
              >
                <div className="space-y-3">
                  <div className="flex items-center gap-2.5 border-b border-sky-200/70 dark:border-sky-900/50 pb-3">
                    <div className="w-8 h-8 rounded-lg bg-sky-600 text-white flex items-center justify-center shrink-0">
                      <Send className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
                        Quick Test SMS (US &amp; Canada +1)
                      </h3>
                      <p className="text-[11px] text-neutral-600 dark:text-neutral-400">
                        Verify real SMS delivery to any 10-digit or +1 US/Canada number.
                      </p>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Sending TextNow Account
                    </label>
                    <select
                      value={tnTestConnId}
                      onChange={(e) => setTnTestConnId(e.target.value)}
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                    >
                      <option value="">Auto Select Active TextNow Line</option>
                      {connections
                        .filter((c) => c.platform === 'textnow' && c.status === 'active')
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.label} ({c.deliveryMode === 'live_api' ? 'Live API' : c.deliveryMode === 'custom_webhook' ? 'Bridge' : 'Sandbox'})
                          </option>
                        ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      US / Canada Recipient Number *
                    </label>
                    <input
                      type="text"
                      value={tnTestToPhone}
                      onChange={(e) => setTnTestToPhone(e.target.value)}
                      placeholder="+14155550199 or 416-555-0199"
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Test Message *
                    </label>
                    <input
                      type="text"
                      value={tnTestMessage}
                      onChange={(e) => setTnTestMessage(e.target.value)}
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={tnSendingTestSms || !isTeamManager}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold shadow-sm"
                >
                  <Send className={`w-3.5 h-3.5 ${tnSendingTestSms ? 'animate-pulse' : ''}`} />
                  <span>{tnSendingTestSms ? 'Sending US/CA SMS...' : 'Send Test US/CA SMS'}</span>
                </button>
              </form>
            </div>
          )}

          {selectedPlatform === 'google_voice' && (
            <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-200/70 dark:border-emerald-900/50 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                    <Globe className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                      <span>1-Click Google Voice Account Setup</span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                        Auto US / Canada Proxy
                      </span>
                    </h2>
                    <p className="text-[11px] text-neutral-600 dark:text-neutral-400">
                      Create and connect a Google Voice line with one click using your email credentials — routed automatically through a verified US or Canada proxy.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleRefreshTextNowProxies}
                  disabled={tnRefreshingProxies || !canManageRules}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-neutral-900 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${tnRefreshingProxies ? 'animate-spin' : ''}`} />
                  <span>{tnRefreshingProxies ? 'Scanning...' : `Refresh US/CA Proxies (${tnProxyNodes.filter((n) => n.verified).length})`}</span>
                </button>
              </div>

              <form onSubmit={handleOneClickCreateGoogleVoice} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Google / Gmail Email Address *
                    </label>
                    <input
                      type="email"
                      value={gvEmail}
                      onChange={(e) => setGvEmail(e.target.value)}
                      placeholder="voice.outreach@gmail.com"
                      required
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Account Password / App Password
                    </label>
                    <div className="relative">
                      <input
                        type={gvShowPassword ? 'text' : 'password'}
                        value={gvPassword}
                        onChange={(e) => setGvPassword(e.target.value)}
                        placeholder="Password or Google App Password"
                        disabled={!isTeamManager}
                        className="w-full pl-3 pr-9 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setGvShowPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-200"
                      >
                        {gvShowPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Connection Label (Optional)
                    </label>
                    <input
                      type="text"
                      value={gvLabel}
                      onChange={(e) => setGvLabel(e.target.value)}
                      placeholder="e.g. Google Voice US Desk"
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Auto Proxy Country
                    </label>
                    <select
                      value={gvRegion}
                      onChange={(e) => {
                        const r = e.target.value as 'AUTO' | 'US' | 'CA';
                        setGvRegion(r);
                        setGvAreaCode(r === 'CA' ? '416' : '415');
                      }}
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                    >
                      <option value="AUTO">Auto Select (US / Canada Proxy)</option>
                      <option value="US">United States (US Proxy)</option>
                      <option value="CA">Canada (CA Proxy)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      US / Canada Area Code
                    </label>
                    <select
                      value={gvAreaCode}
                      onChange={(e) => setGvAreaCode(e.target.value)}
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                    >
                      {(gvRegion === 'CA'
                        ? US_CA_AREA_CODES.CA
                        : gvRegion === 'US'
                        ? US_CA_AREA_CODES.US
                        : [...US_CA_AREA_CODES.US, ...US_CA_AREA_CODES.CA]
                      ).map((ac) => (
                        <option key={ac.code} value={ac.code}>
                          {ac.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Proxy Mode
                    </label>
                    <select
                      value={gvProxyMode}
                      onChange={(e) => setGvProxyMode(e.target.value as 'auto_us_ca' | 'custom_proxy')}
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                    >
                      <option value="auto_us_ca">Auto US/Canada Proxy Pool</option>
                      <option value="custom_proxy">Custom US/CA Proxy URL</option>
                    </select>
                  </div>
                  {gvProxyMode === 'auto_us_ca' ? (
                    <div>
                      <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                        Selected Exit Node
                      </label>
                      <select
                        value={gvSelectedProxyId}
                        onChange={(e) => setGvSelectedProxyId(e.target.value)}
                        disabled={!isTeamManager}
                        className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                      >
                        <option value="">Auto Fastest US / Canada Proxy</option>
                        {tnProxyNodes
                          .filter((n) => gvRegion === 'AUTO' || n.region === gvRegion)
                          .map((n) => (
                            <option key={n.id} value={n.id}>
                              {n.region} · {n.city} ({n.exitIp || n.host})
                            </option>
                          ))}
                      </select>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                        Custom US/CA Proxy URL *
                      </label>
                      <input
                        type="text"
                        value={gvCustomProxyUrl}
                        onChange={(e) => setGvCustomProxyUrl(e.target.value)}
                        placeholder="socks5://user:pass@us-proxy:1080"
                        required
                        disabled={!isTeamManager}
                        className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs font-mono"
                      />
                    </div>
                  )}
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={creatingGoogleVoice || !isTeamManager}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold shadow-sm"
                  >
                    <Sparkles className={`w-3.5 h-3.5 ${creatingGoogleVoice ? 'animate-spin' : ''}`} />
                    <span>
                      {creatingGoogleVoice
                        ? 'Creating via US/CA Proxy...'
                        : '1-Click Create Google Voice Account (Auto US/CA Proxy)'}
                    </span>
                  </button>
                </div>
              </form>
            </div>
          )}

          {selectedPlatform === 'instagram' && (
            <div className="rounded-2xl border border-pink-200 dark:border-pink-900/60 bg-pink-50/40 dark:bg-pink-950/20 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-pink-200/70 dark:border-pink-900/50 pb-3">
                <div className="flex items-center gap-2.5">
                  <PlatformLogo platform="instagram" size={28} />
                  <div>
                    <h2 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                      <span>Instagram Credential Login &amp; Bulk Direct Messaging</span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-pink-500/15 text-pink-700 dark:text-pink-300 border border-pink-500/30">
                        Bulk DM Ready
                      </span>
                    </h2>
                    <p className="text-[11px] text-neutral-600 dark:text-neutral-400">
                      Sign in with your Instagram username/email and password (or Business Graph token) to enable bulk messaging &amp; inbox replies across Instagram users.
                    </p>
                  </div>
                </div>
              </div>

              <form onSubmit={handleInstagramLoginConnect} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Instagram Username / Handle *
                    </label>
                    <input
                      type="text"
                      value={igUsername}
                      onChange={(e) => setIgUsername(e.target.value)}
                      placeholder="@your_instagram_handle"
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Instagram Email (Optional)
                    </label>
                    <input
                      type="email"
                      value={igEmail}
                      onChange={(e) => setIgEmail(e.target.value)}
                      placeholder="brand@example.com"
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Password *
                    </label>
                    <div className="relative">
                      <input
                        type={igShowPassword ? 'text' : 'password'}
                        value={igPassword}
                        onChange={(e) => setIgPassword(e.target.value)}
                        placeholder="Instagram login password"
                        disabled={!isTeamManager}
                        className="w-full pl-3 pr-9 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setIgShowPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-200"
                      >
                        {igShowPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Connection Label (Optional)
                    </label>
                    <input
                      type="text"
                      value={igLabel}
                      onChange={(e) => setIgLabel(e.target.value)}
                      placeholder="e.g. IG Promo Outreach"
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      IG Business ID (Optional Graph API)
                    </label>
                    <input
                      type="text"
                      value={igUserId}
                      onChange={(e) => setIgUserId(e.target.value)}
                      placeholder="17841400000000000"
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Graph Access Token (Optional)
                    </label>
                    <input
                      type="password"
                      value={igAccessToken}
                      onChange={(e) => setIgAccessToken(e.target.value)}
                      placeholder="EAAGm0PX..."
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Custom IG DM Relay URL (Optional)
                    </label>
                    <input
                      type="url"
                      value={igWebhookUrl}
                      onChange={(e) => setIgWebhookUrl(e.target.value)}
                      placeholder="https://ig-relay.example/send"
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={loggingInInstagram || !isTeamManager}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-pink-600 hover:bg-pink-500 disabled:opacity-50 text-white text-xs font-bold shadow-sm"
                  >
                    <KeyRound className={`w-3.5 h-3.5 ${loggingInInstagram ? 'animate-spin' : ''}`} />
                    <span>
                      {loggingInInstagram
                        ? 'Signing in to Instagram...'
                        : 'Log In & Connect Instagram for Bulk Messaging'}
                    </span>
                  </button>
                </div>
              </form>
            </div>
          )}

          <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 pb-3">
              <div className="flex items-center gap-2.5">
                <PlatformLogo platform={activePlatformDef.id} size={22} />
                <div>
                  <h2 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                    <span>
                      {editingConnId
                        ? `Edit ${activePlatformDef.name} Account`
                        : isEmailLoginPlatform(activePlatformDef.id)
                        ? `Log In to ${activePlatformDef.name} (Email & Password)`
                        : `Add Existing ${activePlatformDef.name} Account`}
                    </span>
                  </h2>
                  <p className="text-[11px] text-neutral-500">{activePlatformDef.description}</p>
                </div>
              </div>
              {editingConnId && (
                <button
                  type="button"
                  onClick={() => resetOmniForm(activePlatformDef.id)}
                  className="text-xs font-semibold text-sky-500 hover:underline"
                >
                  Cancel Edit (Add New Instead)
                </button>
              )}
            </div>

          {/* Direct Official Integration Links for Active Platform (Collapsible for streamlined setup) */}
          {(() => {
            const bundle = PLATFORM_INTEGRATION_LINKS[activePlatformDef.id];
            if (!bundle) return null;
            const hasExisting = (platformCounts[activePlatformDef.id]?.total || 0) > 0;
            const isOpen = showSetupGuide || (!hasExisting && !editingConnId);
            return (
              <div className="rounded-xl border border-sky-500/25 bg-sky-500/5 px-3.5 py-2.5 space-y-2">
                <button
                  type="button"
                  onClick={() => setShowSetupGuide((prev) => !prev)}
                  className="w-full flex flex-wrap items-center justify-between gap-2 text-left"
                >
                  <div className="text-xs font-bold text-sky-700 dark:text-sky-300 flex items-center gap-1.5">
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Official {activePlatformDef.name} Setup Guide &amp; Links</span>
                  </div>
                  <div className="flex items-center gap-2 text-[10px] text-neutral-600 dark:text-neutral-300">
                    <span>
                      Min Required: <strong>{bundle.minInputs}</strong>
                    </span>
                    <span className="font-semibold text-sky-600 dark:text-sky-400">
                      {isOpen ? 'Hide' : 'Show'}
                    </span>
                  </div>
                </button>
                {isOpen && (
                  <>
                    <p className="text-[11px] text-neutral-600 dark:text-neutral-400">{bundle.shortNote}</p>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {bundle.links.map((lnk) => (
                        <a
                          key={lnk.url}
                          href={lnk.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-sky-500/35 bg-white dark:bg-neutral-900 hover:bg-sky-50 dark:hover:bg-sky-950/50 text-sky-700 dark:text-sky-300 text-[11px] font-semibold transition-colors"
                        >
                          <span>{lnk.label}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      ))}
                    </div>
                  </>
                )}
              </div>
            );
          })()}

          {/* International SMS Gateway Directory (Free, Open-Source, Free Trial, Paid) */}
          {activePlatformDef.id === 'sms' && (
            <SmsGatewayDirectory
              onSelectGateway={(gw) => {
                setEditingConnId(null);
                setConnLabel(`${gw.name} (${gw.tierLabel})`);
                setConnDeliveryMode(gw.deliveryMode);
                setConnCreds((prev) => ({
                  ...prev,
                  provider: gw.id === 'twilio' ? 'twilio' : 'http_gateway',
                  endpointUrl: gw.endpointTemplate,
                }));
                setStatusBanner({
                  type: 'success',
                  text: `Selected ${gw.name} (${gw.tierLabel}). Enter your credentials below and save to connect.`,
                });
              }}
            />
          )}

          {/* WhatsApp Strict Consent Manager ("Sending consent request != establishing an opt-in") */}
          {activePlatformDef.id === 'whatsapp' && (
            <WhatsAppConsentPanel
              isAdmin={canManageRules}
              authToken={authToken}
            />
          )}

          <InlineModuleWebhookCard
            slug={activePlatformDef.id}
            authToken={authToken}
            isTeamManager={canManageRules}
          />

          {!isTeamManager && (
            <div className="mb-3 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300">
              Only Administrators and Editors can add, edit, or delete platform credentials.
            </div>
          )}

          <form onSubmit={handleSaveOmnichannelAccount} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                  {isEmailLoginPlatform(activePlatformDef.id)
                    ? 'Account Label (Optional — defaults to Email)'
                    : 'Account / Connection Label *'}
                </label>
                <input
                  type="text"
                  value={connLabel}
                  onChange={(e) => setConnLabel(e.target.value)}
                  placeholder={
                    isEmailLoginPlatform(activePlatformDef.id)
                      ? `e.g. Personal ${activePlatformDef.name} Profile`
                      : `e.g. ${activePlatformDef.name} Account #1`
                  }
                  required={!isEmailLoginPlatform(activePlatformDef.id)}
                  disabled={!isTeamManager}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                  Connection Mode
                </label>
                <select
                  value={connDeliveryMode}
                  onChange={(e) =>
                    setConnDeliveryMode(e.target.value as 'live_api' | 'custom_webhook' | 'sandbox_test' | 'direct_login')
                  }
                  disabled={!isTeamManager}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                >
                  {isEmailLoginPlatform(activePlatformDef.id) && (
                    <option value="direct_login">Direct Email Login + Webhook Receiver</option>
                  )}
                  <option value="live_api">Live Official API (Real Delivery)</option>
                  <option value="custom_webhook">Custom Bridge / Webhook URL</option>
                  <option value="sandbox_test">Sandbox Test Mode (Simulated Only)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                  Account Status
                </label>
                <select
                  value={connStatus}
                  onChange={(e) => setConnStatus(e.target.value as 'active' | 'inactive')}
                  disabled={!isTeamManager}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                >
                  <option value="active">Active (Green)</option>
                  <option value="inactive">Inactive (Red)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                  Daily Send Limit
                </label>
                <input
                  type="number"
                  min={10}
                  max={1000000}
                  value={connDailyLimit}
                  onChange={(e) => setConnDailyLimit(Number(e.target.value) || 5000)}
                  disabled={!isTeamManager}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              {activePlatformDef.credentialFields.map((field) => {
                const val = connCreds[field.key] ?? '';
                const isRevealed = Boolean(revealedSecrets[field.key]);
                return (
                  <div key={field.key}>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                      {field.label} {field.required && '*'}
                    </label>
                    {field.type === 'select' && field.options ? (
                      <select
                        value={val || field.options[0]?.value || ''}
                        onChange={(e) => setConnCreds((prev) => ({ ...prev, [field.key]: e.target.value }))}
                        disabled={!isTeamManager}
                        className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                      >
                        {field.options.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <>
                        <div className="relative">
                          <input
                            type={field.secret && !isRevealed ? 'password' : field.key === 'email' ? 'email' : 'text'}
                            value={val}
                            onChange={(e) => setConnCreds((prev) => ({ ...prev, [field.key]: e.target.value }))}
                            placeholder={
                              editingConnId && field.secret && String(val).includes('••••')
                                ? 'Saved on server — leave unchanged to keep'
                                : field.placeholder
                            }
                            required={field.required && !editingConnId}
                            disabled={!isTeamManager}
                            className="w-full pl-3 pr-9 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                          />
                          {field.secret && (
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedSecrets((prev) => ({ ...prev, [field.key]: !prev[field.key] }))
                              }
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-200"
                            >
                              {isRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                          )}
                        </div>
                        {editingConnId && field.secret && String(val).includes('••••') && (
                          <p className="text-[10px] text-emerald-600 dark:text-emerald-400 mt-1">
                            Credential retained on server. Type a new value only to replace it.
                          </p>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={savingConn || !isTeamManager}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>
                  {savingConn
                    ? 'Signing In...'
                    : editingConnId
                    ? `Update ${activePlatformDef.name} Account`
                    : isEmailLoginPlatform(activePlatformDef.id)
                    ? `Log In & Connect ${activePlatformDef.name}`
                    : `Save & Connect ${activePlatformDef.name} Account`}
                </span>
              </button>
              <button
                type="button"
                onClick={() => resetOmniForm(activePlatformDef.id)}
                className="px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                Reset Fields
              </button>
            </div>
          </form>
          </div>
        </div>
      ) : null}

      {/* Unified Connected Platforms & Accounts List */}
      <div id="connected-accounts-section" className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              <span>All Connected Platform Accounts ({filteredRows.length})</span>
            </h2>
            <p className="text-[11px] text-neutral-500">
              Check account status, reconnect disconnected sessions, edit credentials, or select specific accounts for bulk admin actions.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleVerifyAllLiveStatuses()}
              disabled={verifyingAllStatuses || !authToken}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 disabled:opacity-50"
            >
              <Activity className={`w-3.5 h-3.5 ${verifyingAllStatuses ? 'animate-pulse' : ''}`} />
              <span>{verifyingAllStatuses ? 'Probing...' : 'Verify Live Status'}</span>
            </button>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search account label, ID, phone..."
                className="pl-8 pr-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs w-56"
              />
            </div>

            <select
              value={platformFilter}
              onChange={(e) => setPlatformFilter(e.target.value as 'all' | MessagingPlatform)}
              className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
            >
              <option value="all">All Allowed Platforms</option>
              {visiblePlatformCards.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
              className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
            >
              <option value="all">All Status</option>
              <option value="active">Active Only</option>
              <option value="inactive">Inactive / Error</option>
            </select>
          </div>
        </div>

        {/* Admin Selection & Bulk Control Bar */}
        {isTeamManager && (
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-950/70 border border-neutral-200 dark:border-neutral-800 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedRowUids(filteredRows.map((r) => r.uid))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <CheckSquare className="w-3.5 h-3.5 text-sky-500" />
                <span>Select All ({filteredRows.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedRowUids([])}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <Square className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
              <span className="text-[11px] font-semibold text-sky-600 dark:text-sky-400">
                {selectedRowUids.length} account(s) selected
              </span>
            </div>

            {selectedRowUids.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => void handleBulkAction('activate')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold disabled:opacity-50"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reconnect / Activate Selected</span>
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => void handleBulkAction('deactivate')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-500 text-white font-semibold disabled:opacity-50"
                >
                  <Power className="w-3 h-3" />
                  <span>Set Inactive</span>
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => void handleBulkAction('delete')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-500 text-white font-semibold disabled:opacity-50"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Remove Selected ({selectedRowUids.length})</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Accounts List */}
        {filteredRows.length === 0 ? (
          <div className="p-8 rounded-xl border border-dashed border-neutral-300 dark:border-neutral-700 text-center space-y-1">
            <PlugZap className="w-7 h-7 text-neutral-400 mx-auto" />
            <div className="text-sm font-semibold text-neutral-700 dark:text-neutral-200">
              No connected accounts match your filter
            </div>
            <p className="text-xs text-neutral-500">
              Choose any platform card above to add one or multiple credentials.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {filteredRows.map((row) => {
              const isSelected = selectedSet.has(row.uid);
              const isBusy = busyRowUid === row.uid;
              return (
                <div
                  key={row.uid}
                  className={`flex flex-col md:flex-row md:items-center justify-between gap-3 p-3.5 rounded-xl border transition-colors ${
                    isSelected
                      ? 'border-sky-500/60 bg-sky-500/5'
                      : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-950/60'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    {isTeamManager && (
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() =>
                          setSelectedRowUids((prev) =>
                            prev.includes(row.uid) ? prev.filter((x) => x !== row.uid) : [...prev, row.uid]
                          )
                        }
                        className="mt-1.5 w-4 h-4 rounded border-neutral-400 text-sky-600 focus:ring-sky-500 cursor-pointer"
                      />
                    )}

                    <PlatformLogo platform={row.platform} size={22} />

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                          {row.label}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-neutral-200/80 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 font-semibold">
                          {getPlatformMeta(row.platform).name}
                        </span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                            row.modeOrType.includes('Sandbox')
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : 'bg-sky-500/10 text-sky-600 dark:text-sky-400'
                          }`}
                        >
                          {row.modeOrType}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                            row.state === 'connected'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : row.state === 'unverified'
                              ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                              : row.state === 'sandbox' || row.state === 'rate_limited'
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : row.state === 'inactive'
                              ? 'bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                              : 'bg-red-500/15 text-red-700 dark:text-red-300'
                          }`}
                        >
                          <span
                            className={`w-2 h-2 rounded-full ${
                              row.state === 'connected'
                                ? 'bg-emerald-500'
                                : row.state === 'unverified'
                                ? 'bg-sky-500'
                                : row.state === 'sandbox' || row.state === 'rate_limited'
                                ? 'bg-amber-500'
                                : row.state === 'inactive'
                                ? 'bg-neutral-400'
                                : 'bg-red-500'
                            }`}
                          />
                          <span>{row.statusText}</span>
                        </span>
                      </div>

                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400 font-mono mt-0.5 truncate">
                        {row.identifier} · {row.statsText}
                      </div>

                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">
                        {row.detailText}
                        {row.lastCheckedAt && (
                          <span className="ml-2 text-neutral-400">
                            · Checked {new Date(row.lastCheckedAt).toLocaleTimeString()}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Row Actions */}
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleCheckRowStatus(row)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50"
                    >
                      <Activity className={`w-3 h-3 text-sky-500 ${isBusy ? 'animate-pulse' : ''}`} />
                      <span>Check Status</span>
                    </button>

                    {isTeamManager && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleReconnectRow(row)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold disabled:opacity-50 ${
                            row.isActive
                              ? 'border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                              : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                          }`}
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Reconnect</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleEditRow(row)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>Edit</span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDeleteRow(row)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 text-[11px] font-semibold disabled:opacity-50"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Remove</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
            </>
          )}
        </div>

      {/* TextNow Interactive CAPTCHA & Session Verification Pop-Up Modal */}
      {tnVerifyModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget) setTnVerifyModalOpen(false);
          }}
        >
          <div className="w-full max-w-2xl rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-2xl overflow-hidden my-auto">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/70">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-500 flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
                    TextNow CAPTCHA &amp; Live Session Verification Pop-Up
                  </h3>
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                    Solve TextNow&apos;s Cloudflare / IP challenge once and link your live <code className="font-mono">connect.sid</code> session for real US &amp; Canada SMS delivery.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTnVerifyModalOpen(false)}
                className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-white hover:bg-neutral-200/60 dark:hover:bg-neutral-800"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Challenge Reason Banner */}
            {(tnChallengeInfo?.message || tnModalError) && (
              <div className="mx-5 mt-4 p-3 rounded-xl border border-amber-400/40 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200 space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0 text-amber-500" />
                  <span>Why TextNow Requested Verification</span>
                </div>
                <p className="text-[11px] leading-relaxed">
                  {tnModalError || tnChallengeInfo?.message}
                </p>
                {tnChallengeInfo?.proxyUsed && (
                  <div className="text-[11px] font-mono opacity-85">
                    Last Proxy Attempted: {tnChallengeInfo.proxyUsed.exitIp || tnChallengeInfo.proxyUsed.host} · {tnChallengeInfo.proxyUsed.city} ({tnChallengeInfo.proxyUsed.region})
                  </div>
                )}
              </div>
            )}

            {/* Modal Method Tabs */}
            <div className="px-5 pt-4">
              <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-neutral-100 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => setTnModalTab('browser_captcha')}
                  className={`py-2 px-3 rounded-lg text-xs font-bold transition-colors flex items-center justify-center gap-1.5 ${
                    tnModalTab === 'browser_captcha'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-800/60'
                  }`}
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>Browser CAPTCHA + Smart cURL Paste</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTnModalTab('proxy_switch')}
                  className={`py-2 px-3 rounded-lg text-xs font-bold transition-colors flex items-center justify-center gap-1.5 ${
                    tnModalTab === 'proxy_switch'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-800/60'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>Switch US/Canada Proxy Node</span>
                </button>
              </div>
            </div>

            {tnModalTab === 'browser_captcha' ? (
              <div className="p-5 space-y-4">
                {/* Step 1 */}
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60 p-3.5 space-y-2.5">
                  <div className="text-xs font-bold text-neutral-900 dark:text-white">
                    Step 1 · Open TextNow &amp; Complete Browser Verification
                  </div>
                  <p className="text-[11px] text-neutral-600 dark:text-neutral-400">
                    TextNow blocks <code className="font-mono">X-Frame-Options: DENY</code> embedded iframes and protects <code className="font-mono">connect.sid</code> as <code className="font-mono">HttpOnly</code>. Open TextNow in a new tab (enable a US/Canada VPN if creating a brand-new account outside US/CA), solve the CAPTCHA once, and sign in.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href="https://www.textnow.com/login"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open TextNow Login &amp; CAPTCHA</span>
                    </a>
                    <a
                      href="https://www.textnow.com/signup"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-xs font-semibold text-neutral-700 dark:text-neutral-200"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open TextNow Signup (Use US/CA VPN)</span>
                    </a>
                  </div>
                </div>

                {/* Step 2 & 3 */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-bold text-neutral-900 dark:text-white">
                      Step 2 · Smart Paste: &quot;Copy as cURL&quot;, Cookie Header, or connect.sid *
                    </label>
                    <span className="text-[10px] text-neutral-500 dark:text-neutral-400">
                      F12 → Network → Right-click any <code className="font-mono">textnow.com</code> request → Copy as cURL
                    </span>
                  </div>
                  <textarea
                    rows={3}
                    value={tnSmartPasteText}
                    onChange={(e) => handleSmartPasteChange(e.target.value)}
                    placeholder="Paste full Copy-as-cURL command OR raw connect.sid=s%3A...; XSRF-TOKEN=... OR connect.sid value here..."
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-[11px] font-mono focus:ring-2 focus:ring-indigo-500/40"
                  />

                  {/* Real-time Smart Extraction Indicators */}
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold ${
                        parsedPastePreview.connectSid || tnConnectSid.trim()
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-neutral-200/70 dark:bg-neutral-800 text-neutral-500'
                      }`}
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      <span>connect.sid: {parsedPastePreview.connectSid || tnConnectSid.trim() ? 'Detected' : 'Missing'}</span>
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold ${
                        parsedPastePreview.xsrfToken || tnCsrfToken.trim()
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-neutral-200/70 dark:bg-neutral-800 text-neutral-500'
                      }`}
                    >
                      <span>XSRF / _csrf: {parsedPastePreview.xsrfToken || tnCsrfToken.trim() ? 'Detected' : 'Optional'}</span>
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold ${
                        parsedPastePreview.username || tnEmail.trim()
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-neutral-200/70 dark:bg-neutral-800 text-neutral-500'
                      }`}
                    >
                      <span>Account: {parsedPastePreview.username || tnEmail.trim() || 'Enter below'}</span>
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                      TextNow Username / Email
                    </label>
                    <input
                      type="text"
                      value={tnEmail}
                      onChange={(e) => setTnEmail(e.target.value)}
                      placeholder="username or email"
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                      Assigned TextNow +1 Number
                    </label>
                    <input
                      type="text"
                      value={tnAssignedNumber}
                      onChange={(e) => setTnAssignedNumber(e.target.value)}
                      placeholder="+14155550199"
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                      XSRF / _csrf Token (Optional)
                    </label>
                    <input
                      type="text"
                      value={tnCsrfToken}
                      onChange={(e) => setTnCsrfToken(e.target.value)}
                      placeholder="Auto-extracted from cURL"
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
                  <button
                    type="button"
                    disabled={creatingTextNow}
                    onClick={() => void submitTextNowProvision('sandbox_profile')}
                    className="px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    Save Local Sandbox Instead
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setTnVerifyModalOpen(false)}
                      className="px-3 py-2 rounded-lg text-xs font-semibold text-neutral-500 hover:text-neutral-800 dark:hover:text-white"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={creatingTextNow || (!tnSmartPasteText.trim() && !tnConnectSid.trim())}
                      onClick={() => void submitTextNowProvision('session_link')}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold shadow-sm"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{creatingTextNow ? 'Verifying Session...' : 'Verify CAPTCHA Session & Connect Live'}</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-5 space-y-4">
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60 p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold text-neutral-900 dark:text-white">
                      Verified US / Canada Proxy Pool ({tnProxyNodes.filter((n) => n.verified).length} Live Node(s))
                    </div>
                    <button
                      type="button"
                      onClick={handleRefreshTextNowProxies}
                      disabled={tnRefreshingProxies || !canManageRules}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-indigo-400/50 text-indigo-600 dark:text-indigo-300 text-[11px] font-semibold hover:bg-indigo-500/10 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${tnRefreshingProxies ? 'animate-spin' : ''}`} />
                      <span>{tnRefreshingProxies ? 'Scanning Proxies...' : 'Scan US/CA Proxies'}</span>
                    </button>
                  </div>

                  <select
                    value={tnSelectedProxyId}
                    onChange={(e) => {
                      setTnProxyMode('auto_us_ca');
                      setTnSelectedProxyId(e.target.value);
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                  >
                    <option value="">Auto Fastest Verified Node (US / Canada)</option>
                    {tnProxyNodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.region} · {n.city} ({n.exitIp || n.host}, {n.latencyMs ? `${n.latencyMs}ms` : 'live'}) [{n.textnowStatus}]
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-bold text-neutral-900 dark:text-white">
                    Or Attach Clean Residential US/Canada Proxy (SOCKS5 / HTTP)
                  </label>
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    Public datacenter proxies often trigger Cloudflare Turnstile. Paste your own residential US/Canada proxy URL to pass both TextNow auth and live SMS delivery cleanly.
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={tnCustomProxyUrl}
                      onChange={(e) => setTnCustomProxyUrl(e.target.value)}
                      placeholder="socks5://user:pass@us-residential-ip:1080"
                      disabled={!canManageRules}
                      className="flex-1 px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono disabled:opacity-60"
                    />
                    <button
                      type="button"
                      onClick={handleSaveCustomProxyNode}
                      disabled={tnSavingCustomNode || !tnCustomProxyUrl.trim() || !canManageRules}
                      className="px-3 py-2 rounded-lg bg-neutral-800 dark:bg-neutral-700 text-white text-xs font-semibold hover:bg-neutral-700 disabled:opacity-50"
                    >
                      {tnSavingCustomNode ? 'Verifying...' : 'Verify & Save'}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
                  <button
                    type="button"
                    onClick={() => setTnVerifyModalOpen(false)}
                    className="px-3 py-2 rounded-lg text-xs font-semibold text-neutral-500 hover:text-neutral-800 dark:hover:text-white"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    disabled={creatingTextNow || !tnEmail.trim() || tnPassword.trim().length < 6}
                    onClick={() => void submitTextNowProvision('live_tunnel')}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold"
                  >
                    <Globe className={`w-3.5 h-3.5 ${creatingTextNow ? 'animate-spin' : ''}`} />
                    <span>Retry Signup Through Selected Proxy</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
