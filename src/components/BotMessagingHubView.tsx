import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Bot,
  Send,
  ShieldCheck,
  RefreshCw,
  Copy,
  Check,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Trash2,
  Upload,
  Users,
  Link2,
  Play,
  Pause,
  Download,
  FileSpreadsheet,
  FileText,
  Eye,
  EyeOff,
  Search,
  Sparkles,
  UserCheck,
  ExternalLink,
} from 'lucide-react';
import {
  Contact,
  TelegramBotConfig,
  UserAccount,
  BotConsentStatusResponse,
  BotBulkDispatchSummary,
  VerifiedBroadcastLog,
  VerifiedBroadcastJobState,
} from '../types';
import {
  exportToCSV,
  exportToExcel,
  getSavedDefaultCountryCode,
  normalizePhoneNumber,
  parseUploadedSpreadsheet,
} from '../services/telegramService';

import { openAuthenticatedEventSource } from '../utils/sseClient';
import { copyTextToClipboard } from '../utils/clipboard';

interface BotMessagingHubViewProps {
  contacts: Contact[];
  botConfig: TelegramBotConfig;
  currentUser: UserAccount;
  authToken?: string | null;
  onUpdateBotConfig: (updates: Partial<TelegramBotConfig>) => void;
  onBulkAddContacts?: (newContacts: Partial<Contact>[]) => void;
  onCampaignLogCreated?: (log: VerifiedBroadcastLog) => void;
  onNavigateToContacts?: () => void;
}

interface ParsedManualTarget {
  id: string;
  name: string;
  phoneNumber?: string;
  telegramUsername?: string;
  telegramUid?: string;
  customFields?: Record<string, string>;
}

const isNumericChatId = (val?: string) => /^-?\d{4,}$/.test(String(val || '').replace(/^tg_/, '').trim());

