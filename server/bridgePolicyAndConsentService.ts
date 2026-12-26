import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { DELIVERY_CHANNELS, DeliveryChannel, normalizeChannel } from './deliveryControlService';

// ---------- Per-Platform Bridge / Pool Policy ----------

export interface BridgePoolPolicy {
  channel: DeliveryChannel;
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

// ---------- WhatsApp Consent System ----------

export type WhatsAppConsentStatus =
  | 'not_requested'
  | 'consent_requested'
  | 'explicit_opt_in'
  | 'declined'
  | 'opted_out'
  | 'expired';

export interface WhatsAppConsentSettings {
  templateName: string;
  languageCode: string;
  templateBodyPreview: string;
  expiryDays: number;
  businessPhoneNumber: string;
  prefilledOptInText: string;
  affirmativeKeywords: string[];
  negativeKeywords: string[];
  updatedAt: string;
}

export interface WhatsAppConsentRecord {
  phoneDigits: string;
  phoneNumber: string;
  contactId?: string;
  name?: string;
  status: WhatsAppConsentStatus;
  consentRequestSentAt?: string | null;
  consentTemplateName?: string | null;
  consentRequestMessageId?: string | null;
  consentConfirmedAt?: string | null;
  consentEvidenceMessageId?: string | null;
  consentReplyText?: string | null;
  consentChannel: 'whatsapp';
  expiresAt?: string | null;
  updatedAt: string;
}

interface BridgeConsentStoreData {
  version: number;
  policies: Record<DeliveryChannel, BridgePoolPolicy>;
  whatsappConsent: {
    settings: WhatsAppConsentSettings;
    records: Record<string, WhatsAppConsentRecord>;
  };
}

const STORE_PATH = path.resolve(process.cwd(), '.telepulse-bridge-consent.json');

function defaultPolicyFor(channel: DeliveryChannel): BridgePoolPolicy {
  const presets: Record<DeliveryChannel, Partial<BridgePoolPolicy>> = {
    telegram: { minDelaySec: 8, maxDelaySec: 18, breakAfterCount: 15, breakDurationSec: 90, dailyLimit: 50, maxPerMinute: 6, autoPauseOnErrors: 4 },
    whatsapp: { minDelaySec: 5, maxDelaySec: 12, breakAfterCount: 20, breakDurationSec: 60, dailyLimit: 250, maxPerMinute: 12, autoPauseOnErrors: 4, requireExplicitOptIn: true },
    viber: { minDelaySec: 4, maxDelaySec: 10, breakAfterCount: 25, breakDurationSec: 45, dailyLimit: 200, maxPerMinute: 15, autoPauseOnErrors: 5 },
    instagram: { minDelaySec: 10, maxDelaySec: 20, breakAfterCount: 10, breakDurationSec: 120, dailyLimit: 100, maxPerMinute: 5, autoPauseOnErrors: 3 },
    messenger: { minDelaySec: 6, maxDelaySec: 14, breakAfterCount: 15, breakDurationSec: 90, dailyLimit: 200, maxPerMinute: 8, autoPauseOnErrors: 4 },
    tiktok: { minDelaySec: 12, maxDelaySec: 25, breakAfterCount: 10, breakDurationSec: 150, dailyLimit: 80, maxPerMinute: 4, autoPauseOnErrors: 3 },
    snapchat: { minDelaySec: 12, maxDelaySec: 25, breakAfterCount: 10, breakDurationSec: 150, dailyLimit: 80, maxPerMinute: 4, autoPauseOnErrors: 3 },
    textnow: { minDelaySec: 6, maxDelaySec: 14, breakAfterCount: 20, breakDurationSec: 60, dailyLimit: 150, maxPerMinute: 10, autoPauseOnErrors: 4 },
    google_voice: { minDelaySec: 6, maxDelaySec: 14, breakAfterCount: 20, breakDurationSec: 60, dailyLimit: 150, maxPerMinute: 10, autoPauseOnErrors: 4 },
    sms: { minDelaySec: 2, maxDelaySec: 5, breakAfterCount: 50, breakDurationSec: 30, dailyLimit: 1000, maxPerMinute: 30, autoPauseOnErrors: 6 },
  };
  const p = presets[channel] || {};
  return {
    channel,
    status: 'active',
    minDelaySec: p.minDelaySec ?? 5,
    maxDelaySec: p.maxDelaySec ?? 12,
    breakAfterCount: p.breakAfterCount ?? 20,
    breakDurationSec: p.breakDurationSec ?? 60,
    dailyLimit: p.dailyLimit ?? 200,
    maxPerMinute: p.maxPerMinute ?? 10,
    autoPauseEnabled: true,
    autoPauseOnErrors: p.autoPauseOnErrors ?? 4,
    autoResumeEnabled: true,
    autoResumeDelaySec: 300,
    requireExplicitOptIn: p.requireExplicitOptIn ?? false,
    sentSinceBreak: 0,
    consecutiveErrors: 0,
    pausedReason: null,
    resumeAt: null,
    lastError: null,
    updatedAt: new Date().toISOString(),
  };
}

function createDefaultSettings(): WhatsAppConsentSettings {
  return {
    templateName: 'optin_consent_v1',
    languageCode: 'en_US',
    templateBodyPreview:
      'Hello! Would you like to receive important updates and offers from us on WhatsApp? Reply YES to opt in, or NO/STOP to decline.',
    expiryDays: 14,
    businessPhoneNumber: '',
    prefilledOptInText: 'YES, I would like to subscribe to WhatsApp updates.',
    affirmativeKeywords: ['yes', 'subscribe', 'allow', 'agree', 'opt in', 'opt-in', 'start', 'ok yes', 'হ্যাঁ', 'রাজি', 'অনুমতি'],
    negativeKeywords: ['no', 'stop', 'unsubscribe', 'cancel', 'opt out', 'opt-out', 'decline', 'বন্ধ', 'না', 'অপ্ট আউট'],
    updatedAt: new Date().toISOString(),
  };
}

function createDefaultStore(): BridgeConsentStoreData {
  const policies = {} as Record<DeliveryChannel, BridgePoolPolicy>;
  for (const ch of DELIVERY_CHANNELS) {
    policies[ch] = defaultPolicyFor(ch);
  }
  return {
    version: 1,
    policies,
    whatsappConsent: {
      settings: createDefaultSettings(),
      records: {},
    },
  };
}

function loadStore(): BridgeConsentStoreData {
  try {
    if (!fs.existsSync(STORE_PATH)) return createDefaultStore();
    const raw = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    const base = createDefaultStore();
    const policies = { ...base.policies };
    if (raw?.policies && typeof raw.policies === 'object') {
      for (const ch of DELIVERY_CHANNELS) {
        if (raw.policies[ch] && typeof raw.policies[ch] === 'object') {
          policies[ch] = { ...base.policies[ch], ...raw.policies[ch], channel: ch };
        }
      }
    }
    const rawSettings = raw?.whatsappConsent?.settings || {};
    return {
      version: 1,
      policies,
      whatsappConsent: {
        settings: {
          ...base.whatsappConsent.settings,
          ...rawSettings,
          affirmativeKeywords: Array.isArray(rawSettings.affirmativeKeywords)
            ? rawSettings.affirmativeKeywords.map((k: unknown) => String(k).trim().toLowerCase()).filter(Boolean)
            : base.whatsappConsent.settings.affirmativeKeywords,
          negativeKeywords: Array.isArray(rawSettings.negativeKeywords)
            ? rawSettings.negativeKeywords.map((k: unknown) => String(k).trim().toLowerCase()).filter(Boolean)
            : base.whatsappConsent.settings.negativeKeywords,
        },
        records:
          raw?.whatsappConsent?.records && typeof raw.whatsappConsent.records === 'object'
            ? raw.whatsappConsent.records
            : {},
      },
    };
  } catch {
    return createDefaultStore();
  }
}

let store: BridgeConsentStoreData = loadStore();
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function persistNow(): void {
  try {
    const tmp = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, STORE_PATH);
  } catch (err) {
    console.warn('[BridgePolicyConsent] Failed to persist store:', err);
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
  }, 350);
}

