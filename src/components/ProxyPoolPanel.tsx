import React, { useEffect, useState, useCallback } from 'react';
import {
  Globe,
  RefreshCw,
  Plus,
  Trash2,
  Activity,
  CheckCircle2,
  AlertCircle,
  Shield,
  SlidersHorizontal,
  Server,
  Radio,
} from 'lucide-react';
import { GlobalProxyNode, ProxyRoutingConfig } from '../types';
import { openAuthenticatedEventSource } from '../utils/sseClient';

interface ProxyPoolPanelProps {
  authToken: string | null;
  isTeamManager: boolean;
}

const ROUTABLE_MODULES: Array<{ key: string; label: string }> = [
  { key: 'messenger', label: 'Facebook Messenger' },
  { key: 'whatsapp', label: 'WhatsApp Business' },
  { key: 'viber', label: 'Viber Bot' },
  { key: 'textnow', label: 'TextNow Relay' },
  { key: 'sms', label: 'Carrier SMS' },
  { key: 'tiktok', label: 'TikTok' },
  { key: 'snapchat', label: 'Snapchat' },
  { key: 'telegram_userbot', label: 'Telegram MTProto' },
];

export const ProxyPoolPanel: React.FC<ProxyPoolPanelProps> = ({ authToken, isTeamManager }) => {
  const [nodes, setNodes] = useState<GlobalProxyNode[]>([]);
  const [routing, setRouting] = useState<ProxyRoutingConfig>({
    globalMode: 'direct',
    moduleOverrides: {},
  });
  const [lastScannedAt, setLastScannedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [savingRouting, setSavingRouting] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testingOutbound, setTestingOutbound] = useState(false);
  const [outboundResult, setOutboundResult] = useState<{
    mode: string;
    proxyPreview: string;
    exitIp: string;
    countryCode: string;
    latencyMs: number;
  } | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Manual Proxy Form State
  const [manualInputMode, setManualInputMode] = useState<'fields' | 'uri'>('fields');
  const [manualUri, setManualUri] = useState('');
  const [manualProto, setManualProto] = useState<'socks5' | 'socks4' | 'http' | 'https'>('socks5');
  const [manualHost, setManualHost] = useState('');
  const [manualPort, setManualPort] = useState('1080');
  const [manualUser, setManualUser] = useState('');
  const [manualPass, setManualPass] = useState('');
  const [manualLabel, setManualLabel] = useState('');
  const [manualCountry, setManualCountry] = useState('US');
  const [manualSetGlobal, setManualSetGlobal] = useState(true);
  const [manualSkipProbe, setManualSkipProbe] = useState(false);
  const [savingManual, setSavingManual] = useState(false);

  // Global manual proxy URI editor
  const [globalManualUrlInput, setGlobalManualUrlInput] = useState('');
  const [filterSource, setFilterSource] = useState<'all' | 'manual' | 'auto_pool'>('all');

  const fetchPool = useCallback(async () => {
    if (!authToken) return;
    setLoading(true);
    try {
      const res = await fetch('/api/proxies/pool', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setNodes(Array.isArray(data.nodes) ? data.nodes : []);
        if (data.routing) setRouting(data.routing);
        setLastScannedAt(data.lastScannedAt || null);
      }
    } finally {
      setLoading(false);
    }
  }, [authToken]);

  useEffect(() => {
    void fetchPool();
    return openAuthenticatedEventSource(authToken, (evt) => {
      const refresh = () => void fetchPool();
      evt.addEventListener('proxy:updated', refresh);
    });
  }, [fetchPool, authToken]);

  const handleScanPool = async () => {
    if (!authToken || !isTeamManager) return;
    setScanning(true);
    setBanner(null);
    try {
      const res = await fetch('/api/proxies/refresh', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setNodes(data.nodes || []);
        if (data.routing) setRouting(data.routing);
        setLastScannedAt(data.lastScannedAt || null);
        setBanner({
          type: 'success',
          text: `Scanned proxy pool: ${data.onlineCount || 0} live verified proxy node(s) available.`,
        });
      } else {
        setBanner({ type: 'error', text: data?.error || 'Proxy pool scan failed.' });
      }
    } finally {
      setScanning(false);
    }
  };

  const handleSaveManualProxy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isTeamManager) return;
    setSavingManual(true);
    setBanner(null);
    try {
      const payload =
        manualInputMode === 'uri'
          ? {
              proxyUrl: manualUri.trim(),
              label: manualLabel.trim() || undefined,
              countryCode: manualCountry.trim().toUpperCase() || 'US',
              setAsGlobal: manualSetGlobal,
              skipLiveProbe: manualSkipProbe,
            }
          : {
              protocol: manualProto,
              host: manualHost.trim(),
              port: Number(manualPort) || 1080,
              username: manualUser.trim() || undefined,
              password: manualPass || undefined,
              label: manualLabel.trim() || undefined,
              countryCode: manualCountry.trim().toUpperCase() || 'US',
              setAsGlobal: manualSetGlobal,
              skipLiveProbe: manualSkipProbe,
            };

      const res = await fetch('/api/proxies/manual', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setBanner({ type: 'error', text: data?.error || 'Failed to configure manual proxy.' });
        return;
      }
      setNodes(data.nodes || []);
      if (data.routing) setRouting(data.routing);
      setManualUri('');
      setManualHost('');
      setManualUser('');
      setManualPass('');
      setManualLabel('');
      setBanner({
        type: data.probeOk || manualSkipProbe ? 'success' : 'error',
        text: data.probeOk
          ? `Manual proxy verified & saved (Exit IP: ${data.node?.exitIp}, ${data.node?.latencyMs}ms).`
          : manualSkipProbe
          ? `Manual proxy "${data.node?.label}" saved (unchecked — click Test anytime).`
          : `Manual proxy saved as offline (${data.probeError || 'probe timed out'}). You can still select or re-test it.`,
      });
    } finally {
      setSavingManual(false);
    }
  };

  const handleSaveRouting = async (nextRouting: Partial<ProxyRoutingConfig> & { globalManualProxyUrl?: string }) => {
    if (!authToken || !isTeamManager) return;
    setSavingRouting(true);
    setBanner(null);
    try {
      const res = await fetch('/api/proxies/routing', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(nextRouting),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setBanner({ type: 'error', text: data?.error || 'Failed updating proxy routing.' });
        return;
      }
      setRouting(data.routing);
      setBanner({ type: 'success', text: 'Website-wide proxy routing configuration updated.' });
    } finally {
      setSavingRouting(false);
    }
  };

  const handleTestNode = async (id: string) => {
    if (!authToken || !isTeamManager) return;
    setTestingId(id);
    try {
      const res = await fetch(`/api/proxies/${encodeURIComponent(id)}/test`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => null);
      if (data?.nodes) setNodes(data.nodes);
      setBanner({
        type: data?.success ? 'success' : 'error',
        text: data?.success
          ? `Proxy online · Exit IP ${data.node?.exitIp} (${data.node?.countryCode}, ${data.node?.latencyMs}ms)`
          : data?.error || 'Proxy probe failed.',
      });
    } finally {
      setTestingId(null);
    }
  };

  const handleDeleteNode = async (id: string) => {
    if (!authToken || !isTeamManager) return;
    const res = await fetch(`/api/proxies/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.success) {
      setNodes(data.nodes || []);
      if (data.routing) setRouting(data.routing);
    }
  };

  const handleTestOutbound = async (moduleKey?: string) => {
    if (!authToken || !isTeamManager) return;
    setTestingOutbound(true);
    setOutboundResult(null);
    try {
      const res = await fetch('/api/proxies/test-outbound', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ moduleKey }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setOutboundResult(data);
      } else {
        setBanner({ type: 'error', text: data?.error || 'Outbound exit IP check failed.' });
      }
    } finally {
      setTestingOutbound(false);
    }
  };

  const filteredNodes = nodes.filter((n) => (filterSource === 'all' ? true : n.source === filterSource));
  const onlineCount = nodes.filter((n) => n.status === 'online').length;

  return (
    <div className="space-y-5">
      {/* Header & Global Mode */}
      <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Globe className="w-5 h-5 text-sky-500" />
            <div>
              <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
                Internal Proxy Pool &amp; Global Networking Engine
              </h2>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                Select any live pool proxy, configure manual SOCKS5/HTTP(S) proxies, and route global or per-module website traffic.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isTeamManager && (
              <>
                <button
                  type="button"
                  disabled={testingOutbound}
                  onClick={() => void handleTestOutbound()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
                >
                  <Radio className={`w-3.5 h-3.5 text-emerald-500 ${testingOutbound ? 'animate-pulse' : ''}`} />
                  <span>{testingOutbound ? 'Checking Exit IP...' : 'Test Active Exit IP'}</span>
                </button>
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => void handleScanPool()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
                  <span>{scanning ? 'Scanning Pool...' : 'Scan Live Proxy Pool'}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
          <div className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">Global Mode</div>
            <div className="text-xs font-bold text-neutral-900 dark:text-white mt-0.5 capitalize">
              {routing.globalMode.replace('_', ' ')}
            </div>
          </div>
          <div className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">Pool Nodes</div>
            <div className="text-xs font-bold text-neutral-900 dark:text-white mt-0.5 tabular-nums">
              {onlineCount} online / {nodes.length} total
            </div>
          </div>
          <div className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">Manual Proxies</div>
            <div className="text-xs font-bold text-neutral-900 dark:text-white mt-0.5 tabular-nums">
              {nodes.filter((n) => n.source === 'manual').length} configured
            </div>
          </div>
          <div className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">Last Scan</div>
            <div className="text-xs font-bold text-neutral-900 dark:text-white mt-0.5 tabular-nums">
              {lastScannedAt ? new Date(lastScannedAt).toLocaleTimeString() : 'Not scanned yet'}
            </div>
          </div>
        </div>

        {outboundResult && (
          <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs flex flex-wrap items-center justify-between gap-2 text-emerald-800 dark:text-emerald-200">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
              <span>
                Active Exit IP: <strong className="font-mono">{outboundResult.exitIp}</strong> ({outboundResult.countryCode}) via{' '}
                <span className="font-mono">{outboundResult.proxyPreview}</span>
              </span>
            </div>
            <span className="font-mono tabular-nums">{outboundResult.latencyMs}ms</span>
          </div>
        )}

        {/* Global Routing Selector */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-neutral-200 dark:border-neutral-800">
          <div>
            <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
              Website-Wide Proxy Mode
            </label>
            <select
              value={routing.globalMode}
              disabled={!isTeamManager || savingRouting}
              onChange={(e) =>
                void handleSaveRouting({
                  globalMode: e.target.value as ProxyRoutingConfig['globalMode'],
                })
              }
              className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
            >
              <option value="direct">Direct Server Network (No Global Proxy)</option>
              <option value="pool_auto">Auto Select Fastest Online Pool Node</option>
              <option value="selected_node">Use Selected Proxy Node Below</option>
              <option value="manual">Use Global Manual Proxy URI</option>
            </select>
          </div>

          {routing.globalMode === 'selected_node' && (
            <div className="md:col-span-2">
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                Active Global Pool Node
              </label>
              <select
                value={routing.globalProxyId || ''}
                disabled={!isTeamManager || savingRouting}
                onChange={(e) =>
                  void handleSaveRouting({
                    globalMode: 'selected_node',
                    globalProxyId: e.target.value,
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
              >
                <option value="">-- Choose a proxy from the pool --</option>
                {nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    [{n.status.toUpperCase()}] {n.label} · {n.protocol.toUpperCase()} {n.host}:{n.port} ({n.exitIp || 'untested'})
                  </option>
                ))}
              </select>
            </div>
          )}

          {routing.globalMode === 'manual' && (
            <div className="md:col-span-2">
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                Global Manual Proxy URI {routing.globalManualProxyPreview ? `(Saved: ${routing.globalManualProxyPreview})` : ''}
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={globalManualUrlInput}
                  onChange={(e) => setGlobalManualUrlInput(e.target.value)}
                  placeholder="socks5://user:pass@proxy-host:1080"
                  disabled={!isTeamManager}
                  className="flex-1 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
                />
                <button
                  type="button"
                  disabled={!isTeamManager || savingRouting || !globalManualUrlInput.trim()}
                  onClick={() =>
                    void handleSaveRouting({
                      globalMode: 'manual',
                      globalManualProxyUrl: globalManualUrlInput.trim(),
                    })
                  }
                  className="px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold whitespace-nowrap shrink-0"
                >
                  Apply Manual URI
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {banner && (
        <div
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border text-xs font-medium ${
            banner.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          {banner.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{banner.text}</span>
        </div>
      )}

      {/* Manual Proxy Configuration Form */}
      <form
        onSubmit={handleSaveManualProxy}
        className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 dark:border-neutral-800 pb-3">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-sky-500" />
            <div>
              <h3 className="text-xs font-bold text-neutral-900 dark:text-white">
                Manual Proxy Setup (Add Custom SOCKS5 / SOCKS4 / HTTP / HTTPS Proxy)
              </h3>
              <p className="text-[11px] text-neutral-500">
                Add dedicated residential, mobile, or datacenter proxies anytime and bind globally or to any specific module.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-[11px]">
            <button
              type="button"
              onClick={() => setManualInputMode('fields')}
              className={`px-2.5 py-1 rounded-md font-semibold ${
                manualInputMode === 'fields'
                  ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-500'
              }`}
            >
              Host &amp; Port Fields
            </button>
            <button
              type="button"
              onClick={() => setManualInputMode('uri')}
              className={`px-2.5 py-1 rounded-md font-semibold ${
                manualInputMode === 'uri'
                  ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-500'
              }`}
            >
              Full Proxy URI
            </button>
          </div>
        </div>

        {manualInputMode === 'uri' ? (
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                Proxy URI *
              </label>
              <input
                type="text"
                value={manualUri}
                onChange={(e) => setManualUri(e.target.value)}
                placeholder="socks5://user:pass@198.51.100.10:1080"
                required
                disabled={!isTeamManager}
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                Label
              </label>
              <input
                type="text"
                value={manualLabel}
                onChange={(e) => setManualLabel(e.target.value)}
                placeholder="e.g. US Residential #1"
                disabled={!isTeamManager}
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                Country Code
              </label>
              <input
                type="text"
                maxLength={2}
                value={manualCountry}
                onChange={(e) => setManualCountry(e.target.value.toUpperCase())}
                placeholder="US"
                disabled={!isTeamManager}
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono uppercase"
              />
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                Protocol
              </label>
              <select
                value={manualProto}
                onChange={(e) => setManualProto(e.target.value as any)}
                disabled={!isTeamManager}
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
              >
                <option value="socks5">SOCKS5</option>
                <option value="socks4">SOCKS4</option>
                <option value="http">HTTP</option>
                <option value="https">HTTPS</option>
              </select>
            </div>
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                Host / IP *
              </label>
              <input
                type="text"
                value={manualHost}
                onChange={(e) => setManualHost(e.target.value)}
                placeholder="proxy.example.com"
                required
                disabled={!isTeamManager}
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                Port *
              </label>
              <input
                type="number"
                value={manualPort}
                onChange={(e) => setManualPort(e.target.value)}
                required
                disabled={!isTeamManager}
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                Username
              </label>
              <input
                type="text"
                value={manualUser}
                onChange={(e) => setManualUser(e.target.value)}
                placeholder="Optional"
                disabled={!isTeamManager}
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                Password
              </label>
              <input
                type="password"
                value={manualPass}
                onChange={(e) => setManualPass(e.target.value)}
                placeholder="Optional"
                disabled={!isTeamManager}
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
              />
            </div>
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                Node Label
              </label>
              <input
                type="text"
                value={manualLabel}
                onChange={(e) => setManualLabel(e.target.value)}
                placeholder="e.g. NYC Residential SOCKS5"
                disabled={!isTeamManager}
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                Country
              </label>
              <input
                type="text"
                maxLength={2}
                value={manualCountry}
                onChange={(e) => setManualCountry(e.target.value.toUpperCase())}
                placeholder="US"
                disabled={!isTeamManager}
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono uppercase"
              />
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-4 text-xs text-neutral-600 dark:text-neutral-300">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={manualSetGlobal}
                onChange={(e) => setManualSetGlobal(e.target.checked)}
                className="rounded border-neutral-300 dark:border-neutral-700"
              />
              <span>Set as active website-wide proxy immediately</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={manualSkipProbe}
                onChange={(e) => setManualSkipProbe(e.target.checked)}
                className="rounded border-neutral-300 dark:border-neutral-700"
              />
              <span>Save without live probe check</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={savingManual || !isTeamManager}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{savingManual ? 'Testing & Saving...' : 'Add Manual Proxy'}</span>
          </button>
        </div>
      </form>

      {/* Proxy Pool List & Per-Module Routing */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-neutral-900 dark:text-white flex items-center gap-2">
              <Server className="w-4 h-4 text-sky-500" />
              <span>Available Proxy Pool Nodes ({filteredNodes.length})</span>
            </h3>
            <div className="flex items-center gap-1 text-[11px]">
              {(['all', 'manual', 'auto_pool'] as const).map((src) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => setFilterSource(src)}
                  className={`px-2 py-1 rounded-md font-semibold ${
                    filterSource === src
                      ? 'bg-sky-600 text-white'
                      : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                  }`}
                >
                  {src === 'all' ? 'All' : src === 'manual' ? 'Manual' : 'Auto Pool'}
                </button>
              ))}
            </div>
          </div>

          {loading && nodes.length === 0 ? (
            <div className="py-10 text-center text-xs text-neutral-500">Loading internal proxy pool...</div>
          ) : filteredNodes.length === 0 ? (
            <div className="py-10 text-center text-xs text-neutral-500">
              No proxies in pool yet. Click &quot;Scan Live Proxy Pool&quot; or add a manual proxy above.
            </div>
          ) : (
            <div className="space-y-2 max-h-[420px] overflow-y-auto">
              {filteredNodes.map((node) => {
                const isActiveGlobal =
                  routing.globalMode === 'selected_node' && routing.globalProxyId === node.id;
                return (
                  <div
                    key={node.id}
                    className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                      isActiveGlobal
                        ? 'border-sky-500 bg-sky-50/60 dark:bg-sky-950/25'
                        : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            node.status === 'online'
                              ? 'bg-emerald-500'
                              : node.status === 'offline'
                              ? 'bg-red-500'
                              : 'bg-amber-500'
                          }`}
                        />
                        <span className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                          {node.label}
                        </span>
                        <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-neutral-200 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
                          {node.protocol}
                        </span>
                        <span className="text-[10px] font-semibold text-neutral-500">
                          {node.source === 'manual' ? 'Manual' : node.source === 'env' ? 'Env' : 'Pool'}
                        </span>
                        {isActiveGlobal && (
                          <span className="text-[10px] font-bold text-sky-600 dark:text-sky-400">
                            Active Global
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-neutral-500 mt-0.5 truncate">
                        {node.proxyPreview || `${node.protocol}://${node.host}:${node.port}`} · Exit:{' '}
                        {node.exitIp || 'untested'} ({node.countryCode})
                        {node.latencyMs ? ` · ${node.latencyMs}ms` : ''}
                      </div>
                    </div>

                    {isTeamManager && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={testingId === node.id}
                          onClick={() => void handleTestNode(node.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-[11px] font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-800"
                        >
                          <Activity className={`w-3 h-3 text-sky-500 ${testingId === node.id ? 'animate-pulse' : ''}`} />
                          <span>Test</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleSaveRouting({
                              globalMode: 'selected_node',
                              globalProxyId: node.id,
                            })
                          }
                          className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold"
                        >
                          Use Global
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteNode(node.id)}
                          aria-label="Delete proxy node"
                          className="p-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Per-Module Proxy Assignment */}
        <div className="lg:col-span-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 p-5 space-y-3">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-sky-500" />
            <div>
              <h3 className="text-xs font-bold text-neutral-900 dark:text-white">
                Per-Module Proxy Routing
              </h3>
              <p className="text-[11px] text-neutral-500">
                Assign a dedicated proxy node or direct connection per platform/module.
              </p>
            </div>
          </div>

          <div className="space-y-2 max-h-[420px] overflow-y-auto">
            {ROUTABLE_MODULES.map((mod) => {
              const ov = routing.moduleOverrides?.[mod.key] || { mode: 'inherit' };
              return (
                <div
                  key={mod.key}
                  className="p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-neutral-900 dark:text-white">
                      {mod.label}
                    </span>
                    <select
                      value={ov.mode === 'selected_node' && ov.proxyId ? `node:${ov.proxyId}` : ov.mode}
                      disabled={!isTeamManager || savingRouting}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val.startsWith('node:')) {
                          void handleSaveRouting({
                            moduleOverrides: {
                              [mod.key]: { mode: 'selected_node', proxyId: val.slice(5) },
                            },
                          });
                        } else {
                          void handleSaveRouting({
                            moduleOverrides: {
                              [mod.key]: { mode: val as any },
                            },
                          });
                        }
                      }}
                      className="max-w-[210px] px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-[11px]"
                    >
                      <option value="inherit">Inherit Global Setting</option>
                      <option value="direct">Force Direct (No Proxy)</option>
                      {nodes.map((n) => (
                        <option key={n.id} value={`node:${n.id}`}>
                          Node: {n.label} ({n.countryCode})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
