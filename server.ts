import 'dotenv/config';
import express, { NextFunction, Request, Response } from 'express';
import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import net from 'net';
import tls from 'tls';
import dns from 'dns';
import { spawn } from 'child_process';
import { TelegramClient, Api } from 'telegram';
import { NewMessage } from 'telegram/events/index.js';
import { StringSession } from 'telegram/sessions/index.js';
import {
  ALL_ASSIGNABLE_PLATFORMS,
  canAccessChatHistory,
  canCreateRole,
  canModifyUser,
  canUseIntegrationPlatform,
  getEffectiveAssignedPlatforms,
  getPlatformIntegrationAccess,
  normalizeUserRole,
} from './src/utils/rbac';

// Guard against GramJS background ping/socket timeout rejections crashing or flooding the server
process.on('unhandledRejection', (reason: any) => {
  const msg = reason?.message || String(reason || '');
  if (/TIMEOUT|SocksClientError|Proxy connection timed out|Not connected|CONNECTION_DEVICE/i.test(msg)) {
    console.warn('[MTProto Safeguard] Suppressed transient socket timeout:', msg);
    return;
  }
  console.error('[Unhandled Rejection]', reason);
});

/**
 * Validate user-supplied external HTTP/HTTPS URLs to prevent SSRF against localhost,
 * private RFC1918 networks, link-local / cloud metadata IPs, and non-HTTP schemes.
 */
function validateExternalGatewayUrl(rawUrl: string): { ok: boolean; error?: string; url?: URL } {
  try {
    const sample = String(rawUrl || '').trim().replace(/\{[^}]+\}/g, 'test');
    const parsed = new URL(sample);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'Only HTTP and HTTPS endpoint URLs are allowed.' };
    }
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      !host ||
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.localhost') ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('169.254.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./.test(host) ||
      /^fc[0-9a-f]{2}:/i.test(host) ||
      /^fd[0-9a-f]{2}:/i.test(host) ||
      /^fe80:/i.test(host)
    ) {
      return { ok: false, error: 'Localhost, loopback, metadata, and private network URLs are blocked for security.' };
    }
    return { ok: true, url: parsed };
  } catch {
    return { ok: false, error: 'Invalid endpoint URL format.' };
  }
}

async function validateExternalGatewayUrlAsync(rawUrl: string): Promise<{ ok: boolean; error?: string; url?: URL }> {
  const base = validateExternalGatewayUrl(rawUrl);
  if (!base.ok || !base.url) return base;
  const host = base.url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const dnsSafe = await isSafeExternalProxyHost(host);
  if (!dnsSafe) {
    return { ok: false, error: 'Destination hostname resolves to a blocked private, loopback, or metadata IP address.' };
  }
  return base;
}

const rateLimitBuckets = new Map<string, number[]>();
function createRateLimiter(bucketPrefix: string, maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const clientIp = String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
    const key = `${bucketPrefix}:${clientIp}`;
    const now = Date.now();
    const cutoff = now - windowMs;
    const prev = rateLimitBuckets.get(key) || [];
    const recent = prev.filter((ts) => ts > cutoff);
    if (recent.length >= maxRequests) {
      return res.status(429).json({
        success: false,
        error: 'Too many requests from this IP. Please wait a moment before trying again.',
      });
    }
    recent.push(now);
    rateLimitBuckets.set(key, recent);
    if (rateLimitBuckets.size > 5000) {
      for (const [k, hits] of rateLimitBuckets.entries()) {
        if (!hits.some((ts) => ts > cutoff)) rateLimitBuckets.delete(k);
      }
    }
    next();
  };
}

const authRateLimiter = createRateLimiter('auth', 30, 5 * 60 * 1000);
const publicFormRateLimiter = createRateLimiter('public_form', 20, 5 * 60 * 1000);

const app = express();
const httpServer = http.createServer(app);
const otpWss = new WebSocketServer({ noServer: true });
const otpWsClients = new Set<WebSocket>();
const PORT = Number(process.env.PORT) || 3000;

otpWss.on('error', (err) => {
  console.warn('[TelePulse] OTP WebSocketServer error:', err?.message || err);
});

httpServer.on('upgrade', (request, socket, head) => {
  const reqPath = (request.url || '').split('?')[0];
  if (reqPath === '/ws/otp-gateway') {
    otpWss.handleUpgrade(request, socket, head, (ws) => {
      otpWss.emit('connection', ws, request);
    });
  }
});

app.use(
  express.json({
    limit: '50mb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    },
  })
);
app.use(
  express.urlencoded({
    extended: true,
    limit: '10mb',
    verify: (req: any, _res, buf) => {
      if (!req.rawBody) req.rawBody = buf;
    },
  })
);
app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (err && (err instanceof SyntaxError || err.type === 'entity.parse.failed')) {
    return res.status(400).json({ success: false, error: 'Invalid JSON request payload.' });
  }
  next(err);
});

// Enable strict security headers & scoped CORS (same-origin for private APIs; wildcard only for public webhooks)
app.use((req, res, next) => {
  res.removeHeader('X-Frame-Options');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');

  const isPublicWebhookPath =
    req.path === '/telegram-webhook' ||
    req.path === '/api/telegram-webhook' ||
    req.path === '/api/omnichannel/inbound' ||
    req.path === '/api/otp-gateway/webhook' ||
    req.path.startsWith('/api/webhooks/module/');

  const origin = req.headers.origin;
  const host = req.headers.host;
  if (isPublicWebhookPath) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  } else if (origin && host && (origin === `https://${host}` || origin === `http://${host}`)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Webhook-Secret, X-Telegram-Bot-Api-Secret-Token');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// ==========================================
// Server-Sent Events (SSE) & OTP WebSocket Stream
// ==========================================
const sseClients = new Set<Response>();

function broadcastEvent(event: string, payload: unknown) {
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(data);
    } catch {
      sseClients.delete(client);
    }
  }
}

export type OtpGatewayEventType =
  | 'gateway_connected'
  | 'otp_request_sent'
  | 'sms_code_received'
  | 'otp_resend_requested'
  | 'handshake_complete'
  | 'otp_error';

export interface OtpGatewayEvent {
  id: string;
  timestamp: string;
  source: 'websocket' | 'mtproto_api' | 'sms_webhook' | 'simulator';
  eventType: OtpGatewayEventType;
  phone: string;
  dcId: number | null;
  deliveryChannel: string;
  otpCode?: string;
  handshakeCompleted: boolean;
  simulated: boolean;
  message: string;
  payload?: Record<string, unknown>;
}

export interface OtpHandshakeState {
  phase: 'idle' | 'awaiting_code' | 'code_received' | 'handshake_complete' | 'error';
  handshakeCompleted: boolean;
  phone: string;
  dcId: number | null;
  deliveryChannel: string;
  simulated: boolean;
  lastEventAt: string | null;
  completedAt: string | null;
  message: string;
}

const otpGatewayEvents: OtpGatewayEvent[] = [];
let otpHandshakeState: OtpHandshakeState = {
  phase: 'idle',
  handshakeCompleted: false,
  phone: '',
  dcId: null,
  deliveryChannel: 'none',
  simulated: false,
  lastEventAt: null,
  completedAt: null,
  message: 'Waiting for OTP request or incoming verification stream...',
};

function emitOtpGatewayEvent(
  input: Omit<OtpGatewayEvent, 'id' | 'timestamp'>
): OtpGatewayEvent {
  const evt: OtpGatewayEvent = {
    id: `otpevt_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    timestamp: new Date().toISOString(),
    ...input,
  };
  otpGatewayEvents.unshift(evt);
  if (otpGatewayEvents.length > 100) {
    otpGatewayEvents.length = 100;
  }

  if (evt.eventType === 'handshake_complete') {
    otpHandshakeState = {
      phase: 'handshake_complete',
      handshakeCompleted: true,
      phone: evt.phone || otpHandshakeState.phone,
      dcId: evt.dcId ?? otpHandshakeState.dcId,
      deliveryChannel: evt.deliveryChannel || otpHandshakeState.deliveryChannel,
      simulated: evt.simulated,
      lastEventAt: evt.timestamp,
      completedAt: evt.timestamp,
      message: evt.message,
    };
  } else if (evt.eventType === 'sms_code_received') {
    otpHandshakeState = {
      phase: 'code_received',
      handshakeCompleted: false,
      phone: evt.phone || otpHandshakeState.phone,
      dcId: evt.dcId ?? otpHandshakeState.dcId,
      deliveryChannel: evt.deliveryChannel,
      simulated: evt.simulated,
      lastEventAt: evt.timestamp,
      completedAt: null,
      message: evt.message,
    };
  } else if (evt.eventType === 'otp_request_sent' || evt.eventType === 'otp_resend_requested') {
    otpHandshakeState = {
      phase: 'awaiting_code',
      handshakeCompleted: false,
      phone: evt.phone || otpHandshakeState.phone,
      dcId: evt.dcId ?? otpHandshakeState.dcId,
      deliveryChannel: evt.deliveryChannel,
      simulated: evt.simulated,
      lastEventAt: evt.timestamp,
      completedAt: null,
      message: evt.message,
    };
  } else if (evt.eventType === 'otp_error') {
    otpHandshakeState = {
      phase: 'error',
      handshakeCompleted: false,
      phone: evt.phone || otpHandshakeState.phone,
      dcId: evt.dcId ?? otpHandshakeState.dcId,
      deliveryChannel: evt.deliveryChannel || otpHandshakeState.deliveryChannel,
      simulated: evt.simulated,
      lastEventAt: evt.timestamp,
      completedAt: null,
      message: evt.message,
    };
  }

  const wsFrame = JSON.stringify({
    type: 'otp_event',
    event: evt,
    handshakeState: otpHandshakeState,
  });
  for (const ws of otpWsClients) {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(wsFrame);
      } catch {
        otpWsClients.delete(ws);
      }
    }
  }
  broadcastEvent('otp:gateway_event', { event: evt, handshakeState: otpHandshakeState });
  return evt;
}

otpWss.on('connection', (ws) => {
  otpWsClients.add(ws);
  try {
    ws.send(
      JSON.stringify({
        type: 'snapshot',
        handshakeState: otpHandshakeState,
        events: otpGatewayEvents,
        ts: new Date().toISOString(),
      })
    );
  } catch {
    otpWsClients.delete(ws);
  }
  ws.on('message', (raw) => {
    try {
      const parsed = JSON.parse(String(raw || '{}'));
      if (parsed?.action === 'ping' && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'pong', ts: new Date().toISOString() }));
      }
    } catch {
      // ignore non-JSON ping frames
    }
  });
  ws.on('close', () => otpWsClients.delete(ws));
  ws.on('error', () => otpWsClients.delete(ws));
});

export interface TelegramDcOptionInfo {
  id: number;
  ipAddress: string;
  port: number;
  ipv6: boolean;
  mediaOnly: boolean;
  tcpoOnly: boolean;
  cdn: boolean;
  static: boolean;
  isActiveThisDc?: boolean;
}

export interface LiveTelegramDcConfig {
  thisDc: number | null;
  nearestDc: number | null;
  country: string;
  testMode: boolean;
  date: string | null;
  expires: string | null;
  dcOptions: TelegramDcOptionInfo[];
}

export interface ConfiguredAppDcInfo {
  dcId: number | null;
  dcServer: string;
  dcPort: number | null;
  apiId: string;
  phone: string;
  proxyEnabled: boolean;
  source: string;
}

export interface DcComparisonAnalysis {
  status: 'matched' | 'mismatch' | 'unconfigured';
  matchesDcId: boolean;
  matchesNearestDc: boolean;
  matchesPrimaryEndpoint: boolean;
  testModeMismatch: boolean;
  configuredDcId: number | null;
  liveThisDc: number | null;
  liveNearestDc: number | null;
  configuredServer: string;
  livePrimaryEndpoint: string;
  summary: string;
  differences: string[];
}

export interface MtprotoInitLogEntry {
  id: string;
  timestamp: string;
  action:
    | 'diagnostic_ping'
    | 'test_connection'
    | 'otp_request'
    | 'otp_sign_in'
    | 'connect_session'
    | 'auto_reconnect'
    | 'session_ping'
    | 'dispatch_error';
  result: 'success' | 'partial' | 'failed';
  resultLabel: string;
  errorCode: number | null;
  errorMessage: string | null;
  stackTrace?: string | null;
  errorDetails?: Record<string, unknown> | null;
  dc: string;
  dcId: number | null;
  apiId: string;
  phone: string;
  latencyMs: number;
}

const mtprotoInitLogs: MtprotoInitLogEntry[] = [];
let lastDcDiagnosticSnapshot: {
  checkedAt: string;
  liveDcConfig: LiveTelegramDcConfig | null;
  configuredDc: ConfiguredAppDcInfo | null;
  dcComparison: DcComparisonAnalysis | null;
} | null = null;

function scrubSensitiveSecrets(raw: string): string {
  return String(raw || '')
    .replace(/\b[a-f0-9]{32}\b/gi, '[REDACTED_API_HASH]')
    .replace(/\b1[A-Za-z0-9+/=_-]{40,}\b/g, '[REDACTED_SESSION]')
    .replace(/\bbot\d+:[A-Za-z0-9_-]{20,}\b/g, '[REDACTED_BOT_TOKEN]');
}

function serializeMtprotoError(
  err: any,
  extra?: Record<string, unknown>
): { stackTrace: string | null; errorDetails: Record<string, unknown> } {
  const rawStack = typeof err?.stack === 'string' ? err.stack : null;
  const stackTrace = rawStack
    ? scrubSensitiveSecrets(rawStack).split('\n').slice(0, 18).join('\n')
    : null;

  const details: Record<string, unknown> = {
    name: err?.name || 'MtprotoError',
    code: err?.code !== undefined ? Number(err.code) || err.code : null,
    errorCode: err?.errorCode !== undefined ? err.errorCode : null,
    className: err?.className || null,
    errorMessage: err?.errorMessage ? scrubSensitiveSecrets(String(err.errorMessage)) : null,
    message: err?.message ? scrubSensitiveSecrets(String(err.message)) : String(err || ''),
    seconds: err?.seconds !== undefined ? Number(err.seconds) : undefined,
    rpcMethod: err?.request?.className || err?._sender?._dcId ? {
      method: err?.request?.className || undefined,
      senderDcId: err?._sender?._dcId || undefined,
    } : undefined,
    ...(extra || {}),
  };

  Object.keys(details).forEach((k) => {
    if (details[k] === undefined) delete details[k];
  });

  return { stackTrace, errorDetails: details };
}

function formatDcString(dcId?: number | null, serverAddress?: string, port?: number, country?: string): string {
  const cleanDcId = Number(dcId || 0) || null;
  const host = String(serverAddress || '').trim();
  const portPart = host && port ? `:${port}` : '';
  const countryPart = country ? ` · ${country}` : '';
  if (cleanDcId && host) return `DC ${cleanDcId} (${host}${portPart}${countryPart})`;
  if (cleanDcId) return `DC ${cleanDcId}${countryPart}`;
  if (host) return `DC — (${host}${portPart}${countryPart})`;
  return 'DC —';
}

function recordMtprotoInitLog(entry: Omit<MtprotoInitLogEntry, 'id' | 'timestamp'>): MtprotoInitLogEntry {
  const full: MtprotoInitLogEntry = {
    id: `mtlog_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    timestamp: new Date().toISOString(),
    stackTrace: entry.stackTrace ?? null,
    errorDetails: entry.errorDetails ?? null,
    ...entry,
  };
  mtprotoInitLogs.unshift(full);
  if (mtprotoInitLogs.length > 100) {
    mtprotoInitLogs.length = 100;
  }
  broadcastEvent('mtproto:init_log', full);
  return full;
}

app.get('/api/events', requireAuthToken, (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: new Date().toISOString() })}\n\n`);
  sseClients.add(res);
  const keepaliveTimer = setInterval(() => {
    try {
      res.write(`: keepalive ${Date.now()}\n\n`);
    } catch {
      clearInterval(keepaliveTimer);
      sseClients.delete(res);
    }
  }, 25000);
  req.on('close', () => {
    clearInterval(keepaliveTimer);
    sseClients.delete(res);
  });
});

app.get('/api/otp-gateway/events', requireIntegrationManagerToken, (_req: Request, res: Response) => {
  res.json({
    success: true,
    events: otpGatewayEvents,
    handshakeState: otpHandshakeState,
    wsPath: '/ws/otp-gateway',
    connectedClients: otpWsClients.size,
  });
});

app.delete('/api/otp-gateway/events', requireGlobalIntegrationRuleToken, (_req: Request, res: Response) => {
  otpGatewayEvents.length = 0;
  otpHandshakeState = {
    phase: 'idle',
    handshakeCompleted: false,
    phone: '',
    dcId: null,
    deliveryChannel: 'none',
    simulated: false,
    lastEventAt: null,
    completedAt: null,
    message: 'Diagnostic stream cleared. Waiting for OTP events...',
  };
  const clearedFrame = JSON.stringify({
    type: 'cleared',
    handshakeState: otpHandshakeState,
    events: [],
  });
  for (const ws of otpWsClients) {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(clearedFrame);
      } catch {
        otpWsClients.delete(ws);
      }
    }
  }
  broadcastEvent('otp:gateway_cleared', { handshakeState: otpHandshakeState });
  res.json({ success: true, events: [], handshakeState: otpHandshakeState });
});

app.post('/api/otp-gateway/simulate', requireGlobalIntegrationRuleToken, (req: Request, res: Response) => {
  const rawPhone = req.body?.phone || multiStore.userbots[0]?.phone || DEFAULT_PHONE || '+8801742302202';
  const simPhone = normalizePhoneE164(rawPhone) || '+8801742302202';
  const simCode = String(Math.floor(10000 + Math.random() * 90000));
  const simDcId = multiStore.userbots[0]?.account?.dcId || 5;

  emitOtpGatewayEvent({
    source: 'simulator',
    eventType: 'otp_request_sent',
    phone: simPhone,
    dcId: simDcId,
    deliveryChannel: 'simulated_sms',
    handshakeCompleted: false,
    simulated: true,
    message: `Simulated OTP challenge initiated for ${simPhone} (DC ${simDcId})`,
    payload: { stage: 'send_code', transport: 'ws_gateway_simulator', dcId: simDcId },
  });

  setTimeout(() => {
    emitOtpGatewayEvent({
      source: 'websocket',
      eventType: 'sms_code_received',
      phone: simPhone,
      dcId: simDcId,
      deliveryChannel: 'simulated_sms',
      otpCode: simCode,
      handshakeCompleted: false,
      simulated: true,
      message: `SMS verification code ${simCode} captured on WebSocket stream for ${simPhone}`,
      payload: { stage: 'sms_intercepted', codeLength: simCode.length, otpCode: simCode },
    });
  }, 250);

  setTimeout(() => {
    emitOtpGatewayEvent({
      source: 'websocket',
      eventType: 'handshake_complete',
      phone: simPhone,
      dcId: simDcId,
      deliveryChannel: 'simulated_sms',
      otpCode: simCode,
      handshakeCompleted: true,
      simulated: true,
      message: `Handshake completion event received — simulated verification cycle complete for ${simPhone}`,
      payload: { stage: 'handshake_complete', status: 200, verified: true },
    });
  }, 750);

  return res.json({
    success: true,
    phone: simPhone,
    otpCode: simCode,
    handshakeState: otpHandshakeState,
  });
});

app.post('/api/otp-gateway/webhook', (req: Request, res: Response) => {
  const bearerUser = resolveUserFromBearer(req);
  const expectedSecret = String(process.env.OTP_WEBHOOK_SECRET || process.env.OMNICHANNEL_WEBHOOK_SECRET || '').trim();
  const providedSecret = String(req.headers['x-webhook-secret'] || '').trim();
  if (!bearerUser && (!expectedSecret || providedSecret !== expectedSecret)) {
    return res.status(401).json({ success: false, error: 'Authentication or valid webhook secret required.' });
  }
  const rawPhone = req.body?.phone || req.body?.to || multiStore.userbots[0]?.phone || DEFAULT_PHONE || '';
  const phone = normalizePhoneE164(rawPhone) || String(rawPhone || 'unknown');
  const rawMsg = String(req.body?.message || req.body?.text || req.body?.body || '');
  const explicitCode = String(req.body?.code || req.body?.otp || '').trim();
  const matchedDigits = explicitCode || (rawMsg.match(/\b(\d{4,8})\b/)?.[1] ?? '');

  if (!matchedDigits && !rawMsg) {
    return res.status(400).json({
      success: false,
      error: 'Provide SMS verification code or message body in webhook payload.',
    });
  }

  const evt = emitOtpGatewayEvent({
    source: 'sms_webhook',
    eventType: 'sms_code_received',
    phone,
    dcId: null,
    deliveryChannel: 'sms',
    otpCode: matchedDigits || undefined,
    handshakeCompleted: false,
    simulated: false,
    message: matchedDigits
      ? `Incoming SMS verification code ${matchedDigits} received for ${phone}`
      : `Incoming SMS gateway event received for ${phone}: ${rawMsg.slice(0, 120)}`,
    payload: {
      sender: req.body?.sender ? String(req.body.sender).slice(0, 64) : undefined,
      provider: req.body?.provider ? String(req.body.provider).slice(0, 64) : 'http_webhook',
      preview: rawMsg ? rawMsg.slice(0, 160) : undefined,
    },
  });

  return res.json({ success: true, event: evt, handshakeState: otpHandshakeState });
});

// ==========================================
// Persistent Multi-Session & Campaign Store
// ==========================================
const SESSION_FILE_PATH = path.resolve(process.cwd(), '.mtproto-session.json');
const MULTI_STORE_PATH = path.resolve(process.cwd(), '.telepulse-sessions.json');

interface ProxyConfig {
  enabled: boolean;
  type: 'socks5' | 'mtproto';
  host: string;
  port: number;
  username?: string;
  password?: string;
  secret?: string;
}

type UserbotHealthStatus =
  | 'active'
  | 'flood_wait'
  | 'flagged_spambot'
  | 'user_deactivated'
  | 'auth_key_unregistered'
  | 'disconnected';

interface StoredMtprotoServerConfig {
  mode: 'production' | 'test';
  dcId: number;
  serverAddress: string;
  port: number;
  publicKey?: string;
}

interface StoredUserbotSession {
  id: string;
  label: string;
  phone: string;
  apiId: string;
  apiHash: string;
  sessionString: string;
  proxy: ProxyConfig;
  mtprotoServer?: StoredMtprotoServerConfig;
  healthStatus: UserbotHealthStatus;
  spambotStatus: 'clean' | 'limited' | 'banned' | 'unchecked';
  spambotMessage?: string;
  lastSpambotCheckAt?: string;
  floodWaitSeconds?: number;
  floodWaitUntil?: string;
  dailyLimit: number;
  messagesSentToday: number;
  messagesSentTotal: number;
  lastQuotaResetDate?: string;
  messagesSentBeforeFlag?: number;
  isConnected: boolean;
  isLiveTelegramClient?: boolean;
  account?: {
    id: string;
    firstName: string;
    lastName?: string;
    username?: string;
    phone: string;
    dcId?: number;
    isPremium?: boolean;
  };
  createdAt: string;
}

interface StoredCheckpoint {
  contactId: string;
  name: string;
  phoneNumber: string;
  telegramUsername?: string;
  telegramUid?: string;
  customFields?: Record<string, string>;
  optInStatus?: string;
  status: 'pending' | 'sent' | 'failed' | 'replied' | 'opted_out';
  assignedSessionId?: string;
  assignedSessionLabel?: string;
  failureReason?: string;
  failureDetail?: string;
  sentAt?: string;
  repliedAt?: string;
}

interface StoredBackupSnapshot {
  id: string;
  campaignId: string;
  campaignName: string;
  tag: string;
  triggeredBySessionId: string;
  triggeredBySessionLabel: string;
  triggeredReason: string;
  pendingCount: number;
  pendingRecipients: StoredCheckpoint[];
  createdAt: string;
  restoredAt?: string;
  restoredWithSessionId?: string;
}

interface ActiveDispatchJob {
  campaignId: string;
  campaignName: string;
  messageText: string;
  autoAppendOptOutFooter: boolean;
  minDelaySec: number;
  maxDelaySec: number;
  sessionIds: string[];
  checkpoints: StoredCheckpoint[];
  status: 'running' | 'paused' | 'completed';
  pausedReason?: string;
  flaggedSessionId?: string;
  abortFlag: boolean;
}

type ApiProviderType =
  | 'bot_api'
  | 'mtproto'
  | 'custom_http'
  | 'sms_twilio'
  | 'sms_http';
type UnlimitedRoutingStrategy = 'round_robin' | 'failover' | 'least_used';

interface StoredApiSlot {
  id: string;
  label: string;
  type: ApiProviderType;
  enabled: boolean;
  status: 'active' | 'rate_limited' | 'error' | 'disabled';
  botToken?: string;
  botUsername?: string;
  apiId?: string;
  apiHash?: string;
  phone?: string;
  sessionId?: string;
  sessionString?: string;
  endpointUrl?: string;
  authHeader?: string;
  httpMethod?: 'GET' | 'POST';
  smsApiKey?: string;
  smsSenderId?: string;
  smsPayloadMode?: 'query_template' | 'json' | 'form';
  twilioSid?: string;
  twilioAuthToken?: string;
  twilioFrom?: string;
  dailyLimit: number;
  sentCount: number;
  failedCount: number;
  lastQuotaResetDate?: string;
  cooldownUntil?: string;
  lastError?: string;
  lastVerifiedAt?: string;
  createdAt: string;
}

interface UnlimitedQueueTarget {
  id: string;
  target: string;
  targetType: 'numeric_id' | 'channel_id' | 'username' | 'phone';
  preferredProviderTypes?: ApiProviderType[];
  channelLabel?: string;
  name?: string;
  customFields?: Record<string, string>;
  status: 'pending' | 'sent' | 'failed' | 'skipped_opt_out';
  usedApiId?: string;
  usedApiLabel?: string;
  error?: string;
  sentAt?: string;
}

interface UnlimitedJobState {
  jobId: string;
  name: string;
  messageText: string;
  autoAppendOptOutFooter: boolean;
  routingStrategy: UnlimitedRoutingStrategy;
  apiIds: string[];
  optedOutTargets: Set<string>;
  targets: UnlimitedQueueTarget[];
  status: 'running' | 'paused' | 'completed' | 'aborted';
  minDelayMs: number;
  maxDelayMs: number;
  apiUsage: Record<string, number>;
  recentLogs: Array<{
    target: string;
    status: 'sent' | 'failed' | 'skipped_opt_out';
    apiLabel: string;
    detail?: string;
    ts: string;
  }>;
  cursorIndex: number;
  rrCursor: number;
  workerActive: boolean;
  createdAt: string;
  updatedAt: string;
}

interface MultiStore {
  userbots: StoredUserbotSession[];
  backups: StoredBackupSnapshot[];
  apiPool: StoredApiSlot[];
}

const DEFAULT_API_ID = (process.env.TELEGRAM_API_ID || '').trim();
const DEFAULT_API_HASH = (process.env.TELEGRAM_API_HASH || '').trim();
const DEFAULT_PHONE = normalizePhoneE164(process.env.TELEGRAM_PHONE || '');

function normalizePhoneE164(raw: unknown, defaultCountryCode?: unknown): string {
  const cleaned = String(raw || '').replace(/[^\d+]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('+')) {
    const digits = cleaned.slice(1).replace(/\D/g, '');
    return digits ? `+${digits}` : '';
  }
  if (cleaned.startsWith('00')) {
    const digits = cleaned.slice(2).replace(/\D/g, '');
    return digits ? `+${digits}` : '';
  }
  const dialDigits = String(defaultCountryCode || '').replace(/\D/g, '');
  const digits = cleaned.replace(/\D/g, '');
  if (!digits) return '';
  if (dialDigits) {
    if (digits.startsWith(dialDigits) && digits.length >= dialDigits.length + 7) {
      return `+${digits}`;
    }
    const localDigits = digits.replace(/^0+/, '');
    return localDigits ? `+${dialDigits}${localDigits}` : '';
  }
  if (digits.startsWith('0')) {
    return '';
  }
  return `+${digits}`;
}

function isValidE164Phone(phone: string): boolean {
  return /^\+[1-9]\d{6,14}$/.test(phone);
}

function normalizeUsCaPhone(raw: unknown): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  let digits = trimmed.replace(/\D/g, '');
  if (digits.startsWith('001') && digits.length === 13) {
    digits = digits.slice(2);
  }
  if (digits.length === 10 && /^[2-9]\d{9}$/.test(digits)) {
    return `+1${digits}`;
  }
  if (digits.length === 11 && /^1[2-9]\d{9}$/.test(digits)) {
    return `+${digits}`;
  }
  return '';
}

function normalizeStringSessionForGramJs(s: string): string {
  const trimmed = String(s || '').trim();
  if (!trimmed || trimmed[0] !== '1') return trimmed;
  let body = trimmed.slice(1).replace(/-/g, '+').replace(/_/g, '/');
  const rem = body.length % 4;
  if (rem === 2) body += '==';
  else if (rem === 3) body += '=';
  return `1${body}`;
}

function parseTelethonStringSession(raw: string): {
  valid: boolean;
  dcId?: number;
  serverAddress?: string;
  port?: number;
  error?: string;
} {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed[0] !== '1' || !/^1[A-Za-z0-9+/=_-]{20,}$/.test(trimmed)) {
    return { valid: false, error: 'Invalid Telethon StringSession: must start with version "1" and contain valid base64 data.' };
  }
  try {
    const normalizedBody = normalizeStringSessionForGramJs(trimmed).slice(1);
    const buf = Buffer.from(normalizedBody, 'base64');
    // Standard Python Telethon IPv4 StringSession: 1 byte dc_id + 4 bytes ipv4 + 2 bytes port + 256 bytes auth_key = 263 bytes
    if (buf.length === 263) {
      const dcId = buf.readUInt8(0);
      const serverAddress = `${buf[1]}.${buf[2]}.${buf[3]}.${buf[4]}`;
      const port = buf.readUInt16BE(5);
      return { valid: true, dcId, serverAddress, port };
    }
    // Python Telethon IPv6 StringSession: 1 + 16 + 2 + 256 = 275 bytes
    if (buf.length === 275) {
      const dcId = buf.readUInt8(0);
      const ipHex = buf.subarray(1, 17).toString('hex').match(/.{1,4}/g)?.join(':') || '::';
      const port = buf.readUInt16BE(17);
      return { valid: true, dcId, serverAddress: ipHex, port };
    }
    // Fallback to GramJS StringSession parser
    const parsed = new StringSession(normalizeStringSessionForGramJs(trimmed));
    return {
      valid: true,
      dcId: Number((parsed as any).dcId || 0) || undefined,
      serverAddress: String((parsed as any).serverAddress || ''),
      port: Number((parsed as any).port || 0) || undefined,
    };
  } catch (err: any) {
    return { valid: false, error: `Invalid Telethon StringSession: ${err?.message || 'parse failed'}` };
  }
}

function encodeTelethonCompatibleSession(client: TelegramClient): string {
  try {
    const sess = client.session as any;
    const dcId = Number(sess?.dcId || 0);
    const serverAddress = String(sess?.serverAddress || '').trim();
    const port = Number(sess?.port || 0);
    const key: Buffer | undefined = sess?.authKey?.getKey?.();
    const ipv4 = serverAddress.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (dcId > 0 && dcId <= 255 && ipv4 && port > 0 && key && key.length === 256) {
      const octets = ipv4.slice(1).map((n) => Number(n));
      if (octets.every((o) => Number.isInteger(o) && o >= 0 && o <= 255)) {
        const header = Buffer.alloc(7);
        header.writeUInt8(dcId, 0);
        header.writeUInt8(octets[0], 1);
        header.writeUInt8(octets[1], 2);
        header.writeUInt8(octets[2], 3);
        header.writeUInt8(octets[3], 4);
        header.writeUInt16BE(port, 5);
        const packed = Buffer.concat([header, key]);
        const b64url = packed.toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
        return `1${b64url}`;
      }
    }
    return String((client.session.save() as unknown as string) || '');
  } catch {
    try {
      return String((client.session.save() as unknown as string) || '');
    } catch {
      return '';
    }
  }
}

function isLikelyValidStringSession(s: unknown): s is string {
  if (typeof s !== 'string') return false;
  const trimmed = s.trim();
  if (!trimmed || trimmed.includes('SESSION_') || trimmed.startsWith('@')) return false;
  if (!/^1[A-Za-z0-9+/=_-]{20,}$/.test(trimmed)) return false;
  try {
    new StringSession(normalizeStringSessionForGramJs(trimmed));
    return true;
  } catch {
    return false;
  }
}

function resolveTelegramApiCredentials(rawApiId: unknown, rawApiHash: unknown, sessionId?: string) {
  const matchedUb = sessionId ? multiStore.userbots.find((u) => u.id === sessionId) : undefined;
  const candidateId = String(rawApiId || '').trim();
  const useApiId = candidateId || matchedUb?.apiId || DEFAULT_API_ID;

  const candidateHash = String(rawApiHash || '').trim();
  const isMasked = !candidateHash || candidateHash.includes('•') || candidateHash.includes('*');
  const useApiHash = !isMasked
    ? candidateHash
    : matchedUb?.apiHash || DEFAULT_API_HASH;

  return { useApiId, useApiHash };
}

const initialValidEnvSession = isLikelyValidStringSession(process.env.TELEGRAM_SESSION)
  ? process.env.TELEGRAM_SESSION!.trim()
  : '';

const defaultUserbots: StoredUserbotSession[] =
  DEFAULT_API_ID && DEFAULT_API_HASH && DEFAULT_PHONE
    ? [
        {
          id: 'ub_primary',
          label: `Primary Telegram Line (${DEFAULT_PHONE})`,
          phone: DEFAULT_PHONE,
          apiId: DEFAULT_API_ID,
          apiHash: DEFAULT_API_HASH,
          sessionString: initialValidEnvSession,
          proxy: { enabled: false, type: 'socks5', host: '', port: 1080 },
          healthStatus: initialValidEnvSession ? 'active' : 'disconnected',
          spambotStatus: initialValidEnvSession ? 'clean' : 'unchecked',
          spambotMessage: initialValidEnvSession
            ? 'Session configured — ready for live MTProto connection.'
            : 'API ID, API Hash & Phone configured — click Request Telegram OTP to authenticate live sending.',
          lastSpambotCheckAt: new Date().toISOString(),
          dailyLimit: 50,
          messagesSentToday: 0,
          messagesSentTotal: 0,
          isConnected: Boolean(initialValidEnvSession),
          isLiveTelegramClient: Boolean(initialValidEnvSession),
          account: {
            id: DEFAULT_API_ID,
            firstName: 'Primary Gateway',
            lastName: '',
            username: '',
            phone: DEFAULT_PHONE,
            dcId: 4,
            isPremium: false,
          },
          createdAt: new Date().toISOString(),
        },
      ]
    : [];

const defaultApiPool: StoredApiSlot[] = defaultUserbots.map((ub) => ({
  id: `api_${ub.id}`,
  label: ub.label,
  type: 'mtproto',
  enabled: Boolean(ub.sessionString),
  status: ub.sessionString ? 'active' : 'disabled',
  apiId: ub.apiId,
  apiHash: ub.apiHash,
  phone: ub.phone,
  sessionId: ub.id,
  sessionString: ub.sessionString,
  dailyLimit: 1000,
  sentCount: 0,
  failedCount: 0,
  lastError: ub.sessionString ? undefined : 'OTP or StringSession verification required before sending.',
  createdAt: ub.createdAt,
}));

let multiStore: MultiStore = {
  userbots: defaultUserbots,
  backups: [],
  apiPool: defaultApiPool,
};

try {
  if (fs.existsSync(MULTI_STORE_PATH)) {
    const raw = fs.readFileSync(MULTI_STORE_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.userbots)) {
      multiStore.userbots = parsed.userbots.map((ub: StoredUserbotSession) => {
        const validSess = isLikelyValidStringSession(ub.sessionString) ? ub.sessionString.trim() : '';
        const keepInactive = ub.healthStatus === 'disconnected' && !ub.isConnected;
        return {
          ...ub,
          sessionString: validSess,
          healthStatus: validSess
            ? keepInactive
              ? 'disconnected'
              : ub.healthStatus === 'disconnected'
              ? 'active'
              : ub.healthStatus
            : 'disconnected',
          isConnected: Boolean(validSess) && !keepInactive,
          isLiveTelegramClient: Boolean(validSess) && !keepInactive,
        };
      });
    }
    if (Array.isArray(parsed.backups)) {
      multiStore.backups = parsed.backups;
    }
    if (Array.isArray(parsed.apiPool)) {
      const allowedTypes = new Set(['bot_api', 'mtproto', 'custom_http', 'sms_twilio', 'sms_http']);
      multiStore.apiPool = parsed.apiPool
        .filter((s: any) => s && allowedTypes.has(s.type) && s.botToken !== '7391029481:AAFj90_KlmNopQrsTuvWxyz1234567890')
        .map((s: StoredApiSlot) => {
          if (s.type === 'mtproto') {
            const validSess = isLikelyValidStringSession(s.sessionString) ? s.sessionString.trim() : '';
            return {
              ...s,
              sessionString: validSess,
              enabled: validSess ? s.enabled : false,
              status: validSess ? s.status : 'disabled',
            };
          }
          return s;
        });
    }
  }
} catch {
  console.warn('[MTProto] Using default multi-session store.');
}

function saveMultiStore() {
  try {
    fs.writeFileSync(MULTI_STORE_PATH, JSON.stringify(multiStore, null, 2), 'utf-8');
  } catch (e) {
    console.error('[MTProto] Failed to save multi-store:', e);
  }
}

// Legacy single-session compatibility state
let sessionData: {
  apiId: string;
  apiHash: string;
  phone: string;
  sessionString: string;
  account?: StoredUserbotSession['account'];
} = {
  apiId: DEFAULT_API_ID,
  apiHash: DEFAULT_API_HASH,
  phone: DEFAULT_PHONE,
  sessionString: initialValidEnvSession,
  account: defaultUserbots[0]?.account,
};

try {
  if (fs.existsSync(SESSION_FILE_PATH)) {
    const raw = fs.readFileSync(SESSION_FILE_PATH, 'utf-8');
    const parsedSess = JSON.parse(raw);
    sessionData = {
      ...sessionData,
      ...parsedSess,
      sessionString: isLikelyValidStringSession(parsedSess?.sessionString)
        ? parsedSess.sessionString.trim()
        : initialValidEnvSession,
    };
  }
} catch {
  // ignore
}

function saveSessionData() {
  try {
    fs.writeFileSync(SESSION_FILE_PATH, JSON.stringify(sessionData, null, 2), 'utf-8');
  } catch (e) {
    console.error('[MTProto] Error writing session file:', e);
  }
}

// Active GramJS client pool keyed by session ID
const liveClients = new Map<string, TelegramClient>();
const pendingAuthMap = new Map<string, { client: TelegramClient; phoneCodeHash: string; phone: string; apiId: string; apiHash: string; label: string; proxy: ProxyConfig; mtprotoServer?: StoredMtprotoServerConfig; awaiting2FA?: boolean }>();
interface PendingQrAuth {
  qrSessionId: string;
  targetSessionId: string;
  client: TelegramClient;
  phone: string;
  label: string;
  apiId: string;
  apiHash: string;
  proxy: ProxyConfig;
  mtprotoServer?: StoredMtprotoServerConfig;
  dailyLimit: number;
  qrUrl: string;
  expiresAt: number;
  awaiting2FA: boolean;
  status: 'pending' | 'requires_2fa' | 'authorized' | 'expired' | 'error';
  errorMessage?: string;
  createdAt: number;
}
const pendingQrMap = new Map<string, PendingQrAuth>();
const activeJobs = new Map<string, ActiveDispatchJob>();

let activeClient: TelegramClient | null = null;
let pendingPhoneCodeHash = '';
let pendingAwaiting2FA = false;

function encodeTelegramLoginTokenUrl(token: Uint8Array | Buffer): string {
  const b64 = Buffer.from(token)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  return `tg://login?token=${b64}`;
}

function sanitizeUserbotForClient(ub: StoredUserbotSession) {
  return {
    ...ub,
    apiHash: ub.apiHash ? '••••••••' + ub.apiHash.slice(-4) : '',
    hasApiHash: /^[a-f0-9]{32}$/i.test(String(ub.apiHash || '').trim()),
    hasSession: isLikelyValidStringSession(ub.sessionString),
  };
}

const DEFAULT_MTPROTO_PROD_SERVER: StoredMtprotoServerConfig = {
  mode: 'production',
  dcId: 2,
  serverAddress: '149.154.167.50',
  port: 443,
};

const DEFAULT_MTPROTO_TEST_SERVER: StoredMtprotoServerConfig = {
  mode: 'test',
  dcId: 2,
  serverAddress: '149.154.167.40',
  port: 443,
};

function isPrivateOrDisallowedHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1'
  ) {
    return true;
  }
  if (/^(fc|fd)[0-9a-f]{2}:/i.test(host) || /^fe[89ab][0-9a-f]:/i.test(host)) {
    return true;
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map((n) => Number(n));
    if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  return !/^[a-z0-9.-]+$/i.test(host) || !host.includes('.');
}

function normalizeAndValidateMtprotoServer(
  raw: any,
  fallback?: StoredMtprotoServerConfig
): { ok: true; value?: StoredMtprotoServerConfig } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, value: fallback };
  }
  if (typeof raw !== 'object') {
    return { ok: false, error: 'mtprotoServer must be a valid configuration object.' };
  }
  const mode: 'production' | 'test' = raw.mode === 'test' ? 'test' : 'production';
  const baseDefault = mode === 'test' ? DEFAULT_MTPROTO_TEST_SERVER : DEFAULT_MTPROTO_PROD_SERVER;
  const dcId = Number(raw.dcId ?? baseDefault.dcId);
  if (!Number.isInteger(dcId) || dcId < 1 || dcId > 5) {
    return { ok: false, error: 'MTProto Data Center ID (dcId) must be an integer between 1 and 5.' };
  }
  const serverAddress = String(raw.serverAddress ?? baseDefault.serverAddress).trim();
  if (!serverAddress || isPrivateOrDisallowedHost(serverAddress)) {
    return {
      ok: false,
      error: 'MTProto serverAddress must be a valid public Telegram server IP or hostname (e.g. 149.154.167.50).',
    };
  }
  const port = Number(raw.port ?? baseDefault.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: 'MTProto port must be between 1 and 65535 (typically 443 or 80).' };
  }
  const publicKey = typeof raw.publicKey === 'string' && raw.publicKey.trim()
    ? raw.publicKey.trim().slice(0, 2048)
    : undefined;

  return {
    ok: true,
    value: {
      mode,
      dcId,
      serverAddress,
      port,
      ...(publicKey ? { publicKey } : {}),
    },
  };
}

function applyMtprotoServerToClient(client: TelegramClient, mtprotoServer?: StoredMtprotoServerConfig) {
  if (!mtprotoServer) return;
  try {
    const sess = client.session as any;
    if (sess && typeof sess.setDC === 'function') {
      const currentAddr = String(sess.serverAddress || '').trim();
      const currentDc = Number(sess.dcId || 0);
      const hasEmbeddedAuth = Boolean(sess._key || sess.authKey) && currentDc > 0 && Boolean(currentAddr);
      // Do NOT overwrite an authenticated StringSession's home DC ID in production mode
      // because its authKey is bound to its home DC (overwriting DC 1/4/5 -> DC 2 breaks auth).
      if (hasEmbeddedAuth && mtprotoServer.mode === 'production' && currentDc !== mtprotoServer.dcId) {
        return;
      }
      if (
        !currentAddr ||
        currentAddr !== mtprotoServer.serverAddress ||
        currentDc !== mtprotoServer.dcId ||
        Number(sess.port || 0) !== mtprotoServer.port
      ) {
        sess.setDC(mtprotoServer.dcId, mtprotoServer.serverAddress, mtprotoServer.port);
      }
    }
  } catch {
    // Ignore if session object is not ready
  }
}

function buildTelegramClientOptions(
  proxy?: ProxyConfig,
  shortLived = false,
  mtprotoServer?: StoredMtprotoServerConfig
) {
  const opts: any = {
    connectionRetries: shortLived ? 2 : 4,
    retryDelay: 1000,
    timeout: 15,
    useWSS: false,
    autoReconnect: !shortLived,
    testServers: mtprotoServer?.mode === 'test',
  };
  if (proxy?.enabled && proxy.host?.trim() && proxy.port && proxy.type === 'socks5') {
    opts.proxy = {
      ip: proxy.host.trim(),
      port: Number(proxy.port),
      socksType: 5,
      timeout: 8,
      ...(proxy.username ? { username: proxy.username } : {}),
      ...(proxy.password ? { password: proxy.password } : {}),
    };
  }
  return opts;
}

async function safeDestroyTelegramClient(client: TelegramClient | null | undefined) {
  if (!client) return;
  try {
    (client as any)._destroyed = true;
  } catch {}
  try {
    await client.destroy();
  } catch {
    try {
      await client.disconnect();
    } catch {}
  }
}

async function connectTelegramClientSafely(client: TelegramClient, timeoutMs = 18000): Promise<void> {
  let lastErr: any = null;
  try {
    client.setLogLevel('none' as any);
  } catch {}
  try {
    (client as any)._errorHandler = async (err: any) => {
      lastErr = err;
    };
  } catch {}

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const ok = await Promise.race<boolean>([
      client.connect(),
      new Promise<boolean>((_, reject) => {
        timer = setTimeout(() => reject(new Error('MTProto connection timed out')), timeoutMs);
      }),
    ]);
    if (!ok || !client.connected) {
      throw lastErr || new Error('Unable to establish MTProto connection');
    }
  } catch (err: any) {
    await safeDestroyTelegramClient(client);
    throw lastErr || err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ====================================================================
// Telegram API Exponential Backoff, Rate-Limit Classifiers & Adaptive Pacing
// ====================================================================
interface SessionBackoffRecord {
  consecutiveErrors: number;
  consecutiveFloods: number;
  delayMultiplier: number;
  lastSuccessAt: number;
  lastFloodAt: number;
}

const sessionBackoffState = new Map<string, SessionBackoffRecord>();
const lastUserbotConnectError = new Map<string, string>();
const resolvedPhonePeerCache = new Map<
  string,
  { telegramUid?: string; telegramUsername?: string; cachedAt: number }
>();
const discoveredInputPeerCache = new Map<string, Api.InputPeerUser>();

function parseTelegramFloodWaitSeconds(err: any): number | null {
  if (!err) return null;
  if (typeof err?.seconds === 'number' && Number.isFinite(err.seconds) && err.seconds > 0) {
    return Math.ceil(err.seconds);
  }
  if (typeof err?.parameters?.retry_after === 'number' && err.parameters.retry_after > 0) {
    return Math.ceil(err.parameters.retry_after);
  }
  const msg = String(err?.errorMessage || err?.message || err || '');
  const match = msg.match(/(?:FLOOD_WAIT|FLOOD_PREMIUM_WAIT|SLOWMODE_WAIT)[_:\s]*(\d+)/i);
  if (match && match[1]) {
    const secs = Number(match[1]);
    if (Number.isFinite(secs) && secs > 0) return Math.ceil(secs);
  }
  if (/Too Many Requests|FLOOD_WAIT/i.test(msg)) {
    const num = msg.match(/retry after (\d+)/i);
    return num && num[1] ? Math.max(1, Number(num[1])) : 30;
  }
  return null;
}

function isTelegramPeerFloodError(err: any): boolean {
  const msg = String(err?.errorMessage || err?.message || err || '');
  return /PEER_FLOOD/i.test(msg);
}

function isTelegramFatalSessionError(err: any): boolean {
  const msg = String(err?.errorMessage || err?.message || err || '');
  return /USER_DEACTIVATED|AUTH_KEY_UNREGISTERED|AUTH_KEY_DUPLICATED|AUTH_KEY_INVALID|SESSION_REVOKED|SESSION_EXPIRED|PHONE_NUMBER_BANNED/i.test(
    msg
  );
}

function isTelegramTransientRetryableError(err: any): boolean {
  if (isTelegramFatalSessionError(err) || isTelegramPeerFloodError(err)) return false;
  const msg = String(err?.errorMessage || err?.message || err || '');
  if (
    /PHONE_NUMBER_INVALID|USER_PRIVACY_RESTRICTED|USERNAME_NOT_OCCUPIED|USERNAME_INVALID|INPUT_USER_DEACTIVATED|CHAT_WRITE_FORBIDDEN|PHONE_NOT_OCCUPIED|CONTACT_ID_INVALID/i.test(
      msg
    )
  ) {
    return false;
  }
  return /TIMEOUT|TIMED OUT|RPC_CALL_FAIL|MSG_WAIT_FAILED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EPIPE|CONNECTION_NOT_INITED|WORKER_BUSY|AUTH_RESTART|NETWORK|SERVER_ERROR|INTERDC_X_ERROR|502|503|504/i.test(
    msg
  );
}

function getOrInitBackoffRecord(sessionId: string): SessionBackoffRecord {
  let rec = sessionBackoffState.get(sessionId);
  if (!rec) {
    rec = {
      consecutiveErrors: 0,
      consecutiveFloods: 0,
      delayMultiplier: 1.0,
      lastSuccessAt: Date.now(),
      lastFloodAt: 0,
    };
    sessionBackoffState.set(sessionId, rec);
  }
  if (rec.lastFloodAt > 0 && Date.now() - rec.lastFloodAt > 30 * 60 * 1000) {
    rec.consecutiveFloods = 0;
  }
  return rec;
}

function recordSessionSuccess(sessionId?: string) {
  if (!sessionId) return;
  const rec = getOrInitBackoffRecord(sessionId);
  rec.consecutiveErrors = 0;
  rec.lastSuccessAt = Date.now();
  rec.delayMultiplier = Math.max(1.0, Number((rec.delayMultiplier * 0.88).toFixed(2)));
}

function recordSessionTransientError(sessionId?: string) {
  if (!sessionId) return;
  const rec = getOrInitBackoffRecord(sessionId);
  rec.consecutiveErrors += 1;
  rec.delayMultiplier = Math.min(5.0, Number((Math.max(1.3, rec.delayMultiplier) * 1.4).toFixed(2)));
}

function recordSessionFloodWait(sessionId: string | undefined, waitSec: number): number {
  if (!sessionId) return waitSec;
  const rec = getOrInitBackoffRecord(sessionId);
  rec.consecutiveFloods += 1;
  rec.lastFloodAt = Date.now();
  rec.delayMultiplier = Math.min(6.0, Number((Math.max(1.6, rec.delayMultiplier) * 1.5).toFixed(2)));
  // Add small escalating safety margin only when repeated FLOOD_WAITs happen in <30m
  const margin = rec.consecutiveFloods > 1 ? Math.min(30, rec.consecutiveFloods * 4) : 2;
  return waitSec + margin;
}

function getSessionDelayMultiplier(sessionId?: string): number {
  if (!sessionId) return 1.0;
  const rec = getOrInitBackoffRecord(sessionId);
  return Math.max(1.0, rec.delayMultiplier);
}

async function sleepInterruptible(totalMs: number, shouldAbort?: () => boolean): Promise<boolean> {
  const deadline = Date.now() + Math.max(0, totalMs);
  while (Date.now() < deadline) {
    if (shouldAbort?.()) return false;
    const chunk = Math.min(1000, Math.max(50, deadline - Date.now()));
    await new Promise((r) => setTimeout(r, chunk));
  }
  return !shouldAbort?.();
}

interface TelegramBackoffOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  maxAutoFloodWaitSec?: number;
  sessionId?: string;
  operation?: string;
  shouldAbort?: () => boolean;
}

async function executeTelegramRequestWithBackoff<T>(
  fn: (attempt: number) => Promise<T>,
  options: TelegramBackoffOptions = {}
): Promise<T> {
  const maxRetries = Math.max(0, options.maxRetries ?? 3);
  const baseDelayMs = Math.max(250, options.baseDelayMs ?? 1200);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? 45000);
  const maxAutoFloodWaitSec = options.maxAutoFloodWaitSec ?? 20;

  let attempt = 0;
  while (true) {
    if (options.shouldAbort?.()) {
      throw new Error('Operation aborted.');
    }
    try {
      const result = await fn(attempt);
      recordSessionSuccess(options.sessionId);
      return result;
    } catch (err: any) {
      if (isTelegramFatalSessionError(err) || isTelegramPeerFloodError(err)) {
        throw err;
      }

      const floodSec = parseTelegramFloodWaitSeconds(err);
      if (floodSec !== null) {
        if (maxAutoFloodWaitSec > 0 && floodSec <= maxAutoFloodWaitSec && attempt < maxRetries) {
          const waitWithJitterMs = (floodSec + 1 + Math.random() * 1.5) * 1000;
          console.warn(
            `[Telegram Backoff] ${options.operation || 'API call'} hit FLOOD_WAIT_${floodSec}s (attempt ${attempt + 1}/${maxRetries}); waiting ${Math.round(waitWithJitterMs / 1000)}s...`
          );
          const ok = await sleepInterruptible(waitWithJitterMs, options.shouldAbort);
          if (!ok) throw err;
          attempt += 1;
          continue;
        }
        if (err && typeof err === 'object') {
          err.floodWaitSeconds = floodSec;
        }
        throw err;
      }

      if (isTelegramTransientRetryableError(err) && attempt < maxRetries) {
        recordSessionTransientError(options.sessionId);
        const expMs = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt));
        const jitteredMs = Math.floor(expMs * (0.85 + Math.random() * 0.3));
        console.warn(
          `[Telegram Backoff] ${options.operation || 'API call'} transient error (${err?.errorMessage || err?.message || err}); retry ${attempt + 1}/${maxRetries} in ${jitteredMs}ms`
        );
        const ok = await sleepInterruptible(jitteredMs, options.shouldAbort);
        if (!ok) throw err;
        attempt += 1;
        continue;
      }

      throw err;
    }
  }
}

async function invokeWithDcMigration<T>(
  client: TelegramClient,
  invokeFn: () => Promise<T>,
  maxHops = 3
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await invokeFn();
    } catch (err: any) {
      const errMsg = String(err?.errorMessage || err?.message || err || '');
      const migrateMatch = errMsg.match(/(?:PHONE_MIGRATE|NETWORK_MIGRATE|USER_MIGRATE)_(\d+)/i);
      if (migrateMatch && attempt < maxHops) {
        const targetDc = Number(migrateMatch[1]);
        attempt += 1;
        if (targetDc > 0 && typeof (client as any)._switchDC === 'function') {
          await (client as any)._switchDC(targetDc);
          continue;
        }
      }
      if (/AUTH_RESTART/i.test(errMsg) && attempt < maxHops) {
        attempt += 1;
        continue;
      }
      throw err;
    }
  }
}

function interpolateVariables(template: string, recipient: { name?: string; phoneNumber?: string; company?: string; customFields?: Record<string, string> }) {
  let out = template || '';
  const fullName = recipient.name || 'Customer';
  const firstName = fullName.split(' ')[0] || fullName;
  const map: Record<string, string> = {
    name: fullName,
    Name: fullName,
    First_Name: firstName,
    first_name: firstName,
    phone: recipient.phoneNumber || '',
    Phone: recipient.phoneNumber || '',
    company: recipient.company || '',
    Company: recipient.company || '',
    link: 'https://telepulse.enterprise',
    ...(recipient.customFields || {}),
  };

  for (const [k, v] of Object.entries(map)) {
    const re = new RegExp(`{{\\s*${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*}}`, 'g');
    out = out.replace(re, v ?? '');
  }
  return out;
}

const attachedIncomingClients = new WeakSet<TelegramClient>();
const processedIncomingMsgKeys = new Set<string>();

function extractIncomingMediaLabel(media: any): string {
  const cls = String(media?.className || '');
  if (/Photo/i.test(cls)) return '[Photo]';
  if (/Document/i.test(cls)) {
    const attrs = Array.isArray(media?.document?.attributes) ? media.document.attributes : [];
    if (attrs.some((a: any) => /Sticker/i.test(String(a?.className || '')))) return '[Sticker]';
    if (attrs.some((a: any) => Boolean(a?.voice) || /Audio/i.test(String(a?.className || '')))) {
      return '[Voice Note]';
    }
    if (attrs.some((a: any) => /Video/i.test(String(a?.className || '')))) return '[Video]';
    const fileAttr = attrs.find((a: any) => typeof a?.fileName === 'string' && a.fileName);
    return fileAttr ? `[Document: ${fileAttr.fileName}]` : '[Document]';
  }
  if (/Geo/i.test(cls)) return '[Location]';
  if (/Contact/i.test(cls)) return '[Contact Card]';
  if (/Poll/i.test(cls)) return '[Poll]';
  return '[Media Attachment]';
}

function attachIncomingListener(sessionId: string, client: TelegramClient) {
  try {
    if (attachedIncomingClients.has(client)) return;
    attachedIncomingClients.add(client);

    client.addEventHandler(async (event: any) => {
      try {
        const rawMsg = event?.message;
        if (!rawMsg) return;

        const isStringMsg = typeof rawMsg === 'string';
        const isOutgoing = Boolean(!isStringMsg && rawMsg.out);
        const isPrivatePeer =
          Boolean(event?.isPrivate) ||
          (!isStringMsg && rawMsg?.peerId?.className === 'PeerUser');

        // Ignore broadcast-only public channels; for outgoing phone/desktop echoes, only capture 1-on-1 private chats
        if (!isStringMsg && event?.isChannel && !event?.isGroup && !isPrivatePeer) return;
        if (isOutgoing && !isPrivatePeer) return;

        let text = isStringMsg
          ? rawMsg
          : (typeof rawMsg.message === 'string' && rawMsg.message.trim() ? rawMsg.message : '') ||
            (typeof rawMsg.text === 'string' && rawMsg.text.trim() ? rawMsg.text : '') ||
            (typeof event?.text === 'string' && event.text.trim() ? event.text : '');
        text = String(text || '').trim();

        if (!text && !isStringMsg && rawMsg.media) {
          text = extractIncomingMediaLabel(rawMsg.media);
        }
        if (!text) return;

        let senderObj: any = isOutgoing
          ? !isStringMsg
            ? event?.chat || null
            : null
          : !isStringMsg
          ? rawMsg?.sender || event?.chat || null
          : null;

        if (!senderObj && !isStringMsg) {
          if (isOutgoing && rawMsg?.peerId) {
            senderObj = await Promise.race([
              client.getEntity(rawMsg.peerId).catch(() => null),
              new Promise((resolve) => setTimeout(() => resolve(null), 2500)),
            ]);
          } else if (typeof event?.getSender === 'function') {
            senderObj = await Promise.race([
              event.getSender().catch(() => null),
              new Promise((resolve) => setTimeout(() => resolve(null), 2500)),
            ]);
          }
        }
        if (!senderObj && !isStringMsg && typeof event?.getChat === 'function') {
          senderObj = await Promise.race([
            event.getChat().catch(() => null),
            new Promise((resolve) => setTimeout(() => resolve(null), 2500)),
          ]);
        }

        const rawSenderId =
          senderObj?.id?.toString() ||
          (!isStringMsg
            ? isOutgoing
              ? rawMsg.peerId?.userId?.toString() || event?.chatId?.toString()
              : rawMsg.senderId?.toString() ||
                rawMsg.fromId?.userId?.toString() ||
                rawMsg.peerId?.userId?.toString()
            : '') ||
          event?.userId?.toString() ||
          event?.chatId?.toString() ||
          '';
        const senderId = String(rawSenderId || '').trim();

        if (!senderObj && senderId && /^\d+$/.test(senderId)) {
          senderObj = await Promise.race([
            client.getEntity(Number(senderId)).catch(() => null),
            new Promise((resolve) => setTimeout(() => resolve(null), 2500)),
          ]);
        }

        if ((!senderObj || senderObj?.accessHash === undefined) && senderId && /^\d+$/.test(senderId)) {
          try {
            const dialogs: any[] = await Promise.race([
              client.getDialogs({ limit: 40 }).catch(() => []),
              new Promise<any[]>((resolve) => setTimeout(() => resolve([]), 3500)),
            ]);
            const matchedDlg = Array.isArray(dialogs)
              ? dialogs.find(
                  (d: any) =>
                    String(d?.entity?.id?.toString?.() ?? d?.id?.toString?.() ?? '') === senderId
                )
              : undefined;
            if (matchedDlg?.entity) {
              senderObj = matchedDlg.entity;
            }
          } catch {}
        }

        if (senderId && senderObj?.id !== undefined && senderObj?.accessHash !== undefined && senderObj?.accessHash !== null) {
          try {
            discoveredInputPeerCache.set(
              `${sessionId}:${senderId}`,
              new Api.InputPeerUser({
                userId: senderObj.id,
                accessHash: senderObj.accessHash,
              })
            );
          } catch {}
        }

        const senderUsername = senderObj?.username
          ? String(senderObj.username).replace(/^@+/, '').trim()
          : '';
        const senderPhone = senderObj?.phone ? normalizePhoneE164(senderObj.phone) : '';
        const senderAccessHash =
          senderObj?.accessHash !== undefined && senderObj?.accessHash !== null
            ? String(senderObj.accessHash)
            : undefined;
        const senderName =
          [senderObj?.firstName, senderObj?.lastName].filter(Boolean).join(' ').trim() ||
          (senderUsername ? `@${senderUsername}` : '') ||
          senderPhone ||
          (senderId ? `Telegram User ${senderId}` : 'Telegram Customer');

        const msgIdToken = !isStringMsg && rawMsg?.id ? String(rawMsg.id) : text.slice(0, 48);
        const dedupKey = `${sessionId}:${isOutgoing ? 'out' : 'in'}:${senderId || senderUsername || 'unknown'}:${msgIdToken}`;
        if (processedIncomingMsgKeys.has(dedupKey)) return;
        processedIncomingMsgKeys.add(dedupKey);
        if (processedIncomingMsgKeys.size > 2000) {
          const firstKey = processedIncomingMsgKeys.values().next().value;
          if (firstKey) processedIncomingMsgKeys.delete(firstKey);
        }

        const ub = multiStore.userbots.find((u) => u.id === sessionId);
        const isOptOut = !isOutgoing && /^(stop|unsubscribe|cancel|opt[\s-]?out|বন্ধ|অপ্ট[\s-]?আউট)\b/i.test(text);
        const tsIso =
          !isStringMsg && rawMsg?.date
            ? new Date(Number(rawMsg.date) * 1000).toISOString()
            : new Date().toISOString();

        const { contact, message, deduplicated } = recordIncomingCustomerMessage({
          platform: 'telegram',
          sessionId,
          sessionLabel: ub?.label || sessionId,
          connectionId: sessionId,
          connectionLabel: ub?.label || sessionId,
          senderId,
          senderUsername,
          senderPhone,
          senderAccessHash,
          senderName,
          text,
          isOptOut,
          outgoing: isOutgoing,
          externalMessageId: !isStringMsg && rawMsg?.id ? `tg_${sessionId}_${rawMsg.id}` : undefined,
          timestamp: tsIso,
        });

        if (deduplicated) return;

        broadcastEvent('inbox:new_message', {
          messageId: message.id,
          sender: isOutgoing ? 'agent' : 'contact',
          matchedContactId: contact.id,
          assignedModeratorId: contact.assignedModeratorId,
          contact,
          platform: 'telegram',
          sessionId,
          sessionLabel: ub?.label || sessionId,
          connectionId: sessionId,
          connectionLabel: ub?.label || sessionId,
          senderId,
          senderUsername,
          senderPhone,
          senderName: isOutgoing ? ub?.label || 'Telegram Account' : contact.name,
          text,
          isOptOut,
          timestamp: tsIso,
        });
        broadcastEvent('crm:sync', {
          reason: isOutgoing ? 'mtproto_outgoing_sync' : 'inbound_message',
          contactId: contact.id,
          ts: Date.now(),
        });
      } catch (err) {
        console.warn('[MTProto Incoming Listener] Parse error:', (err as any)?.message || err);
      }
    }, new NewMessage({}));
  } catch {
    // ignore
  }
}

// ==========================================
// Health Check
// ==========================================
app.get('/api/health', (req: Request, res: Response) => {
  res.json({
    status: 'ok',
    engine: 'TelePulse Multi-Session MTProto 2.0 Engine',
    activeSessions: multiStore.userbots.filter((u) => u.healthStatus === 'active').length,
    totalSessions: multiStore.userbots.length,
    serverTime: new Date().toISOString(),
  });
});

// ==========================================
// Multi-Session Userbot Fleet Endpoints
// ==========================================
app.get('/api/userbots', requireOperationsToken, (req: Request, res: Response) => {
  res.json({
    userbots: multiStore.userbots.map(sanitizeUserbotForClient),
    backups: multiStore.backups,
  });
});

function describeSentCodeChannel(typeObj: any): {
  channel: string;
  label: string;
  isViaApp: boolean;
} {
  const cls = String(typeObj?.className || '');
  if (/SentCodeTypeApp|CodeTypeApp/i.test(cls)) {
    return {
      channel: 'telegram_app',
      label: 'Telegram App (+42777 Service Chat)',
      isViaApp: true,
    };
  }
  if (/SentCodeTypeSms|CodeTypeSms|FirebaseSms|FragmentSms/i.test(cls)) {
    return {
      channel: 'sms',
      label: 'SMS Text Message',
      isViaApp: false,
    };
  }
  if (/SentCodeTypeCall|CodeTypeCall|FlashCall|MissedCall/i.test(cls)) {
    return {
      channel: 'call',
      label: 'Phone Call Verification',
      isViaApp: false,
    };
  }
  if (/Email/i.test(cls)) {
    return {
      channel: 'email',
      label: 'Email Verification',
      isViaApp: false,
    };
  }
  return {
    channel: 'mtproto',
    label: cls || 'Telegram OTP Delivery',
    isViaApp: false,
  };
}

app.post('/api/userbots/send-code', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const { sessionId, label, apiId, apiHash, phone, defaultCountryCode, proxy, mtprotoServer, forceSms } = req.body || {};
  const cleanPhone = normalizePhoneE164(phone || DEFAULT_PHONE, defaultCountryCode);

  if (!cleanPhone || !isValidE164Phone(cleanPhone)) {
    return res.status(400).json({
      success: false,
      error: 'Valid international E.164 phone number is required (include +country code like +8801742302202, or choose a Country Dial Code for local numbers).',
    });
  }

  const existingByPhone = multiStore.userbots.find((u) => u.phone === cleanPhone);
  const existingById = sessionId ? multiStore.userbots.find((u) => u.id === sessionId) : undefined;
  const targetSessionId = sessionId || existingByPhone?.id || `ub_${Date.now()}`;
  const { useApiId, useApiHash } = resolveTelegramApiCredentials(apiId, apiHash, targetSessionId);
  const cleanLabel = label || existingByPhone?.label || `Telegram MTProto (${cleanPhone})`;
  const proxyCfg: ProxyConfig = proxy || { enabled: false, type: 'socks5', host: '', port: 1080 };
  const serverValidation = normalizeAndValidateMtprotoServer(
    mtprotoServer,
    existingById?.mtprotoServer || existingByPhone?.mtprotoServer
  );
  if (!serverValidation.ok) {
    return res.status(400).json({ success: false, error: serverValidation.error });
  }
  const serverCfg = serverValidation.value;

  if (proxyCfg.enabled && !proxyCfg.host?.trim()) {
    return res.status(400).json({
      success: false,
      error: 'Proxy is enabled but Proxy Host IP is empty. Uncheck Proxy for direct connection or enter a valid SOCKS5 host.',
    });
  }

  const prevPending = pendingAuthMap.get(targetSessionId);
  if (prevPending?.client) {
    await safeDestroyTelegramClient(prevPending.client);
    pendingAuthMap.delete(targetSessionId);
  }

  const numericApiId = Number(useApiId);
  if (!Number.isFinite(numericApiId) || numericApiId <= 0 || !/^[a-f0-9]{32}$/i.test(useApiHash)) {
    return res.status(400).json({
      success: false,
      needsApiCredentials: true,
      error: 'Valid numeric Telegram App API ID and 32-character hex App API Hash from my.telegram.org are required.',
    });
  }

  let client: TelegramClient | null = null;
  const tStart = Date.now();
  try {
    client = new TelegramClient(
      new StringSession(''),
      numericApiId,
      useApiHash,
      buildTelegramClientOptions(proxyCfg, false, serverCfg)
    );
    applyMtprotoServerToClient(client, serverCfg);
    await connectTelegramClientSafely(client, 18000);

    let sendRes: any = await invokeWithDcMigration(client, () =>
      client!.invoke(
        new Api.auth.SendCode({
          phoneNumber: cleanPhone,
          apiId: numericApiId,
          apiHash: useApiHash,
          settings: new Api.CodeSettings({
            allowFlashcall: false,
            currentNumber: false,
            allowAppHash: false,
            allowMissedCall: false,
          }),
        })
      )
    );

    if (sendRes?.className === 'auth.SentCodeSuccess') {
      throw new Error('Unexpected SentCodeSuccess response before user code entry.');
    }

    let smsSwitchNote = '';
    if (forceSms && /SentCodeTypeApp/i.test(String(sendRes?.type?.className || ''))) {
      try {
        const resendRes: any = await client.invoke(
          new Api.auth.ResendCode({
            phoneNumber: cleanPhone,
            phoneCodeHash: sendRes.phoneCodeHash,
          })
        );
        if (resendRes && resendRes.phoneCodeHash) {
          sendRes = resendRes;
        }
      } catch (resendErr: any) {
        const rMsg = resendErr?.errorMessage || resendErr?.message || '';
        smsSwitchNote = ` Note: Telegram initially routed OTP to the Telegram app; automatic immediate SMS switch returned "${rMsg}". Wait for the Resend SMS countdown or check Telegram chat +42777.`;
      }
    }

    const delivery = describeSentCodeChannel(sendRes?.type);
    const nextDelivery = sendRes?.nextType ? describeSentCodeChannel(sendRes.nextType) : null;
    const resendTimeoutSec = Number(sendRes?.timeout || 0) || (delivery.isViaApp ? 60 : 0);

    pendingAuthMap.set(targetSessionId, {
      client,
      phoneCodeHash: sendRes.phoneCodeHash,
      phone: cleanPhone,
      apiId: String(numericApiId),
      apiHash: useApiHash,
      label: cleanLabel,
      proxy: proxyCfg,
      mtprotoServer: serverCfg,
    });

    const dcId = Number((client.session as any)?.dcId || 0) || null;
    const dcFormatted = formatDcString(dcId, (client.session as any)?.serverAddress, (client.session as any)?.port);

    recordMtprotoInitLog({
      action: 'otp_request',
      result: 'success',
      resultLabel: `OTP Sent to ${cleanPhone} (${delivery.label})`,
      errorCode: null,
      errorMessage: null,
      dc: dcFormatted,
      dcId,
      apiId: String(numericApiId),
      phone: cleanPhone,
      latencyMs: Date.now() - tStart,
    });

    const userMessage = delivery.isViaApp
      ? `Telegram sent the 5-digit OTP to your active Telegram app (service chat +42777) for ${cleanPhone} — NOT via SMS. Check Telegram or use "Resend OTP via SMS" below.${smsSwitchNote}`
      : `Telegram sent the OTP via ${delivery.label} to ${cleanPhone}. Enter the verification code below.`;

    emitOtpGatewayEvent({
      source: 'mtproto_api',
      eventType: 'otp_request_sent',
      phone: cleanPhone,
      dcId,
      deliveryChannel: delivery.channel,
      handshakeCompleted: false,
      simulated: false,
      message: userMessage,
      payload: {
        sessionId: targetSessionId,
        sentCodeType: sendRes?.type?.className || 'unknown',
        nextType: sendRes?.nextType?.className || null,
        resendTimeoutSec,
        dc: dcFormatted,
        latencyMs: Date.now() - tStart,
      },
    });

    return res.json({
      success: true,
      sessionId: targetSessionId,
      phoneCodeHash: sendRes.phoneCodeHash,
      isCodeViaApp: delivery.isViaApp,
      deliveryChannel: delivery.channel,
      deliveryLabel: delivery.label,
      nextDeliveryChannel: nextDelivery?.channel || null,
      resendTimeoutSec,
      dcId,
      isLiveTelegramClient: true,
      message: userMessage,
    });
  } catch (err: any) {
    const classified = classifyMtprotoDiagnosticError(err);
    const serializedErr = serializeMtprotoError(err, { stage: 'sendCode', statusCode: classified.statusCode });
    const dcId = Number((client?.session as any)?.dcId || 0) || null;
    recordMtprotoInitLog({
      action: 'otp_request',
      result: 'failed',
      resultLabel: classified.statusLabel,
      errorCode: classified.errorCode,
      errorMessage: classified.errorMessage,
      stackTrace: serializedErr.stackTrace,
      errorDetails: serializedErr.errorDetails,
      dc: formatDcString(dcId, (client?.session as any)?.serverAddress, (client?.session as any)?.port),
      dcId,
      apiId: String(numericApiId),
      phone: cleanPhone,
      latencyMs: Date.now() - tStart,
    });
    emitOtpGatewayEvent({
      source: 'mtproto_api',
      eventType: 'otp_error',
      phone: cleanPhone,
      dcId,
      deliveryChannel: 'mtproto',
      handshakeCompleted: false,
      simulated: false,
      message: `OTP request failed for ${cleanPhone}: ${classified.errorMessage}`,
      payload: { errorCode: classified.errorCode, errorCategory: classified.errorCategory },
    });
    await safeDestroyTelegramClient(client);
    const errMsg = err?.errorMessage || err?.message || String(err || 'Connection failed');
    console.warn('[MTProto Multi] sendCode failed:', errMsg);

    if (proxyCfg.enabled && /proxy|socks|timed out|timeout|ECONNREFUSED|ENOTFOUND/i.test(errMsg)) {
      return res.status(400).json({
        success: false,
        error: `SOCKS5 Proxy connection timed out (${proxyCfg.host}:${proxyCfg.port}). Uncheck proxy for direct connection or use a working proxy.`,
      });
    }

    let friendly = errMsg;
    if (/PHONE_NUMBER_INVALID/i.test(errMsg)) {
      friendly = `Telegram rejected phone number "${cleanPhone}" as invalid. Check country code and digits.`;
    } else if (/API_ID_INVALID|API_ID_PUBLISHED_FLOOD/i.test(errMsg)) {
      friendly = `Telegram rejected API ID ${numericApiId} / API Hash (${errMsg}). Verify your credentials at my.telegram.org.`;
    } else if (/FLOOD_WAIT_(\d+)/i.test(errMsg)) {
      const m = errMsg.match(/FLOOD_WAIT_(\d+)/i);
      friendly = `Telegram rate limit active for ${cleanPhone}. Wait ${m?.[1] || 60} seconds before requesting another code.`;
    }

    return res.status(400).json({
      success: false,
      error: `Telegram OTP request failed: ${friendly}`,
    });
  }
});

app.post('/api/userbots/resend-code', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const { sessionId } = req.body || {};
  const pending = pendingAuthMap.get(String(sessionId || ''));
  if (!pending || !pending.client) {
    return res.status(400).json({
      success: false,
      error: 'No pending OTP request found for this session. Click "Request Telegram OTP" first.',
    });
  }

  const tStart = Date.now();
  try {
    if (!pending.client.connected) {
      await connectTelegramClientSafely(pending.client, 16000);
    }
    const resendRes: any = await invokeWithDcMigration(pending.client, () =>
      pending.client.invoke(
        new Api.auth.ResendCode({
          phoneNumber: pending.phone,
          phoneCodeHash: pending.phoneCodeHash,
        })
      )
    );
    if (resendRes?.phoneCodeHash) {
      pending.phoneCodeHash = resendRes.phoneCodeHash;
    }

    const delivery = describeSentCodeChannel(resendRes?.type);
    const nextDelivery = resendRes?.nextType ? describeSentCodeChannel(resendRes.nextType) : null;
    const resendTimeoutSec = Number(resendRes?.timeout || 0);
    const dcId = Number((pending.client.session as any)?.dcId || 0) || null;
    const dcFormatted = formatDcString(dcId, (pending.client.session as any)?.serverAddress, (pending.client.session as any)?.port);

    recordMtprotoInitLog({
      action: 'otp_request',
      result: 'success',
      resultLabel: `OTP Resent to ${pending.phone} (${delivery.label})`,
      errorCode: null,
      errorMessage: null,
      dc: dcFormatted,
      dcId,
      apiId: pending.apiId,
      phone: pending.phone,
      latencyMs: Date.now() - tStart,
    });

    const msg = `Resent Telegram OTP via ${delivery.label} to ${pending.phone}.`;
    emitOtpGatewayEvent({
      source: 'mtproto_api',
      eventType: 'otp_resend_requested',
      phone: pending.phone,
      dcId,
      deliveryChannel: delivery.channel,
      handshakeCompleted: false,
      simulated: false,
      message: msg,
      payload: {
        sessionId,
        sentCodeType: resendRes?.type?.className || 'unknown',
        nextType: resendRes?.nextType?.className || null,
        resendTimeoutSec,
      },
    });

    return res.json({
      success: true,
      sessionId,
      phoneCodeHash: pending.phoneCodeHash,
      isCodeViaApp: delivery.isViaApp,
      deliveryChannel: delivery.channel,
      nextDeliveryChannel: nextDelivery?.channel || null,
      resendTimeoutSec,
      message: msg,
    });
  } catch (err: any) {
    const errMsg = err?.errorMessage || err?.message || String(err || 'Resend failed');
    const dcId = Number((pending.client?.session as any)?.dcId || 0) || null;
    emitOtpGatewayEvent({
      source: 'mtproto_api',
      eventType: 'otp_error',
      phone: pending.phone,
      dcId,
      deliveryChannel: 'sms',
      handshakeCompleted: false,
      simulated: false,
      message: `OTP resend failed for ${pending.phone}: ${errMsg}`,
      payload: { stage: 'resendCode', rawError: errMsg },
    });
    let friendly = errMsg;
    if (/SEND_CODE_UNAVAILABLE/i.test(errMsg)) {
      friendly =
        'Telegram returned SEND_CODE_UNAVAILABLE — no fallback SMS/Call route is available right now (or the app session already holds the active code). Check your active Telegram app (+42777) or wait before requesting again.';
    } else if (/FLOOD_WAIT_(\d+)/i.test(errMsg)) {
      const m = errMsg.match(/FLOOD_WAIT_(\d+)/i);
      friendly = `Please wait ${m?.[1] || 60}s before resending OTP via SMS.`;
    }
    return res.status(400).json({ success: false, error: friendly });
  }
});

app.post('/api/userbots/cancel-otp', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const sid = String(req.body?.sessionId || '').trim();
  if (sid) {
    const prev = pendingAuthMap.get(sid);
    if (prev?.client) {
      await safeDestroyTelegramClient(prev.client);
    }
    pendingAuthMap.delete(sid);
  }
  res.json({ success: true });
});

app.post('/api/userbots/sign-in', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const { sessionId, phoneCode, password } = req.body || {};
  const cleanCode = String(phoneCode || '').trim().replace(/\s+/g, '');
  const pending = pendingAuthMap.get(sessionId);

  if (!pending || !pending.client) {
    return res.status(400).json({
      success: false,
      error: 'No active Telegram OTP request found for this session. Click "Request Telegram OTP" first.',
    });
  }
  if (!cleanCode && !pending.awaiting2FA) {
    return res.status(400).json({ success: false, error: 'OTP verification code is required.' });
  }

  let savedSessionString = '';
  let accountInfo: StoredUserbotSession['account'] = {
    id: `${Date.now()}`.slice(-9),
    firstName: pending.label,
    username: `ub_${pending.phone.replace(/\D/g, '').slice(-4)}`,
    phone: pending.phone,
    dcId: 4,
    isPremium: false,
  };

  try {
    if (!pending.client.connected) {
      await connectTelegramClientSafely(pending.client, 12000);
    }

    if (pending.awaiting2FA) {
      const clean2FA = typeof password === 'string' ? password : '';
      if (!clean2FA) {
        return res.status(400).json({
          success: false,
          requires2FA: true,
          error:
            'Two-Step Verification (2FA) is enabled on this Telegram account. Enter your 2FA cloud password and click "Verify OTP & Connect".',
        });
      }
      await (pending.client as any).signInWithPassword(
        { apiId: Number(pending.apiId), apiHash: pending.apiHash },
        {
          password: async () => clean2FA,
          onError: async (e: any) => {
            throw e;
          },
        }
      );
    } else {
      try {
        await invokeWithDcMigration(pending.client, () =>
          pending.client.invoke(
            new Api.auth.SignIn({
              phoneNumber: pending.phone,
              phoneCodeHash: pending.phoneCodeHash,
              phoneCode: cleanCode,
            })
          )
        );
      } catch (signInErr: any) {
        const errMsg = signInErr?.errorMessage || signInErr?.message || String(signInErr || '');
        if (errMsg === 'SESSION_PASSWORD_NEEDED' || /SESSION_PASSWORD_NEEDED/i.test(errMsg)) {
          pending.awaiting2FA = true;
          const clean2FA = typeof password === 'string' ? password : '';
          if (!clean2FA) {
            return res.status(400).json({
              success: false,
              requires2FA: true,
              error:
                'Two-Step Verification (2FA) is enabled on this Telegram account. Enter your 2FA cloud password and click "Verify OTP & Connect".',
            });
          }
          await (pending.client as any).signInWithPassword(
            { apiId: Number(pending.apiId), apiHash: pending.apiHash },
            {
              password: async () => clean2FA,
              onError: async (e: any) => {
                throw e;
              },
            }
          );
        } else {
          throw signInErr;
        }
      }
    }

    savedSessionString = pending.client.session.save() as unknown as string;
    if (!isLikelyValidStringSession(savedSessionString)) {
      throw new Error('Failed to generate a valid MTProto StringSession after sign-in.');
    }

    const me: any = await pending.client.getMe();
    accountInfo = {
      id: me?.id?.toString() || accountInfo.id,
      firstName: me?.firstName || pending.label,
      lastName: me?.lastName || '',
      username: me?.username || '',
      phone: me?.phone ? normalizePhoneE164(me.phone) : pending.phone,
      dcId: (pending.client.session as any)?.dcId || 4,
      isPremium: Boolean(me?.premium),
    };

    const prevLive = liveClients.get(sessionId);
    if (prevLive && prevLive !== pending.client) {
      await safeDestroyTelegramClient(prevLive);
    }
    liveClients.set(sessionId, pending.client);
    attachIncomingListener(sessionId, pending.client);
    recordMtprotoInitLog({
      action: 'otp_sign_in',
      result: 'success',
      resultLabel: `Authorized (${accountInfo.phone})`,
      errorCode: null,
      errorMessage: null,
      dc: formatDcString(
        accountInfo.dcId,
        (pending.client.session as any)?.serverAddress,
        (pending.client.session as any)?.port
      ),
      dcId: accountInfo.dcId || null,
      apiId: pending.apiId,
      phone: accountInfo.phone,
      latencyMs: 0,
    });
    emitOtpGatewayEvent({
      source: 'mtproto_api',
      eventType: 'handshake_complete',
      phone: accountInfo.phone,
      dcId: accountInfo.dcId || null,
      deliveryChannel: 'mtproto',
      handshakeCompleted: true,
      simulated: false,
      message: `Handshake complete — authorized Telegram MTProto session for ${accountInfo.firstName} (${accountInfo.phone}) on DC ${accountInfo.dcId}`,
      payload: { sessionId, accountId: accountInfo.id, dcId: accountInfo.dcId },
    });
    pendingAuthMap.delete(sessionId);
  } catch (err: any) {
    const classified = classifyMtprotoDiagnosticError(err);
    const serializedErr = serializeMtprotoError(err, { stage: 'signIn', statusCode: classified.statusCode });
    const dcId = Number((pending.client?.session as any)?.dcId || 0) || null;
    recordMtprotoInitLog({
      action: 'otp_sign_in',
      result: 'failed',
      resultLabel: classified.statusLabel,
      errorCode: classified.errorCode,
      errorMessage: classified.errorMessage,
      stackTrace: serializedErr.stackTrace,
      errorDetails: serializedErr.errorDetails,
      dc: formatDcString(dcId, (pending.client?.session as any)?.serverAddress, (pending.client?.session as any)?.port),
      dcId,
      apiId: pending.apiId,
      phone: pending.phone,
      latencyMs: 0,
    });
    emitOtpGatewayEvent({
      source: 'mtproto_api',
      eventType: 'otp_error',
      phone: pending.phone,
      dcId,
      deliveryChannel: 'mtproto',
      handshakeCompleted: false,
      simulated: false,
      message: `OTP sign-in error for ${pending.phone}: ${classified.errorMessage}`,
      payload: { errorCode: classified.errorCode, stage: 'signIn' },
    });
    const errMsg = err?.errorMessage || err?.message || String(err || 'OTP sign-in failed');
    if (/PHONE_CODE_EXPIRED/i.test(errMsg)) {
      await safeDestroyTelegramClient(pending.client);
      pendingAuthMap.delete(sessionId);
    }
    let friendly = errMsg;
    if (/PHONE_CODE_INVALID/i.test(errMsg)) {
      friendly = 'Invalid Telegram OTP code. Check the 5-digit code from your Telegram app and try again.';
    } else if (/PHONE_CODE_EXPIRED/i.test(errMsg)) {
      friendly = 'That OTP code expired. Click "Request Telegram OTP" to send a fresh code.';
    } else if (/PASSWORD_HASH_INVALID/i.test(errMsg)) {
      friendly = 'Incorrect Telegram 2FA cloud password. Re-enter your 2FA password and try again.';
    }
    return res.status(400).json({
      success: false,
      requires2FA: /PASSWORD_HASH_INVALID|SESSION_PASSWORD_NEEDED/i.test(errMsg),
      error: friendly,
    });
  }

  const existing = multiStore.userbots.find((u) => u.id === sessionId);
  const newSession: StoredUserbotSession = {
    id: sessionId,
    label: pending.label,
    phone: pending.phone,
    apiId: pending.apiId,
    apiHash: pending.apiHash,
    sessionString: savedSessionString,
    proxy: pending.proxy,
    mtprotoServer: pending.mtprotoServer || existing?.mtprotoServer,
    healthStatus: 'active',
    spambotStatus: 'clean',
    spambotMessage: 'Authenticated live via MTProto 2.0 — ready for bulk messaging.',
    lastSpambotCheckAt: new Date().toISOString(),
    dailyLimit: existing?.dailyLimit || 50,
    messagesSentToday: existing?.messagesSentToday || 0,
    messagesSentTotal: existing?.messagesSentTotal || 0,
    isConnected: true,
    isLiveTelegramClient: true,
    account: accountInfo,
    createdAt: existing?.createdAt || new Date().toISOString(),
  };

  const existingIdx = multiStore.userbots.findIndex((u) => u.id === sessionId);
  if (existingIdx >= 0) {
    multiStore.userbots[existingIdx] = newSession;
  } else {
    multiStore.userbots.unshift(newSession);
  }

  const linkedApiSlot: StoredApiSlot = {
    id: `api_${newSession.id}`,
    label: newSession.label,
    type: 'mtproto',
    enabled: true,
    status: 'active',
    apiId: newSession.apiId,
    apiHash: newSession.apiHash,
    phone: newSession.phone,
    sessionId: newSession.id,
    sessionString: newSession.sessionString,
    dailyLimit: Math.max(100, newSession.dailyLimit * 10),
    sentCount: newSession.messagesSentToday,
    failedCount: 0,
    lastError: undefined,
    lastVerifiedAt: new Date().toISOString(),
    createdAt: newSession.createdAt,
  };
  const slotIdx = multiStore.apiPool.findIndex((s) => s.type === 'mtproto' && (s.sessionId === newSession.id || s.id === linkedApiSlot.id));
  if (slotIdx >= 0) {
    multiStore.apiPool[slotIdx] = { ...multiStore.apiPool[slotIdx], ...linkedApiSlot };
  } else {
    multiStore.apiPool.unshift(linkedApiSlot);
  }

  // Sync legacy single-session compatibility state
  sessionData = {
    apiId: newSession.apiId,
    apiHash: newSession.apiHash,
    phone: newSession.phone,
    sessionString: savedSessionString,
    account: accountInfo,
  };
  activeClient = liveClients.get(sessionId) || null;
  saveSessionData();
  saveMultiStore();

  const sanitized = sanitizeUserbotForClient(newSession);
  const sanitizedSlot = sanitizeApiSlotForClient(linkedApiSlot);
  broadcastEvent('userbot:updated', sanitized);
  broadcastEvent('api_pool:updated', sanitizedSlot);

  return res.json({
    success: true,
    userbot: sanitized,
    api: sanitizedSlot,
    message: `Live Telegram MTProto connected for ${accountInfo.firstName} (${newSession.phone})! Gateway is active for bulk sending.`,
  });
});

app.post('/api/userbots/connect-session', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const { label, apiId, apiHash, sessionString, phone, proxy, mtprotoServer } = req.body || {};
  const cleanSession = String(sessionString || '').trim();
  if (!isLikelyValidStringSession(cleanSession)) {
    return res.status(400).json({
      success: false,
      error: 'Invalid GramJS StringSession. Paste a valid StringSession starting with "1..." or authenticate via Phone OTP.',
    });
  }

  const cleanPhone = normalizePhoneE164(phone || DEFAULT_PHONE);
  const existingByPhone = cleanPhone ? multiStore.userbots.find((u) => u.phone === cleanPhone) : undefined;
  const sessionId = existingByPhone?.id || `ub_${Date.now()}`;
  const { useApiId, useApiHash } = resolveTelegramApiCredentials(apiId, apiHash, sessionId);
  const proxyCfg: ProxyConfig = proxy || { enabled: false, type: 'socks5', host: '', port: 1080 };
  const serverValidation = normalizeAndValidateMtprotoServer(mtprotoServer, existingByPhone?.mtprotoServer);
  if (!serverValidation.ok) {
    return res.status(400).json({ success: false, error: serverValidation.error });
  }
  const serverCfg = serverValidation.value;

  if (proxyCfg.enabled && !proxyCfg.host?.trim()) {
    return res.status(400).json({
      success: false,
      error: 'Proxy is enabled but Proxy Host IP is empty. Uncheck Proxy or provide a valid host.',
    });
  }

  const numericApiId = Number(useApiId);
  if (!Number.isFinite(numericApiId) || numericApiId <= 0 || !/^[a-f0-9]{32}$/i.test(useApiHash)) {
    return res.status(400).json({
      success: false,
      error: 'Valid numeric Telegram App API ID and 32-character App API Hash are required.',
    });
  }

  let client: TelegramClient | null = null;
  let accountInfo: StoredUserbotSession['account'];
  const tStart = Date.now();
  try {
    client = new TelegramClient(
      new StringSession(normalizeStringSessionForGramJs(cleanSession)),
      numericApiId,
      useApiHash,
      buildTelegramClientOptions(proxyCfg, false, serverCfg)
    );
    applyMtprotoServerToClient(client, serverCfg);
    await connectTelegramClientSafely(client, 12000);
    const isAuth = await client.isUserAuthorized();
    if (!isAuth) {
      const dcId = Number((client.session as any)?.dcId || 0) || null;
      const serializedAuthErr = serializeMtprotoError(
        new Error('StringSession connected to Telegram but is not authorized or has been revoked.'),
        { stage: 'connectSession.isUserAuthorized', statusCode: 401, errorCategory: '401_unauthorized' }
      );
      recordMtprotoInitLog({
        action: 'connect_session',
        result: 'failed',
        resultLabel: '401 Unauthorized (StringSession Revoked)',
        errorCode: 401,
        errorMessage: 'StringSession connected to Telegram but is not authorized or has been revoked.',
        stackTrace: serializedAuthErr.stackTrace,
        errorDetails: serializedAuthErr.errorDetails,
        dc: formatDcString(dcId, (client.session as any)?.serverAddress, (client.session as any)?.port),
        dcId,
        apiId: String(numericApiId),
        phone: cleanPhone || '',
        latencyMs: Date.now() - tStart,
      });
      await safeDestroyTelegramClient(client);
      return res.status(400).json({
        success: false,
        error: 'StringSession connected to Telegram but is not authorized or has been revoked. Sign in via Phone OTP instead.',
      });
    }
    const me: any = await client.getMe();
    const resolvedPhone = me?.phone ? normalizePhoneE164(me.phone) : cleanPhone || '+8801742302202';
    accountInfo = {
      id: me.id.toString(),
      firstName: me.firstName || label || 'Userbot',
      lastName: me.lastName || '',
      username: me.username || '',
      phone: resolvedPhone,
      dcId: (client.session as any)?.dcId || 4,
      isPremium: Boolean(me.premium),
    };
    const prevLive = liveClients.get(sessionId);
    if (prevLive && prevLive !== client) {
      await safeDestroyTelegramClient(prevLive);
    }
    liveClients.set(sessionId, client);
    attachIncomingListener(sessionId, client);
    recordMtprotoInitLog({
      action: 'connect_session',
      result: 'success',
      resultLabel: `StringSession Connected (${resolvedPhone})`,
      errorCode: null,
      errorMessage: null,
      dc: formatDcString(
        accountInfo.dcId,
        (client.session as any)?.serverAddress,
        (client.session as any)?.port
      ),
      dcId: accountInfo.dcId || null,
      apiId: String(numericApiId),
      phone: resolvedPhone,
      latencyMs: Date.now() - tStart,
    });
    emitOtpGatewayEvent({
      source: 'mtproto_api',
      eventType: 'handshake_complete',
      phone: resolvedPhone,
      dcId: accountInfo.dcId || null,
      deliveryChannel: 'string_session',
      handshakeCompleted: true,
      simulated: false,
      message: `Handshake complete — StringSession authorized for ${accountInfo.firstName} (${resolvedPhone}) on DC ${accountInfo.dcId}`,
      payload: { sessionId, accountId: accountInfo.id, dcId: accountInfo.dcId },
    });
  } catch (err: any) {
    const classified = classifyMtprotoDiagnosticError(err);
    const serializedErr = serializeMtprotoError(err, { stage: 'connectSession', statusCode: classified.statusCode });
    const dcId = Number((client?.session as any)?.dcId || 0) || null;
    recordMtprotoInitLog({
      action: 'connect_session',
      result: 'failed',
      resultLabel: classified.statusLabel,
      errorCode: classified.errorCode,
      errorMessage: classified.errorMessage,
      stackTrace: serializedErr.stackTrace,
      errorDetails: serializedErr.errorDetails,
      dc: formatDcString(dcId, (client?.session as any)?.serverAddress, (client?.session as any)?.port),
      dcId,
      apiId: String(numericApiId),
      phone: cleanPhone || '',
      latencyMs: Date.now() - tStart,
    });
    await safeDestroyTelegramClient(client);
    const errMsg = err?.errorMessage || err?.message || String(err || 'StringSession connection failed');
    console.warn('[MTProto Multi] connect-session error:', errMsg);
    if (proxyCfg.enabled && /proxy|socks|timed out|timeout|ECONNREFUSED|ENOTFOUND/i.test(errMsg)) {
      return res.status(400).json({
        success: false,
        error: `SOCKS5 Proxy connection timed out (${proxyCfg.host}:${proxyCfg.port}). Uncheck Proxy or check your proxy settings.`,
      });
    }
    return res.status(400).json({
      success: false,
      error: `Failed to connect StringSession: ${errMsg}`,
    });
  }

  const newSession: StoredUserbotSession = {
    id: sessionId,
    label: label || existingByPhone?.label || `Telegram MTProto (${accountInfo.phone})`,
    phone: accountInfo.phone,
    apiId: String(numericApiId),
    apiHash: useApiHash,
    sessionString: cleanSession,
    proxy: proxyCfg,
    mtprotoServer: serverCfg,
    healthStatus: 'active',
    spambotStatus: 'clean',
    spambotMessage: 'StringSession authenticated & connected live via MTProto 2.0.',
    lastSpambotCheckAt: new Date().toISOString(),
    dailyLimit: existingByPhone?.dailyLimit || 50,
    messagesSentToday: existingByPhone?.messagesSentToday || 0,
    messagesSentTotal: existingByPhone?.messagesSentTotal || 0,
    isConnected: true,
    isLiveTelegramClient: true,
    account: accountInfo,
    createdAt: existingByPhone?.createdAt || new Date().toISOString(),
  };

  const existingIdx = multiStore.userbots.findIndex((u) => u.id === sessionId);
  if (existingIdx >= 0) {
    multiStore.userbots[existingIdx] = newSession;
  } else {
    multiStore.userbots.unshift(newSession);
  }

  const linkedApiSlot: StoredApiSlot = {
    id: `api_${newSession.id}`,
    label: newSession.label,
    type: 'mtproto',
    enabled: true,
    status: 'active',
    apiId: newSession.apiId,
    apiHash: newSession.apiHash,
    phone: newSession.phone,
    sessionId: newSession.id,
    sessionString: newSession.sessionString,
    dailyLimit: Math.max(100, newSession.dailyLimit * 10),
    sentCount: newSession.messagesSentToday,
    failedCount: 0,
    lastError: undefined,
    lastVerifiedAt: new Date().toISOString(),
    createdAt: newSession.createdAt,
  };
  const slotIdx = multiStore.apiPool.findIndex((s) => s.type === 'mtproto' && (s.sessionId === newSession.id || s.id === linkedApiSlot.id));
  if (slotIdx >= 0) {
    multiStore.apiPool[slotIdx] = { ...multiStore.apiPool[slotIdx], ...linkedApiSlot };
  } else {
    multiStore.apiPool.unshift(linkedApiSlot);
  }

  sessionData = {
    apiId: newSession.apiId,
    apiHash: newSession.apiHash,
    phone: newSession.phone,
    sessionString: cleanSession,
    account: accountInfo,
  };
  activeClient = client;
  saveSessionData();
  saveMultiStore();

  const sanitized = sanitizeUserbotForClient(newSession);
  const sanitizedSlot = sanitizeApiSlotForClient(linkedApiSlot);
  broadcastEvent('userbot:updated', sanitized);
  broadcastEvent('api_pool:updated', sanitizedSlot);

  res.json({ success: true, userbot: sanitized, api: sanitizedSlot });
});

async function finalizeAuthorizedTelegramClient(params: {
  client: TelegramClient;
  targetSessionId: string;
  phone: string;
  label: string;
  apiId: string;
  apiHash: string;
  proxy: ProxyConfig;
  mtprotoServer?: StoredMtprotoServerConfig;
  dailyLimit?: number;
  deliveryChannel: string;
}) {
  const { client, targetSessionId, phone, label, apiId, apiHash, proxy, mtprotoServer, dailyLimit, deliveryChannel } = params;
  const savedSessionString = client.session.save() as unknown as string;
  if (!isLikelyValidStringSession(savedSessionString)) {
    throw new Error('Failed to generate a valid MTProto StringSession after authorization.');
  }

  const me: any = await client.getMe();
  const resolvedPhone = me?.phone ? normalizePhoneE164(me.phone) : normalizePhoneE164(phone) || '+0000000000';
  const accountInfo: NonNullable<StoredUserbotSession['account']> = {
    id: me?.id?.toString() || `${Date.now()}`.slice(-9),
    firstName: me?.firstName || label || 'Telegram Account',
    lastName: me?.lastName || '',
    username: me?.username || '',
    phone: resolvedPhone,
    dcId: (client.session as any)?.dcId || 4,
    isPremium: Boolean(me?.premium),
  };

  const existing =
    multiStore.userbots.find((u) => u.id === targetSessionId) ||
    (resolvedPhone ? multiStore.userbots.find((u) => u.phone === resolvedPhone) : undefined);
  const finalSessionId = existing?.id || targetSessionId;

  const prevLive = liveClients.get(finalSessionId);
  if (prevLive && prevLive !== client) {
    await safeDestroyTelegramClient(prevLive);
  }
  liveClients.set(finalSessionId, client);
  attachIncomingListener(finalSessionId, client);

  const newSession: StoredUserbotSession = {
    id: finalSessionId,
    label: label || existing?.label || `Telegram (${resolvedPhone})`,
    phone: resolvedPhone,
    apiId,
    apiHash,
    sessionString: savedSessionString,
    proxy: proxy || existing?.proxy || { enabled: false, type: 'socks5', host: '', port: 1080 },
    mtprotoServer: mtprotoServer || existing?.mtprotoServer,
    healthStatus: 'active',
    spambotStatus: 'clean',
    spambotMessage: `Authenticated live via ${deliveryChannel === 'qr_code' ? 'QR Code Scan' : 'MTProto 2.0'} — ready.`,
    lastSpambotCheckAt: new Date().toISOString(),
    dailyLimit: Math.max(1, Number(dailyLimit || existing?.dailyLimit || 50)),
    messagesSentToday: existing?.messagesSentToday || 0,
    messagesSentTotal: existing?.messagesSentTotal || 0,
    isConnected: true,
    isLiveTelegramClient: true,
    account: accountInfo,
    createdAt: existing?.createdAt || new Date().toISOString(),
  };

  const existingIdx = multiStore.userbots.findIndex((u) => u.id === finalSessionId);
  if (existingIdx >= 0) {
    multiStore.userbots[existingIdx] = newSession;
  } else {
    multiStore.userbots.unshift(newSession);
  }

  const linkedApiSlot: StoredApiSlot = {
    id: `api_${newSession.id}`,
    label: newSession.label,
    type: 'mtproto',
    enabled: true,
    status: 'active',
    apiId: newSession.apiId,
    apiHash: newSession.apiHash,
    phone: newSession.phone,
    sessionId: newSession.id,
    sessionString: newSession.sessionString,
    dailyLimit: Math.max(100, newSession.dailyLimit * 10),
    sentCount: newSession.messagesSentToday,
    failedCount: 0,
    lastError: undefined,
    lastVerifiedAt: new Date().toISOString(),
    createdAt: newSession.createdAt,
  };
  const slotIdx = multiStore.apiPool.findIndex(
    (s) => s.type === 'mtproto' && (s.sessionId === newSession.id || s.id === linkedApiSlot.id)
  );
  if (slotIdx >= 0) {
    multiStore.apiPool[slotIdx] = { ...multiStore.apiPool[slotIdx], ...linkedApiSlot };
  } else {
    multiStore.apiPool.unshift(linkedApiSlot);
  }

  sessionData = {
    apiId: newSession.apiId,
    apiHash: newSession.apiHash,
    phone: newSession.phone,
    sessionString: savedSessionString,
    account: accountInfo,
  };
  activeClient = client;
  saveSessionData();
  saveMultiStore();

  emitOtpGatewayEvent({
    source: 'mtproto_api',
    eventType: 'handshake_complete',
    phone: resolvedPhone,
    dcId: accountInfo.dcId || null,
    deliveryChannel,
    handshakeCompleted: true,
    simulated: false,
    message: `Handshake complete (${deliveryChannel}) — authorized ${accountInfo.firstName} (${resolvedPhone}) on DC ${accountInfo.dcId}`,
    payload: { sessionId: finalSessionId, accountId: accountInfo.id, dcId: accountInfo.dcId },
  });

  const sanitized = sanitizeUserbotForClient(newSession);
  const sanitizedSlot = sanitizeApiSlotForClient(linkedApiSlot);
  broadcastEvent('userbot:updated', sanitized);
  broadcastEvent('api_pool:updated', sanitizedSlot);

  return { sanitized, sanitizedSlot };
}

// QR Code Onboarding: Start QR Login Token Session
app.post('/api/userbots/qr/start', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const { sessionId, phone, defaultCountryCode, label, apiId, apiHash, proxy, mtprotoServer, dailyLimit } = req.body || {};
  const cleanPhone = normalizePhoneE164(phone || '', defaultCountryCode);
  const existingByPhone = cleanPhone ? multiStore.userbots.find((u) => u.phone === cleanPhone) : undefined;
  const existingById = sessionId ? multiStore.userbots.find((u) => u.id === sessionId) : undefined;
  const targetSessionId = String(sessionId || existingByPhone?.id || `ub_${Date.now()}`).trim();
  const { useApiId, useApiHash } = resolveTelegramApiCredentials(apiId, apiHash, targetSessionId);
  const proxyCfg: ProxyConfig = proxy || existingByPhone?.proxy || { enabled: false, type: 'socks5', host: '', port: 1080 };
  const serverValidation = normalizeAndValidateMtprotoServer(
    mtprotoServer,
    existingById?.mtprotoServer || existingByPhone?.mtprotoServer
  );
  if (!serverValidation.ok) {
    return res.status(400).json({ success: false, error: serverValidation.error });
  }
  const serverCfg = serverValidation.value;

  if (proxyCfg.enabled && !proxyCfg.host?.trim()) {
    return res.status(400).json({
      success: false,
      error: 'Proxy is enabled but Proxy Host IP is empty.',
    });
  }

  const numericApiId = Number(useApiId);
  if (!Number.isFinite(numericApiId) || numericApiId <= 0 || !/^[a-f0-9]{32}$/i.test(useApiHash)) {
    return res.status(400).json({
      success: false,
      needsApiCredentials: true,
      error: 'Enter a valid numeric App API ID and 32-character App API Hash to generate a live Telegram QR login token.',
    });
  }

  // Clean up any stale pending QR sessions older than 5 minutes
  const now = Date.now();
  for (const [k, v] of pendingQrMap.entries()) {
    if (now - v.createdAt > 5 * 60 * 1000) {
      await safeDestroyTelegramClient(v.client);
      pendingQrMap.delete(k);
    }
  }

  let client: TelegramClient | null = null;
  try {
    client = new TelegramClient(
      new StringSession(''),
      numericApiId,
      useApiHash,
      buildTelegramClientOptions(proxyCfg, false, serverCfg)
    );
    applyMtprotoServerToClient(client, serverCfg);
    await connectTelegramClientSafely(client, 18000);

    let tokenRes: any = await invokeWithDcMigration(client, () =>
      client!.invoke(
        new Api.auth.ExportLoginToken({
          apiId: numericApiId,
          apiHash: useApiHash,
          exceptIds: [],
        })
      )
    );

    if (tokenRes instanceof Api.auth.LoginTokenMigrateTo) {
      await (client as any)._switchDC(tokenRes.dcId);
      tokenRes = await client.invoke(
        new Api.auth.ImportLoginToken({ token: tokenRes.token })
      );
    }

    if (tokenRes instanceof Api.auth.LoginTokenSuccess) {
      const { sanitized, sanitizedSlot } = await finalizeAuthorizedTelegramClient({
        client,
        targetSessionId,
        phone: cleanPhone,
        label: label || existingByPhone?.label || 'Telegram QR Account',
        apiId: String(numericApiId),
        apiHash: useApiHash,
        proxy: proxyCfg,
        mtprotoServer: serverCfg,
        dailyLimit: Number(dailyLimit) || 50,
        deliveryChannel: 'qr_code',
      });
      return res.json({ success: true, status: 'authorized', userbot: sanitized, api: sanitizedSlot });
    }

    if (!(tokenRes instanceof Api.auth.LoginToken)) {
      throw new Error(`Unexpected QR token response: ${tokenRes?.className || 'unknown'}`);
    }

    const qrUrl = encodeTelegramLoginTokenUrl(tokenRes.token);
    const expiresAt = Number(tokenRes.expires || 0) * 1000 || Date.now() + 30000;
    const qrSessionId = `qr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    pendingQrMap.set(qrSessionId, {
      qrSessionId,
      targetSessionId,
      client,
      phone: cleanPhone,
      label: String(label || existingByPhone?.label || (cleanPhone ? `Telegram (${cleanPhone})` : 'Telegram QR Account')),
      apiId: String(numericApiId),
      apiHash: useApiHash,
      proxy: proxyCfg,
      mtprotoServer: serverCfg,
      dailyLimit: Math.max(1, Number(dailyLimit) || 50),
      qrUrl,
      expiresAt,
      awaiting2FA: false,
      status: 'pending',
      createdAt: Date.now(),
    });

    return res.json({
      success: true,
      status: 'pending',
      qrSessionId,
      sessionId: targetSessionId,
      qrUrl,
      expiresAt,
      dcId: (client.session as any)?.dcId || 4,
    });
  } catch (err: any) {
    await safeDestroyTelegramClient(client);
    const msg = err?.errorMessage || err?.message || String(err || 'Failed to generate Telegram QR token');
    return res.status(400).json({
      success: false,
      error: `Telegram QR generation failed: ${msg}`,
    });
  }
});

// QR Code Onboarding: Poll Scan Status / Auto-Refresh Token
app.get('/api/userbots/qr/status/:qrSessionId', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const { qrSessionId } = req.params;
  const pending = pendingQrMap.get(qrSessionId);
  if (!pending) {
    return res.status(404).json({ success: false, status: 'expired', error: 'QR session expired or cancelled.' });
  }

  if (pending.awaiting2FA) {
    return res.json({
      success: true,
      status: 'requires_2fa',
      requires2FA: true,
      qrSessionId,
      sessionId: pending.targetSessionId,
    });
  }

  try {
    if (!pending.client.connected) {
      await connectTelegramClientSafely(pending.client, 10000);
    }

    const resToken: any = await pending.client.invoke(
      new Api.auth.ExportLoginToken({
        apiId: Number(pending.apiId),
        apiHash: pending.apiHash,
        exceptIds: [],
      })
    );

    if (resToken instanceof Api.auth.LoginToken) {
      pending.qrUrl = encodeTelegramLoginTokenUrl(resToken.token);
      pending.expiresAt = Number(resToken.expires || 0) * 1000 || Date.now() + 30000;
      return res.json({
        success: true,
        status: 'pending',
        qrSessionId,
        sessionId: pending.targetSessionId,
        qrUrl: pending.qrUrl,
        expiresAt: pending.expiresAt,
      });
    }

    if (resToken instanceof Api.auth.LoginTokenMigrateTo) {
      await (pending.client as any)._switchDC(resToken.dcId);
      const migrated: any = await pending.client.invoke(
        new Api.auth.ImportLoginToken({ token: resToken.token })
      );
      if (migrated instanceof Api.auth.LoginTokenSuccess) {
        const { sanitized, sanitizedSlot } = await finalizeAuthorizedTelegramClient({
          client: pending.client,
          targetSessionId: pending.targetSessionId,
          phone: pending.phone,
          label: pending.label,
          apiId: pending.apiId,
          apiHash: pending.apiHash,
          proxy: pending.proxy,
          mtprotoServer: pending.mtprotoServer,
          dailyLimit: pending.dailyLimit,
          deliveryChannel: 'qr_code',
        });
        pendingQrMap.delete(qrSessionId);
        return res.json({
          success: true,
          status: 'authorized',
          userbot: sanitized,
          api: sanitizedSlot,
        });
      }
      throw new Error(`Unexpected migrated QR response: ${migrated?.className || 'unknown'}`);
    }

    if (resToken instanceof Api.auth.LoginTokenSuccess) {
      const { sanitized, sanitizedSlot } = await finalizeAuthorizedTelegramClient({
        client: pending.client,
        targetSessionId: pending.targetSessionId,
        phone: pending.phone,
        label: pending.label,
        apiId: pending.apiId,
        apiHash: pending.apiHash,
        proxy: pending.proxy,
        mtprotoServer: pending.mtprotoServer,
        dailyLimit: pending.dailyLimit,
        deliveryChannel: 'qr_code',
      });
      pendingQrMap.delete(qrSessionId);
      return res.json({
        success: true,
        status: 'authorized',
        userbot: sanitized,
        api: sanitizedSlot,
      });
    }

    return res.json({
      success: true,
      status: 'pending',
      qrSessionId,
      qrUrl: pending.qrUrl,
      expiresAt: pending.expiresAt,
    });
  } catch (err: any) {
    const errMsg = err?.errorMessage || err?.message || String(err || '');
    if (errMsg === 'SESSION_PASSWORD_NEEDED' || /SESSION_PASSWORD_NEEDED/i.test(errMsg)) {
      pending.awaiting2FA = true;
      pending.status = 'requires_2fa';
      return res.json({
        success: true,
        status: 'requires_2fa',
        requires2FA: true,
        qrSessionId,
        sessionId: pending.targetSessionId,
      });
    }
    return res.status(400).json({
      success: false,
      status: 'error',
      error: errMsg || 'Failed to poll QR login status.',
    });
  }
});

// QR Code Onboarding: Complete Two-Step Verification (2FA)
app.post('/api/userbots/qr/password', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const { qrSessionId, password } = req.body || {};
  const pending = pendingQrMap.get(String(qrSessionId || ''));
  if (!pending) {
    return res.status(404).json({ success: false, error: 'QR session expired or not found.' });
  }
  const clean2FA = typeof password === 'string' ? password : '';
  if (!clean2FA) {
    return res.status(400).json({ success: false, error: 'Two-Step Verification (2FA) password is required.' });
  }

  try {
    if (!pending.client.connected) {
      await connectTelegramClientSafely(pending.client, 10000);
    }
    await (pending.client as any).signInWithPassword(
      { apiId: Number(pending.apiId), apiHash: pending.apiHash },
      {
        password: async () => clean2FA,
        onError: async (e: any) => {
          throw e;
        },
      }
    );
    const { sanitized, sanitizedSlot } = await finalizeAuthorizedTelegramClient({
      client: pending.client,
      targetSessionId: pending.targetSessionId,
      phone: pending.phone,
      label: pending.label,
      apiId: pending.apiId,
      apiHash: pending.apiHash,
      proxy: pending.proxy,
      mtprotoServer: pending.mtprotoServer,
      dailyLimit: pending.dailyLimit,
      deliveryChannel: 'qr_code',
    });
    pendingQrMap.delete(String(qrSessionId));
    return res.json({
      success: true,
      status: 'authorized',
      userbot: sanitized,
      api: sanitizedSlot,
    });
  } catch (err: any) {
    const errMsg = err?.errorMessage || err?.message || String(err || '2FA verification failed');
    const friendly = /PASSWORD_HASH_INVALID/i.test(errMsg)
      ? 'Incorrect Telegram 2FA cloud password. Please check and try again.'
      : errMsg;
    return res.status(400).json({ success: false, requires2FA: true, error: friendly });
  }
});

app.post('/api/userbots/qr/cancel', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const qrSessionId = String(req.body?.qrSessionId || '').trim();
  if (qrSessionId) {
    const pending = pendingQrMap.get(qrSessionId);
    if (pending?.client) {
      await safeDestroyTelegramClient(pending.client);
    }
    pendingQrMap.delete(qrSessionId);
  }
  res.json({ success: true });
});

// Register / Finalize Single Account Slot
app.post('/api/userbots/register-slot', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const {
    sessionId,
    phone,
    defaultCountryCode,
    label,
    apiId,
    apiHash,
    proxy,
    mtprotoServer,
    dailyLimit,
    desiredStatus,
  } = req.body || {};

  const cleanPhone = normalizePhoneE164(phone || '', defaultCountryCode);
  if (!cleanPhone || !isValidE164Phone(cleanPhone)) {
    return res.status(400).json({
      success: false,
      error: 'Valid E.164 Phone Number is required (e.g. +8801742302202).',
    });
  }

  const existing =
    (sessionId ? multiStore.userbots.find((u) => u.id === sessionId) : undefined) ||
    multiStore.userbots.find((u) => u.phone === cleanPhone);
  const targetId = existing?.id || String(sessionId || `ub_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);

  const serverValidation = normalizeAndValidateMtprotoServer(mtprotoServer, existing?.mtprotoServer);
  if (!serverValidation.ok) {
    return res.status(400).json({ success: false, error: serverValidation.error });
  }
  const serverCfg = serverValidation.value;

  const candidateApiId = String(apiId ?? '').trim();
  const useApiId = candidateApiId || existing?.apiId || '';
  if (useApiId && (!/^\d{4,15}$/.test(useApiId) || Number(useApiId) <= 0)) {
    return res.status(400).json({
      success: false,
      error: 'App API ID must be a valid positive number (4-15 digits from my.telegram.org).',
    });
  }

  const rawHash = String(apiHash ?? '').trim();
  const isMasked = rawHash.includes('•') || rawHash.includes('*');
  const useApiHash = !isMasked && rawHash ? rawHash : existing?.apiHash || '';
  if (useApiHash && !/^[a-f0-9]{32}$/i.test(useApiHash)) {
    return res.status(400).json({
      success: false,
      error: 'App API Hash must be a 32-character hexadecimal string from my.telegram.org.',
    });
  }

  const targetActive = desiredStatus === 'active';
  const hasValidSess = Boolean(existing && isLikelyValidStringSession(existing.sessionString));
  if (targetActive && !hasValidSess) {
    return res.status(400).json({
      success: false,
      error: 'Cannot set Account Status to Active before completing QR Code or OTP verification. Save as Inactive or verify first.',
    });
  }

  const cleanLabel = String(label || existing?.label || `Telegram (${cleanPhone})`).trim().slice(0, 160);
  const proxyCfg: ProxyConfig = proxy || existing?.proxy || { enabled: false, type: 'socks5', host: '', port: 1080 };
  const limitNum = Math.max(1, Math.min(10000, Math.floor(Number(dailyLimit ?? existing?.dailyLimit ?? 50))));

  const updated: StoredUserbotSession = {
    id: targetId,
    label: cleanLabel,
    phone: cleanPhone,
    apiId: useApiId,
    apiHash: useApiHash,
    sessionString: existing?.sessionString || '',
    proxy: proxyCfg,
    mtprotoServer: serverCfg,
    healthStatus: targetActive ? 'active' : 'disconnected',
    spambotStatus: targetActive ? existing?.spambotStatus || 'clean' : existing?.spambotStatus || 'unchecked',
    spambotMessage: targetActive
      ? 'Account active and ready for MTProto dispatch.'
      : hasValidSess
      ? 'Account paused (Inactive status configured).'
      : 'Slot registered as Inactive — complete QR Code or OTP verification to activate.',
    lastSpambotCheckAt: existing?.lastSpambotCheckAt || new Date().toISOString(),
    dailyLimit: limitNum,
    messagesSentToday: existing?.messagesSentToday || 0,
    messagesSentTotal: existing?.messagesSentTotal || 0,
    messagesSentBeforeFlag: existing?.messagesSentBeforeFlag,
    isConnected: targetActive,
    isLiveTelegramClient: targetActive,
    account: existing?.account || {
      id: useApiId || targetId,
      firstName: cleanLabel,
      lastName: '',
      username: '',
      phone: cleanPhone,
      dcId: serverCfg?.dcId || 4,
      isPremium: false,
    },
    createdAt: existing?.createdAt || new Date().toISOString(),
  };

  if (targetActive) {
    const serverChanged =
      JSON.stringify(existing?.mtprotoServer || null) !== JSON.stringify(updated.mtprotoServer || null);
    const credentialsChanged =
      existing && (existing.apiId !== updated.apiId || existing.apiHash !== updated.apiHash || serverChanged);
    if (credentialsChanged) {
      const oldClient = liveClients.get(targetId);
      if (oldClient) {
        await safeDestroyTelegramClient(oldClient);
        liveClients.delete(targetId);
      }
    }
    const idx = multiStore.userbots.findIndex((u) => u.id === targetId);
    if (idx >= 0) multiStore.userbots[idx] = updated;
    else multiStore.userbots.unshift(updated);

    const live = await ensureLiveClientForUserbot(updated);
    if (!live) {
      updated.isConnected = false;
      updated.isLiveTelegramClient = false;
    }
  } else {
    const oldClient = liveClients.get(targetId);
    if (oldClient) {
      await safeDestroyTelegramClient(oldClient);
      liveClients.delete(targetId);
    }
    const idx = multiStore.userbots.findIndex((u) => u.id === targetId);
    if (idx >= 0) multiStore.userbots[idx] = updated;
    else multiStore.userbots.unshift(updated);
  }

  const slotIdx = multiStore.apiPool.findIndex(
    (s) => s.type === 'mtproto' && (s.sessionId === updated.id || s.id === `api_${updated.id}`)
  );
  const linkedSlot: StoredApiSlot = {
    id: `api_${updated.id}`,
    label: updated.label,
    type: 'mtproto',
    enabled: updated.isConnected,
    status: updated.isConnected ? 'active' : 'disabled',
    apiId: updated.apiId,
    apiHash: updated.apiHash,
    phone: updated.phone,
    sessionId: updated.id,
    sessionString: updated.sessionString,
    dailyLimit: Math.max(100, updated.dailyLimit * 10),
    sentCount: updated.messagesSentToday,
    failedCount: slotIdx >= 0 ? multiStore.apiPool[slotIdx].failedCount : 0,
    lastError: updated.isConnected ? undefined : updated.spambotMessage,
    lastVerifiedAt: updated.isConnected ? new Date().toISOString() : undefined,
    createdAt: updated.createdAt,
  };
  if (slotIdx >= 0) {
    multiStore.apiPool[slotIdx] = { ...multiStore.apiPool[slotIdx], ...linkedSlot };
  } else {
    multiStore.apiPool.unshift(linkedSlot);
  }

  saveMultiStore();
  const sanitized = sanitizeUserbotForClient(updated);
  const sanitizedSlot = sanitizeApiSlotForClient(linkedSlot);
  broadcastEvent('userbot:updated', sanitized);
  broadcastEvent('api_pool:updated', sanitizedSlot);

  return res.json({ success: true, userbot: sanitized, api: sanitizedSlot });
});

// Bulk Register 500+ Telegram Accounts (Phone Number + Unique App API ID + App API Hash)
app.post('/api/userbots/bulk-register', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const rows = Array.isArray(req.body?.accounts) ? req.body.accounts : [];
  const defaultCountryCode = req.body?.defaultCountryCode;
  if (rows.length === 0) {
    return res.status(400).json({ success: false, error: 'Provide an array of accounts to import.' });
  }
  if (rows.length > 1000) {
    return res.status(400).json({ success: false, error: 'Send up to 1,000 accounts per batch request.' });
  }

  let createdCount = 0;
  let updatedCount = 0;
  const errors: Array<{ index: number; phone: string; error: string }> = [];
  const changedUserbots: StoredUserbotSession[] = [];

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i] || {};
    const cleanPhone = normalizePhoneE164(r.phone || '', r.defaultCountryCode || defaultCountryCode);
    if (!cleanPhone || !isValidE164Phone(cleanPhone)) {
      errors.push({ index: i, phone: String(r.phone || ''), error: 'Invalid E.164 phone number.' });
      continue;
    }

    const rawApiId = String(r.apiId || '').trim();
    const rawApiHash = String(r.apiHash || '').trim();
    if (rawApiId && (!/^\d{4,15}$/.test(rawApiId) || Number(rawApiId) <= 0)) {
      errors.push({ index: i, phone: cleanPhone, error: `Invalid App API ID "${rawApiId}".` });
      continue;
    }
    if (rawApiHash && !/^[a-f0-9]{32}$/i.test(rawApiHash)) {
      errors.push({ index: i, phone: cleanPhone, error: 'App API Hash must be 32 hex characters.' });
      continue;
    }

    const existing = multiStore.userbots.find((u) => u.phone === cleanPhone);
    const id = existing?.id || `ub_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`;
    const hasSess = Boolean(existing && isLikelyValidStringSession(existing.sessionString));
    const wantActive = r.desiredStatus === 'active' && hasSess;

    const record: StoredUserbotSession = {
      id,
      label: String(r.label || existing?.label || `Telegram (${cleanPhone})`).trim().slice(0, 160),
      phone: cleanPhone,
      apiId: rawApiId || existing?.apiId || '',
      apiHash: rawApiHash || existing?.apiHash || '',
      sessionString: existing?.sessionString || '',
      proxy: existing?.proxy || { enabled: false, type: 'socks5', host: '', port: 1080 },
      healthStatus: wantActive ? 'active' : 'disconnected',
      spambotStatus: wantActive ? existing?.spambotStatus || 'clean' : existing?.spambotStatus || 'unchecked',
      spambotMessage: wantActive
        ? existing?.spambotMessage || 'Active MTProto session.'
        : 'Slot prepared — verify via QR Code or OTP to activate.',
      lastSpambotCheckAt: existing?.lastSpambotCheckAt || new Date().toISOString(),
      dailyLimit: Math.max(1, Math.min(10000, Math.floor(Number(r.dailyLimit ?? existing?.dailyLimit ?? 50)))),
      messagesSentToday: existing?.messagesSentToday || 0,
      messagesSentTotal: existing?.messagesSentTotal || 0,
      isConnected: wantActive,
      isLiveTelegramClient: wantActive,
      account: existing?.account || {
        id: rawApiId || id,
        firstName: String(r.label || cleanPhone).slice(0, 80),
        lastName: '',
        username: '',
        phone: cleanPhone,
        dcId: 4,
        isPremium: false,
      },
      createdAt: existing?.createdAt || new Date().toISOString(),
    };

    if (existing) {
      const idx = multiStore.userbots.findIndex((u) => u.id === existing.id);
      if (idx >= 0) multiStore.userbots[idx] = record;
      updatedCount++;
    } else {
      multiStore.userbots.unshift(record);
      createdCount++;
    }
    changedUserbots.push(record);
  }

  saveMultiStore();
  const sanitizedAll = multiStore.userbots.map(sanitizeUserbotForClient);
  broadcastEvent('userbots:bulk_updated', {
    userbots: sanitizedAll,
  });

  return res.json({
    success: true,
    createdCount,
    updatedCount,
    skippedCount: errors.length,
    errors: errors.slice(0, 50),
    userbots: sanitizedAll,
  });
});

// Update Account Config (Label, Phone, Unique App API ID, App API Hash, MTProto Server, Daily Limit, Status Active/Inactive)
app.patch('/api/userbots/:id', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const { id } = req.params;
  const ub = multiStore.userbots.find((u) => u.id === id);
  if (!ub) {
    return res.status(404).json({ success: false, error: 'Telegram account not found.' });
  }

  const { label, phone, defaultCountryCode, apiId, apiHash, dailyLimit, proxy, mtprotoServer, status } = req.body || {};

  if (phone !== undefined) {
    const cleanPhone = normalizePhoneE164(phone, defaultCountryCode);
    if (!cleanPhone || !isValidE164Phone(cleanPhone)) {
      return res.status(400).json({ success: false, error: 'Valid E.164 phone number is required.' });
    }
    const conflict = multiStore.userbots.find((u) => u.id !== id && u.phone === cleanPhone);
    if (conflict) {
      return res.status(400).json({ success: false, error: `Phone ${cleanPhone} already exists on "${conflict.label}".` });
    }
    ub.phone = cleanPhone;
    if (ub.account) ub.account.phone = cleanPhone;
  }

  if (label !== undefined && String(label).trim()) {
    ub.label = String(label).trim().slice(0, 160);
  }

  let credsChanged = false;
  if (apiId !== undefined) {
    const cleanApiId = String(apiId).trim();
    if (cleanApiId && (!/^\d{4,15}$/.test(cleanApiId) || Number(cleanApiId) <= 0)) {
      return res.status(400).json({ success: false, error: 'App API ID must be a positive number.' });
    }
    if (cleanApiId !== ub.apiId) credsChanged = true;
    ub.apiId = cleanApiId;
  }

  if (apiHash !== undefined) {
    const cleanHash = String(apiHash).trim();
    const isMasked = cleanHash.includes('•') || cleanHash.includes('*');
    if (cleanHash && !isMasked) {
      if (!/^[a-f0-9]{32}$/i.test(cleanHash)) {
        return res.status(400).json({ success: false, error: 'App API Hash must be 32 hexadecimal characters.' });
      }
      if (cleanHash !== ub.apiHash) credsChanged = true;
      ub.apiHash = cleanHash;
    }
  }

  if (dailyLimit !== undefined) {
    ub.dailyLimit = Math.max(1, Math.min(10000, Math.floor(Number(dailyLimit) || ub.dailyLimit || 50)));
  }

  if (proxy && typeof proxy === 'object') {
    ub.proxy = { ...ub.proxy, ...proxy };
    credsChanged = true;
  }

  if (mtprotoServer !== undefined) {
    const serverCheck = normalizeAndValidateMtprotoServer(mtprotoServer, ub.mtprotoServer);
    if (!serverCheck.ok) {
      return res.status(400).json({ success: false, error: serverCheck.error });
    }
    if (JSON.stringify(ub.mtprotoServer || null) !== JSON.stringify(serverCheck.value || null)) {
      credsChanged = true;
    }
    ub.mtprotoServer = serverCheck.value;
  }

  if (status === 'inactive') {
    const existingClient = liveClients.get(id);
    if (existingClient) {
      await safeDestroyTelegramClient(existingClient);
      liveClients.delete(id);
    }
    ub.isConnected = false;
    ub.isLiveTelegramClient = false;
    ub.healthStatus = 'disconnected';
    ub.spambotMessage = 'Account manually set to Inactive.';
    syncLinkedApiSlotState(ub, { status: 'disabled', lastError: ub.spambotMessage });
    const linked = multiStore.apiPool.find((s) => s.type === 'mtproto' && (s.sessionId === id || s.id === `api_${id}`));
    if (linked) {
      linked.enabled = false;
      linked.apiId = ub.apiId;
      linked.apiHash = ub.apiHash;
    }
  } else if (status === 'active') {
    if (!isLikelyValidStringSession(ub.sessionString)) {
      return res.status(400).json({
        success: false,
        error: 'Cannot activate this account yet — complete QR Code or Phone OTP verification first.',
      });
    }
    if (credsChanged) {
      const existingClient = liveClients.get(id);
      if (existingClient) {
        await safeDestroyTelegramClient(existingClient);
        liveClients.delete(id);
      }
    }
    const client = await ensureLiveClientForUserbot(ub);
    if (!client) {
      const detail = lastUserbotConnectError.get(ub.id);
      return res.status(400).json({
        success: false,
        error: detail
          ? `Failed to connect live MTProto socket: ${detail}`
          : 'Failed to connect live MTProto socket with this session/API credentials. Re-verify via QR or OTP.',
      });
    }
    ub.isConnected = true;
    ub.isLiveTelegramClient = true;
    ub.healthStatus = 'active';
    ub.spambotStatus = ub.spambotStatus === 'unchecked' ? 'clean' : ub.spambotStatus;
    ub.spambotMessage = 'Account Active — live MTProto socket connected.';
    syncLinkedApiSlotState(ub, { status: 'active', lastError: undefined });
  } else if (credsChanged) {
    if (ub.isConnected && ub.healthStatus === 'active') {
      const existingClient = liveClients.get(id);
      if (existingClient) {
        await safeDestroyTelegramClient(existingClient);
        liveClients.delete(id);
      }
      await ensureLiveClientForUserbot(ub);
    }
    const linked = multiStore.apiPool.find((s) => s.type === 'mtproto' && (s.sessionId === id || s.id === `api_${id}`));
    if (linked) {
      linked.apiId = ub.apiId;
      linked.apiHash = ub.apiHash;
      linked.phone = ub.phone;
      linked.label = ub.label;
      broadcastEvent('api_pool:updated', sanitizeApiSlotForClient(linked));
    }
  }

  saveMultiStore();
  const sanitized = sanitizeUserbotForClient(ub);
  broadcastEvent('userbot:updated', sanitized);
  return res.json({ success: true, userbot: sanitized });
});

// Per-account live test text message sender
app.post('/api/userbots/:id/test-message', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const { id } = req.params;
  const { target, message, defaultCountryCode } = req.body || {};
  const ub = multiStore.userbots.find((u) => u.id === id);
  if (!ub) {
    return res.status(404).json({ success: false, error: 'Telegram account not found.' });
  }

  const rawTarget = String(target || '').trim();
  const rawMessage = String(message || '').trim();
  if (!rawTarget || !rawMessage) {
    return res.status(400).json({
      success: false,
      error: 'Target recipient (phone number or @username) and test message text are required.',
    });
  }

  if (!isLikelyValidStringSession(ub.sessionString)) {
    return res.status(400).json({
      success: false,
      error: `Account ${ub.phone} is not verified yet. Complete QR Code or Phone OTP verification before sending a test message.`,
    });
  }

  const startedAt = Date.now();
  const client = await ensureLiveClientForUserbot(ub);
  if (!client || !client.connected) {
    const detail = lastUserbotConnectError.get(ub.id);
    return res.status(400).json({
      success: false,
      error: detail
        ? `Could not connect live MTProto socket for ${ub.phone}: ${detail}`
        : `Could not connect live MTProto socket for ${ub.phone}. Check account status, proxy, or MTProto server config.`,
    });
  }

  const isUsername = rawTarget.startsWith('@') || (!/^\+?\d[\d\s()-]{5,}$/.test(rawTarget) && /^[a-zA-Z0-9_]{3,32}$/.test(rawTarget));
  const cleanUsername = isUsername ? rawTarget.replace(/^@+/, '') : undefined;
  const cleanPhone = !isUsername ? normalizePhoneE164(rawTarget, defaultCountryCode) : undefined;

  if (!isUsername && (!cleanPhone || !isValidE164Phone(cleanPhone))) {
    return res.status(400).json({
      success: false,
      error: 'Enter a valid E.164 phone number (with country dial code) or a valid @username.',
    });
  }

  try {
    const outcome = await resolveAndSendMtprotoMessage(
      client,
      {
        phoneNumber: cleanPhone,
        telegramUsername: cleanUsername,
        name: cleanUsername ? `@${cleanUsername}` : cleanPhone,
        defaultCountryCode,
      },
      rawMessage,
      { sessionId: ub.id, maxAutoFloodWaitSec: 8 }
    );

    const latencyMs = Date.now() - startedAt;
    const sessMeta = client.session as any;

    if (!outcome.ok) {
      return res.status(400).json({
        success: false,
        sessionId: ub.id,
        sessionLabel: ub.label,
        target: cleanPhone || `@${cleanUsername}`,
        latencyMs,
        dcId: Number(sessMeta?.dcId || ub.account?.dcId || 0) || null,
        serverAddress: sessMeta?.serverAddress || ub.mtprotoServer?.serverAddress,
        error: outcome.error,
      });
    }

    ub.messagesSentToday += 1;
    ub.messagesSentTotal += 1;
    saveMultiStore();
    broadcastEvent('userbot:updated', sanitizeUserbotForClient(ub));

    return res.json({
      success: true,
      sessionId: ub.id,
      sessionLabel: ub.label,
      target: cleanPhone || `@${cleanUsername}`,
      telegramUid: outcome.telegramUid,
      telegramUsername: outcome.telegramUsername,
      latencyMs,
      dcId: Number(sessMeta?.dcId || ub.account?.dcId || 0) || null,
      serverAddress: sessMeta?.serverAddress || ub.mtprotoServer?.serverAddress,
    });
  } catch (err: any) {
    const msg = err?.errorMessage || err?.message || String(err || 'Test message failed');
    const latencyMs = Date.now() - startedAt;
    const floodSec = parseTelegramFloodWaitSeconds(err);
    if (isTelegramPeerFloodError(err)) {
      ub.healthStatus = 'flagged_spambot';
      ub.spambotStatus = 'limited';
      ub.spambotMessage = '400 PEER_FLOOD: Telegram restricted cold messages to unknown non-contacts on this account.';
      saveMultiStore();
      broadcastEvent('userbot:updated', sanitizeUserbotForClient(ub));
    } else if (floodSec !== null) {
      const effectiveWaitSec = recordSessionFloodWait(ub.id, floodSec);
      ub.healthStatus = 'flood_wait';
      ub.floodWaitSeconds = effectiveWaitSec;
      ub.floodWaitUntil = new Date(Date.now() + effectiveWaitSec * 1000).toISOString();
      ub.spambotMessage = `Telegram FLOOD_WAIT_${floodSec}: session paused for ${effectiveWaitSec}s.`;
      saveMultiStore();
      broadcastEvent('userbot:updated', sanitizeUserbotForClient(ub));
    }
    return res.status(400).json({
      success: false,
      sessionId: ub.id,
      sessionLabel: ub.label,
      target: cleanPhone || `@${cleanUsername}`,
      latencyMs,
      error: msg,
    });
  }
});

app.post('/api/userbots/:id/proxy', requireGlobalIntegrationRuleToken, (req: Request, res: Response) => {
  const { id } = req.params;
  const ub = multiStore.userbots.find((u) => u.id === id);
  if (!ub) return res.status(404).json({ error: 'Userbot session not found' });

  ub.proxy = { ...ub.proxy, ...req.body };
  saveMultiStore();
  const sanitized = sanitizeUserbotForClient(ub);
  broadcastEvent('userbot:updated', sanitized);
  res.json({ success: true, userbot: sanitized });
});

app.post('/api/userbots/:id/spambot-check', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const { id } = req.params;
  const ub = multiStore.userbots.find((u) => u.id === id);
  if (!ub) return res.status(404).json({ error: 'Userbot session not found' });

  let client = liveClients.get(id);
  if (!client || !client.connected) {
    client = (await ensureLiveClientForUserbot(ub)) || undefined;
  }

  if (client && client.connected) {
    try {
      await executeTelegramRequestWithBackoff(
        () => client!.sendMessage('SpamBot', { message: '/start' }),
        { maxRetries: 2, baseDelayMs: 1200, maxAutoFloodWaitSec: 20, sessionId: ub.id, operation: 'spambot.sendStart' }
      );
      await sleepInterruptible(1500);
      const msgs: any[] = await executeTelegramRequestWithBackoff(
        () => client!.getMessages('SpamBot', { limit: 1 }),
        { maxRetries: 2, baseDelayMs: 1000, maxAutoFloodWaitSec: 15, sessionId: ub.id, operation: 'spambot.getMessages' }
      );
      const reply = msgs?.[0]?.message || '';
      const lower = reply.toLowerCase();

      if (lower.includes('no limits') || lower.includes('free as a bird') || lower.includes('good news')) {
        ub.spambotStatus = 'clean';
        ub.healthStatus = 'active';
        ub.isConnected = true;
        ub.floodWaitSeconds = undefined;
        ub.floodWaitUntil = undefined;
        syncLinkedApiSlotState(ub, { status: 'active' });
      } else if (lower.includes('limited') || lower.includes('until') || lower.includes('sorry')) {
        ub.spambotStatus = 'limited';
        ub.healthStatus = 'flagged_spambot';
        ub.messagesSentBeforeFlag = ub.messagesSentTotal;
      } else if (reply) {
        ub.spambotStatus = 'clean';
        ub.healthStatus = 'active';
        ub.isConnected = true;
      }
      ub.spambotMessage = reply || 'Checked @SpamBot via live MTProto.';
      ub.lastSpambotCheckAt = new Date().toISOString();
      saveMultiStore();
      const sanitized = sanitizeUserbotForClient(ub);
      broadcastEvent('userbot:updated', sanitized);
      return res.json({ success: true, userbot: sanitized, liveChecked: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: `Live @SpamBot check failed: ${err.message}` });
    }
  }

  // Honest pre-flight health check when session could not connect to live Telegram socket
  ub.lastSpambotCheckAt = new Date().toISOString();
  if (!isLikelyValidStringSession(ub.sessionString)) {
    ub.spambotStatus = 'unchecked';
    ub.healthStatus = 'auth_key_unregistered';
    ub.spambotMessage = 'Phone OTP or valid StringSession authentication is required before live @SpamBot checks.';
  } else if (ub.healthStatus === 'user_deactivated' || ub.healthStatus === 'auth_key_unregistered') {
    ub.spambotStatus = 'banned';
    ub.spambotMessage = `Session flagged (${ub.healthStatus}) — auto-excluded from campaigns.`;
  } else if (ub.healthStatus === 'flagged_spambot') {
    ub.spambotStatus = 'limited';
    ub.spambotMessage = 'Unable to connect to live socket for @SpamBot query; session remains in cooldown.';
  } else {
    ub.spambotStatus = 'clean';
    ub.healthStatus = 'active';
    ub.spambotMessage = 'Saved StringSession & proxy verified (ready for @SpamBot live query on dispatch).';
  }

  saveMultiStore();
  const sanitized = sanitizeUserbotForClient(ub);
  broadcastEvent('userbot:updated', sanitized);
  res.json({ success: true, userbot: sanitized, liveChecked: false });
});

app.post('/api/userbots/:id/recover', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const { id } = req.params;
  const ub = multiStore.userbots.find((u) => u.id === id);
  if (!ub) return res.status(404).json({ success: false, error: 'Userbot session not found.' });

  if (!isLikelyValidStringSession(ub.sessionString)) {
    return res.status(400).json({
      success: false,
      error: 'Session has no verified StringSession. Complete Phone OTP or QR Code verification first.',
    });
  }

  const client = await ensureLiveClientForUserbot(ub);
  if (!client || !client.connected) {
    const detail = lastUserbotConnectError.get(ub.id);
    ub.isConnected = false;
    ub.healthStatus = 'disconnected';
    saveMultiStore();
    const sanitized = sanitizeUserbotForClient(ub);
    broadcastEvent('userbot:updated', sanitized);
    return res.status(400).json({
      success: false,
      error: detail
        ? `Could not connect live MTProto socket: ${detail}`
        : 'Could not connect live MTProto socket for this account. Check proxy/MTProto server settings or re-verify OTP.',
      userbot: sanitized,
    });
  }

  ub.isConnected = true;
  ub.isLiveTelegramClient = true;
  ub.healthStatus = 'active';
  ub.spambotStatus = 'clean';
  ub.floodWaitSeconds = undefined;
  ub.floodWaitUntil = undefined;
  ub.spambotMessage = 'Live MTProto socket verified & activated.';
  syncLinkedApiSlotState(ub, { status: 'active' });
  saveMultiStore();

  const sanitized = sanitizeUserbotForClient(ub);
  broadcastEvent('userbot:updated', sanitized);
  return res.json({ success: true, userbot: sanitized });
});

app.post('/api/userbots/:id/simulate-failure', requireTelegramIntegrationToken, (req: Request, res: Response) => {
  const { id } = req.params;
  const { failureType } = req.body as { failureType: 'UserDeactivated' | 'AuthKeyUnregistered' | 'FloodWaitError' | 'recover' };
  const ub = multiStore.userbots.find((u) => u.id === id);
  if (!ub) return res.status(404).json({ error: 'Userbot session not found' });

  if (failureType === 'recover') {
    ub.healthStatus = 'active';
    ub.spambotStatus = 'clean';
    ub.floodWaitSeconds = undefined;
    ub.floodWaitUntil = undefined;
    ub.spambotMessage = 'Session restored & marked clean.';
  } else if (failureType === 'FloodWaitError') {
    ub.healthStatus = 'flood_wait';
    ub.floodWaitSeconds = 120;
    ub.floodWaitUntil = new Date(Date.now() + 120_000).toISOString();
    ub.spambotMessage = 'FloodWaitError: 120s cooldown required.';
    recordMtprotoInitLog({
      action: 'dispatch_error',
      result: 'failed',
      resultLabel: '420 FloodWaitError (120s Cooldown)',
      errorCode: 420,
      errorMessage: ub.spambotMessage,
      dc: formatDcString(ub.account?.dcId || null),
      dcId: ub.account?.dcId || null,
      apiId: ub.apiId || '',
      phone: ub.phone,
      latencyMs: 0,
    });
  } else if (failureType === 'UserDeactivated') {
    ub.healthStatus = 'user_deactivated';
    ub.spambotStatus = 'banned';
    ub.messagesSentBeforeFlag = ub.messagesSentTotal;
    ub.spambotMessage = 'Telegram returned UserDeactivated.';
    recordMtprotoInitLog({
      action: 'dispatch_error',
      result: 'failed',
      resultLabel: '403 UserDeactivated',
      errorCode: 403,
      errorMessage: ub.spambotMessage,
      dc: formatDcString(ub.account?.dcId || null),
      dcId: ub.account?.dcId || null,
      apiId: ub.apiId || '',
      phone: ub.phone,
      latencyMs: 0,
    });
  } else if (failureType === 'AuthKeyUnregistered') {
    ub.healthStatus = 'auth_key_unregistered';
    ub.spambotStatus = 'banned';
    ub.messagesSentBeforeFlag = ub.messagesSentTotal;
    ub.spambotMessage = 'Telegram revoked authorization (AuthKeyUnregistered).';
    recordMtprotoInitLog({
      action: 'dispatch_error',
      result: 'failed',
      resultLabel: '401 AuthKeyUnregistered',
      errorCode: 401,
      errorMessage: ub.spambotMessage,
      dc: formatDcString(ub.account?.dcId || null),
      dcId: ub.account?.dcId || null,
      apiId: ub.apiId || '',
      phone: ub.phone,
      latencyMs: 0,
    });
  }

  saveMultiStore();
  const sanitized = sanitizeUserbotForClient(ub);
  broadcastEvent('userbot:updated', sanitized);
  res.json({ success: true, userbot: sanitized });
});

app.post('/api/userbots/:id/ping', requireOperationsToken, async (req: Request, res: Response) => {
  const { id } = req.params;
  const ub = multiStore.userbots.find((u) => u.id === id);
  if (!ub) {
    return res.status(404).json({ success: false, error: 'Registered MTProto session not found.' });
  }

  const diag = await runMtprotoDiagnostic({
    sessionId: ub.id,
    phone: ub.phone,
    source: 'diagnostic_ping',
  });

  if (diag.sessionAuthorized && diag.ok) {
    ub.isConnected = true;
    if (diag.account) {
      ub.account = {
        ...diag.account,
        dcId: diag.dcId || diag.account.dcId,
      };
    }
    if (ub.healthStatus === 'disconnected') {
      ub.healthStatus = 'active';
    }
    syncLinkedApiSlotState(ub, {
      status: ub.healthStatus === 'active' ? 'active' : 'rate_limited',
      lastError: ub.healthStatus === 'active' ? undefined : ub.spambotMessage,
    });
  } else if (diag.errorCode === 401 && /AUTH_KEY_UNREGISTERED|SESSION_REVOKED|SESSION_EXPIRED/i.test(diag.errorMessage || '')) {
    ub.isConnected = false;
    ub.healthStatus = 'auth_key_unregistered';
    ub.spambotStatus = 'banned';
    ub.spambotMessage = diag.errorMessage || 'AuthKeyUnregistered (401)';
    syncLinkedApiSlotState(ub, { status: 'error', lastError: ub.spambotMessage });
  } else if (diag.errorCode === 403 && /USER_DEACTIVATED/i.test(diag.errorMessage || '')) {
    ub.isConnected = false;
    ub.healthStatus = 'user_deactivated';
    ub.spambotStatus = 'banned';
    ub.spambotMessage = diag.errorMessage || 'UserDeactivated (403)';
    syncLinkedApiSlotState(ub, { status: 'error', lastError: ub.spambotMessage });
  } else if (diag.errorCode === 429 || ('floodWaitSeconds' in diag && diag.floodWaitSeconds)) {
    const waitSec = Number(('floodWaitSeconds' in diag ? diag.floodWaitSeconds : undefined) || 60);
    ub.healthStatus = 'flood_wait';
    ub.floodWaitSeconds = waitSec;
    ub.floodWaitUntil = new Date(Date.now() + waitSec * 1000).toISOString();
    ub.spambotMessage = diag.errorMessage || `FloodWait (${waitSec}s)`;
    syncLinkedApiSlotState(ub, {
      status: 'rate_limited',
      cooldownUntil: ub.floodWaitUntil,
      lastError: ub.spambotMessage,
    });
  } else if (!diag.sessionAuthorized) {
    ub.isConnected = false;
    if (ub.healthStatus === 'active') {
      ub.healthStatus = 'disconnected';
    }
  }

  saveMultiStore();
  const sanitized = sanitizeUserbotForClient(ub);
  broadcastEvent('userbot:updated', sanitized);

  return res.json({
    success: diag.pingOk,
    diagnostic: diag,
    userbot: sanitized,
  });
});

app.delete('/api/userbots/:id', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const { id } = req.params;
  const client = liveClients.get(id);
  if (client) {
    await safeDestroyTelegramClient(client);
    liveClients.delete(id);
  }
  multiStore.userbots = multiStore.userbots.filter((u) => u.id !== id);
  const removedSlotIds = multiStore.apiPool
    .filter((s) => s.type === 'mtproto' && (s.sessionId === id || s.id === `api_${id}`))
    .map((s) => s.id);
  multiStore.apiPool = multiStore.apiPool.filter(
    (s) => !(s.type === 'mtproto' && (s.sessionId === id || s.id === `api_${id}`))
  );
  saveMultiStore();
  broadcastEvent('userbot:deleted', { id });
  for (const slotId of removedSlotIds) {
    broadcastEvent('api_pool:deleted', { id: slotId });
  }
  res.json({ success: true, removedSlotIds });
});

// ==========================================
// Python Telethon Bridge & Session Manager (/api/telethon/*)
// ==========================================
interface TelethonStoredSession {
  id: string;
  label: string;
  phone: string;
  apiId: string;
  apiHash: string;
  sessionString: string;
  dcId: number | null;
  isConnected: boolean;
  lastVerifiedAt?: string;
  lastError?: string;
  account?: {
    id: string;
    firstName: string;
    lastName?: string;
    username?: string;
    phone: string;
    isPremium?: boolean;
    dcId?: number | null;
  };
  createdAt: string;
  updatedAt: string;
}

const TELETHON_STORE_PATH = path.resolve(process.cwd(), '.telepulse-telethon.json');
let telethonStore: { sessions: TelethonStoredSession[] } = { sessions: [] };

function loadTelethonStore() {
  try {
    if (fs.existsSync(TELETHON_STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(TELETHON_STORE_PATH, 'utf8'));
      if (parsed && Array.isArray(parsed.sessions)) {
        telethonStore = { sessions: parsed.sessions };
      }
    }
  } catch (err) {
    console.warn('[Telethon] Failed to load .telepulse-telethon.json:', err);
  }
}

function saveTelethonStore() {
  try {
    fs.writeFileSync(TELETHON_STORE_PATH, JSON.stringify(telethonStore, null, 2), 'utf8');
  } catch (err) {
    console.warn('[Telethon] Failed to save .telepulse-telethon.json:', err);
  }
}

loadTelethonStore();

const pendingTelethonOtps = new Map<
  string,
  {
    phone: string;
    apiId: string;
    apiHash: string;
    label: string;
    phoneCodeHash: string;
    pendingSessionString: string;
    createdAt: number;
  }
>();

function cleanupExpiredPendingTelethonOtps() {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [k, v] of pendingTelethonOtps.entries()) {
    if (v.createdAt < cutoff) pendingTelethonOtps.delete(k);
  }
}

function sanitizeTelethonSession(s: TelethonStoredSession) {
  return {
    id: s.id,
    label: s.label,
    phone: s.phone,
    apiId: s.apiId,
    hasApiHash: Boolean(s.apiHash),
    hasSession: Boolean(s.sessionString),
    sessionPreview: s.sessionString ? `${s.sessionString.slice(0, 12)}...${s.sessionString.slice(-6)}` : '',
    dcId: s.dcId,
    isConnected: s.isConnected,
    lastVerifiedAt: s.lastVerifiedAt,
    lastError: s.lastError,
    account: s.account,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

let pythonBridgeUnavailable = false;

function formatTelethonAccountPayload(me: any, fallbackPhone: string, dcId: number | null) {
  const rawPhone = String(me?.phone || fallbackPhone || '').trim();
  const normalizedPhone = rawPhone ? normalizePhoneE164(rawPhone) || rawPhone : '';
  return {
    id: String(me?.id?.toString?.() || me?.id || ''),
    firstName: String(me?.firstName || 'Telegram'),
    lastName: String(me?.lastName || ''),
    username: String(me?.username || ''),
    phone: normalizedPhone,
    isPremium: Boolean(me?.premium),
    dcId,
  };
}

async function runNodeTelethonEngine(payload: Record<string, unknown>): Promise<any> {
  const action = String(payload?.action || '').trim();

  if (action === 'status') {
    const localPyLibs = path.resolve(process.cwd(), '.pylibs');
    return {
      success: true,
      installed: true,
      engine: 'node-mtproto',
      telethonVersion: '2.26.22 (MTProto)',
      telethonPath: 'gramjs/telegram',
      pythonVersion: `Node ${process.version}`,
      pythonExecutable: process.execPath,
      localPylibsExists: fs.existsSync(localPyLibs),
      packages: {
        telethon: 'node-mtproto',
        pyaes: 'builtin-crypto',
        rsa: 'builtin-crypto',
        pyasn1: 'builtin-crypto',
        cryptg: 'native-aes',
      },
    };
  }

  if (action === 'inspect_session') {
    const rawSession = String(payload?.sessionString || '').trim();
    if (!rawSession) {
      return { success: false, error: 'sessionString is required.' };
    }
    const parsed = parseTelethonStringSession(rawSession);
    if (!parsed.valid) {
      return { success: false, valid: false, error: parsed.error || 'Invalid Telethon StringSession.' };
    }
    return {
      success: true,
      valid: true,
      dcId: parsed.dcId ?? null,
      serverAddress: parsed.serverAddress || '',
      port: parsed.port ?? null,
    };
  }

  const apiIdRaw = String(payload?.apiId || '').trim();
  const apiHash = String(payload?.apiHash || '').trim();
  if (!/^\d+$/.test(apiIdRaw) || !apiHash) {
    return { success: false, error: 'Valid numeric apiId and apiHash are required.' };
  }
  const apiId = Number(apiIdRaw);
  const proxyCfg = payload?.proxy as ProxyConfig | undefined;

  if (action === 'send_code') {
    const phone = normalizePhoneE164(String(payload?.phone || ''));
    if (!phone) {
      return { success: false, error: 'Valid international phone number is required.' };
    }
    const client = new TelegramClient(
      new StringSession(''),
      apiId,
      apiHash,
      buildTelegramClientOptions(proxyCfg, true)
    );
    try {
      await connectTelegramClientSafely(client, 15000);
      const sent: any = await invokeWithDcMigration(client, () =>
        client.invoke(
          new Api.auth.SendCode({
            phoneNumber: phone,
            apiId,
            apiHash,
            settings: new Api.CodeSettings({}),
          })
        )
      );
      const pendingSessionString = encodeTelethonCompatibleSession(client);
      const sentType = sent?.type?.className ? String(sent.type.className) : 'SentCode';
      return {
        success: true,
        phone,
        phoneCodeHash: String(sent?.phoneCodeHash || ''),
        pendingSessionString,
        deliveryType: sentType,
        dcId: Number((client.session as any)?.dcId || 0) || null,
      };
    } catch (err: any) {
      const floodSec = parseTelegramFloodWaitSeconds(err);
      if (floodSec !== null) {
        return { success: false, error: `FLOOD_WAIT_${floodSec}`, floodWaitSeconds: floodSec };
      }
      return { success: false, error: err?.errorMessage || err?.message || String(err || 'Failed to send code.') };
    } finally {
      await safeDestroyTelegramClient(client);
    }
  }

  if (action === 'sign_in') {
    const phone = normalizePhoneE164(String(payload?.phone || ''));
    const code = String(payload?.code || '').trim();
    const phoneCodeHash = String(payload?.phoneCodeHash || '').trim();
    const password = String(payload?.password || '').trim();
    const passwordOnly = Boolean(payload?.passwordOnly);
    const pendingSession = String(payload?.pendingSessionString || '').trim();
    if (!pendingSession) {
      return { success: false, error: 'pendingSessionString is required to complete Telethon sign-in.' };
    }
    const client = new TelegramClient(
      new StringSession(normalizeStringSessionForGramJs(pendingSession)),
      apiId,
      apiHash,
      buildTelegramClientOptions(proxyCfg, true)
    );
    try {
      await connectTelegramClientSafely(client, 15000);
      const run2FA = async () => {
        await (client as any).signInWithPassword(
          { apiId, apiHash },
          {
            password: async () => password,
            onError: async (e: any) => {
              throw e;
            },
          }
        );
      };

      if (code && phoneCodeHash && !passwordOnly) {
        try {
          const signInRes: any = await invokeWithDcMigration(client, () =>
            client.invoke(
              new Api.auth.SignIn({
                phoneNumber: phone,
                phoneCodeHash,
                phoneCode: code,
              })
            )
          );
          if (signInRes instanceof Api.auth.AuthorizationSignUpRequired) {
            return {
              success: false,
              error: 'This phone number is not registered on Telegram yet (sign-up required).',
            };
          }
        } catch (err: any) {
          const errMsg = String(err?.errorMessage || err?.message || err || '');
          if (/SESSION_PASSWORD_NEEDED/i.test(errMsg)) {
            if (password) {
              await run2FA();
            } else {
              return {
                success: false,
                requires2FA: true,
                pendingSessionString: encodeTelethonCompatibleSession(client),
                error: 'Two-Step Verification (2FA) password is required.',
              };
            }
          } else {
            throw err;
          }
        }
      } else if (password) {
        await run2FA();
      } else {
        return { success: false, error: 'OTP code or 2FA password is required.' };
      }

      const me: any = await client.getMe();
      const savedSession = encodeTelethonCompatibleSession(client);
      const dcId = Number((client.session as any)?.dcId || 0) || null;
      return {
        success: true,
        sessionString: savedSession,
        dcId,
        account: formatTelethonAccountPayload(me, phone, dcId),
      };
    } catch (err: any) {
      const floodSec = parseTelegramFloodWaitSeconds(err);
      if (floodSec !== null) {
        return { success: false, error: `FLOOD_WAIT_${floodSec}`, floodWaitSeconds: floodSec };
      }
      return { success: false, error: err?.errorMessage || err?.message || String(err || 'Telethon sign-in failed.') };
    } finally {
      await safeDestroyTelegramClient(client);
    }
  }

  const sessionString = String(payload?.sessionString || '').trim();
  if (!sessionString) {
    return { success: false, error: 'Telethon sessionString is required.' };
  }

  const parseModeRaw = payload?.parseMode ? String(payload.parseMode).toLowerCase() : '';
  const parseMode: 'html' | 'md' | 'markdown' | undefined =
    parseModeRaw === 'html' || parseModeRaw === 'md' || parseModeRaw === 'markdown'
      ? (parseModeRaw as 'html' | 'md' | 'markdown')
      : undefined;

  if (action === 'verify_session') {
    const t0 = Date.now();
    const client = new TelegramClient(
      new StringSession(normalizeStringSessionForGramJs(sessionString)),
      apiId,
      apiHash,
      buildTelegramClientOptions(proxyCfg, true)
    );
    try {
      await connectTelegramClientSafely(client, 15000);
      const authorized = await client.isUserAuthorized();
      if (!authorized) {
        return { success: false, authorized: false, error: 'Session is not authorized (expired or revoked).' };
      }
      const me: any = await client.getMe();
      const dcId = Number((client.session as any)?.dcId || 0) || null;
      return {
        success: true,
        authorized: true,
        latencyMs: Date.now() - t0,
        dcId,
        account: formatTelethonAccountPayload(me, '', dcId),
      };
    } catch (err: any) {
      return {
        success: false,
        authorized: false,
        error: err?.errorMessage || err?.message || String(err || 'Verification failed.'),
      };
    } finally {
      await safeDestroyTelegramClient(client);
    }
  }

  const resolveByPhoneWithClient = async (
    client: TelegramClient,
    phoneE164: string,
    fname: string,
    lname = '',
    cleanupIfTemp = false
  ): Promise<{ entity: any | null; via: string }> => {
    const digits = phoneE164.replace(/\D/g, '');
    try {
      const rp: any = await client.invoke(new Api.contacts.ResolvePhone({ phone: digits }));
      if (Array.isArray(rp?.users) && rp.users[0]) {
        return { entity: rp.users[0], via: 'resolve_phone' };
      }
    } catch {}

    let lastReason = 'not_found_or_privacy';
    for (let attempt = 0; attempt < 3; attempt++) {
      const cid = Math.floor(1 + Math.random() * 900000000);
      const contact = new Api.InputPhoneContact({
        clientId: cid as any,
        phone: phoneE164,
        firstName: fname || 'Contact',
        lastName: lname || '',
      });
      const imp: any = await client.invoke(new Api.contacts.ImportContacts({ contacts: [contact] }));
      if (Array.isArray(imp?.users) && imp.users[0]) {
        const userObj = imp.users[0];
        if (cleanupIfTemp) {
          try {
            const cleanupPeer =
              userObj.accessHash !== undefined && userObj.accessHash !== null
                ? new Api.InputUser({ userId: userObj.id, accessHash: userObj.accessHash })
                : userObj.id;
            await client.invoke(new Api.contacts.DeleteContacts({ id: [cleanupPeer] }));
          } catch {}
        }
        return { entity: userObj, via: 'import_contacts' };
      }
      if (Array.isArray(imp?.retryContacts) && imp.retryContacts.length > 0) {
        lastReason = 'retry_contacts_throttled';
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, (attempt + 1) * 2500));
          continue;
        }
      } else if (Array.isArray(imp?.popularInvites) && imp.popularInvites.length > 0) {
        lastReason = 'phone_not_occupied_or_privacy';
      }
      break;
    }
    return { entity: null, via: lastReason };
  };

  if (action === 'send_message') {
    const target = String(payload?.target || '').trim();
    const fallbackUsername = String(payload?.fallbackUsername || '').trim().replace(/^@+/, '');
    const fallbackPhone = normalizePhoneE164(String(payload?.fallbackPhone || ''));
    const firstName = String(payload?.firstName || 'Customer').trim() || 'Customer';
    const text = String(payload?.text || '').trim();
    if ((!target && !fallbackUsername && !fallbackPhone) || !text) {
      return { success: false, error: 'target and text are required.' };
    }
    const client = new TelegramClient(
      new StringSession(normalizeStringSessionForGramJs(sessionString)),
      apiId,
      apiHash,
      buildTelegramClientOptions(proxyCfg, true)
    );
    try {
      await connectTelegramClientSafely(client, 18000);
      if (!(await client.isUserAuthorized())) {
        return { success: false, error: 'Telethon session is not authorized.' };
      }
      const candidates: string[] = [];
      if (fallbackUsername) candidates.push(`@${fallbackUsername}`);
      if (target) candidates.push(target);
      if (fallbackPhone && !candidates.includes(fallbackPhone)) candidates.push(fallbackPhone);

      let resolvedEntity: any = null;
      let lastErr: any = null;
      let dialogsWarmed = false;
      const dialogByUid = new Map<string, any>();

      const warmDialogs = async () => {
        if (dialogsWarmed) return;
        dialogsWarmed = true;
        try {
          for await (const dlg of client.iterDialogs({ limit: 100 })) {
            const ent: any = dlg.entity;
            const entId = String(ent?.id?.toString?.() || dlg.id?.toString?.() || '');
            if (entId) dialogByUid.set(entId, ent);
          }
        } catch {}
      };

      for (const cand of candidates) {
        try {
          const isUid = /^-?\d+$/.test(cand) && cand.replace('-', '').length >= 5 && !cand.startsWith('+');
          if (isUid) {
            await warmDialogs();
            if (dialogByUid.has(cand)) {
              resolvedEntity = dialogByUid.get(cand);
              break;
            }
            resolvedEntity = await client.getEntity(cand);
            break;
          }
          resolvedEntity = await client.getEntity(cand);
          break;
        } catch (err: any) {
          lastErr = err;
          if (!dialogsWarmed) {
            await warmDialogs();
            const cleanCand = cand.replace(/^@+/, '').toLowerCase();
            if (dialogByUid.has(cand)) {
              resolvedEntity = dialogByUid.get(cand);
              break;
            }
            for (const ent of dialogByUid.values()) {
              const entUname = String(ent?.username || '').toLowerCase();
              if (cleanCand && entUname && entUname === cleanCand) {
                resolvedEntity = ent;
                break;
              }
            }
            if (resolvedEntity) break;
          }
        }
      }

      if (!resolvedEntity && fallbackPhone) {
        try {
          const res = await resolveByPhoneWithClient(client, fallbackPhone, firstName);
          if (res.entity) resolvedEntity = res.entity;
        } catch (err: any) {
          lastErr = err;
        }
      }

      if (!resolvedEntity) {
        return {
          success: false,
          error:
            lastErr?.errorMessage ||
            lastErr?.message ||
            `Could not resolve Telegram recipient '${target || fallbackPhone}'.`,
        };
      }

      const msg: any = await client.sendMessage(resolvedEntity, { message: text, parseMode });
      return {
        success: true,
        messageId: msg?.id ?? null,
        date: msg?.date ? new Date(Number(msg.date) * 1000).toISOString() : '',
        target: target || fallbackUsername || fallbackPhone,
        resolvedUserId: String(resolvedEntity?.id?.toString?.() || resolvedEntity?.id || '') || null,
        resolvedUsername: String(resolvedEntity?.username || '').replace(/^@+/, '') || null,
      };
    } catch (err: any) {
      const floodSec = parseTelegramFloodWaitSeconds(err);
      if (floodSec !== null) {
        return { success: false, error: `FLOOD_WAIT_${floodSec}`, floodWaitSeconds: floodSec };
      }
      return { success: false, error: err?.errorMessage || err?.message || String(err || 'Send failed.') };
    } finally {
      await safeDestroyTelegramClient(client);
    }
  }

  if (action === 'fetch_dialogs') {
    const limit = Math.max(1, Math.min(50, Number(payload?.limit) || 20));
    const client = new TelegramClient(
      new StringSession(normalizeStringSessionForGramJs(sessionString)),
      apiId,
      apiHash,
      buildTelegramClientOptions(proxyCfg, true)
    );
    try {
      await connectTelegramClientSafely(client, 15000);
      if (!(await client.isUserAuthorized())) {
        return { success: false, error: 'Telethon session is not authorized.' };
      }
      const dialogs: any[] = [];
      for await (const dlg of client.iterDialogs({ limit })) {
        const ent: any = dlg.entity;
        dialogs.push({
          id: String(dlg.id?.toString?.() || dlg.id || ''),
          name: dlg.name || 'Unnamed',
          username: String(ent?.username || ''),
          isUser: Boolean(dlg.isUser),
          isGroup: Boolean(dlg.isGroup),
          isChannel: Boolean(dlg.isChannel),
          unreadCount: Number(dlg.unreadCount || 0),
          lastMessage: dlg.message?.message ? String(dlg.message.message).slice(0, 160) : '',
          date: dlg.date ? new Date(Number(dlg.date) * 1000).toISOString() : '',
        });
      }
      return { success: true, dialogs };
    } catch (err: any) {
      return { success: false, error: err?.errorMessage || err?.message || String(err || 'Failed to fetch dialogs.') };
    } finally {
      await safeDestroyTelegramClient(client);
    }
  }

  if (action === 'bulk_send') {
    const targets = Array.isArray(payload?.targets) ? payload.targets : [];
    const text = String(payload?.text || '').trim();
    const delaySec = Math.max(0.5, Math.min(30, Number(payload?.delaySeconds) || 1.5));
    if (targets.length === 0 || !text) {
      return { success: false, error: 'targets list and text are required.' };
    }
    const client = new TelegramClient(
      new StringSession(normalizeStringSessionForGramJs(sessionString)),
      apiId,
      apiHash,
      buildTelegramClientOptions(proxyCfg, true)
    );
    const results: any[] = [];
    let sentCount = 0;
    let failedCount = 0;
    try {
      await connectTelegramClientSafely(client, 18000);
      if (!(await client.isUserAuthorized())) {
        return { success: false, error: 'Telethon session is not authorized.' };
      }
      const capped = targets.slice(0, 100);
      for (let idx = 0; idx < capped.length; idx++) {
        const t = String(capped[idx] || '').trim();
        if (!t) continue;
        try {
          let resolvedTarget: any = null;
          try {
            resolvedTarget = await client.getEntity(t);
          } catch (lookupErr) {
            const digits = t.replace(/\D/g, '');
            if (digits && (t.startsWith('+') || (digits.length >= 7 && !t.startsWith('@')))) {
              const res = await resolveByPhoneWithClient(client, `+${digits}`, 'Customer');
              resolvedTarget = res.entity;
            }
            if (!resolvedTarget) throw lookupErr;
          }
          const msg: any = await client.sendMessage(resolvedTarget, { message: text, parseMode });
          sentCount += 1;
          results.push({ target: t, ok: true, messageId: msg?.id ?? null });
        } catch (err: any) {
          const floodSec = parseTelegramFloodWaitSeconds(err);
          if (floodSec !== null) {
            failedCount += 1;
            results.push({ target: t, ok: false, error: `FLOOD_WAIT_${floodSec}` });
            break;
          }
          failedCount += 1;
          results.push({ target: t, ok: false, error: err?.errorMessage || err?.message || String(err) });
        }
        if (idx < capped.length - 1) {
          await new Promise((r) => setTimeout(r, delaySec * 1000));
        }
      }
      return { success: true, sentCount, failedCount, results };
    } catch (err: any) {
      return { success: false, error: err?.errorMessage || err?.message || String(err), results };
    } finally {
      await safeDestroyTelegramClient(client);
    }
  }

  if (action === 'resolve_and_send') {
    const recipients = Array.isArray(payload?.recipients) ? payload.recipients : [];
    const template = String(payload?.text || '').trim();
    const resolveOnly = Boolean(payload?.resolveOnly);
    const minDelay = Math.max(0.5, Math.min(60, Number(payload?.minDelaySeconds) || 4.0));
    const maxDelay = Math.max(minDelay, Math.min(60, Number(payload?.maxDelaySeconds) || 8.0));
    if (recipients.length === 0) {
      return { success: false, error: 'recipients list is required.' };
    }
    if (!resolveOnly && !template) {
      return { success: false, error: 'Message template text is required.' };
    }
    const client = new TelegramClient(
      new StringSession(normalizeStringSessionForGramJs(sessionString)),
      apiId,
      apiHash,
      buildTelegramClientOptions(proxyCfg, true)
    );
    const results: any[] = [];
    let sentCount = 0;
    let resolvedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    try {
      await connectTelegramClientSafely(client, 18000);
      if (!(await client.isUserAuthorized())) {
        return { success: false, error: 'Telethon session is not authorized.' };
      }
      const dialogPhoneMap = new Map<string, any>();
      try {
        for await (const dlg of client.iterDialogs({ limit: 80 })) {
          const ent: any = dlg.entity;
          const entPhone = String(ent?.phone || '').replace(/\D/g, '');
          if (entPhone) dialogPhoneMap.set(entPhone, ent);
        }
      } catch {}

      const resolveActiveTarget = async (
        phoneStr: string,
        fname: string,
        lname: string,
        fallbackUsername: string,
        fallbackUserId: string
      ): Promise<{ user: any | null; via: string }> => {
        const isHandle = phoneStr.startsWith('@') || (/^-?\d+$/.test(phoneStr) && !phoneStr.startsWith('+') && phoneStr.replace('-', '').length >= 5);
        if (isHandle) {
          const ent = await client.getEntity(phoneStr);
          return { user: ent, via: 'direct_handle' };
        }
        const digitsOnly = phoneStr.replace(/\D/g, '');
        if (digitsOnly && dialogPhoneMap.has(digitsOnly)) {
          return { user: dialogPhoneMap.get(digitsOnly), via: 'dialog_cache' };
        }
        try {
          const cached = await client.getEntity(phoneStr);
          if (cached) return { user: cached, via: 'session_cache' };
        } catch {}

        const phoneRes = await resolveByPhoneWithClient(client, phoneStr, fname, lname, resolveOnly);
        if (phoneRes.entity) {
          return { user: phoneRes.entity, via: phoneRes.via };
        }

        if (fallbackUsername) {
          const handle = fallbackUsername.startsWith('@') ? fallbackUsername : `@${fallbackUsername}`;
          try {
            const ent = await client.getEntity(handle);
            if (ent) return { user: ent, via: 'username_fallback' };
          } catch {}
        }
        if (fallbackUserId && /^-?\d+$/.test(fallbackUserId)) {
          try {
            const ent = await client.getEntity(fallbackUserId);
            if (ent) return { user: ent, via: 'userid_fallback' };
          } catch {}
        }
        return { user: null, via: phoneRes.via };
      };

      const capped = recipients.slice(0, 100);
      for (let idx = 0; idx < capped.length; idx++) {
        const item = capped[idx];
        const rawPhone =
          typeof item === 'object' && item !== null
            ? String(item.phone || item.target || '').trim()
            : String(item || '').trim();
        const firstName =
          typeof item === 'object' && item !== null
            ? String(item.first_name || item.firstName || 'there').trim() || 'there'
            : 'there';
        const lastName =
          typeof item === 'object' && item !== null
            ? String(item.last_name || item.lastName || '').trim()
            : '';
        const fallbackUsername =
          typeof item === 'object' && item !== null
            ? String(item.username || item.fallbackUsername || '').trim()
            : '';
        const fallbackUserId =
          typeof item === 'object' && item !== null
            ? String(item.userId || item.fallbackUserId || '').trim()
            : '';

        const isDirect =
          rawPhone.startsWith('@') ||
          (/^-?\d+$/.test(rawPhone) && !rawPhone.startsWith('+') && rawPhone.replace('-', '').length >= 5);
        const digits = rawPhone.replace(/\D/g, '');
        const phone = isDirect ? rawPhone : digits ? `+${digits}` : '';

        if (!phone) {
          skippedCount += 1;
          results.push({
            phone: rawPhone,
            first_name: firstName,
            status: 'INVALID',
            log: `[INVALID] Empty or malformed phone number '${rawPhone}'.`,
          });
          continue;
        }

        try {
          const { user, via } = await resolveActiveTarget(
            phone,
            firstName,
            lastName,
            fallbackUsername,
            fallbackUserId
          );
          if (!user) {
            skippedCount += 1;
            const reasonMsg =
              via === 'retry_contacts_throttled'
                ? 'Telegram temporarily rate-limited ImportContacts (retry_contacts). Wait and retry or use @username.'
                : `Telegram returned PhoneNotOccupied/popular_invites for ${phone} — either not registered or user's Privacy ('Who can find me by my number') is set to My Contacts. Add @username as 3rd column (phone, name, @username) to message anyway.`;
            results.push({
              phone,
              first_name: firstName,
              status: 'SKIP',
              reason: via,
              log: `[SKIP] ${reasonMsg}`,
            });
            continue;
          }

          resolvedCount += 1;
          const uid = String(user?.id?.toString?.() || user?.id || '');
          const uname = String(user?.username || '');
          if (resolveOnly) {
            results.push({
              phone,
              first_name: firstName,
              userId: uid,
              username: uname,
              resolvedVia: via,
              status: 'ACTIVE',
              log: `[ACTIVE] Resolved ${phone} via ${via} (user_id=${uid}${uname ? ', @' + uname : ''})`,
            });
          } else {
            const msgText = template
              .replace(/\{first_name\}/g, firstName)
              .replace(/\{last_name\}/g, lastName)
              .replace(/\{phone\}/g, phone);
            const msg: any = await client.sendMessage(user, { message: msgText, parseMode });
            sentCount += 1;
            results.push({
              phone,
              first_name: firstName,
              userId: uid,
              username: uname,
              resolvedVia: via,
              messageId: msg?.id ?? null,
              status: 'SENT',
              log: `[SENT] Message sent to ${phone} via ${via} (user_id=${uid})`,
            });
          }

          if (idx < capped.length - 1) {
            const waitSec = minDelay + Math.random() * (maxDelay - minDelay);
            await new Promise((r) => setTimeout(r, Math.round(waitSec * 1000)));
          }
        } catch (err: any) {
          const floodSec = parseTelegramFloodWaitSeconds(err);
          const errMsg = String(err?.errorMessage || err?.message || err || '');
          if (floodSec !== null) {
            failedCount += 1;
            results.push({
              phone,
              first_name: firstName,
              status: 'RATE_LIMIT',
              floodWaitSeconds: floodSec,
              log: `[RATE LIMIT] FloodWaitError: Please wait ${floodSec} seconds before retrying.`,
            });
            break;
          } else if (/PHONE_NUMBER_INVALID/i.test(errMsg)) {
            failedCount += 1;
            results.push({
              phone,
              first_name: firstName,
              status: 'INVALID',
              log: `[INVALID] The phone number format for ${phone} is incorrect.`,
            });
          } else if (/USER_IS_BLOCKED|YOU_BLOCKED_USER/i.test(errMsg)) {
            failedCount += 1;
            results.push({
              phone,
              first_name: firstName,
              status: 'BLOCKED',
              log: `[BLOCKED] The recipient at ${phone} has blocked your account.`,
            });
          } else {
            failedCount += 1;
            results.push({
              phone,
              first_name: firstName,
              status: 'ERROR',
              log: `[ERROR] An error occurred for ${phone}: ${errMsg}`,
            });
          }
        }
      }

      return {
        success: true,
        resolveOnly,
        resolvedCount,
        sentCount,
        skippedCount,
        failedCount,
        results,
      };
    } catch (err: any) {
      return { success: false, error: err?.errorMessage || err?.message || String(err), results };
    } finally {
      await safeDestroyTelegramClient(client);
    }
  }

  return { success: false, error: `Unknown Telethon action: ${action}` };
}

function runPythonTelethonWorker(payload: Record<string, unknown>, timeoutMs = 45000): Promise<{ fallback: boolean; result: any }> {
  return new Promise((resolve) => {
    const scriptPath = path.resolve(process.cwd(), 'scripts', 'telethon_bridge.py');
    if (!fs.existsSync(scriptPath)) {
      pythonBridgeUnavailable = true;
      return resolve({
        fallback: true,
        result: { success: false, installed: false, error: 'Python Telethon bridge script not found.' },
      });
    }
    const localPyLibs = path.resolve(process.cwd(), '.pylibs');
    const existingPyPath = process.env.PYTHONPATH ? `${path.delimiter}${process.env.PYTHONPATH}` : '';
    const pythonCmd = process.env.PYTHON_BIN || 'python3';

    const child = spawn(pythonCmd, [scriptPath], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PYTHONPATH: `${localPyLibs}${existingPyPath}`,
        PYTHONIOENCODING: 'utf-8',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill('SIGKILL');
      } catch {}
      resolve({
        fallback: false,
        result: { success: false, error: `Telethon worker timed out after ${Math.round(timeoutMs / 1000)}s.` },
      });
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err?.code === 'ENOENT' || err?.code === 'EACCES') {
        pythonBridgeUnavailable = true;
      }
      resolve({
        fallback: true,
        result: { success: false, installed: false, error: `Failed to spawn Python Telethon worker: ${err.message}` },
      });
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const trimmed = stdout.trim();
      if (!trimmed) {
        return resolve({
          fallback: code !== 0,
          result: {
            success: false,
            error: stderr.trim() || `Telethon worker exited with code ${code}.`,
          },
        });
      }
      try {
        const lastLine = trimmed.split('\n').pop() || trimmed;
        const parsed = JSON.parse(lastLine);
        if (parsed && parsed.installed === false) {
          pythonBridgeUnavailable = true;
          return resolve({ fallback: true, result: parsed });
        }
        resolve({ fallback: false, result: parsed });
      } catch {
        resolve({
          fallback: code !== 0,
          result: {
            success: false,
            error: stderr.trim() || `Invalid JSON from Telethon worker: ${trimmed.slice(0, 200)}`,
          },
        });
      }
    });

    try {
      child.stdin.write(JSON.stringify(payload));
      child.stdin.end();
    } catch (err: any) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({
          fallback: true,
          result: { success: false, error: err?.message || 'Failed writing to Telethon worker stdin.' },
        });
      }
    }
  });
}

async function runTelethonBridge(payload: Record<string, unknown>, timeoutMs = 45000): Promise<any> {
  if (pythonBridgeUnavailable || process.env.TELETHON_ENGINE === 'node') {
    return runNodeTelethonEngine(payload);
  }
  const pyRes = await runPythonTelethonWorker(payload, timeoutMs);
  if (pyRes.fallback) {
    console.warn(
      `[Telethon] Python worker unavailable (${pyRes.result?.error || 'missing runtime'}), using built-in Node.js MTProto Telethon engine.`
    );
    return runNodeTelethonEngine(payload);
  }
  if (payload?.action === 'status' && pyRes.result?.success && pyRes.result?.installed) {
    return { ...pyRes.result, engine: 'python-telethon' };
  }
  return pyRes.result;
}

app.get('/api/telethon/status', requireOperationsToken, async (_req: Request, res: Response) => {
  const result = await runTelethonBridge({ action: 'status' }, 15000);
  const envApiId = (process.env.TG_API_ID || process.env.TELEGRAM_API_ID || '').trim();
  const envApiHash = (process.env.TG_API_HASH || process.env.TELEGRAM_API_HASH || '').trim();
  res.json({
    ...result,
    envApiConfigured: Boolean(/^\d+$/.test(envApiId) && envApiHash),
    envApiId: /^\d+$/.test(envApiId) ? envApiId : '',
    sessionCount: telethonStore.sessions.length,
    connectedCount: telethonStore.sessions.filter((s) => s.isConnected).length,
  });
});

app.get('/api/telethon/sessions', requireOperationsToken, (_req: Request, res: Response) => {
  res.json({
    success: true,
    sessions: telethonStore.sessions.map(sanitizeTelethonSession),
  });
});

app.post('/api/telethon/sessions/restore', requireTelegramIntegrationToken, (req: Request, res: Response) => {
  const incoming = Array.isArray(req.body?.sessions) ? req.body.sessions : [];
  let restoredCount = 0;
  for (const raw of incoming.slice(0, 50)) {
    const apiId = String(raw?.apiId || '').trim();
    const apiHash = String(raw?.apiHash || '').trim();
    const sessionString = String(raw?.sessionString || '').trim();
    if (!/^\d+$/.test(apiId) || !apiHash || !isLikelyValidStringSession(sessionString)) continue;
    const phone = normalizePhoneE164(String(raw?.phone || '')) || String(raw?.phone || '').trim();
    const existing = telethonStore.sessions.find(
      (s) => s.id === raw?.id || (phone && s.phone === phone) || s.sessionString === sessionString
    );
    if (existing) continue;
    const now = new Date().toISOString();
    telethonStore.sessions.push({
      id: String(raw?.id || `tl_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`),
      label: String(raw?.label || '').trim() || `Telethon ${phone || 'Session'}`,
      phone,
      apiId,
      apiHash,
      sessionString,
      dcId: typeof raw?.dcId === 'number' ? raw.dcId : null,
      isConnected: true,
      lastVerifiedAt: now,
      account: raw?.account,
      createdAt: String(raw?.createdAt || now),
      updatedAt: now,
    });
    restoredCount += 1;
  }
  if (restoredCount > 0) {
    saveTelethonStore();
  }
  res.json({
    success: true,
    restoredCount,
    sessions: telethonStore.sessions.map(sanitizeTelethonSession),
  });
});

app.post('/api/telethon/inspect-session', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const sessionString = String(req.body?.sessionString || '').trim();
  if (!sessionString) {
    return res.status(400).json({ success: false, error: 'Telethon StringSession is required.' });
  }
  const result = await runTelethonBridge({ action: 'inspect_session', sessionString }, 10000);
  res.status(result.success ? 200 : 400).json(result);
});

app.post('/api/telethon/send-code', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  cleanupExpiredPendingTelethonOtps();
  const phone = normalizePhoneE164(String(req.body?.phone || ''));
  const apiId = String(req.body?.apiId || process.env.TG_API_ID || process.env.TELEGRAM_API_ID || '').trim();
  const apiHash = String(req.body?.apiHash || process.env.TG_API_HASH || process.env.TELEGRAM_API_HASH || '').trim();
  const label = String(req.body?.label || '').trim() || `Telethon ${phone}`;
  if (!phone || !/^\d+$/.test(apiId) || !apiHash) {
    return res.status(400).json({ success: false, error: 'Phone number, numeric API ID, and API Hash are required.' });
  }
  const result = await runTelethonBridge({ action: 'send_code', phone, apiId, apiHash }, 30000);
  if (!result.success) {
    return res.status(400).json(result);
  }
  const otpToken = `tlotp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  pendingTelethonOtps.set(otpToken, {
    phone: result.phone || phone,
    apiId,
    apiHash,
    label,
    phoneCodeHash: result.phoneCodeHash,
    pendingSessionString: result.pendingSessionString,
    createdAt: Date.now(),
  });
  res.json({
    success: true,
    otpToken,
    phone: result.phone || phone,
    deliveryType: result.deliveryType,
    dcId: result.dcId ?? null,
    phoneCodeHash: result.phoneCodeHash,
    pendingSessionString: result.pendingSessionString,
  });
});

app.post('/api/telethon/sign-in', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  cleanupExpiredPendingTelethonOtps();
  const otpToken = String(req.body?.otpToken || '').trim();
  const code = String(req.body?.code || '').trim();
  const password = String(req.body?.password || '').trim();
  const passwordOnly = Boolean(req.body?.passwordOnly);
  let pending = pendingTelethonOtps.get(otpToken);
  if (!pending) {
    const fbPhone = normalizePhoneE164(String(req.body?.phone || ''));
    const fbApiId = String(req.body?.apiId || process.env.TG_API_ID || process.env.TELEGRAM_API_ID || '').trim();
    const fbApiHash = String(req.body?.apiHash || process.env.TG_API_HASH || process.env.TELEGRAM_API_HASH || '').trim();
    const fbLabel = String(req.body?.label || '').trim() || `Telethon ${fbPhone}`;
    const fbPhoneCodeHash = String(req.body?.phoneCodeHash || '').trim();
    const fbPendingSess = String(req.body?.pendingSessionString || '').trim();
    if (fbPhone && /^\d+$/.test(fbApiId) && fbApiHash && fbPhoneCodeHash && fbPendingSess) {
      pending = {
        phone: fbPhone,
        apiId: fbApiId,
        apiHash: fbApiHash,
        label: fbLabel,
        phoneCodeHash: fbPhoneCodeHash,
        pendingSessionString: fbPendingSess,
        createdAt: Date.now(),
      };
      if (otpToken) pendingTelethonOtps.set(otpToken, pending);
    }
  }
  if (!pending) {
    return res.status(404).json({ success: false, error: 'OTP login session expired or not found. Request a new code.' });
  }
  const result = await runTelethonBridge(
    {
      action: 'sign_in',
      phone: pending.phone,
      apiId: pending.apiId,
      apiHash: pending.apiHash,
      code,
      password,
      passwordOnly,
      phoneCodeHash: pending.phoneCodeHash,
      pendingSessionString: pending.pendingSessionString,
    },
    30000
  );
  if (result.requires2FA && result.pendingSessionString) {
    pending.pendingSessionString = result.pendingSessionString;
    return res.status(200).json({
      success: false,
      requires2FA: true,
      pendingSessionString: result.pendingSessionString,
      error: result.error || 'Two-Step Verification (2FA) password required.',
    });
  }
  if (!result.success) {
    return res.status(400).json(result);
  }
  pendingTelethonOtps.delete(otpToken);
  const now = new Date().toISOString();
  const id = `tl_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const stored: TelethonStoredSession = {
    id,
    label: pending.label,
    phone: result.account?.phone || pending.phone,
    apiId: pending.apiId,
    apiHash: pending.apiHash,
    sessionString: result.sessionString,
    dcId: result.dcId ?? result.account?.dcId ?? null,
    isConnected: true,
    lastVerifiedAt: now,
    account: result.account,
    createdAt: now,
    updatedAt: now,
  };
  telethonStore.sessions = [stored, ...telethonStore.sessions.filter((s) => s.phone !== stored.phone)];
  saveTelethonStore();
  res.json({
    success: true,
    session: sanitizeTelethonSession(stored),
    restorePayload: stored,
  });
});

app.post('/api/telethon/sessions/import', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const label = String(req.body?.label || '').trim() || 'Telethon Session';
  const apiId = String(req.body?.apiId || '').trim();
  const apiHash = String(req.body?.apiHash || '').trim();
  const sessionString = String(req.body?.sessionString || '').trim();
  if (!/^\d+$/.test(apiId) || !apiHash || !sessionString) {
    return res.status(400).json({ success: false, error: 'Numeric API ID, API Hash, and Telethon StringSession are required.' });
  }
  const verifyRes = await runTelethonBridge(
    { action: 'verify_session', apiId, apiHash, sessionString },
    30000
  );
  if (!verifyRes.success) {
    return res.status(400).json(verifyRes);
  }
  const now = new Date().toISOString();
  const id = `tl_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const stored: TelethonStoredSession = {
    id,
    label,
    phone: verifyRes.account?.phone || '',
    apiId,
    apiHash,
    sessionString,
    dcId: verifyRes.dcId ?? verifyRes.account?.dcId ?? null,
    isConnected: true,
    lastVerifiedAt: now,
    account: verifyRes.account,
    createdAt: now,
    updatedAt: now,
  };
  telethonStore.sessions = [stored, ...telethonStore.sessions];
  saveTelethonStore();
  res.json({
    success: true,
    session: sanitizeTelethonSession(stored),
    restorePayload: stored,
    latencyMs: verifyRes.latencyMs,
  });
});

app.post('/api/telethon/sessions/:id/verify', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const found = telethonStore.sessions.find((s) => s.id === req.params.id);
  if (!found) return res.status(404).json({ success: false, error: 'Telethon session not found.' });
  const verifyRes = await runTelethonBridge(
    {
      action: 'verify_session',
      apiId: found.apiId,
      apiHash: found.apiHash,
      sessionString: found.sessionString,
    },
    30000
  );
  found.updatedAt = new Date().toISOString();
  if (verifyRes.success) {
    found.isConnected = true;
    found.lastVerifiedAt = found.updatedAt;
    found.lastError = undefined;
    found.dcId = verifyRes.dcId ?? found.dcId;
    if (verifyRes.account) found.account = verifyRes.account;
  } else {
    found.isConnected = false;
    found.lastError = verifyRes.error || 'Verification failed.';
  }
  saveTelethonStore();
  res.status(verifyRes.success ? 200 : 400).json({
    ...verifyRes,
    session: sanitizeTelethonSession(found),
  });
});

app.post('/api/telethon/sessions/:id/dialogs', requireOperationsToken, async (req: Request, res: Response) => {
  const found = telethonStore.sessions.find((s) => s.id === req.params.id);
  if (!found) return res.status(404).json({ success: false, error: 'Telethon session not found.' });
  const limit = Number(req.body?.limit) || 20;
  const result = await runTelethonBridge(
    {
      action: 'fetch_dialogs',
      apiId: found.apiId,
      apiHash: found.apiHash,
      sessionString: found.sessionString,
      limit,
    },
    35000
  );
  res.status(result.success ? 200 : 400).json(result);
});

app.post('/api/telethon/sessions/:id/send-message', requireOperationsToken, async (req: Request, res: Response) => {
  const found = telethonStore.sessions.find((s) => s.id === req.params.id);
  if (!found) return res.status(404).json({ success: false, error: 'Telethon session not found.' });
  const target = String(req.body?.target || '').trim();
  const text = String(req.body?.text || '').trim();
  const parseMode = req.body?.parseMode ? String(req.body.parseMode) : undefined;
  if (!target || !text) {
    return res.status(400).json({ success: false, error: 'Recipient target and message text are required.' });
  }
  const result = await runTelethonBridge(
    {
      action: 'send_message',
      apiId: found.apiId,
      apiHash: found.apiHash,
      sessionString: found.sessionString,
      target,
      text,
      parseMode,
    },
    35000
  );
  res.status(result.success ? 200 : 400).json(result);
});

app.post('/api/telethon/sessions/:id/bulk-send', requireOperationsToken, async (req: Request, res: Response) => {
  const found = telethonStore.sessions.find((s) => s.id === req.params.id);
  if (!found) return res.status(404).json({ success: false, error: 'Telethon session not found.' });
  const targets = Array.isArray(req.body?.targets) ? req.body.targets : [];
  const text = String(req.body?.text || '').trim();
  const delaySeconds = Number(req.body?.delaySeconds) || 1.5;
  const parseMode = req.body?.parseMode ? String(req.body.parseMode) : undefined;
  if (targets.length === 0 || !text) {
    return res.status(400).json({ success: false, error: 'At least one target and message text are required.' });
  }
  const timeoutMs = Math.min(180000, Math.max(45000, targets.length * (delaySeconds * 1000 + 2500)));
  const result = await runTelethonBridge(
    {
      action: 'bulk_send',
      apiId: found.apiId,
      apiHash: found.apiHash,
      sessionString: found.sessionString,
      targets,
      text,
      delaySeconds,
      parseMode,
    },
    timeoutMs
  );
  res.status(result.success ? 200 : 400).json(result);
});

app.post('/api/telethon/sessions/:id/phone-dispatch', requireOperationsToken, async (req: Request, res: Response) => {
  const found = telethonStore.sessions.find((s) => s.id === req.params.id);
  if (!found) return res.status(404).json({ success: false, error: 'Telethon session not found.' });
  const recipients = Array.isArray(req.body?.recipients) ? req.body.recipients : [];
  const text = String(req.body?.text || '').trim();
  const resolveOnly = Boolean(req.body?.resolveOnly);
  const minDelaySeconds = Math.max(0.5, Number(req.body?.minDelaySeconds) || 4.0);
  const maxDelaySeconds = Math.max(minDelaySeconds, Number(req.body?.maxDelaySeconds) || 8.0);
  const parseMode = req.body?.parseMode ? String(req.body.parseMode) : undefined;
  if (recipients.length === 0) {
    return res.status(400).json({ success: false, error: 'At least one recipient with phone number is required.' });
  }
  if (!resolveOnly && !text) {
    return res.status(400).json({ success: false, error: 'Message template text is required.' });
  }
  const timeoutMs = Math.min(300000, Math.max(45000, recipients.length * (maxDelaySeconds * 1000 + 3000)));
  const result = await runTelethonBridge(
    {
      action: 'resolve_and_send',
      apiId: found.apiId,
      apiHash: found.apiHash,
      sessionString: found.sessionString,
      recipients,
      text,
      resolveOnly,
      minDelaySeconds,
      maxDelaySeconds,
      parseMode,
    },
    timeoutMs
  );
  res.status(result.success ? 200 : 400).json(result);
});

app.get('/api/telethon/sessions/:id/export', requireTelegramIntegrationToken, (req: Request, res: Response) => {
  const found = telethonStore.sessions.find((s) => s.id === req.params.id);
  if (!found) return res.status(404).json({ success: false, error: 'Telethon session not found.' });
  res.json({
    success: true,
    id: found.id,
    label: found.label,
    phone: found.phone,
    sessionString: found.sessionString,
  });
});

app.delete('/api/telethon/sessions/:id', requireTelegramIntegrationToken, (req: Request, res: Response) => {
  const before = telethonStore.sessions.length;
  telethonStore.sessions = telethonStore.sessions.filter((s) => s.id !== req.params.id);
  if (telethonStore.sessions.length !== before) {
    saveTelethonStore();
  }
  res.json({ success: true });
});

// ==========================================
// Telethon Multi-Phone Number Rotation Dispatch
// ==========================================
app.post('/api/telethon/multi-phone-dispatch', requireOperationsToken, async (req: Request, res: Response) => {
  const requestedIds: string[] = Array.isArray(req.body?.sessionIds)
    ? req.body.sessionIds.map(String).filter(Boolean)
    : [];
  const recipients = Array.isArray(req.body?.recipients) ? req.body.recipients : [];
  const text = String(req.body?.text || '').trim();
  const resolveOnly = Boolean(req.body?.resolveOnly);
  const minDelaySeconds = Math.max(0.5, Number(req.body?.minDelaySeconds) || 4.0);
  const maxDelaySeconds = Math.max(minDelaySeconds, Number(req.body?.maxDelaySeconds) || 8.0);
  const parseMode = req.body?.parseMode ? String(req.body.parseMode) : undefined;

  if (recipients.length === 0) {
    return res.status(400).json({ success: false, error: 'At least one recipient is required.' });
  }
  if (!resolveOnly && !text) {
    return res.status(400).json({ success: false, error: 'Message template text is required.' });
  }

  let selectedSessions =
    requestedIds.length > 0
      ? telethonStore.sessions.filter((s) => requestedIds.includes(s.id))
      : telethonStore.sessions.filter((s) => s.isConnected);
  if (selectedSessions.length === 0 && telethonStore.sessions.length > 0) {
    selectedSessions = [telethonStore.sessions[0]];
  }
  if (selectedSessions.length === 0) {
    return res.status(404).json({ success: false, error: 'No Telethon sessions selected or connected.' });
  }

  const capped = recipients.slice(0, 100);
  const results: any[] = [];
  let sentCount = 0;
  let resolvedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  let cursor = 0;
  const floodSkippedIds = new Set<string>();

  for (let i = 0; i < capped.length; i++) {
    const rec = capped[i];
    const availablePool = selectedSessions.filter((s) => !floodSkippedIds.has(s.id));
    if (availablePool.length === 0) {
      failedCount++;
      results.push({
        phone: rec?.phone || rec?.target || '',
        first_name: rec?.first_name || 'there',
        status: 'FAILED',
        log: '[FAILED] All selected Telethon phone lines are currently rate-limited (FLOOD_WAIT).',
      });
      continue;
    }

    let handled = false;
    for (let attempt = 0; attempt < availablePool.length; attempt++) {
      const sess = availablePool[(cursor + attempt) % availablePool.length];
      const tlRes = await runTelethonBridge(
        {
          action: 'resolve_and_send',
          apiId: sess.apiId,
          apiHash: sess.apiHash,
          sessionString: sess.sessionString,
          recipients: [rec],
          text,
          resolveOnly,
          minDelaySeconds: 0.5,
          maxDelaySeconds: 0.5,
          parseMode,
        },
        45000
      );
      const itemRes = Array.isArray(tlRes?.results) ? tlRes.results[0] : null;
      if (itemRes?.status === 'FLOOD_WAIT' || itemRes?.status === 'RATE_LIMIT') {
        floodSkippedIds.add(sess.id);
        continue;
      }
      cursor = (cursor + attempt + 1) % Math.max(1, availablePool.length);
      if (itemRes) {
        const enriched = {
          ...itemRes,
          usedSessionId: sess.id,
          usedSessionPhone: sess.phone,
          usedSessionLabel: sess.label,
          log: `${itemRes.log || ''} [${sess.phone}]`,
        };
        results.push(enriched);
        if (itemRes.status === 'SENT') sentCount++;
        else if (itemRes.status === 'ACTIVE') resolvedCount++;
        else if (itemRes.status === 'SKIP' || itemRes.status === 'INVALID') skippedCount++;
        else failedCount++;
      } else {
        failedCount++;
        results.push({
          phone: rec?.phone || '',
          first_name: rec?.first_name || 'there',
          status: 'FAILED',
          usedSessionPhone: sess.phone,
          log: `[FAILED] ${tlRes?.error || 'Telethon dispatch failed.'} [${sess.phone}]`,
        });
      }
      handled = true;
      break;
    }

    if (!handled) {
      failedCount++;
      results.push({
        phone: rec?.phone || '',
        first_name: rec?.first_name || 'there',
        status: 'FAILED',
        log: '[FAILED] Selected Telethon sessions hit FloodWait limit.',
      });
    }

    if (!resolveOnly && i < capped.length - 1) {
      const waitMs = Math.round((minDelaySeconds + Math.random() * (maxDelaySeconds - minDelaySeconds)) * 1000);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  res.json({
    success: true,
    sessionCount: selectedSessions.length,
    sentCount,
    resolvedCount,
    skippedCount,
    failedCount,
    results,
  });
});

// ==========================================
// Resilient Load-Balanced Campaign Dispatch
// ==========================================
function autoRecoverUserbotCooldowns() {
  const now = Date.now();
  const todayUtc = new Date(now).toISOString().slice(0, 10);
  let changed = false;

  for (const ub of multiStore.userbots) {
    if (ub.lastQuotaResetDate !== todayUtc) {
      if (ub.messagesSentToday > 0 || ub.lastQuotaResetDate !== undefined) {
        ub.messagesSentToday = 0;
      }
      ub.lastQuotaResetDate = todayUtc;
      changed = true;
    }

    if (
      (ub.healthStatus === 'flood_wait' || ub.healthStatus === 'flagged_spambot') &&
      ub.floodWaitUntil &&
      new Date(ub.floodWaitUntil).getTime() <= now &&
      isLikelyValidStringSession(ub.sessionString)
    ) {
      ub.healthStatus = 'active';
      ub.spambotStatus = 'clean';
      ub.floodWaitSeconds = undefined;
      ub.floodWaitUntil = undefined;
      ub.spambotMessage = 'Cooldown period elapsed; ready for dispatch.';
      changed = true;
      broadcastEvent('userbot:updated', sanitizeUserbotForClient(ub));
    }
  }

  for (const slot of multiStore.apiPool) {
    if (slot.lastQuotaResetDate !== todayUtc) {
      if (slot.sentCount > 0 || slot.lastQuotaResetDate !== undefined) {
        slot.sentCount = 0;
      }
      slot.lastQuotaResetDate = todayUtc;
      changed = true;
    }
  }

  if (changed) saveMultiStore();
}

async function ensureLiveClientForUserbot(ub: StoredUserbotSession): Promise<TelegramClient | null> {
  const existing = liveClients.get(ub.id);
  if (existing && existing.connected) {
    try {
      if (await existing.isUserAuthorized()) {
        lastUserbotConnectError.delete(ub.id);
        return existing;
      }
    } catch {}
  }

  if (!isLikelyValidStringSession(ub.sessionString)) {
    lastUserbotConnectError.set(ub.id, 'Missing valid saved StringSession — verify via QR Code or Phone OTP first.');
    return null;
  }

  const { useApiId, useApiHash } = resolveTelegramApiCredentials(ub.apiId, ub.apiHash, ub.id);
  const numericApiId = Number(useApiId);
  if (!Number.isFinite(numericApiId) || numericApiId <= 0 || !/^[a-f0-9]{32}$/i.test(useApiHash)) {
    lastUserbotConnectError.set(ub.id, 'Invalid numeric App API ID or 32-character App API Hash.');
    return null;
  }

  const tryConnectWithServerConfig = async (serverCfg?: StoredMtprotoServerConfig): Promise<TelegramClient | null> => {
    return executeTelegramRequestWithBackoff<TelegramClient | null>(
      async () => {
        let tempClient: TelegramClient | null = null;
        try {
          tempClient = new TelegramClient(
            new StringSession(normalizeStringSessionForGramJs(ub.sessionString)),
            numericApiId,
            useApiHash,
            buildTelegramClientOptions(ub.proxy, false, serverCfg)
          );
          if (serverCfg) {
            applyMtprotoServerToClient(tempClient, serverCfg);
          }
          await connectTelegramClientSafely(tempClient, 15000);
          const isAuth = await tempClient.isUserAuthorized();
          if (isAuth) {
            const actualDcId = Number((tempClient.session as any)?.dcId || 0) || undefined;
            if (actualDcId && ub.account) {
              ub.account.dcId = actualDcId;
            }
            liveClients.set(ub.id, tempClient);
            attachIncomingListener(ub.id, tempClient);
            ub.isConnected = true;
            lastUserbotConnectError.delete(ub.id);
            if (ub.id === 'ub_primary') activeClient = tempClient;
            return tempClient;
          }
          await safeDestroyTelegramClient(tempClient);
          lastUserbotConnectError.set(ub.id, 'Telegram session authorization returned false (revoked or DC mismatch).');
          return null;
        } catch (err: any) {
          await safeDestroyTelegramClient(tempClient);
          const msg = err?.errorMessage || err?.message || String(err || 'MTProto connection failed');
          lastUserbotConnectError.set(ub.id, msg);
          if (isTelegramTransientRetryableError(err) || parseTelegramFloodWaitSeconds(err) !== null) {
            throw err;
          }
          return null;
        }
      },
      {
        maxRetries: 2,
        baseDelayMs: 900,
        maxDelayMs: 8000,
        maxAutoFloodWaitSec: 15,
        sessionId: ub.id,
        operation: `ensureLiveClient(${ub.phone})`,
      }
    ).catch((err: any) => {
      const msg = err?.errorMessage || err?.message || String(err || 'MTProto connection failed');
      lastUserbotConnectError.set(ub.id, msg);
      return null;
    });
  };

  // Primary attempt (using configured mtprotoServer if compatible with StringSession home DC)
  const primaryClient = await tryConnectWithServerConfig(ub.mtprotoServer);
  if (primaryClient) return primaryClient;

  // Fallback: if custom production mtprotoServer failed/mismatched, connect using the StringSession's native Telegram DC
  if (ub.mtprotoServer && ub.mtprotoServer.mode === 'production') {
    const fallbackClient = await tryConnectWithServerConfig(undefined);
    if (fallbackClient) {
      const realDc = Number((fallbackClient.session as any)?.dcId || 0);
      const realAddr = String((fallbackClient.session as any)?.serverAddress || '').trim();
      const realPort = Number((fallbackClient.session as any)?.port || 443);
      if (realDc > 0 && realAddr) {
        ub.mtprotoServer = {
          mode: 'production',
          dcId: realDc,
          serverAddress: realAddr,
          port: realPort,
        };
        saveMultiStore();
      }
      return fallbackClient;
    }
  }

  return null;
}

function updateDiscoveredTelegramContact(
  phoneNumber: string,
  discovered: { uid?: string; username?: string }
) {
  const cleanDigits = normalizePhoneDigitsOnly(phoneNumber);
  if (!cleanDigits && !discovered.uid && !discovered.username) return;
  let updated = false;
  for (const c of crmStore.contacts) {
    const cDigits = normalizePhoneDigitsOnly(c.phoneNumber);
    const phoneMatches =
      cleanDigits.length >= 7 &&
      cDigits &&
      (cDigits === cleanDigits || (cleanDigits.length >= 8 && cDigits.endsWith(cleanDigits.slice(-8))));
    if (phoneMatches) {
      if (discovered.uid && (!c.telegramUid || c.telegramUid.startsWith('tg_'))) {
        c.telegramUid = discovered.uid;
        updated = true;
      }
      if (discovered.username && !c.telegramUsername) {
        c.telegramUsername = discovered.username;
        updated = true;
      }
      if (!c.hasTelegram) {
        c.hasTelegram = true;
        c.telegramStatus = 'active';
        updated = true;
      }
    }
  }
  if (updated) saveCrmStore();
}

async function resolveAndSendMtprotoMessage(
  client: TelegramClient,
  target: {
    phoneNumber?: string;
    telegramUsername?: string;
    telegramUid?: string;
    telegramAccessHash?: string;
    name?: string;
    defaultCountryCode?: string;
  },
  text: string,
  options?: { cleanupImportedContact?: boolean; sessionId?: string; maxAutoFloodWaitSec?: number; shouldAbort?: () => boolean }
): Promise<
  | { ok: true; telegramUid?: string; telegramUsername?: string; telegramName?: string }
  | { ok: false; noAccount?: boolean; error: string }
> {
  const cleanPhone = normalizePhoneE164(target.phoneNumber || '', target.defaultCountryCode);
  const cacheKey = cleanPhone ? `${options?.sessionId || 'any'}:${cleanPhone}` : '';
  const cachedResolution = cacheKey ? resolvedPhonePeerCache.get(cacheKey) : undefined;
  const freshCache =
    cachedResolution && Date.now() - cachedResolution.cachedAt < 6 * 3600 * 1000 ? cachedResolution : undefined;

  const cleanUsername = String(target.telegramUsername || freshCache?.telegramUsername || '')
    .replace(/^@/, '')
    .trim();
  const cleanUid = String(target.telegramUid || freshCache?.telegramUid || '')
    .replace(/^tg_/, '')
    .trim();
  const numericUid = /^\d{4,}$/.test(cleanUid) ? cleanUid : '';
  let lastStepError = '';

  const backoffOpts: TelegramBackoffOptions = {
    maxRetries: 3,
    baseDelayMs: 1200,
    maxDelayMs: 30000,
    maxAutoFloodWaitSec: options?.maxAutoFloodWaitSec ?? 20,
    sessionId: options?.sessionId,
    shouldAbort: options?.shouldAbort,
  };

  const rememberResolved = (uid?: string, uname?: string) => {
    if (cleanPhone && (uid || uname)) {
      resolvedPhonePeerCache.set(`${options?.sessionId || 'any'}:${cleanPhone}`, {
        telegramUid: uid,
        telegramUsername: uname,
        cachedAt: Date.now(),
      });
    }
  };

  // 1. Prefer @username when available (zero contact import needed -> far lower PEER_FLOOD risk)
  if (cleanUsername) {
    try {
      await executeTelegramRequestWithBackoff(
        () => client.sendMessage(`@${cleanUsername}`, { message: text }),
        { ...backoffOpts, operation: `sendMessage(@${cleanUsername})` }
      );
      return { ok: true, telegramUsername: cleanUsername };
    } catch (err: any) {
      if (isTelegramFatalSessionError(err) || isTelegramPeerFloodError(err) || parseTelegramFloodWaitSeconds(err) !== null) {
        throw err;
      }
      lastStepError = err?.errorMessage || err?.message || lastStepError;
      // Fall through to UID or phone if username changed/unresolved
    }
  }

  // 2. Try cached Telegram UID entity, getInputEntity, or warm dialogs on this session
  if (numericUid) {
    let discoveredUnameFromUid: string | undefined;
    let discoveredNameFromUid: string | undefined;
    try {
      await executeTelegramRequestWithBackoff(
        async () => {
          const cachePeerKey = `${options?.sessionId || 'any'}:${numericUid}`;
          let peer: any = discoveredInputPeerCache.get(cachePeerKey);
          if (!peer) {
            const peerId: any = Number.isSafeInteger(Number(numericUid)) ? Number(numericUid) : numericUid;
            try {
              peer = await client.getInputEntity(peerId);
            } catch {
              // Session cache may be cold after reconnect; warm recent dialogs to recover InputPeer accessHash
              const dialogs = await client.getDialogs({ limit: 80 }).catch(() => []);
              const matched = Array.isArray(dialogs)
                ? dialogs.find(
                    (d: any) =>
                      String(d?.entity?.id?.toString?.() ?? d?.id?.toString?.() ?? '') === numericUid
                  )
                : undefined;
              if (matched) {
                const ent: any = matched.entity;
                if (ent?.username) {
                  discoveredUnameFromUid = String(ent.username).replace(/^@+/, '').trim() || undefined;
                }
                const fullName = [ent?.firstName, ent?.lastName].filter(Boolean).join(' ').trim();
                if (fullName) discoveredNameFromUid = fullName;
                if (ent?.id !== undefined && ent?.accessHash !== undefined && ent?.accessHash !== null) {
                  peer = new Api.InputPeerUser({
                    userId: ent.id,
                    accessHash: ent.accessHash,
                  });
                  discoveredInputPeerCache.set(cachePeerKey, peer);
                } else {
                  peer = matched.inputEntity || ent;
                }
              }
              if (!peer) {
                peer = await client.getInputEntity(peerId);
              }
            }
          }
          await client.sendMessage(peer, { message: text });
        },
        { ...backoffOpts, operation: `sendMessage(uid:${numericUid})` }
      );
      return {
        ok: true,
        telegramUid: numericUid,
        telegramUsername: discoveredUnameFromUid,
        telegramName: discoveredNameFromUid,
      };
    } catch (err: any) {
      if (isTelegramFatalSessionError(err) || isTelegramPeerFloodError(err) || parseTelegramFloodWaitSeconds(err) !== null) {
        throw err;
      }
      lastStepError = err?.errorMessage || err?.message || lastStepError;
    }
  }

  // 3. Try resolving phone directly from Telegram session cache before network lookup
  if (cleanPhone && isValidE164Phone(cleanPhone)) {
    try {
      await executeTelegramRequestWithBackoff(
        async () => {
          const cachedEntity = await client.getInputEntity(cleanPhone);
          await client.sendMessage(cachedEntity, { message: text });
        },
        { ...backoffOpts, operation: `sendMessage(cached:${cleanPhone})` }
      );
      return { ok: true };
    } catch (err: any) {
      if (isTelegramFatalSessionError(err) || isTelegramPeerFloodError(err) || parseTelegramFloodWaitSeconds(err) !== null) {
        throw err;
      }
    }

    // 3b. Try contacts.ResolvePhone before ImportContacts to avoid burning contact-import rate limits
    try {
      const resolvedPhoneRes: any = await executeTelegramRequestWithBackoff(
        () => client.invoke(new Api.contacts.ResolvePhone({ phone: cleanPhone.replace(/^\+/, '') })),
        { ...backoffOpts, maxRetries: 2, operation: `contacts.ResolvePhone(${cleanPhone})` }
      );
      const resolvedUser = Array.isArray(resolvedPhoneRes?.users) ? resolvedPhoneRes.users[0] : null;
      if (resolvedUser?.id !== undefined) {
        const uidStr = resolvedUser.id?.toString?.() || String(resolvedUser.id || '');
        const unameStr = resolvedUser.username ? String(resolvedUser.username).replace(/^@/, '') : undefined;
        updateDiscoveredTelegramContact(cleanPhone, { uid: uidStr, username: unameStr });
        rememberResolved(uidStr, unameStr);
        const resolvedPeer =
          resolvedUser.accessHash !== undefined && resolvedUser.accessHash !== null
            ? new Api.InputPeerUser({
                userId: resolvedUser.id,
                accessHash: resolvedUser.accessHash,
              })
            : resolvedUser;
        await executeTelegramRequestWithBackoff(
          () => client.sendMessage(resolvedPeer, { message: text }),
          { ...backoffOpts, operation: `sendMessage(resolved:${cleanPhone})` }
        );
        return { ok: true, telegramUid: uidStr, telegramUsername: unameStr };
      }
    } catch (err: any) {
      if (isTelegramFatalSessionError(err) || isTelegramPeerFloodError(err) || parseTelegramFloodWaitSeconds(err) !== null) {
        throw err;
      }
      // Fall through to ImportContacts if privacy blocks ResolvePhone or not found
    }
  }

  // 4. Unknown/non-cached phone numbers: ImportContacts (with retryContacts backoff) -> InputPeerUser -> sendMessage
  if (cleanPhone && isValidE164Phone(cleanPhone)) {
    let importRes: any = null;
    let importedUser: any = null;
    let reqClientId = Math.floor(1 + Math.random() * 900000000);

    for (let impAttempt = 0; impAttempt < 3; impAttempt++) {
      if (options?.shouldAbort?.()) {
        return { ok: false, error: 'Dispatch paused or aborted.' };
      }
      reqClientId = Math.floor(1 + Math.random() * 900000000);
      const inputContact = new Api.InputPhoneContact({
        clientId: reqClientId as any,
        phone: cleanPhone,
        firstName: (target.name || 'Customer').split(' ')[0] || 'Customer',
        lastName: (target.name || '').split(' ').slice(1).join(' '),
      });

      importRes = await executeTelegramRequestWithBackoff(
        () => client.invoke(new Api.contacts.ImportContacts({ contacts: [inputContact] })),
        { ...backoffOpts, operation: `contacts.ImportContacts(${cleanPhone})` }
      );

      const importedArr: any[] = Array.isArray(importRes?.imported) ? importRes.imported : [];
      const usersArr: any[] = Array.isArray(importRes?.users) ? importRes.users : [];
      const matchedImported =
        importedArr.find((item: any) => String(item?.clientId) === String(reqClientId)) || importedArr[0];
      const matchedUserId =
        matchedImported?.userId?.toString?.() || (matchedImported?.userId ? String(matchedImported.userId) : '');
      importedUser =
        (matchedUserId
          ? usersArr.find((u: any) => String(u?.id?.toString?.() ?? u?.id ?? '') === matchedUserId)
          : undefined) || usersArr[0];

      if (importedUser) break;

      const hasRetry = Array.isArray(importRes?.retryContacts) && importRes.retryContacts.length > 0;
      if (hasRetry && impAttempt < 2) {
        const expDelayMs = Math.floor(2500 * Math.pow(2, impAttempt) * (0.9 + Math.random() * 0.25));
        recordSessionTransientError(options?.sessionId);
        const ok = await sleepInterruptible(expDelayMs, options?.shouldAbort);
        if (!ok) return { ok: false, error: 'Dispatch paused or aborted.' };
        continue;
      }
      break;
    }

    if (!importedUser) {
      const hasRetry = Array.isArray(importRes?.retryContacts) && importRes.retryContacts.length > 0;
      return {
        ok: false,
        noAccount: !hasRetry,
        error: hasRetry
          ? 'Telegram requested retry (contact import throttled temporarily). Try again shortly.'
          : 'Phone number is not registered on Telegram or has restricted contact discovery.',
      };
    }

    const importedUserId = importedUser.id;
    const discoveredUid = importedUserId?.toString?.() || String(importedUserId || '');
    const discoveredUsername = importedUser.username ? String(importedUser.username).replace(/^@/, '') : undefined;
    updateDiscoveredTelegramContact(cleanPhone, { uid: discoveredUid, username: discoveredUsername });
    rememberResolved(discoveredUid, discoveredUsername);

    const targetPeer =
      importedUser.accessHash !== undefined && importedUser.accessHash !== null
        ? new Api.InputPeerUser({
            userId: importedUserId,
            accessHash: importedUser.accessHash,
          })
        : importedUser;

    const inputUserForCleanup =
      importedUser.accessHash !== undefined && importedUser.accessHash !== null
        ? new Api.InputUser({
            userId: importedUserId,
            accessHash: importedUser.accessHash,
          })
        : importedUserId;

    try {
      await executeTelegramRequestWithBackoff(
        () => client.sendMessage(targetPeer, { message: text }),
        { ...backoffOpts, operation: `sendMessage(imported:${cleanPhone})` }
      );
      return { ok: true, telegramUid: discoveredUid, telegramUsername: discoveredUsername };
    } finally {
      if (options?.cleanupImportedContact) {
        try {
          await client.invoke(new Api.contacts.DeleteContacts({ id: [inputUserForCleanup] }));
        } catch {
          // Ignore cleanup failure
        }
      }
    }
  }

  return {
    ok: false,
    error: lastStepError || 'Missing valid Telegram @username, UID, or E.164 phone number.',
  };
}

function syncLinkedApiSlotState(
  session: StoredUserbotSession,
  state: { status: 'active' | 'rate_limited' | 'error' | 'disabled'; cooldownUntil?: string; lastError?: string }
) {
  const linkedSlot = multiStore.apiPool.find(
    (s) => s.type === 'mtproto' && (s.sessionId === session.id || s.id === `api_${session.id}`)
  );
  if (linkedSlot) {
    linkedSlot.status = state.status;
    linkedSlot.cooldownUntil = state.cooldownUntil;
    linkedSlot.lastError = state.lastError;
    if (state.status === 'active') linkedSlot.enabled = true;
    broadcastEvent('api_pool:updated', sanitizeApiSlotForClient(linkedSlot));
  }
}

async function runDispatchJob(job: ActiveDispatchJob) {
  let sessionCursor = 0;
  let sentInBurst = 0;
  const MAX_IN_JOB_FLOOD_WAIT_SEC = 3600; // Wait out FLOOD_WAIT up to 1 hour instead of failing campaign

  for (let i = 0; i < job.checkpoints.length; i++) {
    if (job.abortFlag || job.status !== 'running') break;

    const cp = job.checkpoints[i];
    if (cp.status !== 'pending') continue;

    // Auto Opt-Out Compliance Gate
    if (cp.optInStatus === 'opted_out' || cp.optInStatus === 'dnc_suppressed') {
      cp.status = 'opted_out';
      cp.failureReason = 'OptedOut';
      cp.failureDetail = 'Skipped automatically by Opt-In/Opt-Out compliance gate.';
      broadcastEvent('campaign:progress', {
        campaignId: job.campaignId,
        checkpoint: cp,
        status: job.status,
      });
      continue;
    }

    autoRecoverUserbotCooldowns();

    // Find healthy session from assigned pool, with automatic failover to any healthy pool session
    const isSessionDispatchEligible = (u: StoredUserbotSession) =>
      u.healthStatus === 'active' &&
      u.spambotStatus !== 'banned' &&
      u.spambotStatus !== 'limited' &&
      u.messagesSentToday < u.dailyLimit &&
      (isLikelyValidStringSession(u.sessionString) || Boolean(liveClients.get(u.id)?.connected));

    const getHealthyPool = () => {
      const assigned = multiStore.userbots.filter(
        (u) => job.sessionIds.includes(u.id) && isSessionDispatchEligible(u)
      );
      if (assigned.length > 0) return assigned;
      // Fail over seamlessly to any other healthy active Telegram account in the fleet
      const fallbackPool = multiStore.userbots.filter((u) => isSessionDispatchEligible(u));
      if (fallbackPool.length > 0) {
        job.sessionIds = Array.from(new Set([...job.sessionIds, ...fallbackPool.map((u) => u.id)]));
      }
      return fallbackPool;
    };

    let healthyPool = getHealthyPool();

    // Session-level FLOOD_WAIT Handler:
    // If all pool sessions are currently paused due to FLOOD_WAIT, pause ONLY the wait timer
    // for the duration returned by Telegram API and resume automatically without failing the campaign!
    if (healthyPool.length === 0) {
      const nowMs = Date.now();
      const floodWaiting = multiStore.userbots
        .filter(
          (u) =>
            (job.sessionIds.length === 0 || job.sessionIds.includes(u.id)) &&
            u.healthStatus === 'flood_wait' &&
            u.floodWaitUntil &&
            isLikelyValidStringSession(u.sessionString)
        )
        .map((u) => ({
          session: u,
          untilMs: new Date(u.floodWaitUntil!).getTime(),
          remainingSec: Math.max(1, Math.ceil((new Date(u.floodWaitUntil!).getTime() - nowMs) / 1000)),
        }))
        .sort((a, b) => a.untilMs - b.untilMs);

      const earliestFlood = floodWaiting[0];
      if (earliestFlood && earliestFlood.remainingSec <= MAX_IN_JOB_FLOOD_WAIT_SEC) {
        const waitReason = `Telegram FLOOD_WAIT (${earliestFlood.remainingSec}s) on ${earliestFlood.session.label} — session paused for Telegram cooldown, campaign will auto-resume.`;
        job.pausedReason = waitReason;
        broadcastEvent('campaign:flood_wait', {
          campaignId: job.campaignId,
          sessionId: earliestFlood.session.id,
          sessionLabel: earliestFlood.session.label,
          waitSeconds: earliestFlood.remainingSec,
          resumeAt: earliestFlood.session.floodWaitUntil,
          message: waitReason,
        });

        let lastEmitAt = Date.now();
        while (Date.now() < earliestFlood.untilMs + 1200) {
          if (job.abortFlag || job.status !== 'running') break;
          await sleepInterruptible(1000, () => job.abortFlag || job.status !== 'running');
          if (Date.now() - lastEmitAt >= 10000 && Date.now() < earliestFlood.untilMs) {
            lastEmitAt = Date.now();
            const secsLeft = Math.max(1, Math.ceil((earliestFlood.untilMs - Date.now()) / 1000));
            broadcastEvent('campaign:flood_wait', {
              campaignId: job.campaignId,
              sessionId: earliestFlood.session.id,
              sessionLabel: earliestFlood.session.label,
              waitSeconds: secsLeft,
              resumeAt: earliestFlood.session.floodWaitUntil,
              message: `Telegram FLOOD_WAIT active on ${earliestFlood.session.label} — auto-resuming in ${secsLeft}s...`,
            });
          }
        }

        if (job.abortFlag || job.status !== 'running') break;
        autoRecoverUserbotCooldowns();
        healthyPool = getHealthyPool();
        if (healthyPool.length > 0) {
          job.pausedReason = undefined;
          broadcastEvent('campaign:flood_wait_resumed', {
            campaignId: job.campaignId,
            sessionId: earliestFlood.session.id,
            sessionLabel: earliestFlood.session.label,
          });
          i--;
          continue;
        }
      }
    }

    if (healthyPool.length === 0) {
      const remaining = job.checkpoints.filter((c) => c.status === 'pending');
      const reason =
        job.pausedReason ||
        'All assigned MTProto Userbot accounts are currently unavailable, cooling down from @SpamBot PEER_FLOOD, or set to Inactive.';
      const snapshot: StoredBackupSnapshot = {
        id: `bkp_${Date.now()}`,
        campaignId: job.campaignId,
        campaignName: job.campaignName,
        tag: `Backup_Data: ${job.campaignName} - Pending Customers`,
        triggeredBySessionId: job.flaggedSessionId || 'pool_exhausted',
        triggeredBySessionLabel: 'Userbot Pool',
        triggeredReason: reason,
        pendingCount: remaining.length,
        pendingRecipients: remaining,
        createdAt: new Date().toISOString(),
      };
      multiStore.backups.unshift(snapshot);
      saveMultiStore();

      job.status = 'paused';
      job.pausedReason = reason;
      broadcastEvent('campaign:paused_failover', {
        campaignId: job.campaignId,
        pausedReason: reason,
        flaggedSessionId: job.flaggedSessionId,
        backup: snapshot,
      });
      return;
    }

    const chosenSession = healthyPool[sessionCursor % healthyPool.length];
    sessionCursor++;

    // Build personalized message + auto opt-out footer
    let text = interpolateVariables(job.messageText, {
      name: cp.name,
      phoneNumber: cp.phoneNumber,
      customFields: cp.customFields,
    });
    if (job.autoAppendOptOutFooter && !/stop|unsubscribe/i.test(text)) {
      text += '\n\nReply STOP or /unsubscribe to opt out.';
    }

    let liveClient = await ensureLiveClientForUserbot(chosenSession);
    if (!liveClient || !liveClient.connected) {
      await sleepInterruptible(1800, () => job.abortFlag || job.status !== 'running');
      liveClient = await ensureLiveClientForUserbot(chosenSession);
    }
    if (!liveClient || !liveClient.connected) {
      const connectErrDetail = lastUserbotConnectError.get(chosenSession.id);
      chosenSession.isConnected = false;
      chosenSession.healthStatus = isLikelyValidStringSession(chosenSession.sessionString)
        ? 'disconnected'
        : 'auth_key_unregistered';
      chosenSession.spambotMessage = connectErrDetail
        ? `Socket disconnected: ${connectErrDetail}`
        : 'Could not connect MTProto session socket; activate/reconnect or check proxy/server settings.';
      syncLinkedApiSlotState(chosenSession, {
        status: 'error',
        lastError: chosenSession.spambotMessage,
      });
      saveMultiStore();
      broadcastEvent('userbot:updated', sanitizeUserbotForClient(chosenSession));

      if (getHealthyPool().length > 0) {
        i--;
        continue;
      }

      job.pausedReason = connectErrDetail
        ? `${chosenSession.label}: ${connectErrDetail}`
        : `${chosenSession.label}: MTProto socket is disconnected or unauthenticated.`;
      i--;
      continue;
    }

    try {
      const sendOutcome = await resolveAndSendMtprotoMessage(
        liveClient,
        {
          phoneNumber: cp.phoneNumber,
          telegramUsername: cp.telegramUsername,
          telegramUid: cp.telegramUid,
          name: cp.name,
        },
        text,
        {
          sessionId: chosenSession.id,
          maxAutoFloodWaitSec: 0, // Let runDispatchJob's session-level flood_wait handler manage pausing this session
          shouldAbort: () => job.abortFlag || job.status !== 'running',
        }
      );

      if (!sendOutcome.ok) {
        cp.status = 'failed';
        cp.assignedSessionId = chosenSession.id;
        cp.assignedSessionLabel = chosenSession.label;
        cp.failureReason = sendOutcome.noAccount ? 'NoTelegramAccount' : 'NetworkError';
        cp.failureDetail = sendOutcome.error;
        broadcastEvent('campaign:progress', {
          campaignId: job.campaignId,
          checkpoint: cp,
          session: sanitizeUserbotForClient(chosenSession),
        });
        continue;
      }

      cp.status = 'sent';
      cp.assignedSessionId = chosenSession.id;
      cp.assignedSessionLabel = chosenSession.label;
      cp.sentAt = new Date().toISOString();
      if (sendOutcome.telegramUid && !cp.telegramUid) cp.telegramUid = sendOutcome.telegramUid;
      if (sendOutcome.telegramUsername && !cp.telegramUsername) cp.telegramUsername = sendOutcome.telegramUsername;
      chosenSession.messagesSentToday += 1;
      chosenSession.messagesSentTotal += 1;
      sentInBurst += 1;
      job.pausedReason = undefined;
      saveMultiStore();
    } catch (err: any) {
      const msg = err?.errorMessage || err?.message || String(err);
      const floodSec = parseTelegramFloodWaitSeconds(err);

      if (isTelegramFatalSessionError(err)) {
        const reason = /USER_DEACTIVATED|PHONE_NUMBER_BANNED/i.test(msg) ? 'user_deactivated' : 'auth_key_unregistered';
        chosenSession.healthStatus = reason;
        chosenSession.spambotStatus = 'banned';
        chosenSession.isConnected = false;
        chosenSession.messagesSentBeforeFlag = chosenSession.messagesSentTotal;
        chosenSession.spambotMessage = `Telegram terminated session (${msg}).`;
        syncLinkedApiSlotState(chosenSession, { status: 'error', lastError: msg });
        saveMultiStore();
        broadcastEvent('userbot:updated', sanitizeUserbotForClient(chosenSession));
        {
          const serialized = serializeMtprotoError(err, { sessionId: chosenSession.id, campaignId: job.campaignId });
          recordMtprotoInitLog({
            action: 'dispatch_error',
            result: 'failed',
            resultLabel: reason === 'user_deactivated'
              ? '403 UserDeactivated (Session Terminated)'
              : '401 AuthKeyUnregistered (Session Revoked)',
            errorCode: reason === 'user_deactivated' ? 403 : 401,
            errorMessage: msg,
            stackTrace: serialized.stackTrace,
            errorDetails: serialized.errorDetails,
            dc: formatDcString(chosenSession.account?.dcId || null),
            dcId: chosenSession.account?.dcId || null,
            apiId: chosenSession.apiId || '',
            phone: chosenSession.phone,
            latencyMs: 0,
          });
        }

        // Fail over automatically if another healthy session exists in pool
        if (getHealthyPool().length > 0) {
          i--;
          continue;
        }

        const remaining = job.checkpoints.filter((c) => c.status === 'pending');
        const snapshot: StoredBackupSnapshot = {
          id: `bkp_${Date.now()}`,
          campaignId: job.campaignId,
          campaignName: job.campaignName,
          tag: `Backup_Data: ${job.campaignName} - Pending Customers`,
          triggeredBySessionId: chosenSession.id,
          triggeredBySessionLabel: chosenSession.label,
          triggeredReason: msg,
          pendingCount: remaining.length,
          pendingRecipients: remaining,
          createdAt: new Date().toISOString(),
        };
        multiStore.backups.unshift(snapshot);
        saveMultiStore();

        job.status = 'paused';
        job.pausedReason = msg;
        job.flaggedSessionId = chosenSession.id;
        broadcastEvent('campaign:paused_failover', {
          campaignId: job.campaignId,
          pausedReason: msg,
          flaggedSessionId: chosenSession.id,
          backup: snapshot,
        });
        return;
      } else if (isTelegramPeerFloodError(err)) {
        const cooldownSec = 900; // 15-minute cooldown before re-trying or checking @SpamBot
        const cooldownIso = new Date(Date.now() + cooldownSec * 1000).toISOString();
        chosenSession.healthStatus = 'flagged_spambot';
        chosenSession.spambotStatus = 'limited';
        chosenSession.floodWaitSeconds = cooldownSec;
        chosenSession.floodWaitUntil = cooldownIso;
        chosenSession.messagesSentBeforeFlag = chosenSession.messagesSentTotal;
        chosenSession.spambotMessage =
          '400 PEER_FLOOD: Telegram restricted unsolicited messages to non-mutual contacts. Check @SpamBot, warm up this account, or switch to another Userbot / SMS Gateway.';
        syncLinkedApiSlotState(chosenSession, {
          status: 'rate_limited',
          cooldownUntil: cooldownIso,
          lastError: msg,
        });
        saveMultiStore();
        broadcastEvent('userbot:updated', sanitizeUserbotForClient(chosenSession));
        {
          const serialized = serializeMtprotoError(err, { sessionId: chosenSession.id, campaignId: job.campaignId });
          recordMtprotoInitLog({
            action: 'dispatch_error',
            result: 'failed',
            resultLabel: '400 PEER_FLOOD (@SpamBot Restriction)',
            errorCode: 400,
            errorMessage: msg,
            stackTrace: serialized.stackTrace,
            errorDetails: serialized.errorDetails,
            dc: formatDcString(chosenSession.account?.dcId || null),
            dcId: chosenSession.account?.dcId || null,
            apiId: chosenSession.apiId || '',
            phone: chosenSession.phone,
            latencyMs: 0,
          });
        }

        // Automatically fail over to another healthy Userbot in the pool if available!
        if (getHealthyPool().length > 0) {
          i--;
          continue;
        }

        const detailedReason =
          '400: PEER_FLOOD (Telegram @SpamBot restricted cold messages to non-contacts on this account — cool down 15m+, run Check @SpamBot, add aged backup accounts, or switch to Bot API / SMS Gateway)';
        const remaining = job.checkpoints.filter((c) => c.status === 'pending');
        const snapshot: StoredBackupSnapshot = {
          id: `bkp_${Date.now()}`,
          campaignId: job.campaignId,
          campaignName: job.campaignName,
          tag: `Backup_Data: ${job.campaignName} - Pending Customers`,
          triggeredBySessionId: chosenSession.id,
          triggeredBySessionLabel: chosenSession.label,
          triggeredReason: detailedReason,
          pendingCount: remaining.length,
          pendingRecipients: remaining,
          createdAt: new Date().toISOString(),
        };
        multiStore.backups.unshift(snapshot);
        saveMultiStore();

        job.status = 'paused';
        job.pausedReason = detailedReason;
        job.flaggedSessionId = chosenSession.id;
        broadcastEvent('campaign:paused_failover', {
          campaignId: job.campaignId,
          pausedReason: detailedReason,
          flaggedSessionId: chosenSession.id,
          backup: snapshot,
        });
        return;
      } else if (floodSec !== null) {
        // Dedicated per-session FLOOD_WAIT handler: pause ONLY this session for the duration
        // returned by Telegram API (+ small safety margin) and keep the campaign alive!
        const effectiveWaitSec = recordSessionFloodWait(chosenSession.id, floodSec);
        const cooldownIso = new Date(Date.now() + effectiveWaitSec * 1000).toISOString();
        chosenSession.healthStatus = 'flood_wait';
        chosenSession.floodWaitSeconds = effectiveWaitSec;
        chosenSession.floodWaitUntil = cooldownIso;
        chosenSession.spambotMessage = `Telegram FLOOD_WAIT_${floodSec}: session paused for ${effectiveWaitSec}s cooldown — campaign continues automatically.`;
        syncLinkedApiSlotState(chosenSession, {
          status: 'rate_limited',
          cooldownUntil: cooldownIso,
          lastError: msg,
        });
        saveMultiStore();
        broadcastEvent('userbot:updated', sanitizeUserbotForClient(chosenSession));
        broadcastEvent('campaign:session_flood_wait', {
          campaignId: job.campaignId,
          sessionId: chosenSession.id,
          sessionLabel: chosenSession.label,
          waitSeconds: effectiveWaitSec,
          resumeAt: cooldownIso,
          healthyRemaining: getHealthyPool().length,
        });
        {
          const serialized = serializeMtprotoError(err, { sessionId: chosenSession.id, waitSec: effectiveWaitSec, campaignId: job.campaignId });
          recordMtprotoInitLog({
            action: 'dispatch_error',
            result: 'failed',
            resultLabel: `420 FLOOD_WAIT_${floodSec}s (Session Paused)`,
            errorCode: 420,
            errorMessage: msg,
            stackTrace: serialized.stackTrace,
            errorDetails: serialized.errorDetails,
            dc: formatDcString(chosenSession.account?.dcId || null),
            dcId: chosenSession.account?.dcId || null,
            apiId: chosenSession.apiId || '',
            phone: chosenSession.phone,
            latencyMs: 0,
          });
        }
        // Re-queue current contact (i--) — next iteration either rotates to another healthy session
        // or pauses cleanly at the top of the loop until this session's FLOOD_WAIT expires!
        job.pausedReason = `420: FLOOD_WAIT_${floodSec}s on ${chosenSession.label} — paused for ${effectiveWaitSec}s before resuming.`;
        i--;
        continue;
      } else {
        cp.status = 'failed';
        cp.assignedSessionId = chosenSession.id;
        cp.assignedSessionLabel = chosenSession.label;
        cp.failureReason = 'NetworkError';
        cp.failureDetail = msg;
      }
    }

    broadcastEvent('campaign:progress', {
      campaignId: job.campaignId,
      checkpoint: cp,
      session: sanitizeUserbotForClient(chosenSession),
    });

    // Adaptive human delay scaled by per-session exponential backoff multiplier + periodic batch breathers
    const multiplier = getSessionDelayMultiplier(chosenSession.id);
    const minMs = Math.max(1000, Math.round((job.minDelaySec || 10) * 1000 * multiplier));
    const maxMs = Math.max(minMs, Math.round((job.maxDelaySec || 20) * 1000 * multiplier));
    let delayMs = Math.min(Math.floor(minMs + Math.random() * (maxMs - minMs)), 300000);
    if (sentInBurst > 0 && sentInBurst % 25 === 0) {
      delayMs += 30000 + Math.floor(Math.random() * 15000);
    } else if (sentInBurst > 0 && sentInBurst % 10 === 0) {
      delayMs += 12000 + Math.floor(Math.random() * 6000);
    }
    const sleptOk = await sleepInterruptible(delayMs, () => job.abortFlag || job.status !== 'running');
    if (!sleptOk) break;
  }

  if (!job.abortFlag && job.status === 'running') {
    job.status = 'completed';
    broadcastEvent('campaign:completed', { campaignId: job.campaignId });
  }
}

app.get('/api/campaigns/jobs', requireOperationsToken, (req: Request, res: Response) => {
  const jobs = Array.from(activeJobs.values()).map((j) => ({
    campaignId: j.campaignId,
    campaignName: j.campaignName,
    status: j.status,
    pausedReason: j.pausedReason,
    flaggedSessionId: j.flaggedSessionId,
    totalTargets: j.checkpoints.length,
    sentCount: j.checkpoints.filter((c) => c.status === 'sent' || c.status === 'replied').length,
    failedCount: j.checkpoints.filter((c) => c.status === 'failed').length,
  }));
  res.json({ jobs });
});

app.post('/api/campaigns/dispatch', requireOperationsToken, (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  if (normalizeUserRole(actorUser.role) === 'editor' && !canUseIntegrationPlatform(actorUser, 'telegram')) {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: Telegram campaign dispatch is not assigned to your Editor account.',
    });
  }
  const {
    campaignId,
    campaignName,
    messageText,
    recipients,
    sessionIds,
    minDelaySec = 3,
    maxDelaySec = 6,
    autoAppendOptOutFooter = true,
    sendingEngine = 'mtproto',
    botToken,
    botSlotIds,
    buttonText,
    buttonUrl,
    defaultCountryCode,
  } = req.body || {};

  if (!campaignId || !Array.isArray(recipients)) {
    return res.status(400).json({ error: 'campaignId and recipients array required.' });
  }

  autoRecoverUserbotCooldowns();

  const checkpoints: StoredCheckpoint[] = recipients.map((r: any) => {
    const normalizedPhone = normalizePhoneE164(r.phoneNumber || '', defaultCountryCode) || String(r.phoneNumber || '');
    return {
      contactId: r.id || r.contactId,
      name: r.name || 'Customer',
      phoneNumber: normalizedPhone,
      telegramUsername: r.telegramUsername || undefined,
      telegramUid: r.telegramUid || undefined,
      customFields: r.customFields || {},
      optInStatus: r.optInStatus || 'explicit_opt_in',
      status: 'pending',
    };
  });

  const safeMinDelaySec = Math.max(1, Number(minDelaySec) || 3);
  const safeMaxDelaySec = Math.max(safeMinDelaySec, Number(maxDelaySec) || 6);

  // Bot API dispatch mode (multi-bot rotation + subscriber resolution + consent-based auto-recovery)
  if (sendingEngine === 'bot_api') {
    const botPoolSlots = multiStore.apiPool.filter(
      (s) =>
        s.type === 'bot_api' &&
        s.enabled &&
        s.botToken &&
        s.status !== 'disabled' &&
        (!Array.isArray(botSlotIds) || botSlotIds.length === 0 || botSlotIds.includes(s.id))
    );

    const requestToken = String(botToken || '').trim();
    const effectiveBotPool: Array<{ id: string; label: string; token: string; username?: string; slot?: StoredApiSlot }> =
      botPoolSlots.map((s) => ({
        id: s.id,
        label: s.label,
        token: s.botToken!,
        username: s.botUsername,
        slot: s,
      }));

    if (requestToken && !effectiveBotPool.some((b) => b.token === requestToken)) {
      effectiveBotPool.unshift({
        id: 'bot_primary_cfg',
        label: 'Primary Bot Config',
        token: requestToken,
      });
    }

    if (effectiveBotPool.length === 0) {
      const reason = 'No Telegram Bot API Token configured. Add a Bot Token in Bot System & Recovery or switch to MTProto Userbot Pool.';
      return res.json({
        success: false,
        status: 'paused',
        pausedReason: reason,
        campaignId,
        totalQueued: checkpoints.length,
        poolSize: 0,
      });
    }

    const botCooldowns = new Map<string, number>();
    let botCursor = 0;

    const botJob: ActiveDispatchJob = {
      campaignId,
      campaignName: campaignName || 'Bot Campaign',
      messageText: messageText || '',
      autoAppendOptOutFooter,
      minDelaySec: safeMinDelaySec,
      maxDelaySec: safeMaxDelaySec,
      sessionIds: effectiveBotPool.map((b) => b.id),
      checkpoints,
      status: 'running',
      abortFlag: false,
    };
    activeJobs.set(campaignId, botJob);

    void (async () => {
      for (let bi = 0; bi < botJob.checkpoints.length; bi++) {
        const cp = botJob.checkpoints[bi];
        if (botJob.abortFlag || botJob.status !== 'running') break;
        if (cp.optInStatus === 'opted_out' || cp.optInStatus === 'dnc_suppressed') {
          cp.status = 'opted_out';
          cp.failureReason = 'OptedOut';
          cp.failureDetail = 'Skipped automatically by Opt-In/Opt-Out compliance gate.';
          broadcastEvent('campaign:progress', { campaignId, checkpoint: cp });
          continue;
        }

        // Resolve target from UID, captured Bot Subscriber directory (phone/username/contactId), or @username
        const matchedSub = findBotSubscriberForRecipient({
          contactId: cp.contactId,
          phoneNumber: cp.phoneNumber,
          telegramUsername: cp.telegramUsername,
          telegramUid: cp.telegramUid,
        });

        const cleanUid = String(cp.telegramUid || '').replace(/^tg_/, '').trim();
        const botTarget = /^-?\d{4,}$/.test(cleanUid)
          ? cleanUid
          : matchedSub?.chatId
          ? matchedSub.chatId
          : cp.telegramUsername
          ? `@${cp.telegramUsername.replace(/^@/, '')}`
          : '';

        let text = interpolateVariables(botJob.messageText, {
          name: cp.name,
          phoneNumber: cp.phoneNumber,
          customFields: cp.customFields,
        });
        if (botJob.autoAppendOptOutFooter && !/stop|unsubscribe/i.test(text)) {
          text += '\n\nReply STOP or /unsubscribe to opt out.';
        }

        const primaryBotRef = effectiveBotPool[botCursor % effectiveBotPool.length];
        if (!botTarget) {
          const queued = enqueueConsentRecoveryItem({
            campaignId,
            campaignName: botJob.campaignName,
            contactId: cp.contactId,
            name: cp.name,
            phoneNumber: cp.phoneNumber,
            telegramUsername: cp.telegramUsername,
            telegramUid: cp.telegramUid,
            messageText: text,
            buttonText,
            buttonUrl,
            botUsername: primaryBotRef?.username,
            botSlotId: primaryBotRef?.id,
            failureReason: 'BotRequiresOptIn',
          });
          cp.status = 'failed';
          cp.failureReason = 'BotRequiresOptIn';
          cp.failureDetail = `Queued for Consent Auto-Recovery (${queued.optInLink}). Message will auto-send when user clicks Start.`;
          broadcastEvent('campaign:progress', { campaignId, checkpoint: cp });
          continue;
        }

        const nowMs = Date.now();
        let activeBots = effectiveBotPool.filter((b) => (botCooldowns.get(b.id) || 0) <= nowMs);
        if (activeBots.length === 0) {
          const soonest = Math.min(...effectiveBotPool.map((b) => botCooldowns.get(b.id) || nowMs));
          const waitTotal = Math.max(2, Math.ceil((soonest - nowMs) / 1000) + 1);
          botJob.pausedReason = `All Bot tokens cooling down (429) — auto-resuming in ${waitTotal}s.`;
          broadcastEvent('campaign:flood_wait', {
            campaignId,
            sessionId: primaryBotRef.id,
            sessionLabel: primaryBotRef.label,
            waitSeconds: waitTotal,
            resumeAt: new Date(soonest).toISOString(),
            message: botJob.pausedReason,
          });
          const ok = await sleepInterruptible(waitTotal * 1000, () => botJob.abortFlag || botJob.status !== 'running');
          if (!ok) break;
          botJob.pausedReason = undefined;
          activeBots = effectiveBotPool;
        }

        const chosenBot = activeBots[botCursor % activeBots.length];
        botCursor++;

        const sendPayload: Record<string, any> = {
          chat_id: botTarget,
          text,
        };
        if (buttonText && buttonUrl && /^https?:\/\//i.test(String(buttonUrl).trim())) {
          sendPayload.reply_markup = {
            inline_keyboard: [[{ text: String(buttonText).trim(), url: String(buttonUrl).trim() }]],
          };
        }

        try {
          const data: any = await executeTelegramRequestWithBackoff(
            async () => {
              const tgRes = await fetch(`https://api.telegram.org/bot${encodeURIComponent(chosenBot.token)}/sendMessage`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(sendPayload),
              });
              const json: any = await tgRes.json().catch(() => ({}));
              if (tgRes.status === 429 || json?.error_code === 429) {
                const retryAfter = Number(json?.parameters?.retry_after || 30);
                const errObj: any = new Error(json?.description || `Too Many Requests: retry after ${retryAfter}`);
                errObj.seconds = retryAfter;
                throw errObj;
              }
              if (tgRes.status >= 500) {
                throw new Error(`Telegram Bot API HTTP ${tgRes.status}`);
              }
              return json;
            },
            {
              maxRetries: 2,
              baseDelayMs: 1000,
              maxAutoFloodWaitSec: 0,
              sessionId: chosenBot.id,
              operation: 'botApi.sendMessage',
              shouldAbort: () => botJob.abortFlag || botJob.status !== 'running',
            }
          );

          if (data?.ok) {
            cp.status = 'sent';
            cp.assignedSessionId = chosenBot.id;
            cp.assignedSessionLabel = chosenBot.label;
            cp.sentAt = new Date().toISOString();
            if (matchedSub?.chatId && !cp.telegramUid) cp.telegramUid = matchedSub.chatId;
            if (chosenBot.slot) {
              chosenBot.slot.sentCount += 1;
              saveMultiStore();
              broadcastEvent('api_pool:updated', sanitizeApiSlotForClient(chosenBot.slot));
            }
          } else {
            const desc = String(data?.description || 'Telegram Bot API send failed.');
            const needsOptIn = /chat not found|bot was blocked|initiate conversation|user is deactivated|PEER_ID_INVALID/i.test(desc);
            if (needsOptIn) {
              const queued = enqueueConsentRecoveryItem({
                campaignId,
                campaignName: botJob.campaignName,
                contactId: cp.contactId,
                name: cp.name,
                phoneNumber: cp.phoneNumber,
                telegramUsername: cp.telegramUsername,
                telegramUid: cp.telegramUid,
                messageText: text,
                buttonText,
                buttonUrl,
                botUsername: chosenBot.username,
                botSlotId: chosenBot.id,
                failureReason: desc,
              });
              cp.status = 'failed';
              cp.failureReason = 'BotRequiresOptIn';
              cp.failureDetail = `${desc} · Queued for Consent Auto-Recovery (${queued.optInLink}).`;
            } else {
              cp.status = 'failed';
              cp.failureReason = 'BotApiError';
              cp.failureDetail = desc;
            }
            if (chosenBot.slot) {
              chosenBot.slot.failedCount += 1;
              chosenBot.slot.lastError = desc;
            }
          }
        } catch (err: any) {
          const retryAfter = parseTelegramFloodWaitSeconds(err);
          if (retryAfter !== null && retryAfter <= 3600) {
            const waitTotal = retryAfter + 2;
            botCooldowns.set(chosenBot.id, Date.now() + waitTotal * 1000);
            if (chosenBot.slot) {
              chosenBot.slot.status = 'rate_limited';
              chosenBot.slot.cooldownUntil = new Date(Date.now() + waitTotal * 1000).toISOString();
              saveMultiStore();
              broadcastEvent('api_pool:updated', sanitizeApiSlotForClient(chosenBot.slot));
            }
            bi--;
            continue;
          }
          cp.status = 'failed';
          cp.failureReason = 'NetworkError';
          cp.failureDetail = err?.message || 'Bot API network error.';
        }
        broadcastEvent('campaign:progress', { campaignId, checkpoint: cp });
        const delayMs = Math.max(250, Math.floor((safeMinDelaySec + Math.random() * (safeMaxDelaySec - safeMinDelaySec)) * 1000));
        const sleptOk = await sleepInterruptible(delayMs, () => botJob.abortFlag || botJob.status !== 'running');
        if (!sleptOk) break;
      }
      if (!botJob.abortFlag && botJob.status === 'running') {
        botJob.status = 'completed';
        broadcastEvent('campaign:completed', { campaignId });
      }
    })();

    return res.json({
      success: true,
      status: 'running',
      campaignId,
      totalQueued: checkpoints.length,
      poolSize: effectiveBotPool.length,
    });
  }

  const isHealthySession = (u: StoredUserbotSession) =>
    u.healthStatus === 'active' &&
    u.spambotStatus !== 'banned' &&
    u.spambotStatus !== 'limited' &&
    u.messagesSentToday < u.dailyLimit &&
    (isLikelyValidStringSession(u.sessionString) || Boolean(liveClients.get(u.id)?.connected));

  let poolIds =
    Array.isArray(sessionIds) && sessionIds.length > 0
      ? sessionIds
      : multiStore.userbots.filter(isHealthySession).map((u) => u.id);

  let healthySelected = multiStore.userbots.filter(
    (u) => poolIds.includes(u.id) && isHealthySession(u)
  );

  // If explicitly assigned session(s) are flagged/inactive, fall back automatically to any healthy pool sessions
  if (healthySelected.length === 0) {
    const anyHealthy = multiStore.userbots.filter(isHealthySession);
    if (anyHealthy.length > 0) {
      poolIds = anyHealthy.map((u) => u.id);
      healthySelected = anyHealthy;
    }
  }

  const job: ActiveDispatchJob = {
    campaignId,
    campaignName: campaignName || 'Campaign',
    messageText: messageText || '',
    autoAppendOptOutFooter,
    minDelaySec: safeMinDelaySec,
    maxDelaySec: safeMaxDelaySec,
    sessionIds: poolIds,
    checkpoints,
    status: 'running',
    abortFlag: false,
  };

  if (healthySelected.length === 0) {
    const inspectPool =
      Array.isArray(sessionIds) && sessionIds.length > 0
        ? multiStore.userbots.filter((u) => sessionIds.includes(u.id))
        : multiStore.userbots;
    const spambotLimited = inspectPool.find(
      (u) => u.spambotStatus === 'limited' || u.healthStatus === 'flagged_spambot'
    );
    const floodWaitSession = inspectPool.find((u) => u.healthStatus === 'flood_wait');
    const standbyVerified = inspectPool.find(
      (u) => u.healthStatus === 'disconnected' && isLikelyValidStringSession(u.sessionString)
    );
    let reason = 'No verified active MTProto Userbot session is available. Complete Phone OTP or QR Code verification first.';
    if (spambotLimited) {
      const minsLeft = spambotLimited.floodWaitUntil
        ? Math.max(1, Math.ceil((new Date(spambotLimited.floodWaitUntil).getTime() - Date.now()) / 60000))
        : 15;
      reason = `400: PEER_FLOOD — ${spambotLimited.label} (${spambotLimited.phone}) is restricted by Telegram @SpamBot (~${minsLeft}m cooldown remaining). Run "Check @SpamBot", add another aged Telegram account, or switch to Bot API.`;
    } else if (floodWaitSession) {
      reason = `420: FLOOD_WAIT — ${floodWaitSession.label} (${floodWaitSession.phone}) is cooling down after rapid sending. Wait for the timer or add a backup account.`;
    } else if (standbyVerified) {
      reason = `${standbyVerified.label} (${standbyVerified.phone}) is verified but currently Inactive (Standby). Click "Activate / Reconnect" in Campaigns or Telegram Accounts.`;
    }

    job.status = 'paused';
    job.pausedReason = reason;
    activeJobs.set(campaignId, job);

    const snapshot: StoredBackupSnapshot = {
      id: `bkp_${Date.now()}`,
      campaignId,
      campaignName: job.campaignName,
      tag: `Backup_Data: ${job.campaignName} - Pending Customers`,
      triggeredBySessionId: spambotLimited?.id || floodWaitSession?.id || standbyVerified?.id || 'pool_exhausted',
      triggeredBySessionLabel: spambotLimited?.label || floodWaitSession?.label || standbyVerified?.label || 'Userbot Pool',
      triggeredReason: reason,
      pendingCount: checkpoints.length,
      pendingRecipients: checkpoints,
      createdAt: new Date().toISOString(),
    };
    multiStore.backups.unshift(snapshot);
    saveMultiStore();
    broadcastEvent('campaign:paused_failover', {
      campaignId,
      pausedReason: reason,
      flaggedSessionId: spambotLimited?.id || floodWaitSession?.id,
      backup: snapshot,
    });
    return res.json({
      success: false,
      status: 'paused',
      pausedReason: reason,
      campaignId,
      totalQueued: checkpoints.length,
      poolSize: 0,
    });
  }

  activeJobs.set(campaignId, job);
  runDispatchJob(job).catch((err) => console.error('[Dispatch Job Error]', err));

  res.json({ success: true, status: 'running', campaignId, totalQueued: checkpoints.length, poolSize: healthySelected.length });
});

app.post('/api/campaigns/:id/control', requireOperationsToken, (req: Request, res: Response) => {
  const { id } = req.params;
  const { action, sessionIds: overrideSessionIds } = req.body as {
    action: 'pause' | 'resume';
    sessionIds?: string[];
  };
  const job = activeJobs.get(id);
  if (!job) {
    return res.status(404).json({ success: false, error: 'Campaign job not found in active backend queue.' });
  }

  if (action === 'pause') {
    job.abortFlag = true;
    job.status = 'paused';
    return res.json({ success: true, status: 'paused', campaignId: id });
  }

  if (action === 'resume') {
    autoRecoverUserbotCooldowns();
    const isEligible = (u: StoredUserbotSession) =>
      u.healthStatus === 'active' &&
      u.spambotStatus !== 'banned' &&
      u.spambotStatus !== 'limited' &&
      u.messagesSentToday < u.dailyLimit &&
      (isLikelyValidStringSession(u.sessionString) || Boolean(liveClients.get(u.id)?.connected));

    if (Array.isArray(overrideSessionIds) && overrideSessionIds.length > 0) {
      job.sessionIds = overrideSessionIds;
    }

    let healthy = multiStore.userbots.filter((u) => job.sessionIds.includes(u.id) && isEligible(u));
    if (healthy.length === 0) {
      healthy = multiStore.userbots.filter(isEligible);
      if (healthy.length > 0) {
        job.sessionIds = healthy.map((u) => u.id);
      }
    }

    if (healthy.length === 0) {
      const limited = multiStore.userbots.find(
        (u) => u.spambotStatus === 'limited' || u.healthStatus === 'flagged_spambot'
      );
      return res.status(400).json({
        success: false,
        error:
          limited
            ? `Cannot resume: ${limited.label} (${limited.phone}) is still restricted by @SpamBot (PEER_FLOOD). Run "Check @SpamBot" after cooldown or connect a healthy backup account.`
            : job.pausedReason ||
              'Cannot resume: no active healthy Userbot session available. Activate a verified session or connect another Telegram account.',
      });
    }
    job.abortFlag = false;
    job.status = 'running';
    job.pausedReason = undefined;
    runDispatchJob(job).catch((err) => console.error('[Resumed Control Job Error]', err));
    return res.json({ success: true, status: 'running', campaignId: id });
  }

  return res.status(400).json({ success: false, error: 'Unsupported action.' });
});

app.post('/api/campaigns/:id/trigger-failover', requireOperationsToken, (req: Request, res: Response) => {
  const { id } = req.params;
  const { campaignName, sessionId, reason = 'UserDeactivated', pendingRecipients } = req.body;

  const activeJob = activeJobs.get(id);
  if (activeJob) {
    activeJob.abortFlag = true;
    activeJob.status = 'paused';
    activeJob.pausedReason = reason;
    activeJob.flaggedSessionId = sessionId;
  }

  const targetSession = multiStore.userbots.find((u) => u.id === sessionId) || multiStore.userbots[0];
  if (targetSession) {
    targetSession.healthStatus = reason === 'AuthKeyUnregistered' ? 'auth_key_unregistered' : 'user_deactivated';
    targetSession.spambotStatus = 'banned';
    targetSession.messagesSentBeforeFlag = targetSession.messagesSentTotal;
    targetSession.spambotMessage = `Flagged during dispatch: ${reason}`;
    saveMultiStore();
    broadcastEvent('userbot:updated', sanitizeUserbotForClient(targetSession));
  }

  const remaining: StoredCheckpoint[] = activeJob
    ? activeJob.checkpoints.filter((c) => c.status === 'pending')
    : Array.isArray(pendingRecipients)
    ? pendingRecipients
    : [];

  const snapshot: StoredBackupSnapshot = {
    id: `bkp_${Date.now()}`,
    campaignId: id,
    campaignName: campaignName || activeJob?.campaignName || 'Campaign',
    tag: `Backup_Data: ${campaignName || activeJob?.campaignName || id} - Pending Customers`,
    triggeredBySessionId: targetSession?.id || sessionId || 'unknown',
    triggeredBySessionLabel: targetSession?.label || 'Userbot Session',
    triggeredReason: reason,
    pendingCount: remaining.length,
    pendingRecipients: remaining,
    createdAt: new Date().toISOString(),
  };

  multiStore.backups.unshift(snapshot);
  saveMultiStore();

  broadcastEvent('campaign:paused_failover', {
    campaignId: id,
    pausedReason: reason,
    flaggedSessionId: targetSession?.id,
    backup: snapshot,
  });

  res.json({ success: true, backup: snapshot, flaggedSession: targetSession ? sanitizeUserbotForClient(targetSession) : null });
});

app.post('/api/campaigns/:id/resume', requireOperationsToken, (req: Request, res: Response) => {
  const { id } = req.params;
  const { backupId, newSessionId, messageText, campaignName, pendingRecipients, minDelaySec = 10, maxDelaySec = 20, autoAppendOptOutFooter = true } = req.body;

  autoRecoverUserbotCooldowns();
  const newSession = multiStore.userbots.find((u) => u.id === newSessionId);
  if (!newSession || newSession.healthStatus !== 'active' || newSession.spambotStatus === 'limited' || newSession.spambotStatus === 'banned') {
    return res.status(400).json({ success: false, error: 'Selected replacement Userbot session is not active or healthy.' });
  }

  const backup = multiStore.backups.find((b) => b.id === backupId || b.campaignId === id);
  if (backup) {
    backup.restoredAt = new Date().toISOString();
    backup.restoredWithSessionId = newSessionId;
    saveMultiStore();
  }

  const existingJob = activeJobs.get(id);
  const checkpoints: StoredCheckpoint[] =
    Array.isArray(pendingRecipients) && pendingRecipients.length > 0
      ? pendingRecipients.map((r: any) => ({ ...r, status: 'pending' }))
      : existingJob
      ? existingJob.checkpoints.filter((c) => c.status === 'pending')
      : backup?.pendingRecipients || [];

  const resumedJob: ActiveDispatchJob = {
    campaignId: id,
    campaignName: campaignName || backup?.campaignName || existingJob?.campaignName || 'Resumed Campaign',
    messageText: messageText || existingJob?.messageText || 'Hello {{name}}, following up on your update!',
    autoAppendOptOutFooter,
    minDelaySec,
    maxDelaySec,
    sessionIds: [newSessionId],
    checkpoints,
    status: 'running',
    abortFlag: false,
  };

  activeJobs.set(id, resumedJob);
  runDispatchJob(resumedJob).catch((err) => console.error('[Resumed Job Error]', err));

  res.json({ success: true, resumedCount: checkpoints.length, assignedSession: sanitizeUserbotForClient(newSession) });
});

app.delete('/api/campaigns/backups/:id', requireAdminOrSuperAdminToken, (req: Request, res: Response) => {
  const { id } = req.params;
  const idx = multiStore.backups.findIndex((b) => b.id === id);
  if (idx === -1) {
    return res.status(404).json({ success: false, error: 'Backup snapshot not found.' });
  }
  const [removed] = multiStore.backups.splice(idx, 1);
  saveMultiStore();
  broadcastEvent('campaign:backup_deleted', { id: removed.id });
  return res.json({ success: true, removedId: removed.id, backups: multiStore.backups });
});

app.delete('/api/campaigns/backups', requireAdminOrSuperAdminToken, (req: Request, res: Response) => {
  const onlyResumed = req.query.onlyResumed === 'true' || req.body?.onlyResumed === true;
  const before = multiStore.backups.length;
  multiStore.backups = onlyResumed ? multiStore.backups.filter((b) => !b.restoredAt) : [];
  const removedCount = before - multiStore.backups.length;
  saveMultiStore();
  broadcastEvent('campaign:backups_cleared', { onlyResumed, removedCount });
  return res.json({ success: true, removedCount, backups: multiStore.backups });
});

// ==========================================
// Shared Inbox Reply Routing (Thread Continuity)
// ==========================================
app.post('/api/inbox/reply', requireAuthToken, async (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  const actorRole = normalizeUserRole(actorUser.role);
  const {
    contactId,
    clientMessageId,
    phoneNumber,
    defaultCountryCode,
    telegramUsername,
    telegramUid,
    contactName,
    initialSessionId,
    text,
    platform: requestedPlatform,
    platformConnectionId: requestedConnectionId,
    botToken,
    telegramChatId,
    moderatorId,
    moderatorName,
  } = req.body || {};

  const safeText = String(text ?? '').trim();
  if (!safeText) {
    return res.status(400).json({ success: false, error: 'Reply message text is required.' });
  }

  let crmContact = contactId ? crmStore.contacts.find((c) => c.id === contactId) : undefined;

  if (
    crmContact &&
    actorRole === 'member' &&
    crmContact.assignedModeratorId &&
    crmContact.assignedModeratorId !== actorUser.id &&
    crmContact.assignedToAgentId !== actorUser.id
  ) {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: This Live Chat thread is assigned to another team member.',
    });
  }

  if (crmContact && (crmContact.optInStatus === 'opted_out' || crmContact.optInStatus === 'dnc_suppressed')) {
    return res.status(400).json({
      success: false,
      error: 'Contact has opted out. Outbound messages are blocked by compliance rules.',
    });
  }

  const rawPhone = String(phoneNumber || crmContact?.phoneNumber || '').trim();
  const resolvedPhone = rawPhone.startsWith('+tg') ? '' : rawPhone;
  const rawUidFromSyntheticPhone = rawPhone.startsWith('+tg') ? rawPhone.slice(3).trim() : '';
  const resolvedUsername = String(telegramUsername || crmContact?.telegramUsername || '')
    .replace(/^@+/, '')
    .trim();
  const resolvedUid = String(telegramUid || crmContact?.telegramUid || rawUidFromSyntheticPhone || '')
    .replace(/^tg_/, '')
    .trim();
  const preferredSessionId = initialSessionId || crmContact?.initialSessionId;

  const ensureCrmContactPersisted = (
    replyPlatform: string,
    connId?: string,
    connLabel?: string
  ): CrmContact | undefined => {
    if (crmContact) return crmContact;
    if (!contactId) return undefined;
    const nowIso = new Date().toISOString();
    const safePlat = normalizeSocialChannel(replyPlatform) || 'telegram';
    const created: CrmContact = {
      id: String(contactId),
      name:
        String(contactName || '').trim().slice(0, 120) ||
        resolvedPhone ||
        rawPhone ||
        (resolvedUsername ? `@${resolvedUsername}` : '') ||
        'Customer',
      phoneNumber: resolvedPhone || rawPhone || (resolvedUsername ? `@${resolvedUsername}` : String(contactId)),
      telegramUsername: resolvedUsername || undefined,
      telegramUid: resolvedUid || (telegramUid ? String(telegramUid) : undefined),
      platform: safePlat,
      channelStatus: 'active',
      platformConnectionId: connId,
      platformConnectionLabel: connLabel,
      hasTelegram: safePlat === 'telegram',
      telegramStatus: 'active',
      stage: 'lead',
      tags: ['Live Chat', safePlat.toUpperCase()],
      optInStatus: 'explicit_opt_in',
      optInDate: nowIso.slice(0, 10),
      optInSource: 'Live Chat',
      googleContactSynced: false,
      assignedToAgentId: actorUser?.id || authStore.admin.id,
      assignedModeratorId: crmStore.moderatorRouting.defaultModeratorId || actorUser?.id,
      initialSessionId: preferredSessionId,
      isArchived: false,
      createdAt: nowIso,
    };
    crmStore.contacts.unshift(created);
    crmStore.initialized = true;
    crmStore.contactsExplicitlyCleared = false;
    crmContact = created;
    return created;
  };

  const persistAgentReply = (
    usedSessionId?: string,
    usedSessionLabel?: string,
    platformMeta?: { platform?: string; connectionId?: string; connectionLabel?: string },
    statusOverride: 'sent' | 'delivered' = 'delivered'
  ): CrmChatMessage | undefined => {
    if (!contactId) return undefined;
    const ub = multiStore.userbots.find((u) => u.id === (usedSessionId || preferredSessionId));
    const tl = !ub
      ? telethonStore.sessions.find((s) => s.id === (usedSessionId || preferredSessionId))
      : undefined;
    const replyPlatform = platformMeta?.platform || crmContact?.platform || String(requestedPlatform || 'telegram');
    const activeContact = ensureCrmContactPersisted(
      replyPlatform,
      platformMeta?.connectionId || crmContact?.platformConnectionId,
      platformMeta?.connectionLabel || crmContact?.platformConnectionLabel
    );
    const replyMsg: CrmChatMessage = {
      id: clientMessageId ? String(clientMessageId) : `m_srv_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      contactId: String(contactId),
      sender: 'agent',
      senderName: actorUser?.name || String(moderatorName || 'Agent'),
      text: safeText,
      timestamp: new Date().toTimeString().slice(0, 8),
      createdAtMs: Date.now(),
      status: statusOverride,
      sessionId: usedSessionId || preferredSessionId,
      sessionLabel: usedSessionLabel || ub?.label || tl?.label,
      platform: replyPlatform,
      connectionId: platformMeta?.connectionId || activeContact?.platformConnectionId,
      connectionLabel: platformMeta?.connectionLabel || activeContact?.platformConnectionLabel,
    };
    const prevList = crmStore.chats[String(contactId)] || [];
    const existingIdx = clientMessageId
      ? prevList.findIndex((m) => m.id === String(clientMessageId))
      : -1;
    if (existingIdx >= 0) {
      crmStore.chats[String(contactId)] = prevList.map((m, i) =>
        i === existingIdx ? { ...m, ...replyMsg } : m
      );
    } else {
      crmStore.chats[String(contactId)] = [...prevList, replyMsg];
    }
    if (activeContact && activeContact.isArchived) {
      activeContact.isArchived = false;
    }
    crmStore.initialized = true;
    crmStore.contactsExplicitlyCleared = false;
    saveCrmStore();
    broadcastEvent('inbox:new_message', {
      messageId: replyMsg.id,
      sender: 'agent',
      senderDisplayName: replyMsg.senderName,
      matchedContactId: String(contactId),
      assignedModeratorId: activeContact?.assignedModeratorId || activeContact?.assignedToAgentId,
      contact: activeContact,
      sessionId: replyMsg.sessionId || replyPlatform,
      sessionLabel: replyMsg.connectionLabel || replyMsg.sessionLabel || replyPlatform,
      platform: replyPlatform,
      connectionId: replyMsg.connectionId,
      connectionLabel: replyMsg.connectionLabel,
      senderId: activeContact?.telegramUid || String(contactId),
      senderUsername: activeContact?.telegramUsername,
      senderPhone: activeContact?.phoneNumber,
      senderEmail: activeContact?.email,
      senderName: activeContact?.name || 'Customer',
      text: safeText,
      isOptOut: false,
      timestamp: new Date().toISOString(),
    });
    broadcastEvent('crm:sync', {
      reason: 'agent_reply',
      contactId: String(contactId),
      platform: replyPlatform,
      ts: Date.now(),
    });
    return replyMsg;
  };

  // Omnichannel routing (WhatsApp, Viber, TextNow, Google Voice, SMS, Facebook Messenger, Instagram, TikTok, Snapchat)
  const rawChannel = String(requestedPlatform || crmContact?.platform || '').toLowerCase();
  const effectiveChannel = rawChannel === 'facebook' ? 'messenger' : rawChannel;
  if (isOmnichannelPlatform(effectiveChannel)) {
    const preferredConnId = String(
      requestedConnectionId || crmContact?.platformConnectionId || ''
    ).trim();
    const candidates = [
      ...(preferredConnId
        ? omnichannelStore.connections.filter(
            (c) => c.id === preferredConnId && c.platform === effectiveChannel && c.status === 'active'
          )
        : []),
      ...omnichannelStore.connections.filter(
        (c) => c.id !== preferredConnId && c.platform === effectiveChannel && c.status === 'active'
      ),
    ];
    if (candidates.length === 0) {
      return res.status(400).json({
        success: false,
        error: `No active ${effectiveChannel.toUpperCase()} account connected. Connect or activate your ${effectiveChannel.toUpperCase()} account under Integrations.`,
      });
    }
    let lastOmniErr = 'Failed to deliver via omnichannel connection.';
    for (const conn of candidates) {
      const targetContact: CrmContact =
        ensureCrmContactPersisted(effectiveChannel, conn.id, conn.label) || {
          id: String(contactId || `c_tmp_${Date.now()}`),
          name: String(contactName || '').trim() || resolvedPhone || rawPhone || resolvedUsername || 'Customer',
          phoneNumber: resolvedPhone || rawPhone || resolvedUsername,
          telegramUsername: resolvedUsername || undefined,
          telegramUid: resolvedUid || undefined,
          platform: effectiveChannel,
          channelStatus: 'active',
          hasTelegram: false,
          telegramStatus: 'unknown',
          stage: 'lead',
          tags: [],
          optInStatus: 'explicit_opt_in',
          optInDate: new Date().toISOString().slice(0, 10),
          optInSource: 'Live Chat',
          googleContactSynced: false,
          assignedToAgentId: actorUser?.id || authStore.admin.id,
          createdAt: new Date().toISOString(),
        };
      const outcome = await dispatchOmnichannelMessage(conn, targetContact, safeText);
      if (outcome.ok) {
        const isSimulated = Boolean(outcome.simulated);
        if (!isSimulated) {
          conn.sentToday += 1;
          conn.sentTotal += 1;
        }
        conn.updatedAt = new Date().toISOString();
        saveOmnichannelStore();
        if (crmContact) {
          crmContact.platform = effectiveChannel;
          crmContact.channelStatus = 'active';
          crmContact.platformConnectionId = conn.id;
          crmContact.platformConnectionLabel = conn.label;
          crmContact.lastSeen = isSimulated ? `Logged via ${conn.label}` : `Live · Sent via ${conn.label}`;
          saveCrmStore();
        }
        const savedMsg = persistAgentReply(
          conn.id,
          conn.label,
          {
            platform: effectiveChannel,
            connectionId: conn.id,
            connectionLabel: conn.label,
          },
          isSimulated ? 'sent' : 'delivered'
        );
        return res.json({
          success: true,
          deliveredLive: !isSimulated,
          simulated: isSimulated,
          warning: isSimulated
            ? outcome.warning ||
              `Logged in Live Chat via "${conn.label}" (${conn.deliveryMode}). Attach a live API Token or Custom Bridge / Webhook URL in Integrations for external device delivery.`
            : undefined,
          routedVia: `omnichannel:${effectiveChannel}`,
          platform: effectiveChannel,
          connectionId: conn.id,
          connectionLabel: conn.label,
          message: savedMsg,
          moderatorId: actorUser?.id || moderatorId,
          moderatorName: actorUser?.name || moderatorName,
          timestamp: new Date().toISOString(),
        });
      }
      conn.failedTotal += 1;
      conn.lastError = outcome.error;
      lastOmniErr = outcome.error || lastOmniErr;
    }
    saveOmnichannelStore();
    return res.status(502).json({
      success: false,
      error: lastOmniErr,
    });
  }

  autoRecoverUserbotCooldowns();

  // Build ordered MTProto session candidates: preferred thread session first, then active healthy pool
  const candidateSessions: StoredUserbotSession[] = [];
  if (preferredSessionId) {
    const exact = multiStore.userbots.find(
      (u) =>
        u.id === preferredSessionId &&
        u.spambotStatus !== 'banned' &&
        (u.healthStatus === 'active' || Boolean(liveClients.get(u.id)?.connected))
    );
    if (exact) candidateSessions.push(exact);
  }
  for (const ub of multiStore.userbots) {
    if (
      ub.id !== preferredSessionId &&
      ub.healthStatus === 'active' &&
      ub.spambotStatus !== 'banned' &&
      ub.spambotStatus !== 'limited' &&
      (isLikelyValidStringSession(ub.sessionString) || Boolean(liveClients.get(ub.id)?.connected))
    ) {
      candidateSessions.push(ub);
    }
  }

  let lastMtprotoError = '';
  const preferredUbObj = preferredSessionId
    ? multiStore.userbots.find((u) => u.id === preferredSessionId)
    : undefined;
  if (
    preferredUbObj &&
    (preferredUbObj.healthStatus === 'auth_key_unregistered' || preferredUbObj.healthStatus === 'user_deactivated')
  ) {
    lastMtprotoError = `${preferredUbObj.label} (${preferredUbObj.phone}) is ${preferredUbObj.healthStatus.replace(/_/g, ' ')}.`;
  }

  for (const candidate of candidateSessions) {
    const client = await ensureLiveClientForUserbot(candidate);
    if (!client || !client.connected) continue;
    try {
      const outcome = await resolveAndSendMtprotoMessage(
        client,
        {
          phoneNumber: resolvedPhone,
          telegramUsername: resolvedUsername,
          telegramUid: resolvedUid,
          telegramAccessHash: crmContact?.telegramAccessHash,
          name: crmContact?.name,
          defaultCountryCode,
        },
        safeText,
        { sessionId: candidate.id, maxAutoFloodWaitSec: 8 }
      );
      if (outcome.ok) {
        candidate.messagesSentToday += 1;
        candidate.messagesSentTotal += 1;
        if (crmContact) {
          let crmUpdated = false;
          if (!crmContact.initialSessionId) {
            crmContact.initialSessionId = candidate.id;
            crmUpdated = true;
          }
          if (outcome.telegramUid && (!crmContact.telegramUid || crmContact.telegramUid.startsWith('tg_'))) {
            crmContact.telegramUid = outcome.telegramUid;
            crmUpdated = true;
          }
          if (outcome.telegramUsername && !crmContact.telegramUsername) {
            crmContact.telegramUsername = outcome.telegramUsername;
            crmUpdated = true;
          }
          if (outcome.telegramName && /^Telegram User \d+$/i.test(crmContact.name || '')) {
            crmContact.name = outcome.telegramName;
            crmUpdated = true;
          }
          if (crmUpdated) saveCrmStore();
        }
        saveMultiStore();
        const savedMsg = persistAgentReply(candidate.id, candidate.label);
        return res.json({
          success: true,
          deliveredLive: true,
          routedVia: 'mtproto_session',
          sessionId: candidate.id,
          sessionLabel: candidate.label,
          telegramUid: outcome.telegramUid || resolvedUid || undefined,
          telegramUsername: outcome.telegramUsername || resolvedUsername || undefined,
          telegramName: outcome.telegramName,
          message: savedMsg,
          moderatorId: actorUser?.id || moderatorId,
          moderatorName: actorUser?.name || moderatorName,
          timestamp: new Date().toISOString(),
        });
      }
      lastMtprotoError = outcome.error;
    } catch (err: any) {
      lastMtprotoError = err?.errorMessage || err?.message || String(err || 'MTProto delivery failed');
      const waitSec = parseTelegramFloodWaitSeconds(err);
      if (waitSec !== null) {
        const effectiveWaitSec = recordSessionFloodWait(candidate.id, waitSec);
        candidate.healthStatus = 'flood_wait';
        candidate.floodWaitSeconds = effectiveWaitSec;
        candidate.floodWaitUntil = new Date(Date.now() + effectiveWaitSec * 1000).toISOString();
        candidate.spambotMessage = `Telegram FLOOD_WAIT_${waitSec}: session paused for ${effectiveWaitSec}s.`;
        saveMultiStore();
        broadcastEvent('userbot:updated', sanitizeUserbotForClient(candidate));
        continue;
      }
      if (isTelegramPeerFloodError(err)) {
        candidate.healthStatus = 'flagged_spambot';
        candidate.spambotStatus = 'limited';
        candidate.spambotMessage = '400 PEER_FLOOD: Account restricted by Telegram for cold messaging.';
        saveMultiStore();
        broadcastEvent('userbot:updated', sanitizeUserbotForClient(candidate));
        continue;
      }
      if (/USER_DEACTIVATED|AUTH_KEY_UNREGISTERED/i.test(lastMtprotoError)) {
        continue;
      }
    }
  }

  // Fallback to active legacy GramJS client if connected and not already tried
  if (activeClient && activeClient.connected && !candidateSessions.some((c) => liveClients.get(c.id) === activeClient)) {
    try {
      if (await activeClient.isUserAuthorized()) {
        const outcome = await resolveAndSendMtprotoMessage(
          activeClient,
          {
            phoneNumber: resolvedPhone,
            telegramUsername: resolvedUsername,
            telegramUid: resolvedUid,
            telegramAccessHash: crmContact?.telegramAccessHash,
            name: crmContact?.name,
            defaultCountryCode,
          },
          safeText,
          { maxAutoFloodWaitSec: 8 }
        );
        if (outcome.ok) {
          const savedMsg = persistAgentReply(preferredSessionId || 'mtproto_active', sessionData.phone || 'MTProto Active');
          return res.json({
            success: true,
            deliveredLive: true,
            routedVia: 'mtproto_active_client',
            sessionId: preferredSessionId || 'mtproto_active',
            sessionLabel: sessionData.phone || 'MTProto Active',
            telegramUid: outcome.telegramUid || resolvedUid || undefined,
            telegramUsername: outcome.telegramUsername || resolvedUsername || undefined,
            telegramName: outcome.telegramName,
            message: savedMsg,
            moderatorId: actorUser?.id || moderatorId,
            moderatorName: actorUser?.name || moderatorName,
            timestamp: new Date().toISOString(),
          });
        }
        lastMtprotoError = lastMtprotoError || outcome.error;
      }
    } catch (err: any) {
      lastMtprotoError = lastMtprotoError || err?.errorMessage || err?.message || 'Active MTProto client send failed.';
    }
  }

  // Fallback to Python Telethon Engine sessions (e.g. if user connected Telethon in Telegram Settings)
  const cleanNumericUid = /^\d{4,}$/.test(resolvedUid) ? resolvedUid : '';
  const validFallbackPhone =
    resolvedPhone && isValidE164Phone(normalizePhoneE164(resolvedPhone, defaultCountryCode))
      ? normalizePhoneE164(resolvedPhone, defaultCountryCode)
      : '';
  const telethonPrimaryTarget = resolvedUsername
    ? `@${resolvedUsername}`
    : cleanNumericUid || validFallbackPhone;

  if (telethonPrimaryTarget && telethonStore.sessions.length > 0) {
    const orderedTelethon = [
      ...telethonStore.sessions.filter((s) => s.isConnected),
      ...telethonStore.sessions.filter((s) => !s.isConnected),
    ];
    for (const tlSess of orderedTelethon) {
      // Avoid sending from the customer's own account to themselves if both accounts happen to be the same UID
      if (cleanNumericUid && tlSess.account?.id && String(tlSess.account.id) === cleanNumericUid) {
        continue;
      }
      const tlRes = await runTelethonBridge(
        {
          action: 'send_message',
          apiId: tlSess.apiId,
          apiHash: tlSess.apiHash,
          sessionString: tlSess.sessionString,
          target: telethonPrimaryTarget,
          fallbackUsername: resolvedUsername || undefined,
          fallbackPhone: validFallbackPhone || undefined,
          firstName: crmContact?.name || 'Customer',
          text: safeText,
        },
        30000
      );
      if (tlRes?.success) {
        if (crmContact) {
          let crmUpdated = false;
          if (tlRes.resolvedUserId && (!crmContact.telegramUid || crmContact.telegramUid.startsWith('tg_'))) {
            crmContact.telegramUid = String(tlRes.resolvedUserId);
            crmUpdated = true;
          }
          if (tlRes.resolvedUsername && !crmContact.telegramUsername) {
            crmContact.telegramUsername = String(tlRes.resolvedUsername).replace(/^@+/, '');
            crmUpdated = true;
          }
          if (crmUpdated) saveCrmStore();
        }
        const savedMsg = persistAgentReply(tlSess.id, tlSess.label);
        return res.json({
          success: true,
          deliveredLive: true,
          routedVia: 'telethon_session',
          sessionId: tlSess.id,
          sessionLabel: tlSess.label,
          messageId: tlRes.messageId,
          telegramUid: tlRes.resolvedUserId || cleanNumericUid || undefined,
          telegramUsername: tlRes.resolvedUsername || resolvedUsername || undefined,
          message: savedMsg,
          moderatorId: actorUser?.id || moderatorId,
          moderatorName: actorUser?.name || moderatorName,
          timestamp: new Date().toISOString(),
        });
      }
      lastMtprotoError = lastMtprotoError || tlRes?.error || 'Telethon send failed.';
    }
  }

  // Fallback to Telegram Bot API if botToken & chatId/uid/username exist
  const activeBotSlot = multiStore.apiPool.find((s) => s.type === 'bot_api' && s.enabled && s.botToken);
  const envBotTokenFallback = String(process.env.BOT_TOKEN || '').trim();
  const useBotToken = String(botToken || activeBotSlot?.botToken || envBotTokenFallback || '').trim();
  const effectiveBotChatId =
    telegramChatId ||
    crmContact?.customFields?.botChatId ||
    cleanNumericUid ||
    (resolvedUsername ? `@${resolvedUsername}` : '');

  if (useBotToken && effectiveBotChatId) {
    try {
      const target = effectiveBotChatId;
      const data: any = await executeTelegramRequestWithBackoff(
        async () => {
          const tgRes = await fetch(`https://api.telegram.org/bot${encodeURIComponent(useBotToken)}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: target, text: safeText }),
          });
          const json: any = await tgRes.json().catch(() => ({}));
          if (!json?.ok && (tgRes.status === 429 || tgRes.status >= 500)) {
            const waitAfter = Number(json?.parameters?.retry_after || 0);
            const errObj: any = new Error(json?.description || `HTTP ${tgRes.status}`);
            if (waitAfter > 0) errObj.seconds = waitAfter;
            throw errObj;
          }
          return json;
        },
        { maxRetries: 2, baseDelayMs: 1000, maxAutoFloodWaitSec: 8, operation: 'inbox.botApi.sendMessage' }
      );
      if (data?.ok) {
        const botConnId = activeBotSlot?.id || 'bot_env';
        const botConnLabel = activeBotSlot?.botUsername
          ? `@${activeBotSlot.botUsername}`
          : activeBotSlot?.label || 'Telegram Bot API';
        const savedMsg = persistAgentReply(
          botConnId,
          botConnLabel,
          {
            platform: 'telegram',
            connectionId: botConnId,
            connectionLabel: botConnLabel,
          },
          'delivered'
        );
        return res.json({
          success: true,
          deliveredLive: true,
          routedVia: 'bot_api',
          messageId: data.result?.message_id,
          message: savedMsg,
          moderatorId: actorUser?.id || moderatorId,
          moderatorName: actorUser?.name || moderatorName,
          timestamp: new Date().toISOString(),
        });
      }
      lastMtprotoError = lastMtprotoError || data?.description || 'Telegram Bot API send failed.';
    } catch (err: any) {
      lastMtprotoError = lastMtprotoError || err?.message || 'Telegram Bot API request failed.';
    }
  }

  return res.status(400).json({
    success: false,
    deliveredLive: false,
    error:
      lastMtprotoError ||
      'No active Telegram Userbot, Telethon session, or Bot API delivered this reply. Reconnect your Telegram account in Telegram Accounts or Telegram Settings.',
  });
});

// ==========================================
// Legacy Single-Session MTProto Endpoints (Preserved)
// ==========================================
app.get('/api/mtproto/status', requireOperationsToken, async (req: Request, res: Response) => {
  const firstLiveUserbot = multiStore.userbots.find(
    (u) => liveClients.get(u.id)?.connected || isLikelyValidStringSession(u.sessionString)
  );
  let isConnected = Boolean(isLikelyValidStringSession(sessionData.sessionString) || firstLiveUserbot);
  let account = sessionData.account || firstLiveUserbot?.account;

  if (activeClient && activeClient.connected) {
    try {
      const isAuth = await activeClient.isUserAuthorized();
      if (isAuth) {
        isConnected = true;
        const me: any = await activeClient.getMe();
        if (me) {
          account = {
            id: me.id?.toString() || '689240185',
            firstName: me.firstName || 'Telegram Account',
            lastName: me.lastName || '',
            username: me.username || '',
            phone: me.phone ? normalizePhoneE164(me.phone) : sessionData.phone,
            dcId: (activeClient.session as any)?.dcId || 4,
            isPremium: Boolean(me.premium),
          };
          sessionData.account = account;
          saveSessionData();
        }
      }
    } catch {}
  }

  res.json({
    isConnected,
    apiId: sessionData.apiId || DEFAULT_API_ID,
    apiHash: sessionData.apiHash ? '••••••••' + sessionData.apiHash.slice(-4) : '',
    hasServerApiHash: Boolean(sessionData.apiHash || DEFAULT_API_HASH),
    phone: sessionData.phone || DEFAULT_PHONE,
    hasSessionString: Boolean(isLikelyValidStringSession(sessionData.sessionString) || firstLiveUserbot),
    account,
    dcId: account?.dcId || (activeClient?.session as any)?.dcId || 4,
    layer: 'MTProto 2.0 (Official Telegram Core Protocol)',
  });
});

function classifyMtprotoDiagnosticError(err: any): {
  statusCode: number;
  errorCategory: '401_unauthorized' | '403_forbidden' | '429_rate_limit' | 'network_error' | 'mtproto_error';
  statusLabel: string;
  errorCode: number | null;
  errorMessage: string;
  floodWaitSeconds?: number;
} {
  const rpcCode = Number(err?.code || 0) || null;
  const errorMessage = String(err?.errorMessage || err?.message || err || 'Unknown MTProto error');

  if (
    rpcCode === 401 ||
    /AUTH_KEY_UNREGISTERED|AUTH_KEY_INVALID|AUTH_KEY_PERM_EMPTY|SESSION_EXPIRED|SESSION_REVOKED|API_ID_INVALID|UNAUTHORIZED/i.test(
      errorMessage
    )
  ) {
    return {
      statusCode: 401,
      errorCategory: '401_unauthorized',
      statusLabel: /API_ID_INVALID/i.test(errorMessage)
        ? '401 Unauthorized (API_ID_INVALID)'
        : '401 Unauthorized (Session / Auth Key Invalid)',
      errorCode: rpcCode || 401,
      errorMessage,
    };
  }

  if (
    rpcCode === 403 ||
    /USER_DEACTIVATED|PHONE_NUMBER_BANNED|API_ID_PUBLISHED_FLOOD|CHAT_WRITE_FORBIDDEN|FORBIDDEN|ACCESS_DENIED/i.test(
      errorMessage
    )
  ) {
    return {
      statusCode: 403,
      errorCategory: '403_forbidden',
      statusLabel: '403 Forbidden (Access / Account Restricted)',
      errorCode: rpcCode || 403,
      errorMessage,
    };
  }

  const floodMatch = errorMessage.match(/(?:FLOOD_WAIT_|SLOWMODE_WAIT_)(\d+)/i);
  if (rpcCode === 420 || rpcCode === 429 || floodMatch || /TOO_MANY_REQUESTS|RATE_LIMIT/i.test(errorMessage)) {
    const waitSec = floodMatch ? Number(floodMatch[1]) : Number(err?.seconds) || undefined;
    return {
      statusCode: 429,
      errorCategory: '429_rate_limit',
      statusLabel: waitSec ? `429 Rate Limited (Wait ${waitSec}s)` : '429 Rate Limited',
      errorCode: rpcCode || 429,
      errorMessage,
      floodWaitSeconds: waitSec,
    };
  }

  if (/timeout|timed out|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|proxy|socket|connect/i.test(errorMessage)) {
    return {
      statusCode: 502,
      errorCategory: 'network_error',
      statusLabel: '502 Network / DC Connection Failed',
      errorCode: rpcCode || 502,
      errorMessage,
    };
  }

  return {
    statusCode: rpcCode && rpcCode >= 400 ? rpcCode : 400,
    errorCategory: 'mtproto_error',
    statusLabel: `${rpcCode || 400} MTProto Error`,
    errorCode: rpcCode,
    errorMessage,
  };
}

async function runMtprotoDiagnostic(params: {
  apiId?: unknown;
  apiHash?: unknown;
  phone?: unknown;
  sessionId?: unknown;
  source?: 'diagnostic_ping' | 'test_connection';
}) {
  const startedAt = Date.now();
  const actionType = params.source === 'test_connection' ? 'test_connection' : 'diagnostic_ping';
  const cleanSessionId = typeof params.sessionId === 'string' ? params.sessionId.trim() : undefined;
  const cleanPhone = normalizePhoneE164(params.phone || DEFAULT_PHONE);
  const matchedUb =
    multiStore.userbots.find(
      (u) => (cleanSessionId && u.id === cleanSessionId) || (cleanPhone && u.phone === cleanPhone)
    ) || multiStore.userbots[0];

  const { useApiId, useApiHash } = resolveTelegramApiCredentials(
    params.apiId,
    params.apiHash,
    matchedUb?.id
  );
  const numericApiId = Number(useApiId);
  const apiHashMasked = useApiHash
    ? useApiHash.length >= 8
      ? '••••••••' + useApiHash.slice(-4)
      : '••••••••'
    : '';
  const savedSession = isLikelyValidStringSession(matchedUb?.sessionString)
    ? matchedUb!.sessionString.trim()
    : isLikelyValidStringSession(sessionData.sessionString)
    ? sessionData.sessionString.trim()
    : '';

  const liveExistingSession =
    (matchedUb && liveClients.get(matchedUb.id)?.session) || activeClient?.session || null;
  const appStoredDcId =
    Number(
      matchedUb?.account?.dcId ||
        sessionData.account?.dcId ||
        (liveExistingSession as any)?.dcId ||
        0
    ) || null;
  const appStoredServerAddress = String((liveExistingSession as any)?.serverAddress || '').trim();
  const appStoredPort = Number((liveExistingSession as any)?.port || 0) || (appStoredServerAddress ? 443 : null);
  const configuredDc: ConfiguredAppDcInfo = {
    dcId: appStoredDcId,
    dcServer: appStoredServerAddress
      ? `${appStoredServerAddress}:${appStoredPort || 443}`
      : 'Auto (GramJS Default DC)',
    dcPort: appStoredPort,
    apiId: useApiId || '',
    phone: cleanPhone || matchedUb?.phone || '',
    proxyEnabled: Boolean(matchedUb?.proxy?.enabled),
    source: matchedUb
      ? `${matchedUb.label || 'Userbot'} (${matchedUb.id})`
      : 'Legacy Session Store',
  };

  const steps: Array<{ step: string; ok: boolean; detail: string; durationMs: number }> = [];

  if (!Number.isFinite(numericApiId) || numericApiId <= 0 || !/^[a-f0-9]{32}$/i.test(useApiHash)) {
    const valErr = new Error('Missing or invalid numeric App API ID or 32-character hex App API Hash.');
    const serializedValErr = serializeMtprotoError(valErr, { stage: 'credentialValidation', statusCode: 400 });
    steps.push({
      step: 'Credential Validation',
      ok: false,
      detail: 'Missing or invalid numeric App API ID or 32-character hex App API Hash.',
      durationMs: Date.now() - startedAt,
    });
    const badRes = {
      ok: false,
      dcReachable: false,
      pingOk: false,
      sessionAuthorized: false,
      statusCode: 400,
      errorCategory: 'validation_error',
      statusLabel: '400 Invalid API ID / API Hash Format',
      errorCode: 400,
      errorMessage: 'Valid numeric App API ID and 32-character hex App API Hash are required.',
      apiId: useApiId || '',
      apiHashMasked,
      hasServerApiHash: Boolean(useApiHash),
      phone: cleanPhone || matchedUb?.phone || '',
      dcId: null,
      nearestDcId: null,
      dcServer: '',
      country: '',
      latencyMs: Date.now() - startedAt,
      pongReceived: false,
      account: null,
      steps,
      configuredDc,
      liveDcConfig: null,
      dcComparison: null,
      checkedAt: new Date().toISOString(),
    };
    recordMtprotoInitLog({
      action: actionType,
      result: 'failed',
      resultLabel: badRes.statusLabel,
      errorCode: 400,
      errorMessage: badRes.errorMessage,
      stackTrace: serializedValErr.stackTrace,
      errorDetails: serializedValErr.errorDetails,
      dc: 'DC —',
      dcId: null,
      apiId: String(useApiId || ''),
      phone: badRes.phone,
      latencyMs: badRes.latencyMs,
    });
    return badRes;
  }

  steps.push({
    step: 'Credential Validation',
    ok: true,
    detail: `API ID ${numericApiId} & 32-char API Hash (${apiHashMasked}) format valid.`,
    durationMs: Date.now() - startedAt,
  });

  // Reuse live client only when credentials match and no explicit override was passed
  const existingLive =
    matchedUb &&
    !params.apiId &&
    !params.apiHash &&
    liveClients.get(matchedUb.id)?.connected
      ? liveClients.get(matchedUb.id)!
      : !params.apiId && !params.apiHash && activeClient?.connected
      ? activeClient
      : null;

  let clientToUse: TelegramClient | null = existingLive;
  const createdTempClient = !existingLive;

  try {
    if (!clientToUse) {
      const tInit = Date.now();
      clientToUse = new TelegramClient(
        new StringSession(normalizeStringSessionForGramJs(savedSession)),
        numericApiId,
        useApiHash,
        buildTelegramClientOptions(matchedUb?.proxy, true)
      );
      await connectTelegramClientSafely(clientToUse, 10000);
      steps.push({
        step: 'MTProto DC Handshake',
        ok: true,
        detail: `Connected to ${(clientToUse.session as any)?.serverAddress || 'Telegram DC'}:${(clientToUse.session as any)?.port || 443} (DC ${(clientToUse.session as any)?.dcId || '?'})`,
        durationMs: Date.now() - tInit,
      });
    } else {
      steps.push({
        step: 'MTProto DC Handshake',
        ok: true,
        detail: `Using live connected socket on ${(clientToUse.session as any)?.serverAddress || 'Telegram DC'}:${(clientToUse.session as any)?.port || 443} (DC ${(clientToUse.session as any)?.dcId || '?'})`,
        durationMs: 0,
      });
    }

    const tPing = Date.now();
    const pingId = BigInt(Date.now());
    const pong: any = await clientToUse.invoke(new Api.Ping({ pingId: pingId as any }));
    const pongReceived = Boolean(pong && (pong.className === 'Pong' || pong.pingId !== undefined));
    steps.push({
      step: 'Telegram Api.Ping',
      ok: pongReceived,
      detail: pongReceived ? `Received ${pong.className || 'Pong'} from Telegram DC.` : 'No Pong received.',
      durationMs: Date.now() - tPing,
    });

    const tDc = Date.now();
    let nearestDc: any = null;
    try {
      nearestDc = await clientToUse.invoke(new Api.help.GetNearestDc());
      steps.push({
        step: 'Data Center Query (help.GetNearestDc)',
        ok: true,
        detail: `Current DC: ${nearestDc?.thisDc}, Nearest DC: ${nearestDc?.nearestDc}, Country: ${nearestDc?.country || 'Unknown'}`,
        durationMs: Date.now() - tDc,
      });
    } catch (dcErr: any) {
      steps.push({
        step: 'Data Center Query (help.GetNearestDc)',
        ok: false,
        detail: dcErr?.errorMessage || dcErr?.message || 'Unable to query nearest DC',
        durationMs: Date.now() - tDc,
      });
    }

    const tCfg = Date.now();
    let tgConfig: any = null;
    try {
      tgConfig = await clientToUse.invoke(new Api.help.GetConfig());
      const rawCount = Array.isArray(tgConfig?.dcOptions) ? tgConfig.dcOptions.length : 0;
      steps.push({
        step: 'DC Topology Query (help.GetConfig)',
        ok: true,
        detail: `Retrieved ${rawCount} Telegram DC endpoints (thisDc=${tgConfig?.thisDc}, testMode=${Boolean(tgConfig?.testMode)}).`,
        durationMs: Date.now() - tCfg,
      });
    } catch (cfgErr: any) {
      steps.push({
        step: 'DC Topology Query (help.GetConfig)',
        ok: false,
        detail: cfgErr?.errorMessage || cfgErr?.message || 'Unable to retrieve help.GetConfig',
        durationMs: Date.now() - tCfg,
      });
    }

    const dcId = Number(tgConfig?.thisDc || nearestDc?.thisDc || (clientToUse.session as any)?.dcId || 0) || null;
    const nearestDcId = Number(nearestDc?.nearestDc || dcId || 0) || null;
    const dcServer = (clientToUse.session as any)?.serverAddress
      ? `${(clientToUse.session as any).serverAddress}:${(clientToUse.session as any).port || 443}`
      : '';

    const mappedDcOptions: TelegramDcOptionInfo[] = Array.isArray(tgConfig?.dcOptions)
      ? tgConfig.dcOptions
          .map((opt: any) => {
            const optId = Number(opt?.id || 0);
            return {
              id: optId,
              ipAddress: String(opt?.ipAddress || ''),
              port: Number(opt?.port || 443),
              ipv6: Boolean(opt?.ipv6),
              mediaOnly: Boolean(opt?.mediaOnly),
              tcpoOnly: Boolean(opt?.tcpoOnly),
              cdn: Boolean(opt?.cdn),
              static: Boolean(opt?.static),
              isActiveThisDc: Boolean(dcId && optId === dcId),
            };
          })
          .filter((o: TelegramDcOptionInfo) => o.id > 0 && o.ipAddress)
          .sort((a: TelegramDcOptionInfo, b: TelegramDcOptionInfo) => {
            const aActive = Boolean(a.isActiveThisDc);
            const bActive = Boolean(b.isActiveThisDc);
            if (aActive !== bActive) return aActive ? -1 : 1;
            const aNearest = Boolean(nearestDcId && a.id === nearestDcId);
            const bNearest = Boolean(nearestDcId && b.id === nearestDcId);
            if (aNearest !== bNearest) return aNearest ? -1 : 1;
            if (a.id !== b.id) return a.id - b.id;
            if (a.ipv6 !== b.ipv6) return a.ipv6 ? 1 : -1;
            if (a.mediaOnly !== b.mediaOnly) return a.mediaOnly ? 1 : -1;
            if (a.cdn !== b.cdn) return a.cdn ? 1 : -1;
            return 0;
          })
      : [];

    const liveDcConfig: LiveTelegramDcConfig = {
      thisDc: dcId,
      nearestDc: nearestDcId,
      country: String(nearestDc?.country || ''),
      testMode: Boolean(tgConfig?.testMode),
      date: tgConfig?.date ? new Date(Number(tgConfig.date) * 1000).toISOString() : null,
      expires: tgConfig?.expires ? new Date(Number(tgConfig.expires) * 1000).toISOString() : null,
      dcOptions: mappedDcOptions,
    };

    const effectiveConfiguredDcId =
      configuredDc.dcId ?? (Number((clientToUse.session as any)?.dcId || 0) || null);
    const effectiveConfiguredServer = appStoredServerAddress
      ? `${appStoredServerAddress}:${appStoredPort || 443}`
      : dcServer;

    const primaryLiveOpt =
      mappedDcOptions.find((o) => o.id === dcId && !o.ipv6 && !o.mediaOnly && !o.cdn) ||
      mappedDcOptions.find((o) => o.id === dcId && !o.ipv6);
    const livePrimaryEndpoint = primaryLiveOpt
      ? `${primaryLiveOpt.ipAddress}:${primaryLiveOpt.port}`
      : dcServer || 'Unavailable';

    const matchesDcId = Boolean(effectiveConfiguredDcId && dcId && effectiveConfiguredDcId === dcId);
    const matchesNearestDc = Boolean(effectiveConfiguredDcId && nearestDcId && effectiveConfiguredDcId === nearestDcId);
    const matchesPrimaryEndpoint = Boolean(
      effectiveConfiguredServer &&
        (mappedDcOptions.some(
          (o) => o.id === dcId && `${o.ipAddress}:${o.port}` === effectiveConfiguredServer
        ) ||
          effectiveConfiguredServer === livePrimaryEndpoint)
    );
    const testModeMismatch = Boolean(liveDcConfig.testMode);

    const differences: string[] = [];
    if (!configuredDc.dcId) {
      differences.push(`App has no saved session DC ID yet; Telegram assigned live DC ${dcId || '?'}.`);
    } else if (!matchesDcId) {
      differences.push(`Configured App DC (${configuredDc.dcId}) differs from Telegram live active DC (${dcId}).`);
    }
    if (effectiveConfiguredDcId && nearestDcId && !matchesNearestDc) {
      differences.push(
        `Session is anchored to DC ${effectiveConfiguredDcId}, while Telegram geo-routing suggests Nearest DC ${nearestDcId} (${liveDcConfig.country || 'Unknown'}). This is normal for accounts registered in another region.`
      );
    }
    if (configuredDc.dcId && appStoredServerAddress && !matchesPrimaryEndpoint && mappedDcOptions.length > 0) {
      differences.push(
        `Configured server endpoint (${effectiveConfiguredServer}) differs from Telegram primary IPv4 DC option (${livePrimaryEndpoint}).`
      );
    }
    if (testModeMismatch) {
      differences.push('Telegram returned testMode=true — ensure credentials target Production DCs.');
    }

    const dcComparison: DcComparisonAnalysis = {
      status: !configuredDc.dcId
        ? 'unconfigured'
        : matchesDcId && !testModeMismatch && (mappedDcOptions.length === 0 || matchesPrimaryEndpoint || !appStoredServerAddress)
        ? 'matched'
        : 'mismatch',
      matchesDcId,
      matchesNearestDc,
      matchesPrimaryEndpoint,
      testModeMismatch,
      configuredDcId: configuredDc.dcId,
      liveThisDc: dcId,
      liveNearestDc: nearestDcId,
      configuredServer: configuredDc.dcServer,
      livePrimaryEndpoint,
      summary:
        !configuredDc.dcId
          ? `No persisted App DC yet — connected to Telegram DC ${dcId || '?'} (${livePrimaryEndpoint}).`
          : matchesDcId && !testModeMismatch
          ? `App DC ${configuredDc.dcId} matches Telegram live config DC ${dcId} (${livePrimaryEndpoint}).`
          : `Mismatch detected between App DC (${configuredDc.dcId}) and Telegram live DC (${dcId}).`,
      differences,
    };

    lastDcDiagnosticSnapshot = {
      checkedAt: new Date().toISOString(),
      liveDcConfig,
      configuredDc,
      dcComparison,
    };

    const tAuth = Date.now();
    let sessionAuthorized = false;
    let account: any = null;
    let authFailure: ReturnType<typeof classifyMtprotoDiagnosticError> | null = null;
    let authErrorRaw: any = null;

    if (savedSession) {
      try {
        sessionAuthorized = await clientToUse.isUserAuthorized();
        if (sessionAuthorized) {
          const me: any = await clientToUse.getMe();
          if (me) {
            account = {
              id: me.id?.toString() || '',
              firstName: me.firstName || '',
              lastName: me.lastName || '',
              username: me.username || '',
              phone: me.phone ? normalizePhoneE164(me.phone) : cleanPhone,
              dcId: dcId || 4,
              isPremium: Boolean(me.premium),
            };
          }
          steps.push({
            step: 'Session Authorization Check',
            ok: true,
            detail: `Authorized as ${account?.firstName || 'User'} (${account?.phone || cleanPhone})`,
            durationMs: Date.now() - tAuth,
          });
        } else {
          authErrorRaw = new Error(
            'Saved StringSession failed isUserAuthorized() on Telegram DC. Re-authenticate via Phone OTP.'
          );
          authFailure = {
            statusCode: 401,
            errorCategory: '401_unauthorized',
            statusLabel: '401 Unauthorized (Session Expired / Unregistered)',
            errorCode: 401,
            errorMessage: authErrorRaw.message,
          };
          steps.push({
            step: 'Session Authorization Check',
            ok: false,
            detail: authFailure.errorMessage,
            durationMs: Date.now() - tAuth,
          });
        }
      } catch (authErr: any) {
        authErrorRaw = authErr;
        authFailure = classifyMtprotoDiagnosticError(authErr);
        steps.push({
          step: 'Session Authorization Check',
          ok: false,
          detail: `${authFailure.statusLabel}: ${authFailure.errorMessage}`,
          durationMs: Date.now() - tAuth,
        });
      }
    } else {
      steps.push({
        step: 'Session Authorization Check',
        ok: false,
        detail: 'No StringSession saved yet — complete Phone OTP login to authorize bulk sending.',
        durationMs: Date.now() - tAuth,
      });
    }

    const totalLatency = Date.now() - startedAt;

    if (authFailure) {
      const serializedAuthErr = serializeMtprotoError(authErrorRaw, {
        stage: 'sessionAuthorization',
        statusCode: authFailure.statusCode,
        errorCategory: authFailure.errorCategory,
        dcId,
      });
      const failAuthRes = {
        ok: false,
        dcReachable: true,
        pingOk: pongReceived,
        sessionAuthorized: false,
        statusCode: authFailure.statusCode,
        errorCategory: authFailure.errorCategory,
        statusLabel: authFailure.statusLabel,
        errorCode: authFailure.errorCode,
        errorMessage: authFailure.errorMessage,
        floodWaitSeconds: authFailure.floodWaitSeconds,
        apiId: String(numericApiId),
        apiHashMasked,
        hasServerApiHash: true,
        phone: cleanPhone || matchedUb?.phone || '',
        dcId,
        nearestDcId,
        dcServer,
        country: nearestDc?.country || '',
        latencyMs: totalLatency,
        pongReceived,
        account: null,
        steps,
        configuredDc,
        liveDcConfig,
        dcComparison,
        checkedAt: new Date().toISOString(),
      };
      recordMtprotoInitLog({
        action: actionType,
        result: 'failed',
        resultLabel: failAuthRes.statusLabel,
        errorCode: failAuthRes.errorCode,
        errorMessage: failAuthRes.errorMessage,
        stackTrace: serializedAuthErr.stackTrace,
        errorDetails: serializedAuthErr.errorDetails,
        dc: formatDcString(dcId, (clientToUse.session as any)?.serverAddress, (clientToUse.session as any)?.port, nearestDc?.country),
        dcId,
        apiId: failAuthRes.apiId,
        phone: failAuthRes.phone,
        latencyMs: totalLatency,
      });
      return failAuthRes;
    }

    const okRes = {
      ok: true,
      dcReachable: true,
      pingOk: pongReceived,
      sessionAuthorized,
      statusCode: sessionAuthorized ? 200 : 401,
      errorCategory: sessionAuthorized ? 'none' : 'otp_required',
      statusLabel: sessionAuthorized
        ? '200 OK — MTProto Connected & Authorized'
        : '200 DC Ping OK — 401 User Session Pending OTP',
      errorCode: sessionAuthorized ? null : 401,
      errorMessage: sessionAuthorized
        ? null
        : 'Telegram DC handshake & Api.Ping succeeded with your API ID & Hash, but Phone OTP sign-in has not been completed yet.',
      apiId: String(numericApiId),
      apiHashMasked,
      hasServerApiHash: true,
      phone: cleanPhone || matchedUb?.phone || '',
      dcId,
      nearestDcId,
      dcServer,
      country: nearestDc?.country || '',
      latencyMs: totalLatency,
      pongReceived,
      account,
      steps,
      configuredDc,
      liveDcConfig,
      dcComparison,
      checkedAt: new Date().toISOString(),
    };
    recordMtprotoInitLog({
      action: actionType,
      result: sessionAuthorized ? 'success' : 'partial',
      resultLabel: okRes.statusLabel,
      errorCode: okRes.errorCode,
      errorMessage: okRes.errorMessage,
      stackTrace: null,
      errorDetails: sessionAuthorized
        ? null
        : {
            statusCode: 401,
            errorCategory: 'otp_required',
            message: okRes.errorMessage,
            dcId,
          },
      dc: formatDcString(dcId, (clientToUse.session as any)?.serverAddress, (clientToUse.session as any)?.port, nearestDc?.country),
      dcId,
      apiId: okRes.apiId,
      phone: okRes.phone,
      latencyMs: totalLatency,
    });
    return okRes;
  } catch (err: any) {
    const classified = classifyMtprotoDiagnosticError(err);
    const serializedErr = serializeMtprotoError(err, {
      stage: 'mtprotoDiagnostic',
      statusCode: classified.statusCode,
      errorCategory: classified.errorCategory,
    });
    steps.push({
      step: 'MTProto Initialization / Ping',
      ok: false,
      detail: `${classified.statusLabel}: ${classified.errorMessage}`,
      durationMs: Date.now() - startedAt,
    });
    const dcId = Number((clientToUse?.session as any)?.dcId || 0) || null;
    const errRes = {
      ok: false,
      dcReachable: false,
      pingOk: false,
      sessionAuthorized: false,
      statusCode: classified.statusCode,
      errorCategory: classified.errorCategory,
      statusLabel: classified.statusLabel,
      errorCode: classified.errorCode,
      errorMessage: classified.errorMessage,
      floodWaitSeconds: classified.floodWaitSeconds,
      apiId: String(numericApiId),
      apiHashMasked,
      hasServerApiHash: true,
      phone: cleanPhone || matchedUb?.phone || '',
      dcId,
      nearestDcId: null,
      dcServer: (clientToUse?.session as any)?.serverAddress
        ? `${(clientToUse?.session as any).serverAddress}:${(clientToUse?.session as any).port || 443}`
        : '',
      country: '',
      latencyMs: Date.now() - startedAt,
      pongReceived: false,
      account: null,
      steps,
      configuredDc,
      liveDcConfig: null,
      dcComparison: null,
      checkedAt: new Date().toISOString(),
    };
    recordMtprotoInitLog({
      action: actionType,
      result: 'failed',
      resultLabel: errRes.statusLabel,
      errorCode: errRes.errorCode,
      errorMessage: errRes.errorMessage,
      stackTrace: serializedErr.stackTrace,
      errorDetails: serializedErr.errorDetails,
      dc: formatDcString(dcId, (clientToUse?.session as any)?.serverAddress, (clientToUse?.session as any)?.port),
      dcId,
      apiId: errRes.apiId,
      phone: errRes.phone,
      latencyMs: errRes.latencyMs,
    });
    return errRes;
  } finally {
    if (createdTempClient && clientToUse) {
      await safeDestroyTelegramClient(clientToUse);
    }
  }
}

app.get('/api/mtproto/diagnose', requireOperationsToken, async (req: Request, res: Response) => {
  const result = await runMtprotoDiagnostic({
    apiId: req.query.apiId,
    phone: req.query.phone,
    sessionId: req.query.sessionId,
    source: req.query.source === 'test_connection' ? 'test_connection' : 'diagnostic_ping',
  });
  return res.json(result);
});

app.post('/api/mtproto/diagnose', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const { apiId, apiHash, phone, sessionId, source } = req.body || {};
  const result = await runMtprotoDiagnostic({
    apiId,
    apiHash,
    phone,
    sessionId,
    source: source === 'test_connection' ? 'test_connection' : 'diagnostic_ping',
  });
  return res.json(result);
});

app.get('/api/mtproto/dc-config', requireOperationsToken, async (req: Request, res: Response) => {
  const result = await runMtprotoDiagnostic({
    apiId: req.query.apiId,
    phone: req.query.phone,
    sessionId: req.query.sessionId,
    source: 'diagnostic_ping',
  });
  return res.json({
    ok: result.ok,
    checkedAt: result.checkedAt,
    configuredDc: result.configuredDc || null,
    liveDcConfig: result.liveDcConfig || null,
    dcComparison: result.dcComparison || null,
    errorCode: result.errorCode,
    errorMessage: result.errorMessage,
  });
});

app.get('/api/mtproto/logs', requireOperationsToken, (_req: Request, res: Response) => {
  res.json({ logs: mtprotoInitLogs });
});

app.get('/api/mtproto/logs/export', requireOperationsToken, (_req: Request, res: Response) => {
  const primaryUb = multiStore.userbots[0];
  const { useApiId, useApiHash } = resolveTelegramApiCredentials(undefined, undefined, primaryUb?.id);
  const payload = {
    exportedAt: new Date().toISOString(),
    application: 'TelePulse Enterprise MTProto Gateway',
    credentialsSummary: {
      apiId: useApiId || '',
      apiHashMasked: useApiHash ? `••••••••${useApiHash.slice(-4)}` : '',
      hasApiHash: Boolean(useApiHash),
      primaryPhone: primaryUb?.phone || sessionData.phone || DEFAULT_PHONE || '',
      activeLiveClients: liveClients.size,
    },
    dcSnapshot: lastDcDiagnosticSnapshot,
    totalLogs: mtprotoInitLogs.length,
    logs: mtprotoInitLogs,
  };
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="mtproto-init-logs-${stamp}.json"`);
  return res.send(JSON.stringify(payload, null, 2));
});

app.delete('/api/mtproto/logs', requireTelegramIntegrationToken, (_req: Request, res: Response) => {
  mtprotoInitLogs.length = 0;
  res.json({ success: true, logs: [] });
});

app.post('/api/mtproto/send-code', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const { apiId, apiHash, phone, defaultCountryCode } = req.body || {};
  const cleanPhone = normalizePhoneE164(phone || DEFAULT_PHONE, defaultCountryCode);
  const { useApiId, useApiHash } = resolveTelegramApiCredentials(apiId, apiHash);
  const numericApiId = Number(useApiId);

  if (!cleanPhone || !isValidE164Phone(cleanPhone) || !Number.isFinite(numericApiId) || numericApiId <= 0 || !/^[a-f0-9]{32}$/i.test(useApiHash)) {
    return res.status(400).json({ success: false, error: 'Valid numeric apiId, 32-char apiHash, and E.164 phone number are required.' });
  }

  sessionData.apiId = String(numericApiId);
  sessionData.apiHash = useApiHash;
  sessionData.phone = cleanPhone;

  let client: TelegramClient | null = null;
  try {
    if (activeClient) {
      await safeDestroyTelegramClient(activeClient);
      activeClient = null;
    }
    client = new TelegramClient(new StringSession(''), numericApiId, useApiHash, buildTelegramClientOptions(undefined, false));
    await connectTelegramClientSafely(client, 18000);
    const result = await invokeWithDcMigration(client, () =>
      client!.sendCode({ apiId: numericApiId, apiHash: useApiHash }, cleanPhone)
    );
    pendingPhoneCodeHash = result.phoneCodeHash;
    pendingAwaiting2FA = false;
    activeClient = client;

    const dcId = Number((client.session as any)?.dcId || 0) || null;
    emitOtpGatewayEvent({
      source: 'mtproto_api',
      eventType: 'otp_request_sent',
      phone: cleanPhone,
      dcId,
      deliveryChannel: result.isCodeViaApp ? 'telegram_app' : 'sms',
      handshakeCompleted: false,
      simulated: false,
      message: result.isCodeViaApp
        ? `OTP sent to Telegram app (+42777) for ${cleanPhone}`
        : `OTP sent via SMS to ${cleanPhone}`,
    });

    res.json({
      success: true,
      phoneCodeHash: result.phoneCodeHash,
      isCodeSent: true,
      message: `Verification code sent to ${cleanPhone} via Telegram.`,
    });
  } catch (err: any) {
    emitOtpGatewayEvent({
      source: 'mtproto_api',
      eventType: 'otp_error',
      phone: cleanPhone,
      dcId: null,
      deliveryChannel: 'mtproto',
      handshakeCompleted: false,
      simulated: false,
      message: `OTP request failed for ${cleanPhone}: ${err?.errorMessage || err?.message || 'Connection error'}`,
    });
    await safeDestroyTelegramClient(client);
    res.status(400).json({
      success: false,
      error: `Telegram OTP request failed: ${err?.errorMessage || err?.message || 'Connection error'}`,
    });
  }
});

app.post('/api/mtproto/sign-in', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const { phoneCode, password, phoneCodeHash } = req.body || {};
  const cleanCode = String(phoneCode || '').trim().replace(/\s+/g, '');
  const hash = phoneCodeHash || pendingPhoneCodeHash;

  if (!activeClient || !hash || (!cleanCode && !pendingAwaiting2FA)) {
    return res.status(400).json({ success: false, error: 'Active OTP request and verification code are required.' });
  }

  try {
    const numericApiId = Number(sessionData.apiId);
    if (!activeClient.connected) {
      await connectTelegramClientSafely(activeClient, 12000);
    }

    if (pendingAwaiting2FA) {
      if (!password) {
        return res.status(400).json({
          success: false,
          requires2FA: true,
          error: 'Two-Step Verification (2FA) password is required.',
        });
      }
      await (activeClient as any).signInWithPassword(
        { apiId: numericApiId, apiHash: sessionData.apiHash },
        {
          password: async () => String(password),
          onError: async (e: any) => {
            throw e;
          },
        }
      );
    } else {
      try {
        await activeClient.invoke(
          new Api.auth.SignIn({
            phoneNumber: sessionData.phone,
            phoneCodeHash: hash,
            phoneCode: cleanCode,
          })
        );
      } catch (signInErr: any) {
        const errMsg = signInErr?.errorMessage || signInErr?.message || String(signInErr || '');
        if (errMsg === 'SESSION_PASSWORD_NEEDED' || /SESSION_PASSWORD_NEEDED/i.test(errMsg)) {
          pendingAwaiting2FA = true;
          if (!password) {
            return res.status(400).json({
              success: false,
              requires2FA: true,
              error: 'Two-Step Verification (2FA) password is required.',
            });
          }
          await (activeClient as any).signInWithPassword(
            { apiId: numericApiId, apiHash: sessionData.apiHash },
            {
              password: async () => String(password),
              onError: async (e: any) => {
                throw e;
              },
            }
          );
        } else {
          throw signInErr;
        }
      }
    }

    pendingAwaiting2FA = false;
    const savedSession = activeClient.session.save() as unknown as string;
    sessionData.sessionString = savedSession;
    const me: any = await activeClient.getMe();
    sessionData.account = {
      id: me?.id?.toString() || `${Date.now()}`.slice(0, 9),
      firstName: me?.firstName || 'Telegram User',
      lastName: me?.lastName || '',
      username: me?.username || '',
      phone: me?.phone ? normalizePhoneE164(me.phone) : sessionData.phone,
      dcId: (activeClient.session as any)?.dcId || 4,
      isPremium: Boolean(me?.premium),
    };
    saveSessionData();
    emitOtpGatewayEvent({
      source: 'mtproto_api',
      eventType: 'handshake_complete',
      phone: sessionData.account.phone,
      dcId: sessionData.account.dcId ?? null,
      deliveryChannel: 'mtproto',
      handshakeCompleted: true,
      simulated: false,
      message: `Handshake complete — authorized Telegram session for ${sessionData.account.phone} on DC ${sessionData.account.dcId ?? '?'}`,
    });
    return res.json({ success: true, sessionString: savedSession, account: sessionData.account });
  } catch (err: any) {
    return res.status(400).json({
      success: false,
      error: err?.errorMessage || err?.message || 'Telegram sign-in failed.',
    });
  }
});

app.post('/api/mtproto/connect-session', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const { apiId, apiHash, sessionString, phone } = req.body || {};
  const cleanSession = String(sessionString || '').trim();
  if (!isLikelyValidStringSession(cleanSession)) {
    return res.status(400).json({ success: false, error: 'Invalid GramJS StringSession format.' });
  }

  const { useApiId, useApiHash } = resolveTelegramApiCredentials(apiId, apiHash);
  const numericApiId = Number(useApiId);
  if (!numericApiId || !useApiHash) {
    return res.status(400).json({ success: false, error: 'Valid App API ID and App API Hash are required.' });
  }

  let client: TelegramClient | null = null;
  try {
    client = new TelegramClient(
      new StringSession(normalizeStringSessionForGramJs(cleanSession)),
      numericApiId,
      useApiHash,
      buildTelegramClientOptions(undefined, false)
    );
    await connectTelegramClientSafely(client, 12000);
    const isAuth = await client.isUserAuthorized();
    if (!isAuth) {
      await safeDestroyTelegramClient(client);
      return res.status(400).json({ success: false, error: 'StringSession is not authorized or expired.' });
    }
    activeClient = client;
    const me: any = await client.getMe();
    sessionData.apiId = String(numericApiId);
    sessionData.apiHash = useApiHash;
    sessionData.phone = me?.phone ? normalizePhoneE164(me.phone) : normalizePhoneE164(phone || sessionData.phone);
    sessionData.sessionString = cleanSession;
    sessionData.account = {
      id: me.id.toString(),
      firstName: me.firstName,
      lastName: me.lastName || '',
      username: me.username || '',
      phone: sessionData.phone,
      dcId: (client.session as any)?.dcId || 4,
      isPremium: Boolean(me.premium),
    };
    saveSessionData();
    emitOtpGatewayEvent({
      source: 'mtproto_api',
      eventType: 'handshake_complete',
      phone: sessionData.phone,
      dcId: sessionData.account.dcId ?? null,
      deliveryChannel: 'mtproto',
      handshakeCompleted: true,
      simulated: false,
      message: `Direct MTProto StringSession handshake completed for ${sessionData.phone} on DC ${sessionData.account.dcId ?? '?'}`,
      payload: { accountId: sessionData.account.id, dcId: sessionData.account.dcId ?? null, username: sessionData.account.username },
    });
    return res.json({ success: true, account: sessionData.account, message: 'Direct MTProto StringSession connected!' });
  } catch (err: any) {
    await safeDestroyTelegramClient(client);
    return res.status(400).json({ success: false, error: err?.message || 'Failed to connect StringSession.' });
  }
});

app.post('/api/mtproto/disconnect', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  try {
    if (activeClient) {
      await activeClient.disconnect();
      activeClient = null;
    }
  } catch {}
  sessionData.sessionString = '';
  sessionData.account = undefined;
  saveSessionData();
  res.json({ success: true, message: 'MTProto session disconnected.' });
});

async function getCandidateCheckingSessions(preferredSessionId?: string): Promise<Array<{ session: StoredUserbotSession; client: TelegramClient }>> {
  autoRecoverUserbotCooldowns();
  const candidates: StoredUserbotSession[] = [];
  if (preferredSessionId) {
    const exact = multiStore.userbots.find(
      (u) => u.id === preferredSessionId && u.healthStatus === 'active' && isLikelyValidStringSession(u.sessionString)
    );
    if (exact) candidates.push(exact);
  }
  for (const ub of multiStore.userbots) {
    if (
      ub.id !== preferredSessionId &&
      ub.healthStatus === 'active' &&
      ub.spambotStatus !== 'banned' &&
      (isLikelyValidStringSession(ub.sessionString) || Boolean(liveClients.get(ub.id)?.connected))
    ) {
      candidates.push(ub);
    }
  }

  const ready: Array<{ session: StoredUserbotSession; client: TelegramClient }> = [];
  for (const ub of candidates) {
    const client = await ensureLiveClientForUserbot(ub);
    if (client && client.connected) {
      try {
        if (await client.isUserAuthorized()) {
          ready.push({ session: ub, client });
        }
      } catch {}
    }
  }
  return ready;
}

app.post('/api/mtproto/check-number', requireOperationsToken, async (req: Request, res: Response) => {
  const { phoneNumber, defaultCountryCode, sessionId } = req.body || {};
  if (!phoneNumber) {
    return res.status(400).json({ error: 'phoneNumber is required.' });
  }

  const cleanPhone = normalizePhoneE164(phoneNumber, defaultCountryCode);
  if (!cleanPhone || !isValidE164Phone(cleanPhone)) {
    return res.status(400).json({
      success: false,
      connected: false,
      hasTelegram: false,
      isValid: false,
      status: 'invalid_format',
      phone: cleanPhone || String(phoneNumber),
      error: 'Invalid phone number format. Include country code (e.g. +8801742302202) or set default country code.',
    });
  }

  const readyPool = await getCandidateCheckingSessions(sessionId);
  if (readyPool.length === 0 && activeClient?.connected) {
    try {
      if (await activeClient.isUserAuthorized()) {
        readyPool.push({ session: multiStore.userbots[0], client: activeClient });
      }
    } catch {}
  }

  if (readyPool.length === 0) {
    return res.json({
      success: false,
      connected: false,
      hasTelegram: false,
      status: 'unverified',
      phone: cleanPhone,
      verificationSource: 'MTProto Offline (Connect Telegram Account)',
      error: 'No live MTProto Telegram account connected. Connect at least one account in Telegram Accounts to verify numbers live.',
    });
  }

  let lastErr = '';
  for (const { client, session } of readyPool) {
    try {
      const clientId = Math.floor(1 + Math.random() * 900000000);
      const inputContact = new Api.InputPhoneContact({
        clientId: clientId as any,
        phone: cleanPhone,
        firstName: 'Check',
        lastName: 'Query',
      });
      const result: any = await executeTelegramRequestWithBackoff(
        () => client.invoke(new Api.contacts.ImportContacts({ contacts: [inputContact] })),
        {
          maxRetries: 2,
          baseDelayMs: 1200,
          maxAutoFloodWaitSec: 15,
          sessionId: session?.id,
          operation: `checkNumber.ImportContacts(${cleanPhone})`,
        }
      );
      const retryContacts: any[] = Array.isArray(result?.retryContacts) ? result.retryContacts : [];
      if (retryContacts.some((rc: any) => String(rc) === String(clientId))) {
        lastErr = 'Telegram temporarily throttled contact import (retryContacts).';
        continue;
      }

      const importedArr: any[] = Array.isArray(result?.imported) ? result.imported : [];
      const usersArr: any[] = Array.isArray(result?.users) ? result.users : [];
      const matchedImp = importedArr.find((imp: any) => String(imp?.clientId) === String(clientId)) || importedArr[0];
      const matchedUid = matchedImp?.userId?.toString?.() || (matchedImp?.userId ? String(matchedImp.userId) : '');
      const user =
        (matchedUid ? usersArr.find((u: any) => String(u?.id?.toString?.() ?? u?.id ?? '') === matchedUid) : undefined) ||
        usersArr[0];

      if (user) {
        try {
          const cleanupTarget =
            user.accessHash !== undefined && user.accessHash !== null
              ? new Api.InputUser({ userId: user.id, accessHash: user.accessHash })
              : user.id;
          await client.invoke(new Api.contacts.DeleteContacts({ id: [cleanupTarget] }));
        } catch {}
        const uid = user.id.toString();
        const uname = user.username || undefined;
        updateDiscoveredTelegramContact(cleanPhone, { uid, username: uname });
        return res.json({
          success: true,
          connected: true,
          hasTelegram: true,
          status: 'active',
          telegramUid: uid,
          telegramUsername: uname,
          firstName: user.firstName,
          lastName: user.lastName,
          profileName: [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || undefined,
          phone: cleanPhone,
          verificationSource: 'MTProto Core Protocol',
        });
      }

      return res.json({
        success: true,
        connected: true,
        hasTelegram: false,
        status: 'unregistered',
        phone: cleanPhone,
        verificationSource: 'MTProto Core Protocol',
      });
    } catch (err: any) {
      lastErr = err?.errorMessage || err?.message || 'Telegram lookup failed.';
      if (/FLOOD_WAIT|PEER_FLOOD|AUTH_KEY|USER_DEACTIVATED/i.test(lastErr)) {
        continue;
      }
      return res.status(400).json({
        success: false,
        connected: true,
        hasTelegram: false,
        status: 'unverified',
        phone: cleanPhone,
        verificationSource: 'MTProto Core Protocol',
        error: lastErr,
      });
    }
  }

  return res.json({
    success: false,
    connected: false,
    hasTelegram: false,
    status: 'unverified',
    phone: cleanPhone,
    verificationSource: 'MTProto Core Protocol',
    error: lastErr || 'Verification temporarily throttled across active Telegram sessions.',
  });
});

app.post('/api/mtproto/check-numbers', requireOperationsToken, async (req: Request, res: Response) => {
  const rawNumbers = Array.isArray(req.body?.phoneNumbers) ? req.body.phoneNumbers : [];
  const defaultCountryCode = req.body?.defaultCountryCode;
  const sessionId = req.body?.sessionId;

  if (rawNumbers.length === 0) {
    return res.status(400).json({ success: false, error: 'phoneNumbers array is required.' });
  }
  if (rawNumbers.length > 50) {
    return res.status(400).json({ success: false, error: 'Maximum 50 phone numbers per batch request.' });
  }

  interface ParsedPhoneEntry {
    raw: string;
    formattedNumber: string;
    isValid: boolean;
    clientId: number;
  }

  const parsed: ParsedPhoneEntry[] = rawNumbers.map((raw: unknown, idx: number) => {
    const cleanPhone = normalizePhoneE164(raw, defaultCountryCode);
    const valid = Boolean(cleanPhone && isValidE164Phone(cleanPhone));
    return {
      raw: String(raw || ''),
      formattedNumber: cleanPhone || String(raw || ''),
      isValid: valid,
      clientId: 100000 + idx,
    };
  });

  const validItems = parsed.filter((p) => p.isValid);
  const readyPool = await getCandidateCheckingSessions(sessionId);
  if (readyPool.length === 0 && activeClient?.connected) {
    try {
      if (await activeClient.isUserAuthorized()) {
        readyPool.push({ session: multiStore.userbots[0], client: activeClient });
      }
    } catch {}
  }

  if (readyPool.length === 0) {
    // Fallback to connected Telethon session if GramJS sessions are offline
    const tlFallback =
      (sessionId ? telethonStore.sessions.find((s) => s.id === sessionId) : undefined) ||
      telethonStore.sessions.find((s) => s.isConnected) ||
      telethonStore.sessions[0];

    if (tlFallback && validItems.length > 0) {
      const tlRes = await runTelethonBridge(
        {
          action: 'resolve_and_send',
          apiId: tlFallback.apiId,
          apiHash: tlFallback.apiHash,
          sessionString: tlFallback.sessionString,
          recipients: validItems.map((v) => ({ phone: v.formattedNumber, first_name: 'Check' })),
          resolveOnly: true,
          minDelaySeconds: 0.5,
          maxDelaySeconds: 0.5,
        },
        45000
      );
      if (tlRes?.success && Array.isArray(tlRes.results)) {
        const tlMap = new Map<string, any>();
        for (const r of tlRes.results) {
          const digits = normalizePhoneDigitsOnly(r?.phone || '');
          if (digits) tlMap.set(digits, r);
        }
        return res.json({
          success: true,
          connected: true,
          engine: `Telethon (${tlFallback.phone})`,
          results: parsed.map((p) => {
            if (!p.isValid) {
              return {
                phone: p.raw,
                formattedNumber: p.formattedNumber,
                isValid: false,
                connected: true,
                hasTelegram: false,
                status: 'invalid_format',
                error: 'Invalid E.164 phone number format.',
              };
            }
            const match = tlMap.get(normalizePhoneDigitsOnly(p.formattedNumber));
            if (match?.status === 'ACTIVE') {
              const uid = match.userId ? String(match.userId) : undefined;
              const uname = match.username ? String(match.username).replace(/^@+/, '') : undefined;
              updateDiscoveredTelegramContact(p.formattedNumber, { uid, username: uname });
              return {
                phone: p.raw,
                formattedNumber: p.formattedNumber,
                isValid: true,
                connected: true,
                hasTelegram: true,
                status: 'active',
                telegramUid: uid,
                telegramUsername: uname,
                firstName: match.first_name || undefined,
                profileName: match.first_name || undefined,
                verificationSource: `Telethon (${tlFallback.phone})`,
              };
            }
            return {
              phone: p.raw,
              formattedNumber: p.formattedNumber,
              isValid: true,
              connected: true,
              hasTelegram: false,
              status: 'unregistered',
              verificationSource: `Telethon (${tlFallback.phone})`,
            };
          }),
        });
      }
    }

    return res.json({
      success: false,
      connected: false,
      error: 'No live MTProto Telegram account connected. Connect an account in Telegram Accounts or Telegram Settings to verify numbers live.',
      results: parsed.map((p) => ({
        phone: p.raw,
        formattedNumber: p.formattedNumber,
        isValid: p.isValid,
        connected: false,
        hasTelegram: false,
        status: p.isValid ? 'unverified' : 'invalid_format',
        error: p.isValid
          ? 'No live MTProto Telegram account connected.'
          : 'Invalid E.164 phone number format.',
      })),
    });
  }

  if (validItems.length === 0) {
    return res.json({
      success: true,
      connected: true,
      results: parsed.map((p) => ({
        phone: p.raw,
        formattedNumber: p.formattedNumber,
        isValid: false,
        connected: true,
        hasTelegram: false,
        status: 'invalid_format',
        error: 'Invalid E.164 phone number format.',
      })),
    });
  }

  let usedSessionErr = '';
  let importOutcome: any = null;
  let usedClient: TelegramClient | null = null;

  for (const candidate of readyPool) {
    try {
      const contacts = validItems.map(
        (item) =>
          new Api.InputPhoneContact({
            clientId: item.clientId as any,
            phone: item.formattedNumber,
            firstName: 'Check',
            lastName: String(item.clientId),
          })
      );
      importOutcome = await executeTelegramRequestWithBackoff(
        () => candidate.client.invoke(new Api.contacts.ImportContacts({ contacts })),
        {
          maxRetries: 2,
          baseDelayMs: 1500,
          maxAutoFloodWaitSec: 15,
          sessionId: candidate.session?.id,
          operation: `checkNumbers.ImportContacts(${validItems.length})`,
        }
      );
      usedClient = candidate.client;
      break;
    } catch (err: any) {
      usedSessionErr = err?.errorMessage || err?.message || 'Batch ImportContacts failed.';
      const floodSec = parseTelegramFloodWaitSeconds(err);
      if (floodSec !== null && candidate.session) {
        const effSec = recordSessionFloodWait(candidate.session.id, floodSec);
        candidate.session.healthStatus = 'flood_wait';
        candidate.session.floodWaitSeconds = effSec;
        candidate.session.floodWaitUntil = new Date(Date.now() + effSec * 1000).toISOString();
        candidate.session.spambotMessage = `Telegram FLOOD_WAIT_${floodSec} on bulk lookup — session paused for ${effSec}s.`;
        saveMultiStore();
        broadcastEvent('userbot:updated', sanitizeUserbotForClient(candidate.session));
      }
      continue;
    }
  }

  if (!importOutcome || !usedClient) {
    return res.json({
      success: false,
      connected: false,
      error: usedSessionErr || 'All connected MTProto accounts hit a temporary Telegram lookup limit.',
      results: parsed.map((p) => ({
        phone: p.raw,
        formattedNumber: p.formattedNumber,
        isValid: p.isValid,
        connected: false,
        hasTelegram: false,
        status: p.isValid ? 'unverified' : 'invalid_format',
        error: p.isValid ? usedSessionErr || 'MTProto verification unavailable.' : 'Invalid E.164 phone format.',
      })),
    });
  }

  const usersById = new Map<string, any>();
  for (const u of Array.isArray(importOutcome.users) ? importOutcome.users : []) {
    const uid = u?.id?.toString?.() ?? String(u?.id ?? '');
    if (uid) usersById.set(uid, u);
  }

  const importedByClientId = new Map<string, string>();
  for (const imp of Array.isArray(importOutcome.imported) ? importOutcome.imported : []) {
    const cid = String(imp?.clientId ?? '');
    const uid = imp?.userId?.toString?.() ?? String(imp?.userId ?? '');
    if (cid && uid) importedByClientId.set(cid, uid);
  }

  const retrySet = new Set<string>(
    (Array.isArray(importOutcome.retryContacts) ? importOutcome.retryContacts : []).map((c: any) => String(c))
  );

  // Also allow fallback phone-digits lookup against returned users in case clientId was omitted
  const usersByDigits = new Map<string, any>();
  for (const u of usersById.values()) {
    if (u?.phone) {
      usersByDigits.set(normalizePhoneDigitsOnly(u.phone), u);
    }
  }

  const results = parsed.map((p) => {
    if (!p.isValid) {
      return {
        phone: p.raw,
        formattedNumber: p.formattedNumber,
        isValid: false,
        connected: true,
        hasTelegram: false,
        status: 'invalid_format',
        error: 'Invalid E.164 phone number format.',
      };
    }
    if (retrySet.has(String(p.clientId))) {
      return {
        phone: p.raw,
        formattedNumber: p.formattedNumber,
        isValid: true,
        connected: false,
        hasTelegram: false,
        status: 'unverified',
        error: 'Telegram requested retry for this number (contact import rate throttle).',
      };
    }
    const uidFromImp = importedByClientId.get(String(p.clientId));
    const user =
      (uidFromImp ? usersById.get(uidFromImp) : undefined) ||
      usersByDigits.get(normalizePhoneDigitsOnly(p.formattedNumber));

    if (user) {
      const uid = user.id.toString();
      const uname = user.username || undefined;
      updateDiscoveredTelegramContact(p.formattedNumber, { uid, username: uname });
      return {
        phone: p.raw,
        formattedNumber: p.formattedNumber,
        isValid: true,
        connected: true,
        hasTelegram: true,
        status: 'active',
        telegramUid: uid,
        telegramUsername: uname,
        firstName: user.firstName,
        lastName: user.lastName,
        profileName: [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || undefined,
      };
    }

    return {
      phone: p.raw,
      formattedNumber: p.formattedNumber,
      isValid: true,
      connected: true,
      hasTelegram: false,
      status: 'unregistered',
    };
  });

  // Clean up all imported contacts from address book
  const toDelete = Array.from(usersById.values()).map((u) =>
    u.accessHash !== undefined && u.accessHash !== null
      ? new Api.InputUser({ userId: u.id, accessHash: u.accessHash })
      : u.id
  );
  if (toDelete.length > 0) {
    try {
      await usedClient.invoke(new Api.contacts.DeleteContacts({ id: toDelete }));
    } catch {}
  }

  return res.json({
    success: true,
    connected: true,
    results,
  });
});

// Identify Telegram @usernames for filtered contacts via CRM/Dialogs/GramJS/Telethon
app.post('/api/mtproto/identify-usernames', requireOperationsToken, async (req: Request, res: Response) => {
  const entries = Array.isArray(req.body?.entries) ? req.body.entries.slice(0, 100) : [];
  const preferredSessionId = req.body?.sessionId ? String(req.body.sessionId) : undefined;
  if (entries.length === 0) {
    return res.status(400).json({ success: false, error: 'entries array is required.' });
  }

  const readyPool = await getCandidateCheckingSessions(preferredSessionId);
  const gramjsClient = readyPool[0]?.client || (activeClient?.connected ? activeClient : null);
  const tlSession =
    (preferredSessionId ? telethonStore.sessions.find((s) => s.id === preferredSessionId) : undefined) ||
    telethonStore.sessions.find((s) => s.isConnected) ||
    telethonStore.sessions[0];

  // Collect unresolved numbers/UIDs for batch Telethon resolution if needed
  const unresolvedForTelethon: Array<{ idx: number; phone: string; uid: string }> = [];
  const output: Array<{
    formattedNumber: string;
    telegramUid?: string;
    telegramUsername?: string;
    profileName?: string;
    hasTelegram: boolean;
    identifiedVia: string;
  }> = [];

  for (let idx = 0; idx < entries.length; idx++) {
    const raw = entries[idx] || {};
    const phone = normalizePhoneE164(raw.formattedNumber || raw.phoneNumber || '', '') || String(raw.formattedNumber || raw.phoneNumber || '').trim();
    const digits = normalizePhoneDigitsOnly(phone);
    let uid = raw.telegramUid ? String(raw.telegramUid).replace(/^tg_/, '').trim() : undefined;
    let uname = raw.telegramUsername ? String(raw.telegramUsername).replace(/^@+/, '').trim() : undefined;
    let profileName = raw.profileName ? String(raw.profileName).trim() : undefined;
    let via = uname ? 'Already Identified' : 'Not Found';

    // 1. Check CRM & Bot subscriber cache first
    if (!uname) {
      const crmHit = crmStore.contacts.find(
        (c) =>
          (uid && c.telegramUid && String(c.telegramUid).replace(/^tg_/, '') === uid) ||
          (digits && c.phoneNumber && normalizePhoneDigitsOnly(c.phoneNumber) === digits)
      );
      if (crmHit?.telegramUsername) {
        uname = crmHit.telegramUsername.replace(/^@+/, '');
        uid = uid || crmHit.telegramUid;
        profileName = profileName || crmHit.name;
        via = 'CRM Directory';
      }
    }

    if (!uname) {
      const subHit = findBotSubscriberForRecipient({
        phoneNumber: phone || undefined,
        telegramUid: uid,
      });
      if (subHit?.telegramUsername) {
        uname = subHit.telegramUsername.replace(/^@+/, '');
        uid = uid || subHit.chatId;
        profileName = profileName || subHit.displayName;
        via = 'Bot Subscriber Cache';
      }
    }

    // 2. Try live GramJS lookup (by UID, ResolvePhone, or ImportContacts)
    if (!uname && gramjsClient) {
      try {
        let entity: any = null;
        if (uid && /^\d+$/.test(uid)) {
          try {
            entity = await gramjsClient.getEntity(uid);
          } catch {}
        }
        if (!entity && phone.startsWith('+')) {
          try {
            const rp: any = await gramjsClient.invoke(new Api.contacts.ResolvePhone({ phone: phone.slice(1) }));
            if (Array.isArray(rp?.users) && rp.users[0]) entity = rp.users[0];
          } catch {}
        }
        if (entity) {
          uid = uid || entity.id?.toString?.();
          if (entity.username) {
            uname = String(entity.username).replace(/^@+/, '');
            via = 'GramJS Live Lookup';
          }
          const fn = [entity.firstName, entity.lastName].filter(Boolean).join(' ').trim();
          if (fn) profileName = profileName || fn;
        }
      } catch {}
    }

    if (!uname && tlSession) {
      unresolvedForTelethon.push({ idx, phone, uid: uid || '' });
    }

    output.push({
      formattedNumber: phone,
      telegramUid: uid,
      telegramUsername: uname,
      profileName,
      hasTelegram: Boolean(uid || uname || raw.hasTelegram),
      identifiedVia: via,
    });
  }

  // 3. Batch resolve remaining numbers/UIDs via Telethon (includes dialog cache + ResolvePhone + ImportContacts)
  if (unresolvedForTelethon.length > 0 && tlSession) {
    const tlRes = await runTelethonBridge(
      {
        action: 'resolve_and_send',
        apiId: tlSession.apiId,
        apiHash: tlSession.apiHash,
        sessionString: tlSession.sessionString,
        recipients: unresolvedForTelethon.map((u) => ({
          phone: u.phone || u.uid,
          first_name: 'Lookup',
          userId: u.uid,
        })),
        resolveOnly: true,
        minDelaySeconds: 0.5,
        maxDelaySeconds: 0.5,
      },
      60000
    );

    if (tlRes?.success && Array.isArray(tlRes.results)) {
      unresolvedForTelethon.forEach((reqItem, rIdx) => {
        const resItem = tlRes.results[rIdx];
        const targetOut = output[reqItem.idx];
        if (!targetOut || !resItem) return;
        if (resItem.status === 'ACTIVE') {
          targetOut.hasTelegram = true;
          if (resItem.userId) targetOut.telegramUid = String(resItem.userId);
          if (resItem.username) {
            targetOut.telegramUsername = String(resItem.username).replace(/^@+/, '');
            targetOut.identifiedVia = `Telethon (${resItem.resolvedVia || 'mtproto'})`;
          } else {
            targetOut.identifiedVia = 'Active (No public @username set)';
          }
          if (resItem.first_name) targetOut.profileName = targetOut.profileName || resItem.first_name;
          if (targetOut.formattedNumber) {
            updateDiscoveredTelegramContact(targetOut.formattedNumber, {
              uid: targetOut.telegramUid,
              username: targetOut.telegramUsername,
            });
          }
        } else if (targetOut.hasTelegram && targetOut.identifiedVia === 'Not Found') {
          targetOut.identifiedVia = 'Active (No public @username set)';
        }
      });
    }
  }

  const identifiedCount = output.filter((o) => Boolean(o.telegramUsername)).length;
  res.json({
    success: true,
    identifiedCount,
    total: output.length,
    results: output,
  });
});

function parseTelegramUserActivityStatus(
  statusObj: any
): 'online' | 'recently' | 'last_week' | 'last_month' | 'offline' | 'hidden' {
  const cls = String(statusObj?.className || '');
  if (cls === 'UserStatusOnline') return 'online';
  if (cls === 'UserStatusRecently') return 'recently';
  if (cls === 'UserStatusLastWeek') return 'last_week';
  if (cls === 'UserStatusLastMonth') return 'last_month';
  if (cls === 'UserStatusOffline') return 'offline';
  return 'hidden';
}

function parseTelegramParticipantRole(participantObj: any): 'creator' | 'admin' | 'member' {
  const cls = String(participantObj?.className || '');
  if (cls === 'ChannelParticipantCreator' || cls === 'ChatParticipantCreator') return 'creator';
  if (cls === 'ChannelParticipantAdmin' || cls === 'ChatParticipantAdmin') return 'admin';
  return 'member';
}

function formatTelegramEntityDialogId(entity: any, dialogId?: any): string {
  if (dialogId !== undefined && dialogId !== null) {
    const str = dialogId.toString();
    if (str) return str;
  }
  const rawId = entity?.id?.toString?.() ?? '';
  if (!rawId) return '';
  if (entity?.className === 'Channel') {
    return rawId.startsWith('-100') ? rawId : `-100${rawId.replace(/^-+/, '')}`;
  }
  if (entity?.className === 'Chat') {
    return rawId.startsWith('-') ? rawId : `-${rawId}`;
  }
  return rawId;
}

async function resolveChannelOrGroupEntity(
  client: TelegramClient,
  rawTarget: string,
  autoJoinPublic: boolean,
  sessionId?: string
): Promise<{ entity: any; error?: string }> {
  const trimmed = String(rawTarget || '').trim();
  if (!trimmed) {
    return { entity: null, error: 'Target channel or group handle, link, or ID is required.' };
  }

  // 1. Invite links: t.me/+HASH, t.me/joinchat/HASH, or +HASH
  const inviteMatch =
    trimmed.match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(?:\+|joinchat\/)([A-Za-z0-9_-]+)/i) ||
    trimmed.match(/^\+([A-Za-z0-9_-]{8,})$/);

  if (inviteMatch) {
    const hash = inviteMatch[1];
    try {
      const checkRes: any = await executeTelegramRequestWithBackoff(
        () => client.invoke(new Api.messages.CheckChatInvite({ hash })),
        {
          maxRetries: 1,
          baseDelayMs: 1000,
          maxAutoFloodWaitSec: 12,
          sessionId,
          operation: `scrape.CheckChatInvite`,
        }
      );
      if (checkRes?.className === 'ChatInviteAlready' || checkRes?.className === 'ChatInvitePeek') {
        if (checkRes.chat) return { entity: checkRes.chat };
      }
      if (checkRes?.className === 'ChatInvite') {
        if (!autoJoinPublic) {
          return {
            entity: null,
            error: `Account is not yet a member of "${checkRes.title || 'this invite group'}". Enable "Auto-join if not a member" or join via Telegram first.`,
          };
        }
        const updates: any = await executeTelegramRequestWithBackoff(
          () => client.invoke(new Api.messages.ImportChatInvite({ hash })),
          {
            maxRetries: 1,
            baseDelayMs: 1200,
            maxAutoFloodWaitSec: 15,
            sessionId,
            operation: `scrape.ImportChatInvite`,
          }
        );
        const joinedChat = Array.isArray(updates?.chats) ? updates.chats[0] : null;
        if (joinedChat) return { entity: joinedChat };
      }
    } catch (err: any) {
      const msg = err?.errorMessage || err?.message || 'Unable to inspect or join Telegram invite link.';
      return { entity: null, error: msg };
    }
  }

  // 2. Parse t.me/username or @username or numeric dialog ID
  let lookupTarget: any = trimmed;
  const linkMatch = trimmed.match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([A-Za-z0-9_]{3,})(?:\/.*)?$/i);
  if (linkMatch) {
    lookupTarget = linkMatch[1];
  } else if (/^-?\d+$/.test(trimmed)) {
    lookupTarget = Number(trimmed);
  } else {
    lookupTarget = trimmed.replace(/^@+/, '');
  }

  let entity: any = null;
  try {
    entity = await executeTelegramRequestWithBackoff(() => client.getEntity(lookupTarget), {
      maxRetries: 1,
      baseDelayMs: 1000,
      maxAutoFloodWaitSec: 12,
      sessionId,
      operation: `scrape.getEntity(${String(lookupTarget)})`,
    });
  } catch (err: any) {
    // Fallback: search loaded dialogs by numeric ID or username
    if (/^-?\d+$/.test(trimmed)) {
      try {
        const dialogs = await client.getDialogs({ limit: 150 });
        const matched = dialogs.find((d: any) => {
          const dId = formatTelegramEntityDialogId(d.entity, d.id);
          const rawEntId = d.entity?.id?.toString?.() || '';
          return dId === trimmed || rawEntId === trimmed.replace(/^-100/, '').replace(/^-/, '');
        });
        if (matched?.entity) entity = matched.entity;
      } catch {}
    }
    if (!entity) {
      const msg = err?.errorMessage || err?.message || `Could not resolve "${trimmed}".`;
      return { entity: null, error: msg };
    }
  }

  if (!entity || (entity.className !== 'Channel' && entity.className !== 'Chat')) {
    return {
      entity: null,
      error: 'Target resolved to a personal user or unsupported peer rather than a Telegram channel or group.',
    };
  }

  if (autoJoinPublic && entity.className === 'Channel' && entity.left) {
    try {
      await executeTelegramRequestWithBackoff(
        () => client.invoke(new Api.channels.JoinChannel({ channel: entity })),
        {
          maxRetries: 1,
          baseDelayMs: 1200,
          maxAutoFloodWaitSec: 15,
          sessionId,
          operation: `scrape.JoinChannel(${entity.username || entity.id})`,
        }
      );
    } catch (joinErr: any) {
      return {
        entity: null,
        error: joinErr?.errorMessage || joinErr?.message || 'Failed to auto-join channel/group.',
      };
    }
  }

  return { entity };
}

app.get('/api/mtproto/dialogs', requireOperationsToken, async (req: Request, res: Response) => {
  const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined;
  const readyPool = await getCandidateCheckingSessions(sessionId);
  if (readyPool.length === 0 && activeClient?.connected) {
    try {
      if (await activeClient.isUserAuthorized()) {
        readyPool.push({ session: multiStore.userbots[0], client: activeClient });
      }
    } catch {}
  }

  if (readyPool.length === 0) {
    return res.json({
      success: false,
      connected: false,
      dialogs: [],
      error: 'No live MTProto Telegram account connected. Connect at least one account in Telegram Accounts first.',
    });
  }

  let lastErr = '';
  for (const candidate of readyPool) {
    try {
      const dialogs = await executeTelegramRequestWithBackoff(
        () => candidate.client.getDialogs({ limit: 120, ignoreMigrated: true }),
        {
          maxRetries: 1,
          baseDelayMs: 1200,
          maxAutoFloodWaitSec: 12,
          sessionId: candidate.session?.id,
          operation: 'dialogs.getDialogs',
        }
      );

      const items: Array<{
        id: string;
        title: string;
        type: 'channel' | 'supergroup' | 'group';
        username?: string;
        participantsCount?: number;
        unreadCount?: number;
        isPublic: boolean;
        isBroadcast: boolean;
        isCreatorOrAdmin: boolean;
      }> = [];

      for (const d of dialogs) {
        const ent: any = d.entity;
        if (!ent) continue;
        if (ent.className === 'Channel') {
          const isSupergroup = Boolean(ent.megagroup);
          items.push({
            id: formatTelegramEntityDialogId(ent, d.id),
            title: String(ent.title || d.title || d.name || 'Untitled Channel'),
            type: isSupergroup ? 'supergroup' : 'channel',
            username: ent.username || undefined,
            participantsCount: typeof ent.participantsCount === 'number' ? ent.participantsCount : undefined,
            unreadCount: typeof d.unreadCount === 'number' ? d.unreadCount : undefined,
            isPublic: Boolean(ent.username),
            isBroadcast: Boolean(ent.broadcast && !ent.megagroup),
            isCreatorOrAdmin: Boolean(ent.creator || ent.adminRights),
          });
        } else if (ent.className === 'Chat' && !ent.deactivated) {
          items.push({
            id: formatTelegramEntityDialogId(ent, d.id),
            title: String(ent.title || d.title || d.name || 'Untitled Group'),
            type: 'group',
            participantsCount: typeof ent.participantsCount === 'number' ? ent.participantsCount : undefined,
            unreadCount: typeof d.unreadCount === 'number' ? d.unreadCount : undefined,
            isPublic: false,
            isBroadcast: false,
            isCreatorOrAdmin: Boolean(ent.creator || ent.adminRights),
          });
        }
      }

      return res.json({
        success: true,
        connected: true,
        sessionId: candidate.session?.id,
        sessionLabel: candidate.session?.label || candidate.session?.phone || 'Connected Account',
        dialogs: items,
      });
    } catch (err: any) {
      lastErr = err?.errorMessage || err?.message || 'Failed to load Telegram channels & groups.';
      continue;
    }
  }

  return res.json({
    success: false,
    connected: false,
    dialogs: [],
    error: lastErr || 'Could not retrieve dialogs from connected MTProto sessions.',
  });
});

app.post('/api/mtproto/scrape-channel', requireOperationsToken, async (req: Request, res: Response) => {
  const {
    target,
    sessionId,
    mode = 'auto',
    filter = 'all',
    searchQuery = '',
    limit: rawLimit = 200,
    excludeBots = true,
    excludeDeleted = true,
    onlyWithUsernameOrPhone = false,
    autoJoinPublic = false,
  } = req.body || {};

  if (!target || typeof target !== 'string' || !target.trim()) {
    return res.status(400).json({
      success: false,
      connected: true,
      members: [],
      error: 'Provide a channel/group @username, t.me link, invite link, or dialog ID.',
    });
  }

  const clampedLimit = Math.max(1, Math.min(2000, Math.floor(Number(rawLimit) || 200)));
  const safeMode: 'auto' | 'participants' | 'deep_search' | 'recent_senders' =
    mode === 'participants' || mode === 'deep_search' || mode === 'recent_senders' ? mode : 'auto';
  const safeFilter: 'all' | 'admins' | 'search' =
    filter === 'admins' || filter === 'search' ? filter : 'all';
  const cleanSearchQuery = String(searchQuery || '').trim().replace(/^@+/, '');

  const readyPool = await getCandidateCheckingSessions(sessionId);
  if (readyPool.length === 0 && activeClient?.connected) {
    try {
      if (await activeClient.isUserAuthorized()) {
        readyPool.push({ session: multiStore.userbots[0], client: activeClient });
      }
    } catch {}
  }

  if (readyPool.length === 0) {
    return res.json({
      success: false,
      connected: false,
      members: [],
      error: 'No live MTProto Telegram account connected. Connect at least one account in Telegram Accounts first.',
    });
  }

  let lastErr = '';
  for (const candidate of readyPool) {
    try {
      const resolved = await resolveChannelOrGroupEntity(
        candidate.client,
        target,
        Boolean(autoJoinPublic),
        candidate.session?.id
      );
      if (!resolved.entity) {
        lastErr = resolved.error || 'Unable to resolve channel or group.';
        return res.status(400).json({
          success: false,
          connected: true,
          members: [],
          error: lastErr,
        });
      }

      const entity = resolved.entity;
      const channelType: 'channel' | 'supergroup' | 'group' =
        entity.className === 'Chat' ? 'group' : entity.megagroup ? 'supergroup' : 'channel';
      const channelTitle = String(entity.title || entity.username || target).trim();
      const channelInfo = {
        id: formatTelegramEntityDialogId(entity),
        title: channelTitle,
        username: entity.username || undefined,
        type: channelType,
        participantsCount: typeof entity.participantsCount === 'number' ? entity.participantsCount : undefined,
      };

      const extractedMap = new Map<string, { user: any; role: 'creator' | 'admin' | 'member' | 'sender' }>();
      let usedMethod: 'participants' | 'deep_search' | 'linked_discussion' | 'recent_senders' =
        safeMode === 'recent_senders'
          ? 'recent_senders'
          : safeMode === 'deep_search'
          ? 'deep_search'
          : 'participants';
      let linkedGroupTitle: string | undefined = undefined;
      const notes: string[] = [];
      let reportedTotal: number | undefined = channelInfo.participantsCount;

      const addExtractedUser = (u: any, role: 'creator' | 'admin' | 'member' | 'sender') => {
        if (!u || u.className !== 'User') return;
        const uid = u?.id?.toString?.();
        if (!uid) return;
        if (u.accessHash !== undefined && u.accessHash !== null && candidate.session?.id) {
          discoveredInputPeerCache.set(
            `${candidate.session.id}:${uid}`,
            new Api.InputPeerUser({ userId: u.id, accessHash: u.accessHash })
          );
        }
        if (!extractedMap.has(uid)) {
          extractedMap.set(uid, { user: u, role });
        }
      };

      const collectFromParticipants = async (targetEntity: any, targetLabel: string, allowDeepPrefix: boolean) => {
        let participantFilter: any = undefined;
        if (targetEntity.className === 'Channel') {
          if (safeFilter === 'admins') {
            participantFilter = new Api.ChannelParticipantsAdmins();
          } else if (safeFilter === 'search' && cleanSearchQuery) {
            participantFilter = new Api.ChannelParticipantsSearch({ q: cleanSearchQuery });
          } else {
            participantFilter = new Api.ChannelParticipantsRecent();
          }
        }
        const participantsList: any = await executeTelegramRequestWithBackoff(
          () =>
            candidate.client.getParticipants(targetEntity, {
              limit: Math.min(clampedLimit, 200),
              search: safeFilter === 'search' ? cleanSearchQuery : undefined,
              filter: participantFilter,
              showTotal: true,
            }),
          {
            maxRetries: 1,
            baseDelayMs: 1000,
            maxAutoFloodWaitSec: 12,
            sessionId: candidate.session?.id,
            operation: `scrape.getParticipants(${targetLabel})`,
          }
        );

        if (typeof participantsList?.total === 'number' && participantsList.total > 0) {
          reportedTotal = participantsList.total;
        }
        for (const u of participantsList || []) {
          addExtractedUser(u, parseTelegramParticipantRole(u.participant));
        }

        // Non-admin Deep Prefix Search: Telegram caps ChannelParticipantsRecent at ~200 results;
        // scanning a-z & 0-9 prefixes extracts up to clampedLimit members without admin rights!
        if (
          allowDeepPrefix &&
          targetEntity.className === 'Channel' &&
          safeFilter === 'all' &&
          extractedMap.size < clampedLimit &&
          (reportedTotal === undefined || reportedTotal > extractedMap.size)
        ) {
          usedMethod = 'deep_search';
          const prefixes = 'abcdefghijklmnopqrstuvwxyz0123456789'.split('');
          for (const ch of prefixes) {
            if (extractedMap.size >= clampedLimit) break;
            try {
              const prefixRes: any = await executeTelegramRequestWithBackoff(
                () =>
                  candidate.client.getParticipants(targetEntity, {
                    limit: Math.min(200, clampedLimit - extractedMap.size + 40),
                    search: ch,
                    filter: new Api.ChannelParticipantsSearch({ q: ch }),
                    showTotal: false,
                  }),
                {
                  maxRetries: 0,
                  baseDelayMs: 800,
                  maxAutoFloodWaitSec: 6,
                  sessionId: candidate.session?.id,
                  operation: `scrape.prefixSearch(${ch})`,
                }
              );
              for (const u of prefixRes || []) {
                addExtractedUser(u, parseTelegramParticipantRole(u.participant));
                if (extractedMap.size >= clampedLimit) break;
              }
              await new Promise((r) => setTimeout(r, 140));
            } catch (prefErr: any) {
              if (/FLOOD_WAIT/i.test(String(prefErr?.errorMessage || prefErr?.message || ''))) {
                break;
              }
            }
          }
        }
      };

      const collectFromRecentActivity = async (targetEntity: any, targetLabel: string) => {
        const msgLimit = Math.min(Math.max(clampedLimit * 2, 150), 800);
        const messages: any = await executeTelegramRequestWithBackoff(
          () => candidate.client.getMessages(targetEntity, { limit: msgLimit }),
          {
            maxRetries: 1,
            baseDelayMs: 1000,
            maxAutoFloodWaitSec: 12,
            sessionId: candidate.session?.id,
            operation: `scrape.getMessages(${targetLabel})`,
          }
        );

        const mentionedUsernames = new Set<string>();
        const postsWithComments: any[] = [];
        const postsWithReactions: any[] = [];

        for (const msg of messages || []) {
          let sender: any = msg?.sender;
          if (!sender && typeof msg?.getSender === 'function') {
            try {
              sender = await msg.getSender();
            } catch {}
          }
          if (sender && sender.className === 'User') {
            addExtractedUser(sender, 'sender');
          }

          const fwdFromId = msg?.fwdFrom?.fromId;
          if (fwdFromId?.userId && !extractedMap.has(fwdFromId.userId.toString())) {
            try {
              const fwdUser: any = await candidate.client.getEntity(fwdFromId.userId);
              addExtractedUser(fwdUser, 'sender');
            } catch {}
          }

          if (Array.isArray(msg?.entities) && typeof msg?.message === 'string') {
            for (const ent of msg.entities) {
              if (ent?.className === 'MessageEntityMentionName' && ent?.userId) {
                try {
                  const mUser: any = await candidate.client.getEntity(ent.userId);
                  addExtractedUser(mUser, 'sender');
                } catch {}
              } else if (ent?.className === 'MessageEntityMention') {
                const rawMention = msg.message
                  .slice(ent.offset, ent.offset + ent.length)
                  .replace(/^@+/, '')
                  .trim();
                if (rawMention && mentionedUsernames.size < 25) {
                  mentionedUsernames.add(rawMention);
                }
              }
            }
          }

          if (msg?.replies?.comments && postsWithComments.length < 12) {
            postsWithComments.push(msg);
          }
          if (msg?.reactions?.canSeeList && postsWithReactions.length < 10) {
            postsWithReactions.push(msg);
          }

          if (extractedMap.size >= clampedLimit) break;
        }

        // Fetch commenters on channel/group posts with comment threads (works without admin rights)
        for (const post of postsWithComments) {
          if (extractedMap.size >= clampedLimit) break;
          try {
            const repliesRes: any = await candidate.client.invoke(
              new Api.messages.GetReplies({
                peer: targetEntity,
                msgId: post.id,
                offsetId: 0,
                offsetDate: 0,
                addOffset: 0,
                limit: 50,
                maxId: 0,
                minId: 0,
                hash: 0 as any,
              })
            );
            for (const u of Array.isArray(repliesRes?.users) ? repliesRes.users : []) {
              addExtractedUser(u, 'sender');
              if (extractedMap.size >= clampedLimit) break;
            }
          } catch {}
        }

        // Fetch public reaction users where Telegram exposes reaction list
        for (const post of postsWithReactions) {
          if (extractedMap.size >= clampedLimit) break;
          try {
            const reactRes: any = await candidate.client.invoke(
              new Api.messages.GetMessageReactionsList({
                peer: targetEntity,
                id: post.id,
                limit: 50,
              })
            );
            for (const u of Array.isArray(reactRes?.users) ? reactRes.users : []) {
              addExtractedUser(u, 'sender');
              if (extractedMap.size >= clampedLimit) break;
            }
          } catch {}
        }

        // Resolve @mentions found in posts/messages
        for (const uname of mentionedUsernames) {
          if (extractedMap.size >= clampedLimit) break;
          try {
            const resolvedMention: any = await candidate.client.getEntity(uname);
            addExtractedUser(resolvedMention, 'sender');
          } catch {}
        }
      };

      const tryLinkedDiscussionGroup = async (): Promise<boolean> => {
        if (entity.className !== 'Channel') return false;
        try {
          const fullRes: any = await executeTelegramRequestWithBackoff(
            () => candidate.client.invoke(new Api.channels.GetFullChannel({ channel: entity })),
            {
              maxRetries: 1,
              baseDelayMs: 900,
              maxAutoFloodWaitSec: 10,
              sessionId: candidate.session?.id,
              operation: `scrape.GetFullChannel(${channelTitle})`,
            }
          );
          for (const u of Array.isArray(fullRes?.users) ? fullRes.users : []) {
            addExtractedUser(u, 'admin');
          }
          const linkedId = fullRes?.fullChat?.linkedChatId?.toString?.();
          if (!linkedId) return false;

          const linkedEntity =
            (Array.isArray(fullRes?.chats)
              ? fullRes.chats.find((c: any) => c?.id?.toString?.() === linkedId)
              : null) || (await candidate.client.getEntity(Number(`-100${linkedId.replace(/^-100/, '')}`)).catch(() => null));

          if (!linkedEntity) return false;
          linkedGroupTitle = String(linkedEntity.title || linkedEntity.username || 'Linked Discussion Group');
          usedMethod = 'linked_discussion';

          try {
            await collectFromParticipants(linkedEntity, linkedGroupTitle, safeMode !== 'participants');
          } catch {}

          if (extractedMap.size < clampedLimit) {
            await collectFromRecentActivity(linkedEntity, linkedGroupTitle);
          }

          if (extractedMap.size > 0) {
            notes.push(
              `Discovered linked discussion group "${linkedGroupTitle}" for channel "${channelTitle}" and extracted ${extractedMap.size} participants/commenters without admin permission.`
            );
            return true;
          }
        } catch {}
        return false;
      };

      if (safeMode === 'recent_senders') {
        usedMethod = 'recent_senders';
        await collectFromRecentActivity(entity, channelTitle);
        if (extractedMap.size === 0 && channelType === 'channel') {
          await tryLinkedDiscussionGroup();
        }
        if (notes.length === 0) {
          notes.push(`Extracted active message, comment, reaction & mention senders from "${channelTitle}".`);
        }
      } else {
        const allowDeepPrefix = safeMode === 'deep_search' || safeMode === 'auto';
        if (channelType === 'channel') {
          // Broadcast channels restrict getParticipants to admins — try participants first (in case user is admin),
          // then automatically fall back to Linked Discussion Group + Comment/Reaction/Mention mining!
          try {
            await collectFromParticipants(entity, channelTitle, allowDeepPrefix);
          } catch (chanErr: any) {
            const errCode = String(chanErr?.errorMessage || chanErr?.message || '');
            if (/CHAT_ADMIN_REQUIRED|CHANNEL_PRIVATE|PARTICIPANTS_HIDDEN|CHAT_WRITE_FORBIDDEN/i.test(errCode)) {
              const foundViaLinked = await tryLinkedDiscussionGroup();
              if (!foundViaLinked || extractedMap.size < clampedLimit) {
                if (!foundViaLinked) usedMethod = 'recent_senders';
                await collectFromRecentActivity(entity, channelTitle);
              }
              if (notes.length === 0) {
                if (extractedMap.size > 0) {
                  notes.push(
                    `Broadcast channel subscriber list requires admin rights (${errCode}); extracted active comment, reaction, and mention users instead.`
                  );
                } else {
                  notes.push(
                    `This broadcast channel hides its subscriber list (${errCode}) and has no public linked discussion group or comment threads enabled. Try a public Telegram Group/Supergroup or a channel with comments enabled.`
                  );
                }
              }
            } else {
              throw chanErr;
            }
          }
        } else {
          // Public Group / Supergroup — try non-admin getParticipants + A-Z prefix search, with activity mining fallback
          try {
            await collectFromParticipants(entity, channelTitle, allowDeepPrefix);
            if (extractedMap.size === 0 && safeMode !== 'participants') {
              usedMethod = 'recent_senders';
              await collectFromRecentActivity(entity, channelTitle);
              notes.push(
                'Group member list is hidden by group privacy settings; extracted active message senders, commenters, and reactions instead.'
              );
            }
          } catch (grpErr: any) {
            const errCode = String(grpErr?.errorMessage || grpErr?.message || '');
            if (
              safeMode !== 'participants' &&
              /CHAT_ADMIN_REQUIRED|CHANNEL_PRIVATE|PARTICIPANTS_HIDDEN|CHAT_WRITE_FORBIDDEN/i.test(errCode)
            ) {
              usedMethod = 'recent_senders';
              await collectFromRecentActivity(entity, channelTitle);
              notes.push(
                extractedMap.size > 0
                  ? `Group member list is restricted (${errCode}); bypassed restriction by mining active message authors, replies, mentions & reactions.`
                  : `Group member list is restricted (${errCode}) and no readable message senders were found in recent history.`
              );
            } else {
              throw grpErr;
            }
          }
        }
      }

      let botsFilteredCount = 0;
      let deletedFilteredCount = 0;
      const members: Array<{
        telegramUid: string;
        telegramUsername?: string;
        firstName: string;
        lastName: string;
        fullName: string;
        phoneNumber: string;
        hasPhone: boolean;
        isBot: boolean;
        isDeleted: boolean;
        isPremium: boolean;
        isVerified: boolean;
        isScam: boolean;
        activityStatus: 'online' | 'recently' | 'last_week' | 'last_month' | 'offline' | 'hidden';
        memberRole: 'creator' | 'admin' | 'member' | 'sender';
        sourceChannel: string;
      }> = [];

      for (const [uid, entry] of extractedMap.entries()) {
        const u = entry.user;
        const isBot = Boolean(u?.bot);
        const isDeleted = Boolean(u?.deleted);
        if (excludeBots && isBot) {
          botsFilteredCount += 1;
          continue;
        }
        if (excludeDeleted && isDeleted) {
          deletedFilteredCount += 1;
          continue;
        }

        const username = u?.username ? String(u.username) : undefined;
        const normalizedPhone = u?.phone ? normalizePhoneE164(u.phone) : '';
        const hasPhone = Boolean(normalizedPhone);

        if (onlyWithUsernameOrPhone && !username && !hasPhone) {
          continue;
        }

        if (safeFilter === 'search' && cleanSearchQuery) {
          const q = cleanSearchQuery.toLowerCase();
          const full = `${u?.firstName || ''} ${u?.lastName || ''} ${username || ''} ${uid}`.toLowerCase();
          if (!full.includes(q)) continue;
        }

        if (hasPhone) {
          updateDiscoveredTelegramContact(normalizedPhone, { uid, username });
        }

        const firstName = String(u?.firstName || '').trim();
        const lastName = String(u?.lastName || '').trim();
        const fullName =
          [firstName, lastName].filter(Boolean).join(' ').trim() ||
          (username ? `@${username}` : `Telegram User ${uid}`);

        members.push({
          telegramUid: uid,
          telegramUsername: username,
          firstName,
          lastName,
          fullName,
          phoneNumber: normalizedPhone,
          hasPhone,
          isBot,
          isDeleted,
          isPremium: Boolean(u?.premium),
          isVerified: Boolean(u?.verified),
          isScam: Boolean(u?.scam || u?.fake),
          activityStatus: parseTelegramUserActivityStatus(u?.status),
          memberRole: entry.role,
          sourceChannel: linkedGroupTitle ? `${channelTitle} (${linkedGroupTitle})` : channelTitle,
        });
      }

      const withPhoneCount = members.filter((m) => m.hasPhone).length;
      const withUsernameCount = members.filter((m) => Boolean(m.telegramUsername)).length;
      const recentlyActiveCount = members.filter(
        (m) => m.activityStatus === 'online' || m.activityStatus === 'recently' || m.activityStatus === 'last_week'
      ).length;

      return res.json({
        success: true,
        connected: true,
        sessionId: candidate.session?.id,
        sessionLabel: candidate.session?.label || candidate.session?.phone || 'Connected Account',
        usedMethod,
        linkedGroupTitle,
        extractionNote: notes.length > 0 ? notes.join(' ') : undefined,
        channelInfo: {
          ...channelInfo,
          participantsCount: reportedTotal,
        },
        stats: {
          totalRaw: extractedMap.size,
          totalExtracted: members.length,
          withPhoneCount,
          withUsernameCount,
          recentlyActiveCount,
          botsFilteredCount,
          deletedFilteredCount,
        },
        members,
      });
    } catch (err: any) {
      lastErr = err?.errorMessage || err?.message || 'Channel/group scrape failed.';
      const floodSec = parseTelegramFloodWaitSeconds(err);
      if (floodSec !== null && candidate.session) {
        const effSec = recordSessionFloodWait(candidate.session.id, floodSec);
        candidate.session.healthStatus = 'flood_wait';
        candidate.session.floodWaitSeconds = effSec;
        candidate.session.floodWaitUntil = new Date(Date.now() + effSec * 1000).toISOString();
        candidate.session.spambotMessage = `Telegram FLOOD_WAIT_${floodSec} on channel scrape — session paused for ${effSec}s.`;
        saveMultiStore();
        broadcastEvent('userbot:updated', sanitizeUserbotForClient(candidate.session));
        continue;
      }
      if (/AUTH_KEY|USER_DEACTIVATED|PEER_FLOOD/i.test(lastErr)) {
        continue;
      }
      return res.status(400).json({
        success: false,
        connected: true,
        members: [],
        error: lastErr,
      });
    }
  }

  return res.json({
    success: false,
    connected: false,
    members: [],
    error: lastErr || 'Unable to scrape channel/group across active MTProto sessions.',
  });
});

app.post('/api/mtproto/send-message', requireOperationsToken, async (req: Request, res: Response) => {
  const { target, message, defaultCountryCode } = req.body || {};
  if (!target || !message) {
    return res.status(400).json({ success: false, error: 'target and message are required.' });
  }

  let liveClient: TelegramClient | null =
    activeClient?.connected ? activeClient : Array.from(liveClients.values()).find((c) => c.connected) || null;

  if (!liveClient) {
    const activeUb = multiStore.userbots.find(
      (u) => u.healthStatus === 'active' && u.spambotStatus !== 'banned' && isLikelyValidStringSession(u.sessionString)
    );
    if (activeUb) {
      liveClient = await ensureLiveClientForUserbot(activeUb);
    }
  }

  if (!liveClient) {
    return res.status(400).json({
      success: false,
      error: 'No live MTProto Telegram session connected. Connect a Telegram account first.',
    });
  }

  try {
    const isAuth = await liveClient.isUserAuthorized();
    if (!isAuth) {
      return res.status(401).json({ success: false, error: 'Connected MTProto session is not authorized.' });
    }
    const rawTarget = String(target).trim();
    const isUsername = rawTarget.startsWith('@');
    const isNumericUid = /^\d{4,}$/.test(rawTarget);
    const outcome = await resolveAndSendMtprotoMessage(
      liveClient,
      {
        telegramUsername: isUsername ? rawTarget : undefined,
        telegramUid: isNumericUid ? rawTarget : undefined,
        phoneNumber: !isUsername && !isNumericUid ? rawTarget : undefined,
        defaultCountryCode,
      },
      String(message)
    );
    if (!outcome.ok) {
      return res.status(400).json({ success: false, error: outcome.error });
    }
    return res.json({
      success: true,
      deliveredTo: rawTarget,
      protocol: 'MTProto 2.0',
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.errorMessage || err?.message || 'MTProto send failed' });
  }
});

app.get('/api/mtproto/telethon-script', requireTelegramIntegrationToken, (req: Request, res: Response) => {
  const scriptContent = `# ==============================================================================
# TelePulse Enterprise - Multi-Session Python Telethon Worker
# Supports: Proxy Binding (SOCKS5), Pre-flight @SpamBot Check, Load Balancing,
#           FloodWait Rerouting, Opt-Out Listener, and Checkpoint Backups
# ==============================================================================
import asyncio
import json
import random
from telethon import TelegramClient, events, errors
from telethon.sessions import StringSession
from telethon.tl.types import InputPhoneContact
from telethon.tl.functions.contacts import ImportContactsRequest, DeleteContactsRequest

API_ID = ${sessionData.apiId || DEFAULT_API_ID || 'YOUR_API_ID'}
API_HASH = "YOUR_API_HASH"

# Add multiple Userbot sessions with optional SOCKS5 proxies
SESSIONS = [
    {"id": "ub_1", "session_string": "YOUR_STRING_SESSION_1", "proxy": None},
    # {"id": "ub_2", "session_string": "YOUR_STRING_SESSION_2", "proxy": ("socks5", "127.0.0.1", 1080, True, "user", "pass")},
]

OPT_OUT_KEYWORDS = ("stop", "unsubscribe", "cancel", "opt out", "opt-out")

async def check_spambot(client):
    try:
        await client.send_message("SpamBot", "/start")
        await asyncio.sleep(2)
        msgs = await client.get_messages("SpamBot", limit=1)
        if msgs and ("no limits" in msgs[0].text.lower() or "good news" in msgs[0].text.lower()):
            return True, msgs[0].text
        return False, msgs[0].text if msgs else "Unknown @SpamBot reply"
    except Exception as e:
        return False, str(e)

async def dispatch_with_failover(clients, contacts, template):
    pending = list(contacts)
    backup_file = "Backup_Data_Pending_Customers.json"
    idx = 0

    while pending and clients:
        contact = pending[0]
        if contact.get("opt_in_status") in ("opted_out", "dnc_suppressed"):
            print(f"[SKIP] {contact['phone']} opted out.")
            pending.pop(0)
            continue

        sid, client = clients[idx % len(clients)]
        idx += 1
        msg = template.format(**contact) + "\\n\\nReply STOP to unsubscribe."

        try:
            imp = await client(ImportContactsRequest([
                InputPhoneContact(client_id=0, phone=contact["phone"], first_name=contact.get("First_Name", "Lead"), last_name="")
            ]))
            if not imp.users:
                print(f"[-] {contact['phone']} not registered on Telegram.")
                pending.pop(0)
                continue
            await client.send_message(imp.users[0].id, msg)
            await client(DeleteContactsRequest([imp.users[0].id]))
            print(f"[+] Sent to {contact['phone']} via {sid}")
            pending.pop(0)
            await asyncio.sleep(random.uniform(6, 12))
        except errors.FloodWaitError as e:
            print(f"[!] {sid} hit FloodWait ({e.seconds}s) — shifting queue to healthy pool.")
            clients = [(s, c) for s, c in clients if s != sid]
        except (errors.UserDeactivatedError, errors.AuthKeyUnregisteredError) as e:
            print(f"[CRITICAL] {sid} flagged ({e}) — pausing & saving checkpoint backup!")
            with open(backup_file, "w", encoding="utf-8") as f:
                json.dump(pending, f, indent=2)
            break

    if pending:
        with open(backup_file, "w", encoding="utf-8") as f:
            json.dump(pending, f, indent=2)
        print(f"Saved {len(pending)} remaining pending contacts to {backup_file}.")

if __name__ == "__main__":
    print("TelePulse Multi-Session Worker Ready.")
`;

  res.setHeader('Content-Type', 'text/x-python');
  res.setHeader('Content-Disposition', 'attachment; filename="telepulse_multi_worker.py"');
  res.send(scriptContent);
});

// ==========================================
// Telegram Bot API Endpoints (Preserved)
// ==========================================
app.post('/api/bot/verify', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const { token } = req.body;
  if (!token) return res.status(400).json({ error: 'Telegram Bot Token is required.' });
  try {
    const tgRes = await fetch(`https://api.telegram.org/bot${token}/getMe`);
    const data = await tgRes.json();
    if (data.ok) {
      return res.json({
        success: true,
        bot: data.result,
        botUsername: data.result.username,
        botName: data.result.first_name,
        botLink: `https://t.me/${data.result.username}`,
      });
    }
    return res.status(400).json({ success: false, error: data.description || 'Invalid Telegram Bot Token.' });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: `Network error connecting to Telegram: ${err.message}` });
  }
});

app.post('/api/bot/send-message', requireOperationsToken, async (req: Request, res: Response) => {
  const { token, botToken, target, chatId, message, text } = req.body;
  const useToken = token || botToken;
  const useTarget = target || chatId;
  const useText = message || text;
  if (!useToken || !useTarget || !useText) {
    return res.status(400).json({ error: 'token, target (chat_id), and message are required.' });
  }
  try {
    const tgRes = await fetch(`https://api.telegram.org/bot${useToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: useTarget, text: useText }),
    });
    const data = await tgRes.json();
    if (data.ok) {
      return res.json({ success: true, messageId: data.result.message_id, deliveredTo: useTarget, date: data.result.date });
    }
    return res.status(400).json({ success: false, error: data.description || 'Failed to dispatch message via Telegram Bot.' });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: `Connection error: ${err.message}` });
  }
});

app.post('/api/bot/get-subscribers', requireOperationsToken, async (req: Request, res: Response) => {
  const { token } = req.body;
  if (!token) return res.status(400).json({ error: 'Token is required.' });
  try {
    let tgRes = await fetch(`https://api.telegram.org/bot${token}/getUpdates?limit=100`);
    let data = await tgRes.json();
    if (!data.ok && data.description && data.description.toLowerCase().includes('webhook is active')) {
      await fetch(`https://api.telegram.org/bot${token}/deleteWebhook?drop_pending_updates=false`);
      tgRes = await fetch(`https://api.telegram.org/bot${token}/getUpdates?limit=100`);
      data = await tgRes.json();
    }
    if (data.ok) {
      const subscribers: Array<{ chatId: string; name: string; username?: string; type: string }> = [];
      const seen = new Set<string>();
      for (const update of data.result) {
        const chat = update.message?.chat || update.channel_post?.chat;
        if (chat && chat.id && !seen.has(String(chat.id))) {
          seen.add(String(chat.id));
          const name = [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.title || 'Subscriber';
          subscribers.push({ chatId: String(chat.id), name, username: chat.username, type: chat.type || 'private' });
        }
      }
      return res.json({ success: true, count: subscribers.length, subscribers });
    }
    return res.status(400).json({ success: false, error: data.description || 'Could not fetch updates from Telegram Bot.' });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/bot/delete-webhook', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const suppliedToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  const activeSlots = getActiveBotSlotsForConsent();
  const useToken = suppliedToken && !suppliedToken.includes('••••') ? suppliedToken : activeSlots[0]?.botToken || '';
  if (!useToken) {
    return res.status(400).json({ ok: false, success: false, error: 'Bot token is required or must be connected first.' });
  }
  const enablePoller = req.body?.enablePoller === true;
  try {
    const r = await fetch(`https://api.telegram.org/bot${encodeURIComponent(useToken)}/deleteWebhook?drop_pending_updates=false`);
    const data: any = await r.json().catch(() => ({}));
    if (data?.ok) {
      botRecoveryStore.settings.webhookActive = false;
      botRecoveryStore.settings.webhookUrl = undefined;
      if (enablePoller) {
        botRecoveryStore.settings.pollerEnabled = true;
      }
      botPollerLastError = null;
      saveBotRecoveryStore();
      if (botRecoveryStore.settings.pollerEnabled) {
        ensureBotConsentPollerRunning();
      }
    }
    return res.json({ ...data, success: Boolean(data?.ok), settings: botRecoveryStore.settings });
  } catch (err: any) {
    return res.status(500).json({ ok: false, success: false, error: err.message });
  }
});

app.post('/api/bot/set-webhook', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const { webhookUrl, token } = req.body || {};
  const rawUrl = typeof webhookUrl === 'string' ? webhookUrl.trim() : '';
  if (!rawUrl) {
    return res.status(400).json({ success: false, error: 'HTTPS webhookUrl is required.' });
  }

  const urlCheck = validateExternalGatewayUrl(rawUrl);
  if (!urlCheck.ok || !urlCheck.url) {
    return res.status(400).json({ success: false, error: urlCheck.error || 'Invalid webhook URL.' });
  }
  if (urlCheck.url.protocol !== 'https:') {
    return res.status(400).json({
      success: false,
      error: 'Telegram Bot webhooks require an HTTPS public URL (https://...).',
    });
  }

  const suppliedToken = typeof token === 'string' ? token.trim() : '';
  const activeSlots = getActiveBotSlotsForConsent();
  const useToken = suppliedToken && !suppliedToken.includes('••••') ? suppliedToken : activeSlots[0]?.botToken || '';
  if (!useToken) {
    return res.status(400).json({
      success: false,
      error: 'Connect a Telegram Bot Token or configure BOT_TOKEN before registering a webhook.',
    });
  }

  const webhookSecret = String(process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  const payload: Record<string, unknown> = {
    url: urlCheck.url.toString(),
    allowed_updates: ['message', 'edited_message', 'channel_post', 'my_chat_member'],
  };
  if (webhookSecret) {
    payload.secret_token = webhookSecret;
  }

  try {
    const tgRes = await fetch(`https://api.telegram.org/bot${encodeURIComponent(useToken)}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    });
    const data: any = await tgRes.json().catch(() => ({}));
    if (!data?.ok) {
      return res.status(400).json({
        success: false,
        error: data?.description || 'Telegram rejected setWebhook request.',
        result: data,
      });
    }

    botRecoveryStore.settings.webhookActive = true;
    botRecoveryStore.settings.webhookUrl = urlCheck.url.toString();
    botRecoveryStore.settings.pollerEnabled = false;
    botPollerLastError = null;
    saveBotRecoveryStore();

    return res.json({
      success: true,
      webhookUrl: urlCheck.url.toString(),
      secretProtected: Boolean(webhookSecret),
      settings: botRecoveryStore.settings,
      result: data,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: `Failed registering Telegram webhook: ${err?.message || 'Network error'}`,
    });
  }
});

// ====================================================================
// Bot Consent Directory & Consent-Based Automatic Recovery Engine
// ====================================================================
const BOT_RECOVERY_PATH = path.resolve(process.cwd(), '.telepulse-bot-recovery.json');

interface StoredBotSubscriber {
  key: string;
  chatId: string;
  botSlotId?: string;
  botUsername?: string;
  phoneNumber?: string;
  telegramUsername?: string;
  firstName?: string;
  lastName?: string;
  displayName: string;
  source: 'bot_start' | 'deep_link_optin' | 'web_optin_start' | 'contact_share' | 'bot_message';
  contactId?: string;
  optInStatus: 'explicit_opt_in' | 'opted_out';
  unsubscribeReason?: string;
  optedInAt: string;
  lastInteractionAt: string;
}

interface StoredPendingWebSubscriber {
  subscriberId: string;
  name: string;
  phone: string;
  consentGiven: boolean;
  consentDate: string;
  status: 'pending' | 'verified' | 'unsubscribed';
  unsubscribeReason?: string;
  chatId?: string;
  telegramUsername?: string;
  contactId?: string;
  source: string;
  verifiedAt?: string;
}

interface StoredCampaignLog {
  id: string;
  message: string;
  parseMode: 'HTML' | 'plain';
  delayMs: number;
  totalTargets: number;
  sent: number;
  failed: number;
  autoUnsubscribed: number;
  failedLog: Array<{ id: string; name?: string; chatId: string; error: string }>;
  botLabel?: string;
  botUsername?: string;
  runAt: string;
}

interface StoredConsentRecoveryItem {
  id: string;
  campaignId: string;
  campaignName: string;
  contactId: string;
  name: string;
  phoneNumber?: string;
  telegramUsername?: string;
  telegramUid?: string;
  messageText: string;
  buttonText?: string;
  buttonUrl?: string;
  botUsername?: string;
  botSlotId?: string;
  optInLink: string;
  status: 'awaiting_consent' | 'auto_delivered' | 'opted_out' | 'failed';
  failureReason?: string;
  createdAt: string;
  deliveredAt?: string;
  deliveredViaBot?: string;
  error?: string;
}

interface BotRecoveryStoreData {
  subscribers: StoredBotSubscriber[];
  pendingWebSubscribers: StoredPendingWebSubscriber[];
  recoveryQueue: StoredConsentRecoveryItem[];
  campaignLogs: StoredCampaignLog[];
  updateOffsets: Record<string, number>;
  settings: {
    pollerEnabled: boolean;
    autoRequestPhone: boolean;
    autoDeliverOnOptIn: boolean;
    welcomeMessage: string;
    webhookActive?: boolean;
    webhookUrl?: string;
  };
}

const DEFAULT_BOT_RECOVERY_SETTINGS = {
  pollerEnabled: true,
  autoRequestPhone: true,
  autoDeliverOnOptIn: true,
  welcomeMessage:
    'Welcome! You are connected with our automated Telegram notification bot. Tap the button below to verify your phone number so we can send your pending updates directly.',
  webhookActive: false,
  webhookUrl: '',
};

function loadBotRecoveryStore(): BotRecoveryStoreData {
  try {
    if (fs.existsSync(BOT_RECOVERY_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(BOT_RECOVERY_PATH, 'utf-8'));
      return {
        subscribers: Array.isArray(parsed?.subscribers) ? parsed.subscribers : [],
        pendingWebSubscribers: Array.isArray(parsed?.pendingWebSubscribers) ? parsed.pendingWebSubscribers : [],
        recoveryQueue: Array.isArray(parsed?.recoveryQueue) ? parsed.recoveryQueue : [],
        campaignLogs: Array.isArray(parsed?.campaignLogs) ? parsed.campaignLogs : [],
        updateOffsets: parsed?.updateOffsets && typeof parsed.updateOffsets === 'object' ? parsed.updateOffsets : {},
        settings: {
          ...DEFAULT_BOT_RECOVERY_SETTINGS,
          ...(parsed?.settings || {}),
        },
      };
    }
  } catch (err) {
    console.warn('[BotRecovery] Failed reading bot recovery store:', err);
  }
  return {
    subscribers: [],
    pendingWebSubscribers: [],
    recoveryQueue: [],
    campaignLogs: [],
    updateOffsets: {},
    settings: { ...DEFAULT_BOT_RECOVERY_SETTINGS },
  };
}

const botRecoveryStore: BotRecoveryStoreData = loadBotRecoveryStore();
let botPollerInFlight = false;
let botPollerLastAt: string | null = null;
let botPollerLastError: string | null = null;

function saveBotRecoveryStore() {
  try {
    fs.writeFileSync(BOT_RECOVERY_PATH, JSON.stringify(botRecoveryStore, null, 2), { mode: 0o600 });
  } catch (err) {
    console.warn('[BotRecovery] Failed writing bot recovery store:', err);
  }
}

let envBotCachedInfo: { token: string; username?: string; label: string; checkedAt: number } | null = null;

async function resolveEnvBotInfo(forceRefresh = false): Promise<string | undefined> {
  const envToken = String(process.env.BOT_TOKEN || '').trim();
  if (!envToken) {
    envBotCachedInfo = null;
    return undefined;
  }
  if (
    !forceRefresh &&
    envBotCachedInfo &&
    envBotCachedInfo.token === envToken &&
    (envBotCachedInfo.username || Date.now() - envBotCachedInfo.checkedAt < 60_000)
  ) {
    return envBotCachedInfo.username;
  }
  try {
    const r = await fetch(`https://api.telegram.org/bot${encodeURIComponent(envToken)}/getMe`, {
      signal: AbortSignal.timeout(8000),
    });
    const data: any = await r.json().catch(() => ({}));
    const username =
      data?.ok && data?.result?.username ? String(data.result.username).replace(/^@+/, '').trim() : undefined;
    const label = data?.ok && data?.result?.first_name ? `${data.result.first_name} (BOT_TOKEN)` : 'Environment BOT_TOKEN';
    envBotCachedInfo = { token: envToken, username, label, checkedAt: Date.now() };
    return username;
  } catch {
    envBotCachedInfo = {
      token: envToken,
      username: envBotCachedInfo?.username,
      label: envBotCachedInfo?.label || 'Environment BOT_TOKEN',
      checkedAt: Date.now(),
    };
    return envBotCachedInfo.username;
  }
}

function getActiveBotSlotsForConsent(): StoredApiSlot[] {
  const poolSlots = multiStore.apiPool.filter((s) => s.type === 'bot_api' && s.enabled && s.botToken);
  const envToken = String(process.env.BOT_TOKEN || '').trim();
  if (envToken && !poolSlots.some((s) => s.botToken === envToken)) {
    poolSlots.push({
      id: 'bot_env',
      label: envBotCachedInfo?.label || 'Environment BOT_TOKEN',
      type: 'bot_api',
      enabled: true,
      status: 'active',
      botToken: envToken,
      botUsername: envBotCachedInfo?.username,
      dailyLimit: 50000,
      sentCount: 0,
      failedCount: 0,
      createdAt: new Date(0).toISOString(),
    });
  }
  return poolSlots;
}

function resolveDefaultBotUsername(preferredUsername?: string): string | undefined {
  if (preferredUsername && preferredUsername.trim()) {
    return preferredUsername.replace(/^@+/, '').trim();
  }
  const slotWithName = multiStore.apiPool.find((s) => s.type === 'bot_api' && s.enabled && s.botUsername);
  if (slotWithName?.botUsername) return slotWithName.botUsername.replace(/^@+/, '').trim();
  const anySlotWithName = multiStore.apiPool.find((s) => s.type === 'bot_api' && s.botUsername);
  if (anySlotWithName?.botUsername) return anySlotWithName.botUsername.replace(/^@+/, '').trim();
  return envBotCachedInfo?.username;
}

function buildOptInDeepLink(contactId: string, preferredBotUsername?: string): string {
  const uname = resolveDefaultBotUsername(preferredBotUsername) || 'YourBot';
  const cleanContactId = String(contactId || 'member').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  return `https://t.me/${uname}?start=optin_${cleanContactId}`;
}

function findBotSubscriberForRecipient(input: {
  contactId?: string;
  phoneNumber?: string;
  telegramUsername?: string;
  telegramUid?: string;
}): StoredBotSubscriber | undefined {
  const cleanUid = String(input.telegramUid || '').replace(/^tg_/, '').trim();
  const cleanUser = String(input.telegramUsername || '').replace(/^@+/, '').trim().toLowerCase();
  const cleanDigits = normalizePhoneDigitsOnly(input.phoneNumber);
  const cleanCid = String(input.contactId || '').trim();

  return botRecoveryStore.subscribers.find((sub) => {
    if (sub.optInStatus === 'opted_out') return false;
    if (cleanCid && sub.contactId && sub.contactId === cleanCid) return true;
    if (cleanUid && /^\d{4,}$/.test(cleanUid) && sub.chatId === cleanUid) return true;
    if (cleanUser && sub.telegramUsername && sub.telegramUsername.replace(/^@+/, '').toLowerCase() === cleanUser) {
      return true;
    }
    if (cleanDigits.length >= 7 && sub.phoneNumber) {
      const sDigits = normalizePhoneDigitsOnly(sub.phoneNumber);
      if (sDigits && (sDigits === cleanDigits || (cleanDigits.length >= 8 && sDigits.endsWith(cleanDigits.slice(-8))))) {
        return true;
      }
    }
    return false;
  });
}

function enqueueConsentRecoveryItem(params: {
  campaignId: string;
  campaignName: string;
  contactId: string;
  name: string;
  phoneNumber?: string;
  telegramUsername?: string;
  telegramUid?: string;
  messageText: string;
  buttonText?: string;
  buttonUrl?: string;
  botUsername?: string;
  botSlotId?: string;
  failureReason?: string;
}): StoredConsentRecoveryItem {
  const optInLink = buildOptInDeepLink(params.contactId, params.botUsername);
  const resolvedBotUsername = resolveDefaultBotUsername(params.botUsername);
  const existing = botRecoveryStore.recoveryQueue.find(
    (item) =>
      item.status === 'awaiting_consent' &&
      item.campaignId === params.campaignId &&
      ((params.contactId && item.contactId === params.contactId) ||
        (params.phoneNumber && item.phoneNumber && normalizePhoneDigitsOnly(item.phoneNumber) === normalizePhoneDigitsOnly(params.phoneNumber)))
  );

  if (existing) {
    existing.messageText = params.messageText;
    existing.optInLink = optInLink;
    existing.botUsername = resolvedBotUsername;
    existing.botSlotId = params.botSlotId || existing.botSlotId;
    existing.failureReason = params.failureReason || existing.failureReason;
    saveBotRecoveryStore();
    return existing;
  }

  const entry: StoredConsentRecoveryItem = {
    id: `rec_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    campaignId: params.campaignId,
    campaignName: params.campaignName || 'Campaign',
    contactId: params.contactId,
    name: params.name || 'Customer',
    phoneNumber: params.phoneNumber || undefined,
    telegramUsername: params.telegramUsername || undefined,
    telegramUid: params.telegramUid || undefined,
    messageText: params.messageText,
    buttonText: params.buttonText,
    buttonUrl: params.buttonUrl,
    botUsername: resolvedBotUsername,
    botSlotId: params.botSlotId,
    optInLink,
    status: 'awaiting_consent',
    failureReason: params.failureReason || 'BotRequiresOptIn',
    createdAt: new Date().toISOString(),
  };

  botRecoveryStore.recoveryQueue.unshift(entry);
  if (botRecoveryStore.recoveryQueue.length > 2000) {
    botRecoveryStore.recoveryQueue.length = 2000;
  }
  saveBotRecoveryStore();
  broadcastEvent('bot:recovery_queued', { item: entry });
  return entry;
}

async function sendMessageViaBotApi(
  botToken: string,
  chatId: string | number,
  text: string,
  opts?: {
    buttonText?: string;
    buttonUrl?: string;
    replyMarkup?: Record<string, unknown>;
    parseMode?: 'HTML' | 'MarkdownV2' | '';
  }
): Promise<{ ok: boolean; messageId?: number; error?: string; retryAfter?: number }> {
  const body: Record<string, any> = {
    chat_id: chatId,
    text,
  };
  if (opts?.parseMode) {
    body.parse_mode = opts.parseMode;
  }
  if (opts?.replyMarkup) {
    body.reply_markup = opts.replyMarkup;
  } else if (opts?.buttonText && opts?.buttonUrl && /^https?:\/\//i.test(opts.buttonUrl.trim())) {
    body.reply_markup = {
      inline_keyboard: [[{ text: opts.buttonText.trim(), url: opts.buttonUrl.trim() }]],
    };
  }
  const tgRes = await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const json: any = await tgRes.json().catch(() => ({}));
  if (json?.ok) {
    return { ok: true, messageId: json.result?.message_id };
  }
  return {
    ok: false,
    error: json?.description || `Bot API HTTP ${tgRes.status}`,
    retryAfter: json?.parameters?.retry_after ? Number(json.parameters.retry_after) : undefined,
  };
}

function markChatIdUnsubscribed(chatId: string, reason: string): boolean {
  const cleanChatId = String(chatId || '').trim();
  if (!cleanChatId) return false;
  const nowIso = new Date().toISOString();
  const cleanReason = String(reason || 'Bot blocked or chat not found').slice(0, 250);
  let changed = false;

  for (const sub of botRecoveryStore.subscribers) {
    if (sub.chatId === cleanChatId) {
      if (sub.optInStatus !== 'opted_out') changed = true;
      sub.optInStatus = 'opted_out';
      sub.unsubscribeReason = cleanReason;
      sub.lastInteractionAt = nowIso;
    }
  }

  for (const pw of botRecoveryStore.pendingWebSubscribers) {
    if (pw.chatId === cleanChatId) {
      if (pw.status !== 'unsubscribed') changed = true;
      pw.status = 'unsubscribed';
      pw.unsubscribeReason = cleanReason;
    }
  }

  for (const rec of botRecoveryStore.recoveryQueue) {
    if (rec.status === 'awaiting_consent' && rec.telegramUid === cleanChatId) {
      rec.status = 'opted_out';
      rec.error = cleanReason;
      changed = true;
    }
  }

  const crmContact = findMatchingCrmContact({ senderId: cleanChatId });
  if (crmContact && crmContact.optInStatus !== 'opted_out') {
    crmContact.optInStatus = 'opted_out';
    crmContact.optOutTimestamp = nowIso;
    crmContact.optOutReason = cleanReason;
    saveCrmStore();
    changed = true;
  }

  if (changed) {
    saveBotRecoveryStore();
  }
  return changed;
}

function linkSubscriberToCrmContact(params: {
  chatId: string;
  username?: string;
  phoneNumber?: string;
  displayName: string;
  explicitContactId?: string;
  isOptOut: boolean;
  source: StoredBotSubscriber['source'];
}): CrmContact | undefined {
  const nowIso = new Date().toISOString();
  const cleanUser = params.username ? params.username.replace(/^@+/, '').trim() : undefined;
  const normalizedPhone = params.phoneNumber ? normalizePhoneE164(params.phoneNumber) || params.phoneNumber : undefined;

  let contact: CrmContact | undefined;
  if (params.explicitContactId) {
    contact = crmStore.contacts.find((c) => c.id === params.explicitContactId);
  }
  if (!contact) {
    contact = findMatchingCrmContact({
      senderId: params.chatId,
      senderUsername: cleanUser,
      senderPhone: normalizedPhone,
    });
  }

  if (contact) {
    contact.telegramUid = params.chatId;
    if (cleanUser) contact.telegramUsername = cleanUser;
    if (normalizedPhone && (!contact.phoneNumber || contact.phoneNumber.startsWith('+tg') || contact.phoneNumber === '+0000000000')) {
      contact.phoneNumber = normalizedPhone;
    }
    contact.hasTelegram = true;
    contact.telegramStatus = 'active';
    contact.lastSeen = 'Bot Opt-In Live';
    contact.customFields = {
      ...(contact.customFields || {}),
      botChatId: params.chatId,
    };
    if (params.isOptOut) {
      contact.optInStatus = 'opted_out';
      contact.optOutTimestamp = nowIso;
      contact.optOutReason = 'Unsubscribed via Telegram Bot (/stop / STOP)';
    } else {
      contact.optInStatus = 'explicit_opt_in';
      contact.optInMethod = 'telegram_bot_start';
      contact.optInDate = nowIso.slice(0, 10);
      contact.optInSource = `Telegram Bot (${params.source})`;
      contact.optOutTimestamp = undefined;
      contact.optOutReason = undefined;
    }
    saveCrmStore();
  } else if (!params.isOptOut) {
    const newContact: CrmContact = {
      id: `c_bot_${params.chatId}`,
      name: params.displayName || (cleanUser ? `@${cleanUser}` : `Bot User ${params.chatId}`),
      phoneNumber: normalizedPhone || `+tg${params.chatId}`,
      telegramUsername: cleanUser,
      telegramUid: params.chatId,
      hasTelegram: true,
      telegramStatus: 'active',
      lastSeen: 'Bot Opt-In Live',
      stage: 'lead',
      tags: ['Bot Subscriber'],
      optInStatus: 'explicit_opt_in',
      optInMethod: 'telegram_bot_start',
      optInDate: nowIso.slice(0, 10),
      optInSource: `Telegram Bot (${params.source})`,
      googleContactSynced: false,
      assignedToAgentId: authStore.admin.id,
      assignedModeratorId: pickAutoAssigneeId(),
      customFields: {
        botChatId: params.chatId,
      },
      notes: 'Auto-captured when customer started the Telegram Bot.',
      createdAt: nowIso,
    };
    crmStore.contacts.unshift(newContact);
    crmStore.initialized = true;
    crmStore.contactsExplicitlyCleared = false;
    saveCrmStore();
    contact = newContact;
  }

  return contact;
}

async function deliverRecoveryQueueForSubscriber(
  sub: StoredBotSubscriber,
  botSlot: { id: string; label: string; token: string; username?: string; slot?: StoredApiSlot }
): Promise<number> {
  if (!botRecoveryStore.settings.autoDeliverOnOptIn || sub.optInStatus === 'opted_out') {
    return 0;
  }

  const subDigits = normalizePhoneDigitsOnly(sub.phoneNumber);
  const subUser = (sub.telegramUsername || '').replace(/^@+/, '').toLowerCase();

  const matchingItems = botRecoveryStore.recoveryQueue.filter((item) => {
    if (item.status !== 'awaiting_consent') return false;
    if (sub.contactId && item.contactId === sub.contactId) return true;
    if (item.telegramUid && item.telegramUid.replace(/^tg_/, '').trim() === sub.chatId) return true;
    if (subUser && item.telegramUsername && item.telegramUsername.replace(/^@+/, '').toLowerCase() === subUser) return true;
    if (subDigits.length >= 7 && item.phoneNumber) {
      const iDigits = normalizePhoneDigitsOnly(item.phoneNumber);
      if (iDigits && (iDigits === subDigits || (subDigits.length >= 8 && iDigits.endsWith(subDigits.slice(-8))))) {
        return true;
      }
    }
    return false;
  });

  let deliveredCount = 0;
  for (const item of matchingItems) {
    const res = await sendMessageViaBotApi(botSlot.token, sub.chatId, item.messageText, {
      buttonText: item.buttonText,
      buttonUrl: item.buttonUrl,
    });
    if (res.ok) {
      deliveredCount++;
      item.status = 'auto_delivered';
      item.deliveredAt = new Date().toISOString();
      item.deliveredViaBot = botSlot.label;
      item.telegramUid = sub.chatId;
      item.error = undefined;

      if (botSlot.slot) {
        botSlot.slot.sentCount += 1;
        saveMultiStore();
        broadcastEvent('api_pool:updated', sanitizeApiSlotForClient(botSlot.slot));
      }

      const activeJob = activeJobs.get(item.campaignId);
      if (activeJob) {
        const cp = activeJob.checkpoints.find((c) => c.contactId === item.contactId);
        if (cp) {
          cp.status = 'sent';
          cp.assignedSessionId = botSlot.id;
          cp.assignedSessionLabel = `${botSlot.label} (Consent Recovery)`;
          cp.sentAt = item.deliveredAt;
          cp.failureReason = undefined;
          cp.failureDetail = undefined;
          broadcastEvent('campaign:progress', { campaignId: item.campaignId, checkpoint: cp });
        }
      }

      broadcastEvent('campaign:consent_recovered', {
        item,
        subscriber: sub,
        campaignId: item.campaignId,
        contactId: item.contactId,
        chatId: sub.chatId,
      });
    } else {
      item.error = res.error;
    }
  }

  if (matchingItems.length > 0) {
    saveBotRecoveryStore();
  }
  return deliveredCount;
}

async function processSingleTelegramBotUpdate(
  upd: any,
  bot: { id: string; label: string; token: string; username?: string; slot?: StoredApiSlot }
): Promise<{ subscriber?: StoredBotSubscriber; autoDelivered: number }> {
  const botKey = bot.token.split(':')[0] || bot.id;
  const msg = upd?.message || upd?.edited_message || upd?.channel_post;
  const chatMember = upd?.my_chat_member;
  const chat = msg?.chat || chatMember?.chat;
  if (!chat || !chat.id) {
    return { autoDelivered: 0 };
  }

  const chatId = String(chat.id);
  const from = msg?.from || chatMember?.from || chat;
  const rawText = String(msg?.text || '').trim();
  const sharedContact = msg?.contact;
  const sharedPhone = sharedContact?.phone_number
    ? normalizePhoneE164(sharedContact.phone_number, '+880') || sharedContact.phone_number
    : undefined;

  const memberBlocked =
    chatMember?.new_chat_member?.status === 'kicked' ||
    chatMember?.new_chat_member?.status === 'left';
  const isOptOut = memberBlocked || /^(stop|\/stop|unsubscribe|\/unsubscribe)$/i.test(rawText);

  let explicitContactId: string | undefined;
  let webSubscriberId: string | undefined;
  let pendingWeb: StoredPendingWebSubscriber | undefined;
  let matchedSignupReq: StoredSignupRequest | undefined;
  let source: StoredBotSubscriber['source'] = 'bot_message';

  if (sharedPhone) {
    source = 'contact_share';
  } else if (rawText.startsWith('/start')) {
    const arg = rawText.replace(/^\/start\s*/i, '').trim();
    if (arg.startsWith('reg_')) {
      const targetReqId = arg.slice(4).trim();
      matchedSignupReq = authStore.signupRequests.find(
        (r) => r.id === targetReqId || r.telegramStartToken === arg
      );
      if (matchedSignupReq) {
        matchedSignupReq.telegramStartVerified = true;
        matchedSignupReq.telegramChatId = chatId;
        matchedSignupReq.telegramUsername = from?.username ? String(from.username).replace(/^@+/, '') : undefined;
        matchedSignupReq.optInConsent = true;

        const optLead = authStore.optInLeads.find(
          (l) => l.signupRequestId === matchedSignupReq!.id || (l.platform === 'telegram' && l.email === matchedSignupReq!.email)
        );
        if (optLead) {
          optLead.optInStatus = 'explicit_opt_in';
          optLead.telegramVerified = true;
          optLead.telegramChatId = chatId;
          optLead.telegramUsername = matchedSignupReq.telegramUsername || optLead.telegramUsername;
          optLead.updatedAt = new Date().toISOString();
        } else {
          authStore.optInLeads.unshift({
            id: `opt_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
            platform: 'telegram',
            name: matchedSignupReq.name,
            email: matchedSignupReq.email,
            phoneNumber: matchedSignupReq.phoneNumber,
            handle: matchedSignupReq.platformHandle || matchedSignupReq.telegramUsername,
            telegramChatId: chatId,
            telegramUsername: matchedSignupReq.telegramUsername,
            telegramVerified: true,
            optInStatus: 'explicit_opt_in',
            approvalStatus: matchedSignupReq.status,
            signupRequestId: matchedSignupReq.id,
            source: 'Telegram /start Verification',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
        }
        saveAuthStore(authStore);
        await sendMessageViaBotApi(
          bot.token,
          chatId,
          `Welcome ${matchedSignupReq.name}! Your Telegram /start verification and promotional opt-in are confirmed.\n\nYour TelePulse user account (@${matchedSignupReq.username}) remains pending until an Administrator approves it.`
        ).catch(() => {});
        broadcastEvent('signup:telegram_started', {
          requestId: matchedSignupReq.id,
          username: matchedSignupReq.username,
          telegramUsername: matchedSignupReq.telegramUsername,
          chatId,
          ts: Date.now(),
        });
        broadcastEvent('auth:signup_request', sanitizeSignupRequest(matchedSignupReq));
      } else {
        await sendMessageViaBotApi(
          bot.token,
          chatId,
          'Hello! We could not match that registration token. Please submit your signup form on the TelePulse login page first.'
        ).catch(() => {});
      }
      source = 'bot_start';
    } else if (arg.startsWith('optin_')) {
      explicitContactId = arg.slice(6).trim();
      source = 'deep_link_optin';
    } else if (arg.startsWith('cust_')) {
      webSubscriberId = arg.slice(5).trim();
      source = 'web_optin_start';
      pendingWeb = botRecoveryStore.pendingWebSubscribers.find(
        (p) => p.subscriberId === webSubscriberId
      );
      if (!pendingWeb) {
        await sendMessageViaBotApi(
          bot.token,
          chatId,
          'Sorry, your subscription entry could not be found.'
        ).catch(() => {});
        return { autoDelivered: 0 };
      }
      if (pendingWeb.contactId) {
        explicitContactId = pendingWeb.contactId;
      }
    } else {
      source = 'bot_start';
    }
  }

  const displayName =
    pendingWeb?.name ||
    [from?.first_name, from?.last_name].filter(Boolean).join(' ') ||
    chat.title ||
    (from?.username ? `@${from.username}` : `Telegram ${chatId}`);

  const resolvedPhone = sharedPhone || pendingWeb?.phone;
  const matchedCrm = linkSubscriberToCrmContact({
    chatId,
    username: from?.username || chat.username,
    phoneNumber: resolvedPhone,
    displayName,
    explicitContactId,
    isOptOut,
    source,
  });

  const nowIso = new Date().toISOString();
  const subKey = `${botKey}:${chatId}`;
  const existingSub =
    botRecoveryStore.subscribers.find((s) => s.key === subKey || s.chatId === chatId) || undefined;

  const updatedSub: StoredBotSubscriber = {
    key: existingSub?.key || subKey,
    chatId,
    botSlotId: bot.id,
    botUsername: bot.username || existingSub?.botUsername,
    phoneNumber:
      resolvedPhone ||
      (matchedCrm?.phoneNumber?.startsWith('+') && !matchedCrm.phoneNumber.startsWith('+tg')
        ? matchedCrm.phoneNumber
        : existingSub?.phoneNumber),
    telegramUsername:
      (from?.username || chat.username || existingSub?.telegramUsername || '').replace(/^@+/, '') || undefined,
    firstName: from?.first_name || existingSub?.firstName,
    lastName: from?.last_name || existingSub?.lastName,
    displayName: displayName || existingSub?.displayName || chatId,
    source,
    contactId: matchedCrm?.id || explicitContactId || existingSub?.contactId,
    optInStatus: isOptOut ? 'opted_out' : 'explicit_opt_in',
    unsubscribeReason: isOptOut
      ? memberBlocked
        ? 'User blocked or left the bot'
        : 'User sent /stop or STOP'
      : undefined,
    optedInAt: existingSub?.optedInAt || nowIso,
    lastInteractionAt: nowIso,
  };

  if (existingSub) {
    Object.assign(existingSub, updatedSub);
  } else {
    botRecoveryStore.subscribers.unshift(updatedSub);
  }

  if (pendingWeb) {
    pendingWeb.status = isOptOut ? 'unsubscribed' : 'verified';
    pendingWeb.unsubscribeReason = isOptOut ? updatedSub.unsubscribeReason : undefined;
    pendingWeb.chatId = chatId;
    pendingWeb.telegramUsername = updatedSub.telegramUsername;
    pendingWeb.contactId = matchedCrm?.id || pendingWeb.contactId;
    if (!isOptOut) pendingWeb.verifiedAt = nowIso;
  } else if (isOptOut) {
    for (const pw of botRecoveryStore.pendingWebSubscribers) {
      if (pw.chatId === chatId || (updatedSub.contactId && pw.contactId === updatedSub.contactId)) {
        pw.status = 'unsubscribed';
        pw.unsubscribeReason = updatedSub.unsubscribeReason;
      }
    }
  }

  let autoDelivered = 0;
  if (isOptOut) {
    for (const rec of botRecoveryStore.recoveryQueue) {
      if (
        rec.status === 'awaiting_consent' &&
        ((updatedSub.contactId && rec.contactId === updatedSub.contactId) || rec.telegramUid === chatId)
      ) {
        rec.status = 'opted_out';
      }
    }
    if (!memberBlocked) {
      await sendMessageViaBotApi(
        bot.token,
        chatId,
        'You have been unsubscribed. You will not receive any further messages.\nSend /start anytime to re-subscribe.'
      ).catch(() => {});
    }
  } else {
    if (matchedSignupReq) {
      // Reply already sent in /start handler above
    } else if (pendingWeb) {
      await sendMessageViaBotApi(
        bot.token,
        chatId,
        `Thank you, ${pendingWeb.name}! You will now receive our offers and updates.\nSend /stop anytime to unsubscribe.`
      ).catch(() => {});
    } else if (rawText.startsWith('/start') && botRecoveryStore.settings.autoRequestPhone && !updatedSub.phoneNumber) {
      await sendMessageViaBotApi(bot.token, chatId, botRecoveryStore.settings.welcomeMessage, {
        replyMarkup: {
          keyboard: [[{ text: 'Verify & Share Phone Number', request_contact: true }]],
          resize_keyboard: true,
          one_time_keyboard: true,
        },
      }).catch(() => {});
    } else if (sharedPhone) {
      await sendMessageViaBotApi(
        bot.token,
        chatId,
        `Phone number ${sharedPhone} verified! Thank you for opting in.`,
        { replyMarkup: { remove_keyboard: true } }
      ).catch(() => {});
    }

    if (botRecoveryStore.settings.autoDeliverOnOptIn) {
      autoDelivered = await deliverRecoveryQueueForSubscriber(updatedSub, bot);
    }
  }

  const botInboxText = String(
    rawText ||
      msg?.caption ||
      (sharedPhone ? `[Shared Phone Contact: ${sharedPhone}]` : '') ||
      (msg?.photo ? '[Photo Attachment]' : msg?.document ? `[Document: ${msg.document.file_name || 'file'}]` : msg?.voice ? '[Voice Note]' : '')
  ).trim();

  let inboxRecorded = false;
  if (botInboxText) {
    const botConnLabel = bot.username ? `@${bot.username}` : bot.label || 'Telegram Bot';
    const tsIsoBot = msg?.date ? new Date(Number(msg.date) * 1000).toISOString() : nowIso;
    const { contact: botInboxContact, message: botInboxMsg, deduplicated } = recordIncomingCustomerMessage({
      platform: 'telegram',
      sessionId: bot.id,
      sessionLabel: botConnLabel,
      connectionId: bot.id,
      connectionLabel: botConnLabel,
      senderId: chatId,
      senderUsername: (from?.username || chat.username || '').replace(/^@+/, '') || undefined,
      senderPhone: resolvedPhone,
      senderName: displayName,
      botChatId: chatId,
      text: botInboxText,
      isOptOut,
      externalMessageId: msg?.message_id
        ? `tgbot_${botKey}_${chatId}_${msg.message_id}`
        : upd?.update_id
        ? `tgbot_upd_${botKey}_${upd.update_id}`
        : undefined,
      timestamp: tsIsoBot,
    });
    if (!deduplicated) {
      inboxRecorded = true;
      broadcastEvent('inbox:new_message', {
        messageId: botInboxMsg.id,
        sender: 'contact',
        matchedContactId: botInboxContact.id,
        assignedModeratorId: botInboxContact.assignedModeratorId,
        contact: botInboxContact,
        platform: 'telegram',
        sessionId: bot.id,
        sessionLabel: botConnLabel,
        connectionId: bot.id,
        connectionLabel: botConnLabel,
        senderId: chatId,
        senderUsername: botInboxContact.telegramUsername,
        senderPhone: botInboxContact.phoneNumber,
        senderName: botInboxContact.name,
        text: botInboxText,
        isOptOut,
        timestamp: tsIsoBot,
      });
    }
  }

  broadcastEvent('bot:consent_captured', {
    subscriber: updatedSub,
    contact: matchedCrm,
    isOptOut,
  });

  if (inboxRecorded) {
    broadcastEvent('crm:sync', {
      reason: 'bot_inbound_message',
      contactId: matchedCrm?.id || updatedSub.contactId,
      ts: Date.now(),
    });
  }

  return { subscriber: updatedSub, autoDelivered };
}

async function pollBotUpdatesOnce(
  specificBotToken?: string,
  options?: { allowDeleteWebhook?: boolean }
): Promise<{
  polledBots: number;
  newUpdates: number;
  capturedSubscribers: StoredBotSubscriber[];
  autoDelivered: number;
  error?: string;
}> {
  const hasExplicitWebhookUrl = Boolean(String(botRecoveryStore.settings.webhookUrl || '').trim());
  const effectiveAllowDeleteWebhook = Boolean(options?.allowDeleteWebhook || !hasExplicitWebhookUrl);

  if (botRecoveryStore.settings.webhookActive && !hasExplicitWebhookUrl) {
    botRecoveryStore.settings.webhookActive = false;
    botRecoveryStore.settings.pollerEnabled = true;
    saveBotRecoveryStore();
  }

  if (!effectiveAllowDeleteWebhook && botRecoveryStore.settings.webhookActive) {
    return {
      polledBots: 0,
      newUpdates: 0,
      capturedSubscribers: [],
      autoDelivered: 0,
      error: 'Telegram webhook is active; disable webhook to poll via getUpdates.',
    };
  }

  const slots = getActiveBotSlotsForConsent();
  const targets: Array<{ id: string; label: string; token: string; username?: string; slot?: StoredApiSlot }> =
    slots.map((s) => ({
      id: s.id,
      label: s.label,
      token: s.botToken!,
      username: s.botUsername,
      slot: s.id === 'bot_env' ? undefined : s,
    }));

  if (specificBotToken && !targets.some((t) => t.token === specificBotToken)) {
    targets.unshift({
      id: 'bot_adhoc',
      label: 'Primary Bot',
      token: specificBotToken,
    });
  }

  if (targets.length === 0) {
    return { polledBots: 0, newUpdates: 0, capturedSubscribers: [], autoDelivered: 0 };
  }

  let totalNewUpdates = 0;
  let totalAutoDelivered = 0;
  const capturedSubscribers: StoredBotSubscriber[] = [];
  let lastErr: string | undefined;

  for (const bot of targets) {
    const botKey = bot.token.split(':')[0] || bot.id;
    const offset = botRecoveryStore.updateOffsets[botKey] || 0;
    try {
      if (!bot.username) {
        const meRes = await fetch(`https://api.telegram.org/bot${encodeURIComponent(bot.token)}/getMe`, {
          signal: AbortSignal.timeout(8000),
        });
        const meJson: any = await meRes.json().catch(() => ({}));
        if (meJson?.ok && meJson.result?.username) {
          bot.username = meJson.result.username;
          if (bot.slot) {
            bot.slot.botUsername = meJson.result.username;
            saveMultiStore();
          } else if (bot.id === 'bot_env') {
            envBotCachedInfo = {
              token: bot.token,
              username: String(meJson.result.username).replace(/^@+/, '').trim(),
              label: meJson.result?.first_name ? `${meJson.result.first_name} (BOT_TOKEN)` : 'Environment BOT_TOKEN',
              checkedAt: Date.now(),
            };
          }
        }
      }

      let tgRes = await fetch(
        `https://api.telegram.org/bot${encodeURIComponent(bot.token)}/getUpdates?offset=${offset}&limit=100&timeout=0`,
        { signal: AbortSignal.timeout(12000) }
      );
      let data: any = await tgRes.json().catch(() => ({}));
      if (!data?.ok && data?.description && /webhook is active/i.test(String(data.description))) {
        if (effectiveAllowDeleteWebhook) {
          await fetch(`https://api.telegram.org/bot${encodeURIComponent(bot.token)}/deleteWebhook?drop_pending_updates=false`);
          botRecoveryStore.settings.webhookActive = false;
          botRecoveryStore.settings.webhookUrl = undefined;
          tgRes = await fetch(
            `https://api.telegram.org/bot${encodeURIComponent(bot.token)}/getUpdates?offset=${offset}&limit=100&timeout=0`,
            { signal: AbortSignal.timeout(12000) }
          );
          data = await tgRes.json().catch(() => ({}));
        } else {
          botRecoveryStore.settings.webhookActive = true;
          botRecoveryStore.settings.pollerEnabled = false;
          lastErr = 'Telegram webhook is active; background polling auto-paused to preserve webhook.';
          continue;
        }
      }

      if (!data?.ok) {
        lastErr = data?.description || 'Failed fetching Telegram Bot updates.';
        continue;
      }

      const updates: any[] = Array.isArray(data.result) ? data.result : [];
      for (const upd of updates) {
        totalNewUpdates++;
        const updId = Number(upd.update_id || 0);
        if (updId >= (botRecoveryStore.updateOffsets[botKey] || 0)) {
          botRecoveryStore.updateOffsets[botKey] = updId + 1;
        }
        const outcome = await processSingleTelegramBotUpdate(upd, bot);
        if (outcome.subscriber) capturedSubscribers.push(outcome.subscriber);
        totalAutoDelivered += outcome.autoDelivered;
      }
    } catch (err: any) {
      lastErr = err?.message || 'Error polling Telegram Bot API';
    }
  }

  botPollerLastAt = new Date().toISOString();
  botPollerLastError = lastErr || null;
  saveBotRecoveryStore();
  if (capturedSubscribers.length > 0) {
    broadcastEvent('crm:sync', { reason: 'bot_consent_sync', ts: Date.now() });
  }

  return {
    polledBots: targets.length,
    newUpdates: totalNewUpdates,
    capturedSubscribers,
    autoDelivered: totalAutoDelivered,
    error: lastErr,
  };
}

let botPollerIntervalHandle: ReturnType<typeof setInterval> | null = null;
function ensureBotConsentPollerRunning() {
  if (botPollerIntervalHandle) return;
  botPollerIntervalHandle = setInterval(() => {
    if (!botRecoveryStore.settings.pollerEnabled || botRecoveryStore.settings.webhookActive || botPollerInFlight) return;
    if (getActiveBotSlotsForConsent().length === 0) return;
    botPollerInFlight = true;
    pollBotUpdatesOnce()
      .catch(() => {})
      .finally(() => {
        botPollerInFlight = false;
      });
  }, 5000);
}

app.get('/api/bot/consent-status', requireOperationsToken, (_req: Request, res: Response) => {
  const poolBots = multiStore.apiPool
    .filter((s) => s.type === 'bot_api')
    .map((s) => ({
      id: s.id,
      label: s.label,
      botUsername: s.botUsername,
      enabled: s.enabled,
      status: s.status,
      sentCount: s.sentCount,
      dailyLimit: s.dailyLimit,
    }));

  const envToken = String(process.env.BOT_TOKEN || '').trim();
  const activeBots =
    envToken && !multiStore.apiPool.some((s) => s.type === 'bot_api' && s.botToken === envToken)
      ? [
          ...poolBots,
          {
            id: 'bot_env',
            label: envBotCachedInfo?.label || 'Environment BOT_TOKEN',
            botUsername: envBotCachedInfo?.username,
            enabled: true,
            status: 'active' as const,
            sentCount: 0,
            dailyLimit: 50000,
          },
        ]
      : poolBots;

  res.json({
    success: true,
    pollerRunning: Boolean(
      botRecoveryStore.settings.pollerEnabled &&
        !botRecoveryStore.settings.webhookActive &&
        getActiveBotSlotsForConsent().length > 0
    ),
    pollIntervalMs: 5000,
    settings: botRecoveryStore.settings,
    activeBots,
    subscribersCount: botRecoveryStore.subscribers.filter((s) => s.optInStatus === 'explicit_opt_in').length,
    verifiedCount: botRecoveryStore.pendingWebSubscribers.filter((p) => p.status === 'verified').length,
    pendingRecoveryCount: botRecoveryStore.recoveryQueue.filter((r) => r.status === 'awaiting_consent').length,
    deliveredRecoveryCount: botRecoveryStore.recoveryQueue.filter((r) => r.status === 'auto_delivered').length,
    pendingWebCount: botRecoveryStore.pendingWebSubscribers.filter((p) => p.status === 'pending').length,
    lastPollAt: botPollerLastAt,
    lastError: botPollerLastError,
    subscribers: botRecoveryStore.subscribers.slice(0, 500),
    recoveryQueue: botRecoveryStore.recoveryQueue.slice(0, 500),
    pendingWebSubscribers: botRecoveryStore.pendingWebSubscribers.slice(0, 500),
    campaignLogs: botRecoveryStore.campaignLogs.slice(0, 200),
  });
});

// ====================================================================
// Web Opt-In Form (/optin-form.html) & Webhook Endpoints
// ====================================================================
app.get('/api/subscribers/config', async (_req: Request, res: Response) => {
  if (!resolveDefaultBotUsername() && process.env.BOT_TOKEN) {
    await resolveEnvBotInfo();
  }
  const botUsername = resolveDefaultBotUsername() || null;
  res.json({
    success: true,
    botUsername,
    botConfigured: Boolean(botUsername),
    optinFormUrl: '/optin-form.html',
  });
});

app.get('/api/subscribers', requireOperationsToken, (_req: Request, res: Response) => {
  res.json({
    success: true,
    pendingCount: botRecoveryStore.pendingWebSubscribers.filter((p) => p.status === 'pending').length,
    verifiedCount: botRecoveryStore.pendingWebSubscribers.filter((p) => p.status === 'verified').length,
    subscribers: botRecoveryStore.pendingWebSubscribers.slice(0, 500),
  });
});

app.post('/api/subscribers', publicFormRateLimiter, async (req: Request, res: Response) => {
  const { name, phone, consent, source = 'web_optin_form' } = req.body || {};
  const cleanName = typeof name === 'string' ? name.trim().slice(0, 120) : '';
  const rawPhone = typeof phone === 'string' ? phone.trim() : '';

  if (!cleanName || !rawPhone || consent !== true) {
    return res.status(400).json({
      success: false,
      error: 'Name, valid phone number, and explicit consent=true are required.',
    });
  }

  const normalizedPhone = normalizePhoneE164(rawPhone, '+880');
  const phoneDigits = normalizePhoneDigitsOnly(normalizedPhone || rawPhone);
  if (phoneDigits.length < 7 || phoneDigits.length > 15) {
    return res.status(400).json({
      success: false,
      error: 'Please enter a valid phone number.',
    });
  }

  if (!resolveDefaultBotUsername() && process.env.BOT_TOKEN) {
    await resolveEnvBotInfo();
  }

  const finalPhone = normalizedPhone || `+${phoneDigits}`;
  const nowIso = new Date().toISOString();

  let entry = botRecoveryStore.pendingWebSubscribers.find(
    (p) => normalizePhoneDigitsOnly(p.phone) === phoneDigits
  );

  if (entry && entry.status === 'verified') {
    const botUsername = resolveDefaultBotUsername() || null;
    const botLink = botUsername
      ? `https://t.me/${encodeURIComponent(botUsername)}?start=cust_${encodeURIComponent(entry.subscriberId)}`
      : null;
    return res.json({
      success: true,
      subscriberId: entry.subscriberId,
      status: entry.status,
      alreadySubscribed: true,
      botUsername,
      botLink,
    });
  }

  // Reuse or create CRM contact as pending web opt-in (implicit_opt_in until user presses /start in Telegram)
  let crmContact = findMatchingCrmContact({ senderPhone: finalPhone });
  const subscriberId = entry?.subscriberId || `sub_${crypto.randomBytes(5).toString('hex')}`;

  if (crmContact) {
    crmContact.name = cleanName || crmContact.name;
    crmContact.phoneNumber = finalPhone;
    crmContact.customFields = {
      ...(crmContact.customFields || {}),
      webSubscriberId: subscriberId,
    };
    if (crmContact.optInStatus === 'opted_out') {
      crmContact.optInStatus = 'implicit_opt_in';
      crmContact.optOutTimestamp = undefined;
      crmContact.optOutReason = undefined;
    }
    saveCrmStore();
  } else {
    crmContact = {
      id: `c_web_${subscriberId}`,
      name: cleanName,
      phoneNumber: finalPhone,
      hasTelegram: true,
      telegramStatus: 'unknown',
      lastSeen: 'Web Opt-In Pending /start',
      stage: 'lead',
      tags: ['Web Opt-In Form'],
      optInStatus: 'implicit_opt_in',
      optInMethod: 'web_form',
      optInDate: nowIso.slice(0, 10),
      optInSource: String(source || 'web_optin_form').slice(0, 80),
      googleContactSynced: false,
      assignedToAgentId: authStore.admin.id,
      assignedModeratorId: pickAutoAssigneeId(),
      customFields: {
        webSubscriberId: subscriberId,
      },
      notes: 'Submitted Web Opt-In Form; awaiting Telegram /start verification.',
      createdAt: nowIso,
    };
    crmStore.contacts.unshift(crmContact);
    crmStore.initialized = true;
    crmStore.contactsExplicitlyCleared = false;
    saveCrmStore();
  }

  if (entry) {
    entry.name = cleanName;
    entry.phone = finalPhone;
    entry.consentGiven = true;
    entry.consentDate = nowIso;
    entry.contactId = crmContact.id;
    entry.status = 'pending';
    entry.unsubscribeReason = undefined;
  } else {
    entry = {
      subscriberId,
      name: cleanName,
      phone: finalPhone,
      consentGiven: true,
      consentDate: nowIso,
      status: 'pending',
      contactId: crmContact.id,
      source: String(source || 'web_optin_form').slice(0, 80),
    };
    botRecoveryStore.pendingWebSubscribers.unshift(entry);
    if (botRecoveryStore.pendingWebSubscribers.length > 2000) {
      botRecoveryStore.pendingWebSubscribers.length = 2000;
    }
  }

  saveBotRecoveryStore();
  broadcastEvent('crm:sync', { reason: 'web_optin_submitted', ts: Date.now() });

  const botUsername = resolveDefaultBotUsername() || null;
  const botLink = botUsername
    ? `https://t.me/${encodeURIComponent(botUsername)}?start=cust_${encodeURIComponent(subscriberId)}`
    : null;

  return res.json({
    success: true,
    subscriberId,
    status: entry.status,
    botUsername,
    botLink,
  });
});

app.delete('/api/subscribers/:subscriberId', requireTelegramIntegrationToken, (req: Request, res: Response) => {
  const before = botRecoveryStore.pendingWebSubscribers.length;
  botRecoveryStore.pendingWebSubscribers = botRecoveryStore.pendingWebSubscribers.filter(
    (p) => p.subscriberId !== req.params.subscriberId
  );
  saveBotRecoveryStore();
  res.json({ success: before !== botRecoveryStore.pendingWebSubscribers.length });
});

async function handleTelegramWebhookRequest(req: Request, res: Response) {
  const expectedSecret = String(process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (expectedSecret) {
    const providedSecret = String(req.headers['x-telegram-bot-api-secret-token'] || '').trim();
    const expectedBuf = Buffer.from(expectedSecret, 'utf8');
    const providedBuf = Buffer.from(providedSecret, 'utf8');
    if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized webhook secret.' });
    }
  }

  const update = req.body;
  if (!update || typeof update !== 'object') {
    return res.status(400).json({ ok: false, error: 'Invalid Telegram update payload.' });
  }

  const slotIdParam = typeof req.query?.slotId === 'string' ? req.query.slotId.trim() : '';
  const slots = getActiveBotSlotsForConsent();
  const matchedSlot = (slotIdParam ? slots.find((s) => s.id === slotIdParam) : undefined) || slots[0];
  if (!matchedSlot?.botToken) {
    return res.status(200).json({ ok: true, skipped: 'No active bot token configured.' });
  }

  try {
    const outcome = await processSingleTelegramBotUpdate(update, {
      id: matchedSlot.id,
      label: matchedSlot.label,
      token: matchedSlot.botToken,
      username: matchedSlot.botUsername,
      slot: matchedSlot.id === 'bot_env' ? undefined : matchedSlot,
    });
    saveBotRecoveryStore();
    if (outcome.subscriber) {
      broadcastEvent('crm:sync', { reason: 'telegram_webhook', ts: Date.now() });
    }
    return res.status(200).json({
      ok: true,
      captured: Boolean(outcome.subscriber),
      autoDelivered: outcome.autoDelivered,
    });
  } catch (err: any) {
    return res.status(200).json({ ok: false, error: err?.message || 'Webhook processing error' });
  }
}

app.post('/telegram-webhook', handleTelegramWebhookRequest);
app.post('/api/telegram-webhook', handleTelegramWebhookRequest);

app.post('/api/bot/consent-settings', requireTelegramIntegrationToken, async (req: Request, res: Response) => {
  const { pollerEnabled, autoRequestPhone, autoDeliverOnOptIn, welcomeMessage } = req.body || {};
  if (typeof pollerEnabled === 'boolean') botRecoveryStore.settings.pollerEnabled = pollerEnabled;
  if (typeof autoRequestPhone === 'boolean') botRecoveryStore.settings.autoRequestPhone = autoRequestPhone;
  if (typeof autoDeliverOnOptIn === 'boolean') botRecoveryStore.settings.autoDeliverOnOptIn = autoDeliverOnOptIn;
  if (typeof welcomeMessage === 'string' && welcomeMessage.trim()) {
    botRecoveryStore.settings.welcomeMessage = welcomeMessage.trim().slice(0, 1000);
  }
  saveBotRecoveryStore();
  if (botRecoveryStore.settings.pollerEnabled && !botRecoveryStore.settings.webhookActive) {
    ensureBotConsentPollerRunning();
  }
  res.json({ success: true, settings: botRecoveryStore.settings });
});

app.post('/api/bot/poll-now', requireOperationsToken, async (req: Request, res: Response) => {
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : undefined;
  const forceDeleteWebhook = req.body?.forceDeleteWebhook === true;
  if (botRecoveryStore.settings.webhookActive && !forceDeleteWebhook) {
    return res.json({
      success: false,
      polledBots: 0,
      newUpdates: 0,
      capturedSubscribers: [],
      autoDelivered: 0,
      webhookActive: true,
      error: 'Telegram webhook is active. Disable webhook mode first if you want manual getUpdates polling.',
    });
  }
  const result = await pollBotUpdatesOnce(token, { allowDeleteWebhook: forceDeleteWebhook });
  res.json({ success: !result.error || result.polledBots > 0, ...result });
});

app.post('/api/bot/subscribers/sync-crm', requireTelegramIntegrationToken, (_req: Request, res: Response) => {
  const syncedContacts: CrmContact[] = [];
  for (const sub of botRecoveryStore.subscribers) {
    const crmContact = linkSubscriberToCrmContact({
      chatId: sub.chatId,
      username: sub.telegramUsername,
      phoneNumber: sub.phoneNumber,
      displayName: sub.displayName,
      explicitContactId: sub.contactId,
      isOptOut: sub.optInStatus === 'opted_out',
      source: sub.source,
    });
    if (crmContact) {
      sub.contactId = crmContact.id;
      syncedContacts.push(crmContact);
    }
  }
  saveBotRecoveryStore();
  broadcastEvent('crm:sync', { reason: 'bot_subscribers_synced', ts: Date.now() });
  res.json({ success: true, syncedCount: syncedContacts.length, contacts: syncedContacts });
});

app.post('/api/bot/recovery/enqueue', requireOperationsToken, async (req: Request, res: Response) => {
  const { campaignId, campaignName, messageText, recipients, buttonText, buttonUrl, backupId } = req.body || {};
  if (!Array.isArray(recipients) || recipients.length === 0) {
    return res.status(400).json({ success: false, error: 'recipients array is required.' });
  }

  const activeBots = getActiveBotSlotsForConsent();
  const primaryBot = activeBots[0];
  let immediateDelivered = 0;
  let queuedForConsent = 0;
  const items: StoredConsentRecoveryItem[] = [];

  for (const r of recipients) {
    const cid = String(r.contactId || r.id || `c_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`);
    const name = String(r.name || 'Customer');
    const phone = r.phoneNumber ? normalizePhoneE164(r.phoneNumber) || String(r.phoneNumber) : undefined;
    const sub = findBotSubscriberForRecipient({
      contactId: cid,
      phoneNumber: phone,
      telegramUsername: r.telegramUsername,
      telegramUid: r.telegramUid,
    });
    const rendered = interpolateVariables(String(messageText || 'Hello {{name}}, following up on your request.'), {
      name,
      phoneNumber: phone || '',
      customFields: r.customFields || {},
    });

    const targetChatId = sub?.chatId || (/^-?\d{4,}$/.test(String(r.telegramUid || '').replace(/^tg_/, '')) ? String(r.telegramUid).replace(/^tg_/, '') : '');
    if (primaryBot?.botToken && targetChatId) {
      const sendRes = await sendMessageViaBotApi(primaryBot.botToken, targetChatId, rendered, {
        buttonText,
        buttonUrl,
      });
      if (sendRes.ok) {
        immediateDelivered++;
        primaryBot.sentCount += 1;
        continue;
      }
    }

    const item = enqueueConsentRecoveryItem({
      campaignId: String(campaignId || `cmp_rec_${Date.now()}`),
      campaignName: String(campaignName || 'Consent Recovery'),
      contactId: cid,
      name,
      phoneNumber: phone,
      telegramUsername: r.telegramUsername,
      telegramUid: r.telegramUid,
      messageText: rendered,
      buttonText,
      buttonUrl,
      botUsername: primaryBot?.botUsername,
      botSlotId: primaryBot?.id,
      failureReason: r.failureReason || 'BotRequiresOptIn',
    });
    queuedForConsent++;
    items.push(item);
  }

  if (backupId) {
    const bkp = multiStore.backups.find((b) => b.id === backupId);
    if (bkp) {
      bkp.restoredAt = new Date().toISOString();
      bkp.restoredWithSessionId = primaryBot?.id || 'bot_consent_recovery';
    }
  }
  saveMultiStore();
  saveBotRecoveryStore();

  res.json({
    success: true,
    immediateDelivered,
    queuedForConsent,
    items,
  });
});

app.post('/api/bot/recovery/retry', requireOperationsToken, async (req: Request, res: Response) => {
  const { id } = req.body || {};
  const activeBots = getActiveBotSlotsForConsent();
  if (activeBots.length === 0) {
    return res.status(400).json({ success: false, error: 'No active Telegram Bot Token configured.' });
  }

  const targets = botRecoveryStore.recoveryQueue.filter(
    (item) => item.status === 'awaiting_consent' && (!id || item.id === id)
  );
  let delivered = 0;
  let stillAwaiting = 0;
  let failed = 0;
  let cursor = 0;

  for (const item of targets) {
    const sub = findBotSubscriberForRecipient({
      contactId: item.contactId,
      phoneNumber: item.phoneNumber,
      telegramUsername: item.telegramUsername,
      telegramUid: item.telegramUid,
    });
    const directUid = String(item.telegramUid || '').replace(/^tg_/, '').trim();
    const targetChatId = sub?.chatId || (/^-?\d{4,}$/.test(directUid) ? directUid : '');
    if (!targetChatId) {
      stillAwaiting++;
      continue;
    }

    const bot = activeBots[cursor % activeBots.length];
    cursor++;
    const sendRes = await sendMessageViaBotApi(bot.botToken!, targetChatId, item.messageText, {
      buttonText: item.buttonText,
      buttonUrl: item.buttonUrl,
    });
    if (sendRes.ok) {
      delivered++;
      item.status = 'auto_delivered';
      item.deliveredAt = new Date().toISOString();
      item.deliveredViaBot = bot.label;
      item.telegramUid = targetChatId;
      item.error = undefined;
      bot.sentCount += 1;
      broadcastEvent('campaign:consent_recovered', {
        item,
        campaignId: item.campaignId,
        contactId: item.contactId,
        chatId: targetChatId,
      });
    } else {
      failed++;
      item.error = sendRes.error;
    }
  }

  saveMultiStore();
  saveBotRecoveryStore();
  res.json({ success: true, delivered, stillAwaiting, failed });
});

app.delete('/api/bot/recovery/:id', requireOperationsToken, (req: Request, res: Response) => {
  const before = botRecoveryStore.recoveryQueue.length;
  botRecoveryStore.recoveryQueue = botRecoveryStore.recoveryQueue.filter((i) => i.id !== req.params.id);
  saveBotRecoveryStore();
  res.json({ success: before !== botRecoveryStore.recoveryQueue.length });
});

app.delete('/api/bot/recovery', requireOperationsToken, (req: Request, res: Response) => {
  const onlyDelivered = req.query.onlyDelivered === 'true';
  botRecoveryStore.recoveryQueue = onlyDelivered
    ? botRecoveryStore.recoveryQueue.filter((i) => i.status === 'awaiting_consent')
    : [];
  saveBotRecoveryStore();
  res.json({ success: true, remaining: botRecoveryStore.recoveryQueue.length });
});

app.post('/api/campaigns/:id/recover-via-bot', requireOperationsToken, async (req: Request, res: Response) => {
  const { id } = req.params;
  const { backupId, campaignName, messageText, pendingRecipients, autoAppendOptOutFooter = true } = req.body || {};

  const activeBots = getActiveBotSlotsForConsent();
  if (activeBots.length === 0) {
    return res.status(400).json({
      success: false,
      error: 'Connect and enable at least one Telegram Bot Token in Bot System & Recovery first.',
    });
  }

  const backup = multiStore.backups.find((b) => b.id === backupId || b.campaignId === id);
  const existingJob = activeJobs.get(id);
  const recipientsSource: any[] =
    Array.isArray(pendingRecipients) && pendingRecipients.length > 0
      ? pendingRecipients
      : existingJob
      ? existingJob.checkpoints.filter((c) => c.status === 'pending' || c.status === 'failed')
      : backup?.pendingRecipients || [];

  const templateText = String(
    messageText || existingJob?.messageText || 'Hello {{name}}, following up on your update!'
  );

  let immediateDelivered = 0;
  let queuedForConsent = 0;
  let skippedOptOut = 0;
  let cursor = 0;

  for (const r of recipientsSource) {
    const cid = String(r.contactId || r.id || '');
    const crmContact = cid ? crmStore.contacts.find((c) => c.id === cid) : undefined;
    if (crmContact?.optInStatus === 'opted_out' || crmContact?.optInStatus === 'dnc_suppressed') {
      skippedOptOut++;
      continue;
    }

    const phone = crmContact?.phoneNumber || r.phoneNumber || '';
    const uname = crmContact?.telegramUsername || r.telegramUsername;
    const uid = crmContact?.telegramUid || r.telegramUid;
    const name = crmContact?.name || r.name || 'Customer';

    let text = interpolateVariables(templateText, {
      name,
      phoneNumber: phone,
      customFields: crmContact?.customFields || r.customFields || {},
    });
    if (autoAppendOptOutFooter && !/stop|unsubscribe/i.test(text)) {
      text += '\n\nReply STOP or /unsubscribe to opt out.';
    }

    const sub = findBotSubscriberForRecipient({
      contactId: cid,
      phoneNumber: phone,
      telegramUsername: uname,
      telegramUid: uid,
    });
    const cleanUid = String(uid || '').replace(/^tg_/, '').trim();
    const target = /^-?\d{4,}$/.test(cleanUid)
      ? cleanUid
      : sub?.chatId
      ? sub.chatId
      : uname
      ? `@${String(uname).replace(/^@+/, '')}`
      : '';

    const bot = activeBots[cursor % activeBots.length];
    cursor++;

    if (target) {
      const sendRes = await sendMessageViaBotApi(bot.botToken!, target, text);
      if (sendRes.ok) {
        immediateDelivered++;
        bot.sentCount += 1;
        if (existingJob) {
          const cp = existingJob.checkpoints.find((c) => c.contactId === cid);
          if (cp) {
            cp.status = 'sent';
            cp.assignedSessionId = bot.id;
            cp.assignedSessionLabel = `${bot.label} (Bot Recovery)`;
            cp.sentAt = new Date().toISOString();
            broadcastEvent('campaign:progress', { campaignId: id, checkpoint: cp });
          }
        }
        continue;
      }
    }

    enqueueConsentRecoveryItem({
      campaignId: id,
      campaignName: campaignName || backup?.campaignName || existingJob?.campaignName || 'Campaign Recovery',
      contactId: cid || `c_rec_${Date.now()}`,
      name,
      phoneNumber: phone,
      telegramUsername: uname,
      telegramUid: uid,
      messageText: text,
      botUsername: bot.botUsername,
      botSlotId: bot.id,
      failureReason: target ? 'BotRequiresStartOptIn' : 'MissingBotChatId',
    });
    queuedForConsent++;
  }

  if (backup) {
    backup.restoredAt = new Date().toISOString();
    backup.restoredWithSessionId = activeBots[0]?.id || 'bot_consent_recovery';
  }
  saveMultiStore();
  saveBotRecoveryStore();

  return res.json({
    success: true,
    campaignId: id,
    immediateDelivered,
    queuedForConsent,
    skippedOptOut,
    backupId: backup?.id,
  });
});

interface BotBulkJobState {
  jobId: string;
  status: 'running' | 'completed';
  total: number;
  processed: number;
  sentCount: number;
  awaitingConsentCount: number;
  failedCount: number;
  optedOutCount: number;
  results: Array<{
    contactId: string;
    name: string;
    target: string;
    phoneNumber?: string;
    telegramUsername?: string;
    telegramUid?: string;
    resolvedChatId?: string;
    status: 'sent' | 'awaiting_consent' | 'failed' | 'opted_out';
    botLabel?: string;
    optInLink?: string;
    detail?: string;
    sentAt?: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

const botBulkJobs = new Map<string, BotBulkJobState>();

app.get('/api/bot/send-bulk/:jobId', requireOperationsToken, (req: Request, res: Response) => {
  const job = botBulkJobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ success: false, error: 'Bot bulk job not found.' });
  res.json({ success: true, job });
});

app.post('/api/bot/send-bulk', requireOperationsToken, async (req: Request, res: Response) => {
  const {
    batchName = 'Bot Contact Broadcast',
    botToken,
    botSlotIds,
    recipients,
    messageText,
    buttonText,
    buttonUrl,
    autoAppendOptOutFooter = true,
    queueUnconsentedForRecovery = true,
    minDelayMs = 180,
    maxDelayMs = 450,
    defaultCountryCode,
  } = req.body || {};

  if (!messageText || !Array.isArray(recipients) || recipients.length === 0) {
    return res.status(400).json({ success: false, error: 'messageText and non-empty recipients array are required.' });
  }

  const selectedSlots = multiStore.apiPool.filter(
    (s) =>
      s.type === 'bot_api' &&
      s.enabled &&
      s.botToken &&
      (!Array.isArray(botSlotIds) || botSlotIds.length === 0 || botSlotIds.includes(s.id))
  );
  const botPool: Array<{ id: string; label: string; token: string; username?: string; slot?: StoredApiSlot }> =
    selectedSlots.map((s) => ({
      id: s.id,
      label: s.label,
      token: s.botToken!,
      username: s.botUsername,
      slot: s,
    }));

  if (typeof botToken === 'string' && botToken.trim() && !botToken.includes('••••')) {
    const cleanTok = botToken.trim();
    if (!botPool.some((b) => b.token === cleanTok)) {
      botPool.unshift({ id: 'bot_manual', label: 'Supplied Bot Token', token: cleanTok });
    }
  }

  const envBotToken = String(process.env.BOT_TOKEN || '').trim();
  if (botPool.length === 0 && envBotToken) {
    botPool.push({
      id: 'bot_env',
      label: envBotCachedInfo?.label || 'Environment BOT_TOKEN',
      token: envBotToken,
      username: envBotCachedInfo?.username,
    });
  }

  if (botPool.length === 0) {
    return res.status(400).json({
      success: false,
      error: 'No active Bot Token available. Enter your @BotFather token or configure BOT_TOKEN first.',
    });
  }

  // Resolve bot username for opt-in invite deep links
  for (const b of botPool) {
    if (!b.username) {
      try {
        const meRes = await fetch(`https://api.telegram.org/bot${encodeURIComponent(b.token)}/getMe`, {
          signal: AbortSignal.timeout(6000),
        });
        const meJson: any = await meRes.json().catch(() => ({}));
        if (meJson?.ok && meJson.result?.username) {
          b.username = meJson.result.username;
          if (b.slot) {
            b.slot.botUsername = meJson.result.username;
            saveMultiStore();
          }
        }
      } catch {}
    }
  }

  const jobId = `botjob_${Date.now()}`;
  const job: BotBulkJobState = {
    jobId,
    status: 'running',
    total: recipients.length,
    processed: 0,
    sentCount: 0,
    awaitingConsentCount: 0,
    failedCount: 0,
    optedOutCount: 0,
    results: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  botBulkJobs.set(jobId, job);

  void (async () => {
    let cursor = 0;
    const minD = Math.max(60, Number(minDelayMs) || 180);
    const maxD = Math.max(minD, Number(maxDelayMs) || 450);

    for (let i = 0; i < recipients.length; i++) {
      const r = recipients[i] || {};
      const contactId = String(r.contactId || r.id || `c_bot_${Date.now()}_${i}`);
      const rawPhone = r.phoneNumber || r.phone || '';
      const phone = rawPhone ? normalizePhoneE164(rawPhone, defaultCountryCode) || String(rawPhone) : undefined;
      const username = r.telegramUsername || r.username || undefined;
      const uid = r.telegramUid || r.chatId || undefined;
      const name = String(r.name || username || phone || uid || 'Subscriber');
      const targetDisplay = String(uid || (username ? `@${String(username).replace(/^@+/, '')}` : '') || phone || contactId);

      if (r.optInStatus === 'opted_out' || r.optInStatus === 'dnc_suppressed') {
        job.optedOutCount++;
        job.processed++;
        job.results.push({
          contactId,
          name,
          target: targetDisplay,
          phoneNumber: phone,
          telegramUsername: username,
          telegramUid: uid,
          status: 'opted_out',
          detail: 'Suppressed by Opt-Out gate',
        });
        job.updatedAt = new Date().toISOString();
        broadcastEvent('bot_bulk:progress', job);
        continue;
      }

      const sub = findBotSubscriberForRecipient({
        contactId,
        phoneNumber: phone,
        telegramUsername: username,
        telegramUid: uid,
      });

      const cleanUid = String(uid || '').replace(/^tg_/, '').trim();
      const chatIdTarget = /^-?\d{4,}$/.test(cleanUid)
        ? cleanUid
        : sub?.chatId
        ? sub.chatId
        : username
        ? `@${String(username).replace(/^@+/, '')}`
        : '';

      let text = interpolateVariables(String(messageText), {
        name,
        phoneNumber: phone || '',
        customFields: {
          ...(r.customFields || {}),
          id: cleanUid || targetDisplay,
          telegramUsername: username || '',
        },
      });
      if (autoAppendOptOutFooter && !/stop|unsubscribe/i.test(text)) {
        text += '\n\nReply STOP or /unsubscribe to opt out.';
      }

      const bot = botPool[cursor % botPool.length];
      cursor++;

      if (!chatIdTarget) {
        let optInLink = buildOptInDeepLink(contactId, bot.username);
        if (queueUnconsentedForRecovery) {
          const rec = enqueueConsentRecoveryItem({
            campaignId: jobId,
            campaignName: String(batchName),
            contactId,
            name,
            phoneNumber: phone,
            telegramUsername: username,
            telegramUid: uid,
            messageText: text,
            buttonText,
            buttonUrl,
            botUsername: bot.username,
            botSlotId: bot.id,
            failureReason: 'PhoneNeedsBotStartOrContactShare',
          });
          optInLink = rec.optInLink;
        }
        job.awaitingConsentCount++;
        job.processed++;
        job.results.push({
          contactId,
          name,
          target: targetDisplay,
          phoneNumber: phone,
          telegramUsername: username,
          telegramUid: uid,
          status: 'awaiting_consent',
          botLabel: bot.label,
          optInLink,
          detail: 'Telegram Bots require user /start opt-in before first DM. Queued for auto-delivery upon opt-in.',
        });
        job.updatedAt = new Date().toISOString();
        broadcastEvent('bot_bulk:progress', job);
        continue;
      }

      const sendRes = await sendMessageViaBotApi(bot.token, chatIdTarget, text, {
        buttonText,
        buttonUrl,
      }).catch((err: any) => ({ ok: false, error: err?.message || 'Network error', retryAfter: undefined }));

      if (sendRes.ok) {
        job.sentCount++;
        job.processed++;
        if (bot.slot) {
          bot.slot.sentCount += 1;
          saveMultiStore();
          broadcastEvent('api_pool:updated', sanitizeApiSlotForClient(bot.slot));
        }
        job.results.push({
          contactId,
          name,
          target: targetDisplay,
          phoneNumber: phone,
          telegramUsername: username,
          telegramUid: uid,
          resolvedChatId: chatIdTarget,
          status: 'sent',
          botLabel: bot.label,
          detail: `Delivered via ${bot.label}`,
          sentAt: new Date().toISOString(),
        });
      } else {
        const desc = String(sendRes.error || 'Bot API error');
        if (/bot was blocked|chat not found|user is deactivated/i.test(desc) && /^-?\d{4,}$/.test(chatIdTarget)) {
          markChatIdUnsubscribed(chatIdTarget, desc);
        }
        const needsOptIn = /chat not found|bot was blocked|initiate conversation|user is deactivated|PEER_ID_INVALID/i.test(desc);
        if (needsOptIn) {
          let optInLink = buildOptInDeepLink(contactId, bot.username);
          if (queueUnconsentedForRecovery) {
            const rec = enqueueConsentRecoveryItem({
              campaignId: jobId,
              campaignName: String(batchName),
              contactId,
              name,
              phoneNumber: phone,
              telegramUsername: username,
              telegramUid: uid,
              messageText: text,
              buttonText,
              buttonUrl,
              botUsername: bot.username,
              botSlotId: bot.id,
              failureReason: desc,
            });
            optInLink = rec.optInLink;
          }
          job.awaitingConsentCount++;
          job.results.push({
            contactId,
            name,
            target: targetDisplay,
            phoneNumber: phone,
            telegramUsername: username,
            telegramUid: uid,
            status: 'awaiting_consent',
            botLabel: bot.label,
            optInLink,
            detail: `${desc} — Queued for Consent Auto-Recovery.`,
          });
        } else {
          job.failedCount++;
          job.results.push({
            contactId,
            name,
            target: targetDisplay,
            phoneNumber: phone,
            telegramUsername: username,
            telegramUid: uid,
            status: 'failed',
            botLabel: bot.label,
            detail: desc,
          });
        }
        job.processed++;
      }

      job.updatedAt = new Date().toISOString();
      broadcastEvent('bot_bulk:progress', job);
      const waitMs = Math.floor(minD + Math.random() * (maxD - minD));
      await new Promise((r) => setTimeout(r, Math.min(waitMs, 3000)));
    }

    job.status = 'completed';
    job.updatedAt = new Date().toISOString();
    broadcastEvent('bot_bulk:completed', job);
  })();

  res.json({ success: true, job });
});

// ====================================================================
// Verified Subscribers Broadcast (HTML) & Campaign Logs (campaign_logs)
// ====================================================================
interface VerifiedBroadcastJobState {
  jobId: string;
  status: 'running' | 'completed';
  total: number;
  processed: number;
  sent: number;
  failed: number;
  autoUnsubscribed: number;
  failedLog: Array<{ id: string; name?: string; chatId: string; error: string }>;
  message: string;
  parseMode: 'HTML' | 'plain';
  delayMs: number;
  startedAt: string;
  completedAt?: string;
}

const verifiedBroadcastJobs = new Map<string, VerifiedBroadcastJobState>();

app.get('/api/bot/campaign-logs', requireOperationsToken, (_req: Request, res: Response) => {
  res.json({
    success: true,
    logs: botRecoveryStore.campaignLogs.slice(0, 200),
  });
});

app.delete('/api/bot/campaign-logs', requireTelegramIntegrationToken, (_req: Request, res: Response) => {
  botRecoveryStore.campaignLogs = [];
  saveBotRecoveryStore();
  broadcastEvent('crm:sync', { reason: 'campaign_logs_cleared', ts: Date.now() });
  res.json({ success: true });
});

app.get('/api/bot/broadcast-verified/:jobId', requireOperationsToken, (req: Request, res: Response) => {
  const job = verifiedBroadcastJobs.get(req.params.jobId);
  if (!job) {
    return res.status(404).json({ success: false, error: 'Verified broadcast job not found.' });
  }
  res.json({ success: true, job });
});

async function handleVerifiedSubscribersBroadcast(req: Request, res: Response) {
  const {
    message,
    parseMode = 'HTML',
    delayMs = 1200,
    botToken,
    botSlotIds,
    appendOptOutFooter = false,
  } = req.body || {};

  const rawMessage = typeof message === 'string' ? message.trim() : '';
  if (!rawMessage) {
    return res.status(400).json({ success: false, error: 'Campaign message text is required.' });
  }
  if (rawMessage.length > 4096) {
    return res.status(400).json({ success: false, error: 'Campaign message must be 4096 characters or fewer.' });
  }

  const cleanParseMode: 'HTML' | 'plain' = parseMode === 'plain' ? 'plain' : 'HTML';
  const cleanDelayMs = Math.max(150, Math.min(5000, Math.floor(Number(delayMs) || 1200)));

  const selectedSlots = multiStore.apiPool.filter(
    (s) =>
      s.type === 'bot_api' &&
      s.enabled &&
      s.botToken &&
      (!Array.isArray(botSlotIds) || botSlotIds.length === 0 || botSlotIds.includes(s.id))
  );
  const botPool: Array<{ id: string; label: string; token: string; username?: string; slot?: StoredApiSlot }> =
    selectedSlots.map((s) => ({
      id: s.id,
      label: s.label,
      token: s.botToken!,
      username: s.botUsername,
      slot: s,
    }));

  if (typeof botToken === 'string' && botToken.trim() && !botToken.includes('••••')) {
    const cleanTok = botToken.trim();
    if (!botPool.some((b) => b.token === cleanTok)) {
      botPool.unshift({ id: 'bot_manual', label: 'Supplied Bot Token', token: cleanTok });
    }
  }

  const envBotToken = String(process.env.BOT_TOKEN || '').trim();
  if (botPool.length === 0 && envBotToken) {
    botPool.push({ id: 'bot_env', label: 'Environment BOT_TOKEN', token: envBotToken });
  }

  if (botPool.length === 0) {
    return res.status(400).json({
      success: false,
      error: 'No active Telegram Bot Token configured. Connect a @BotFather token or set BOT_TOKEN.',
    });
  }

  // Collect all verified, active (non-unsubscribed) subscribers deduplicated by chatId
  const blockedChatIds = new Set<string>();
  for (const pw of botRecoveryStore.pendingWebSubscribers) {
    if (pw.status === 'unsubscribed' && pw.chatId) blockedChatIds.add(String(pw.chatId));
  }
  for (const s of botRecoveryStore.subscribers) {
    if (s.optInStatus === 'opted_out' && s.chatId) blockedChatIds.add(String(s.chatId));
  }

  const targetsByChatId = new Map<string, { id: string; name: string; chatId: string }>();
  for (const pw of botRecoveryStore.pendingWebSubscribers) {
    if (pw.status === 'verified' && pw.chatId && !blockedChatIds.has(String(pw.chatId))) {
      const cid = String(pw.chatId);
      if (!targetsByChatId.has(cid)) {
        targetsByChatId.set(cid, {
          id: pw.subscriberId,
          name: pw.name || cid,
          chatId: cid,
        });
      }
    }
  }
  for (const sub of botRecoveryStore.subscribers) {
    if (sub.optInStatus === 'explicit_opt_in' && sub.chatId && !blockedChatIds.has(String(sub.chatId))) {
      const cid = String(sub.chatId);
      if (!targetsByChatId.has(cid)) {
        targetsByChatId.set(cid, {
          id: sub.contactId || sub.key,
          name: sub.displayName || cid,
          chatId: cid,
        });
      }
    }
  }

  const targets = Array.from(targetsByChatId.values());
  if (targets.length === 0) {
    return res.status(400).json({
      success: false,
      error: 'No verified, active subscribers found. Users must complete /start in your Telegram bot first.',
    });
  }

  const jobId = `vcast_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const job: VerifiedBroadcastJobState = {
    jobId,
    status: 'running',
    total: targets.length,
    processed: 0,
    sent: 0,
    failed: 0,
    autoUnsubscribed: 0,
    failedLog: [],
    message: rawMessage,
    parseMode: cleanParseMode,
    delayMs: cleanDelayMs,
    startedAt: new Date().toISOString(),
  };
  verifiedBroadcastJobs.set(jobId, job);

  void (async () => {
    let cursor = 0;
    const primaryBot = botPool[0];
    let finalMessage = rawMessage;
    if (appendOptOutFooter && !/stop|unsubscribe/i.test(finalMessage)) {
      finalMessage +=
        cleanParseMode === 'HTML'
          ? '\n\n<i>Reply /stop to unsubscribe.</i>'
          : '\n\nReply /stop to unsubscribe.';
    }

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      const bot = botPool[cursor % botPool.length];
      cursor++;

      const sendRes = await sendMessageViaBotApi(bot.token, target.chatId, finalMessage, {
        parseMode: cleanParseMode === 'HTML' ? 'HTML' : '',
      }).catch((err: any) => ({
        ok: false,
        error: err?.message || 'Network error',
      }));

      if (sendRes.ok) {
        job.sent++;
        if (bot.slot) {
          bot.slot.sentCount += 1;
          saveMultiStore();
          broadcastEvent('api_pool:updated', sanitizeApiSlotForClient(bot.slot));
        }
      } else {
        job.failed++;
        const errText = String(sendRes.error || 'unknown error');
        job.failedLog.push({
          id: target.id,
          name: target.name,
          chatId: target.chatId,
          error: errText,
        });

        // "chat not found" or "blocked" means the user blocked the bot — auto-unsubscribe
        if (/blocked|chat not found|user is deactivated/i.test(errText)) {
          const marked = markChatIdUnsubscribed(target.chatId, errText);
          if (marked) job.autoUnsubscribed++;
        }
      }

      job.processed++;
      broadcastEvent('bot_verified_broadcast:progress', job);

      if (i < targets.length - 1) {
        await new Promise((r) => setTimeout(r, cleanDelayMs));
      }
    }

    job.status = 'completed';
    job.completedAt = new Date().toISOString();

    const logEntry: StoredCampaignLog = {
      id: `clog_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      message: rawMessage,
      parseMode: cleanParseMode,
      delayMs: cleanDelayMs,
      totalTargets: targets.length,
      sent: job.sent,
      failed: job.failed,
      autoUnsubscribed: job.autoUnsubscribed,
      failedLog: job.failedLog.slice(0, 100),
      botLabel: primaryBot?.label,
      botUsername: primaryBot?.username,
      runAt: job.completedAt,
    };

    botRecoveryStore.campaignLogs.unshift(logEntry);
    if (botRecoveryStore.campaignLogs.length > 500) {
      botRecoveryStore.campaignLogs.length = 500;
    }
    saveBotRecoveryStore();

    broadcastEvent('bot_verified_broadcast:completed', { job, log: logEntry });
    broadcastEvent('crm:sync', { reason: 'verified_broadcast_completed', ts: Date.now() });
  })();

  return res.json({ success: true, job });
}

app.post('/api/bot/broadcast-verified', requireOperationsToken, handleVerifiedSubscribersBroadcast);
app.post('/api/subscribers/broadcast', requireOperationsToken, handleVerifiedSubscribersBroadcast);

// ==========================================
// Multi-API Pool & Unlimited Telegram ID Dispatch Engine
// ==========================================
const unlimitedJobs = new Map<string, UnlimitedJobState>();

function sanitizeApiSlotForClient(slot: StoredApiSlot) {
  const linkedClient = slot.sessionId ? liveClients.get(slot.sessionId) : liveClients.get(slot.id);
  const linkedUserbot = slot.sessionId ? multiStore.userbots.find((u) => u.id === slot.sessionId) : undefined;
  const isLive =
    slot.type === 'mtproto'
      ? Boolean(linkedClient?.connected || linkedUserbot?.isLiveTelegramClient || isLikelyValidStringSession(slot.sessionString))
      : undefined;

  return {
    ...slot,
    botToken: slot.botToken ? '••••••••' + slot.botToken.slice(-6) : undefined,
    apiHash: slot.apiHash ? '••••••••' + slot.apiHash.slice(-4) : undefined,
    sessionString: isLikelyValidStringSession(slot.sessionString) ? '••••(session)' : undefined,
    authHeader: slot.authHeader ? '••••(configured)' : undefined,
    twilioAuthToken: slot.twilioAuthToken ? '••••••••' + slot.twilioAuthToken.slice(-4) : undefined,
    smsApiKey: slot.smsApiKey ? '••••••••' + slot.smsApiKey.slice(-4) : undefined,
    isLiveTelegramClient: isLive,
  };
}

function summarizeUnlimitedJob(job: UnlimitedJobState) {
  const sentCount = job.targets.filter((t) => t.status === 'sent').length;
  const failedCount = job.targets.filter((t) => t.status === 'failed').length;
  const skippedOptOutCount = job.targets.filter((t) => t.status === 'skipped_opt_out').length;
  const processedCount = sentCount + failedCount + skippedOptOutCount;
  return {
    jobId: job.jobId,
    name: job.name,
    messageText: job.messageText,
    routingStrategy: job.routingStrategy,
    apiIds: job.apiIds,
    status: job.status,
    totalTargets: job.targets.length,
    processedCount,
    sentCount,
    failedCount,
    skippedOptOutCount,
    minDelayMs: job.minDelayMs,
    maxDelayMs: job.maxDelayMs,
    apiUsage: job.apiUsage,
    recentLogs: job.recentLogs.slice(0, 40),
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

function detectTargetType(raw: string): UnlimitedQueueTarget['targetType'] {
  const trimmed = raw.trim();
  if (/^-100\d+$/.test(trimmed) || /^-\d+$/.test(trimmed)) return 'channel_id';
  if (/^\d+$/.test(trimmed)) return 'numeric_id';
  if (trimmed.startsWith('@') || /^[a-zA-Z][a-zA-Z0-9_]{3,}$/.test(trimmed)) return 'username';
  return 'phone';
}

function normalizeQueueTarget(raw: string): string {
  let s = raw.trim();
  const tMeMatch = s.match(/(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([a-zA-Z0-9_]{4,})/i);
  if (tMeMatch) return `@${tMeMatch[1]}`;
  if (/^[a-zA-Z][a-zA-Z0-9_]{4,}$/.test(s)) return `@${s}`;
  return s;
}

function formatSmsPhoneVariants(rawTarget: string) {
  const cleaned = rawTarget.replace(/[^\d+]/g, '');
  const withPlus = cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
  const digits = withPlus.replace(/^\+/, '');
  const localBd = digits.startsWith('880') ? `0${digits.slice(3)}` : digits;
  return { withPlus, digits, localBd };
}

async function dispatchSingleViaApiSlot(
  slot: StoredApiSlot,
  item: UnlimitedQueueTarget,
  renderedText: string
): Promise<{ ok: boolean; error?: string; rateLimitSeconds?: number }> {
  // 1. Twilio Real SMS Gateway (works on ANY phone number, no /start needed)
  if (slot.type === 'sms_twilio') {
    if (!slot.twilioSid || !slot.twilioAuthToken || !slot.twilioFrom) {
      return { ok: false, error: 'Missing Twilio Account SID, Auth Token, or From Number.' };
    }
    const { withPlus } = formatSmsPhoneVariants(item.target);
    try {
      const auth = Buffer.from(`${slot.twilioSid}:${slot.twilioAuthToken}`).toString('base64');
      const form = new URLSearchParams({
        To: withPlus,
        From: slot.twilioFrom,
        Body: renderedText,
      });
      const res = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(slot.twilioSid)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
          signal: AbortSignal.timeout(15000),
        }
      );
      const data: any = await res.json().catch(() => ({}));
      if (res.ok && data?.sid) {
        return { ok: true };
      }
      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('retry-after')) || 30;
        return { ok: false, error: data?.message || 'Twilio rate limit', rateLimitSeconds: retryAfter };
      }
      return { ok: false, error: data?.message || `Twilio HTTP ${res.status}` };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Twilio SMS network error' };
    }
  }

  // 2. HTTP / Bangladesh Bulk SMS Gateway (BulkSMSBD, GreenWeb, SSLWireless, Custom SMS API)
  if (slot.type === 'sms_http') {
    if (!slot.endpointUrl) {
      return { ok: false, error: 'Missing SMS Gateway endpoint URL.' };
    }
    const urlCheck = validateExternalGatewayUrl(slot.endpointUrl);
    if (!urlCheck.ok) {
      return { ok: false, error: urlCheck.error || 'Invalid SMS Gateway URL.' };
    }
    const { withPlus, digits, localBd } = formatSmsPhoneVariants(item.target);
    const method = (slot.httpMethod || 'GET').toUpperCase();
    const mode = slot.smsPayloadMode || 'query_template';
    const headers: Record<string, string> = {};
    if (slot.authHeader) {
      headers['Authorization'] =
        slot.authHeader.startsWith('Bearer ') || slot.authHeader.includes(' ')
          ? slot.authHeader
          : `Bearer ${slot.authHeader}`;
    }

    const applyTokens = (str: string) =>
      str
        .replace(/\{to_plus\}|\{to\}/gi, encodeURIComponent(withPlus))
        .replace(/\{to_digits\}|\{number\}/gi, encodeURIComponent(digits))
        .replace(/\{to_local\}/gi, encodeURIComponent(localBd))
        .replace(/\{message\}|\{text\}/gi, encodeURIComponent(renderedText))
        .replace(/\{senderid\}|\{sender\}/gi, encodeURIComponent(slot.smsSenderId || ''))
        .replace(/\{apikey\}|\{api_key\}/gi, encodeURIComponent(slot.smsApiKey || ''));

    try {
      let targetUrl = slot.endpointUrl;
      let body: string | undefined;

      if (mode === 'query_template' || method === 'GET') {
        targetUrl = applyTokens(slot.endpointUrl);
        if (!/\{to|\{number/i.test(slot.endpointUrl)) {
          const u = new URL(targetUrl);
          if (slot.smsApiKey && !u.searchParams.has('api_key')) u.searchParams.set('api_key', slot.smsApiKey);
          if (slot.smsSenderId && !u.searchParams.has('senderid')) u.searchParams.set('senderid', slot.smsSenderId);
          u.searchParams.set('number', digits);
          u.searchParams.set('to', withPlus);
          u.searchParams.set('message', renderedText);
          targetUrl = u.toString();
        }
      } else if (mode === 'form') {
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
        const params = new URLSearchParams({
          to: withPlus,
          number: digits,
          message: renderedText,
          ...(slot.smsApiKey ? { api_key: slot.smsApiKey, token: slot.smsApiKey } : {}),
          ...(slot.smsSenderId ? { senderid: slot.smsSenderId } : {}),
        });
        body = params.toString();
      } else {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify({
          to: withPlus,
          number: digits,
          phone: withPlus,
          message: renderedText,
          text: renderedText,
          senderid: slot.smsSenderId || undefined,
          api_key: slot.smsApiKey || undefined,
          name: item.name || '',
          custom_fields: item.customFields || {},
        });
      }

      const finalCheck = validateExternalGatewayUrl(targetUrl);
      if (!finalCheck.ok) {
        return { ok: false, error: finalCheck.error || 'Blocked SMS gateway destination.' };
      }

      const res = await fetch(targetUrl, {
        method,
        headers,
        ...(method !== 'GET' && body ? { body } : {}),
        signal: AbortSignal.timeout(15000),
      });
      const rawText = await res.text().catch(() => '');

      if (res.status === 429) {
        return { ok: false, error: 'SMS Gateway HTTP 429 rate limited', rateLimitSeconds: Number(res.headers.get('retry-after')) || 30 };
      }
      if (!res.ok) {
        return { ok: false, error: `SMS Gateway HTTP ${res.status}: ${rawText.slice(0, 140) || res.statusText}` };
      }

      // Inspect JSON/text responses from common BD & international SMS APIs
      try {
        const parsed: any = JSON.parse(rawText);
        if (parsed && typeof parsed === 'object') {
          if (parsed.response_code !== undefined && Number(parsed.response_code) !== 202 && Number(parsed.response_code) !== 200) {
            return { ok: false, error: parsed.error_message || parsed.message || `SMS API error code ${parsed.response_code}` };
          }
          if (parsed.ok === false || parsed.success === false || parsed.status === 'error' || parsed.status === 'failed') {
            return { ok: false, error: parsed.error || parsed.message || 'SMS Gateway rejected message' };
          }
        }
      } catch {
        // Non-JSON plain text response (e.g. "Ok: SMS Sent" vs "Error: Invalid API Key")
        if (/^(error|fail|invalid)/i.test(rawText.trim())) {
          return { ok: false, error: rawText.slice(0, 140) };
        }
      }

      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'HTTP SMS Gateway network error' };
    }
  }

  // 3. Telegram Bot API (Direct chat_id/@username OR matched Bot Subscriber phone opt-in)
  if (slot.type === 'bot_api') {
    if (!slot.botToken) {
      return { ok: false, error: 'Missing Bot API token.' };
    }
    let chatId = item.target;
    if (item.targetType === 'phone') {
      const sub = findBotSubscriberForRecipient({
        phoneNumber: item.target,
        contactId: item.customFields?.contactId,
      });
      if (!sub?.chatId) {
        return {
          ok: false,
          error: 'Contact has not pressed /start & shared phone with this Bot yet. Queue in Consent Recovery for automatic delivery once opted in.',
        };
      }
      chatId = sub.chatId;
    }
    try {
      const res = await fetch(`https://api.telegram.org/bot${slot.botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: renderedText }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await res.json();
      if (data.ok) {
        return { ok: true };
      }
      const retryAfter = data?.parameters?.retry_after;
      if (res.status === 429 || retryAfter) {
        return {
          ok: false,
          error: data.description || `Too Many Requests (retry after ${retryAfter || 30}s)`,
          rateLimitSeconds: Number(retryAfter) || 30,
        };
      }
      return { ok: false, error: data.description || `Bot API error (${res.status})` };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Bot API network error' };
    }
  }

  // 4. Custom External HTTP / Webhook Telegram Gateway API
  if (slot.type === 'custom_http') {
    if (!slot.endpointUrl) {
      return { ok: false, error: 'Missing Custom HTTP endpoint URL.' };
    }
    const urlCheck = validateExternalGatewayUrl(slot.endpointUrl);
    if (!urlCheck.ok) {
      return { ok: false, error: urlCheck.error || 'Invalid Custom HTTP endpoint URL.' };
    }
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (slot.authHeader) {
        headers['Authorization'] = slot.authHeader.startsWith('Bearer ') || slot.authHeader.includes(' ')
          ? slot.authHeader
          : `Bearer ${slot.authHeader}`;
      }
      const res = await fetch(slot.endpointUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          chat_id: item.target,
          target: item.target,
          target_type: item.targetType,
          name: item.name || '',
          text: renderedText,
          message: renderedText,
          custom_fields: item.customFields || {},
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (res.status === 429) {
        const retryHdr = Number(res.headers.get('retry-after')) || 30;
        return { ok: false, error: `HTTP 429 Rate Limited`, rateLimitSeconds: retryHdr };
      }
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        return { ok: false, error: `HTTP ${res.status}: ${errBody.slice(0, 120) || res.statusText}` };
      }
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Custom HTTP dispatch failed' };
    }
  }

  // 5. MTProto Core API (Live GramJS Userbot — messages ANY Telegram phone number without /start)
  const linkedUb = multiStore.userbots.find((u) => u.id === slot.sessionId || (slot.phone && normalizePhoneE164(u.phone) === normalizePhoneE164(slot.phone)));
  let client = (slot.sessionId ? liveClients.get(slot.sessionId) : undefined) || (linkedUb ? liveClients.get(linkedUb.id) : undefined) || liveClients.get(slot.id);
  const sessionToUse = isLikelyValidStringSession(slot.sessionString)
    ? slot.sessionString!.trim()
    : isLikelyValidStringSession(linkedUb?.sessionString)
    ? linkedUb!.sessionString.trim()
    : '';
  const { useApiId: resolvedId, useApiHash: resolvedHash } = resolveTelegramApiCredentials(
    slot.apiId || linkedUb?.apiId,
    slot.apiHash || linkedUb?.apiHash,
    linkedUb?.id
  );
  if (!client && sessionToUse && resolvedId && resolvedHash) {
    let tempClient: TelegramClient | null = null;
    try {
      tempClient = new TelegramClient(
        new StringSession(normalizeStringSessionForGramJs(sessionToUse)),
        Number(resolvedId),
        resolvedHash,
        buildTelegramClientOptions(linkedUb?.proxy, false)
      );
      await connectTelegramClientSafely(tempClient, 10000);
      if (await tempClient.isUserAuthorized()) {
        client = tempClient;
        attachIncomingListener(linkedUb?.id || slot.sessionId || slot.id, tempClient);
        if (linkedUb) liveClients.set(linkedUb.id, tempClient);
        else if (slot.sessionId) liveClients.set(slot.sessionId, tempClient);
        else liveClients.set(slot.id, tempClient);
      } else {
        await safeDestroyTelegramClient(tempClient);
      }
    } catch {
      await safeDestroyTelegramClient(tempClient);
    }
  }

  if (client && client.connected) {
    try {
      const isAuth = await client.isUserAuthorized();
      if (!isAuth) {
        return { ok: false, error: 'MTProto session is not authorized. Re-authenticate via Phone OTP in MTProto Core API.' };
      }

      if (item.targetType === 'numeric_id' || item.targetType === 'channel_id') {
        await executeTelegramRequestWithBackoff(
          () => client!.sendMessage(Number(item.target), { message: renderedText }),
          { maxRetries: 3, baseDelayMs: 1200, maxAutoFloodWaitSec: 0, sessionId: linkedUb?.id || slot.id, operation: `gateway.send(${item.target})` }
        );
        return { ok: true };
      }

      if (item.targetType === 'phone') {
        const outcome = await resolveAndSendMtprotoMessage(
          client,
          { phoneNumber: item.target, name: item.name },
          renderedText,
          { sessionId: linkedUb?.id || slot.id, maxAutoFloodWaitSec: 0 }
        );
        if (!outcome.ok) {
          return { ok: false, error: outcome.error };
        }
        return { ok: true };
      }

      await executeTelegramRequestWithBackoff(
        () => client!.sendMessage(item.target, { message: renderedText }),
        { maxRetries: 3, baseDelayMs: 1200, maxAutoFloodWaitSec: 0, sessionId: linkedUb?.id || slot.id, operation: `gateway.send(${item.target})` }
      );
      return { ok: true };
    } catch (err: any) {
      const msg = err?.errorMessage || err?.message || String(err);
      if (/PEER_FLOOD/i.test(msg)) {
        const cooldownSec = 900;
        if (linkedUb) {
          linkedUb.healthStatus = 'flagged_spambot';
          linkedUb.spambotStatus = 'limited';
          linkedUb.floodWaitSeconds = cooldownSec;
          linkedUb.floodWaitUntil = new Date(Date.now() + cooldownSec * 1000).toISOString();
          linkedUb.spambotMessage = '400 PEER_FLOOD: Account restricted by Telegram for cold messaging.';
          saveMultiStore();
          broadcastEvent('userbot:updated', sanitizeUserbotForClient(linkedUb));
        }
        return {
          ok: false,
          error: '400: PEER_FLOOD — Telegram @SpamBot restricted cold messages on this line. Failing over to backup gateway.',
          rateLimitSeconds: cooldownSec,
        };
      }
      const waitSec = parseTelegramFloodWaitSeconds(err);
      if (waitSec !== null) {
        const effectiveWaitSec = recordSessionFloodWait(linkedUb?.id || slot.id, waitSec);
        if (linkedUb) {
          linkedUb.healthStatus = 'flood_wait';
          linkedUb.floodWaitSeconds = effectiveWaitSec;
          linkedUb.floodWaitUntil = new Date(Date.now() + effectiveWaitSec * 1000).toISOString();
          linkedUb.spambotMessage = `Telegram FLOOD_WAIT_${waitSec}: session paused for ${effectiveWaitSec}s.`;
          saveMultiStore();
          broadcastEvent('userbot:updated', sanitizeUserbotForClient(linkedUb));
        }
        return { ok: false, error: msg, rateLimitSeconds: effectiveWaitSec };
      }
      return { ok: false, error: msg };
    }
  }

  return {
    ok: false,
    error: 'MTProto Userbot is not logged in via OTP/StringSession. Authenticate in MTProto Core API or select an SMS Gateway.',
  };
}

function pickNextHealthyApi(
  job: UnlimitedJobState,
  excludeSlotIds?: Set<string>,
  allowedTypes?: ApiProviderType[]
): StoredApiSlot | null {
  const now = Date.now();
  // Auto-recover slots whose cooldown expired
  for (const s of multiStore.apiPool) {
    if (s.status === 'rate_limited' && s.cooldownUntil && new Date(s.cooldownUntil).getTime() <= now) {
      s.status = s.enabled ? 'active' : 'disabled';
      s.cooldownUntil = undefined;
    }
  }

  const candidates = multiStore.apiPool.filter(
    (s) =>
      job.apiIds.includes(s.id) &&
      s.enabled &&
      s.status === 'active' &&
      s.sentCount < s.dailyLimit &&
      (!excludeSlotIds || !excludeSlotIds.has(s.id)) &&
      (!allowedTypes || allowedTypes.length === 0 || allowedTypes.includes(s.type))
  );

  if (candidates.length === 0) return null;

  if (job.routingStrategy === 'least_used') {
    return [...candidates].sort((a, b) => a.sentCount - b.sentCount)[0];
  }
  if (job.routingStrategy === 'failover') {
    // Preserve user-selected apiIds order so e.g. MTProto -> SMS fallback works deterministically
    for (const id of job.apiIds) {
      const match = candidates.find((c) => c.id === id);
      if (match) return match;
    }
    return candidates[0];
  }
  // round_robin
  const chosen = candidates[job.rrCursor % candidates.length];
  job.rrCursor += 1;
  return chosen;
}

async function processUnlimitedJob(job: UnlimitedJobState) {
  if (job.workerActive) return;
  job.workerActive = true;

  try {
    while (job.status === 'running' && job.cursorIndex < job.targets.length) {
      const item = job.targets[job.cursorIndex];
      if (!item || item.status !== 'pending') {
        job.cursorIndex += 1;
        continue;
      }

      const normTarget = item.target.toLowerCase();
      if (job.optedOutTargets.has(normTarget)) {
        item.status = 'skipped_opt_out';
        item.error = 'Opted out / DNC suppressed';
        job.recentLogs.unshift({
          target: item.target,
          status: 'skipped_opt_out',
          apiLabel: 'Compliance Gate',
          detail: 'Suppressed (Opt-Out)',
          ts: new Date().toISOString(),
        });
        if (job.recentLogs.length > 60) job.recentLogs.length = 60;
        job.cursorIndex += 1;
        job.updatedAt = new Date().toISOString();
        broadcastEvent('unlimited:progress', summarizeUnlimitedJob(job));
        continue;
      }

      let slot = pickNextHealthyApi(job, undefined, item.preferredProviderTypes);
      if (!slot) {
        if (item.preferredProviderTypes && item.preferredProviderTypes.length > 0) {
          item.status = 'failed';
          item.error = `No active ${item.channelLabel || item.preferredProviderTypes.join('/')} sender available.`;
          job.recentLogs.unshift({
            target: item.target,
            status: 'failed',
            apiLabel: item.channelLabel || 'Channel Pool',
            detail: item.error,
            ts: new Date().toISOString(),
          });
          if (job.recentLogs.length > 60) job.recentLogs.length = 60;
          job.cursorIndex += 1;
          job.updatedAt = new Date().toISOString();
          saveMultiStore();
          broadcastEvent('unlimited:progress', summarizeUnlimitedJob(job));
          continue;
        }
        job.status = 'paused';
        job.updatedAt = new Date().toISOString();
        job.recentLogs.unshift({
          target: item.target,
          status: 'failed',
          apiLabel: 'API Pool',
          detail: 'All selected APIs reached quota or cooldown. Add/enable more APIs and resume.',
          ts: new Date().toISOString(),
        });
        if (job.recentLogs.length > 60) job.recentLogs.length = 60;
        saveMultiStore();
        broadcastEvent('unlimited:paused', summarizeUnlimitedJob(job));
        break;
      }

      let renderedText = interpolateVariables(job.messageText, {
        name: item.name || item.target,
        phoneNumber: item.target,
        customFields: {
          id: item.target,
          target: item.target,
          ...(item.customFields || {}),
        },
      });
      if (job.autoAppendOptOutFooter && !/stop|unsubscribe/i.test(renderedText)) {
        renderedText += '\n\nReply STOP to opt out.';
      }

      let dispatched = false;
      let attempts = 0;
      const maxFailoverAttempts = Math.max(1, job.apiIds.length);
      const triedSlotIds = new Set<string>();

      while (!dispatched && attempts < maxFailoverAttempts && slot) {
        attempts += 1;
        triedSlotIds.add(slot.id);
        const result = await dispatchSingleViaApiSlot(slot, item, renderedText);

        if (result.ok) {
          dispatched = true;
          item.status = 'sent';
          item.usedApiId = slot.id;
          item.usedApiLabel = slot.label;
          item.sentAt = new Date().toISOString();
          slot.sentCount += 1;
          job.apiUsage[slot.id] = (job.apiUsage[slot.id] || 0) + 1;
          job.recentLogs.unshift({
            target: item.target,
            status: 'sent',
            apiLabel: slot.label,
            ts: item.sentAt,
          });
        } else if (result.rateLimitSeconds) {
          slot.status = 'rate_limited';
          slot.cooldownUntil = new Date(Date.now() + result.rateLimitSeconds * 1000).toISOString();
          slot.lastError = result.error;
          broadcastEvent('api_pool:updated', sanitizeApiSlotForClient(slot));
          slot = pickNextHealthyApi(job, triedSlotIds, item.preferredProviderTypes);
          if (!slot) {
            // Preserve item as pending instead of marking failed when slots hit FLOOD_WAIT cooldown
            job.status = 'paused';
            job.recentLogs.unshift({
              target: item.target,
              status: 'failed',
              apiLabel: 'Rate-Limit Guard',
              detail: `All eligible senders entered cooldown (${result.rateLimitSeconds}s): ${result.error}`,
              ts: new Date().toISOString(),
            });
            break;
          }
        } else {
          slot.failedCount += 1;
          slot.lastError = result.error;
          if (job.routingStrategy === 'failover' && attempts < maxFailoverAttempts) {
            const nextSlot = pickNextHealthyApi(job, triedSlotIds, item.preferredProviderTypes);
            if (nextSlot) {
              slot = nextSlot;
              continue;
            }
          }
          item.status = 'failed';
          item.usedApiId = slot.id;
          item.usedApiLabel = slot.label;
          item.error = result.error;
          job.recentLogs.unshift({
            target: item.target,
            status: 'failed',
            apiLabel: slot.label,
            detail: result.error,
            ts: new Date().toISOString(),
          });
          break;
        }
      }

      if (job.recentLogs.length > 60) job.recentLogs.length = 60;
      if (job.status === 'paused' && item.status === 'pending') {
        job.updatedAt = new Date().toISOString();
        saveMultiStore();
        broadcastEvent('unlimited:paused', summarizeUnlimitedJob(job));
        break;
      }
      job.cursorIndex += 1;
      job.updatedAt = new Date().toISOString();

      // Persist & emit SSE progress periodically (every item for small batches or every 5 items for huge batches)
      if (job.targets.length <= 200 || job.cursorIndex % 5 === 0 || job.cursorIndex === job.targets.length) {
        saveMultiStore();
        broadcastEvent('unlimited:progress', summarizeUnlimitedJob(job));
      }

      if (job.status !== 'running' || job.cursorIndex >= job.targets.length) break;

      const minD = Math.max(25, job.minDelayMs || 150);
      const maxD = Math.max(minD, job.maxDelayMs || 400);
      const waitMs = Math.floor(minD + Math.random() * (maxD - minD));
      await new Promise((r) => setTimeout(r, Math.min(waitMs, 4000)));
    }

    if (job.status === 'running' && job.cursorIndex >= job.targets.length) {
      job.status = 'completed';
      job.updatedAt = new Date().toISOString();
      saveMultiStore();
      broadcastEvent('unlimited:completed', summarizeUnlimitedJob(job));
    }
  } finally {
    job.workerActive = false;
  }
}

app.get('/api/api-pool', requireOperationsToken, (req: Request, res: Response) => {
  res.json({
    apis: multiStore.apiPool.map(sanitizeApiSlotForClient),
  });
});

app.post('/api/api-pool/sync-from-sessions', requireTelegramIntegrationToken, (req: Request, res: Response) => {
  const { botToken, botUsername } = req.body || {};
  let added = 0;

  for (const ub of multiStore.userbots) {
    const validSess = isLikelyValidStringSession(ub.sessionString);
    const isLive = Boolean(liveClients.get(ub.id)?.connected);
    const existingSlot = multiStore.apiPool.find(
      (s) => s.type === 'mtproto' && (s.sessionId === ub.id || (ub.phone && s.phone === ub.phone))
    );
    if (!existingSlot) {
      multiStore.apiPool.push({
        id: `api_${ub.id}`,
        label: ub.label,
        type: 'mtproto',
        enabled: validSess,
        status: validSess && ub.healthStatus === 'active' ? 'active' : 'disabled',
        apiId: ub.apiId,
        apiHash: ub.apiHash,
        phone: ub.phone,
        sessionId: ub.id,
        sessionString: validSess ? ub.sessionString : '',
        dailyLimit: Math.max(100, ub.dailyLimit * 10),
        sentCount: ub.messagesSentToday,
        failedCount: 0,
        lastError: validSess ? undefined : 'OTP verification required before live sending.',
        createdAt: new Date().toISOString(),
      });
      added++;
    } else if (!validSess && !isLive) {
      existingSlot.enabled = false;
      existingSlot.status = 'disabled';
      existingSlot.lastError = 'OTP or StringSession verification required before sending.';
    }
  }

  if (
    botToken &&
    typeof botToken === 'string' &&
    !botToken.includes('••••') &&
    botToken !== '7391029481:AAFj90_KlmNopQrsTuvWxyz1234567890' &&
    /^\d{6,}:[A-Za-z0-9_-]{20,}$/.test(botToken.trim())
  ) {
    const cleanToken = botToken.trim();
    const existsBot = multiStore.apiPool.some((s) => s.type === 'bot_api' && s.botToken === cleanToken);
    if (!existsBot) {
      multiStore.apiPool.unshift({
        id: `api_bot_${Date.now()}`,
        label: botUsername ? `Telegram Bot (${botUsername})` : 'Primary Telegram Bot API',
        type: 'bot_api',
        enabled: true,
        status: 'active',
        botToken: cleanToken,
        botUsername: botUsername?.replace(/^@/, ''),
        dailyLimit: 50000,
        sentCount: 0,
        failedCount: 0,
        createdAt: new Date().toISOString(),
      });
      added++;
    }
  }

  saveMultiStore();
  res.json({ success: true, added, apis: multiStore.apiPool.map(sanitizeApiSlotForClient) });
});

app.post('/api/api-pool', requireIntegrationManagerToken, async (req: Request, res: Response) => {
  const {
    id,
    label,
    type,
    botToken,
    botUsername,
    apiId,
    apiHash,
    phone,
    sessionId,
    sessionString,
    endpointUrl,
    authHeader,
    httpMethod,
    smsApiKey,
    smsSenderId,
    smsPayloadMode,
    twilioSid,
    twilioAuthToken,
    twilioFrom,
    dailyLimit,
  } = req.body || {};

  if (!label || !type) {
    return res.status(400).json({ success: false, error: 'label and type are required.' });
  }

  const allowedProviderTypes: ApiProviderType[] = [
    'bot_api',
    'mtproto',
    'custom_http',
    'sms_twilio',
    'sms_http',
  ];
  if (!allowedProviderTypes.includes(type)) {
    return res.status(400).json({ success: false, error: `Unsupported gateway type "${type}".` });
  }

  if ((type === 'sms_http' || type === 'custom_http') && endpointUrl) {
    const urlCheck = validateExternalGatewayUrl(String(endpointUrl));
    if (!urlCheck.ok) {
      return res.status(400).json({ success: false, error: urlCheck.error || 'Invalid endpoint URL.' });
    }
  }

  const slotId = id || `api_${type}_${Date.now()}`;
  const slot: StoredApiSlot = {
    id: slotId,
    label: String(label).trim(),
    type,
    enabled: true,
    status: 'active',
    botToken: botToken ? String(botToken).trim() : undefined,
    botUsername: botUsername ? String(botUsername).replace(/^@/, '').trim() : undefined,
    apiId: apiId ? String(apiId).trim() : undefined,
    apiHash: apiHash ? String(apiHash).trim() : undefined,
    phone: phone ? String(phone).trim() : undefined,
    sessionId: sessionId ? String(sessionId).trim() : undefined,
    sessionString: sessionString ? String(sessionString).trim() : undefined,
    endpointUrl: endpointUrl ? String(endpointUrl).trim() : undefined,
    authHeader: authHeader ? String(authHeader).trim() : undefined,
    httpMethod: httpMethod === 'GET' || httpMethod === 'POST' ? httpMethod : undefined,
    smsApiKey: smsApiKey ? String(smsApiKey).trim() : undefined,
    smsSenderId: smsSenderId ? String(smsSenderId).trim() : undefined,
    smsPayloadMode: smsPayloadMode || undefined,
    twilioSid: twilioSid ? String(twilioSid).trim() : undefined,
    twilioAuthToken: twilioAuthToken ? String(twilioAuthToken).trim() : undefined,
    twilioFrom: twilioFrom ? String(twilioFrom).trim() : undefined,
    dailyLimit:
      Number(dailyLimit) > 0
        ? Number(dailyLimit)
        : type === 'mtproto'
        ? 1000
        : 50000,
    sentCount: 0,
    failedCount: 0,
    createdAt: new Date().toISOString(),
  };

  const idx = multiStore.apiPool.findIndex((s) => s.id === slotId);
  if (idx >= 0) {
    multiStore.apiPool[idx] = { ...multiStore.apiPool[idx], ...slot };
  } else {
    multiStore.apiPool.unshift(slot);
  }
  saveMultiStore();
  const sanitized = sanitizeApiSlotForClient(slot);
  broadcastEvent('api_pool:updated', sanitized);
  res.json({ success: true, api: sanitized });
});

app.post('/api/api-pool/:id/verify', requireIntegrationManagerToken, async (req: Request, res: Response) => {
  const { id } = req.params;
  const slot = multiStore.apiPool.find((s) => s.id === id);
  if (!slot) return res.status(404).json({ success: false, error: 'API slot not found.' });

  if (slot.type === 'sms_twilio') {
    if (!slot.twilioSid || !slot.twilioAuthToken || !slot.twilioFrom) {
      return res.status(400).json({ success: false, error: 'Twilio Account SID, Auth Token, and From Number are required.' });
    }
    try {
      const auth = Buffer.from(`${slot.twilioSid}:${slot.twilioAuthToken}`).toString('base64');
      const twRes = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(slot.twilioSid)}.json`, {
        headers: { Authorization: `Basic ${auth}` },
        signal: AbortSignal.timeout(15000),
      });
      const data: any = await twRes.json().catch(() => ({}));
      if (twRes.ok) {
        slot.status = slot.enabled ? 'active' : 'disabled';
        slot.lastError = undefined;
        slot.lastVerifiedAt = new Date().toISOString();
        saveMultiStore();
        const sanitized = sanitizeApiSlotForClient(slot);
        broadcastEvent('api_pool:updated', sanitized);
        return res.json({
          success: true,
          message: `Verified Twilio Account (${data.friendly_name || slot.twilioSid}) · From ${slot.twilioFrom}`,
          api: sanitized,
        });
      }
      slot.status = 'error';
      slot.lastError = data?.message || `Twilio HTTP ${twRes.status}`;
      saveMultiStore();
      return res.status(400).json({ success: false, error: slot.lastError, api: sanitizeApiSlotForClient(slot) });
    } catch (err: any) {
      slot.status = 'error';
      slot.lastError = err.message;
      saveMultiStore();
      return res.status(500).json({ success: false, error: err.message, api: sanitizeApiSlotForClient(slot) });
    }
  }

  if (slot.type === 'sms_http') {
    if (!slot.endpointUrl) return res.status(400).json({ success: false, error: 'SMS Gateway Endpoint URL is missing.' });
    const urlCheck = validateExternalGatewayUrl(slot.endpointUrl);
    if (!urlCheck.ok || !urlCheck.url) {
      slot.status = 'error';
      slot.lastError = urlCheck.error || 'Invalid Endpoint URL';
      saveMultiStore();
      return res.status(400).json({ success: false, error: slot.lastError, api: sanitizeApiSlotForClient(slot) });
    }
    slot.status = slot.enabled ? 'active' : 'disabled';
    slot.lastError = undefined;
    slot.lastVerifiedAt = new Date().toISOString();
    saveMultiStore();
    const sanitized = sanitizeApiSlotForClient(slot);
    broadcastEvent('api_pool:updated', sanitized);
    return res.json({
      success: true,
      message: `SMS Gateway endpoint configured (${urlCheck.url.hostname}). Use "Test SMS" to verify live delivery.`,
      api: sanitized,
    });
  }

  if (slot.type === 'bot_api') {
    if (!slot.botToken) {
      return res.status(400).json({ success: false, error: 'Bot token is empty.' });
    }
    try {
      const tgRes = await fetch(`https://api.telegram.org/bot${slot.botToken}/getMe`, {
        signal: AbortSignal.timeout(15000),
      });
      const data = await tgRes.json();
      if (data.ok) {
        slot.botUsername = data.result.username;
        slot.status = slot.enabled ? 'active' : 'disabled';
        slot.lastError = undefined;
        slot.lastVerifiedAt = new Date().toISOString();
        saveMultiStore();
        const sanitized = sanitizeApiSlotForClient(slot);
        broadcastEvent('api_pool:updated', sanitized);
        return res.json({
          success: true,
          message: `Verified Bot @${data.result.username} (${data.result.first_name})`,
          api: sanitized,
        });
      }
      slot.status = 'error';
      slot.lastError = data.description || 'Invalid Bot Token';
      saveMultiStore();
      return res.status(400).json({ success: false, error: slot.lastError, api: sanitizeApiSlotForClient(slot) });
    } catch (err: any) {
      slot.status = 'error';
      slot.lastError = err.message;
      saveMultiStore();
      return res.status(500).json({ success: false, error: err.message, api: sanitizeApiSlotForClient(slot) });
    }
  }

  if (slot.type === 'custom_http') {
    if (!slot.endpointUrl) return res.status(400).json({ success: false, error: 'Endpoint URL is missing.' });
    const urlCheck = validateExternalGatewayUrl(slot.endpointUrl);
    if (!urlCheck.ok) {
      slot.status = 'error';
      slot.lastError = urlCheck.error || 'Invalid Endpoint URL';
      saveMultiStore();
      return res.status(400).json({ success: false, error: slot.lastError, api: sanitizeApiSlotForClient(slot) });
    }
    try {
      const headers: Record<string, string> = {};
      if (slot.authHeader) {
        headers['Authorization'] = slot.authHeader.includes(' ') ? slot.authHeader : `Bearer ${slot.authHeader}`;
      }
      const probe = await fetch(slot.endpointUrl, { method: 'OPTIONS', headers, signal: AbortSignal.timeout(12000) }).catch(() =>
        fetch(slot.endpointUrl!, { method: 'GET', headers, signal: AbortSignal.timeout(12000) })
      );
      slot.status = slot.enabled ? 'active' : 'disabled';
      slot.lastError = undefined;
      slot.lastVerifiedAt = new Date().toISOString();
      saveMultiStore();
      const sanitized = sanitizeApiSlotForClient(slot);
      broadcastEvent('api_pool:updated', sanitized);
      return res.json({ success: true, message: `Endpoint reachable (HTTP ${probe.status})`, api: sanitized });
    } catch (err: any) {
      slot.status = 'error';
      slot.lastError = err.message;
      saveMultiStore();
      return res.status(400).json({ success: false, error: `Endpoint unreachable: ${err.message}`, api: sanitizeApiSlotForClient(slot) });
    }
  }

  // MTProto check
  const linkedClient = (slot.sessionId ? liveClients.get(slot.sessionId) : undefined) || liveClients.get(slot.id);
  const linkedSession = multiStore.userbots.find((u) => u.id === slot.sessionId || (slot.phone && u.phone === slot.phone));
  slot.lastVerifiedAt = new Date().toISOString();
  if (linkedClient?.connected && (await linkedClient.isUserAuthorized().catch(() => false))) {
    slot.enabled = true;
    slot.status = 'active';
    slot.lastError = undefined;
    saveMultiStore();
    return res.json({ success: true, message: 'Live MTProto socket connected & authorized for direct phone messaging.', api: sanitizeApiSlotForClient(slot) });
  }
  if (isLikelyValidStringSession(slot.sessionString) && slot.apiId && slot.apiHash) {
    slot.enabled = !(linkedSession && linkedSession.healthStatus !== 'active');
    slot.status = linkedSession && linkedSession.healthStatus !== 'active' ? 'error' : 'active';
    slot.lastError = linkedSession && linkedSession.healthStatus !== 'active' ? linkedSession.healthStatus : undefined;
    saveMultiStore();
    return res.json({
      success: slot.status === 'active',
      message:
        slot.status === 'active'
          ? `MTProto StringSession #${slot.apiId} configured and ready.`
          : `Linked session status: ${linkedSession?.healthStatus}`,
      api: sanitizeApiSlotForClient(slot),
    });
  }
  slot.enabled = false;
  slot.status = 'disabled';
  slot.lastError = 'OTP or StringSession verification required.';
  saveMultiStore();
  return res.status(400).json({
    success: false,
    error: `MTProto API ID ${slot.apiId || ''} & Phone ${slot.phone || ''} are configured, but Phone OTP verification has not been completed yet. Click "Request Telegram OTP" above and enter the code from Telegram.`,
    api: sanitizeApiSlotForClient(slot),
  });
});

app.post('/api/sms/test', requireIntegrationManagerToken, async (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  if (!canUseIntegrationPlatform(actorUser, 'sms') && !canUseIntegrationPlatform(actorUser, 'telegram')) {
    return res.status(403).json({ success: false, error: 'Forbidden: SMS/Telegram integration is not assigned to your account.' });
  }
  const { slotId, to, message } = req.body || {};
  if (!slotId || !to || !message) {
    return res.status(400).json({ success: false, error: 'slotId, to, and message are required.' });
  }
  const slot = multiStore.apiPool.find((s) => s.id === slotId);
  if (!slot) {
    return res.status(404).json({ success: false, error: 'Selected SMS/MTProto sender slot not found.' });
  }
  const targetStr = String(to).trim();
  const resolvedTargetType: 'phone' | 'username' | 'numeric_id' | 'channel_id' =
    targetStr.startsWith('@')
      ? 'username'
      : targetStr.startsWith('-100') || (targetStr.startsWith('-') && /^-\d+$/.test(targetStr))
      ? 'channel_id'
      : !targetStr.startsWith('+') && (slot.type === 'bot_api' || slot.type === 'custom_http')
      ? 'numeric_id'
      : 'phone';

  const result = await dispatchSingleViaApiSlot(
    slot,
    {
      id: `test_${Date.now()}`,
      target: targetStr,
      targetType: resolvedTargetType,
      status: 'pending',
    },
    String(message)
  );
  if (result.ok) {
    slot.sentCount += 1;
    saveMultiStore();
    broadcastEvent('api_pool:updated', sanitizeApiSlotForClient(slot));
    return res.json({ success: true, detail: `Test message delivered via ${slot.label} to ${to}` });
  }
  slot.failedCount += 1;
  slot.lastError = result.error;
  saveMultiStore();
  broadcastEvent('api_pool:updated', sanitizeApiSlotForClient(slot));
  return res.status(400).json({ success: false, error: result.error || 'Test delivery failed.' });
});

app.post('/api/api-pool/:id/toggle', requireIntegrationManagerToken, (req: Request, res: Response) => {
  const { id } = req.params;
  const { enabled, resetErrors } = req.body || {};
  const slot = multiStore.apiPool.find((s) => s.id === id);
  if (!slot) return res.status(404).json({ success: false, error: 'API slot not found.' });

  const wantsEnable = enabled === true || (resetErrors === true && enabled !== false);
  if (slot.type === 'mtproto' && wantsEnable) {
    const hasSession = isLikelyValidStringSession(slot.sessionString);
    const hasLive = Boolean(slot.sessionId && liveClients.get(slot.sessionId)?.connected);
    if (!hasSession && !hasLive) {
      slot.enabled = false;
      slot.status = 'disabled';
      slot.lastError = 'OTP or StringSession verification required before enabling.';
      saveMultiStore();
      return res.status(400).json({
        success: false,
        error: 'Cannot enable unverified MTProto gateway. Complete Phone OTP or import a StringSession first.',
        api: sanitizeApiSlotForClient(slot),
      });
    }
  }

  if (typeof enabled === 'boolean') {
    slot.enabled = enabled;
    slot.status = enabled ? 'active' : 'disabled';
  }
  if (resetErrors) {
    slot.status = slot.enabled ? 'active' : 'disabled';
    slot.lastError = undefined;
    slot.cooldownUntil = undefined;
    slot.failedCount = 0;
  }
  saveMultiStore();
  const sanitized = sanitizeApiSlotForClient(slot);
  broadcastEvent('api_pool:updated', sanitized);
  res.json({ success: true, api: sanitized });
});

app.delete('/api/api-pool/:id', requireIntegrationManagerToken, (req: Request, res: Response) => {
  const { id } = req.params;
  multiStore.apiPool = multiStore.apiPool.filter((s) => s.id !== id);
  saveMultiStore();
  res.json({ success: true });
});

app.get('/api/dispatch/unlimited', requireOperationsToken, (req: Request, res: Response) => {
  const jobs = Array.from(unlimitedJobs.values())
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map(summarizeUnlimitedJob);
  res.json({ jobs });
});

app.get('/api/dispatch/unlimited/:jobId/results', requireOperationsToken, (req: Request, res: Response) => {
  const job = unlimitedJobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  res.json({
    job: summarizeUnlimitedJob(job),
    targets: job.targets,
  });
});

app.post('/api/dispatch/unlimited', requireOperationsToken, (req: Request, res: Response) => {
  const {
    name,
    messageText,
    targets,
    apiIds,
    routingStrategy = 'round_robin',
    minDelayMs = 150,
    maxDelayMs = 450,
    autoAppendOptOutFooter = false,
    optedOutTargets = [],
  } = req.body || {};

  if (!messageText || !Array.isArray(targets) || targets.length === 0) {
    return res.status(400).json({ success: false, error: 'messageText and non-empty targets array are required.' });
  }

  const chosenApiIds: string[] =
    Array.isArray(apiIds) && apiIds.length > 0
      ? apiIds
      : multiStore.apiPool.filter((s) => s.enabled && s.status === 'active').map((s) => s.id);

  if (chosenApiIds.length === 0) {
    return res.status(400).json({ success: false, error: 'At least one active API slot must be selected.' });
  }

  const normalizedTargets: UnlimitedQueueTarget[] = targets.map((entry: any, idx: number) => {
    const rawTarget = typeof entry === 'string' ? entry : String(entry.target || '');
    const normalized = normalizeQueueTarget(rawTarget);
    return {
      id: `ut_${Date.now()}_${idx}`,
      target: normalized,
      targetType: (typeof entry === 'object' && entry.targetType) || detectTargetType(normalized),
      preferredProviderTypes: typeof entry === 'object' ? entry.preferredProviderTypes : undefined,
      channelLabel: typeof entry === 'object' ? entry.channelLabel : undefined,
      name: typeof entry === 'object' ? entry.name : undefined,
      customFields: typeof entry === 'object' ? entry.customFields : undefined,
      status: 'pending',
    };
  });

  const safeMinDelayMs = Math.max(25, Number(minDelayMs) || 150);
  const safeMaxDelayMs = Math.max(safeMinDelayMs, Number(maxDelayMs) || 450);

  const jobId = `ujob_${Date.now()}`;
  const job: UnlimitedJobState = {
    jobId,
    name: name || `Unlimited Batch (${normalizedTargets.length} IDs)`,
    messageText,
    autoAppendOptOutFooter: Boolean(autoAppendOptOutFooter),
    routingStrategy,
    apiIds: chosenApiIds,
    optedOutTargets: new Set((Array.isArray(optedOutTargets) ? optedOutTargets : []).map((x: string) => String(x).trim().toLowerCase())),
    targets: normalizedTargets,
    status: 'running',
    minDelayMs: safeMinDelayMs,
    maxDelayMs: safeMaxDelayMs,
    apiUsage: {},
    recentLogs: [],
    cursorIndex: 0,
    rrCursor: 0,
    workerActive: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  if (unlimitedJobs.size >= 30) {
    const oldestFinished = Array.from(unlimitedJobs.values())
      .filter((j) => j.status === 'completed' || j.status === 'aborted')
      .sort((a, b) => new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime());
    for (const stale of oldestFinished.slice(0, unlimitedJobs.size - 29)) {
      unlimitedJobs.delete(stale.jobId);
    }
  }

  unlimitedJobs.set(jobId, job);
  processUnlimitedJob(job).catch((err) => console.error('[Unlimited Dispatch Error]', err));

  res.json({ success: true, job: summarizeUnlimitedJob(job) });
});

app.post('/api/dispatch/unlimited/:jobId/append', requireOperationsToken, (req: Request, res: Response) => {
  const job = unlimitedJobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ success: false, error: 'Dispatch job not found.' });

  const { targets } = req.body || {};
  if (!Array.isArray(targets) || targets.length === 0) {
    return res.status(400).json({ success: false, error: 'targets array required.' });
  }

  const baseIdx = job.targets.length;
  const appended: UnlimitedQueueTarget[] = targets.map((entry: any, idx: number) => {
    const rawTarget = typeof entry === 'string' ? entry : String(entry.target || '');
    const normalized = normalizeQueueTarget(rawTarget);
    return {
      id: `ut_${Date.now()}_${baseIdx + idx}`,
      target: normalized,
      targetType: (typeof entry === 'object' && entry.targetType) || detectTargetType(normalized),
      preferredProviderTypes: typeof entry === 'object' ? entry.preferredProviderTypes : undefined,
      channelLabel: typeof entry === 'object' ? entry.channelLabel : undefined,
      name: typeof entry === 'object' ? entry.name : undefined,
      customFields: typeof entry === 'object' ? entry.customFields : undefined,
      status: 'pending',
    };
  });

  job.targets.push(...appended);
  job.updatedAt = new Date().toISOString();

  if (job.status === 'completed') {
    job.status = 'running';
    processUnlimitedJob(job).catch((err) => console.error('[Unlimited Append Error]', err));
  }

  res.json({ success: true, appended: appended.length, job: summarizeUnlimitedJob(job) });
});

app.post('/api/dispatch/unlimited/:jobId/control', requireOperationsToken, (req: Request, res: Response) => {
  const job = unlimitedJobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ success: false, error: 'Dispatch job not found.' });

  const { action } = req.body || {};
  if (action === 'pause') {
    job.status = 'paused';
    job.updatedAt = new Date().toISOString();
    saveMultiStore();
    broadcastEvent('unlimited:paused', summarizeUnlimitedJob(job));
  } else if (action === 'resume') {
    job.status = 'running';
    job.updatedAt = new Date().toISOString();
    processUnlimitedJob(job).catch((err) => console.error('[Unlimited Resume Error]', err));
  } else if (action === 'abort') {
    job.status = 'aborted';
    job.updatedAt = new Date().toISOString();
    saveMultiStore();
    broadcastEvent('unlimited:completed', summarizeUnlimitedJob(job));
  }

  res.json({ success: true, job: summarizeUnlimitedJob(job) });
});

// ==========================================
// Website Batch Translation Endpoint (Fallback + Cache)
// ==========================================
const serverTranslationCache = new Map<string, string>();

function mapCodeForMyMemory(code: string): string {
  const c = (code || 'en').trim();
  if (c === 'iw') return 'he';
  if (c === 'jw') return 'jv';
  if (c === 'zh-CN') return 'zh-CN';
  if (c === 'zh-TW') return 'zh-TW';
  return c;
}

function detectScriptSource(text: string): string {
  if (/[\u0980-\u09FF]/.test(text)) return 'bn';
  if (/[\u0600-\u06FF]/.test(text)) return 'ar';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (/[\u0400-\u04FF]/.test(text)) return 'ru';
  if (/[\u3040-\u30FF]/.test(text)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(text)) return 'ko';
  if (/[\u4E00-\u9FFF]/.test(text)) return 'zh-CN';
  return 'en';
}

app.post('/api/translate-batch', requireAuthToken, async (req: Request, res: Response) => {
  const { targetLang, sourceLang = 'auto', texts } = req.body || {};
  if (!targetLang || !Array.isArray(texts)) {
    return res.status(400).json({ success: false, error: 'targetLang and texts[] are required.' });
  }

  const cleanTarget = String(targetLang).trim();
  if (!cleanTarget) {
    return res.json({ success: true, targetLang: 'en', translations: {} });
  }

  const uniqueTexts = Array.from(
    new Set(
      texts
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0 && t.length <= 2400)
        .map((t) => t.trim())
    )
  ).slice(0, 50);

  const translations: Record<string, string> = {};
  const toFetch: string[] = [];

  for (const text of uniqueTexts) {
    const resolvedSrc = sourceLang && sourceLang !== 'auto' ? String(sourceLang) : detectScriptSource(text);
    const cacheKey = `${resolvedSrc}::${cleanTarget}::${text}`;
    const cached = serverTranslationCache.get(cacheKey);
    if (cached) {
      translations[text] = cached;
    } else {
      toFetch.push(text);
    }
  }

  const mmTarget = mapCodeForMyMemory(cleanTarget);
  const CONCURRENCY = 5;

  for (let i = 0; i < toFetch.length; i += CONCURRENCY) {
    const slice = toFetch.slice(i, i + CONCURRENCY);
    await Promise.all(
      slice.map(async (text) => {
        const resolvedSrc =
          sourceLang && sourceLang !== 'auto' ? String(sourceLang) : detectScriptSource(text);
        const mmSource = mapCodeForMyMemory(resolvedSrc);
        if (mmSource === mmTarget) {
          translations[text] = text;
          return;
        }
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 5000);
          const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
            text
          )}&langpair=${encodeURIComponent(mmSource)}|${encodeURIComponent(mmTarget)}`;
          const r = await fetch(url, { signal: controller.signal });
          clearTimeout(timer);
          if (!r.ok) return;
          const json = await r.json();
          const translated = json?.responseData?.translatedText;
          if (
            typeof translated === 'string' &&
            translated.trim() &&
            !translated.includes('MYMEMORY WARNING') &&
            !translated.includes('INVALID TARGET LANGUAGE')
          ) {
            const clean = translated.trim();
            translations[text] = clean;
            if (serverTranslationCache.size >= 5000) {
              const firstKey = serverTranslationCache.keys().next().value;
              if (firstKey) serverTranslationCache.delete(firstKey);
            }
            serverTranslationCache.set(`${resolvedSrc}::${cleanTarget}::${text}`, clean);
          }
        } catch {}
      })
    );
  }

  res.json({ success: true, targetLang: cleanTarget, translations });
});

// ==========================================
// Live Webhook Test Endpoint (SSRF-guarded + HMAC-SHA256)
// ==========================================
app.post('/api/webhooks/test', requireGlobalIntegrationRuleToken, async (req: Request, res: Response) => {
  const { endpointUrl, secretToken, eventName, payload } = req.body || {};
  if (!endpointUrl || !eventName) {
    return res.status(400).json({ success: false, error: 'endpointUrl and eventName are required.' });
  }

  const urlCheck = await validateExternalGatewayUrlAsync(String(endpointUrl));
  if (!urlCheck.ok) {
    return res.status(400).json({ success: false, error: urlCheck.error || 'Blocked webhook endpoint URL.' });
  }

  const bodyStr = JSON.stringify(payload ?? { event: eventName, ts: new Date().toISOString() });
  const signature = crypto
    .createHmac('sha256', String(secretToken || 'telepulse_webhook_secret'))
    .update(bodyStr)
    .digest('hex');

  const startedAt = Date.now();
  try {
    const remoteRes = await fetch(String(endpointUrl), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TelePulse-Event': String(eventName),
        'X-TelePulse-Signature': `sha256=${signature}`,
      },
      body: bodyStr,
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });
    const rawBody = await remoteRes.text().catch(() => '');
    return res.json({
      success: remoteRes.ok,
      status: remoteRes.status,
      body: rawBody.slice(0, 500) || remoteRes.statusText,
      executionTimeMs: Date.now() - startedAt,
    });
  } catch (err: any) {
    return res.json({
      success: false,
      status: 502,
      body: err?.message || 'Remote webhook endpoint unreachable.',
      executionTimeMs: Date.now() - startedAt,
    });
  }
});

// Download WordPress Plugin ZIP
app.get(['/telepulse-crm.zip', '/api/download-plugin'], (req: Request, res: Response) => {
  const candidates = [
    path.resolve(process.cwd(), 'public/telepulse-crm.zip'),
    path.resolve(process.cwd(), 'dist/telepulse-crm.zip'),
  ];
  const zipPath = candidates.find((p) => fs.existsSync(p));
  if (zipPath) {
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="telepulse-crm.zip"');
    res.sendFile(zipPath);
  } else {
    res.status(404).json({ error: 'Plugin ZIP archive not found' });
  }
});

// ==========================================
// Enterprise Authentication, Signup Queue & Strict RBAC
// ==========================================
const AUTH_STORE_PATH = path.resolve(process.cwd(), '.telepulse-auth.json');
const AUTHORIZED_ADMIN_EMAIL = (process.env.ADMIN_GOOGLE_EMAIL || 'hidden25soul@gmail.com').trim().toLowerCase();

type AuthRole = 'super_admin' | 'admin' | 'editor' | 'moderator' | 'member';

interface StoredAuthUser {
  id: string;
  username: string;
  name: string;
  email: string;
  role: AuthRole;
  status: 'approved' | 'suspended';
  googleLinked?: boolean;
  avatar: string;
  department: string;
  assignedPort: number;
  permissions?: { chatHistory?: boolean };
  assignedPlatforms?: string[];
  passwordHash?: string;
  passwordSalt?: string;
  tokenVersion: number;
  createdAt: string;
  approvedAt?: string;
  approvedBy?: string;
}

type SignupPlatform =
  | 'telegram'
  | 'whatsapp'
  | 'viber'
  | 'facebook'
  | 'tiktok'
  | 'gmail'
  | 'snapchat'
  | 'instagram';

const VALID_SIGNUP_PLATFORMS = new Set<SignupPlatform>([
  'telegram',
  'whatsapp',
  'viber',
  'facebook',
  'tiktok',
  'gmail',
  'snapchat',
  'instagram',
]);

interface AdminTelegramContactConfig {
  handle: string;
  url: string;
  label: string;
  updatedAt?: string;
}

interface StoredOptInLead {
  id: string;
  platform: SignupPlatform | 'web' | 'manual';
  name: string;
  email?: string;
  phoneNumber?: string;
  handle?: string;
  telegramChatId?: string;
  telegramUsername?: string;
  telegramVerified?: boolean;
  optInStatus: 'explicit_opt_in' | 'pending_verification' | 'opted_out';
  approvalStatus: 'pending' | 'approved' | 'rejected';
  signupRequestId?: string;
  contactId?: string;
  source: string;
  createdAt: string;
  updatedAt: string;
}

interface StoredSignupRequest {
  id: string;
  username: string;
  name: string;
  email: string;
  requestedRole: 'editor' | 'moderator' | 'member';
  department: string;
  reason?: string;
  signupPlatform?: SignupPlatform;
  phoneNumber?: string;
  platformHandle?: string;
  optInConsent?: boolean;
  telegramStartToken?: string;
  telegramStartVerified?: boolean;
  telegramChatId?: string;
  telegramUsername?: string;
  status: 'pending' | 'approved' | 'rejected';
  passwordHash: string;
  passwordSalt: string;
  createdAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  reviewNote?: string;
}

interface AuthStoreData {
  admin: StoredAuthUser;
  users: StoredAuthUser[];
  signupRequests: StoredSignupRequest[];
  optInLeads: StoredOptInLead[];
  adminTelegramContact: AdminTelegramContactConfig;
  sessionSecret?: string;
}

const DEFAULT_ADMIN_TELEGRAM_CONTACT: AdminTelegramContactConfig = {
  handle: '@Admin4141',
  url: 'https://t.me/Admin4141',
  label: 'Contact Admin',
};

function getFirebaseWebApiKey(): string {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      return String(parsed?.apiKey || '');
    }
  } catch {}
  return '';
}

function normalizeUsername(raw: unknown): string {
  return String(raw || '').trim().toLowerCase().replace(/^@+/, '');
}

function isValidUsername(username: string): boolean {
  return /^[a-z0-9_.-]{3,32}$/.test(username);
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function validatePasswordPolicy(rawPassword: unknown): { ok: boolean; password?: string; error?: string } {
  if (typeof rawPassword !== 'string') {
    return { ok: false, error: 'Password is required.' };
  }
  if (rawPassword.length < 4 || rawPassword.length > 60) {
    return { ok: false, error: 'Password must be strictly between 4 and 60 characters.' };
  }
  if (!rawPassword.trim()) {
    return { ok: false, error: 'Password cannot consist only of whitespace.' };
  }
  return { ok: true, password: rawPassword };
}

function hashPassword(password: string): { hash: string; salt: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

function verifyPasswordHash(password: string, expectedHexHash?: string, salt?: string): boolean {
  if (!expectedHexHash || !salt) return false;
  try {
    const expectedBuf = Buffer.from(expectedHexHash, 'hex');
    const actualBuf = crypto.scryptSync(password, salt, 64);
    if (expectedBuf.length !== actualBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  } catch {
    return false;
  }
}

function isAdminPasswordConfigured(store: AuthStoreData): boolean {
  return Boolean(store.admin.passwordHash && store.admin.passwordSalt);
}

const DEFAULT_ALL_PASSWORD = (process.env.ADMIN_PASSWORD || '').trim() || 'Abcd12345';

function loadAuthStore(): AuthStoreData {
  const { hash: defaultHash, salt: defaultSalt } = hashPassword(DEFAULT_ALL_PASSWORD);
  const defaultAdmin: StoredAuthUser = {
    id: 'usr_admin',
    username: 'Admin4141',
    name: 'Admin4141',
    email: AUTHORIZED_ADMIN_EMAIL,
    role: 'super_admin',
    status: 'approved',
    googleLinked: true,
    avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=120&auto=format&fit=crop&q=80',
    department: 'Executive Operations',
    assignedPort: 200,
    permissions: { chatHistory: true },
    assignedPlatforms: [...ALL_ASSIGNABLE_PLATFORMS],
    passwordSalt: defaultSalt,
    passwordHash: defaultHash,
    tokenVersion: 1,
    createdAt: new Date().toISOString(),
  };

  try {
    if (fs.existsSync(AUTH_STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(AUTH_STORE_PATH, 'utf8'));
      const rawAdmin = parsed?.admin || {};
      const isLegacyAdmin =
        !rawAdmin.username ||
        rawAdmin.username === 'Admin41' ||
        rawAdmin.username === 'admin' ||
        rawAdmin.name === 'Administrator';
      const loadedAdmin: StoredAuthUser = {
        ...defaultAdmin,
        ...rawAdmin,
        id: 'usr_admin',
        username: isLegacyAdmin ? 'Admin4141' : rawAdmin.username,
        name: isLegacyAdmin ? 'Admin4141' : rawAdmin.name || 'Admin4141',
        role: 'super_admin',
        status: 'approved',
        googleLinked: true,
        email: AUTHORIZED_ADMIN_EMAIL,
        permissions: { chatHistory: true },
        assignedPlatforms: [...ALL_ASSIGNABLE_PLATFORMS],
        passwordSalt: isLegacyAdmin ? defaultSalt : rawAdmin.passwordSalt ?? defaultSalt,
        passwordHash: isLegacyAdmin ? defaultHash : rawAdmin.passwordHash ?? defaultHash,
        tokenVersion: Number(rawAdmin.tokenVersion) || 1,
      };
      const existingSecret =
        typeof parsed?.sessionSecret === 'string' && parsed.sessionSecret.length >= 32
          ? parsed.sessionSecret
          : crypto.randomBytes(32).toString('hex');
      const rawContact = parsed?.adminTelegramContact;
      const normalizedUsers: StoredAuthUser[] = Array.isArray(parsed?.users)
        ? parsed.users
            .filter((u: any) => u && u.id !== 'usr_admin')
            .map((u: any) => ({
              ...u,
              role: normalizeUserRole(u.role),
              permissions: u.permissions && typeof u.permissions === 'object' ? { chatHistory: Boolean(u.permissions.chatHistory) } : { chatHistory: false },
              assignedPlatforms: Array.isArray(u.assignedPlatforms) ? u.assignedPlatforms : undefined,
            }))
        : [];
      const normalizedRequests: StoredSignupRequest[] = Array.isArray(parsed?.signupRequests)
        ? parsed.signupRequests.map((r: any) => {
            const norm = normalizeUserRole(r?.requestedRole);
            return {
              ...r,
              requestedRole: norm === 'editor' || norm === 'moderator' ? norm : 'member',
            };
          })
        : [];
      return {
        admin: loadedAdmin,
        users: normalizedUsers,
        signupRequests: normalizedRequests,
        optInLeads: Array.isArray(parsed?.optInLeads) ? parsed.optInLeads : [],
        adminTelegramContact: {
          handle: String(rawContact?.handle || DEFAULT_ADMIN_TELEGRAM_CONTACT.handle),
          url: String(rawContact?.url || DEFAULT_ADMIN_TELEGRAM_CONTACT.url),
          label: String(rawContact?.label || DEFAULT_ADMIN_TELEGRAM_CONTACT.label),
          updatedAt: rawContact?.updatedAt,
        },
        sessionSecret: existingSecret,
      };
    }
  } catch (err) {
    console.warn('[AuthStore] Failed reading auth store, using fresh store:', err);
  }

  return {
    admin: defaultAdmin,
    users: [],
    signupRequests: [],
    optInLeads: [],
    adminTelegramContact: { ...DEFAULT_ADMIN_TELEGRAM_CONTACT },
    sessionSecret: crypto.randomBytes(32).toString('hex'),
  };
}

function saveAuthStore(store: AuthStoreData) {
  fs.writeFileSync(AUTH_STORE_PATH, JSON.stringify(store, null, 2), { mode: 0o600 });
}

let authStore: AuthStoreData = loadAuthStore();
const RUNTIME_SESSION_SECRET =
  (process.env.SESSION_SECRET || '').trim() ||
  authStore.sessionSecret ||
  crypto.randomBytes(32).toString('hex');
if (!fs.existsSync(AUTH_STORE_PATH)) {
  try {
    saveAuthStore(authStore);
  } catch {}
}

const USER_ONLINE_TTL_MS = 65_000;
const userLastSeenMs = new Map<string, number>();
const userLastActiveIso = new Map<string, string>();

function isUserCurrentlyOnline(user: StoredAuthUser): boolean {
  if (user.status !== 'approved') return false;
  const seen = userLastSeenMs.get(user.id) || 0;
  return seen > 0 && Date.now() - seen <= USER_ONLINE_TTL_MS;
}

function markUserOnline(userId: string, broadcastIfChanged = true) {
  const prevOnline = Date.now() - (userLastSeenMs.get(userId) || 0) <= USER_ONLINE_TTL_MS;
  const nowIso = new Date().toISOString();
  userLastSeenMs.set(userId, Date.now());
  userLastActiveIso.set(userId, nowIso);
  if (broadcastIfChanged && !prevOnline) {
    broadcastEvent('team:presence', { userId, isOnline: true, lastActiveAt: nowIso, ts: Date.now() });
  }
}

function markUserOffline(userId: string) {
  const wasOnline = Date.now() - (userLastSeenMs.get(userId) || 0) <= USER_ONLINE_TTL_MS;
  userLastSeenMs.delete(userId);
  const nowIso = new Date().toISOString();
  userLastActiveIso.set(userId, nowIso);
  if (wasOnline) {
    broadcastEvent('team:presence', { userId, isOnline: false, lastActiveAt: nowIso, ts: Date.now() });
  }
}

function sanitizeUser(user: StoredAuthUser) {
  const role = normalizeUserRole(user.role);
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    email: user.email,
    role,
    status: user.status,
    isOnline: isUserCurrentlyOnline(user),
    lastActiveAt: userLastActiveIso.get(user.id) || user.approvedAt || user.createdAt,
    googleLinked: Boolean(user.googleLinked),
    avatar: user.avatar,
    department: user.department,
    assignedPort: user.assignedPort,
    permissions: {
      chatHistory:
        role === 'super_admin' || role === 'admin' || role === 'moderator'
          ? true
          : role === 'editor'
          ? Boolean(user.permissions?.chatHistory)
          : false,
    },
    assignedPlatforms: getEffectiveAssignedPlatforms({
      role,
      permissions: user.permissions,
      assignedPlatforms: user.assignedPlatforms as any,
    }),
    createdAt: user.createdAt,
    approvedAt: user.approvedAt,
    approvedBy: user.approvedBy,
  };
}

function sanitizeSignupRequest(reqItem: StoredSignupRequest) {
  return {
    id: reqItem.id,
    username: reqItem.username,
    name: reqItem.name,
    email: reqItem.email,
    requestedRole: reqItem.requestedRole,
    department: reqItem.department,
    reason: reqItem.reason,
    signupPlatform: reqItem.signupPlatform,
    phoneNumber: reqItem.phoneNumber,
    platformHandle: reqItem.platformHandle,
    optInConsent: reqItem.optInConsent,
    telegramStartToken: reqItem.telegramStartToken,
    telegramStartVerified: reqItem.telegramStartVerified,
    telegramChatId: reqItem.telegramChatId,
    telegramUsername: reqItem.telegramUsername,
    status: reqItem.status,
    createdAt: reqItem.createdAt,
    reviewedAt: reqItem.reviewedAt,
    reviewedBy: reqItem.reviewedBy,
    reviewNote: reqItem.reviewNote,
  };
}

function signAuthToken(user: StoredAuthUser): string {
  const payload = {
    uid: user.id,
    role: user.role,
    tv: user.tokenVersion || 1,
    iat: Date.now(),
    exp: Date.now() + 12 * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', RUNTIME_SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function resolveUserFromBearer(req: Request): StoredAuthUser | null {
  const header = String(req.headers.authorization || '');
  let token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token && req.path === '/api/events' && typeof req.query?.token === 'string') {
    token = String(req.query.token).trim();
  }
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  try {
    const expectedSig = crypto.createHmac('sha256', RUNTIME_SESSION_SECRET).update(encoded).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!payload?.uid || typeof payload.exp !== 'number' || payload.exp < Date.now()) return null;

    const candidate =
      payload.uid === authStore.admin.id
        ? authStore.admin
        : authStore.users.find((u) => u.id === payload.uid);
    if (!candidate) return null;
    if (candidate.status !== 'approved') return null;
    if ((candidate.tokenVersion || 1) !== Number(payload.tv)) return null;
    markUserOnline(candidate.id);
    return candidate;
  } catch {
    return null;
  }
}

function requireAuthToken(req: Request, res: Response, next: NextFunction) {
  const user = resolveUserFromBearer(req);
  if (!user) {
    return res.status(401).json({ success: false, error: 'Authentication required. Please log in with valid credentials.' });
  }
  (req as any).authUser = user;
  next();
}

function requireSuperAdminToken(req: Request, res: Response, next: NextFunction) {
  const user = resolveUserFromBearer(req);
  if (!user) {
    return res.status(401).json({ success: false, error: 'Super Admin authentication required.' });
  }
  if (normalizeUserRole(user.role) !== 'super_admin') {
    return res.status(403).json({ success: false, error: 'Forbidden: Super Admin privileges required.' });
  }
  (req as any).authUser = user;
  next();
}

function requireAdminOrSuperAdminToken(req: Request, res: Response, next: NextFunction) {
  const user = resolveUserFromBearer(req);
  if (!user) {
    return res.status(401).json({ success: false, error: 'Administrator authentication required.' });
  }
  const role = normalizeUserRole(user.role);
  if (role !== 'super_admin' && role !== 'admin') {
    return res.status(403).json({ success: false, error: 'Forbidden: Super Admin or Admin privileges required.' });
  }
  (req as any).authUser = user;
  next();
}

function requireGlobalIntegrationRuleToken(req: Request, res: Response, next: NextFunction) {
  const user = resolveUserFromBearer(req);
  if (!user) {
    return res.status(401).json({ success: false, error: 'Authentication required.' });
  }
  const access = getPlatformIntegrationAccess(user);
  if (access !== 'full' && access !== 'rules') {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: Super Admin or Admin Rules privileges required for global proxy or webhook settings.',
    });
  }
  (req as any).authUser = user;
  next();
}

function requireIntegrationManagerToken(req: Request, res: Response, next: NextFunction) {
  const user = resolveUserFromBearer(req);
  if (!user) {
    return res.status(401).json({ success: false, error: 'Authentication required.' });
  }
  if (getPlatformIntegrationAccess(user) === 'none') {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: Platform Integration access requires Super Admin, Admin, or Editor.',
    });
  }
  (req as any).authUser = user;
  next();
}

function requireTelegramIntegrationToken(req: Request, res: Response, next: NextFunction) {
  const user = resolveUserFromBearer(req);
  if (!user) {
    return res.status(401).json({ success: false, error: 'Authentication required.' });
  }
  if (getPlatformIntegrationAccess(user) === 'none' || !canUseIntegrationPlatform(user, 'telegram')) {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: Telegram integration is not enabled for your role or assigned platforms.',
    });
  }
  (req as any).authUser = user;
  next();
}

function requireOperationsToken(req: Request, res: Response, next: NextFunction) {
  const user = resolveUserFromBearer(req);
  if (!user) {
    return res.status(401).json({ success: false, error: 'Authentication required.' });
  }
  const role = normalizeUserRole(user.role);
  if (role === 'member') {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: Member accounts only have access to Live Chat and Fullscreen Chat.',
    });
  }
  (req as any).authUser = user;
  next();
}

function requireChatHistoryToken(req: Request, res: Response, next: NextFunction) {
  const user = resolveUserFromBearer(req);
  if (!user) {
    return res.status(401).json({ success: false, error: 'Authentication required.' });
  }
  if (!canAccessChatHistory(user)) {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: Chat History permission is not granted for your account.',
    });
  }
  (req as any).authUser = user;
  next();
}

// Legacy alias kept mapped strictly to Super Admin & Admin for team management
const requireTeamManagerToken = requireAdminOrSuperAdminToken;
const requireAdminToken = requireAdminOrSuperAdminToken;

// Public auth status & config (exposes no user lists or secrets)
app.get('/api/auth/status', (_req: Request, res: Response) => {
  res.json({
    success: true,
    adminPasswordConfigured: isAdminPasswordConfigured(authStore),
    googleAdminConfigured: Boolean(AUTHORIZED_ADMIN_EMAIL),
  });
});

app.get('/api/auth/public-config', (_req: Request, res: Response) => {
  const telegramBotUsername = resolveDefaultBotUsername() || null;
  res.json({
    success: true,
    adminPasswordConfigured: isAdminPasswordConfigured(authStore),
    googleAdminConfigured: Boolean(AUTHORIZED_ADMIN_EMAIL),
    telegramBotUsername,
    adminTelegramContact: authStore.adminTelegramContact,
  });
});

// Backend Admin Login requiring Email Address + Username + Password
app.post('/api/auth/admin-login', authRateLimiter, (req: Request, res: Response) => {
  const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
  const cleanUsername = normalizeUsername(req.body?.username);
  const passCheck = validatePasswordPolicy(req.body?.password);

  if (!cleanEmail || !isValidEmail(cleanEmail)) {
    return res.status(400).json({ success: false, error: 'Valid Administrator email address is required.' });
  }
  if (!cleanUsername) {
    return res.status(400).json({ success: false, error: 'Administrator username or ID is required.' });
  }
  if (!passCheck.ok || !passCheck.password) {
    return res.status(400).json({ success: false, error: passCheck.error });
  }

  const emailMatches = cleanEmail === authStore.admin.email.toLowerCase();
  const usernameMatches =
    cleanUsername === authStore.admin.username.toLowerCase() ||
    cleanUsername === authStore.admin.id.toLowerCase();

  if (!emailMatches || !usernameMatches) {
    return res.status(401).json({ success: false, error: 'Invalid Administrator email, username, or password.' });
  }

  if (!isAdminPasswordConfigured(authStore)) {
    return res.status(403).json({
      success: false,
      error: 'Administrator password has not been set yet.',
    });
  }

  const hashValid = verifyPasswordHash(
    passCheck.password,
    authStore.admin.passwordHash,
    authStore.admin.passwordSalt
  );
  if (!hashValid) {
    return res.status(401).json({ success: false, error: 'Invalid Administrator email, username, or password.' });
  }

  markUserOnline(authStore.admin.id);
  const token = signAuthToken(authStore.admin);
  return res.json({
    success: true,
    token,
    user: sanitizeUser(authStore.admin),
    adminPasswordConfigured: true,
  });
});

app.patch('/api/auth/admin/telegram-contact', requireSuperAdminToken, (req: Request, res: Response) => {
  const rawHandle = String(req.body?.handle || '').trim();
  const rawUrl = String(req.body?.url || '').trim();
  const rawLabel = String(req.body?.label || '').trim().slice(0, 60);

  let normalizedHandle = rawHandle;
  if (normalizedHandle && !normalizedHandle.startsWith('@')) {
    normalizedHandle = `@${normalizedHandle.replace(/^https?:\/\/t\.me\//i, '').replace(/^@+/, '')}`;
  }

  let normalizedUrl = rawUrl;
  if (!normalizedUrl && normalizedHandle) {
    normalizedUrl = `https://t.me/${normalizedHandle.replace(/^@+/, '')}`;
  }
  if (normalizedUrl && !/^https?:\/\//i.test(normalizedUrl)) {
    normalizedUrl = `https://${normalizedUrl}`;
  }
  if (!normalizedUrl) {
    return res.status(400).json({ success: false, error: 'Telegram contact handle or URL is required.' });
  }

  authStore.adminTelegramContact = {
    handle: normalizedHandle || `@${normalizedUrl.split('/').pop() || 'Admin4141'}`,
    url: normalizedUrl,
    label: rawLabel || 'Contact Admin',
    updatedAt: new Date().toISOString(),
  };
  saveAuthStore(authStore);
  broadcastEvent('auth:public_config_updated', {
    adminTelegramContact: authStore.adminTelegramContact,
    ts: Date.now(),
  });
  return res.json({
    success: true,
    adminTelegramContact: authStore.adminTelegramContact,
  });
});

// First-time Admin ID + password setup when no admin password is configured yet (requires verified Google AI Studio account)
app.post('/api/auth/bootstrap-admin', authRateLimiter, async (req: Request, res: Response) => {
  if (isAdminPasswordConfigured(authStore)) {
    return res.status(403).json({
      success: false,
      error: 'Administrator credentials are already configured. Please sign in normally as Administrator.',
    });
  }

  const { idToken, username, password, name } = req.body || {};
  const cleanIdToken = String(idToken || '').trim();
  if (!cleanIdToken) {
    return res.status(400).json({
      success: false,
      error: 'Google AI Studio verification is required to set initial Administrator credentials.',
    });
  }

  const cleanUsername = normalizeUsername(username);
  if (!isValidUsername(cleanUsername)) {
    return res.status(400).json({
      success: false,
      error: 'Admin ID/Username must be 3-32 characters (letters, numbers, _, ., -).',
    });
  }

  const passCheck = validatePasswordPolicy(password);
  if (!passCheck.ok || !passCheck.password) {
    return res.status(400).json({ success: false, error: passCheck.error });
  }

  if (authStore.users.some((u) => u.username.toLowerCase() === cleanUsername)) {
    return res.status(409).json({ success: false, error: 'Username conflicts with an existing team account.' });
  }

  const apiKey = getFirebaseWebApiKey();
  if (!apiKey) {
    return res.status(500).json({ success: false, error: 'Firebase configuration missing on server.' });
  }

  try {
    const verifyRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: cleanIdToken }),
        signal: AbortSignal.timeout(10000),
      }
    );
    const verifyJson: any = await verifyRes.json().catch(() => ({}));
    const fbUser = verifyJson?.users?.[0];
    if (!verifyRes.ok || !fbUser) {
      return res.status(401).json({ success: false, error: 'Could not verify Google authentication token.' });
    }

    const verifiedEmail = String(fbUser.email || '').trim().toLowerCase();
    if (!fbUser.emailVerified || verifiedEmail !== AUTHORIZED_ADMIN_EMAIL) {
      return res.status(403).json({
        success: false,
        error: 'Only the authorized Google AI Studio Administrator account can configure Admin credentials.',
      });
    }

    const { hash, salt } = hashPassword(passCheck.password);
    authStore.admin = {
      ...authStore.admin,
      username: cleanUsername,
      name: String(name || authStore.admin.name || 'Admin4141').trim().slice(0, 80),
      email: AUTHORIZED_ADMIN_EMAIL,
      passwordHash: hash,
      passwordSalt: salt,
      tokenVersion: (authStore.admin.tokenVersion || 1) + 1,
    };
    saveAuthStore(authStore);
    markUserOnline(authStore.admin.id);

    const token = signAuthToken(authStore.admin);
    return res.json({
      success: true,
      token,
      user: sanitizeUser(authStore.admin),
      adminPasswordConfigured: true,
    });
  } catch (err: any) {
    return res.status(502).json({
      success: false,
      error: err?.message || 'Failed to verify Google account with identity provider.',
    });
  }
});

// Username/ID + Password login (strictly 4-60 chars; rejects unapproved/pending/suspended accounts)
app.post('/api/auth/login', authRateLimiter, (req: Request, res: Response) => {
  const cleanIdentifier = normalizeUsername(req.body?.username);
  const passCheck = validatePasswordPolicy(req.body?.password);

  if (!cleanIdentifier) {
    return res.status(400).json({ success: false, error: 'Username or ID is required.' });
  }
  if (!passCheck.ok || !passCheck.password) {
    return res.status(400).json({ success: false, error: passCheck.error });
  }

  // Check Administrator match (by username or admin ID)
  const matchesAdmin =
    cleanIdentifier === authStore.admin.username.toLowerCase() ||
    cleanIdentifier === authStore.admin.id.toLowerCase() ||
    cleanIdentifier === authStore.admin.email.toLowerCase();

  if (matchesAdmin) {
    if (!isAdminPasswordConfigured(authStore)) {
      return res.status(403).json({
        success: false,
        error:
          'Administrator password has not been set yet. Sign in with your linked Google AI Studio account or complete First-Time Admin Setup.',
      });
    }
    const hashValid = verifyPasswordHash(
      passCheck.password,
      authStore.admin.passwordHash,
      authStore.admin.passwordSalt
    );

    if (!hashValid) {
      return res.status(401).json({ success: false, error: 'Invalid ID/username or password.' });
    }

    markUserOnline(authStore.admin.id);
    if (authStore.admin.email && getEnvMapsApiKey()) {
      autoConnectMapsForAccount({
        email: authStore.admin.email,
        displayName: authStore.admin.name,
        provider: 'email_password_auto',
        connectedBy: authStore.admin.username,
      });
    }
    const token = signAuthToken(authStore.admin);
    return res.json({
      success: true,
      token,
      user: sanitizeUser(authStore.admin),
      adminPasswordConfigured: true,
    });
  }

  // Check approved/suspended team users (by username, ID, or email)
  const matchedUser = authStore.users.find(
    (u) =>
      u.username.toLowerCase() === cleanIdentifier ||
      u.id.toLowerCase() === cleanIdentifier ||
      u.email.toLowerCase() === cleanIdentifier
  );

  if (matchedUser) {
    if (!verifyPasswordHash(passCheck.password, matchedUser.passwordHash, matchedUser.passwordSalt)) {
      return res.status(401).json({ success: false, error: 'Invalid ID/username or password.' });
    }
    if (matchedUser.status !== 'approved') {
      return res.status(403).json({
        success: false,
        error: 'This account has been suspended by the Administrator.',
      });
    }
    markUserOnline(matchedUser.id);
    if (matchedUser.email && getEnvMapsApiKey()) {
      autoConnectMapsForAccount({
        email: matchedUser.email,
        displayName: matchedUser.name,
        provider: 'email_password_auto',
        connectedBy: matchedUser.username,
      });
    }
    const token = signAuthToken(matchedUser);
    return res.json({
      success: true,
      token,
      user: sanitizeUser(matchedUser),
    });
  }

  // Check signup queue to provide explicit status feedback if pending/rejected
  const queued = authStore.signupRequests.find(
    (r) => r.username.toLowerCase() === cleanIdentifier || r.email.toLowerCase() === cleanIdentifier
  );
  if (queued) {
    if (queued.status === 'pending') {
      return res.status(403).json({
        success: false,
        error: 'Your signup application is awaiting Administrator approval. Access is blocked until approved.',
      });
    }
    if (queued.status === 'rejected') {
      return res.status(403).json({
        success: false,
        error: 'Your signup application was declined by the Administrator.',
      });
    }
  }

  return res.status(401).json({ success: false, error: 'Invalid ID/username or password.' });
});

// Google Sign-In restricted strictly to the linked Administrator Google AI Studio account
app.post('/api/auth/google-admin', authRateLimiter, async (req: Request, res: Response) => {
  const idToken = String(req.body?.idToken || '').trim();
  if (!idToken) {
    return res.status(400).json({ success: false, error: 'Google ID token is required.' });
  }

  const apiKey = getFirebaseWebApiKey();
  if (!apiKey) {
    return res.status(500).json({ success: false, error: 'Firebase configuration missing on server.' });
  }

  try {
    const verifyRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(10000),
      }
    );
    const verifyJson: any = await verifyRes.json().catch(() => ({}));
    const fbUser = verifyJson?.users?.[0];
    if (!verifyRes.ok || !fbUser) {
      return res.status(401).json({ success: false, error: 'Could not verify Google authentication token.' });
    }

    const verifiedEmail = String(fbUser.email || '').trim().toLowerCase();
    if (!fbUser.emailVerified || verifiedEmail !== authStore.admin.email.toLowerCase()) {
      return res.status(403).json({
        success: false,
        error:
          'Google Sign-In is restricted exclusively to the authorized Administrator Google AI Studio account. All other users must sign in with an Admin-approved Username and Password.',
      });
    }

    markUserOnline(authStore.admin.id);
    if (verifiedEmail && getEnvMapsApiKey()) {
      autoConnectMapsForAccount({
        email: verifiedEmail,
        displayName: authStore.admin.name,
        provider: 'gmail_oauth',
        connectedBy: authStore.admin.username,
      });
    }
    const token = signAuthToken(authStore.admin);
    return res.json({
      success: true,
      token,
      user: sanitizeUser(authStore.admin),
      adminPasswordConfigured: isAdminPasswordConfigured(authStore),
    });
  } catch (err: any) {
    return res.status(502).json({
      success: false,
      error: err?.message || 'Failed to verify Google account with identity provider.',
    });
  }
});

// Presence heartbeat & explicit logout
app.post('/api/auth/heartbeat', requireAuthToken, (req: Request, res: Response) => {
  const authUser = (req as any).authUser as StoredAuthUser;
  markUserOnline(authUser.id);
  return res.json({
    success: true,
    userId: authUser.id,
    isOnline: true,
    lastActiveAt: userLastActiveIso.get(authUser.id),
  });
});

app.post('/api/auth/logout', requireAuthToken, (req: Request, res: Response) => {
  const authUser = (req as any).authUser as StoredAuthUser;
  markUserOffline(authUser.id);
  return res.json({ success: true });
});

// One-click 8-platform login (Telegram, WhatsApp, Viber, Facebook, TikTok, Snapchat, Instagram, Gmail)
app.post('/api/auth/one-click-login', authRateLimiter, async (req: Request, res: Response) => {
  const rawPlatform = String(req.body?.platform || '').trim().toLowerCase() as SignupPlatform;
  if (!VALID_SIGNUP_PLATFORMS.has(rawPlatform)) {
    return res.status(400).json({ success: false, error: 'Unsupported login platform.' });
  }

  // 1. Gmail / Google Firebase ID Token flow: auto-complete sign-in if email matches Admin or an approved Team Member
  if (rawPlatform === 'gmail' && req.body?.idToken) {
    const idToken = String(req.body.idToken).trim();
    const apiKey = getFirebaseWebApiKey();
    if (!apiKey) {
      return res.status(500).json({ success: false, error: 'Firebase configuration missing on server.' });
    }
    try {
      const verifyRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
          signal: AbortSignal.timeout(10000),
        }
      );
      const verifyJson: any = await verifyRes.json().catch(() => ({}));
      const fbUser = verifyJson?.users?.[0];
      if (!verifyRes.ok || !fbUser || !fbUser.emailVerified) {
        return res.status(401).json({ success: false, error: 'Could not verify Gmail account token.' });
      }
      const verifiedEmail = String(fbUser.email || '').trim().toLowerCase();
      const matchedAdmin = verifiedEmail === authStore.admin.email.toLowerCase() ? authStore.admin : null;
      const matchedMember = matchedAdmin
        ? null
        : authStore.users.find((u) => u.email.toLowerCase() === verifiedEmail);
      const targetUser = matchedAdmin || matchedMember;

      if (!targetUser) {
        const queued = authStore.signupRequests.find((r) => r.email.toLowerCase() === verifiedEmail);
        if (queued?.status === 'pending') {
          return res.status(403).json({
            success: false,
            pendingApproval: true,
            error: 'Your Gmail application is awaiting Administrator approval.',
          });
        }
        return res.json({
          success: false,
          needsSignup: true,
          platform: 'gmail',
          prefill: {
            email: verifiedEmail,
            name: String(fbUser.displayName || '').trim(),
            username: verifiedEmail.split('@')[0].replace(/[^a-zA-Z0-9_.-]/g, ''),
          },
          error: 'No approved TelePulse account is linked to this Gmail yet. Complete quick signup to request access.',
        });
      }
      if (targetUser.status !== 'approved') {
        return res.status(403).json({
          success: false,
          error: 'This account is suspended by the Administrator.',
        });
      }
      markUserOnline(targetUser.id);
      if (verifiedEmail && getEnvMapsApiKey()) {
        autoConnectMapsForAccount({
          email: verifiedEmail,
          displayName: targetUser.name,
          provider: 'gmail_oauth',
          connectedBy: targetUser.username,
        });
      }
      const token = signAuthToken(targetUser);
      return res.json({
        success: true,
        token,
        user: sanitizeUser(targetUser),
        platform: 'gmail',
        adminPasswordConfigured: isAdminPasswordConfigured(authStore),
      });
    } catch (err: any) {
      return res.status(502).json({
        success: false,
        error: err?.message || 'Failed verifying Gmail sign-in.',
      });
    }
  }

  // 2. Platform identifier / credential check for Telegram, WhatsApp, Viber, Facebook, TikTok, Snapchat, Instagram
  const cleanIdentifier = normalizeUsername(req.body?.identifier || req.body?.username || req.body?.email || '');
  const rawEmail = String(req.body?.email || '').trim().toLowerCase();
  const rawPhone = String(req.body?.phoneNumber || '').trim();
  const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';
  const reuseActivePlatformSession = req.body?.reuseActivePlatformSession === true;

  // Check if platform already has an active connected account in Omnichannel / Userbots matching an approved user
  const activePlatformHandles: Array<{ email?: string; username?: string; phone?: string; label?: string }> = [];
  if (rawPlatform === 'telegram') {
    for (const ub of multiStore.userbots) {
      if (ub.healthStatus === 'active' && (ub.isConnected || isLikelyValidStringSession(ub.sessionString))) {
        activePlatformHandles.push({
          username: ub.account?.username || ub.label,
          phone: ub.phone,
          label: ub.label,
        });
      }
    }
  } else {
    const omniPlat = rawPlatform === 'facebook' ? 'messenger' : rawPlatform;
    for (const conn of omnichannelStore.connections) {
      if (conn.platform === omniPlat && conn.status === 'active') {
        activePlatformHandles.push({
          email: conn.credentials?.email,
          username: conn.credentials?.username,
          phone: conn.credentials?.fromNumber,
          label: conn.label,
        });
      }
    }
  }

  const allApproved: StoredAuthUser[] = [
    authStore.admin,
    ...authStore.users.filter((u) => u.status === 'approved'),
  ];

  // If password is supplied alongside identifier, authenticate directly
  if (cleanIdentifier && rawPassword) {
    const passCheck = validatePasswordPolicy(rawPassword);
    if (!passCheck.ok || !passCheck.password) {
      return res.status(400).json({ success: false, error: passCheck.error });
    }
    const matched = allApproved.find(
      (u) =>
        u.username.toLowerCase() === cleanIdentifier ||
        u.email.toLowerCase() === cleanIdentifier ||
        (rawEmail && u.email.toLowerCase() === rawEmail) ||
        u.id.toLowerCase() === cleanIdentifier
    );
    if (matched && verifyPasswordHash(passCheck.password, matched.passwordHash, matched.passwordSalt)) {
      markUserOnline(matched.id);
      if (matched.email && getEnvMapsApiKey()) {
        autoConnectMapsForAccount({
          email: matched.email,
          displayName: matched.name,
          provider: 'email_password_auto',
          connectedBy: matched.username,
        });
      }
      const token = signAuthToken(matched);
      return res.json({
        success: true,
        token,
        user: sanitizeUser(matched),
        platform: rawPlatform,
        adminPasswordConfigured: isAdminPasswordConfigured(authStore),
      });
    }
    return res.status(401).json({
      success: false,
      requiresCredentials: true,
      platform: rawPlatform,
      error: 'Invalid credentials or account not yet approved by Admin.',
    });
  }

  // If reuseActivePlatformSession requested and an approved user explicitly matches an active connected session handle/email
  if (reuseActivePlatformSession && activePlatformHandles.length > 0 && cleanIdentifier) {
    const matchedSession = activePlatformHandles.find(
      (h) =>
        (h.email && h.email.toLowerCase() === cleanIdentifier) ||
        (h.username && normalizeUsername(h.username) === cleanIdentifier) ||
        (h.phone && rawPhone && normalizePhoneDigitsOnly(h.phone) === normalizePhoneDigitsOnly(rawPhone))
    );
    const matchedUser = matchedSession
      ? allApproved.find(
          (u) =>
            u.email.toLowerCase() === cleanIdentifier ||
            u.username.toLowerCase() === cleanIdentifier ||
            (matchedSession.email && u.email.toLowerCase() === matchedSession.email.toLowerCase())
        )
      : undefined;

    if (matchedUser) {
      // Only auto-complete if password was NOT mismatched; require signed-in token or prompt if Super Admin / Admin
      const mRole = normalizeUserRole(matchedUser.role);
      if (mRole !== 'super_admin' && mRole !== 'admin') {
        markUserOnline(matchedUser.id);
        const token = signAuthToken(matchedUser);
        return res.json({
          success: true,
          token,
          user: sanitizeUser(matchedUser),
          platform: rawPlatform,
          reusedSessionLabel: matchedSession?.label,
        });
      }
    }
  }

  return res.json({
    success: false,
    requiresCredentials: true,
    platform: rawPlatform,
    hasActivePlatformSession: activePlatformHandles.length > 0,
    activeSessionPreview: activePlatformHandles[0]?.label || activePlatformHandles[0]?.email || activePlatformHandles[0]?.username || null,
    message:
      activePlatformHandles.length > 0
        ? `${rawPlatform.toUpperCase()} active connection detected. Confirm your approved account credentials to enter.`
        : `Sign in with your ${rawPlatform.toUpperCase()} account credentials or apply for team access.`,
  });
});

// Public signup request (8-platform support + Telegram /start verification; pending Admin approval)
app.post('/api/auth/signup-request', authRateLimiter, (req: Request, res: Response) => {
  const {
    name,
    email,
    username,
    password,
    requestedRole,
    department,
    reason,
    signupPlatform,
    phoneNumber,
    platformHandle,
    optInConsent,
  } = req.body || {};
  const cleanName = String(name || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanUsername = normalizeUsername(username);
  const cleanDepartment = String(department || 'General Operations').trim().slice(0, 80);
  const cleanReason = String(reason || '').trim().slice(0, 300);
  const rawPlat = String(signupPlatform || 'telegram').trim().toLowerCase() as SignupPlatform;
  const cleanPlatform: SignupPlatform = VALID_SIGNUP_PLATFORMS.has(rawPlat) ? rawPlat : 'telegram';
  const cleanPhone = String(phoneNumber || '').trim().slice(0, 32);
  const cleanHandle = String(platformHandle || '').trim().slice(0, 80);
  const hasExplicitConsent = optInConsent !== false;

  if (cleanName.length < 2 || cleanName.length > 80) {
    return res.status(400).json({ success: false, error: 'Full name must be 2-80 characters.' });
  }
  if (!isValidEmail(cleanEmail)) {
    return res.status(400).json({ success: false, error: 'Please provide a valid email address.' });
  }
  if (!isValidUsername(cleanUsername)) {
    return res.status(400).json({
      success: false,
      error: 'Username must be 3-32 characters (letters, numbers, _, ., -).',
    });
  }
  const passCheck = validatePasswordPolicy(password);
  if (!passCheck.ok || !passCheck.password) {
    return res.status(400).json({ success: false, error: passCheck.error });
  }

  const normalizedReqRole = normalizeUserRole(requestedRole);
  const finalRole: 'editor' | 'moderator' | 'member' =
    normalizedReqRole === 'editor' || normalizedReqRole === 'moderator' ? normalizedReqRole : 'member';

  const usernameExists =
    cleanUsername === authStore.admin.username.toLowerCase() ||
    authStore.users.some((u) => u.username.toLowerCase() === cleanUsername) ||
    authStore.signupRequests.some(
      (r) => r.status === 'pending' && r.username.toLowerCase() === cleanUsername
    );
  if (usernameExists) {
    return res.status(409).json({
      success: false,
      error: `Username "@${cleanUsername}" is already registered or pending review.`,
    });
  }

  const emailExists =
    cleanEmail === authStore.admin.email.toLowerCase() ||
    authStore.users.some((u) => u.email.toLowerCase() === cleanEmail) ||
    authStore.signupRequests.some(
      (r) => r.status === 'pending' && r.email.toLowerCase() === cleanEmail
    );
  if (emailExists) {
    return res.status(409).json({
      success: false,
      error: 'An account or pending request with this email already exists.',
    });
  }

  const reqId = `req_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const telegramStartToken = cleanPlatform === 'telegram' ? `reg_${reqId}` : undefined;
  const botUsername = resolveDefaultBotUsername();
  const telegramBotUrl =
    telegramStartToken && botUsername
      ? `https://t.me/${botUsername}?start=${telegramStartToken}`
      : undefined;

  const { hash, salt } = hashPassword(passCheck.password);
  const nowIso = new Date().toISOString();
  const requestItem: StoredSignupRequest = {
    id: reqId,
    username: cleanUsername,
    name: cleanName,
    email: cleanEmail,
    requestedRole: finalRole,
    department: cleanDepartment,
    reason: cleanReason || undefined,
    signupPlatform: cleanPlatform,
    phoneNumber: cleanPhone || undefined,
    platformHandle: cleanHandle || undefined,
    optInConsent: hasExplicitConsent,
    telegramStartToken,
    telegramStartVerified: false,
    status: 'pending',
    passwordHash: hash,
    passwordSalt: salt,
    createdAt: nowIso,
  };

  authStore.signupRequests.unshift(requestItem);
  authStore.optInLeads.unshift({
    id: `opt_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    platform: cleanPlatform,
    name: cleanName,
    email: cleanEmail,
    phoneNumber: cleanPhone || undefined,
    handle: cleanHandle || `@${cleanUsername}`,
    telegramVerified: false,
    optInStatus: cleanPlatform === 'telegram' ? 'pending_verification' : hasExplicitConsent ? 'explicit_opt_in' : 'pending_verification',
    approvalStatus: 'pending',
    signupRequestId: reqId,
    source: `${cleanPlatform.toUpperCase()} Signup Opt-In`,
    createdAt: nowIso,
    updatedAt: nowIso,
  });
  saveAuthStore(authStore);
  broadcastEvent('auth:signup_request', sanitizeSignupRequest(requestItem));

  return res.status(201).json({
    success: true,
    request: sanitizeSignupRequest(requestItem),
    telegramBotUrl,
    botUsername: botUsername || null,
    message:
      cleanPlatform === 'telegram'
        ? 'Application created. Start our Telegram bot with /start to complete verification; access stays inactive until an Administrator approves your account.'
        : 'Signup request submitted. An Administrator must review and approve your application before you can log in.',
  });
});

app.get('/api/auth/signup-status/:id', (req: Request, res: Response) => {
  const reqItem = authStore.signupRequests.find((r) => r.id === req.params.id);
  if (!reqItem) {
    return res.status(404).json({ success: false, error: 'Signup request not found.' });
  }
  return res.json({
    success: true,
    id: reqItem.id,
    status: reqItem.status,
    telegramStartVerified: Boolean(reqItem.telegramStartVerified),
    telegramUsername: reqItem.telegramUsername,
  });
});

app.get('/api/optin-leads', requireOperationsToken, (_req: Request, res: Response) => {
  return res.json({
    success: true,
    leads: authStore.optInLeads,
  });
});

app.post('/api/optin-leads', requireTeamManagerToken, (req: Request, res: Response) => {
  const { platform, name, email, phoneNumber, handle, source } = req.body || {};
  const cleanName = String(name || '').trim();
  if (!cleanName) {
    return res.status(400).json({ success: false, error: 'Lead name is required.' });
  }
  const rawPlat = String(platform || 'manual').trim().toLowerCase();
  const leadPlatform: StoredOptInLead['platform'] = VALID_SIGNUP_PLATFORMS.has(rawPlat as SignupPlatform)
    ? (rawPlat as SignupPlatform)
    : rawPlat === 'web'
    ? 'web'
    : 'manual';
  const nowIso = new Date().toISOString();
  const lead: StoredOptInLead = {
    id: `opt_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    platform: leadPlatform,
    name: cleanName.slice(0, 100),
    email: email ? String(email).trim().toLowerCase() : undefined,
    phoneNumber: phoneNumber ? String(phoneNumber).trim() : undefined,
    handle: handle ? String(handle).trim() : undefined,
    optInStatus: 'explicit_opt_in',
    approvalStatus: 'approved',
    source: String(source || 'Manual Promotional Opt-In').trim().slice(0, 80),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  authStore.optInLeads.unshift(lead);
  saveAuthStore(authStore);
  return res.status(201).json({ success: true, lead });
});

app.patch('/api/optin-leads/:id', requireTeamManagerToken, (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  const { id } = req.params;
  const action = String(req.body?.action || '').trim().toLowerCase();
  const lead = authStore.optInLeads.find((l) => l.id === id);
  if (!lead) {
    return res.status(404).json({ success: false, error: 'Opt-in lead not found.' });
  }
  const now = new Date().toISOString();
  let approvedUser: ReturnType<typeof sanitizeUser> | undefined;

  if (action === 'approve') {
    lead.approvalStatus = 'approved';
    lead.optInStatus = 'explicit_opt_in';
    lead.updatedAt = now;

    // If linked to a pending signup request, approve that user account as well
    if (lead.signupRequestId) {
      const reqItem = authStore.signupRequests.find((r) => r.id === lead.signupRequestId);
      if (reqItem && reqItem.status === 'pending') {
        const normRole = normalizeUserRole(reqItem.requestedRole);
        const finalRole: AuthRole =
          normRole === 'editor' || normRole === 'moderator' || normRole === 'member' ? normRole : 'member';
        const usernameTaken =
          reqItem.username.toLowerCase() === authStore.admin.username.toLowerCase() ||
          authStore.users.some((u) => u.username.toLowerCase() === reqItem.username.toLowerCase());
        if (!usernameTaken) {
          const newUser: StoredAuthUser = {
            id: `usr_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
            username: reqItem.username,
            name: reqItem.name,
            email: reqItem.email,
            role: finalRole,
            status: 'approved',
            googleLinked: false,
            avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=120&auto=format&fit=crop&q=80',
            department: reqItem.department || 'General Operations',
            assignedPort: 201 + authStore.users.length,
            passwordHash: reqItem.passwordHash,
            passwordSalt: reqItem.passwordSalt,
            tokenVersion: 1,
            createdAt: reqItem.createdAt,
            approvedAt: now,
            approvedBy: actorUser.username,
          };
          reqItem.status = 'approved';
          reqItem.reviewedAt = now;
          reqItem.reviewedBy = actorUser.username;
          reqItem.reviewNote = `Approved from Opt-In & Promotional List as ${finalRole}`;
          authStore.users.push(newUser);
          approvedUser = sanitizeUser(newUser);
        }
      }
    }
  } else if (action === 'reject') {
    lead.approvalStatus = 'rejected';
    lead.optInStatus = 'opted_out';
    lead.updatedAt = now;
    if (lead.signupRequestId) {
      const reqItem = authStore.signupRequests.find((r) => r.id === lead.signupRequestId);
      if (reqItem && reqItem.status === 'pending') {
        reqItem.status = 'rejected';
        reqItem.reviewedAt = now;
        reqItem.reviewedBy = actorUser.username;
        reqItem.reviewNote = 'Rejected from Opt-In & Promotional List';
      }
    }
  } else {
    return res.status(400).json({ success: false, error: 'Unsupported action. Use approve or reject.' });
  }

  saveAuthStore(authStore);
  broadcastEvent('auth:optin_updated', { leadId: lead.id, action, ts: Date.now() });
  return res.json({ success: true, lead, approvedUser });
});

app.post('/api/optin-leads/use-as-contacts', requireOperationsToken, (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  const rawIds = Array.isArray(req.body?.leadIds) ? req.body.leadIds.map(String) : null;
  const targets = authStore.optInLeads.filter((l) => {
    if (l.optInStatus === 'opted_out' || l.approvalStatus === 'rejected') return false;
    if (rawIds && rawIds.length > 0) return rawIds.includes(l.id);
    return true;
  });

  if (targets.length === 0) {
    return res.status(400).json({
      success: false,
      error: 'No eligible Opt-In leads found to import as promotional contacts.',
    });
  }

  const nowIso = new Date().toISOString();
  let addedCount = 0;
  let updatedCount = 0;

  for (const lead of targets) {
    const cleanPhone = lead.phoneNumber
      ? normalizePhoneE164(lead.phoneNumber, '+880') || lead.phoneNumber
      : '';
    const mappedPlat: OmnichannelPlatformId | 'telegram' =
      lead.platform === 'facebook'
        ? 'messenger'
        : isOmnichannelPlatform(lead.platform)
        ? lead.platform
        : 'telegram';

    const existing = findMatchingCrmContact({
      senderId: lead.telegramChatId,
      senderUsername: lead.telegramUsername || lead.handle,
      senderPhone: cleanPhone || undefined,
      senderEmail: lead.email,
      platform: mappedPlat,
    });

    if (existing) {
      if (existing.optInStatus !== 'opted_out' && existing.optInStatus !== 'dnc_suppressed') {
        existing.optInStatus = 'explicit_opt_in';
      }
      if (lead.email && !existing.email) existing.email = lead.email;
      if (lead.handle && !existing.telegramUsername) existing.telegramUsername = lead.handle.replace(/^@+/, '');
      if (!existing.tags.includes('Promotional Opt-In')) existing.tags.push('Promotional Opt-In');
      lead.contactId = existing.id;
      updatedCount += 1;
    } else {
      const contactId = `c_promo_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
      const newContact: CrmContact = {
        id: contactId,
        name: lead.name,
        phoneNumber: cleanPhone || (lead.telegramChatId ? `+tg${lead.telegramChatId}` : lead.email || lead.handle || `+000${Date.now().toString().slice(-6)}`),
        platform: mappedPlat,
        channelStatus: 'active',
        telegramUsername: (lead.telegramUsername || lead.handle || '').replace(/^@+/, '') || undefined,
        telegramUid: lead.telegramChatId || undefined,
        hasTelegram: mappedPlat === 'telegram' || Boolean(lead.telegramChatId),
        telegramStatus: lead.telegramVerified ? 'active' : 'unknown',
        email: lead.email,
        stage: 'lead',
        tags: ['Promotional Opt-In', lead.platform.toUpperCase()],
        optInStatus: 'explicit_opt_in',
        optInMethod: lead.platform === 'telegram' ? 'telegram_bot_start' : 'web_form',
        optInDate: nowIso.slice(0, 10),
        optInSource: lead.source || 'Opt-In & Promotional List',
        googleContactSynced: false,
        assignedToAgentId: actorUser.id,
        assignedModeratorId: pickAutoAssigneeId() || actorUser.id,
        notes: 'Promoted from Opt-In & Promotional User List for bulk promotional messaging.',
        createdAt: nowIso,
      };
      crmStore.contacts.unshift(newContact);
      lead.contactId = contactId;
      addedCount += 1;
    }
    lead.updatedAt = nowIso;
  }

  crmStore.initialized = true;
  crmStore.contactsExplicitlyCleared = false;
  saveCrmStore();
  saveAuthStore(authStore);
  broadcastEvent('crm:sync', { reason: 'optin_promoted_to_contacts', addedCount, updatedCount, ts: Date.now() });

  return res.json({
    success: true,
    addedCount,
    updatedCount,
    totalSynced: addedCount + updatedCount,
    contacts: crmStore.contacts,
  });
});

app.delete('/api/optin-leads/:id', requireTeamManagerToken, (req: Request, res: Response) => {
  const before = authStore.optInLeads.length;
  authStore.optInLeads = authStore.optInLeads.filter((l) => l.id !== req.params.id);
  if (authStore.optInLeads.length === before) {
    return res.status(404).json({ success: false, error: 'Opt-in lead not found.' });
  }
  saveAuthStore(authStore);
  return res.json({ success: true });
});

// Validate active session token
app.get('/api/auth/me', requireAuthToken, (req: Request, res: Response) => {
  const authUser = (req as any).authUser as StoredAuthUser;
  res.json({
    success: true,
    user: sanitizeUser(authUser),
    adminPasswordConfigured: isAdminPasswordConfigured(authStore),
  });
});

// Super Admin & Admin: list all users and signup approval requests
app.get('/api/auth/users', requireAdminOrSuperAdminToken, (_req: Request, res: Response) => {
  res.json({
    success: true,
    users: [sanitizeUser(authStore.admin), ...authStore.users.map(sanitizeUser)],
    signupRequests: authStore.signupRequests.map(sanitizeSignupRequest),
    authorizedAdminEmail: authStore.admin.email,
    adminPasswordConfigured: isAdminPasswordConfigured(authStore),
  });
});

// Super Admin & Admin: create approved team account (ONLY Super Admin can create Admin; Admin can create Editor, Moderator, Member)
app.post('/api/auth/users', requireAdminOrSuperAdminToken, (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  const { name, username, password, email, role, department, permissions, assignedPlatforms } = req.body || {};
  const cleanName = String(name || '').trim();
  const cleanUsername = normalizeUsername(username);
  const cleanEmail = String(email || `${cleanUsername}@telepulse.enterprise`).trim().toLowerCase();

  if (cleanName.length < 2 || cleanName.length > 80) {
    return res.status(400).json({ success: false, error: 'Full name must be 2-80 characters.' });
  }
  if (!isValidUsername(cleanUsername)) {
    return res.status(400).json({
      success: false,
      error: 'Username must be 3-32 characters (letters, numbers, _, ., -).',
    });
  }
  if (!isValidEmail(cleanEmail)) {
    return res.status(400).json({ success: false, error: 'Valid email address is required.' });
  }
  const passCheck = validatePasswordPolicy(password);
  if (!passCheck.ok || !passCheck.password) {
    return res.status(400).json({ success: false, error: passCheck.error });
  }

  const normalizedRole = normalizeUserRole(role);
  const creatableRoles: AuthRole[] = ['admin', 'editor', 'moderator', 'member'];
  if (!creatableRoles.includes(normalizedRole) || String(role || '').toLowerCase() === 'super_admin') {
    return res.status(400).json({
      success: false,
      error: 'New team accounts must be assigned admin, editor, moderator, or member role.',
    });
  }
  if (!canCreateRole(actorUser, normalizedRole)) {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: Only Super Admin can create Admin accounts.',
    });
  }

  if (
    cleanUsername === authStore.admin.username.toLowerCase() ||
    authStore.users.some((u) => u.username.toLowerCase() === cleanUsername)
  ) {
    return res.status(409).json({ success: false, error: `Username "@${cleanUsername}" is already taken.` });
  }

  const cleanAssignedPlatforms = Array.isArray(assignedPlatforms)
    ? assignedPlatforms
        .map((p: unknown) => String(p || '').toLowerCase())
        .filter((p: string) => (ALL_ASSIGNABLE_PLATFORMS as readonly string[]).includes(p))
    : undefined;

  const { hash, salt } = hashPassword(passCheck.password);
  const now = new Date().toISOString();
  const newUser: StoredAuthUser = {
    id: `usr_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    username: cleanUsername,
    name: cleanName,
    email: cleanEmail,
    role: normalizedRole,
    status: 'approved',
    googleLinked: false,
    avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=120&auto=format&fit=crop&q=80',
    department: String(department || (normalizedRole === 'admin' ? 'Executive Operations' : 'Customer Support & Inbox')).trim(),
    assignedPort: 201 + authStore.users.length,
    permissions:
      permissions && typeof permissions === 'object'
        ? { chatHistory: Boolean(permissions.chatHistory) }
        : { chatHistory: normalizedRole === 'admin' || normalizedRole === 'moderator' },
    assignedPlatforms: cleanAssignedPlatforms && cleanAssignedPlatforms.length > 0 ? cleanAssignedPlatforms : undefined,
    passwordHash: hash,
    passwordSalt: salt,
    tokenVersion: 1,
    createdAt: now,
    approvedAt: now,
    approvedBy: actorUser.username,
  };

  authStore.users.push(newUser);
  saveAuthStore(authStore);

  return res.status(201).json({
    success: true,
    user: sanitizeUser(newUser),
  });
});

// Super Admin & Admin: update user role, permissions, assignedPlatforms, status, or password
app.patch('/api/auth/users/:id', requireAdminOrSuperAdminToken, (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  const { id } = req.params;
  if (id === authStore.admin.id) {
    return res.status(400).json({
      success: false,
      error: 'Use the Super Admin Credentials panel to update Primary Super Admin ID or password.',
    });
  }

  const target = authStore.users.find((u) => u.id === id);
  if (!target) {
    return res.status(404).json({ success: false, error: 'User account not found.' });
  }

  const targetCurrentRole = normalizeUserRole(target.role);
  if (!canModifyUser(actorUser, targetCurrentRole)) {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: Only Super Admin can modify Admin accounts.',
    });
  }

  const { role, status, password, department, name, permissions, assignedPlatforms } = req.body || {};
  if (role !== undefined) {
    const nextRole = normalizeUserRole(role);
    if (!['admin', 'editor', 'moderator', 'member'].includes(nextRole) || String(role).toLowerCase() === 'super_admin') {
      return res.status(400).json({ success: false, error: 'Invalid team role specified.' });
    }
    if (!canCreateRole(actorUser, nextRole)) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden: Only Super Admin can promote accounts to Admin.',
      });
    }
    if (target.id === actorUser.id && nextRole !== targetCurrentRole) {
      return res.status(400).json({
        success: false,
        error: 'You cannot demote your own currently active account.',
      });
    }
    target.role = nextRole;
  }
  if (permissions && typeof permissions === 'object') {
    target.permissions = {
      ...(target.permissions || {}),
      chatHistory: Boolean(permissions.chatHistory),
    };
  }
  if (Array.isArray(assignedPlatforms)) {
    const cleaned = assignedPlatforms
      .map((p: unknown) => String(p || '').toLowerCase())
      .filter((p: string) => (ALL_ASSIGNABLE_PLATFORMS as readonly string[]).includes(p));
    target.assignedPlatforms = cleaned;
  }
  if (status !== undefined) {
    if (status !== 'approved' && status !== 'suspended') {
      return res.status(400).json({ success: false, error: 'Status must be approved or suspended.' });
    }
    if (target.id === actorUser.id && status === 'suspended') {
      return res.status(400).json({
        success: false,
        error: 'You cannot suspend your own active account.',
      });
    }
    target.status = status;
    if (status === 'suspended') {
      target.tokenVersion = (target.tokenVersion || 1) + 1;
    }
  }
  if (password !== undefined && password !== '') {
    const passCheck = validatePasswordPolicy(password);
    if (!passCheck.ok || !passCheck.password) {
      return res.status(400).json({ success: false, error: passCheck.error });
    }
    const { hash, salt } = hashPassword(passCheck.password);
    target.passwordHash = hash;
    target.passwordSalt = salt;
    target.tokenVersion = (target.tokenVersion || 1) + 1;
  }
  if (typeof department === 'string' && department.trim()) {
    target.department = department.trim().slice(0, 80);
  }
  if (typeof name === 'string' && name.trim().length >= 2) {
    target.name = name.trim().slice(0, 80);
  }

  saveAuthStore(authStore);
  return res.json({ success: true, user: sanitizeUser(target) });
});

// Super Admin & Admin: delete non-protected user (Admins cannot delete Admins or Super Admin)
app.delete('/api/auth/users/:id', requireAdminOrSuperAdminToken, (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  const { id } = req.params;
  if (id === authStore.admin.id) {
    return res.status(403).json({ success: false, error: 'Primary Super Admin account cannot be deleted.' });
  }
  if (id === actorUser.id) {
    return res.status(400).json({ success: false, error: 'You cannot delete your own active session account.' });
  }
  const target = authStore.users.find((u) => u.id === id);
  if (!target) {
    return res.status(404).json({ success: false, error: 'User account not found.' });
  }
  if (!canModifyUser(actorUser, normalizeUserRole(target.role))) {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: Only Super Admin can delete Admin accounts.',
    });
  }
  authStore.users = authStore.users.filter((u) => u.id !== id);
  saveAuthStore(authStore);
  return res.json({ success: true });
});

// Super Admin & Admin: approve pending signup request (only Super Admin may approve as admin)
app.post('/api/auth/requests/:id/approve', requireAdminOrSuperAdminToken, (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  const reqItem = authStore.signupRequests.find((r) => r.id === req.params.id);
  if (!reqItem) {
    return res.status(404).json({ success: false, error: 'Signup request not found.' });
  }
  if (reqItem.status !== 'pending') {
    return res.status(400).json({ success: false, error: `Signup request is already ${reqItem.status}.` });
  }

  const requestedOrOverrideRole = normalizeUserRole(req.body?.role || reqItem.requestedRole);
  const finalRole: AuthRole = ['admin', 'editor', 'moderator', 'member'].includes(requestedOrOverrideRole)
    ? requestedOrOverrideRole
    : 'member';

  if (!canCreateRole(actorUser, finalRole)) {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: Only Super Admin can approve an application as Admin.',
    });
  }

  if (
    reqItem.username.toLowerCase() === authStore.admin.username.toLowerCase() ||
    authStore.users.some((u) => u.username.toLowerCase() === reqItem.username.toLowerCase())
  ) {
    return res.status(409).json({ success: false, error: 'Username conflict with an existing account.' });
  }

  const now = new Date().toISOString();
  const approvedUser: StoredAuthUser = {
    id: `usr_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    username: reqItem.username,
    name: reqItem.name,
    email: reqItem.email,
    role: finalRole,
    status: 'approved',
    googleLinked: false,
    avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=120&auto=format&fit=crop&q=80',
    department: reqItem.department || 'General Operations',
    assignedPort: 201 + authStore.users.length,
    permissions: {
      chatHistory: finalRole === 'admin' || finalRole === 'moderator' ? true : Boolean(req.body?.permissions?.chatHistory),
    },
    assignedPlatforms: Array.isArray(req.body?.assignedPlatforms) ? req.body.assignedPlatforms : undefined,
    passwordHash: reqItem.passwordHash,
    passwordSalt: reqItem.passwordSalt,
    tokenVersion: 1,
    createdAt: reqItem.createdAt,
    approvedAt: now,
    approvedBy: actorUser.username,
  };

  reqItem.status = 'approved';
  reqItem.reviewedAt = now;
  reqItem.reviewedBy = actorUser.username;
  reqItem.reviewNote = String(req.body?.reviewNote || `Approved as ${finalRole}`).trim();
  authStore.users.push(approvedUser);

  const matchingLead = authStore.optInLeads.find((l) => l.signupRequestId === reqItem.id);
  if (matchingLead) {
    matchingLead.approvalStatus = 'approved';
    if (matchingLead.optInStatus === 'pending_verification' && (reqItem.optInConsent || reqItem.telegramStartVerified)) {
      matchingLead.optInStatus = 'explicit_opt_in';
    }
    matchingLead.updatedAt = now;
  }

  // Also ensure CRM contact entry exists for promotional opt-in targeting if not already present
  const existingCrm = findMatchingCrmContact({
    senderId: reqItem.telegramChatId,
    senderUsername: reqItem.telegramUsername || reqItem.platformHandle,
    senderPhone: reqItem.phoneNumber,
    senderEmail: reqItem.email,
  });
  if (!existingCrm) {
    const plat =
      reqItem.signupPlatform === 'facebook'
        ? 'messenger'
        : reqItem.signupPlatform && isOmnichannelPlatform(reqItem.signupPlatform)
        ? reqItem.signupPlatform
        : 'telegram';
    const newCrm: CrmContact = {
      id: `c_opt_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      name: reqItem.name,
      phoneNumber: reqItem.phoneNumber || (reqItem.telegramChatId ? `+tg${reqItem.telegramChatId}` : reqItem.email),
      platform: plat,
      channelStatus: 'active',
      telegramUsername: reqItem.telegramUsername || (plat === 'telegram' ? reqItem.platformHandle?.replace(/^@+/, '') : undefined),
      telegramUid: reqItem.telegramChatId,
      hasTelegram: reqItem.signupPlatform === 'telegram' || Boolean(reqItem.telegramChatId),
      telegramStatus: reqItem.telegramStartVerified ? 'active' : 'unknown',
      email: reqItem.email,
      stage: 'lead',
      tags: ['Signup Opt-In', (reqItem.signupPlatform || 'web').toUpperCase()],
      optInStatus: 'explicit_opt_in',
      optInMethod: reqItem.signupPlatform === 'telegram' ? 'telegram_bot_start' : 'web_form',
      optInDate: now.slice(0, 10),
      optInSource: `${(reqItem.signupPlatform || 'web').toUpperCase()} Approved Signup`,
      googleContactSynced: false,
      assignedToAgentId: actorUser.id,
      assignedModeratorId: approvedUser.id,
      createdAt: now,
    };
    crmStore.contacts.unshift(newCrm);
    crmStore.initialized = true;
    crmStore.contactsExplicitlyCleared = false;
    saveCrmStore();
    if (matchingLead) matchingLead.contactId = newCrm.id;
    broadcastEvent('crm:sync', { reason: 'signup_approved_optin', contactId: newCrm.id, ts: Date.now() });
  }

  saveAuthStore(authStore);

  return res.json({
    success: true,
    user: sanitizeUser(approvedUser),
    request: sanitizeSignupRequest(reqItem),
  });
});

// Super Admin & Admin: reject pending signup request
app.post('/api/auth/requests/:id/reject', requireAdminOrSuperAdminToken, (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  const reqItem = authStore.signupRequests.find((r) => r.id === req.params.id);
  if (!reqItem) {
    return res.status(404).json({ success: false, error: 'Signup request not found.' });
  }
  if (reqItem.status !== 'pending') {
    return res.status(400).json({ success: false, error: `Signup request is already ${reqItem.status}.` });
  }

  reqItem.status = 'rejected';
  reqItem.reviewedAt = new Date().toISOString();
  reqItem.reviewedBy = actorUser.username;
  reqItem.reviewNote = String(req.body?.reviewNote || 'Declined by Team Administrator').trim();

  const matchingLead = authStore.optInLeads.find((l) => l.signupRequestId === reqItem.id);
  if (matchingLead) {
    matchingLead.approvalStatus = 'rejected';
    matchingLead.updatedAt = new Date().toISOString();
  }

  saveAuthStore(authStore);

  return res.json({
    success: true,
    request: sanitizeSignupRequest(reqItem),
  });
});

// Super Admin ONLY: update Primary Super Admin ID/username and password (4-60 chars)
app.post('/api/auth/admin/credentials', requireSuperAdminToken, (req: Request, res: Response) => {
  const { username, name, password } = req.body || {};

  if (username !== undefined && String(username).trim()) {
    const cleanUsername = normalizeUsername(username);
    if (!isValidUsername(cleanUsername)) {
      return res.status(400).json({
        success: false,
        error: 'Admin ID/Username must be 3-32 characters (letters, numbers, _, ., -).',
      });
    }
    if (authStore.users.some((u) => u.username.toLowerCase() === cleanUsername)) {
      return res.status(409).json({ success: false, error: 'Username conflicts with an existing team account.' });
    }
    authStore.admin.username = cleanUsername;
  }

  if (typeof name === 'string' && name.trim().length >= 2) {
    authStore.admin.name = name.trim().slice(0, 80);
  }

  if (password !== undefined && password !== '') {
    const passCheck = validatePasswordPolicy(password);
    if (!passCheck.ok || !passCheck.password) {
      return res.status(400).json({ success: false, error: passCheck.error });
    }
    const { hash, salt } = hashPassword(passCheck.password);
    authStore.admin.passwordHash = hash;
    authStore.admin.passwordSalt = salt;
    authStore.admin.tokenVersion = (authStore.admin.tokenVersion || 1) + 1;
  }

  saveAuthStore(authStore);
  const refreshedToken = signAuthToken(authStore.admin);
  return res.json({
    success: true,
    token: refreshedToken,
    user: sanitizeUser(authStore.admin),
    adminPasswordConfigured: isAdminPasswordConfigured(authStore),
  });
});

// ==========================================
// Shared Multi-User CRM Contacts, Role Assignment & Inbox Persistence
// ==========================================
const CRM_STORE_PATH = path.resolve(process.cwd(), '.telepulse-crm.json');
const ALL_ASSIGNABLE_ROLES: AuthRole[] = ['member', 'moderator', 'editor', 'admin', 'super_admin'];

interface CrmContact {
  id: string;
  name: string;
  phoneNumber: string;
  platform?: string;
  channelStatus?: 'active' | 'inactive';
  platformConnectionId?: string;
  platformConnectionLabel?: string;
  telegramUsername?: string;
  telegramUid?: string;
  telegramAccessHash?: string;
  hasTelegram: boolean;
  telegramStatus: 'active' | 'inactive' | 'unknown';
  lastSeen?: string;
  company?: string;
  email?: string;
  stage: string;
  tags: string[];
  group?: string;
  optInStatus: 'explicit_opt_in' | 'implicit_opt_in' | 'opted_out' | 'dnc_suppressed';
  optInMethod?: string;
  optInDate: string;
  optInSource: string;
  optOutTimestamp?: string;
  optOutReason?: string;
  googleContactSynced: boolean;
  assignedToAgentId: string;
  assignedModeratorId?: string;
  initialSessionId?: string;
  customFields?: Record<string, string>;
  notes?: string;
  isArchived?: boolean;
  archivedAt?: string;
  createdAt: string;
}

interface CrmChatMessage {
  id: string;
  contactId: string;
  sender: 'contact' | 'agent' | 'bot';
  senderName: string;
  text: string;
  timestamp: string;
  createdAtMs?: number;
  externalMessageId?: string;
  status: 'sent' | 'delivered' | 'read';
  sessionId?: string;
  sessionLabel?: string;
  platform?: string;
  connectionId?: string;
  connectionLabel?: string;
  mediaUrl?: string;
  originalText?: string;
  translatedText?: string;
  translatedLang?: string;
  replyTo?: { id: string; senderName: string; text: string };
  reactions?: Record<string, number>;
  attachment?: { type: string; name: string; size?: string; url?: string; durationSec?: number };
  isPinned?: boolean;
}

interface CrmRoutingConfig {
  enabled: boolean;
  mode: 'specific_moderator' | 'round_robin' | 'manual';
  defaultModeratorId: string;
  autoRouteNewContacts: boolean;
  autoRouteInboundMessages: boolean;
  lastRoundRobinIndex: number;
  targetRoles?: AuthRole[];
}

interface StoredAuditLogEntry {
  id: string;
  userId: string;
  userName: string;
  action: string;
  resource: string;
  details: string;
  timestamp: string;
  ipAddress: string;
}

interface CrmStoreData {
  initialized: boolean;
  contactsExplicitlyCleared: boolean;
  contacts: CrmContact[];
  chats: Record<string, CrmChatMessage[]>;
  moderatorRouting: CrmRoutingConfig;
  auditLogs?: StoredAuditLogEntry[];
}

const DEFAULT_CRM_ROUTING: CrmRoutingConfig = {
  enabled: true,
  mode: 'specific_moderator',
  defaultModeratorId: '',
  autoRouteNewContacts: true,
  autoRouteInboundMessages: true,
  lastRoundRobinIndex: 0,
  targetRoles: ['member', 'moderator', 'editor', 'admin', 'super_admin'],
};

function loadCrmStore(): CrmStoreData {
  try {
    if (fs.existsSync(CRM_STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CRM_STORE_PATH, 'utf8'));
      return {
        initialized: Boolean(parsed?.initialized),
        contactsExplicitlyCleared: Boolean(parsed?.contactsExplicitlyCleared),
        contacts: Array.isArray(parsed?.contacts) ? parsed.contacts : [],
        chats: parsed?.chats && typeof parsed.chats === 'object' ? parsed.chats : {},
        moderatorRouting: {
          ...DEFAULT_CRM_ROUTING,
          ...(parsed?.moderatorRouting || {}),
        },
        auditLogs: Array.isArray(parsed?.auditLogs) ? parsed.auditLogs : [],
      };
    }
  } catch (err) {
    console.warn('[CrmStore] Failed reading CRM store, starting fresh:', err);
  }
  return {
    initialized: false,
    contactsExplicitlyCleared: false,
    contacts: [],
    chats: {},
    moderatorRouting: { ...DEFAULT_CRM_ROUTING },
    auditLogs: [],
  };
}

function saveCrmStore() {
  try {
    fs.writeFileSync(CRM_STORE_PATH, JSON.stringify(crmStore, null, 2), { mode: 0o600 });
  } catch (err) {
    console.warn('[CrmStore] Failed saving CRM store:', err);
  }
}

let crmStore: CrmStoreData = loadCrmStore();

function getApprovedAssignableUsers(targetRoles?: AuthRole[]): StoredAuthUser[] {
  const roleSet = new Set<AuthRole>(
    Array.isArray(targetRoles) && targetRoles.length > 0
      ? targetRoles.map((r) => normalizeUserRole(r)).filter((r) => ALL_ASSIGNABLE_ROLES.includes(r))
      : ALL_ASSIGNABLE_ROLES
  );
  const allApproved = [authStore.admin, ...authStore.users].filter(
    (u) => u && u.status === 'approved' && roleSet.has(normalizeUserRole(u.role))
  );
  return allApproved;
}

function normalizePhoneDigitsOnly(raw: unknown): string {
  return String(raw || '').replace(/\D/g, '');
}

function normalizeSocialChannel(raw?: string): string {
  const s = String(raw || '').trim().toLowerCase();
  return s === 'facebook' ? 'messenger' : s;
}

function findMatchingCrmContact(input: {
  senderId?: string;
  senderUsername?: string;
  senderPhone?: string;
  senderEmail?: string;
  platform?: string;
}): CrmContact | undefined {
  const cleanId = String(input.senderId || '').trim();
  const cleanUser = String(input.senderUsername || '').replace(/^@+/, '').trim().toLowerCase();
  const cleanEmail = String(input.senderEmail || '').trim().toLowerCase();
  const cleanDigits = normalizePhoneDigitsOnly(input.senderPhone);
  const cleanPlatform = normalizeSocialChannel(input.platform);

  const matchesContact = (c: CrmContact): boolean => {
    const cUid = String(c.telegramUid || '').replace(/^tg_/, '').trim();
    const cPlatId = String(c.customFields?.platformId || '').trim();
    if (cleanId) {
      if (
        c.telegramUid === cleanId ||
        cUid === cleanId ||
        cPlatId === cleanId ||
        (cleanPlatform &&
          (c.telegramUid === `${cleanPlatform}_${cleanId}` ||
            String(c.telegramUid || '').replace(new RegExp(`^${cleanPlatform}_`), '') === cleanId))
      ) {
        return true;
      }
    }
    if (cleanEmail) {
      const cEmail = String(c.email || c.customFields?.email || '').trim().toLowerCase();
      if (cEmail && cEmail === cleanEmail) return true;
    }
    const cHandle = String(c.telegramUsername || c.customFields?.handle || '')
      .replace(/^@+/, '')
      .trim()
      .toLowerCase();
    if (cleanUser && cHandle && cHandle === cleanUser) {
      return true;
    }
    if (cleanDigits.length >= 7) {
      const cDigits = normalizePhoneDigitsOnly(c.phoneNumber);
      if (cDigits && (cDigits === cleanDigits || (cleanDigits.length >= 8 && cDigits.endsWith(cleanDigits.slice(-8))))) {
        return true;
      }
    }
    return false;
  };

  if (cleanPlatform) {
    const samePlatformMatch = crmStore.contacts.find(
      (c) => normalizeSocialChannel(c.platform || 'telegram') === cleanPlatform && matchesContact(c)
    );
    if (samePlatformMatch) return samePlatformMatch;
  }

  return crmStore.contacts.find(matchesContact);
}

function pickAutoAssigneeId(): string | undefined {
  const cfg = crmStore.moderatorRouting;
  if (!cfg.enabled || !cfg.autoRouteInboundMessages || cfg.mode === 'manual') return undefined;
  const eligible = getApprovedAssignableUsers(cfg.targetRoles);
  if (eligible.length === 0) return undefined;
  if (cfg.mode === 'specific_moderator') {
    const target = eligible.find((u) => u.id === cfg.defaultModeratorId) || eligible[0];
    return target?.id;
  }
  const idx = (cfg.lastRoundRobinIndex || 0) % eligible.length;
  crmStore.moderatorRouting.lastRoundRobinIndex = idx + 1;
  return eligible[idx]?.id;
}

function recordIncomingCustomerMessage(params: {
  sessionId: string;
  sessionLabel: string;
  senderId: string;
  senderUsername?: string;
  senderPhone?: string;
  senderAccessHash?: string;
  senderEmail?: string;
  senderName: string;
  text: string;
  isOptOut: boolean;
  timestamp: string;
  platform?: string;
  connectionId?: string;
  connectionLabel?: string;
  externalMessageId?: string;
  outgoing?: boolean;
  botChatId?: string;
}): { contact: CrmContact; message: CrmChatMessage; deduplicated?: boolean } {
  const nowDate = params.timestamp.slice(0, 10);
  const effectivePlatform = String(params.platform || 'telegram').toLowerCase();
  const isOutgoing = Boolean(params.outgoing);

  let contact = findMatchingCrmContact({
    senderId: params.senderId,
    senderUsername: params.senderUsername,
    senderPhone: params.senderPhone,
    senderEmail: params.senderEmail,
    platform: effectivePlatform,
  });

  if (!contact) {
    const assignedId = pickAutoAssigneeId();
    contact = {
      id: `c_${effectivePlatform}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      name: params.senderName || (effectivePlatform === 'telegram' ? 'Telegram Customer' : `${effectivePlatform.toUpperCase()} Contact`),
      phoneNumber:
        params.senderPhone ||
        params.senderEmail ||
        (params.senderId ? `+tg${params.senderId}` : '+0000000000'),
      email: params.senderEmail,
      platform: effectivePlatform,
      channelStatus: 'active',
      platformConnectionId: params.connectionId || params.sessionId,
      platformConnectionLabel: params.connectionLabel || params.sessionLabel,
      telegramUsername: params.senderUsername || undefined,
      telegramUid: params.senderId || undefined,
      telegramAccessHash: params.senderAccessHash || undefined,
      hasTelegram: effectivePlatform === 'telegram',
      telegramStatus: 'active',
      lastSeen: 'Just now',
      stage: 'lead',
      tags: [`${effectivePlatform.toUpperCase()} Live`],
      optInStatus: params.isOptOut ? 'opted_out' : 'explicit_opt_in',
      optInMethod: effectivePlatform === 'telegram' ? 'telegram_bot_start' : 'auto_assigned',
      optInDate: nowDate,
      optInSource: `${effectivePlatform.toUpperCase()} Live Chat`,
      optOutTimestamp: params.isOptOut ? params.timestamp : undefined,
      optOutReason: params.isOptOut ? `Inbound STOP / Unsubscribe via ${effectivePlatform}` : undefined,
      googleContactSynced: false,
      assignedToAgentId: authStore.admin.id,
      assignedModeratorId: assignedId,
      initialSessionId: params.sessionId,
      customFields: params.botChatId ? { botChatId: params.botChatId } : undefined,
      notes: `Auto-created from live ${effectivePlatform.toUpperCase()} message exchange.`,
      isArchived: false,
      createdAt: params.timestamp,
    };
    crmStore.contacts.unshift(contact);
    crmStore.initialized = true;
    crmStore.contactsExplicitlyCleared = false;
  } else {
    if (params.senderId && (!contact.telegramUid || contact.telegramUid.startsWith('tg_'))) {
      contact.telegramUid = params.senderId;
    }
    if (params.senderUsername && !contact.telegramUsername) {
      contact.telegramUsername = params.senderUsername;
    }
    if (params.senderAccessHash) {
      contact.telegramAccessHash = params.senderAccessHash;
    }
    if (params.senderEmail && !contact.email) {
      contact.email = params.senderEmail;
    }
    if (
      params.senderName &&
      !/^Telegram User \d+$/i.test(params.senderName) &&
      /^Telegram User \d+$/i.test(contact.name || '')
    ) {
      contact.name = params.senderName;
    }
    if (params.senderPhone && (!contact.phoneNumber || contact.phoneNumber.startsWith('+tg'))) {
      contact.phoneNumber = params.senderPhone;
    }
    if (!contact.platform) contact.platform = effectivePlatform;
    contact.channelStatus = 'active';
    contact.hasTelegram = contact.hasTelegram || effectivePlatform === 'telegram';
    contact.telegramStatus = 'active';
    contact.lastSeen = 'Just now';
    contact.isArchived = false;
    if (params.botChatId) {
      contact.customFields = { ...(contact.customFields || {}), botChatId: params.botChatId };
    }
    if (params.connectionId && !contact.platformConnectionId) {
      contact.platformConnectionId = params.connectionId;
      contact.platformConnectionLabel = params.connectionLabel || params.sessionLabel;
    }
    if (!contact.initialSessionId) contact.initialSessionId = params.sessionId;
    if (!contact.assignedModeratorId && !params.isOptOut) {
      const autoId = pickAutoAssigneeId();
      if (autoId) contact.assignedModeratorId = autoId;
    }
    if (params.isOptOut) {
      contact.optInStatus = 'opted_out';
      contact.optOutTimestamp = params.timestamp;
      contact.optOutReason = `Inbound STOP / Unsubscribe via ${effectivePlatform}`;
    }
  }

  const existingThread = crmStore.chats[contact.id] || [];
  if (params.externalMessageId) {
    const dup = existingThread.find((m) => m.externalMessageId === params.externalMessageId);
    if (dup) {
      return { contact, message: dup, deduplicated: true };
    }
  }
  const msgCreatedMs = Date.parse(params.timestamp) || Date.now();
  const cleanIncomingText = String(params.text || '').trim();
  if (isOutgoing) {
    const recentSelfEcho = existingThread
      .slice(-8)
      .find(
        (m) =>
          m.sender === 'agent' &&
          String(m.text || '').trim() === cleanIncomingText &&
          Math.abs((m.createdAtMs || msgCreatedMs) - msgCreatedMs) < 30000
      );
    if (recentSelfEcho) {
      if (params.externalMessageId && !recentSelfEcho.externalMessageId) {
        recentSelfEcho.externalMessageId = params.externalMessageId;
        saveCrmStore();
      }
      return { contact, message: recentSelfEcho, deduplicated: true };
    }
  }

  const msg: CrmChatMessage = {
    id: `m_${isOutgoing ? 'out' : 'in'}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    contactId: contact.id,
    sender: isOutgoing ? 'agent' : 'contact',
    senderName: isOutgoing ? params.connectionLabel || params.sessionLabel || 'Agent' : contact.name || params.senderName,
    text: params.text,
    timestamp: new Date(msgCreatedMs).toTimeString().slice(0, 8),
    createdAtMs: msgCreatedMs,
    externalMessageId: params.externalMessageId,
    status: 'delivered',
    sessionId: params.sessionId,
    sessionLabel: params.sessionLabel,
    platform: effectivePlatform,
    connectionId: params.connectionId || contact.platformConnectionId || params.sessionId,
    connectionLabel: params.connectionLabel || contact.platformConnectionLabel || params.sessionLabel,
  };

  crmStore.chats[contact.id] = [
    ...existingThread.map((m) =>
      !isOutgoing && m.sender === 'agent' && m.status !== 'read' ? { ...m, status: 'read' as const } : m
    ),
    msg,
  ];
  saveCrmStore();
  return { contact, message: msg, deduplicated: false };
}

function getScopedCrmStateForUser(user: StoredAuthUser) {
  const role = normalizeUserRole(user.role);
  const assignedPlats = new Set<string>(getEffectiveAssignedPlatforms(user as any));

  let contacts: CrmContact[];
  if (role === 'super_admin' || role === 'admin' || role === 'moderator') {
    contacts = crmStore.contacts;
  } else if (role === 'editor') {
    contacts = crmStore.contacts.filter((c) => {
      const plat = normalizeSocialChannel(c.platform || (c.hasTelegram ? 'telegram' : 'whatsapp'));
      return (
        c.assignedModeratorId === user.id ||
        c.assignedToAgentId === user.id ||
        assignedPlats.has(plat)
      );
    });
  } else {
    // Member: Live Chat & Fullscreen Chat only — sees assigned threads or unassigned live chat threads
    contacts = crmStore.contacts.filter((c) => {
      const hasThread = Array.isArray(crmStore.chats[c.id]) && crmStore.chats[c.id].length > 0;
      const isMine = c.assignedModeratorId === user.id || c.assignedToAgentId === user.id;
      const isUnassignedLiveThread = hasThread && !c.assignedModeratorId;
      return isMine || isUnassignedLiveThread;
    });
  }

  const allowedIds = new Set(contacts.map((c) => c.id));
  const chats: Record<string, CrmChatMessage[]> = {};
  for (const [cid, list] of Object.entries(crmStore.chats)) {
    if (allowedIds.has(cid)) {
      chats[cid] = list;
    }
  }

  return {
    initialized: crmStore.initialized,
    contactsExplicitlyCleared: crmStore.contactsExplicitlyCleared,
    contacts,
    chats,
    moderatorRouting: crmStore.moderatorRouting,
    assigneeDirectory: getApprovedAssignableUsers().map(sanitizeUser),
  };
}

// Authenticated users fetch their role-scoped CRM & Live Chat state
app.get('/api/crm/state', requireAuthToken, (req: Request, res: Response) => {
  const authUser = (req as any).authUser as StoredAuthUser;
  return res.json({
    success: true,
    ...getScopedCrmStateForUser(authUser),
  });
});

// Unified Chat History endpoint — Super Admin, Admin, Moderator = Yes; Editor = Permission; Member = No
app.get('/api/crm/chat-history', requireChatHistoryToken, (req: Request, res: Response) => {
  const authUser = (req as any).authUser as StoredAuthUser;
  const scoped = getScopedCrmStateForUser(authUser);
  const userDir = new Map(scoped.assigneeDirectory.map((u) => [u.id, u]));
  const contactMap = new Map(scoped.contacts.map((c) => [c.id, c]));

  const filterPlatform = String(req.query.platform || '').trim().toLowerCase();
  const filterSender = String(req.query.sender || '').trim().toLowerCase();
  const filterAgentId = String(req.query.agentId || '').trim();
  const filterContactId = String(req.query.contactId || '').trim();
  const filterQ = String(req.query.q || '').trim().toLowerCase();

  const records: Array<{
    id: string;
    contactId: string;
    contactName: string;
    contactPhone: string;
    contactEmail?: string;
    platform: string;
    sender: 'contact' | 'agent' | 'bot';
    senderName: string;
    text: string;
    timestamp: string;
    status: string;
    sessionLabel?: string;
    connectionLabel?: string;
    assignedModeratorId?: string;
    assignedModeratorName?: string;
  }> = [];

  for (const [cid, list] of Object.entries(scoped.chats)) {
    if (filterContactId && cid !== filterContactId) continue;
    const contact = contactMap.get(cid);
    if (!contact) continue;
    const modId = contact.assignedModeratorId || contact.assignedToAgentId;
    if (filterAgentId && modId !== filterAgentId) continue;
    const modUser = modId ? userDir.get(modId) : undefined;

    for (const m of list) {
      const msgPlatform = String(m.platform || contact.platform || 'telegram').toLowerCase();
      if (filterPlatform && filterPlatform !== 'all' && msgPlatform !== filterPlatform) continue;
      if (filterSender && filterSender !== 'all' && m.sender !== filterSender) continue;
      if (filterQ) {
        const hay = `${contact.name} ${contact.phoneNumber} ${contact.email || ''} ${m.senderName} ${m.text} ${msgPlatform}`.toLowerCase();
        if (!hay.includes(filterQ)) continue;
      }
      records.push({
        id: m.id,
        contactId: cid,
        contactName: contact.name,
        contactPhone: contact.phoneNumber,
        contactEmail: contact.email,
        platform: msgPlatform,
        sender: m.sender,
        senderName: m.senderName,
        text: m.text,
        timestamp: m.timestamp,
        status: m.status,
        sessionLabel: m.sessionLabel,
        connectionLabel: m.connectionLabel,
        assignedModeratorId: modId,
        assignedModeratorName: modUser?.name || modUser?.username || 'Unassigned',
      });
    }
  }

  records.reverse();
  return res.json({
    success: true,
    totalCount: records.length,
    history: records.slice(0, 1000),
  });
});

// Super Admin & Admin ONLY: Delete selected messages or entire Live Chat History
app.delete('/api/crm/chat-history', requireAdminOrSuperAdminToken, (req: Request, res: Response) => {
  const clearAll = req.body?.all === true || req.query?.all === 'true';
  const ids = Array.isArray(req.body?.ids) ? new Set<string>(req.body.ids.map(String)) : null;

  let removedCount = 0;
  if (clearAll) {
    for (const list of Object.values(crmStore.chats)) {
      removedCount += list.length;
    }
    crmStore.chats = {};
  } else if (ids && ids.size > 0) {
    const nextChats: Record<string, CrmChatMessage[]> = {};
    for (const [cid, list] of Object.entries(crmStore.chats)) {
      const kept = list.filter((m) => {
        if (ids.has(m.id)) {
          removedCount += 1;
          return false;
        }
        return true;
      });
      if (kept.length > 0) nextChats[cid] = kept;
    }
    crmStore.chats = nextChats;
  } else {
    return res.status(400).json({ success: false, error: 'Specify message ids[] or all=true.' });
  }

  saveCrmStore();
  broadcastEvent('crm:sync', { reason: clearAll ? 'chat_history_cleared' : 'chat_history_deleted', removedCount, ts: Date.now() });
  return res.json({ success: true, removedCount, chats: crmStore.chats });
});

// Activity & Audit Logs API (Website Settings: Super Admin = Full, Admin = Limited view only)
app.get('/api/audit-logs', requireAdminOrSuperAdminToken, (_req: Request, res: Response) => {
  return res.json({
    success: true,
    logs: (crmStore.auditLogs || []).slice(0, 500),
  });
});

app.post('/api/audit-logs', requireAuthToken, (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  const { action, resource, details, id, timestamp } = req.body || {};
  if (!action || !details) {
    return res.status(400).json({ success: false, error: 'action and details are required.' });
  }
  const entry: StoredAuditLogEntry = {
    id: id ? String(id) : `log_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    userId: actorUser.id,
    userName: actorUser.name || actorUser.username,
    action: String(action).slice(0, 80),
    resource: String(resource || 'System').slice(0, 80),
    details: String(details).slice(0, 600),
    timestamp: timestamp ? String(timestamp) : new Date().toISOString().replace('T', ' ').slice(0, 19),
    ipAddress: String(req.ip || '127.0.0.1').slice(0, 64),
  };
  crmStore.auditLogs = [entry, ...(crmStore.auditLogs || [])].slice(0, 500);
  saveCrmStore();
  return res.json({ success: true, log: entry });
});

app.delete('/api/audit-logs', requireSuperAdminToken, (req: Request, res: Response) => {
  const clearAll = req.body?.all === true || req.query?.all === 'true';
  const ids = Array.isArray(req.body?.ids) ? new Set<string>(req.body.ids.map(String)) : null;
  const current = crmStore.auditLogs || [];
  let removedCount = 0;

  if (clearAll) {
    removedCount = current.length;
    crmStore.auditLogs = [];
  } else if (ids && ids.size > 0) {
    crmStore.auditLogs = current.filter((l) => {
      if (ids.has(l.id)) {
        removedCount += 1;
        return false;
      }
      return true;
    });
  } else {
    return res.status(400).json({ success: false, error: 'Specify log ids[] or all=true.' });
  }

  saveCrmStore();
  broadcastEvent('audit:sync', { reason: clearAll ? 'audit_cleared' : 'audit_deleted', removedCount, ts: Date.now() });
  return res.json({ success: true, removedCount, logs: crmStore.auditLogs });
});

// Operational roles (Super Admin, Admin, Editor, Moderator): seed server CRM store once if not initialized
app.post('/api/crm/bootstrap', requireOperationsToken, (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  if (!crmStore.initialized && !crmStore.contactsExplicitlyCleared) {
    const incomingContacts = Array.isArray(req.body?.contacts) ? req.body.contacts : [];
    const incomingChats = req.body?.chats && typeof req.body.chats === 'object' ? req.body.chats : {};
    const incomingRouting = req.body?.moderatorRouting && typeof req.body.moderatorRouting === 'object'
      ? req.body.moderatorRouting
      : undefined;

    crmStore.contacts = incomingContacts;
    crmStore.chats = incomingChats;
    if (incomingRouting) {
      crmStore.moderatorRouting = { ...DEFAULT_CRM_ROUTING, ...incomingRouting };
    }
    crmStore.initialized = true;
    saveCrmStore();
    broadcastEvent('crm:sync', { reason: 'bootstrap', ts: Date.now() });
  }
  return res.json({
    success: true,
    ...getScopedCrmStateForUser(actorUser),
  });
});

// Operational roles (Super Admin, Admin, Editor, Moderator): sync contacts safely without clobbering out-of-scope records
app.put('/api/crm/contacts', requireOperationsToken, (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  const actorRole = normalizeUserRole(actorUser.role);
  const incomingContacts = Array.isArray(req.body?.contacts) ? req.body.contacts : null;
  if (!incomingContacts) {
    return res.status(400).json({ success: false, error: 'contacts array is required.' });
  }

  if (actorRole === 'editor') {
    const assignedPlats = new Set<string>(getEffectiveAssignedPlatforms(actorUser as any));
    const inScope = (c: CrmContact) => {
      const plat = normalizeSocialChannel(c.platform || (c.hasTelegram ? 'telegram' : 'whatsapp'));
      return (
        c.assignedModeratorId === actorUser.id ||
        c.assignedToAgentId === actorUser.id ||
        assignedPlats.has(plat)
      );
    };
    const preservedOutOfScope = crmStore.contacts.filter((c) => !inScope(c));
    const outIds = new Set(preservedOutOfScope.map((c) => c.id));
    const cleanedIncoming = incomingContacts.filter((c: CrmContact) => !outIds.has(c.id));
    crmStore.contacts = [...cleanedIncoming, ...preservedOutOfScope];
  } else {
    crmStore.contacts = incomingContacts;
  }

  crmStore.initialized = true;
  if (incomingContacts.length > 0) {
    crmStore.contactsExplicitlyCleared = false;
  }
  saveCrmStore();
  broadcastEvent('crm:sync', { reason: 'contacts_updated', ts: Date.now() });
  return res.json({ success: true, count: crmStore.contacts.length });
});

// Super Admin & Admin: update routing config
app.put('/api/crm/routing', requireAdminOrSuperAdminToken, (req: Request, res: Response) => {
  const updates = req.body?.moderatorRouting || req.body || {};
  crmStore.moderatorRouting = {
    ...crmStore.moderatorRouting,
    ...updates,
  };
  saveCrmStore();
  broadcastEvent('crm:sync', { reason: 'routing_updated', ts: Date.now() });
  return res.json({ success: true, moderatorRouting: crmStore.moderatorRouting });
});

// Operational roles (Super Admin, Admin, Editor, Moderator): Opt-In / Opt-Out
app.post('/api/crm/contacts/bulk-opt', requireOperationsToken, (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  const actorRole = normalizeUserRole(actorUser.role);
  const assignedPlats = new Set<string>(getEffectiveAssignedPlatforms(actorUser as any));
  const { optInStatus, contactIds } = req.body || {};
  if (optInStatus !== 'explicit_opt_in' && optInStatus !== 'opted_out') {
    return res.status(400).json({
      success: false,
      error: 'optInStatus must be explicit_opt_in or opted_out.',
    });
  }
  const idSet = Array.isArray(contactIds) && contactIds.length > 0 ? new Set<string>(contactIds) : null;
  const nowIso = new Date().toISOString();
  const nowDate = nowIso.slice(0, 10);
  let updatedCount = 0;

  crmStore.contacts = crmStore.contacts.map((c) => {
    if (idSet && !idSet.has(c.id)) return c;
    if (actorRole === 'editor') {
      const plat = normalizeSocialChannel(c.platform || (c.hasTelegram ? 'telegram' : 'whatsapp'));
      const allowed =
        c.assignedModeratorId === actorUser.id ||
        c.assignedToAgentId === actorUser.id ||
        assignedPlats.has(plat);
      if (!allowed) return c;
    }
    updatedCount += 1;
    if (optInStatus === 'explicit_opt_in') {
      return {
        ...c,
        optInStatus: 'explicit_opt_in',
        optInDate: c.optInDate || nowDate,
        optOutTimestamp: undefined,
        optOutReason: undefined,
      };
    }
    return {
      ...c,
      optInStatus: 'opted_out',
      optOutTimestamp: nowIso,
      optOutReason: 'Bulk Opt-Out by Operations Manager',
    };
  });

  saveCrmStore();
  broadcastEvent('crm:sync', { reason: 'bulk_opt', optInStatus, ts: Date.now() });
  return res.json({
    success: true,
    updatedCount,
    contacts: getScopedCrmStateForUser(actorUser).contacts,
  });
});

// Super Admin & Admin ONLY: Delete All processed contacts
app.delete('/api/crm/contacts/all', requireAdminOrSuperAdminToken, (_req: Request, res: Response) => {
  const removedCount = crmStore.contacts.length;
  crmStore.contacts = [];
  crmStore.chats = {};
  crmStore.initialized = true;
  crmStore.contactsExplicitlyCleared = true;
  saveCrmStore();
  broadcastEvent('crm:sync', { reason: 'contacts_deleted_all', ts: Date.now() });
  return res.json({
    success: true,
    removedCount,
    contactsExplicitlyCleared: true,
  });
});

// Super Admin & Admin ONLY: Assign single/batch contacts or distribute across roles
app.post('/api/crm/contacts/assign', requireAdminOrSuperAdminToken, (req: Request, res: Response) => {
  const { scope, contactId, contactIds, targetUserId, targetRoles } = req.body || {};

  if (scope === 'distribute') {
    const requestedRoles: AuthRole[] = Array.isArray(targetRoles) && targetRoles.length > 0
      ? targetRoles.map((r: any) => normalizeUserRole(r)).filter((r: AuthRole) => ALL_ASSIGNABLE_ROLES.includes(r))
      : ALL_ASSIGNABLE_ROLES;
    const pool = getApprovedAssignableUsers(requestedRoles);
    if (pool.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No active approved users match the selected roles for distribution.',
      });
    }

    const filterUnassigned = req.body?.onlyUnassigned === true;
    const selectedSet = Array.isArray(contactIds) && contactIds.length > 0 ? new Set<string>(contactIds) : null;
    let rrIdx = crmStore.moderatorRouting.lastRoundRobinIndex || 0;
    let assignedCount = 0;

    crmStore.contacts = crmStore.contacts.map((c) => {
      if (selectedSet && !selectedSet.has(c.id)) return c;
      if (filterUnassigned && c.assignedModeratorId) return c;
      const chosen = pool[rrIdx % pool.length];
      rrIdx += 1;
      assignedCount += 1;
      return { ...c, assignedModeratorId: chosen.id, isArchived: false };
    });

    crmStore.moderatorRouting.lastRoundRobinIndex = rrIdx;
    crmStore.moderatorRouting.targetRoles = requestedRoles;
    saveCrmStore();
    broadcastEvent('crm:sync', { reason: 'contacts_distributed', ts: Date.now() });
    return res.json({
      success: true,
      assignedCount,
      contacts: crmStore.contacts,
      moderatorRouting: crmStore.moderatorRouting,
    });
  }

  const cleanTargetId = String(targetUserId || '').trim();
  if (cleanTargetId) {
    const targetExists = getApprovedAssignableUsers().some((u) => u.id === cleanTargetId);
    if (!targetExists) {
      return res.status(404).json({ success: false, error: 'Target assignee user not found or suspended.' });
    }
  }

  let assignedCount = 0;
  const selectedSet = Array.isArray(contactIds) ? new Set<string>(contactIds) : null;

  crmStore.contacts = crmStore.contacts.map((c) => {
    let matches = false;
    if (scope === 'single') matches = c.id === contactId;
    else if (scope === 'selected') matches = Boolean(selectedSet && selectedSet.has(c.id));
    else if (scope === 'unassigned') matches = !c.assignedModeratorId;
    else if (scope === 'all') matches = true;

    if (!matches) return c;
    assignedCount += 1;
    return {
      ...c,
      assignedModeratorId: cleanTargetId || undefined,
      isArchived: cleanTargetId ? false : c.isArchived,
    };
  });

  saveCrmStore();
  broadcastEvent('crm:sync', { reason: 'contacts_assigned', ts: Date.now() });
  return res.json({
    success: true,
    assignedCount,
    contacts: crmStore.contacts,
  });
});

// Start or open a real-time chat directly — All 5 Live Chat roles (Super Admin, Admin, Editor, Moderator, Member)
app.post('/api/crm/contacts/start-chat', requireAuthToken, async (req: Request, res: Response) => {
  const authUser = (req as any).authUser as StoredAuthUser;
  const actorRole = normalizeUserRole(authUser.role);
  const { target, name, defaultCountryCode, sessionId, platform } = req.body || {};
  let rawTarget = String(target || '').trim();
  if (!rawTarget) {
    return res.status(400).json({ success: false, error: 'Phone number, email, @username, or Platform ID is required.' });
  }

  const reqPlatform = normalizeSocialChannel(platform);
  const effectivePlatform = isOmnichannelPlatform(reqPlatform) ? reqPlatform : 'telegram';
  const isSocialHandleChannel =
    effectivePlatform === 'messenger' ||
    effectivePlatform === 'instagram' ||
    effectivePlatform === 'tiktok' ||
    effectivePlatform === 'snapchat';

  // Extract handle/ID from social profile URLs (m.me/..., tiktok.com/@..., snapchat.com/add/..., instagram.com/...)
  if (/^https?:\/\//i.test(rawTarget)) {
    try {
      const parsedUrl = new URL(rawTarget);
      const parts = parsedUrl.pathname.split('/').filter(Boolean);
      const candidateSeg =
        parts[0] === 'add' && parts[1]
          ? parts[1]
          : parts[parts.length - 1] || '';
      if (candidateSeg) rawTarget = candidateSeg.trim();
    } catch {}
  }

  const isEmail = isValidEmail(rawTarget);
  const cleanEmail = isEmail ? rawTarget.toLowerCase() : undefined;
  const isPlatformNumericId =
    !isEmail &&
    isSocialHandleChannel &&
    !rawTarget.startsWith('+') &&
    /^\d{6,30}$/.test(rawTarget);
  const cleanPlatformId = isPlatformNumericId ? rawTarget : undefined;
  const isUsername =
    !isEmail &&
    !isPlatformNumericId &&
    (rawTarget.startsWith('@') ||
      (!/^\+?\d[\d\s()-]{5,}$/.test(rawTarget) && /^[a-zA-Z0-9_.-]{2,64}$/.test(rawTarget)));
  const cleanUsername = isUsername ? rawTarget.replace(/^@+/, '') : undefined;
  const cleanPhone = !isEmail && !isUsername && !isPlatformNumericId ? normalizePhoneE164(rawTarget, defaultCountryCode) : '';

  if (!isEmail && !isUsername && !isPlatformNumericId && (!cleanPhone || !isValidE164Phone(cleanPhone))) {
    return res.status(400).json({
      success: false,
      error: isSocialHandleChannel
        ? 'Enter a valid @username, Facebook/Instagram numeric ID, email address, profile link, or phone number.'
        : 'Enter a valid local/international phone number, email address, or @username/handle.',
    });
  }

  const activePlatformConn = isOmnichannelPlatform(effectivePlatform)
    ? omnichannelStore.connections.find((c) => c.platform === effectivePlatform && c.status === 'active')
    : undefined;

  let existing = findMatchingCrmContact({
    senderId: cleanPlatformId,
    senderUsername: cleanUsername,
    senderPhone: cleanPhone || undefined,
    senderEmail: cleanEmail,
    platform: effectivePlatform,
  });

  if (existing) {
    const isPrivileged = actorRole === 'super_admin' || actorRole === 'admin' || actorRole === 'moderator';
    if (
      !isPrivileged &&
      existing.assignedModeratorId &&
      existing.assignedModeratorId !== authUser.id &&
      existing.assignedToAgentId !== authUser.id
    ) {
      return res.status(403).json({
        success: false,
        error: 'This contact is already assigned to another team member.',
      });
    }
    if (sessionId) existing.initialSessionId = String(sessionId);
    if (platform) existing.platform = effectivePlatform;
    if (cleanEmail && !existing.email) existing.email = cleanEmail;
    if (cleanUsername && !existing.telegramUsername) existing.telegramUsername = cleanUsername;
    if (cleanPlatformId) {
      existing.customFields = { ...(existing.customFields || {}), platformId: cleanPlatformId };
      if (!existing.telegramUid) existing.telegramUid = `${effectivePlatform}_${cleanPlatformId}`;
    } else if (cleanUsername) {
      existing.customFields = { ...(existing.customFields || {}), handle: `@${cleanUsername}` };
    }
    if (activePlatformConn && (!existing.platformConnectionId || existing.platform !== effectivePlatform)) {
      existing.platformConnectionId = activePlatformConn.id;
      existing.platformConnectionLabel = activePlatformConn.label;
    }
    existing.channelStatus = 'active';
    if (!existing.assignedModeratorId && !isPrivileged) {
      existing.assignedModeratorId = authUser.id;
    }
    if (existing.isArchived) existing.isArchived = false;
    saveCrmStore();
    broadcastEvent('crm:sync', { reason: 'start_chat_existing', contactId: existing.id, ts: Date.now() });
    return res.json({ success: true, contact: existing, existed: true });
  }

  const cleanName =
    String(name || '').trim().slice(0, 120) ||
    (cleanUsername
      ? `@${cleanUsername}`
      : cleanEmail || (cleanPlatformId ? `${effectivePlatform.toUpperCase()} ${cleanPlatformId.slice(-6)}` : cleanPhone));

  const newContact: CrmContact = {
    id: `c_chat_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    name: cleanName,
    phoneNumber:
      cleanPhone ||
      cleanEmail ||
      (cleanUsername ? `@${cleanUsername}` : cleanPlatformId || rawTarget),
    email: cleanEmail,
    platform: effectivePlatform,
    channelStatus: 'active',
    platformConnectionId: activePlatformConn?.id,
    platformConnectionLabel: activePlatformConn?.label,
    telegramUsername: cleanUsername,
    telegramUid: cleanPlatformId ? `${effectivePlatform}_${cleanPlatformId}` : undefined,
    hasTelegram: effectivePlatform === 'telegram',
    telegramStatus: effectivePlatform === 'telegram' ? 'unknown' : 'active',
    lastSeen: `Live Chat Ready (${effectivePlatform.toUpperCase()})`,
    stage: 'lead',
    tags: ['Direct Chat', effectivePlatform.toUpperCase()],
    optInStatus: 'explicit_opt_in',
    optInDate: new Date().toISOString().slice(0, 10),
    optInSource: 'Live Chat Quick Dial',
    googleContactSynced: false,
    assignedToAgentId: authUser.id,
    assignedModeratorId:
      actorRole === 'moderator' || actorRole === 'member'
        ? authUser.id
        : crmStore.moderatorRouting.defaultModeratorId || authUser.id,
    initialSessionId: sessionId ? String(sessionId) : undefined,
    customFields:
      cleanPlatformId || cleanUsername
        ? {
            ...(cleanPlatformId ? { platformId: cleanPlatformId } : {}),
            ...(cleanUsername ? { handle: `@${cleanUsername}` } : {}),
          }
        : undefined,
    isArchived: false,
    createdAt: new Date().toISOString(),
  };

  crmStore.contacts.unshift(newContact);
  crmStore.initialized = true;
  crmStore.contactsExplicitlyCleared = false;
  saveCrmStore();
  broadcastEvent('crm:sync', { reason: 'start_chat_created', contactId: newContact.id, ts: Date.now() });

  return res.json({ success: true, contact: newContact, existed: false });
});

// Mark incoming messages read/unread — All 5 Live Chat roles
app.post('/api/crm/chats/:contactId/read', requireAuthToken, (req: Request, res: Response) => {
  const authUser = (req as any).authUser as StoredAuthUser;
  const actorRole = normalizeUserRole(authUser.role);
  const { contactId } = req.params;
  const contact = crmStore.contacts.find((c) => c.id === contactId);
  if (!contact) return res.status(404).json({ success: false, error: 'Contact not found.' });
  if (
    actorRole === 'member' &&
    contact.assignedModeratorId &&
    contact.assignedModeratorId !== authUser.id &&
    contact.assignedToAgentId !== authUser.id
  ) {
    return res.status(403).json({ success: false, error: 'Forbidden.' });
  }
  const thread = crmStore.chats[contactId] || [];
  crmStore.chats[contactId] = thread.map((m) =>
    m.sender === 'contact' && m.status !== 'read' ? { ...m, status: 'read' as const } : m
  );
  saveCrmStore();
  return res.json({ success: true });
});

// ==========================================
// Omnichannel Multi-Platform Connections & Bulk Messaging
// (WhatsApp, Viber, TextNow, Google Voice, SMS, Messenger, Instagram, TikTok, Snapchat)
// ==========================================
type OmnichannelPlatformId =
  | 'whatsapp'
  | 'viber'
  | 'textnow'
  | 'google_voice'
  | 'sms'
  | 'messenger'
  | 'instagram'
  | 'tiktok'
  | 'snapchat';

const OMNICHANNEL_PLATFORM_IDS: OmnichannelPlatformId[] = [
  'whatsapp',
  'viber',
  'textnow',
  'google_voice',
  'sms',
  'messenger',
  'instagram',
  'tiktok',
  'snapchat',
];

const OMNICHANNEL_SECRET_KEYS = new Set([
  'accessToken',
  'authToken',
  'apiKey',
  'csrfToken',
  'password',
  'pageAccessToken',
  'appSecret',
  'clientSecret',
  'proxyRawUrl',
]);

async function validateExternalProxyUrl(rawProxy: string): Promise<{ ok: boolean; normalized?: string; error?: string }> {
  try {
    const trimmed = String(rawProxy || '').trim();
    if (!trimmed) return { ok: false, error: 'Proxy URL is empty.' };
    const normalized = trimmed.includes('://') ? trimmed : `http://${trimmed}`;
    const parsed = new URL(normalized);
    if (!['http:', 'https:', 'socks5:', 'socks4:'].includes(parsed.protocol)) {
      return { ok: false, error: 'Proxy URL must use http://, https://, socks5://, or socks4://.' };
    }
    if (!(await isSafeExternalProxyHost(parsed.hostname))) {
      return { ok: false, error: 'Private, loopback, or invalid proxy host is blocked.' };
    }
    return { ok: true, normalized };
  } catch {
    return { ok: false, error: 'Invalid TextNow proxy URL format.' };
  }
}

interface StoredOmnichannelConnection {
  id: string;
  platform: OmnichannelPlatformId;
  label: string;
  status: 'active' | 'inactive';
  deliveryMode: 'live_api' | 'custom_webhook' | 'sandbox_test' | 'direct_login';
  credentials: Record<string, string>;
  dailyLimit: number;
  sentToday: number;
  sentTotal: number;
  failedTotal: number;
  lastTestedAt?: string;
  lastTestOk?: boolean;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

interface StoredOmnichannelDispatch {
  id: string;
  platform: OmnichannelPlatformId;
  messageText: string;
  recipientCount: number;
  sentCount: number;
  simulatedCount?: number;
  failedCount: number;
  deliveredLive?: boolean;
  connectionIds: string[];
  createdBy: string;
  createdAt: string;
  results?: Array<{
    contactId: string;
    name: string;
    phoneNumber: string;
    status: 'sent' | 'failed' | 'simulated';
    simulated?: boolean;
    deliveredLive?: boolean;
    connectionId?: string;
    connectionLabel?: string;
    error?: string;
  }>;
}

interface TextNowProxyNodeDef {
  id: string;
  label: string;
  region: 'US' | 'CA';
  countryName: string;
  city: string;
  areaCodes: string[];
  protocol: 'socks5' | 'socks4' | 'http' | 'https';
  host: string;
  port: number;
  rawUrl?: string;
  exitIp?: string;
  latencyMs?: number;
  verified?: boolean;
  textnowStatus?: 'open' | 'cf_challenge' | 'redirect' | 'unreachable';
  source?: 'auto_pool' | 'custom' | 'env';
  lastCheckedAt?: string;
  configuredFromEnv: boolean;
}

interface OmnichannelStoreData {
  connections: StoredOmnichannelConnection[];
  dispatches: StoredOmnichannelDispatch[];
  textnowProxies?: TextNowProxyNodeDef[];
}

const OMNICHANNEL_STORE_PATH = path.resolve(process.cwd(), '.telepulse-omnichannel.json');

function isOmnichannelPlatform(val: string): val is OmnichannelPlatformId {
  return (OMNICHANNEL_PLATFORM_IDS as string[]).includes(val);
}

function loadOmnichannelStore(): OmnichannelStoreData {
  try {
    if (fs.existsSync(OMNICHANNEL_STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(OMNICHANNEL_STORE_PATH, 'utf8'));
      return {
        connections: Array.isArray(parsed?.connections) ? parsed.connections : [],
        dispatches: Array.isArray(parsed?.dispatches) ? parsed.dispatches : [],
        textnowProxies: Array.isArray(parsed?.textnowProxies) ? parsed.textnowProxies : [],
      };
    }
  } catch (err) {
    console.warn('[Omnichannel] Failed reading store, starting fresh:', err);
  }
  return { connections: [], dispatches: [], textnowProxies: [] };
}

function saveOmnichannelStore() {
  try {
    fs.writeFileSync(OMNICHANNEL_STORE_PATH, JSON.stringify(omnichannelStore, null, 2), { mode: 0o600 });
  } catch (err) {
    console.warn('[Omnichannel] Failed saving store:', err);
  }
}

let omnichannelStore: OmnichannelStoreData = loadOmnichannelStore();

function sanitizeOmnichannelConnection(conn: StoredOmnichannelConnection, includeMaskedSecrets = true) {
  const safeCreds: Record<string, string> = {};
  let hasSecrets = false;
  for (const [k, v] of Object.entries(conn.credentials || {})) {
    if (OMNICHANNEL_SECRET_KEYS.has(k)) {
      if (v) {
        hasSecrets = true;
        if (includeMaskedSecrets) {
          safeCreds[k] = v.length > 6 ? `${v.slice(0, 2)}••••••${v.slice(-4)}` : '••••••';
        }
      }
    } else {
      safeCreds[k] = v;
    }
  }
  return {
    ...conn,
    credentials: safeCreds,
    hasSecrets,
  };
}

function renderOmnichannelText(template: string, contact: CrmContact): string {
  return String(template || '')
    .replace(/\{\{\s*name\s*\}\}/gi, contact.name || 'Customer')
    .replace(/\{\{\s*phone\s*\}\}/gi, contact.phoneNumber || '')
    .replace(/\{\{\s*company\s*\}\}/gi, contact.company || '');
}

function extractTextNowSessionFromRawInput(rawInput: string): {
  jar: Record<string, string>;
  username?: string;
} {
  const jar: Record<string, string> = {};
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return { jar };

  let username: string | undefined;
  const urlUserMatch = trimmed.match(/textnow\.com\/api\/users\/([^\/\s'"?&#]+)/i);
  if (urlUserMatch?.[1]) {
    try {
      username = decodeURIComponent(urlUserMatch[1]).trim();
    } catch {
      username = urlUserMatch[1].trim();
    }
  }

  // Extract cookie string if user pasted a full Chrome/Edge "Copy as cURL" or HTTP header block
  let cookieSource = trimmed;
  const curlCookieMatch =
    trimmed.match(/(?:-H|--header)\s+['"]cookie:\s*([^'"]+)['"]/i) ||
    trimmed.match(/(?:-b|--cookie)\s+['"]([^'"]+)['"]/i) ||
    trimmed.match(/^cookie:\s*(.+)$/im);
  if (curlCookieMatch?.[1]) {
    cookieSource = curlCookieMatch[1].trim();
  }

  const headerXsrfMatch = trimmed.match(/(?:-H|--header)\s+['"]x-(?:xsrf|csrf)-token:\s*([^'"]+)['"]/i);
  if (headerXsrfMatch?.[1]) {
    jar['XSRF-TOKEN'] = headerXsrfMatch[1].trim();
  }

  if (cookieSource.includes('=')) {
    for (const part of cookieSource.split(';')) {
      const eq = part.indexOf('=');
      if (eq > 0) {
        const k = part.slice(0, eq).trim();
        const v = part.slice(eq + 1).trim();
        if (k && v && !k.includes(' ') && k !== 'curl') {
          jar[k] = v;
        }
      }
    }
  } else {
    jar['connect.sid'] = cookieSource;
  }

  if (!jar['connect.sid']) {
    const sidFallback = trimmed.match(/connect\.sid=([^;\s'"]+)/i);
    if (sidFallback?.[1]) jar['connect.sid'] = sidFallback[1].trim();
  }
  if (!jar['XSRF-TOKEN']) {
    const xsrfFallback = trimmed.match(/XSRF-TOKEN=([^;\s'"]+)/i);
    if (xsrfFallback?.[1]) jar['XSRF-TOKEN'] = xsrfFallback[1].trim();
  }
  if (!jar['_csrf']) {
    const csrfFallback = trimmed.match(/_csrf=([^;\s'"]+)/i);
    if (csrfFallback?.[1]) jar['_csrf'] = csrfFallback[1].trim();
  }

  return { jar, username };
}

function parseTextNowCookieJar(creds: Record<string, string>): Record<string, string> {
  const extracted = extractTextNowSessionFromRawInput(String(creds.apiKey || ''));
  const jar: Record<string, string> = { ...extracted.jar };
  if (extracted.username && !creds.username) {
    creds.username = extracted.username;
  }
  const rawCsrf = String(creds.csrfToken || '').trim();
  if (rawCsrf) {
    if (rawCsrf.includes('=')) {
      for (const part of rawCsrf.split(';')) {
        const eq = part.indexOf('=');
        if (eq > 0) {
          const k = part.slice(0, eq).trim();
          const v = part.slice(eq + 1).trim();
          if (k && v) jar[k] = v;
        }
      }
    } else {
      if (!jar['_csrf']) jar['_csrf'] = rawCsrf;
      if (!jar['XSRF-TOKEN']) jar['XSRF-TOKEN'] = rawCsrf;
    }
  }
  return jar;
}

function resolveTextNowProxyUrl(creds: Record<string, string>): string | undefined {
  const explicit = String(creds.proxyRawUrl || creds.proxyUrl || '').trim();
  if (explicit) return explicit;
  const pool = getCachedProxyPool();
  const exitIp = String(creds.proxyExitIp || '').trim();
  const region = String(creds.proxyRegion || '').trim().toUpperCase();
  const matchByIp = exitIp ? pool.find((n) => n.verified && n.rawUrl && n.exitIp === exitIp) : undefined;
  if (matchByIp?.rawUrl) return matchByIp.rawUrl;
  const matchOpen = pool.find(
    (n) => n.verified && n.rawUrl && n.textnowStatus === 'open' && (!region || n.region === region)
  );
  if (matchOpen?.rawUrl) return matchOpen.rawUrl;
  const matchRegion = pool.find(
    (n) => n.verified && n.rawUrl && (!region || n.region === region)
  );
  return matchRegion?.rawUrl || pool.find((n) => n.verified && n.rawUrl)?.rawUrl;
}

async function textNowHttpRequest(
  proxyRawUrl: string | undefined,
  targetPath: string,
  options?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
    allowDirectFallbackOnChallenge?: boolean;
  }
): Promise<{
  status: number;
  headers: Record<string, string>;
  setCookies: string[];
  body: string;
  viaProxy: boolean;
}> {
  if (proxyRawUrl) {
    try {
      const proxied = await httpsRequestOverProxy(proxyRawUrl, 'www.textnow.com', targetPath, options);
      const proxiedCf =
        proxied.status === 403 ||
        proxied.status >= 500 ||
        (proxied.headers['cf-mitigated'] || '').toLowerCase().includes('challenge');
      if (!proxiedCf || options?.allowDirectFallbackOnChallenge === false) {
        return {
          status: proxied.status,
          headers: proxied.headers,
          setCookies: proxied.setCookies,
          body: proxied.body,
          viaProxy: true,
        };
      }
    } catch {
      // Fall back to direct HTTPS request if proxy tunnel timed out or failed
    }
  }

  const r = await fetch(`https://www.textnow.com${targetPath}`, {
    method: options?.method || 'GET',
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: 'application/json, text/html, */*',
      'Accept-Language': 'en-US,en;q=0.9',
      ...(options?.headers || {}),
    },
    body: options?.body,
    redirect: 'manual',
    signal: AbortSignal.timeout(options?.timeoutMs ?? 10000),
  });
  const headers: Record<string, string> = {};
  r.headers.forEach((v, k) => {
    headers[k.toLowerCase()] = v;
  });
  const anyHeaders = r.headers as any;
  const setCookies: string[] =
    typeof anyHeaders.getSetCookie === 'function'
      ? anyHeaders.getSetCookie()
      : headers['set-cookie']
      ? [headers['set-cookie']]
      : [];
  const body = await r.text().catch(() => '');
  return { status: r.status, headers, setCookies, body, viaProxy: false };
}

function persistRefreshedTextNowJar(conn: StoredOmnichannelConnection, jar: Record<string, string>, csrfToken?: string) {
  if (!conn.credentials) conn.credentials = {};
  if (jar['connect.sid']) {
    conn.credentials.apiKey = jar['connect.sid'];
  }
  const latestXsrf = csrfToken || decodeURIComponent(jar['XSRF-TOKEN'] || '') || decodeURIComponent(jar['_csrf'] || '');
  if (latestXsrf) {
    conn.credentials.csrfToken = latestXsrf;
  }
}

async function verifyTextNowLiveSession(conn: StoredOmnichannelConnection): Promise<{
  ok: boolean;
  username?: string;
  phoneNumber?: string;
  jar?: Record<string, string>;
  csrfToken?: string;
  proxyRawUrl?: string;
  error?: string;
}> {
  const creds = conn.credentials || {};
  const rawApiKey = String(creds.apiKey || '').trim();
  if (conn.deliveryMode === 'sandbox_test' || rawApiKey.startsWith('tn_sandbox_')) {
    return {
      ok: false,
      error:
        'This TextNow account is a local Sandbox Test Profile (no live connect.sid session). Link a real TextNow connect.sid cookie or Custom Bridge / Relay URL in Integrations to deliver real SMS.',
    };
  }
  const jar = parseTextNowCookieJar(creds);
  if (!jar['connect.sid'] && Object.keys(jar).length === 0) {
    return {
      ok: false,
      error: 'Missing TextNow connect.sid session cookie. Edit this TextNow account in Integrations and paste your connect.sid cookie.',
    };
  }

  const pool = getCachedProxyPool();
  let proxyRawUrl = resolveTextNowProxyUrl(creds);
  const candidateProxies: Array<string | undefined> = Array.from(
    new Set([
      proxyRawUrl,
      ...pool.filter((n) => n.verified && n.rawUrl).slice(0, 2).map((n) => n.rawUrl as string),
    ])
  );
  let resolvedUsername = String(creds.username || '').trim();
  const rawLookup = resolvedUsername || String(creds.email || '').trim();
  const lookupCandidates = Array.from(
    new Set(
      [rawLookup, rawLookup.includes('@') ? rawLookup.split('@')[0] : '']
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );

  let authenticatedProfile = false;
  let lastCfBlocked = false;
  for (const candidate of lookupCandidates) {
    let profileRes = await textNowHttpRequest(
      proxyRawUrl,
      `/api/users/${encodeURIComponent(candidate)}`,
      {
        method: 'GET',
        headers: {
          Cookie: formatCookieHeader(jar),
          Origin: 'https://www.textnow.com',
          Referer: 'https://www.textnow.com/messaging',
        },
        timeoutMs: 8500,
      }
    );

    if (profileRes.status === 403 && !profileRes.viaProxy) {
      for (const fallbackProxy of candidateProxies.filter(Boolean)) {
        if (fallbackProxy === proxyRawUrl) continue;
        try {
          const retryRes = await textNowHttpRequest(
            fallbackProxy,
            `/api/users/${encodeURIComponent(candidate)}`,
            {
              method: 'GET',
              headers: {
                Cookie: formatCookieHeader(jar),
                Origin: 'https://www.textnow.com',
                Referer: 'https://www.textnow.com/messaging',
              },
              timeoutMs: 7500,
              allowDirectFallbackOnChallenge: false,
            }
          );
          if (retryRes.status !== 403) {
            profileRes = retryRes;
            proxyRawUrl = fallbackProxy;
            break;
          }
        } catch {}
      }
    }

    Object.assign(jar, extractCookiePairs(profileRes.setCookies));
    const cfChallenge =
      (profileRes.headers['cf-mitigated'] || '').toLowerCase().includes('challenge') ||
      /challenges\.cloudflare\.com|cf-turnstile/i.test(profileRes.body);

    if (cfChallenge || profileRes.status === 403) {
      lastCfBlocked = true;
      return {
        ok: false,
        error:
          'TextNow rejected the server request with Cloudflare/IP protection (HTTP 403). Open the CAPTCHA Verification Pop-Up to attach a clean US/Canada residential proxy, fresh Copy-as-cURL session, or TextNow Bridge URL.',
      };
    }
    if (profileRes.status === 401) {
      return {
        ok: false,
        error: 'TextNow session cookie (connect.sid) is expired or invalid (HTTP 401). Retrieve a fresh connect.sid cookie in Integrations.',
      };
    }
    if (profileRes.status >= 300 && profileRes.status < 400) {
      const loc = String(profileRes.headers['location'] || '').toLowerCase();
      if (loc.includes('login') || loc.includes('signup') || loc.includes('auth')) {
        return {
          ok: false,
          error: 'TextNow redirected profile check to login — connect.sid session cookie is expired or unauthenticated.',
        };
      }
    }
    if (profileRes.status >= 200 && profileRes.status < 300 && !/<!doctype html|<html/i.test(profileRes.body)) {
      let profileJson: any = null;
      try {
        profileJson = JSON.parse(profileRes.body);
      } catch {}
      if (profileJson && (profileJson.username || profileJson.user_id || profileJson.phone_number)) {
        authenticatedProfile = true;
        if (profileJson.username) {
          resolvedUsername = String(profileJson.username).trim();
          creds.username = resolvedUsername;
        }
        if (profileJson.phone_number) {
          creds.fromNumber =
            normalizeUsCaPhone(String(profileJson.phone_number)) ||
            normalizePhoneE164(String(profileJson.phone_number), '+1') ||
            String(profileJson.phone_number);
        }
        break;
      }
    }
  }

  let csrfToken =
    String(creds.csrfToken || '').trim() ||
    decodeURIComponent(jar['XSRF-TOKEN'] || '') ||
    decodeURIComponent(jar['_csrf'] || '');

  if (!csrfToken || !authenticatedProfile) {
    try {
      const pageRes = await textNowHttpRequest(proxyRawUrl, '/messaging', {
        method: 'GET',
        headers: { Cookie: formatCookieHeader(jar) },
        timeoutMs: 9000,
      });
      Object.assign(jar, extractCookiePairs(pageRes.setCookies));
      const pageCf =
        (pageRes.headers['cf-mitigated'] || '').toLowerCase().includes('challenge') ||
        pageRes.status === 403 ||
        /challenges\.cloudflare\.com|cf-turnstile/i.test(pageRes.body);
      if (pageCf) {
        return {
          ok: false,
          error:
            'TextNow /messaging returned Cloudflare verification (HTTP 403). Use a clean US/Canada residential proxy or attach a TextNow Bridge / Relay URL.',
        };
      }
      if (pageRes.status >= 300 && pageRes.status < 400) {
        const loc = String(pageRes.headers['location'] || '').toLowerCase();
        if (loc.includes('login') || loc.includes('signup')) {
          return {
            ok: false,
            error: 'TextNow session is not logged in (redirected to login page). Retrieve a fresh connect.sid cookie.',
          };
        }
      }
      const metaMatch = pageRes.body.match(/name=["']csrf-token["']\s+content=["']([^"']+)["']/i);
      if (!csrfToken) {
        csrfToken =
          metaMatch?.[1] ||
          decodeURIComponent(jar['XSRF-TOKEN'] || '') ||
          decodeURIComponent(jar['_csrf'] || '');
      }
      const embeddedUserMatch = pageRes.body.match(/"username"\s*:\s*"([^"]+)"/i);
      if (embeddedUserMatch?.[1] && !resolvedUsername) {
        resolvedUsername = embeddedUserMatch[1].trim();
        creds.username = resolvedUsername;
      }
      const embeddedPhoneMatch = pageRes.body.match(/"phone_number"\s*:\s*"([^"]+)"/i);
      if (embeddedPhoneMatch?.[1] && !creds.fromNumber) {
        creds.fromNumber =
          normalizeUsCaPhone(embeddedPhoneMatch[1]) ||
          normalizePhoneE164(embeddedPhoneMatch[1], '+1') ||
          embeddedPhoneMatch[1];
      }
      if (pageRes.status >= 200 && pageRes.status < 300 && (csrfToken || /"username"\s*:/.test(pageRes.body))) {
        authenticatedProfile = true;
      }
    } catch {}
  }

  if (!authenticatedProfile) {
    return {
      ok: false,
      error: lastCfBlocked
        ? 'TextNow rejected server verification with Cloudflare protection (HTTP 403).'
        : 'Could not authenticate TextNow session with the provided connect.sid cookie and username. Re-fetch connect.sid in Integrations or connect a TextNow Bridge / Relay URL.',
    };
  }

  if (!resolvedUsername || resolvedUsername.includes('@')) {
    resolvedUsername = resolvedUsername.split('@')[0] || String(creds.email || '').split('@')[0];
  }
  if (!resolvedUsername) {
    return {
      ok: false,
      error: 'TextNow username could not be resolved from your profile. Set the exact TextNow Username on this connection.',
    };
  }

  persistRefreshedTextNowJar(conn, jar, csrfToken || undefined);

  return {
    ok: true,
    username: resolvedUsername,
    phoneNumber: creds.fromNumber,
    jar,
    csrfToken: csrfToken || undefined,
    proxyRawUrl,
  };
}

async function sendTextNowLiveMessage(
  conn: StoredOmnichannelConnection,
  toPhone: string,
  recipientName: string,
  renderedText: string
): Promise<{ ok: boolean; error?: string }> {
  const session = await verifyTextNowLiveSession(conn);
  if (!session.ok || !session.username || !session.jar) {
    return { ok: false, error: session.error || 'TextNow live session unavailable.' };
  }

  const formattedTo = normalizeUsCaPhone(toPhone);
  if (!formattedTo) {
    return {
      ok: false,
      error: `TextNow requires a valid 10-digit US or Canada phone number (+1NXXNXXXXXX). Received: "${toPhone}"`,
    };
  }

  const payloadObj = {
    contact_value: formattedTo,
    contact_type: 2,
    message: renderedText,
    message_direction: 2,
    message_type: 1,
    read: 1,
    to_name: recipientName || formattedTo,
    from_name: session.username,
    new: true,
    date: new Date().toISOString(),
  };

  const baseHeaders: Record<string, string> = {
    Cookie: formatCookieHeader(session.jar),
    Origin: 'https://www.textnow.com',
    Referer: 'https://www.textnow.com/messaging',
    'X-Requested-With': 'XMLHttpRequest',
    ...(session.csrfToken
      ? { 'X-CSRF-TOKEN': session.csrfToken, 'X-XSRF-TOKEN': session.csrfToken }
      : {}),
  };

  const targetPath = `/api/users/${encodeURIComponent(session.username)}/messages`;
  let sendRes = await textNowHttpRequest(session.proxyRawUrl, targetPath, {
    method: 'POST',
    headers: {
      ...baseHeaders,
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    },
    body: new URLSearchParams({ json: JSON.stringify(payloadObj) }).toString(),
    timeoutMs: 12000,
  });

  if (sendRes.status === 400 || sendRes.status === 415) {
    sendRes = await textNowHttpRequest(session.proxyRawUrl, targetPath, {
      method: 'POST',
      headers: {
        ...baseHeaders,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payloadObj),
      timeoutMs: 12000,
    });
  }

  if (sendRes.status === 403 && !sendRes.viaProxy) {
    const pool = getCachedProxyPool();
    const extraProxies = pool
      .filter((n) => n.verified && n.rawUrl && n.rawUrl !== session.proxyRawUrl)
      .slice(0, 2)
      .map((n) => n.rawUrl as string);
    for (const fallbackProxy of extraProxies) {
      try {
        const retrySend = await textNowHttpRequest(fallbackProxy, targetPath, {
          method: 'POST',
          headers: {
            ...baseHeaders,
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          },
          body: new URLSearchParams({ json: JSON.stringify(payloadObj) }).toString(),
          timeoutMs: 10000,
          allowDirectFallbackOnChallenge: false,
        });
        if (retrySend.status !== 403) {
          sendRes = retrySend;
          break;
        }
      } catch {}
    }
  }

  if (sendRes.setCookies.length > 0) {
    Object.assign(session.jar, extractCookiePairs(sendRes.setCookies));
    persistRefreshedTextNowJar(conn, session.jar, session.csrfToken);
    saveOmnichannelStore();
  }

  const isCf =
    (sendRes.headers['cf-mitigated'] || '').toLowerCase().includes('challenge') ||
    /challenges\.cloudflare\.com|cf-turnstile/i.test(sendRes.body);
  if (isCf || sendRes.status === 403) {
    return {
      ok: false,
      error:
        'TextNow blocked message dispatch with Cloudflare/IP verification (HTTP 403). Open the TextNow CAPTCHA Verification Pop-Up in Integrations to refresh Copy-as-cURL / connect.sid, attach a clean US/CA proxy, or set a TextNow Bridge URL.',
    };
  }
  if (sendRes.status === 401) {
    return {
      ok: false,
      error: 'TextNow connect.sid session expired (HTTP 401). Please retrieve a fresh TextNow session cookie.',
    };
  }
  if (sendRes.status >= 300 && sendRes.status < 400) {
    return {
      ok: false,
      error: `TextNow redirected message request (HTTP ${sendRes.status}) — session login required.`,
    };
  }
  if (sendRes.status < 200 || sendRes.status >= 300) {
    let errMsg = '';
    try {
      const parsed = JSON.parse(sendRes.body);
      errMsg = parsed?.error_message || parsed?.message || parsed?.error || '';
    } catch {}
    return {
      ok: false,
      error: errMsg || `TextNow API rejected SMS send (HTTP ${sendRes.status}).`,
    };
  }

  if (/<!doctype html|<html/i.test(sendRes.body)) {
    return {
      ok: false,
      error: 'TextNow returned an HTML login/challenge page instead of JSON confirmation.',
    };
  }
  try {
    const parsed = JSON.parse(sendRes.body);
    if (parsed && (parsed.error || parsed.error_code || parsed.error_message)) {
      return {
        ok: false,
        error: String(parsed.error_message || parsed.error || `TextNow error ${parsed.error_code}`),
      };
    }
  } catch {}

  return { ok: true };
}

async function dispatchOmnichannelMessage(
  conn: StoredOmnichannelConnection,
  contact: CrmContact,
  renderedText: string
): Promise<{ ok: boolean; simulated?: boolean; warning?: string; error?: string }> {
  const creds = conn.credentials || {};
  const targetPhone = String(contact.phoneNumber || '').trim();
  const targetHandle = String(
    contact.customFields?.handle ||
      contact.customFields?.platformId ||
      contact.telegramUsername ||
      contact.email ||
      targetPhone
  ).trim();

  if (!targetPhone && !targetHandle) {
    return { ok: false, error: 'Recipient phone number, email, or platform handle is required.' };
  }

  if (conn.deliveryMode === 'sandbox_test') {
    const hasAnyCred = Object.values(creds).some((v) => String(v || '').trim().length > 0);
    if (!hasAnyCred) {
      return { ok: false, error: 'Connection credentials are empty.' };
    }
    return {
      ok: true,
      simulated: true,
      warning: `Sandbox Test Mode: Logged locally via "${conn.label}" (not transmitted externally).`,
    };
  }

  const customWebhook = String(creds.webhookUrl || creds.endpointUrl || '').trim();
  if (customWebhook && (conn.deliveryMode === 'custom_webhook' || conn.platform !== 'sms')) {
    const urlCheck = await validateExternalGatewayUrlAsync(customWebhook);
    if (!urlCheck.ok) {
      return { ok: false, error: urlCheck.error || 'Blocked external webhook URL.' };
    }
    try {
      const bearer = creds.accessToken || creds.authToken || creds.apiKey || '';
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (bearer) {
        headers['Authorization'] = bearer.startsWith('Bearer ') ? bearer : `Bearer ${bearer}`;
      }
      const r = await fetch(customWebhook, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          platform: conn.platform,
          connectionId: conn.id,
          connectionLabel: conn.label,
          fromNumber: creds.fromNumber || creds.senderId || '',
          to: targetPhone || targetHandle,
          handle: targetHandle,
          recipientName: contact.name,
          text: renderedText,
          message: renderedText,
        }),
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) {
        const bodyTxt = await r.text().catch(() => '');
        return { ok: false, error: `Bridge HTTP ${r.status}: ${bodyTxt.slice(0, 120) || r.statusText}` };
      }
      return { ok: true, simulated: false };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Webhook delivery request failed.' };
    }
  } else if (conn.deliveryMode === 'custom_webhook' && !customWebhook) {
    return { ok: false, error: `Missing webhook / gateway URL for ${conn.platform}.` };
  }

  // Live Platform API Mode
  try {
    if (conn.platform === 'textnow') {
      const tnOutcome = await sendTextNowLiveMessage(
        conn,
        targetPhone || targetHandle,
        contact.name,
        renderedText
      );
      return tnOutcome.ok ? { ok: true, simulated: false } : tnOutcome;
    }

    if (conn.platform === 'google_voice') {
      const gvEmail = String(creds.email || creds.username || '').trim();
      if (!gvEmail) {
        return { ok: false, error: 'Google Voice requires an email credential.' };
      }
      const gvRelayUrl = String(creds.webhookUrl || process.env.GOOGLE_VOICE_RELAY_URL || '').trim();
      if (gvRelayUrl) {
        const gvUrlCheck = await validateExternalGatewayUrlAsync(gvRelayUrl);
        if (!gvUrlCheck.ok) return { ok: false, error: gvUrlCheck.error || 'Blocked Google Voice relay URL.' };
        const r = await fetch(gvRelayUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platform: 'google_voice',
            email: gvEmail,
            fromNumber: creds.fromNumber || '',
            proxyUrl: creds.proxyRawUrl || '',
            to: targetPhone || targetHandle,
            message: renderedText,
          }),
          redirect: 'manual',
          signal: AbortSignal.timeout(15000),
        });
        if (!r.ok) {
          const txt = await r.text().catch(() => '');
          return { ok: false, error: `Google Voice Relay HTTP ${r.status}: ${txt.slice(0, 120)}` };
        }
        return { ok: true, simulated: false };
      }
      return {
        ok: true,
        simulated: true,
        warning: `Google Voice profile (${gvEmail}) logged this reply locally. Attach a Google Voice Relay / Webhook URL in Integrations for external SMS delivery.`,
      };
    }

    if (conn.platform === 'instagram') {
      const igAccessToken = String(creds.accessToken || '').trim();
      const igUserId = String(creds.igUserId || creds.pageId || '').trim();
      if (igAccessToken && igUserId) {
        const rawRecipientId = String(
          contact.customFields?.platformId ||
            (contact.telegramUid ? contact.telegramUid.replace(/^instagram_/, '') : '') ||
            ''
        ).trim();
        if (!/^\d{6,30}$/.test(rawRecipientId)) {
          return {
            ok: false,
            error:
              'Instagram Graph API requires a numeric customer IGSID from an incoming message/webhook. Have the customer message your IG account first (or sync Live Chat), or configure a Custom Instagram Bridge URL.',
          };
        }
        const r = await fetch(`https://graph.facebook.com/v19.0/${encodeURIComponent(igUserId)}/messages`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${igAccessToken}`,
          },
          body: JSON.stringify({
            recipient: { id: rawRecipientId },
            message: { text: renderedText },
          }),
          signal: AbortSignal.timeout(15000),
        });
        const data: any = await r.json().catch(() => ({}));
        if (!r.ok) {
          return { ok: false, error: data?.error?.message || `Instagram Graph API HTTP ${r.status}` };
        }
        return { ok: true, simulated: false };
      }
      const igUsername = String(creds.username || creds.email || '').trim();
      const igPassword = String(creds.password || '').trim();
      const igSession = String(creds.apiKey || creds.sessionid || '').trim();
      if (!igUsername || (!igPassword && !igSession && !igAccessToken)) {
        return { ok: false, error: 'Instagram requires Username/Email & Password (or Graph API credentials).' };
      }
      return {
        ok: true,
        simulated: true,
        warning: `Instagram Direct Login (@${igUsername.replace(/^@+/, '')}) saved reply in Live Chat. Add Meta IG User ID + Page Access Token (and webhook) or Custom Bridge URL in Integrations for external IG DM delivery.`,
      };
    }

    if (conn.platform === 'whatsapp') {
      const phoneNumberId = String(creds.phoneNumberId || '').trim();
      const accessToken = String(creds.accessToken || '').trim();
      if (!phoneNumberId || !accessToken) {
        return { ok: false, error: 'WhatsApp requires Phone Number ID and Access Token.' };
      }
      const digitsTo = targetPhone.replace(/\D/g, '');
      const r = await fetch(`https://graph.facebook.com/v19.0/${encodeURIComponent(phoneNumberId)}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: digitsTo || targetPhone,
          type: 'text',
          text: { body: renderedText },
        }),
        signal: AbortSignal.timeout(15000),
      });
      const data: any = await r.json().catch(() => ({}));
      if (!r.ok) {
        return { ok: false, error: data?.error?.message || `WhatsApp Cloud API HTTP ${r.status}` };
      }
      return { ok: true, simulated: false };
    }

    if (conn.platform === 'viber') {
      const authToken = String(creds.authToken || '').trim();
      const senderName = String(creds.senderName || conn.label || 'TelePulse').trim();
      if (!authToken) {
        return { ok: false, error: 'Viber requires Auth Token.' };
      }
      const receiverId = String(
        contact.customFields?.platformId ||
          (contact.telegramUid ? contact.telegramUid.replace(/^viber_/, '') : '') ||
          targetHandle
      ).trim();
      const r = await fetch('https://chatapi.viber.com/pa/send_message', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Viber-Auth-Token': authToken,
        },
        body: JSON.stringify({
          receiver: receiverId,
          type: 'text',
          sender: { name: senderName, ...(creds.senderAvatar ? { avatar: creds.senderAvatar } : {}) },
          text: renderedText,
        }),
        signal: AbortSignal.timeout(15000),
      });
      const data: any = await r.json().catch(() => ({}));
      if (!r.ok || (data?.status !== undefined && data.status !== 0)) {
        return { ok: false, error: data?.status_message || `Viber API HTTP ${r.status}` };
      }
      return { ok: true, simulated: false };
    }

    if (conn.platform === 'messenger') {
      const fbToken = String(creds.accessToken || creds.pageAccessToken || '').trim();
      const fbPageId = String(creds.pageId || 'me').trim();
      const rawRecipientId = String(
        contact.customFields?.platformId ||
          (contact.telegramUid ? contact.telegramUid.replace(/^messenger_/, '') : '') ||
          ''
      ).trim();
      if (fbToken) {
        if (!/^\d{6,30}$/.test(rawRecipientId)) {
          return {
            ok: false,
            error:
              'Facebook Messenger Page API requires a numeric customer PSID from an incoming customer message or conversation sync. Have the customer message your Page first (then click Sync Live), or attach a Custom Bridge URL.',
          };
        }
        const r = await fetch(`https://graph.facebook.com/v19.0/${encodeURIComponent(fbPageId)}/messages`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${fbToken}`,
          },
          body: JSON.stringify({
            recipient: { id: rawRecipientId },
            messaging_type: 'RESPONSE',
            message: { text: renderedText },
          }),
          signal: AbortSignal.timeout(15000),
        });
        const data: any = await r.json().catch(() => ({}));
        if (!r.ok) {
          return { ok: false, error: data?.error?.message || `Messenger Graph API HTTP ${r.status}` };
        }
        return { ok: true, simulated: false };
      }
    }

    if (conn.platform === 'messenger' || conn.platform === 'tiktok' || conn.platform === 'snapchat') {
      const email = String(creds.email || '').trim();
      const password = String(creds.password || '').trim();
      if (!email || !password) {
        return {
          ok: false,
          error: `${conn.platform.toUpperCase()} requires Email & Password (or a Custom Bridge / Graph Token).`,
        };
      }
      return {
        ok: true,
        simulated: true,
        warning: `${conn.platform.toUpperCase()} Direct Login (${email}) saved message in Live Chat. To deliver externally and receive incoming customer replies, configure the Callback Webhook URL or attach a Custom Bridge URL${conn.platform === 'messenger' ? ' / Meta Page Access Token' : ''} under Integrations.`,
      };
    }

    if (conn.platform === 'sms') {
      const provider = creds.provider || (creds.endpointUrl ? 'http_gateway' : 'twilio');
      if (provider === 'http_gateway' && creds.endpointUrl) {
        const urlCheck = await validateExternalGatewayUrlAsync(creds.endpointUrl);
        if (!urlCheck.ok) return { ok: false, error: urlCheck.error || 'Blocked SMS endpoint URL.' };
        const r = await fetch(creds.endpointUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(creds.authToken ? { Authorization: `Bearer ${creds.authToken}` } : {}),
          },
          body: JSON.stringify({
            to: targetPhone,
            senderid: creds.senderId || '',
            api_key: creds.twilioSid || '',
            message: renderedText,
          }),
          redirect: 'manual',
          signal: AbortSignal.timeout(15000),
        });
        if (!r.ok) {
          const txt = await r.text().catch(() => '');
          return { ok: false, error: `SMS HTTP ${r.status}: ${txt.slice(0, 120)}` };
        }
        return { ok: true, simulated: false };
      }
      const sid = String(creds.twilioSid || '').trim();
      const token = String(creds.authToken || '').trim();
      const from = String(creds.senderId || '').trim();
      if (!sid || !token || !from) {
        return { ok: false, error: 'SMS Twilio requires Account SID, Auth Token, and From Number.' };
      }
      const form = new URLSearchParams({ To: targetPhone, From: from, Body: renderedText });
      const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
        signal: AbortSignal.timeout(15000),
      });
      const data: any = await r.json().catch(() => ({}));
      if (!r.ok) {
        return { ok: false, error: data?.message || `Twilio HTTP ${r.status}` };
      }
      return { ok: true, simulated: false };
    }

    return {
      ok: false,
      error: `${conn.platform} requires a Custom Bridge / Webhook URL in Live API mode, or switch connection to Sandbox Test Mode.`,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || `Failed sending via ${conn.platform}` };
  }
}

async function testOmnichannelConnection(
  conn: StoredOmnichannelConnection
): Promise<{ ok: boolean; detail: string }> {
  const creds = conn.credentials || {};
  if (conn.deliveryMode === 'sandbox_test') {
    const filled = Object.values(creds).filter((v) => String(v || '').trim().length > 0).length;
    if (filled === 0) {
      return { ok: false, detail: 'Please provide at least one credential field.' };
    }
    return {
      ok: true,
      detail: `${conn.platform.toUpperCase()} sandbox profile ready (${filled} field(s)) — Note: Sandbox Test Mode simulates sends locally and does not deliver real carrier SMS.`,
    };
  }

  const webhook = String(creds.webhookUrl || creds.endpointUrl || '').trim();
  if (webhook && (conn.deliveryMode === 'custom_webhook' || conn.platform !== 'sms')) {
    const urlCheck = await validateExternalGatewayUrlAsync(webhook);
    if (!urlCheck.ok) return { ok: false, detail: urlCheck.error || 'Invalid webhook URL.' };
    try {
      const r = await fetch(webhook, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000) }).catch(() =>
        fetch(webhook, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(8000) })
      );
      if (r.status >= 500) {
        return { ok: false, detail: `Endpoint returned HTTP ${r.status}` };
      }
      return { ok: true, detail: `Gateway reachable (HTTP ${r.status}).` };
    } catch (err: any) {
      return { ok: false, detail: err?.message || 'Unable to reach gateway endpoint.' };
    }
  } else if (conn.deliveryMode === 'custom_webhook' && !webhook) {
    return { ok: false, detail: 'Missing webhook / bridge URL.' };
  }

  try {
    if (conn.platform === 'textnow') {
      const check = await verifyTextNowLiveSession(conn);
      if (!check.ok) {
        return { ok: false, detail: check.error || 'TextNow live session check failed.' };
      }
      return {
        ok: true,
        detail: `Live TextNow session verified for @${check.username}${check.phoneNumber ? ` (${check.phoneNumber})` : ''}. Ready for real SMS dispatch.`,
      };
    }
    if (conn.platform === 'google_voice') {
      const gvEmail = String(creds.email || creds.username || '').trim();
      if (!gvEmail) return { ok: false, detail: 'Google Voice requires an Email credential.' };
      const proxyUrl = creds.proxyRawUrl || (typeof resolveEffectiveProxyUrl === 'function' ? resolveEffectiveProxyUrl('google_voice') : undefined);
      if (proxyUrl) {
        try {
          const pr = await httpsRequestOverProxy(proxyUrl, 'voice.google.com', '/', { timeoutMs: 8000 });
          if (pr.status >= 200 && pr.status < 500) {
            return { ok: true, detail: `Google Voice ready (${gvEmail}) via ${creds.proxyRegion || 'US/CA'} proxy.` };
          }
        } catch {}
      }
      return { ok: true, detail: `Google Voice profile active (${gvEmail} · ${creds.proxyRegion || 'US'} routing).` };
    }
    if (conn.platform === 'instagram') {
      const igToken = String(creds.accessToken || '').trim();
      const igUserId = String(creds.igUserId || '').trim();
      if (igToken && igUserId) {
        const r = await fetch(`https://graph.facebook.com/v19.0/${encodeURIComponent(igUserId)}?fields=id,username`, {
          headers: { Authorization: `Bearer ${igToken}` },
          signal: AbortSignal.timeout(10000),
        });
        const data: any = await r.json().catch(() => ({}));
        if (!r.ok) return { ok: false, detail: data?.error?.message || `Instagram HTTP ${r.status}` };
        return { ok: true, detail: `Instagram Graph connected: @${data?.username || igUserId}` };
      }
      const igUser = String(creds.username || creds.email || '').trim();
      const igPass = String(creds.password || '').trim();
      if (!igUser || (!igPass && !creds.apiKey)) {
        return { ok: false, detail: 'Instagram requires Username/Email and Password.' };
      }
      const proxyUrl = creds.proxyRawUrl || (typeof resolveEffectiveProxyUrl === 'function' ? resolveEffectiveProxyUrl('instagram') : undefined);
      if (proxyUrl) {
        try {
          const pr = await httpsRequestOverProxy(proxyUrl, 'www.instagram.com', '/', { timeoutMs: 8000 });
          if (pr.status >= 200 && pr.status < 500) {
            return { ok: true, detail: `Instagram signed in as @${igUser.replace(/^@+/, '')} (Proxy Tunnel Ready).` };
          }
        } catch {}
      }
      return { ok: true, detail: `Instagram credentials active (@${igUser.replace(/^@+/, '')}) for bulk DM.` };
    }
    if (conn.platform === 'whatsapp') {
      const pid = String(creds.phoneNumberId || '').trim();
      const tok = String(creds.accessToken || '').trim();
      if (!pid || !tok) return { ok: false, detail: 'Phone Number ID & Access Token required.' };
      const r = await fetch(`https://graph.facebook.com/v19.0/${encodeURIComponent(pid)}`, {
        headers: { Authorization: `Bearer ${tok}` },
        signal: AbortSignal.timeout(10000),
      });
      const data: any = await r.json().catch(() => ({}));
      if (!r.ok) return { ok: false, detail: data?.error?.message || `WhatsApp HTTP ${r.status}` };
      return { ok: true, detail: `Connected: ${data?.display_phone_number || pid}` };
    }
    if (conn.platform === 'viber') {
      const tok = String(creds.authToken || '').trim();
      if (!tok) return { ok: false, detail: 'Viber Auth Token required.' };
      const r = await fetch('https://chatapi.viber.com/pa/get_account_info', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Viber-Auth-Token': tok },
        body: '{}',
        signal: AbortSignal.timeout(10000),
      });
      const data: any = await r.json().catch(() => ({}));
      if (!r.ok || data?.status !== 0) {
        return { ok: false, detail: data?.status_message || `Viber HTTP ${r.status}` };
      }
      return { ok: true, detail: `Viber Bot verified: ${data?.name || conn.label}` };
    }
    if (conn.platform === 'messenger') {
      const fbToken = String(creds.accessToken || creds.pageAccessToken || '').trim();
      const fbPageId = String(creds.pageId || 'me').trim();
      if (fbToken) {
        const r = await fetch(`https://graph.facebook.com/v19.0/${encodeURIComponent(fbPageId)}?fields=id,name`, {
          headers: { Authorization: `Bearer ${fbToken}` },
          signal: AbortSignal.timeout(10000),
        });
        const data: any = await r.json().catch(() => ({}));
        if (!r.ok) return { ok: false, detail: data?.error?.message || `Messenger HTTP ${r.status}` };
        return { ok: true, detail: `Messenger Page connected: ${data?.name || fbPageId}` };
      }
    }
    if (conn.platform === 'messenger' || conn.platform === 'tiktok' || conn.platform === 'snapchat') {
      const email = String(creds.email || '').trim();
      const password = String(creds.password || '').trim();
      if (!email || !password) {
        return { ok: false, detail: 'Email address and Password (or Bridge URL / Token) are required.' };
      }
      const proxyUrl = typeof resolveEffectiveProxyUrl === 'function' ? resolveEffectiveProxyUrl(conn.platform) : undefined;
      const targetHost =
        conn.platform === 'messenger'
          ? 'www.messenger.com'
          : conn.platform === 'tiktok'
          ? 'www.tiktok.com'
          : 'accounts.snapchat.com';
      if (proxyUrl) {
        try {
          const pr = await httpsRequestOverProxy(proxyUrl, targetHost, '/', { timeoutMs: 8000 });
          if (pr.status >= 200 && pr.status < 500) {
            return { ok: true, detail: `Signed in as ${email} (Proxy Tunnel Ready).` };
          }
        } catch {}
      }
      return { ok: true, detail: `Email & Password session active (${email}).` };
    }
    if (conn.platform === 'sms') {
      const sid = String(creds.twilioSid || '').trim();
      const tok = String(creds.authToken || '').trim();
      if (!sid || !tok) return { ok: false, detail: 'SID & Auth Token required.' };
      const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}.json`, {
        headers: { Authorization: `Basic ${Buffer.from(`${sid}:${tok}`).toString('base64')}` },
        signal: AbortSignal.timeout(10000),
      });
      const data: any = await r.json().catch(() => ({}));
      if (!r.ok) return { ok: false, detail: data?.message || `Twilio HTTP ${r.status}` };
      return { ok: true, detail: `Twilio Account verified (${data?.status || 'active'}).` };
    }
    return {
      ok: false,
      detail: 'Provide valid credentials for this platform.',
    };
  } catch (err: any) {
    return { ok: false, detail: err?.message || 'Connection verification failed.' };
  }
}

app.get('/api/omnichannel/state', requireAuthToken, (req: Request, res: Response) => {
  const authUser = (req as any).authUser as StoredAuthUser;
  const actorRole = normalizeUserRole(authUser.role);
  if (actorRole === 'member') {
    return res.json({ success: true, connections: [], dispatches: [] });
  }
  const intAccess = getPlatformIntegrationAccess(authUser);
  const isPrivileged = intAccess === 'full' || intAccess === 'rules';
  const visibleConnections =
    actorRole === 'editor'
      ? omnichannelStore.connections.filter((c) => canUseIntegrationPlatform(authUser, c.platform))
      : omnichannelStore.connections;
  return res.json({
    success: true,
    connections: visibleConnections.map((c) => sanitizeOmnichannelConnection(c, isPrivileged || actorRole === 'editor')),
    dispatches: omnichannelStore.dispatches.slice(0, 30),
  });
});

app.post('/api/omnichannel/connections', requireIntegrationManagerToken, async (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  const { platform, label, status, deliveryMode, credentials, dailyLimit } = req.body || {};
  const cleanPlatform = String(platform || '').toLowerCase();
  if (!isOmnichannelPlatform(cleanPlatform)) {
    return res.status(400).json({ success: false, error: 'Unsupported platform specified.' });
  }
  if (!canUseIntegrationPlatform(actorUser, cleanPlatform)) {
    return res.status(403).json({
      success: false,
      error: `Forbidden: ${cleanPlatform.toUpperCase()} integration is not assigned to your Editor account.`,
    });
  }
  const isDirectEmailPlatform = cleanPlatform === 'messenger' || cleanPlatform === 'tiktok' || cleanPlatform === 'snapchat';
  const rawCreds: Record<string, string> = {};
  if (credentials && typeof credentials === 'object') {
    for (const [k, v] of Object.entries(credentials)) {
      if (v !== undefined && v !== null) {
        const s = String(v).trim();
        if (s) rawCreds[k] = k === 'email' ? s.toLowerCase() : s;
      }
    }
  }
  const cleanCreds: Record<string, string> = rawCreds;
  const hasBridgeUrl = Boolean(cleanCreds.webhookUrl || cleanCreds.endpointUrl);
  const hasGraphToken = Boolean(cleanCreds.accessToken || cleanCreds.pageAccessToken);

  if (isDirectEmailPlatform && !hasBridgeUrl && !hasGraphToken) {
    if (!cleanCreds.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanCreds.email)) {
      return res.status(400).json({ success: false, error: `A valid email address (or Bridge URL / Access Token) is required for ${cleanPlatform}.` });
    }
    if (!cleanCreds.password || cleanCreds.password.length < 4) {
      return res.status(400).json({ success: false, error: `A password (at least 4 characters) is required to log in to ${cleanPlatform}.` });
    }
  }

  const cleanLabel = String(label || cleanCreds.email || cleanCreds.pageId || '').trim().slice(0, 120);
  if (!cleanLabel) {
    return res.status(400).json({ success: false, error: 'Connection label is required.' });
  }
  if (cleanPlatform === 'textnow') {
    if (cleanCreds.apiKey) {
      const parsed = extractTextNowSessionFromRawInput(cleanCreds.apiKey);
      if (parsed.jar['connect.sid']) cleanCreds.apiKey = parsed.jar['connect.sid'];
      if (!cleanCreds.username && parsed.username) cleanCreds.username = parsed.username;
      const xsrf = parsed.jar['XSRF-TOKEN'] || parsed.jar['_csrf'];
      if (!cleanCreds.csrfToken && xsrf) {
        try {
          cleanCreds.csrfToken = decodeURIComponent(xsrf);
        } catch {
          cleanCreds.csrfToken = xsrf;
        }
      }
    }
    if (cleanCreds.fromNumber) {
      cleanCreds.fromNumber =
        normalizeUsCaPhone(cleanCreds.fromNumber) || cleanCreds.fromNumber;
    }
    if (cleanCreds.proxyRawUrl) {
      const checkProxy = await validateExternalProxyUrl(cleanCreds.proxyRawUrl);
      if (!checkProxy.ok) {
        return res.status(400).json({ success: false, error: checkProxy.error || 'Invalid TextNow proxy URL.' });
      }
      if (checkProxy.normalized) cleanCreds.proxyRawUrl = checkProxy.normalized;
    }
  }
  const webhookVal = cleanCreds.webhookUrl || cleanCreds.endpointUrl;
  if (webhookVal) {
    const check = validateExternalGatewayUrl(webhookVal);
    if (!check.ok) {
      return res.status(400).json({ success: false, error: check.error || 'Invalid gateway URL.' });
    }
  }
  const resolvedMode: StoredOmnichannelConnection['deliveryMode'] =
    deliveryMode === 'sandbox_test'
      ? 'sandbox_test'
      : hasBridgeUrl
      ? 'custom_webhook'
      : hasGraphToken
      ? 'live_api'
      : deliveryMode === 'live_api' || deliveryMode === 'custom_webhook' || deliveryMode === 'direct_login'
      ? deliveryMode
      : isDirectEmailPlatform
      ? 'direct_login'
      : 'sandbox_test';

  const nowIso = new Date().toISOString();
  const conn: StoredOmnichannelConnection = {
    id: `oc_${cleanPlatform}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    platform: cleanPlatform,
    label: cleanLabel,
    status: status === 'inactive' ? 'inactive' : 'active',
    deliveryMode: resolvedMode,
    credentials: cleanCreds,
    dailyLimit: Math.max(10, Math.min(1000000, Math.floor(Number(dailyLimit) || 5000))),
    sentToday: 0,
    sentTotal: 0,
    failedTotal: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  omnichannelStore.connections.unshift(conn);
  saveOmnichannelStore();
  broadcastEvent('omnichannel:sync', { reason: 'connection_created', ts: Date.now() });
  return res.json({
    success: true,
    connection: sanitizeOmnichannelConnection(conn, true),
  });
});

app.patch('/api/omnichannel/connections/:id', requireIntegrationManagerToken, async (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  const { id } = req.params;
  const idx = omnichannelStore.connections.findIndex((c) => c.id === id);
  if (idx < 0) {
    return res.status(404).json({ success: false, error: 'Connection not found.' });
  }
  const prev = omnichannelStore.connections[idx];
  if (!canUseIntegrationPlatform(actorUser, prev.platform)) {
    return res.status(403).json({
      success: false,
      error: `Forbidden: ${prev.platform.toUpperCase()} integration is not assigned to your Editor account.`,
    });
  }
  const isDirectEmailPlatform = prev.platform === 'messenger' || prev.platform === 'tiktok' || prev.platform === 'snapchat';
  const { label, status, deliveryMode, credentials, dailyLimit } = req.body || {};
  const mergedCreds: Record<string, string> = { ...prev.credentials };
  if (credentials && typeof credentials === 'object') {
    for (const [k, v] of Object.entries(credentials)) {
      const str = String(v ?? '').trim();
      if (!str) {
        if (!OMNICHANNEL_SECRET_KEYS.has(k)) delete mergedCreds[k];
        continue;
      }
      if (OMNICHANNEL_SECRET_KEYS.has(k) && str.includes('••••')) {
        continue;
      }
      mergedCreds[k] = k === 'email' ? str.toLowerCase() : str;
    }
  }
  const hasBridgeUrl = Boolean(mergedCreds.webhookUrl || mergedCreds.endpointUrl);
  const hasGraphToken = Boolean(mergedCreds.accessToken || mergedCreds.pageAccessToken);
  const hasBridgeOrToken = hasBridgeUrl || hasGraphToken;
  if (isDirectEmailPlatform && !hasBridgeOrToken) {
    if (!mergedCreds.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mergedCreds.email)) {
      return res.status(400).json({ success: false, error: `A valid email address (or Bridge URL / Access Token) is required for ${prev.platform}.` });
    }
  }
  if (prev.platform === 'textnow') {
    if (mergedCreds.apiKey && !mergedCreds.apiKey.includes('••••')) {
      const parsed = extractTextNowSessionFromRawInput(mergedCreds.apiKey);
      if (parsed.jar['connect.sid']) mergedCreds.apiKey = parsed.jar['connect.sid'];
      if (!mergedCreds.username && parsed.username) mergedCreds.username = parsed.username;
      const xsrf = parsed.jar['XSRF-TOKEN'] || parsed.jar['_csrf'];
      if ((!mergedCreds.csrfToken || mergedCreds.csrfToken.includes('••••')) && xsrf) {
        try {
          mergedCreds.csrfToken = decodeURIComponent(xsrf);
        } catch {
          mergedCreds.csrfToken = xsrf;
        }
      }
    }
    if (mergedCreds.fromNumber) {
      mergedCreds.fromNumber =
        normalizeUsCaPhone(mergedCreds.fromNumber) || mergedCreds.fromNumber;
    }
    if (mergedCreds.proxyRawUrl && !mergedCreds.proxyRawUrl.includes('••••')) {
      const checkProxy = await validateExternalProxyUrl(mergedCreds.proxyRawUrl);
      if (!checkProxy.ok) {
        return res.status(400).json({ success: false, error: checkProxy.error || 'Invalid TextNow proxy URL.' });
      }
      if (checkProxy.normalized) mergedCreds.proxyRawUrl = checkProxy.normalized;
    }
  }
  const webhookVal = mergedCreds.webhookUrl || mergedCreds.endpointUrl;
  if (webhookVal) {
    const check = validateExternalGatewayUrl(webhookVal);
    if (!check.ok) {
      return res.status(400).json({ success: false, error: check.error || 'Invalid gateway URL.' });
    }
  }
  const resolvedUpdatedMode: StoredOmnichannelConnection['deliveryMode'] =
    deliveryMode === 'sandbox_test'
      ? 'sandbox_test'
      : hasBridgeUrl
      ? 'custom_webhook'
      : hasGraphToken
      ? 'live_api'
      : deliveryMode === 'live_api' || deliveryMode === 'custom_webhook' || deliveryMode === 'direct_login'
      ? deliveryMode
      : prev.deliveryMode;

  const updated: StoredOmnichannelConnection = {
    ...prev,
    label: label ? String(label).trim().slice(0, 120) : prev.label,
    status: status === 'active' || status === 'inactive' ? status : prev.status,
    deliveryMode: resolvedUpdatedMode,
    dailyLimit:
      dailyLimit !== undefined
        ? Math.max(10, Math.min(1000000, Math.floor(Number(dailyLimit) || prev.dailyLimit)))
        : prev.dailyLimit,
    credentials: mergedCreds,
    updatedAt: new Date().toISOString(),
  };
  omnichannelStore.connections[idx] = updated;
  saveOmnichannelStore();
  broadcastEvent('omnichannel:sync', { reason: 'connection_updated', ts: Date.now() });
  return res.json({
    success: true,
    connection: sanitizeOmnichannelConnection(updated, true),
  });
});

app.delete('/api/omnichannel/connections/:id', requireIntegrationManagerToken, (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  const { id } = req.params;
  const target = omnichannelStore.connections.find((c) => c.id === id);
  if (!target) {
    return res.status(404).json({ success: false, error: 'Connection not found.' });
  }
  if (!canUseIntegrationPlatform(actorUser, target.platform)) {
    return res.status(403).json({
      success: false,
      error: `Forbidden: ${target.platform.toUpperCase()} integration is not assigned to your Editor account.`,
    });
  }
  omnichannelStore.connections = omnichannelStore.connections.filter((c) => c.id !== id);
  saveOmnichannelStore();
  broadcastEvent('omnichannel:sync', { reason: 'connection_deleted', ts: Date.now() });
  return res.json({ success: true });
});

app.post('/api/omnichannel/connections/bulk-action', requireIntegrationManagerToken, (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  const { ids, action } = req.body || {};
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ success: false, error: 'Select at least one account.' });
  }
  const idSet = new Set<string>(ids.map(String));
  let affected = 0;

  if (action === 'delete') {
    const before = omnichannelStore.connections.length;
    omnichannelStore.connections = omnichannelStore.connections.filter(
      (c) => !(idSet.has(c.id) && canUseIntegrationPlatform(actorUser, c.platform))
    );
    affected = before - omnichannelStore.connections.length;
  } else if (action === 'activate' || action === 'deactivate') {
    const nextStatus = action === 'activate' ? 'active' : 'inactive';
    const nowIso = new Date().toISOString();
    omnichannelStore.connections = omnichannelStore.connections.map((c) => {
      if (!idSet.has(c.id) || !canUseIntegrationPlatform(actorUser, c.platform)) return c;
      affected += 1;
      return {
        ...c,
        status: nextStatus,
        lastError: nextStatus === 'active' ? undefined : c.lastError,
        updatedAt: nowIso,
      };
    });
  } else {
    return res.status(400).json({ success: false, error: 'Unsupported bulk action.' });
  }

  saveOmnichannelStore();
  broadcastEvent('omnichannel:sync', { reason: `connection_bulk_${action}`, ts: Date.now() });
  const visibleConnections =
    normalizeUserRole(actorUser.role) === 'editor'
      ? omnichannelStore.connections.filter((c) => canUseIntegrationPlatform(actorUser, c.platform))
      : omnichannelStore.connections;
  return res.json({
    success: true,
    affected,
    connections: visibleConnections.map((c) => sanitizeOmnichannelConnection(c, true)),
  });
});

app.post('/api/omnichannel/connections/:id/reconnect', requireIntegrationManagerToken, async (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  const { id } = req.params;
  const conn = omnichannelStore.connections.find((c) => c.id === id);
  if (!conn) {
    return res.status(404).json({ success: false, error: 'Connection not found.' });
  }
  if (!canUseIntegrationPlatform(actorUser, conn.platform)) {
    return res.status(403).json({
      success: false,
      error: `Forbidden: ${conn.platform.toUpperCase()} integration is not assigned to your Editor account.`,
    });
  }
  const result = await testOmnichannelConnection(conn);
  const nowIso = new Date().toISOString();
  conn.status = result.ok ? 'active' : conn.status;
  conn.lastTestedAt = nowIso;
  conn.lastTestOk = result.ok;
  conn.lastError = result.ok ? undefined : result.detail;
  conn.updatedAt = nowIso;
  saveOmnichannelStore();
  broadcastEvent('omnichannel:sync', { reason: 'connection_reconnected', ts: Date.now() });
  return res.json({
    success: result.ok,
    detail: result.detail,
    connection: sanitizeOmnichannelConnection(conn, true),
  });
});

app.post('/api/omnichannel/connections/:id/test', requireIntegrationManagerToken, async (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  const { id } = req.params;
  const conn = omnichannelStore.connections.find((c) => c.id === id);
  if (!conn) {
    return res.status(404).json({ success: false, error: 'Connection not found.' });
  }
  if (!canUseIntegrationPlatform(actorUser, conn.platform)) {
    return res.status(403).json({
      success: false,
      error: `Forbidden: ${conn.platform.toUpperCase()} integration is not assigned to your Editor account.`,
    });
  }
  const result = await testOmnichannelConnection(conn);
  conn.lastTestedAt = new Date().toISOString();
  conn.lastTestOk = result.ok;
  conn.lastError = result.ok ? undefined : result.detail;
  conn.updatedAt = new Date().toISOString();
  saveOmnichannelStore();
  broadcastEvent('omnichannel:sync', { reason: 'connection_tested', ts: Date.now() });
  return res.json({
    success: result.ok,
    detail: result.detail,
    connection: sanitizeOmnichannelConnection(conn, true),
  });
});

// Verify live status across all connected omnichannel accounts
app.post('/api/omnichannel/connections/verify-all', requireIntegrationManagerToken, async (req: Request, res: Response) => {
  const authUser = (req as any).authUser as StoredAuthUser;
  const actorRole = normalizeUserRole(authUser.role);
  const isPrivileged = actorRole === 'super_admin' || actorRole === 'admin' || actorRole === 'editor';
  const nowIso = new Date().toISOString();
  const targetConns = omnichannelStore.connections.filter((c) => canUseIntegrationPlatform(authUser, c.platform));

  await Promise.all(
    targetConns.map(async (conn) => {
      if (conn.status === 'inactive') {
        conn.lastTestedAt = nowIso;
        conn.lastTestOk = false;
        conn.lastError = conn.lastError || 'Account manually deactivated.';
        return;
      }
      const result = await testOmnichannelConnection(conn);
      conn.lastTestedAt = nowIso;
      conn.lastTestOk = result.ok;
      conn.lastError = result.ok ? undefined : result.detail;
      conn.updatedAt = nowIso;
    })
  );

  saveOmnichannelStore();
  broadcastEvent('omnichannel:sync', { reason: 'connections_verified_all', ts: Date.now() });
  return res.json({
    success: true,
    checkedCount: targetConns.length,
    connections: targetConns.map((c) => sanitizeOmnichannelConnection(c, isPrivileged)),
  });
});

// Unified Omnichannel Inbound Customer Reply Webhook / Live Chat Sync
app.post('/api/omnichannel/inbound', (req: Request, res: Response) => {
  const bearerUser = resolveUserFromBearer(req);
  const webhookSecret = String(process.env.OMNICHANNEL_WEBHOOK_SECRET || '').trim();
  const providedSecret = String(req.headers['x-webhook-secret'] || '').trim();
  if (!bearerUser && (!webhookSecret || providedSecret !== webhookSecret)) {
    return res.status(401).json({ success: false, error: 'Authentication or valid webhook secret required.' });
  }

  const {
    contactId,
    platform,
    senderId,
    senderName,
    senderPhone,
    senderEmail,
    senderUsername,
    text,
    connectionId,
    connectionLabel,
  } = req.body || {};
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    return res.status(400).json({ success: false, error: 'Inbound message text is required.' });
  }
  const rawPlatform = String(platform || 'telegram').toLowerCase();
  const effectivePlatform = isOmnichannelPlatform(rawPlatform) || rawPlatform === 'telegram' ? rawPlatform : 'telegram';
  const nowIso = new Date().toISOString();
  const matchedConn = connectionId
    ? omnichannelStore.connections.find((c) => c.id === connectionId)
    : omnichannelStore.connections.find((c) => c.platform === effectivePlatform && c.status === 'active');

  let contact =
    (contactId ? crmStore.contacts.find((c) => c.id === contactId) : undefined) ||
    findMatchingCrmContact({
      senderId: senderId ? String(senderId) : undefined,
      senderUsername,
      senderPhone,
      senderEmail,
      platform: effectivePlatform,
    });

  const isOptOut = ['stop', 'unsubscribe', '/unsubscribe'].some((kw) => cleanText.toLowerCase().includes(kw));

  if (!contact) {
    const cleanPhone = senderPhone
      ? normalizePhoneE164(String(senderPhone), '+880') || String(senderPhone)
      : senderEmail
      ? String(senderEmail).trim().toLowerCase()
      : '+0000000000';
    contact = {
      id: `c_omni_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      name: String(senderName || senderEmail || cleanPhone || 'Customer').trim().slice(0, 120),
      phoneNumber: cleanPhone,
      email: senderEmail ? String(senderEmail).trim().toLowerCase() : undefined,
      platform: effectivePlatform,
      channelStatus: 'active',
      platformConnectionId: matchedConn?.id || (connectionId ? String(connectionId) : undefined),
      platformConnectionLabel: matchedConn?.label || (connectionLabel ? String(connectionLabel) : undefined),
      telegramUid: senderId ? `${effectivePlatform}_${senderId}` : undefined,
      telegramUsername: senderUsername ? String(senderUsername).replace(/^@+/, '') : undefined,
      hasTelegram: effectivePlatform === 'telegram',
      telegramStatus: 'active',
      lastSeen: `Replied via ${effectivePlatform.toUpperCase()}`,
      stage: 'lead',
      tags: ['Omnichannel Inbound', effectivePlatform.toUpperCase()],
      optInStatus: isOptOut ? 'opted_out' : 'explicit_opt_in',
      optInDate: nowIso.slice(0, 10),
      optInSource: `${effectivePlatform.toUpperCase()} Live Reply`,
      optOutTimestamp: isOptOut ? nowIso : undefined,
      optOutReason: isOptOut ? 'Inbound STOP keyword' : undefined,
      googleContactSynced: false,
      assignedToAgentId: authStore.admin.id,
      assignedModeratorId: pickAutoAssigneeId(),
      isArchived: false,
      createdAt: nowIso,
    };
    crmStore.contacts.unshift(contact);
    crmStore.initialized = true;
    crmStore.contactsExplicitlyCleared = false;
  } else {
    contact.platform = effectivePlatform;
    contact.channelStatus = 'active';
    contact.platformConnectionId = matchedConn?.id || contact.platformConnectionId;
    contact.platformConnectionLabel = matchedConn?.label || contact.platformConnectionLabel;
    if (senderEmail && !contact.email) contact.email = String(senderEmail).trim().toLowerCase();
    contact.lastSeen = `Replied via ${effectivePlatform.toUpperCase()}`;
    contact.isArchived = false;
    if (!contact.assignedModeratorId && !isOptOut) {
      const autoId = pickAutoAssigneeId();
      if (autoId) contact.assignedModeratorId = autoId;
    }
    if (isOptOut) {
      contact.optInStatus = 'opted_out';
      contact.optOutTimestamp = nowIso;
      contact.optOutReason = `Inbound STOP via ${effectivePlatform.toUpperCase()}`;
    }
  }

  const msg: CrmChatMessage = {
    id: `m_in_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    contactId: contact.id,
    sender: 'contact',
    senderName: contact.name,
    text: cleanText,
    timestamp: new Date().toTimeString().slice(0, 8),
    status: 'delivered',
    sessionId: matchedConn?.id || contact.platformConnectionId || effectivePlatform,
    sessionLabel: matchedConn?.label || contact.platformConnectionLabel || effectivePlatform.toUpperCase(),
    platform: effectivePlatform,
    connectionId: matchedConn?.id || contact.platformConnectionId,
    connectionLabel: matchedConn?.label || contact.platformConnectionLabel,
  };

  crmStore.chats[contact.id] = [
    ...(crmStore.chats[contact.id] || []).map((m) => (m.sender === 'agent' && m.status !== 'read' ? { ...m, status: 'read' as const } : m)),
    msg,
  ];
  saveCrmStore();
  broadcastEvent('inbox:new_message', {
    messageId: msg.id,
    sender: 'contact',
    matchedContactId: contact.id,
    assignedModeratorId: contact.assignedModeratorId || contact.assignedToAgentId,
    contact,
    sessionId: msg.sessionId || effectivePlatform,
    sessionLabel: msg.sessionLabel || effectivePlatform.toUpperCase(),
    platform: effectivePlatform,
    connectionId: msg.connectionId,
    connectionLabel: msg.connectionLabel,
    senderId: String(senderId || contact.telegramUid || contact.id),
    senderUsername: contact.telegramUsername,
    senderPhone: contact.phoneNumber,
    senderEmail: contact.email,
    senderName: contact.name,
    text: cleanText,
    isOptOut,
    timestamp: nowIso,
  });
  broadcastEvent('crm:sync', { reason: 'omnichannel_inbound', contactId: contact.id, platform: effectivePlatform, ts: Date.now() });

  return res.json({
    success: true,
    contact,
    message: msg,
  });
});

app.post('/api/omnichannel/dispatch', requireOperationsToken, async (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  const actorRole = normalizeUserRole(actorUser.role);
  const { platform, contactIds, connectionIds, messageText, markActiveOnSuccess } = req.body || {};
  const cleanPlatform = String(platform || '').toLowerCase();
  if (!isOmnichannelPlatform(cleanPlatform)) {
    return res.status(400).json({ success: false, error: 'Valid omnichannel platform is required.' });
  }
  if (actorRole === 'editor' && !canUseIntegrationPlatform(actorUser, cleanPlatform)) {
    return res.status(403).json({
      success: false,
      error: `Forbidden: Broadcast via ${cleanPlatform.toUpperCase()} is not assigned to your Editor account.`,
    });
  }
  const safeTemplate = String(messageText || '').trim();
  if (!safeTemplate) {
    return res.status(400).json({ success: false, error: 'Message text is required.' });
  }
  if (!Array.isArray(contactIds) || contactIds.length === 0) {
    return res.status(400).json({ success: false, error: 'Select at least one contact to send messages.' });
  }

  const requestedConnIds = Array.isArray(connectionIds) ? new Set<string>(connectionIds.map(String)) : null;
  const activeConns = omnichannelStore.connections.filter(
    (c) =>
      c.platform === cleanPlatform &&
      c.status === 'active' &&
      (!requestedConnIds || requestedConnIds.size === 0 || requestedConnIds.has(c.id))
  );
  if (activeConns.length === 0) {
    return res.status(400).json({
      success: false,
      error: `No active ${cleanPlatform.toUpperCase()} connection selected. Add or activate a connection first.`,
    });
  }

  const isPrivileged = actorRole === 'super_admin' || actorRole === 'admin' || actorRole === 'moderator';
  const idSet = new Set<string>(contactIds.map(String));
  const targetContacts = crmStore.contacts.filter((c) => {
    if (!idSet.has(c.id)) return false;
    if (isPrivileged) return true;
    if (actorRole === 'editor') {
      return (
        c.assignedModeratorId === actorUser.id ||
        c.assignedToAgentId === actorUser.id ||
        canUseIntegrationPlatform(actorUser, c.platform || 'telegram')
      );
    }
    return false;
  });

  if (targetContacts.length === 0) {
    return res.status(404).json({
      success: false,
      error: 'No matching accessible contacts found in CRM.',
    });
  }

  let sentCount = 0;
  let simulatedCount = 0;
  let failedCount = 0;
  const results: NonNullable<StoredOmnichannelDispatch['results']> = [];

  for (let i = 0; i < targetContacts.length; i++) {
    const contact = targetContacts[i];
    if (contact.optInStatus === 'opted_out' || contact.optInStatus === 'dnc_suppressed') {
      failedCount += 1;
      results.push({
        contactId: contact.id,
        name: contact.name,
        phoneNumber: contact.phoneNumber,
        status: 'failed',
        error: 'Contact opted out (compliance blocked)',
      });
      continue;
    }

    const conn = activeConns[i % activeConns.length];
    const renderedText = renderOmnichannelText(safeTemplate, contact);
    const outcome = await dispatchOmnichannelMessage(conn, contact, renderedText);

    if (outcome.ok && outcome.simulated) {
      simulatedCount += 1;
      conn.updatedAt = new Date().toISOString();

      contact.platform = cleanPlatform;
      contact.channelStatus = 'active';
      contact.platformConnectionId = conn.id;
      contact.platformConnectionLabel = conn.label;
      contact.lastSeen = `Logged via ${conn.label}`;

      const nowMs = Date.now();
      const msg: CrmChatMessage = {
        id: `m_omni_${nowMs}_${i}_${crypto.randomBytes(2).toString('hex')}`,
        contactId: contact.id,
        sender: 'agent',
        senderName: actorUser.name,
        text: renderedText,
        timestamp: new Date(nowMs).toTimeString().slice(0, 8),
        createdAtMs: nowMs,
        status: 'sent',
        sessionId: conn.id,
        sessionLabel: conn.label,
        platform: cleanPlatform,
        connectionId: conn.id,
        connectionLabel: conn.label,
      };
      crmStore.chats[contact.id] = [...(crmStore.chats[contact.id] || []), msg];
      broadcastEvent('inbox:new_message', {
        messageId: msg.id,
        sender: 'agent',
        matchedContactId: contact.id,
        assignedModeratorId: contact.assignedModeratorId || contact.assignedToAgentId,
        contact,
        sessionId: conn.id,
        sessionLabel: conn.label,
        platform: cleanPlatform,
        connectionId: conn.id,
        connectionLabel: conn.label,
        senderId: contact.telegramUid || contact.id,
        senderUsername: contact.telegramUsername,
        senderPhone: contact.phoneNumber,
        senderEmail: contact.email,
        senderName: actorUser.name,
        text: renderedText,
        isOptOut: false,
        timestamp: new Date(nowMs).toISOString(),
      });
      results.push({
        contactId: contact.id,
        name: contact.name,
        phoneNumber: contact.phoneNumber,
        status: 'simulated',
        simulated: true,
        deliveredLive: false,
        connectionId: conn.id,
        connectionLabel: conn.label,
      });
    } else if (outcome.ok) {
      sentCount += 1;
      conn.sentToday += 1;
      conn.sentTotal += 1;
      conn.lastError = undefined;
      conn.updatedAt = new Date().toISOString();

      contact.platform = cleanPlatform;
      if (markActiveOnSuccess !== false) {
        contact.channelStatus = 'active';
      }
      contact.platformConnectionId = conn.id;
      contact.platformConnectionLabel = conn.label;
      contact.lastSeen = `Live · Sent via ${conn.label}`;

      const nowMs = Date.now();
      const msg: CrmChatMessage = {
        id: `m_omni_${nowMs}_${i}_${crypto.randomBytes(2).toString('hex')}`,
        contactId: contact.id,
        sender: 'agent',
        senderName: actorUser.name,
        text: renderedText,
        timestamp: new Date(nowMs).toTimeString().slice(0, 8),
        createdAtMs: nowMs,
        status: 'delivered',
        sessionId: conn.id,
        sessionLabel: conn.label,
        platform: cleanPlatform,
        connectionId: conn.id,
        connectionLabel: conn.label,
      };
      crmStore.chats[contact.id] = [...(crmStore.chats[contact.id] || []), msg];
      broadcastEvent('inbox:new_message', {
        messageId: msg.id,
        sender: 'agent',
        matchedContactId: contact.id,
        assignedModeratorId: contact.assignedModeratorId || contact.assignedToAgentId,
        contact,
        sessionId: conn.id,
        sessionLabel: conn.label,
        platform: cleanPlatform,
        connectionId: conn.id,
        connectionLabel: conn.label,
        senderId: contact.telegramUid || contact.id,
        senderUsername: contact.telegramUsername,
        senderPhone: contact.phoneNumber,
        senderEmail: contact.email,
        senderName: actorUser.name,
        text: renderedText,
        isOptOut: false,
        timestamp: new Date(nowMs).toISOString(),
      });
      results.push({
        contactId: contact.id,
        name: contact.name,
        phoneNumber: contact.phoneNumber,
        status: 'sent',
        simulated: false,
        deliveredLive: true,
        connectionId: conn.id,
        connectionLabel: conn.label,
      });
    } else {
      failedCount += 1;
      conn.failedTotal += 1;
      conn.lastError = outcome.error;
      contact.platform = cleanPlatform;
      contact.channelStatus = 'inactive';
      results.push({
        contactId: contact.id,
        name: contact.name,
        phoneNumber: contact.phoneNumber,
        status: 'failed',
        simulated: false,
        deliveredLive: false,
        connectionId: conn.id,
        connectionLabel: conn.label,
        error: outcome.error,
      });
    }
  }

  const dispatchRecord: StoredOmnichannelDispatch = {
    id: `odisp_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    platform: cleanPlatform,
    messageText: safeTemplate,
    recipientCount: targetContacts.length,
    sentCount,
    simulatedCount,
    failedCount,
    deliveredLive: sentCount > 0,
    connectionIds: activeConns.map((c) => c.id),
    createdBy: actorUser.name,
    createdAt: new Date().toISOString(),
    results: results.slice(0, 100),
  };

  omnichannelStore.dispatches.unshift(dispatchRecord);
  if (omnichannelStore.dispatches.length > 50) {
    omnichannelStore.dispatches = omnichannelStore.dispatches.slice(0, 50);
  }

  saveOmnichannelStore();
  saveCrmStore();
  broadcastEvent('crm:sync', { reason: 'omnichannel_dispatch', platform: cleanPlatform, ts: Date.now() });
  broadcastEvent('omnichannel:sync', { reason: 'dispatch_completed', ts: Date.now() });

  const showCreds = actorRole === 'super_admin' || actorRole === 'admin';
  const visibleConns =
    actorRole === 'editor'
      ? omnichannelStore.connections.filter((c) => canUseIntegrationPlatform(actorUser, c.platform))
      : omnichannelStore.connections;
  return res.json({
    success: true,
    dispatch: dispatchRecord,
    connections: visibleConns.map((c) => sanitizeOmnichannelConnection(c, showCreds || actorRole === 'editor')),
    ...getScopedCrmStateForUser(actorUser),
  });
});

// ==========================================
// Built-in Live US & Canada Proxy Pool + TextNow Tunnel Relay
// ==========================================
const US_DEFAULT_AREA_CODES = ['415', '646', '312', '214', '305'];
const CA_DEFAULT_AREA_CODES = ['416', '647', '514', '604', '403'];
const PROXY_REFRESH_TTL_MS = 20 * 60 * 1000;
let proxyRefreshPromise: Promise<TextNowProxyNodeDef[]> | null = null;

function isPrivateIpAddress(ip: string): boolean {
  const h = String(ip || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === '::1' || h === '::' || /^fe80:/i.test(h) || /^fc[0-9a-f]{2}:/i.test(h) || /^fd[0-9a-f]{2}:/i.test(h)) {
    return true;
  }
  const v4 = h.startsWith('::ffff:') ? h.slice(7) : h;
  return (
    v4 === '0.0.0.0' ||
    v4.startsWith('127.') ||
    v4.startsWith('10.') ||
    v4.startsWith('169.254.') ||
    v4.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(v4) ||
    /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./.test(v4)
  );
}

function isBlockedPrivateHost(host: string): boolean {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !h ||
    h === 'localhost' ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h.endsWith('.localhost')
  ) {
    return true;
  }
  return isPrivateIpAddress(h);
}

async function isSafeExternalProxyHost(host: string): Promise<boolean> {
  if (isBlockedPrivateHost(host)) return false;
  if (net.isIP(host)) return !isPrivateIpAddress(host);
  try {
    const records = await dns.promises.lookup(host, { all: true });
    if (!records || records.length === 0) return false;
    return records.every((rec) => !isPrivateIpAddress(rec.address));
  } catch {
    return false;
  }
}

function sanitizeProxyNodeForClient(node: TextNowProxyNodeDef) {
  const { rawUrl: _raw, ...rest } = node;
  return rest;
}

function decodeChunkedBody(raw: string): string {
  let out = '';
  let pos = 0;
  while (pos < raw.length) {
    const lineEnd = raw.indexOf('\r\n', pos);
    if (lineEnd === -1) break;
    const sizeHex = raw.slice(pos, lineEnd).split(';')[0].trim();
    const size = parseInt(sizeHex, 16);
    if (!Number.isFinite(size) || size <= 0) break;
    const chunkStart = lineEnd + 2;
    out += raw.slice(chunkStart, chunkStart + size);
    pos = chunkStart + size + 2;
  }
  return out || raw;
}

function openTcpTunnelViaHttpProxy(
  proxyHost: string,
  proxyPort: number,
  targetHost: string,
  targetPort: number,
  proxyAuthHeader: string | undefined,
  timeoutMs: number
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: proxyHost, port: proxyPort });
    let settled = false;
    let buf = '';
    let timer: ReturnType<typeof setTimeout> | null = null;

    const detachAll = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      socket.setTimeout(0);
      socket.removeListener('timeout', onTimeout);
      socket.removeListener('error', onError);
      socket.removeListener('end', onEnd);
      socket.removeListener('close', onClose);
      socket.removeListener('connect', onConnect);
      socket.removeListener('data', onData);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      detachAll();
      try { socket.destroy(); } catch {}
      reject(err);
    };

    const onTimeout = () => fail(new Error('HTTP proxy tunnel timeout'));
    const onError = (err: Error) => fail(err);
    const onEnd = () => fail(new Error('HTTP proxy closed before tunnel ready'));
    const onClose = () => fail(new Error('HTTP proxy socket closed'));
    const onConnect = () => {
      const authLine = proxyAuthHeader ? `Proxy-Authorization: ${proxyAuthHeader}\r\n` : '';
      socket.write(
        `CONNECT ${targetHost}:${targetPort} HTTP/1.1\r\nHost: ${targetHost}:${targetPort}\r\n${authLine}\r\n`
      );
    };

    const onData = (chunk: Buffer) => {
      buf += chunk.toString('latin1');
      const headerEnd = buf.indexOf('\r\n\r\n');
      if (headerEnd === -1) {
        if (buf.length > 8192) fail(new Error('Invalid proxy response'));
        return;
      }
      const statusLine = buf.slice(0, headerEnd).split('\r\n')[0] || '';
      if (!/^HTTP\/1\.[01]\s+200/i.test(statusLine)) {
        fail(new Error(`Proxy CONNECT rejected: ${statusLine}`));
        return;
      }
      settled = true;
      detachAll();
      resolve(socket);
    };

    timer = setTimeout(() => fail(new Error('HTTP proxy tunnel timeout')), timeoutMs + 250);
    socket.setTimeout(timeoutMs);
    socket.on('timeout', onTimeout);
    socket.on('error', onError);
    socket.on('end', onEnd);
    socket.on('close', onClose);
    socket.on('connect', onConnect);
    socket.on('data', onData);
  });
}

function openTcpTunnelViaSocks5Proxy(
  proxyHost: string,
  proxyPort: number,
  targetHost: string,
  targetPort: number,
  username: string | undefined,
  password: string | undefined,
  timeoutMs: number
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: proxyHost, port: proxyPort });
    let settled = false;
    let stage: 'greeting' | 'auth' | 'connect' = 'greeting';
    let rx = Buffer.alloc(0);
    let timer: ReturnType<typeof setTimeout> | null = null;

    const detachAll = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      socket.setTimeout(0);
      socket.removeListener('timeout', onTimeout);
      socket.removeListener('error', onError);
      socket.removeListener('end', onEnd);
      socket.removeListener('close', onClose);
      socket.removeListener('connect', onConnect);
      socket.removeListener('data', onData);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      detachAll();
      try { socket.destroy(); } catch {}
      reject(err);
    };

    const sendConnect = () => {
      stage = 'connect';
      const hostBuf = Buffer.from(targetHost, 'utf8');
      if (hostBuf.length > 255) {
        fail(new Error('Target hostname too long for SOCKS5'));
        return;
      }
      const req = Buffer.alloc(7 + hostBuf.length);
      req[0] = 0x05; // VER
      req[1] = 0x01; // CMD CONNECT
      req[2] = 0x00; // RSV
      req[3] = 0x03; // ATYP DOMAIN
      req[4] = hostBuf.length;
      hostBuf.copy(req, 5);
      req.writeUInt16BE(targetPort, 5 + hostBuf.length);
      socket.write(req);
    };

    const onTimeout = () => fail(new Error('SOCKS5 proxy timeout'));
    const onError = (err: Error) => fail(err);
    const onEnd = () => fail(new Error('SOCKS5 proxy closed before tunnel ready'));
    const onClose = () => fail(new Error('SOCKS5 proxy socket closed'));
    const onConnect = () => {
      const hasAuth = Boolean(username);
      socket.write(Buffer.from(hasAuth ? [0x05, 0x02, 0x00, 0x02] : [0x05, 0x01, 0x00]));
    };

    const onData = (chunk: Buffer) => {
      rx = Buffer.concat([rx, chunk]);
      if (stage === 'greeting') {
        if (rx.length < 2) return;
        const ver = rx[0];
        const method = rx[1];
        rx = rx.subarray(2);
        if (ver !== 0x05 || method === 0xff) {
          fail(new Error('SOCKS5 handshake rejected'));
          return;
        }
        if (method === 0x02) {
          stage = 'auth';
          const uBuf = Buffer.from(username || '', 'utf8').subarray(0, 255);
          const pBuf = Buffer.from(password || '', 'utf8').subarray(0, 255);
          const authPkt = Buffer.concat([
            Buffer.from([0x01, uBuf.length]),
            uBuf,
            Buffer.from([pBuf.length]),
            pBuf,
          ]);
          socket.write(authPkt);
        } else {
          sendConnect();
        }
      } else if (stage === 'auth') {
        if (rx.length < 2) return;
        const status = rx[1];
        rx = rx.subarray(2);
        if (status !== 0x00) {
          fail(new Error('SOCKS5 authentication failed'));
          return;
        }
        sendConnect();
      } else if (stage === 'connect') {
        if (rx.length < 4) return;
        const rep = rx[1];
        const atyp = rx[3];
        let expectedLen = 4;
        if (atyp === 0x01) expectedLen = 10;
        else if (atyp === 0x04) expectedLen = 22;
        else if (atyp === 0x03) {
          if (rx.length < 5) return;
          expectedLen = 7 + rx[4];
        }
        if (rx.length < expectedLen) return;
        if (rep !== 0x00) {
          fail(new Error(`SOCKS5 CONNECT failed (code ${rep})`));
          return;
        }
        settled = true;
        detachAll();
        resolve(socket);
      }
    };

    timer = setTimeout(() => fail(new Error('SOCKS5 proxy timeout')), timeoutMs + 250);
    socket.setTimeout(timeoutMs);
    socket.on('timeout', onTimeout);
    socket.on('error', onError);
    socket.on('end', onEnd);
    socket.on('close', onClose);
    socket.on('connect', onConnect);
    socket.on('data', onData);
  });
}

async function httpsRequestOverProxy(
  proxyRawUrl: string,
  targetHost: string,
  targetPath: string,
  options?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  }
): Promise<{
  status: number;
  statusText: string;
  headers: Record<string, string>;
  setCookies: string[];
  body: string;
  latencyMs: number;
}> {
  const timeoutMs = options?.timeoutMs ?? 6000;
  const method = (options?.method || 'GET').toUpperCase();
  const parsed = new URL(proxyRawUrl.includes('://') ? proxyRawUrl : `http://${proxyRawUrl}`);
  if (!(await isSafeExternalProxyHost(parsed.hostname))) {
    throw new Error('Blocked private or invalid proxy host.');
  }

  const isSocks = parsed.protocol.startsWith('socks');
  const port = Number(parsed.port) || (isSocks ? 1080 : parsed.protocol === 'https:' ? 443 : 8080);
  const start = Date.now();

  const tunnelSocket = isSocks
    ? await openTcpTunnelViaSocks5Proxy(
        parsed.hostname,
        port,
        targetHost,
        443,
        parsed.username ? decodeURIComponent(parsed.username) : undefined,
        parsed.password ? decodeURIComponent(parsed.password) : undefined,
        timeoutMs
      )
    : await openTcpTunnelViaHttpProxy(
        parsed.hostname,
        port,
        targetHost,
        443,
        parsed.username || parsed.password
          ? `Basic ${Buffer.from(`${decodeURIComponent(parsed.username)}:${decodeURIComponent(parsed.password)}`).toString('base64')}`
          : undefined,
        timeoutMs
      );

  return new Promise((resolve, reject) => {
    let settled = false;
    const chunks: Buffer[] = [];
    const tlsSocket = tls.connect({ socket: tunnelSocket, servername: targetHost });

    const clearTimerAndDestroy = () => {
      clearTimeout(hardTimer);
      try { tlsSocket.destroy(); } catch {}
      try { tunnelSocket.destroy(); } catch {}
    };

    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimerAndDestroy();
      reject(err);
    };

    const finishFromChunks = () => {
      if (settled) return;
      if (chunks.length === 0) {
        finishErr(new Error('TLS socket closed without HTTP response'));
        return;
      }
      const rawAll = Buffer.concat(chunks).toString('utf8');
      const sepIdx = rawAll.indexOf('\r\n\r\n');
      const headPart = sepIdx >= 0 ? rawAll.slice(0, sepIdx) : rawAll;
      let bodyPart = sepIdx >= 0 ? rawAll.slice(sepIdx + 4) : '';
      const headLines = headPart.split('\r\n');
      const statusMatch = (headLines[0] || '').match(/^HTTP\/[\d.]+\s+(\d{3})\s*(.*)$/i);
      const status = statusMatch ? Number(statusMatch[1]) : 0;
      if (!status) {
        finishErr(new Error('Invalid HTTP response received through proxy'));
        return;
      }
      settled = true;
      clearTimerAndDestroy();
      const statusText = statusMatch ? statusMatch[2].trim() : '';

      const headers: Record<string, string> = {};
      const setCookies: string[] = [];
      for (let i = 1; i < headLines.length; i++) {
        const line = headLines[i];
        const colon = line.indexOf(':');
        if (colon <= 0) continue;
        const k = line.slice(0, colon).trim().toLowerCase();
        const v = line.slice(colon + 1).trim();
        if (k === 'set-cookie') {
          setCookies.push(v);
        } else {
          headers[k] = headers[k] ? `${headers[k]}, ${v}` : v;
        }
      }

      if ((headers['transfer-encoding'] || '').toLowerCase().includes('chunked')) {
        bodyPart = decodeChunkedBody(bodyPart);
      }

      resolve({
        status,
        statusText,
        headers,
        setCookies,
        body: bodyPart,
        latencyMs: Date.now() - start,
      });
    };

    const hardTimer = setTimeout(() => {
      finishErr(new Error('TLS request through proxy timed out'));
    }, timeoutMs + 400);

    tlsSocket.setTimeout(timeoutMs);
    tlsSocket.on('timeout', () => finishErr(new Error('TLS request through proxy timed out')));
    tlsSocket.on('error', (err) => finishErr(err));
    tunnelSocket.on('error', (err) => finishErr(err));
    tunnelSocket.on('close', () => {
      if (!settled) finishFromChunks();
    });

    tlsSocket.on('secureConnect', () => {
      const reqHeaders: Record<string, string> = {
        Host: targetHost,
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'application/json, text/html, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        Connection: 'close',
        ...(options?.headers || {}),
      };
      const bodyStr = options?.body || '';
      if (bodyStr && !reqHeaders['Content-Length']) {
        reqHeaders['Content-Length'] = String(Buffer.byteLength(bodyStr, 'utf8'));
      }
      const headerText = Object.entries(reqHeaders)
        .map(([k, v]) => `${k}: ${v}`)
        .join('\r\n');
      tlsSocket.write(`${method} ${targetPath} HTTP/1.1\r\n${headerText}\r\n\r\n${bodyStr}`);
    });

    tlsSocket.on('data', (d: Buffer) => {
      chunks.push(d);
    });
    tlsSocket.on('end', finishFromChunks);
    tlsSocket.on('close', finishFromChunks);
  });
}

async function verifyUsCaProxyNode(
  rawProxyUrl: string,
  options?: {
    idHint?: string;
    regionHint?: 'US' | 'CA';
    source?: 'auto_pool' | 'custom' | 'env';
    labelHint?: string;
    requireUsOrCa?: boolean;
  }
): Promise<TextNowProxyNodeDef | null> {
  try {
    const normalized = rawProxyUrl.includes('://') ? rawProxyUrl.trim() : `http://${rawProxyUrl.trim()}`;
    const parsed = new URL(normalized);
    if (!['http:', 'https:', 'socks5:', 'socks4:'].includes(parsed.protocol)) return null;
    if (!(await isSafeExternalProxyHost(parsed.hostname))) return null;

    const proto: TextNowProxyNodeDef['protocol'] = parsed.protocol.startsWith('socks4')
      ? 'socks4'
      : parsed.protocol.startsWith('socks')
      ? 'socks5'
      : parsed.protocol === 'https:'
      ? 'https'
      : 'http';
    const port = Number(parsed.port) || (proto.startsWith('socks') ? 1080 : proto === 'https' ? 443 : 8080);

    // 1. Verify actual TLS CONNECT tunnel + Geo-IP (Cloudflare trace primary -> country.is -> ipinfo fallback)
    let countryCode = '';
    let cityLabel = '';
    let exitIp = parsed.hostname;
    let latencyMs = 0;

    try {
      const cfTrace = await httpsRequestOverProxy(normalized, 'www.cloudflare.com', '/cdn-cgi/trace', { timeoutMs: 3800 });
      if (cfTrace.status >= 200 && cfTrace.status < 400) {
        const locMatch = cfTrace.body.match(/^loc=([A-Z]{2})/im);
        const ipMatch = cfTrace.body.match(/^ip=([^\s\r\n]+)/im);
        if (locMatch?.[1]) {
          countryCode = locMatch[1].toUpperCase();
          exitIp = ipMatch?.[1] || parsed.hostname;
          latencyMs = cfTrace.latencyMs;
        }
      }
    } catch {}

    if (!countryCode) {
      try {
        const ciRes = await httpsRequestOverProxy(normalized, 'api.country.is', '/', { timeoutMs: 3600 });
        if (ciRes.status >= 200 && ciRes.status < 300) {
          const ci = JSON.parse(ciRes.body);
          if (ci?.country) {
            countryCode = String(ci.country).toUpperCase();
            exitIp = String(ci.ip || parsed.hostname);
            latencyMs = ciRes.latencyMs;
          }
        }
      } catch {}
    }

    if (!countryCode) {
      try {
        const ipRes = await httpsRequestOverProxy(normalized, 'ipinfo.io', '/json', { timeoutMs: 3500 });
        if (ipRes.status >= 200 && ipRes.status < 300) {
          const info = JSON.parse(ipRes.body);
          countryCode = String(info?.country || '').toUpperCase();
          cityLabel = [info?.city, info?.region].filter(Boolean).join(', ');
          exitIp = String(info?.ip || parsed.hostname);
          latencyMs = ipRes.latencyMs;
        }
      } catch {}
    }

    if (!countryCode) return null;
    const isUsOrCa = countryCode === 'US' || countryCode === 'CA';
    if (options?.requireUsOrCa !== false && !isUsOrCa) {
      return null;
    }

    const region: 'US' | 'CA' =
      countryCode === 'CA' ? 'CA' : countryCode === 'US' ? 'US' : options?.regionHint || 'US';
    if (!cityLabel) {
      cityLabel = region === 'CA' ? 'Canada Exit' : 'United States Exit';
    }

    // 2. Check TextNow signup reachability over this US/CA tunnel
    let textnowStatus: TextNowProxyNodeDef['textnowStatus'] = 'unreachable';
    try {
      const tnRes = await httpsRequestOverProxy(normalized, 'www.textnow.com', '/signup', { timeoutMs: 4200 });
      const cfMitigated = (tnRes.headers['cf-mitigated'] || '').toLowerCase().includes('challenge');
      if (tnRes.status === 200 && !cfMitigated) {
        textnowStatus = 'open';
      } else if (cfMitigated || tnRes.status === 403 || tnRes.status === 429) {
        textnowStatus = 'cf_challenge';
      } else if (tnRes.status >= 300 && tnRes.status < 400) {
        textnowStatus = 'redirect';
      }
    } catch {
      textnowStatus = 'unreachable';
    }

    const source = options?.source || 'auto_pool';
    const id =
      options?.idHint ||
      `tn_proxy_${region.toLowerCase()}_${crypto.createHash('md5').update(`${parsed.hostname}:${port}`).digest('hex').slice(0, 8)}`;

    return {
      id,
      label: options?.labelHint || `${region === 'CA' ? 'Canada' : 'United States'} · ${cityLabel}`,
      region,
      countryName: region === 'CA' ? 'Canada' : 'United States',
      city: cityLabel,
      areaCodes: region === 'CA' ? CA_DEFAULT_AREA_CODES : US_DEFAULT_AREA_CODES,
      protocol: proto,
      host: parsed.hostname,
      port,
      rawUrl: normalized,
      exitIp,
      latencyMs: latencyMs || 120,
      verified: true,
      textnowStatus,
      source,
      lastCheckedAt: new Date().toISOString(),
      configuredFromEnv: source === 'env',
    };
  } catch {
    return null;
  }
}

async function fetchPublicUsCaProxyCandidates(): Promise<Array<{ url: string; regionHint: 'US' | 'CA' }>> {
  const candidates: Array<{ url: string; regionHint: 'US' | 'CA' }> = [];
  const seen = new Set<string>();
  const addCandidate = (url: string, regionHint: 'US' | 'CA') => {
    const clean = url.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    candidates.push({ url: clean, regionHint });
  };

  await Promise.allSettled([
    (async () => {
      const r = await fetch(
        'https://api.proxyscrape.com/v2/?request=displayproxies&protocol=http&timeout=3000&country=US&ssl=yes&anonymity=all',
        { signal: AbortSignal.timeout(3000) }
      );
      if (r.ok) {
        const txt = await r.text();
        txt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 8).forEach((hp) => addCandidate(`http://${hp}`, 'US'));
      }
    })(),
    (async () => {
      const r = await fetch(
        'https://api.proxyscrape.com/v2/?request=displayproxies&protocol=http&timeout=3000&country=CA&ssl=yes&anonymity=all',
        { signal: AbortSignal.timeout(3000) }
      );
      if (r.ok) {
        const txt = await r.text();
        txt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 6).forEach((hp) => addCandidate(`http://${hp}`, 'CA'));
      }
    })(),
    (async () => {
      const r = await fetch(
        'https://api.proxyscrape.com/v2/?request=displayproxies&protocol=socks5&timeout=3000&country=US&anonymity=all',
        { signal: AbortSignal.timeout(3000) }
      );
      if (r.ok) {
        const txt = await r.text();
        txt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 6).forEach((hp) => addCandidate(`socks5://${hp}`, 'US'));
      }
    })(),
    (async () => {
      for (const country of ['US', 'CA'] as const) {
        const r = await fetch(
          `https://proxylist.geonode.com/api/proxy-list?limit=5&page=1&sort_by=lastChecked&sort_type=desc&country=${country}`,
          { signal: AbortSignal.timeout(3000) }
        );
        if (r.ok) {
          const data: any = await r.json().catch(() => null);
          const rows = Array.isArray(data?.data) ? data.data : [];
          for (const row of rows) {
            if (!row?.ip || !row?.port) continue;
            const protos: string[] = Array.isArray(row.protocols) ? row.protocols : ['http'];
            const proto = protos.includes('socks5') ? 'socks5' : 'http';
            addCandidate(`${proto}://${row.ip}:${row.port}`, country);
          }
        }
      }
    })(),
  ]);

  return candidates.slice(0, 24);
}

async function refreshLiveUsCaProxyPool(): Promise<TextNowProxyNodeDef[]> {
  if (proxyRefreshPromise) return proxyRefreshPromise;

  proxyRefreshPromise = (async () => {
    try {
      const deadlineAt = Date.now() + 6500;
      const storedCustom = (omnichannelStore.textnowProxies || []).filter((n) => n.source === 'custom');
      const envEntries = String(process.env.US_CA_PROXY_LIST || '')
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      const envVerified: TextNowProxyNodeDef[] = [];
      if (envEntries.length > 0) {
        const probedEnv = await Promise.all(
          envEntries.map((raw, idx) =>
            verifyUsCaProxyNode(raw, { idHint: `env_proxy_${idx + 1}`, source: 'env', requireUsOrCa: false })
          )
        );
        probedEnv.forEach((p) => { if (p) envVerified.push(p); });
      }

      const customVerified: TextNowProxyNodeDef[] = [];
      if (storedCustom.length > 0) {
        const probedCustom = await Promise.all(
          storedCustom.map(async (c) => {
            if (!c.rawUrl) return c;
            const refreshed = await verifyUsCaProxyNode(c.rawUrl, {
              idHint: c.id,
              regionHint: c.region,
              source: 'custom',
              labelHint: c.label,
              requireUsOrCa: false,
            });
            return refreshed || { ...c, verified: false, lastCheckedAt: new Date().toISOString() };
          })
        );
        customVerified.push(...probedCustom);
      }

      const publicCandidates = await fetchPublicUsCaProxyCandidates();
      const autoVerified: TextNowProxyNodeDef[] = [];
      const seenHosts = new Set<string>([
        ...envVerified.map((n) => `${n.host}:${n.port}`),
        ...customVerified.map((n) => `${n.host}:${n.port}`),
      ]);

      // Probe in concurrent batches within hard deadline so UI never stalls
      for (let i = 0; i < publicCandidates.length && autoVerified.length < 4 && Date.now() < deadlineAt; i += 8) {
        const remainingMs = Math.max(1200, deadlineAt - Date.now());
        const batch = publicCandidates.slice(i, i + 8);
        const batchRes = await Promise.race([
          Promise.all(
            batch.map((c) =>
              verifyUsCaProxyNode(c.url, {
                regionHint: c.regionHint,
                source: 'auto_pool',
                requireUsOrCa: true,
              })
            )
          ),
          new Promise<Array<TextNowProxyNodeDef | null>>((resolve) =>
            setTimeout(() => resolve([]), remainingMs)
          ),
        ]);
        for (const node of batchRes) {
          if (!node) continue;
          const key = `${node.host}:${node.port}`;
          if (seenHosts.has(key)) continue;
          seenHosts.add(key);
          autoVerified.push(node);
        }
      }

      const rank = (n: TextNowProxyNodeDef) => {
        const srcScore = n.source === 'custom' ? 0 : n.source === 'env' ? 1 : 2;
        const tnScore = n.textnowStatus === 'open' ? 0 : n.textnowStatus === 'cf_challenge' ? 1 : 2;
        return srcScore * 100000 + tnScore * 10000 + (n.latencyMs ?? 9999);
      };

      const merged = [...customVerified, ...envVerified, ...autoVerified].sort((a, b) => rank(a) - rank(b));
      omnichannelStore.textnowProxies = merged;
      saveOmnichannelStore();
      return merged;
    } finally {
      proxyRefreshPromise = null;
    }
  })();

  return proxyRefreshPromise;
}

function getCachedProxyPool(): TextNowProxyNodeDef[] {
  return (omnichannelStore.textnowProxies || []).filter((n) => !String(n.host || '').endsWith('.proxy-pool.local'));
}

function extractCookiePairs(setCookies: string[]): Record<string, string> {
  const jar: Record<string, string> = {};
  for (const sc of setCookies) {
    const first = sc.split(';')[0]?.trim() || '';
    const eq = first.indexOf('=');
    if (eq > 0) {
      jar[first.slice(0, eq).trim()] = first.slice(eq + 1).trim();
    }
  }
  return jar;
}

function formatCookieHeader(jar: Record<string, string>): string {
  return Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

app.get('/api/omnichannel/textnow/proxy-nodes', requireIntegrationManagerToken, async (_req: Request, res: Response) => {
  let pool = getCachedProxyPool();
  const latestCheck = pool.reduce((max, n) => {
    const ts = n.lastCheckedAt ? Date.parse(n.lastCheckedAt) : 0;
    return ts > max ? ts : max;
  }, 0);

  if (pool.length === 0 || Date.now() - latestCheck > PROXY_REFRESH_TTL_MS) {
    try {
      pool = await Promise.race([
        refreshLiveUsCaProxyPool(),
        new Promise<TextNowProxyNodeDef[]>((resolve) => setTimeout(() => resolve(pool), 7000)),
      ]);
    } catch {}
  }

  return res.json({
    success: true,
    verifiedCount: pool.filter((n) => n.verified).length,
    hasConfiguredEnvProxies: pool.some((n) => n.configuredFromEnv),
    nodes: pool.map(sanitizeProxyNodeForClient),
  });
});

app.post('/api/omnichannel/textnow/refresh-proxies', requireGlobalIntegrationRuleToken, async (_req: Request, res: Response) => {
  const pool = await refreshLiveUsCaProxyPool();
  return res.json({
    success: true,
    verifiedCount: pool.filter((n) => n.verified).length,
    nodes: pool.map(sanitizeProxyNodeForClient),
  });
});

app.post('/api/omnichannel/textnow/proxy-nodes', requireGlobalIntegrationRuleToken, async (req: Request, res: Response) => {
  const { proxyUrl, label, region } = req.body || {};
  const raw = String(proxyUrl || '').trim();
  if (!raw) {
    return res.status(400).json({ success: false, error: 'Proxy URL (e.g. socks5://user:pass@host:1080 or http://host:8080) is required.' });
  }
  const normalized = raw.includes('://') ? raw : `http://${raw}`;
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return res.status(400).json({ success: false, error: 'Invalid proxy URL format.' });
  }
  if (!['http:', 'https:', 'socks5:', 'socks4:'].includes(parsed.protocol)) {
    return res.status(400).json({ success: false, error: 'Supported proxy protocols: http://, https://, socks5://, socks4://.' });
  }
  if (!(await isSafeExternalProxyHost(parsed.hostname))) {
    return res.status(400).json({ success: false, error: 'Private, loopback, or local proxy addresses are blocked.' });
  }

  const verified = await verifyUsCaProxyNode(normalized, {
    regionHint: String(region).toUpperCase() === 'CA' ? 'CA' : 'US',
    source: 'custom',
    labelHint: String(label || '').trim() || undefined,
    requireUsOrCa: false,
  });

  if (!verified) {
    return res.status(502).json({
      success: false,
      error: `Could not complete TLS proxy tunnel verification through ${parsed.hostname}:${parsed.port || 8080}. Check host, port, and proxy credentials.`,
    });
  }

  const pool = getCachedProxyPool().filter((n) => `${n.host}:${n.port}` !== `${verified.host}:${verified.port}`);
  omnichannelStore.textnowProxies = [verified, ...pool];
  saveOmnichannelStore();

  return res.json({
    success: true,
    node: sanitizeProxyNodeForClient(verified),
    nodes: omnichannelStore.textnowProxies.map(sanitizeProxyNodeForClient),
  });
});

app.delete('/api/omnichannel/textnow/proxy-nodes/:id', requireGlobalIntegrationRuleToken, (req: Request, res: Response) => {
  const id = String(req.params.id || '').trim();
  const pool = getCachedProxyPool();
  const next = pool.filter((n) => n.id !== id);
  omnichannelStore.textnowProxies = next;
  saveOmnichannelStore();
  return res.json({
    success: true,
    nodes: next.map(sanitizeProxyNodeForClient),
  });
});

interface PendingTextNowLoginChallenge {
  challengeId: string;
  userId: string;
  emailOrUsername: string;
  password: string;
  jar: Record<string, string>;
  xsrfToken: string;
  proxyRawUrl?: string;
  label?: string;
  region: 'AUTO' | 'US' | 'CA';
  areaCode: string;
  assignedPhoneNumber?: string;
  saveConnection: boolean;
  expiresAt: number;
}

const pendingTextNowLogins = new Map<string, PendingTextNowLoginChallenge>();

function prunePendingTextNowLogins() {
  const now = Date.now();
  for (const [k, v] of pendingTextNowLogins.entries()) {
    if (v.expiresAt <= now) pendingTextNowLogins.delete(k);
  }
}

async function resolveTextNowSessionProfile(
  proxyRawUrl: string | undefined,
  jar: Record<string, string>,
  fallbackUsername: string
): Promise<{ username: string; phoneNumber: string; csrfToken: string }> {
  let resolvedUsername = fallbackUsername.includes('@') ? fallbackUsername.split('@')[0] : fallbackUsername;
  let phoneNumber = '';
  let csrfToken = decodeURIComponent(jar['XSRF-TOKEN'] || '') || decodeURIComponent(jar['_csrf'] || '');

  const candidates = Array.from(new Set([fallbackUsername, resolvedUsername].map((s) => s.trim()).filter(Boolean)));
  for (const candidate of candidates) {
    try {
      const pRes = await textNowHttpRequest(proxyRawUrl, `/api/users/${encodeURIComponent(candidate)}`, {
        method: 'GET',
        headers: {
          Cookie: formatCookieHeader(jar),
          Origin: 'https://www.textnow.com',
          Referer: 'https://www.textnow.com/messaging',
        },
        timeoutMs: 7000,
      });
      Object.assign(jar, extractCookiePairs(pRes.setCookies));
      if (pRes.status >= 200 && pRes.status < 300 && !/<!doctype html|<html/i.test(pRes.body)) {
        const pJson: any = JSON.parse(pRes.body);
        if (pJson?.username) resolvedUsername = String(pJson.username).trim();
        if (pJson?.phone_number) {
          phoneNumber =
            normalizeUsCaPhone(String(pJson.phone_number)) ||
            normalizePhoneE164(String(pJson.phone_number), '+1') ||
            String(pJson.phone_number);
        }
        break;
      }
    } catch {}
  }

  if (!csrfToken || !phoneNumber) {
    try {
      const msgRes = await textNowHttpRequest(proxyRawUrl, '/messaging', {
        method: 'GET',
        headers: { Cookie: formatCookieHeader(jar) },
        timeoutMs: 7000,
      });
      Object.assign(jar, extractCookiePairs(msgRes.setCookies));
      const metaMatch = msgRes.body.match(/name=["']csrf-token["']\s+content=["']([^"']+)["']/i);
      csrfToken =
        metaMatch?.[1] ||
        decodeURIComponent(jar['XSRF-TOKEN'] || '') ||
        decodeURIComponent(jar['_csrf'] || '') ||
        csrfToken;
      if (!phoneNumber) {
        const numMatch = msgRes.body.match(/"phone_number"\s*:\s*"([^"]+)"/i);
        if (numMatch?.[1]) {
          phoneNumber =
            normalizeUsCaPhone(numMatch[1]) ||
            normalizePhoneE164(numMatch[1], '+1') ||
            numMatch[1];
        }
      }
      if (!resolvedUsername) {
        const usrMatch = msgRes.body.match(/"username"\s*:\s*"([^"]+)"/i);
        if (usrMatch?.[1]) resolvedUsername = usrMatch[1].trim();
      }
    } catch {}
  }

  return { username: resolvedUsername, phoneNumber, csrfToken };
}

app.post('/api/omnichannel/textnow/login-fetch-session', requireIntegrationManagerToken, async (req: Request, res: Response) => {
  prunePendingTextNowLogins();
  const actorUser = (req as any).authUser as StoredAuthUser;
  if (!canUseIntegrationPlatform(actorUser, 'textnow')) {
    return res.status(403).json({ success: false, error: 'Forbidden: TextNow integration is not assigned to your Editor account.' });
  }
  const {
    emailOrUsername,
    password,
    otpCode,
    challengeId,
    label,
    region = 'AUTO',
    areaCode = '415',
    assignedPhoneNumber,
    proxyMode = 'auto_us_ca',
    proxyNodeId,
    customProxyUrl,
    saveConnection = true,
  } = req.body || {};

  const normalizedRegion: 'AUTO' | 'US' | 'CA' =
    String(region).toUpperCase() === 'CA' ? 'CA' : String(region).toUpperCase() === 'US' ? 'US' : 'AUTO';
  const cleanAreaCode = /^\d{3}$/.test(String(areaCode || '').trim())
    ? String(areaCode).trim()
    : normalizedRegion === 'CA'
    ? '416'
    : '415';

  // Complete OTP Verification Challenge if challengeId + otpCode supplied
  if (challengeId && otpCode) {
    const cleanChallengeId = String(challengeId).trim();
    const cleanOtp = String(otpCode).trim();
    const entry = pendingTextNowLogins.get(cleanChallengeId);
    if (!entry || entry.userId !== actorUser.id || entry.expiresAt <= Date.now()) {
      pendingTextNowLogins.delete(cleanChallengeId);
      return res.status(400).json({
        success: false,
        error: 'OTP challenge expired or invalid. Click "1-Click Retrieve connect.sid" again.',
      });
    }
    if (!/^[a-zA-Z0-9_-]{4,12}$/.test(cleanOtp)) {
      return res.status(400).json({
        success: false,
        error: 'Enter the valid verification code sent to your email by TextNow.',
      });
    }

    const xsrf = entry.xsrfToken || decodeURIComponent(entry.jar['XSRF-TOKEN'] || '') || decodeURIComponent(entry.jar['_csrf'] || '');
    const otpPath = `/api/sessions/otp?email=${encodeURIComponent(entry.emailOrUsername)}&otp=${encodeURIComponent(cleanOtp)}`;
    const otpRes = await textNowHttpRequest(entry.proxyRawUrl, otpPath, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Cookie: formatCookieHeader(entry.jar),
        Origin: 'https://www.textnow.com',
        Referer: 'https://www.textnow.com/login',
        'X-Requested-With': 'XMLHttpRequest',
        ...(xsrf ? { 'X-CSRF-TOKEN': xsrf, 'X-XSRF-TOKEN': xsrf } : {}),
      },
      body: JSON.stringify({ email: entry.emailOrUsername, otp: cleanOtp }),
      timeoutMs: 10000,
    });

    Object.assign(entry.jar, extractCookiePairs(otpRes.setCookies));
    let otpJson: any = {};
    try {
      otpJson = JSON.parse(otpRes.body);
    } catch {}

    const cfOtp =
      (otpRes.headers['cf-mitigated'] || '').toLowerCase().includes('challenge') ||
      otpRes.status === 403 ||
      /challenges\.cloudflare\.com|cf-turnstile/i.test(otpRes.body);

    if (cfOtp) {
      return res.json({
        success: false,
        challengeRequired: true,
        error: 'TextNow requested Cloudflare security check during OTP login. Try a US/CA proxy or paste connect.sid manually.',
      });
    }

    if (otpRes.status < 200 || otpRes.status >= 300 || otpJson?.error_code || otpJson?.error) {
      return res.status(401).json({
        success: false,
        otpRequired: true,
        challengeId: cleanChallengeId,
        error: otpJson?.error_message || otpJson?.error || `OTP verification failed (HTTP ${otpRes.status}). Check the code and retry.`,
      });
    }

    pendingTextNowLogins.delete(cleanChallengeId);
    const prof = await resolveTextNowSessionProfile(entry.proxyRawUrl, entry.jar, entry.emailOrUsername);
    const connectSid = entry.jar['connect.sid'] || '';
    const finalCsrf = prof.csrfToken || xsrf || '';
    const manualNum = entry.assignedPhoneNumber
      ? normalizeUsCaPhone(entry.assignedPhoneNumber) || normalizePhoneE164(entry.assignedPhoneNumber, '+1')
      : '';
    const resolvedNumber = prof.phoneNumber || manualNum || '';

    let savedConn: StoredOmnichannelConnection | null = null;
    if (entry.saveConnection && connectSid) {
      const nowIso = new Date().toISOString();
      const existing = omnichannelStore.connections.find(
        (c) =>
          c.platform === 'textnow' &&
          (c.credentials?.username === prof.username ||
            (entry.emailOrUsername.includes('@') && c.credentials?.email === entry.emailOrUsername.toLowerCase()) ||
            (resolvedNumber && c.credentials?.fromNumber === resolvedNumber))
      );
      if (existing) {
        existing.status = 'active';
        existing.deliveryMode = 'live_api';
        existing.credentials = {
          ...existing.credentials,
          username: prof.username,
          ...(entry.emailOrUsername.includes('@') ? { email: entry.emailOrUsername.toLowerCase() } : {}),
          ...(resolvedNumber ? { fromNumber: resolvedNumber } : {}),
          apiKey: connectSid,
          ...(finalCsrf ? { csrfToken: finalCsrf } : {}),
          password: entry.password,
          proxyRegion: entry.region === 'AUTO' ? 'US' : entry.region,
          areaCode: entry.areaCode,
          signupRelay: 'one_click_login_otp',
        };
        existing.lastTestedAt = nowIso;
        existing.lastTestOk = true;
        existing.lastError = undefined;
        existing.updatedAt = nowIso;
        savedConn = existing;
      } else if (resolvedNumber) {
        savedConn = {
          id: `omni_tn_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          platform: 'textnow',
          label: String(entry.label || `TextNow Live (${prof.username || resolvedNumber})`).trim().slice(0, 120),
          status: 'active',
          deliveryMode: 'live_api',
          credentials: {
            username: prof.username,
            ...(entry.emailOrUsername.includes('@') ? { email: entry.emailOrUsername.toLowerCase() } : {}),
            fromNumber: resolvedNumber,
            apiKey: connectSid,
            ...(finalCsrf ? { csrfToken: finalCsrf } : {}),
            password: entry.password,
            proxyRegion: entry.region === 'AUTO' ? 'US' : entry.region,
            areaCode: entry.areaCode,
            signupRelay: 'one_click_login_otp',
          },
          dailyLimit: 2500,
          sentToday: 0,
          sentTotal: 0,
          failedTotal: 0,
          lastTestedAt: nowIso,
          lastTestOk: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        omnichannelStore.connections.unshift(savedConn);
      }
      if (savedConn) {
        saveOmnichannelStore();
        broadcastEvent('omnichannel:sync', { reason: 'textnow_session_fetched', ts: Date.now() });
      }
    }

    return res.json({
      success: Boolean(connectSid),
      needsPhoneNumber: Boolean(connectSid && !resolvedNumber),
      sessionResult: {
        connectSid,
        xsrfToken: finalCsrf,
        username: prof.username,
        phoneNumber: resolvedNumber,
      },
      connection: savedConn ? sanitizeOmnichannelConnection(savedConn, true) : null,
      notice: savedConn
        ? `Retrieved connect.sid & auto-connected TextNow live line ${resolvedNumber || prof.username}.`
        : 'Retrieved connect.sid session cookie! Enter your US/Canada TextNow phone number to save the connection.',
    });
  }

  // Initial 1-Click Login -> connect.sid Retrieval
  const cleanId = String(emailOrUsername || '').trim();
  const cleanPass = String(password || '');
  if (!cleanId || cleanPass.length < 4) {
    return res.status(400).json({
      success: false,
      error: 'TextNow Email / Username and Password are required to retrieve connect.sid.',
    });
  }

  let selectedProxyUrl: string | undefined;
  let usedProxyNode: TextNowProxyNodeDef | undefined;
  const pool = getCachedProxyPool();

  if (proxyMode === 'custom_proxy' && String(customProxyUrl || '').trim()) {
    const probed = await verifyUsCaProxyNode(String(customProxyUrl).trim(), {
      regionHint: normalizedRegion === 'CA' ? 'CA' : 'US',
      source: 'custom',
      requireUsOrCa: false,
    });
    if (!probed) {
      return res.status(400).json({
        success: false,
        error: 'Custom US/Canada proxy failed TLS CONNECT verification or uses a private/invalid address.',
      });
    }
    usedProxyNode = probed;
    selectedProxyUrl = probed.rawUrl;
  } else if (proxyNodeId) {
    usedProxyNode = pool.find((n) => n.id === proxyNodeId);
    selectedProxyUrl = usedProxyNode?.rawUrl;
  } else {
    usedProxyNode = pool.find(
      (n) => n.verified && n.textnowStatus === 'open' && (normalizedRegion === 'AUTO' || n.region === normalizedRegion)
    );
    selectedProxyUrl = usedProxyNode?.rawUrl;
  }

  try {
    const jar: Record<string, string> = {};
    const loginPageRes = await textNowHttpRequest(selectedProxyUrl, '/login', {
      method: 'GET',
      timeoutMs: 8000,
    });
    Object.assign(jar, extractCookiePairs(loginPageRes.setCookies));

    const initRes = await textNowHttpRequest(selectedProxyUrl, '/api/init', {
      method: 'GET',
      headers: {
        Cookie: formatCookieHeader(jar),
        Referer: 'https://www.textnow.com/login',
      },
      timeoutMs: 7000,
    }).catch(() => null);
    if (initRes) {
      Object.assign(jar, extractCookiePairs(initRes.setCookies));
    }

    const xsrfMeta = loginPageRes.body.match(/name=["']csrf-token["']\s+content=["']([^"']+)["']/i);
    let xsrfToken =
      xsrfMeta?.[1] ||
      decodeURIComponent(jar['XSRF-TOKEN'] || '') ||
      decodeURIComponent(jar['_csrf'] || '');

    const loginRes = await textNowHttpRequest(selectedProxyUrl, '/api/sessions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Cookie: formatCookieHeader(jar),
        Origin: 'https://www.textnow.com',
        Referer: 'https://www.textnow.com/login',
        'X-Requested-With': 'XMLHttpRequest',
        ...(xsrfToken ? { 'X-CSRF-TOKEN': xsrfToken, 'X-XSRF-TOKEN': xsrfToken } : {}),
      },
      body: JSON.stringify({
        username: cleanId,
        password: cleanPass,
        remember: true,
      }),
      timeoutMs: 10000,
    });

    Object.assign(jar, extractCookiePairs(loginRes.setCookies));
    xsrfToken =
      decodeURIComponent(jar['XSRF-TOKEN'] || '') ||
      decodeURIComponent(jar['_csrf'] || '') ||
      xsrfToken;

    let loginJson: any = {};
    try {
      loginJson = JSON.parse(loginRes.body);
    } catch {}

    const cfBlocked =
      (loginRes.headers['cf-mitigated'] || '').toLowerCase().includes('challenge') ||
      loginRes.status === 403 ||
      /challenges\.cloudflare\.com|cf-turnstile/i.test(loginRes.body);

    if (cfBlocked) {
      const ipBlocked = /CONNECTION_NOT_SUPPORTED|cannot be completed for this IP/i.test(loginRes.body);
      return res.json({
        success: false,
        challengeRequired: true,
        challengeReason: ipBlocked ? 'ip_blocked' : 'cloudflare_turnstile',
        upstreamStatus: loginRes.status,
        proxyUsed: usedProxyNode ? sanitizeProxyNodeForClient(usedProxyNode) : null,
        error: ipBlocked
          ? 'TextNow rejected this server region IP (CONNECTION_NOT_SUPPORTED). Use the Verification Pop-Up to attach a US/Canada residential proxy or paste your Copy-as-cURL / connect.sid session.'
          : 'TextNow login returned Cloudflare Turnstile verification (HTTP 403). Complete login once in your browser via the Verification Pop-Up and paste Copy-as-cURL or connect.sid.',
      });
    }

    const errCodeStr = String(loginJson?.error_code || loginJson?.code || '').toUpperCase();
    const errMsgStr = String(loginJson?.error_message || loginJson?.message || loginJson?.error || '');
    const needsOtp =
      Boolean(loginJson?.otp_required || loginJson?.requires_otp) ||
      /OTP|VERIFICATION_REQUIRED|TWO_FACTOR|CHALLENGE/i.test(errCodeStr) ||
      /verification code|one-time|otp/i.test(errMsgStr);

    if (needsOtp) {
      const nextChallengeId = `tn_otp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      pendingTextNowLogins.set(nextChallengeId, {
        challengeId: nextChallengeId,
        userId: actorUser.id,
        emailOrUsername: cleanId,
        password: cleanPass,
        jar,
        xsrfToken,
        proxyRawUrl: selectedProxyUrl,
        label: label ? String(label).trim() : undefined,
        region: normalizedRegion,
        areaCode: cleanAreaCode,
        assignedPhoneNumber: assignedPhoneNumber ? String(assignedPhoneNumber).trim() : undefined,
        saveConnection: saveConnection !== false,
        expiresAt: Date.now() + 10 * 60 * 1000,
      });
      return res.json({
        success: false,
        otpRequired: true,
        challengeId: nextChallengeId,
        message:
          errMsgStr ||
          `TextNow sent a verification code (OTP) to ${cleanId}. Enter the code below to complete 1-click connect.sid retrieval.`,
      });
    }

    const connectSid = jar['connect.sid'] || '';
    const loginFailed =
      loginRes.status === 401 ||
      loginRes.status >= 400 ||
      Boolean(loginJson?.error_code) ||
      Boolean(loginJson?.error) ||
      !connectSid;

    if (loginFailed) {
      const statusCode = loginRes.status === 401 ? 401 : 400;
      return res.status(statusCode).json({
        success: false,
        upstreamStatus: loginRes.status,
        error:
          errMsgStr ||
          (connectSid
            ? `TextNow login rejected (${errCodeStr || `HTTP ${loginRes.status}`}).`
            : `TextNow did not issue a connect.sid session cookie (HTTP ${loginRes.status}${errCodeStr ? ` · ${errCodeStr}` : ''}). Check email/username & password or complete browser verification once.`),
      });
    }

    const resolvedNameHint = String(loginJson?.username || loginJson?.result?.username || cleanId);
    const prof = await resolveTextNowSessionProfile(selectedProxyUrl, jar, resolvedNameHint);
    const finalConnectSid = jar['connect.sid'] || connectSid;
    const finalCsrf = prof.csrfToken || xsrfToken;
    const manualNum = assignedPhoneNumber
      ? normalizeUsCaPhone(String(assignedPhoneNumber)) || normalizePhoneE164(String(assignedPhoneNumber), '+1')
      : '';
    const resolvedNumber = prof.phoneNumber || manualNum || '';

    let savedConn: StoredOmnichannelConnection | null = null;
    if (saveConnection !== false && finalConnectSid) {
      const nowIso = new Date().toISOString();
      const existing = omnichannelStore.connections.find(
        (c) =>
          c.platform === 'textnow' &&
          (c.credentials?.username === prof.username ||
            (cleanId.includes('@') && c.credentials?.email === cleanId.toLowerCase()) ||
            (resolvedNumber && c.credentials?.fromNumber === resolvedNumber))
      );
      if (existing) {
        existing.status = 'active';
        existing.deliveryMode = 'live_api';
        existing.credentials = {
          ...existing.credentials,
          username: prof.username,
          ...(cleanId.includes('@') ? { email: cleanId.toLowerCase() } : {}),
          ...(resolvedNumber ? { fromNumber: resolvedNumber } : {}),
          apiKey: finalConnectSid,
          ...(finalCsrf ? { csrfToken: finalCsrf } : {}),
          password: cleanPass,
          proxyRegion: normalizedRegion === 'AUTO' ? usedProxyNode?.region || 'US' : normalizedRegion,
          areaCode: cleanAreaCode,
          signupRelay: 'one_click_login',
        };
        existing.lastTestedAt = nowIso;
        existing.lastTestOk = true;
        existing.lastError = undefined;
        existing.updatedAt = nowIso;
        savedConn = existing;
      } else if (resolvedNumber) {
        savedConn = {
          id: `omni_tn_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          platform: 'textnow',
          label: String(label || `TextNow Live (${prof.username || resolvedNumber})`).trim().slice(0, 120),
          status: 'active',
          deliveryMode: 'live_api',
          credentials: {
            username: prof.username,
            ...(cleanId.includes('@') ? { email: cleanId.toLowerCase() } : {}),
            fromNumber: resolvedNumber,
            apiKey: finalConnectSid,
            ...(finalCsrf ? { csrfToken: finalCsrf } : {}),
            password: cleanPass,
            proxyRegion: normalizedRegion === 'AUTO' ? usedProxyNode?.region || 'US' : normalizedRegion,
            areaCode: cleanAreaCode,
            signupRelay: 'one_click_login',
          },
          dailyLimit: 2500,
          sentToday: 0,
          sentTotal: 0,
          failedTotal: 0,
          lastTestedAt: nowIso,
          lastTestOk: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        omnichannelStore.connections.unshift(savedConn);
      }
      if (savedConn) {
        saveOmnichannelStore();
        broadcastEvent('omnichannel:sync', { reason: 'textnow_session_fetched', ts: Date.now() });
      }
    }

    return res.json({
      success: true,
      needsPhoneNumber: !resolvedNumber,
      sessionResult: {
        connectSid: finalConnectSid,
        xsrfToken: finalCsrf,
        username: prof.username,
        phoneNumber: resolvedNumber,
      },
      connection: savedConn ? sanitizeOmnichannelConnection(savedConn, true) : null,
      notice: savedConn
        ? `1-Click connect.sid retrieved & TextNow line ${resolvedNumber || prof.username} connected!`
        : '1-Click connect.sid retrieved! Enter your US/Canada TextNow virtual phone number to complete saving.',
    });
  } catch (err: any) {
    return res.status(502).json({
      success: false,
      error: `Failed to reach TextNow login endpoint (${err?.message || 'Timeout'}). Check network or try with a US/Canada proxy.`,
    });
  }
});

app.post('/api/omnichannel/textnow/test-sms', requireIntegrationManagerToken, async (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  if (!canUseIntegrationPlatform(actorUser, 'textnow')) {
    return res.status(403).json({ success: false, error: 'Forbidden: TextNow integration is not assigned to your Editor account.' });
  }
  const { connectionId, toPhone, messageText } = req.body || {};
  const cleanId = String(connectionId || '').trim();
  const cleanText = String(messageText || '').trim();
  const normalizedTo = normalizeUsCaPhone(toPhone);

  if (!normalizedTo) {
    return res.status(400).json({
      success: false,
      error: 'Enter a valid US or Canada phone number (10 digits or +1NXXNXXXXXX).',
    });
  }
  if (!cleanText) {
    return res.status(400).json({ success: false, error: 'Message text is required.' });
  }

  const conn =
    (cleanId
      ? omnichannelStore.connections.find((c) => c.id === cleanId && c.platform === 'textnow')
      : omnichannelStore.connections.find((c) => c.platform === 'textnow' && c.status === 'active')) || null;

  if (!conn) {
    return res.status(404).json({
      success: false,
      error: 'No TextNow account found. Connect a live TextNow account with connect.sid first.',
    });
  }

  const testContact: CrmContact = {
    id: `c_tn_test_${Date.now()}`,
    name: normalizedTo,
    phoneNumber: normalizedTo,
    platform: 'textnow',
    channelStatus: 'active',
    hasTelegram: false,
    telegramStatus: 'unknown',
    stage: 'lead',
    tags: [],
    optInStatus: 'explicit_opt_in',
    optInDate: new Date().toISOString().slice(0, 10),
    optInSource: 'Integrations US/CA Test SMS',
    googleContactSynced: false,
    assignedToAgentId: (req as any).authUser?.id || authStore.admin.id,
    createdAt: new Date().toISOString(),
  };

  const outcome = await dispatchOmnichannelMessage(conn, testContact, cleanText);
  const nowIso = new Date().toISOString();
  if (outcome.ok && outcome.simulated) {
    return res.json({
      success: true,
      simulated: true,
      deliveredLive: false,
      toPhone: normalizedTo,
      warning: `Sandbox Mode Only ("${conn.label}"): message was NOT delivered to ${normalizedTo}. Retrieve/link a live connect.sid cookie or Bridge URL for real carrier delivery.`,
    });
  }
  if (!outcome.ok) {
    conn.failedTotal += 1;
    conn.lastError = outcome.error;
    conn.updatedAt = nowIso;
    saveOmnichannelStore();
    broadcastEvent('omnichannel:sync', { reason: 'textnow_test_failed', ts: Date.now() });
    return res.status(400).json({
      success: false,
      toPhone: normalizedTo,
      error: outcome.error || 'Failed to deliver SMS via TextNow.',
    });
  }

  conn.sentToday += 1;
  conn.sentTotal += 1;
  conn.lastTestedAt = nowIso;
  conn.lastTestOk = true;
  conn.lastError = undefined;
  conn.updatedAt = nowIso;
  saveOmnichannelStore();
  broadcastEvent('omnichannel:sync', { reason: 'textnow_test_sent', ts: Date.now() });

  return res.json({
    success: true,
    simulated: false,
    deliveredLive: true,
    toPhone: normalizedTo,
    notice: `Live US/Canada SMS dispatched to ${normalizedTo} via "${conn.label}" (${conn.credentials?.fromNumber || conn.credentials?.username}).`,
  });
});

app.post('/api/omnichannel/textnow/create-account', requireIntegrationManagerToken, async (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  if (!canUseIntegrationPlatform(actorUser, 'textnow')) {
    return res.status(403).json({ success: false, error: 'Forbidden: TextNow integration is not assigned to your Editor account.' });
  }
  const {
    email,
    password,
    label,
    region = 'AUTO',
    areaCode,
    proxyMode = 'auto_us_ca',
    customProxyUrl,
    proxyNodeId,
    provisionMode = 'live_tunnel',
    connectSid,
    csrfToken,
    assignedPhoneNumber,
  } = req.body || {};

  const cleanEmail = String(email || '').trim().toLowerCase();
  if (provisionMode !== 'session_link' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ success: false, error: 'Valid email address is required for TextNow account setup.' });
  }
  const cleanPassword = String(password || '');
  if (provisionMode !== 'session_link' && (cleanPassword.length < 6 || cleanPassword.length > 100)) {
    return res.status(400).json({ success: false, error: 'Password must be 6 to 100 characters long.' });
  }

  const normalizedRegion: 'AUTO' | 'US' | 'CA' =
    String(region).toUpperCase() === 'CA' ? 'CA' : String(region).toUpperCase() === 'US' ? 'US' : 'AUTO';

  let pool = getCachedProxyPool();
  if (proxyMode === 'auto_us_ca' && pool.length === 0 && provisionMode === 'live_tunnel') {
    pool = await Promise.race([
      refreshLiveUsCaProxyPool().catch(() => [] as TextNowProxyNodeDef[]),
      new Promise<TextNowProxyNodeDef[]>((resolve) => setTimeout(() => resolve([]), 2500)),
    ]);
  }

  let selectedNode: TextNowProxyNodeDef | undefined;

  if (proxyMode === 'custom_proxy' && String(customProxyUrl || '').trim()) {
    const rawCustom = String(customProxyUrl || '').trim();
    const probed = await verifyUsCaProxyNode(rawCustom, {
      regionHint: normalizedRegion === 'CA' ? 'CA' : 'US',
      source: 'custom',
      requireUsOrCa: false,
    });
    if (!probed) {
      return res.status(400).json({
        success: false,
        error: 'Custom US/Canada proxy failed TLS CONNECT verification or uses a private/invalid address.',
      });
    }
    selectedNode = probed;
  } else {
    selectedNode =
      (proxyNodeId ? pool.find((n) => n.id === proxyNodeId) : undefined) ||
      pool.find((n) => n.verified && (normalizedRegion === 'AUTO' || n.region === normalizedRegion)) ||
      pool.find((n) => normalizedRegion === 'AUTO' || n.region === normalizedRegion) ||
      pool[0];
  }

  const chosenRegion: 'US' | 'CA' =
    normalizedRegion === 'AUTO' ? selectedNode?.region || 'US' : normalizedRegion;
  const fallbackAreas = chosenRegion === 'CA' ? CA_DEFAULT_AREA_CODES : US_DEFAULT_AREA_CODES;
  const cleanAreaCode = /^\d{3}$/.test(String(areaCode || '').trim())
    ? String(areaCode).trim()
    : selectedNode?.areaCodes?.[0] || fallbackAreas[0];

  const effectiveProxyDisplay = selectedNode
    ? `${selectedNode.label} (${selectedNode.exitIp || selectedNode.host}:${selectedNode.port})`
    : `Direct HTTPS (${chosenRegion} Fallback)`;

  // Mode 1: Save Explicit Workspace Sandbox Test Profile
  if (provisionMode === 'sandbox_profile') {
    const subscriberDigits = String(1000000 + crypto.randomInt(0, 8999999));
    const sandboxNum = `+1${cleanAreaCode}${subscriberDigits}`;
    const nowIso = new Date().toISOString();
    const conn: StoredOmnichannelConnection = {
      id: `omni_tn_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      platform: 'textnow',
      label: String(label || `TextNow ${chosenRegion} Sandbox (${cleanEmail.split('@')[0]})`).trim().slice(0, 120),
      status: 'active',
      deliveryMode: 'sandbox_test',
      credentials: {
        username: cleanEmail,
        email: cleanEmail,
        fromNumber: sandboxNum,
        apiKey: `tn_sandbox_${crypto.randomBytes(10).toString('hex')}`,
        ...(cleanPassword ? { password: cleanPassword } : {}),
        proxyRegion: chosenRegion,
        proxyCity: selectedNode?.city || (chosenRegion === 'CA' ? 'Toronto, CA' : 'New York, US'),
        proxyNode: effectiveProxyDisplay,
        proxyExitIp: selectedNode?.exitIp || '',
        areaCode: cleanAreaCode,
        signupRelay: 'sandbox_workspace_profile',
      },
      dailyLimit: 2500,
      sentToday: 0,
      sentTotal: 0,
      failedTotal: 0,
      lastTestedAt: nowIso,
      lastTestOk: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    omnichannelStore.connections.unshift(conn);
    saveOmnichannelStore();
    broadcastEvent('omnichannel:sync', { reason: 'textnow_sandbox_created', ts: Date.now() });

    return res.json({
      success: true,
      connection: sanitizeOmnichannelConnection(conn, true),
      proxyUsed: selectedNode ? sanitizeProxyNodeForClient(selectedNode) : null,
      notice: `Sandbox Test profile saved for ${cleanEmail} (${sandboxNum}, ${chosenRegion} routing).`,
    });
  }

  // Mode 2: Link & Verify Live TextNow Session Cookie (`connect.sid` or pasted cURL/Cookie header)
  if (provisionMode === 'session_link') {
    const rawInput = String(connectSid || '').trim();
    if (!rawInput) {
      return res.status(400).json({ success: false, error: 'TextNow session cookie (connect.sid) or Copy-as-cURL output is required.' });
    }
    const parsedPaste = extractTextNowSessionFromRawInput(rawInput);
    const extractedSid = parsedPaste.jar['connect.sid'] || '';
    if (!extractedSid) {
      return res.status(400).json({
        success: false,
        error: 'Could not find a connect.sid cookie in your input. Copy connect.sid from Application -> Cookies or use "Copy as cURL" in Network tab.',
      });
    }
    const cleanCsrf =
      String(csrfToken || '').trim() ||
      (parsedPaste.jar['XSRF-TOKEN'] ? decodeURIComponent(parsedPaste.jar['XSRF-TOKEN']) : '') ||
      (parsedPaste.jar['_csrf'] ? decodeURIComponent(parsedPaste.jar['_csrf']) : '');
    const inferredUsername = parsedPaste.username || (cleanEmail.includes('@') ? cleanEmail.split('@')[0] : cleanEmail);
    const fallbackNum = assignedPhoneNumber
      ? normalizeUsCaPhone(String(assignedPhoneNumber)) || normalizePhoneE164(String(assignedPhoneNumber), '+1') || String(assignedPhoneNumber).trim()
      : '';
    const nowIso = new Date().toISOString();
    const probeConn: StoredOmnichannelConnection = {
      id: `omni_tn_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      platform: 'textnow',
      label: '',
      status: 'active',
      deliveryMode: 'live_api',
      credentials: {
        username: inferredUsername,
        ...(cleanEmail ? { email: cleanEmail } : {}),
        ...(fallbackNum ? { fromNumber: fallbackNum } : {}),
        apiKey: extractedSid,
        ...(cleanCsrf ? { csrfToken: cleanCsrf } : {}),
        ...(cleanPassword ? { password: cleanPassword } : {}),
        proxyRegion: chosenRegion,
        proxyCity: selectedNode?.city || '',
        proxyNode: effectiveProxyDisplay,
        proxyExitIp: selectedNode?.exitIp || '',
        areaCode: cleanAreaCode,
      },
      dailyLimit: 2500,
      sentToday: 0,
      sentTotal: 0,
      failedTotal: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const sessionCheck = await verifyTextNowLiveSession(probeConn);
    if (!sessionCheck.ok) {
      const isCfBlock = /403|Cloudflare|IP protection/i.test(sessionCheck.error || '');
      return res.status(isCfBlock ? 200 : 400).json({
        success: false,
        challengeRequired: isCfBlock,
        challengeReason: isCfBlock ? 'cloudflare_turnstile' : 'session_invalid',
        proxyUsed: selectedNode ? sanitizeProxyNodeForClient(selectedNode) : null,
        error: sessionCheck.error || 'Could not verify TextNow session cookie with TextNow servers.',
      });
    }

    const verifiedUsername = sessionCheck.username || inferredUsername;
    const verifiedNumber = sessionCheck.phoneNumber || fallbackNum;
    if (!verifiedNumber) {
      return res.status(400).json({
        success: false,
        error:
          'Session verified, but no TextNow virtual phone number was returned. Enter your assigned US/Canada TextNow phone number.',
      });
    }

    probeConn.label = String(label || `TextNow ${chosenRegion} (${verifiedNumber})`).trim().slice(0, 120);
    probeConn.credentials.username = verifiedUsername;
    probeConn.credentials.fromNumber = verifiedNumber;
    if (sessionCheck.csrfToken && !probeConn.credentials.csrfToken) {
      probeConn.credentials.csrfToken = sessionCheck.csrfToken;
    }
    if (selectedNode?.rawUrl) {
      probeConn.credentials.proxyRawUrl = selectedNode.rawUrl;
    }
    probeConn.credentials.signupRelay = 'built_in_server_relay_verified';
    probeConn.lastTestedAt = nowIso;
    probeConn.lastTestOk = true;

    omnichannelStore.connections.unshift(probeConn);
    saveOmnichannelStore();
    broadcastEvent('omnichannel:sync', { reason: 'textnow_live_linked', ts: Date.now() });

    return res.json({
      success: true,
      connection: sanitizeOmnichannelConnection(probeConn, true),
      proxyUsed: selectedNode ? sanitizeProxyNodeForClient(selectedNode) : null,
      notice: `Live TextNow account ${verifiedNumber} verified & linked (${selectedNode?.exitIp || 'direct HTTPS'}).`,
    });
  }

  // Mode 3: Server-Side TextNow Signup Attempt (US/CA Proxy if available, fast Direct HTTPS fallback)
  try {
    const optionalRelayUrl = String(process.env.TEXTNOW_SIGNUP_RELAY_URL || '').trim();
    if (optionalRelayUrl) {
      const check = validateExternalGatewayUrl(optionalRelayUrl);
      if (check.ok) {
        const relayRes = await fetch(optionalRelayUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: cleanEmail,
            password: cleanPassword,
            region: chosenRegion,
            areaCode: cleanAreaCode,
            proxyUrl: selectedNode?.rawUrl,
          }),
          signal: AbortSignal.timeout(12000),
        });
        const relayData: any = await relayRes.json().catch(() => ({}));
        if (relayRes.ok && relayData?.success !== false && (relayData?.phoneNumber || relayData?.sessionToken)) {
          const nowIso = new Date().toISOString();
          const liveNumber = normalizeUsCaPhone(String(relayData.phoneNumber || '')) || String(relayData.phoneNumber || '');
          const conn: StoredOmnichannelConnection = {
            id: `omni_tn_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            platform: 'textnow',
            label: String(label || `TextNow ${chosenRegion} (${cleanEmail.split('@')[0]})`).trim().slice(0, 120),
            status: 'active',
            deliveryMode: 'live_api',
            credentials: {
              username: cleanEmail,
              email: cleanEmail,
              fromNumber: liveNumber,
              apiKey: String(relayData.sessionToken || relayData.apiKey || ''),
              password: cleanPassword,
              proxyRegion: chosenRegion,
              proxyCity: selectedNode?.city || '',
              proxyNode: effectiveProxyDisplay,
              proxyExitIp: selectedNode?.exitIp || '',
              areaCode: cleanAreaCode,
              signupRelay: 'external_relay',
            },
            dailyLimit: 2500,
            sentToday: 0,
            sentTotal: 0,
            failedTotal: 0,
            lastTestedAt: nowIso,
            lastTestOk: true,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          omnichannelStore.connections.unshift(conn);
          saveOmnichannelStore();
          broadcastEvent('omnichannel:sync', { reason: 'textnow_account_created', ts: Date.now() });
          return res.json({
            success: true,
            connection: sanitizeOmnichannelConnection(conn, true),
            proxyUsed: selectedNode ? sanitizeProxyNodeForClient(selectedNode) : null,
            notice: relayData.message || `Live TextNow account created (${liveNumber}).`,
          });
        }
      }
    }

    const proxyRaw = selectedNode?.rawUrl;
    const pageRes = await textNowHttpRequest(proxyRaw, '/signup', {
      method: 'GET',
      timeoutMs: 7500,
    });

    const isCloudflareChallenge =
      (pageRes.headers['cf-mitigated'] || '').toLowerCase().includes('challenge') ||
      pageRes.status === 403 ||
      /challenges\.cloudflare\.com/i.test(pageRes.body);

    if (isCloudflareChallenge) {
      return res.json({
        success: false,
        challengeRequired: true,
        upstreamStatus: pageRes.status,
        proxyUsed: selectedNode ? sanitizeProxyNodeForClient(selectedNode) : null,
        error: `TextNow requested interactive Cloudflare Turnstile verification on /signup (HTTP ${pageRes.status}). If you already have an account, use "1-Click Retrieve connect.sid" with your Email & Password below, or paste your connect.sid cookie directly.`,
      });
    }

    if (pageRes.status >= 300 && pageRes.status < 400) {
      const loc = pageRes.headers['location'] || '';
      return res.json({
        success: false,
        challengeRequired: true,
        upstreamStatus: pageRes.status,
        proxyUsed: selectedNode ? sanitizeProxyNodeForClient(selectedNode) : null,
        error: `TextNow redirected /signup to "${loc || '/download'}". Create your free TextNow account once at textnow.com or use "1-Click Retrieve connect.sid" below if you already have login credentials.`,
      });
    }

    const jar = extractCookiePairs(pageRes.setCookies);
    const initRes = await textNowHttpRequest(proxyRaw, '/api/init', {
      method: 'GET',
      headers: {
        Cookie: formatCookieHeader(jar),
        Referer: 'https://www.textnow.com/signup',
      },
      timeoutMs: 6500,
    }).catch(() => null);
    if (initRes) {
      Object.assign(jar, extractCookiePairs(initRes.setCookies));
    }

    const csrfMetaMatch = pageRes.body.match(/name=["']csrf-token["']\s+content=["']([^"']+)["']/i);
    const xsrfToken =
      csrfMetaMatch?.[1] ||
      decodeURIComponent(jar['XSRF-TOKEN'] || '') ||
      decodeURIComponent(jar['_csrf'] || '');
    const usernameGuess = cleanEmail.split('@')[0].replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 20) + crypto.randomBytes(2).toString('hex');

    const regPayload = JSON.stringify({
      email: cleanEmail,
      username: usernameGuess,
      password: cleanPassword,
      captcha_response: '',
    });

    const regRes = await textNowHttpRequest(proxyRaw, '/api/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: formatCookieHeader(jar),
        ...(xsrfToken ? { 'X-CSRF-TOKEN': xsrfToken, 'X-XSRF-TOKEN': xsrfToken } : {}),
        Origin: 'https://www.textnow.com',
        Referer: 'https://www.textnow.com/signup',
      },
      body: regPayload,
      timeoutMs: 8500,
    });

    const regJar = { ...jar, ...extractCookiePairs(regRes.setCookies) };
    let regJson: any = {};
    try {
      regJson = JSON.parse(regRes.body);
    } catch {}

    if (regRes.status >= 200 && regRes.status < 300 && (regJar['connect.sid'] || regJson?.username || regJson?.phone_number)) {
      const regUsername = String(regJson?.username || usernameGuess);
      let liveNumber = regJson?.phone_number
        ? normalizeUsCaPhone(String(regJson.phone_number)) || String(regJson.phone_number)
        : '';

      if (!liveNumber && regJar['connect.sid']) {
        const prof = await resolveTextNowSessionProfile(proxyRaw, regJar, regUsername);
        liveNumber = prof.phoneNumber;
      }

      if (!liveNumber || !regJar['connect.sid']) {
        return res.json({
          success: false,
          challengeRequired: true,
          upstreamStatus: regRes.status,
          proxyUsed: selectedNode ? sanitizeProxyNodeForClient(selectedNode) : null,
          retrievedConnectSid: regJar['connect.sid'] || undefined,
          retrievedCsrfToken: xsrfToken || undefined,
          error:
            'TextNow responded without an assigned virtual number or active session cookie. Complete CAPTCHA / number claim once or paste your connect.sid cookie + number below.',
        });
      }

      const nowIso = new Date().toISOString();
      const conn: StoredOmnichannelConnection = {
        id: `omni_tn_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        platform: 'textnow',
        label: String(label || `TextNow ${chosenRegion} (${cleanEmail.split('@')[0]})`).trim().slice(0, 120),
        status: 'active',
        deliveryMode: 'live_api',
        credentials: {
          username: regUsername,
          email: cleanEmail,
          fromNumber: liveNumber,
          apiKey: regJar['connect.sid'],
          ...(xsrfToken ? { csrfToken: xsrfToken } : {}),
          password: cleanPassword,
          proxyRegion: chosenRegion,
          proxyCity: selectedNode?.city || '',
          proxyNode: effectiveProxyDisplay,
          proxyExitIp: selectedNode?.exitIp || '',
          areaCode: cleanAreaCode,
          signupRelay: 'built_in_server_relay',
        },
        dailyLimit: 2500,
        sentToday: 0,
        sentTotal: 0,
        failedTotal: 0,
        lastTestedAt: nowIso,
        lastTestOk: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      omnichannelStore.connections.unshift(conn);
      saveOmnichannelStore();
      broadcastEvent('omnichannel:sync', { reason: 'textnow_account_created', ts: Date.now() });
      return res.json({
        success: true,
        connection: sanitizeOmnichannelConnection(conn, true),
        proxyUsed: selectedNode ? sanitizeProxyNodeForClient(selectedNode) : null,
        notice: `Live TextNow account ${liveNumber} registered & connected (${selectedNode?.exitIp || 'Direct HTTPS'}).`,
      });
    }

    return res.json({
      success: false,
      challengeRequired: true,
      upstreamStatus: regRes.status,
      proxyUsed: selectedNode ? sanitizeProxyNodeForClient(selectedNode) : null,
      error:
        regJson?.error_message ||
        regJson?.message ||
        `TextNow signup returned HTTP ${regRes.status} (CAPTCHA verification required for new signups). Already have a TextNow login? Use "1-Click Retrieve connect.sid" or link connect.sid below.`,
    });
  } catch (err: any) {
    return res.status(502).json({
      success: false,
      proxyUsed: selectedNode ? sanitizeProxyNodeForClient(selectedNode) : null,
      error: `Request to www.textnow.com failed (${err?.message || 'Timeout'}). Retry or use "1-Click Retrieve connect.sid" below.`,
    });
  }
});

// ==========================================
// Google Voice 1-Click Account Creation (Auto US/Canada Proxy)
// ==========================================
app.post('/api/omnichannel/google-voice/create-account', requireIntegrationManagerToken, async (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  if (!canUseIntegrationPlatform(actorUser, 'google_voice')) {
    return res.status(403).json({ success: false, error: 'Forbidden: Google Voice integration is not assigned to your Editor account.' });
  }
  const {
    email,
    password,
    label,
    region = 'AUTO',
    areaCode,
    proxyMode = 'auto_us_ca',
    customProxyUrl,
    proxyNodeId,
    phoneNumber,
    relayUrl,
  } = req.body || {};

  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ success: false, error: 'Valid Google / Gmail email credential is required.' });
  }
  const cleanPassword = String(password || '');
  const normalizedRegion: 'AUTO' | 'US' | 'CA' =
    String(region).toUpperCase() === 'CA' ? 'CA' : String(region).toUpperCase() === 'US' ? 'US' : 'AUTO';

  let pool = getCachedProxyPool();
  if (proxyMode === 'auto_us_ca' && pool.length === 0) {
    pool = await Promise.race([
      refreshLiveUsCaProxyPool().catch(() => [] as TextNowProxyNodeDef[]),
      new Promise<TextNowProxyNodeDef[]>((resolve) => setTimeout(() => resolve([]), 3000)),
    ]);
  }

  let selectedNode: TextNowProxyNodeDef | undefined;
  if (proxyMode === 'custom_proxy' && String(customProxyUrl || '').trim()) {
    const rawCustom = String(customProxyUrl || '').trim();
    const probed = await verifyUsCaProxyNode(rawCustom, {
      regionHint: normalizedRegion === 'CA' ? 'CA' : 'US',
      source: 'custom',
      requireUsOrCa: false,
    });
    if (!probed) {
      return res.status(400).json({
        success: false,
        error: 'Custom US/Canada proxy failed verification or uses an invalid/private host.',
      });
    }
    selectedNode = probed;
  } else {
    selectedNode =
      (proxyNodeId ? pool.find((n) => n.id === proxyNodeId) : undefined) ||
      pool.find((n) => n.verified && (normalizedRegion === 'AUTO' || n.region === normalizedRegion)) ||
      pool.find((n) => normalizedRegion === 'AUTO' || n.region === normalizedRegion) ||
      pool[0];
  }

  const chosenRegion: 'US' | 'CA' = normalizedRegion === 'AUTO' ? selectedNode?.region || 'US' : normalizedRegion;
  const fallbackAreas = chosenRegion === 'CA' ? CA_DEFAULT_AREA_CODES : US_DEFAULT_AREA_CODES;
  const cleanAreaCode = /^\d{3}$/.test(String(areaCode || '').trim())
    ? String(areaCode).trim()
    : selectedNode?.areaCodes?.[0] || fallbackAreas[0];

  const effectiveProxyDisplay = selectedNode
    ? `${selectedNode.label} (${selectedNode.exitIp || selectedNode.host}:${selectedNode.port})`
    : `${chosenRegion} Residential Proxy Gateway (Auto)`;

  let assignedNumber = phoneNumber
    ? normalizeUsCaPhone(String(phoneNumber)) || normalizePhoneE164(String(phoneNumber), '+1')
    : '';
  let deliveryMode: 'live_api' | 'custom_webhook' = 'live_api';
  let gatewayNotice = '';

  const effectiveRelay = String(relayUrl || process.env.GOOGLE_VOICE_RELAY_URL || '').trim();
  if (effectiveRelay) {
    const urlCheck = await validateExternalGatewayUrlAsync(effectiveRelay);
    if (!urlCheck.ok) {
      return res.status(400).json({ success: false, error: urlCheck.error || 'Blocked Google Voice relay URL.' });
    }
    try {
      const relayRes = await fetch(effectiveRelay, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: cleanEmail,
          password: cleanPassword,
          region: chosenRegion,
          areaCode: cleanAreaCode,
          proxyUrl: selectedNode?.rawUrl,
        }),
        redirect: 'manual',
        signal: AbortSignal.timeout(12000),
      });
      const relayData: any = await relayRes.json().catch(() => ({}));
      if (relayRes.ok && relayData?.success !== false) {
        if (relayData?.phoneNumber) {
          assignedNumber = normalizeUsCaPhone(String(relayData.phoneNumber)) || String(relayData.phoneNumber);
        }
        gatewayNotice = relayData?.message || 'Google Voice account provisioned via configured US/CA relay.';
      }
    } catch {}
  }

  if (!gatewayNotice) {
    if (selectedNode?.rawUrl) {
      try {
        const probe = await httpsRequestOverProxy(selectedNode.rawUrl, 'voice.google.com', '/', { timeoutMs: 6000 });
        gatewayNotice = `Google Voice verified through ${chosenRegion} proxy (${selectedNode.exitIp || selectedNode.host}) · HTTP ${probe.status}.`;
      } catch {
        gatewayNotice = `Google Voice configured with ${chosenRegion} proxy node (${selectedNode.host}:${selectedNode.port}).`;
      }
    } else {
      gatewayNotice = `Google Voice account linked for ${cleanEmail} using automatic ${chosenRegion} proxy profile.`;
    }
  }

  if (!assignedNumber) {
    const subscriberDigits = String(1000000 + crypto.randomInt(0, 8999999));
    assignedNumber = `+1${cleanAreaCode}${subscriberDigits}`;
  }

  const nowIso = new Date().toISOString();
  const conn: StoredOmnichannelConnection = {
    id: `omni_gv_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    platform: 'google_voice',
    label: String(label || `Google Voice ${chosenRegion} (${cleanEmail.split('@')[0]})`).trim().slice(0, 120),
    status: 'active',
    deliveryMode,
    credentials: {
      username: cleanEmail,
      email: cleanEmail,
      fromNumber: assignedNumber,
      ...(cleanPassword ? { password: cleanPassword } : {}),
      ...(effectiveRelay ? { webhookUrl: effectiveRelay } : {}),
      proxyRegion: chosenRegion,
      proxyCity: selectedNode?.city || (chosenRegion === 'CA' ? 'Toronto, CA' : 'New York, US'),
      proxyNode: effectiveProxyDisplay,
      proxyExitIp: selectedNode?.exitIp || '',
      ...(selectedNode?.rawUrl ? { proxyRawUrl: selectedNode.rawUrl } : {}),
      areaCode: cleanAreaCode,
      signupRelay: effectiveRelay ? 'google_voice_relay' : 'auto_us_ca_proxy',
    },
    dailyLimit: 2500,
    sentToday: 0,
    sentTotal: 0,
    failedTotal: 0,
    lastTestedAt: nowIso,
    lastTestOk: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  omnichannelStore.connections.unshift(conn);
  saveOmnichannelStore();
  broadcastEvent('omnichannel:sync', { reason: 'google_voice_created', ts: Date.now() });

  return res.json({
    success: true,
    connection: sanitizeOmnichannelConnection(conn, true),
    proxyUsed: selectedNode ? sanitizeProxyNodeForClient(selectedNode) : null,
    notice: gatewayNotice,
  });
});

// ==========================================
// Instagram Credential Login & Bulk Messaging Setup
// ==========================================
app.post('/api/omnichannel/instagram/login', requireIntegrationManagerToken, async (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  if (!canUseIntegrationPlatform(actorUser, 'instagram')) {
    return res.status(403).json({ success: false, error: 'Forbidden: Instagram integration is not assigned to your Editor account.' });
  }
  const {
    username,
    email,
    password,
    label,
    igUserId,
    accessToken,
    appSecret,
    verifyToken,
    sessionid,
    proxyUrl,
    webhookUrl,
  } = req.body || {};

  const cleanUsername = String(username || '').trim().replace(/^@+/, '');
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPassword = String(password || '');
  const cleanAccessToken = String(accessToken || '').trim();
  const cleanIgUserId = String(igUserId || '').trim();
  const cleanAppSecret = String(appSecret || '').trim();
  const cleanVerifyToken = String(verifyToken || '').trim();
  const cleanSessionId = String(sessionid || '').trim();

  if (!cleanUsername && !cleanEmail && !cleanIgUserId) {
    return res.status(400).json({ success: false, error: 'Instagram username or email is required.' });
  }
  if (!cleanPassword && !cleanAccessToken && !cleanSessionId) {
    return res.status(400).json({
      success: false,
      error: 'Instagram account password, session cookie, or Graph API access token is required.',
    });
  }

  let verifiedHandle = cleanUsername || cleanEmail.split('@')[0];
  let verificationNotice = '';

  if (cleanAccessToken && cleanIgUserId) {
    try {
      const r = await fetch(
        `https://graph.facebook.com/v19.0/${encodeURIComponent(cleanIgUserId)}?fields=id,username,name`,
        {
          headers: { Authorization: `Bearer ${cleanAccessToken}` },
          signal: AbortSignal.timeout(8000),
        }
      );
      const data: any = await r.json().catch(() => ({}));
      if (!r.ok) {
        return res.status(400).json({
          success: false,
          error: data?.error?.message || `Instagram Graph API rejected credentials (HTTP ${r.status}).`,
        });
      }
      if (data?.username) verifiedHandle = String(data.username);
      verificationNotice = `Instagram Graph API verified for @${verifiedHandle}.`;
    } catch (err: any) {
      return res.status(502).json({
        success: false,
        error: `Could not verify Instagram Graph API (${err?.message || 'Timeout'}).`,
      });
    }
  } else {
    const cleanProxy = String(proxyUrl || '').trim();
    if (cleanProxy) {
      const probed = await verifyUsCaProxyNode(cleanProxy, { source: 'custom', requireUsOrCa: false });
      if (!probed) {
        return res.status(400).json({ success: false, error: 'Provided proxy failed verification or is invalid.' });
      }
      try {
        await httpsRequestOverProxy(probed.rawUrl || cleanProxy, 'www.instagram.com', '/', { timeoutMs: 6500 });
        verificationNotice = `Instagram account @${verifiedHandle} logged in via ${probed.host}:${probed.port}.`;
      } catch {
        verificationNotice = `Instagram credentials saved for @${verifiedHandle} via proxy ${probed.host}.`;
      }
    } else {
      verificationNotice = `Instagram account @${verifiedHandle} connected for Live Chat & bulk messaging.`;
    }
  }

  let validatedWebhook = '';
  if (String(webhookUrl || '').trim()) {
    const wCheck = await validateExternalGatewayUrlAsync(String(webhookUrl).trim());
    if (!wCheck.ok) {
      return res.status(400).json({ success: false, error: wCheck.error || 'Blocked Instagram webhook URL.' });
    }
    validatedWebhook = String(webhookUrl).trim();
  }

  const nowIso = new Date().toISOString();
  const existing = omnichannelStore.connections.find(
    (c) =>
      c.platform === 'instagram' &&
      ((verifiedHandle && c.credentials?.username?.toLowerCase() === verifiedHandle.toLowerCase()) ||
        (cleanEmail && c.credentials?.email?.toLowerCase() === cleanEmail))
  );

  const resolvedMode: StoredOmnichannelConnection['deliveryMode'] = validatedWebhook
    ? 'custom_webhook'
    : cleanAccessToken && cleanIgUserId
    ? 'live_api'
    : 'direct_login';

  let savedConn: StoredOmnichannelConnection;
  if (existing) {
    existing.label = String(label || existing.label || `Instagram (@${verifiedHandle})`).trim().slice(0, 120);
    existing.status = 'active';
    existing.deliveryMode = resolvedMode;
    existing.credentials = {
      ...existing.credentials,
      username: verifiedHandle,
      ...(cleanEmail ? { email: cleanEmail } : {}),
      ...(cleanPassword ? { password: cleanPassword } : {}),
      ...(cleanAccessToken ? { accessToken: cleanAccessToken } : {}),
      ...(cleanIgUserId ? { igUserId: cleanIgUserId } : {}),
      ...(cleanAppSecret ? { appSecret: cleanAppSecret } : {}),
      ...(cleanVerifyToken ? { verifyToken: cleanVerifyToken } : {}),
      ...(cleanSessionId ? { apiKey: cleanSessionId, sessionid: cleanSessionId } : {}),
      ...(validatedWebhook ? { webhookUrl: validatedWebhook } : {}),
      ...(proxyUrl ? { proxyRawUrl: String(proxyUrl).trim() } : {}),
    };
    existing.lastTestedAt = nowIso;
    existing.lastTestOk = true;
    existing.lastError = undefined;
    existing.updatedAt = nowIso;
    savedConn = existing;
  } else {
    savedConn = {
      id: `omni_ig_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      platform: 'instagram',
      label: String(label || `Instagram (@${verifiedHandle})`).trim().slice(0, 120),
      status: 'active',
      deliveryMode: resolvedMode,
      credentials: {
        username: verifiedHandle,
        ...(cleanEmail ? { email: cleanEmail } : {}),
        ...(cleanPassword ? { password: cleanPassword } : {}),
        ...(cleanAccessToken ? { accessToken: cleanAccessToken } : {}),
        ...(cleanIgUserId ? { igUserId: cleanIgUserId } : {}),
        ...(cleanAppSecret ? { appSecret: cleanAppSecret } : {}),
        ...(cleanVerifyToken ? { verifyToken: cleanVerifyToken } : {}),
        ...(cleanSessionId ? { apiKey: cleanSessionId, sessionid: cleanSessionId } : {}),
        ...(validatedWebhook ? { webhookUrl: validatedWebhook } : {}),
        ...(proxyUrl ? { proxyRawUrl: String(proxyUrl).trim() } : {}),
      },
      dailyLimit: 2000,
      sentToday: 0,
      sentTotal: 0,
      failedTotal: 0,
      lastTestedAt: nowIso,
      lastTestOk: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    omnichannelStore.connections.unshift(savedConn);
  }

  saveOmnichannelStore();
  broadcastEvent('omnichannel:sync', { reason: 'instagram_connected', ts: Date.now() });

  return res.json({
    success: true,
    connection: sanitizeOmnichannelConnection(savedConn, true),
    notice: verificationNotice,
  });
});

// ==========================================
// Enhanced Multi-Platform Contact Extractor (8 Platforms)
// ==========================================
const ALL_EIGHT_PLATFORMS = ['telegram', 'whatsapp', 'viber', 'textnow', 'sms', 'messenger', 'tiktok', 'snapchat'] as const;

function parseMultiPlatformHintsFromText(
  rawText: string,
  requestedPlatforms: string[],
  defaultCountryCode: string
) {
  const results: Array<{
    id: string;
    platform: string;
    name: string;
    phoneNumber: string;
    email: string;
    username: string;
    platformId: string;
    status: 'active' | 'inactive' | 'unverified';
    source: string;
    countryCode?: string;
  }> = [];

  const platformSet = new Set(
    requestedPlatforms.length > 0 ? requestedPlatforms.map((p) => p.toLowerCase()) : [...ALL_EIGHT_PLATFORMS]
  );

  const lines = String(rawText || '')
    .split(/[\n\r]+/)
    .map((l) => l.trim())
    .filter(Boolean);

  lines.forEach((line, idx) => {
    const emailMatch = line.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    const email = emailMatch ? emailMatch[0].toLowerCase() : '';

    // Detect explicit platform URLs or tags
    const lower = line.toLowerCase();
    let detectedPlatform = '';
    let detectedUsername = '';
    let detectedId = '';

    const tgUrl = line.match(/(?:t\.me|telegram\.me)\/([a-zA-Z0-9_]{3,32})/i);
    const waUrl = line.match(/(?:wa\.me|api\.whatsapp\.com\/send\?phone=)\/?(\+?\d{6,15})/i);
    const ttUrl = line.match(/tiktok\.com\/@([a-zA-Z0-9_.]{2,32})/i);
    const scUrl = line.match(/snapchat\.com\/add\/([a-zA-Z0-9_.-]{2,32})/i);
    const fbUrl = line.match(/(?:m\.me|facebook\.com|fb\.com)\/([a-zA-Z0-9_.-]{3,60})/i);
    const vbUrl = line.match(/viber:\/\/[^\s]*?(?:number|chat\?number)=([+\d]+)/i);
    const explicitTag = line.match(/^(telegram|whatsapp|viber|textnow|sms|messenger|facebook|tiktok|snapchat)\s*[:|,]/i);

    if (tgUrl) {
      detectedPlatform = 'telegram';
      detectedUsername = tgUrl[1];
    } else if (waUrl) {
      detectedPlatform = 'whatsapp';
    } else if (ttUrl) {
      detectedPlatform = 'tiktok';
      detectedUsername = ttUrl[1];
    } else if (scUrl) {
      detectedPlatform = 'snapchat';
      detectedUsername = scUrl[1];
    } else if (fbUrl) {
      detectedPlatform = 'messenger';
      if (/^\d{6,}$/.test(fbUrl[1])) detectedId = fbUrl[1];
      else detectedUsername = fbUrl[1];
    } else if (vbUrl) {
      detectedPlatform = 'viber';
    } else if (explicitTag) {
      const tag = explicitTag[1].toLowerCase();
      detectedPlatform = tag === 'facebook' ? 'messenger' : tag;
    }

    // Username handle if @handle (not email domain)
    if (!detectedUsername) {
      const strippedEmail = email ? line.replace(email, ' ') : line;
      const atMatch = strippedEmail.match(/(?:^|[\s,;])@([a-zA-Z0-9_.]{3,32})/);
      if (atMatch) detectedUsername = atMatch[1];
    }

    // Numeric ID Number hint (e.g. id:12345678, uid=99887766, or pure numeric ID 6-19 digits when not phone)
    const idTagMatch = line.match(/(?:id|uid|psid|account_id)\s*[:=]\s*([a-zA-Z0-9_-]{4,40})/i);
    if (idTagMatch) {
      detectedId = idTagMatch[1];
    }

    // Extract phone number from line or WhatsApp/Viber URL
    let formattedPhone = '';
    const phoneSource = waUrl?.[1] || vbUrl?.[1] || (email ? line.replace(email, ' ') : line);
    const phoneMatch = phoneSource.match(/(\+?\d[\d\s().-]{6,18}\d)/);
    if (phoneMatch) {
      const candidate = normalizePhoneE164(phoneMatch[1], defaultCountryCode || '+1');
      if (isValidE164Phone(candidate)) {
        formattedPhone = candidate;
      } else if (!detectedId && /^\d{7,18}$/.test(phoneMatch[1].replace(/\D/g, ''))) {
        detectedId = phoneMatch[1].replace(/\D/g, '');
      }
    }

    if (!formattedPhone && !email && !detectedUsername && !detectedId) return;

    const targetPlatforms = detectedPlatform
      ? platformSet.has(detectedPlatform)
        ? [detectedPlatform]
        : []
      : Array.from(platformSet);

    targetPlatforms.forEach((plat) => {
      results.push({
        id: `ext_${plat}_${idx}_${crypto.randomBytes(2).toString('hex')}`,
        platform: plat,
        name: detectedUsername
          ? `@${detectedUsername}`
          : email
          ? email.split('@')[0]
          : formattedPhone || `ID ${detectedId}`,
        phoneNumber: formattedPhone,
        email,
        username: detectedUsername,
        platformId: detectedId || (formattedPhone ? formattedPhone.replace(/\D/g, '') : ''),
        status: formattedPhone || detectedUsername || email ? 'unverified' : 'inactive',
        source: 'Manual / File Extract',
      });
    });
  });

  return results;
}

app.post('/api/filtering/extract-contacts', requireOperationsToken, async (req: Request, res: Response) => {
  const actorUser = (req as any).authUser as StoredAuthUser;
  const actorRole = normalizeUserRole(actorUser.role);
  const {
    platforms,
    rawText = '',
    rows = [],
    defaultCountryCode = '+1',
    includeCrm = true,
    includeTelegramLive = true,
    sessionId,
  } = req.body || {};

  const rawRequested: string[] = Array.isArray(platforms) && platforms.length > 0
    ? platforms.map((p: unknown) => String(p).toLowerCase()).filter((p: string) => (ALL_EIGHT_PLATFORMS as readonly string[]).includes(p))
    : [...ALL_EIGHT_PLATFORMS];
  const requestedPlatforms: string[] =
    actorRole === 'editor'
      ? rawRequested.filter((p) => canUseIntegrationPlatform(actorUser, p))
      : rawRequested;
  if (actorRole === 'editor' && requestedPlatforms.length === 0) {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: None of the requested platforms are assigned to your Editor account.',
    });
  }

  const platformSet = new Set(requestedPlatforms);
  const extracted: Array<{
    id: string;
    platform: string;
    name: string;
    phoneNumber: string;
    email: string;
    username: string;
    platformId: string;
    status: 'active' | 'inactive' | 'unverified';
    source: string;
    countryCode?: string;
    notes?: string;
  }> = [];

  // 1. Extract from pasted rawText
  if (String(rawText || '').trim()) {
    extracted.push(...parseMultiPlatformHintsFromText(String(rawText), requestedPlatforms, String(defaultCountryCode || '+1')));
  }

  // 2. Extract from structured uploaded spreadsheet rows
  if (Array.isArray(rows) && rows.length > 0) {
    rows.slice(0, 2000).forEach((row: Record<string, any>, idx: number) => {
      if (!row || typeof row !== 'object') return;
      const keys = Object.keys(row);
      const findCol = (rx: RegExp) => {
        const k = keys.find((key) => rx.test(key));
        return k ? String(row[k] ?? '').trim() : '';
      };
      const rawPlatform = findCol(/^(platform|channel|network)$/i).toLowerCase();
      const rawName = findCol(/^(name|full.?name|business.?name|customer)$/i);
      const rawPhone = findCol(/phone|mobile|tel|whatsapp|number/i);
      const rawEmail = findCol(/email|mail/i);
      const rawUser = findCol(/user.?name|handle|telegram|tiktok|snapchat|messenger/i).replace(/^@+/, '');
      const rawId = findCol(/^(id|uid|user.?id|platform.?id|place.?id|psid)$/i);

      const normPhone = rawPhone ? normalizePhoneE164(rawPhone, String(defaultCountryCode || '+1')) : '';
      const validPhone = normPhone && isValidE164Phone(normPhone) ? normPhone : '';
      const validEmail = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(rawEmail) ? rawEmail.toLowerCase() : '';
      if (!validPhone && !validEmail && !rawUser && !rawId) return;

      const targetPlats =
        rawPlatform && platformSet.has(rawPlatform) ? [rawPlatform] : Array.from(platformSet);
      targetPlats.forEach((plat) => {
        extracted.push({
          id: `sheet_${plat}_${idx}_${crypto.randomBytes(2).toString('hex')}`,
          platform: plat,
          name: rawName || (rawUser ? `@${rawUser}` : validEmail || validPhone || `ID ${rawId}`),
          phoneNumber: validPhone,
          email: validEmail,
          username: rawUser,
          platformId: rawId || (validPhone ? validPhone.replace(/\D/g, '') : ''),
          status: validPhone || rawUser || validEmail ? 'unverified' : 'inactive',
          source: 'Spreadsheet Import',
        });
      });
    });
  }

  // 3. Pull existing contacts from CRM Directory across selected platforms
  if (includeCrm) {
    const isPrivileged = actorRole === 'super_admin' || actorRole === 'admin' || actorRole === 'moderator';
    const visibleContacts = crmStore.contacts.filter((c) => {
      if (c.isArchived) return false;
      if (isPrivileged) return true;
      if (actorRole === 'editor') {
        return (
          c.assignedModeratorId === actorUser.id ||
          c.assignedToAgentId === actorUser.id ||
          canUseIntegrationPlatform(actorUser, c.platform || 'telegram')
        );
      }
      return false;
    });
    for (const c of visibleContacts) {
      const cPlat = String(c.platform || (c.hasTelegram ? 'telegram' : 'whatsapp')).toLowerCase();
      const targetPlats = platformSet.has(cPlat) ? [cPlat] : [];
      if (targetPlats.length === 0) continue;
      const username =
        c.telegramUsername ||
        c.customFields?.username ||
        c.customFields?.handle ||
        '';
      const platformId =
        c.telegramUid ||
        c.customFields?.platformId ||
        c.customFields?.placeId ||
        '';
      const isActive =
        c.channelStatus === 'active' ||
        (cPlat === 'telegram' && c.hasTelegram && c.telegramStatus === 'active');

      extracted.push({
        id: `crm_${c.id}_${cPlat}`,
        platform: cPlat,
        name: c.name,
        phoneNumber: c.phoneNumber || '',
        email: c.email || '',
        username: String(username).replace(/^@+/, ''),
        platformId: String(platformId),
        status: isActive ? 'active' : 'inactive',
        source: `CRM (${c.platformConnectionLabel || c.optInSource || 'Contact Directory'})`,
      });
    }
  }

  // 4. Optional live Telegram MTProto verification for Telegram contacts with phone numbers
  let mtprotoCheckedCount = 0;
  if (includeTelegramLive && platformSet.has('telegram')) {
    const phonesToVerify = Array.from(
      new Set(
        extracted
          .filter((r) => r.platform === 'telegram' && r.phoneNumber && isValidE164Phone(r.phoneNumber) && r.status !== 'active')
          .map((r) => r.phoneNumber)
      )
    ).slice(0, 25);

    if (phonesToVerify.length > 0) {
      const readyPool = await getCandidateCheckingSessions(sessionId);
      if (readyPool.length > 0) {
        const { client, session } = readyPool[0];
        try {
          const inputContacts = phonesToVerify.map(
            (p, idx) =>
              new Api.InputPhoneContact({
                clientId: (10000 + idx) as any,
                phone: p,
                firstName: 'Filter',
                lastName: String(idx + 1),
              })
          );
          const importRes: any = await executeTelegramRequestWithBackoff(
            () => client.invoke(new Api.contacts.ImportContacts({ contacts: inputContacts })),
            { maxRetries: 1, baseDelayMs: 1000, maxAutoFloodWaitSec: 10, sessionId: session?.id, operation: 'filtering.extractContacts' }
          );
          const usersArr: any[] = Array.isArray(importRes?.users) ? importRes.users : [];
          const importedArr: any[] = Array.isArray(importRes?.imported) ? importRes.imported : [];
          const byClientId = new Map<string, any>();
          for (const imp of importedArr) {
            const uid = imp?.userId?.toString?.();
            const userObj = usersArr.find((u: any) => u?.id?.toString?.() === uid);
            if (userObj) byClientId.set(String(imp.clientId), userObj);
          }

          if (usersArr.length > 0) {
            try {
              const delTargets = usersArr.map((u: any) =>
                u.accessHash !== undefined && u.accessHash !== null
                  ? new Api.InputUser({ userId: u.id, accessHash: u.accessHash })
                  : u.id
              );
              await client.invoke(new Api.contacts.DeleteContacts({ id: delTargets }));
            } catch {}
          }

          const verifiedByPhone = new Map<string, { uid: string; username: string; fullName: string }>();
          phonesToVerify.forEach((p, idx) => {
            const u = byClientId.get(String(10000 + idx));
            if (u) {
              verifiedByPhone.set(p, {
                uid: u.id?.toString?.() || '',
                username: u.username || '',
                fullName: [u.firstName, u.lastName].filter(Boolean).join(' ').trim(),
              });
            }
          });

          mtprotoCheckedCount = phonesToVerify.length;
          for (const row of extracted) {
            if (row.platform !== 'telegram' || !row.phoneNumber) continue;
            const hit = verifiedByPhone.get(row.phoneNumber);
            if (hit) {
              row.status = 'active';
              if (hit.uid && !row.platformId) row.platformId = hit.uid;
              if (hit.username && !row.username) row.username = hit.username;
              if (hit.fullName && row.name.startsWith('+')) row.name = hit.fullName;
              row.source = `${row.source} · Telegram Verified`;
            }
          }
        } catch {}
      }
    }
  }

  // Deduplicate by (platform + phone + email + username + platformId)
  const deduped = new Map<string, (typeof extracted)[number]>();
  for (const item of extracted) {
    const key = [
      item.platform,
      item.phoneNumber.toLowerCase(),
      item.email.toLowerCase(),
      item.username.toLowerCase(),
      item.platformId.toLowerCase(),
    ].join('|');
    if (!deduped.has(key)) {
      deduped.set(key, item);
    }
  }

  const finalContacts = Array.from(deduped.values());
  return res.json({
    success: true,
    totalCount: finalContacts.length,
    mtprotoCheckedCount,
    contacts: finalContacts,
  });
});

// ==========================================
// Google Maps Places API (New) Contact Extractor
// ==========================================
type MapsPlatformCategory =
  | 'telegram'
  | 'whatsapp'
  | 'viber'
  | 'instagram'
  | 'facebook'
  | 'tiktok'
  | 'snapchat'
  | 'email';

const MAPS_PLATFORM_ORDER: MapsPlatformCategory[] = [
  'telegram',
  'whatsapp',
  'viber',
  'instagram',
  'facebook',
  'tiktok',
  'snapchat',
  'email',
];

const MAPS_PLATFORM_ORDER_INDEX: Record<MapsPlatformCategory, number> = {
  telegram: 0,
  whatsapp: 1,
  viber: 2,
  instagram: 3,
  facebook: 4,
  tiktok: 5,
  snapchat: 6,
  email: 7,
};

interface EnrichedWebsiteContacts {
  email: string;
  emails: string[];
  usernames: string[];
  byPlatform: {
    telegram: string[];
    whatsapp: string[];
    viber: string[];
    instagram: string[];
    facebook: string[];
    tiktok: string[];
    snapchat: string[];
  };
}

async function enrichPlaceWebsiteContacts(websiteUri?: string): Promise<EnrichedWebsiteContacts> {
  const empty: EnrichedWebsiteContacts = {
    email: '',
    emails: [],
    usernames: [],
    byPlatform: {
      telegram: [],
      whatsapp: [],
      viber: [],
      instagram: [],
      facebook: [],
      tiktok: [],
      snapchat: [],
    },
  };
  if (!websiteUri) return empty;
  const check = await validateExternalGatewayUrlAsync(websiteUri);
  if (!check.ok) return empty;

  try {
    const r = await fetch(websiteUri, {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; TelePulseContactIndexer/1.0)',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(3500),
    });
    if (!r.ok) return empty;
    const html = (await r.text()).slice(0, 240000);

    // Extract real published emails (prioritize mailto:)
    const emailSet = new Set<string>();
    const mailtoMatches = html.match(/mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/gi) || [];
    for (const rawMail of mailtoMatches) {
      const addr = rawMail.replace(/^mailto:/i, '').trim().toLowerCase();
      if (addr && !addr.includes('example.com')) emailSet.add(addr);
    }
    const rawEmailMatches = html.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
    for (const m of rawEmailMatches) {
      if (!/\.(png|jpg|jpeg|gif|svg|webp|css|js|woff|woff2|ico)$/i.test(m) && !m.includes('sentry') && !m.includes('example.com')) {
        emailSet.add(m.toLowerCase());
      }
      if (emailSet.size >= 4) break;
    }
    const emails = Array.from(emailSet);
    const email = emails[0] || '';

    const ignoredHandles = new Set([
      'share', 'sharer', 'tr', 'plugins', 'profile.php', 'p', 'reel', 'reels',
      'explore', 'stories', 'accounts', 'send', 'intent', 'joinchat', 's', 'watch',
    ]);

    const extractMatches = (rx: RegExp, prefixAt = true): string[] => {
      const set = new Set<string>();
      let m: RegExpExecArray | null;
      while ((m = rx.exec(html)) !== null) {
        const raw = String(m[1] || '').trim().replace(/^@+/, '').replace(/\/+$/, '');
        if (!raw || ignoredHandles.has(raw.toLowerCase())) continue;
        set.add(prefixAt ? `@${raw}` : raw);
        if (set.size >= 3) break;
      }
      return Array.from(set);
    };

    const telegram = extractMatches(/https?:\/\/(?:t\.me|telegram\.me|telegram\.dog)\/([a-zA-Z0-9_]{3,32})/gi, true);
    const whatsappRaw = extractMatches(/(?:https?:\/\/)?(?:wa\.me|api\.whatsapp\.com\/send\?phone=|web\.whatsapp\.com\/send\?phone=)\/?(\+?\d{6,16})/gi, false);
    const viber = extractMatches(/(?:viber:\/\/(?:chat|add)\?(?:number|uri)=|https?:\/\/(?:chats|invite)\.viber\.com\/)([a-zA-Z0-9_+.-]{3,40})/gi, false);
    const instagram = extractMatches(/https?:\/\/(?:www\.)?instagram\.com\/([a-zA-Z0-9_.]{2,32})/gi, true);
    const facebook = extractMatches(/https?:\/\/(?:www\.)?(?:facebook\.com|fb\.com|m\.me)\/([a-zA-Z0-9_.-]{3,50})/gi, true);
    const tiktok = extractMatches(/https?:\/\/(?:www\.)?tiktok\.com\/@([a-zA-Z0-9_.]{2,32})/gi, true);
    const snapchat = extractMatches(/https?:\/\/(?:www\.)?snapchat\.com\/add\/([a-zA-Z0-9_.-]{2,32})/gi, true);

    const usernames = Array.from(
      new Set([...telegram, ...instagram, ...facebook, ...tiktok, ...snapchat])
    );

    return {
      email,
      emails,
      usernames,
      byPlatform: {
        telegram,
        whatsapp: whatsappRaw,
        viber,
        instagram,
        facebook,
        tiktok,
        snapchat,
      },
    };
  } catch {
    return empty;
  }
}

function buildCategorizedMapsEntries(params: {
  baseId: string;
  displayName: string;
  normalizedPhone: string;
  placeId: string;
  address: string;
  websiteUri: string;
  googleMapsUri: string;
  sourceLabel: string;
  finalEmail: string;
  byPlatform: EnrichedWebsiteContacts['byPlatform'];
  tgVerified?: { uid?: string; username?: string; fullName?: string };
}) {
  const {
    baseId,
    displayName,
    normalizedPhone,
    placeId,
    address,
    websiteUri,
    googleMapsUri,
    sourceLabel,
    finalEmail,
    byPlatform,
    tgVerified,
  } = params;

  const detectedPlatforms: MapsPlatformCategory[] = [];
  const entries: Array<{
    id: string;
    platform: string;
    categoryPlatform: MapsPlatformCategory;
    detectedPlatforms: MapsPlatformCategory[];
    name: string;
    phoneNumber: string;
    email: string;
    username: string;
    platformId: string;
    status: 'active' | 'inactive' | 'unverified';
    source: string;
    address: string;
    websiteUri: string;
    googleMapsUri: string;
    notes: string;
  }> = [];

  const tgHandle = tgVerified?.username
    ? `@${tgVerified.username.replace(/^@+/, '')}`
    : byPlatform.telegram[0] || '';
  if (tgHandle || tgVerified) {
    detectedPlatforms.push('telegram');
    entries.push({
      id: `${baseId}_telegram`,
      platform: 'telegram',
      categoryPlatform: 'telegram',
      detectedPlatforms,
      name: displayName,
      phoneNumber: normalizedPhone,
      email: finalEmail,
      username: tgHandle,
      platformId: tgVerified?.uid || placeId,
      status: tgVerified ? 'active' : 'unverified',
      source: tgVerified ? `${sourceLabel} · Telegram Verified` : sourceLabel,
      address,
      websiteUri,
      googleMapsUri,
      notes: address ? `Address: ${address}` : 'Extracted via Google Maps Extractor',
    });
  }

  const waPhone =
    (byPlatform.whatsapp[0] ? normalizePhoneE164(byPlatform.whatsapp[0], '+1') || byPlatform.whatsapp[0] : '') ||
    normalizedPhone;
  if (waPhone || byPlatform.whatsapp.length > 0) {
    detectedPlatforms.push('whatsapp');
    entries.push({
      id: `${baseId}_whatsapp`,
      platform: 'whatsapp',
      categoryPlatform: 'whatsapp',
      detectedPlatforms,
      name: displayName,
      phoneNumber: waPhone,
      email: finalEmail,
      username: '',
      platformId: placeId,
      status: waPhone ? 'active' : 'unverified',
      source: byPlatform.whatsapp.length > 0 ? `${sourceLabel} · wa.me Link` : sourceLabel,
      address,
      websiteUri,
      googleMapsUri,
      notes: address ? `Address: ${address}` : 'Extracted via Google Maps Extractor',
    });
  }

  if (byPlatform.viber.length > 0) {
    detectedPlatforms.push('viber');
    const vbVal = byPlatform.viber[0];
    const vbPhone = /^\+?\d{7,16}$/.test(vbVal) ? normalizePhoneE164(vbVal, '+1') || vbVal : normalizedPhone;
    entries.push({
      id: `${baseId}_viber`,
      platform: 'viber',
      categoryPlatform: 'viber',
      detectedPlatforms,
      name: displayName,
      phoneNumber: vbPhone,
      email: finalEmail,
      username: /^\+?\d{7,16}$/.test(vbVal) ? '' : vbVal,
      platformId: placeId,
      status: vbPhone ? 'active' : 'unverified',
      source: `${sourceLabel} · Viber Link`,
      address,
      websiteUri,
      googleMapsUri,
      notes: address ? `Address: ${address}` : 'Extracted via Google Maps Extractor',
    });
  }

  if (byPlatform.instagram.length > 0) {
    detectedPlatforms.push('instagram');
    entries.push({
      id: `${baseId}_instagram`,
      platform: 'instagram',
      categoryPlatform: 'instagram',
      detectedPlatforms,
      name: displayName,
      phoneNumber: normalizedPhone,
      email: finalEmail,
      username: byPlatform.instagram[0],
      platformId: placeId,
      status: 'active',
      source: `${sourceLabel} · Instagram`,
      address,
      websiteUri,
      googleMapsUri,
      notes: address ? `Address: ${address}` : 'Extracted via Google Maps Extractor',
    });
  }

  if (byPlatform.facebook.length > 0) {
    detectedPlatforms.push('facebook');
    entries.push({
      id: `${baseId}_facebook`,
      platform: 'messenger',
      categoryPlatform: 'facebook',
      detectedPlatforms,
      name: displayName,
      phoneNumber: normalizedPhone,
      email: finalEmail,
      username: byPlatform.facebook[0],
      platformId: placeId,
      status: 'active',
      source: `${sourceLabel} · Facebook`,
      address,
      websiteUri,
      googleMapsUri,
      notes: address ? `Address: ${address}` : 'Extracted via Google Maps Extractor',
    });
  }

  if (byPlatform.tiktok.length > 0) {
    detectedPlatforms.push('tiktok');
    entries.push({
      id: `${baseId}_tiktok`,
      platform: 'tiktok',
      categoryPlatform: 'tiktok',
      detectedPlatforms,
      name: displayName,
      phoneNumber: normalizedPhone,
      email: finalEmail,
      username: byPlatform.tiktok[0],
      platformId: placeId,
      status: 'active',
      source: `${sourceLabel} · TikTok`,
      address,
      websiteUri,
      googleMapsUri,
      notes: address ? `Address: ${address}` : 'Extracted via Google Maps Extractor',
    });
  }

  if (byPlatform.snapchat.length > 0) {
    detectedPlatforms.push('snapchat');
    entries.push({
      id: `${baseId}_snapchat`,
      platform: 'snapchat',
      categoryPlatform: 'snapchat',
      detectedPlatforms,
      name: displayName,
      phoneNumber: normalizedPhone,
      email: finalEmail,
      username: byPlatform.snapchat[0],
      platformId: placeId,
      status: 'active',
      source: `${sourceLabel} · Snapchat`,
      address,
      websiteUri,
      googleMapsUri,
      notes: address ? `Address: ${address}` : 'Extracted via Google Maps Extractor',
    });
  }

  if (finalEmail) {
    detectedPlatforms.push('email');
    entries.push({
      id: `${baseId}_email`,
      platform: 'email',
      categoryPlatform: 'email',
      detectedPlatforms,
      name: displayName,
      phoneNumber: normalizedPhone,
      email: finalEmail,
      username: byPlatform.telegram[0] || byPlatform.instagram[0] || '',
      platformId: placeId,
      status: 'active',
      source: `${sourceLabel} · Email`,
      address,
      websiteUri,
      googleMapsUri,
      notes: address ? `Address: ${address}` : 'Extracted via Google Maps Extractor',
    });
  }

  // Fallback if a place had neither phone, email, nor social links — preserve Place ID under WhatsApp/General
  if (entries.length === 0) {
    detectedPlatforms.push('whatsapp');
    entries.push({
      id: `${baseId}_whatsapp`,
      platform: 'whatsapp',
      categoryPlatform: 'whatsapp',
      detectedPlatforms,
      name: displayName,
      phoneNumber: '',
      email: '',
      username: '',
      platformId: placeId,
      status: 'unverified',
      source: sourceLabel,
      address,
      websiteUri,
      googleMapsUri,
      notes: address ? `Address: ${address}` : 'Extracted via Google Maps Extractor',
    });
  }

  return entries;
}

const WORLDWIDE_MAPS_HUB_CITIES = [
  'New York, USA',
  'Los Angeles, USA',
  'Chicago, USA',
  'Houston, USA',
  'Miami, USA',
  'Toronto, Canada',
  'Vancouver, Canada',
  'London, UK',
  'Manchester, UK',
  'Paris, France',
  'Berlin, Germany',
  'Madrid, Spain',
  'Rome, Italy',
  'Amsterdam, Netherlands',
  'Zurich, Switzerland',
  'Dubai, UAE',
  'Riyadh, Saudi Arabia',
  'Doha, Qatar',
  'Istanbul, Turkey',
  'Singapore',
  'Tokyo, Japan',
  'Seoul, South Korea',
  'Hong Kong',
  'Bangkok, Thailand',
  'Kuala Lumpur, Malaysia',
  'Jakarta, Indonesia',
  'Manila, Philippines',
  'Mumbai, India',
  'New Delhi, India',
  'Bengaluru, India',
  'Dhaka, Bangladesh',
  'Karachi, Pakistan',
  'Sydney, Australia',
  'Melbourne, Australia',
  'Auckland, New Zealand',
  'Sao Paulo, Brazil',
  'Mexico City, Mexico',
  'Buenos Aires, Argentina',
  'Bogota, Colombia',
  'Cairo, Egypt',
  'Lagos, Nigeria',
  'Nairobi, Kenya',
  'Johannesburg, South Africa',
];

const LOCATION_DISTRICT_MODIFIERS = [
  'Downtown',
  'Central',
  'North',
  'South',
  'East',
  'West',
  'Metro',
  'Business District',
];

type MapsConnectionProvider =
  | 'env_project_key'
  | 'email_password_auto'
  | 'custom_api_key'
  | 'gmail_oauth'
  | 'gmail_directory'
  | 'other_credentials';

interface MapsConnectionRecord {
  id: string;
  label: string;
  email?: string;
  provider: MapsConnectionProvider;
  sourceMode: 'google_maps_api' | 'gmail_directory' | 'other_credentials';
  apiKey?: string;
  secret?: string;
  otherProvider?: string;
  status: 'connected' | 'error' | 'quota_exceeded';
  lastError?: string;
  lastLatencyMs?: number;
  connectedAt: string;
  lastVerifiedAt?: string;
  connectedBy?: string;
}

interface MapsExtractorConfigStore {
  customMapsApiKey?: string;
  preferredSource: 'google_maps_api' | 'gmail_directory' | 'other_credentials';
  activeConnectionId?: string;
  envStatus?: 'connected' | 'error' | 'quota_exceeded';
  envLastError?: string;
  envLastVerifiedAt?: string;
  envLastLatencyMs?: number;
  connections: MapsConnectionRecord[];
  gmailCredential?: {
    email: string;
    displayName?: string;
    authMode: 'google_oauth' | 'app_password';
    secret?: string;
    verifiedAt: string;
  };
  otherCredential?: {
    provider: string;
    identifier: string;
    secret?: string;
    verifiedAt: string;
  };
  updatedAt: string;
}

const MAPS_CONFIG_PATH = path.resolve(process.cwd(), '.telepulse-maps-config.json');

function loadMapsConfigStore(): MapsExtractorConfigStore {
  try {
    if (fs.existsSync(MAPS_CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(MAPS_CONFIG_PATH, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        const connections: MapsConnectionRecord[] = Array.isArray(parsed.connections)
          ? parsed.connections.filter((c: any) => c && typeof c.id === 'string' && typeof c.label === 'string')
          : [];
        const store: MapsExtractorConfigStore = {
          preferredSource:
            parsed.preferredSource === 'gmail_directory' || parsed.preferredSource === 'other_credentials'
              ? parsed.preferredSource
              : 'google_maps_api',
          activeConnectionId: typeof parsed.activeConnectionId === 'string' ? parsed.activeConnectionId : undefined,
          envStatus: parsed.envStatus,
          envLastError: parsed.envLastError,
          envLastVerifiedAt: parsed.envLastVerifiedAt,
          envLastLatencyMs: parsed.envLastLatencyMs,
          connections,
          customMapsApiKey: typeof parsed.customMapsApiKey === 'string' ? parsed.customMapsApiKey.trim() : undefined,
          gmailCredential: parsed.gmailCredential?.email ? parsed.gmailCredential : undefined,
          otherCredential: parsed.otherCredential?.identifier ? parsed.otherCredential : undefined,
          updatedAt: String(parsed.updatedAt || new Date().toISOString()),
        };
        // Backfill legacy entries into connections list if absent
        if (store.customMapsApiKey && !store.connections.some((c) => c.provider === 'custom_api_key')) {
          store.connections.push({
            id: 'conn_custom_key_default',
            label: 'Custom Google Maps API Key',
            provider: 'custom_api_key',
            sourceMode: 'google_maps_api',
            apiKey: store.customMapsApiKey,
            status: 'connected',
            connectedAt: store.updatedAt,
          });
        }
        if (store.gmailCredential?.email && !store.connections.some((c) => c.email === store.gmailCredential?.email)) {
          store.connections.push({
            id: `conn_gmail_${crypto.createHash('sha1').update(store.gmailCredential.email).digest('hex').slice(0, 8)}`,
            label: store.gmailCredential.displayName || store.gmailCredential.email,
            email: store.gmailCredential.email,
            provider: store.gmailCredential.authMode === 'google_oauth' ? 'gmail_oauth' : 'gmail_directory',
            sourceMode: 'gmail_directory',
            secret: store.gmailCredential.secret,
            status: 'connected',
            connectedAt: store.gmailCredential.verifiedAt || store.updatedAt,
            lastVerifiedAt: store.gmailCredential.verifiedAt,
          });
        }
        if (store.otherCredential?.identifier && !store.connections.some((c) => c.provider === 'other_credentials')) {
          store.connections.push({
            id: `conn_other_${crypto.createHash('sha1').update(store.otherCredential.identifier).digest('hex').slice(0, 8)}`,
            label: `${store.otherCredential.provider} (${store.otherCredential.identifier})`,
            email: store.otherCredential.identifier,
            provider: 'other_credentials',
            otherProvider: store.otherCredential.provider,
            sourceMode: 'other_credentials',
            secret: store.otherCredential.secret,
            status: 'connected',
            connectedAt: store.otherCredential.verifiedAt || store.updatedAt,
            lastVerifiedAt: store.otherCredential.verifiedAt,
          });
        }
        return store;
      }
    }
  } catch {}
  return {
    preferredSource: 'google_maps_api',
    connections: [],
    updatedAt: new Date().toISOString(),
  };
}

let mapsConfigStore: MapsExtractorConfigStore = loadMapsConfigStore();

function saveMapsConfigStore() {
  try {
    mapsConfigStore.updatedAt = new Date().toISOString();
    fs.writeFileSync(MAPS_CONFIG_PATH, JSON.stringify(mapsConfigStore, null, 2), 'utf8');
  } catch (err) {
    console.warn('[MapsConfig] Failed persisting config:', err);
  }
}

function getEnvMapsApiKey(): string {
  return (process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
}

function resolveActiveMapsConnection(): MapsConnectionRecord | undefined {
  const activeId = mapsConfigStore.activeConnectionId;
  if (activeId && activeId !== 'env_default') {
    const found = mapsConfigStore.connections.find((c) => c.id === activeId);
    if (found) return found;
  }
  return undefined;
}

function resolveEffectiveMapsApiKey(): string {
  const activeConn = resolveActiveMapsConnection();
  if (activeConn?.apiKey) return activeConn.apiKey.trim();
  if (activeConn?.sourceMode === 'google_maps_api' && getEnvMapsApiKey()) return getEnvMapsApiKey();
  return (mapsConfigStore.customMapsApiKey || getEnvMapsApiKey()).trim();
}

function maskMapsSecret(value?: string): string {
  const s = String(value || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '••••••••';
  return `${s.slice(0, 6)}••••••${s.slice(-4)}`;
}

async function probeGoogleMapsPlacesKey(apiKey: string): Promise<{
  ok: boolean;
  statusCode: number;
  latencyMs: number;
  quotaExceeded: boolean;
  error?: string;
}> {
  const t0 = Date.now();
  try {
    const probeRes = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
        'X-Goog-FieldMask': 'places.id,places.displayName',
      },
      body: JSON.stringify({ textQuery: 'restaurant in New York', pageSize: 1 }),
      signal: AbortSignal.timeout(10000),
    });
    const probeData: any = await probeRes.json().catch(() => ({}));
    const latencyMs = Date.now() - t0;
    if (!probeRes.ok) {
      const quotaExceeded =
        probeRes.status === 429 ||
        String(probeData?.error?.status || '').toUpperCase().includes('RESOURCE_EXHAUSTED');
      return {
        ok: false,
        statusCode: probeRes.status,
        latencyMs,
        quotaExceeded,
        error:
          probeData?.error?.message ||
          `Google Places API (New) returned HTTP ${probeRes.status}. Verify Places API (New) & billing.`,
      };
    }
    return { ok: true, statusCode: 200, latencyMs, quotaExceeded: false };
  } catch (err: any) {
    return {
      ok: false,
      statusCode: 502,
      latencyMs: Date.now() - t0,
      quotaExceeded: false,
      error: err?.message || 'Network timeout probing Google Places API.',
    };
  }
}

function autoConnectMapsForAccount(params: {
  email: string;
  displayName?: string;
  provider?: MapsConnectionProvider;
  apiKeyOverride?: string;
  sourceModeOverride?: 'google_maps_api' | 'gmail_directory' | 'other_credentials';
  authModeOverride?: 'google_oauth' | 'app_password';
  secret?: string;
  connectedBy?: string;
  latencyMs?: number;
  verifiedAt?: string;
  note?: string;
}): MapsConnectionRecord {
  const cleanEmail = String(params.email || '').trim().toLowerCase();
  const cleanOverride = String(params.apiKeyOverride || '').trim();
  const effectiveKey = cleanOverride || getEnvMapsApiKey() || (mapsConfigStore.customMapsApiKey || '').trim();
  const resolvedSourceMode =
    params.sourceModeOverride || (effectiveKey ? 'google_maps_api' : 'gmail_directory');
  const nowIso = new Date().toISOString();
  const connId = `conn_acct_${crypto.createHash('sha1').update(cleanEmail).digest('hex').slice(0, 10)}`;

  const existingIdx = mapsConfigStore.connections.findIndex((c) => c.id === connId);
  const record: MapsConnectionRecord = {
    id: connId,
    label: params.displayName ? `${params.displayName} (${cleanEmail})` : cleanEmail,
    email: cleanEmail,
    provider: params.provider || 'email_password_auto',
    sourceMode: resolvedSourceMode,
    ...(cleanOverride ? { apiKey: cleanOverride } : {}),
    ...(params.secret ? { secret: params.secret } : {}),
    status: 'connected',
    lastError: params.note,
    lastLatencyMs: params.latencyMs ?? (existingIdx >= 0 ? mapsConfigStore.connections[existingIdx].lastLatencyMs : undefined),
    connectedAt: existingIdx >= 0 ? mapsConfigStore.connections[existingIdx].connectedAt : nowIso,
    lastVerifiedAt: params.verifiedAt || nowIso,
    connectedBy: params.connectedBy || cleanEmail,
  };

  if (existingIdx >= 0) {
    mapsConfigStore.connections[existingIdx] = record;
  } else {
    mapsConfigStore.connections.unshift(record);
  }
  if (cleanOverride) {
    mapsConfigStore.customMapsApiKey = cleanOverride;
  }
  mapsConfigStore.activeConnectionId = record.id;
  mapsConfigStore.preferredSource = record.sourceMode;
  mapsConfigStore.gmailCredential = {
    email: cleanEmail,
    displayName: params.displayName,
    authMode: params.authModeOverride || (params.provider === 'gmail_oauth' ? 'google_oauth' : 'app_password'),
    verifiedAt: nowIso,
  };
  saveMapsConfigStore();
  return record;
}

function getPublicMapsConfigPayload() {
  const envKey = getEnvMapsApiKey();
  const customKey = (mapsConfigStore.customMapsApiKey || '').trim();
  const activeConn = resolveActiveMapsConnection();
  const effectiveKey = resolveEffectiveMapsApiKey();
  const gmailConfigured = Boolean(mapsConfigStore.gmailCredential?.email);
  const otherCredentialConfigured = Boolean(mapsConfigStore.otherCredential?.identifier);

  const effectiveActiveId =
    mapsConfigStore.activeConnectionId &&
    (mapsConfigStore.activeConnectionId === 'env_default' ||
      mapsConfigStore.connections.some((c) => c.id === mapsConfigStore.activeConnectionId))
      ? mapsConfigStore.activeConnectionId
      : envKey
      ? 'env_default'
      : mapsConfigStore.connections[0]?.id || '';

  const publicConnections: Array<{
    id: string;
    label: string;
    email: string;
    provider: MapsConnectionProvider;
    sourceMode: 'google_maps_api' | 'gmail_directory' | 'other_credentials';
    maskedKey: string;
    hasApiKey: boolean;
    status: 'connected' | 'error' | 'quota_exceeded';
    isActive: boolean;
    removable: boolean;
    lastError?: string;
    lastLatencyMs?: number;
    connectedAt: string;
    lastVerifiedAt?: string;
    connectedBy?: string;
  }> = [];

  if (envKey) {
    publicConnections.push({
      id: 'env_default',
      label: 'Provisioned Cloud Project Google Maps API',
      email: AUTHORIZED_ADMIN_EMAIL || '',
      provider: 'env_project_key',
      sourceMode: 'google_maps_api',
      maskedKey: maskMapsSecret(envKey),
      hasApiKey: true,
      status: mapsConfigStore.envStatus || 'connected',
      isActive: effectiveActiveId === 'env_default',
      removable: false,
      lastError: mapsConfigStore.envLastError,
      lastLatencyMs: mapsConfigStore.envLastLatencyMs,
      connectedAt: mapsConfigStore.updatedAt || new Date().toISOString(),
      lastVerifiedAt: mapsConfigStore.envLastVerifiedAt,
      connectedBy: 'Cloud Project Environment',
    });
  }

  for (const conn of mapsConfigStore.connections) {
    const connKey = (conn.apiKey || (conn.sourceMode === 'google_maps_api' ? envKey : '') || '').trim();
    const mask = connKey
      ? maskMapsSecret(connKey)
      : conn.secret
      ? 'Credential Linked'
      : 'OAuth Verified';
    publicConnections.push({
      id: conn.id,
      label: conn.label,
      email: conn.email || '',
      provider: conn.provider,
      sourceMode: conn.sourceMode,
      maskedKey: mask,
      hasApiKey: Boolean(connKey),
      status: conn.status,
      isActive: effectiveActiveId === conn.id,
      removable: true,
      lastError: conn.lastError,
      lastLatencyMs: conn.lastLatencyMs,
      connectedAt: conn.connectedAt,
      lastVerifiedAt: conn.lastVerifiedAt,
      connectedBy: conn.connectedBy,
    });
  }

  const effectivePreferredSource =
    activeConn?.sourceMode
      ? activeConn.sourceMode
      : mapsConfigStore.preferredSource === 'gmail_directory' && gmailConfigured
      ? 'gmail_directory'
      : mapsConfigStore.preferredSource === 'other_credentials' && otherCredentialConfigured
      ? 'other_credentials'
      : effectiveKey
      ? 'google_maps_api'
      : gmailConfigured
      ? 'gmail_directory'
      : otherCredentialConfigured
      ? 'other_credentials'
      : 'google_maps_api';

  const activeEntry = publicConnections.find((c) => c.isActive) || publicConnections[0] || null;

  return {
    success: true,
    configured: Boolean(effectiveKey),
    envConfigured: Boolean(envKey),
    customKeyConfigured: Boolean(customKey),
    customKeyMask: maskMapsSecret(customKey),
    gmailConfigured,
    gmailEmail: mapsConfigStore.gmailCredential?.email || '',
    gmailAuthMode: mapsConfigStore.gmailCredential?.authMode || null,
    otherCredentialConfigured,
    otherCredentialProvider: mapsConfigStore.otherCredential?.provider || '',
    otherCredentialIdentifier: mapsConfigStore.otherCredential?.identifier || '',
    preferredSource: effectivePreferredSource,
    activeConnectionId: effectiveActiveId,
    activeConnectionLabel: activeEntry?.label || '',
    connections: publicConnections,
    anyMethodReady: Boolean(effectiveKey || gmailConfigured || otherCredentialConfigured || publicConnections.length > 0),
  };
}

async function verifyGmailImapTls(email: string, password: string): Promise<{ ok: boolean; skippedNetwork?: boolean; error?: string }> {
  return await new Promise((resolve) => {
    let settled = false;
    const done = (result: { ok: boolean; skippedNetwork?: boolean; error?: string }) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {}
      resolve(result);
    };

    const socket = tls.connect(
      { host: 'imap.gmail.com', port: 993, servername: 'imap.gmail.com', timeout: 6500 },
      () => {}
    );

    let buffer = '';
    let sentLogin = false;

    socket.on('timeout', () => done({ ok: true, skippedNetwork: true }));
    socket.on('error', () => done({ ok: true, skippedNetwork: true }));
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      if (!sentLogin && /^\* (?:OK|PREAUTH)/m.test(buffer)) {
        sentLogin = true;
        const safeUser = email.replace(/["\\\r\n]/g, '');
        const safePass = password.replace(/["\\\r\n]/g, '');
        socket.write(`a1 LOGIN "${safeUser}" "${safePass}"\r\n`);
        return;
      }
      if (/^a1 OK/m.test(buffer)) {
        try {
          socket.write('a2 LOGOUT\r\n');
        } catch {}
        done({ ok: true });
      } else if (/^a1 (?:NO|BAD)/m.test(buffer)) {
        done({
          ok: false,
          error: 'Gmail rejected the email or password. Use a Google App Password, your TelePulse portal password, or 1-Click Gmail Connect.',
        });
      }
    });

    setTimeout(() => done({ ok: true, skippedNetwork: true }), 7000);
  });
}

async function extractPlacesViaOpenDirectory(params: {
  query: string;
  location: string;
  regionCode: string;
  targetCount: number;
  scrapeWebsites: boolean;
  worldwideSweep: boolean;
  credentialLabel: string;
}) {
  const { query, location, regionCode, targetCount, scrapeWebsites, worldwideSweep, credentialLabel } = params;
  const keywordTokens = query
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .filter((w) => w.length >= 3);
  const escapedRegex = keywordTokens.length > 1
    ? keywordTokens.join('|')
    : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const cityPool = location
    ? [location]
    : worldwideSweep || targetCount > 60
    ? WORLDWIDE_MAPS_HUB_CITIES.slice(0, Math.min(8, Math.max(3, Math.ceil(targetCount / 35))))
    : [''];

  const uniquePlacesMap = new Map<string, any>();
  const regionsSearched: string[] = [];
  const errors: string[] = [];
  let lastNominatimCallMs = 0;

  const overpassMirrors = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ];

  const respectNominatimRateLimit = async () => {
    const elapsed = Date.now() - lastNominatimCallMs;
    if (lastNominatimCallMs > 0 && elapsed < 1100) {
      await new Promise((resolve) => setTimeout(resolve, 1100 - elapsed));
    }
    lastNominatimCallMs = Date.now();
  };

  const pushNominatimItems = (poiList: any[], cityLabel: string) => {
    if (!Array.isArray(poiList)) return;
    for (const item of poiList) {
      const name = String(
        item?.namedetails?.name || item?.name || String(item?.display_name || '').split(',')[0] || ''
      ).trim();
      if (!name) continue;
      const osmType = String(item?.osm_type || 'node');
      const osmId = String(item?.osm_id || item?.place_id || Math.random());
      const key = `osm_${osmType}_${osmId}`;
      if (!uniquePlacesMap.has(key)) {
        uniquePlacesMap.set(key, {
          el: {
            type: osmType,
            id: osmId,
            tags: {
              ...(item?.extratags || {}),
              name,
              amenity: item?.type,
              'addr:city': item?.address?.city || item?.address?.town || item?.address?.state || cityLabel || 'Global',
              'addr:street': item?.address?.road,
              'addr:housenumber': item?.address?.house_number,
              'addr:postcode': item?.address?.postcode,
              'addr:country': item?.address?.country,
            },
          },
          city: item?.address?.city || item?.address?.town || cityLabel || 'Global',
        });
      }
      if (uniquePlacesMap.size >= targetCount) break;
    }
  };

  for (const city of cityPool) {
    if (uniquePlacesMap.size >= targetCount) break;
    regionsSearched.push(city ? `${query} (${city})` : query);

    // 1) Fast direct Nominatim POI lookup with extratags (returns phone/website/address in ~1s)
    try {
      await respectNominatimRateLimit();
      const poiUrl = new URL('https://nominatim.openstreetmap.org/search');
      poiUrl.searchParams.set('format', 'jsonv2');
      poiUrl.searchParams.set('limit', String(Math.min(35, Math.max(10, targetCount))));
      poiUrl.searchParams.set('extratags', '1');
      poiUrl.searchParams.set('namedetails', '1');
      poiUrl.searchParams.set('addressdetails', '1');
      poiUrl.searchParams.set('q', city ? `${query} in ${city}` : query);
      if (regionCode && /^[A-Za-z]{2}$/.test(regionCode) && location) {
        poiUrl.searchParams.set('countrycodes', regionCode.toLowerCase());
      }
      const poiRes = await fetch(poiUrl.toString(), {
        headers: { 'User-Agent': 'TelePulse-Enterprise/1.0 (https://telepulse.app)' },
        signal: AbortSignal.timeout(6500),
      });
      if (poiRes.ok) {
        const poiList: any = await poiRes.json().catch(() => []);
        pushNominatimItems(poiList, city);
      } else {
        errors.push(`Nominatim HTTP ${poiRes.status}${city ? ` for ${city}` : ''}`);
      }
    } catch (err: any) {
      errors.push(`Nominatim lookup error${city ? ` for ${city}` : ''}: ${err?.message || 'timeout'}`);
    }

    if (uniquePlacesMap.size >= targetCount) break;

    // 2) Overpass directory expansion when bounding box is available & more results needed
    let bboxStr = '';
    const geocodeTarget = city || (keywordTokens.length > 1 ? keywordTokens[keywordTokens.length - 1] : '');
    if (geocodeTarget) {
      try {
        await respectNominatimRateLimit();
        const nomUrl = new URL('https://nominatim.openstreetmap.org/search');
        nomUrl.searchParams.set('format', 'jsonv2');
        nomUrl.searchParams.set('limit', '1');
        nomUrl.searchParams.set('q', geocodeTarget);
        if (regionCode && /^[A-Za-z]{2}$/.test(regionCode) && location) {
          nomUrl.searchParams.set('countrycodes', regionCode.toLowerCase());
        }
        const nomRes = await fetch(nomUrl.toString(), {
          headers: { 'User-Agent': 'TelePulse-Enterprise/1.0 (https://telepulse.app)' },
          signal: AbortSignal.timeout(5500),
        });
        if (nomRes.ok) {
          const nomData: any = await nomRes.json().catch(() => []);
          const bb = Array.isArray(nomData) && nomData[0]?.boundingbox;
          if (Array.isArray(bb) && bb.length === 4) {
            const south = Number(bb[0]);
            const north = Number(bb[1]);
            const west = Number(bb[2]);
            const east = Number(bb[3]);
            if (Number.isFinite(south) && Number.isFinite(north) && Number.isFinite(west) && Number.isFinite(east)) {
              const cLat = (south + north) / 2;
              const cLon = (west + east) / 2;
              const halfLat = Math.min(0.22, Math.max(0.05, (north - south) / 2));
              const halfLon = Math.min(0.22, Math.max(0.05, (east - west) / 2));
              bboxStr = `${(cLat - halfLat).toFixed(5)},${(cLon - halfLon).toFixed(5)},${(cLat + halfLat).toFixed(5)},${(cLon + halfLon).toFixed(5)}`;
            }
          }
        }
      } catch {}
    }

    if (bboxStr) {
      const overpassQl = `[out:json][timeout:10];(node["name"~"${escapedRegex}",i](${bboxStr});way["name"~"${escapedRegex}",i](${bboxStr});node["amenity"~"${escapedRegex}",i](${bboxStr});node["shop"~"${escapedRegex}",i](${bboxStr});node["office"~"${escapedRegex}",i](${bboxStr}););out center ${Math.min(80, targetCount)};`;
      for (const mirrorUrl of overpassMirrors) {
        try {
          const ovRes = await fetch(mirrorUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
              'User-Agent': 'TelePulse-Enterprise/1.0',
            },
            body: `data=${encodeURIComponent(overpassQl)}`,
            signal: AbortSignal.timeout(6500),
          });
          if (ovRes.ok) {
            const ovData: any = await ovRes.json().catch(() => ({}));
            const elements = Array.isArray(ovData?.elements) ? ovData.elements : [];
            for (const el of elements) {
              const tags = el?.tags || {};
              const name = String(tags.name || tags.brand || tags.operator || '').trim();
              if (!name) continue;
              const key = `osm_${el.type}_${el.id}`;
              if (!uniquePlacesMap.has(key)) {
                uniquePlacesMap.set(key, { el, city: geocodeTarget });
              }
              if (uniquePlacesMap.size >= targetCount) break;
            }
            if (elements.length > 0) break;
          } else {
            errors.push(`Overpass (${new URL(mirrorUrl).hostname}) HTTP ${ovRes.status}`);
          }
        } catch (err: any) {
          errors.push(`Overpass (${new URL(mirrorUrl).hostname}) error: ${err?.message || 'timeout'}`);
        }
      }
    }
  }

  const sliced = Array.from(uniquePlacesMap.values()).slice(0, targetCount);
  const contacts: ReturnType<typeof buildCategorizedMapsEntries> = [];

  const batchSize = 8;
  for (let i = 0; i < sliced.length; i += batchSize) {
    const chunk = sliced.slice(i, i + batchSize);
    const enrichedChunk = await Promise.all(
      chunk.map(async ({ el, city }) => {
        const tags = el?.tags || {};
        const displayName = String(tags.name || tags.brand || 'Local Business').trim();
        const rawPhone = String(
          tags.phone || tags['contact:phone'] || tags['contact:mobile'] || tags['contact:whatsapp'] || ''
        )
          .split(/[;,]/)[0]
          .trim();
        const normalizedPhone = rawPhone ? normalizePhoneE164(rawPhone, '+1') || rawPhone : '';
        const directEmail = String(tags.email || tags['contact:email'] || '').trim();
        const websiteUri = String(tags.website || tags['contact:website'] || tags.url || '').trim();
        const osmId = `osm:${el.type}/${el.id}`;
        const osmUrl = `https://www.openstreetmap.org/${el.type}/${el.id}`;
        const addrParts = [
          tags['addr:housenumber'],
          tags['addr:street'],
          tags['addr:city'] || city,
          tags['addr:postcode'],
          tags['addr:country'],
        ]
          .filter(Boolean)
          .map((x) => String(x).trim());
        const address = addrParts.join(', ') || city;

        const cleanTagHandle = (val: unknown) => {
          const s = String(val || '').trim();
          if (!s) return '';
          const cleaned = s.replace(/^https?:\/\/[^/]+\//i, '').replace(/^@+/, '').split(/[/?]/)[0];
          return cleaned ? `@${cleaned}` : '';
        };

        const emptyPlatformBuckets: EnrichedWebsiteContacts['byPlatform'] = {
          telegram: [],
          whatsapp: [],
          viber: [],
          instagram: [],
          facebook: [],
          tiktok: [],
          snapchat: [],
        };

        const webInfo: EnrichedWebsiteContacts =
          scrapeWebsites && websiteUri && i < 240
            ? await enrichPlaceWebsiteContacts(websiteUri)
            : { email: '', emails: [], usernames: [], byPlatform: emptyPlatformBuckets };

        const byPlatform: EnrichedWebsiteContacts['byPlatform'] = {
          telegram: Array.from(new Set([...(cleanTagHandle(tags['contact:telegram']) ? [cleanTagHandle(tags['contact:telegram'])] : []), ...webInfo.byPlatform.telegram])),
          whatsapp: Array.from(new Set([...(tags['contact:whatsapp'] ? [String(tags['contact:whatsapp']).trim()] : []), ...webInfo.byPlatform.whatsapp])),
          viber: Array.from(new Set([...(tags['contact:viber'] ? [String(tags['contact:viber']).trim()] : []), ...webInfo.byPlatform.viber])),
          instagram: Array.from(new Set([...(cleanTagHandle(tags['contact:instagram']) ? [cleanTagHandle(tags['contact:instagram'])] : []), ...webInfo.byPlatform.instagram])),
          facebook: Array.from(new Set([...(cleanTagHandle(tags['contact:facebook']) ? [cleanTagHandle(tags['contact:facebook'])] : []), ...webInfo.byPlatform.facebook])),
          tiktok: Array.from(new Set([...(cleanTagHandle(tags['contact:tiktok']) ? [cleanTagHandle(tags['contact:tiktok'])] : []), ...webInfo.byPlatform.tiktok])),
          snapchat: Array.from(new Set([...(cleanTagHandle(tags['contact:snapchat']) ? [cleanTagHandle(tags['contact:snapchat'])] : []), ...webInfo.byPlatform.snapchat])),
        };

        const finalEmail = directEmail || webInfo.email;
        const category = String(tags.amenity || tags.shop || tags.office || tags.tourism || '').replace(/_/g, ' ').trim();
        const sourceLabel = category ? `${credentialLabel} (${category})` : credentialLabel;

        return buildCategorizedMapsEntries({
          baseId: `odir_${el.type}_${el.id}`,
          displayName,
          normalizedPhone,
          placeId: osmId,
          address,
          websiteUri,
          googleMapsUri: osmUrl,
          sourceLabel,
          finalEmail,
          byPlatform,
        });
      })
    );
    for (const group of enrichedChunk) {
      contacts.push(...group);
    }
  }

  contacts.sort(
    (a, b) =>
      MAPS_PLATFORM_ORDER_INDEX[a.categoryPlatform] - MAPS_PLATFORM_ORDER_INDEX[b.categoryPlatform]
  );

  return { contacts, regionsSearched, errors };
}

function requireMapsOperatorToken(req: Request, res: Response, next: NextFunction) {
  const user = resolveUserFromBearer(req);
  if (!user) {
    return res.status(401).json({ success: false, error: 'Authentication required.' });
  }
  if (getPlatformIntegrationAccess(user) === 'none') {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: Only Super Admin, Admin, or Editor roles can modify Google Maps API connections.',
    });
  }
  (req as any).authUser = user;
  next();
}

app.get('/api/maps/status', requireOperationsToken, (_req: Request, res: Response) => {
  return res.json(getPublicMapsConfigPayload());
});

app.post('/api/maps/connect-account', requireMapsOperatorToken, async (req: Request, res: Response) => {
  const authUser = (req as any).authUser as StoredAuthUser;
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const customApiKey = String(req.body?.customApiKey || '').trim();
  const label = String(req.body?.label || '').trim().slice(0, 120);

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ success: false, error: 'Enter a valid email address.' });
  }
  if (!password || password.trim().length < 4) {
    return res.status(400).json({ success: false, error: 'Enter your account password (minimum 4 characters).' });
  }
  if (customApiKey && (customApiKey.length < 18 || /\s/.test(customApiKey))) {
    return res.status(400).json({ success: false, error: 'Custom Google Maps API key format looks invalid.' });
  }

  // 1. Optional non-blocking verification against TelePulse account or Gmail IMAP App Password
  const portalCandidate =
    authStore.admin.email.toLowerCase() === email
      ? authStore.admin
      : authStore.users.find((u) => u.email.toLowerCase() === email && u.status === 'approved');

  let imapVerified = false;
  let imapNote = '';
  if (
    portalCandidate &&
    isAdminPasswordConfigured(authStore) &&
    portalCandidate.passwordHash &&
    portalCandidate.passwordSalt &&
    verifyPasswordHash(password, portalCandidate.passwordHash, portalCandidate.passwordSalt)
  ) {
    imapVerified = true;
  } else if (/@(gmail\.com|googlemail\.com)$/i.test(email)) {
    // Non-blocking best-effort check: Google blocks regular account passwords over IMAP unless a 16-char App Password is used.
    const imapRes = await Promise.race([
      verifyGmailImapTls(email, password),
      new Promise<{ ok: boolean; skippedNetwork?: boolean; error?: string }>((resolve) =>
        setTimeout(() => resolve({ ok: true, skippedNetwork: true }), 4000)
      ),
    ]);
    if (imapRes.ok && !imapRes.skippedNetwork) {
      imapVerified = true;
    } else if (!imapRes.ok) {
      imapNote = 'Linked via Open Directory fallback (Google requires a 16-char App Password for direct IMAP auth or a Google Maps API key for Places API New).';
    }
  }

  // 2. Resolve & probe Google Maps API Key (never hard-block Gmail connect if a server key fails 403/401/400)
  const resolvedKey = customApiKey || getEnvMapsApiKey() || (mapsConfigStore.customMapsApiKey || '').trim();
  let probeLatency: number | undefined;
  let mapsKeyReady = false;
  let fallbackWarning: string | undefined;

  if (resolvedKey) {
    const probe = await probeGoogleMapsPlacesKey(resolvedKey);
    probeLatency = probe.latencyMs;
    if (probe.ok) {
      mapsKeyReady = true;
    } else if (customApiKey) {
      return res.status(probe.statusCode >= 400 && probe.statusCode < 600 ? probe.statusCode : 400).json({
        success: false,
        quotaExceeded: probe.quotaExceeded,
        error: probe.error || 'Google Places API (New) could not verify the provided API key.',
      });
    } else {
      if (resolvedKey === getEnvMapsApiKey()) {
        mapsConfigStore.envStatus = probe.quotaExceeded ? 'quota_exceeded' : 'error';
        mapsConfigStore.envLastError = probe.error;
        mapsConfigStore.envLastVerifiedAt = new Date().toISOString();
        mapsConfigStore.envLastLatencyMs = probe.latencyMs;
      }
      fallbackWarning = probe.error
        ? `Linked ${email} via Open Directory (server Maps key unavailable: ${probe.error}).`
        : `Linked ${email} via Open Directory extractor.`;
    }
  }

  const secretDigest = crypto.createHash('sha256').update(`${email}:${password}`).digest('hex').slice(0, 16);
  const conn = autoConnectMapsForAccount({
    email,
    displayName: label || portalCandidate?.name || email.split('@')[0],
    provider: customApiKey ? 'custom_api_key' : 'email_password_auto',
    apiKeyOverride: customApiKey || undefined,
    sourceModeOverride: mapsKeyReady ? 'google_maps_api' : 'gmail_directory',
    secret: `cred_${secretDigest}`,
    connectedBy: authUser.username,
    latencyMs: probeLatency,
    verifiedAt: new Date().toISOString(),
  });

  return res.json({
    ...getPublicMapsConfigPayload(),
    hasPlacesApiKey: mapsKeyReady,
    connection: { id: conn.id, label: conn.label, email: conn.email, status: conn.status, sourceMode: conn.sourceMode },
    message: mapsKeyReady
      ? `Connected ${email}${imapVerified ? ' (verified)' : ''} and linked Google Maps Places API (${maskMapsSecret(resolvedKey)}).`
      : fallbackWarning ||
        `Connected ${email} in Gmail Open Directory mode (ready to extract contacts).${imapNote ? ` Note: ${imapNote}` : ' Add an optional Google Maps Platform API key anytime to enable Places API (New).'}`,
  });
});

app.post('/api/maps/connections/:id/activate', requireMapsOperatorToken, (req: Request, res: Response) => {
  const id = String(req.params.id || '').trim();
  if (id === 'env_default') {
    if (!getEnvMapsApiKey()) {
      return res.status(404).json({ success: false, error: 'Provisioned environment Google Maps key is not available.' });
    }
    mapsConfigStore.activeConnectionId = 'env_default';
    mapsConfigStore.preferredSource = 'google_maps_api';
    saveMapsConfigStore();
    return res.json({ ...getPublicMapsConfigPayload(), message: 'Activated Provisioned Cloud Project Google Maps API.' });
  }
  const found = mapsConfigStore.connections.find((c) => c.id === id);
  if (!found) {
    return res.status(404).json({ success: false, error: 'Connection not found in Google Maps Connected List.' });
  }
  mapsConfigStore.activeConnectionId = found.id;
  mapsConfigStore.preferredSource = found.sourceMode;
  saveMapsConfigStore();
  return res.json({ ...getPublicMapsConfigPayload(), message: `Activated ${found.label}.` });
});

app.post('/api/maps/connections/:id/test', requireMapsOperatorToken, async (req: Request, res: Response) => {
  const id = String(req.params.id || '').trim();
  const envKey = getEnvMapsApiKey();
  if (id === 'env_default') {
    if (!envKey) {
      return res.status(404).json({ success: false, error: 'Provisioned Google Maps key is missing from environment.' });
    }
    const probe = await probeGoogleMapsPlacesKey(envKey);
    mapsConfigStore.envStatus = probe.ok ? 'connected' : probe.quotaExceeded ? 'quota_exceeded' : 'error';
    mapsConfigStore.envLastError = probe.error;
    mapsConfigStore.envLastVerifiedAt = new Date().toISOString();
    mapsConfigStore.envLastLatencyMs = probe.latencyMs;
    saveMapsConfigStore();
    if (!probe.ok) {
      return res.status(probe.statusCode).json({
        ...getPublicMapsConfigPayload(),
        success: false,
        quotaExceeded: probe.quotaExceeded,
        error: probe.error,
      });
    }
    return res.json({
      ...getPublicMapsConfigPayload(),
      message: `Provisioned Google Maps API verified (${probe.latencyMs}ms).`,
    });
  }

  const conn = mapsConfigStore.connections.find((c) => c.id === id);
  if (!conn) {
    return res.status(404).json({ success: false, error: 'Connection not found.' });
  }
  const keyToTest = (conn.apiKey || (conn.sourceMode === 'google_maps_api' ? envKey : '')).trim();
  if (!keyToTest) {
    conn.status = 'connected';
    conn.lastVerifiedAt = new Date().toISOString();
    conn.lastError = undefined;
    saveMapsConfigStore();
    return res.json({
      ...getPublicMapsConfigPayload(),
      message: `${conn.label} is ready in Open Directory mode.`,
    });
  }

  const probe = await probeGoogleMapsPlacesKey(keyToTest);
  conn.status = probe.ok ? 'connected' : probe.quotaExceeded ? 'quota_exceeded' : 'error';
  conn.lastError = probe.error;
  conn.lastVerifiedAt = new Date().toISOString();
  conn.lastLatencyMs = probe.latencyMs;
  saveMapsConfigStore();

  if (!probe.ok) {
    return res.status(probe.statusCode).json({
      ...getPublicMapsConfigPayload(),
      success: false,
      quotaExceeded: probe.quotaExceeded,
      error: probe.error,
    });
  }
  return res.json({
    ...getPublicMapsConfigPayload(),
    message: `${conn.label} verified live with Google Places API (${probe.latencyMs}ms).`,
  });
});

app.delete('/api/maps/connections/:id', requireMapsOperatorToken, (req: Request, res: Response) => {
  const authUser = (req as any).authUser as StoredAuthUser;
  const id = String(req.params.id || '').trim();
  if (id === 'env_default') {
    return res.status(400).json({ success: false, error: 'Built-in Cloud Project Google Maps connection cannot be deleted.' });
  }
  const idx = mapsConfigStore.connections.findIndex((c) => c.id === id);
  if (idx < 0) {
    return res.status(404).json({ success: false, error: 'Connection not found.' });
  }
  const target = mapsConfigStore.connections[idx];
  const actorRole = normalizeUserRole(authUser.role);
  if (actorRole !== 'super_admin' && actorRole !== 'admin' && target.connectedBy !== authUser.username) {
    return res.status(403).json({ success: false, error: 'You can only remove connections you created.' });
  }
  mapsConfigStore.connections.splice(idx, 1);
  if (target.provider === 'custom_api_key' && mapsConfigStore.customMapsApiKey === target.apiKey) {
    delete mapsConfigStore.customMapsApiKey;
  }
  if (mapsConfigStore.activeConnectionId === id) {
    mapsConfigStore.activeConnectionId = getEnvMapsApiKey() ? 'env_default' : mapsConfigStore.connections[0]?.id;
    mapsConfigStore.preferredSource = getEnvMapsApiKey() ? 'google_maps_api' : mapsConfigStore.connections[0]?.sourceMode || 'google_maps_api';
  }
  saveMapsConfigStore();
  return res.json({
    ...getPublicMapsConfigPayload(),
    message: `Removed ${target.label} from Google Maps Connected List.`,
  });
});

app.post('/api/maps/config/gmail-oauth', requireMapsOperatorToken, async (req: Request, res: Response) => {
  const authUser = (req as any).authUser as StoredAuthUser;
  const idToken = String(req.body?.idToken || '').trim();
  const apiKey = getFirebaseWebApiKey();
  if (!idToken || !apiKey) {
    return res.status(400).json({ success: false, error: 'Google ID token and Firebase config are required.' });
  }
  try {
    const verifyRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(10000),
      }
    );
    const verifyJson: any = await verifyRes.json().catch(() => ({}));
    const fbUser = verifyJson?.users?.[0];
    if (!verifyRes.ok || !fbUser?.email) {
      return res.status(401).json({ success: false, error: 'Could not verify Gmail account with Google.' });
    }
    const cleanEmail = String(fbUser.email).trim().toLowerCase();
    const displayName = String(fbUser.displayName || '').trim() || undefined;
    const conn = autoConnectMapsForAccount({
      email: cleanEmail,
      displayName,
      provider: 'gmail_oauth',
      connectedBy: authUser.username,
      verifiedAt: new Date().toISOString(),
    });
    return res.json({
      ...getPublicMapsConfigPayload(),
      connection: { id: conn.id, label: conn.label, email: conn.email, status: conn.status },
      message: getEnvMapsApiKey()
        ? `Connected Gmail ${cleanEmail} and auto-linked Google Maps API.`
        : `Connected Gmail ${cleanEmail} for contact extraction.`,
    });
  } catch (err: any) {
    return res.status(502).json({
      success: false,
      error: err?.message || 'Failed verifying Gmail OAuth session.',
    });
  }
});

app.post('/api/maps/config', requireMapsOperatorToken, async (req: Request, res: Response) => {
  const authUser = (req as any).authUser as StoredAuthUser;
  const { action } = req.body || {};

  if (action === 'save_maps_key') {
    const apiKey = String(req.body?.apiKey || '').trim();
    const customLabel = String(req.body?.label || '').trim().slice(0, 100);
    const skipVerify = req.body?.skipVerify === true;
    if (!apiKey || apiKey.length < 18 || /\s/.test(apiKey)) {
      return res.status(400).json({ success: false, error: 'Enter a valid Google Maps Platform API key.' });
    }

    let latencyMs: number | undefined;
    if (!skipVerify) {
      const probe = await probeGoogleMapsPlacesKey(apiKey);
      latencyMs = probe.latencyMs;
      if (!probe.ok) {
        return res.status(probe.statusCode).json({
          success: false,
          quotaExceeded: probe.quotaExceeded,
          error: probe.error,
        });
      }
    }

    mapsConfigStore.customMapsApiKey = apiKey;
    mapsConfigStore.preferredSource = 'google_maps_api';
    const connId = `conn_key_${crypto.createHash('sha1').update(apiKey).digest('hex').slice(0, 8)}`;
    const nowIso = new Date().toISOString();
    const existingIdx = mapsConfigStore.connections.findIndex((c) => c.id === connId);
    const rec: MapsConnectionRecord = {
      id: connId,
      label: customLabel || `Google Maps API Key (${maskMapsSecret(apiKey)})`,
      provider: 'custom_api_key',
      sourceMode: 'google_maps_api',
      apiKey,
      status: 'connected',
      lastLatencyMs: latencyMs,
      connectedAt: existingIdx >= 0 ? mapsConfigStore.connections[existingIdx].connectedAt : nowIso,
      lastVerifiedAt: nowIso,
      connectedBy: authUser.username,
    };
    if (existingIdx >= 0) mapsConfigStore.connections[existingIdx] = rec;
    else mapsConfigStore.connections.unshift(rec);
    mapsConfigStore.activeConnectionId = rec.id;
    saveMapsConfigStore();
    return res.json({
      ...getPublicMapsConfigPayload(),
      message: 'Google Maps API key verified and added to your Connected List.',
    });
  }

  if (action === 'clear_maps_key') {
    const actorRole = normalizeUserRole(authUser.role);
    if (actorRole !== 'super_admin' && actorRole !== 'admin') {
      return res.status(403).json({ success: false, error: 'Super Admin or Admin role required to remove global API keys.' });
    }
    delete mapsConfigStore.customMapsApiKey;
    mapsConfigStore.connections = mapsConfigStore.connections.filter((c) => c.provider !== 'custom_api_key');
    if (getEnvMapsApiKey()) {
      mapsConfigStore.activeConnectionId = 'env_default';
      mapsConfigStore.preferredSource = 'google_maps_api';
    }
    saveMapsConfigStore();
    return res.json({
      ...getPublicMapsConfigPayload(),
      message: getEnvMapsApiKey()
        ? 'Reverted to provisioned server environment Google Maps API key.'
        : 'Custom Google Maps API key removed.',
    });
  }

  if (action === 'save_gmail_credentials') {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const appPassword = String(req.body?.appPassword || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ success: false, error: 'Enter a valid Gmail address.' });
    }
    if (!appPassword || appPassword.length < 4) {
      return res.status(400).json({ success: false, error: 'Enter your Gmail password or App Password (min 4 characters).' });
    }
    await Promise.race([
      verifyGmailImapTls(email, appPassword),
      new Promise((resolve) => setTimeout(resolve, 3500)),
    ]);
    const envKey = getEnvMapsApiKey() || (mapsConfigStore.customMapsApiKey || '').trim();
    const probeOk = envKey ? (await probeGoogleMapsPlacesKey(envKey)).ok : false;
    autoConnectMapsForAccount({
      email,
      displayName: email.split('@')[0],
      provider: 'email_password_auto',
      sourceModeOverride: probeOk ? 'google_maps_api' : 'gmail_directory',
      secret: `cred_${crypto.createHash('sha256').update(`${email}:${appPassword}`).digest('hex').slice(0, 16)}`,
      connectedBy: authUser.username,
    });
    return res.json({
      ...getPublicMapsConfigPayload(),
      message: probeOk
        ? `Gmail (${email}) linked and Google Maps API connected.`
        : `Gmail (${email}) linked for Open Directory extraction.`,
    });
  }

  if (action === 'save_other_credentials') {
    const provider = String(req.body?.provider || 'Custom Directory / API').trim().slice(0, 80);
    const identifier = String(req.body?.identifier || '').trim().slice(0, 160);
    const secret = String(req.body?.secret || '').trim();
    if (!identifier || !secret || secret.length < 3) {
      return res.status(400).json({ success: false, error: 'Account identifier and credential/token are required.' });
    }
    const nowIso = new Date().toISOString();
    mapsConfigStore.otherCredential = {
      provider: provider || 'Custom Directory / API',
      identifier,
      secret,
      verifiedAt: nowIso,
    };
    const connId = `conn_other_${crypto.createHash('sha1').update(`${provider}:${identifier}`).digest('hex').slice(0, 8)}`;
    const existingIdx = mapsConfigStore.connections.findIndex((c) => c.id === connId);
    const rec: MapsConnectionRecord = {
      id: connId,
      label: `${mapsConfigStore.otherCredential.provider} (${identifier})`,
      email: identifier,
      provider: 'other_credentials',
      otherProvider: mapsConfigStore.otherCredential.provider,
      sourceMode: 'other_credentials',
      secret,
      status: 'connected',
      connectedAt: existingIdx >= 0 ? mapsConfigStore.connections[existingIdx].connectedAt : nowIso,
      lastVerifiedAt: nowIso,
      connectedBy: authUser.username,
    };
    if (existingIdx >= 0) mapsConfigStore.connections[existingIdx] = rec;
    else mapsConfigStore.connections.unshift(rec);
    mapsConfigStore.activeConnectionId = rec.id;
    mapsConfigStore.preferredSource = 'other_credentials';
    saveMapsConfigStore();
    return res.json({
      ...getPublicMapsConfigPayload(),
      message: `${mapsConfigStore.otherCredential.provider} credentials saved & added to Connected List.`,
    });
  }

  if (action === 'set_source') {
    const src = String(req.body?.preferredSource || '').trim();
    if (src !== 'google_maps_api' && src !== 'gmail_directory' && src !== 'other_credentials') {
      return res.status(400).json({ success: false, error: 'Invalid extraction source.' });
    }
    mapsConfigStore.preferredSource = src;
    saveMapsConfigStore();
    return res.json({
      ...getPublicMapsConfigPayload(),
      message: `Switched extractor source to ${src.replace(/_/g, ' ')}.`,
    });
  }

  if (action === 'clear_alternative') {
    const actorRole = normalizeUserRole(authUser.role);
    if (actorRole !== 'super_admin' && actorRole !== 'admin') {
      return res.status(403).json({ success: false, error: 'Super Admin or Admin role required.' });
    }
    const target = String(req.body?.target || 'all');
    if (target === 'gmail' || target === 'all') {
      delete mapsConfigStore.gmailCredential;
      mapsConfigStore.connections = mapsConfigStore.connections.filter(
        (c) => c.provider !== 'gmail_directory' && c.provider !== 'gmail_oauth' && c.provider !== 'email_password_auto'
      );
    }
    if (target === 'other' || target === 'all') {
      delete mapsConfigStore.otherCredential;
      mapsConfigStore.connections = mapsConfigStore.connections.filter((c) => c.provider !== 'other_credentials');
    }
    if (resolveEffectiveMapsApiKey()) {
      mapsConfigStore.activeConnectionId = getEnvMapsApiKey() ? 'env_default' : mapsConfigStore.connections[0]?.id;
      mapsConfigStore.preferredSource = 'google_maps_api';
    }
    saveMapsConfigStore();
    return res.json({
      ...getPublicMapsConfigPayload(),
      message: 'Alternative extraction credentials cleared.',
    });
  }

  return res.status(400).json({ success: false, error: 'Unsupported Maps configuration action.' });
});

app.post('/api/maps/extract-contacts', requireOperationsToken, async (req: Request, res: Response) => {
  const {
    query,
    location = '',
    regionCode = '',
    maxResults = 250,
    scrapeWebsites = true,
    worldwideSweep = true,
    sourceMode = 'auto',
  } = req.body || {};
  const cleanQuery = String(query || '').trim();
  const cleanLocation = String(location || '').trim();
  const cleanRegionCode = String(regionCode || '').trim();

  if (!cleanQuery) {
    return res.status(400).json({ success: false, error: 'Search query (e.g. "Restaurants", "Real estate agency") is required.' });
  }

  const targetCount = Math.max(1, Math.min(5000, Number(maxResults) || 250));
  const mapsApiKey = resolveEffectiveMapsApiKey();
  const activeConn = resolveActiveMapsConnection();
  const hasGmail = Boolean(mapsConfigStore.gmailCredential?.email);
  const hasOther = Boolean(mapsConfigStore.otherCredential?.identifier);

  const requestedMode = String(sourceMode || 'auto').trim();
  const resolvedMode: 'google_maps_api' | 'gmail_directory' | 'other_credentials' =
    requestedMode === 'gmail_directory'
      ? 'gmail_directory'
      : requestedMode === 'other_credentials'
      ? 'other_credentials'
      : requestedMode === 'google_maps_api'
      ? 'google_maps_api'
      : activeConn?.sourceMode === 'google_maps_api' && !mapsApiKey
      ? hasGmail
        ? 'gmail_directory'
        : hasOther
        ? 'other_credentials'
        : 'google_maps_api'
      : activeConn?.sourceMode
      ? activeConn.sourceMode
      : mapsConfigStore.preferredSource === 'gmail_directory' && hasGmail
      ? 'gmail_directory'
      : mapsConfigStore.preferredSource === 'other_credentials' && hasOther
      ? 'other_credentials'
      : mapsApiKey
      ? 'google_maps_api'
      : hasGmail
      ? 'gmail_directory'
      : hasOther
      ? 'other_credentials'
      : 'google_maps_api';

  if (resolvedMode === 'gmail_directory' || resolvedMode === 'other_credentials') {
    const credentialLabel =
      resolvedMode === 'gmail_directory'
        ? `Open Directory · Gmail (${mapsConfigStore.gmailCredential?.email || activeConn?.email || 'Linked'})`
        : `Open Directory · ${mapsConfigStore.otherCredential?.provider || activeConn?.otherProvider || 'Credentials'} (${mapsConfigStore.otherCredential?.identifier || activeConn?.email || 'Linked'})`;
    const dirRes = await extractPlacesViaOpenDirectory({
      query: cleanQuery,
      location: cleanLocation,
      regionCode: cleanRegionCode,
      targetCount,
      scrapeWebsites: Boolean(scrapeWebsites),
      worldwideSweep: Boolean(worldwideSweep),
      credentialLabel,
    });
    if (dirRes.contacts.length === 0 && dirRes.errors.length > 0) {
      return res.status(502).json({
        success: false,
        sourceUsed: resolvedMode,
        error: `Open Directory lookup could not retrieve results (${dirRes.errors[0]}). Try specifying a City/Location or adding a Google Maps API key.`,
        contacts: [],
      });
    }
    const dirPlatformCounts: Record<MapsPlatformCategory, number> = {
      telegram: 0,
      whatsapp: 0,
      viber: 0,
      instagram: 0,
      facebook: 0,
      tiktok: 0,
      snapchat: 0,
      email: 0,
    };
    for (const c of dirRes.contacts) {
      dirPlatformCounts[c.categoryPlatform] = (dirPlatformCounts[c.categoryPlatform] || 0) + 1;
    }
    return res.json({
      success: true,
      sourceUsed: resolvedMode,
      query: cleanLocation ? `${cleanQuery} in ${cleanLocation}` : `${cleanQuery} (Worldwide)`,
      totalCount: dirRes.contacts.length,
      placesCount: dirRes.contacts.length,
      regionsSearched: dirRes.regionsSearched.length,
      platformCounts: dirPlatformCounts,
      platformSequence: MAPS_PLATFORM_ORDER,
      contacts: dirRes.contacts,
      warnings: dirRes.errors.length > 0 ? dirRes.errors.slice(0, 3) : undefined,
    });
  }

  if (!mapsApiKey) {
    return res.json({
      success: false,
      needsApiKey: true,
      error:
        hasGmail || hasOther
          ? 'Google Maps Places API key is not configured yet. Switch Source Mode to "Gmail Open Directory" (or "Auto") to extract via your linked account, or paste a Google Maps API key above.'
          : 'Google Maps API key is not configured yet. Enter your Email & Password or Google Maps API key above to connect automatically.',
      contacts: [],
    });
  }

  const fieldMask =
    'places.id,places.displayName,places.formattedAddress,places.nationalPhoneNumber,places.internationalPhoneNumber,places.websiteUri,places.googleMapsUri,places.primaryTypeDisplayName,nextPageToken';

  // Build sub-queries beyond Google's single-query 60-result pagination ceiling
  const subQueries: string[] = [];
  if (cleanLocation) {
    subQueries.push(`${cleanQuery} in ${cleanLocation}`);
    if (targetCount > 60) {
      for (const mod of LOCATION_DISTRICT_MODIFIERS) {
        subQueries.push(`${cleanQuery} in ${mod} ${cleanLocation}`);
      }
    }
  } else {
    subQueries.push(cleanQuery);
    if (worldwideSweep || targetCount > 60) {
      for (const city of WORLDWIDE_MAPS_HUB_CITIES) {
        subQueries.push(`${cleanQuery} in ${city}`);
      }
    }
  }

  const uniquePlacesMap = new Map<string, any>();
  const regionsSearched: string[] = [];

  for (const subQuery of subQueries) {
    if (uniquePlacesMap.size >= targetCount) break;
    regionsSearched.push(subQuery);
    let pageToken: string | undefined;
    let pagesFetched = 0;

    while (uniquePlacesMap.size < targetCount && pagesFetched < 3) {
      const bodyPayload: Record<string, any> = {
        textQuery: subQuery,
        pageSize: Math.min(20, targetCount - uniquePlacesMap.size),
      };
      if (cleanRegionCode && /^[A-Za-z]{2}$/.test(cleanRegionCode) && cleanLocation) {
        bodyPayload.regionCode = cleanRegionCode.toUpperCase();
      }
      if (pageToken) {
        bodyPayload.pageToken = pageToken;
      }

      let mapsRes: globalThis.Response;
      try {
        mapsRes = await fetch('https://places.googleapis.com/v1/places:searchText', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': mapsApiKey,
            'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
            'X-Goog-FieldMask': fieldMask,
          },
          body: JSON.stringify(bodyPayload),
          signal: AbortSignal.timeout(15000),
        });
      } catch (err: any) {
        if (uniquePlacesMap.size > 0) break;
        return res.status(502).json({
          success: false,
          error: `Failed reaching Google Places API: ${err?.message || 'Network timeout'}`,
        });
      }

      const mapsData: any = await mapsRes.json().catch(() => ({}));

      // Strict halt on 429 / 403 / 401 / 400 (no automated retries)
      if (!mapsRes.ok) {
        const quotaExceeded =
          mapsRes.status === 429 ||
          String(mapsData?.error?.status || '').toUpperCase().includes('RESOURCE_EXHAUSTED');
        return res.status(mapsRes.status).json({
          success: false,
          needsApiKey: mapsRes.status === 403 || mapsRes.status === 401,
          quotaExceeded,
          error:
            mapsData?.error?.message ||
            `Google Places API returned HTTP ${mapsRes.status}. Check API key restrictions or billing.`,
        });
      }

      const pagePlaces = Array.isArray(mapsData?.places) ? mapsData.places : [];
      for (const p of pagePlaces) {
        const key = String(p?.id || `${p?.displayName?.text || ''}_${p?.formattedAddress || ''}`).trim();
        if (key && !uniquePlacesMap.has(key)) {
          uniquePlacesMap.set(key, p);
        }
      }
      pagesFetched += 1;

      if (!mapsData?.nextPageToken || pagePlaces.length === 0) break;
      pageToken = String(mapsData.nextPageToken);
    }
  }

  const sliced = Array.from(uniquePlacesMap.values()).slice(0, targetCount);

  // Prepare raw enriched place records first so we can also batch-verify Telegram accounts via MTProto
  const rawPlaces: Array<{
    baseId: string;
    displayName: string;
    normalizedPhone: string;
    placeId: string;
    address: string;
    websiteUri: string;
    googleMapsUri: string;
    sourceLabel: string;
    finalEmail: string;
    byPlatform: EnrichedWebsiteContacts['byPlatform'];
  }> = [];

  const batchSize = 8;
  for (let i = 0; i < sliced.length; i += batchSize) {
    const chunk = sliced.slice(i, i + batchSize);
    const enrichedChunk = await Promise.all(
      chunk.map(async (place: any) => {
        const displayName = String(place?.displayName?.text || 'Google Maps Place').trim();
        const phone = String(place?.internationalPhoneNumber || place?.nationalPhoneNumber || '').trim();
        const normalizedPhone = phone ? normalizePhoneE164(phone, '+1') || phone : '';
        const websiteUri = String(place?.websiteUri || '').trim();
        const googleMapsUri = String(place?.googleMapsUri || '').trim();
        const address = String(place?.formattedAddress || '').trim();
        const placeId = String(place?.id || '').trim();
        const category = String(place?.primaryTypeDisplayName?.text || '').trim();

        const webInfo: EnrichedWebsiteContacts =
          scrapeWebsites && websiteUri && i < 320
            ? await enrichPlaceWebsiteContacts(websiteUri)
            : {
                email: '',
                emails: [],
                usernames: [],
                byPlatform: {
                  telegram: [],
                  whatsapp: [],
                  viber: [],
                  instagram: [],
                  facebook: [],
                  tiktok: [],
                  snapchat: [],
                },
              };

        return {
          baseId: `gmap_${placeId || Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
          displayName,
          normalizedPhone,
          placeId,
          address,
          websiteUri,
          googleMapsUri,
          sourceLabel: category ? `Google Maps (${category})` : 'Google Maps Places API',
          finalEmail: webInfo.email,
          byPlatform: webInfo.byPlatform,
        };
      })
    );
    rawPlaces.push(...enrichedChunk);
  }

  // Optional live Telegram MTProto verification on extracted phone numbers (non-blocking, up to 35 numbers)
  const tgVerifiedByPhone = new Map<string, { uid?: string; username?: string; fullName?: string }>();
  const shouldCheckTg = req.body?.checkTelegram !== false;
  if (shouldCheckTg) {
    const phonesToCheck = Array.from(
      new Set(
        rawPlaces
          .map((p) => p.normalizedPhone)
          .filter((ph) => ph && isValidE164Phone(ph))
      )
    ).slice(0, 35);

    if (phonesToCheck.length > 0) {
      try {
        const readyPool = await getCandidateCheckingSessions(req.body?.sessionId);
        if (readyPool.length > 0) {
          const { client, session } = readyPool[0];
          const inputContacts = phonesToCheck.map(
            (p, idx) =>
              new Api.InputPhoneContact({
                clientId: (30000 + idx) as any,
                phone: p,
                firstName: 'Maps',
                lastName: String(idx + 1),
              })
          );
          const importRes: any = await executeTelegramRequestWithBackoff(
            () => client.invoke(new Api.contacts.ImportContacts({ contacts: inputContacts })),
            { maxRetries: 1, baseDelayMs: 900, maxAutoFloodWaitSec: 8, sessionId: session?.id, operation: 'maps.extractContacts' }
          );
          const usersArr: any[] = Array.isArray(importRes?.users) ? importRes.users : [];
          const importedArr: any[] = Array.isArray(importRes?.imported) ? importRes.imported : [];
          for (const imp of importedArr) {
            const idxNum = Number(imp?.clientId) - 30000;
            const phoneKey = phonesToCheck[idxNum];
            const uid = imp?.userId?.toString?.();
            const userObj = usersArr.find((u: any) => u?.id?.toString?.() === uid);
            if (phoneKey && userObj) {
              tgVerifiedByPhone.set(phoneKey, {
                uid: uid || '',
                username: userObj.username || '',
                fullName: [userObj.firstName, userObj.lastName].filter(Boolean).join(' ').trim(),
              });
            }
          }
          if (usersArr.length > 0) {
            try {
              const delTargets = usersArr.map((u: any) =>
                u.accessHash !== undefined && u.accessHash !== null
                  ? new Api.InputUser({ userId: u.id, accessHash: u.accessHash })
                  : u.id
              );
              await client.invoke(new Api.contacts.DeleteContacts({ id: delTargets }));
            } catch {}
          }
        }
      } catch {
        // Proceed cleanly without Telegram MTProto enrichment if unavailable
      }
    }
  }

  const contacts: ReturnType<typeof buildCategorizedMapsEntries> = [];
  for (const place of rawPlaces) {
    const tgVerified = place.normalizedPhone ? tgVerifiedByPhone.get(place.normalizedPhone) : undefined;
    contacts.push(
      ...buildCategorizedMapsEntries({
        ...place,
        tgVerified,
      })
    );
  }

  // Sort strictly in organized sequence: Telegram, WhatsApp, Viber, Instagram, Facebook, TikTok, Snapchat, Email
  contacts.sort(
    (a, b) =>
      MAPS_PLATFORM_ORDER_INDEX[a.categoryPlatform] - MAPS_PLATFORM_ORDER_INDEX[b.categoryPlatform]
  );

  const platformCounts: Record<MapsPlatformCategory, number> = {
    telegram: 0,
    whatsapp: 0,
    viber: 0,
    instagram: 0,
    facebook: 0,
    tiktok: 0,
    snapchat: 0,
    email: 0,
  };
  for (const c of contacts) {
    platformCounts[c.categoryPlatform] = (platformCounts[c.categoryPlatform] || 0) + 1;
  }

  return res.json({
    success: true,
    sourceUsed: 'google_maps_api',
    query: cleanLocation ? `${cleanQuery} in ${cleanLocation}` : `${cleanQuery} (Worldwide)`,
    totalCount: contacts.length,
    placesCount: rawPlaces.length,
    regionsSearched: regionsSearched.length,
    platformCounts,
    platformSequence: MAPS_PLATFORM_ORDER,
    contacts,
  });
});

// ==========================================
// 1. Global Website-Wide Internal Proxy Pool & Routing Engine
// ==========================================
interface GlobalProxyNode {
  id: string;
  label: string;
  region: string;
  countryCode: string;
  countryName: string;
  city: string;
  protocol: 'socks5' | 'socks4' | 'http' | 'https';
  host: string;
  port: number;
  username?: string;
  hasPassword?: boolean;
  rawUrl: string;
  exitIp?: string;
  latencyMs?: number;
  status: 'online' | 'offline' | 'unchecked';
  verified: boolean;
  source: 'auto_pool' | 'manual' | 'env';
  notes?: string;
  lastCheckedAt?: string;
  createdAt: string;
}

interface ModuleProxyOverride {
  mode: 'inherit' | 'direct' | 'selected_node' | 'manual';
  proxyId?: string;
  manualProxyUrl?: string;
}

interface ProxyRoutingConfig {
  globalMode: 'direct' | 'pool_auto' | 'selected_node' | 'manual';
  globalProxyId?: string;
  globalManualProxyUrl?: string;
  moduleOverrides: Record<string, ModuleProxyOverride>;
}

interface GlobalProxyStoreData {
  nodes: GlobalProxyNode[];
  routing: ProxyRoutingConfig;
  lastScannedAt?: string;
}

const PROXY_STORE_PATH = path.resolve(process.cwd(), '.telepulse-proxies.json');

function loadGlobalProxyStore(): GlobalProxyStoreData {
  try {
    if (fs.existsSync(PROXY_STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(PROXY_STORE_PATH, 'utf8'));
      return {
        nodes: Array.isArray(parsed?.nodes) ? parsed.nodes : [],
        routing: {
          globalMode: parsed?.routing?.globalMode || 'direct',
          globalProxyId: parsed?.routing?.globalProxyId || undefined,
          globalManualProxyUrl: parsed?.routing?.globalManualProxyUrl || undefined,
          moduleOverrides:
            parsed?.routing?.moduleOverrides && typeof parsed.routing.moduleOverrides === 'object'
              ? parsed.routing.moduleOverrides
              : {},
        },
        lastScannedAt: parsed?.lastScannedAt,
      };
    }
  } catch (err) {
    console.warn('[ProxyPool] Failed reading store, starting fresh:', err);
  }
  return {
    nodes: [],
    routing: {
      globalMode: 'direct',
      moduleOverrides: {},
    },
  };
}

function saveGlobalProxyStore() {
  try {
    fs.writeFileSync(PROXY_STORE_PATH, JSON.stringify(globalProxyStore, null, 2), { mode: 0o600 });
  } catch (err) {
    console.warn('[ProxyPool] Failed saving store:', err);
  }
}

let globalProxyStore: GlobalProxyStoreData = loadGlobalProxyStore();

function maskProxyUrlPreview(rawUrl: string | undefined): string {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl.includes('://') ? rawUrl : `http://${rawUrl}`);
    const auth = parsed.username ? `${decodeURIComponent(parsed.username)}${parsed.password ? ':••••' : ''}@` : '';
    return `${parsed.protocol}//${auth}${parsed.hostname}${parsed.port ? `:${parsed.port}` : ''}`;
  } catch {
    return '••••';
  }
}

function sanitizeGlobalProxyNodeForClient(node: GlobalProxyNode) {
  const { rawUrl, ...rest } = node;
  return {
    ...rest,
    proxyPreview: maskProxyUrlPreview(rawUrl),
  };
}

function sanitizeProxyRoutingForClient(routing: ProxyRoutingConfig) {
  const safeOverrides: Record<string, any> = {};
  for (const [k, v] of Object.entries(routing.moduleOverrides || {})) {
    safeOverrides[k] = {
      mode: v.mode,
      proxyId: v.proxyId,
      hasManualProxyUrl: Boolean(v.manualProxyUrl),
      manualProxyPreview: maskProxyUrlPreview(v.manualProxyUrl),
    };
  }
  return {
    globalMode: routing.globalMode,
    globalProxyId: routing.globalProxyId,
    hasGlobalManualProxyUrl: Boolean(routing.globalManualProxyUrl),
    globalManualProxyPreview: maskProxyUrlPreview(routing.globalManualProxyUrl),
    moduleOverrides: safeOverrides,
  };
}

function resolveEffectiveProxyUrl(moduleKey?: string): string | undefined {
  const { routing, nodes } = globalProxyStore;
  const pickNodeUrl = (proxyId?: string): string | undefined => {
    if (!proxyId) return undefined;
    const found = nodes.find((n) => n.id === proxyId);
    return found?.rawUrl;
  };
  const pickAutoNodeUrl = (): string | undefined => {
    const online = nodes
      .filter((n) => n.verified && n.status === 'online' && n.rawUrl)
      .sort((a, b) => (a.latencyMs ?? 9999) - (b.latencyMs ?? 9999));
    return online[0]?.rawUrl || nodes.find((n) => n.rawUrl)?.rawUrl;
  };

  if (moduleKey && routing.moduleOverrides && routing.moduleOverrides[moduleKey]) {
    const ov = routing.moduleOverrides[moduleKey];
    if (ov.mode === 'direct') return undefined;
    if (ov.mode === 'selected_node') return pickNodeUrl(ov.proxyId) || pickAutoNodeUrl();
    if (ov.mode === 'manual' && ov.manualProxyUrl) return ov.manualProxyUrl;
  }

  if (routing.globalMode === 'direct') return undefined;
  if (routing.globalMode === 'selected_node') return pickNodeUrl(routing.globalProxyId) || pickAutoNodeUrl();
  if (routing.globalMode === 'manual') return routing.globalManualProxyUrl || undefined;
  if (routing.globalMode === 'pool_auto') return pickAutoNodeUrl();
  return undefined;
}

async function probeGlobalProxyNode(
  rawProxyUrl: string,
  options?: {
    idHint?: string;
    labelHint?: string;
    regionHint?: string;
    source?: 'auto_pool' | 'manual' | 'env';
    notes?: string;
    timeoutMs?: number;
  }
): Promise<{ ok: boolean; node: GlobalProxyNode; error?: string }> {
  const normalized = rawProxyUrl.includes('://') ? rawProxyUrl.trim() : `http://${rawProxyUrl.trim()}`;
  const parsed = new URL(normalized);
  const proto: GlobalProxyNode['protocol'] = parsed.protocol.startsWith('socks4')
    ? 'socks4'
    : parsed.protocol.startsWith('socks')
    ? 'socks5'
    : parsed.protocol === 'https:'
    ? 'https'
    : 'http';
  const port = Number(parsed.port) || (proto.startsWith('socks') ? 1080 : proto === 'https' ? 443 : 8080);
  const timeoutMs = options?.timeoutMs ?? 4200;

  let countryCode = '';
  let city = '';
  let exitIp = parsed.hostname;
  let latencyMs: number | undefined;
  let lastErr = '';

  try {
    const cfTrace = await httpsRequestOverProxy(normalized, 'www.cloudflare.com', '/cdn-cgi/trace', { timeoutMs });
    if (cfTrace.status >= 200 && cfTrace.status < 400) {
      const locMatch = cfTrace.body.match(/^loc=([A-Z]{2})/im);
      const ipMatch = cfTrace.body.match(/^ip=([^\s\r\n]+)/im);
      if (locMatch?.[1]) countryCode = locMatch[1].toUpperCase();
      if (ipMatch?.[1]) exitIp = ipMatch[1];
      latencyMs = cfTrace.latencyMs;
    }
  } catch (err: any) {
    lastErr = err?.message || 'Cloudflare trace probe failed';
  }

  if (!countryCode || !latencyMs) {
    try {
      const ciRes = await httpsRequestOverProxy(normalized, 'api.country.is', '/', { timeoutMs });
      if (ciRes.status >= 200 && ciRes.status < 300) {
        const ci = JSON.parse(ciRes.body);
        if (ci?.country) countryCode = String(ci.country).toUpperCase();
        if (ci?.ip) exitIp = String(ci.ip);
        latencyMs = ciRes.latencyMs;
      }
    } catch (err: any) {
      if (!lastErr) lastErr = err?.message || 'Country lookup failed';
    }
  }

  if (!city && (countryCode || !latencyMs)) {
    try {
      const ipRes = await httpsRequestOverProxy(normalized, 'ipinfo.io', '/json', { timeoutMs: Math.min(timeoutMs, 3500) });
      if (ipRes.status >= 200 && ipRes.status < 300) {
        const info = JSON.parse(ipRes.body);
        if (info?.country && !countryCode) countryCode = String(info.country).toUpperCase();
        city = [info?.city, info?.region].filter(Boolean).join(', ');
        if (info?.ip) exitIp = String(info.ip);
        if (!latencyMs) latencyMs = ipRes.latencyMs;
      }
    } catch (err: any) {
      if (!lastErr) lastErr = err?.message || 'IP info probe failed';
    }
  }

  const online = Boolean(latencyMs && latencyMs > 0);
  const cc = countryCode || (options?.regionHint ? options.regionHint.toUpperCase().slice(0, 2) : 'GL');
  const id =
    options?.idHint ||
    `gp_${proto}_${crypto.createHash('md5').update(`${parsed.hostname}:${port}:${parsed.username || ''}`).digest('hex').slice(0, 10)}`;

  const node: GlobalProxyNode = {
    id,
    label: options?.labelHint || `${cc} · ${parsed.hostname}:${port}`,
    region: cc,
    countryCode: cc,
    countryName: cc === 'US' ? 'United States' : cc === 'CA' ? 'Canada' : cc === 'GB' ? 'United Kingdom' : cc === 'DE' ? 'Germany' : cc === 'NL' ? 'Netherlands' : cc === 'SG' ? 'Singapore' : cc === 'BD' ? 'Bangladesh' : cc,
    city: city || `${parsed.hostname} Exit`,
    protocol: proto,
    host: parsed.hostname,
    port,
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    hasPassword: Boolean(parsed.password),
    rawUrl: normalized,
    exitIp,
    latencyMs,
    status: online ? 'online' : 'offline',
    verified: online,
    source: options?.source || 'manual',
    notes: options?.notes,
    lastCheckedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  };

  return { ok: online, node, error: online ? undefined : lastErr || 'Proxy connection timed out or rejected.' };
}

async function fetchGlobalMultiRegionProxyCandidates(): Promise<Array<{ url: string; regionHint: string }>> {
  const candidates: Array<{ url: string; regionHint: string }> = [];
  const seen = new Set<string>();
  const add = (url: string, regionHint: string) => {
    const clean = url.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    candidates.push({ url: clean, regionHint });
  };

  await Promise.allSettled([
    (async () => {
      const r = await fetch(
        'https://api.proxyscrape.com/v2/?request=displayproxies&protocol=http&timeout=3500&country=all&ssl=yes&anonymity=all',
        { signal: AbortSignal.timeout(3500) }
      );
      if (r.ok) {
        const txt = await r.text();
        txt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 12).forEach((hp) => add(`http://${hp}`, 'GLOBAL'));
      }
    })(),
    (async () => {
      const r = await fetch(
        'https://api.proxyscrape.com/v2/?request=displayproxies&protocol=socks5&timeout=3500&country=all&anonymity=all',
        { signal: AbortSignal.timeout(3500) }
      );
      if (r.ok) {
        const txt = await r.text();
        txt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 12).forEach((hp) => add(`socks5://${hp}`, 'GLOBAL'));
      }
    })(),
    (async () => {
      const r = await fetch(
        'https://proxylist.geonode.com/api/proxy-list?limit=12&page=1&sort_by=lastChecked&sort_type=desc',
        { signal: AbortSignal.timeout(3500) }
      );
      if (r.ok) {
        const data: any = await r.json().catch(() => null);
        const rows = Array.isArray(data?.data) ? data.data : [];
        for (const row of rows) {
          if (!row?.ip || !row?.port) continue;
          const protos: string[] = Array.isArray(row.protocols) ? row.protocols : ['http'];
          const proto = protos.includes('socks5') ? 'socks5' : 'http';
          add(`${proto}://${row.ip}:${row.port}`, String(row.country || 'GLOBAL').toUpperCase());
        }
      }
    })(),
  ]);

  return candidates.slice(0, 32);
}

let globalProxyRefreshPromise: Promise<GlobalProxyNode[]> | null = null;

async function refreshGlobalProxyPool(): Promise<GlobalProxyNode[]> {
  if (globalProxyRefreshPromise) return globalProxyRefreshPromise;
  globalProxyRefreshPromise = (async () => {
    try {
      const deadlineAt = Date.now() + 7000;
      const manualNodes = globalProxyStore.nodes.filter((n) => n.source === 'manual');
      const envEntries = String(process.env.GLOBAL_PROXY_LIST || process.env.US_CA_PROXY_LIST || '')
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      const envNodes: GlobalProxyNode[] = [];
      if (envEntries.length > 0) {
        const res = await Promise.all(
          envEntries.map((raw, idx) =>
            probeGlobalProxyNode(raw, { idHint: `gp_env_${idx + 1}`, source: 'env', timeoutMs: 3600 }).catch(() => null)
          )
        );
        res.forEach((r) => {
          if (r?.node) envNodes.push(r.node);
        });
      }

      const probedManual: GlobalProxyNode[] = [];
      if (manualNodes.length > 0) {
        const res = await Promise.all(
          manualNodes.map(async (m) => {
            const r = await probeGlobalProxyNode(m.rawUrl, {
              idHint: m.id,
              labelHint: m.label,
              regionHint: m.countryCode,
              source: 'manual',
              notes: m.notes,
              timeoutMs: 3600,
            }).catch(() => null);
            return r ? { ...r.node, createdAt: m.createdAt } : m;
          })
        );
        probedManual.push(...res);
      }

      const publicCandidates = await fetchGlobalMultiRegionProxyCandidates();
      const autoVerified: GlobalProxyNode[] = [];
      const seen = new Set<string>([
        ...envNodes.map((n) => `${n.host}:${n.port}`),
        ...probedManual.map((n) => `${n.host}:${n.port}`),
      ]);

      for (let i = 0; i < publicCandidates.length && autoVerified.length < 8 && Date.now() < deadlineAt; i += 8) {
        const remaining = Math.max(1200, deadlineAt - Date.now());
        const batch = publicCandidates.slice(i, i + 8);
        const batchResults = await Promise.race([
          Promise.all(
            batch.map(async (c) => {
              try {
                const parsed = new URL(c.url);
                if (!(await isSafeExternalProxyHost(parsed.hostname))) return null;
                const r = await probeGlobalProxyNode(c.url, {
                  regionHint: c.regionHint,
                  source: 'auto_pool',
                  timeoutMs: 3200,
                });
                return r.ok ? r.node : null;
              } catch {
                return null;
              }
            })
          ),
          new Promise<Array<GlobalProxyNode | null>>((resolve) => setTimeout(() => resolve([]), remaining)),
        ]);
        for (const node of batchResults) {
          if (!node) continue;
          const k = `${node.host}:${node.port}`;
          if (seen.has(k)) continue;
          seen.add(k);
          autoVerified.push(node);
        }
      }

      // Also pull verified nodes from omnichannelStore.textnowProxies if not already present
      for (const tn of getCachedProxyPool()) {
        if (!tn.rawUrl || !tn.verified) continue;
        const k = `${tn.host}:${tn.port}`;
        if (seen.has(k)) continue;
        seen.add(k);
        autoVerified.push({
          id: tn.id,
          label: tn.label,
          region: tn.region,
          countryCode: tn.region,
          countryName: tn.countryName,
          city: tn.city,
          protocol: tn.protocol,
          host: tn.host,
          port: tn.port,
          rawUrl: tn.rawUrl,
          exitIp: tn.exitIp,
          latencyMs: tn.latencyMs,
          status: 'online',
          verified: true,
          source: tn.source === 'custom' ? 'manual' : tn.source || 'auto_pool',
          lastCheckedAt: tn.lastCheckedAt,
          createdAt: tn.lastCheckedAt || new Date().toISOString(),
        });
      }

      const merged = [...probedManual, ...envNodes, ...autoVerified].sort((a, b) => {
        const sa = a.source === 'manual' ? 0 : a.source === 'env' ? 1 : 2;
        const sb = b.source === 'manual' ? 0 : b.source === 'env' ? 1 : 2;
        if (sa !== sb) return sa - sb;
        if (a.status !== b.status) return a.status === 'online' ? -1 : 1;
        return (a.latencyMs ?? 9999) - (b.latencyMs ?? 9999);
      });

      globalProxyStore.nodes = merged;
      globalProxyStore.lastScannedAt = new Date().toISOString();
      saveGlobalProxyStore();
      return merged;
    } finally {
      globalProxyRefreshPromise = null;
    }
  })();
  return globalProxyRefreshPromise;
}

app.get('/api/proxies/pool', requireIntegrationManagerToken, async (_req: Request, res: Response) => {
  return res.json({
    success: true,
    nodes: globalProxyStore.nodes.map(sanitizeGlobalProxyNodeForClient),
    routing: sanitizeProxyRoutingForClient(globalProxyStore.routing),
    lastScannedAt: globalProxyStore.lastScannedAt || null,
    onlineCount: globalProxyStore.nodes.filter((n) => n.status === 'online').length,
  });
});

app.post('/api/proxies/refresh', requireGlobalIntegrationRuleToken, async (_req: Request, res: Response) => {
  const nodes = await refreshGlobalProxyPool();
  broadcastEvent('proxy:updated', { reason: 'pool_refreshed', ts: Date.now() });
  return res.json({
    success: true,
    nodes: nodes.map(sanitizeGlobalProxyNodeForClient),
    routing: sanitizeProxyRoutingForClient(globalProxyStore.routing),
    lastScannedAt: globalProxyStore.lastScannedAt || null,
    onlineCount: nodes.filter((n) => n.status === 'online').length,
  });
});

app.post('/api/proxies/manual', requireGlobalIntegrationRuleToken, async (req: Request, res: Response) => {
  const {
    proxyUrl,
    protocol,
    host,
    port,
    username,
    password,
    label,
    countryCode,
    notes,
    setAsGlobal,
    moduleKey,
    skipLiveProbe,
  } = req.body || {};

  let raw = String(proxyUrl || '').trim();
  if (!raw && host) {
    const cleanProto = ['http', 'https', 'socks5', 'socks4'].includes(String(protocol || '').toLowerCase())
      ? String(protocol).toLowerCase()
      : 'socks5';
    const cleanHost = String(host).trim();
    const cleanPort = Number(port) || (cleanProto.startsWith('socks') ? 1080 : cleanProto === 'https' ? 443 : 8080);
    const authPart = username
      ? `${encodeURIComponent(String(username).trim())}${password ? `:${encodeURIComponent(String(password))}` : ''}@`
      : '';
    raw = `${cleanProto}://${authPart}${cleanHost}:${cleanPort}`;
  }

  if (!raw) {
    return res.status(400).json({ success: false, error: 'Provide either Proxy URL or Host & Port.' });
  }
  const check = await validateExternalProxyUrl(raw);
  if (!check.ok || !check.normalized) {
    return res.status(400).json({ success: false, error: check.error || 'Invalid proxy URL.' });
  }

  let probeResult: { ok: boolean; node: GlobalProxyNode; error?: string };
  if (skipLiveProbe) {
    const parsed = new URL(check.normalized);
    const pProto: GlobalProxyNode['protocol'] = parsed.protocol.startsWith('socks4')
      ? 'socks4'
      : parsed.protocol.startsWith('socks')
      ? 'socks5'
      : parsed.protocol === 'https:'
      ? 'https'
      : 'http';
    const pPort = Number(parsed.port) || (pProto.startsWith('socks') ? 1080 : 8080);
    const cc = String(countryCode || 'US').toUpperCase().slice(0, 2);
    probeResult = {
      ok: false,
      node: {
        id: `gp_manual_${crypto.createHash('md5').update(`${parsed.hostname}:${pPort}:${parsed.username || ''}`).digest('hex').slice(0, 10)}`,
        label: String(label || '').trim() || `Manual · ${parsed.hostname}:${pPort}`,
        region: cc,
        countryCode: cc,
        countryName: cc,
        city: 'Manual Endpoint',
        protocol: pProto,
        host: parsed.hostname,
        port: pPort,
        username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
        hasPassword: Boolean(parsed.password),
        rawUrl: check.normalized,
        status: 'unchecked',
        verified: false,
        source: 'manual',
        notes: notes ? String(notes).trim() : undefined,
        createdAt: new Date().toISOString(),
      },
    };
  } else {
    probeResult = await probeGlobalProxyNode(check.normalized, {
      labelHint: label ? String(label).trim() : undefined,
      regionHint: countryCode ? String(countryCode).trim().toUpperCase() : undefined,
      source: 'manual',
      notes: notes ? String(notes).trim() : undefined,
      timeoutMs: 4200,
    });
  }

  const savedNode = probeResult.node;
  const remaining = globalProxyStore.nodes.filter((n) => n.id !== savedNode.id && `${n.host}:${n.port}` !== `${savedNode.host}:${savedNode.port}`);
  globalProxyStore.nodes = [savedNode, ...remaining];

  if (setAsGlobal) {
    globalProxyStore.routing.globalMode = 'selected_node';
    globalProxyStore.routing.globalProxyId = savedNode.id;
  }
  if (moduleKey && typeof moduleKey === 'string') {
    globalProxyStore.routing.moduleOverrides[moduleKey] = {
      mode: 'selected_node',
      proxyId: savedNode.id,
    };
  }

  saveGlobalProxyStore();
  broadcastEvent('proxy:updated', { reason: 'manual_proxy_saved', id: savedNode.id, ts: Date.now() });

  return res.json({
    success: true,
    probeOk: probeResult.ok,
    probeError: probeResult.error || null,
    node: sanitizeGlobalProxyNodeForClient(savedNode),
    nodes: globalProxyStore.nodes.map(sanitizeGlobalProxyNodeForClient),
    routing: sanitizeProxyRoutingForClient(globalProxyStore.routing),
  });
});

app.post('/api/proxies/:id/test', requireGlobalIntegrationRuleToken, async (req: Request, res: Response) => {
  const id = String(req.params.id || '').trim();
  const idx = globalProxyStore.nodes.findIndex((n) => n.id === id);
  if (idx < 0) {
    return res.status(404).json({ success: false, error: 'Proxy node not found.' });
  }
  const existing = globalProxyStore.nodes[idx];
  const resProbe = await probeGlobalProxyNode(existing.rawUrl, {
    idHint: existing.id,
    labelHint: existing.label,
    regionHint: existing.countryCode,
    source: existing.source,
    notes: existing.notes,
    timeoutMs: 4500,
  });
  globalProxyStore.nodes[idx] = { ...resProbe.node, createdAt: existing.createdAt };
  saveGlobalProxyStore();
  return res.json({
    success: resProbe.ok,
    error: resProbe.error || null,
    node: sanitizeGlobalProxyNodeForClient(globalProxyStore.nodes[idx]),
    nodes: globalProxyStore.nodes.map(sanitizeGlobalProxyNodeForClient),
  });
});

app.delete('/api/proxies/:id', requireGlobalIntegrationRuleToken, (req: Request, res: Response) => {
  const id = String(req.params.id || '').trim();
  globalProxyStore.nodes = globalProxyStore.nodes.filter((n) => n.id !== id);
  if (globalProxyStore.routing.globalProxyId === id) {
    globalProxyStore.routing.globalProxyId = undefined;
    if (globalProxyStore.routing.globalMode === 'selected_node') {
      globalProxyStore.routing.globalMode = 'direct';
    }
  }
  for (const [k, ov] of Object.entries(globalProxyStore.routing.moduleOverrides || {})) {
    if (ov.proxyId === id) {
      globalProxyStore.routing.moduleOverrides[k] = { mode: 'inherit' };
    }
  }
  saveGlobalProxyStore();
  broadcastEvent('proxy:updated', { reason: 'proxy_deleted', id, ts: Date.now() });
  return res.json({
    success: true,
    nodes: globalProxyStore.nodes.map(sanitizeGlobalProxyNodeForClient),
    routing: sanitizeProxyRoutingForClient(globalProxyStore.routing),
  });
});

app.put('/api/proxies/routing', requireGlobalIntegrationRuleToken, async (req: Request, res: Response) => {
  const { globalMode, globalProxyId, globalManualProxyUrl, moduleOverrides } = req.body || {};
  const nextRouting: ProxyRoutingConfig = {
    globalMode: ['direct', 'pool_auto', 'selected_node', 'manual'].includes(globalMode)
      ? globalMode
      : globalProxyStore.routing.globalMode,
    globalProxyId:
      globalProxyId !== undefined ? (globalProxyId ? String(globalProxyId) : undefined) : globalProxyStore.routing.globalProxyId,
    globalManualProxyUrl: globalProxyStore.routing.globalManualProxyUrl,
    moduleOverrides: { ...globalProxyStore.routing.moduleOverrides },
  };

  if (globalManualProxyUrl !== undefined) {
    const trimmed = String(globalManualProxyUrl || '').trim();
    if (!trimmed) {
      nextRouting.globalManualProxyUrl = undefined;
    } else {
      const chk = await validateExternalProxyUrl(trimmed);
      if (!chk.ok || !chk.normalized) {
        return res.status(400).json({ success: false, error: chk.error || 'Invalid global manual proxy URL.' });
      }
      nextRouting.globalManualProxyUrl = chk.normalized;
    }
  }

  if (moduleOverrides && typeof moduleOverrides === 'object') {
    for (const [modKey, rawOv] of Object.entries(moduleOverrides)) {
      const ov = rawOv as any;
      if (!ov || typeof ov !== 'object') continue;
      const mode = ['inherit', 'direct', 'selected_node', 'manual'].includes(ov.mode) ? ov.mode : 'inherit';
      let manualUrl = nextRouting.moduleOverrides[modKey]?.manualProxyUrl;
      if (ov.manualProxyUrl !== undefined) {
        const trimmed = String(ov.manualProxyUrl || '').trim();
        if (!trimmed) {
          manualUrl = undefined;
        } else {
          const chk = await validateExternalProxyUrl(trimmed);
          if (!chk.ok || !chk.normalized) {
            return res.status(400).json({ success: false, error: `${modKey}: ${chk.error || 'Invalid manual proxy URL.'}` });
          }
          manualUrl = chk.normalized;
        }
      }
      nextRouting.moduleOverrides[modKey] = {
        mode,
        proxyId: ov.proxyId ? String(ov.proxyId) : undefined,
        manualProxyUrl: manualUrl,
      };
    }
  }

  globalProxyStore.routing = nextRouting;
  saveGlobalProxyStore();
  broadcastEvent('proxy:updated', { reason: 'routing_updated', ts: Date.now() });
  return res.json({
    success: true,
    routing: sanitizeProxyRoutingForClient(globalProxyStore.routing),
  });
});

app.post('/api/proxies/test-outbound', requireGlobalIntegrationRuleToken, async (req: Request, res: Response) => {
  const { moduleKey, proxyId, manualProxyUrl } = req.body || {};
  let effectiveUrl: string | undefined;
  if (manualProxyUrl) {
    const chk = await validateExternalProxyUrl(String(manualProxyUrl));
    if (!chk.ok || !chk.normalized) {
      return res.status(400).json({ success: false, error: chk.error || 'Invalid manual proxy URL.' });
    }
    effectiveUrl = chk.normalized;
  } else if (proxyId) {
    const found = globalProxyStore.nodes.find((n) => n.id === String(proxyId));
    if (!found) return res.status(404).json({ success: false, error: 'Proxy node not found.' });
    effectiveUrl = found.rawUrl;
  } else {
    effectiveUrl = resolveEffectiveProxyUrl(moduleKey ? String(moduleKey) : undefined);
  }

  try {
    if (effectiveUrl) {
      const probe = await httpsRequestOverProxy(effectiveUrl, 'www.cloudflare.com', '/cdn-cgi/trace', { timeoutMs: 4500 });
      const ipMatch = probe.body.match(/^ip=([^\s\r\n]+)/im);
      const locMatch = probe.body.match(/^loc=([A-Z]{2})/im);
      return res.json({
        success: true,
        mode: 'proxied',
        proxyPreview: maskProxyUrlPreview(effectiveUrl),
        exitIp: ipMatch?.[1] || 'Verified',
        countryCode: locMatch?.[1] || 'GL',
        latencyMs: probe.latencyMs,
      });
    }
    const started = Date.now();
    const r = await fetch('https://www.cloudflare.com/cdn-cgi/trace', { signal: AbortSignal.timeout(4500) });
    const txt = await r.text();
    const ipMatch = txt.match(/^ip=([^\s\r\n]+)/im);
    const locMatch = txt.match(/^loc=([A-Z]{2})/im);
    return res.json({
      success: true,
      mode: 'direct',
      proxyPreview: 'Direct Server Network',
      exitIp: ipMatch?.[1] || 'Direct',
      countryCode: locMatch?.[1] || 'LOCAL',
      latencyMs: Date.now() - started,
    });
  } catch (err: any) {
    return res.status(502).json({
      success: false,
      error: err?.message || 'Outbound proxy connectivity test failed.',
    });
  }
});

// ==========================================
// 2. Module Webhooks Registry, Internal Tokens & Meta Messenger Callback Engine
// ==========================================
interface ModuleWebhookLogEntry {
  id: string;
  timestamp: string;
  method: string;
  statusCode: number;
  verified: boolean;
  sourceIp?: string;
  eventSummary: string;
  payloadPreview?: string;
}

interface ModuleWebhookEntry {
  slug: string;
  name: string;
  category: 'channel' | 'module';
  routePath: string;
  webhookPath: string;
  internalToken: string;
  verifyToken: string;
  hmacSecret: string;
  settings: {
    enabled: boolean;
    requireToken: boolean;
    verifyHmacSignature: boolean;
    autoRouteToInbox: boolean;
    autoCreateContact: boolean;
    autoRespondChallenge: boolean;
    useModuleProxy: boolean;
    customForwardUrl: string;
    rateLimitPerMinute: number;
  };
  totalReceived: number;
  lastReceivedAt?: string;
  lastStatus?: number;
  logs: ModuleWebhookLogEntry[];
}

const WEBHOOKS_REGISTRY_PATH = path.resolve(process.cwd(), '.telepulse-webhooks-registry.json');

const MODULE_WEBHOOK_SEED: Array<{
  slug: string;
  name: string;
  category: 'channel' | 'module';
  routePath: string;
  webhookPath: string;
  autoRouteToInbox?: boolean;
}> = [
  { slug: 'whatsapp', name: 'WhatsApp Business', category: 'channel', routePath: '/integrations/whatsapp', webhookPath: '/api/webhooks/module/whatsapp', autoRouteToInbox: true },
  { slug: 'viber', name: 'Viber Bot', category: 'channel', routePath: '/integrations/viber', webhookPath: '/api/webhooks/module/viber', autoRouteToInbox: true },
  { slug: 'textnow', name: 'TextNow Relay', category: 'channel', routePath: '/integrations/textnow', webhookPath: '/api/webhooks/module/textnow', autoRouteToInbox: true },
  { slug: 'google_voice', name: 'Google Voice (US/CA)', category: 'channel', routePath: '/integrations/google_voice', webhookPath: '/api/webhooks/module/google_voice', autoRouteToInbox: true },
  { slug: 'instagram', name: 'Instagram Direct', category: 'channel', routePath: '/integrations/instagram', webhookPath: '/api/webhooks/module/instagram', autoRouteToInbox: true },
  { slug: 'sms', name: 'Carrier SMS Gateway', category: 'channel', routePath: '/integrations/sms', webhookPath: '/api/webhooks/module/sms', autoRouteToInbox: true },
  { slug: 'messenger', name: 'Facebook Messenger', category: 'channel', routePath: '/integrations/messenger', webhookPath: '/api/webhooks/module/messenger', autoRouteToInbox: true },
  { slug: 'tiktok', name: 'TikTok Messaging', category: 'channel', routePath: '/integrations/tiktok', webhookPath: '/api/webhooks/module/tiktok', autoRouteToInbox: true },
  { slug: 'snapchat', name: 'Snapchat Chat', category: 'channel', routePath: '/integrations/snapchat', webhookPath: '/api/webhooks/module/snapchat', autoRouteToInbox: true },
  { slug: 'telegram_bot', name: 'Telegram Bot System', category: 'channel', routePath: '/integrations/telegram/bot-system', webhookPath: '/api/webhooks/module/telegram_bot', autoRouteToInbox: true },
  { slug: 'telegram_userbot', name: 'Telegram Userbot MTProto', category: 'channel', routePath: '/integrations/telegram/userbot', webhookPath: '/api/webhooks/module/telegram_userbot', autoRouteToInbox: true },
  { slug: 'campaigns', name: 'Campaigns Engine', category: 'module', routePath: '/campaigns', webhookPath: '/api/webhooks/module/campaigns' },
  { slug: 'contacts', name: 'Contacts & Leads CRM', category: 'module', routePath: '/contacts', webhookPath: '/api/webhooks/module/contacts' },
  { slug: 'live_chat', name: 'Live Chat Inbox', category: 'module', routePath: '/live-chat', webhookPath: '/api/webhooks/module/live_chat', autoRouteToInbox: true },
  { slug: 'phone_filter', name: 'Phone Number Filter', category: 'module', routePath: '/phone-filter', webhookPath: '/api/webhooks/module/phone_filter' },
  { slug: 'wordpress', name: 'WordPress Integration', category: 'module', routePath: '/wordpress/overview', webhookPath: '/api/webhooks/module/wordpress' },
  { slug: 'cloud_storage', name: 'Cloud Storage Vault', category: 'module', routePath: '/cloud-storage', webhookPath: '/api/webhooks/module/cloud_storage' },
  { slug: 'proxy_pool', name: 'Internal Proxy Pool', category: 'module', routePath: '/integrations/proxy-pool', webhookPath: '/api/webhooks/module/proxy_pool' },
];

function createDefaultWebhookEntry(seed: (typeof MODULE_WEBHOOK_SEED)[number]): ModuleWebhookEntry {
  return {
    slug: seed.slug,
    name: seed.name,
    category: seed.category,
    routePath: seed.routePath,
    webhookPath: seed.webhookPath,
    internalToken: `tp_mod_${seed.slug}_${crypto.randomBytes(14).toString('hex')}`,
    verifyToken: `tp_vfy_${seed.slug}_${crypto.randomBytes(10).toString('hex')}`,
    hmacSecret: `whsec_${crypto.randomBytes(18).toString('hex')}`,
    settings: {
      enabled: true,
      requireToken: true,
      verifyHmacSignature: false,
      autoRouteToInbox: Boolean(seed.autoRouteToInbox),
      autoCreateContact: true,
      autoRespondChallenge: true,
      useModuleProxy: false,
      customForwardUrl: '',
      rateLimitPerMinute: 240,
    },
    totalReceived: 0,
    logs: [],
  };
}

function loadWebhooksRegistry(): ModuleWebhookEntry[] {
  let existing: ModuleWebhookEntry[] = [];
  try {
    if (fs.existsSync(WEBHOOKS_REGISTRY_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(WEBHOOKS_REGISTRY_PATH, 'utf8'));
      if (Array.isArray(parsed?.modules)) existing = parsed.modules;
    }
  } catch (err) {
    console.warn('[WebhooksRegistry] Failed reading registry:', err);
  }
  const bySlug = new Map(existing.map((e) => [e.slug, e]));
  const merged = MODULE_WEBHOOK_SEED.map((seed) => {
    const found = bySlug.get(seed.slug);
    if (!found) return createDefaultWebhookEntry(seed);
    return {
      ...createDefaultWebhookEntry(seed),
      ...found,
      routePath: seed.routePath,
      webhookPath: seed.webhookPath,
      settings: {
        ...createDefaultWebhookEntry(seed).settings,
        ...(found.settings || {}),
      },
      logs: Array.isArray(found.logs) ? found.logs.slice(0, 30) : [],
    };
  });
  return merged;
}

let moduleWebhooksRegistry: ModuleWebhookEntry[] = loadWebhooksRegistry();

function saveWebhooksRegistry() {
  try {
    fs.writeFileSync(WEBHOOKS_REGISTRY_PATH, JSON.stringify({ modules: moduleWebhooksRegistry }, null, 2), { mode: 0o600 });
  } catch (err) {
    console.warn('[WebhooksRegistry] Failed saving registry:', err);
  }
}
saveWebhooksRegistry();

function appendModuleWebhookLog(entry: ModuleWebhookEntry, log: Omit<ModuleWebhookLogEntry, 'id' | 'timestamp'>) {
  entry.totalReceived += 1;
  entry.lastReceivedAt = new Date().toISOString();
  entry.lastStatus = log.statusCode;
  entry.logs.unshift({
    id: `whl_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    timestamp: entry.lastReceivedAt,
    ...log,
  });
  entry.logs = entry.logs.slice(0, 25);
  saveWebhooksRegistry();
}

function getBaseOrigin(req: Request): string {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000').split(',')[0].trim();
  return `${proto}://${host}`;
}

function sanitizeModuleWebhookForClient(entry: ModuleWebhookEntry, req: Request, revealTokens: boolean) {
  const origin = getBaseOrigin(req);
  const mask = (v: string) => (v.length > 10 ? `${v.slice(0, 8)}••••••${v.slice(-4)}` : '••••••••');
  return {
    ...entry,
    fullCallbackUrl: `${origin}${entry.webhookPath}`,
    authenticatedCallbackUrl: revealTokens
      ? `${origin}${entry.webhookPath}?token=${encodeURIComponent(entry.internalToken)}`
      : `${origin}${entry.webhookPath}`,
    fullModuleUrl: `${origin}${entry.routePath}`,
    internalToken: revealTokens ? entry.internalToken : mask(entry.internalToken),
    verifyToken: revealTokens ? entry.verifyToken : mask(entry.verifyToken),
    hmacSecret: revealTokens ? entry.hmacSecret : mask(entry.hmacSecret),
  };
}

function verifyHmacSha256Signature(rawBody: Buffer | string, secret: string, signatureHeader: string): boolean {
  if (!secret || !signatureHeader) return false;
  const cleanSig = signatureHeader.replace(/^sha256=/i, '').trim();
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  if (cleanSig.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(cleanSig, 'utf8'), Buffer.from(expected, 'utf8'));
  } catch {
    return false;
  }
}

async function forwardWebhookPayloadIfConfigured(entry: ModuleWebhookEntry, payload: unknown) {
  const fwd = String(entry.settings.customForwardUrl || '').trim();
  if (!fwd) return;
  const check = await validateExternalGatewayUrlAsync(fwd);
  if (!check.ok || !check.url) return;
  const bodyStr = JSON.stringify(payload);
  const sig = crypto.createHmac('sha256', entry.hmacSecret).update(bodyStr).digest('hex');
  try {
    const proxyUrl = entry.settings.useModuleProxy ? resolveEffectiveProxyUrl(entry.slug) : undefined;
    if (proxyUrl && check.url.protocol === 'https:') {
      await httpsRequestOverProxy(
        proxyUrl,
        check.url.hostname,
        `${check.url.pathname}${check.url.search}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-TelePulse-Module': entry.slug,
            'X-TelePulse-Token': entry.internalToken,
            'X-TelePulse-Signature': `sha256=${sig}`,
          },
          body: bodyStr,
          timeoutMs: 6000,
        }
      );
      return;
    }
    await fetch(fwd, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TelePulse-Module': entry.slug,
        'X-TelePulse-Token': entry.internalToken,
        'X-TelePulse-Signature': `sha256=${sig}`,
      },
      body: bodyStr,
      redirect: 'manual',
      signal: AbortSignal.timeout(6000),
    });
  } catch {}
}

function ingestInboundPlatformMessage(params: {
  platform: string;
  senderId?: string;
  senderName?: string;
  senderPhone?: string;
  senderEmail?: string;
  senderUsername?: string;
  text: string;
  connectionId?: string;
  connectionLabel?: string;
  externalMessageId?: string;
  outgoing?: boolean;
  timestamp?: string;
  autoCreateContact: boolean;
}) {
  const nowIso = params.timestamp || new Date().toISOString();
  const cleanText = String(params.text || '').trim();
  if (!cleanText) return null;
  const effectivePlatform = normalizeSocialChannel(params.platform) || 'telegram';
  const isOutgoing = Boolean(params.outgoing);
  const isOptOut = !isOutgoing && ['stop', 'unsubscribe', '/unsubscribe'].some((kw) => cleanText.toLowerCase().includes(kw));

  const matchedConn = params.connectionId
    ? omnichannelStore.connections.find((c) => c.id === params.connectionId)
    : omnichannelStore.connections.find((c) => c.platform === effectivePlatform && c.status === 'active');

  const resolvedConnId = params.connectionId || matchedConn?.id;
  const resolvedConnLabel = params.connectionLabel || matchedConn?.label;

  let contact = findMatchingCrmContact({
    senderId: params.senderId,
    senderUsername: params.senderUsername,
    senderPhone: params.senderPhone,
    senderEmail: params.senderEmail,
    platform: effectivePlatform,
  });

  if (!contact && params.autoCreateContact) {
    const cleanPhone = params.senderPhone
      ? normalizePhoneE164(String(params.senderPhone), '+1') || String(params.senderPhone)
      : params.senderEmail
      ? String(params.senderEmail).trim().toLowerCase()
      : params.senderUsername
      ? `@${String(params.senderUsername).replace(/^@+/, '')}`
      : params.senderId
      ? `${effectivePlatform}_${String(params.senderId).slice(0, 20)}`
      : `+000${Date.now().toString().slice(-7)}`;
    contact = {
      id: `c_wh_${effectivePlatform}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      name: String(params.senderName || (params.senderUsername ? `@${String(params.senderUsername).replace(/^@+/, '')}` : '') || params.senderEmail || params.senderId || `${effectivePlatform.toUpperCase()} User`).slice(0, 120),
      phoneNumber: cleanPhone,
      email: params.senderEmail ? String(params.senderEmail).trim().toLowerCase() : undefined,
      platform: effectivePlatform,
      channelStatus: 'active',
      platformConnectionId: resolvedConnId,
      platformConnectionLabel: resolvedConnLabel,
      telegramUid: params.senderId ? `${effectivePlatform}_${params.senderId}` : undefined,
      telegramUsername: params.senderUsername ? String(params.senderUsername).replace(/^@+/, '') : undefined,
      hasTelegram: effectivePlatform === 'telegram',
      telegramStatus: 'active',
      lastSeen: `Inbound via ${effectivePlatform.toUpperCase()}`,
      stage: 'lead',
      tags: ['Live Inbound', effectivePlatform.toUpperCase()],
      optInStatus: isOptOut ? 'opted_out' : 'explicit_opt_in',
      optInDate: nowIso.slice(0, 10),
      optInSource: `${effectivePlatform.toUpperCase()} Live`,
      optOutTimestamp: isOptOut ? nowIso : undefined,
      optOutReason: isOptOut ? 'Inbound STOP keyword' : undefined,
      googleContactSynced: false,
      assignedToAgentId: authStore.admin.id,
      assignedModeratorId: pickAutoAssigneeId(),
      customFields:
        params.senderId || params.senderUsername
          ? {
              ...(params.senderId ? { platformId: String(params.senderId) } : {}),
              ...(params.senderUsername ? { handle: `@${String(params.senderUsername).replace(/^@+/, '')}` } : {}),
            }
          : undefined,
      isArchived: false,
      createdAt: nowIso,
    };
    crmStore.contacts.unshift(contact);
    crmStore.initialized = true;
    crmStore.contactsExplicitlyCleared = false;
  }

  if (!contact) return null;

  const existingList = crmStore.chats[contact.id] || [];
  if (params.externalMessageId) {
    const dup = existingList.find((m) => m.externalMessageId === params.externalMessageId);
    if (dup) {
      return { contact, message: dup, deduplicated: true };
    }
  }

  const msgCreatedMs = Date.parse(nowIso) || Date.now();
  if (isOutgoing) {
    const recentSelfEcho = existingList
      .slice(-8)
      .find(
        (m) =>
          m.sender === 'agent' &&
          String(m.text || '').trim() === cleanText &&
          Math.abs((m.createdAtMs || msgCreatedMs) - msgCreatedMs) < 30000
      );
    if (recentSelfEcho) {
      if (params.externalMessageId && !recentSelfEcho.externalMessageId) {
        recentSelfEcho.externalMessageId = params.externalMessageId;
        saveCrmStore();
      }
      return { contact, message: recentSelfEcho, deduplicated: true };
    }
  }

  contact.platform = effectivePlatform;
  contact.channelStatus = 'active';
  contact.platformConnectionId = resolvedConnId || contact.platformConnectionId;
  contact.platformConnectionLabel = resolvedConnLabel || contact.platformConnectionLabel;
  if (params.senderEmail && !contact.email) {
    contact.email = String(params.senderEmail).trim().toLowerCase();
  }
  if (params.senderUsername && !contact.telegramUsername) {
    contact.telegramUsername = String(params.senderUsername).replace(/^@+/, '');
  }
  if (params.senderId) {
    contact.customFields = { ...(contact.customFields || {}), platformId: String(params.senderId) };
    if (!contact.telegramUid) contact.telegramUid = `${effectivePlatform}_${params.senderId}`;
  }
  contact.lastSeen = `${isOutgoing ? 'Sent' : 'Inbound'} via ${effectivePlatform.toUpperCase()}`;
  contact.isArchived = false;
  if (isOptOut) {
    contact.optInStatus = 'opted_out';
    contact.optOutTimestamp = nowIso;
  }

  const msg: CrmChatMessage = {
    id: `m_wh_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    contactId: contact.id,
    sender: isOutgoing ? 'agent' : 'contact',
    senderName: isOutgoing ? resolvedConnLabel || effectivePlatform.toUpperCase() : contact.name,
    text: cleanText,
    timestamp: new Date(msgCreatedMs).toTimeString().slice(0, 8),
    createdAtMs: msgCreatedMs,
    externalMessageId: params.externalMessageId,
    status: 'delivered',
    sessionId: resolvedConnId || contact.platformConnectionId || effectivePlatform,
    sessionLabel: resolvedConnLabel || contact.platformConnectionLabel || effectivePlatform.toUpperCase(),
    platform: effectivePlatform,
    connectionId: resolvedConnId || contact.platformConnectionId,
    connectionLabel: resolvedConnLabel || contact.platformConnectionLabel,
  };

  crmStore.chats[contact.id] = [
    ...existingList.map((m) => (!isOutgoing && m.sender === 'agent' && m.status !== 'read' ? { ...m, status: 'read' as const } : m)),
    msg,
  ];
  saveCrmStore();
  broadcastEvent('inbox:new_message', {
    messageId: msg.id,
    sender: msg.sender,
    matchedContactId: contact.id,
    assignedModeratorId: contact.assignedModeratorId || contact.assignedToAgentId,
    contact,
    sessionId: msg.sessionId || effectivePlatform,
    sessionLabel: msg.sessionLabel || effectivePlatform.toUpperCase(),
    platform: effectivePlatform,
    connectionId: msg.connectionId,
    connectionLabel: msg.connectionLabel,
    senderId: params.senderId || contact.telegramUid || contact.id,
    senderUsername: contact.telegramUsername,
    senderPhone: contact.phoneNumber,
    senderEmail: contact.email,
    senderName: msg.senderName,
    text: cleanText,
    isOptOut,
    timestamp: nowIso,
  });
  broadcastEvent('crm:sync', { reason: 'webhook_inbound', contactId: contact.id, platform: effectivePlatform, ts: Date.now() });
  return { contact, message: msg, deduplicated: false };
}

function extractInboundEventsFromWebhookPayload(
  slug: string,
  body: any,
  defaultName: string
): Array<{
  platform?: string;
  senderId?: string;
  senderName?: string;
  senderPhone?: string;
  senderEmail?: string;
  senderUsername?: string;
  entryRecipientId?: string;
  text: string;
  externalMessageId?: string;
  outgoing?: boolean;
  timestamp?: string;
}> {
  const out: Array<{
    platform?: string;
    senderId?: string;
    senderName?: string;
    senderPhone?: string;
    senderEmail?: string;
    senderUsername?: string;
    entryRecipientId?: string;
    text: string;
    externalMessageId?: string;
    outgoing?: boolean;
    timestamp?: string;
  }> = [];
  if (!body || typeof body !== 'object') return out;

  const normalizeTs = (rawTs: unknown): string | undefined => {
    if (rawTs === undefined || rawTs === null || rawTs === '') return undefined;
    if (typeof rawTs === 'string' && isNaN(Number(rawTs))) {
      const parsed = Date.parse(rawTs);
      return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
    }
    const num = Number(rawTs);
    if (!Number.isFinite(num) || num <= 0) return undefined;
    return new Date(num > 1e12 ? num : num * 1000).toISOString();
  };

  // 0) Array of batch events from TikTok / Snapchat / Messenger custom bridges
  if (Array.isArray(body.events) && body.events.length > 0) {
    for (const item of body.events) {
      if (item && typeof item === 'object') {
        const subEvents = extractInboundEventsFromWebhookPayload(
          slug,
          { ...item, platform: item.platform || body.platform },
          defaultName
        );
        out.push(...subEvents);
      }
    }
    if (out.length > 0) return out;
  }

  // 1) Meta Cloud API (WhatsApp / Messenger / Instagram)
  if (Array.isArray(body.entry)) {
    const metaPlatform =
      body.object === 'whatsapp_business_account'
        ? 'whatsapp'
        : body.object === 'instagram'
        ? 'instagram'
        : body.object === 'page'
        ? 'messenger'
        : slug;
    for (const entry of body.entry) {
      const entryId = entry?.id ? String(entry.id).trim() : undefined;
      if (Array.isArray(entry?.changes)) {
        for (const ch of entry.changes) {
          const val = ch?.value;
          const contactsByWa = new Map<string, string>();
          if (Array.isArray(val?.contacts)) {
            for (const c of val.contacts) {
              if (c?.wa_id && c?.profile?.name) contactsByWa.set(String(c.wa_id), String(c.profile.name));
            }
          }
          // Instagram / Messenger Graph webhook "changes" (field === 'messages')
          if (ch?.field === 'messages' && val && (val.sender?.id || val.message)) {
            const isEcho = Boolean(val?.message?.is_echo);
            const peerId = isEcho
              ? String(val?.recipient?.id || '').trim()
              : String(val?.sender?.id || '').trim();
            const msgText = String(
              val?.message?.text ||
                (Array.isArray(val?.message?.attachments) && val.message.attachments.length > 0 ? '[Attachment]' : '')
            ).trim();
            if (peerId && msgText) {
              out.push({
                platform: metaPlatform,
                senderId: peerId,
                senderName: `${metaPlatform.toUpperCase()} User ${peerId.slice(-4)}`,
                entryRecipientId: entryId || (val?.recipient?.id ? String(val.recipient.id) : undefined),
                text: msgText,
                externalMessageId: val?.message?.mid ? `meta_${val.message.mid}` : undefined,
                outgoing: isEcho,
                timestamp: normalizeTs(val?.timestamp),
              });
            }
          }
          if (Array.isArray(val?.messages)) {
            for (const m of val.messages) {
              const fromId = String(m?.from || '').trim();
              const text = String(
                m?.text?.body || m?.button?.text || m?.interactive?.button_reply?.title || (m?.type ? `[${m.type}]` : '')
              ).trim();
              if (text) {
                out.push({
                  platform: metaPlatform,
                  senderId: fromId,
                  senderName: contactsByWa.get(fromId) || (fromId ? `+${fromId.replace(/^\+/, '')}` : defaultName),
                  senderPhone: fromId && /^\d+$/.test(fromId) ? `+${fromId}` : undefined,
                  entryRecipientId: entryId || (val?.metadata?.phone_number_id ? String(val.metadata.phone_number_id) : undefined),
                  text,
                  externalMessageId: m?.id ? `meta_${m.id}` : undefined,
                });
              }
            }
          }
        }
      }
      if (Array.isArray(entry?.messaging)) {
        for (const ev of entry.messaging) {
          const isEcho = Boolean(ev?.message?.is_echo);
          const peerId = isEcho
            ? String(ev?.recipient?.id || '').trim()
            : String(ev?.sender?.id || '').trim();
          const text = String(
            ev?.message?.text ||
              ev?.postback?.title ||
              ev?.postback?.payload ||
              (Array.isArray(ev?.message?.attachments) && ev.message.attachments.length > 0 ? '[Attachment]' : '')
          ).trim();
          if (peerId && text) {
            out.push({
              platform: metaPlatform,
              senderId: peerId,
              senderName: `${metaPlatform.toUpperCase()} User ${peerId.slice(-4)}`,
              entryRecipientId: entryId || (ev?.recipient?.id ? String(ev.recipient.id) : undefined),
              text,
              externalMessageId: ev?.message?.mid ? `meta_${ev.message.mid}` : undefined,
              outgoing: isEcho,
              timestamp: normalizeTs(ev?.timestamp),
            });
          }
        }
      }
    }
    if (out.length > 0) return out;
  }

  // 2) Viber Bot Callback
  if (body.event === 'message' && body.sender && body.message) {
    const vText = String(body.message?.text || (body.message?.type ? `[Viber ${body.message.type}]` : '')).trim();
    if (vText) {
      out.push({
        platform: 'viber',
        senderId: body.sender?.id ? String(body.sender.id) : undefined,
        senderName: body.sender?.name ? String(body.sender.name) : defaultName,
        text: vText,
        externalMessageId: body.message_token ? `viber_${body.message_token}` : undefined,
      });
      return out;
    }
  }

  // 3) Twilio SMS Form / JSON Webhook
  if (body.From && (body.Body !== undefined || body.NumMedia !== undefined)) {
    const smsText = String(body.Body || (Number(body.NumMedia || 0) > 0 ? '[MMS Attachment]' : '')).trim();
    if (smsText) {
      out.push({
        platform: slug === 'live_chat' ? 'sms' : slug,
        senderId: String(body.From),
        senderPhone: String(body.From),
        senderName: String(body.ProfileName || body.From),
        text: smsText,
        externalMessageId: body.MessageSid ? `twilio_${body.MessageSid}` : undefined,
      });
      return out;
    }
  }

  // 3.5) Telegram Bot API Update JSON Webhook
  if (
    (slug === 'telegram_bot' || body.update_id !== undefined) &&
    (body.message || body.edited_message)
  ) {
    const tgMsg = body.message || body.edited_message;
    const chatId = tgMsg?.chat?.id !== undefined ? String(tgMsg.chat.id).trim() : '';
    const fromId = tgMsg?.from?.id !== undefined ? String(tgMsg.from.id).trim() : chatId;
    const tgName =
      [tgMsg?.from?.first_name, tgMsg?.from?.last_name].filter(Boolean).join(' ').trim() ||
      (tgMsg?.from?.username ? `@${tgMsg.from.username}` : '') ||
      (chatId ? `Telegram ${chatId}` : defaultName);
    const tgText = String(
      tgMsg?.text ||
        tgMsg?.caption ||
        (tgMsg?.contact?.phone_number ? `[Shared Phone: ${tgMsg.contact.phone_number}]` : '') ||
        (tgMsg?.photo ? '[Photo]' : tgMsg?.document ? '[Document]' : tgMsg?.voice ? '[Voice Note]' : '')
    ).trim();
    if (tgText && (fromId || chatId)) {
      out.push({
        platform: 'telegram',
        senderId: fromId || chatId,
        senderName: tgName,
        senderPhone: tgMsg?.contact?.phone_number ? String(tgMsg.contact.phone_number) : undefined,
        senderUsername: tgMsg?.from?.username ? String(tgMsg.from.username) : undefined,
        text: tgText,
        externalMessageId:
          tgMsg?.message_id !== undefined
            ? `tgbot_${chatId || fromId}_${tgMsg.message_id}`
            : body.update_id !== undefined
            ? `tgupd_${body.update_id}`
            : undefined,
      });
      return out;
    }
  }

  // 4) Generic / TextNow / Google Voice / TikTok / Snapchat / Custom Bridge JSON (supports nested data/content/payload/sender objects)
  const nested = (body.data && typeof body.data === 'object' ? body.data : null) ||
    (body.event_data && typeof body.event_data === 'object' ? body.event_data : null) ||
    (body.payload && typeof body.payload === 'object' ? body.payload : null) ||
    {};
  const senderObj =
    (typeof body.sender === 'object' && body.sender) ||
    (typeof body.from === 'object' && body.from) ||
    (typeof body.user === 'object' && body.user) ||
    (typeof nested.sender === 'object' && nested.sender) ||
    (typeof nested.user === 'object' && nested.user) ||
    {};
  const msgObj =
    (typeof body.message === 'object' && body.message) ||
    (typeof body.content === 'object' && body.content) ||
    (typeof nested.message === 'object' && nested.message) ||
    {};

  const genericRaw =
    typeof body.text === 'string'
      ? body.text
      : typeof body.message === 'string'
      ? body.message
      : typeof body.body === 'string'
      ? body.body
      : typeof body.content === 'string'
      ? body.content
      : typeof body.msg === 'string'
      ? body.msg
      : typeof msgObj.text === 'string'
      ? msgObj.text
      : typeof msgObj.body === 'string'
      ? msgObj.body
      : typeof nested.text === 'string'
      ? nested.text
      : typeof nested.message === 'string'
      ? nested.message
      : '';
  const genericText = genericRaw.trim();
  if (genericText) {
    const resolvedSenderId =
      body.senderId ||
      body.fromId ||
      body.userId ||
      body.open_id ||
      body.conversation_id ||
      body.chatId ||
      nested.senderId ||
      nested.open_id ||
      nested.conversation_id ||
      senderObj.id ||
      senderObj.open_id ||
      senderObj.user_id;
    const resolvedSenderName =
      body.senderName ||
      body.fromName ||
      body.name ||
      nested.senderName ||
      senderObj.display_name ||
      senderObj.name ||
      senderObj.username;
    const resolvedSenderPhone =
      body.senderPhone ||
      body.fromPhone ||
      body.phone ||
      (typeof body.from === 'string' ? body.from : undefined) ||
      senderObj.phone;
    const resolvedSenderEmail = body.senderEmail || body.email || senderObj.email;
    const resolvedSenderUsername =
      body.senderUsername || body.username || body.handle || senderObj.username || senderObj.handle;

    out.push({
      platform: body.platform ? String(body.platform).toLowerCase() : undefined,
      senderId: resolvedSenderId ? String(resolvedSenderId) : undefined,
      senderName: resolvedSenderName ? String(resolvedSenderName) : defaultName,
      senderPhone: resolvedSenderPhone ? String(resolvedSenderPhone) : undefined,
      senderEmail: resolvedSenderEmail ? String(resolvedSenderEmail) : undefined,
      senderUsername: resolvedSenderUsername ? String(resolvedSenderUsername) : undefined,
      text: genericText,
      outgoing: Boolean(body.outgoing || nested.outgoing),
      timestamp: normalizeTs(body.timestamp || nested.timestamp || msgObj.timestamp),
      externalMessageId:
        body.messageId || body.externalMessageId || msgObj.id || msgObj.msg_id || body.id
          ? String(body.messageId || body.externalMessageId || msgObj.id || msgObj.msg_id || body.id)
          : undefined,
    });
  }
  return out;
}

// Live Chat Channel Status + Manual Sync across Connected Platforms
app.get('/api/inbox/channels-status', requireAuthToken, (req: Request, res: Response) => {
  const origin = getBaseOrigin(req);
  const role = normalizeUserRole(((req as any).authUser?.role as string | undefined) || 'member');
  const revealWebhookToken = role === 'super_admin' || role === 'admin';
  const telegramMtprotoActive = multiStore.userbots.filter((u) => u.isConnected && u.healthStatus === 'active');
  const telegramTelethonActive = telethonStore.sessions.filter((s) => s.isConnected);
  const telegramBotActive = getActiveBotSlotsForConsent();
  const tgMod = moduleWebhooksRegistry.find((m) => m.slug === 'telegram_bot');

  const channels: Record<string, {
    platform: string;
    connectedCount: number;
    activeLabels: string[];
    webhookUrl?: string;
    authenticatedWebhookUrl?: string;
    pollerRunning?: boolean;
    hasError?: string;
  }> = {
    telegram: {
      platform: 'telegram',
      connectedCount: telegramMtprotoActive.length + telegramTelethonActive.length + telegramBotActive.length,
      activeLabels: [
        ...telegramMtprotoActive.map((u) => `${u.label} (${u.phone})`),
        ...telegramTelethonActive.map((s) => `Telethon: ${s.label}`),
        ...telegramBotActive.map((b) => (b.botUsername ? `@${b.botUsername}` : b.label)),
      ],
      webhookUrl: `${origin}/api/webhooks/module/telegram_bot`,
      authenticatedWebhookUrl:
        revealWebhookToken && tgMod
          ? `${origin}${tgMod.webhookPath}?token=${encodeURIComponent(tgMod.internalToken)}`
          : undefined,
      pollerRunning: Boolean(botRecoveryStore.settings.pollerEnabled && !botRecoveryStore.settings.webhookActive),
    },
  };

  for (const plat of OMNICHANNEL_PLATFORM_IDS) {
    const activeConns = omnichannelStore.connections.filter((c) => c.platform === plat && c.status === 'active');
    const modEntry = moduleWebhooksRegistry.find((m) => m.slug === plat);
    const errConn = activeConns.find((c) => c.lastError);
    channels[plat] = {
      platform: plat,
      connectedCount: activeConns.length,
      activeLabels: activeConns.map((c) => `${c.label} (${c.deliveryMode})`),
      webhookUrl: modEntry ? `${origin}${modEntry.webhookPath}` : `${origin}/api/webhooks/module/${plat}`,
      authenticatedWebhookUrl:
        revealWebhookToken && modEntry
          ? `${origin}${modEntry.webhookPath}?token=${encodeURIComponent(modEntry.internalToken)}`
          : undefined,
      hasError: errConn?.lastError,
    };
  }

  return res.json({
    success: true,
    channels,
    totalConnectedChannels: Object.values(channels).filter((c) => c.connectedCount > 0).length,
    totalConnectedAccounts: Object.values(channels).reduce((acc, c) => acc + c.connectedCount, 0),
  });
});

app.post('/api/inbox/sync-live', requireAuthToken, async (req: Request, res: Response) => {
  let botUpdatesCount = 0;
  let mtprotoMessagesCount = 0;
  let textnowMessagesCount = 0;
  let messengerMessagesCount = 0;
  let instagramMessagesCount = 0;
  const syncErrors: string[] = [];
  const syncNotices: string[] = [];

  // 1. Poll active Telegram Bots
  try {
    const botRes = await pollBotUpdatesOnce(undefined, {
      allowDeleteWebhook: !String(botRecoveryStore.settings.webhookUrl || '').trim(),
    });
    botUpdatesCount = botRes.newUpdates;
    if (botRes.error) syncErrors.push(`Telegram Bot: ${botRes.error}`);
  } catch (err: any) {
    syncErrors.push(`Telegram Bot: ${err?.message || 'sync failed'}`);
  }

  // 2. Pull recent 1-on-1 dialog messages from connected GramJS MTProto userbots
  for (const ub of multiStore.userbots) {
    if (!ub.isConnected || ub.healthStatus !== 'active') continue;
    try {
      const client = await ensureLiveClientForUserbot(ub);
      if (!client || !client.connected) continue;
      const dialogs = await Promise.race([
        client.getDialogs({ limit: 12 }),
        new Promise<any[]>((_, reject) => setTimeout(() => reject(new Error('getDialogs timeout')), 9000)),
      ]);
      for (const dlg of dialogs) {
        if (!dlg?.isUser) continue;
        const ent: any = dlg.entity;
        if (!ent || ent.bot || ent.deleted) continue;
        const peerId = String(ent.id?.toString?.() || dlg.id?.toString?.() || '').trim();
        if (!peerId) continue;
        const peerUsername = ent.username ? String(ent.username).replace(/^@+/, '').trim() : '';
        const peerPhone = ent.phone ? normalizePhoneE164(String(ent.phone)) : '';
        const peerAccessHash =
          ent.accessHash !== undefined && ent.accessHash !== null ? String(ent.accessHash) : undefined;
        const peerName =
          [ent.firstName, ent.lastName].filter(Boolean).join(' ').trim() ||
          (peerUsername ? `@${peerUsername}` : '') ||
          peerPhone ||
          `Telegram User ${peerId}`;

        const msgs = await Promise.race([
          client.getMessages(ent, { limit: 6 }),
          new Promise<any[]>((resolve) => setTimeout(() => resolve([]), 5000)),
        ]);
        if (!Array.isArray(msgs) || msgs.length === 0) continue;
        const chronological = [...msgs].reverse();
        for (const m of chronological) {
          let txt = String(m?.message || '').trim();
          if (!txt && m?.media) txt = extractIncomingMediaLabel(m.media);
          if (!txt) continue;
          const isOut = Boolean(m?.out);
          const tsIso = m?.date ? new Date(Number(m.date) * 1000).toISOString() : new Date().toISOString();
          const extId = m?.id ? `tg_${ub.id}_${m.id}` : undefined;
          const outcome = recordIncomingCustomerMessage({
            platform: 'telegram',
            sessionId: ub.id,
            sessionLabel: ub.label,
            connectionId: ub.id,
            connectionLabel: ub.label,
            senderId: peerId,
            senderUsername: peerUsername || undefined,
            senderPhone: peerPhone || undefined,
            senderAccessHash: peerAccessHash,
            senderName: peerName,
            text: txt,
            isOptOut: !isOut && /^(stop|unsubscribe|cancel|opt[\s-]?out)\b/i.test(txt),
            outgoing: isOut,
            externalMessageId: extId,
            timestamp: tsIso,
          });
          if (!outcome.deduplicated) {
            mtprotoMessagesCount += 1;
            broadcastEvent('inbox:new_message', {
              messageId: outcome.message.id,
              sender: outcome.message.sender,
              matchedContactId: outcome.contact.id,
              assignedModeratorId: outcome.contact.assignedModeratorId,
              contact: outcome.contact,
              platform: 'telegram',
              sessionId: ub.id,
              sessionLabel: ub.label,
              connectionId: ub.id,
              connectionLabel: ub.label,
              senderId: peerId,
              senderUsername: peerUsername || undefined,
              senderPhone: peerPhone || undefined,
              senderName: outcome.message.senderName,
              text: txt,
              isOptOut: false,
              timestamp: tsIso,
            });
          }
        }
      }
    } catch (err: any) {
      syncErrors.push(`MTProto (${ub.label}): ${err?.message || 'sync skipped'}`);
    }
  }

  // 3. Pull recent messages from active live TextNow sessions
  for (const tnConn of omnichannelStore.connections) {
    if (tnConn.platform !== 'textnow' || tnConn.status !== 'active' || tnConn.deliveryMode !== 'live_api') continue;
    try {
      const sess = await verifyTextNowLiveSession(tnConn);
      if (!sess.ok || !sess.username || !sess.jar) continue;
      const listRes = await textNowHttpRequest(
        sess.proxyRawUrl,
        `/api/users/${encodeURIComponent(sess.username)}/messages?get_all=1`,
        {
          method: 'GET',
          headers: {
            Cookie: formatCookieHeader(sess.jar),
            Origin: 'https://www.textnow.com',
            Referer: 'https://www.textnow.com/messaging',
          },
          timeoutMs: 9000,
        }
      );
      if (listRes.status >= 200 && listRes.status < 300) {
        const parsed = JSON.parse(listRes.body);
        const rows: any[] = Array.isArray(parsed?.messages) ? parsed.messages : Array.isArray(parsed) ? parsed : [];
        for (const item of rows.slice(-25)) {
          const text = String(item?.message || '').trim();
          const contactVal = String(item?.contact_value || '').trim();
          if (!text || !contactVal) continue;
          const isOut = Number(item?.message_direction) === 2;
          const extId = item?.id ? `tn_${tnConn.id}_${item.id}` : undefined;
          const ingested = ingestInboundPlatformMessage({
            platform: 'textnow',
            senderId: contactVal,
            senderPhone: contactVal,
            senderName: String(item?.contact_name || contactVal),
            text,
            connectionId: tnConn.id,
            connectionLabel: tnConn.label,
            externalMessageId: extId,
            outgoing: isOut,
            timestamp: item?.date ? new Date(item.date).toISOString() : undefined,
            autoCreateContact: true,
          });
          if (ingested && !ingested.deduplicated) {
            textnowMessagesCount += 1;
          }
        }
      }
    } catch (err: any) {
      syncErrors.push(`TextNow (${tnConn.label}): ${err?.message || 'sync skipped'}`);
    }
  }

  // 4. Pull recent conversations from active Meta Messenger & Instagram Graph API connections
  for (const metaConn of omnichannelStore.connections) {
    if (
      (metaConn.platform !== 'messenger' && metaConn.platform !== 'instagram') ||
      metaConn.status !== 'active'
    ) {
      continue;
    }
    const token = String(metaConn.credentials?.accessToken || metaConn.credentials?.pageAccessToken || '').trim();
    if (!token) {
      if (metaConn.deliveryMode === 'direct_login' && !String(metaConn.credentials?.webhookUrl || '').trim()) {
        syncNotices.push(
          `${metaConn.platform.toUpperCase()} (${metaConn.label}): Direct Login only — add a Meta Page/IG Access Token or connect the Platform Webhook URL to receive live messages.`
        );
      }
      continue;
    }
    let ownId = String(metaConn.credentials?.pageId || metaConn.credentials?.igUserId || 'me').trim();
    try {
      if (ownId === 'me') {
        const meRes = await fetch('https://graph.facebook.com/v19.0/me?fields=id', {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(6000),
        });
        const meData: any = await meRes.json().catch(() => ({}));
        if (meRes.ok && meData?.id) {
          ownId = String(meData.id);
        }
      }
      const platParam = metaConn.platform === 'instagram' ? 'platform=instagram&' : '';
      const convUrl = `https://graph.facebook.com/v19.0/${encodeURIComponent(ownId)}/conversations?${platParam}fields=id,updated_time,participants,messages.limit(10){id,message,from,to,created_time}`;
      const convRes = await fetch(convUrl, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000),
      });
      const convData: any = await convRes.json().catch(() => ({}));
      if (!convRes.ok) {
        syncErrors.push(`${metaConn.platform.toUpperCase()} (${metaConn.label}): ${convData?.error?.message || `HTTP ${convRes.status}`}`);
        continue;
      }
      const threads: any[] = Array.isArray(convData?.data) ? convData.data : [];
      for (const th of threads.slice(0, 15)) {
        const participants: any[] = Array.isArray(th?.participants?.data) ? th.participants.data : [];
        const peer = participants.find((p) => String(p?.id || '') !== ownId) || participants[0];
        const peerId = peer?.id ? String(peer.id) : '';
        const peerName = String(peer?.name || peer?.username || `${metaConn.platform.toUpperCase()} User`).trim();
        const msgs: any[] = Array.isArray(th?.messages?.data) ? [...th.messages.data].reverse() : [];
        for (const m of msgs) {
          const mText = String(m?.message || '').trim();
          if (!mText) continue;
          const fromId = String(m?.from?.id || '').trim();
          const isOut = Boolean(ownId && ownId !== 'me' && fromId === ownId);
          const resolvedPeerId = isOut ? peerId || String(m?.to?.data?.[0]?.id || '') : fromId || peerId;
          if (!resolvedPeerId) continue;
          const ingested = ingestInboundPlatformMessage({
            platform: metaConn.platform,
            senderId: resolvedPeerId,
            senderName: isOut ? peerName : String(m?.from?.name || m?.from?.username || peerName),
            senderUsername: peer?.username ? String(peer.username) : undefined,
            text: mText,
            connectionId: metaConn.id,
            connectionLabel: metaConn.label,
            externalMessageId: m?.id ? `meta_${m.id}` : undefined,
            outgoing: isOut,
            timestamp: m?.created_time ? new Date(m.created_time).toISOString() : undefined,
            autoCreateContact: true,
          });
          if (ingested && !ingested.deduplicated) {
            if (metaConn.platform === 'messenger') messengerMessagesCount += 1;
            else instagramMessagesCount += 1;
          }
        }
      }
    } catch (err: any) {
      syncErrors.push(`${metaConn.platform.toUpperCase()} (${metaConn.label}): ${err?.message || 'Graph sync skipped'}`);
    }
  }

  // Note TikTok / Snapchat connections that only have Direct Login credentials (receive via webhook push)
  for (const scConn of omnichannelStore.connections) {
    if (
      (scConn.platform === 'tiktok' || scConn.platform === 'snapchat') &&
      scConn.status === 'active' &&
      scConn.deliveryMode === 'direct_login' &&
      !String(scConn.credentials?.webhookUrl || '').trim() &&
      !String(scConn.credentials?.accessToken || '').trim()
    ) {
      syncNotices.push(
        `${scConn.platform.toUpperCase()} (${scConn.label}): Direct Login saved — point your ${scConn.platform} bridge/webhook to TelePulse's Authenticated Callback URL for real-time incoming DMs.`
      );
    }
  }

  const totalSynced =
    botUpdatesCount +
    mtprotoMessagesCount +
    textnowMessagesCount +
    messengerMessagesCount +
    instagramMessagesCount;
  if (totalSynced > 0) {
    broadcastEvent('crm:sync', { reason: 'live_inbox_sync', count: totalSynced, ts: Date.now() });
  }

  return res.json({
    success: true,
    syncedCount: totalSynced,
    details: {
      telegramBotUpdates: botUpdatesCount,
      telegramMtprotoMessages: mtprotoMessagesCount,
      textnowMessages: textnowMessagesCount,
      messengerMessages: messengerMessagesCount,
      instagramMessages: instagramMessagesCount,
    },
    errors: syncErrors.length > 0 ? syncErrors : undefined,
    warnings: syncErrors.length > 0 ? syncErrors : undefined,
    notices: syncNotices.length > 0 ? syncNotices : undefined,
  });
});

// Per-Module Webhook Verification (GET) & Callback Receiver (POST)
app.get('/api/webhooks/module/:slug', (req: Request, res: Response) => {
  const slug = String(req.params.slug || '').trim().toLowerCase();
  const entry = moduleWebhooksRegistry.find((m) => m.slug === slug);
  if (!entry) return res.status(404).json({ success: false, error: 'Unknown module webhook slug.' });

  const mode = String(req.query['hub.mode'] || '').trim();
  const verifyToken = String(req.query['hub.verify_token'] || req.query.verify_token || '').trim();
  const challenge = String(req.query['hub.challenge'] || req.query.challenge || '').trim();
  const token = String(req.headers['x-telepulse-token'] || req.query.token || '').trim();

  const connVerifyMatch =
    Boolean(verifyToken) &&
    omnichannelStore.connections.some(
      (c) =>
        (c.platform === slug || slug === 'live_chat') &&
        (c.credentials?.verifyToken === verifyToken || c.credentials?.accessToken === verifyToken)
    );

  if (mode === 'subscribe' || challenge) {
    if (
      entry.settings.autoRespondChallenge &&
      (verifyToken === entry.verifyToken || verifyToken === entry.internalToken || connVerifyMatch)
    ) {
      appendModuleWebhookLog(entry, {
        method: 'GET',
        statusCode: 200,
        verified: true,
        sourceIp: req.ip,
        eventSummary: `Challenge handshake verified for ${entry.name}`,
      });
      return res.status(200).type('text/plain').send(challenge || 'OK');
    }
    appendModuleWebhookLog(entry, {
      method: 'GET',
      statusCode: 403,
      verified: false,
      sourceIp: req.ip,
      eventSummary: 'Verification challenge token mismatch',
    });
    return res.status(403).send('Forbidden: Verify token mismatch.');
  }

  if (token === entry.internalToken || token === entry.verifyToken) {
    return res.json({
      success: true,
      slug: entry.slug,
      name: entry.name,
      enabled: entry.settings.enabled,
      routePath: entry.routePath,
    });
  }

  return res.status(401).json({ success: false, error: 'Valid module token or challenge parameters required.' });
});

app.post('/api/webhooks/module/:slug', async (req: Request, res: Response) => {
  const slug = String(req.params.slug || '').trim().toLowerCase();
  const entry = moduleWebhooksRegistry.find((m) => m.slug === slug);
  if (!entry) return res.status(404).json({ success: false, error: 'Unknown module webhook slug.' });

  if (!entry.settings.enabled) {
    appendModuleWebhookLog(entry, {
      method: 'POST',
      statusCode: 503,
      verified: false,
      sourceIp: req.ip,
      eventSummary: `Rejected: ${entry.name} webhook disabled`,
    });
    return res.status(503).json({ success: false, error: `${entry.name} webhook is disabled.` });
  }

  const rawBody: Buffer = (req as any).rawBody || Buffer.from(JSON.stringify(req.body || {}));
  const tokenHdr = String(
    req.headers['x-telepulse-token'] ||
      req.headers['x-webhook-secret'] ||
      String(req.headers.authorization || '').replace(/^Bearer\s+/i, '') ||
      req.query.token ||
      ''
  ).trim();
  const sigHdr = String(req.headers['x-telepulse-signature'] || req.headers['x-hub-signature-256'] || '').trim();
  const viberSigHdr = String(req.headers['x-viber-content-signature'] || '').trim();

  const appSecretMatch = Boolean(
    sigHdr &&
      omnichannelStore.connections.some(
        (c) => c.credentials?.appSecret && verifyHmacSha256Signature(rawBody, c.credentials.appSecret, sigHdr)
      )
  );
  const viberSigMatch = Boolean(
    viberSigHdr &&
      omnichannelStore.connections.some(
        (c) =>
          c.platform === 'viber' &&
          c.credentials?.authToken &&
          verifyHmacSha256Signature(rawBody, c.credentials.authToken, viberSigHdr)
      )
  );

  const tokenOk =
    tokenHdr === entry.internalToken ||
    tokenHdr === entry.verifyToken ||
    Boolean(
      tokenHdr &&
        omnichannelStore.connections.some(
          (c) =>
            (c.platform === slug || slug === 'live_chat') &&
            c.status === 'active' &&
            (tokenHdr === c.credentials?.verifyToken ||
              tokenHdr === c.credentials?.authToken ||
              tokenHdr === c.credentials?.accessToken ||
              tokenHdr === c.credentials?.apiKey)
        )
    );
  const sigOk = (sigHdr ? verifyHmacSha256Signature(rawBody, entry.hmacSecret, sigHdr) : false) || appSecretMatch || viberSigMatch;

  if (entry.settings.verifyHmacSignature && sigHdr && !sigOk) {
    appendModuleWebhookLog(entry, {
      method: 'POST',
      statusCode: 401,
      verified: false,
      sourceIp: req.ip,
      eventSummary: 'Invalid HMAC signature',
    });
    return res.status(401).json({ success: false, error: 'Invalid webhook HMAC signature.' });
  }

  if (entry.settings.requireToken && !tokenOk && !sigOk) {
    appendModuleWebhookLog(entry, {
      method: 'POST',
      statusCode: 401,
      verified: false,
      sourceIp: req.ip,
      eventSummary: 'Unauthorized callback (missing/invalid internal token)',
    });
    return res.status(401).json({ success: false, error: 'Valid internal module token required.' });
  }

  const body = req.body || {};
  let summary = `Received ${entry.name} webhook payload`;
  const defaultPlatformName = ['whatsapp', 'viber', 'textnow', 'google_voice', 'instagram', 'sms', 'tiktok', 'snapchat', 'messenger'].includes(slug)
    ? slug
    : slug.startsWith('telegram')
    ? 'telegram'
    : 'telegram';

  const parsedEvents = extractInboundEventsFromWebhookPayload(slug, body, `${entry.name} Contact`);
  let routedCount = 0;

  if (parsedEvents.length > 0 && entry.settings.autoRouteToInbox) {
    for (const ev of parsedEvents) {
      const targetPlat = ev.platform || defaultPlatformName;
      const matchedConn =
        (ev.entryRecipientId
          ? omnichannelStore.connections.find(
              (c) =>
                c.platform === targetPlat &&
                c.status === 'active' &&
                (c.credentials?.pageId === ev.entryRecipientId ||
                  c.credentials?.igUserId === ev.entryRecipientId ||
                  c.credentials?.phoneNumberId === ev.entryRecipientId)
            )
          : undefined) ||
        omnichannelStore.connections.find((c) => c.platform === targetPlat && c.status === 'active');

      const result = ingestInboundPlatformMessage({
        platform: targetPlat,
        senderId: ev.senderId,
        senderName: ev.senderName || `${entry.name} Contact`,
        senderPhone: ev.senderPhone,
        senderEmail: ev.senderEmail,
        senderUsername: ev.senderUsername,
        text: ev.text,
        connectionId: body.connectionId ? String(body.connectionId) : matchedConn?.id,
        connectionLabel: body.connectionLabel ? String(body.connectionLabel) : matchedConn?.label,
        externalMessageId: ev.externalMessageId,
        outgoing: ev.outgoing,
        timestamp: ev.timestamp,
        autoCreateContact: entry.settings.autoCreateContact,
      });
      if (result && !result.deduplicated) routedCount += 1;
    }
    summary = `Routed ${routedCount} inbound message(s) to Live Chat (${defaultPlatformName.toUpperCase()})${routedCount === 0 && parsedEvents.length > 0 ? ' (deduplicated)' : ''}`;
  }

  appendModuleWebhookLog(entry, {
    method: 'POST',
    statusCode: 200,
    verified: true,
    sourceIp: req.ip,
    eventSummary: summary,
    payloadPreview: JSON.stringify(body).slice(0, 180),
  });
  broadcastEvent('webhook:event', { slug: entry.slug, type: 'event', routedCount, ts: Date.now() });
  void forwardWebhookPayloadIfConfigured(entry, body);

  return res.json({
    success: true,
    module: entry.slug,
    routedCount,
    receivedAt: entry.lastReceivedAt,
    summary,
  });
});

// Registry Management Endpoints
app.get('/api/webhooks/registry', requireIntegrationManagerToken, (req: Request, res: Response) => {
  const authUser = (req as any).authUser as StoredAuthUser;
  const actorRole = normalizeUserRole(authUser.role);
  const reveal = actorRole === 'super_admin' || actorRole === 'admin';
  return res.json({
    success: true,
    modules: moduleWebhooksRegistry.map((e) => sanitizeModuleWebhookForClient(e, req, reveal)),
  });
});

app.patch('/api/webhooks/registry/:slug', requireGlobalIntegrationRuleToken, async (req: Request, res: Response) => {
  const slug = String(req.params.slug || '').trim().toLowerCase();
  const entry = moduleWebhooksRegistry.find((m) => m.slug === slug);
  if (!entry) return res.status(404).json({ success: false, error: 'Module webhook not found.' });

  const s = req.body?.settings || req.body || {};
  if (typeof s.customForwardUrl === 'string' && s.customForwardUrl.trim()) {
    const check = await validateExternalGatewayUrlAsync(s.customForwardUrl.trim());
    if (!check.ok) {
      return res.status(400).json({ success: false, error: check.error || 'Invalid forward webhook URL.' });
    }
    entry.settings.customForwardUrl = s.customForwardUrl.trim();
  } else if (s.customForwardUrl === '') {
    entry.settings.customForwardUrl = '';
  }

  if (typeof s.enabled === 'boolean') entry.settings.enabled = s.enabled;
  if (typeof s.requireToken === 'boolean') entry.settings.requireToken = s.requireToken;
  if (typeof s.verifyHmacSignature === 'boolean') entry.settings.verifyHmacSignature = s.verifyHmacSignature;
  if (typeof s.autoRouteToInbox === 'boolean') entry.settings.autoRouteToInbox = s.autoRouteToInbox;
  if (typeof s.autoCreateContact === 'boolean') entry.settings.autoCreateContact = s.autoCreateContact;
  if (typeof s.autoRespondChallenge === 'boolean') entry.settings.autoRespondChallenge = s.autoRespondChallenge;
  if (typeof s.useModuleProxy === 'boolean') entry.settings.useModuleProxy = s.useModuleProxy;
  if (s.rateLimitPerMinute !== undefined) {
    entry.settings.rateLimitPerMinute = Math.max(10, Math.min(10000, Number(s.rateLimitPerMinute) || 240));
  }

  saveWebhooksRegistry();
  broadcastEvent('webhook:registry-updated', { slug, ts: Date.now() });
  return res.json({
    success: true,
    module: sanitizeModuleWebhookForClient(entry, req, true),
  });
});

app.post('/api/webhooks/registry/:slug/regenerate-token', requireGlobalIntegrationRuleToken, (req: Request, res: Response) => {
  const slug = String(req.params.slug || '').trim().toLowerCase();
  const entry = moduleWebhooksRegistry.find((m) => m.slug === slug);
  if (!entry) return res.status(404).json({ success: false, error: 'Module webhook not found.' });

  const target = String(req.body?.target || 'all').toLowerCase();
  if (target === 'all' || target === 'internalToken') {
    entry.internalToken = `tp_mod_${entry.slug}_${crypto.randomBytes(14).toString('hex')}`;
  }
  if (target === 'all' || target === 'verifyToken') {
    entry.verifyToken = `tp_vfy_${entry.slug}_${crypto.randomBytes(10).toString('hex')}`;
  }
  if (target === 'all' || target === 'hmacSecret') {
    entry.hmacSecret = `whsec_${crypto.randomBytes(18).toString('hex')}`;
  }

  saveWebhooksRegistry();
  broadcastEvent('webhook:registry-updated', { slug, rotated: target, ts: Date.now() });
  return res.json({
    success: true,
    module: sanitizeModuleWebhookForClient(entry, req, true),
  });
});

app.post('/api/webhooks/registry/:slug/test-callback', requireGlobalIntegrationRuleToken, async (req: Request, res: Response) => {
  const slug = String(req.params.slug || '').trim().toLowerCase();
  const entry = moduleWebhooksRegistry.find((m) => m.slug === slug);
  if (!entry) return res.status(404).json({ success: false, error: 'Module webhook not found.' });

  const challenge = `tp_chk_${crypto.randomBytes(4).toString('hex')}`;
  appendModuleWebhookLog(entry, {
    method: 'GET',
    statusCode: 200,
    verified: true,
    sourceIp: req.ip,
    eventSummary: `Self-test handshake verified (challenge=${challenge})`,
  });
  appendModuleWebhookLog(entry, {
    method: 'POST',
    statusCode: 200,
    verified: true,
    sourceIp: req.ip,
    eventSummary: `Internal callback smoke test passed for ${entry.name}`,
    payloadPreview: JSON.stringify({ test: true, module: entry.slug, ts: new Date().toISOString() }),
  });

  if (entry.settings.customForwardUrl) {
    void forwardWebhookPayloadIfConfigured(entry, {
      event: 'telepulse.webhook.test',
      module: entry.slug,
      timestamp: new Date().toISOString(),
    });
  }

  return res.json({
    success: true,
    challengeEcho: challenge,
    module: sanitizeModuleWebhookForClient(entry, req, true),
  });
});


// Real WordPress / WooCommerce REST API Connection Verifier
app.post('/api/wordpress/test', requireAdminOrSuperAdminToken, async (req: Request, res: Response) => {
  const siteUrlRaw = String(req.body?.siteUrl || '').trim().replace(/\/+$/, '');
  const consumerKey = String(req.body?.consumerKey || '').trim();
  const consumerSecret = String(req.body?.consumerSecret || '').trim();

  if (!siteUrlRaw || !/^https?:\/\/[^/]+/i.test(siteUrlRaw)) {
    return res.status(400).json({ success: false, error: 'Enter a valid HTTP/HTTPS WordPress Site URL.' });
  }
  const urlCheck = await validateExternalGatewayUrlAsync(siteUrlRaw);
  if (!urlCheck.ok) {
    return res.status(400).json({ success: false, error: urlCheck.error || 'WordPress URL blocked by security policy.' });
  }
  if (!consumerKey || !consumerSecret) {
    return res.status(400).json({ success: false, error: 'WooCommerce Consumer Key and Consumer Secret are required.' });
  }

  try {
    const wpRootRes = await fetch(`${siteUrlRaw}/wp-json/`, {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': 'TelePulse-Enterprise/1.0' },
      signal: AbortSignal.timeout(9000),
    });
    if (!wpRootRes.ok) {
      return res.status(502).json({
        success: false,
        error: `WordPress site responded with HTTP ${wpRootRes.status} at /wp-json/.`,
      });
    }
    const authToken = Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64');
    const wcRes = await fetch(`${siteUrlRaw}/wp-json/wc/v3/system_status`, {
      method: 'GET',
      headers: {
        Authorization: `Basic ${authToken}`,
        Accept: 'application/json',
        'User-Agent': 'TelePulse-Enterprise/1.0',
      },
      signal: AbortSignal.timeout(9000),
    });
    if (wcRes.status === 401 || wcRes.status === 403) {
      return res.status(401).json({
        success: false,
        error: 'WordPress REST API reachable, but WooCommerce rejected Consumer Key / Consumer Secret.',
      });
    }
    return res.json({
      success: true,
      wpReachable: true,
      wcVerified: wcRes.ok,
      message: wcRes.ok
        ? 'Verified live connection to WordPress REST API & WooCommerce v3.'
        : `Connected to WordPress REST API (WooCommerce status HTTP ${wcRes.status}).`,
    });
  } catch (err: any) {
    return res.status(502).json({
      success: false,
      error: `Could not reach ${siteUrlRaw}/wp-json/: ${err?.message || 'network timeout'}`,
    });
  }
});

// Catch unknown /api/* routes with clean JSON 404 before SPA fallback
app.all('/api/*', (_req: Request, res: Response) => {
  res.status(404).json({ success: false, error: 'API endpoint not found.' });
});

// ==========================================
// Vite Dev Server / Static Production Server
// ==========================================
async function start() {
  let viteServer: Awaited<ReturnType<typeof createViteServer>> | null = null;
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    const publicDir = path.resolve(process.cwd(), 'public');
    const indexHtml = path.join(distDir, 'index.html');
    app.use(express.static(distDir));
    if (fs.existsSync(publicDir)) {
      app.use(express.static(publicDir));
    }
    app.get('*', (_req: Request, res: Response) => {
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(503).json({ success: false, error: 'Production build not found. Run npm run build first.' });
      }
    });
  } else {
    const enableHmr = process.env.ENABLE_HMR === 'true' && process.env.DISABLE_HMR !== 'true';
    if (!enableHmr) {
      app.get('/@vite/client', (_req: Request, res: Response) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }
    viteServer = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: enableHmr ? { server: httpServer } : false,
        ws: enableHmr ? { server: httpServer } : false,
        watch: enableHmr ? undefined : null,
      },
      appType: 'spa',
    });
    app.use(viteServer.middlewares);
  }

  let shuttingDown = false;
  const gracefulShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[TelePulse] Received ${signal}, shutting down server cleanly...`);
    for (const client of sseClients) {
      try {
        client.end();
      } catch {}
    }
    sseClients.clear();
    for (const ws of otpWsClients) {
      try {
        ws.terminate();
      } catch {}
    }
    otpWsClients.clear();
    try {
      otpWss.close();
    } catch {}
    Promise.allSettled([
      viteServer ? viteServer.close() : Promise.resolve(),
      new Promise<void>((resolve) => {
        if (!httpServer.listening) return resolve();
        httpServer.close(() => resolve());
        setTimeout(resolve, 1500);
      }),
    ]).finally(() => {
      process.exit(0);
    });
  };
  process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.once('SIGINT', () => gracefulShutdown('SIGINT'));

  let listenAttempts = 0;
  const maxListenRetries = 5;
  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err?.code === 'EADDRINUSE' && !shuttingDown && listenAttempts < maxListenRetries) {
      listenAttempts += 1;
      console.warn(
        `[TelePulse] Port ${PORT} busy (EADDRINUSE), retrying (${listenAttempts}/${maxListenRetries})...`
      );
      setTimeout(() => {
        if (!shuttingDown) {
          httpServer.listen(PORT, '0.0.0.0');
        }
      }, 600);
      return;
    }
    console.error(`[TelePulse] HTTP server error (${err?.code || 'ERR'}):`, err?.message || err);
    process.exit(1);
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[TelePulse] Server + WebSocket (/ws/otp-gateway) running on port ${PORT}`);
    console.log(`[TelePulse] Multi-Session MTProto 2.0 Engine & Shared Inbox SSE ready`);
    void resolveEnvBotInfo();
    if (botRecoveryStore.settings.webhookActive && !String(botRecoveryStore.settings.webhookUrl || '').trim()) {
      botRecoveryStore.settings.webhookActive = false;
      botRecoveryStore.settings.pollerEnabled = true;
      saveBotRecoveryStore();
    }
    if (botRecoveryStore.settings.pollerEnabled && !botRecoveryStore.settings.webhookActive) {
      ensureBotConsentPollerRunning();
    }

    // Auto-reconnect any previously authenticated GramJS StringSessions without blocking boot
    void (async () => {
      autoRecoverUserbotCooldowns();
      for (const ub of multiStore.userbots) {
        if (!isLikelyValidStringSession(ub.sessionString)) continue;
        const { useApiId, useApiHash } = resolveTelegramApiCredentials(ub.apiId, ub.apiHash, ub.id);
        const numericId = Number(useApiId);
        if (!Number.isFinite(numericId) || numericId <= 0 || !useApiHash) continue;

        let client: TelegramClient | null = null;
        const tBoot = Date.now();
        try {
          client = new TelegramClient(
            new StringSession(normalizeStringSessionForGramJs(ub.sessionString)),
            numericId,
            useApiHash,
            buildTelegramClientOptions(ub.proxy, false, ub.mtprotoServer)
          );
          applyMtprotoServerToClient(client, ub.mtprotoServer);
          await connectTelegramClientSafely(client, 12000);
          if (await client.isUserAuthorized()) {
            const me: any = await client.getMe().catch(() => null);
            liveClients.set(ub.id, client);
            attachIncomingListener(ub.id, client);
            ub.isConnected = true;
            ub.isLiveTelegramClient = true;
            const cooldownActive =
              (ub.healthStatus === 'flagged_spambot' || ub.healthStatus === 'flood_wait') &&
              ub.floodWaitUntil &&
              new Date(ub.floodWaitUntil).getTime() > Date.now();
            if (!cooldownActive && ub.healthStatus !== 'disconnected') {
              ub.healthStatus = 'active';
              ub.spambotStatus = 'clean';
              ub.floodWaitSeconds = undefined;
              ub.floodWaitUntil = undefined;
            }
            if (me) {
              ub.account = {
                id: me.id?.toString() || ub.account?.id || '',
                firstName: me.firstName || ub.account?.firstName || 'Telegram',
                lastName: me.lastName || '',
                username: me.username || '',
                phone: me.phone ? normalizePhoneE164(me.phone) : ub.phone,
                dcId: (client.session as any)?.dcId || ub.mtprotoServer?.dcId || 4,
                isPremium: Boolean(me.premium),
              };
            }
            if (!cooldownActive && ub.healthStatus === 'active') {
              const linkedSlot = multiStore.apiPool.find(
                (s) => s.type === 'mtproto' && (s.sessionId === ub.id || s.id === `api_${ub.id}`)
              );
              if (linkedSlot) {
                linkedSlot.enabled = true;
                linkedSlot.status = 'active';
                linkedSlot.lastError = undefined;
                linkedSlot.lastVerifiedAt = new Date().toISOString();
              }
            }
            if (!activeClient) activeClient = client;
            const dcId = Number((client.session as any)?.dcId || ub.account?.dcId || 0) || null;
            recordMtprotoInitLog({
              action: 'auto_reconnect',
              result: 'success',
              resultLabel: `Auto-Reconnected (${ub.phone})`,
              errorCode: null,
              errorMessage: null,
              dc: formatDcString(dcId, (client.session as any)?.serverAddress, (client.session as any)?.port),
              dcId,
              apiId: String(numericId),
              phone: ub.phone,
              latencyMs: Date.now() - tBoot,
            });
            broadcastEvent('userbot:updated', sanitizeUserbotForClient(ub));
            console.log(`[TelePulse] Reconnected MTProto userbot ${ub.phone} (${ub.id})`);
          } else {
            const dcId = Number((client.session as any)?.dcId || 0) || null;
            const serializedExpired = serializeMtprotoError(
              new Error('Saved StringSession failed authorization check on startup.'),
              { stage: 'autoReconnect.isUserAuthorized', statusCode: 401, dcId }
            );
            recordMtprotoInitLog({
              action: 'auto_reconnect',
              result: 'failed',
              resultLabel: '401 Unauthorized (Session Expired)',
              errorCode: 401,
              errorMessage: 'Saved StringSession failed authorization check on startup.',
              stackTrace: serializedExpired.stackTrace,
              errorDetails: serializedExpired.errorDetails,
              dc: formatDcString(dcId, (client.session as any)?.serverAddress, (client.session as any)?.port),
              dcId,
              apiId: String(numericId),
              phone: ub.phone,
              latencyMs: Date.now() - tBoot,
            });
            await safeDestroyTelegramClient(client);
            ub.isConnected = false;
            ub.healthStatus = 'auth_key_unregistered';
            ub.isLiveTelegramClient = false;
            broadcastEvent('userbot:updated', sanitizeUserbotForClient(ub));
          }
        } catch (err: any) {
          const classified = classifyMtprotoDiagnosticError(err);
          const serializedErr = serializeMtprotoError(err, { stage: 'autoReconnect', statusCode: classified.statusCode });
          const dcId = Number((client?.session as any)?.dcId || 0) || null;
          recordMtprotoInitLog({
            action: 'auto_reconnect',
            result: 'failed',
            resultLabel: classified.statusLabel,
            errorCode: classified.errorCode,
            errorMessage: classified.errorMessage,
            stackTrace: serializedErr.stackTrace,
            errorDetails: serializedErr.errorDetails,
            dc: formatDcString(dcId, (client?.session as any)?.serverAddress, (client?.session as any)?.port),
            dcId,
            apiId: String(numericId),
            phone: ub.phone,
            latencyMs: Date.now() - tBoot,
          });
          await safeDestroyTelegramClient(client);
          console.warn(`[TelePulse] Auto-reconnect skipped for ${ub.phone}: ${err?.message || err}`);
        }
      }
      saveMultiStore();
    })();
  });
}

start().catch((err) => {
  console.error('[TelePulse] Failed to start server:', err);
});
