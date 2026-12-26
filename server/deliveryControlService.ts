import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export const DELIVERY_CHANNELS = [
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

export type DeliveryChannel = (typeof DELIVERY_CHANNELS)[number];

export type ManagedJobStatus =
  | 'draft'
  | 'queued'
  | 'scheduled'
  | 'running'
  | 'paused'
  | 'stopped'
  | 'completed'
  | 'failed';

export interface KillSwitchState {
  enabled: boolean;
  reason: string;
  activatedAt: string | null;
  activatedBy: string | null;
  updatedAt: string;
}

export interface QuietHoursConfig {
  enabled: boolean;
  timeZone: string;
  startHour: number;
  startMinute: number;
  endHour: number;
  endMinute: number;
  applyToAllChannels: boolean;
  updatedAt: string;
}

export interface CircuitBreakerState {
  channel: DeliveryChannel;
  status: 'closed' | 'open' | 'half_open';
  consecutiveErrors: number;
  errorThreshold: number;
  cooldownSeconds: number;
  cooldownUntil: string | null;
  lastError: string | null;
  lastFailureAt: string | null;
  lastSuccessAt: string | null;
  updatedAt: string;
}

export type SuppressionType = 'phone' | 'email' | 'username' | 'telegram_uid' | 'contact_id';

export interface SuppressionEntry {
  id: string;
  value: string;
  normalizedValue: string;
  type: SuppressionType;
  channel: 'all' | DeliveryChannel;
  reason: string;
  source: string;
  createdAt: string;
  createdBy: string;
}

export interface DeliveryJobLogEntry {
  id: string;
  timestamp: string;
  recipient: string;
  channel: DeliveryChannel;
  status: 'sent' | 'failed' | 'skipped_suppressed' | 'skipped_duplicate' | 'paused';
  detail?: string;
}

export interface PersistentQueueJob {
  campaignId: string;
  campaignName: string;
  channel: DeliveryChannel;
  status: ManagedJobStatus;
  messageText: string;
  messageVariants?: string[];
  sessionIds: string[];
  autoAppendOptOutFooter: boolean;
  minDelaySec: number;
  maxDelaySec: number;
  totalTargets: number;
  sentCount: number;
  failedCount: number;
  skippedCount: number;
  pausedReason?: string | null;
  resumeAt?: string | null;
  cooldownUntil?: string | null;
  scheduledStartAt?: string | null;
  lastProcessedJobId?: string | null;
  consecutiveErrors: number;
  flaggedSessionId?: string | null;
  checkpoints: Array<{
    contactId: string;
    name: string;
    phoneNumber: string;
    telegramUsername?: string;
    telegramUid?: string;
    email?: string;
    optInStatus?: string;
    status: string;
    assignedSessionId?: string;
    assignedSessionLabel?: string;
    sentAt?: string;
    failureReason?: string;
    failureDetail?: string;
  }>;
  logs: DeliveryJobLogEntry[];
  createdAt: string;
  updatedAt: string;
}

interface DeliveryControlStoreData {
  version: number;
  killSwitch: KillSwitchState;
  quietHours: QuietHoursConfig;
  circuitBreakers: Record<DeliveryChannel, CircuitBreakerState>;
  suppressionList: SuppressionEntry[];
  jobs: Record<string, PersistentQueueJob>;
  deliveredKeys: Record<string, string>; // key -> ISO timestamp
}

const STORE_PATH = path.resolve(process.cwd(), '.telepulse-delivery-control.json');
const MAX_LOGS_PER_JOB = 250;
const MAX_DELIVERED_KEYS = 25000;

function createDefaultCircuitBreaker(channel: DeliveryChannel): CircuitBreakerState {
  const defaults: Record<DeliveryChannel, { threshold: number; cooldown: number }> = {
    telegram: { threshold: 4, cooldown: 300 },
    whatsapp: { threshold: 5, cooldown: 180 },
    viber: { threshold: 5, cooldown: 180 },
    instagram: { threshold: 4, cooldown: 300 },
    messenger: { threshold: 4, cooldown: 300 },
    tiktok: { threshold: 3, cooldown: 600 },
    snapchat: { threshold: 3, cooldown: 600 },
    textnow: { threshold: 4, cooldown: 240 },
    google_voice: { threshold: 4, cooldown: 240 },
    sms: { threshold: 6, cooldown: 120 },
  };
  const cfg = defaults[channel];
  return {
    channel,
    status: 'closed',
    consecutiveErrors: 0,
    errorThreshold: cfg.threshold,
    cooldownSeconds: cfg.cooldown,
    cooldownUntil: null,
    lastError: null,
    lastFailureAt: null,
    lastSuccessAt: null,
    updatedAt: new Date().toISOString(),
  };
}

function createDefaultStore(): DeliveryControlStoreData {
  const now = new Date().toISOString();
  const breakers = {} as Record<DeliveryChannel, CircuitBreakerState>;
  for (const ch of DELIVERY_CHANNELS) {
    breakers[ch] = createDefaultCircuitBreaker(ch);
  }
  return {
    version: 1,
    killSwitch: {
      enabled: false,
      reason: '',
      activatedAt: null,
      activatedBy: null,
      updatedAt: now,
    },
    quietHours: {
      enabled: false,
      timeZone: 'Asia/Dhaka',
      startHour: 22,
      startMinute: 0,
      endHour: 8,
      endMinute: 0,
      applyToAllChannels: true,
      updatedAt: now,
    },
    circuitBreakers: breakers,
    suppressionList: [],
    jobs: {},
    deliveredKeys: {},
  };
}

let store: DeliveryControlStoreData = loadStore();
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function normalizeChannel(raw: unknown): DeliveryChannel {
  const s = String(raw || 'telegram').trim().toLowerCase();
  if ((DELIVERY_CHANNELS as readonly string[]).includes(s)) {
    return s as DeliveryChannel;
  }
  return 'telegram';
}

function loadStore(): DeliveryControlStoreData {
  try {
    if (!fs.existsSync(STORE_PATH)) return createDefaultStore();
    const raw = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    const base = createDefaultStore();
    const breakers = { ...base.circuitBreakers };
    if (raw?.circuitBreakers && typeof raw.circuitBreakers === 'object') {
      for (const ch of DELIVERY_CHANNELS) {
        const existing = raw.circuitBreakers[ch];
        if (existing && typeof existing === 'object') {
          breakers[ch] = {
            ...base.circuitBreakers[ch],
            ...existing,
            channel: ch,
          };
        }
      }
    }
    const qh = raw?.quietHours && typeof raw.quietHours === 'object' ? raw.quietHours : {};
    const validTz = typeof qh.timeZone === 'string' && isValidTimeZone(qh.timeZone) ? qh.timeZone : 'Asia/Dhaka';
    return {
      version: 1,
      killSwitch: {
        ...base.killSwitch,
        ...(raw?.killSwitch || {}),
      },
      quietHours: {
        ...base.quietHours,
        ...qh,
        timeZone: validTz,
      },
      circuitBreakers: breakers,
      suppressionList: Array.isArray(raw?.suppressionList) ? raw.suppressionList : [],
      jobs: raw?.jobs && typeof raw.jobs === 'object' ? raw.jobs : {},
      deliveredKeys: raw?.deliveredKeys && typeof raw.deliveredKeys === 'object' ? raw.deliveredKeys : {},
    };
  } catch {
    return createDefaultStore();
  }
}

function persistNow(): void {
  try {
    const keys = Object.keys(store.deliveredKeys);
    if (keys.length > MAX_DELIVERED_KEYS) {
      const sorted = keys.sort((a, b) =>
        String(store.deliveredKeys[a]).localeCompare(String(store.deliveredKeys[b]))
      );
      const dropCount = sorted.length - MAX_DELIVERED_KEYS;
      for (let i = 0; i < dropCount; i++) {
        delete store.deliveredKeys[sorted[i]];
      }
    }
    const tmp = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, STORE_PATH);
  } catch (err) {
    console.warn('[DeliveryControl] Failed to persist store:', err);
  }
}

