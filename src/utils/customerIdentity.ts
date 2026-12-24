import { ChatMessage, Contact } from '../types';

export interface CountryInfo {
  dialCode: string;
  country: string;
  countryCode: string;
  flag: string;
}

// Sorted by dial code length descending when matching
const PHONE_COUNTRY_MAP: CountryInfo[] = [
  // Multi-digit North America / Caribbean area codes
  { dialCode: '+1876', country: 'Jamaica', countryCode: 'JM', flag: '🇯🇲' },
  { dialCode: '+1868', country: 'Trinidad and Tobago', countryCode: 'TT', flag: '🇹🇹' },
  { dialCode: '+1809', country: 'Dominican Republic', countryCode: 'DO', flag: '🇩🇴' },
  { dialCode: '+1787', country: 'Puerto Rico', countryCode: 'PR', flag: '🇵🇷' },
  { dialCode: '+1242', country: 'Bahamas', countryCode: 'BS', flag: '🇧🇸' },
  { dialCode: '+1246', country: 'Barbados', countryCode: 'BB', flag: '🇧🇧' },
  // 3-digit dial codes
  { dialCode: '+880', country: 'Bangladesh', countryCode: 'BD', flag: '🇧🇩' },
  { dialCode: '+971', country: 'United Arab Emirates', countryCode: 'AE', flag: '🇦🇪' },
  { dialCode: '+966', country: 'Saudi Arabia', countryCode: 'SA', flag: '🇸🇦' },
  { dialCode: '+974', country: 'Qatar', countryCode: 'QA', flag: '🇶🇦' },
  { dialCode: '+965', country: 'Kuwait', countryCode: 'KW', flag: '🇰🇼' },
  { dialCode: '+968', country: 'Oman', countryCode: 'OM', flag: '🇴🇲' },
  { dialCode: '+973', country: 'Bahrain', countryCode: 'BH', flag: '🇧🇭' },
  { dialCode: '+962', country: 'Jordan', countryCode: 'JO', flag: '🇯🇴' },
  { dialCode: '+961', country: 'Lebanon', countryCode: 'LB', flag: '🇱🇧' },
  { dialCode: '+964', country: 'Iraq', countryCode: 'IQ', flag: '🇮🇶' },
  { dialCode: '+972', country: 'Israel', countryCode: 'IL', flag: '🇮🇱' },
  { dialCode: '+977', country: 'Nepal', countryCode: 'NP', flag: '🇳🇵' },
  { dialCode: '+975', country: 'Bhutan', countryCode: 'BT', flag: '🇧🇹' },
  { dialCode: '+960', country: 'Maldives', countryCode: 'MV', flag: '🇲🇻' },
  { dialCode: '+855', country: 'Cambodia', countryCode: 'KH', flag: '🇰🇭' },
  { dialCode: '+856', country: 'Laos', countryCode: 'LA', flag: '🇱🇦' },
  { dialCode: '+852', country: 'Hong Kong', countryCode: 'HK', flag: '🇭🇰' },
  { dialCode: '+853', country: 'Macau', countryCode: 'MO', flag: '🇲🇴' },
  { dialCode: '+886', country: 'Taiwan', countryCode: 'TW', flag: '🇹🇼' },
  { dialCode: '+234', country: 'Nigeria', countryCode: 'NG', flag: '🇳🇬' },
  { dialCode: '+254', country: 'Kenya', countryCode: 'KE', flag: '🇰🇪' },
  { dialCode: '+233', country: 'Ghana', countryCode: 'GH', flag: '🇬🇭' },
  { dialCode: '+212', country: 'Morocco', countryCode: 'MA', flag: '🇲🇦' },
  { dialCode: '+213', country: 'Algeria', countryCode: 'DZ', flag: '🇩🇿' },
  { dialCode: '+216', country: 'Tunisia', countryCode: 'TN', flag: '🇹🇳' },
  { dialCode: '+251', country: 'Ethiopia', countryCode: 'ET', flag: '🇪🇹' },
  { dialCode: '+255', country: 'Tanzania', countryCode: 'TZ', flag: '🇹🇿' },
  { dialCode: '+256', country: 'Uganda', countryCode: 'UG', flag: '🇺🇬' },
  { dialCode: '+351', country: 'Portugal', countryCode: 'PT', flag: '🇵🇹' },
  { dialCode: '+353', country: 'Ireland', countryCode: 'IE', flag: '🇮🇪' },
  { dialCode: '+358', country: 'Finland', countryCode: 'FI', flag: '🇫🇮' },
  { dialCode: '+380', country: 'Ukraine', countryCode: 'UA', flag: '🇺🇦' },
  { dialCode: '+375', country: 'Belarus', countryCode: 'BY', flag: '🇧🇾' },
  { dialCode: '+370', country: 'Lithuania', countryCode: 'LT', flag: '🇱🇹' },
  { dialCode: '+371', country: 'Latvia', countryCode: 'LV', flag: '🇱🇻' },
  { dialCode: '+372', country: 'Estonia', countryCode: 'EE', flag: '🇪🇪' },
  { dialCode: '+420', country: 'Czechia', countryCode: 'CZ', flag: '🇨🇿' },
  { dialCode: '+421', country: 'Slovakia', countryCode: 'SK', flag: '🇸🇰' },
  { dialCode: '+998', country: 'Uzbekistan', countryCode: 'UZ', flag: '🇺🇿' },
  { dialCode: '+994', country: 'Azerbaijan', countryCode: 'AZ', flag: '🇦🇿' },
  { dialCode: '+995', country: 'Georgia', countryCode: 'GE', flag: '🇬🇪' },
  { dialCode: '+593', country: 'Ecuador', countryCode: 'EC', flag: '🇪🇨' },
  { dialCode: '+598', country: 'Uruguay', countryCode: 'UY', flag: '🇺🇾' },
  { dialCode: '+595', country: 'Paraguay', countryCode: 'PY', flag: '🇵🇾' },
  { dialCode: '+591', country: 'Bolivia', countryCode: 'BO', flag: '🇧🇴' },
  // 2-digit dial codes
  { dialCode: '+91', country: 'India', countryCode: 'IN', flag: '🇮🇳' },
  { dialCode: '+92', country: 'Pakistan', countryCode: 'PK', flag: '🇵🇰' },
  { dialCode: '+94', country: 'Sri Lanka', countryCode: 'LK', flag: '🇱🇰' },
  { dialCode: '+93', country: 'Afghanistan', countryCode: 'AF', flag: '🇦🇫' },
  { dialCode: '+95', country: 'Myanmar', countryCode: 'MM', flag: '🇲🇲' },
  { dialCode: '+98', country: 'Iran', countryCode: 'IR', flag: '🇮🇷' },
  { dialCode: '+90', country: 'Turkey', countryCode: 'TR', flag: '🇹🇷' },
  { dialCode: '+44', country: 'United Kingdom', countryCode: 'GB', flag: '🇬🇧' },
  { dialCode: '+49', country: 'Germany', countryCode: 'DE', flag: '🇩🇪' },
  { dialCode: '+33', country: 'France', countryCode: 'FR', flag: '🇫🇷' },
  { dialCode: '+34', country: 'Spain', countryCode: 'ES', flag: '🇪🇸' },
  { dialCode: '+39', country: 'Italy', countryCode: 'IT', flag: '🇮🇹' },
  { dialCode: '+31', country: 'Netherlands', countryCode: 'NL', flag: '🇳🇱' },
  { dialCode: '+32', country: 'Belgium', countryCode: 'BE', flag: '🇧🇪' },
  { dialCode: '+41', country: 'Switzerland', countryCode: 'CH', flag: '🇨🇭' },
  { dialCode: '+43', country: 'Austria', countryCode: 'AT', flag: '🇦🇹' },
  { dialCode: '+45', country: 'Denmark', countryCode: 'DK', flag: '🇩🇰' },
  { dialCode: '+46', country: 'Sweden', countryCode: 'SE', flag: '🇸🇪' },
  { dialCode: '+47', country: 'Norway', countryCode: 'NO', flag: '🇳🇴' },
  { dialCode: '+48', country: 'Poland', countryCode: 'PL', flag: '🇵🇱' },
  { dialCode: '+30', country: 'Greece', countryCode: 'GR', flag: '🇬🇷' },
  { dialCode: '+36', country: 'Hungary', countryCode: 'HU', flag: '🇭🇺' },
  { dialCode: '+40', country: 'Romania', countryCode: 'RO', flag: '🇷🇴' },
  { dialCode: '+60', country: 'Malaysia', countryCode: 'MY', flag: '🇲🇾' },
  { dialCode: '+65', country: 'Singapore', countryCode: 'SG', flag: '🇸🇬' },
  { dialCode: '+62', country: 'Indonesia', countryCode: 'ID', flag: '🇮🇩' },
  { dialCode: '+63', country: 'Philippines', countryCode: 'PH', flag: '🇵🇭' },
  { dialCode: '+66', country: 'Thailand', countryCode: 'TH', flag: '🇹🇭' },
  { dialCode: '+84', country: 'Vietnam', countryCode: 'VN', flag: '🇻🇳' },
  { dialCode: '+61', country: 'Australia', countryCode: 'AU', flag: '🇦🇺' },
  { dialCode: '+64', country: 'New Zealand', countryCode: 'NZ', flag: '🇳🇿' },
  { dialCode: '+81', country: 'Japan', countryCode: 'JP', flag: '🇯🇵' },
  { dialCode: '+82', country: 'South Korea', countryCode: 'KR', flag: '🇰🇷' },
  { dialCode: '+86', country: 'China', countryCode: 'CN', flag: '🇨🇳' },
  { dialCode: '+55', country: 'Brazil', countryCode: 'BR', flag: '🇧🇷' },
  { dialCode: '+52', country: 'Mexico', countryCode: 'MX', flag: '🇲🇽' },
  { dialCode: '+54', country: 'Argentina', countryCode: 'AR', flag: '🇦🇷' },
  { dialCode: '+56', country: 'Chile', countryCode: 'CL', flag: '🇨🇱' },
  { dialCode: '+57', country: 'Colombia', countryCode: 'CO', flag: '🇨🇴' },
  { dialCode: '+51', country: 'Peru', countryCode: 'PE', flag: '🇵🇪' },
  { dialCode: '+58', country: 'Venezuela', countryCode: 'VE', flag: '🇻🇪' },
  { dialCode: '+20', country: 'Egypt', countryCode: 'EG', flag: '🇪🇬' },
  { dialCode: '+27', country: 'South Africa', countryCode: 'ZA', flag: '🇿🇦' },
  // 1-digit dial codes
  { dialCode: '+1', country: 'United States / Canada', countryCode: 'US', flag: '🇺🇸' },
  { dialCode: '+7', country: 'Russia / Kazakhstan', countryCode: 'RU', flag: '🇷🇺' },
];

