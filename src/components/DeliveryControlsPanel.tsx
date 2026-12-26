import React, { useCallback, useEffect, useState } from 'react';
import {
  ShieldAlert,
  ShieldCheck,
  Clock,
  Activity,
  Ban,
  Play,
  Pause,
  Square,
  RefreshCw,
  Trash2,
  Plus,
  Lock,
  CheckCircle2,
  AlertTriangle,
  Database,
  CalendarClock,
} from 'lucide-react';

interface KillSwitchState {
  enabled: boolean;
  reason: string;
  activatedAt: string | null;
  activatedBy: string | null;
  updatedAt: string;
}

interface QuietHoursConfig {
  enabled: boolean;
  timeZone: string;
  startHour: number;
  startMinute: number;
  endHour: number;
  endMinute: number;
  applyToAllChannels: boolean;
}

interface QuietHoursEvaluation {
  isQuiet: boolean;
  timeZone: string;
  localTimeFormatted: string;
  resumeAt: string | null;
}

interface CircuitBreakerState {
  channel: string;
  status: 'closed' | 'open' | 'half_open';
  consecutiveErrors: number;
  errorThreshold: number;
  cooldownSeconds: number;
  cooldownUntil: string | null;
  lastError: string | null;
  lastFailureAt: string | null;
  lastSuccessAt: string | null;
}

interface SuppressionEntry {
  id: string;
  value: string;
  type: 'phone' | 'email' | 'username' | 'telegram_uid' | 'contact_id';
  channel: string;
  reason: string;
  source: string;
  createdAt: string;
  createdBy: string;
}

interface QueueJobSummary {
  campaignId: string;
  campaignName: string;
  channel: string;
  status: string;
  totalTargets: number;
  sentCount: number;
  failedCount: number;
  skippedCount: number;
  pausedReason?: string | null;
  resumeAt?: string | null;
  scheduledStartAt?: string | null;
  lastProcessedJobId?: string | null;
  consecutiveErrors: number;
  updatedAt: string;
}

interface ControlsStateResponse {
  success: boolean;
  killSwitch: KillSwitchState;
  quietHours: QuietHoursConfig;
  quietHoursEvaluation: QuietHoursEvaluation;
  circuitBreakers: CircuitBreakerState[];
  suppressionList: SuppressionEntry[];
  suppressionCount: number;
  jobs: QueueJobSummary[];
  deliveredLedgerCount: number;
  security: {
    vaultKeyPersistent: boolean;
    hmacDefaultEnabled: boolean;
    totalModules: number;
    hmacEnabledCount: number;
  };
}

const TIME_ZONES = [
  'Asia/Dhaka',
  'UTC',
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
];

