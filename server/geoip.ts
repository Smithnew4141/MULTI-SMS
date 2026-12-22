import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { getGeoIpDataFilePath } from './config';

export interface GeoIpResult {
  country: string;
  countryCode: string;
  countryFlag: string;
  city?: string;
  region?: string;
  isp?: string;
  source: 'local_geoip' | 'custom_geoip' | 'ipwho_cache' | 'ipwho_live';
}

interface CidrEntry {
  baseInt: number;
  maskInt: number;
  country: string;
  countryCode: string;
  city?: string;
  region?: string;
  isp?: string;
}

const MAX_CACHE_ENTRIES = 5000;
const CACHE_TTL_MS = 6 * 3600 * 1000;
const ipGeoLookupCache = new Map<string, GeoIpResult & { cachedAt: number }>();

export function iso2ToFlag(iso2?: string): string {
  const clean = String(iso2 || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(clean)) return '🌍';
  return String.fromCodePoint(
    0x1f1e6 + clean.charCodeAt(0) - 65,
    0x1f1e6 + clean.charCodeAt(1) - 65
  );
}

export function isPublicIpAddress(ip: string): boolean {
  const clean = String(ip || '').trim();
  const ver = net.isIP(clean);
  if (ver === 4) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return false;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 192 && b === 0) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    if (a >= 224) return false;
    return true;
  }
  if (ver === 6) {
    const lower = clean.toLowerCase();
    if (lower === '::' || lower === '::1') return false;
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80') || lower.startsWith('ff')) {
      return false;
    }
    return true;
  }
  return false;
}