const SORTED_COUNTRY_MAP = [...PHONE_COUNTRY_MAP].sort(
  (a, b) => b.dialCode.length - a.dialCode.length
);

export function countryCodeToFlag(iso2?: string): string {
  const clean = String(iso2 || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(clean)) return '🌍';
  return String.fromCodePoint(
    0x1f1e6 + clean.charCodeAt(0) - 65,
    0x1f1e6 + clean.charCodeAt(1) - 65
  );
}

export function resolveCountryFromPhone(phone?: string): CountryInfo | null {
  const raw = String(phone || '').trim();
  if (!raw || raw.startsWith('+tg') || raw.includes('@')) return null;
  const normalized = raw.startsWith('00')
    ? `+${raw.slice(2).replace(/\D/g, '')}`
    : raw.startsWith('+')
    ? `+${raw.slice(1).replace(/\D/g, '')}`
    : '';
  if (!normalized || normalized.length < 7) return null;
  for (const entry of SORTED_COUNTRY_MAP) {
    if (normalized.startsWith(entry.dialCode)) {
      return entry;
    }
  }
  return null;
}

export function deriveRealNameFromContact(contact: Contact): {
  realName: string;
  source: string;
} {
  const cf = contact.customFields || {};
  const explicitReal =
    contact.realName ||
    cf.realName ||
    cf.real_name ||
    cf.fullName ||
    cf.full_name ||
    [cf.firstName || cf.first_name, cf.lastName || cf.last_name].filter(Boolean).join(' ').trim();

  if (explicitReal && explicitReal.trim()) {
    return { realName: explicitReal.trim(), source: 'Verified Profile / Custom Field' };
  }

  const rawName = String(contact.name || '').trim();
  const isGenericName =
    !rawName ||
    rawName.startsWith('@') ||
    rawName.startsWith('+') ||
    /^(Telegram User|WA Contact|Customer|Unknown|User)\b/i.test(rawName) ||
    /^(messenger|whatsapp|viber|instagram|tiktok|snapchat|sms|textnow)\s+u?\d+$/i.test(rawName);

  if (!isGenericName) {
    return { realName: rawName, source: 'Account Profile' };
  }

  if (contact.telegramUsername) {
    return { realName: 'Not disclosed', source: `Handle only (@${contact.telegramUsername.replace(/^@+/, '')})` };
  }

  return { realName: 'Unknown', source: 'Awaiting profile data' };
}