const CHANNELS = [
  'all',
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

const STATUS_BADGES: Record<string, string> = {
  running: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  queued: 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
  scheduled: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
  paused: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  stopped: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
  completed: 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
  failed: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300',
};

interface DeliveryControlsPanelProps {
  isAdmin: boolean;
}

export const DeliveryControlsPanel: React.FC<DeliveryControlsPanelProps> = ({ isAdmin }) => {
  const [state, setState] = useState<ControlsStateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [ksReason, setKsReason] = useState('');
  const [qhDraft, setQhDraft] = useState<QuietHoursConfig>({
    enabled: false,
    timeZone: 'Asia/Dhaka',
    startHour: 22,
    startMinute: 0,
    endHour: 8,
    endMinute: 0,
    applyToAllChannels: true,
  });

  const [supValue, setSupValue] = useState('');
  const [supType, setSupType] = useState<SuppressionEntry['type']>('phone');
  const [supChannel, setSupChannel] = useState('all');
  const [supReason, setSupReason] = useState('Manual DNC / Unsubscribe');
  const [supSearch, setSupSearch] = useState('');

  const [resumeDrafts, setResumeDrafts] = useState<Record<string, string>>({});

  const flash = (type: 'ok' | 'err', text: string) => {
    setFeedback({ type, text });
    window.setTimeout(() => setFeedback((cur) => (cur?.text === text ? null : cur)), 5000);
  };

  const fetchState = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/controls/state');
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to load safeguards state.');
      }
      setState(data);
      setQhDraft(data.quietHours);
    } catch (err: any) {
      flash('err', err?.message || 'Unable to fetch safeguards state.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchState();
    const id = window.setInterval(() => void fetchState(), 15000);
    return () => window.clearInterval(id);
  }, [fetchState]);

  const toggleKillSwitch = async (enabled: boolean) => {
    setBusy(true);
    try {
      const res = await fetch('/api/v1/kill-switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled, reason: ksReason.trim() || undefined }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) throw new Error(data?.error || 'Failed to update Kill Switch.');
      flash(
        'ok',
        enabled
          ? `Global Kill Switch ENABLED — halted ${data.haltedJobs || 0} active campaign(s).`
          : 'Global Kill Switch disabled — delivery allowed again.'
      );
      setKsReason('');
      await fetchState();
    } catch (err: any) {
      flash('err', err?.message || 'Kill Switch update failed.');
    } finally {
      setBusy(false);
    }
  };

  const saveQuietHours = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/v1/quiet-hours', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(qhDraft),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) throw new Error(data?.error || 'Failed to save Quiet Hours.');
      flash('ok', `Quiet Hours saved (${data.quietHours.timeZone}).`);
      await fetchState();
    } catch (err: any) {
      flash('err', err?.message || 'Quiet Hours update failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCircuitAction = async (channel: string, action: 'trip' | 'reset') => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/circuit-breakers/${channel}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: action === 'trip' ? 'Manual outage pause' : undefined }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) throw new Error(data?.error || 'Circuit breaker action failed.');
      flash('ok', `${channel.toUpperCase()} circuit breaker ${action === 'trip' ? 'OPENED' : 'RESET'}.`);
      await fetchState();
    } catch (err: any) {
      flash('err', err?.message || 'Circuit breaker update failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddSuppression = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supValue.trim()) return;
    setBusy(true);
    try {
      const res = await fetch('/api/v1/suppression', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          value: supValue.trim(),
          type: supType,
          channel: supChannel,
          reason: supReason.trim() || 'Manual suppression',
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) throw new Error(data?.error || 'Could not add entry.');
      setSupValue('');
      flash('ok', `Blocked ${data.entry.value} (${data.entry.channel.toUpperCase()}).`);
      await fetchState();
    } catch (err: any) {
      flash('err', err?.message || 'Failed adding suppression entry.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSuppression = async (id: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/suppression/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data?.success) throw new Error(data?.error || 'Delete failed.');
      flash('ok', 'Removed from suppression list.');
      await fetchState();
    } catch (err: any) {
      flash('err', err?.message || 'Failed removing entry.');
    } finally {
      setBusy(false);
    }
  };

  const handleJobAction = async (
    campaignId: string,
    action: 'start' | 'pause' | 'resume' | 'stop',
    resumeAt?: string
  ) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/campaigns/${encodeURIComponent(campaignId)}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(resumeAt ? { resumeAt } : {}),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) throw new Error(data?.error || `Failed to ${action} campaign.`);
      flash('ok', `Campaign ${campaignId}: ${data.status || action}.`);
      await fetchState();
    } catch (err: any) {
      flash('err', err?.message || `Action "${action}" failed.`);
    } finally {
      setBusy(false);
    }
  };

  const filteredSuppression = (state?.suppressionList || []).filter((e) => {
    if (!supSearch.trim()) return true;
    const q = supSearch.toLowerCase();
    return (
      e.value.toLowerCase().includes(q) ||
      e.reason.toLowerCase().includes(q) ||
      e.channel.toLowerCase().includes(q) ||
      e.type.toLowerCase().includes(q)
    );
  });

  if (loading && !state) {
    return (
      <div className="p-8 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 flex items-center justify-center gap-2 text-xs text-neutral-500">
        <RefreshCw className="w-4 h-4 animate-spin" />
        <span>Loading safeguards &amp; delivery controls...</span>
      </div>
    );
  }

  const ks = state?.killSwitch;
  const qhEval = state?.quietHoursEvaluation;
  const sec = state?.security;

  return (
    <div className="space-y-5">
      {feedback && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-xs font-medium flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200'
          }`}
        >
          {feedback.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Top Row: Global Kill Switch & Security Hardening */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div
          className={`p-5 rounded-xl border ${
            ks?.enabled
              ? 'border-rose-400 bg-rose-50/70 dark:border-rose-700 dark:bg-rose-950/30'
              : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div
                className={`p-2 rounded-lg ${
                  ks?.enabled
                    ? 'bg-rose-600 text-white'
                    : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200'
                }`}
              >
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
                  Global Kill Switch
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  Instant emergency stop across Telegram &amp; all omnichannel dispatches
                </p>
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold uppercase tracking-wide ${
                ks?.enabled
                  ? 'bg-rose-600 text-white'
                  : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
              }`}
            >
              {ks?.enabled ? 'Halted' : 'Armed'}
            </span>
          </div>

          {ks?.enabled && (
            <div className="mt-3 text-xs text-rose-700 dark:text-rose-300 bg-white/70 dark:bg-neutral-900/60 px-3 py-2 rounded-lg border border-rose-200 dark:border-rose-800">
              Active since {ks.activatedAt ? new Date(ks.activatedAt).toLocaleString() : 'now'} by{' '}
              <strong>{ks.activatedBy || 'Admin'}</strong>
              {ks.reason ? ` — ${ks.reason}` : ''}
            </div>
          )}

          {isAdmin && (
            <div className="mt-3 flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={ksReason}
                onChange={(e) => setKsReason(e.target.value)}
                placeholder="Reason (optional, e.g. provider outage)"
                className="flex-1 px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-white"
              />
              {ks?.enabled ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void toggleKillSwitch(false)}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 whitespace-nowrap"
                >
                  Re-enable Sending
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void toggleKillSwitch(true)}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50 whitespace-nowrap"
                >
                  Emergency Stop All
                </button>
              )}
            </div>
          )}
        </div>

        {/* Security & Persistence Status */}
        <div className="p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-lg bg-sky-100 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
                  Security &amp; Persistence Safeguards
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  REST API v1 ready under <code className="font-mono">/api/v1/*</code>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void fetchState()}
              className="p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500"
              title="Refresh"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div
              className={`p-3 rounded-lg border ${
                sec?.vaultKeyPersistent
                  ? 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-800 dark:bg-emerald-950/30'
                  : 'border-amber-200 bg-amber-50/60 dark:border-amber-800 dark:bg-amber-950/30'
              }`}
            >
              <div className="font-semibold text-neutral-900 dark:text-white flex items-center gap-1.5">
                {sec?.vaultKeyPersistent ? (
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                )}
                <span>VAULT_ENCRYPTION_KEY</span>
              </div>
              <p className="text-[11px] text-neutral-600 dark:text-neutral-300 mt-1">
                {sec?.vaultKeyPersistent
                  ? 'Configured persistently via environment secret.'
                  : 'Not set in env — add VAULT_ENCRYPTION_KEY in Settings > Secrets so encrypted keys survive restarts.'}
              </p>
            </div>

            <div className="p-3 rounded-lg border border-emerald-200 bg-emerald-50/60 dark:border-emerald-800 dark:bg-emerald-950/30">
              <div className="font-semibold text-neutral-900 dark:text-white flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                <span>Webhook HMAC Verification</span>
              </div>
              <p className="text-[11px] text-neutral-600 dark:text-neutral-300 mt-1">
                Default enabled for new webhooks. Active on{' '}
                <strong>
                  {sec?.hmacEnabledCount ?? 0}/{sec?.totalModules ?? 0}
                </strong>{' '}
                modules.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4 text-[11px] text-neutral-500 dark:text-neutral-400 pt-1">
            <span className="flex items-center gap-1">
              <Database className="w-3.5 h-3.5" />
              Duplicate Ledger: <strong className="text-neutral-800 dark:text-neutral-200">{state?.deliveredLedgerCount ?? 0}</strong> keys
            </span>
            <span className="flex items-center gap-1">
              <Ban className="w-3.5 h-3.5" />
              Suppressed: <strong className="text-neutral-800 dark:text-neutral-200">{state?.suppressionCount ?? 0}</strong>
            </span>
          </div>
        </div>
      </div>

      {/* Quiet Hours & Time Zones */}
      <div className="p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-indigo-100 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400">
              <Clock className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
                Quiet Hours &amp; Time Zone Compliance
              </h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Current local time ({qhEval?.timeZone}): <strong>{qhEval?.localTimeFormatted}</strong>
                {qhEval?.isQuiet && qhEval.resumeAt ? (
                  <span className="ml-2 text-amber-600 dark:text-amber-400 font-semibold">
                    Quiet now — auto-resumes {new Date(qhEval.resumeAt).toLocaleString()}
                  </span>
                ) : (
                  <span className="ml-2 text-emerald-600 dark:text-emerald-400 font-semibold">
                    Sending window open
                  </span>
                )}
              </p>
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs font-semibold text-neutral-700 dark:text-neutral-200">
            <input
              type="checkbox"
              disabled={!isAdmin}
              checked={qhDraft.enabled}
              onChange={(e) => setQhDraft((p) => ({ ...p, enabled: e.target.checked }))}
              className="rounded border-neutral-300"
            />
            Enable Quiet Hours
          </label>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-neutral-500 font-medium">Time Zone</span>
            <select
              disabled={!isAdmin}
              value={qhDraft.timeZone}
              onChange={(e) => setQhDraft((p) => ({ ...p, timeZone: e.target.value }))}
              className="w-full px-2.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-white"
            >
              {TIME_ZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-neutral-500 font-medium">Start (Quiet From)</span>
            <input
              type="time"
              disabled={!isAdmin}
              value={`${String(qhDraft.startHour).padStart(2, '0')}:${String(qhDraft.startMinute).padStart(2, '0')}`}
              onChange={(e) => {
                const [h, m] = e.target.value.split(':').map(Number);
                if (Number.isFinite(h) && Number.isFinite(m)) {
                  setQhDraft((p) => ({ ...p, startHour: h, startMinute: m }));
                }
              }}
              className="w-full px-2.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-white"
            />
          </label>

          <label className="space-y-1">
            <span className="text-neutral-500 font-medium">End (Resume At)</span>
            <input
              type="time"
              disabled={!isAdmin}
              value={`${String(qhDraft.endHour).padStart(2, '0')}:${String(qhDraft.endMinute).padStart(2, '0')}`}
              onChange={(e) => {
                const [h, m] = e.target.value.split(':').map(Number);
                if (Number.isFinite(h) && Number.isFinite(m)) {
                  setQhDraft((p) => ({ ...p, endHour: h, endMinute: m }));
                }
              }}
              className="w-full px-2.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-white"
            />
          </label>

          <div className="flex items-end">
            <button
              type="button"
              disabled={!isAdmin || busy}
              onClick={() => void saveQuietHours()}
              className="w-full px-3 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50"
            >
              Save Quiet Hours
            </button>
          </div>
        </div>
      </div>

      {/* Unified Circuit Breakers (All 10 Channels) */}
      <div className="p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
              Unified Circuit Breakers (All 10 Channels)
            </h3>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Automatically pauses a channel after consecutive API errors and cools down before half-open recovery
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {(state?.circuitBreakers || []).map((b) => {
            const isOpen = b.status === 'open';
            const isHalf = b.status === 'half_open';
            return (
              <div
                key={b.channel}
                className={`p-3 rounded-lg border text-xs flex flex-col justify-between gap-2 ${
                  isOpen
                    ? 'border-rose-300 bg-rose-50/70 dark:border-rose-800 dark:bg-rose-950/30'
                    : isHalf
                    ? 'border-amber-300 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/30'
                    : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-950/50'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-bold uppercase text-neutral-900 dark:text-white">
                      {b.channel.replace('_', ' ')}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                        isOpen
                          ? 'bg-rose-600 text-white'
                          : isHalf
                          ? 'bg-amber-500 text-white'
                          : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                      }`}
                    >
                      {b.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-neutral-500 mt-1 tabular-nums">
                    Errors: <strong>{b.consecutiveErrors}</strong> / {b.errorThreshold}
                  </p>
                  {b.lastError && (
                    <p className="text-[10px] text-rose-600 dark:text-rose-400 mt-1 line-clamp-2" title={b.lastError}>
                      {b.lastError}
                    </p>
                  )}
                </div>

                {isAdmin && (
                  <div className="flex gap-1.5">
                    {isOpen || isHalf ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleCircuitAction(b.channel, 'reset')}
                        className="flex-1 py-1 rounded text-[10px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white"
                      >
                        Reset
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleCircuitAction(b.channel, 'trip')}
                        className="flex-1 py-1 rounded text-[10px] font-semibold bg-neutral-200 hover:bg-rose-600 hover:text-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 transition-colors"
                      >
                        Pause Channel
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Persistent Queue & Scheduled Auto-Resume */}
      <div className="p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-sky-100 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400">
            <CalendarClock className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
              Persistent Delivery Queue &amp; Scheduled Resume
            </h3>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Survives server restarts with <code className="font-mono">lastProcessedJobId</code>, <code className="font-mono">resumeAt</code>, and duplicate prevention
            </p>
          </div>
        </div>

        {(state?.jobs || []).length === 0 ? (
          <p className="text-xs text-neutral-500 py-4 text-center">
            No persistent campaign jobs recorded yet. Launch a Telegram campaign or create one via <code className="font-mono">POST /api/v1/campaigns</code>.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-500 uppercase">
                  <th className="py-2 pr-3">Campaign</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Progress</th>
                  <th className="py-2 pr-3">Last Job / Errors</th>
                  <th className="py-2 pr-3">Resume At</th>
                  <th className="py-2 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
                {(state?.jobs || []).map((job) => (
                  <tr key={job.campaignId}>
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold text-neutral-900 dark:text-white">{job.campaignName}</div>
                      <div className="text-[10px] font-mono text-neutral-400">{job.campaignId} · {job.channel}</div>
                      {job.pausedReason && (
                        <div className="text-[10px] text-amber-600 dark:text-amber-400 mt-0.5 max-w-xs truncate" title={job.pausedReason}>
                          {job.pausedReason}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${STATUS_BADGES[job.status] || STATUS_BADGES.queued}`}>
                        {job.status}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums text-[11px]">
                      {job.sentCount}/{job.totalTargets} sent · {job.failedCount} fail
                    </td>
                    <td className="py-2.5 pr-3 text-[10px] font-mono text-neutral-500">
                      <div>last: {job.lastProcessedJobId || '—'}</div>
                      <div>errs: {job.consecutiveErrors}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      {job.status === 'paused' || job.status === 'scheduled' ? (
                        <div className="flex items-center gap-1">
                          <input
                            type="datetime-local"
                            value={resumeDrafts[job.campaignId] || ''}
                            onChange={(e) => setResumeDrafts((p) => ({ ...p, [job.campaignId]: e.target.value }))}
                            className="px-1.5 py-1 text-[10px] rounded border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950"
                          />
                          <button
                            type="button"
                            disabled={busy || !resumeDrafts[job.campaignId]}
                            onClick={() =>
                              void handleJobAction(
                                job.campaignId,
                                'pause',
                                new Date(resumeDrafts[job.campaignId]).toISOString()
                              )
                            }
                            className="px-2 py-1 text-[10px] rounded bg-indigo-600 text-white disabled:opacity-40"
                          >
                            Set
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-neutral-500">
                          {job.resumeAt ? new Date(job.resumeAt).toLocaleString() : '—'}
                        </span>
                      )}
                      {job.resumeAt && (job.status === 'paused' || job.status === 'scheduled') && (
                        <div className="text-[10px] text-indigo-600 dark:text-indigo-400 mt-0.5">
                          Auto: {new Date(job.resumeAt).toLocaleString()}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {job.status === 'running' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleJobAction(job.campaignId, 'pause')}
                            className="p-1.5 rounded bg-amber-100 text-amber-700 hover:bg-amber-200 dark:bg-amber-950/60 dark:text-amber-300"
                            title="Pause"
                          >
                            <Pause className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {(job.status === 'paused' || job.status === 'queued' || job.status === 'scheduled') && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleJobAction(job.campaignId, job.status === 'queued' ? 'start' : 'resume')}
                            className="p-1.5 rounded bg-emerald-100 text-emerald-700 hover:bg-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300"
                            title="Start / Resume"
                          >
                            <Play className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {job.status !== 'stopped' && job.status !== 'completed' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleJobAction(job.campaignId, 'stop')}
                            className="p-1.5 rounded bg-rose-100 text-rose-700 hover:bg-rose-200 dark:bg-rose-950/60 dark:text-rose-300"
                            title="Stop permanently"
                          >
                            <Square className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Dedicated Suppression / Blocklist */}
      <div className="p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400">
              <Ban className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
                Dedicated Suppression &amp; Blocklist ({state?.suppressionCount ?? 0})
              </h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Blocks opted-out or DNC recipients across Telegram and omnichannel campaigns automatically
              </p>
            </div>
          </div>
          <input
            type="text"
            value={supSearch}
            onChange={(e) => setSupSearch(e.target.value)}
            placeholder="Search blocklist..."
            className="px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 w-full sm:w-56"
          />
        </div>

        <form onSubmit={handleAddSuppression} className="grid grid-cols-1 sm:grid-cols-12 gap-2 text-xs">
          <select
            value={supType}
            onChange={(e) => setSupType(e.target.value as SuppressionEntry['type'])}
            className="sm:col-span-2 px-2.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950"
          >
            <option value="phone">Phone</option>
            <option value="username">Username</option>
            <option value="telegram_uid">Telegram UID</option>
            <option value="email">Email</option>
            <option value="contact_id">Contact ID</option>
          </select>
          <input
            type="text"
            value={supValue}
            onChange={(e) => setSupValue(e.target.value)}
            placeholder="e.g. +8801711000000"
            className="sm:col-span-3 px-2.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950"
          />
          <select
            value={supChannel}
            onChange={(e) => setSupChannel(e.target.value)}
            className="sm:col-span-2 px-2.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 uppercase"
          >
            {CHANNELS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={supReason}
            onChange={(e) => setSupReason(e.target.value)}
            placeholder="Reason"
            className="sm:col-span-3 px-2.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950"
          />
          <button
            type="submit"
            disabled={busy || !supValue.trim()}
            className="sm:col-span-2 flex items-center justify-center gap-1 px-3 py-2 rounded-lg font-semibold bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            Block
          </button>
        </form>

        {filteredSuppression.length === 0 ? (
          <p className="text-xs text-neutral-500 py-3 text-center">Suppression list is empty.</p>
        ) : (
          <div className="max-h-64 overflow-y-auto divide-y divide-neutral-100 dark:divide-neutral-800/80 border border-neutral-100 dark:border-neutral-800 rounded-lg">
            {filteredSuppression.map((entry) => (
              <div key={entry.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-neutral-900 dark:text-white">{entry.value}</span>
                    <span className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[10px] uppercase text-neutral-600 dark:text-neutral-300">
                      {entry.type}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-950/60 text-[10px] uppercase text-sky-700 dark:text-sky-300">
                      {entry.channel}
                    </span>
                  </div>
                  <div className="text-[11px] text-neutral-500 truncate">
                    {entry.reason} · by {entry.createdBy} ({new Date(entry.createdAt).toLocaleDateString()})
                  </div>
                </div>
                {isAdmin && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDeleteSuppression(entry.id)}
                    className="p-1.5 rounded hover:bg-rose-100 text-neutral-400 hover:text-rose-600 dark:hover:bg-rose-950/40"
                    title="Remove"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
