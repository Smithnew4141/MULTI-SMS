/**
 * Multiplexed authenticated EventSource client.
 *
 * Browsers enforce a 6-connection-per-origin limit over HTTP/1.1. Previously each
 * mounted panel (App, IntegrationsView, OmnichannelBroadcastPanel,
 * ModuleWebhooksPanel, ProxyPoolPanel, BotMessagingHubView) opened its own
 * separate SSE stream, exhausting the pool and stalling API requests/menus.
 *
 * This module shares ONE underlying EventSource per auth token across all
 * subscribers in the tab and dispatches events to every registered listener.
 */

interface ListenerEntry {
  type: string;
  listener: EventListenerOrEventListenerObject;
}

interface SharedStream {
  token: string;
  source: EventSource | null;
  connecting: boolean;
  closed: boolean;
  backoffMs: number;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  closeGraceTimer: ReturnType<typeof setTimeout> | null;
  refCount: number;
  listeners: Map<string, Set<EventListenerOrEventListenerObject>>;
  boundEventTypes: Set<string>;
  openCallbacks: Set<() => void>;
}

const streamsByToken = new Map<string, SharedStream>();

function dispatchToListeners(stream: SharedStream, type: string, evt: Event): void {
  const set = stream.listeners.get(type);
  if (!set || set.size === 0) return;
  for (const listener of Array.from(set)) {
    try {
      if (typeof listener === 'function') {
        listener(evt);
      } else if (listener && typeof listener.handleEvent === 'function') {
        listener.handleEvent(evt);
      }
    } catch {
      // Never let a single subscriber error break other listeners
    }
  }
}

function attachEventTypeToSource(stream: SharedStream, type: string): void {
  if (!stream.source || stream.boundEventTypes.has(type)) return;
  stream.boundEventTypes.add(type);
  stream.source.addEventListener(type, (evt) => {
    dispatchToListeners(stream, type, evt);
  });
}

async function connectSharedStream(stream: SharedStream): Promise<void> {
  if (stream.closed || stream.connecting || stream.source || stream.refCount <= 0) return;
  stream.connecting = true;
  try {
    const headers: Record<string, string> = {};
    if (stream.token) headers.Authorization = `Bearer ${stream.token}`;
    const res = await fetch('/api/events/ticket', {
      method: 'POST',
      credentials: 'include',
      headers,
    });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        stream.connecting = false;
        return;
      }
      throw new Error(`SSE ticket HTTP ${res.status}`);
    }
    const data = await res.json().catch(() => null);
    if (stream.closed || stream.refCount <= 0 || !data?.ticket) {
      stream.connecting = false;
      return;
    }

    const source = new EventSource(`/api/events?ticket=${encodeURIComponent(String(data.ticket))}`);
    stream.source = source;
    stream.boundEventTypes.clear();
    stream.backoffMs = 1500;
    stream.connecting = false;

    for (const type of stream.listeners.keys()) {
      attachEventTypeToSource(stream, type);
    }

    source.onopen = () => {
      for (const cb of Array.from(stream.openCallbacks)) {
        try {
          cb();
        } catch {}
      }
    };

    source.onerror = () => {
      try {
        source.close();
      } catch {}
      if (stream.source === source) {
        stream.source = null;
        stream.boundEventTypes.clear();
      }
      if (!stream.closed && stream.refCount > 0) {
        const wait = stream.backoffMs;
        stream.backoffMs = Math.min(stream.backoffMs * 2, 15000);
        if (stream.reconnectTimer) clearTimeout(stream.reconnectTimer);
        stream.reconnectTimer = setTimeout(() => {
          stream.reconnectTimer = null;
          void connectSharedStream(stream);
        }, wait);
      }
    };
  } catch {
    stream.connecting = false;
    if (!stream.closed && stream.refCount > 0) {
      const wait = stream.backoffMs;
      stream.backoffMs = Math.min(stream.backoffMs * 2, 15000);
      if (stream.reconnectTimer) clearTimeout(stream.reconnectTimer);
      stream.reconnectTimer = setTimeout(() => {
        stream.reconnectTimer = null;
        void connectSharedStream(stream);
      }, wait);
    }
  }
}

function getOrCreateStream(token: string): SharedStream {
  let stream = streamsByToken.get(token);
  if (!stream) {
    stream = {
      token,
      source: null,
      connecting: false,
      closed: false,
      backoffMs: 1500,
      reconnectTimer: null,
      closeGraceTimer: null,
      refCount: 0,
      listeners: new Map(),
      boundEventTypes: new Set(),
      openCallbacks: new Set(),
    };
    streamsByToken.set(token, stream);
  }
  if (stream.closeGraceTimer) {
    clearTimeout(stream.closeGraceTimer);
    stream.closeGraceTimer = null;
  }
  stream.closed = false;
  return stream;
}

export function openAuthenticatedEventSource(
  authToken: string | null | undefined,
  bind: (evtSource: EventSource) => void,
  options?: { onOpen?: () => void }
): () => void {
  const tokenKey = String(authToken || '');
  const stream = getOrCreateStream(tokenKey);
  stream.refCount += 1;

  const entries: ListenerEntry[] = [];
  let unsubscribed = false;

  const onOpenCb = options?.onOpen;
  if (onOpenCb) {
    stream.openCallbacks.add(onOpenCb);
  }

  const facade = {
    addEventListener(type: string, listener: EventListenerOrEventListenerObject | null) {
      if (unsubscribed || !listener) return;
      entries.push({ type, listener });
      let set = stream.listeners.get(type);
      if (!set) {
        set = new Set();
        stream.listeners.set(type, set);
      }
      set.add(listener);
      attachEventTypeToSource(stream, type);
    },
    removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null) {
      if (!listener) return;
      const set = stream.listeners.get(type);
      if (set) {
        set.delete(listener);
        if (set.size === 0) stream.listeners.delete(type);
      }
    },
    close() {
      // Individual callers close via the returned cleanup function
    },
  } as unknown as EventSource;

  bind(facade);

  if (stream.source && stream.source.readyState === EventSource.OPEN && onOpenCb) {
    queueMicrotask(() => {
      if (!unsubscribed) {
        try {
          onOpenCb();
        } catch {}
      }
    });
  } else {
    void connectSharedStream(stream);
  }

  return () => {
    if (unsubscribed) return;
    unsubscribed = true;

    if (onOpenCb) {
      stream.openCallbacks.delete(onOpenCb);
    }
    for (const entry of entries) {
      const set = stream.listeners.get(entry.type);
      if (set) {
        set.delete(entry.listener);
        if (set.size === 0) stream.listeners.delete(entry.type);
      }
    }
    entries.length = 0;

    stream.refCount = Math.max(0, stream.refCount - 1);
    if (stream.refCount === 0) {
      if (stream.closeGraceTimer) clearTimeout(stream.closeGraceTimer);
      // Grace period avoids tearing down/reopening SSE during rapid React tab switches
      stream.closeGraceTimer = setTimeout(() => {
        if (stream.refCount === 0) {
          stream.closed = true;
          if (stream.reconnectTimer) {
            clearTimeout(stream.reconnectTimer);
            stream.reconnectTimer = null;
          }
          if (stream.source) {
            try {
              stream.source.close();
            } catch {}
            stream.source = null;
          }
          stream.boundEventTypes.clear();
          streamsByToken.delete(tokenKey);
        }
      }, 300);
    }
  };
}
