import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

// Google Maps Platform Demo Key Quota-Exceeded Detection
(window as any).gm_authFailure = () => {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
};
const origConsoleError = console.error;
console.error = (...args: unknown[]) => {
  if (
    args.some(
      (a) =>
        typeof a === 'string' &&
        (a.includes('OverQuotaMapError') || a.includes('RESOURCE_EXHAUSTED'))
    )
  ) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
  origConsoleError.apply(console, args);
};

const SESSION_TOKEN_KEY = 'telepulse_tab_auth_token_v1';
const LEGACY_AUTH_TOKEN_KEY = 'telepulse_auth_token';
const PUBLIC_API_PREFIXES = [
  '/api/health',
  '/api/auth/public-config',
  '/api/auth/status',
  '/api/auth/admin-login',
  '/api/auth/bootstrap-admin',
  '/api/auth/login',
  '/api/auth/google-admin',
  '/api/auth/signup-request',
  '/api/auth/signup-status',
  '/api/auth/one-click-login',
  '/api/auth/admin-password-reset',
];

const getActiveAuthToken = (): string => {
  try {
    return (
      (window as any).__telepluseAuthToken ||
      window.sessionStorage.getItem(SESSION_TOKEN_KEY) ||
      window.localStorage.getItem(LEGACY_AUTH_TOKEN_KEY) ||
      ''
    );
  } catch {
    return '';
  }
};

const safeOverrideWindowProp = (key: string, value: unknown) => {
  try {
    const desc = Object.getOwnPropertyDescriptor(window, key);
    if (!desc || desc.configurable) {
      Object.defineProperty(window, key, {
        value,
        configurable: true,
        writable: true,
      });
    }
  } catch {}
};

try {
  const originalFetch = window.fetch.bind(window);
  const patchedFetch: typeof window.fetch = (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    try {
      const rawUrl =
        typeof input === 'string'
          ? input
          : input instanceof URL
          ? input.pathname + input.search
          : input.url;
      const urlPath = rawUrl.startsWith(window.location.origin)
        ? rawUrl.slice(window.location.origin.length)
        : rawUrl;
      if (urlPath.startsWith('/api/')) {
        const headers = new Headers(
          init?.headers || (input instanceof Request ? input.headers : undefined)
        );
        if (!headers.has('X-Requested-With')) {
          headers.set('X-Requested-With', 'TelepluseCRM');
        }
        const isPublicEndpoint = PUBLIC_API_PREFIXES.some((p) =>
          p === '/api/auth/google-admin'
            ? urlPath === p || urlPath.startsWith(`${p}?`)
            : urlPath.startsWith(p)
        );
        if (!isPublicEndpoint) {
          const token = getActiveAuthToken();
          if (token && !headers.has('Authorization')) {
            headers.set('Authorization', `Bearer ${token}`);
          }
        }
        return originalFetch(input, {
          ...init,
          headers,
          credentials: init?.credentials || 'include',
        });
      }
    } catch {}
    return originalFetch(input, init);
  };
  safeOverrideWindowProp('fetch', patchedFetch);
} catch {}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
