import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, RefreshCw, X, ArrowRight } from 'lucide-react';
import { UserbotSession } from '../types';

interface HealthAlertIssue {
  key: string;
  kind: 'userbot' | 'bot' | 'omnichannel' | 'proxy';
  id: string;
  label: string;
  reason: string;
}

interface HealthAlertBannerProps {
  authToken: string | null;
  userbotSessions: UserbotSession[];
  canManageIntegrations: boolean;
  onOpenIntegrations: () => void;
  onRefreshState?: () => void;
}

export const HealthAlertBanner: React.FC<HealthAlertBannerProps> = ({
  authToken,
  userbotSessions,
  canManageIntegrations,
  onOpenIntegrations,
  onRefreshState,
}) => {
  const [serverIssues, setServerIssues] = useState<HealthAlertIssue[]>([]);
  const [dismissedSig, setDismissedSig] = useState<string>('');
  const [reconnecting, setReconnecting] = useState(false);
  const [reconnectNote, setReconnectNote] = useState<string | null>(null);

  const pollHealth = useCallback(async () => {
    if (!authToken || !canManageIntegrations || document.hidden) return;
    try {
      const res = await fetch('/api/health/connections-summary', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (data?.success && Array.isArray(data.issues)) {
        setServerIssues(data.issues);
      }
    } catch {
      // ignore transient network glitches
    }
  }, [authToken, canManageIntegrations]);

  useEffect(() => {
    void pollHealth();
    const timer = window.setInterval(() => {
      void pollHealth();
    }, 45000);
    return () => window.clearInterval(timer);
  }, [pollHealth]);

  const combinedIssues = useMemo<HealthAlertIssue[]>(() => {
    const map = new Map<string, HealthAlertIssue>();
    for (const s of userbotSessions) {
      if (
        s.healthStatus === 'disconnected' ||
        s.healthStatus === 'auth_key_unregistered' ||
        s.healthStatus === 'flagged_spambot' ||
        s.healthStatus === 'user_deactivated'
      ) {
        const key = `userbot:${s.id}`;
        map.set(key, {
          key,
          kind: 'userbot',
          id: s.id,
          label: s.label || s.phone || 'Telegram Userbot',
          reason: s.healthStatus.replace(/_/g, ' '),
        });
      }
    }
    for (const issue of serverIssues) {
      map.set(issue.key, issue);
    }
    return Array.from(map.values());
  }, [userbotSessions, serverIssues]);

  const signature = useMemo(
    () => combinedIssues.map((i) => `${i.key}:${i.reason}`).sort().join('|'),
    [combinedIssues]
  );

  const handleReconnectAll = async () => {
    if (!authToken || reconnecting || combinedIssues.length === 0) return;
    setReconnecting(true);
    setReconnectNote(null);
    let attempted = 0;
    let recovered = 0;
    try {
      const headers = {
        Authorization: `Bearer ${authToken}`,
        'Content-Type': 'application/json',
      };
      const tasks: Array<Promise<boolean>> = [];
      let refreshedProxyPool = false;

      for (const issue of combinedIssues.slice(0, 12)) {
        attempted += 1;
        if (issue.kind === 'userbot') {
          tasks.push(
            fetch(`/api/userbots/${encodeURIComponent(issue.id)}/recover`, {
              method: 'POST',
              headers,
              body: JSON.stringify({}),
            })
              .then((r) => r.ok)
              .catch(() => false)
          );
        } else if (issue.kind === 'omnichannel') {
          tasks.push(
            fetch(`/api/omnichannel/connections/${encodeURIComponent(issue.id)}/reconnect`, {
              method: 'POST',
              headers,
              body: JSON.stringify({}),
            })
              .then((r) => r.ok)
              .catch(() => false)
          );
        } else if (issue.kind === 'bot') {
          tasks.push(
            fetch(`/api/api-pool/${encodeURIComponent(issue.id)}/verify`, {
              method: 'POST',
              headers,
              body: JSON.stringify({}),
            })
              .then((r) => r.ok)
              .catch(() => false)
          );
        } else if (issue.kind === 'proxy' && !refreshedProxyPool) {
          refreshedProxyPool = true;
          tasks.push(
            fetch('/api/proxies/refresh', {
              method: 'POST',
              headers,
              body: JSON.stringify({}),
            })
              .then((r) => r.ok)
              .catch(() => false)
          );
        }
      }

      const settled = await Promise.all(tasks);
      recovered = settled.filter(Boolean).length;
      setReconnectNote(`Reconnect attempted (${recovered}/${attempted} responded OK).`);
      onRefreshState?.();
      await pollHealth();
    } finally {
      setReconnecting(false);
    }
  };

  if (!canManageIntegrations || combinedIssues.length === 0 || signature === dismissedSig) {
    return null;
  }

  const previewNames = combinedIssues
    .slice(0, 2)
    .map((i) => i.label)
    .join(', ');
  const extraCount = Math.max(0, combinedIssues.length - 2);

  return (
    <div
      role="alert"
      className="shrink-0 px-4 py-2 bg-rose-500/12 border-b border-rose-500/35 text-rose-900 dark:text-rose-200 flex flex-wrap items-center justify-between gap-2 text-xs z-30"
    >
      <div className="flex items-center gap-2 min-w-0">
        <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
        <span className="font-semibold truncate">
          {combinedIssues.length} connection issue{combinedIssues.length > 1 ? 's' : ''}:{' '}
          <span className="font-normal">
            {previewNames}
            {extraCount > 0 ? ` +${extraCount} more` : ''}
          </span>
        </span>
        {reconnectNote && (
          <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            · {reconnectNote}
          </span>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => void handleReconnectAll()}
          disabled={reconnecting}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-[11px] font-bold shadow-sm"
        >
          <RefreshCw className={`w-3 h-3 ${reconnecting ? 'animate-spin' : ''}`} />
          <span>{reconnecting ? 'Reconnecting...' : 'Reconnect'}</span>
        </button>
        <button
          type="button"
          onClick={onOpenIntegrations}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-500/40 hover:bg-rose-500/15 text-[11px] font-semibold"
        >
          <span>View</span>
          <ArrowRight className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={() => setDismissedSig(signature)}
          aria-label="Dismiss health alert"
          className="p-1 rounded hover:bg-rose-500/15"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