export const BotMessagingHubView: React.FC<BotMessagingHubViewProps> = ({
  contacts,
  botConfig,
  currentUser,
  authToken,
  onUpdateBotConfig,
  onBulkAddContacts,
  onCampaignLogCreated,
  onNavigateToContacts,
}) => {
  const [consentStatus, setConsentStatus] = useState<BotConsentStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null);

  // Bot Token Add / Verify Form
  const [botLabel, setBotLabel] = useState('Primary Outreach Bot');
  const [botTokenInput, setBotTokenInput] = useState(() =>
    botConfig.botToken && !botConfig.botToken.includes('•') ? botConfig.botToken : ''
  );
  const [showToken, setShowToken] = useState(false);
  const [botDailyLimit, setBotDailyLimit] = useState(50000);
  const [verifyingBot, setVerifyingBot] = useState(false);
  const [savingBot, setSavingBot] = useState(false);
  const [verifiedBotMeta, setVerifiedBotMeta] = useState<{
    botUsername: string;
    botName: string;
    botLink: string;
  } | null>(null);

  // Consent Poller Settings
  const [pollerEnabled, setPollerEnabled] = useState(true);
  const [autoRequestPhone, setAutoRequestPhone] = useState(true);
  const [autoDeliverOnOptIn, setAutoDeliverOnOptIn] = useState(true);
  const [welcomeMessage, setWelcomeMessage] = useState(
    'You are now subscribed for updates! Reply STOP anytime to unsubscribe.'
  );
  const [savingSettings, setSavingSettings] = useState(false);
  const [pollingNow, setPollingNow] = useState(false);
  const [syncingCrm, setSyncingCrm] = useState(false);

  // Bulk Bot Messenger State
  const [recipientSource, setRecipientSource] = useState<'crm' | 'manual'>('crm');
  const [crmFilterMode, setCrmFilterMode] = useState<'all_eligible' | 'instant_ready' | 'needs_optin' | string>(
    'all_eligible'
  );
  const [crmSearch, setCrmSearch] = useState('');
  const [selectedCrmIds, setSelectedCrmIds] = useState<Set<string>>(new Set());
  const [manualText, setManualText] = useState('');
  const [uploadedManualRows, setUploadedManualRows] = useState<ParsedManualTarget[]>([]);
  const [manualParseNotice, setManualParseNotice] = useState<string | null>(null);

  const [batchName, setBatchName] = useState('Bot Direct Contact Broadcast');
  const [messageText, setMessageText] = useState(
    'Hello {{name}}, here is an update from TelePulse CRM.'
  );
  const [buttonText, setButtonText] = useState('');
  const [buttonUrl, setButtonUrl] = useState('');
  const [selectedBotIds, setSelectedBotIds] = useState<string[]>([]);
  const [minDelayMs, setMinDelayMs] = useState(180);
  const [maxDelayMs, setMaxDelayMs] = useState(450);
  const [autoAppendOptOutFooter, setAutoAppendOptOutFooter] = useState(true);
  const [queueUnconsentedForRecovery, setQueueUnconsentedForRecovery] = useState(true);
  const [dispatchingBulk, setDispatchingBulk] = useState(false);
  const [activeBulkJob, setActiveBulkJob] = useState<BotBulkDispatchSummary | null>(null);

  // Verified Subscribers HTML Broadcast State
  const [verifiedBroadcastMessage, setVerifiedBroadcastMessage] = useState(
    '<b>New Offer!</b>\nSpecial updates and exclusive offers for our verified subscribers.'
  );
  const [verifiedBroadcastParseMode, setVerifiedBroadcastParseMode] = useState<'HTML' | 'plain'>('HTML');
  const [verifiedBroadcastDelayMs, setVerifiedBroadcastDelayMs] = useState(1200);
  const [verifiedBroadcastAppendOptOut, setVerifiedBroadcastAppendOptOut] = useState(false);
  const [dispatchingVerifiedBroadcast, setDispatchingVerifiedBroadcast] = useState(false);
  const [activeVerifiedJob, setActiveVerifiedJob] = useState<VerifiedBroadcastJobState | null>(null);

  // Recovery Queue & Subscribers UI State
  const [directoryTab, setDirectoryTab] = useState<'recovery' | 'subscribers' | 'web_optin' | 'campaign_logs'>('recovery');
  const [recoveryFilter, setRecoveryFilter] = useState<'all' | 'awaiting_consent' | 'auto_delivered'>('all');
  const [recoverySearch, setRecoverySearch] = useState('');
  const [retryingRecovery, setRetryingRecovery] = useState(false);
  const [registeringWebhook, setRegisteringWebhook] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const isViewer = currentUser.role === 'member';

  const refreshConsentStatus = useCallback(async (silent = false) => {
    if (!silent) setLoadingStatus(true);
    try {
      const res = await fetch('/api/bot/consent-status');
      const data: BotConsentStatusResponse = await res.json();
      if (res.ok && data?.success) {
        setConsentStatus(data);
        if (data.settings) {
          setPollerEnabled(data.settings.pollerEnabled);
          setAutoRequestPhone(data.settings.autoRequestPhone);
          setAutoDeliverOnOptIn(data.settings.autoDeliverOnOptIn);
          setWelcomeMessage(data.settings.welcomeMessage);
        }
      }
    } catch {
      // ignore transient network errors
    } finally {
      if (!silent) setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void refreshConsentStatus(false);
    const activeToken =
      authToken ||
      (() => {
        try {
          return (
            window.sessionStorage.getItem('telepulse_tab_auth_token_v1') ||
            window.localStorage.getItem('telepulse_auth_token') ||
            ''
          );
        } catch {
          return '';
        }
      })();
    const closeSse = openAuthenticatedEventSource(activeToken, (evtSource) => {

    const handleStatusSync = () => {
      void refreshConsentStatus(true);
    };

    evtSource.addEventListener('bot:consent_captured', handleStatusSync);
    evtSource.addEventListener('bot:recovery_queued', handleStatusSync);
    evtSource.addEventListener('campaign:consent_recovered', handleStatusSync);
    evtSource.addEventListener('api_pool:updated', handleStatusSync);
    evtSource.addEventListener('api_pool:deleted', handleStatusSync);
    evtSource.addEventListener('crm:sync', handleStatusSync);

    evtSource.addEventListener('bot_bulk:progress', (e) => {
      try {
        const job = JSON.parse((e as MessageEvent).data) as BotBulkDispatchSummary;
        setActiveBulkJob((prev) => (!prev || prev.jobId === job.jobId ? job : prev));
      } catch {}
    });

    evtSource.addEventListener('bot_bulk:completed', (e) => {
      try {
        const job = JSON.parse((e as MessageEvent).data) as BotBulkDispatchSummary;
        setActiveBulkJob((prev) => (!prev || prev.jobId === job.jobId ? job : prev));
        setDispatchingBulk(false);
        void refreshConsentStatus(true);
      } catch {}
    });

    evtSource.addEventListener('bot_verified_broadcast:progress', (e) => {
      try {
        const job = JSON.parse((e as MessageEvent).data) as VerifiedBroadcastJobState;
        setActiveVerifiedJob((prev) => (!prev || prev.jobId === job.jobId ? job : prev));
      } catch {}
    });

    evtSource.addEventListener('bot_verified_broadcast:completed', (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as {
          job: VerifiedBroadcastJobState;
          log?: VerifiedBroadcastLog;
        };
        if (payload?.job) {
          setActiveVerifiedJob((prev) => (!prev || prev.jobId === payload.job.jobId ? payload.job : prev));
        }
        if (payload?.log) {
          onCampaignLogCreated?.(payload.log);
        }
        setDispatchingVerifiedBroadcast(false);
        void refreshConsentStatus(true);
      } catch {}
    });

    });

    return () => {
      closeSse();
    };
  }, [authToken, refreshConsentStatus, onCampaignLogCreated]);

  // Fallback polling while bulk job is running
  useEffect(() => {
    if (!activeBulkJob || activeBulkJob.status !== 'running') return;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(`/api/bot/send-bulk/${encodeURIComponent(activeBulkJob.jobId)}`);
        const data = await res.json().catch(() => null);
        if (res.ok && data?.job) {
          setActiveBulkJob(data.job);
          if (data.job.status === 'completed') {
            setDispatchingBulk(false);
            void refreshConsentStatus(true);
          }
        }
      } catch {}
    }, 1200);
    return () => window.clearInterval(timer);
  }, [activeBulkJob, refreshConsentStatus]);

  // Fallback polling while verified broadcast is running
  useEffect(() => {
    if (!activeVerifiedJob || activeVerifiedJob.status !== 'running') return;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(`/api/bot/broadcast-verified/${encodeURIComponent(activeVerifiedJob.jobId)}`);
        const data = await res.json().catch(() => null);
        if (res.ok && data?.job) {
          setActiveVerifiedJob(data.job);
          if (data.job.status === 'completed') {
            setDispatchingVerifiedBroadcast(false);
            void refreshConsentStatus(true);
          }
        }
      } catch {}
    }, 1200);
    return () => window.clearInterval(timer);
  }, [activeVerifiedJob, refreshConsentStatus]);

  const subscribersByKey = useMemo(() => {
    const subs = consentStatus?.subscribers || [];
    const byContactId = new Map<string, string>();
    const byDigits = new Map<string, string>();
    const byUsername = new Map<string, string>();
    const byChatId = new Map<string, string>();
    for (const s of subs) {
      if (s.optInStatus === 'opted_out') continue;
      if (s.contactId) byContactId.set(s.contactId, s.chatId);
      if (s.phoneNumber) {
        const d = s.phoneNumber.replace(/\D/g, '');
        if (d.length >= 7) {
          byDigits.set(d, s.chatId);
          byDigits.set(d.slice(-9), s.chatId);
        }
      }
      if (s.telegramUsername) {
        byUsername.set(s.telegramUsername.replace(/^@+/, '').toLowerCase(), s.chatId);
      }
      if (s.chatId) byChatId.set(s.chatId, s.chatId);
    }
    return { byContactId, byDigits, byUsername, byChatId };
  }, [consentStatus?.subscribers]);

  const isContactBotReady = useCallback(
    (c: Pick<Contact, 'id' | 'phoneNumber' | 'telegramUsername' | 'telegramUid'>): { ready: boolean; chatId?: string } => {
      const cleanUid = String(c.telegramUid || '').replace(/^tg_/, '').trim();
      if (isNumericChatId(cleanUid) && !String(c.telegramUid || '').startsWith('tg_')) {
        return { ready: true, chatId: cleanUid };
      }
      if (c.id && subscribersByKey.byContactId.has(c.id)) {
        return { ready: true, chatId: subscribersByKey.byContactId.get(c.id) };
      }
      if (cleanUid && subscribersByKey.byChatId.has(cleanUid)) {
        return { ready: true, chatId: cleanUid };
      }
      const digits = String(c.phoneNumber || '').replace(/\D/g, '');
      if (digits.length >= 7) {
        const matched = subscribersByKey.byDigits.get(digits) || subscribersByKey.byDigits.get(digits.slice(-9));
        if (matched) return { ready: true, chatId: matched };
      }
      const uname = String(c.telegramUsername || '').replace(/^@+/, '').toLowerCase();
      if (uname && subscribersByKey.byUsername.has(uname)) {
        return { ready: true, chatId: subscribersByKey.byUsername.get(uname) };
      }
      return { ready: false };
    },
    [subscribersByKey]
  );

  const contactGroups = useMemo(
    () => Array.from(new Set(contacts.map((c) => c.group).filter((g): g is string => Boolean(g && g.trim())))),
    [contacts]
  );

  const filteredCrmContacts = useMemo(() => {
    const q = crmSearch.trim().toLowerCase();
    return contacts.filter((c) => {
      if (c.optInStatus === 'opted_out' || c.optInStatus === 'dnc_suppressed') return false;
      if (crmFilterMode === 'instant_ready' && !isContactBotReady(c).ready) return false;
      if (crmFilterMode === 'needs_optin' && isContactBotReady(c).ready) return false;
      if (crmFilterMode.startsWith('group:')) {
        const grp = crmFilterMode.slice(6);
        if (c.group !== grp && !c.tags.includes(grp)) return false;
      }
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.phoneNumber.toLowerCase().includes(q) ||
        (c.telegramUsername || '').toLowerCase().includes(q) ||
        (c.telegramUid || '').toLowerCase().includes(q)
      );
    });
  }, [contacts, crmFilterMode, crmSearch, isContactBotReady]);

  const parsedManualTargets = useMemo<ParsedManualTarget[]>(() => {
    const defaultDial = getSavedDefaultCountryCode() || '+880';
    const lines = manualText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const parsed: ParsedManualTarget[] = [];
    const seen = new Set<string>();

    const pushTarget = (item: ParsedManualTarget) => {
      const dedupKey = (item.telegramUid || item.telegramUsername || item.phoneNumber || item.id).toLowerCase();
      if (seen.has(dedupKey)) return;
      seen.add(dedupKey);
      parsed.push(item);
    };

    for (const row of uploadedManualRows) {
      pushTarget(row);
    }

    lines.forEach((line, idx) => {
      const parts = line.split(/[,\t;]+/).map((p) => p.trim()).filter(Boolean);
      let name = '';
      let rawTarget = parts[0] || '';
      if (parts.length >= 2) {
        // Detect if second column looks more like phone/@username/ID
        const p1LooksTarget = /^(@|tg:|-\d|\+?\d{5,})/.test(parts[1]);
        if (p1LooksTarget) {
          name = parts[0];
          rawTarget = parts[1];
        } else {
          rawTarget = parts[0];
          name = parts[1];
        }
      }

      const cleanedTarget = rawTarget.trim();
      if (!cleanedTarget) return;

      if (cleanedTarget.startsWith('@') || /^[a-zA-Z][a-zA-Z0-9_]{3,}$/.test(cleanedTarget)) {
        const uname = cleanedTarget.replace(/^@+/, '');
        pushTarget({
          id: `c_man_${idx}_${uname}`,
          name: name || `@${uname}`,
          telegramUsername: uname,
        });
      } else if (/^-100\d{5,}$/.test(cleanedTarget) || (/^\d{6,11}$/.test(cleanedTarget) && !cleanedTarget.startsWith('0'))) {
        // Numeric Telegram chat_id / group / channel ID
        pushTarget({
          id: `c_man_${idx}_${cleanedTarget}`,
          name: name || `TG ID ${cleanedTarget}`,
          telegramUid: cleanedTarget,
        });
      } else {
        const norm = normalizePhoneNumber(cleanedTarget, defaultDial);
        const phone = norm.isValid ? norm.formatted : cleanedTarget;
        pushTarget({
          id: `c_man_${idx}_${phone.replace(/\D/g, '')}`,
          name: name || phone,
          phoneNumber: phone,
        });
      }
    });

    return parsed;
  }, [manualText, uploadedManualRows]);

  const effectiveRecipients = useMemo(() => {
    if (recipientSource === 'manual') {
      return parsedManualTargets.map((m) => ({
        id: m.id,
        contactId: m.id,
        name: m.name,
        phoneNumber: m.phoneNumber || '',
        telegramUsername: m.telegramUsername,
        telegramUid: m.telegramUid,
        customFields: m.customFields || {},
        optInStatus: 'explicit_opt_in' as const,
      }));
    }
    const baseList =
      selectedCrmIds.size > 0
        ? contacts.filter((c) => selectedCrmIds.has(c.id))
        : filteredCrmContacts;
    return baseList.filter((c) => c.optInStatus !== 'opted_out' && c.optInStatus !== 'dnc_suppressed');
  }, [recipientSource, parsedManualTargets, selectedCrmIds, contacts, filteredCrmContacts]);

  const preflightCounts = useMemo(() => {
    let instant = 0;
    let needsConsent = 0;
    for (const r of effectiveRecipients) {
      if (isContactBotReady(r).ready) instant++;
      else needsConsent++;
    }
    return { total: effectiveRecipients.length, instant, needsConsent };
  }, [effectiveRecipients, isContactBotReady]);

  const copyText = (value: string, key: string) => {
    if (!value) return;
    void copyTextToClipboard(value);
    setCopiedId(key);
    window.setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 1800);
  };

  const handleVerifyBotToken = async () => {
    const clean = botTokenInput.trim();
    if (!clean) {
      setNotice({ type: 'error', text: 'Enter your Telegram Bot Token from @BotFather first.' });
      return;
    }
    setVerifyingBot(true);
    setNotice(null);
    try {
      const res = await fetch('/api/bot/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: clean }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        setNotice({ type: 'error', text: data?.error || 'Invalid Telegram Bot Token.' });
        setVerifiedBotMeta(null);
        return;
      }
      setVerifiedBotMeta({
        botUsername: data.botUsername,
        botName: data.botName,
        botLink: data.botLink,
      });
      if (!botLabel.trim() || botLabel === 'Primary Outreach Bot') {
        setBotLabel(`${data.botName || 'Bot'} (@${data.botUsername})`);
      }
      setNotice({
        type: 'success',
        text: `Verified @${data.botUsername} (${data.botName}). Click "Connect & Save Bot" to add it to the Bot Pool and start live consent polling.`,
      });
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to verify Bot Token.' });
    } finally {
      setVerifyingBot(false);
    }
  };

  const handleSaveBotToPool = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = botTokenInput.trim();
    if (!clean || clean.includes('••••')) {
      setNotice({ type: 'error', text: 'Paste a valid @BotFather token to connect.' });
      return;
    }
    setSavingBot(true);
    setNotice(null);
    try {
      let username = verifiedBotMeta?.botUsername || '';
      let botName = verifiedBotMeta?.botName || '';
      if (!username) {
        const vRes = await fetch('/api/bot/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: clean }),
        });
        const vData = await vRes.json().catch(() => null);
        if (!vRes.ok || !vData?.success) {
          setNotice({ type: 'error', text: vData?.error || 'Telegram rejected this Bot Token.' });
          return;
        }
        username = vData.botUsername;
        botName = vData.botName;
        setVerifiedBotMeta({
          botUsername: vData.botUsername,
          botName: vData.botName,
          botLink: vData.botLink,
        });
      }

      const saveRes = await fetch('/api/api-pool', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: botLabel.trim() || `Telegram Bot (@${username})`,
          type: 'bot_api',
          botToken: clean,
          botUsername: username,
          dailyLimit: botDailyLimit,
        }),
      });
      const saveData = await saveRes.json().catch(() => null);
      if (!saveRes.ok || !saveData?.success) {
        setNotice({ type: 'error', text: saveData?.error || 'Failed to save Bot into pool.' });
        return;
      }

      onUpdateBotConfig({
        botToken: clean,
        botUsername: username,
        botName: botName || botLabel.trim(),
        isConnected: true,
      });

      // Trigger an immediate update poll so existing subscribers & /start links sync immediately
      await fetch('/api/bot/poll-now', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: clean }),
      }).catch(() => {});

      await refreshConsentStatus(true);
      setNotice({
        type: 'success',
        text: `Bot @${username} connected to active Bot Pool! Live 5s consent polling is monitoring /start opt-ins and phone contact shares.`,
      });
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Error connecting Bot.' });
    } finally {
      setSavingBot(false);
    }
  };

  const handleToggleBotSlot = async (botId: string) => {
    try {
      await fetch(`/api/api-pool/${encodeURIComponent(botId)}/toggle`, { method: 'POST' });
      await refreshConsentStatus(true);
    } catch {}
  };

  const handleDeleteBotSlot = async (botId: string) => {
    try {
      await fetch(`/api/api-pool/${encodeURIComponent(botId)}`, { method: 'DELETE' });
      await refreshConsentStatus(true);
    } catch {}
  };

  const handleSavePollerSettings = async () => {
    setSavingSettings(true);
    setNotice(null);
    try {
      const res = await fetch('/api/bot/consent-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pollerEnabled,
          autoRequestPhone,
          autoDeliverOnOptIn,
          welcomeMessage,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        setNotice({ type: 'success', text: 'Consent Poller & Auto-Recovery settings saved.' });
        await refreshConsentStatus(true);
      } else {
        setNotice({ type: 'error', text: data?.error || 'Could not update settings.' });
      }
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Network error updating settings.' });
    } finally {
      setSavingSettings(false);
    }
  };

  const handlePollNow = async () => {
    setPollingNow(true);
    setNotice(null);
    try {
      const res = await fetch('/api/bot/poll-now', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: botTokenInput.trim() && !botTokenInput.includes('••••') ? botTokenInput.trim() : undefined,
        }),
      });
      const data = await res.json();
      await refreshConsentStatus(true);
      if (data?.error && !data?.polledBots) {
        setNotice({ type: 'warning', text: data.error });
      } else {
        setNotice({
          type: 'success',
          text: `Polled ${data.polledBots || 0} bot(s): captured ${data.captured || 0} consent event(s) and auto-delivered ${data.autoDelivered || 0} recovery message(s).`,
        });
      }
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Manual poll failed.' });
    } finally {
      setPollingNow(false);
    }
  };

  const handleRegisterWebhook = async () => {
    const webhookUrl = `${window.location.origin}/telegram-webhook`;
    setRegisteringWebhook(true);
    setNotice(null);
    try {
      const res = await fetch('/api/bot/set-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          webhookUrl,
          token: botTokenInput.trim() && !botTokenInput.includes('••••') ? botTokenInput.trim() : undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      await refreshConsentStatus(true);
      if (res.ok && data?.success) {
        setNotice({
          type: 'success',
          text: `Telegram Webhook registered at ${data.webhookUrl}${data.secretProtected ? ' (secret verified)' : ''}. Background polling paused.`,
        });
      } else {
        setNotice({ type: 'error', text: data?.error || 'Could not register Telegram Webhook.' });
      }
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed registering webhook.' });
    } finally {
      setRegisteringWebhook(false);
    }
  };

  const handleDisableWebhook = async () => {
    setRegisteringWebhook(true);
    setNotice(null);
    try {
      const res = await fetch('/api/bot/delete-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enablePoller: true,
          token: botTokenInput.trim() && !botTokenInput.includes('••••') ? botTokenInput.trim() : undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      await refreshConsentStatus(true);
      if (res.ok && data?.success) {
        setNotice({
          type: 'success',
          text: 'Webhook removed and Live 5s Consent Poller resumed.',
        });
      } else {
        setNotice({ type: 'error', text: data?.error || 'Could not disable webhook.' });
      }
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed disabling webhook.' });
    } finally {
      setRegisteringWebhook(false);
    }
  };

  const handleSyncSubscribersToCrm = async () => {
    setSyncingCrm(true);
    try {
      const res = await fetch('/api/bot/subscribers/sync-crm', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data?.success) {
        if (onBulkAddContacts && Array.isArray(data.contacts) && data.contacts.length > 0) {
          onBulkAddContacts(data.contacts);
        }
        setNotice({
          type: 'success',
          text: `Synced ${data.syncedCount || 0} Bot subscriber(s) into CRM Contacts with Explicit Opt-In.`,
        });
      }
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to sync subscribers.' });
    } finally {
      setSyncingCrm(false);
    }
  };

  const handleUploadSpreadsheet = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const defaultDial = getSavedDefaultCountryCode() || '+880';
      if (file.name.toLowerCase().endsWith('.txt')) {
        const text = await file.text();
        setManualText((prev) => (prev ? `${prev}\n${text}` : text));
        setManualParseNotice(`Loaded text contact list from ${file.name}.`);
      } else {
        const rows = await parseUploadedSpreadsheet(file);
        const extracted: ParsedManualTarget[] = [];
        rows.forEach((row: any, idx: number) => {
          const keys = Object.keys(row || {});
          const getVal = (patterns: RegExp[]) => {
            const matchKey = keys.find((k) => patterns.some((rx) => rx.test(k)));
            return matchKey ? String(row[matchKey] ?? '').trim() : '';
          };
          const rawPhone = getVal([/phone/i, /mobile/i, /tel/i, /number/i, /whatsapp/i]);
          const rawUsername = getVal([/username/i, /handle/i, /tg_user/i]).replace(/^@+/, '');
          const rawUid = getVal([/chat_?id/i, /telegram_?id/i, /telegram_?uid/i, /^uid$/i, /^id$/i]);
          const rawName = getVal([/^name$/i, /full_?name/i, /first_?name/i, /customer/i]);
          if (!rawPhone && !rawUsername && !rawUid) return;

          const norm = rawPhone ? normalizePhoneNumber(rawPhone, defaultDial) : { formatted: '', isValid: false };
          const phone = norm.isValid ? norm.formatted : rawPhone;
          const customFields: Record<string, string> = {};
          for (const k of keys.slice(0, 12)) {
            if (row[k] !== undefined && row[k] !== '') customFields[k] = String(row[k]);
          }
          extracted.push({
            id: `c_xls_${Date.now()}_${idx}`,
            name: rawName || (rawUsername ? `@${rawUsername}` : phone || rawUid),
            phoneNumber: phone || undefined,
            telegramUsername: rawUsername || undefined,
            telegramUid: isNumericChatId(rawUid) ? rawUid.replace(/^tg_/, '') : undefined,
            customFields,
          });
        });
        setUploadedManualRows(extracted);
        setManualParseNotice(`Parsed ${extracted.length} contact rows from ${file.name}.`);
      }
    } catch (err: any) {
      setManualParseNotice(`Failed to parse file: ${err?.message || 'Invalid format'}`);
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveManualToCrm = () => {
    if (!onBulkAddContacts || parsedManualTargets.length === 0) return;
    onBulkAddContacts(
      parsedManualTargets.map((m) => ({
        name: m.name,
        phoneNumber: m.phoneNumber || (m.telegramUid ? `tg:${m.telegramUid}` : `@${m.telegramUsername}`),
        telegramUsername: m.telegramUsername,
        telegramUid: m.telegramUid,
        hasTelegram: true,
        optInStatus: 'implicit_opt_in',
        optInSource: 'Bot Contact List Import',
        tags: ['Bot Broadcast List'],
        customFields: m.customFields,
      }))
    );
    setNotice({
      type: 'success',
      text: `Saved ${parsedManualTargets.length} contact(s) into CRM Contacts.`,
    });
  };

  const handleDispatchBotBulk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (effectiveRecipients.length === 0) {
      setNotice({ type: 'error', text: 'Select or paste at least one recipient contact first.' });
      return;
    }
    if (!messageText.trim()) {
      setNotice({ type: 'error', text: 'Enter a message template before sending.' });
      return;
    }

    setDispatchingBulk(true);
    setNotice(null);
    try {
      const res = await fetch('/api/bot/send-bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          batchName: batchName.trim() || 'Bot Contact Broadcast',
          botToken: botTokenInput.trim() && !botTokenInput.includes('••••') ? botTokenInput.trim() : undefined,
          botSlotIds: selectedBotIds.length > 0 ? selectedBotIds : undefined,
          recipients: effectiveRecipients,
          messageText: messageText.trim(),
          buttonText: buttonText.trim() || undefined,
          buttonUrl: buttonUrl.trim() || undefined,
          autoAppendOptOutFooter,
          queueUnconsentedForRecovery,
          minDelayMs,
          maxDelayMs,
          defaultCountryCode: getSavedDefaultCountryCode() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        setNotice({ type: 'error', text: data?.error || 'Bot bulk dispatch failed to start.' });
        setDispatchingBulk(false);
        return;
      }
      setActiveBulkJob(data.job);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to dispatch via Bot API.' });
      setDispatchingBulk(false);
    }
  };

  const handleRetryRecovery = async (singleId?: string) => {
    setRetryingRecovery(true);
    setNotice(null);
    try {
      await fetch('/api/bot/poll-now', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(
        () => {}
      );
      const res = await fetch('/api/bot/recovery/retry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(singleId ? { id: singleId } : {}),
      });
      const data = await res.json();
      await refreshConsentStatus(true);
      if (res.ok && data?.success) {
        setNotice({
          type: data.delivered > 0 ? 'success' : 'warning',
          text: `Consent Recovery check complete: delivered ${data.delivered || 0} pending message(s), ${data.stillAwaiting || 0} still awaiting /start opt-in.`,
        });
      } else {
        setNotice({ type: 'error', text: data?.error || 'Could not retry recovery queue.' });
      }
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Recovery retry failed.' });
    } finally {
      setRetryingRecovery(false);
    }
  };

  const handleDeleteRecoveryItem = async (id: string) => {
    await fetch(`/api/bot/recovery/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
    await refreshConsentStatus(true);
  };

  const handleClearRecovery = async (onlyDelivered: boolean) => {
    await fetch(`/api/bot/recovery?onlyDelivered=${onlyDelivered ? 'true' : 'false'}`, {
      method: 'DELETE',
    }).catch(() => {});
    await refreshConsentStatus(true);
  };

  const handleDeleteWebSubscriber = async (subscriberId: string) => {
    try {
      const res = await fetch(`/api/subscribers/${encodeURIComponent(subscriberId)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        await refreshConsentStatus(true);
      }
    } catch {
      // ignore transient network errors
    }
  };

  const handleDispatchVerifiedBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifiedBroadcastMessage.trim()) {
      setNotice({ type: 'error', text: 'Enter a campaign message before broadcasting.' });
      return;
    }
    setDispatchingVerifiedBroadcast(true);
    setNotice(null);
    try {
      const res = await fetch('/api/bot/broadcast-verified', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: verifiedBroadcastMessage.trim(),
          parseMode: verifiedBroadcastParseMode,
          delayMs: verifiedBroadcastDelayMs,
          appendOptOutFooter: verifiedBroadcastAppendOptOut,
          botToken: botTokenInput.trim() && !botTokenInput.includes('••••') ? botTokenInput.trim() : undefined,
          botSlotIds: selectedBotIds.length > 0 ? selectedBotIds : undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setNotice({ type: 'error', text: data?.error || 'Could not start verified subscriber broadcast.' });
        setDispatchingVerifiedBroadcast(false);
        return;
      }
      setActiveVerifiedJob(data.job);
      setNotice({
        type: 'success',
        text: `Broadcast started for ${data.job.total} verified subscriber(s) at ${data.job.delayMs}ms delay.`,
      });
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to dispatch verified broadcast.' });
      setDispatchingVerifiedBroadcast(false);
    }
  };

  const handleClearCampaignLogs = async () => {
    try {
      const res = await fetch('/api/bot/campaign-logs', { method: 'DELETE' });
      if (res.ok) {
        await refreshConsentStatus(true);
      }
    } catch {
      // ignore transient network errors
    }
  };

  const exportBulkResults = (format: 'csv' | 'xlsx') => {
    if (!activeBulkJob?.results?.length) return;
    const rows = activeBulkJob.results.map((r) => ({
      Name: r.name,
      Target: r.target,
      Phone: r.phoneNumber || '',
      Username: r.telegramUsername ? `@${r.telegramUsername.replace(/^@+/, '')}` : '',
      Resolved_Chat_ID: r.resolvedChatId || '',
      Status: r.status,
      Bot_Used: r.botLabel || '',
      Personalized_Opt_In_Link: r.optInLink || '',
      Detail: r.detail || '',
      Sent_At: r.sentAt || '',
    }));
    const file = `TelePulse_Bot_Broadcast_${new Date().toISOString().slice(0, 10)}`;
    if (format === 'xlsx') exportToExcel(rows, `${file}.xlsx`, 'Bot_Dispatch');
    else exportToCSV(rows, `${file}.csv`);
  };

  const exportRecoveryLinks = (format: 'csv' | 'xlsx') => {
    const items = consentStatus?.recoveryQueue || [];
    if (!items.length) return;
    const rows = items.map((r) => ({
      Campaign: r.campaignName,
      Name: r.name,
      Phone: r.phoneNumber || '',
      Username: r.telegramUsername ? `@${r.telegramUsername}` : '',
      Telegram_UID: r.telegramUid || '',
      Status: r.status,
      Opt_In_Invite_Link: r.optInLink,
      Reason: r.failureReason || '',
      Delivered_Via_Bot: r.deliveredViaBot || '',
      Delivered_At: r.deliveredAt || '',
    }));
    const file = `TelePulse_Consent_Recovery_${new Date().toISOString().slice(0, 10)}`;
    if (format === 'xlsx') exportToExcel(rows, `${file}.xlsx`, 'Consent_Recovery');
    else exportToCSV(rows, `${file}.csv`);
  };

  const activeBots = consentStatus?.activeBots || [];
  const enabledBots = activeBots.filter((b) => b.enabled);
  const verifiedActiveCount = useMemo(() => {
    const blocked = new Set<string>();
    for (const pw of consentStatus?.pendingWebSubscribers || []) {
      if (pw.status === 'unsubscribed' && pw.chatId) blocked.add(String(pw.chatId));
    }
    for (const s of consentStatus?.subscribers || []) {
      if (s.optInStatus === 'opted_out' && s.chatId) blocked.add(String(s.chatId));
    }
    const ids = new Set<string>();
    for (const pw of consentStatus?.pendingWebSubscribers || []) {
      if (pw.status === 'verified' && pw.chatId && !blocked.has(String(pw.chatId))) {
        ids.add(String(pw.chatId));
      }
    }
    for (const s of consentStatus?.subscribers || []) {
      if (s.optInStatus === 'explicit_opt_in' && s.chatId && !blocked.has(String(s.chatId))) {
        ids.add(String(s.chatId));
      }
    }
    return ids.size;
  }, [consentStatus?.pendingWebSubscribers, consentStatus?.subscribers]);

  const recoveryQueue = (consentStatus?.recoveryQueue || []).filter((item) => {
    if (recoveryFilter !== 'all' && item.status !== recoveryFilter) return false;
    const q = recoverySearch.trim().toLowerCase();
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q) ||
      (item.phoneNumber || '').toLowerCase().includes(q) ||
      (item.telegramUsername || '').toLowerCase().includes(q) ||
      item.campaignName.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight text-neutral-900 dark:text-white flex items-center gap-2">
              <Bot className="w-5 h-5 text-purple-500" />
              <span>Bot Messaging System &amp; Consent Recovery</span>
            </h1>
            <span
              className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
                consentStatus?.settings?.webhookActive
                  ? 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                  : consentStatus?.pollerRunning
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
              }`}
            >
              {consentStatus?.settings?.webhookActive
                ? 'Webhook Mode Active'
                : consentStatus?.pollerRunning
                ? 'Live 5s Poller Active'
                : 'Poller Waiting for Bot'}
            </span>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded border border-purple-500/30 bg-purple-500/10 text-purple-700 dark:text-purple-300">
              {enabledBots.length} Bot(s) · {consentStatus?.subscribersCount ?? 0} Opted-In Subscribers
            </span>
            {(consentStatus?.pendingWebCount ?? 0) > 0 && (
              <span className="text-[11px] font-mono px-2 py-0.5 rounded border border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300">
                {consentStatus?.pendingWebCount} Pending Web Opt-In
              </span>
            )}
            {(consentStatus?.pendingRecoveryCount ?? 0) > 0 && (
              <span className="text-[11px] font-mono px-2 py-0.5 rounded border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">
                {consentStatus?.pendingRecoveryCount} Awaiting Opt-In
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            Send text messages via @BotFather Bot APIs without needing users in a specific Telegram group, with automatic Consent Recovery for contacts who have not started your Bot yet.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => void handlePollNow()}
            disabled={pollingNow || enabledBots.length === 0 || Boolean(consentStatus?.settings?.webhookActive)}
            title={
              consentStatus?.settings?.webhookActive
                ? 'Webhook mode is active; disable webhook to poll manually'
                : 'Poll Telegram Bot updates now'
            }
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-purple-300 dark:border-purple-800 bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 hover:bg-purple-100 dark:hover:bg-purple-900/50 disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${pollingNow ? 'animate-spin' : ''}`} />
            <span>{pollingNow ? 'Polling...' : 'Poll Bot Updates Now'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSyncSubscribersToCrm()}
            disabled={syncingCrm}
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 inline-flex items-center gap-1.5"
          >
            <UserCheck className="w-3.5 h-3.5 text-emerald-500" />
            <span>{syncingCrm ? 'Syncing...' : 'Sync Subscribers to CRM'}</span>
          </button>
        </div>
      </div>

      {/* Honest Telegram Bot API Requirement Banner */}
      <div className="p-3.5 rounded-xl border border-sky-200 dark:border-sky-900/60 bg-sky-50/70 dark:bg-sky-950/20 text-xs text-sky-900 dark:text-sky-200 flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div className="font-semibold">How Bot Delivery &amp; Consent-Based Auto-Recovery Work Together</div>
          <p className="text-[11px] leading-relaxed text-sky-800/90 dark:text-sky-200/80">
            Official Telegram Bots can message any numeric Telegram ID (<code className="font-mono">chat_id</code>), channel ID, or user who has previously sent <code className="font-mono">/start</code> to your Bot — regardless of group membership. By Telegram policy, Bots cannot initiate a cold DM to a raw phone number or personal <code className="font-mono">@username</code> until that user clicks <code className="font-mono">/start</code> once. When you dispatch to unstarted phone numbers or handles here, TelePulse queues them in <strong>Consent Recovery</strong> with a personalized deep link (<code className="font-mono">t.me/YourBot?start=optin_...</code>) and delivers their pending message automatically within seconds of opt-in.
          </p>
        </div>
      </div>

      {notice && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            notice.type === 'success'
              ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
              : notice.type === 'warning'
              ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
              : 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-xs font-semibold opacity-70 hover:opacity-100">
            Dismiss
          </button>
        </div>
      )}

      {/* Card 1: Bot Pool & Consent Poller Settings */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Add & Connect Bot Token */}
        <div className="lg:col-span-7 p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
                1. Connect Telegram Bot Token(s)
              </h2>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                Add one or more tokens from @BotFather for high-throughput Bot API rotation without MTProto ban risk.
              </p>
            </div>
            {loadingStatus && <RefreshCw className="w-4 h-4 text-neutral-400 animate-spin" />}
          </div>

          <form onSubmit={handleSaveBotToPool} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Bot Label
                </label>
                <input
                  type="text"
                  value={botLabel}
                  onChange={(e) => setBotLabel(e.target.value)}
                  placeholder="e.g., Support & Alerts Bot"
                  className="w-full text-xs px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Daily Limit
                </label>
                <input
                  type="number"
                  min={100}
                  value={botDailyLimit}
                  onChange={(e) => setBotDailyLimit(Math.max(100, Number(e.target.value) || 50000))}
                  className="w-full text-xs px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Telegram Bot Token (@BotFather)
              </label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <input
                    type={showToken ? 'text' : 'password'}
                    value={botTokenInput}
                    onChange={(e) => {
                      setBotTokenInput(e.target.value);
                      setVerifiedBotMeta(null);
                    }}
                    placeholder="1234567890:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                    className="w-full text-xs font-mono px-3 py-2 pr-9 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((s) => !s)}
                    className="absolute right-2.5 top-2 text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200"
                    title={showToken ? 'Hide token' : 'Show token'}
                  >
                    {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void handleVerifyBotToken()}
                  disabled={verifyingBot || isViewer}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-800 dark:text-neutral-200 disabled:opacity-50 whitespace-nowrap"
                >
                  {verifyingBot ? 'Checking...' : 'Verify Token'}
                </button>
                <button
                  type="submit"
                  disabled={savingBot || isViewer}
                  className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-purple-600 hover:bg-purple-500 text-white disabled:opacity-50 whitespace-nowrap"
                >
                  {savingBot ? 'Connecting...' : 'Connect & Save Bot'}
                </button>
              </div>
              {verifiedBotMeta && (
                <div className="mt-2 text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    Verified @{verifiedBotMeta.botUsername} ({verifiedBotMeta.botName}) · Share Link:{' '}
                    <code className="font-mono">{verifiedBotMeta.botLink}</code>
                  </span>
                </div>
              )}
            </div>
          </form>

          {/* Connected Bot Slots */}
          <div className="space-y-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
              Connected Bot API Pool ({activeBots.length})
            </div>
            {activeBots.length === 0 ? (
              <div className="p-3 rounded-lg border border-dashed border-neutral-300 dark:border-neutral-700 text-xs text-neutral-500 text-center">
                No Bot Token connected yet. Paste your @BotFather token above to enable Bot delivery and live consent polling.
              </div>
            ) : (
              <div className="space-y-2">
                {activeBots.map((bot) => {
                  const shareLink = bot.botUsername ? `https://t.me/${bot.botUsername}` : '';
                  return (
                    <div
                      key={bot.id}
                      className="p-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-neutral-900 dark:text-white flex items-center gap-2">
                          <span>{bot.label}</span>
                          {bot.botUsername && (
                            <span className="font-mono text-[11px] text-purple-600 dark:text-purple-400">
                              @{bot.botUsername}
                            </span>
                          )}
                          <span
                            className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${
                              bot.enabled
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-500'
                            }`}
                          >
                            {bot.enabled ? 'Active' : 'Paused'}
                          </span>
                        </div>
                        <div className="text-[11px] text-neutral-500 tabular-nums mt-0.5">
                          Sent: {bot.sentCount.toLocaleString()} / {bot.dailyLimit.toLocaleString()} daily quota
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {shareLink && (
                          <button
                            type="button"
                            onClick={() => copyText(shareLink, `bot_${bot.id}`)}
                            className="px-2 py-1 text-[11px] rounded border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300 inline-flex items-center gap-1"
                            title="Copy Bot invite link"
                          >
                            {copiedId === `bot_${bot.id}` ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                            <span>Copy Invite</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleToggleBotSlot(bot.id)}
                          disabled={isViewer}
                          className="px-2 py-1 text-[11px] rounded border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300 inline-flex items-center gap-1"
                        >
                          {bot.enabled ? <Pause className="w-3 h-3 text-amber-500" /> : <Play className="w-3 h-3 text-emerald-500" />}
                          <span>{bot.enabled ? 'Pause' : 'Enable'}</span>
                        </button>
                        {!isViewer && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteBotSlot(bot.id)}
                            className="p-1.5 rounded text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                            title="Remove Bot from pool"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Consent Poller & Auto-Recovery Rules */}
        <div className="lg:col-span-5 p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-3.5 flex flex-col justify-between">
          <div className="space-y-3">
            <div>
              <h2 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-emerald-500" />
                <span>Consent-Based Auto-Recovery Engine</span>
              </h2>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                Automatically captures <code className="font-mono">/start</code> opt-ins, links phone shares to CRM contacts, and delivers queued messages immediately.
              </p>
            </div>

            <div className="space-y-2 text-xs text-neutral-700 dark:text-neutral-300">
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pollerEnabled}
                  onChange={(e) => setPollerEnabled(e.target.checked)}
                  className="mt-0.5 accent-purple-600"
                />
                <span>
                  <strong>Auto-Poll Bot Updates (every 5s)</strong>
                  <span className="block text-[11px] text-neutral-500">
                    Captures <code className="font-mono">/start</code>, <code className="font-mono">/start optin_&lt;id&gt;</code>, and <code className="font-mono">STOP</code> opt-outs.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoRequestPhone}
                  onChange={(e) => setAutoRequestPhone(e.target.checked)}
                  className="mt-0.5 accent-purple-600"
                />
                <span>
                  <strong>Request Phone Number Share on /start</strong>
                  <span className="block text-[11px] text-neutral-500">
                    Sends a 1-tap "Verify &amp; Share Phone Number" button to match subscribers with phone-only CRM records.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoDeliverOnOptIn}
                  onChange={(e) => setAutoDeliverOnOptIn(e.target.checked)}
                  className="mt-0.5 accent-emerald-600"
                />
                <span>
                  <strong>Auto-Deliver Pending Messages Upon Opt-In</strong>
                  <span className="block text-[11px] text-neutral-500">
                    Immediately dispatches queued campaign &amp; broadcast texts when consent is captured.
                  </span>
                </span>
              </label>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Welcome Reply on /start
              </label>
              <textarea
                rows={2}
                value={welcomeMessage}
                onChange={(e) => setWelcomeMessage(e.target.value)}
                className="w-full text-xs p-2.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-2">
            <span className="text-[10px] text-neutral-400">
              {consentStatus?.lastPollAt
                ? `Last poll: ${new Date(consentStatus.lastPollAt).toLocaleTimeString()}`
                : 'Not polled yet'}
            </span>
            <button
              type="button"
              onClick={() => void handleSavePollerSettings()}
              disabled={savingSettings || isViewer}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 hover:opacity-90 disabled:opacity-50"
            >
              {savingSettings ? 'Saving...' : 'Save Poller Settings'}
            </button>
          </div>
        </div>
      </div>

      {/* Web Opt-In Form & Webhook Bridge Strip */}
      <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
              <Link2 className="w-4 h-4 text-sky-500" />
              <span>Web Opt-In Form (/optin-form.html) &amp; Webhook Bridge</span>
            </h2>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
              {consentStatus?.pendingWebCount ?? 0} Pending ·{' '}
              {(consentStatus?.pendingWebSubscribers || []).filter((s) => s.status === 'verified').length} Verified
            </span>
          </div>
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
            Customers submit Name + Phone on the public opt-in page and are redirected to{' '}
            <code className="font-mono">
              t.me/{enabledBots[0]?.botUsername || botConfig.botUsername || 'YourBot'}?start=cust_&lt;id&gt;
            </code>{' '}
            for automatic Telegram chat ID verification via 5s polling or webhook.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-[11px] font-mono text-neutral-700 dark:text-neutral-300 max-w-[260px] truncate">
            {typeof window !== 'undefined' ? `${window.location.origin}/optin-form.html` : '/optin-form.html'}
          </div>
          <a
            href="/optin-form.html"
            target="_blank"
            rel="noreferrer"
            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 text-white inline-flex items-center gap-1.5"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Open Form</span>
          </a>
          <button
            type="button"
            onClick={() =>
              copyText(
                typeof window !== 'undefined' ? `${window.location.origin}/optin-form.html` : '/optin-form.html',
                'web_optin_form_url'
              )
            }
            className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 inline-flex items-center gap-1"
          >
            {copiedId === 'web_optin_form_url' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedId === 'web_optin_form_url' ? 'Copied Form URL' : 'Copy Form URL'}</span>
          </button>
          <button
            type="button"
            onClick={() =>
              copyText(
                typeof window !== 'undefined' ? `${window.location.origin}/telegram-webhook` : '/telegram-webhook',
                'telegram_webhook_url'
              )
            }
            className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 inline-flex items-center gap-1"
            title="Copy Telegram Webhook Endpoint"
          >
            {copiedId === 'telegram_webhook_url' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedId === 'telegram_webhook_url' ? 'Copied Webhook' : 'Copy Webhook URL'}</span>
          </button>
          {consentStatus?.settings?.webhookActive ? (
            <button
              type="button"
              onClick={() => void handleDisableWebhook()}
              disabled={registeringWebhook || isViewer}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 disabled:opacity-50 inline-flex items-center gap-1.5"
              title="Remove Telegram Webhook and resume 5s polling"
            >
              <Pause className="w-3.5 h-3.5" />
              <span>{registeringWebhook ? 'Updating...' : 'Disable Webhook'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleRegisterWebhook()}
              disabled={registeringWebhook || isViewer || enabledBots.length === 0}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 inline-flex items-center gap-1.5"
              title="Register this HTTPS /telegram-webhook URL with Telegram Bot API"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{registeringWebhook ? 'Registering...' : 'Register Webhook'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Verified Subscribers HTML Broadcast Card (broadcast.ts Engine) */}
      <div className="p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
              <Send className="w-4 h-4 text-emerald-500" />
              <span>Verified Subscribers Broadcast (HTML &amp; Auto-Unsubscribe)</span>
              <span className="text-[11px] font-mono font-normal px-2 py-0.5 rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                {verifiedActiveCount} Verified Active
              </span>
            </h2>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
              Sends only to verified, non-unsubscribed subscribers (<code className="font-mono">status=verified</code> &amp;{' '}
              <code className="font-mono">unsubscribed=false</code>), automatically marks users as unsubscribed if they block the bot, and logs results to Campaign Logs.
            </p>
          </div>
          <div className="flex items-center gap-2 text-[11px]">
            <label className="font-semibold text-neutral-600 dark:text-neutral-400">Rate Delay (ms):</label>
            <input
              type="number"
              min={150}
              max={5000}
              step={100}
              value={verifiedBroadcastDelayMs}
              onChange={(e) =>
                setVerifiedBroadcastDelayMs(Math.max(150, Math.min(5000, Number(e.target.value) || 1200)))
              }
              className="w-20 text-xs px-2 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 tabular-nums"
            />
          </div>
        </div>

        <form onSubmit={handleDispatchVerifiedBroadcast} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setVerifiedBroadcastParseMode('HTML')}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border ${
                  verifiedBroadcastParseMode === 'HTML'
                    ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                    : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400'
                }`}
              >
                HTML Format (Telegram parse_mode)
              </button>
              <button
                type="button"
                onClick={() => setVerifiedBroadcastParseMode('plain')}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border ${
                  verifiedBroadcastParseMode === 'plain'
                    ? 'border-purple-500 bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300'
                    : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400'
                }`}
              >
                Plain Text
              </button>
            </div>

            {verifiedBroadcastParseMode === 'HTML' && (
              <div className="flex items-center gap-1 flex-wrap">
                {[
                  { label: '<b>Bold</b>', snippet: '<b>text</b>' },
                  { label: '<i>Italic</i>', snippet: '<i>text</i>' },
                  { label: '<code>Code</code>', snippet: '<code>code</code>' },
                  { label: '<a href>', snippet: '<a href="https://example.com">Link</a>' },
                ].map((tag) => (
                  <button
                    key={tag.label}
                    type="button"
                    onClick={() => setVerifiedBroadcastMessage((prev) => `${prev} ${tag.snippet}`.trim())}
                    className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-neutral-100 dark:bg-neutral-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                  >
                    +{tag.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <textarea
            rows={3}
            required
            value={verifiedBroadcastMessage}
            onChange={(e) => setVerifiedBroadcastMessage(e.target.value)}
            placeholder="Write your campaign message (HTML supported, e.g. <b>Special Offer</b>)..."
            className="w-full text-xs font-mono p-3 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-1.5 text-[11px] text-neutral-700 dark:text-neutral-300 cursor-pointer">
              <input
                type="checkbox"
                checked={verifiedBroadcastAppendOptOut}
                onChange={(e) => setVerifiedBroadcastAppendOptOut(e.target.checked)}
                className="accent-emerald-600"
              />
              <span>Append <code className="font-mono">/stop</code> unsubscribe notice</span>
            </label>

            <button
              type="submit"
              disabled={dispatchingVerifiedBroadcast || isViewer || verifiedActiveCount === 0}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 inline-flex items-center gap-1.5 shadow-sm"
            >
              <Send className="w-3.5 h-3.5" />
              <span>
                {dispatchingVerifiedBroadcast
                  ? `Broadcasting (${activeVerifiedJob?.processed ?? 0}/${activeVerifiedJob?.total ?? verifiedActiveCount})...`
                  : `Broadcast to Verified Subscribers (${verifiedActiveCount})`}
              </span>
            </button>
          </div>
        </form>

        {activeVerifiedJob && (
          <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-bold text-neutral-900 dark:text-white">
                Verified Broadcast ({activeVerifiedJob.status}): {activeVerifiedJob.processed}/{activeVerifiedJob.total}
              </span>
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold tabular-nums">
                Sent: {activeVerifiedJob.sent}
              </span>
              <span className="text-rose-600 dark:text-rose-400 font-semibold tabular-nums">
                Failed: {activeVerifiedJob.failed}
              </span>
              {activeVerifiedJob.autoUnsubscribed > 0 && (
                <span className="text-amber-600 dark:text-amber-400 font-semibold tabular-nums">
                  Auto-Unsubscribed (Blocked / Not Found): {activeVerifiedJob.autoUnsubscribed}
                </span>
              )}
            </div>
            {activeVerifiedJob.failedLog.length > 0 && (
              <div className="max-h-36 overflow-y-auto rounded-lg border border-rose-200 dark:border-rose-900/50 bg-rose-50/50 dark:bg-rose-950/20 divide-y divide-rose-100 dark:divide-rose-900/40 text-[11px]">
                {activeVerifiedJob.failedLog.map((f, idx) => (
                  <div key={`${f.id}_${idx}`} className="px-3 py-1.5 flex items-center justify-between gap-2">
                    <span className="font-mono text-neutral-700 dark:text-neutral-300">
                      {f.name || f.id} (chat_id: {f.chatId})
                    </span>
                    <span className="text-rose-600 dark:text-rose-400">{f.error}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Card 2: Bot Contact-List Text Messenger */}
      <div className="p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
              2. Send Text Messages to Any Telegram ID or Contact List
            </h2>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
              Select contacts from CRM or paste/upload phone numbers, @usernames, or numeric Telegram IDs. Works independently of Telegram group membership.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-950 text-xs">
            <button
              type="button"
              onClick={() => setRecipientSource('crm')}
              className={`px-3 py-1 rounded-md font-semibold transition-colors ${
                recipientSource === 'crm'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              From CRM Contacts ({contacts.length})
            </button>
            <button
              type="button"
              onClick={() => setRecipientSource('manual')}
              className={`px-3 py-1 rounded-md font-semibold transition-colors ${
                recipientSource === 'manual'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              Paste / Upload Contact List ({parsedManualTargets.length})
            </button>
          </div>
        </div>

        <form onSubmit={handleDispatchBotBulk} className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Recipient Selector */}
          <div className="lg:col-span-6 space-y-3">
            {recipientSource === 'crm' ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[160px]">
                    <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      value={crmSearch}
                      onChange={(e) => setCrmSearch(e.target.value)}
                      placeholder="Search name, phone, @username, ID..."
                      className="w-full text-xs pl-8 pr-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
                    />
                  </div>
                  <select
                    value={crmFilterMode}
                    onChange={(e) => {
                      setCrmFilterMode(e.target.value);
                      setSelectedCrmIds(new Set());
                    }}
                    className="text-xs px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="all_eligible">All Opt-In Eligible Contacts</option>
                    <option value="instant_ready">Instant Bot Deliverable Only (UID / Subscribed)</option>
                    <option value="needs_optin">Unstarted Phones/Handles (Queue Opt-In)</option>
                    {contactGroups.map((g) => (
                      <option key={g} value={`group:${g}`}>
                        Group: {g}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center justify-between text-[11px] text-neutral-500">
                  <span>
                    Showing {filteredCrmContacts.length} contact(s) ·{' '}
                    <strong>{selectedCrmIds.size > 0 ? `${selectedCrmIds.size} checked` : 'All filtered will be targeted'}</strong>
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedCrmIds(new Set(filteredCrmContacts.map((c) => c.id)))}
                      className="text-sky-600 dark:text-sky-400 hover:underline"
                    >
                      Select All
                    </button>
                    {selectedCrmIds.size > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedCrmIds(new Set())}
                        className="text-neutral-500 hover:underline"
                      >
                        Clear Selection
                      </button>
                    )}
                    {onNavigateToContacts && (
                      <button
                        type="button"
                        onClick={onNavigateToContacts}
                        className="text-purple-600 dark:text-purple-400 hover:underline inline-flex items-center gap-0.5"
                      >
                        <Users className="w-3 h-3" />
                        <span>Manage CRM</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="max-h-64 overflow-y-auto rounded-lg border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-100 dark:divide-neutral-800">
                  {filteredCrmContacts.length === 0 ? (
                    <div className="p-4 text-center text-xs text-neutral-400">
                      No matching contacts found. Add contacts in CRM or switch to "Paste / Upload Contact List".
                    </div>
                  ) : (
                    filteredCrmContacts.slice(0, 200).map((c) => {
                      const readiness = isContactBotReady(c);
                      const checked = selectedCrmIds.has(c.id);
                      return (
                        <label
                          key={c.id}
                          className="px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-neutral-50 dark:hover:bg-neutral-950/70 cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setSelectedCrmIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(c.id)) next.delete(c.id);
                                  else next.add(c.id);
                                  return next;
                                })
                              }
                              className="accent-purple-600"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-neutral-900 dark:text-white truncate">{c.name}</div>
                              <div className="text-[11px] font-mono text-neutral-500 truncate">
                                {c.phoneNumber}
                                {c.telegramUsername ? ` · @${c.telegramUsername.replace(/^@+/, '')}` : ''}
                                {readiness.chatId ? ` · chat_id: ${readiness.chatId}` : ''}
                              </div>
                            </div>
                          </div>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded shrink-0 ${
                              readiness.ready
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {readiness.ready ? 'Bot Ready' : 'Needs /start'}
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
                    Paste Phone Numbers, @Usernames, or Numeric Telegram IDs (one per line or Name, Target)
                  </label>
                  <label className="px-2.5 py-1 text-[11px] font-semibold rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer inline-flex items-center gap-1 shrink-0">
                    <Upload className="w-3 h-3 text-purple-500" />
                    <span>Upload CSV/XLSX/TXT</span>
                    <input
                      type="file"
                      accept=".csv,.xlsx,.xls,.txt"
                      onChange={handleUploadSpreadsheet}
                      className="hidden"
                    />
                  </label>
                </div>

                <textarea
                  rows={8}
                  value={manualText}
                  onChange={(e) => setManualText(e.target.value)}
                  placeholder={`+8801712345678\n@telegram_username\n782910412\nJohn Doe, +8801811223344`}
                  className="w-full text-xs font-mono p-3 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
                />

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-neutral-500">
                    {manualParseNotice || `Parsed ${parsedManualTargets.length} unique target(s).`}
                  </span>
                  <div className="flex items-center gap-2">
                    {uploadedManualRows.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setUploadedManualRows([])}
                        className="text-rose-500 hover:underline"
                      >
                        Clear Uploaded ({uploadedManualRows.length})
                      </button>
                    )}
                    {onBulkAddContacts && parsedManualTargets.length > 0 && (
                      <button
                        type="button"
                        onClick={handleSaveManualToCrm}
                        className="text-sky-600 dark:text-sky-400 font-semibold hover:underline"
                      >
                        + Save List to CRM Contacts
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Pre-flight Delivery Readiness Summary */}
            <div className="p-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="text-neutral-700 dark:text-neutral-300">
                Target Pool: <strong className="tabular-nums">{preflightCounts.total}</strong>
              </span>
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold tabular-nums">
                {preflightCounts.instant} Instant Bot DM
              </span>
              <span className="text-amber-600 dark:text-amber-400 font-semibold tabular-nums">
                {preflightCounts.needsConsent} Will Auto-Queue Consent Link
              </span>
            </div>
          </div>

          {/* Message Composer & Options */}
          <div className="lg:col-span-6 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Broadcast Label
                </label>
                <input
                  type="text"
                  value={batchName}
                  onChange={(e) => setBatchName(e.target.value)}
                  className="w-full text-xs px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Throttle Delay (ms)
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={60}
                    max={5000}
                    value={minDelayMs}
                    onChange={(e) => setMinDelayMs(Math.max(60, Number(e.target.value) || 180))}
                    className="w-20 text-xs px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 tabular-nums"
                  />
                  <span className="text-xs text-neutral-400">–</span>
                  <input
                    type="number"
                    min={minDelayMs}
                    max={10000}
                    value={maxDelayMs}
                    onChange={(e) => setMaxDelayMs(Math.max(minDelayMs, Number(e.target.value) || 450))}
                    className="w-20 text-xs px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 tabular-nums"
                  />
                  <span className="text-[11px] text-neutral-400">ms</span>
                </div>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
                  Text Message Content
                </label>
                <div className="flex items-center gap-1">
                  {['name', 'phone', 'telegramUsername', 'id'].map((v) => (
                    <button
                      type="button"
                      key={v}
                      onClick={() => setMessageText((prev) => `${prev} {{${v}}}`)}
                      className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-neutral-100 dark:bg-neutral-800 text-purple-600 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-950/40"
                    >
                      +{`{{${v}}}`}
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                rows={4}
                required
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                className="w-full text-xs p-3 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
              />
            </div>

            {/* Optional Inline Button */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={buttonText}
                onChange={(e) => setButtonText(e.target.value)}
                placeholder="Optional Inline Button Label"
                className="text-xs px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
              />
              <input
                type="url"
                value={buttonUrl}
                onChange={(e) => setButtonUrl(e.target.value)}
                placeholder="https://your-link.com (Optional)"
                className="text-xs px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
              />
            </div>

            {/* Bot Slot Selector */}
            {enabledBots.length > 1 && (
              <div className="space-y-1">
                <span className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-400">
                  Rotate Across Bots ({selectedBotIds.length === 0 ? 'All Active Bots' : `${selectedBotIds.length} selected`})
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {enabledBots.map((b) => {
                    const checked = selectedBotIds.includes(b.id);
                    return (
                      <label
                        key={b.id}
                        className={`px-2 py-1 rounded border text-[11px] cursor-pointer flex items-center gap-1.5 ${
                          checked
                            ? 'border-purple-500 bg-purple-50 dark:bg-purple-950/30 text-purple-700 dark:text-purple-300'
                            : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedBotIds((prev) =>
                              prev.includes(b.id) ? prev.filter((id) => id !== b.id) : [...prev, b.id]
                            )
                          }
                          className="accent-purple-600"
                        />
                        <span>{b.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-4 text-[11px] text-neutral-700 dark:text-neutral-300">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoAppendOptOutFooter}
                  onChange={(e) => setAutoAppendOptOutFooter(e.target.checked)}
                  className="accent-emerald-600"
                />
                <span>Append STOP Opt-Out footer</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={queueUnconsentedForRecovery}
                  onChange={(e) => setQueueUnconsentedForRecovery(e.target.checked)}
                  className="accent-purple-600"
                />
                <span>Auto-queue unstarted contacts in Consent Recovery</span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="submit"
                disabled={dispatchingBulk || isViewer || preflightCounts.total === 0}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-purple-600 hover:bg-purple-500 text-white disabled:opacity-50 inline-flex items-center gap-1.5 shadow-sm"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {dispatchingBulk
                    ? `Sending (${activeBulkJob?.processed ?? 0}/${activeBulkJob?.total ?? preflightCounts.total})...`
                    : `Send via Bot Pool (${preflightCounts.total})`}
                </span>
              </button>
            </div>
          </div>
        </form>

        {/* Live Bulk Bot Dispatch Results */}
        {activeBulkJob && (
          <div className="pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3 text-xs">
                <span className="font-bold text-neutral-900 dark:text-white">
                  Broadcast Progress: {activeBulkJob.processed}/{activeBulkJob.total} ({activeBulkJob.status})
                </span>
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold tabular-nums">
                  Sent: {activeBulkJob.sentCount}
                </span>
                <span className="text-amber-600 dark:text-amber-400 font-semibold tabular-nums">
                  Awaiting /start Consent: {activeBulkJob.awaitingConsentCount}
                </span>
                <span className="text-rose-600 dark:text-rose-400 font-semibold tabular-nums">
                  Failed: {activeBulkJob.failedCount}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => exportBulkResults('csv')}
                  className="px-2.5 py-1 text-[11px] font-medium rounded border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 inline-flex items-center gap-1"
                >
                  <FileText className="w-3 h-3 text-sky-500" />
                  <span>Results (.csv)</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportBulkResults('xlsx')}
                  className="px-2.5 py-1 text-[11px] font-medium rounded border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 inline-flex items-center gap-1"
                >
                  <FileSpreadsheet className="w-3 h-3 text-emerald-500" />
                  <span>Results (.xlsx)</span>
                </button>
              </div>
            </div>

            <div className="max-h-56 overflow-y-auto rounded-lg border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-100 dark:divide-neutral-800 text-xs">
              {activeBulkJob.results.map((r) => (
                <div key={r.contactId} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-neutral-900 dark:text-white truncate">
                      {r.name} <span className="font-mono font-normal text-neutral-500">({r.target})</span>
                    </div>
                    <div className="text-[11px] text-neutral-500 truncate">{r.detail}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {r.optInLink && r.status === 'awaiting_consent' && (
                      <button
                        type="button"
                        onClick={() => copyText(r.optInLink!, `res_${r.contactId}`)}
                        className="px-2 py-0.5 text-[10px] font-semibold rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 inline-flex items-center gap-1"
                      >
                        {copiedId === `res_${r.contactId}` ? <Check className="w-3 h-3" /> : <Link2 className="w-3 h-3" />}
                        <span>{copiedId === `res_${r.contactId}` ? 'Copied Link' : 'Copy Opt-In Link'}</span>
                      </button>
                    )}
                    <span
                      className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                        r.status === 'sent'
                          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                          : r.status === 'awaiting_consent'
                          ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                          : r.status === 'opted_out'
                          ? 'bg-neutral-200 dark:bg-neutral-800 text-neutral-500'
                          : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {r.status.replace('_', ' ')}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Card 3: Consent Recovery Queue & Bot Subscribers Directory */}
      <div className="p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-950 text-xs">
            <button
              type="button"
              onClick={() => setDirectoryTab('recovery')}
              className={`px-3 py-1.5 rounded-md font-semibold transition-colors ${
                directoryTab === 'recovery'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              Consent Recovery Queue ({consentStatus?.pendingRecoveryCount ?? 0} Pending)
            </button>
            <button
              type="button"
              onClick={() => setDirectoryTab('subscribers')}
              className={`px-3 py-1.5 rounded-md font-semibold transition-colors ${
                directoryTab === 'subscribers'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              Bot Subscribers ({consentStatus?.subscribers?.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setDirectoryTab('web_optin')}
              className={`px-3 py-1.5 rounded-md font-semibold transition-colors ${
                directoryTab === 'web_optin'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              Web Form Opt-Ins ({consentStatus?.pendingWebSubscribers?.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setDirectoryTab('campaign_logs')}
              className={`px-3 py-1.5 rounded-md font-semibold transition-colors ${
                directoryTab === 'campaign_logs'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              Campaign Logs ({consentStatus?.campaignLogs?.length ?? 0})
            </button>
          </div>

          {directoryTab === 'campaign_logs' && (consentStatus?.campaignLogs?.length ?? 0) > 0 && !isViewer && (
            <button
              type="button"
              onClick={() => void handleClearCampaignLogs()}
              className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
            >
              Clear Logs
            </button>
          )}

          {directoryTab === 'recovery' && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleRetryRecovery()}
                disabled={retryingRecovery || (consentStatus?.pendingRecoveryCount ?? 0) === 0 || isViewer}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${retryingRecovery ? 'animate-spin' : ''}`} />
                <span>{retryingRecovery ? 'Delivering...' : 'Retry All Newly Opted-In'}</span>
              </button>
              <button
                type="button"
                onClick={() => exportRecoveryLinks('xlsx')}
                disabled={(consentStatus?.recoveryQueue?.length ?? 0) === 0}
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-40 inline-flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5 text-emerald-500" />
                <span>Export Links (.xlsx)</span>
              </button>
              {(consentStatus?.deliveredRecoveryCount ?? 0) > 0 && !isViewer && (
                <button
                  type="button"
                  onClick={() => void handleClearRecovery(true)}
                  className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-600 dark:text-neutral-300"
                >
                  Clear Delivered
                </button>
              )}
              {(consentStatus?.recoveryQueue?.length ?? 0) > 0 && !isViewer && (
                <button
                  type="button"
                  onClick={() => void handleClearRecovery(false)}
                  className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                >
                  Clear Queue
                </button>
              )}
            </div>
          )}
        </div>

        {directoryTab === 'recovery' ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={recoverySearch}
                  onChange={(e) => setRecoverySearch(e.target.value)}
                  placeholder="Search contact, phone, campaign..."
                  className="w-full text-xs pl-8 pr-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
                />
              </div>
              <select
                value={recoveryFilter}
                onChange={(e) => setRecoveryFilter(e.target.value as any)}
                className="text-xs px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
              >
                <option value="all">All Queue Items</option>
                <option value="awaiting_consent">Awaiting /start Opt-In</option>
                <option value="auto_delivered">Auto-Delivered</option>
              </select>
            </div>

            {recoveryQueue.length === 0 ? (
              <div className="p-6 rounded-xl border border-dashed border-neutral-300 dark:border-neutral-700 text-center text-xs text-neutral-500">
                No pending or recovered items in the Consent Recovery Queue yet. Unconsented contacts or paused MTProto campaigns recovered via Bot appear here automatically.
              </div>
            ) : (
              <div className="max-h-80 overflow-y-auto rounded-lg border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-100 dark:divide-neutral-800 text-xs">
                {recoveryQueue.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 flex flex-col md:flex-row md:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-neutral-900 dark:text-white">{item.name}</span>
                        <span className="font-mono text-[11px] text-neutral-500">
                          {item.phoneNumber || (item.telegramUsername ? `@${item.telegramUsername}` : item.telegramUid)}
                        </span>
                        <span
                          className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                            item.status === 'auto_delivered'
                              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                              : item.status === 'awaiting_consent'
                              ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                              : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {item.status === 'auto_delivered'
                            ? `Auto-Delivered${item.deliveredViaBot ? ` · ${item.deliveredViaBot}` : ''}`
                            : item.status.replace('_', ' ')}
                        </span>
                      </div>
                      <div className="text-[11px] text-neutral-500 truncate">
                        Campaign: <strong className="text-neutral-700 dark:text-neutral-300">{item.campaignName}</strong> ·{' '}
                        {item.messageText.slice(0, 90)}
                        {item.messageText.length > 90 ? '...' : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {item.optInLink && (
                        <button
                          type="button"
                          onClick={() => copyText(item.optInLink, item.id)}
                          className="px-2.5 py-1 text-[11px] font-semibold rounded border border-purple-300 dark:border-purple-800 bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 hover:bg-purple-100 dark:hover:bg-purple-900/50 inline-flex items-center gap-1"
                        >
                          {copiedId === item.id ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedId === item.id ? 'Copied' : 'Copy Opt-In Link'}</span>
                        </button>
                      )}
                      {item.optInLink && item.optInLink.startsWith('https://') && (
                        <a
                          href={item.optInLink}
                          target="_blank"
                          rel="noreferrer"
                          className="p-1.5 rounded border border-neutral-200 dark:border-neutral-700 text-neutral-500 hover:text-sky-500"
                          title="Open Bot Deep Link"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                      {item.status === 'awaiting_consent' && !isViewer && (
                        <button
                          type="button"
                          onClick={() => void handleRetryRecovery(item.id)}
                          className="px-2 py-1 text-[11px] font-semibold rounded bg-emerald-600 hover:bg-emerald-500 text-white"
                        >
                          Retry
                        </button>
                      )}
                      {!isViewer && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteRecoveryItem(item.id)}
                          className="p-1.5 rounded text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          title="Remove from queue"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : directoryTab === 'subscribers' ? (
          <div className="max-h-80 overflow-y-auto rounded-lg border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-100 dark:divide-neutral-800 text-xs">
            {(consentStatus?.subscribers || []).length === 0 ? (
              <div className="p-6 text-center text-neutral-500">
                No Bot subscribers captured yet. Share your Bot invite link (<code className="font-mono">https://t.me/...</code>) or click "Poll Bot Updates Now" after someone sends <code className="font-mono">/start</code>.
              </div>
            ) : (
              (consentStatus?.subscribers || []).map((sub) => (
                <div key={sub.key} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                      <span>{sub.displayName}</span>
                      <span className="font-mono text-[11px] font-normal text-purple-600 dark:text-purple-400">
                        chat_id: {sub.chatId}
                      </span>
                    </div>
                    <div className="text-[11px] text-neutral-500 font-mono">
                      {sub.telegramUsername ? `@${sub.telegramUsername}` : 'no @username'}
                      {sub.phoneNumber ? ` · ${sub.phoneNumber}` : ''}
                      {sub.botUsername ? ` · via @${sub.botUsername}` : ''}
                    </div>
                  </div>
                  <div className="text-right">
                    <span
                      className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                        sub.optInStatus === 'explicit_opt_in'
                          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                          : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {sub.optInStatus === 'explicit_opt_in' ? sub.source.replace(/_/g, ' ') : 'opted out'}
                    </span>
                    {sub.unsubscribeReason && (
                      <div className="text-[10px] text-rose-500 mt-0.5 max-w-[220px] truncate" title={sub.unsubscribeReason}>
                        {sub.unsubscribeReason}
                      </div>
                    )}
                    <div className="text-[10px] text-neutral-400 mt-0.5">
                      <Clock className="w-2.5 h-2.5 inline mr-1" />
                      {new Date(sub.lastInteractionAt).toLocaleString()}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        ) : directoryTab === 'web_optin' ? (
          <div className="max-h-80 overflow-y-auto rounded-lg border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-100 dark:divide-neutral-800 text-xs">
            {(consentStatus?.pendingWebSubscribers || []).length === 0 ? (
              <div className="p-6 text-center text-neutral-500">
                No web opt-in form submissions yet. Share{' '}
                <a href="/optin-form.html" target="_blank" rel="noreferrer" className="text-sky-600 dark:text-sky-400 underline font-mono">
                  /optin-form.html
                </a>{' '}
                so customers can submit their phone number and tap Start in your Telegram bot.
              </div>
            ) : (
              (consentStatus?.pendingWebSubscribers || []).map((webSub) => {
                const primaryBotUsername = enabledBots[0]?.botUsername || botConfig.botUsername || '';
                const startDeepLink = primaryBotUsername
                  ? `https://t.me/${primaryBotUsername}?start=cust_${encodeURIComponent(webSub.subscriberId)}`
                  : '';
                return (
                  <div key={webSub.subscriberId} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-bold text-neutral-900 dark:text-white flex items-center gap-2 flex-wrap">
                        <span>{webSub.name}</span>
                        <span className="font-mono text-[11px] font-normal text-neutral-500">{webSub.phone}</span>
                        {webSub.chatId && (
                          <span className="font-mono text-[11px] font-normal text-purple-600 dark:text-purple-400">
                            chat_id: {webSub.chatId}
                          </span>
                        )}
                        <span
                          className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                            webSub.status === 'verified'
                              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                              : webSub.status === 'pending'
                              ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                              : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {webSub.status}
                        </span>
                      </div>
                      <div className="text-[11px] text-neutral-500 font-mono">
                        ID: {webSub.subscriberId}
                        {webSub.telegramUsername ? ` · @${webSub.telegramUsername}` : ''}
                        {' · '}Consent: {new Date(webSub.consentDate).toLocaleString()}
                        {webSub.unsubscribeReason ? ` · Reason: ${webSub.unsubscribeReason}` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {webSub.status === 'pending' && startDeepLink && (
                        <button
                          type="button"
                          onClick={() => copyText(startDeepLink, `websub_${webSub.subscriberId}`)}
                          className="px-2 py-1 text-[11px] font-semibold rounded border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 inline-flex items-center gap-1"
                        >
                          {copiedId === `websub_${webSub.subscriberId}` ? (
                            <Check className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedId === `websub_${webSub.subscriberId}` ? 'Copied' : 'Copy Start Link'}</span>
                        </button>
                      )}
                      {!isViewer && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteWebSubscriber(webSub.subscriberId)}
                          className="p-1.5 rounded text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          title="Delete web opt-in subscriber"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <div className="max-h-80 overflow-y-auto rounded-lg border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-100 dark:divide-neutral-800 text-xs">
            {(consentStatus?.campaignLogs || []).length === 0 ? (
              <div className="p-6 text-center text-neutral-500">
                No verified broadcast campaign logs recorded yet. Run a broadcast above to record delivery stats and failed entries here.
              </div>
            ) : (
              (consentStatus?.campaignLogs || []).map((log) => (
                <div key={log.id} className="px-3.5 py-3 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-600 dark:text-purple-400">
                        {log.parseMode} · {log.delayMs}ms
                      </span>
                      <span className="text-emerald-600 dark:text-emerald-400 font-semibold tabular-nums">
                        Sent: {log.sent}/{log.totalTargets}
                      </span>
                      <span className="text-rose-600 dark:text-rose-400 font-semibold tabular-nums">
                        Failed: {log.failed}
                      </span>
                      {log.autoUnsubscribed > 0 && (
                        <span className="text-amber-600 dark:text-amber-400 font-semibold tabular-nums">
                          Auto-Unsubscribed: {log.autoUnsubscribed}
                        </span>
                      )}
                      {log.botUsername && (
                        <span className="font-mono text-[11px] text-neutral-500">@{log.botUsername}</span>
                      )}
                    </div>
                    <div className="text-[10px] text-neutral-400">
                      <Clock className="w-2.5 h-2.5 inline mr-1" />
                      {new Date(log.runAt).toLocaleString()}
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-neutral-700 dark:text-neutral-300 bg-neutral-50 dark:bg-neutral-950 p-2 rounded border border-neutral-200 dark:border-neutral-800 whitespace-pre-wrap break-words">
                    {log.message}
                  </div>
                  {log.failedLog && log.failedLog.length > 0 && (
                    <div className="text-[10px] font-mono text-rose-600 dark:text-rose-400 space-y-0.5 pl-2 border-l-2 border-rose-300 dark:border-rose-800">
                      {log.failedLog.slice(0, 10).map((f, idx) => (
                        <div key={`${f.id}_${idx}`}>
                          {f.name || f.id} ({f.chatId}): {f.error}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