/**
 * Strips platform-specific auto-generated media placeholder labels so
 * "[Attachment: video.mp4]", "[Video: video.mp4]", "[Video]", and "" all compare identically.
 */
export function normalizeMediaPlaceholderText(text?: string): string {
  const raw = String(text ?? '').trim();
  if (!raw) return '';
  if (
    /^\[(attachment|photo|image|video|audio|voice|voice note|voice message|gif|animation|sticker|document|media|media attachment|file)(\s*[:\-].*)?\]$/i.test(
      raw
    )
  ) {
    return '__MEDIA_PLACEHOLDER__';
  }
  return raw.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function extractExternalNumericMsgKey(extId?: string): string {
  const raw = String(extId || '').trim();
  if (!raw) return '';
  const tgMatch = raw.match(/^(?:tg|tl|tgbot)_[^_]+_(\d+)$/);
  if (tgMatch) return `tgnum:${tgMatch[1]}`;
  return raw;
}

/**
 * Detects duplicate messages caused by optimistic UI send + API response + SSE echo +
 * MTProto/Telethon/Omnichannel background sync emitting slightly different IDs or placeholder text.
 */
export function areChatMessagesDuplicate(a: ChatMessage, b: ChatMessage): boolean {
  if (!a || !b) return false;
  if (a.id && b.id && a.id === b.id) return true;
  if (a.externalMessageId && b.externalMessageId) {
    if (a.externalMessageId === b.externalMessageId) return true;
    const keyA = extractExternalNumericMsgKey(a.externalMessageId);
    const keyB = extractExternalNumericMsgKey(b.externalMessageId);
    if (keyA && keyB && keyA === keyB && a.sender === b.sender) return true;
  }

  if (a.sender !== b.sender) return false;

  const ta = typeof a.createdAtMs === 'number' && a.createdAtMs > 0 ? a.createdAtMs : 0;
  const tb = typeof b.createdAtMs === 'number' && b.createdAtMs > 0 ? b.createdAtMs : 0;
  const diffMs = ta > 0 && tb > 0 ? Math.abs(ta - tb) : 0;

  // Never collapse two messages that are far apart (> 3 minutes) unless IDs match
  const hasBothTimes = ta > 0 && tb > 0;
  const attA = a.attachment;
  const attB = b.attachment;
  const hasMediaA = Boolean(attA || a.mediaUrl);
  const hasMediaB = Boolean(attB || b.mediaUrl);

  const normTextA = normalizeMediaPlaceholderText(a.text);
  const normTextB = normalizeMediaPlaceholderText(b.text);

  if (hasMediaA && hasMediaB) {
    // Same exact local media URL within 5 minutes
    const urlA = attA?.url || a.mediaUrl || '';
    const urlB = attB?.url || b.mediaUrl || '';
    if (urlA && urlB && urlA === urlB && !urlA.startsWith('data:') && (!hasBothTimes || diffMs < 300_000)) {
      return true;
    }

    const typeA = String(attA?.type || '').toLowerCase();
    const typeB = String(attB?.type || '').toLowerCase();
    const nameA = String(attA?.name || '').trim().toLowerCase();
    const nameB = String(attB?.name || '').trim().toLowerCase();
    const sameType = !typeA || !typeB || typeA === typeB;
    const sameName = Boolean(nameA && nameB && nameA === nameB);
    const sameCaption =
      normTextA === normTextB ||
      normTextA === '' ||
      normTextB === '' ||
      normTextA === '__MEDIA_PLACEHOLDER__' ||
      normTextB === '__MEDIA_PLACEHOLDER__';

    if (sameType && sameName && sameCaption && (!hasBothTimes || diffMs < 180_000)) {
      return true;
    }
    // Voice notes / stickers / GIFs often get renamed by Telegram/WhatsApp on echo
    const isAutoRenamedType = ['voice', 'photo', 'video', 'gif', 'sticker', 'audio'].includes(typeA || typeB);
    if (
      isAutoRenamedType &&
      sameType &&
      sameCaption &&
      hasBothTimes &&
      diffMs < (a.sender === 'agent' ? 180_000 : 25_000)
    ) {
      return true;
    }
  }

  // Exact same non-empty text message from same sender within echo window
  if (
    !hasMediaA &&
    !hasMediaB &&
    normTextA &&
    normTextA !== '__MEDIA_PLACEHOLDER__' &&
    normTextA === normTextB
  ) {
    const windowMs = a.sender === 'agent' ? 180_000 : 12_000;
    if (hasBothTimes && diffMs < windowMs) {
      // Only treat identical short agent text as duplicate if one lacks an externalMessageId or they share platform
      if (a.sender === 'agent' && (!a.externalMessageId || !b.externalMessageId)) {
        return true;
      }
      if (!a.externalMessageId && !b.externalMessageId && diffMs < 5_000) {
        return true;
      }
    }
  }

  return false;
}

export function deduplicateMessageList(list: ChatMessage[]): ChatMessage[] {
  if (!Array.isArray(list) || list.length <= 1) return list || [];
  const out: ChatMessage[] = [];
  for (const msg of list) {
    if (!msg) continue;
    const matchIdx = out.findIndex((existing) => areChatMessagesDuplicate(existing, msg));
    if (matchIdx === -1) {
      out.push(msg);
      continue;
    }
    const prev = out[matchIdx];
    const prevAtt = prev.attachment;
    const nextAtt = msg.attachment;
    // Prefer richer message metadata (keep original ID so React keys & Firestore refs stay stable)
    const bestUrl =
      (prevAtt?.url && !prevAtt.url.startsWith('data:') ? prevAtt.url : '') ||
      (nextAtt?.url && !nextAtt.url.startsWith('data:') ? nextAtt.url : '') ||
      nextAtt?.url ||
      prevAtt?.url;
    const mergedText =
      normalizeMediaPlaceholderText(prev.text) === '__MEDIA_PLACEHOLDER__' &&
      normalizeMediaPlaceholderText(msg.text) !== '__MEDIA_PLACEHOLDER__' &&
      msg.text
        ? msg.text
        : prev.text || msg.text;
    const rank = (s: ChatMessage['status']) => (s === 'read' ? 3 : s === 'delivered' ? 2 : 1);
    out[matchIdx] = {
      ...msg,
      ...prev,
      id: prev.id,
      text: mergedText,
      status: rank(msg.status) >= rank(prev.status) ? msg.status : prev.status,
      externalMessageId: prev.externalMessageId || msg.externalMessageId,
      createdAtMs: prev.createdAtMs || msg.createdAtMs,
      mediaUrl: (prev.mediaUrl && !prev.mediaUrl.startsWith('data:') ? prev.mediaUrl : undefined) || msg.mediaUrl || prev.mediaUrl,
      attachment:
        prevAtt || nextAtt
          ? {
              ...(nextAtt || prevAtt!),
              ...(prevAtt || {}),
              ...(bestUrl ? { url: bestUrl } : {}),
            }
          : undefined,
      deliveryFailed: prev.deliveryFailed === false || msg.deliveryFailed === false ? false : prev.deliveryFailed ?? msg.deliveryFailed,
      deliveryError: prev.deliveryFailed === false || msg.deliveryFailed === false ? undefined : prev.deliveryError ?? msg.deliveryError,
    };
  }
  return out;
}

export type DuplicateMatchReason = 'phone' | 'username' | 'uid' | 'email';

export interface DuplicateContactGroup {
  groupId: string;
  keepContactId: string;
  contacts: Contact[];
  duplicateIds: string[];
  matchedReasons: DuplicateMatchReason[];
}

const PLATFORM_ID_PREFIX_RX =
  /^(tg|telegram|wa|whatsapp|vb|viber|ig|instagram|fb|facebook|messenger|tt|tiktok|sc|snapchat|tn|textnow|gv|google_voice|sms|platform)_+/i;

export function normalizeContactPhoneDigits(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s || /^\+tg/i.test(s) || /^tg:/i.test(s)) return '';
  const digits = s.replace(/\D/g, '');
  if (digits.length < 7 || /^0+$/.test(digits)) return '';
  return digits;
}