function schedulePersist(immediate = false): void {
  if (immediate) {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    persistNow();
    return;
  }
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    persistNow();
  }, 400);
}

// ---------- Kill Switch ----------

export function getKillSwitchState(): KillSwitchState {
  return { ...store.killSwitch };
}

export function setKillSwitchState(params: {
  enabled: boolean;
  reason?: string;
  actor?: string;
}): KillSwitchState {
  const now = new Date().toISOString();
  store.killSwitch = {
    enabled: Boolean(params.enabled),
    reason: String(params.reason || (params.enabled ? 'Emergency global stop activated' : '')).trim().slice(0, 300),
    activatedAt: params.enabled ? now : null,
    activatedBy: params.enabled ? String(params.actor || 'Admin').slice(0, 120) : null,
    updatedAt: now,
  };
  schedulePersist(true);
  return getKillSwitchState();
}

// ---------- Quiet Hours & Time Zones ----------

function getLocalClockMinutes(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(date);
  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value || '0');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value || '0');
  return hour * 60 + minute;
}

export function getQuietHoursConfig(): QuietHoursConfig {
  return { ...store.quietHours };
}

export function updateQuietHoursConfig(updates: Partial<QuietHoursConfig>): QuietHoursConfig {
  const cur = store.quietHours;
  const candidateTz = updates.timeZone !== undefined ? String(updates.timeZone).trim() : cur.timeZone;
  const timeZone = isValidTimeZone(candidateTz) ? candidateTz : cur.timeZone;
  const clamp = (val: unknown, min: number, max: number, fallback: number) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.floor(n)));
  };
  store.quietHours = {
    enabled: typeof updates.enabled === 'boolean' ? updates.enabled : cur.enabled,
    timeZone,
    startHour: clamp(updates.startHour, 0, 23, cur.startHour),
    startMinute: clamp(updates.startMinute, 0, 59, cur.startMinute),
    endHour: clamp(updates.endHour, 0, 23, cur.endHour),
    endMinute: clamp(updates.endMinute, 0, 59, cur.endMinute),
    applyToAllChannels:
      typeof updates.applyToAllChannels === 'boolean' ? updates.applyToAllChannels : cur.applyToAllChannels,
    updatedAt: new Date().toISOString(),
  };
  schedulePersist(true);
  return getQuietHoursConfig();
}

