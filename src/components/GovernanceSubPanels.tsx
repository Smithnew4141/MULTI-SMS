import React, { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Gauge,
  KeyRound,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  AlertTriangle,
} from 'lucide-react';

const ORDERED_PLATFORM_IDS = [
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
] as const;

const PLATFORM_LABELS: Record<string, string> = {
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
  viber: 'Viber',
  instagram: 'Instagram',
  messenger: 'Messenger',
  tiktok: 'TikTok',
  snapchat: 'Snapchat',
  textnow: 'TextNow',
  google_voice: 'Google Voice',
  sms: 'SMS',
};

export interface PlatformBulkPolicy {
  dailyLimit: number;
  minDelayMs: number;
  maxPerMinute: number;
  separateOptInRequired: boolean;
}

export interface BulkPolicyConfig {
  enforceUniqueTelegramProxy: boolean;
  defaultRotationDays: number;
  platforms: Record<string, PlatformBulkPolicy>;
  updatedAt: string;
}

export interface BulkPolicyStatsMap {
  [platform: string]: { total: number; optedIn: number; accounts: number; dailySent: number };
}

export interface SecurityAuditData {
  vaultEncryption: string;
  vaultKeyPersistent: boolean;
  envKeys: Array<{ name: string; configured: boolean; purpose: string }>;
  rotation: { healthy: number; dueSoon: number; overdue: number };
  safeguards: {
    aes256GcmVault: boolean;
    maskedPreviewsOnly: boolean;
    rawPasswordsBlocked: boolean;
    authRequired401: boolean;
    rbacEnforced: boolean;
  };
  gcloudCommands: string[];
}

export interface StabilityAuditData {
  intervalMinutes: number;
  monitorEnabled: boolean;
  intervalOptimal: boolean;
  totalTelegramAccounts: number;
  accountsWithProxy: number;
  duplicateProxyCount: number;
  duplicateProxies: string[];
  telegramAccounts: Array<{
    id: string;
    label: string;
    phone: string;
    isConnected: boolean;
    hasProxy: boolean;
    proxyEndpoint: string | null;
    duplicateProxy: boolean;
    dailyLimit: number;
    messagesSentToday: number;
  }>;
}

interface BulkPolicyPanelProps {
  policy: BulkPolicyConfig | null;
  stats: BulkPolicyStatsMap;
  isAdmin: boolean;
  saving: boolean;
  onChange: (next: BulkPolicyConfig) => void;
  onSave: () => void;
}