export function normalizeContactHandle(raw?: string | null): string {
  const s = String(raw || '').trim().replace(/^@+/, '').toLowerCase();
  if (!s || s.length < 2 || /\s/.test(s)) return '';
  return s;
}

export function normalizeContactUid(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  return s.replace(PLATFORM_ID_PREFIX_RX, '').replace(/^\+tg/i, '').trim().toLowerCase();
}

export function normalizeContactEmail(raw?: string | null): string {
  const s = String(raw || '').trim().toLowerCase();
  if (!s || !s.includes('@') || !s.includes('.')) return '';
  return s;
}

export function getContactIdentityKeys(
  c: Partial<Contact>
): Array<{ key: string; reason: DuplicateMatchReason }> {
  const out: Array<{ key: string; reason: DuplicateMatchReason }> = [];
  const seen = new Set<string>();
  const add = (key: string, reason: DuplicateMatchReason) => {
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ key, reason });
  };

  // Synthetic +tg<uid> phone contains real Telegram UID
  const rawPhone = String(c.phoneNumber || '').trim();
  if (/^\+tg\d{4,}$/i.test(rawPhone)) {
    add(`uid:${rawPhone.slice(3).toLowerCase()}`, 'uid');
  } else {
    const digits = normalizeContactPhoneDigits(rawPhone);
    if (digits) {
      add(`phone:${digits}`, 'phone');
      if (digits.length >= 9) {
        add(`phonesuf:${digits.slice(-9)}`, 'phone');
      }
    }
  }

  const handle = normalizeContactHandle(c.telegramUsername || c.customFields?.handle);
  if (handle) {
    add(`user:${handle}`, 'username');
  }

  const uidCandidates = [
    c.telegramUid,
    c.customFields?.platformId,
    c.customFields?.botChatId,
  ];
  for (const u of uidCandidates) {
    const cleanUid = normalizeContactUid(u);
    if (cleanUid && cleanUid.length >= 4) {
      add(`uid:${cleanUid}`, 'uid');
    }
  }

  const email = normalizeContactEmail(c.email || c.customFields?.email);
  if (email) {
    add(`email:${email}`, 'email');
  }

  return out;
}