export function evaluateQuietHours(now = new Date()): {
  isQuiet: boolean;
  timeZone: string;
  localTimeFormatted: string;
  resumeAt: string | null;
} {
  const cfg = store.quietHours;
  const tz = isValidTimeZone(cfg.timeZone) ? cfg.timeZone : 'UTC';
  const localTimeFormatted = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(now);

  if (!cfg.enabled) {
    return { isQuiet: false, timeZone: tz, localTimeFormatted, resumeAt: null };
  }

  const startMin = cfg.startHour * 60 + cfg.startMinute;
  const endMin = cfg.endHour * 60 + cfg.endMinute;
  const curMin = getLocalClockMinutes(now, tz);

  let isQuiet = false;
  if (startMin === endMin) {
    isQuiet = false;
  } else if (startMin < endMin) {
    isQuiet = curMin >= startMin && curMin < endMin;
  } else {
    // Overnight window (e.g., 22:00 -> 08:00)
    isQuiet = curMin >= startMin || curMin < endMin;
  }

  if (!isQuiet) {
    return { isQuiet: false, timeZone: tz, localTimeFormatted, resumeAt: null };
  }

  // Step forward in 1-minute increments (capped at 24h) to find exact next allowed timestamp in target TZ
  let deltaMinutes = endMin - curMin;
  if (deltaMinutes <= 0) deltaMinutes += 24 * 60;
  const resumeAtDate = new Date(now.getTime() + deltaMinutes * 60 * 1000);
  resumeAtDate.setSeconds(0, 0);
  return {
    isQuiet: true,
    timeZone: tz,
    localTimeFormatted,
    resumeAt: resumeAtDate.toISOString(),
  };
}

// ---------- Unified Circuit Breaker ----------

export function listCircuitBreakers(): CircuitBreakerState[] {
  const nowMs = Date.now();
  let changed = false;
  const out: CircuitBreakerState[] = [];
  for (const ch of DELIVERY_CHANNELS) {
    const b = store.circuitBreakers[ch] || createDefaultCircuitBreaker(ch);
    store.circuitBreakers[ch] = b;
    if (b.status === 'open' && b.cooldownUntil && new Date(b.cooldownUntil).getTime() <= nowMs) {
      b.status = 'half_open';
      b.updatedAt = new Date().toISOString();
      changed = true;
    }
    out.push({ ...b });
  }
  if (changed) schedulePersist(false);
  return out;
}