// ---------- Bridge / Pool Policy Operations ----------

function refreshAutoResume(policy: BridgePoolPolicy): boolean {
  if (
    (policy.status === 'auto_paused' || policy.status === 'on_break') &&
    policy.resumeAt &&
    new Date(policy.resumeAt).getTime() <= Date.now()
  ) {
    policy.status = 'active';
    policy.resumeAt = null;
    policy.pausedReason = null;
    if (policy.consecutiveErrors >= policy.autoPauseOnErrors) {
      policy.consecutiveErrors = 0;
    }
    policy.updatedAt = new Date().toISOString();
    return true;
  }
  return false;
}

export function getAllBridgePolicies(): BridgePoolPolicy[] {
  let changed = false;
  const out: BridgePoolPolicy[] = [];
  for (const ch of DELIVERY_CHANNELS) {
    const p = store.policies[ch] || defaultPolicyFor(ch);
    store.policies[ch] = p;
    if (refreshAutoResume(p)) changed = true;
    out.push({ ...p });
  }
  if (changed) schedulePersist(false);
  return out;
}

export function getBridgePolicy(channel: DeliveryChannel): BridgePoolPolicy {
  const ch = normalizeChannel(channel);
  const p = store.policies[ch] || defaultPolicyFor(ch);
  store.policies[ch] = p;
  if (refreshAutoResume(p)) schedulePersist(false);
  return { ...p };
}

