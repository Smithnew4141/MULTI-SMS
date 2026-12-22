/**
 * Opens an authenticated EventSource using a short-lived (30s) single-use ticket
 * fetched via Authorization: Bearer so long-lived session tokens never appear in URLs.
 */
export function openAuthenticatedEventSource(
  authToken: string | null | undefined,
  bind: (evtSource: EventSource) => void,
  options?: { onOpen?: () => void }
): () => void {
  let closed = false;
  let activeSource: EventSource | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let backoffMs = 1500;

  const connect = async () => {
    if (closed) return;
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/events/ticket', {
        method: 'POST',
        credentials: 'include',
        headers,
      });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) return;
        throw new Error(`SSE ticket HTTP ${res.status}`);
      }
      const data = await res.json().catch(() => null);
      if (closed || !data?.ticket) return;

      const source = new EventSource(`/api/events?ticket=${encodeURIComponent(String(data.ticket))}`);
      activeSource = source;
      backoffMs = 1500;

      source.onopen = () => {
        options?.onOpen?.();
      };
      source.onerror = () => {
        try {
          source.close();
        } catch {}
        if (activeSource === source) activeSource = null;
        if (!closed) {
          const wait = backoffMs;
          backoffMs = Math.min(backoffMs * 2, 15000);
          reconnectTimer = setTimeout(() => {
            void connect();
          }, wait);
        }
      };

      bind(source);
    } catch {
      if (!closed) {
        const wait = backoffMs;
        backoffMs = Math.min(backoffMs * 2, 15000);
        reconnectTimer = setTimeout(() => {
          void connect();
        }, wait);
      }
    }
  };

  void connect();

  return () => {
    closed = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (activeSource) {
      try {
        activeSource.close();
      } catch {}
      activeSource = null;
    }
  };
}
