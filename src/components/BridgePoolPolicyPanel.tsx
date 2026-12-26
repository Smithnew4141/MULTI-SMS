import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Sliders,
  Play,
  Pause,
  RefreshCw,
  Save,
  ShieldCheck,
  AlertTriangle,
  Clock,
  Activity,
  Lock,
} from 'lucide-react';

interface BridgePoolPolicy {
  channel: string;
  status: 'active' | 'paused' | 'auto_paused' | 'on_break';
  minDelaySec: number;
  maxDelaySec: number;
  breakAfterCount: number;
  breakDurationSec: number;
  dailyLimit: number;
  maxPerMinute: number;
  autoPauseEnabled: boolean;
  autoPauseOnErrors: number;
  autoResumeEnabled: boolean;
  autoResumeDelaySec: number;
  requireExplicitOptIn: boolean;
  sentSinceBreak: number;
  consecutiveErrors: number;
  pausedReason: string | null;
  resumeAt: string | null;
  lastError: string | null;
  updatedAt: string;
}

interface BridgePoolPolicyPanelProps {
  isAdmin: boolean;
  authToken?: string | null;
  activeChannel?: string;
  compact?: boolean;
}

const CHANNEL_LABELS: Record<string, string> = {
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
  viber: 'Viber',
  instagram: 'Instagram',
  messenger: 'Messenger',
  tiktok: 'TikTok',
  snapchat: 'Snapchat',
  textnow: 'TextNow',
  google_voice: 'Google Voice',
  sms: 'SMS Gateway',
};

const CHANNEL_ORDER = [
  'whatsapp',
  'telegram',
  'viber',
  'instagram',
  'messenger',
  'sms',
  'textnow',
  'google_voice',
  'tiktok',
  'snapchat',
];

const STATUS_BADGE: Record<BridgePoolPolicy['status'], { label: string; cls: string }> = {
  active: {
    label: 'Active',
    cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
  },
  paused: {
    label: 'Paused',
    cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  },
  auto_paused: {
    label: 'Auto-Paused',
    cls: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300',
  },
  on_break: {
    label: 'On Bulk Break',
    cls: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300',
  },
};

function formatTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '—';
  return d.toLocaleString();
}

