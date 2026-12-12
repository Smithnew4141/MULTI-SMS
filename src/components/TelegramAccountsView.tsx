import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Activity,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  Lock,
  Phone,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Send,
  Server,
  ShieldCheck,
  Smartphone,
  ToggleLeft,
  ToggleRight,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { MtprotoServerConfig, ProxyConfig, UserbotSession } from '../types';
import {
  COUNTRY_DIAL_CODES,
  getSavedDefaultCountryCode,
  normalizePhoneNumber,
  saveDefaultCountryCode,
  sendUserbotTestMessage,
} from '../services/telegramService';

interface TelegramAccountsViewProps {
  authToken?: string | null;
  userbotSessions: UserbotSession[];
  onUpsertUserbot: (session: UserbotSession) => void;
  onBulkUpsertUserbots: (sessions: UserbotSession[]) => void;
  onDeleteUserbot: (sessionId: string) => void;
}

type WorkflowStep = 1 | 2 | 3 | 4 | 5 | 6;
type AccountFilter = 'all' | 'active' | 'inactive' | 'pending';
type Step1Mode = 'phone' | 'qr';

const WORKFLOW_STEPS: Array<{ step: WorkflowStep; label: string }> = [
  { step: 1, label: 'Phone Number or QR Code' },
  { step: 2, label: 'App API ID' },
  { step: 3, label: 'App API Hash' },
  { step: 4, label: 'OTP' },
  { step: 5, label: 'Two-Step Verification' },
  { step: 6, label: 'Account Status' },
];

const EMPTY_PROXY: ProxyConfig = {
  enabled: false,
  type: 'socks5',
  host: '',
  port: 1080,
  username: '',
  password: '',
};

const PROD_MTPROTO_PRESET: MtprotoServerConfig = {
  mode: 'production',
  dcId: 2,
  serverAddress: '149.154.167.50',
  port: 443,
  publicKey: '',
};

const TEST_MTPROTO_PRESET: MtprotoServerConfig = {
  mode: 'test',
  dcId: 2,
  serverAddress: '149.154.167.40',
  port: 443,
  publicKey: '',
};

function formatOtpErrorHint(rawError: string): string {
  const msg = String(rawError || '').trim();
  if (!msg) return 'Failed to request Telegram OTP.';
  if (/PHONE_NUMBER_INVALID/i.test(msg)) {
    return `${msg} — Verify the country dial code and local/international number.`;
  }
  if (/API_ID_PUBLISHED_FLOOD|API_ID_INVALID/i.test(msg)) {
    return `${msg} — Use a dedicated App API ID & Hash created at my.telegram.org.`;
  }
  if (/SEND_CODE_UNAVAILABLE/i.test(msg)) {
    return `${msg} — Telegram requires completing verification in the active app or trying QR Code Login in Step 1.`;
  }
  if (/FLOOD_WAIT/i.test(msg)) {
    return `${msg} — Telegram rate limit active; wait before requesting another code or switch to QR Code Login.`;
  }
  return msg;
}