export function areContactsDuplicate(a: Partial<Contact>, b: Partial<Contact>): boolean {
  const keysA = new Set(getContactIdentityKeys(a).map((k) => k.key));
  if (keysA.size === 0) return false;
  return getContactIdentityKeys(b).some((k) => keysA.has(k.key));
}

export function findExistingMatchingContact(
  contacts: Contact[],
  candidate: Partial<Contact>
): Contact | undefined {
  const candKeys = getContactIdentityKeys(candidate);
  if (candKeys.length === 0) return undefined;
  const candSet = new Set(candKeys.map((k) => k.key));
  const candPlat = String(candidate.platform || '').trim().toLowerCase();

  if (candPlat) {
    const samePlat = contacts.find((c) => {
      if (String(c.platform || '').trim().toLowerCase() !== candPlat) return false;
      return getContactIdentityKeys(c).some((k) => candSet.has(k.key));
    });
    if (samePlat) return samePlat;
  }

  return contacts.find((c) => getContactIdentityKeys(c).some((k) => candSet.has(k.key)));
}

function scoreOriginalContact(c: Contact, messageCount: number): number {
  let score = 0;
  const phone = String(c.phoneNumber || '').trim();
  if (phone && !phone.startsWith('+tg') && !phone.startsWith('+0000')) score += 40;
  if (c.realName) score += 25;
  if (c.name && !/^(Telegram User|WA Contact|Customer|Unknown|User)\b/i.test(c.name) && !c.name.startsWith('@') && !c.name.startsWith('+')) {
    score += 15;
  }
  if (c.telegramUsername) score += 12;
  if (c.telegramUid && !c.telegramUid.startsWith('tg_')) score += 10;
  if (c.email) score += 10;
  if (c.country) score += 8;
  if (c.ipAddress) score += 6;
  if (c.initialSessionId || c.platformConnectionId) score += 8;
  if (c.optInStatus === 'opted_out' || c.optInStatus === 'dnc_suppressed') score += 5;
  score += Math.min(messageCount * 4, 40);
  return score;
}

