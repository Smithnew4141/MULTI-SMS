/**
 * Shared server-side contact normalization and identity matching utilities.
 */

export const PLAT_UID_PREFIX_RX =
  /^(tg|telegram|wa|whatsapp|vb|viber|ig|instagram|fb|facebook|messenger|tt|tiktok|sc|snapchat|tn|textnow|gv|google_voice|sms|platform)_+/i;

export function normalizeDigits(raw: unknown): string {
  return String(raw || '').replace(/\D/g, '');
}

export function normalizeSocialChannelName(raw?: string): string {
  const s = String(raw || '').trim().toLowerCase();
  return s === 'facebook' ? 'messenger' : s;
}

export function extractContactIdentityKeys(c: {
  phoneNumber?: string;
  telegramUsername?: string;
  telegramUid?: string;
  email?: string;
  customFields?: Record<string, string>;
}): string[] {
  const keys = new Set<string>();
  const rawPhone = String(c.phoneNumber || '').trim();
  if (/^\+tg\d{4,}$/i.test(rawPhone)) {
    keys.add(`uid:${rawPhone.slice(3).toLowerCase()}`);
  } else {
    const digits = normalizeDigits(rawPhone);
    if (digits.length >= 7 && !/^0+$/.test(digits)) {
      keys.add(`phone:${digits}`);
      if (digits.length >= 9) keys.add(`phonesuf:${digits.slice(-9)}`);
    }
  }
  const handle = String(c.telegramUsername || c.customFields?.handle || '')
    .replace(/^@+/, '')
    .trim()
    .toLowerCase();
  if (handle && handle.length >= 2 && !/\s/.test(handle)) {
    keys.add(`user:${handle}`);
  }
  for (const rawUid of [c.telegramUid, c.customFields?.platformId, c.customFields?.botChatId]) {
    const uid = String(rawUid || '')
      .trim()
      .replace(PLAT_UID_PREFIX_RX, '')
      .replace(/^\+tg/i, '')
      .trim()
      .toLowerCase();
    if (uid && uid.length >= 4) keys.add(`uid:${uid}`);
  }
  const email = String(c.email || c.customFields?.email || '').trim().toLowerCase();
  if (email && email.includes('@') && email.includes('.')) {
    keys.add(`email:${email}`);
  }
  return Array.from(keys);
}
