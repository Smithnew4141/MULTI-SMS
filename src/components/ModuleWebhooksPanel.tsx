import React, { useEffect, useState, useCallback } from 'react';
import {
  Webhook,
  Copy,
  Check,
  RefreshCw,
  KeyRound,
  Play,
  ShieldCheck,
  Globe,
  ExternalLink,
  SlidersHorizontal,
  Activity,
} from 'lucide-react';
import { ModuleWebhookEntry } from '../types';
import { openAuthenticatedEventSource } from '../utils/sseClient';
import { copyTextToClipboard } from '../utils/clipboard';

interface InlineModuleWebhookCardProps {
  slug: string;
  authToken: string | null;
  isTeamManager: boolean;
  onNavigateToUrl?: (routePath: string) => void;
  compact?: boolean;
}

export const InlineModuleWebhookCard: React.FC<InlineModuleWebhookCardProps> = ({
  slug,
  authToken,
  isTeamManager,
  compact = false,
}) => {
  const [entry, setEntry] = useState<ModuleWebhookEntry | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const fetchEntry = useCallback(async () => {
    if (!authToken) return;
    setLoading(true);
    try {
      const res = await fetch('/api/webhooks/registry', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => null);
      if (res.ok && Array.isArray(data?.modules)) {
        const match = data.modules.find((m: ModuleWebhookEntry) => m.slug === slug) || null;
        setEntry(match);
      }
    } finally {
      setLoading(false);
    }
  }, [authToken, slug]);

  useEffect(() => {
    void fetchEntry();
  }, [fetchEntry]);

  const copyValue = (key: string, val: string) => {
    navigator.clipboard?.writeText(val).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const handleRegenerate = async (target: 'all' | 'internalToken' | 'verifyToken' | 'hmacSecret') => {
    if (!authToken || !isTeamManager) return;
    setRotating(true);
    try {
      const res = await fetch(`/api/webhooks/registry/${encodeURIComponent(slug)}/regenerate-token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ target }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.module) {
        setEntry(data.module);
        setFeedback(`Regenerated ${target === 'all' ? 'all tokens' : target} successfully.`);
      }
    } finally {
      setRotating(false);
    }
  };

  const handleTestHandshake = async () => {
    if (!authToken || !isTeamManager) return;
    setTesting(true);
    try {
      const res = await fetch(`/api/webhooks/registry/${encodeURIComponent(slug)}/test-callback`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.module) {
        setEntry(data.module);
        setFeedback(`Callback handshake verified (echo: ${data.challengeEcho}).`);
      }
    } finally {
      setTesting(false);
    }
  };

  if (!entry && loading) {
    return (
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60 p-4 text-xs text-neutral-500">
        Loading {slug} callback URL &amp; internal token...
      </div>
    );
  }

  if (!entry) return null;

  return (
    <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 dark:bg-sky-950/20 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Webhook className="w-4 h-4 text-sky-500 shrink-0" />
          <div>
            <h3 className="text-xs font-bold text-neutral-900 dark:text-white">
              {entry.name} Callback URL &amp; Internal Token
            </h3>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
              {`Dedicated callback endpoint, module address (${entry.routePath}), and internal token for ${entry.name}.`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {isTeamManager && (
            <>
              <button
                type="button"
                disabled={testing}
                onClick={() => void handleTestHandshake()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold whitespace-nowrap shrink-0"
              >
                <Play className="w-3 h-3" />
                <span>{testing ? 'Testing...' : 'Test Callback'}</span>
              </button>
              <button
                type="button"
                disabled={rotating}
                onClick={() => void handleRegenerate('all')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 text-[11px] font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3 h-3 ${rotating ? 'animate-spin' : ''}`} />
                <span>Rotate Tokens</span>
              </button>
            </>
          )}
        </div>
      </div>

      {feedback && (
        <div className="px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
          {feedback}
        </div>
      )}

      <div className={`grid grid-cols-1 ${compact ? 'md:grid-cols-2' : 'lg:grid-cols-3'} gap-2.5`}>
        <div className="p-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-1">
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
            <span>{entry.authenticatedCallbackUrl ? 'Callback URL + Token (Copy for Bridges)' : 'Webhook Callback URL'}</span>
            <button
              type="button"
              onClick={() => copyValue('callback', entry.authenticatedCallbackUrl || entry.fullCallbackUrl)}
              className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline"
            >
              {copiedKey === 'callback' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{copiedKey === 'callback' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <div
            className="text-[11px] font-mono text-neutral-900 dark:text-neutral-100 truncate"
            title={entry.authenticatedCallbackUrl || entry.fullCallbackUrl}
          >
            {entry.authenticatedCallbackUrl || entry.fullCallbackUrl}
          </div>
        </div>

        <div className="p-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-1">
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
            <span>Verify Token (Meta / Challenge)</span>
            <button
              type="button"
              onClick={() => copyValue('verify', entry.verifyToken)}
              className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline"
            >
              {copiedKey === 'verify' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{copiedKey === 'verify' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <div className="text-[11px] font-mono text-neutral-900 dark:text-neutral-100 truncate" title={entry.verifyToken}>
            {entry.verifyToken}
          </div>
        </div>

        <div className="p-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-1">
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
            <span>Internal Module Token</span>
            <button
              type="button"
              onClick={() => copyValue('internal', entry.internalToken)}
              className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline"
            >
              {copiedKey === 'internal' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{copiedKey === 'internal' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <div className="text-[11px] font-mono text-neutral-900 dark:text-neutral-100 truncate" title={entry.internalToken}>
            {entry.internalToken}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
        <span className="font-mono truncate">
          Module Address: {entry.fullModuleUrl}
        </span>
        <span className="tabular-nums">
          Callbacks logged: <strong className="text-neutral-900 dark:text-white">{entry.totalReceived}</strong>
          {entry.lastReceivedAt ? ` · Last ${new Date(entry.lastReceivedAt).toLocaleTimeString()}` : ''}
        </span>
      </div>
    </div>
  );
};

interface ModuleWebhooksPanelProps {
  authToken: string | null;
  isTeamManager: boolean;
  onNavigateToModuleRoute?: (routePath: string) => void;
}

export const ModuleWebhooksPanel: React.FC<ModuleWebhooksPanelProps> = ({
  authToken,
  isTeamManager,
  onNavigateToModuleRoute,
}) => {
  const [modules, setModules] = useState<ModuleWebhookEntry[]>([]);
  const [selectedSlug, setSelectedSlug] = useState<string>('whatsapp');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [rotatingTarget, setRotatingTarget] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [forwardUrlInput, setForwardUrlInput] = useState('');
  const [rateLimitInput, setRateLimitInput] = useState(240);

  const fetchRegistry = useCallback(async () => {
    if (!authToken) return;
    setLoading(true);
    try {
      const res = await fetch('/api/webhooks/registry', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => null);
      if (res.ok && Array.isArray(data?.modules)) {
        setModules(data.modules);
      }
    } finally {
      setLoading(false);
    }
  }, [authToken]);

  useEffect(() => {
    void fetchRegistry();
    return openAuthenticatedEventSource(authToken, (evt) => {
      const onWh = () => void fetchRegistry();
      evt.addEventListener('webhook:event', onWh);
      evt.addEventListener('webhook:registry-updated', onWh);
    });
  }, [fetchRegistry, authToken]);

  const activeModule = modules.find((m) => m.slug === selectedSlug) || modules[0] || null;

  useEffect(() => {
    if (activeModule) {
      setForwardUrlInput(activeModule.settings.customForwardUrl || '');
      setRateLimitInput(activeModule.settings.rateLimitPerMinute || 240);
    }
  }, [activeModule?.slug, activeModule?.settings.customForwardUrl, activeModule?.settings.rateLimitPerMinute]);

  const copyText = (key: string, text: string) => {
    void copyTextToClipboard(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const updateModuleSettings = async (patch: Partial<ModuleWebhookEntry['settings']>) => {
    if (!authToken || !isTeamManager || !activeModule) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/webhooks/registry/${encodeURIComponent(activeModule.slug)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ settings: patch }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.module) {
        setStatusMsg({ type: 'error', text: data?.error || 'Failed updating webhook settings.' });
        return;
      }
      setModules((prev) => prev.map((m) => (m.slug === data.module.slug ? data.module : m)));
      setStatusMsg({ type: 'success', text: `Updated webhook settings for ${data.module.name}.` });
    } finally {
      setSaving(false);
    }
  };

  const handleRotateToken = async (target: 'all' | 'internalToken' | 'verifyToken' | 'hmacSecret') => {
    if (!authToken || !isTeamManager || !activeModule) return;
    setRotatingTarget(target);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/webhooks/registry/${encodeURIComponent(activeModule.slug)}/regenerate-token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ target }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.module) {
        setModules((prev) => prev.map((m) => (m.slug === data.module.slug ? data.module : m)));
        setStatusMsg({ type: 'success', text: `Rotated ${target} for ${data.module.name}.` });
      }
    } finally {
      setRotatingTarget(null);
    }
  };

  const handleTestCallback = async () => {
    if (!authToken || !isTeamManager || !activeModule) return;
    setTesting(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/webhooks/registry/${encodeURIComponent(activeModule.slug)}/test-callback`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.module) {
        setModules((prev) => prev.map((m) => (m.slug === data.module.slug ? data.module : m)));
        setStatusMsg({
          type: 'success',
          text: `${data.module.name} callback verified (challenge=${data.challengeEcho}).`,
        });
      } else {
        setStatusMsg({ type: 'error', text: data?.error || 'Callback smoke test failed.' });
      }
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Webhook className="w-5 h-5 text-sky-500" />
            <div>
              <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
                Module Webhooks, Distinct URLs &amp; Internal Token Center
              </h2>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                Every feature and integration channel has its own unique browser URL, callback endpoint, verify token, HMAC secret, and internal bearer token.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void fetchRegistry()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Registry</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs font-medium ${
            statusMsg.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Module Selector List */}
        <div className="lg:col-span-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 p-3 space-y-1.5 max-h-[680px] overflow-y-auto">
          <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-neutral-500">
            All Modules &amp; Channels ({modules.length})
          </div>
          {modules.map((mod) => {
            const active = mod.slug === activeModule?.slug;
            return (
              <button
                key={mod.slug}
                type="button"
                onClick={() => setSelectedSlug(mod.slug)}
                className={`w-full px-3 py-2.5 rounded-xl text-left border transition-colors ${
                  active
                    ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/30'
                    : 'border-transparent hover:bg-neutral-100/80 dark:hover:bg-neutral-800/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                    {mod.name}
                  </span>
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      mod.settings.enabled ? 'bg-emerald-500' : 'bg-neutral-400'
                    }`}
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono text-neutral-500 mt-0.5">
                  <span className="truncate">{mod.routePath}</span>
                  <span className="tabular-nums shrink-0 ml-2">{mod.totalReceived} hits</span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Right Selected Module Config & Tokens */}
        {activeModule && (
          <div className="lg:col-span-8 space-y-4">
            <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 pb-3">
                <div>
                  <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                    <Globe className="w-4 h-4 text-sky-500" />
                    <span>{activeModule.name}</span>
                  </h3>
                  <p className="text-[11px] font-mono text-neutral-500 mt-0.5">
                    Browser URL: {activeModule.fullModuleUrl}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {onNavigateToModuleRoute && (
                    <button
                      type="button"
                      onClick={() => onNavigateToModuleRoute(activeModule.routePath)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open Module URL</span>
                    </button>
                  )}
                  {isTeamManager && (
                    <button
                      type="button"
                      disabled={testing}
                      onClick={() => void handleTestCallback()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>{testing ? 'Testing...' : 'Test Handshake & Callback'}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Distinct Callback URL + Tokens */}
              <div className="space-y-3">
                {[
                  ...(activeModule.authenticatedCallbackUrl
                    ? [
                        {
                          id: 'authCallback',
                          label: 'Authenticated Callback URL (Includes Internal Token Query Param — Ready for Bridges/Zapier)',
                          val: activeModule.authenticatedCallbackUrl,
                          rotateKey: null,
                        },
                      ]
                    : []),
                  {
                    id: 'callback',
                    label: 'Unique Webhook Callback URL (GET Verification + POST Events)',
                    val: activeModule.fullCallbackUrl,
                    rotateKey: null,
                  },
                  {
                    id: 'route',
                    label: 'Unique Browser Address Bar URL',
                    val: activeModule.fullModuleUrl,
                    rotateKey: null,
                  },
                  {
                    id: 'internalToken',
                    label: 'Internal Module Bearer Token (x-telepulse-token / Authorization)',
                    val: activeModule.internalToken,
                    rotateKey: 'internalToken' as const,
                  },
                  {
                    id: 'verifyToken',
                    label: 'Webhook Verify Token (hub.verify_token)',
                    val: activeModule.verifyToken,
                    rotateKey: 'verifyToken' as const,
                  },
                  {
                    id: 'hmacSecret',
                    label: 'HMAC-SHA256 Signing Secret (X-Hub-Signature-256 / X-TelePulse-Signature)',
                    val: activeModule.hmacSecret,
                    rotateKey: 'hmacSecret' as const,
                  },
                ].map((row) => (
                  <div
                    key={row.id}
                    className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 flex items-center gap-1.5">
                        <KeyRound className="w-3 h-3 text-sky-500" />
                        <span>{row.label}</span>
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => copyText(row.id, row.val)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline"
                        >
                          {copiedKey === row.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedKey === row.id ? 'Copied' : 'Copy'}</span>
                        </button>
                        {row.rotateKey && isTeamManager && (
                          <button
                            type="button"
                            disabled={rotatingTarget !== null}
                            onClick={() => void handleRotateToken(row.rotateKey!)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline"
                          >
                            <RefreshCw className={`w-3 h-3 ${rotatingTarget === row.rotateKey ? 'animate-spin' : ''}`} />
                            <span>Regenerate</span>
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="text-xs font-mono text-neutral-900 dark:text-neutral-100 break-all">
                      {row.val}
                    </div>
                  </div>
                ))}
              </div>

              {/* Adjustable Webhook Settings */}
              <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-3">
                <div className="text-xs font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-sky-500" />
                  <span>Adjustable Webhook Settings</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  {(
                    [
                      ['enabled', 'Endpoint Enabled (Accept Callbacks)'],
                      ['requireToken', 'Require Internal Token on POST'],
                      ['verifyHmacSignature', 'Verify HMAC-SHA256 Signature'],
                      ['autoRespondChallenge', 'Auto-Respond GET Verification Challenge'],
                      ['autoRouteToInbox', 'Auto-Route Messages to Live Chat Inbox'],
                      ['autoCreateContact', 'Auto-Create CRM Contact on New Sender'],
                      ['useModuleProxy', 'Route Outbound Forwarding via Module Proxy'],
                    ] as const
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-950/50 cursor-pointer"
                    >
                      <span className="text-[11px] font-medium text-neutral-700 dark:text-neutral-200">
                        {label}
                      </span>
                      <input
                        type="checkbox"
                        checked={Boolean(activeModule.settings[key])}
                        disabled={!isTeamManager || saving}
                        onChange={(e) => void updateModuleSettings({ [key]: e.target.checked })}
                        className="rounded border-neutral-300 dark:border-neutral-700 text-sky-600 focus:ring-sky-500"
                      />
                    </label>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-1">
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                      Outbound Mirror / Forward Webhook URL (Optional)
                    </label>
                    <input
                      type="url"
                      value={forwardUrlInput}
                      onChange={(e) => setForwardUrlInput(e.target.value)}
                      placeholder="https://hooks.yourdomain.example/telepulse-relay"
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                      Rate Limit / Min
                    </label>
                    <input
                      type="number"
                      min={10}
                      max={10000}
                      value={rateLimitInput}
                      onChange={(e) => setRateLimitInput(Number(e.target.value) || 240)}
                      disabled={!isTeamManager}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono tabular-nums"
                    />
                  </div>
                </div>

                {isTeamManager && (
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() =>
                        void updateModuleSettings({
                          customForwardUrl: forwardUrlInput.trim(),
                          rateLimitPerMinute: rateLimitInput,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>{saving ? 'Saving...' : 'Save Webhook Settings'}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Recent Callback Logs */}
            <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                  <Activity className="w-3.5 h-3.5 text-sky-500" />
                  <span>Recent Callback Logs ({activeModule.logs.length})</span>
                </h4>
                <span className="text-[11px] text-neutral-500 tabular-nums">
                  Total received: {activeModule.totalReceived}
                </span>
              </div>
              {activeModule.logs.length === 0 ? (
                <div className="py-6 text-center text-xs text-neutral-500">
                  No callbacks logged yet. Click &quot;Test Handshake &amp; Callback&quot; or send a request to the Callback URL above.
                </div>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto">
                  {activeModule.logs.map((lg) => (
                    <div
                      key={lg.id}
                      className="p-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60 text-xs flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-[10px] px-1.5 py-0.5 rounded bg-neutral-200 dark:bg-neutral-800 text-neutral-800 dark:text-neutral-200">
                            {lg.method}
                          </span>
                          <span
                            className={`font-mono font-bold text-[10px] px-1.5 py-0.5 rounded tabular-nums ${
                              lg.statusCode < 400
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-red-500/15 text-red-700 dark:text-red-300'
                            }`}
                          >
                            HTTP {lg.statusCode}
                          </span>
                          <span className="font-medium text-neutral-900 dark:text-neutral-100 truncate">
                            {lg.eventSummary}
                          </span>
                        </div>
                        {lg.payloadPreview && (
                          <div className="text-[10px] font-mono text-neutral-500 truncate mt-1">
                            {lg.payloadPreview}
                          </div>
                        )}
                      </div>
                      <span className="text-[10px] text-neutral-400 tabular-nums shrink-0">
                        {new Date(lg.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