export function findDuplicateContactGroups(
  contacts: Contact[],
  chats: Record<string, ChatMessage[]> = {}
): DuplicateContactGroup[] {
  const n = contacts.length;
  if (n <= 1) return [];

  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    let cur = x;
    while (parent[cur] !== r) {
      const next = parent[cur];
      parent[cur] = r;
      cur = next;
    }
    return r;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const keyOwner = new Map<string, number>();
  const pairReasons = new Map<number, Set<DuplicateMatchReason>>();

  for (let i = 0; i < n; i++) {
    const keys = getContactIdentityKeys(contacts[i]);
    for (const { key, reason } of keys) {
      const owner = keyOwner.get(key);
      if (owner !== undefined && owner !== i) {
        union(owner, i);
        const root = find(owner);
        if (!pairReasons.has(root)) pairReasons.set(root, new Set());
        pairReasons.get(root)!.add(reason);
      } else {
        keyOwner.set(key, i);
      }
    }
  }

  // Gather reasons properly under final roots
  const groupsMap = new Map<number, Contact[]>();
  const rootReasons = new Map<number, Set<DuplicateMatchReason>>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (!groupsMap.has(r)) groupsMap.set(r, []);
    groupsMap.get(r)!.push(contacts[i]);
  }
  for (const [oldRoot, reasons] of pairReasons.entries()) {
    const finalRoot = find(oldRoot);
    if (!rootReasons.has(finalRoot)) rootReasons.set(finalRoot, new Set());
    reasons.forEach((reason) => rootReasons.get(finalRoot)!.add(reason));
  }

  const groups: DuplicateContactGroup[] = [];
  for (const [root, members] of groupsMap.entries()) {
    if (members.length <= 1) continue;
    const sorted = [...members].sort((a, b) => {
      const tsA = Date.parse(a.createdAt || '') || Number.MAX_SAFE_INTEGER;
      const tsB = Date.parse(b.createdAt || '') || Number.MAX_SAFE_INTEGER;
      const scoreA = scoreOriginalContact(a, (chats[a.id] || []).length);
      const scoreB = scoreOriginalContact(b, (chats[b.id] || []).length);
      if (scoreB !== scoreA) return scoreB - scoreA;
      return tsA - tsB;
    });
    const keep = sorted[0];
    groups.push({
      groupId: `dup_${keep.id}`,
      keepContactId: keep.id,
      contacts: sorted,
      duplicateIds: sorted.slice(1).map((c) => c.id),
      matchedReasons: Array.from(rootReasons.get(root) || ['phone']),
    });
  }

  return groups.sort((a, b) => b.contacts.length - a.contacts.length);
}