export const TelegramAccountsView: React.FC<TelegramAccountsViewProps> = ({
  authToken,
  userbotSessions,
  onUpsertUserbot,
  onBulkUpsertUserbots,
  onDeleteUserbot,
}) => {
  const [poolSocksProxies, setPoolSocksProxies] = useState<
    Array<{ id: string; label: string; host: string; port: number; username?: string; password?: string; countryCode: string; status: string }>
  >([]);
  // Wizard & drawer state
  const [wizardOpen, setWizardOpen] = useState<boolean>(userbotSessions.length === 0);
  const [currentStep, setCurrentStep] = useState<WorkflowStep>(1);
  const [step1Mode, setStep1Mode] = useState<Step1Mode>('phone');
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [defaultCountryCode, setDefaultCountryCode] = useState<string>(() =>
    getSavedDefaultCountryCode()
  );

  // Step 1: Phone Number or QR Code (+ Proxy + MTProto Server Config)
  const [phone, setPhone] = useState('');
  const [label, setLabel] = useState('');
  const [dailyLimit, setDailyLimit] = useState(50);
  const [proxy, setProxy] = useState<ProxyConfig>(EMPTY_PROXY);
  const [mtprotoServer, setMtprotoServer] = useState<MtprotoServerConfig>(PROD_MTPROTO_PRESET);
  const [showServerSection, setShowServerSection] = useState<boolean>(false);

  // Step 1 (QR Mode): QR Code Auth
  const [qrSessionId, setQrSessionId] = useState<string | null>(null);
  const [qrImageUrl, setQrImageUrl] = useState<string>('');
  const [qrRawUrl, setQrRawUrl] = useState<string>('');
  const [qrExpiresAt, setQrExpiresAt] = useState<number>(0);
  const [qrCountdown, setQrCountdown] = useState<number>(0);
  const [qrLoading, setQrLoading] = useState<boolean>(false);
  const [qrStatusText, setQrStatusText] = useState<string>('');
  const [qrAuthorized, setQrAuthorized] = useState<boolean>(false);
  const [qrRequires2FA, setQrRequires2FA] = useState<boolean>(false);

  // Step 2 & 3: Unique App API ID & App API Hash
  const [apiId, setApiId] = useState<string>('');
  const [apiHash, setApiHash] = useState<string>('');
  const [showApiHash, setShowApiHash] = useState<boolean>(false);
  const [existingHasHash, setExistingHasHash] = useState<boolean>(false);
  const [needsApiPrompt, setNeedsApiPrompt] = useState<boolean>(false);

  // Step 4: OTP
  const [otpSent, setOtpSent] = useState<boolean>(false);
  const [otpLoading, setOtpLoading] = useState<boolean>(false);
  const [otpCode, setOtpCode] = useState<string>('');
  const [otpDeliveryChannel, setOtpDeliveryChannel] = useState<string>('');
  const [otpResendTimer, setOtpResendTimer] = useState<number>(0);
  const [otpAuthorized, setOtpAuthorized] = useState<boolean>(false);
  const [otpRequires2FA, setOtpRequires2FA] = useState<boolean>(false);

  // Step 5: Two-Step Verification
  const [twoFaPassword, setTwoFaPassword] = useState<string>('');
  const [showTwoFaPassword, setShowTwoFaPassword] = useState<boolean>(false);
  const [twoFaVerified, setTwoFaVerified] = useState<boolean>(false);
  const [twoFaLoading, setTwoFaLoading] = useState<boolean>(false);

  // Step 6: Account Status (Active / Inactive)
  const [desiredStatus, setDesiredStatus] = useState<'active' | 'inactive'>('active');
  const [savingSlot, setSavingSlot] = useState<boolean>(false);

  // Feedback banner
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  // Fleet Table Controls (500+ accounts support)
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<AccountFilter>('all');
  const [pageSize, setPageSize] = useState<number>(50);
  const [pageIndex, setPageIndex] = useState<number>(0);
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Bulk Import Modal (500+ accounts)
  const [bulkOpen, setBulkOpen] = useState<boolean>(false);
  const [bulkText, setBulkText] = useState<string>('');
  const [bulkDefaultStatus, setBulkDefaultStatus] = useState<'inactive' | 'active'>('inactive');
  const [bulkLoading, setBulkLoading] = useState<boolean>(false);
  const [bulkResult, setBulkResult] = useState<{
    createdCount: number;
    updatedCount: number;
    skippedCount: number;
    errors: Array<{ index: number; phone: string; error: string }>;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Per-Account Live Test Text Message Module
  const [testPanelOpen, setTestPanelOpen] = useState<boolean>(false);
  const [testSessionId, setTestSessionId] = useState<string>('');
  const [testTarget, setTestTarget] = useState<string>('');
  const [testMessage, setTestMessage] = useState<string>(
    'Hello from TelePulse! This is a live MTProto connectivity & delivery test.'
  );
  const [testSending, setTestSending] = useState<boolean>(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    sessionLabel?: string;
    target?: string;
    telegramUid?: string;
    telegramUsername?: string;
    latencyMs?: number;
    dcId?: number | null;
    serverAddress?: string;
    error?: string;
  } | null>(null);

  useEffect(() => {
    if (!testSessionId && userbotSessions.length > 0) {
      const preferred =
        userbotSessions.find((u) => u.isConnected && u.healthStatus === 'active') || userbotSessions[0];
      if (preferred) setTestSessionId(preferred.id);
    }
  }, [testSessionId, userbotSessions]);

  useEffect(() => {
    if (!proxy.enabled || !authToken) return;
    let cancelled = false;
    fetch('/api/proxies/pool', {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((res) => res.json().catch(() => null))
      .then((data) => {
        if (cancelled || !Array.isArray(data?.proxies)) return;
        const socks = data.proxies.filter(
          (p: { protocol?: string }) => p.protocol === 'socks5' || p.protocol === 'socks4'
        );
        setPoolSocksProxies(socks);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [proxy.enabled, authToken]);

  // Stats
  const stats = useMemo(() => {
    const total = userbotSessions.length;
    const active = userbotSessions.filter(
      (u) => u.isConnected && u.healthStatus === 'active'
    ).length;
    const inactive = userbotSessions.filter(
      (u) => !u.isConnected || u.healthStatus === 'disconnected'
    ).length;
    const verified = userbotSessions.filter(
      (u) => u.hasSession || Boolean(u.sessionString)
    ).length;
    const uniqueApiIds = new Set(
      userbotSessions.map((u) => String(u.apiId || '').trim()).filter(Boolean)
    ).size;
    return { total, active, inactive, verified, uniqueApiIds };
  }, [userbotSessions]);

  const apiIdUsageCount = useMemo(() => {
    const clean = apiId.trim();
    if (!clean) return 0;
    return userbotSessions.filter(
      (u) => u.id !== editingSessionId && String(u.apiId || '').trim() === clean
    ).length;
  }, [apiId, editingSessionId, userbotSessions]);

  // Render QR code PNG data URL whenever qrRawUrl changes
  useEffect(() => {
    let active = true;
    if (!qrRawUrl) {
      setQrImageUrl('');
      return;
    }
    QRCode.toDataURL(qrRawUrl, {
      width: 224,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setQrImageUrl(url);
      })
      .catch(() => {
        if (active) setQrImageUrl('');
      });
    return () => {
      active = false;
    };
  }, [qrRawUrl]);

  // Countdown ticker for QR expiry and OTP SMS resend
  useEffect(() => {
    const timer = setInterval(() => {
      if (qrExpiresAt > 0) {
        setQrCountdown(Math.max(0, Math.ceil((qrExpiresAt - Date.now()) / 1000)));
      } else {
        setQrCountdown(0);
      }
      setOtpResendTimer((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [qrExpiresAt]);

  // Poll QR scan status every 2.5s while pending
  useEffect(() => {
    if (!qrSessionId || qrAuthorized || qrRequires2FA) return;
    const poll = setInterval(async () => {
      try {
        const res = await fetch(`/api/userbots/qr/status/${encodeURIComponent(qrSessionId)}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok && data?.status === 'expired') {
          setQrSessionId(null);
          setQrRawUrl('');
          setQrStatusText('QR token expired. Click Generate QR Code to refresh.');
          return;
        }
        if (data?.status === 'pending' && data?.qrUrl) {
          if (data.qrUrl !== qrRawUrl) setQrRawUrl(data.qrUrl);
          if (data.expiresAt) setQrExpiresAt(data.expiresAt);
          return;
        }
        if (data?.status === 'requires_2fa' || data?.requires2FA) {
          setQrRequires2FA(true);
          setQrStatusText('QR scanned — Two-Step Verification (2FA) password required.');
          setCurrentStep(5);
          setFeedback({
            type: 'info',
            message: 'QR Code scanned! Enter your Two-Step Verification password in Step 5.',
          });
          return;
        }
        if (data?.status === 'authorized' && data?.userbot) {
          setQrAuthorized(true);
          setTwoFaVerified(true);
          setQrSessionId(null);
          setQrRawUrl('');
          setEditingSessionId(data.userbot.id);
          if (!phone.trim() && data.userbot.phone) setPhone(data.userbot.phone);
          if (!label.trim() && data.userbot.label) setLabel(data.userbot.label);
          if (!apiId.trim() && data.userbot.apiId) setApiId(data.userbot.apiId);
          setExistingHasHash(Boolean(data.userbot.hasApiHash));
          setDesiredStatus('active');
          onUpsertUserbot(data.userbot);
          setQrStatusText(`Authorized via QR (${data.userbot.phone}).`);
          setFeedback({
            type: 'success',
            message: `QR Code verified for ${data.userbot.phone}. Confirm App API ID & Hash (Steps 2–3) and Account Status (Step 6).`,
          });
          setCurrentStep(2);
        }
      } catch {
        // transient network tick; retry next interval
      }
    }, 2500);
    return () => clearInterval(poll);
  }, [qrSessionId, qrAuthorized, qrRequires2FA, qrRawUrl, phone, label, apiId, onUpsertUserbot]);

  const cancelPendingAuth = async () => {
    if (qrSessionId) {
      await fetch('/api/userbots/qr/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qrSessionId }),
      }).catch(() => {});
    }
    if (editingSessionId && otpSent && !otpAuthorized) {
      await fetch('/api/userbots/cancel-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: editingSessionId }),
      }).catch(() => {});
    }
  };

  const resetWizard = () => {
    void cancelPendingAuth();
    setEditingSessionId(null);
    setCurrentStep(1);
    setStep1Mode('phone');
    setPhone('');
    setLabel('');
    setDailyLimit(50);
    setProxy(EMPTY_PROXY);
    setMtprotoServer(PROD_MTPROTO_PRESET);
    setShowServerSection(false);
    setQrSessionId(null);
    setQrRawUrl('');
    setQrImageUrl('');
    setQrExpiresAt(0);
    setQrStatusText('');
    setQrAuthorized(false);
    setQrRequires2FA(false);
    setApiId('');
    setApiHash('');
    setExistingHasHash(false);
    setNeedsApiPrompt(false);
    setOtpSent(false);
    setOtpCode('');
    setOtpDeliveryChannel('');
    setOtpResendTimer(0);
    setOtpAuthorized(false);
    setOtpRequires2FA(false);
    setTwoFaPassword('');
    setTwoFaVerified(false);
    setDesiredStatus('active');
    setFeedback(null);
    setWizardOpen(true);
  };

  const loadAccountIntoWizard = (ub: UserbotSession, targetStep: WorkflowStep = 1, mode: Step1Mode = 'phone') => {
    void cancelPendingAuth();
    setEditingSessionId(ub.id);
    setPhone(ub.phone || '');
    setLabel(ub.label || '');
    setDailyLimit(ub.dailyLimit || 50);
    setProxy(ub.proxy || EMPTY_PROXY);
    setMtprotoServer(ub.mtprotoServer ? { ...PROD_MTPROTO_PRESET, ...ub.mtprotoServer } : PROD_MTPROTO_PRESET);
    setShowServerSection(Boolean(ub.mtprotoServer));
    setApiId(ub.apiId || '');
    setApiHash('');
    setExistingHasHash(Boolean(ub.hasApiHash || (ub.apiHash && ub.apiHash.length >= 8)));
    setNeedsApiPrompt(false);
    setStep1Mode(mode);
    setQrSessionId(null);
    setQrRawUrl('');
    setQrImageUrl('');
    setQrStatusText('');
    const verified = Boolean(ub.hasSession || ub.sessionString);
    setQrAuthorized(verified);
    setOtpAuthorized(verified);
    setQrRequires2FA(false);
    setOtpRequires2FA(false);
    setOtpSent(false);
    setOtpCode('');
    setTwoFaPassword('');
    setTwoFaVerified(verified);
    setDesiredStatus(ub.isConnected && ub.healthStatus === 'active' ? 'active' : 'inactive');
    setFeedback(null);
    setCurrentStep(targetStep);
    setWizardOpen(true);
  };

  const normalizedPhoneInfo = useMemo(
    () => normalizePhoneNumber(phone, defaultCountryCode || undefined),
    [phone, defaultCountryCode]
  );

  const handleCountryDialChange = (code: string) => {
    setDefaultCountryCode(code);
    saveDefaultCountryCode(code);
  };

  const handlePhoneInputChange = (nextVal: string) => {
    setPhone(nextVal);
    if (!qrAuthorized) {
      setOtpSent(false);
      setOtpAuthorized(false);
      setOtpRequires2FA(false);
    }
  };

  const handleApiIdChange = (nextVal: string) => {
    setApiId(nextVal.replace(/[^\d]/g, ''));
    setOtpSent(false);
    setOtpRequires2FA(false);
    if (!qrAuthorized) setOtpAuthorized(false);
  };

  const handleApiHashChange = (nextVal: string) => {
    setApiHash(nextVal.trim());
    setOtpSent(false);
    setOtpRequires2FA(false);
    if (!qrAuthorized) setOtpAuthorized(false);
  };

  const effectiveSessionId = useMemo(() => {
    if (editingSessionId) return editingSessionId;
    if (normalizedPhoneInfo.isValid && normalizedPhoneInfo.formatted) {
      const existing = userbotSessions.find((u) => u.phone === normalizedPhoneInfo.formatted);
      if (existing) return existing.id;
    }
    return undefined;
  }, [editingSessionId, normalizedPhoneInfo, userbotSessions]);

  // Step 1 (QR Mode): Generate QR Code
  const handleStartQrLogin = async () => {
    setFeedback(null);
    setQrLoading(true);
    setQrAuthorized(false);
    setQrRequires2FA(false);

    if (qrSessionId) {
      await fetch('/api/userbots/qr/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qrSessionId }),
      }).catch(() => {});
    }

    try {
      const res = await fetch('/api/userbots/qr/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: effectiveSessionId,
          phone: normalizedPhoneInfo.formatted,
          defaultCountryCode: defaultCountryCode || undefined,
          label: label.trim(),
          apiId: apiId.trim(),
          apiHash: apiHash.trim(),
          proxy,
          mtprotoServer,
          dailyLimit,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        if (data?.needsApiCredentials) {
          setNeedsApiPrompt(true);
        }
        setFeedback({
          type: 'error',
          message: formatOtpErrorHint(data?.error || 'Could not generate Telegram QR token.'),
        });
        return;
      }

      if (data.status === 'authorized' && data.userbot) {
        setQrAuthorized(true);
        setTwoFaVerified(true);
        setEditingSessionId(data.userbot.id);
        onUpsertUserbot(data.userbot);
        setCurrentStep(2);
        setFeedback({ type: 'success', message: 'Telegram QR session authorized!' });
        return;
      }

      setNeedsApiPrompt(false);
      setQrSessionId(data.qrSessionId);
      if (data.sessionId && !editingSessionId) setEditingSessionId(data.sessionId);
      setQrRawUrl(data.qrUrl);
      setQrExpiresAt(data.expiresAt || Date.now() + 30000);
      setQrStatusText('Waiting for scan from Telegram Mobile → Settings → Devices → Link Desktop Device...');
    } catch {
      setFeedback({ type: 'error', message: 'Network error contacting MTProto QR endpoint.' });
    } finally {
      setQrLoading(false);
    }
  };

  // Step 4 Action: Request OTP
  const handleRequestOtp = async (forceSms = false) => {
    const cleanPhone = normalizedPhoneInfo.formatted;
    if (!normalizedPhoneInfo.isValid || !/^\+[1-9]\d{6,14}$/.test(cleanPhone)) {
      setFeedback({
        type: 'error',
        message: 'Enter a valid local or international Phone Number in Step 1 first (e.g. 01742302202 or +8801742302202).',
      });
      setCurrentStep(1);
      setStep1Mode('phone');
      return;
    }

    setFeedback(null);
    setOtpLoading(true);
    try {
      const res = await fetch('/api/userbots/send-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: effectiveSessionId || editingSessionId,
          phone: cleanPhone,
          defaultCountryCode: defaultCountryCode || undefined,
          label: label.trim() || `Telegram (${cleanPhone})`,
          apiId: apiId.trim(),
          apiHash: apiHash.trim(),
          proxy,
          mtprotoServer,
          forceSms,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        if (data?.needsApiCredentials) {
          setFeedback({
            type: 'error',
            message: 'App API ID (Step 2) and App API Hash (Step 3) are required before requesting an OTP.',
          });
          setCurrentStep(2);
          return;
        }
        setFeedback({
          type: 'error',
          message: formatOtpErrorHint(data?.error || 'Failed to request Telegram OTP.'),
        });
        return;
      }

      if (data.sessionId) setEditingSessionId(data.sessionId);
      setOtpSent(true);
      setOtpDeliveryChannel(data.deliveryLabel || data.deliveryChannel || 'Telegram');
      setOtpResendTimer(Number(data.resendTimeoutSec || 60));
      setFeedback({ type: 'success', message: data.message || 'OTP requested successfully.' });
    } catch {
      setFeedback({ type: 'error', message: 'Network error while requesting Telegram OTP.' });
    } finally {
      setOtpLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (!editingSessionId) return;
    setOtpLoading(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/userbots/resend-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: editingSessionId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setFeedback({
          type: 'error',
          message: formatOtpErrorHint(data?.error || 'Resend OTP failed.'),
        });
        return;
      }
      setOtpDeliveryChannel(data.deliveryChannel || 'SMS');
      setOtpResendTimer(Number(data.resendTimeoutSec || 60));
      setFeedback({ type: 'success', message: data.message || 'Resent OTP code.' });
    } catch {
      setFeedback({ type: 'error', message: 'Network error while resending OTP.' });
    } finally {
      setOtpLoading(false);
    }
  };

  // Step 4 Action: Verify OTP Code
  const handleVerifyOtp = async () => {
    if (!editingSessionId) {
      setFeedback({ type: 'error', message: 'Click Request Telegram OTP first.' });
      return;
    }
    const cleanCode = otpCode.trim().replace(/\s+/g, '');
    if (!cleanCode) {
      setFeedback({ type: 'error', message: 'Enter the 5-digit verification code from Telegram.' });
      return;
    }

    setOtpLoading(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/userbots/sign-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: editingSessionId,
          phoneCode: cleanCode,
          password: twoFaPassword || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (data?.requires2FA) {
        setOtpRequires2FA(true);
        setCurrentStep(5);
        setFeedback({
          type: 'info',
          message: 'OTP accepted! Enter your Two-Step Verification (2FA) password in Step 5.',
        });
        return;
      }
      if (!res.ok || !data?.success) {
        setFeedback({ type: 'error', message: data?.error || 'OTP verification failed.' });
        return;
      }

      setOtpAuthorized(true);
      setTwoFaVerified(true);
      if (data.userbot) {
        setEditingSessionId(data.userbot.id);
        if (!apiId.trim() && data.userbot.apiId) setApiId(data.userbot.apiId);
        setExistingHasHash(Boolean(data.userbot.hasApiHash));
        setDesiredStatus('active');
        onUpsertUserbot(data.userbot);
      }
      setFeedback({
        type: 'success',
        message: 'OTP verified! Confirm Two-Step Verification (Step 5) and Account Status (Step 6).',
      });
      setCurrentStep(5);
    } catch {
      setFeedback({ type: 'error', message: 'Network error verifying OTP.' });
    } finally {
      setOtpLoading(false);
    }
  };

  // Step 5 Action: Verify 2FA Cloud Password (QR or OTP)
  const handleVerify2FA = async () => {
    if (!twoFaPassword) {
      setFeedback({ type: 'error', message: 'Enter your Two-Step Verification cloud password.' });
      return;
    }
    setTwoFaLoading(true);
    setFeedback(null);
    try {
      const endpoint = qrRequires2FA && qrSessionId ? '/api/userbots/qr/password' : '/api/userbots/sign-in';
      const bodyPayload =
        qrRequires2FA && qrSessionId
          ? { qrSessionId, password: twoFaPassword }
          : { sessionId: editingSessionId, phoneCode: otpCode.trim(), password: twoFaPassword };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setFeedback({ type: 'error', message: data?.error || '2FA verification failed.' });
        return;
      }

      setTwoFaVerified(true);
      setQrRequires2FA(false);
      setOtpRequires2FA(false);
      if (qrSessionId) {
        setQrAuthorized(true);
        setQrSessionId(null);
        setQrRawUrl('');
      } else {
        setOtpAuthorized(true);
      }
      if (data.userbot) {
        setEditingSessionId(data.userbot.id);
        if (!apiId.trim() && data.userbot.apiId) setApiId(data.userbot.apiId);
        setExistingHasHash(Boolean(data.userbot.hasApiHash));
        setDesiredStatus('active');
        onUpsertUserbot(data.userbot);
      }
      setFeedback({
        type: 'success',
        message: 'Two-Step Verification complete! Set final Account Status in Step 6.',
      });
      setCurrentStep(6);
    } catch {
      setFeedback({ type: 'error', message: 'Network error verifying 2FA password.' });
    } finally {
      setTwoFaLoading(false);
    }
  };

  // Step 6 Action: Save Account Slot (Active / Inactive) + Unique App API ID & Hash
  const handleFinalizeSlot = async () => {
    const cleanPhone = normalizedPhoneInfo.formatted;
    if (!normalizedPhoneInfo.isValid || !/^\+[1-9]\d{6,14}$/.test(cleanPhone)) {
      setFeedback({ type: 'error', message: 'Valid local or international Phone Number is required (Step 1).' });
      setCurrentStep(1);
      setStep1Mode('phone');
      return;
    }
    const cleanApiId = apiId.trim();
    if (cleanApiId && (!/^\d{4,15}$/.test(cleanApiId) || Number(cleanApiId) <= 0)) {
      setFeedback({ type: 'error', message: 'App API ID must be a positive number (Step 2).' });
      setCurrentStep(2);
      return;
    }
    const cleanHash = apiHash.trim();
    if (cleanHash && !/^[a-f0-9]{32}$/i.test(cleanHash)) {
      setFeedback({ type: 'error', message: 'App API Hash must be 32 hexadecimal characters (Step 3).' });
      setCurrentStep(3);
      return;
    }

    setSavingSlot(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/userbots/register-slot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: effectiveSessionId || editingSessionId,
          phone: cleanPhone,
          defaultCountryCode: defaultCountryCode || undefined,
          label: label.trim() || `Telegram (${cleanPhone})`,
          apiId: cleanApiId,
          apiHash: cleanHash,
          proxy,
          mtprotoServer,
          dailyLimit,
          desiredStatus,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setFeedback({ type: 'error', message: data?.error || 'Could not save account configuration.' });
        return;
      }

      if (data.userbot) {
        onUpsertUserbot(data.userbot);
        setEditingSessionId(data.userbot.id);
        setExistingHasHash(Boolean(data.userbot.hasApiHash));
      }
      setFeedback({
        type: 'success',
        message: `Account ${cleanPhone} saved with status: ${desiredStatus === 'active' ? 'Active' : 'Inactive'}.`,
      });
      setWizardOpen(false);
    } catch {
      setFeedback({ type: 'error', message: 'Network error saving Telegram account slot.' });
    } finally {
      setSavingSlot(false);
    }
  };

  // Fleet Row Actions
  const handleToggleAccountStatus = async (ub: UserbotSession) => {
    const currentlyActive = ub.isConnected && ub.healthStatus === 'active';
    const nextStatus = currentlyActive ? 'inactive' : 'active';
    setBusyRowId(ub.id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/userbots/${encodeURIComponent(ub.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setFeedback({ type: 'error', message: data?.error || `Failed to set ${ub.phone} to ${nextStatus}.` });
        return;
      }
      if (data.userbot) onUpsertUserbot(data.userbot);
      setFeedback({
        type: 'success',
        message: `${ub.phone} is now ${nextStatus === 'active' ? 'Active' : 'Inactive'}.`,
      });
    } catch {
      setFeedback({ type: 'error', message: 'Network error toggling account status.' });
    } finally {
      setBusyRowId(null);
    }
  };

  const handlePingAccount = async (ub: UserbotSession) => {
    setBusyRowId(ub.id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/userbots/${encodeURIComponent(ub.id)}/ping`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (data?.userbot) onUpsertUserbot(data.userbot);
      if (data?.success && data?.diagnostic?.sessionAuthorized) {
        setFeedback({
          type: 'success',
          message: `Ping OK for ${ub.phone} · DC ${data.diagnostic.dcId || 4} · ${data.diagnostic.latencyMs || 0}ms`,
        });
      } else {
        setFeedback({
          type: 'info',
          message: data?.diagnostic?.errorMessage || `Ping checked for ${ub.phone}. Complete QR or OTP if unverified.`,
        });
      }
    } catch {
      setFeedback({ type: 'error', message: `Ping request failed for ${ub.phone}.` });
    } finally {
      setBusyRowId(null);
    }
  };

  const openLiveTestForAccount = (ub?: UserbotSession) => {
    if (ub) setTestSessionId(ub.id);
    setTestResult(null);
    setTestPanelOpen(true);
  };

  const handleSendLiveTestMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testSessionId) {
      setTestResult({ success: false, error: 'Select a Telegram account from the dropdown first.' });
      return;
    }
    if (!testTarget.trim() || !testMessage.trim()) {
      setTestResult({ success: false, error: 'Enter a target phone number (or @username) and message text.' });
      return;
    }
    setTestSending(true);
    setTestResult(null);
    const res = await sendUserbotTestMessage(testSessionId, {
      target: testTarget.trim(),
      message: testMessage.trim(),
      defaultCountryCode: defaultCountryCode || undefined,
    });
    setTestSending(false);
    setTestResult(res);
  };

  const handleDeleteRow = async (id: string) => {
    setBusyRowId(id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/userbots/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (res.ok) {
        onDeleteUserbot(id);
        setConfirmDeleteId(null);
        setFeedback({ type: 'success', message: 'Telegram account removed from fleet.' });
      } else {
        setFeedback({ type: 'error', message: 'Failed to delete Telegram account.' });
      }
    } catch {
      setFeedback({ type: 'error', message: 'Network error deleting Telegram account.' });
    } finally {
      setBusyRowId(null);
    }
  };

  // Bulk Import Parsing & Submit (Supports 500+ rows in chunks)
  const parsedBulkRows = useMemo(() => {
    const lines = bulkText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#') && !/^phone[\s,;]/i.test(l));
    return lines.map((line) => {
      const parts = line.split(/[,;\t|]+/).map((p) => p.trim());
      return {
        phone: parts[0] || '',
        apiId: parts[1] || '',
        apiHash: parts[2] || '',
        label: parts[3] || '',
        desiredStatus:
          parts[4]?.toLowerCase() === 'active'
            ? 'active'
            : parts[4]?.toLowerCase() === 'inactive'
            ? 'inactive'
            : bulkDefaultStatus,
      };
    });
  }, [bulkText, bulkDefaultStatus]);

  const handleCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setBulkText(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleLoadBulkSample = () => {
    const sample = [
      '+8801711000001, 24910001, a1b2c3d4e5f60718293a4b5c6d7e8f90, Sales Line 01, inactive',
      '+8801711000002, 24910002, b2c3d4e5f60718293a4b5c6d7e8f90a1, Sales Line 02, inactive',
      '+8801711000003, 24910003, c3d4e5f60718293a4b5c6d7e8f90a1b2, Support Line 03, inactive',
    ].join('\n');
    setBulkText(sample);
  };

  const handleBulkSubmit = async () => {
    if (parsedBulkRows.length === 0) return;
    setBulkLoading(true);
    setBulkResult(null);
    let totalCreated = 0;
    let totalUpdated = 0;
    let totalSkipped = 0;
    const allErrors: Array<{ index: number; phone: string; error: string }> = [];
    let latestFleet: UserbotSession[] = [];

    try {
      const chunkSize = 250;
      for (let i = 0; i < parsedBulkRows.length; i += chunkSize) {
        const chunk = parsedBulkRows.slice(i, i + chunkSize);
        const res = await fetch('/api/userbots/bulk-register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            accounts: chunk,
            defaultCountryCode: defaultCountryCode || undefined,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.success) {
          setFeedback({ type: 'error', message: data?.error || 'Bulk import request failed.' });
          return;
        }
        totalCreated += Number(data.createdCount || 0);
        totalUpdated += Number(data.updatedCount || 0);
        totalSkipped += Number(data.skippedCount || 0);
        if (Array.isArray(data.errors)) {
          allErrors.push(
            ...data.errors.map((err: { index: number; phone: string; error: string }) => ({
              ...err,
              index: err.index + i + 1,
            }))
          );
        }
        if (Array.isArray(data.userbots)) {
          latestFleet = data.userbots;
        }
      }

      if (latestFleet.length > 0) {
        onBulkUpsertUserbots(latestFleet);
      }
      setBulkResult({
        createdCount: totalCreated,
        updatedCount: totalUpdated,
        skippedCount: totalSkipped,
        errors: allErrors,
      });
      setFeedback({
        type: 'success',
        message: `Imported ${totalCreated} new + updated ${totalUpdated} Telegram accounts (${totalSkipped} skipped).`,
      });
    } catch {
      setFeedback({ type: 'error', message: 'Network error during bulk account import.' });
    } finally {
      setBulkLoading(false);
    }
  };

  // Filtered & paginated table rows
  const filteredAccounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return userbotSessions.filter((u) => {
      const isActive = u.isConnected && u.healthStatus === 'active';
      const hasSession = Boolean(u.hasSession || u.sessionString);
      if (statusFilter === 'active' && !isActive) return false;
      if (statusFilter === 'inactive' && isActive) return false;
      if (statusFilter === 'pending' && hasSession) return false;
      if (!q) return true;
      return (
        u.phone.toLowerCase().includes(q) ||
        u.label.toLowerCase().includes(q) ||
        String(u.apiId || '').toLowerCase().includes(q) ||
        String(u.account?.username || '').toLowerCase().includes(q)
      );
    });
  }, [userbotSessions, searchQuery, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredAccounts.length / pageSize));
  const safePageIndex = Math.min(pageIndex, totalPages - 1);
  const visibleRows = useMemo(() => {
    const start = safePageIndex * pageSize;
    return filteredAccounts.slice(start, start + pageSize);
  }, [filteredAccounts, safePageIndex, pageSize]);

  useEffect(() => {
    setPageIndex(0);
  }, [searchQuery, statusFilter, pageSize]);

  const isCurrentVerified = qrAuthorized || otpAuthorized;

  return (
    <div className="space-y-6">
      {/* Header & Fleet Capacity Summary */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-neutral-900 dark:text-white flex items-center gap-2.5">
            <Smartphone className="w-5 h-5 text-sky-500" />
            <span>Telegram Accounts Fleet (500+ Scale)</span>
          </h1>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
            Add &amp; manage 500+ Telegram accounts via Phone Number or QR Code · Unique App API ID &amp; App API Hash per number · Active / Inactive lifecycle
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => openLiveTestForAccount()}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors ${
              testPanelOpen
                ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200'
            }`}
          >
            <Send className="w-3.5 h-3.5 text-emerald-500" />
            <span>Live Test Message</span>
          </button>
          <button
            onClick={() => {
              setBulkResult(null);
              setBulkOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-200 transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-sky-500" />
            <span>Bulk Import (500+ CSV)</span>
          </button>
          <button
            onClick={resetWizard}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Telegram Account</span>
          </button>
        </div>
      </div>

      {/* KPI Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
            Total Registered Accounts
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-neutral-900 dark:text-white font-mono tabular-nums">
              {stats.total.toLocaleString()}
            </span>
            <span className="text-[11px] text-neutral-400 font-mono">500+ Fleet Ready</span>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
            Active Accounts
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-emerald-600 dark:text-emerald-400 font-mono tabular-nums">
              {stats.active.toLocaleString()}
            </span>
            <span className="text-[11px] text-neutral-400">Live MTProto Socket</span>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
            Inactive / Standby
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-neutral-700 dark:text-neutral-300 font-mono tabular-nums">
              {stats.inactive.toLocaleString()}
            </span>
            <span className="text-[11px] text-neutral-400">{stats.verified} verified</span>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
            Unique App API IDs
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-sky-600 dark:text-sky-400 font-mono tabular-nums">
              {stats.uniqueApiIds.toLocaleString()}
            </span>
            <span className="text-[11px] text-neutral-400">Isolated App Pairs</span>
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs ${
            feedback.type === 'success'
              ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
              : feedback.type === 'error'
              ? 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-300'
              : 'border-sky-200 dark:border-sky-900/60 bg-sky-50 dark:bg-sky-950/30 text-sky-800 dark:text-sky-300'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            onClick={() => setFeedback(null)}
            className="text-current opacity-70 hover:opacity-100"
            aria-label="Dismiss notification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Per-Account Live Test Text Message Module */}
      {testPanelOpen && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-white dark:bg-neutral-900 overflow-hidden shadow-sm">
          <div className="px-5 py-3.5 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3 bg-emerald-50/50 dark:bg-emerald-950/20">
            <div>
              <h2 className="text-sm font-semibold text-neutral-900 dark:text-white flex items-center gap-2">
                <Send className="w-4 h-4 text-emerald-500" />
                <span>Live Test Text Message (Per Telegram Account)</span>
              </h2>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                Verify real MTProto outbound message delivery, DC routing, and latency for any individual Telegram account before launching bulk campaigns.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setTestPanelOpen(false)}
              className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
              aria-label="Close live test module"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSendLiveTestMessage} className="p-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <div className="md:col-span-5">
                <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
                  Sending Telegram Account
                </label>
                <select
                  value={testSessionId}
                  onChange={(e) => {
                    setTestSessionId(e.target.value);
                    setTestResult(null);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-xs font-mono text-neutral-900 dark:text-white focus:outline-none focus:border-emerald-500"
                >
                  {userbotSessions.length === 0 && <option value="">No Telegram accounts registered</option>}
                  {userbotSessions.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.phone} · {u.label} ({u.isConnected && u.healthStatus === 'active' ? 'Active' : u.healthStatus})
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-7">
                <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
                  Recipient Phone Number (Local or International) or @username
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={defaultCountryCode}
                    onChange={(e) => handleCountryDialChange(e.target.value)}
                    aria-label="Test recipient country dial code"
                    className="w-24 px-2 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono text-neutral-900 dark:text-white"
                  >
                    <option value="">Intl</option>
                    {COUNTRY_DIAL_CODES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    value={testTarget}
                    onChange={(e) => setTestTarget(e.target.value)}
                    placeholder="e.g. +8801712345678, 01712345678, or @username"
                    className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-xs font-mono text-neutral-900 dark:text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
                Live Test Text Message
              </label>
              <textarea
                rows={2}
                required
                value={testMessage}
                onChange={(e) => setTestMessage(e.target.value)}
                placeholder="Write a short test message..."
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                Uses GramJS MTProto <code className="font-mono">InputPeerUser</code> resolution when messaging unknown phone numbers.
              </div>
              <button
                type="submit"
                disabled={testSending || !testSessionId}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{testSending ? 'Sending Live Test...' : 'Send Live Test Message'}</span>
              </button>
            </div>

            {testResult && (
              <div
                className={`p-3.5 rounded-xl border text-xs space-y-1 ${
                  testResult.success
                    ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
                    : 'border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200'
                }`}
              >
                <div className="font-semibold flex items-center justify-between gap-2">
                  <span>
                    {testResult.success
                      ? `✓ Delivered Live via ${testResult.sessionLabel || 'Telegram Account'} → ${testResult.target}`
                      : `✕ Delivery Failed (${testResult.target || 'Recipient'})`}
                  </span>
                  {typeof testResult.latencyMs === 'number' && (
                    <span className="font-mono text-[11px] opacity-80">{testResult.latencyMs}ms</span>
                  )}
                </div>
                {testResult.success ? (
                  <div className="text-[11px] font-mono opacity-90 flex flex-wrap gap-x-4 gap-y-1">
                    {testResult.telegramUid && <span>UID: {testResult.telegramUid}</span>}
                    {testResult.telegramUsername && <span>Handle: @{testResult.telegramUsername}</span>}
                    {testResult.dcId && <span>DC {testResult.dcId}</span>}
                    {testResult.serverAddress && <span>Server: {testResult.serverAddress}</span>}
                  </div>
                ) : (
                  <div className="text-[11px] opacity-95">{testResult.error}</div>
                )}
              </div>
            )}
          </form>
        </div>
      )}

      {/* 6-Step Account Onboarding & Configuration Wizard */}
      {wizardOpen && (
        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden">
          <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-neutral-900 dark:text-white">
                {editingSessionId ? `Configure Telegram Account · ${phone || editingSessionId}` : 'Telegram Account Onboarding Workflow'}
              </h2>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                Phone Number or QR Code &gt; App API ID &gt; App API Hash &gt; OTP &gt; Two-Step Verification &gt; Account Status (Active/Inactive)
              </p>
            </div>
            <button
              onClick={() => setWizardOpen(false)}
              className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              title="Collapse wizard"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* 6-Step Responsive Pipeline (No Horizontal Overflow) */}
          <div className="px-5 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/50">
            <div className="flex flex-wrap items-center gap-1.5">
              {WORKFLOW_STEPS.map((item, idx) => {
                const active = currentStep === item.step;
                const completed =
                  (item.step === 1 && (normalizedPhoneInfo.isValid || qrAuthorized)) ||
                  (item.step === 2 && /^\d{4,15}$/.test(apiId.trim())) ||
                  (item.step === 3 && (/^[a-f0-9]{32}$/i.test(apiHash.trim()) || existingHasHash)) ||
                  (item.step === 4 && (otpAuthorized || qrAuthorized)) ||
                  (item.step === 5 && twoFaVerified) ||
                  (item.step === 6 && Boolean(editingSessionId));
                return (
                  <React.Fragment key={item.step}>
                    <button
                      type="button"
                      onClick={() => setCurrentStep(item.step)}
                      className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                        active
                          ? 'bg-sky-600 text-white'
                          : completed
                          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20'
                          : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200/60 dark:hover:bg-neutral-800'
                      }`}
                    >
                      <span
                        className={`w-4 h-4 rounded-full text-[10px] font-mono tabular-nums flex items-center justify-center ${
                          active
                            ? 'bg-white/20 text-white'
                            : completed
                            ? 'bg-emerald-500 text-white'
                            : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400'
                        }`}
                      >
                        {completed && !active ? <Check className="w-2.5 h-2.5" /> : item.step}
                      </span>
                      <span>{item.label}</span>
                    </button>
                    {idx < WORKFLOW_STEPS.length - 1 && (
                      <ChevronRight className="w-3.5 h-3.5 text-neutral-300 dark:text-neutral-700 flex-shrink-0 hidden sm:inline" />
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          </div>

          {/* Step Body */}
          <div className="p-5 space-y-5">
            {/* STEP 1: PHONE NUMBER OR QR CODE */}
            {currentStep === 1 && (
              <div className="space-y-4">
                <div className="inline-flex p-1 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 gap-1">
                  <button
                    type="button"
                    onClick={() => setStep1Mode('phone')}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                      step1Mode === 'phone'
                        ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                        : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                    }`}
                  >
                    <Phone className="w-3.5 h-3.5 text-sky-500" />
                    <span>Phone Number (OTP Flow)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStep1Mode('qr')}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                      step1Mode === 'qr'
                        ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                        : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                    }`}
                  >
                    <QrCode className="w-3.5 h-3.5 text-sky-500" />
                    <span>QR Code Scan</span>
                  </button>
                </div>

                {step1Mode === 'phone' ? (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
                          Phone Number (Local or International)
                        </label>
                        <div className="flex gap-1.5">
                          <select
                            value={defaultCountryCode}
                            onChange={(e) => handleCountryDialChange(e.target.value)}
                            aria-label="Default country dial code"
                            className="w-28 px-2 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono text-neutral-900 dark:text-white focus:outline-none focus:border-sky-500"
                          >
                            <option value="">Intl (+)</option>
                            {COUNTRY_DIAL_CODES.map((c) => (
                              <option key={c.code} value={c.code}>
                                {c.code}
                              </option>
                            ))}
                          </select>
                          <input
                            type="tel"
                            value={phone}
                            onChange={(e) => handlePhoneInputChange(e.target.value)}
                            placeholder="01742302202 or +8801742302202"
                            className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-sm font-mono text-neutral-900 dark:text-white focus:outline-none focus:border-sky-500"
                          />
                        </div>
                        <p className="text-[11px] text-neutral-400 mt-1 font-mono">
                          {phone.trim()
                            ? normalizedPhoneInfo.isValid
                              ? `Normalized E.164: ${normalizedPhoneInfo.formatted}`
                              : 'Enter a valid local or international number.'
                            : 'Select dial code for local numbers or enter +country...'}
                        </p>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
                          Account Label
                        </label>
                        <input
                          type="text"
                          value={label}
                          onChange={(e) => setLabel(e.target.value)}
                          placeholder="e.g. Outreach Line 01"
                          className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-white focus:outline-none focus:border-sky-500"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
                          Daily Send Quota
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={10000}
                          value={dailyLimit}
                          onChange={(e) => setDailyLimit(Math.max(1, Number(e.target.value) || 50))}
                          className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-sm font-mono tabular-nums text-neutral-900 dark:text-white focus:outline-none focus:border-sky-500"
                        />
                      </div>
                    </div>

                    <div className="pt-1">
                      <label className="inline-flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={proxy.enabled}
                          onChange={(e) => setProxy((p) => ({ ...p, enabled: e.target.checked }))}
                          className="rounded border-neutral-300 dark:border-neutral-700"
                        />
                        <span>Use SOCKS5 Proxy for this number</span>
                      </label>
                    </div>

                    {proxy.enabled && (
                      <div className="space-y-2.5 p-3.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60">
                        {poolSocksProxies.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 whitespace-nowrap">
                              Internal Proxy Pool:
                            </span>
                            <select
                              value=""
                              onChange={(e) => {
                                const picked = poolSocksProxies.find((n) => n.id === e.target.value);
                                if (!picked) return;
                                setProxy((p) => ({
                                  ...p,
                                  enabled: true,
                                  type: 'socks5',
                                  host: picked.host,
                                  port: picked.port,
                                  username: picked.username || '',
                                  password: picked.password || '',
                                }));
                              }}
                              className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs text-neutral-900 dark:text-white"
                            >
                              <option value="">Select SOCKS proxy from website pool (or enter manually below)...</option>
                              {poolSocksProxies.map((n) => (
                                <option key={n.id} value={n.id}>
                                  [{n.countryCode}] {n.label} — {n.host}:{n.port} ({n.status})
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                          <input
                            type="text"
                            value={proxy.host}
                            onChange={(e) => setProxy((p) => ({ ...p, host: e.target.value }))}
                            placeholder="SOCKS5 Host IP"
                            className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs font-mono text-neutral-900 dark:text-white"
                          />
                          <input
                            type="number"
                            value={proxy.port}
                            onChange={(e) => setProxy((p) => ({ ...p, port: Number(e.target.value) || 1080 }))}
                            placeholder="Port (1080)"
                            className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs font-mono text-neutral-900 dark:text-white"
                          />
                          <input
                            type="text"
                            value={proxy.username || ''}
                            onChange={(e) => setProxy((p) => ({ ...p, username: e.target.value }))}
                            placeholder="Username (optional)"
                            className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs text-neutral-900 dark:text-white"
                          />
                          <input
                            type="password"
                            value={proxy.password || ''}
                            onChange={(e) => setProxy((p) => ({ ...p, password: e.target.value }))}
                            placeholder="Password (optional)"
                            className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs text-neutral-900 dark:text-white"
                          />
                        </div>
                      </div>
                    )}

                    {/* Per-Account MTProto Server Details */}
                    <div className="pt-1 border-t border-neutral-100 dark:border-neutral-800/80 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setShowServerSection((v) => !v)}
                          className="inline-flex items-center gap-2 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
                        >
                          <Server className="w-3.5 h-3.5" />
                          <span>
                            Telegram MTProto Server Details ({mtprotoServer.mode === 'test' ? 'Test' : 'Production'} · DC {mtprotoServer.dcId} · {mtprotoServer.serverAddress}:{mtprotoServer.port})
                          </span>
                        </button>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setMtprotoServer({ ...PROD_MTPROTO_PRESET })}
                            className={`px-2 py-0.5 rounded text-[11px] font-mono border transition-colors ${
                              mtprotoServer.mode === 'production' && mtprotoServer.serverAddress === '149.154.167.50'
                                ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-semibold'
                                : 'border-neutral-200 dark:border-neutral-700 text-neutral-500 hover:text-neutral-800 dark:hover:text-white'
                            }`}
                          >
                            Production (149.154.167.50:443)
                          </button>
                          <button
                            type="button"
                            onClick={() => setMtprotoServer({ ...TEST_MTPROTO_PRESET })}
                            className={`px-2 py-0.5 rounded text-[11px] font-mono border transition-colors ${
                              mtprotoServer.mode === 'test'
                                ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 font-semibold'
                                : 'border-neutral-200 dark:border-neutral-700 text-neutral-500 hover:text-neutral-800 dark:hover:text-white'
                            }`}
                          >
                            Test (149.154.167.40:443)
                          </button>
                        </div>
                      </div>

                      {showServerSection && (
                        <div className="p-3.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60 space-y-3">
                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                            <div>
                              <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                                Environment
                              </label>
                              <select
                                value={mtprotoServer.mode}
                                onChange={(e) => {
                                  const nextMode = e.target.value === 'test' ? 'test' : 'production';
                                  setMtprotoServer((prev) => ({
                                    ...prev,
                                    mode: nextMode,
                                    serverAddress: nextMode === 'test' ? '149.154.167.40' : '149.154.167.50',
                                    port: 443,
                                  }));
                                }}
                                className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs text-neutral-900 dark:text-white"
                              >
                                <option value="production">Production Server</option>
                                <option value="test">Test Server</option>
                              </select>
                            </div>

                            <div>
                              <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                                Data Center (DC)
                              </label>
                              <select
                                value={mtprotoServer.dcId}
                                onChange={(e) =>
                                  setMtprotoServer((prev) => ({ ...prev, dcId: Number(e.target.value) || 2 }))
                                }
                                className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs font-mono text-neutral-900 dark:text-white"
                              >
                                <option value={1}>DC 1 (Miami)</option>
                                <option value={2}>DC 2 (Amsterdam · Default)</option>
                                <option value={3}>DC 3 (Miami)</option>
                                <option value={4}>DC 4 (Amsterdam)</option>
                                <option value={5}>DC 5 (Singapore)</option>
                              </select>
                            </div>

                            <div>
                              <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                                MTProto Server IP / Host
                              </label>
                              <input
                                type="text"
                                value={mtprotoServer.serverAddress}
                                onChange={(e) =>
                                  setMtprotoServer((prev) => ({ ...prev, serverAddress: e.target.value }))
                                }
                                placeholder="149.154.167.50"
                                className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs font-mono text-neutral-900 dark:text-white"
                              />
                            </div>

                            <div>
                              <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                                Port
                              </label>
                              <input
                                type="number"
                                min={1}
                                max={65535}
                                value={mtprotoServer.port}
                                onChange={(e) =>
                                  setMtprotoServer((prev) => ({ ...prev, port: Number(e.target.value) || 443 }))
                                }
                                className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs font-mono text-neutral-900 dark:text-white"
                              />
                            </div>
                          </div>

                          <div>
                            <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                              MTProto 2.0 RSA Public Key (Optional · PEM)
                            </label>
                            <textarea
                              rows={2}
                              value={mtprotoServer.publicKey || ''}
                              onChange={(e) =>
                                setMtprotoServer((prev) => ({ ...prev, publicKey: e.target.value }))
                              }
                              placeholder="-----BEGIN RSA PUBLIC KEY----- ... -----END RSA PUBLIC KEY-----"
                              className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-[11px] font-mono text-neutral-900 dark:text-white"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
                    <div className="md:col-span-5 flex flex-col items-center justify-center p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60 min-h-[250px]">
                      {qrImageUrl ? (
                        <div className="text-center space-y-3">
                          <div className="p-2.5 rounded-xl bg-white inline-block border border-neutral-200">
                            <img src={qrImageUrl} alt="Telegram Login QR Code" className="w-48 h-48 block" />
                          </div>
                          <div className="text-xs font-mono tabular-nums text-neutral-600 dark:text-neutral-300">
                            {qrCountdown > 0 ? `Token refreshes in ${qrCountdown}s` : 'Refreshing QR token...'}
                          </div>
                        </div>
                      ) : qrAuthorized ? (
                        <div className="text-center space-y-2 py-8">
                          <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
                          <div className="text-sm font-semibold text-neutral-900 dark:text-white">
                            QR Verification Complete
                          </div>
                          <div className="text-xs text-neutral-500">
                            Authorized for {phone || 'this account'}.
                          </div>
                        </div>
                      ) : (
                        <div className="text-center space-y-3 py-6">
                          <QrCode className="w-12 h-12 text-neutral-300 dark:text-neutral-700 mx-auto" />
                          <div className="text-xs text-neutral-500 dark:text-neutral-400 max-w-xs">
                            Generate a live Telegram MTProto QR login token to link an account directly from mobile.
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="md:col-span-7 space-y-4">
                      <div>
                        <h3 className="text-sm font-semibold text-neutral-900 dark:text-white">
                          Scan QR Code with Telegram Mobile
                        </h3>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 leading-relaxed">
                          Open Telegram on your mobile device →{' '}
                          <strong className="text-neutral-700 dark:text-neutral-200">
                            Settings → Devices → Link Desktop Device
                          </strong>{' '}
                          and scan the QR code. If Two-Step Verification is enabled, you will be routed to Step 5 automatically.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input
                          type="tel"
                          value={phone}
                          onChange={(e) => handlePhoneInputChange(e.target.value)}
                          placeholder="Phone (optional before scan)"
                          className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-xs font-mono text-neutral-900 dark:text-white"
                        />
                        <input
                          type="text"
                          value={label}
                          onChange={(e) => setLabel(e.target.value)}
                          placeholder="Account Label (optional)"
                          className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-white"
                        />
                      </div>

                      {(needsApiPrompt || !apiId.trim() || (!apiHash.trim() && !existingHasHash)) && (
                        <div className="p-3.5 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 space-y-2.5">
                          <div className="text-xs font-medium text-amber-800 dark:text-amber-300">
                            App API ID &amp; Hash for QR Login (synced with Steps 2 &amp; 3):
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <input
                              type="text"
                              value={apiId}
                              onChange={(e) => handleApiIdChange(e.target.value)}
                              placeholder="App API ID (numeric)"
                              className="px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-neutral-900 text-xs font-mono text-neutral-900 dark:text-white"
                            />
                            <input
                              type="text"
                              value={apiHash}
                              onChange={(e) => handleApiHashChange(e.target.value)}
                              placeholder={existingHasHash ? 'Saved on server (optional)' : 'App API Hash (32-char hex)'}
                              className="px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-neutral-900 text-xs font-mono text-neutral-900 dark:text-white"
                            />
                          </div>
                        </div>
                      )}

                      {qrStatusText && (
                        <div className="text-xs text-neutral-600 dark:text-neutral-300 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60">
                          {qrStatusText}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          onClick={handleStartQrLogin}
                          disabled={qrLoading}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>{qrLoading ? 'Connecting DC...' : qrSessionId ? 'Refresh QR Code' : 'Generate QR Code'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between pt-2 border-t border-neutral-100 dark:border-neutral-800">
                  <div className="text-[11px] text-neutral-400">
                    Step 1 of 6 · Provide Phone Number or link via QR Code, then configure App API ID &amp; Hash.
                  </div>
                  <button
                    type="button"
                    onClick={() => setCurrentStep(2)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition-colors"
                  >
                    <span>Next: App API ID</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 2: APP API ID */}
            {currentStep === 2 && (
              <div className="space-y-4">
                <div className="max-w-xl space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold text-neutral-900 dark:text-white flex items-center gap-2">
                      <KeyRound className="w-4 h-4 text-sky-500" />
                      <span>Unique App API ID for {phone || 'This Account'}</span>
                    </h3>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                      Enter the dedicated numeric <code className="font-mono">App api_id</code> from{' '}
                      <span className="font-mono">my.telegram.org</span> before requesting OTP verification.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
                      App API ID (Numeric)
                    </label>
                    <input
                      type="text"
                      value={apiId}
                      onChange={(e) => handleApiIdChange(e.target.value)}
                      placeholder="e.g. 24918432"
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-sm font-mono tabular-nums text-neutral-900 dark:text-white focus:outline-none focus:border-sky-500"
                    />
                    <div className="mt-1.5 flex items-center justify-between text-[11px]">
                      <span className="text-neutral-400">
                        {/^\d{4,15}$/.test(apiId.trim()) ? 'Valid numeric API ID format' : 'Enter 4–15 numeric digits'}
                      </span>
                      {apiId.trim() && (
                        <span
                          className={
                            apiIdUsageCount > 0
                              ? 'text-amber-600 dark:text-amber-400 font-medium'
                              : 'text-emerald-600 dark:text-emerald-400 font-medium'
                          }
                        >
                          {apiIdUsageCount > 0
                            ? `Shared with ${apiIdUsageCount} other account(s)`
                            : 'Unique across fleet'}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-neutral-100 dark:border-neutral-800">
                  <button
                    type="button"
                    onClick={() => setCurrentStep(1)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Back: Phone Number or QR Code</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrentStep(3)}
                    className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                  >
                    <span>Next: App API Hash</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 3: APP API HASH */}
            {currentStep === 3 && (
              <div className="space-y-4">
                <div className="max-w-xl space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold text-neutral-900 dark:text-white flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-sky-500" />
                      <span>Unique App API Hash for {phone || 'This Account'}</span>
                    </h3>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                      Enter the 32-character hexadecimal <code className="font-mono">App api_hash</code> paired with App API ID{' '}
                      <span className="font-mono">{apiId || '—'}</span>.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
                      App API Hash (32-Character Hex)
                    </label>
                    <div className="relative">
                      <input
                        type={showApiHash ? 'text' : 'password'}
                        value={apiHash}
                        onChange={(e) => handleApiHashChange(e.target.value)}
                        placeholder={
                          existingHasHash
                            ? 'Saved securely on server (leave blank to preserve or paste new hash)'
                            : 'e.g. a1b2c3d4e5f60718293a4b5c6d7e8f90'
                        }
                        className="w-full pr-9 pl-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-sm font-mono text-neutral-900 dark:text-white focus:outline-none focus:border-sky-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowApiHash((v) => !v)}
                        className="absolute right-2.5 top-2.5 text-neutral-400 hover:text-neutral-600"
                        aria-label="Toggle API hash visibility"
                      >
                        {showApiHash ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums">
                      <span className="text-neutral-400">
                        {apiHash
                          ? `${apiHash.length} / 32 chars ${
                              /^[a-f0-9]{32}$/i.test(apiHash) ? '· Valid Hex' : '· Must be 32 hex chars'
                            }`
                          : existingHasHash
                          ? 'Existing App API Hash preserved'
                          : '0 / 32 chars'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-neutral-100 dark:border-neutral-800">
                  <button
                    type="button"
                    onClick={() => setCurrentStep(2)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Back: App API ID</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrentStep(4)}
                    className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                  >
                    <span>Next: OTP</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 4: OTP */}
            {currentStep === 4 && (
              <div className="space-y-4">
                {qrAuthorized && (
                  <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 text-xs text-emerald-800 dark:text-emerald-300">
                      <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                      <span>
                        Account already verified via QR Code scan in Step 1. Continue to Step 5 or re-verify via OTP below.
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCurrentStep(5)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold whitespace-nowrap"
                    >
                      Continue to Step 5
                    </button>
                  </div>
                )}

                <div className="text-xs text-neutral-500 dark:text-neutral-400">
                  Authenticating{' '}
                  <span className="font-mono text-neutral-800 dark:text-neutral-200">
                    {normalizedPhoneInfo.formatted || phone || '—'}
                  </span>{' '}
                  using App API ID{' '}
                  <span className="font-mono text-neutral-800 dark:text-neutral-200">{apiId || 'server/saved'}</span>.
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
                  <div className="md:col-span-4">
                    <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
                      Target Phone Number
                    </label>
                    <div className="flex gap-1.5">
                      <select
                        value={defaultCountryCode}
                        onChange={(e) => handleCountryDialChange(e.target.value)}
                        aria-label="OTP country dial code"
                        className="w-24 px-2 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono text-neutral-900 dark:text-white"
                      >
                        <option value="">Intl</option>
                        {COUNTRY_DIAL_CODES.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.code}
                          </option>
                        ))}
                      </select>
                      <input
                        type="tel"
                        value={phone}
                        onChange={(e) => handlePhoneInputChange(e.target.value)}
                        placeholder="01742302202"
                        className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-sm font-mono text-neutral-900 dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="md:col-span-3">
                    <button
                      type="button"
                      onClick={() => handleRequestOtp(false)}
                      disabled={otpLoading}
                      className="w-full px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
                    >
                      {otpLoading ? 'Sending OTP...' : otpSent ? 'Re-request OTP' : 'Request Telegram OTP'}
                    </button>
                  </div>

                  <div className="md:col-span-3">
                    <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
                      5-Digit OTP Code
                    </label>
                    <input
                      type="text"
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      placeholder="12345"
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-sm font-mono tabular-nums text-neutral-900 dark:text-white"
                    />
                  </div>

                  <div className="md:col-span-2">
                    <button
                      type="button"
                      onClick={handleVerifyOtp}
                      disabled={otpLoading || !otpSent}
                      className="w-full px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
                    >
                      Verify OTP
                    </button>
                  </div>
                </div>

                {otpSent && (
                  <div className="space-y-2 px-3.5 py-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="text-neutral-600 dark:text-neutral-300">
                        Delivery channel: <strong className="text-neutral-900 dark:text-white">{otpDeliveryChannel}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={handleResendOtp}
                        disabled={otpLoading || otpResendTimer > 0}
                        className="text-sky-600 dark:text-sky-400 hover:underline disabled:opacity-50 font-mono tabular-nums"
                      >
                        {otpResendTimer > 0 ? `Resend via SMS in ${otpResendTimer}s` : 'Resend OTP via SMS'}
                      </button>
                    </div>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      If Telegram is already logged in on your phone or desktop, check the official <strong>Telegram (+42777)</strong> chat first. Wait for the countdown to reach 0s to trigger SMS fallback, or switch to Step 1 → QR Code Scan.
                    </p>
                  </div>
                )}

                <div className="flex items-center justify-between pt-2 border-t border-neutral-100 dark:border-neutral-800">
                  <button
                    type="button"
                    onClick={() => setCurrentStep(3)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Back: App API Hash</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrentStep(5)}
                    className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-xs font-semibold"
                  >
                    <span>Next: Two-Step Verification</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 5: TWO-STEP VERIFICATION */}
            {currentStep === 5 && (
              <div className="space-y-4">
                <div className="max-w-xl space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold text-neutral-900 dark:text-white flex items-center gap-2">
                      <Lock className="w-4 h-4 text-sky-500" />
                      <span>Two-Step Verification (2FA Cloud Password)</span>
                    </h3>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                      {qrRequires2FA || otpRequires2FA
                        ? 'Telegram requested your Two-Step Verification cloud password to finish authenticating this session.'
                        : isCurrentVerified
                        ? 'Verification succeeded without a pending 2FA challenge. Continue to set final Account Status.'
                        : 'If this Telegram account has Two-Step Verification enabled, enter its cloud password here after QR scan or OTP.'}
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <div className="relative flex-1">
                      <input
                        type={showTwoFaPassword ? 'text' : 'password'}
                        value={twoFaPassword}
                        onChange={(e) => setTwoFaPassword(e.target.value)}
                        placeholder="Enter Telegram 2FA Cloud Password"
                        className="w-full pr-9 pl-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-white focus:outline-none focus:border-sky-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowTwoFaPassword((v) => !v)}
                        className="absolute right-2.5 top-2.5 text-neutral-400 hover:text-neutral-600"
                        aria-label="Toggle 2FA password visibility"
                      >
                        {showTwoFaPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={handleVerify2FA}
                      disabled={twoFaLoading || (!qrRequires2FA && !otpRequires2FA)}
                      className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors whitespace-nowrap"
                    >
                      {twoFaLoading ? 'Verifying 2FA...' : 'Verify 2FA & Authorize'}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-neutral-100 dark:border-neutral-800">
                  <button
                    type="button"
                    onClick={() => setCurrentStep(4)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Back: OTP</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!qrRequires2FA && !otpRequires2FA && isCurrentVerified) setTwoFaVerified(true);
                      setCurrentStep(6);
                    }}
                    className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                  >
                    <span>Next: Account Status</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 6: ACCOUNT STATUS (ACTIVE / INACTIVE) */}
            {currentStep === 6 && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Review Summary */}
                  <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60 space-y-2.5 text-xs">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                      Configuration Summary
                    </div>
                    <div className="flex justify-between">
                      <span className="text-neutral-500">Phone Number:</span>
                      <span className="font-mono font-semibold text-neutral-900 dark:text-white">
                        {normalizedPhoneInfo.formatted || 'Not set'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-neutral-500">Account Label:</span>
                      <span className="font-medium text-neutral-900 dark:text-white">
                        {label.trim() || `Telegram (${normalizedPhoneInfo.formatted || 'Line'})`}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-neutral-500">App API ID:</span>
                      <span className="font-mono text-neutral-900 dark:text-white">{apiId || 'Unset'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-neutral-500">App API Hash:</span>
                      <span className="font-mono text-neutral-900 dark:text-white">
                        {apiHash ? `••••••••${apiHash.slice(-4)}` : existingHasHash ? 'Saved on server' : 'Unset'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-neutral-500">MTProto Server:</span>
                      <span className="font-mono text-neutral-900 dark:text-white">
                        {mtprotoServer.mode === 'test' ? 'Test' : 'Prod'} · DC {mtprotoServer.dcId} ({mtprotoServer.serverAddress}:{mtprotoServer.port})
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-neutral-500">Verification:</span>
                      <span className={isCurrentVerified ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-amber-600 dark:text-amber-400'}>
                        {qrAuthorized
                          ? 'Authorized via QR Code'
                          : otpAuthorized
                          ? 'Authorized via Phone OTP'
                          : 'Pending QR / OTP'}
                      </span>
                    </div>
                  </div>

                  {/* Active / Inactive Selector */}
                  <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 space-y-3">
                    <div className="text-xs font-semibold text-neutral-900 dark:text-white">
                      Account Status (Active / Inactive)
                    </div>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      Choose whether this Telegram number should keep a live active MTProto socket or remain saved as Inactive standby.
                    </p>

                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => setDesiredStatus('active')}
                        className={`p-3 rounded-lg border text-left transition-colors ${
                          desiredStatus === 'active'
                            ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                            : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-50 dark:hover:bg-neutral-900'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 text-xs font-semibold">
                          <Wifi className="w-3.5 h-3.5" />
                          <span>Active</span>
                        </div>
                        <div className="text-[10px] opacity-80 mt-0.5">
                          Live socket connected
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setDesiredStatus('inactive')}
                        className={`p-3 rounded-lg border text-left transition-colors ${
                          desiredStatus === 'inactive'
                            ? 'border-neutral-900 dark:border-white bg-neutral-100 dark:bg-neutral-800 text-neutral-900 dark:text-white'
                            : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-50 dark:hover:bg-neutral-900'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 text-xs font-semibold">
                          <WifiOff className="w-3.5 h-3.5" />
                          <span>Inactive</span>
                        </div>
                        <div className="text-[10px] opacity-80 mt-0.5">
                          Saved standby slot
                        </div>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-neutral-100 dark:border-neutral-800">
                  <button
                    type="button"
                    onClick={() => setCurrentStep(5)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Back: Two-Step Verification</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleFinalizeSlot}
                    disabled={savingSlot}
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>
                      {savingSlot
                        ? 'Saving Account...'
                        : `Save Account (${desiredStatus === 'active' ? 'Active' : 'Inactive'})`}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 500+ Accounts Fleet Directory Table */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden">
        {/* Toolbar */}
        <div className="p-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `All (${stats.total})` },
                { id: 'active', label: `Active (${stats.active})` },
                { id: 'inactive', label: `Inactive (${stats.inactive})` },
                { id: 'pending', label: `Pending Auth (${Math.max(0, stats.total - stats.verified)})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors tabular-nums ${
                  statusFilter === tab.id
                    ? 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-900'
                    : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search phone, label, API ID..."
                className="pl-8 pr-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-xs text-neutral-900 dark:text-white w-56 focus:outline-none focus:border-sky-500"
              />
            </div>

            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono text-neutral-700 dark:text-neutral-200"
            >
              <option value={25}>25 / page</option>
              <option value={50}>50 / page</option>
              <option value={100}>100 / page</option>
            </select>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="bg-neutral-50 dark:bg-neutral-950/60 text-[10px] uppercase tracking-wider text-neutral-400 border-b border-neutral-200 dark:border-neutral-800">
              <tr>
                <th className="py-2.5 px-4">#</th>
                <th className="py-2.5 px-4">Phone Number &amp; Label</th>
                <th className="py-2.5 px-4">Auth Verification</th>
                <th className="py-2.5 px-4">App API ID</th>
                <th className="py-2.5 px-4">App API Hash</th>
                <th className="py-2.5 px-4">Account Status</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/70">
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 px-4 text-center">
                    <Phone className="w-8 h-8 text-neutral-300 dark:text-neutral-700 mx-auto mb-2" />
                    <div className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
                      {userbotSessions.length === 0
                        ? 'No Telegram accounts registered yet'
                        : 'No accounts match your filter'}
                    </div>
                    <div className="text-xs text-neutral-400 mt-1">
                      {userbotSessions.length === 0
                        ? 'Click "Add Telegram Account" to follow the onboarding workflow or "Bulk Import" to load 500+ numbers.'
                        : 'Try clearing the search box or switching status filter tabs.'}
                    </div>
                  </td>
                </tr>
              ) : (
                visibleRows.map((ub, idx) => {
                  const rowNum = safePageIndex * pageSize + idx + 1;
                  const isActive = ub.isConnected && ub.healthStatus === 'active';
                  const isVerified = Boolean(ub.hasSession || ub.sessionString);
                  const isBusy = busyRowId === ub.id;
                  return (
                    <tr
                      key={ub.id}
                      className="hover:bg-neutral-50/70 dark:hover:bg-neutral-800/30 transition-colors"
                    >
                      <td className="py-3 px-4 font-mono text-neutral-400">{rowNum}</td>
                      <td className="py-3 px-4">
                        <div className="font-mono font-semibold text-neutral-900 dark:text-white">
                          {ub.phone}
                        </div>
                        <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                          {ub.label}
                          {ub.account?.username ? ` · @${ub.account.username}` : ''}
                        </div>
                        {ub.mtprotoServer && (
                          <div className="text-[10px] font-mono text-sky-600 dark:text-sky-400 mt-0.5">
                            {ub.mtprotoServer.mode === 'test' ? 'Test' : 'Prod'} · DC {ub.mtprotoServer.dcId} · {ub.mtprotoServer.serverAddress}:{ub.mtprotoServer.port}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {isVerified ? (
                          <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Verified (QR / OTP)</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => loadAccountIntoWizard(ub, 1, 'qr')}
                            className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 hover:underline font-medium"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            <span>Verify QR / OTP</span>
                          </button>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-neutral-800 dark:text-neutral-200">
                        {ub.apiId || <span className="text-neutral-400">Unset</span>}
                      </td>
                      <td className="py-3 px-4 font-mono text-neutral-500 dark:text-neutral-400">
                        {ub.apiHash || (ub.hasApiHash ? '••••••••' : <span className="text-neutral-400">Unset</span>)}
                      </td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => handleToggleAccountStatus(ub)}
                          disabled={isBusy}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors disabled:opacity-50 ${
                            isActive
                              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20'
                              : 'bg-neutral-200/70 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-700'
                          }`}
                        >
                          {isActive ? (
                            <ToggleRight className="w-4 h-4" />
                          ) : (
                            <ToggleLeft className="w-4 h-4" />
                          )}
                          <span>{isActive ? 'Active' : 'Inactive'}</span>
                        </button>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openLiveTestForAccount(ub)}
                            className="p-1.5 rounded-lg text-neutral-500 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                            title="Send live test text message"
                          >
                            <Send className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => loadAccountIntoWizard(ub, 1, 'phone')}
                            className="p-1.5 rounded-lg text-neutral-500 hover:text-sky-600 hover:bg-sky-50 dark:hover:bg-sky-950/40"
                            title="Edit 6-step configuration & MTProto server"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePingAccount(ub)}
                            disabled={isBusy}
                            className="p-1.5 rounded-lg text-neutral-500 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 disabled:opacity-40"
                            title="Ping Telegram DC"
                          >
                            <Activity className="w-3.5 h-3.5" />
                          </button>
                          {confirmDeleteId === ub.id ? (
                            <div className="inline-flex items-center gap-1 ml-1">
                              <button
                                type="button"
                                onClick={() => handleDeleteRow(ub.id)}
                                disabled={isBusy}
                                className="px-2 py-1 rounded bg-red-600 text-white text-[11px] font-semibold"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-1 rounded bg-neutral-200 dark:bg-neutral-800 text-[11px]"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(ub.id)}
                              className="p-1.5 rounded-lg text-neutral-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                              title="Delete account"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {filteredAccounts.length > 0 && (
          <div className="px-4 py-3 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between text-xs text-neutral-500 dark:text-neutral-400 tabular-nums">
            <div>
              Showing{' '}
              <span className="font-mono font-semibold text-neutral-900 dark:text-white">
                {safePageIndex * pageSize + 1}
              </span>
              –
              <span className="font-mono font-semibold text-neutral-900 dark:text-white">
                {Math.min((safePageIndex + 1) * pageSize, filteredAccounts.length)}
              </span>{' '}
              of{' '}
              <span className="font-mono font-semibold text-neutral-900 dark:text-white">
                {filteredAccounts.length}
              </span>{' '}
              accounts
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
                disabled={safePageIndex === 0}
                className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-800 disabled:opacity-40 hover:bg-neutral-50 dark:hover:bg-neutral-800"
              >
                Prev
              </button>
              <span className="px-2 font-mono">
                Page {safePageIndex + 1} / {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPageIndex((p) => Math.min(totalPages - 1, p + 1))}
                disabled={safePageIndex >= totalPages - 1}
                className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-800 disabled:opacity-40 hover:bg-neutral-50 dark:hover:bg-neutral-800"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Bulk Import 500+ Accounts Modal */}
      {bulkOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden">
            <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-neutral-900 dark:text-white">
                  Bulk Import 500+ Telegram Accounts
                </h3>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                  Format per line: <code className="font-mono">Phone, App API ID, App API Hash, Label, Status</code>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBulkOpen(false)}
                className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.txt"
                    onChange={handleCsvUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload CSV / TXT</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleLoadBulkSample}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Load Format Example</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="text-neutral-500">Default Country:</span>
                    <select
                      value={defaultCountryCode}
                      onChange={(e) => handleCountryDialChange(e.target.value)}
                      className="px-2 py-1 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                    >
                      <option value="">Intl (+)</option>
                      {COUNTRY_DIAL_CODES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-neutral-500">Default Status:</span>
                    <select
                      value={bulkDefaultStatus}
                      onChange={(e) => setBulkDefaultStatus(e.target.value as 'inactive' | 'active')}
                      className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-xs"
                    >
                      <option value="inactive">Inactive (Verify later via QR/OTP)</option>
                      <option value="active">Active (If already verified)</option>
                    </select>
                  </div>
                </div>
              </div>

              <textarea
                rows={9}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder={'+8801711000001, 24910001, a1b2c3d4e5f60718293a4b5c6d7e8f90, Sales 01, inactive\n+8801711000002, 24910002, b2c3d4e5f60718293a4b5c6d7e8f90a1, Sales 02, inactive'}
                className="w-full p-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono text-neutral-900 dark:text-white focus:outline-none focus:border-sky-500"
              />

              {bulkResult && (
                <div className="p-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-xs space-y-1">
                  <div className="font-semibold text-neutral-900 dark:text-white tabular-nums">
                    Created: {bulkResult.createdCount} · Updated: {bulkResult.updatedCount} · Skipped: {bulkResult.skippedCount}
                  </div>
                  {bulkResult.errors.slice(0, 5).map((err, i) => (
                    <div key={i} className="text-red-500 font-mono text-[11px]">
                      Row {err.index} ({err.phone || 'empty'}): {err.error}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <span className="text-xs font-mono tabular-nums text-neutral-500">
                  {parsedBulkRows.length} rows ready to import
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setBulkOpen(false)}
                    className="px-3.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-600 dark:text-neutral-300"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkSubmit}
                    disabled={bulkLoading || parsedBulkRows.length === 0}
                    className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold"
                  >
                    {bulkLoading ? 'Importing Batch...' : `Import ${parsedBulkRows.length} Accounts`}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