export function getCircuitBreaker(channel: DeliveryChannel): CircuitBreakerState {
  const ch = normalizeChannel(channel);
  const b = store.circuitBreakers[ch] || createDefaultCircuitBreaker(ch);
  store.circuitBreakers[ch] = b;
  if (b.status === 'open' && b.cooldownUntil && new Date(b.cooldownUntil).getTime() <= Date.now()) {
    b.status = 'half_open';
    b.updatedAt = new Date().toISOString();
    schedulePersist(false);
  }
  return { ...b };
}

export function canChannelSend(channel: DeliveryChannel): {
  allowed: boolean;
  reason?: string;
  cooldownUntil?: string | null;
} {
  if (store.killSwitch.enabled) {
    return {
      allowed: false,
      reason: `Global Kill Switch active: ${store.killSwitch.reason || 'Emergency halt'}`,
    };
  }
  const b = getCircuitBreaker(channel);
  if (b.status === 'open') {
    return {
      allowed: false,
      reason: `Circuit breaker OPEN for ${channel.toUpperCase()} (${b.consecutiveErrors} consecutive errors). Cooling down until ${b.cooldownUntil || 'reset'}.`,
      cooldownUntil: b.cooldownUntil,
    };
  }
  return { allowed: true };
}

export function recordChannelSuccess(channel: DeliveryChannel): CircuitBreakerState {
  const ch = normalizeChannel(channel);
  const b = store.circuitBreakers[ch] || createDefaultCircuitBreaker(ch);
  const now = new Date().toISOString();
  b.status = 'closed';
  b.consecutiveErrors = 0;
  b.cooldownUntil = null;
  b.lastSuccessAt = now;
  b.updatedAt = now;
  store.circuitBreakers[ch] = b;
  schedulePersist(false);
  return { ...b };
}

export function recordChannelFailure(
  channel: DeliveryChannel,
  errorMessage: string,
  options?: { overrideCooldownSeconds?: number }
): CircuitBreakerState {
  const ch = normalizeChannel(channel);
  const b = store.circuitBreakers[ch] || createDefaultCircuitBreaker(ch);
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  b.consecutiveErrors += 1;
  b.lastError = String(errorMessage || 'Provider error').slice(0, 300);
  b.lastFailureAt = now;
  b.updatedAt = now;

  if (b.consecutiveErrors >= b.errorThreshold || b.status === 'half_open') {
    const cooldownSec = Math.max(
      15,
      Math.min(86400, Number(options?.overrideCooldownSeconds) || b.cooldownSeconds)
    );
    b.status = 'open';
    b.cooldownUntil = new Date(nowMs + cooldownSec * 1000).toISOString();
  }
  store.circuitBreakers[ch] = b;
  schedulePersist(true);
  return { ...b };
}

export function tripCircuitBreaker(
  channel: DeliveryChannel,
  reason?: string,
  cooldownSeconds?: number
): CircuitBreakerState {
  const ch = normalizeChannel(channel);
  const b = store.circuitBreakers[ch] || createDefaultCircuitBreaker(ch);
  const sec = Math.max(30, Math.min(86400, Number(cooldownSeconds) || b.cooldownSeconds));
  const nowMs = Date.now();
  b.status = 'open';
  b.cooldownUntil = new Date(nowMs + sec * 1000).toISOString();
  b.lastError = String(reason || 'Manually tripped by administrator').slice(0, 300);
  b.lastFailureAt = new Date(nowMs).toISOString();
  b.updatedAt = b.lastFailureAt;
  store.circuitBreakers[ch] = b;
  schedulePersist(true);
  return { ...b };
}

export function resetCircuitBreaker(channel: DeliveryChannel): CircuitBreakerState {
  const ch = normalizeChannel(channel);
  const b = store.circuitBreakers[ch] || createDefaultCircuitBreaker(ch);
  b.status = 'closed';
  b.consecutiveErrors = 0;
  b.cooldownUntil = null;
  b.lastError = null;
  b.updatedAt = new Date().toISOString();
  store.circuitBreakers[ch] = b;
  schedulePersist(true);
  return { ...b };
}

