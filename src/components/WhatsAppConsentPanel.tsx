import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ShieldCheck,
  AlertTriangle,
  Send,
  QrCode,
  Copy,
  Download,
  RefreshCw,
  CheckCircle2,
  Clock,
  Ban,
  Search,
  Lock,
  Save,
} from 'lucide-react';

type WaConsentStatus =
  | 'not_requested'
  | 'consent_requested'
  | 'explicit_opt_in'
  | 'declined'
  | 'opted_out'
  | 'expired';

interface WaConsentSettings {
  templateName: string;
  languageCode: string;
  templateBodyPreview: string;
  expiryDays: number;
  businessPhoneNumber: string;
  prefilledOptInText: string;
  affirmativeKeywords: string[];
  negativeKeywords: string[];
  updatedAt: string;
}

interface WaConsentRecord {
  phoneDigits: string;
  phoneNumber: string;
  contactId?: string;
  name?: string;
  status: WaConsentStatus;
  consentRequestSentAt?: string | null;
  consentTemplateName?: string | null;
  consentRequestMessageId?: string | null;
  consentConfirmedAt?: string | null;
  consentEvidenceMessageId?: string | null;
  consentReplyText?: string | null;
  expiresAt?: string | null;
  updatedAt: string;
}

interface WaConsentContact {
  id: string;
  name: string;
  phoneNumber: string;
  consentStatus: WaConsentStatus;
  optInStatus?: string;
  consentRequestSentAt?: string | null;
  consentConfirmedAt?: string | null;
}

interface WaConsentStateResponse {
  success: boolean;
  settings: WaConsentSettings;
  summary: {
    total: number;
    consent_requested: number;
    explicit_opt_in: number;
    opted_out: number;
    declined: number;
    expired: number;
  };
  records: WaConsentRecord[];
  contacts: WaConsentContact[];
  policy?: {
    status: string;
    requireExplicitOptIn: boolean;
    minDelaySec: number;
    maxDelaySec: number;
    breakAfterCount: number;
    breakDurationSec: number;
  };
}

interface WhatsAppConsentPanelProps {
  isAdmin: boolean;
  authToken?: string | null;
}

const STATUS_STYLE: Record<WaConsentStatus, { label: string; cls: string }> = {
  not_requested: {
    label: 'Not Requested',
    cls: 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
  },
  consent_requested: {
    label: 'Pending Reply (Blocked)',
    cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  },
  explicit_opt_in: {
    label: 'Explicit Opt-In',
    cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
  },
  declined: {
    label: 'Declined',
    cls: 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300',
  },
  opted_out: {
    label: 'Opted Out (Suppressed)',
    cls: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300',
  },
  expired: {
    label: 'Expired',
    cls: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  },
};

function isEligibleForConsentRequest(status: WaConsentStatus): boolean {
  return status === 'not_requested' || status === 'expired' || status === 'declined';
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '—';
  return d.toLocaleString();
}