export function updateBridgePolicy(
  channel: DeliveryChannel,
  patch: Partial<BridgePoolPolicy>
): BridgePoolPolicy {
  const ch = normalizeChannel(channel);
  const cur = store.policies[ch] || defaultPolicyFor(ch);
  const clamp = (val: unknown, min: number, max: number, fallback: number) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.floor(n)));
  };
  const minDelaySec = clamp(patch.minDelaySec, 0, 600, cur.minDelaySec);
  const maxDelaySec = Math.max(minDelaySec, clamp(patch.maxDelaySec, 0, 900, cur.maxDelaySec));
  const next: BridgePoolPolicy = {
    ...cur,
    minDelaySec,
    maxDelaySec,
    breakAfterCount: clamp(patch.breakAfterCount, 0, 5000, cur.breakAfterCount),
    breakDurationSec: clamp(patch.breakDurationSec, 5, 7200, cur.breakDurationSec),
    dailyLimit: clamp(patch.dailyLimit, 1, 100000, cur.dailyLimit),
    maxPerMinute: clamp(patch.maxPerMinute, 1, 600, cur.maxPerMinute),
    autoPauseEnabled: typeof patch.autoPauseEnabled === 'boolean' ? patch.autoPauseEnabled : cur.autoPauseEnabled,
    autoPauseOnErrors: clamp(patch.autoPauseOnErrors, 1, 100, cur.autoPauseOnErrors),
    autoResumeEnabled: typeof patch.autoResumeEnabled === 'boolean' ? patch.autoResumeEnabled : cur.autoResumeEnabled,
    autoResumeDelaySec: clamp(patch.autoResumeDelaySec, 15, 86400, cur.autoResumeDelaySec),
    requireExplicitOptIn:
      typeof patch.requireExplicitOptIn === 'boolean' ? patch.requireExplicitOptIn : cur.requireExplicitOptIn,
    updatedAt: new Date().toISOString(),
  };
  store.policies[ch] = next;
  schedulePersist(true);
  return { ...next };
}

export function pauseBridgePool(channel: DeliveryChannel, reason?: string): BridgePoolPolicy {
  const ch = normalizeChannel(channel);
  const p = store.policies[ch] || defaultPolicyFor(ch);
  p.status = 'paused';
  p.pausedReason = String(reason || 'Manually paused by administrator').slice(0, 240);
  p.resumeAt = null;
  p.updatedAt = new Date().toISOString();
  store.policies[ch] = p;
  schedulePersist(true);
  return { ...p };
}