function ipv4ToUint32(ip: string): number | null {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return null;
  return (((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0);
}

function parseCidrEntry(raw: {
  cidr: string;
  country: string;
  countryCode: string;
  city?: string;
  region?: string;
  isp?: string;
}): CidrEntry | null {
  const [ipPart, bitsPart] = String(raw.cidr || '').split('/');
  const base = ipv4ToUint32(ipPart.trim());
  if (base === null) return null;
  const bits = Math.max(0, Math.min(32, Number(bitsPart ?? 24)));
  const mask = bits === 0 ? 0 : ((0xffffffff << (32 - bits)) >>> 0);
  return {
    baseInt: (base & mask) >>> 0,
    maskInt: mask,
    country: String(raw.country || '').trim(),
    countryCode: String(raw.countryCode || '').trim().toUpperCase(),
    city: raw.city,
    region: raw.region,
    isp: raw.isp,
  };
}

// Built-in lightweight local CIDR table for instant offline/high-traffic lookup
const BUILTIN_CIDR_ROWS: Array<{
  cidr: string;
  country: string;
  countryCode: string;
  city?: string;
  region?: string;
  isp?: string;
}> = [
  // Global public DNS / CDN ranges (useful for instant verification & cloud egress)
  { cidr: '8.8.8.0/24', country: 'United States', countryCode: 'US', city: 'Mountain View', region: 'California', isp: 'Google LLC' },
  { cidr: '8.8.4.0/24', country: 'United States', countryCode: 'US', city: 'Mountain View', region: 'California', isp: 'Google LLC' },
  { cidr: '1.1.1.0/24', country: 'United States', countryCode: 'US', city: 'San Francisco', region: 'California', isp: 'Cloudflare' },
  { cidr: '1.0.0.0/24', country: 'Australia', countryCode: 'AU', city: 'Sydney', region: 'New South Wales', isp: 'Cloudflare / APNIC' },
  { cidr: '9.9.9.0/24', country: 'United States', countryCode: 'US', isp: 'Quad9' },
  // Regional ISP blocks (Bangladesh, India, UK, UAE, Saudi Arabia, Singapore, Japan, Germany, France, Mexico)
  { cidr: '103.106.0.0/16', country: 'Bangladesh', countryCode: 'BD', city: 'Dhaka', region: 'Dhaka Division' },
  { cidr: '103.108.140.0/22', country: 'Bangladesh', countryCode: 'BD', city: 'Dhaka', region: 'Dhaka Division' },
  { cidr: '103.145.0.0/16', country: 'Bangladesh', countryCode: 'BD' },
  { cidr: '103.175.0.0/16', country: 'Bangladesh', countryCode: 'BD' },
  { cidr: '27.147.128.0/17', country: 'Bangladesh', countryCode: 'BD', isp: 'Grameenphone' },
  { cidr: '37.111.192.0/18', country: 'Bangladesh', countryCode: 'BD', isp: 'Grameenphone' },
  { cidr: '119.30.32.0/20', country: 'Bangladesh', countryCode: 'BD', isp: 'Banglalink' },
  { cidr: '118.179.0.0/16', country: 'Bangladesh', countryCode: 'BD', isp: 'Link3 / BD ISP' },
  { cidr: '103.21.0.0/16', country: 'India', countryCode: 'IN' },
  { cidr: '49.32.0.0/11', country: 'India', countryCode: 'IN', isp: 'Reliance Jio' },
  { cidr: '106.192.0.0/10', country: 'India', countryCode: 'IN', isp: 'Airtel India' },
  { cidr: '51.140.0.0/14', country: 'United Kingdom', countryCode: 'GB', city: 'London' },
  { cidr: '81.128.0.0/10', country: 'United Kingdom', countryCode: 'GB', isp: 'BT Group' },
  { cidr: '5.30.0.0/15', country: 'United Arab Emirates', countryCode: 'AE', isp: 'Etisalat' },
  { cidr: '94.200.0.0/13', country: 'United Arab Emirates', countryCode: 'AE', isp: 'du Telecom' },
  { cidr: '188.48.0.0/13', country: 'Saudi Arabia', countryCode: 'SA', isp: 'STC' },
  { cidr: '13.212.0.0/14', country: 'Singapore', countryCode: 'SG', city: 'Singapore' },
  { cidr: '116.14.0.0/15', country: 'Singapore', countryCode: 'SG', isp: 'Singtel' },
  { cidr: '13.112.0.0/14', country: 'Japan', countryCode: 'JP', city: 'Tokyo' },
  { cidr: '18.192.0.0/14', country: 'Germany', countryCode: 'DE', city: 'Frankfurt' },
  { cidr: '51.15.0.0/16', country: 'France', countryCode: 'FR', city: 'Paris' },
  { cidr: '187.128.0.0/10', country: 'Mexico', countryCode: 'MX' },
  { cidr: '149.154.160.0/20', country: 'Netherlands', countryCode: 'NL', isp: 'Telegram Messenger Network' },
];

const builtinCidrs: CidrEntry[] = BUILTIN_CIDR_ROWS.map(parseCidrEntry).filter(Boolean) as CidrEntry[];
let customCidrsLoaded = false;
let customCidrs: CidrEntry[] = [];

function ensureCustomCidrsLoaded(): void {
  if (customCidrsLoaded) return;
  customCidrsLoaded = true;
  const filePath = getGeoIpDataFilePath();
  if (!filePath) return;
  try {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) return;
    const raw = JSON.parse(fs.readFileSync(resolved, 'utf8'));
    if (Array.isArray(raw)) {
      customCidrs = raw.map(parseCidrEntry).filter(Boolean) as CidrEntry[];
    }
  } catch {
    customCidrs = [];
  }
}

export function lookupLocalGeoIp(ip: string): GeoIpResult | null {
  ensureCustomCidrsLoaded();
  const clean = String(ip || '').trim();
  const ipInt = ipv4ToUint32(clean);
  if (ipInt === null) return null;

  for (const entry of customCidrs) {
    if (((ipInt & entry.maskInt) >>> 0) === entry.baseInt) {
      return {
        country: entry.country,
        countryCode: entry.countryCode,
        countryFlag: iso2ToFlag(entry.countryCode),
        city: entry.city,
        region: entry.region,
        isp: entry.isp,
        source: 'custom_geoip',
      };
    }
  }
  for (const entry of builtinCidrs) {
    if (((ipInt & entry.maskInt) >>> 0) === entry.baseInt) {
      return {
        country: entry.country,
        countryCode: entry.countryCode,
        countryFlag: iso2ToFlag(entry.countryCode),
        city: entry.city,
        region: entry.region,
        isp: entry.isp,
        source: 'local_geoip',
      };
    }
  }
  return null;
}

export function clearExpiredGeoIpCache(): number {
  const now = Date.now();
  let removed = 0;
  for (const [ip, entry] of ipGeoLookupCache.entries()) {
    if (now - entry.cachedAt >= CACHE_TTL_MS) {
      ipGeoLookupCache.delete(ip);
      removed += 1;
    }
  }
  if (ipGeoLookupCache.size > MAX_CACHE_ENTRIES) {
    const overflow = ipGeoLookupCache.size - MAX_CACHE_ENTRIES;
    let count = 0;
    for (const key of ipGeoLookupCache.keys()) {
      ipGeoLookupCache.delete(key);
      count += 1;
      if (count >= overflow) break;
    }
    removed += count;
  }
  return removed;
}

function storeInCache(ip: string, value: GeoIpResult): void {
  if (ipGeoLookupCache.size >= MAX_CACHE_ENTRIES) {
    clearExpiredGeoIpCache();
  }
  ipGeoLookupCache.set(ip, { ...value, cachedAt: Date.now() });
}

/**
 * High-traffic hybrid IP geolocation:
 * 1. Check in-memory TTL cache
 * 2. Check local CIDR GeoIP DB (zero external request)
 * 3. Fallback to ipwho.is with 5s timeout and cache the result
 */
export async function lookupPublicIpGeo(rawIp: string): Promise<{ result: GeoIpResult | null; warning?: string }> {
  const cleanIp = String(rawIp || '').trim();
  if (!cleanIp) return { result: null };
  if (!net.isIP(cleanIp)) return { result: null, warning: 'Invalid IP address format.' };
  if (!isPublicIpAddress(cleanIp)) {
    return { result: null, warning: 'Private or local IP address cannot be geolocated.' };
  }

  const cached = ipGeoLookupCache.get(cleanIp);
  if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
    return { result: { ...cached, source: 'ipwho_cache' } };
  }

  const localHit = lookupLocalGeoIp(cleanIp);
  if (localHit) {
    storeInCache(cleanIp, localHit);
    return { result: localHit };
  }

  try {
    const geoRes = await fetch(`https://ipwho.is/${encodeURIComponent(cleanIp)}`, {
      signal: AbortSignal.timeout(5000),
    });
    const geoJson: any = await geoRes.json().catch(() => null);
    if (geoRes.ok && geoJson && geoJson.success !== false && geoJson.country) {
      const entry: GeoIpResult = {
        country: String(geoJson.country),
        countryCode: String(geoJson.country_code || '').toUpperCase(),
        countryFlag: iso2ToFlag(geoJson.country_code),
        city: geoJson.city ? String(geoJson.city) : undefined,
        region: geoJson.region ? String(geoJson.region) : undefined,
        isp:
          geoJson.connection?.isp || geoJson.connection?.org
            ? String(geoJson.connection?.isp || geoJson.connection?.org)
            : undefined,
        source: 'ipwho_live',
      };
      storeInCache(cleanIp, entry);
      return { result: entry };
    }
    return { result: null, warning: geoJson?.message || 'IP lookup returned no geolocation data.' };
  } catch {
    return { result: null, warning: 'IP geolocation service unreachable right now.' };
  }
}

export function getGeoIpCacheStats(): { cacheSize: number; localCidrCount: number; customCidrCount: number } {
  ensureCustomCidrsLoaded();
  return {
    cacheSize: ipGeoLookupCache.size,
    localCidrCount: builtinCidrs.length,
    customCidrCount: customCidrs.length,
  };
}