export const WhatsAppConsentPanel: React.FC<WhatsAppConsentPanelProps> = ({ isAdmin, authToken }) => {
  const [state, setState] = useState<WaConsentStateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [settingsDraft, setSettingsDraft] = useState({
    templateName: 'optin_consent_v1',
    languageCode: 'en_US',
    templateBodyPreview: '',
    expiryDays: 14,
    businessPhoneNumber: '',
    prefilledOptInText: 'YES, I would like to subscribe to WhatsApp updates.',
    affirmativeKeywordsText: '',
    negativeKeywordsText: '',
  });

  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkResult, setBulkResult] = useState<{
    requestedCount: number;
    skippedCount: number;
    failedCount: number;
    pausedForBreak: boolean;
    simulatedCount: number;
  } | null>(null);

  const [qrResult, setQrResult] = useState<{ waLink: string; qrDataUrl: string } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const headers = useMemo(() => {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) h.Authorization = `Bearer ${authToken}`;
    return h;
  }, [authToken]);

  const flash = (type: 'ok' | 'err', text: string) => {
    setFeedback({ type, text });
    window.setTimeout(() => setFeedback((cur) => (cur?.text === text ? null : cur)), 6000);
  };

  const fetchState = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/whatsapp/consent/state', {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      const data: WaConsentStateResponse & { error?: string } = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to load WhatsApp consent state.');
      }
      setState(data);
      setSettingsDraft({
        templateName: data.settings.templateName,
        languageCode: data.settings.languageCode,
        templateBodyPreview: data.settings.templateBodyPreview,
        expiryDays: data.settings.expiryDays,
        businessPhoneNumber: data.settings.businessPhoneNumber || '',
        prefilledOptInText: data.settings.prefilledOptInText || '',
        affirmativeKeywordsText: (data.settings.affirmativeKeywords || []).join(', '),
        negativeKeywordsText: (data.settings.negativeKeywords || []).join(', '),
      });
    } catch (err: any) {
      flash('err', err?.message || 'Unable to fetch WhatsApp consent state.');
    } finally {
      setLoading(false);
    }
  }, [authToken]);

  useEffect(() => {
    void fetchState();
    const id = window.setInterval(() => void fetchState(), 20000);
    return () => window.clearInterval(id);
  }, [fetchState]);

  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = state?.contacts || [];
    if (!q) return list;
    return list.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.phoneNumber.toLowerCase().includes(q) ||
        c.consentStatus.toLowerCase().includes(q)
    );
  }, [state?.contacts, search]);

  const eligibleFilteredIds = useMemo(
    () => filteredContacts.filter((c) => isEligibleForConsentRequest(c.consentStatus)).map((c) => c.id),
    [filteredContacts]
  );

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setBusy(true);
    try {
      const res = await fetch('/api/v1/whatsapp/consent/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          templateName: settingsDraft.templateName.trim(),
          languageCode: settingsDraft.languageCode.trim() || 'en_US',
          templateBodyPreview: settingsDraft.templateBodyPreview,
          expiryDays: Number(settingsDraft.expiryDays) || 14,
          businessPhoneNumber: settingsDraft.businessPhoneNumber.trim(),
          prefilledOptInText: settingsDraft.prefilledOptInText,
          affirmativeKeywords: settingsDraft.affirmativeKeywordsText,
          negativeKeywords: settingsDraft.negativeKeywordsText,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to save consent settings.');
      }
      flash('ok', 'WhatsApp consent template and keyword rules saved.');
      await fetchState();
    } catch (err: any) {
      flash('err', err?.message || 'Error saving consent settings.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendBulkConsent = async () => {
    if (selectedIds.length === 0) {
      flash('err', 'Select at least one eligible contact first.');
      return;
    }
    setBusy(true);
    setBulkResult(null);
    try {
      const res = await fetch('/api/v1/whatsapp/consent/send-bulk', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          contactIds: selectedIds,
          templateName: settingsDraft.templateName.trim() || undefined,
          languageCode: settingsDraft.languageCode.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Bulk consent request failed.');
      }
      const simulatedCount = Array.isArray(data.results)
        ? data.results.filter((r: any) => r.simulated).length
        : 0;
      setBulkResult({
        requestedCount: data.requestedCount || 0,
        skippedCount: data.skippedCount || 0,
        failedCount: data.failedCount || 0,
        pausedForBreak: Boolean(data.pausedForBreak),
        simulatedCount,
      });
      setSelectedIds([]);
      flash(
        'ok',
        `Queued ${data.requestedCount || 0} consent request(s) as pending (consent_requested). Opt-in is NOT granted until contacts reply YES.`
      );
      await fetchState();
    } catch (err: any) {
      flash('err', err?.message || 'Unable to send bulk consent requests.');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateQr = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/v1/whatsapp/consent/qr', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          businessPhoneNumber: settingsDraft.businessPhoneNumber.trim(),
          prefilledOptInText: settingsDraft.prefilledOptInText.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to generate opt-in QR code.');
      }
      setQrResult({ waLink: data.waLink, qrDataUrl: data.qrDataUrl });
      flash('ok', 'Generated wa.me opt-in link and QR code.');
    } catch (err: any) {
      flash('err', err?.message || 'QR code generation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyWaLink = async () => {
    if (!qrResult?.waLink) return;
    try {
      await navigator.clipboard.writeText(qrResult.waLink);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      flash('err', 'Clipboard access was blocked by the browser.');
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const summary = state?.summary || {
    total: 0,
    consent_requested: 0,
    explicit_opt_in: 0,
    opted_out: 0,
    declined: 0,
    expired: 0,
  };

  return (
    <div className="mb-5 rounded-xl border border-emerald-500/35 bg-emerald-50/40 dark:bg-emerald-950/15 p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <h4 className="text-sm font-bold text-neutral-900 dark:text-white">
              WhatsApp Consent Manager — Strict Opt-In Workflow
            </h4>
          </div>
          <p className="text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-100/80 dark:bg-amber-950/50 border border-amber-500/30 rounded-lg px-2.5 py-1.5 inline-flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>
              Sending consent request ≠ establishing an opt-in. Contacts stay blocked from promotional bulk until they explicitly reply YES.
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => void fetchState()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {feedback && (
        <div
          className={`px-3 py-2 rounded-lg text-xs font-medium border ${
            feedback.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-800 dark:text-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="rounded-lg border border-amber-500/30 bg-white dark:bg-neutral-900 p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
            <Clock className="w-3.5 h-3.5" />
            Pending (consent_requested)
          </div>
          <div className="text-xl font-bold text-neutral-900 dark:text-white mt-1">{summary.consent_requested}</div>
          <div className="text-[10px] text-neutral-500">Blocked from bulk promo</div>
        </div>
        <div className="rounded-lg border border-emerald-500/30 bg-white dark:bg-neutral-900 p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Confirmed (explicit_opt_in)
          </div>
          <div className="text-xl font-bold text-neutral-900 dark:text-white mt-1">{summary.explicit_opt_in}</div>
          <div className="text-[10px] text-neutral-500">Verified by inbound reply</div>
        </div>
        <div className="rounded-lg border border-rose-500/30 bg-white dark:bg-neutral-900 p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
            <Ban className="w-3.5 h-3.5" />
            Opted Out
          </div>
          <div className="text-xl font-bold text-neutral-900 dark:text-white mt-1">{summary.opted_out}</div>
          <div className="text-[10px] text-neutral-500">Auto-added to suppression list</div>
        </div>
        <div className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-neutral-600 dark:text-neutral-300">
            <Clock className="w-3.5 h-3.5" />
            Expired
          </div>
          <div className="text-xl font-bold text-neutral-900 dark:text-white mt-1">{summary.expired}</div>
          <div className="text-[10px] text-neutral-500">Eligible for re-request</div>
        </div>
      </div>

      {/* Template Settings + QR Code Generator */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <form
          onSubmit={handleSaveSettings}
          className="lg:col-span-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h5 className="text-xs font-bold text-neutral-900 dark:text-white">
              Meta Approved Consent Template &amp; Reply Keywords
            </h5>
            {!isAdmin && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                <Lock className="w-3 h-3" /> Admin only
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                Meta Template Name
              </label>
              <input
                type="text"
                value={settingsDraft.templateName}
                onChange={(e) => setSettingsDraft((d) => ({ ...d, templateName: e.target.value }))}
                disabled={!isAdmin}
                placeholder="optin_consent_v1"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                Language Code
              </label>
              <input
                type="text"
                value={settingsDraft.languageCode}
                onChange={(e) => setSettingsDraft((d) => ({ ...d, languageCode: e.target.value }))}
                disabled={!isAdmin}
                placeholder="en_US"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                Request Expiry (Days)
              </label>
              <input
                type="number"
                min={1}
                max={365}
                value={settingsDraft.expiryDays}
                onChange={(e) => setSettingsDraft((d) => ({ ...d, expiryDays: Number(e.target.value) || 14 }))}
                disabled={!isAdmin}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white disabled:opacity-60"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
              Template Body Preview
            </label>
            <textarea
              rows={2}
              value={settingsDraft.templateBodyPreview}
              onChange={(e) => setSettingsDraft((d) => ({ ...d, templateBodyPreview: e.target.value }))}
              disabled={!isAdmin}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white disabled:opacity-60"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 mb-1">
                Opt-In Keywords (comma-separated)
              </label>
              <input
                type="text"
                value={settingsDraft.affirmativeKeywordsText}
                onChange={(e) => setSettingsDraft((d) => ({ ...d, affirmativeKeywordsText: e.target.value }))}
                disabled={!isAdmin}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-rose-700 dark:text-rose-400 mb-1">
                Opt-Out Keywords (comma-separated)
              </label>
              <input
                type="text"
                value={settingsDraft.negativeKeywordsText}
                onChange={(e) => setSettingsDraft((d) => ({ ...d, negativeKeywordsText: e.target.value }))}
                disabled={!isAdmin}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white disabled:opacity-60"
              />
            </div>
          </div>

          {isAdmin && (
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                Save Consent Rules
              </button>
            </div>
          )}
        </form>

        {/* wa.me Link & QR Generator */}
        <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5 space-y-2.5">
          <div className="flex items-center gap-1.5">
            <QrCode className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <h5 className="text-xs font-bold text-neutral-900 dark:text-white">
              wa.me Opt-In Link &amp; QR Code
            </h5>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
              Business Number (with country code)
            </label>
            <input
              type="text"
              value={settingsDraft.businessPhoneNumber}
              onChange={(e) => setSettingsDraft((d) => ({ ...d, businessPhoneNumber: e.target.value }))}
              placeholder="+8801XXXXXXXXX"
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
              Prefilled Opt-In Message
            </label>
            <input
              type="text"
              value={settingsDraft.prefilledOptInText}
              onChange={(e) => setSettingsDraft((d) => ({ ...d, prefilledOptInText: e.target.value }))}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white"
            />
          </div>

          <button
            type="button"
            onClick={() => void handleGenerateQr()}
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold disabled:opacity-60"
          >
            <QrCode className="w-3.5 h-3.5" />
            Generate Link &amp; QR
          </button>

          {qrResult && (
            <div className="pt-2 space-y-2 border-t border-neutral-200 dark:border-neutral-800 text-center">
              <img
                src={qrResult.qrDataUrl}
                alt="WhatsApp Opt-In QR Code"
                className="w-36 h-36 mx-auto rounded-lg border border-neutral-200 bg-white p-1"
              />
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyWaLink()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-300 dark:border-neutral-700 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800"
                >
                  <Copy className="w-3 h-3" />
                  {copiedLink ? 'Copied' : 'Copy Link'}
                </button>
                <a
                  href={qrResult.qrDataUrl}
                  download="whatsapp-optin-qr.png"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-300 dark:border-neutral-700 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800"
                >
                  <Download className="w-3 h-3" />
                  Download PNG
                </a>
              </div>
              <p className="text-[10px] text-neutral-500 break-all">{qrResult.waLink}</p>
            </div>
          )}
        </div>
      </div>

      {/* Bulk Consent Request Sender */}
      <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h5 className="text-xs font-bold text-neutral-900 dark:text-white">
              Bulk Consent Request Sender (Template Only)
            </h5>
            <p className="text-[11px] text-neutral-500">
              Contacts already pending (consent_requested), explicitly opted in, or opted out are automatically disabled to prevent re-spam.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search contacts..."
                className="pl-7 pr-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white w-44"
              />
            </div>
            <button
              type="button"
              onClick={() => setSelectedIds(eligibleFilteredIds)}
              className="px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800"
            >
              Select All Eligible ({eligibleFilteredIds.length})
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => void handleSendBulkConsent()}
              disabled={busy || selectedIds.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              Send Bulk Consent Request ({selectedIds.length})
            </button>
          </div>
        </div>

        {bulkResult && (
          <div className="rounded-lg border border-sky-500/30 bg-sky-50/70 dark:bg-sky-950/30 px-3 py-2 text-xs text-sky-900 dark:text-sky-200 flex flex-wrap gap-3">
            <span><strong>Requested (Pending):</strong> {bulkResult.requestedCount}</span>
            <span><strong>Skipped:</strong> {bulkResult.skippedCount}</span>
            <span><strong>Failed:</strong> {bulkResult.failedCount}</span>
            {bulkResult.simulatedCount > 0 && (
              <span className="text-amber-700 dark:text-amber-300">
                <strong>Simulated (no live WA credentials):</strong> {bulkResult.simulatedCount}
              </span>
            )}
            {bulkResult.pausedForBreak && (
              <span className="text-amber-700 dark:text-amber-300 font-semibold">
                Paused early due to Bridge Pool break or safeguard.
              </span>
            )}
          </div>
        )}

        <div className="max-h-56 overflow-y-auto border border-neutral-200 dark:border-neutral-800 rounded-lg">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
              <tr>
                <th className="px-2.5 py-2 w-8"></th>
                <th className="px-2.5 py-2">Contact</th>
                <th className="px-2.5 py-2">Phone</th>
                <th className="px-2.5 py-2">Consent Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {filteredContacts.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-3 py-4 text-center text-neutral-500">
                    No CRM contacts with valid WhatsApp phone numbers found.
                  </td>
                </tr>
              ) : (
                filteredContacts.map((c) => {
                  const eligible = isEligibleForConsentRequest(c.consentStatus);
                  const style = STATUS_STYLE[c.consentStatus] || STATUS_STYLE.not_requested;
                  return (
                    <tr
                      key={c.id}
                      className={eligible ? 'hover:bg-neutral-50 dark:hover:bg-neutral-800/40' : 'opacity-65'}
                    >
                      <td className="px-2.5 py-1.5">
                        <input
                          type="checkbox"
                          disabled={!eligible}
                          checked={selectedIds.includes(c.id)}
                          onChange={() => toggleSelect(c.id)}
                          className="rounded border-neutral-300"
                        />
                      </td>
                      <td className="px-2.5 py-1.5 font-medium text-neutral-900 dark:text-white">{c.name}</td>
                      <td className="px-2.5 py-1.5 font-mono text-[11px] text-neutral-600 dark:text-neutral-300">
                        {c.phoneNumber}
                      </td>
                      <td className="px-2.5 py-1.5">
                        <span className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-semibold ${style.cls}`}>
                          {style.label}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Consent Audit Proof Log */}
      <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h5 className="text-xs font-bold text-neutral-900 dark:text-white">
            Consent Audit Proof Log ({state?.records?.length || 0})
          </h5>
          <span className="text-[10px] text-neutral-500">
            Stores template ID, request time, reply text &amp; evidence message ID
          </span>
        </div>

        <div className="max-h-56 overflow-y-auto border border-neutral-200 dark:border-neutral-800 rounded-lg">
          <table className="w-full text-left text-[11px]">
            <thead className="sticky top-0 bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
              <tr>
                <th className="px-2.5 py-1.5">Phone</th>
                <th className="px-2.5 py-1.5">Name</th>
                <th className="px-2.5 py-1.5">Status</th>
                <th className="px-2.5 py-1.5">Requested At</th>
                <th className="px-2.5 py-1.5">Confirmed At</th>
                <th className="px-2.5 py-1.5">Reply Text</th>
                <th className="px-2.5 py-1.5">Evidence Msg ID</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {!state?.records || state.records.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-4 text-center text-neutral-500">
                    No consent audit records yet. Send a consent request or receive a WhatsApp opt-in reply to start logging.
                  </td>
                </tr>
              ) : (
                state.records.map((r) => {
                  const style = STATUS_STYLE[r.status] || STATUS_STYLE.not_requested;
                  return (
                    <tr key={r.phoneDigits}>
                      <td className="px-2.5 py-1.5 font-mono text-neutral-700 dark:text-neutral-200">{r.phoneNumber}</td>
                      <td className="px-2.5 py-1.5 text-neutral-900 dark:text-white">{r.name || '—'}</td>
                      <td className="px-2.5 py-1.5">
                        <span className={`inline-flex px-1.5 py-0.5 rounded text-[10px] font-semibold ${style.cls}`}>
                          {style.label}
                        </span>
                      </td>
                      <td className="px-2.5 py-1.5 text-neutral-500 whitespace-nowrap">{formatDateTime(r.consentRequestSentAt)}</td>
                      <td className="px-2.5 py-1.5 text-neutral-500 whitespace-nowrap">{formatDateTime(r.consentConfirmedAt)}</td>
                      <td className="px-2.5 py-1.5 text-neutral-700 dark:text-neutral-300 max-w-[160px] truncate">
                        {r.consentReplyText || '—'}
                      </td>
                      <td className="px-2.5 py-1.5 font-mono text-[10px] text-neutral-500 max-w-[140px] truncate">
                        {r.consentEvidenceMessageId || r.consentRequestMessageId || '—'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