export const BulkPolicyPanel: React.FC<BulkPolicyPanelProps> = ({
  policy,
  stats,
  isAdmin,
  saving,
  onChange,
  onSave,
}) => {
  if (!policy) {
    return (
      <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-8 text-center text-xs text-neutral-500">
        Loading bulk messaging limits &amp; rate-pacing policy...
      </div>
    );
  }

  const updatePlatform = (pid: string, patch: Partial<PlatformBulkPolicy>) => {
    const current = policy.platforms[pid] || {
      dailyLimit: 100,
      minDelayMs: 2500,
      maxPerMinute: 15,
      separateOptInRequired: true,
    };
    onChange({
      ...policy,
      platforms: {
        ...policy.platforms,
        [pid]: { ...current, ...patch },
      },
    });
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
            <Gauge className="w-4 h-4 text-sky-500" />
            <span>Bulk Messaging Daily Limits, Rate-Pacing &amp; Separate Opt-In Lists</span>
          </h3>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Configure safe daily send limits, per-message pacing delays, and dedicated per-platform opt-in list isolation across all 10 platforms.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-neutral-700 dark:text-neutral-300">
            <input
              type="checkbox"
              disabled={!isAdmin}
              checked={policy.enforceUniqueTelegramProxy}
              onChange={(e) =>
                onChange({ ...policy, enforceUniqueTelegramProxy: e.target.checked })
              }
              className="rounded border-neutral-300 text-sky-600 focus:ring-sky-500"
            />
            <span>Require Unique Proxy / Telegram</span>
          </label>
          <select
            value={policy.defaultRotationDays}
            disabled={!isAdmin}
            onChange={(e) =>
              onChange({ ...policy, defaultRotationDays: Number(e.target.value) || 90 })
            }
            className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs disabled:opacity-50"
          >
            {[30, 60, 90, 180, 365].map((d) => (
              <option key={d} value={d}>
                Rotate tokens every {d}d
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!isAdmin || saving}
            onClick={onSave}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
            <span>Save Policy</span>
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-x-auto">
        <table className="w-full text-left text-xs min-w-[760px]">
          <thead className="bg-neutral-50 dark:bg-neutral-950 border-b border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-500 dark:text-neutral-400">
            <tr>
              <th className="px-4 py-3 font-semibold">Platform</th>
              <th className="px-3 py-3 font-semibold">Connected Accts</th>
              <th className="px-3 py-3 font-semibold">Opt-In List</th>
              <th className="px-3 py-3 font-semibold">Sent Today</th>
              <th className="px-3 py-3 font-semibold">Daily Limit / Acct</th>
              <th className="px-3 py-3 font-semibold">Min Delay (ms)</th>
              <th className="px-3 py-3 font-semibold">Max / Min</th>
              <th className="px-3 py-3 font-semibold">Separate Opt-In</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800/70">
            {ORDERED_PLATFORM_IDS.map((pid) => {
              const row = policy.platforms[pid] || {
                dailyLimit: 100,
                minDelayMs: 2500,
                maxPerMinute: 15,
                separateOptInRequired: true,
              };
              const st = stats[pid] || { total: 0, optedIn: 0, accounts: 0, dailySent: 0 };
              return (
                <tr key={pid} className="hover:bg-neutral-50/70 dark:hover:bg-neutral-950/40">
                  <td className="px-4 py-2.5 font-semibold text-neutral-900 dark:text-white">
                    {PLATFORM_LABELS[pid]}
                  </td>
                  <td className="px-3 py-2.5 tabular-nums text-neutral-600 dark:text-neutral-300">
                    {st.accounts}
                  </td>
                  <td className="px-3 py-2.5 tabular-nums">
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">
                      {st.optedIn} opt-in / {st.total}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 tabular-nums text-neutral-600 dark:text-neutral-300">
                    {st.dailySent}
                  </td>
                  <td className="px-3 py-2.5">
                    <input
                      type="number"
                      min={10}
                      max={100000}
                      disabled={!isAdmin}
                      value={row.dailyLimit}
                      onChange={(e) => updatePlatform(pid, { dailyLimit: Number(e.target.value) || 50 })}
                      className="w-24 px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs tabular-nums disabled:opacity-50"
                    />
                  </td>
                  <td className="px-3 py-2.5">
                    <input
                      type="number"
                      min={250}
                      max={60000}
                      step={250}
                      disabled={!isAdmin}
                      value={row.minDelayMs}
                      onChange={(e) => updatePlatform(pid, { minDelayMs: Number(e.target.value) || 2000 })}
                      className="w-24 px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs tabular-nums disabled:opacity-50"
                    />
                  </td>
                  <td className="px-3 py-2.5">
                    <input
                      type="number"
                      min={1}
                      max={300}
                      disabled={!isAdmin}
                      value={row.maxPerMinute}
                      onChange={(e) => updatePlatform(pid, { maxPerMinute: Number(e.target.value) || 10 })}
                      className="w-20 px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs tabular-nums disabled:opacity-50"
                    />
                  </td>
                  <td className="px-3 py-2.5">
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-neutral-700 dark:text-neutral-300">
                      <input
                        type="checkbox"
                        disabled={!isAdmin}
                        checked={row.separateOptInRequired}
                        onChange={(e) =>
                          updatePlatform(pid, { separateOptInRequired: e.target.checked })
                        }
                        className="rounded border-neutral-300 text-emerald-600 focus:ring-emerald-500"
                      />
                      <span>Isolated</span>
                    </label>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

interface SecurityAuditPanelProps {
  audit: SecurityAuditData | null;
  isAdmin: boolean;
}

export const SecurityAuditPanel: React.FC<SecurityAuditPanelProps> = ({ audit, isAdmin }) => {
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  if (!isAdmin) {
    return (
      <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-6 text-xs text-amber-800 dark:text-amber-200">
        Only Administrators and Super Admins can view the Secret Manager &amp; Security Audit panel.
      </div>
    );
  }

  if (!audit) {
    return (
      <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-8 text-center text-xs text-neutral-500">
        Loading security &amp; Secret Manager readiness audit...
      </div>
    );
  }

  const copyCmd = async (idx: number, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx((prev) => (prev === idx ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-4">
      {/* Safeguards Verified Banner */}
      <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4" />
            <span>Safeguards Verified</span>
          </h3>
          <span
            className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border ${
              audit.vaultKeyPersistent
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300'
            }`}
          >
            {audit.vaultKeyPersistent
              ? 'Persistent Encryption Key Active'
              : 'Ephemeral Key Fallback — Set VAULT_ENCRYPTION_KEY in Cloud Secrets'}
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
          {[
            { label: 'AES-256-GCM Encrypted Vault', ok: audit.safeguards.aes256GcmVault },
            { label: 'Masked Secret Previews Only', ok: audit.safeguards.maskedPreviewsOnly },
            { label: 'Raw Passwords Blocked (UI & API)', ok: audit.safeguards.rawPasswordsBlocked },
            { label: 'Auth Required on All APIs (401)', ok: audit.safeguards.authRequired401 },
            { label: 'RBAC Admin Controls Enforced', ok: audit.safeguards.rbacEnforced },
            {
              label: `Rotation: ${audit.rotation.healthy} healthy · ${audit.rotation.dueSoon} due · ${audit.rotation.overdue} overdue`,
              ok: audit.rotation.overdue === 0,
            },
          ].map((item) => (
            <div
              key={item.label}
              className="flex items-center gap-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 px-3 py-2"
            >
              {item.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
              )}
              <span className="text-[11px] font-medium text-neutral-800 dark:text-neutral-200">
                {item.label}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Environment Secret Presence Check (Boolean Only — Never Values) */}
      <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 space-y-3">
        <h4 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-sky-500" />
          <span>Google Cloud Secret Manager / Environment Variable Readiness</span>
        </h4>
        <div className="space-y-2">
          {audit.envKeys.map((k) => (
            <div
              key={k.name}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60 px-3.5 py-2.5"
            >
              <div>
                <div className="text-xs font-mono font-bold text-neutral-900 dark:text-white">{k.name}</div>
                <div className="text-[11px] text-neutral-500 dark:text-neutral-400">{k.purpose}</div>
              </div>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold border ${
                  k.configured
                    ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                }`}
              >
                {k.configured ? <Lock className="w-3 h-3" /> : <ShieldAlert className="w-3 h-3" />}
                <span>{k.configured ? 'Configured' : 'Not Set'}</span>
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Google Cloud Secret Manager CLI Helper */}
      <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 space-y-3">
        <h4 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
          <Terminal className="w-4 h-4 text-sky-500" />
          <span>Google Cloud Secret Manager Setup Commands</span>
        </h4>
        <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
          Run these commands in Cloud Shell to store sensitive keys securely in Secret Manager and mount them onto Cloud Run. Replace placeholder text with your own generated secrets.
        </p>
        <div className="space-y-1.5">
          {audit.gcloudCommands.map((cmd, idx) => (
            <div
              key={idx}
              className="flex items-center justify-between gap-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-950 text-emerald-300 px-3 py-2 font-mono text-[11px]"
            >
              <code className="break-all">{cmd}</code>
              <button
                type="button"
                onClick={() => void copyCmd(idx, cmd)}
                className="p-1 rounded hover:bg-neutral-800 text-neutral-300 shrink-0"
                title="Copy command"
              >
                {copiedIdx === idx ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
