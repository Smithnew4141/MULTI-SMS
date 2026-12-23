import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Copy,
  KeyRound,
  MessageSquare,
  Phone,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Users,
  AlertCircle,
  Lock,
  Loader2,
  Check,
  Settings,
  X,
  Search,
  ChevronDown,
  ChevronUp,
  AtSign,
  ExternalLink,
  Wand2,
  Eye,
  EyeOff,
} from 'lucide-react';
import { AudienceList, Contact, ContactGroup, TelethonQueuedTarget } from '../types';

interface TelethonRuntimeStatus {
  success: boolean;
  installed: boolean;
  engine?: 'python-telethon' | 'node-mtproto' | string;
  telethonVersion?: string;
  telethonPath?: string;
  pythonVersion?: string;
  pythonExecutable?: string;
  packages?: Record<string, string | null>;
  envApiConfigured?: boolean;
  envApiId?: string;
  sessionCount?: number;
  connectedCount?: number;
  error?: string;
}

const TELETHON_BACKUP_STORAGE_KEY = 'telepulse_telethon_sessions_v1';

async function safeFetchJson<T = any>(input: RequestInfo | URL, init?: RequestInit): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await fetch(input, init);
  const text = await res.text();
  try {
    const parsed = text ? JSON.parse(text) : {};
    return { ok: res.ok, status: res.status, data: parsed as T };
  } catch {
    return {
      ok: false,
      status: res.status,
      data: {
        success: false,
        error: text.trim().startsWith('<')
          ? `Server returned HTTP ${res.status} (non-JSON response). Please retry.`
          : text.trim() || `HTTP ${res.status}`,
      } as unknown as T,
    };
  }
}