export function mergeContactPair(keep: Contact, dup: Contact): Contact {
  const pickNonEmpty = <T,>(a: T | undefined, b: T | undefined): T | undefined => {
    if (a !== undefined && a !== null && String(a).trim() !== '') return a;
    return b;
  };
  const keepPhone = String(keep.phoneNumber || '').trim();
  const dupPhone = String(dup.phoneNumber || '').trim();
  const bestPhone =
    keepPhone && !keepPhone.startsWith('+tg') && !keepPhone.startsWith('+0000')
      ? keepPhone
      : dupPhone && !dupPhone.startsWith('+tg') && !dupPhone.startsWith('+0000')
      ? dupPhone
      : keepPhone || dupPhone;

  const isGenericName = (n?: string) =>
    !n ||
    /^(Telegram User|WA Contact|Customer|Unknown|User)\b/i.test(n) ||
    n.startsWith('@') ||
    n.startsWith('+');

  const bestOptInStatus =
    keep.optInStatus === 'dnc_suppressed' || dup.optInStatus === 'dnc_suppressed'
      ? 'dnc_suppressed'
      : keep.optInStatus === 'opted_out' || dup.optInStatus === 'opted_out'
      ? 'opted_out'
      : keep.optInStatus || dup.optInStatus;

  const mergedTags = Array.from(new Set([...(keep.tags || []), ...(dup.tags || [])].filter(Boolean)));
  const mergedCustom =
    keep.customFields || dup.customFields
      ? { ...(dup.customFields || {}), ...(keep.customFields || {}) }
      : undefined;

  return {
    ...dup,
    ...keep,
    id: keep.id,
    name: !isGenericName(keep.name) ? keep.name : !isGenericName(dup.name) ? dup.name : keep.name || dup.name,
    realName: pickNonEmpty(keep.realName, dup.realName),
    phoneNumber: bestPhone,
    email: pickNonEmpty(keep.email, dup.email),
    telegramUsername: pickNonEmpty(keep.telegramUsername, dup.telegramUsername),
    telegramUid:
      keep.telegramUid && !keep.telegramUid.startsWith('tg_')
        ? keep.telegramUid
        : dup.telegramUid || keep.telegramUid,
    avatarUrl:
      keep.avatarUrl && dup.avatarUrl
        ? (Date.parse(dup.avatarUpdatedAt || '') > Date.parse(keep.avatarUpdatedAt || '') ? dup.avatarUrl : keep.avatarUrl)
        : pickNonEmpty(keep.avatarUrl, dup.avatarUrl),
    avatarUpdatedAt:
      keep.avatarUrl && dup.avatarUrl
        ? (Date.parse(dup.avatarUpdatedAt || '') > Date.parse(keep.avatarUpdatedAt || '') ? dup.avatarUpdatedAt : keep.avatarUpdatedAt)
        : pickNonEmpty(keep.avatarUpdatedAt, dup.avatarUpdatedAt),
    hasTelegram: Boolean(keep.hasTelegram || dup.hasTelegram),
    platform: keep.platform || dup.platform,
    platformConnectionId: pickNonEmpty(keep.platformConnectionId, dup.platformConnectionId),
    platformConnectionLabel: pickNonEmpty(keep.platformConnectionLabel, dup.platformConnectionLabel),
    initialSessionId: pickNonEmpty(keep.initialSessionId, dup.initialSessionId),
    assignedModeratorId: pickNonEmpty(keep.assignedModeratorId, dup.assignedModeratorId),
    country: pickNonEmpty(keep.country, dup.country),
    countryCode: pickNonEmpty(keep.countryCode, dup.countryCode),
    countryFlag: pickNonEmpty(keep.countryFlag, dup.countryFlag),
    city: pickNonEmpty(keep.city, dup.city),
    region: pickNonEmpty(keep.region, dup.region),
    isp: pickNonEmpty(keep.isp, dup.isp),
    ipAddress: pickNonEmpty(keep.ipAddress, dup.ipAddress),
    locationSource: keep.locationSource || dup.locationSource,
    company: pickNonEmpty(keep.company, dup.company),
    notes:
      keep.notes && dup.notes && keep.notes !== dup.notes
        ? `${keep.notes}\n${dup.notes}`.slice(0, 1000)
        : keep.notes || dup.notes,
    tags: mergedTags,
    customFields: mergedCustom,
    optInStatus: bestOptInStatus,
    optOutTimestamp: keep.optOutTimestamp || dup.optOutTimestamp,
    optOutReason: keep.optOutReason || dup.optOutReason,
    isArchived: Boolean(keep.isArchived && dup.isArchived),
    createdAt:
      (Date.parse(keep.createdAt || '') || Number.MAX_SAFE_INTEGER) <=
      (Date.parse(dup.createdAt || '') || Number.MAX_SAFE_INTEGER)
        ? keep.createdAt
        : dup.createdAt,
  };
}

export function isContactChannelActive(contact: Pick<Contact, 'channelStatus' | 'telegramStatus'>): boolean {
  if (contact.channelStatus === 'active') return true;
  if (contact.channelStatus === 'inactive') return false;
  return contact.telegramStatus === 'active';
}