export function resumeBridgePool(channel: DeliveryChannel): BridgePoolPolicy {
  const ch = normalizeChannel(channel);
  const p = store.policies[ch] || defaultPolicyFor(ch);
  p.status = 'active';
  p.pausedReason = null;
  p.resumeAt = null;
  p.consecutiveErrors = 0;
  p.sentSinceBreak = 0;
  p.updatedAt = new Date().toISOString();
  store.policies[ch] = p;
  schedulePersist(true);
  return { ...p };
}

export function canBridgePoolSend(channel: DeliveryChannel): {
  allowed: boolean;
  reason?: string;
  resumeAt?: string | null;
  status: BridgePoolPolicy['status'];
} {
  const p = getBridgePolicy(channel);
  if (p.status !== 'active') {
    return {
      allowed: false,
      status: p.status,
      resumeAt: p.resumeAt,
      reason: p.pausedReason || `${channel.toUpperCase()} bridge pool is ${p.status}.`,
    };
  }
  return { allowed: true, status: 'active' };
}

export function recordBridgeSendSuccess(channel: DeliveryChannel): {
  triggeredBreak: boolean;
  breakDurationSec: number;
  policy: BridgePoolPolicy;
} {
  const ch = normalizeChannel(channel);
  const p = store.policies[ch] || defaultPolicyFor(ch);
  p.consecutiveErrors = 0;
  p.lastError = null;
  p.sentSinceBreak += 1;
  let triggeredBreak = false;
  let breakDurationSec = 0;
  if (p.breakAfterCount > 0 && p.sentSinceBreak >= p.breakAfterCount) {
    triggeredBreak = true;
    breakDurationSec = p.breakDurationSec;
    p.sentSinceBreak = 0;
    if (p.autoResumeEnabled) {
      p.status = 'on_break';
      p.resumeAt = new Date(Date.now() + breakDurationSec * 1000).toISOString();
      p.pausedReason = `Scheduled bulk break (${breakDurationSec}s after ${p.breakAfterCount} messages).`;
    } else {
      p.status = 'paused';
      p.resumeAt = null;
      p.pausedReason = `Paused after ${p.breakAfterCount} messages (auto-resume disabled).`;
    }
  }
  p.updatedAt = new Date().toISOString();
  store.policies[ch] = p;
  schedulePersist(false);
  return { triggeredBreak, breakDurationSec, policy: { ...p } };
}

export function recordBridgeSendFailure(channel: DeliveryChannel, errorMsg: string): BridgePoolPolicy {
  const ch = normalizeChannel(channel);
  const p = store.policies[ch] || defaultPolicyFor(ch);
  p.consecutiveErrors += 1;
  p.lastError = String(errorMsg || 'Dispatch error').slice(0, 260);
  if (p.autoPauseEnabled && p.consecutiveErrors >= p.autoPauseOnErrors) {
    if (p.autoResumeEnabled) {
      p.status = 'auto_paused';
      p.resumeAt = new Date(Date.now() + p.autoResumeDelaySec * 1000).toISOString();
      p.pausedReason = `Auto-paused after ${p.consecutiveErrors} consecutive errors. Auto-resuming at ${p.resumeAt}.`;
    } else {
      p.status = 'paused';
      p.resumeAt = null;
      p.pausedReason = `Auto-paused after ${p.consecutiveErrors} consecutive errors (manual resume required).`;
    }
  }
  p.updatedAt = new Date().toISOString();
  store.policies[ch] = p;
  schedulePersist(true);
  return { ...p };
}

export function computeRandomDelayMs(channel: DeliveryChannel): number {
  const p = getBridgePolicy(channel);
  const minMs = Math.max(0, p.minDelaySec * 1000);
  const maxMs = Math.max(minMs, p.maxDelaySec * 1000);
  if (maxMs === 0) return 0;
  return Math.floor(minMs + Math.random() * (maxMs - minMs));
}