function readStoredTelethonBackups(): any[] {
  try {
    const raw = localStorage.getItem(TELETHON_BACKUP_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function upsertStoredTelethonBackup(entry: any) {
  if (!entry || !entry.sessionString || !entry.apiId || !entry.apiHash) return;
  try {
    const existing = readStoredTelethonBackups();
    const filtered = existing.filter(
      (s) => s && s.id !== entry.id && !(entry.phone && s.phone === entry.phone)
    );
    localStorage.setItem(TELETHON_BACKUP_STORAGE_KEY, JSON.stringify([entry, ...filtered].slice(0, 50)));
  } catch {}
}

function removeStoredTelethonBackup(id: string) {
  try {
    const existing = readStoredTelethonBackups();
    localStorage.setItem(
      TELETHON_BACKUP_STORAGE_KEY,
      JSON.stringify(existing.filter((s) => s && s.id !== id))
    );
  } catch {}
}

interface TelethonSessionSummary {
  id: string;
  label: string;
  phone: string;
  apiId: string;
  hasApiHash: boolean;
  hasSession: boolean;
  sessionPreview: string;
  dcId: number | null;
  isConnected: boolean;
  lastVerifiedAt?: string;
  lastError?: string;
  account?: {
    id: string;
    firstName: string;
    lastName?: string;
    username?: string;
    phone: string;
    isPremium?: boolean;
    dcId?: number | null;
  };
  createdAt: string;
  updatedAt: string;
}

interface TelethonDialogItem {
  id: string;
  name: string;
  username: string;
  isUser: boolean;
  isGroup: boolean;
  isChannel: boolean;
  unreadCount: number;
  lastMessage: string;
  date: string;
}

interface TelethonHubViewProps {
  queuedTargets?: TelethonQueuedTarget[];
  onSetQueuedTargets?: React.Dispatch<React.SetStateAction<TelethonQueuedTarget[]>>;
  contacts?: Contact[];
  audienceLists?: AudienceList[];
}

export const TelethonHubView: React.FC<TelethonHubViewProps> = ({
  queuedTargets: externalQueuedTargets,
  onSetQueuedTargets,
  contacts = [],
  audienceLists = [],
}) => {
  const [runtime, setRuntime] = useState<TelethonRuntimeStatus | null>(null);
  const [runtimeLoading, setRuntimeLoading] = useState(true);
  const [sessions, setSessions] = useState<TelethonSessionSummary[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string>('');
  const [selectedSessionIds, setSelectedSessionIds] = useState<string[]>([]);
  const [localQueuedTargets, setLocalQueuedTargets] = useState<TelethonQueuedTarget[]>([]);
  const queuedTargets = externalQueuedTargets ?? localQueuedTargets;
  const setQueuedTargets = onSetQueuedTargets ?? setLocalQueuedTargets;
  const [selectedTargetIds, setSelectedTargetIds] = useState<string[]>([]);
  const [quickTargetInput, setQuickTargetInput] = useState('');

  // Contact Management Selector inside Telethon Message Dispatch
  const [showCrmPicker, setShowCrmPicker] = useState(false);
  const [crmListFilter, setCrmListFilter] = useState<string>('all');
  const [crmTelegramFilter, setCrmTelegramFilter] = useState<'all' | 'has_telegram' | 'with_username'>('all');
  const [crmSearch, setCrmSearch] = useState('');
  const [crmSelectedContactIds, setCrmSelectedContactIds] = useState<string[]>([]);

  // Auth / Connect Mode Tabs
  const [connectMode, setConnectMode] = useState<'otp' | 'import'>('otp');

  // OTP Login Form
  const [label, setLabel] = useState('');
  const [phone, setPhone] = useState('');
  const [apiId, setApiId] = useState('');
  const [apiHash, setApiHash] = useState('');
  const [otpToken, setOtpToken] = useState('');
  const [pendingOtpContext, setPendingOtpContext] = useState<{
    phone: string;
    apiId: string;
    apiHash: string;
    label: string;
    phoneCodeHash: string;
    pendingSessionString: string;
  } | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [twoFaPassword, setTwoFaPassword] = useState('');
  const [requires2FA, setRequires2FA] = useState(false);
  const [otpDeliveryInfo, setOtpDeliveryInfo] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Import StringSession Form + Inline Auto-Generator (Phone -> OTP -> 2FA -> StringSession)
  const [importLabel, setImportLabel] = useState('');
  const [importApiId, setImportApiId] = useState('');
  const [importApiHash, setImportApiHash] = useState('');
  const [importSessionString, setImportSessionString] = useState('');
  const [showGenerator, setShowGenerator] = useState(true);
  const [genPhone, setGenPhone] = useState('');
  const [genOtpToken, setGenOtpToken] = useState('');
  const [genPendingContext, setGenPendingContext] = useState<{
    phone: string;
    apiId: string;
    apiHash: string;
    label: string;
    phoneCodeHash: string;
    pendingSessionString: string;
  } | null>(null);
  const [genOtpCode, setGenOtpCode] = useState('');
  const [genTwoFaPassword, setGenTwoFaPassword] = useState('');
  const [genRequires2FA, setGenRequires2FA] = useState(false);
  const [genDeliveryInfo, setGenDeliveryInfo] = useState('');
  const [genBusy, setGenBusy] = useState(false);
  const [generatedAccount, setGeneratedAccount] = useState<{
    id?: string;
    firstName?: string;
    lastName?: string;
    username?: string;
    phone?: string;
    dcId?: number | null;
  } | null>(null);
  const [hideGeneratedSession, setHideGeneratedSession] = useState(false);
  const [copiedGenerated, setCopiedGenerated] = useState(false);
  const [inspectResult, setInspectResult] = useState<{
    valid?: boolean;
    dcId?: number;
    serverAddress?: string;
    port?: number;
    error?: string;
  } | null>(null);

  // Dispatch Console
  const [dispatchMode, setDispatchMode] = useState<'single' | 'bulk' | 'phone_import'>('phone_import');
  const [targetInput, setTargetInput] = useState('');
  const [bulkTargetsInput, setBulkTargetsInput] = useState('');
  const [phoneRecipientsInput, setPhoneRecipientsInput] = useState('');
  const [messageText, setMessageText] = useState('Hi {first_name}, this is an automated test message.');
  const [parseMode, setParseMode] = useState<'plain' | 'html' | 'md'>('plain');
  const [delaySeconds, setDelaySeconds] = useState(1.5);
  const [minDelaySeconds, setMinDelaySeconds] = useState(4.0);
  const [maxDelaySeconds, setMaxDelaySeconds] = useState(8.0);
  const [sendBusy, setSendBusy] = useState(false);
  const [dispatchResult, setDispatchResult] = useState<any>(null);

  // Dialogs Inspector
  const [dialogs, setDialogs] = useState<TelethonDialogItem[]>([]);
  const [dialogsLoading, setDialogsLoading] = useState(false);

  // Feedback & Copy state
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadStatusAndSessions = useCallback(async () => {
    setRuntimeLoading(true);
    try {
      const [statusRes, sessRes] = await Promise.all([
        safeFetchJson<TelethonRuntimeStatus>('/api/telethon/status'),
        safeFetchJson<{ success: boolean; sessions: TelethonSessionSummary[] }>('/api/telethon/sessions'),
      ]);
      const statusData = statusRes.data;
      let sessData = sessRes.data;

      if (sessData?.success && Array.isArray(sessData.sessions) && sessData.sessions.length === 0) {
        const backups = readStoredTelethonBackups();
        if (backups.length > 0) {
          const restoreRes = await safeFetchJson<{
            success: boolean;
            restoredCount?: number;
            sessions?: TelethonSessionSummary[];
          }>('/api/telethon/sessions/restore', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessions: backups }),
          });
          if (restoreRes.ok && restoreRes.data?.success && Array.isArray(restoreRes.data.sessions)) {
            sessData = { success: true, sessions: restoreRes.data.sessions };
            if ((restoreRes.data.restoredCount || 0) > 0) {
              const refreshedStatus = await safeFetchJson<TelethonRuntimeStatus>('/api/telethon/status');
              if (refreshedStatus.ok) setRuntime(refreshedStatus.data);
            }
          }
        }
      }

      setRuntime(statusData);
      if (sessData?.success && Array.isArray(sessData.sessions)) {
        const list: TelethonSessionSummary[] = sessData.sessions;
        setSessions(list);
        setSelectedSessionId((prev) => {
          if (prev && list.some((s) => s.id === prev)) return prev;
          return list[0]?.id || '';
        });
        setSelectedSessionIds((prev) => {
          const validIds = new Set(list.map((s) => s.id));
          const kept = prev.filter((id) => validIds.has(id));
          if (kept.length > 0) return kept;
          const connected = list.filter((s) => s.isConnected).map((s) => s.id);
          return connected.length > 0 ? connected : list.slice(0, 1).map((s) => s.id);
        });
      }
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Failed to check Telethon runtime status.' });
    } finally {
      setRuntimeLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatusAndSessions();
  }, [loadStatusAndSessions]);

  useEffect(() => {
    setSelectedTargetIds((prev) => {
      const validIds = new Set(queuedTargets.map((t) => t.id));
      const kept = prev.filter((id) => validIds.has(id));
      const newlyAdded = queuedTargets
        .filter((t) => !prev.includes(t.id))
        .map((t) => t.id);
      if (queuedTargets.length === 0) return [];
      return kept.length === 0 && newlyAdded.length === queuedTargets.length
        ? queuedTargets.map((t) => t.id)
        : Array.from(new Set([...kept, ...newlyAdded]));
    });
  }, [queuedTargets]);

  const toggleSenderSessionSelection = (id: string) => {
    setSelectedSessionIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleAddQuickTargetsToQueue = () => {
    const parsed = parsePhoneRecipients(quickTargetInput);
    if (parsed.length === 0) return;
    setQueuedTargets((prev) => {
      const existingPhones = new Set(prev.map((item) => item.phone));
      const additions: TelethonQueuedTarget[] = [];
      parsed.forEach((p, idx) => {
        if (!existingPhones.has(p.phone)) {
          existingPhones.add(p.phone);
          const derivedUsername = p.username
            ? p.username.replace(/^@/, '')
            : p.phone.startsWith('@')
            ? p.phone.slice(1)
            : undefined;
          additions.push({
            id: `tl_manual_${Date.now()}_${idx}_${p.phone.replace(/[^a-zA-Z0-9]/g, '')}`,
            phone: p.phone,
            firstName: p.first_name || 'there',
            username: derivedUsername,
            source: 'Manual Entry',
          });
        }
      });
      return [...additions, ...prev];
    });
    setQuickTargetInput('');
  };

  const savedCrmGroupNames: string[] = React.useMemo(() => {
    const names = new Set<string>();
    try {
      const raw = localStorage.getItem('telepulse_contact_groups_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as ContactGroup[];
        if (Array.isArray(parsed)) {
          parsed.forEach((g) => {
            if (g?.name?.trim()) names.add(g.name.trim());
          });
        }
      }
    } catch {
      // ignore storage errors
    }
    contacts.forEach((c) => {
      if (c.group?.trim()) names.add(c.group.trim());
    });
    return Array.from(names);
  }, [contacts]);

  const filteredCrmContacts = React.useMemo(() => {
    let list = contacts;
    if (crmListFilter.startsWith('group:')) {
      const grpName = crmListFilter.slice('group:'.length);
      list = list.filter(
        (c) => c.group === grpName || (Array.isArray(c.tags) && c.tags.includes(grpName))
      );
    } else if (crmListFilter.startsWith('audience:')) {
      const audId = crmListFilter.slice('audience:'.length);
      const aud = audienceLists.find((a) => a.id === audId);
      const idSet = new Set(aud?.contactIds || []);
      list = list.filter((c) => idSet.has(c.id));
    }

    if (crmTelegramFilter === 'has_telegram') {
      list = list.filter((c) => c.hasTelegram);
    } else if (crmTelegramFilter === 'with_username') {
      list = list.filter(
        (c) => Boolean(c.telegramUsername && c.telegramUsername.trim())
      );
    }

    const q = crmSearch.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (c) =>
          (c.name || '').toLowerCase().includes(q) ||
          (c.phoneNumber || '').toLowerCase().includes(q) ||
          (c.telegramUsername || '').toLowerCase().includes(q) ||
          (c.group || '').toLowerCase().includes(q)
      );
    }
    return list;
  }, [contacts, audienceLists, crmListFilter, crmTelegramFilter, crmSearch]);

  const addCrmContactsToQueue = (items: Contact[], sourceOverride?: string) => {
    const validContacts = items.filter(
      (c) => (c.phoneNumber && c.phoneNumber.trim()) || (c.telegramUsername && c.telegramUsername.trim()) || c.telegramUid
    );
    if (validContacts.length === 0) {
      setBanner({ type: 'error', text: 'Selected contacts have no phone number, @username, or Telegram ID.' });
      return;
    }

    const addedIds: string[] = [];
    setQueuedTargets((prev) => {
      const next = [...prev];
      const byPhone = new Map<string, number>();
      const byUser = new Map<string, number>();
      next.forEach((t, i) => {
        const cleanP = (t.phone || '').replace(/\s+/g, '');
        if (cleanP) byPhone.set(cleanP, i);
        const cleanU = (t.username || '').replace(/^@+/, '').toLowerCase();
        if (cleanU) byUser.set(cleanU, i);
      });

      for (const c of validContacts) {
        const cleanPhone = (c.phoneNumber || '').replace(/\s+/g, '');
        const cleanUsername = (c.telegramUsername || '').replace(/^@+/, '');
        const cleanLowerUser = cleanUsername.toLowerCase();
        const existingIdx =
          (cleanPhone && byPhone.has(cleanPhone) ? byPhone.get(cleanPhone) : undefined) ??
          (cleanLowerUser && byUser.has(cleanLowerUser) ? byUser.get(cleanLowerUser) : undefined);

        if (existingIdx !== undefined) {
          const existing = next[existingIdx];
          next[existingIdx] = {
            ...existing,
            firstName:
              existing.firstName && existing.firstName !== 'there'
                ? existing.firstName
                : c.name || existing.firstName,
            username: cleanUsername || existing.username,
            userId: c.telegramUid || existing.userId,
          };
          addedIds.push(existing.id);
        } else {
          const newId = `tl_crm_${c.id}`;
          const entry: TelethonQueuedTarget = {
            id: newId,
            phone: cleanPhone || (cleanUsername ? `@${cleanUsername}` : String(c.telegramUid || '')),
            firstName: (c.name || '').trim() || 'there',
            username: cleanUsername || undefined,
            userId: c.telegramUid || undefined,
            source: sourceOverride || c.group || 'Contact Management',
          };
          if (cleanPhone) byPhone.set(cleanPhone, next.length);
          if (cleanLowerUser) byUser.set(cleanLowerUser, next.length);
          next.push(entry);
          addedIds.push(newId);
        }
      }
      return next;
    });

    if (addedIds.length > 0) {
      setSelectedTargetIds((prev) => Array.from(new Set([...prev, ...addedIds])));
    }
    setBanner({
      type: 'success',
      text: `Added ${validContacts.length} contact(s) from Contact Management to Target Contact List.`,
    });
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    setAuthBusy(true);
    try {
      const { ok, data } = await safeFetchJson('/api/telethon/send-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, apiId, apiHash, label }),
      });
      if (!ok || !data.success) {
        setBanner({ type: 'error', text: data.error || 'Failed to send Telegram OTP via Telethon.' });
        return;
      }
      setOtpToken(data.otpToken);
      setPendingOtpContext({
        phone: data.phone || phone,
        apiId,
        apiHash,
        label,
        phoneCodeHash: data.phoneCodeHash || '',
        pendingSessionString: data.pendingSessionString || '',
      });
      setRequires2FA(false);
      setOtpDeliveryInfo(`Code sent to ${data.phone} (${data.deliveryType || 'Telegram'}, DC ${data.dcId ?? 'auto'})`);
      setBanner({ type: 'success', text: `Telethon OTP sent to ${data.phone}. Enter the verification code below.` });
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Network error requesting Telethon OTP.' });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCompleteSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    setAuthBusy(true);
    try {
      const { ok, data } = await safeFetchJson('/api/telethon/sign-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          otpToken,
          code: otpCode,
          password: twoFaPassword,
          passwordOnly: requires2FA && !otpCode,
          ...(pendingOtpContext
            ? {
                phone: pendingOtpContext.phone,
                apiId: pendingOtpContext.apiId,
                apiHash: pendingOtpContext.apiHash,
                label: pendingOtpContext.label,
                phoneCodeHash: pendingOtpContext.phoneCodeHash,
                pendingSessionString: pendingOtpContext.pendingSessionString,
              }
            : {}),
        }),
      });
      if (data.requires2FA) {
        setRequires2FA(true);
        if (data.pendingSessionString) {
          setPendingOtpContext((prev) =>
            prev ? { ...prev, pendingSessionString: data.pendingSessionString } : prev
          );
        }
        setBanner({ type: 'error', text: data.error || 'Two-Step Verification password required.' });
        return;
      }
      if (!ok || !data.success) {
        setBanner({ type: 'error', text: data.error || 'Telethon sign-in failed.' });
        return;
      }
      if (data.restorePayload) {
        upsertStoredTelethonBackup(data.restorePayload);
      }
      setOtpToken('');
      setPendingOtpContext(null);
      setOtpCode('');
      setTwoFaPassword('');
      setRequires2FA(false);
      setOtpDeliveryInfo('');
      setBanner({ type: 'success', text: `Connected Telethon session for ${data.session?.phone || phone}.` });
      await loadStatusAndSessions();
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Telethon sign-in failed.' });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleInspectSession = async () => {
    setInspectResult(null);
    try {
      const { data } = await safeFetchJson('/api/telethon/inspect-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionString: importSessionString }),
      });
      setInspectResult(data);
    } catch (err: any) {
      setInspectResult({ valid: false, error: err?.message || 'Inspection failed.' });
    }
  };

  const handleGenerateSendOtp = async () => {
    setBanner(null);
    const cleanPhone = genPhone.trim();
    const cleanApiId = importApiId.trim();
    const cleanApiHash = importApiHash.trim();
    if (!cleanApiId || !/^\d+$/.test(cleanApiId) || !cleanApiHash) {
      setBanner({
        type: 'error',
        text: 'Enter a valid numeric API ID and 32-char App API Hash above first.',
      });
      return;
    }
    if (!cleanPhone) {
      setBanner({
        type: 'error',
        text: 'Enter your international Telegram phone number (e.g. +8801XXXXXXXXX or +15551234567).',
      });
      return;
    }
    setGenBusy(true);
    try {
      const { ok, data } = await safeFetchJson('/api/telethon/send-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: cleanPhone,
          apiId: cleanApiId,
          apiHash: cleanApiHash,
          label: importLabel.trim() || `Telethon ${cleanPhone}`,
        }),
      });
      if (!ok || !data?.success) {
        setBanner({ type: 'error', text: data?.error || 'Failed to request Telegram OTP.' });
        return;
      }
      setGenOtpToken(data.otpToken);
      setGenPendingContext({
        phone: data.phone || cleanPhone,
        apiId: cleanApiId,
        apiHash: cleanApiHash,
        label: importLabel.trim() || `Telethon ${data.phone || cleanPhone}`,
        phoneCodeHash: data.phoneCodeHash || '',
        pendingSessionString: data.pendingSessionString || '',
      });
      setGenRequires2FA(false);
      setGenOtpCode('');
      setGenTwoFaPassword('');
      setGeneratedAccount(null);
      setGenDeliveryInfo(
        data.message ||
          `OTP sent to ${data.phone || cleanPhone} (${data.deliveryLabel || data.deliveryType || 'Telegram'}, DC ${data.dcId ?? 'auto'}).`
      );
      setBanner({
        type: 'success',
        text: `Telegram OTP sent to ${data.phone || cleanPhone}. Enter the code below to generate your StringSession.`,
      });
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Network error sending OTP.' });
    } finally {
      setGenBusy(false);
    }
  };

  const handleGenerateCompleteStringSession = async () => {
    setBanner(null);
    if (!genRequires2FA && !genOtpCode.trim()) {
      setBanner({ type: 'error', text: 'Enter the verification OTP code received from Telegram.' });
      return;
    }
    if (genRequires2FA && !genTwoFaPassword.trim()) {
      setBanner({ type: 'error', text: 'Enter your Telegram Two-Step Verification (2FA) password.' });
      return;
    }
    setGenBusy(true);
    try {
      const { ok, data } = await safeFetchJson('/api/telethon/sign-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          otpToken: genOtpToken,
          code: genOtpCode.trim(),
          password: genTwoFaPassword.trim(),
          passwordOnly: genRequires2FA && !genOtpCode.trim(),
          autoSave: false,
          ...(genPendingContext
            ? {
                phone: genPendingContext.phone,
                apiId: genPendingContext.apiId,
                apiHash: genPendingContext.apiHash,
                label: genPendingContext.label,
                phoneCodeHash: genPendingContext.phoneCodeHash,
                pendingSessionString: genPendingContext.pendingSessionString,
              }
            : {}),
        }),
      });
      if (data?.requires2FA) {
        setGenRequires2FA(true);
        setGenOtpCode('');
        if (data.pendingSessionString) {
          setGenPendingContext((prev) =>
            prev ? { ...prev, pendingSessionString: data.pendingSessionString } : prev
          );
        }
        setBanner({
          type: 'error',
          text: data.error || 'Two-Step Verification (2FA) is enabled on this account. Enter your 2FA password below.',
        });
        return;
      }
      if (!ok || !data?.success || !data?.sessionString) {
        setBanner({ type: 'error', text: data?.error || 'Could not generate Telethon StringSession.' });
        return;
      }
      setImportSessionString(data.sessionString);
      setHideGeneratedSession(true);
      if (!importLabel.trim() && data.label) {
        setImportLabel(data.label);
      }
      setGeneratedAccount(data.account || null);
      setInspectResult({
        valid: true,
        dcId: data.dcId ?? data.account?.dcId ?? undefined,
        serverAddress: data.serverAddress || undefined,
        port: data.port || 443,
      });
      setGenOtpToken('');
      setGenPendingContext(null);
      setGenOtpCode('');
      setGenTwoFaPassword('');
      setGenRequires2FA(false);
      setGenDeliveryInfo('');
      setShowGenerator(false);
      setBanner({
        type: 'success',
        text: `Authentic Telethon StringSession generated for ${data.account?.phone || genPhone}. Click "Verify & Save Session" below to save it.`,
      });
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Error generating StringSession.' });
    } finally {
      setGenBusy(false);
    }
  };

  const handleCopyGeneratedSession = async () => {
    if (!importSessionString.trim()) return;
    try {
      await navigator.clipboard.writeText(importSessionString.trim());
      setCopiedGenerated(true);
      setTimeout(() => setCopiedGenerated(false), 2000);
      setBanner({ type: 'success', text: 'Copied generated Telethon StringSession to clipboard.' });
    } catch {
      setBanner({ type: 'error', text: 'Could not copy StringSession.' });
    }
  };

  const handleImportSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    setAuthBusy(true);
    try {
      const { ok, data } = await safeFetchJson('/api/telethon/sessions/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: importLabel || (generatedAccount?.phone ? `Telethon ${generatedAccount.phone}` : 'Telethon Session'),
          apiId: importApiId,
          apiHash: importApiHash,
          sessionString: importSessionString,
        }),
      });
      if (!ok || !data.success) {
        setBanner({ type: 'error', text: data.error || 'Failed to verify & import Telethon StringSession.' });
        return;
      }
      if (data.restorePayload) {
        upsertStoredTelethonBackup(data.restorePayload);
      }
      setImportSessionString('');
      setGeneratedAccount(null);
      setHideGeneratedSession(false);
      setInspectResult(null);
      setGenPhone('');
      setBanner({
        type: 'success',
        text: `Verified & saved Telethon session (${data.latencyMs ?? 0}ms latency).`,
      });
      await loadStatusAndSessions();
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Import error.' });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleVerifySession = async (id: string) => {
    setVerifyingId(id);
    setBanner(null);
    try {
      const { ok, data } = await safeFetchJson(`/api/telethon/sessions/${encodeURIComponent(id)}/verify`, {
        method: 'POST',
      });
      if (!ok || !data.success) {
        setBanner({ type: 'error', text: data.error || 'Telethon session verification failed.' });
      } else {
        setBanner({
          type: 'success',
          text: `Session verified live via Telethon (${data.latencyMs ?? 0}ms, DC ${data.dcId ?? '—'}).`,
        });
      }
      await loadStatusAndSessions();
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Verification failed.' });
    } finally {
      setVerifyingId(null);
    }
  };

  const handleExportSession = async (id: string) => {
    try {
      const { data } = await safeFetchJson(`/api/telethon/sessions/${encodeURIComponent(id)}/export`);
      if (data?.success && data.sessionString) {
        await navigator.clipboard.writeText(data.sessionString);
        setCopiedId(id);
        setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
        setBanner({ type: 'success', text: 'Copied Telethon StringSession to clipboard.' });
      }
    } catch {
      setBanner({ type: 'error', text: 'Could not copy Telethon StringSession.' });
    }
  };

  const handleDeleteSession = async (id: string) => {
    await safeFetchJson(`/api/telethon/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
    removeStoredTelethonBackup(id);
    if (selectedSessionId === id) setDialogs([]);
    await loadStatusAndSessions();
  };

  const handleFetchDialogs = async (id: string) => {
    if (!id) return;
    setSelectedSessionId(id);
    setDialogsLoading(true);
    setBanner(null);
    try {
      const { ok, data } = await safeFetchJson(`/api/telethon/sessions/${encodeURIComponent(id)}/dialogs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 20 }),
      });
      if (!ok || !data.success) {
        setBanner({ type: 'error', text: data.error || 'Failed to fetch dialogs via Telethon.' });
        return;
      }
      setDialogs(data.dialogs || []);
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Failed to fetch dialogs.' });
    } finally {
      setDialogsLoading(false);
    }
  };

  const parsePhoneRecipients = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed
            .map((item) => ({
              phone: String(item?.phone || '').trim(),
              first_name: String(item?.first_name || item?.firstName || 'there').trim() || 'there',
              username: String(item?.username || '').trim(),
            }))
            .filter((r) => r.phone);
        }
      } catch {
        // fall through to line-by-line parser
      }
    }
    return raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const parts = line.split(/[,\t|]+/).map((p) => p.trim());
        const third = parts[2] || '';
        const secondLooksLikeHandle = !third && (parts[1] || '').startsWith('@');
        return {
          phone: parts[0] || '',
          first_name: secondLooksLikeHandle ? 'there' : parts[1] || 'there',
          username: secondLooksLikeHandle ? parts[1] : third,
        };
      })
      .filter((r) => r.phone);
  };

  const runPhoneImportDispatch = async (resolveOnly: boolean) => {
    const activeSenderIds =
      selectedSessionIds.length > 0
        ? selectedSessionIds
        : selectedSessionId
        ? [selectedSessionId]
        : [];
    if (activeSenderIds.length === 0) {
      setBanner({ type: 'error', text: 'Select or connect at least one Telethon phone number first.' });
      return;
    }

    const selectedQueueItems = queuedTargets.filter((t) => selectedTargetIds.includes(t.id));
    const recipients =
      selectedQueueItems.length > 0
        ? selectedQueueItems.map((t) => ({
            phone: t.phone,
            first_name: t.firstName || 'there',
            username: t.username ? `@${t.username.replace(/^@/, '')}` : '',
          }))
        : parsePhoneRecipients(phoneRecipientsInput);

    if (recipients.length === 0) {
      setBanner({
        type: 'error',
        text: 'Select at least one phone number in the target queue or enter recipients below.',
      });
      return;
    }
    setSendBusy(true);
    setDispatchResult(null);
    setBanner(null);
    try {
      const pm = parseMode === 'plain' ? undefined : parseMode;
      const endpoint =
        activeSenderIds.length > 1
          ? '/api/telethon/multi-phone-dispatch'
          : `/api/telethon/sessions/${encodeURIComponent(activeSenderIds[0])}/phone-dispatch`;
      const payload =
        activeSenderIds.length > 1
          ? {
              sessionIds: activeSenderIds,
              recipients,
              text: messageText,
              resolveOnly,
              minDelaySeconds,
              maxDelaySeconds,
              parseMode: pm,
            }
          : {
              recipients,
              text: messageText,
              resolveOnly,
              minDelaySeconds,
              maxDelaySeconds,
              parseMode: pm,
            };

      const { ok, data } = await safeFetchJson(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      setDispatchResult(data);
      if (!ok || !data.success) {
        setBanner({ type: 'error', text: data.error || 'Telethon phone dispatch failed.' });
      } else if (resolveOnly) {
        setBanner({
          type: 'success',
          text: `Telethon resolved ${data.resolvedCount} active account(s) using ${activeSenderIds.length} sender line(s), ${data.skippedCount} skipped, ${data.failedCount} failed.`,
        });
      } else {
        setBanner({
          type: 'success',
          text: `Telethon dispatch complete across ${activeSenderIds.length} phone line(s): ${data.sentCount} sent, ${data.skippedCount} skipped, ${data.failedCount} failed.`,
        });
      }
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Telethon phone dispatch failed.' });
    } finally {
      setSendBusy(false);
    }
  };

  const handleSendDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (dispatchMode === 'phone_import') {
      await runPhoneImportDispatch(false);
      return;
    }
    if (!selectedSessionId) {
      setBanner({ type: 'error', text: 'Select or connect a Telethon session first.' });
      return;
    }
    setSendBusy(true);
    setDispatchResult(null);
    setBanner(null);
    try {
      const pm = parseMode === 'plain' ? undefined : parseMode;
      if (dispatchMode === 'single') {
        const { ok, data } = await safeFetchJson(`/api/telethon/sessions/${encodeURIComponent(selectedSessionId)}/send-message`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ target: targetInput, text: messageText, parseMode: pm }),
        });
        setDispatchResult(data);
        if (!ok || !data.success) {
          setBanner({ type: 'error', text: data.error || 'Telethon send failed.' });
        } else {
          setBanner({ type: 'success', text: `Sent via Telethon (Message ID #${data.messageId ?? 'ok'}).` });
        }
      } else {
        const selectedQueueItems = queuedTargets.filter((t) => selectedTargetIds.includes(t.id));
        const activeSenderIds =
          selectedSessionIds.length > 0
            ? selectedSessionIds
            : selectedSessionId
            ? [selectedSessionId]
            : [];

        if (selectedQueueItems.length > 0 && activeSenderIds.length > 1) {
          const { ok, data } = await safeFetchJson('/api/telethon/multi-phone-dispatch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sessionIds: activeSenderIds,
              recipients: selectedQueueItems.map((t) => ({
                phone: t.username ? `@${t.username.replace(/^@+/, '')}` : t.phone,
                first_name: t.firstName || 'there',
                username: t.username ? `@${t.username.replace(/^@+/, '')}` : '',
                userId: t.userId || '',
              })),
              text: messageText,
              minDelaySeconds: delaySeconds,
              maxDelaySeconds: delaySeconds,
              parseMode: pm,
            }),
          });
          setDispatchResult(data);
          if (!ok || !data.success) {
            setBanner({ type: 'error', text: data.error || 'Telethon bulk send failed.' });
          } else {
            setBanner({
              type: 'success',
              text: `Telethon bulk complete across ${activeSenderIds.length} line(s): ${data.sentCount} sent, ${data.failedCount} failed.`,
            });
          }
        } else {
          const targets =
            selectedQueueItems.length > 0
              ? selectedQueueItems
                  .map((t) =>
                    t.username ? `@${t.username.replace(/^@+/, '')}` : t.phone || t.userId || ''
                  )
                  .filter(Boolean)
              : bulkTargetsInput
                  .split(/[\n,;]+/)
                  .map((s) => s.trim())
                  .filter(Boolean);
          if (targets.length === 0) {
            setBanner({
              type: 'error',
              text: 'Select contacts in the Target Contact List or enter targets below.',
            });
            setSendBusy(false);
            return;
          }
          const senderId = activeSenderIds[0] || selectedSessionId;
          const { ok, data } = await safeFetchJson(`/api/telethon/sessions/${encodeURIComponent(senderId)}/bulk-send`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ targets, text: messageText, delaySeconds, parseMode: pm }),
          });
          setDispatchResult(data);
          if (!ok || !data.success) {
            setBanner({ type: 'error', text: data.error || 'Telethon bulk send failed.' });
          } else {
            setBanner({
              type: 'success',
              text: `Telethon bulk complete: ${data.sentCount} sent, ${data.failedCount} failed.`,
            });
          }
        }
      }
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Telethon dispatch failed.' });
    } finally {
      setSendBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Runtime Banner */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-sky-500/10 border border-sky-500/20 flex items-center justify-center shrink-0">
              <Settings className="w-5 h-5 text-sky-500" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg font-bold text-neutral-900 dark:text-white">
                  Telegram Settings
                </h1>
                {runtime?.installed ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {runtime.engine === 'node-mtproto'
                      ? `Built-in Node.js MTProto v${runtime.telethonVersion}`
                      : `Telethon Engine v${runtime.telethonVersion} installed`}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400 text-xs font-semibold">
                    {runtimeLoading ? 'Checking MTProto runtime...' : 'Not detected'}
                  </span>
                )}
              </div>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                Configure Telegram Telethon accounts, manage multi-phone sender rotation, inspect live dialogs, and dispatch to filtered phone contacts.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadStatusAndSessions()}
            disabled={runtimeLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${runtimeLoading ? 'animate-spin' : ''}`} />
            <span>Refresh Runtime</span>
          </button>
        </div>

        {/* System Runtime Details */}
        {runtime && (
          <div className="mt-4 pt-4 border-t border-neutral-200 dark:border-neutral-800 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-2.5 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/70 dark:border-neutral-800">
              <div className="text-[11px] text-neutral-500">
                {runtime.engine === 'node-mtproto' ? 'MTProto Runtime' : 'Python Runtime'}
              </div>
              <div className="font-mono font-semibold text-neutral-900 dark:text-white mt-0.5">
                {runtime.engine === 'node-mtproto'
                  ? runtime.pythonVersion || 'Node.js'
                  : `Python ${runtime.pythonVersion || '3.x'}`}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/70 dark:border-neutral-800">
              <div className="text-[11px] text-neutral-500">
                {runtime.engine === 'node-mtproto' ? 'MTProto Engine' : 'Telethon Package'}
              </div>
              <div className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5">
                {runtime.telethonVersion ? `v${runtime.telethonVersion}` : 'Unavailable'}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/70 dark:border-neutral-800">
              <div className="text-[11px] text-neutral-500">Crypto Dependencies</div>
              <div className="font-mono text-[11px] text-neutral-800 dark:text-neutral-200 mt-0.5 truncate">
                {runtime.engine === 'node-mtproto'
                  ? 'Node Crypto · AES-IGE · SRP 2FA'
                  : `pyaes · rsa ${runtime.packages?.rsa || 'ok'} · pyasn1 ${runtime.packages?.pyasn1 || 'ok'}`}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/70 dark:border-neutral-800">
              <div className="text-[11px] text-neutral-500">Active Sessions</div>
              <div className="font-mono font-semibold text-neutral-900 dark:text-white mt-0.5">
                {runtime.connectedCount ?? 0} / {runtime.sessionCount ?? 0} online
              </div>
            </div>
          </div>
        )}
      </div>

      {banner && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs font-medium flex items-center gap-2 ${
            banner.type === 'success'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
          }`}
        >
          {banner.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      {/* Main 2-column Grid: Session Setup + Saved Sessions / Dispatch */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Connect / Import Telethon Session */}
        <div className="lg:col-span-5 space-y-6">
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 shadow-xs">
            <div className="flex items-center justify-between gap-2 mb-4">
              <h2 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                <Plus className="w-4 h-4 text-sky-500" />
                Connect Telethon Account
              </h2>
              <div className="inline-flex rounded-lg border border-neutral-200 dark:border-neutral-700 p-0.5 bg-neutral-100 dark:bg-neutral-950 text-[11px]">
                <button
                  type="button"
                  onClick={() => setConnectMode('otp')}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                    connectMode === 'otp'
                      ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                      : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                  }`}
                >
                  Phone OTP
                </button>
                <button
                  type="button"
                  onClick={() => setConnectMode('import')}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                    connectMode === 'import'
                      ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                      : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                  }`}
                >
                  StringSession
                </button>
              </div>
            </div>

            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-500/20 bg-sky-500/5 px-3 py-2 text-[11px]">
              <span className="text-neutral-600 dark:text-neutral-300">
                Get your API ID &amp; Hash from Telegram:
              </span>
              <a
                href="https://my.telegram.org/apps"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-sky-600 dark:text-sky-400 hover:underline"
              >
                <span>my.telegram.org/apps</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>

            {connectMode === 'otp' ? (
              !otpToken ? (
                <form onSubmit={handleSendOtp} className="space-y-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                      Session Label
                    </label>
                    <input
                      type="text"
                      value={label}
                      onChange={(e) => setLabel(e.target.value)}
                      placeholder="e.g. Primary Sales Telethon"
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                      Phone Number (International E.164)
                    </label>
                    <div className="relative">
                      <Phone className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-2.5" />
                      <input
                        type="text"
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+15551234567"
                        className="w-full pl-8 pr-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                        Telegram API ID
                      </label>
                      <input
                        type="text"
                        required
                        value={apiId}
                        onChange={(e) => setApiId(e.target.value)}
                        placeholder="12345678"
                        className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                        Telegram API Hash
                      </label>
                      <input
                        type="password"
                        required
                        value={apiHash}
                        onChange={(e) => setApiHash(e.target.value)}
                        placeholder="32-char hash"
                        className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full py-2 px-4 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    {authBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                    <span>Send OTP via Telethon</span>
                  </button>
                </form>
              ) : (
                <form onSubmit={handleCompleteSignIn} className="space-y-3">
                  <div className="p-2.5 rounded-lg bg-sky-500/10 border border-sky-500/20 text-[11px] text-sky-700 dark:text-sky-300">
                    {otpDeliveryInfo}
                  </div>
                  {!requires2FA && (
                    <div>
                      <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                        Verification Code (OTP)
                      </label>
                      <input
                        type="text"
                        required
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value)}
                        placeholder="12345"
                        className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                      {requires2FA ? '2FA Cloud Password (Required)' : '2FA Cloud Password (Optional)'}
                    </label>
                    <div className="relative">
                      <Lock className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-2.5" />
                      <input
                        type="password"
                        required={requires2FA}
                        value={twoFaPassword}
                        onChange={(e) => setTwoFaPassword(e.target.value)}
                        placeholder="Telegram 2FA password"
                        className="w-full pl-8 pr-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={authBusy}
                      className="flex-1 py-2 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                    >
                      {authBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                      <span>Complete Telethon Login</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOtpToken('');
                        setPendingOtpContext(null);
                        setRequires2FA(false);
                        setOtpCode('');
                        setTwoFaPassword('');
                      }}
                      className="px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-600 dark:text-neutral-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )
            ) : (
              <form onSubmit={handleImportSession} className="space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Session Label
                  </label>
                  <input
                    type="text"
                    value={importLabel}
                    onChange={(e) => setImportLabel(e.target.value)}
                    placeholder="e.g. Backup Telethon Session"
                    className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                      API ID
                    </label>
                    <input
                      type="text"
                      required
                      value={importApiId}
                      onChange={(e) => setImportApiId(e.target.value)}
                      placeholder="12345678"
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                      App API Hash
                    </label>
                    <input
                      type="password"
                      required
                      value={importApiHash}
                      onChange={(e) => setImportApiHash(e.target.value)}
                      placeholder="32-char hash"
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                    />
                  </div>
                </div>

                {/* Inline Authentic StringSession Auto-Generator (Phone -> OTP -> 2FA) */}
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-2.5">
                  <button
                    type="button"
                    onClick={() => setShowGenerator((prev) => !prev)}
                    className="w-full flex items-center justify-between gap-2 text-left"
                  >
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      <Wand2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Auto-Generate Original StringSession (Phone → OTP → 2FA)</span>
                    </span>
                    <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                      {showGenerator ? 'Hide' : 'Open'}
                    </span>
                  </button>

                  {showGenerator && (
                    <div className="space-y-2.5 pt-1 border-t border-emerald-500/20">
                      {!genOtpToken ? (
                        <div className="space-y-2">
                          <div>
                            <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                              Phone Number (International E.164)
                            </label>
                            <div className="relative">
                              <Phone className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-2.5" />
                              <input
                                type="text"
                                value={genPhone}
                                onChange={(e) => setGenPhone(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void handleGenerateSendOtp();
                                  }
                                }}
                                placeholder="+15551234567"
                                className="w-full pl-8 pr-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs font-mono"
                              />
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={genBusy}
                            onClick={() => void handleGenerateSendOtp()}
                            className="w-full py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-60 transition-colors"
                          >
                            {genBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Send className="w-3.5 h-3.5" />
                            )}
                            <span>Send Telegram OTP</span>
                          </button>
                          <p className="text-[10px] text-neutral-500 dark:text-neutral-400">
                            Uses Telegram&apos;s real MTProto protocol ({runtime?.engine === 'python-telethon' ? 'Python Telethon' : 'Node.js MTProto'}) to generate a genuine StringSession directly into the box below.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          <div className="p-2 rounded-lg bg-sky-500/10 border border-sky-500/20 text-[11px] text-sky-700 dark:text-sky-300">
                            {genDeliveryInfo}
                          </div>
                          {!genRequires2FA && (
                            <div>
                              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                                Step 2: OTP Verification Code
                              </label>
                              <input
                                type="text"
                                value={genOtpCode}
                                onChange={(e) => setGenOtpCode(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void handleGenerateCompleteStringSession();
                                  }
                                }}
                                placeholder="12345"
                                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs font-mono"
                              />
                            </div>
                          )}
                          <div>
                            <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                              {genRequires2FA
                                ? 'Step 3: 2FA Cloud Password (Required)'
                                : '2FA Cloud Password (Only if enabled on Telegram)'}
                            </label>
                            <div className="relative">
                              <Lock className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-2.5" />
                              <input
                                type="password"
                                value={genTwoFaPassword}
                                onChange={(e) => setGenTwoFaPassword(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void handleGenerateCompleteStringSession();
                                  }
                                }}
                                placeholder="Enter Telegram 2FA password"
                                className="w-full pl-8 pr-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                              />
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={genBusy}
                              onClick={() => void handleGenerateCompleteStringSession()}
                              className="flex-1 py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-60 transition-colors"
                            >
                              {genBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <ShieldCheck className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {genRequires2FA
                                  ? 'Verify 2FA & Generate StringSession'
                                  : 'Verify OTP & Generate StringSession'}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setGenOtpToken('');
                                setGenPendingContext(null);
                                setGenRequires2FA(false);
                                setGenOtpCode('');
                                setGenTwoFaPassword('');
                                setGenDeliveryInfo('');
                              }}
                              className="px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-600 dark:text-neutral-300"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400">
                      Telethon StringSession {generatedAccount ? '(Auto-Generated)' : ''}
                    </label>
                    {importSessionString.trim() && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setHideGeneratedSession((prev) => !prev)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-neutral-200 dark:border-neutral-700 text-[10px] font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                        >
                          {hideGeneratedSession ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                          <span>{hideGeneratedSession ? 'Show' : 'Hide'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCopyGeneratedSession()}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-neutral-200 dark:border-neutral-700 text-[10px] font-semibold text-sky-600 dark:text-sky-400 hover:bg-sky-500/10"
                        >
                          {copiedGenerated ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedGenerated ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                  {hideGeneratedSession && importSessionString.trim() ? (
                    <div className="w-full px-3 py-2.5 rounded-lg border border-emerald-500/35 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono text-neutral-700 dark:text-neutral-200 flex items-center justify-between gap-2">
                      <span className="truncate">
                        {importSessionString.slice(0, 12)}••••••••••••••••••••••••{importSessionString.slice(-8)}
                      </span>
                      <span className="text-[10px] text-emerald-600 dark:text-emerald-400 shrink-0">
                        {importSessionString.length} chars
                      </span>
                    </div>
                  ) : (
                    <textarea
                      rows={3}
                      required
                      value={importSessionString}
                      onChange={(e) => {
                        setImportSessionString(e.target.value);
                        if (generatedAccount) setGeneratedAccount(null);
                      }}
                      placeholder="1BVtsOHoBu..."
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                    />
                  )}
                </div>
                {generatedAccount && (
                  <div className="p-2.5 rounded-lg text-[11px] border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                    Authenticated as <strong>{generatedAccount.firstName} {generatedAccount.lastName || ''}</strong>
                    {generatedAccount.username ? ` (@${generatedAccount.username})` : ''} · {generatedAccount.phone}
                    {' '}— click <strong>Verify &amp; Save Session</strong> below to save.
                  </div>
                )}
                {inspectResult && (
                  <div
                    className={`p-2.5 rounded-lg text-[11px] font-mono border ${
                      inspectResult.valid
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
                    }`}
                  >
                    {inspectResult.valid
                      ? `Valid StringSession · DC ${inspectResult.dcId ?? '—'}${inspectResult.serverAddress ? ` (${inspectResult.serverAddress}:${inspectResult.port ?? 443})` : ''}`
                      : inspectResult.error}
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleInspectSession()}
                    disabled={!importSessionString.trim()}
                    className="px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50"
                  >
                    Inspect
                  </button>
                  <button
                    type="submit"
                    disabled={authBusy || !importSessionString.trim()}
                    className={`flex-1 py-2 px-4 rounded-lg text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-60 transition-colors ${
                      generatedAccount
                        ? 'bg-emerald-600 hover:bg-emerald-500'
                        : 'bg-sky-600 hover:bg-sky-500'
                    }`}
                  >
                    {authBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
                    <span>Verify &amp; Save Session</span>
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Saved Telethon Sessions */}
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 shadow-xs">
            <h2 className="text-sm font-bold text-neutral-900 dark:text-white mb-3 flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-500" />
              Saved Telethon Sessions ({sessions.length})
            </h2>
            {sessions.length === 0 ? (
              <p className="text-xs text-neutral-500 dark:text-neutral-400 py-4 text-center">
                No Telethon sessions connected yet. Sign in with Phone OTP or import a Telethon StringSession above.
              </p>
            ) : (
              <div className="space-y-2.5">
                {sessions.map((s) => {
                  const selected = s.id === selectedSessionId;
                  const checkedForDispatch = selectedSessionIds.includes(s.id);
                  return (
                    <div
                      key={s.id}
                      onClick={() => setSelectedSessionId(s.id)}
                      className={`p-3 rounded-lg border cursor-pointer transition-colors ${
                        selected
                          ? 'border-sky-500 bg-sky-500/5'
                          : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-950'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checkedForDispatch}
                            onChange={() => toggleSenderSessionSelection(s.id)}
                            onClick={(e) => e.stopPropagation()}
                            title="Include phone number in multi-phone Telethon dispatch"
                            className="mt-0.5 rounded border-neutral-300 text-sky-600 focus:ring-sky-500"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                                {s.label}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                  s.isConnected
                                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                    : 'bg-red-500/15 text-red-600 dark:text-red-400'
                                }`}
                              >
                                {s.isConnected ? 'Online' : 'Offline'}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400 mt-0.5">
                              {s.phone || 'Unknown'} · DC {s.dcId ?? '—'}
                              {s.account?.username ? ` · @${s.account.username}` : ''}
                            </div>
                            {s.lastError && (
                              <div className="text-[10px] text-red-500 mt-1 truncate">{s.lastError}</div>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => void handleVerifySession(s.id)}
                            title="Verify live connection"
                            className="p-1.5 rounded hover:bg-neutral-200/70 dark:hover:bg-neutral-800 text-neutral-600 dark:text-neutral-300"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${verifyingId === s.id ? 'animate-spin text-sky-500' : ''}`}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleFetchDialogs(s.id)}
                            title="Load recent Telegram dialogs"
                            className="p-1.5 rounded hover:bg-neutral-200/70 dark:hover:bg-neutral-800 text-neutral-600 dark:text-neutral-300"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void (async () => {
                                try {
                                  const { ok, data } = await safeFetchJson('/api/connections/test-message', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({
                                      channelType: 'telethon',
                                      id: s.id,
                                      target: 'me',
                                      message: `Telepluse CRM live test from session "${s.label}".`,
                                    }),
                                  });
                                  if (!ok || !data.success) {
                                    throw new Error(data.error || 'Live test message failed.');
                                  }
                                  setBanner({
                                    type: 'success',
                                    text: data.detail || `Live test message sent to Saved Messages on "${s.label}".`,
                                  });
                                } catch (err: any) {
                                  setBanner({
                                    type: 'error',
                                    text: err?.message || 'Live test message failed.',
                                  });
                                }
                              })();
                            }}
                            title="Send live test message to Saved Messages (me)"
                            className="p-1.5 rounded hover:bg-sky-500/15 text-sky-600 dark:text-sky-400"
                          >
                            <Send className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleExportSession(s.id)}
                            title="Copy Telethon StringSession"
                            className="p-1.5 rounded hover:bg-neutral-200/70 dark:hover:bg-neutral-800 text-neutral-600 dark:text-neutral-300"
                          >
                            {copiedId === s.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteSession(s.id)}
                            title="Delete session"
                            className="p-1.5 rounded hover:bg-red-500/10 text-neutral-500 hover:text-red-500"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right: Telethon Dispatch Console & Dialogs Inspector */}
        <div className="lg:col-span-7 space-y-6">
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h2 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                <Send className="w-4 h-4 text-sky-500" />
                Telethon Message Dispatch
              </h2>
              <div className="inline-flex rounded-lg border border-neutral-200 dark:border-neutral-700 p-0.5 bg-neutral-100 dark:bg-neutral-950 text-[11px]">
                <button
                  type="button"
                  onClick={() => setDispatchMode('phone_import')}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                    dispatchMode === 'phone_import'
                      ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                      : 'text-neutral-500'
                  }`}
                >
                  Phone Import &amp; Send
                </button>
                <button
                  type="button"
                  onClick={() => setDispatchMode('single')}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                    dispatchMode === 'single'
                      ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                      : 'text-neutral-500'
                  }`}
                >
                  Single Target
                </button>
                <button
                  type="button"
                  onClick={() => setDispatchMode('bulk')}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                    dispatchMode === 'bulk'
                      ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                      : 'text-neutral-500'
                  }`}
                >
                  Bulk Batch
                </button>
              </div>
            </div>

            <form onSubmit={handleSendDispatch} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  {dispatchMode === 'phone_import' ? (
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-400">
                          Sender Phone Numbers ({selectedSessionIds.length} selected)
                        </label>
                        {sessions.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const onlineIds = sessions.filter((s) => s.isConnected).map((s) => s.id);
                              const allPool = onlineIds.length > 0 ? onlineIds : sessions.map((s) => s.id);
                              setSelectedSessionIds((prev) =>
                                prev.length === allPool.length ? [] : allPool
                              );
                            }}
                            className="text-[10px] font-semibold text-sky-600 dark:text-sky-400 hover:underline"
                          >
                            Toggle All Online
                          </button>
                        )}
                      </div>
                      <div className="max-h-24 overflow-y-auto rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 p-2 space-y-1">
                        {sessions.length === 0 ? (
                          <span className="text-[11px] text-neutral-400">No Telethon accounts connected.</span>
                        ) : (
                          sessions.map((s) => (
                            <label
                              key={s.id}
                              className="flex items-center justify-between gap-2 text-[11px] cursor-pointer hover:bg-neutral-100 dark:hover:bg-neutral-900 px-1.5 py-0.5 rounded"
                            >
                              <span className="flex items-center gap-2 truncate">
                                <input
                                  type="checkbox"
                                  checked={selectedSessionIds.includes(s.id)}
                                  onChange={() => toggleSenderSessionSelection(s.id)}
                                  className="rounded border-neutral-300 text-sky-600 focus:ring-sky-500"
                                />
                                <span className="font-mono font-medium text-neutral-800 dark:text-neutral-200">
                                  {s.phone || s.label}
                                </span>
                                <span className="text-neutral-500 truncate">({s.label})</span>
                              </span>
                              <span
                                className={`text-[10px] font-semibold ${
                                  s.isConnected ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'
                                }`}
                              >
                                {s.isConnected ? 'Online' : 'Offline'}
                              </span>
                            </label>
                          ))
                        )}
                      </div>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                        Active Telethon Session
                      </label>
                      <select
                        value={selectedSessionId}
                        onChange={(e) => setSelectedSessionId(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                      >
                        <option value="">Select Telethon session...</option>
                        {sessions.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label} ({s.phone})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                      Parse Mode
                    </label>
                    <select
                      value={parseMode}
                      onChange={(e) => setParseMode(e.target.value as 'plain' | 'html' | 'md')}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                    >
                      <option value="plain">Plain Text</option>
                      <option value="html">HTML</option>
                      <option value="md">Markdown</option>
                    </select>
                  </div>
                  {dispatchMode === 'bulk' && (
                    <div>
                      <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                        Delay (sec)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min="0.5"
                        max="30"
                        value={delaySeconds}
                        onChange={(e) => setDelaySeconds(Number(e.target.value) || 1.5)}
                        className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                      />
                    </div>
                  )}
                  {dispatchMode === 'phone_import' && (
                    <div>
                      <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                        Random Delay (s)
                      </label>
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          step="0.5"
                          min="0.5"
                          max="60"
                          value={minDelaySeconds}
                          onChange={(e) => setMinDelaySeconds(Number(e.target.value) || 4)}
                          className="w-full px-2 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                          title="Min random delay seconds"
                        />
                        <span className="text-neutral-400">-</span>
                        <input
                          type="number"
                          step="0.5"
                          min="0.5"
                          max="60"
                          value={maxDelaySeconds}
                          onChange={(e) => setMaxDelaySeconds(Number(e.target.value) || 8)}
                          className="w-full px-2 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                          title="Max random delay seconds"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {(dispatchMode === 'phone_import' || dispatchMode === 'bulk') && (
                <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-bold text-neutral-800 dark:text-neutral-200">
                        Target Contact List ({selectedTargetIds.length} selected / {queuedTargets.length} total)
                      </span>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setShowCrmPicker((prev) => !prev)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[10px] font-semibold transition-colors ${
                          showCrmPicker
                            ? 'border-sky-500 bg-sky-600 text-white'
                            : 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-500/20'
                        }`}
                      >
                        <Users className="w-3 h-3" />
                        <span>Select from Contact Management ({contacts.length})</span>
                        {showCrmPicker ? (
                          <ChevronUp className="w-3 h-3" />
                        ) : (
                          <ChevronDown className="w-3 h-3" />
                        )}
                      </button>

                      {queuedTargets.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedTargetIds(
                                selectedTargetIds.length === queuedTargets.length
                                  ? []
                                  : queuedTargets.map((t) => t.id)
                              )
                            }
                            className="px-2 py-0.5 rounded border border-sky-500/30 bg-sky-500/10 text-[10px] font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-500/20"
                          >
                            {selectedTargetIds.length === queuedTargets.length ? 'Deselect All' : 'Select All'}
                          </button>
                          {selectedTargetIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                const removeSet = new Set(selectedTargetIds);
                                setQueuedTargets((prev) => prev.filter((t) => !removeSet.has(t.id)));
                                setSelectedTargetIds([]);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-500/10 text-red-600 dark:text-red-400 text-[10px] font-semibold hover:bg-red-500/20"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Delete Selected ({selectedTargetIds.length})</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setQueuedTargets([]);
                              setSelectedTargetIds([]);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-red-500/30 text-[10px] font-semibold text-red-600 dark:text-red-400 hover:bg-red-500/10"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Delete Contact List</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Contact Management List & Contact Picker */}
                  {showCrmPicker && (
                    <div className="rounded-lg border border-sky-500/30 bg-white dark:bg-neutral-900 p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                          <Users className="w-3.5 h-3.5 text-sky-500" />
                          Contact Management Selector ({filteredCrmContacts.length} shown of {contacts.length})
                        </span>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            disabled={filteredCrmContacts.length === 0}
                            onClick={() => {
                              const visibleIds = filteredCrmContacts.map((c) => c.id);
                              const allVisibleChecked =
                                visibleIds.length > 0 &&
                                visibleIds.every((id) => crmSelectedContactIds.includes(id));
                              if (allVisibleChecked) {
                                const visibleSet = new Set(visibleIds);
                                setCrmSelectedContactIds((prev) =>
                                  prev.filter((id) => !visibleSet.has(id))
                                );
                              } else {
                                setCrmSelectedContactIds((prev) =>
                                  Array.from(new Set([...prev, ...visibleIds]))
                                );
                              }
                            }}
                            className="px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 text-[10px] font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
                          >
                            {filteredCrmContacts.length > 0 &&
                            filteredCrmContacts.every((c) => crmSelectedContactIds.includes(c.id))
                              ? 'Uncheck All Shown'
                              : `Select All (${filteredCrmContacts.length})`}
                          </button>
                          <button
                            type="button"
                            disabled={filteredCrmContacts.length === 0}
                            onClick={() => {
                              const listLabel = crmListFilter.startsWith('group:')
                                ? crmListFilter.slice('group:'.length)
                                : crmListFilter.startsWith('audience:')
                                ? audienceLists.find((a) => `audience:${a.id}` === crmListFilter)?.name
                                : 'Contact Management';
                              addCrmContactsToQueue(filteredCrmContacts, listLabel);
                            }}
                            className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-[10px] font-semibold"
                          >
                            Add Entire List ({filteredCrmContacts.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowCrmPicker(false)}
                            title="Close Contact Management picker"
                            className="p-1 rounded text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <select
                          value={crmListFilter}
                          onChange={(e) => setCrmListFilter(e.target.value)}
                          className="px-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                        >
                          <option value="all">All Contact Management ({contacts.length})</option>
                          {savedCrmGroupNames.map((grp) => {
                            const count = contacts.filter(
                              (c) => c.group === grp || (Array.isArray(c.tags) && c.tags.includes(grp))
                            ).length;
                            return (
                              <option key={`grp:${grp}`} value={`group:${grp}`}>
                                Group: {grp} ({count})
                              </option>
                            );
                          })}
                          {audienceLists.map((aud) => (
                            <option key={`aud:${aud.id}`} value={`audience:${aud.id}`}>
                              Audience List: {aud.name} ({aud.contactIds.length})
                            </option>
                          ))}
                        </select>

                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-2" />
                          <input
                            type="text"
                            value={crmSearch}
                            onChange={(e) => setCrmSearch(e.target.value)}
                            placeholder="Search name, phone, @username..."
                            className="w-full pl-8 pr-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        <button
                          type="button"
                          onClick={() => setCrmTelegramFilter('all')}
                          className={`px-2 py-0.5 rounded border font-semibold ${
                            crmTelegramFilter === 'all'
                              ? 'border-sky-500 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                              : 'border-neutral-200 dark:border-neutral-700 text-neutral-500'
                          }`}
                        >
                          All Contacts
                        </button>
                        <button
                          type="button"
                          onClick={() => setCrmTelegramFilter('has_telegram')}
                          className={`px-2 py-0.5 rounded border font-semibold ${
                            crmTelegramFilter === 'has_telegram'
                              ? 'border-sky-500 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                              : 'border-neutral-200 dark:border-neutral-700 text-neutral-500'
                          }`}
                        >
                          Has Telegram
                        </button>
                        <button
                          type="button"
                          onClick={() => setCrmTelegramFilter('with_username')}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-semibold ${
                            crmTelegramFilter === 'with_username'
                              ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'border-neutral-200 dark:border-neutral-700 text-neutral-500'
                          }`}
                        >
                          <AtSign className="w-2.5 h-2.5" />
                          <span>With @Username</span>
                        </button>
                      </div>

                      {filteredCrmContacts.length === 0 ? (
                        <p className="text-[11px] text-neutral-500 dark:text-neutral-400 py-3 text-center">
                          {contacts.length === 0
                            ? 'No contacts found in Contact Management yet. Import or add contacts in Contact Management first.'
                            : 'No contacts match the selected Contact Management list or search filter.'}
                        </p>
                      ) : (
                        <div className="max-h-56 overflow-y-auto divide-y divide-neutral-200/70 dark:divide-neutral-800 rounded-md border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950">
                          {filteredCrmContacts.map((c) => {
                            const checked = crmSelectedContactIds.includes(c.id);
                            return (
                              <label
                                key={c.id}
                                className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs cursor-pointer hover:bg-neutral-100 dark:hover:bg-neutral-900"
                              >
                                <span className="flex items-center gap-2 min-w-0 flex-1">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      if (e.target.checked) {
                                        setCrmSelectedContactIds((prev) =>
                                          prev.includes(c.id) ? prev : [...prev, c.id]
                                        );
                                      } else {
                                        setCrmSelectedContactIds((prev) =>
                                          prev.filter((id) => id !== c.id)
                                        );
                                      }
                                    }}
                                    className="rounded border-neutral-300 text-sky-600 focus:ring-sky-500"
                                  />
                                  <span className="font-semibold text-neutral-900 dark:text-white truncate">
                                    {c.name || 'Unnamed'}
                                  </span>
                                  <span className="font-mono text-[11px] text-neutral-600 dark:text-neutral-300 truncate">
                                    {c.phoneNumber}
                                  </span>
                                  {c.telegramUsername && (
                                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 truncate">
                                      @{c.telegramUsername.replace(/^@+/, '')}
                                    </span>
                                  )}
                                </span>
                                <span className="flex items-center gap-1.5 shrink-0">
                                  {c.group && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-neutral-200/70 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
                                      {c.group}
                                    </span>
                                  )}
                                  <span
                                    className={`text-[10px] font-semibold ${
                                      c.hasTelegram
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-neutral-400'
                                    }`}
                                  >
                                    {c.hasTelegram ? 'TG' : 'Unverified'}
                                  </span>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                          {crmSelectedContactIds.length} contact(s) checked from Contact Management
                        </span>
                        <div className="flex items-center gap-2">
                          {crmSelectedContactIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setCrmSelectedContactIds([])}
                              className="px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 text-[11px] font-medium text-neutral-600 dark:text-neutral-300"
                            >
                              Clear
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={crmSelectedContactIds.length === 0}
                            onClick={() => {
                              const picked = contacts.filter((c) =>
                                crmSelectedContactIds.includes(c.id)
                              );
                              addCrmContactsToQueue(picked);
                              setCrmSelectedContactIds([]);
                              setShowCrmPicker(false);
                            }}
                            className="px-3 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Add Selected ({crmSelectedContactIds.length}) to Target List</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={quickTargetInput}
                      onChange={(e) => setQuickTargetInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddQuickTargetsToQueue();
                        }
                      }}
                      placeholder="Quick add phone or @username (+8801..., Name, @username)"
                      className="flex-1 px-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-mono"
                    />
                    <button
                      type="button"
                      onClick={handleAddQuickTargetsToQueue}
                      disabled={!quickTargetInput.trim()}
                      className="px-2.5 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add</span>
                    </button>
                  </div>

                  {queuedTargets.length === 0 ? (
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400 py-2">
                      No contacts queued yet. Click <strong>Select from Contact Management</strong> above, import from <strong>Phone Filter &amp; Telegram Checker</strong> / <strong>Channel &amp; Group Scraper</strong>, or add one manually.
                    </p>
                  ) : (
                    <div className="max-h-52 overflow-y-auto divide-y divide-neutral-200/70 dark:divide-neutral-800 rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
                      {queuedTargets.map((item) => {
                        const checked = selectedTargetIds.includes(item.id);
                        return (
                          <div
                            key={item.id}
                            className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs hover:bg-neutral-50 dark:hover:bg-neutral-950"
                          >
                            <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedTargetIds((prev) =>
                                      prev.includes(item.id) ? prev : [...prev, item.id]
                                    );
                                  } else {
                                    setSelectedTargetIds((prev) => prev.filter((id) => id !== item.id));
                                  }
                                }}
                                className="rounded border-neutral-300 text-sky-600 focus:ring-sky-500"
                              />
                              <span className="font-mono font-medium text-neutral-900 dark:text-white truncate">
                                {item.phone}
                              </span>
                              {item.firstName && (
                                <span className="text-neutral-600 dark:text-neutral-300 truncate">
                                  {item.firstName}
                                </span>
                              )}
                              {item.username ? (
                                <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 truncate">
                                  @{item.username.replace(/^@+/, '')}
                                </span>
                              ) : (
                                <span className="text-[10px] text-amber-500 shrink-0">No @username</span>
                              )}
                              {item.source && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-500 shrink-0">
                                  {item.source}
                                </span>
                              )}
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setQueuedTargets((prev) => prev.filter((t) => t.id !== item.id));
                                setSelectedTargetIds((prev) => prev.filter((id) => id !== item.id));
                              }}
                              title="Delete contact"
                              className="p-1 rounded text-neutral-400 hover:text-red-500 hover:bg-red-500/10"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {dispatchMode === 'phone_import' ? (
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-400">
                      {selectedTargetIds.length > 0
                        ? `Manual Fallback Input (${selectedTargetIds.length} checked contact(s) above will be used)`
                        : 'Recipients (phone, first_name, optional @username — or direct @username)'}
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowCrmPicker(true)}
                      className="text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline inline-flex items-center gap-1"
                    >
                      <Users className="w-3 h-3" />
                      <span>Browse Contact Management ({contacts.length})</span>
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    required={selectedTargetIds.length === 0}
                    value={phoneRecipientsInput}
                    onChange={(e) => setPhoneRecipientsInput(e.target.value)}
                    placeholder={'+8801XXXXXXXXX, TestUser1, @optional_username\n+15550100001, Alice'}
                    className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                  />
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1">
                    Rotates across selected sender phone numbers. Tries session cache → <code className="font-mono">ResolvePhone</code> → <code className="font-mono">ImportContacts</code> → <code className="font-mono">@username</code> fallback.
                  </p>
                </div>
              ) : dispatchMode === 'single' ? (
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Target (@username, +phone, or numeric chat ID)
                  </label>
                  <input
                    type="text"
                    required
                    value={targetInput}
                    onChange={(e) => setTargetInput(e.target.value)}
                    placeholder="@username or +15551234567 or me"
                    className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    {selectedTargetIds.length > 0
                      ? `Manual Fallback Targets (${selectedTargetIds.length} checked contact(s) above will be used)`
                      : 'Targets (one @username, phone, or ID per line — max 100 per batch)'}
                  </label>
                  <textarea
                    rows={3}
                    required={selectedTargetIds.length === 0}
                    value={bulkTargetsInput}
                    onChange={(e) => setBulkTargetsInput(e.target.value)}
                    placeholder={'@alice\n+15551234567\nme'}
                    className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                  />
                </div>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                  {dispatchMode === 'phone_import'
                    ? 'Message Template (supports {first_name}, {last_name}, {phone})'
                    : 'Message Text'}
                </label>
                <textarea
                  rows={4}
                  required
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                  placeholder="Enter message to dispatch via Python Telethon..."
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {dispatchMode === 'phone_import' && (
                  <button
                    type="button"
                    disabled={sendBusy || (selectedSessionIds.length === 0 && !selectedSessionId)}
                    onClick={() => void runPhoneImportDispatch(true)}
                    className="px-4 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50"
                  >
                    <Users className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Resolve Active Phones Only</span>
                  </button>
                )}
                <button
                  type="submit"
                  disabled={
                    sendBusy ||
                    (dispatchMode === 'phone_import'
                      ? selectedSessionIds.length === 0 && !selectedSessionId
                      : !selectedSessionId)
                  }
                  className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50"
                >
                  {sendBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  <span>
                    {dispatchMode === 'phone_import'
                      ? selectedTargetIds.length > 0
                        ? `Send to ${selectedTargetIds.length} Selected Contact(s)`
                        : 'Resolve & Send via Telethon'
                      : dispatchMode === 'single'
                      ? 'Send via Telethon'
                      : selectedTargetIds.length > 0
                      ? `Run Bulk Batch (${selectedTargetIds.length} Selected)`
                      : 'Run Telethon Bulk Batch'}
                  </span>
                </button>
              </div>
            </form>

            {dispatchResult && (
              <div className="mt-4 rounded-lg bg-neutral-950 text-neutral-200 p-3 text-[11px] font-mono overflow-x-auto max-h-56 space-y-1">
                {Array.isArray(dispatchResult.results) &&
                dispatchResult.results.some((r: any) => typeof r?.log === 'string') ? (
                  dispatchResult.results.map((r: any, i: number) => (
                    <div
                      key={i}
                      className={
                        r.status === 'SENT' || r.status === 'ACTIVE'
                          ? 'text-emerald-400'
                          : r.status === 'SKIP'
                          ? 'text-amber-300'
                          : 'text-red-400'
                      }
                    >
                      {r.log}
                    </div>
                  ))
                ) : (
                  <pre>{JSON.stringify(dispatchResult, null, 2)}</pre>
                )}
              </div>
            )}
          </div>

          {/* Live Dialogs Inspector */}
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 shadow-xs">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                <Users className="w-4 h-4 text-sky-500" />
                Telethon Dialogs Inspector
              </h2>
              <button
                type="button"
                disabled={!selectedSessionId || dialogsLoading}
                onClick={() => void handleFetchDialogs(selectedSessionId)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${dialogsLoading ? 'animate-spin' : ''}`} />
                <span>Load Dialogs</span>
              </button>
            </div>

            {dialogs.length === 0 ? (
              <p className="text-xs text-neutral-500 dark:text-neutral-400 py-4 text-center">
                Select an online Telethon session and click Load Dialogs to inspect chats, groups, and channels.
              </p>
            ) : (
              <div className="divide-y divide-neutral-200 dark:divide-neutral-800 max-h-72 overflow-y-auto">
                {dialogs.map((d) => (
                  <div key={d.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-neutral-900 dark:text-white truncate">{d.name}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-500 font-mono">
                          {d.isChannel ? 'Channel' : d.isGroup ? 'Group' : 'User'}
                        </span>
                        {d.username && (
                          <span className="text-[11px] font-mono text-sky-500">@{d.username}</span>
                        )}
                      </div>
                      {d.lastMessage && (
                        <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                          {d.lastMessage}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDispatchMode('single');
                        setTargetInput(d.username ? `@${d.username}` : d.id);
                      }}
                      className="px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 text-[11px] font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0"
                    >
                      Target
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