export function updateCircuitBreakerConfig(
  channel: DeliveryChannel,
  updates: { errorThreshold?: number; cooldownSeconds?: number }
): CircuitBreakerState {
  const ch = normalizeChannel(channel);
  const b = store.circuitBreakers[ch] || createDefaultCircuitBreaker(ch);
  if (Number.isFinite(Number(updates.errorThreshold))) {
    b.errorThreshold = Math.max(1, Math.min(50, Math.floor(Number(updates.errorThreshold))));
  }
  if (Number.isFinite(Number(updates.cooldownSeconds))) {
    b.cooldownSeconds = Math.max(15, Math.min(86400, Math.floor(Number(updates.cooldownSeconds))));
  }
  b.updatedAt = new Date().toISOString();
  store.circuitBreakers[ch] = b;
  schedulePersist(true);
  return { ...b };
}

// ---------- Dedicated Suppression / Blocklist ----------

export function normalizeSuppressionValue(raw: string, type: SuppressionType): string {
  const s = String(raw || '').trim();
  if (type === 'phone') {
    const digits = s.replace(/[^\d+]/g, '');
    return digits.startsWith('+') ? digits : digits.replace(/\D/g, '');
  }
  if (type === 'username') {
    return s.replace(/^@+/, '').toLowerCase();
  }
  if (type === 'email') {
    return s.toLowerCase();
  }
  return s;
}

export function listSuppressionEntries(): SuppressionEntry[] {
  return [...store.suppressionList];
}