// ---------- WhatsApp Consent Operations ----------

export function normalizeWaPhoneDigits(raw: string): string {
  return String(raw || '').replace(/\D/g, '');
}

export function getWhatsAppConsentSettings(): WhatsAppConsentSettings {
  return { ...store.whatsappConsent.settings };
}

export function updateWhatsAppConsentSettings(
  patch: Partial<WhatsAppConsentSettings>
): WhatsAppConsentSettings {
  const cur = store.whatsappConsent.settings;
  const parseList = (v: unknown, fallback: string[]) => {
    if (Array.isArray(v)) {
      return v.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean).slice(0, 30);
    }
    if (typeof v === 'string') {
      return v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).slice(0, 30);
    }
    return fallback;
  };
  const expiry = Number(patch.expiryDays);
  store.whatsappConsent.settings = {
    templateName:
      patch.templateName !== undefined
        ? String(patch.templateName).replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 120)
        : cur.templateName,
    languageCode:
      patch.languageCode !== undefined
        ? String(patch.languageCode).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) || 'en_US'
        : cur.languageCode,
    templateBodyPreview:
      patch.templateBodyPreview !== undefined
        ? String(patch.templateBodyPreview).slice(0, 1024)
        : cur.templateBodyPreview,
    expiryDays: Number.isFinite(expiry) ? Math.min(365, Math.max(1, Math.floor(expiry))) : cur.expiryDays,
    businessPhoneNumber:
      patch.businessPhoneNumber !== undefined
        ? String(patch.businessPhoneNumber).replace(/[^\d+]/g, '').slice(0, 24)
        : cur.businessPhoneNumber,
    prefilledOptInText:
      patch.prefilledOptInText !== undefined
        ? String(patch.prefilledOptInText).slice(0, 300)
        : cur.prefilledOptInText,
    affirmativeKeywords: parseList(patch.affirmativeKeywords, cur.affirmativeKeywords),
    negativeKeywords: parseList(patch.negativeKeywords, cur.negativeKeywords),
    updatedAt: new Date().toISOString(),
  };
  schedulePersist(true);
  return getWhatsAppConsentSettings();
}

function expireStaleRecords(): boolean {
  const nowMs = Date.now();
  let changed = false;
  for (const rec of Object.values(store.whatsappConsent.records)) {
    if (rec.status === 'consent_requested' && rec.expiresAt && new Date(rec.expiresAt).getTime() <= nowMs) {
      rec.status = 'expired';
      rec.updatedAt = new Date().toISOString();
      changed = true;
    }
  }
  return changed;
}