export const BridgePoolPolicyPanel: React.FC<BridgePoolPolicyPanelProps> = ({
  isAdmin,
  authToken,
  activeChannel,
  compact = false,
}) => {
  const initialChannel =
    activeChannel && CHANNEL_ORDER.includes(activeChannel) ? activeChannel : 'whatsapp';
  const [policies, setPolicies] = useState<BridgePoolPolicy[]>([]);
  const [selectedChannel, setSelectedChannel] = useState<string>(initialChannel);
  const selectedChannelRef = React.useRef<string>(initialChannel);
  const [draft, setDraft] = useState<BridgePoolPolicy | null>(null);
  const [pauseReason, setPauseReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    selectedChannelRef.current = selectedChannel;
  }, [selectedChannel]);

  // Follow Bulk Message Dispatch platform selection when embedded under Bulk Message Broadcast
  useEffect(() => {
    if (activeChannel && CHANNEL_ORDER.includes(activeChannel) && activeChannel !== selectedChannelRef.current) {
      setSelectedChannel(activeChannel);
      const found = policies.find((p) => p.channel === activeChannel);
      if (found) setDraft({ ...found });
    }
  }, [activeChannel, policies]);

  // Always guarantee draft matches selectedChannel once policies are loaded
  useEffect(() => {
    const found = policies.find((p) => p.channel === selectedChannel);
    if (found && (!draft || draft.channel !== selectedChannel)) {
      setDraft({ ...found });
    }
  }, [policies, selectedChannel, draft]);

  const headers = useMemo(() => {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) h.Authorization = `Bearer ${authToken}`;
    return h;
  }, [authToken]);

  const flash = (type: 'ok' | 'err', text: string) => {
    setFeedback({ type, text });
    window.setTimeout(() => setFeedback((cur) => (cur?.text === text ? null : cur)), 5000);
  };

  const fetchPolicies = useCallback(async (forceSyncDraft = false) => {
    try {
      const res = await fetch('/api/v1/bridge-pool', {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to load bridge pool policies.');
      }
      const list: BridgePoolPolicy[] = Array.isArray(data.policies) ? data.policies : [];
      setPolicies(list);
      const targetCh = selectedChannelRef.current;
      const found = list.find((p) => p.channel === targetCh);
      if (found && forceSyncDraft) {
        setDraft({ ...found });
      }
    } catch (err: any) {
      flash('err', err?.message || 'Unable to fetch bridge pool policies.');
    } finally {
      setLoading(false);
    }
  }, [authToken]);

  useEffect(() => {
    void fetchPolicies(true);
    const id = window.setInterval(() => void fetchPolicies(false), 15000);
    return () => window.clearInterval(id);
  }, [fetchPolicies]);

  const activePolicy = useMemo(
    () => policies.find((p) => p.channel === selectedChannel) || null,
    [policies, selectedChannel]
  );

  const handleSelectChannel = (ch: string) => {
    setSelectedChannel(ch);
    const found = policies.find((p) => p.channel === ch);
    if (found) setDraft({ ...found });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !draft) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/bridge-pool/${encodeURIComponent(selectedChannel)}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          minDelaySec: draft.minDelaySec,
          maxDelaySec: draft.maxDelaySec,
          breakAfterCount: draft.breakAfterCount,
          breakDurationSec: draft.breakDurationSec,
          dailyLimit: draft.dailyLimit,
          maxPerMinute: draft.maxPerMinute,
          autoPauseEnabled: draft.autoPauseEnabled,
          autoPauseOnErrors: draft.autoPauseOnErrors,
          autoResumeEnabled: draft.autoResumeEnabled,
          autoResumeDelaySec: draft.autoResumeDelaySec,
          requireExplicitOptIn: draft.requireExplicitOptIn,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to save policy.');
      }
      setDraft({ ...data.policy });
      setPolicies((prev) => prev.map((p) => (p.channel === selectedChannel ? data.policy : p)));
      flash('ok', `Saved ${CHANNEL_LABELS[selectedChannel] || selectedChannel} bridge pool policy.`);
    } catch (err: any) {
      flash('err', err?.message || 'Error saving bridge policy.');
    } finally {
      setBusy(false);
    }
  };

  const handlePause = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/bridge-pool/${encodeURIComponent(selectedChannel)}/pause`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          reason: pauseReason.trim() || `Manually paused ${CHANNEL_LABELS[selectedChannel] || selectedChannel} pool`,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to pause pool.');
      }
      setPolicies((prev) => prev.map((p) => (p.channel === selectedChannel ? data.policy : p)));
      setPauseReason('');
      flash('ok', `${CHANNEL_LABELS[selectedChannel] || selectedChannel} pool paused.`);
    } catch (err: any) {
      flash('err', err?.message || 'Unable to pause pool.');
    } finally {
      setBusy(false);
    }
  };

  const handleResume = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/bridge-pool/${encodeURIComponent(selectedChannel)}/resume`, {
        method: 'POST',
        headers,
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to resume pool.');
      }
      setPolicies((prev) => prev.map((p) => (p.channel === selectedChannel ? data.policy : p)));
      flash('ok', `${CHANNEL_LABELS[selectedChannel] || selectedChannel} pool resumed and active.`);
    } catch (err: any) {
      flash('err', err?.message || 'Unable to resume pool.');
    } finally {
      setBusy(false);
    }
  };

  const sortedPolicies = useMemo(() => {
    const map = new Map(policies.map((p) => [p.channel, p]));
    return CHANNEL_ORDER.map((ch) => map.get(ch)).filter(Boolean) as BridgePoolPolicy[];
  }, [policies]);

  const statusMeta = activePolicy ? STATUS_BADGE[activePolicy.status] : STATUS_BADGE.active;

  return (
    <div className="space-y-4">
      <div className={compact ? 'rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 p-4' : 'rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4'}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <div className="flex items-center gap-2">
              <Sliders className="w-5 h-5 text-sky-600 dark:text-sky-400" />
              <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
                Bulk Messaging Bridge &amp; Pool Policy
              </h3>
            </div>
            <p className="text-xs text-neutral-500 mt-0.5">
              Manually configure per-platform jitter delay, bulk sending breaks, rate limits, auto-pause/auto-resume, and strict opt-in gates.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void fetchPolicies(true)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {feedback && (
          <div
            className={`mb-3 px-3 py-2 rounded-lg text-xs font-medium border ${
              feedback.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-800 dark:text-rose-300'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* 10 Platform Selector */}
        <div className="flex flex-wrap gap-1.5 pb-3 border-b border-neutral-200 dark:border-neutral-800">
          {sortedPolicies.map((p) => {
            const isSelected = p.channel === selectedChannel;
            const dotCls =
              p.status === 'active'
                ? 'bg-emerald-500'
                : p.status === 'on_break'
                ? 'bg-sky-500'
                : p.status === 'auto_paused'
                ? 'bg-rose-500'
                : 'bg-amber-500';
            return (
              <button
                key={p.channel}
                type="button"
                onClick={() => handleSelectChannel(p.channel)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  isSelected
                    ? 'bg-sky-600 border-sky-600 text-white'
                    : 'bg-neutral-50 dark:bg-neutral-800/70 border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                <span className={`w-2 h-2 rounded-full ${isSelected ? 'bg-white' : dotCls}`} />
                {CHANNEL_LABELS[p.channel] || p.channel}
              </button>
            );
          })}
        </div>

        {/* Runtime Status & Pause/Resume Controls */}
        {activePolicy && (
          <div className={compact ? 'mt-4 grid grid-cols-1 2xl:grid-cols-3 gap-3.5' : 'mt-4 grid grid-cols-1 lg:grid-cols-3 gap-4'}>
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-neutral-900 dark:text-white">
                  {CHANNEL_LABELS[activePolicy.channel] || activePolicy.channel} Runtime
                </span>
                <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${statusMeta.cls}`}>
                  {statusMeta.label}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-2">
                  <div className="text-[10px] text-neutral-500 flex items-center gap-1">
                    <Activity className="w-3 h-3" /> Sent Since Break
                  </div>
                  <div className="text-sm font-bold text-neutral-900 dark:text-white mt-0.5">
                    {activePolicy.sentSinceBreak} / {activePolicy.breakAfterCount || '∞'}
                  </div>
                </div>
                <div className="rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-2">
                  <div className="text-[10px] text-neutral-500 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3" /> Consecutive Errors
                  </div>
                  <div className="text-sm font-bold text-neutral-900 dark:text-white mt-0.5">
                    {activePolicy.consecutiveErrors} / {activePolicy.autoPauseOnErrors}
                  </div>
                </div>
              </div>

              <div className="text-[11px] space-y-1 text-neutral-600 dark:text-neutral-300">
                <div className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                  <span><strong>Resume At:</strong> {formatTime(activePolicy.resumeAt)}</span>
                </div>
                {activePolicy.pausedReason && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-md p-2">
                    {activePolicy.pausedReason}
                  </p>
                )}
                {activePolicy.lastError && (
                  <p className="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-md p-2">
                    Last error: {activePolicy.lastError}
                  </p>
                )}
              </div>

              <div className="space-y-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
                <input
                  type="text"
                  value={pauseReason}
                  onChange={(e) => setPauseReason(e.target.value)}
                  placeholder="Optional pause reason..."
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handlePause()}
                    disabled={busy || activePolicy.status === 'paused'}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    Pause Pool
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleResume()}
                    disabled={busy || activePolicy.status === 'active'}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Resume Pool
                  </button>
                </div>
              </div>
            </div>

            {/* Editable Policy Form */}
            {draft && (
              <form
                onSubmit={handleSave}
                className={compact ? '2xl:col-span-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5 space-y-3.5' : 'lg:col-span-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 space-y-4'}
              >
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-bold text-neutral-900 dark:text-white">
                    Manual Policy Settings — {CHANNEL_LABELS[selectedChannel] || selectedChannel}
                  </h4>
                  {!isAdmin && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                      <Lock className="w-3 h-3" /> Read-only (Admin required to save)
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                      Min Delay (seconds)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={600}
                      disabled={!isAdmin}
                      value={draft.minDelaySec}
                      onChange={(e) => setDraft({ ...draft, minDelaySec: Number(e.target.value) || 0 })}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                      Max Delay (seconds)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={900}
                      disabled={!isAdmin}
                      value={draft.maxDelaySec}
                      onChange={(e) => setDraft({ ...draft, maxDelaySec: Number(e.target.value) || 0 })}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                      Break After (messages)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={5000}
                      disabled={!isAdmin}
                      value={draft.breakAfterCount}
                      onChange={(e) => setDraft({ ...draft, breakAfterCount: Number(e.target.value) || 0 })}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                      Break Duration (seconds)
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={7200}
                      disabled={!isAdmin}
                      value={draft.breakDurationSec}
                      onChange={(e) => setDraft({ ...draft, breakDurationSec: Number(e.target.value) || 60 })}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                      Daily Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100000}
                      disabled={!isAdmin}
                      value={draft.dailyLimit}
                      onChange={(e) => setDraft({ ...draft, dailyLimit: Number(e.target.value) || 1 })}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                      Max Per Minute
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={600}
                      disabled={!isAdmin}
                      value={draft.maxPerMinute}
                      onChange={(e) => setDraft({ ...draft, maxPerMinute: Number(e.target.value) || 1 })}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white disabled:opacity-60"
                    />
                  </div>
                </div>

                {/* Auto-Pause / Auto-Resume */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-neutral-200 dark:border-neutral-800">
                  <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-3 space-y-2">
                    <label className="flex items-center gap-2 text-xs font-semibold text-neutral-900 dark:text-white">
                      <input
                        type="checkbox"
                        disabled={!isAdmin}
                        checked={draft.autoPauseEnabled}
                        onChange={(e) => setDraft({ ...draft, autoPauseEnabled: e.target.checked })}
                      />
                      Auto-Pause on Consecutive Errors
                    </label>
                    <div className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-400">
                      <span>Threshold:</span>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        disabled={!isAdmin || !draft.autoPauseEnabled}
                        value={draft.autoPauseOnErrors}
                        onChange={(e) => setDraft({ ...draft, autoPauseOnErrors: Number(e.target.value) || 1 })}
                        className="w-20 px-2 py-1 text-xs rounded-md border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 disabled:opacity-60"
                      />
                      <span>errors</span>
                    </div>
                  </div>

                  <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-3 space-y-2">
                    <label className="flex items-center gap-2 text-xs font-semibold text-neutral-900 dark:text-white">
                      <input
                        type="checkbox"
                        disabled={!isAdmin}
                        checked={draft.autoResumeEnabled}
                        onChange={(e) => setDraft({ ...draft, autoResumeEnabled: e.target.checked })}
                      />
                      Auto-Resume After Break / Cooldown
                    </label>
                    <div className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-400">
                      <span>Cooldown:</span>
                      <input
                        type="number"
                        min={15}
                        max={86400}
                        disabled={!isAdmin || !draft.autoResumeEnabled}
                        value={draft.autoResumeDelaySec}
                        onChange={(e) => setDraft({ ...draft, autoResumeDelaySec: Number(e.target.value) || 300 })}
                        className="w-24 px-2 py-1 text-xs rounded-md border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 disabled:opacity-60"
                      />
                      <span>sec</span>
                    </div>
                  </div>
                </div>

                {/* Strict Opt-In Toggle */}
                <label className="flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-50/50 dark:bg-emerald-950/20 p-3 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!isAdmin}
                    checked={draft.requireExplicitOptIn}
                    onChange={(e) => setDraft({ ...draft, requireExplicitOptIn: e.target.checked })}
                    className="mt-0.5"
                  />
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-900 dark:text-emerald-300">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Require Explicit Opt-In Before Bulk Dispatch
                    </div>
                    <p className="text-[11px] text-emerald-800/80 dark:text-emerald-200/80 mt-0.5">
                      Recommended ON for WhatsApp. Blocks contacts in consent_requested (pending) or not_requested states so only explicitly confirmed recipients receive promotional bulk messages.
                    </p>
                  </div>
                </label>

                {isAdmin && (
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold disabled:opacity-60"
                    >
                      <Save className="w-3.5 h-3.5" />
                      Save {CHANNEL_LABELS[selectedChannel] || selectedChannel} Policy
                    </button>
                  </div>
                )}
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