export function addSuppressionEntry(params: {
  value: string;
  type: SuppressionType;
  channel?: 'all' | DeliveryChannel;
  reason?: string;
  source?: string;
  createdBy?: string;
}): SuppressionEntry {
  const cleanType: SuppressionType = ['phone', 'email', 'username', 'telegram_uid', 'contact_id'].includes(params.type)
    ? params.type
    : 'phone';
  const normalizedValue = normalizeSuppressionValue(params.value, cleanType);
  if (!normalizedValue) {
    throw new Error('Suppression value is required.');
  }
  const ch: 'all' | DeliveryChannel =
    !params.channel || params.channel === 'all' ? 'all' : normalizeChannel(params.channel);

  const existing = store.suppressionList.find(
    (e) => e.type === cleanType && e.normalizedValue === normalizedValue && e.channel === ch
  );
  if (existing) return existing;

  const entry: SuppressionEntry = {
    id: `sup_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    value: String(params.value).trim().slice(0, 160),
    normalizedValue,
    type: cleanType,
    channel: ch,
    reason: String(params.reason || 'Suppressed / DNC').trim().slice(0, 240),
    source: String(params.source || 'manual').trim().slice(0, 80),
    createdAt: new Date().toISOString(),
    createdBy: String(params.createdBy || 'Admin').trim().slice(0, 120),
  };
  store.suppressionList.unshift(entry);
  schedulePersist(true);
  return entry;
}

export function deleteSuppressionEntry(id: string): boolean {
  const before = store.suppressionList.length;
  store.suppressionList = store.suppressionList.filter((e) => e.id !== id);
  if (store.suppressionList.length !== before) {
    schedulePersist(true);
    return true;
  }
  return false;
}

export function isRecipientSuppressed(
  recipient: {
    contactId?: string;
    phoneNumber?: string;
    email?: string;
    telegramUsername?: string;
    telegramUid?: string;
  },
  channel: DeliveryChannel
): SuppressionEntry | null {
  if (store.suppressionList.length === 0) return null;
  const phoneNorm = recipient.phoneNumber ? normalizeSuppressionValue(recipient.phoneNumber, 'phone') : '';
  const phoneDigits = phoneNorm.replace(/\D/g, '');
  const emailNorm = recipient.email ? normalizeSuppressionValue(recipient.email, 'email') : '';
  const userNorm = recipient.telegramUsername ? normalizeSuppressionValue(recipient.telegramUsername, 'username') : '';
  const uidNorm = recipient.telegramUid ? normalizeSuppressionValue(recipient.telegramUid, 'telegram_uid') : '';
  const cidNorm = recipient.contactId ? String(recipient.contactId).trim() : '';

  for (const e of store.suppressionList) {
    if (e.channel !== 'all' && e.channel !== channel) continue;
    if (e.type === 'phone') {
      const eDigits = e.normalizedValue.replace(/\D/g, '');
      if (phoneNorm && (e.normalizedValue === phoneNorm || (eDigits && phoneDigits && eDigits === phoneDigits))) {
        return e;
      }
    } else if (e.type === 'email' && emailNorm && e.normalizedValue === emailNorm) {
      return e;
    } else if (e.type === 'username' && userNorm && e.normalizedValue === userNorm) {
      return e;
    } else if (e.type === 'telegram_uid' && uidNorm && e.normalizedValue === uidNorm) {
      return e;
    } else if (e.type === 'contact_id' && cidNorm && e.normalizedValue === cidNorm) {
      return e;
    }
  }
  return null;
}

// ---------- Duplicate Protection Ledger ----------

export function buildDeliveryKey(campaignId: string, recipientKey: string, channel: DeliveryChannel): string {
  const cleanCamp = String(campaignId || '').trim();
  const cleanRec = String(recipientKey || '').trim().toLowerCase();
  return `${cleanCamp}::${channel}::${cleanRec}`;
}

export function hasDeliveryRecord(campaignId: string, recipientKey: string, channel: DeliveryChannel): boolean {
  if (!campaignId || !recipientKey) return false;
  return Boolean(store.deliveredKeys[buildDeliveryKey(campaignId, recipientKey, channel)]);
}

export function recordDelivery(campaignId: string, recipientKey: string, channel: DeliveryChannel): void {
  if (!campaignId || !recipientKey) return;
  store.deliveredKeys[buildDeliveryKey(campaignId, recipientKey, channel)] = new Date().toISOString();
  schedulePersist(false);
}

// ---------- Persistent Queue Jobs ----------

export function listPersistentJobs(): PersistentQueueJob[] {
  return Object.values(store.jobs).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function getPersistentJob(campaignId: string): PersistentQueueJob | null {
  return store.jobs[campaignId] || null;
}

export function upsertPersistentJob(job: PersistentQueueJob, immediate = false): PersistentQueueJob {
  const now = new Date().toISOString();
  const trimmedLogs = Array.isArray(job.logs) ? job.logs.slice(0, MAX_LOGS_PER_JOB) : [];
  const next: PersistentQueueJob = {
    ...job,
    logs: trimmedLogs,
    updatedAt: now,
  };
  store.jobs[job.campaignId] = next;
  schedulePersist(immediate);
  return next;
}

export function patchPersistentJob(
  campaignId: string,
  updates: Partial<PersistentQueueJob>,
  immediate = true
): PersistentQueueJob | null {
  const existing = store.jobs[campaignId];
  if (!existing) return null;
  const next: PersistentQueueJob = {
    ...existing,
    ...updates,
    campaignId: existing.campaignId,
    updatedAt: new Date().toISOString(),
  };
  store.jobs[campaignId] = next;
  schedulePersist(immediate);
  return next;
}

export function appendJobLog(
  campaignId: string,
  entry: Omit<DeliveryJobLogEntry, 'id' | 'timestamp'>
): void {
  const job = store.jobs[campaignId];
  if (!job) return;
  const logEntry: DeliveryJobLogEntry = {
    id: `jlog_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    timestamp: new Date().toISOString(),
    ...entry,
  };
  job.logs = [logEntry, ...(job.logs || [])].slice(0, MAX_LOGS_PER_JOB);
  job.updatedAt = logEntry.timestamp;
  schedulePersist(false);
}

export function getDeliveryControlsSnapshot() {
  return {
    killSwitch: getKillSwitchState(),
    quietHours: getQuietHoursConfig(),
    quietHoursEvaluation: evaluateQuietHours(),
    circuitBreakers: listCircuitBreakers(),
    suppressionCount: store.suppressionList.length,
    jobsSummary: {
      total: Object.keys(store.jobs).length,
      queued: Object.values(store.jobs).filter((j) => j.status === 'queued').length,
      scheduled: Object.values(store.jobs).filter((j) => j.status === 'scheduled').length,
      running: Object.values(store.jobs).filter((j) => j.status === 'running').length,
      paused: Object.values(store.jobs).filter((j) => j.status === 'paused').length,
      stopped: Object.values(store.jobs).filter((j) => j.status === 'stopped').length,
      completed: Object.values(store.jobs).filter((j) => j.status === 'completed').length,
      failed: Object.values(store.jobs).filter((j) => j.status === 'failed').length,
    },
    deliveredLedgerCount: Object.keys(store.deliveredKeys).length,
  };
}