export function listWhatsAppConsentRecords(): WhatsAppConsentRecord[] {
  if (expireStaleRecords()) schedulePersist(false);
  return Object.values(store.whatsappConsent.records).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function getWhatsAppConsentRecord(phone: string): WhatsAppConsentRecord | null {
  const digits = normalizeWaPhoneDigits(phone);
  if (!digits) return null;
  if (expireStaleRecords()) schedulePersist(false);
  return store.whatsappConsent.records[digits] || null;
}

export function isWhatsAppExplicitlyOptedIn(phone: string): boolean {
  const rec = getWhatsAppConsentRecord(phone);
  return Boolean(rec && rec.status === 'explicit_opt_in');
}

/**
 * STRICT COMPLIANCE: Sending a consent request sets status to "consent_requested",
 * NEVER "explicit_opt_in". Only an inbound user reply establishes opt-in.
 */
export function markWhatsAppConsentRequested(params: {
  phoneNumber: string;
  contactId?: string;
  name?: string;
  templateName: string;
  messageId?: string | null;
}): WhatsAppConsentRecord | null {
  const digits = normalizeWaPhoneDigits(params.phoneNumber);
  if (!digits) return null;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiryDays = store.whatsappConsent.settings.expiryDays || 14;
  const existing = store.whatsappConsent.records[digits];
  if (
    existing &&
    (existing.status === 'explicit_opt_in' ||
      existing.status === 'opted_out' ||
      existing.status === 'consent_requested')
  ) {
    return existing;
  }
  const rec: WhatsAppConsentRecord = {
    phoneDigits: digits,
    phoneNumber: params.phoneNumber.startsWith('+') ? params.phoneNumber : `+${digits}`,
    contactId: params.contactId,
    name: params.name,
    status: 'consent_requested',
    consentRequestSentAt: nowIso,
    consentTemplateName: params.templateName,
    consentRequestMessageId: params.messageId || `wa_req_${crypto.randomBytes(3).toString('hex')}`,
    consentConfirmedAt: null,
    consentEvidenceMessageId: null,
    consentReplyText: null,
    consentChannel: 'whatsapp',
    expiresAt: new Date(nowMs + expiryDays * 24 * 60 * 60 * 1000).toISOString(),
    updatedAt: nowIso,
  };
  store.whatsappConsent.records[digits] = rec;
  schedulePersist(true);
  return rec;
}

export function processInboundWhatsAppConsentReply(params: {
  phoneNumber: string;
  text: string;
  externalMessageId?: string | null;
  contactId?: string;
  name?: string;
}): {
  matched: 'opt_in' | 'opt_out' | null;
  record?: WhatsAppConsentRecord;
} {
  const digits = normalizeWaPhoneDigits(params.phoneNumber);
  if (!digits) return { matched: null };
  const cleanText = String(params.text || '').trim().toLowerCase();
  if (!cleanText) return { matched: null };

  const cfg = store.whatsappConsent.settings;
  const matchKeyword = (keywords: string[]) =>
    keywords.some((kw) => {
      const k = kw.trim().toLowerCase();
      if (!k) return false;
      if (cleanText === k) return true;
      if (cleanText.length <= 40 && new RegExp(`(^|\\s)${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|[!.,]|$)`, 'i').test(cleanText)) {
        return true;
      }
      return false;
    });

  const isNegative = matchKeyword(cfg.negativeKeywords);
  const isAffirmative = !isNegative && matchKeyword(cfg.affirmativeKeywords);
  if (!isNegative && !isAffirmative) return { matched: null };

  const existing = store.whatsappConsent.records[digits];
  // Only promote to explicit_opt_in on clear affirmative reply (whether after consent_requested or via wa.me opt-in link)
  const nowIso = new Date().toISOString();
  const next: WhatsAppConsentRecord = {
    phoneDigits: digits,
    phoneNumber: params.phoneNumber.startsWith('+') ? params.phoneNumber : `+${digits}`,
    contactId: params.contactId || existing?.contactId,
    name: params.name || existing?.name,
    status: isNegative ? 'opted_out' : 'explicit_opt_in',
    consentRequestSentAt: existing?.consentRequestSentAt || null,
    consentTemplateName: existing?.consentTemplateName || null,
    consentRequestMessageId: existing?.consentRequestMessageId || null,
    consentConfirmedAt: nowIso,
    consentEvidenceMessageId: params.externalMessageId || null,
    consentReplyText: String(params.text || '').slice(0, 240),
    consentChannel: 'whatsapp',
    expiresAt: null,
    updatedAt: nowIso,
  };
  store.whatsappConsent.records[digits] = next;
  schedulePersist(true);
  return { matched: isNegative ? 'opt_out' : 'opt_in', record: next };
}

export function getWhatsAppConsentSummary() {
  const list = listWhatsAppConsentRecords();
  return {
    total: list.length,
    consent_requested: list.filter((r) => r.status === 'consent_requested').length,
    explicit_opt_in: list.filter((r) => r.status === 'explicit_opt_in').length,
    opted_out: list.filter((r) => r.status === 'opted_out').length,
    declined: list.filter((r) => r.status === 'declined').length,
    expired: list.filter((r) => r.status === 'expired').length,
  };
}
