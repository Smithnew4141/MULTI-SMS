import express, { Request, Response, RequestHandler } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export interface IsoCountryInfo {
  iso2: string;
  name: string;
  dialCode: string;
  region: string;
  minDigits: number;
  maxDigits: number;
  sampleCities: string[];
}

export interface DirectoryRecord {
  id: string;
  directoryType: 'business' | 'personal';
  name: string;
  phoneRaw: string;
  phoneE164: string;
  secondaryPhone?: string;
  email?: string;
  website?: string;
  googleMapsUri?: string;
  category: string;
  countryIso: string;
  countryName: string;
  city: string;
  address: string;
  lat?: number;
  lng?: number;
  sourceId: string;
  sourceLabel: string;
  sourceRecordId?: string;
  verificationStatus: 'verified' | 'format_valid' | 'unverified' | 'invalid';
  verificationNote?: string;
  isDuplicate: boolean;
  duplicateOfId?: string;
  consentConfirmed: boolean;
  consentSource?: string;
  consentUpdatedAt?: string;
  collectedAt: string;
  cacheExpiresAt?: string;
}

export interface DirectoryLocationTarget {
  id: string;
  countryIso: string;
  countryName: string;
  city: string;
  district?: string;
  category: string;
  radiusMeters: number;
  enabled: boolean;
  lastCollectedAt?: string;
  lastRecordCount: number;
  createdAt: string;
}

export interface DirectoryDataSource {
  id: string;
  name: string;
  providerType: 'open_data' | 'official_api' | 'internal' | 'import' | 'connector';
  description: string;
  connected: boolean;
  requiresKey: boolean;
  statusNote: string;
  requestsTotal: number;
  requestsOk: number;
  requestsFailed: number;
  lastUsedAt?: string;
  docsUrl?: string;
  enabled: boolean;
}

export interface DirectoryCollectionRun {
  id: string;
  sourceId: string;
  sourceLabel: string;
  countryIso: string;
  location: string;
  category: string;
  requestedLimit: number;
  fetchedCount: number;
  addedCount: number;
  duplicateCount: number;
  failedCount: number;
  status: 'completed' | 'partial' | 'failed';
  durationMs: number;
  errorMessage?: string;
  startedAt: string;
  completedAt: string;
}

interface DailyMetricBucket {
  date: string; // YYYY-MM-DD
  collected: number;
  duplicates: number;
  failed: number;
}

interface DirectorySettings {
  defaultCountryIso: string;
  autoCollectionEnabled: boolean;
  autoCollectionIntervalHours: number;
  googleCacheTtlDays: number;
  deduplicateOnCollect: boolean;
  requirePhoneNumber: boolean;
  requireConsentForPersonal: boolean;
  lastAutoRunAt?: string;
  updatedAt: string;
}

interface PhoneDirectoryStore {
  version: number;
  records: DirectoryRecord[];
  locations: DirectoryLocationTarget[];
  sources: DirectoryDataSource[];
  history: DirectoryCollectionRun[];
  dailyMetrics: DailyMetricBucket[];
  settings: DirectorySettings;
  apiRequestsTotal: number;
  apiRequestsOk: number;
  apiRequestsFailed: number;
  updatedAt: string;
}

export interface PhoneDirectoryRouterDeps {
  dataFilePath: string;
  requireOperationsToken: RequestHandler;
  requireMapsOperatorToken: RequestHandler;
  resolveEffectiveMapsApiKey: () => string;
  normalizePhoneE164: (raw: unknown, defaultCountryCode?: unknown) => string;
  getCrmContacts?: () => Array<Record<string, any>>;
}

export const ISO_34_COUNTRIES: IsoCountryInfo[] = [
  { iso2: 'US', name: 'United States', dialCode: '+1', region: 'North America', minDigits: 10, maxDigits: 10, sampleCities: ['New York', 'Los Angeles', 'Chicago', 'Houston', 'Miami'] },
  { iso2: 'GB', name: 'United Kingdom', dialCode: '+44', region: 'Europe', minDigits: 9, maxDigits: 10, sampleCities: ['London', 'Manchester', 'Birmingham', 'Leeds', 'Glasgow'] },
  { iso2: 'BD', name: 'Bangladesh', dialCode: '+880', region: 'South Asia', minDigits: 10, maxDigits: 10, sampleCities: ['Dhaka', 'Chattogram', 'Sylhet', 'Rajshahi', 'Khulna'] },
  { iso2: 'IN', name: 'India', dialCode: '+91', region: 'South Asia', minDigits: 10, maxDigits: 10, sampleCities: ['Mumbai', 'Delhi', 'Bengaluru', 'Kolkata', 'Hyderabad'] },
  { iso2: 'CA', name: 'Canada', dialCode: '+1', region: 'North America', minDigits: 10, maxDigits: 10, sampleCities: ['Toronto', 'Vancouver', 'Montreal', 'Calgary', 'Ottawa'] },
  { iso2: 'AU', name: 'Australia', dialCode: '+61', region: 'Oceania', minDigits: 9, maxDigits: 9, sampleCities: ['Sydney', 'Melbourne', 'Brisbane', 'Perth', 'Adelaide'] },
  { iso2: 'DE', name: 'Germany', dialCode: '+49', region: 'Europe', minDigits: 6, maxDigits: 12, sampleCities: ['Berlin', 'Munich', 'Hamburg', 'Frankfurt', 'Cologne'] },
  { iso2: 'FR', name: 'France', dialCode: '+33', region: 'Europe', minDigits: 9, maxDigits: 9, sampleCities: ['Paris', 'Lyon', 'Marseille', 'Toulouse', 'Nice'] },
  { iso2: 'IT', name: 'Italy', dialCode: '+39', region: 'Europe', minDigits: 6, maxDigits: 11, sampleCities: ['Rome', 'Milan', 'Naples', 'Turin', 'Florence'] },
  { iso2: 'ES', name: 'Spain', dialCode: '+34', region: 'Europe', minDigits: 9, maxDigits: 9, sampleCities: ['Madrid', 'Barcelona', 'Valencia', 'Seville', 'Malaga'] },
  { iso2: 'NL', name: 'Netherlands', dialCode: '+31', region: 'Europe', minDigits: 9, maxDigits: 9, sampleCities: ['Amsterdam', 'Rotterdam', 'The Hague', 'Utrecht', 'Eindhoven'] },
  { iso2: 'BE', name: 'Belgium', dialCode: '+32', region: 'Europe', minDigits: 8, maxDigits: 9, sampleCities: ['Brussels', 'Antwerp', 'Ghent', 'Bruges', 'Leuven'] },
  { iso2: 'CH', name: 'Switzerland', dialCode: '+41', region: 'Europe', minDigits: 9, maxDigits: 9, sampleCities: ['Zurich', 'Geneva', 'Basel', 'Bern', 'Lausanne'] },
  { iso2: 'AT', name: 'Austria', dialCode: '+43', region: 'Europe', minDigits: 7, maxDigits: 13, sampleCities: ['Vienna', 'Salzburg', 'Graz', 'Innsbruck', 'Linz'] },
  { iso2: 'SE', name: 'Sweden', dialCode: '+46', region: 'Europe', minDigits: 7, maxDigits: 10, sampleCities: ['Stockholm', 'Gothenburg', 'Malmo', 'Uppsala'] },
  { iso2: 'NO', name: 'Norway', dialCode: '+47', region: 'Europe', minDigits: 8, maxDigits: 8, sampleCities: ['Oslo', 'Bergen', 'Trondheim', 'Stavanger'] },
  { iso2: 'DK', name: 'Denmark', dialCode: '+45', region: 'Europe', minDigits: 8, maxDigits: 8, sampleCities: ['Copenhagen', 'Aarhus', 'Odense', 'Aalborg'] },
  { iso2: 'PL', name: 'Poland', dialCode: '+48', region: 'Europe', minDigits: 9, maxDigits: 9, sampleCities: ['Warsaw', 'Krakow', 'Gdansk', 'Wroclaw'] },
  { iso2: 'PT', name: 'Portugal', dialCode: '+351', region: 'Europe', minDigits: 9, maxDigits: 9, sampleCities: ['Lisbon', 'Porto', 'Braga', 'Coimbra'] },
  { iso2: 'IE', name: 'Ireland', dialCode: '+353', region: 'Europe', minDigits: 7, maxDigits: 9, sampleCities: ['Dublin', 'Cork', 'Galway', 'Limerick'] },
  { iso2: 'AE', name: 'United Arab Emirates', dialCode: '+971', region: 'Middle East', minDigits: 8, maxDigits: 9, sampleCities: ['Dubai', 'Abu Dhabi', 'Sharjah', 'Ajman'] },
  { iso2: 'SA', name: 'Saudi Arabia', dialCode: '+966', region: 'Middle East', minDigits: 8, maxDigits: 9, sampleCities: ['Riyadh', 'Jeddah', 'Dammam', 'Mecca'] },
  { iso2: 'QA', name: 'Qatar', dialCode: '+974', region: 'Middle East', minDigits: 8, maxDigits: 8, sampleCities: ['Doha', 'Al Wakrah', 'Al Rayyan'] },
  { iso2: 'KW', name: 'Kuwait', dialCode: '+965', region: 'Middle East', minDigits: 8, maxDigits: 8, sampleCities: ['Kuwait City', 'Hawalli', 'Salmiya'] },
  { iso2: 'TR', name: 'Turkey', dialCode: '+90', region: 'Middle East', minDigits: 10, maxDigits: 10, sampleCities: ['Istanbul', 'Ankara', 'Izmir', 'Antalya'] },
  { iso2: 'SG', name: 'Singapore', dialCode: '+65', region: 'Southeast Asia', minDigits: 8, maxDigits: 8, sampleCities: ['Singapore'] },
  { iso2: 'MY', name: 'Malaysia', dialCode: '+60', region: 'Southeast Asia', minDigits: 8, maxDigits: 10, sampleCities: ['Kuala Lumpur', 'Penang', 'Johor Bahru', 'Ipoh'] },
  { iso2: 'TH', name: 'Thailand', dialCode: '+66', region: 'Southeast Asia', minDigits: 8, maxDigits: 9, sampleCities: ['Bangkok', 'Chiang Mai', 'Phuket', 'Pattaya'] },
  { iso2: 'ID', name: 'Indonesia', dialCode: '+62', region: 'Southeast Asia', minDigits: 8, maxDigits: 12, sampleCities: ['Jakarta', 'Bali', 'Surabaya', 'Bandung'] },
  { iso2: 'PH', name: 'Philippines', dialCode: '+63', region: 'Southeast Asia', minDigits: 9, maxDigits: 10, sampleCities: ['Manila', 'Cebu City', 'Davao City', 'Makati'] },
  { iso2: 'JP', name: 'Japan', dialCode: '+81', region: 'East Asia', minDigits: 9, maxDigits: 10, sampleCities: ['Tokyo', 'Osaka', 'Kyoto', 'Yokohama'] },
  { iso2: 'KR', name: 'South Korea', dialCode: '+82', region: 'East Asia', minDigits: 8, maxDigits: 10, sampleCities: ['Seoul', 'Busan', 'Incheon', 'Daegu'] },
  { iso2: 'PK', name: 'Pakistan', dialCode: '+92', region: 'South Asia', minDigits: 9, maxDigits: 10, sampleCities: ['Karachi', 'Lahore', 'Islamabad', 'Faisalabad'] },
  { iso2: 'ZA', name: 'South Africa', dialCode: '+27', region: 'Africa', minDigits: 9, maxDigits: 9, sampleCities: ['Johannesburg', 'Cape Town', 'Durban', 'Pretoria'] },
];

const COUNTRY_BY_ISO = new Map<string, IsoCountryInfo>(ISO_34_COUNTRIES.map((c) => [c.iso2, c]));
const COUNTRIES_SORTED_BY_DIAL_LEN = [...ISO_34_COUNTRIES].sort(
  (a, b) => b.dialCode.length - a.dialCode.length
);

const CATEGORY_PRESETS: Array<{ label: string; osmFilters: string[]; keywords: string[] }> = [
  { label: 'Restaurants', osmFilters: ['["amenity"~"restaurant|fast_food|cafe|food_court"]'], keywords: ['restaurant', 'food', 'cafe', 'dining', 'bistro', 'pizza', 'bakery'] },
  { label: 'Retail Stores', osmFilters: ['["shop"~"."]'], keywords: ['retail', 'store', 'shop', 'boutique', 'mart', 'supermarket', 'grocery', 'electronics'] },
  { label: 'Hotels', osmFilters: ['["tourism"~"hotel|motel|guest_house|hostel|resort"]'], keywords: ['hotel', 'resort', 'motel', 'inn', 'lodge', 'guest house'] },
  { label: 'Hospitals', osmFilters: ['["amenity"~"hospital|clinic|doctors|dentist|pharmacy"]'], keywords: ['hospital', 'clinic', 'medical', 'health', 'doctor', 'dentist', 'pharmacy'] },
  { label: 'Shopping Centers', osmFilters: ['["shop"~"mall|department_store|supermarket"]'], keywords: ['mall', 'shopping', 'plaza', 'center', 'centre', 'market'] },
  { label: 'Banks & Finance', osmFilters: ['["amenity"~"bank|bureau_de_change"]', '["office"~"financial|insurance|accountant|tax_advisor"]'], keywords: ['bank', 'finance', 'insurance', 'accounting', 'loan'] },
  { label: 'Real Estate', osmFilters: ['["office"~"estate_agent|property_management|architect|construction_company"]'], keywords: ['real estate', 'property', 'realtor', 'broker', 'housing'] },
  { label: 'Schools & Training', osmFilters: ['["amenity"~"school|college|university|kindergarten|language_school"]'], keywords: ['school', 'college', 'university', 'academy', 'training', 'education'] },
  { label: 'Salons & Wellness', osmFilters: ['["shop"~"hairdresser|beauty|massage|cosmetics"]', '["leisure"~"fitness_centre|sports_centre|spa"]'], keywords: ['salon', 'spa', 'beauty', 'barber', 'gym', 'fitness'] },
  { label: 'Automotive', osmFilters: ['["shop"~"car|car_repair|car_parts|tyres|motorcycle"]', '["amenity"~"fuel|car_wash"]'], keywords: ['auto', 'car', 'garage', 'mechanic', 'repair', 'dealer'] },
  { label: 'Offices & IT', osmFilters: ['["office"~"company|it|consulting|lawyer|advertising|telecommunication"]'], keywords: ['office', 'software', 'it', 'agency', 'law', 'lawyer', 'consulting', 'tech'] },
  { label: 'Pharmacies', osmFilters: ['["amenity"="pharmacy"]'], keywords: ['pharmacy', 'chemist', 'drugstore', 'medicine'] },
];

function createDefaultSources(hasGoogleKey: boolean): DirectoryDataSource[] {
  return [
    {
      id: 'osm_open_directory',
      name: 'OpenStreetMap Directory (Nominatim + Overpass)',
      providerType: 'open_data',
      description: 'Live public business POIs with phone numbers, street addresses, categories, and coordinates.',
      connected: true,
      requiresKey: false,
      statusNote: 'Live public endpoint active',
      requestsTotal: 0,
      requestsOk: 0,
      requestsFailed: 0,
      docsUrl: 'https://operations.osmfoundation.org/policies/nominatim/',
      enabled: true,
    },
    {
      id: 'google_places_new',
      name: 'Google Places API (New)',
      providerType: 'official_api',
      description: 'Official server-side Places API (New) Text Search with phone & website lookup (30-day cache policy).',
      connected: hasGoogleKey,
      requiresKey: true,
      statusNote: hasGoogleKey ? 'API key configured' : 'Add GOOGLE_MAPS_API_KEY in .env or Integrations',
      requestsTotal: 0,
      requestsOk: 0,
      requestsFailed: 0,
      docsUrl: 'https://developers.google.com/maps/documentation/places/web-service/op-overview?utm_campaign=gmp_mcp_codeassist_v1_aistudio',
      enabled: hasGoogleKey,
    },
    {
      id: 'telepulse_crm_sync',
      name: 'TelePulse CRM Contacts Sync',
      providerType: 'internal',
      description: 'Imports existing CRM business & consented opt-in contacts directly into the directory.',
      connected: true,
      requiresKey: false,
      statusNote: 'Ready to sync internal CRM contacts',
      requestsTotal: 0,
      requestsOk: 0,
      requestsFailed: 0,
      enabled: true,
    },
    {
      id: 'manual_file_import',
      name: 'CSV / Excel / JSON File Import',
      providerType: 'import',
      description: 'Upload spreadsheets or JSON contact lists with automatic phone normalization & dedupe.',
      connected: true,
      requiresKey: false,
      statusNote: 'Upload parser ready (.csv, .xlsx, .json)',
      requestsTotal: 0,
      requestsOk: 0,
      requestsFailed: 0,
      enabled: true,
    },
    {
      id: 'yelp_fusion',
      name: 'Yelp Fusion API',
      providerType: 'connector',
      description: 'Optional local business directory connector (requires Yelp API key).',
      connected: false,
      requiresKey: true,
      statusNote: 'Not configured',
      requestsTotal: 0,
      requestsOk: 0,
      requestsFailed: 0,
      enabled: false,
    },
    {
      id: 'foursquare_places',
      name: 'Foursquare Places API',
      providerType: 'connector',
      description: 'Optional global POI directory connector (requires Foursquare API key).',
      connected: false,
      requiresKey: true,
      statusNote: 'Not configured',
      requestsTotal: 0,
      requestsOk: 0,
      requestsFailed: 0,
      enabled: false,
    },
    {
      id: 'here_search',
      name: 'HERE Geocoding & Search',
      providerType: 'connector',
      description: 'Optional location directory connector (requires HERE API key).',
      connected: false,
      requiresKey: true,
      statusNote: 'Not configured',
      requestsTotal: 0,
      requestsOk: 0,
      requestsFailed: 0,
      enabled: false,
    },
    {
      id: 'tomtom_search',
      name: 'TomTom Search API',
      providerType: 'connector',
      description: 'Optional business POI search connector (requires TomTom API key).',
      connected: false,
      requiresKey: true,
      statusNote: 'Not configured',
      requestsTotal: 0,
      requestsOk: 0,
      requestsFailed: 0,
      enabled: false,
    },
    {
      id: 'opencorporates',
      name: 'OpenCorporates Registry',
      providerType: 'connector',
      description: 'Optional legal entity registry verification connector.',
      connected: false,
      requiresKey: true,
      statusNote: 'Not configured',
      requestsTotal: 0,
      requestsOk: 0,
      requestsFailed: 0,
      enabled: false,
    },
    {
      id: 'wikidata_open',
      name: 'Wikidata Knowledge Graph',
      providerType: 'connector',
      description: 'Optional public entity enrichment connector.',
      connected: false,
      requiresKey: false,
      statusNote: 'Standby connector',
      requestsTotal: 0,
      requestsOk: 0,
      requestsFailed: 0,
      enabled: false,
    },
    {
      id: 'companies_house_uk',
      name: 'UK Companies House API',
      providerType: 'connector',
      description: 'Optional UK corporate verification connector.',
      connected: false,
      requiresKey: true,
      statusNote: 'Not configured',
      requestsTotal: 0,
      requestsOk: 0,
      requestsFailed: 0,
      enabled: false,
    },
    {
      id: 'yellow_pages_relay',
      name: 'Authorized Directory Relay Webhook',
      providerType: 'connector',
      description: 'Optional custom HTTPS relay for licensed regional yellow-page feeds.',
      connected: false,
      requiresKey: true,
      statusNote: 'Not configured',
      requestsTotal: 0,
      requestsOk: 0,
      requestsFailed: 0,
      enabled: false,
    },
    {
      id: 'optin_web_form',
      name: 'Public Opt-In Consent Form',
      providerType: 'connector',
      description: 'Personal phone records submitted via explicit opt-in consent form.',
      connected: false,
      requiresKey: false,
      statusNote: 'Connect webhook in Integrations',
      requestsTotal: 0,
      requestsOk: 0,
      requestsFailed: 0,
      enabled: false,
    },
  ];
}

function build14DaySkeleton(existing: DailyMetricBucket[] = []): DailyMetricBucket[] {
  const byDate = new Map<string, DailyMetricBucket>();
  for (const b of existing) {
    if (b && typeof b.date === 'string') {
      byDate.set(b.date, {
        date: b.date,
        collected: Number(b.collected) || 0,
        duplicates: Number(b.duplicates) || 0,
        failed: Number(b.failed) || 0,
      });
    }
  }
  const result: DailyMetricBucket[] = [];
  const now = new Date();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    const dateKey = d.toISOString().slice(0, 10);
    result.push(byDate.get(dateKey) || { date: dateKey, collected: 0, duplicates: 0, failed: 0 });
  }
  return result;
}

function detectCountryFromE164(e164: string, fallbackIso: string): IsoCountryInfo {
  const clean = String(e164 || '').replace(/\s+/g, '');
  if (clean.startsWith('+')) {
    for (const c of COUNTRIES_SORTED_BY_DIAL_LEN) {
      if (clean.startsWith(c.dialCode)) {
        return c;
      }
    }
  }
  return COUNTRY_BY_ISO.get(String(fallbackIso || '').toUpperCase()) || ISO_34_COUNTRIES[0];
}

function validatePhoneStructure(
  phoneE164: string,
  countryIso: string
): { status: 'format_valid' | 'unverified' | 'invalid'; note: string } {
  const raw = String(phoneE164 || '').trim();
  if (!raw) return { status: 'invalid', note: 'Missing phone number' };
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) {
    return { status: 'invalid', note: `Invalid digit length (${digits.length}); E.164 allows 7–15` };
  }
  if (!raw.startsWith('+')) {
    return { status: 'unverified', note: 'Missing international + country dial code prefix' };
  }
  const country = detectCountryFromE164(raw, countryIso);
  const dialDigits = country.dialCode.replace(/\D/g, '');
  const nationalLen = digits.startsWith(dialDigits) ? digits.length - dialDigits.length : digits.length;
  if (nationalLen >= country.minDigits && nationalLen <= country.maxDigits) {
    return { status: 'format_valid', note: `Valid E.164 format for ${country.name} (${country.dialCode})` };
  }
  if (digits.length >= 8 && digits.length <= 15) {
    return {
      status: 'unverified',
      note: `Plausible international format (${digits.length} digits), verify regional length for ${country.name}`,
    };
  }
  return { status: 'invalid', note: `Unexpected national length (${nationalLen}) for ${country.name}` };
}

function normalizeCategoryName(raw: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return 'General Business';
  const low = clean.toLowerCase();
  for (const preset of CATEGORY_PRESETS) {
    if (low === preset.label.toLowerCase() || preset.keywords.some((k) => low.includes(k))) {
      return preset.label;
    }
  }
  return clean.slice(0, 60).replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function resolveOsmFiltersForCategory(category: string): string[] {
  const low = String(category || '').trim().toLowerCase();
  if (!low || low === 'all' || low === 'all categories' || low === 'any') {
    return [
      '["amenity"~"restaurant|cafe|hotel|hospital|clinic|pharmacy|bank|school"]',
      '["shop"~"supermarket|mall|clothes|electronics|bakery|hairdresser|car_repair"]',
      '["office"~"company|estate_agent|it|lawyer|consulting"]',
    ];
  }
  for (const preset of CATEGORY_PRESETS) {
    if (low === preset.label.toLowerCase() || preset.keywords.some((k) => low.includes(k))) {
      return preset.osmFilters;
    }
  }
  const safeToken = low.replace(/[^a-z0-9_ -]/g, '').trim().replace(/\s+/g, '_');
  if (!safeToken) {
    return ['["amenity"~"."]', '["shop"~"."]'];
  }
  return [
    `["name"~"${safeToken.replace(/_/g, ' ')}",i]`,
    `["amenity"~"${safeToken}",i]`,
    `["shop"~"${safeToken}",i]`,
    `["office"~"${safeToken}",i]`,
  ];
}

function extractFirstPhone(raw: string): { primary: string; secondary?: string } {
  const parts = String(raw || '')
    .split(/[;|,/]+/)
    .map((p) => p.trim())
    .filter((p) => p.replace(/\D/g, '').length >= 7);
  if (parts.length === 0) return { primary: '' };
  return {
    primary: parts[0],
    secondary: parts[1] || undefined,
  };
}

function safeString(v: unknown, maxLen = 240): string {
  return String(v ?? '').trim().slice(0, maxLen);
}

function isSafeHttpUrl(raw?: string): boolean {
  const s = String(raw || '').trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function createPhoneDirectoryRouter(deps: PhoneDirectoryRouterDeps): express.Router {
  const router = express.Router();
  const {
    dataFilePath,
    requireOperationsToken,
    requireMapsOperatorToken,
    resolveEffectiveMapsApiKey,
    normalizePhoneE164,
    getCrmContacts,
  } = deps;

  const loadStore = (): PhoneDirectoryStore => {
    const hasGoogleKey = Boolean(resolveEffectiveMapsApiKey());
    const fresh: PhoneDirectoryStore = {
      version: 1,
      records: [],
      locations: [],
      sources: createDefaultSources(hasGoogleKey),
      history: [],
      dailyMetrics: build14DaySkeleton(),
      settings: {
        defaultCountryIso: 'US',
        autoCollectionEnabled: false,
        autoCollectionIntervalHours: 24,
        googleCacheTtlDays: 30,
        deduplicateOnCollect: true,
        requirePhoneNumber: true,
        requireConsentForPersonal: true,
        updatedAt: new Date().toISOString(),
      },
      apiRequestsTotal: 0,
      apiRequestsOk: 0,
      apiRequestsFailed: 0,
      updatedAt: new Date().toISOString(),
    };
    try {
      if (fs.existsSync(dataFilePath)) {
        const parsed = JSON.parse(fs.readFileSync(dataFilePath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          const mergedSources = createDefaultSources(hasGoogleKey).map((def) => {
            const prev = Array.isArray(parsed.sources)
              ? parsed.sources.find((s: any) => s?.id === def.id)
              : undefined;
            if (!prev) return def;
            if (def.id === 'google_places_new') {
              return {
                ...def,
                requestsTotal: Number(prev.requestsTotal) || 0,
                requestsOk: Number(prev.requestsOk) || 0,
                requestsFailed: Number(prev.requestsFailed) || 0,
                lastUsedAt: prev.lastUsedAt,
                enabled: hasGoogleKey ? (prev.enabled !== false) : false,
              };
            }
            return {
              ...def,
              requestsTotal: Number(prev.requestsTotal) || 0,
              requestsOk: Number(prev.requestsOk) || 0,
              requestsFailed: Number(prev.requestsFailed) || 0,
              lastUsedAt: prev.lastUsedAt,
              enabled: typeof prev.enabled === 'boolean' ? prev.enabled : def.enabled,
            };
          });
          return {
            version: 1,
            records: Array.isArray(parsed.records) ? parsed.records : [],
            locations: Array.isArray(parsed.locations) ? parsed.locations : [],
            sources: mergedSources,
            history: Array.isArray(parsed.history) ? parsed.history.slice(0, 200) : [],
            dailyMetrics: build14DaySkeleton(Array.isArray(parsed.dailyMetrics) ? parsed.dailyMetrics : []),
            settings: { ...fresh.settings, ...(parsed.settings || {}) },
            apiRequestsTotal: Number(parsed.apiRequestsTotal) || 0,
            apiRequestsOk: Number(parsed.apiRequestsOk) || 0,
            apiRequestsFailed: Number(parsed.apiRequestsFailed) || 0,
            updatedAt: String(parsed.updatedAt || new Date().toISOString()),
          };
        }
      }
    } catch (err) {
      console.warn('[PhoneDirectory] Failed reading store, starting clean:', err);
    }
    return fresh;
  };

  let store: PhoneDirectoryStore = loadStore();

  const saveStore = () => {
    try {
      store.updatedAt = new Date().toISOString();
      store.dailyMetrics = build14DaySkeleton(store.dailyMetrics);
      const dir = path.dirname(dataFilePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const tmp = `${dataFilePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
      fs.renameSync(tmp, dataFilePath);
    } catch (err) {
      console.warn('[PhoneDirectory] Atomic save failed:', err);
    }
  };

  const syncLiveGoogleSourceStatus = () => {
    const hasGoogleKey = Boolean(resolveEffectiveMapsApiKey());
    const gp = store.sources.find((s) => s.id === 'google_places_new');
    if (gp) {
      gp.connected = hasGoogleKey;
      gp.statusNote = hasGoogleKey
        ? 'API key configured (30-day cache policy active)'
        : 'Add GOOGLE_MAPS_API_KEY in .env or Integrations';
      if (!hasGoogleKey) gp.enabled = false;
    }
  };

  const recordDailyDelta = (collected: number, duplicates: number, failed: number) => {
    store.dailyMetrics = build14DaySkeleton(store.dailyMetrics);
    const today = new Date().toISOString().slice(0, 10);
    const bucket = store.dailyMetrics.find((b) => b.date === today);
    if (bucket) {
      bucket.collected += collected;
      bucket.duplicates += duplicates;
      bucket.failed += failed;
    }
  };

  const recordSourceTelemetry = (sourceId: string, ok: boolean) => {
    store.apiRequestsTotal += 1;
    if (ok) store.apiRequestsOk += 1;
    else store.apiRequestsFailed += 1;
    const src = store.sources.find((s) => s.id === sourceId);
    if (src) {
      src.requestsTotal += 1;
      if (ok) src.requestsOk += 1;
      else src.requestsFailed += 1;
      src.lastUsedAt = new Date().toISOString();
    }
  };

  const recomputeDuplicates = (): number => {
    const seen = new Map<string, string>();
    let dupCount = 0;
    for (const r of store.records) {
      const key = (r.phoneE164 || r.phoneRaw || '').replace(/\D/g, '');
      if (key.length >= 7) {
        if (seen.has(key)) {
          r.isDuplicate = true;
          r.duplicateOfId = seen.get(key);
          dupCount += 1;
        } else {
          r.isDuplicate = false;
          r.duplicateOfId = undefined;
          seen.set(key, r.id);
        }
      } else {
        r.isDuplicate = false;
        r.duplicateOfId = undefined;
      }
    }
    return dupCount;
  };

  const buildOverviewPayload = () => {
    syncLiveGoogleSourceStatus();
    const businessRecords = store.records.filter((r) => r.directoryType === 'business');
    const personalRecords = store.records.filter((r) => r.directoryType === 'personal');
    const verifiedCount = store.records.filter(
      (r) => r.verificationStatus === 'verified' || r.verificationStatus === 'format_valid'
    ).length;
    const unverifiedCount = store.records.filter((r) => r.verificationStatus === 'unverified').length;
    const invalidCount = store.records.filter((r) => r.verificationStatus === 'invalid').length;
    const duplicateCount = store.records.filter((r) => r.isDuplicate).length;
    const expiredGoogleCount = store.records.filter(
      (r) => r.sourceId === 'google_places_new' && r.cacheExpiresAt && Date.parse(r.cacheExpiresAt) <= Date.now()
    ).length;

    const countrySet = new Set<string>();
    const citySet = new Set<string>();
    const countryCounts = new Map<string, { iso2: string; name: string; count: number; withPhone: number }>();
    const categoryCounts = new Map<string, number>();

    for (const r of store.records) {
      if (r.countryIso) {
        countrySet.add(r.countryIso);
        const existing = countryCounts.get(r.countryIso) || {
          iso2: r.countryIso,
          name: r.countryName || COUNTRY_BY_ISO.get(r.countryIso)?.name || r.countryIso,
          count: 0,
          withPhone: 0,
        };
        existing.count += 1;
        if (r.phoneE164 || r.phoneRaw) existing.withPhone += 1;
        countryCounts.set(r.countryIso, existing);
      }
      if (r.city) citySet.add(`${r.countryIso}:${r.city.toLowerCase()}`);
      const cat = r.category || 'General Business';
      categoryCounts.set(cat, (categoryCounts.get(cat) || 0) + 1);
    }

    const today = new Date().toISOString().slice(0, 10);
    const todayBucket = store.dailyMetrics.find((b) => b.date === today);
    const connectedSources = store.sources.filter((s) => s.connected).length;

    return {
      kpis: {
        businessRecords: businessRecords.length,
        businessPhones: businessRecords.filter((r) => Boolean(r.phoneE164 || r.phoneRaw)).length,
        personalRecords: personalRecords.length,
        verifiedValid: verifiedCount,
        unverified: unverifiedCount,
        invalid: invalidCount,
        countriesCovered: countrySet.size,
        citiesCovered: citySet.size,
        isoCountriesCatalog: ISO_34_COUNTRIES.length,
        connectedSources,
        totalSources: store.sources.length,
        apiRequestsTotal: store.apiRequestsTotal,
        apiRequestsOk: store.apiRequestsOk,
        apiRequestsFailed: store.apiRequestsFailed,
        flaggedDuplicates: duplicateCount,
        newRecordsToday: todayBucket ? todayBucket.collected : 0,
        expiredGoogleCache: expiredGoogleCount,
        updatedDate: today,
      },
      activity14d: build14DaySkeleton(store.dailyMetrics),
      topCategories: Array.from(categoryCounts.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 8),
      topCountries: Array.from(countryCounts.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 10),
      sources: store.sources,
      countries: ISO_34_COUNTRIES,
      categoryPresets: CATEGORY_PRESETS.map((c) => c.label),
      settings: store.settings,
      locationsCount: store.locations.length,
      historyCount: store.history.length,
      hasGoogleMapsKey: Boolean(resolveEffectiveMapsApiKey()),
    };
  };

  // --- Live OpenStreetMap Nominatim + Overpass Location-Based Phone Collector ---
  async function collectFromOpenStreetMap(params: {
    country: IsoCountryInfo;
    city: string;
    category: string;
    limit: number;
  }): Promise<{
    records: Omit<DirectoryRecord, 'id' | 'isDuplicate' | 'duplicateOfId'>[];
    error?: string;
    requests: Array<{ ok: boolean }>;
  }> {
    const { country, city, category, limit } = params;
    const requests: Array<{ ok: boolean }> = [];
    const results: Omit<DirectoryRecord, 'id' | 'isDuplicate' | 'duplicateOfId'>[] = [];
    const seenIds = new Set<string>();
    const searchPlace = city ? `${city}, ${country.name}` : country.name;

    // Step 1: Geocode the target city/region to get bounding box
    let bbox: [number, number, number, number] | null = null;
    try {
      const nomUrl = new URL('https://nominatim.openstreetmap.org/search');
      nomUrl.searchParams.set('format', 'jsonv2');
      nomUrl.searchParams.set('limit', '1');
      nomUrl.searchParams.set('countrycodes', country.iso2.toLowerCase());
      nomUrl.searchParams.set('q', searchPlace);
      const nomRes = await fetch(nomUrl.toString(), {
        headers: { 'User-Agent': 'TelePulse-Directory/2.4 (https://telepulse.app)' },
        signal: AbortSignal.timeout(8000),
      });
      requests.push({ ok: nomRes.ok });
      if (nomRes.ok) {
        const nomData: any = await nomRes.json().catch(() => []);
        if (Array.isArray(nomData) && nomData[0]?.boundingbox?.length === 4) {
          const [s, n, w, e] = nomData[0].boundingbox.map(Number);
          if ([s, n, w, e].every((x) => Number.isFinite(x))) {
            // Clamp huge country-wide bounding boxes around city center to avoid Overpass timeouts
            const maxSpan = city ? 0.35 : 0.25;
            const cLat = (s + n) / 2;
            const cLng = (w + e) / 2;
            const halfLat = Math.min(maxSpan, Math.max(0.03, (n - s) / 2));
            const halfLng = Math.min(maxSpan, Math.max(0.03, (e - w) / 2));
            bbox = [cLat - halfLat, cLng - halfLng, cLat + halfLat, cLng + halfLng];
          }
        }
      }
    } catch {
      requests.push({ ok: false });
    }

    // Step 2: Query Overpass API specifically for POIs that have phone / contact:phone tags
    const filters = resolveOsmFiltersForCategory(category);
    const overpassMirrors = [
      'https://overpass-api.de/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter',
    ];
    let lastError = '';

    if (bbox) {
      const [s, w, n, e] = bbox.map((v) => v.toFixed(5));
      const unionLines: string[] = [];
      for (const f of filters) {
        unionLines.push(`  node${f}["phone"](${s},${w},${n},${e});`);
        unionLines.push(`  node${f}["contact:phone"](${s},${w},${n},${e});`);
        unionLines.push(`  way${f}["phone"](${s},${w},${n},${e});`);
        unionLines.push(`  way${f}["contact:phone"](${s},${w},${n},${e});`);
      }
      const ql = `[out:json][timeout:18];\n(\n${unionLines.join('\n')}\n);\nout center tags ${Math.min(200, Math.max(40, limit * 2))};`;

      for (const mirror of overpassMirrors) {
        try {
          const ovRes = await fetch(mirror, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
              'User-Agent': 'TelePulse-Directory/2.4 (https://telepulse.app)',
            },
            body: `data=${encodeURIComponent(ql)}`,
            signal: AbortSignal.timeout(19000),
          });
          requests.push({ ok: ovRes.ok });
          if (!ovRes.ok) {
            lastError = `Overpass returned HTTP ${ovRes.status}`;
            continue;
          }
          const ovData: any = await ovRes.json().catch(() => ({}));
          const elements = Array.isArray(ovData?.elements) ? ovData.elements : [];
          for (const el of elements) {
            if (results.length >= limit) break;
            const tags = el?.tags || {};
            const name = safeString(tags.name || tags['name:en'] || '', 160);
            const rawPhoneTag = safeString(tags.phone || tags['contact:phone'] || tags['contact:mobile'] || '', 120);
            if (!name || !rawPhoneTag) continue;
            const { primary, secondary } = extractFirstPhone(rawPhoneTag);
            if (!primary) continue;
            const osmId = `osm_${el.type}_${el.id}`;
            if (seenIds.has(osmId)) continue;
            seenIds.add(osmId);

            const normalized = normalizePhoneE164(primary, country.dialCode) || primary;
            const secondaryNorm = secondary ? normalizePhoneE164(secondary, country.dialCode) || secondary : undefined;
            const resolvedCountry = detectCountryFromE164(normalized, country.iso2);
            const validation = validatePhoneStructure(normalized, resolvedCountry.iso2);
            const addressParts = [
              [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' '),
              tags['addr:suburb'] || tags['addr:neighbourhood'],
              tags['addr:city'] || tags['addr:town'] || city || '',
              tags['addr:postcode'],
              tags['addr:country'] || resolvedCountry.name,
            ]
              .map((p) => safeString(p, 80))
              .filter(Boolean);
            const websiteRaw = safeString(tags.website || tags['contact:website'] || '', 260);
            const catRaw = tags.amenity || tags.shop || tags.tourism || tags.office || tags.healthcare || category;
            const lat = Number.isFinite(Number(el.lat)) ? Number(el.lat) : Number.isFinite(Number(el?.center?.lat)) ? Number(el.center.lat) : undefined;
            const lng = Number.isFinite(Number(el.lon)) ? Number(el.lon) : Number.isFinite(Number(el?.center?.lon)) ? Number(el.center.lon) : undefined;

            results.push({
              directoryType: 'business',
              name,
              phoneRaw: primary,
              phoneE164: normalized,
              secondaryPhone: secondaryNorm,
              email: safeString(tags.email || tags['contact:email'] || '', 140) || undefined,
              website: isSafeHttpUrl(websiteRaw) ? websiteRaw : undefined,
              category: normalizeCategoryName(catRaw || category),
              countryIso: resolvedCountry.iso2,
              countryName: resolvedCountry.name,
              city: safeString(tags['addr:city'] || tags['addr:town'] || city || resolvedCountry.sampleCities[0] || 'Unknown', 80),
              address: addressParts.join(', ') || searchPlace,
              lat,
              lng,
              sourceId: 'osm_open_directory',
              sourceLabel: 'OpenStreetMap Directory',
              sourceRecordId: osmId,
              verificationStatus: validation.status,
              verificationNote: validation.note,
              consentConfirmed: true,
              consentSource: 'Public business listing (OpenStreetMap ODbL)',
              collectedAt: new Date().toISOString(),
            });
          }
          if (results.length > 0) break;
        } catch (err: any) {
          requests.push({ ok: false });
          lastError = err?.message || 'Overpass network timeout';
        }
      }
    }

    // Step 3: Supplement via Nominatim POI extratags if Overpass returned too few
    if (results.length < Math.min(limit, 8)) {
      try {
        await new Promise((r) => setTimeout(r, 1100));
        const qTerm = `${category && category !== 'All Categories' ? category : 'business'} in ${searchPlace}`;
        const nomPoiUrl = new URL('https://nominatim.openstreetmap.org/search');
        nomPoiUrl.searchParams.set('format', 'jsonv2');
        nomPoiUrl.searchParams.set('limit', String(Math.min(40, limit)));
        nomPoiUrl.searchParams.set('extratags', '1');
        nomPoiUrl.searchParams.set('addressdetails', '1');
        nomPoiUrl.searchParams.set('namedetails', '1');
        nomPoiUrl.searchParams.set('countrycodes', country.iso2.toLowerCase());
        nomPoiUrl.searchParams.set('q', qTerm);
        const poiRes = await fetch(nomPoiUrl.toString(), {
          headers: { 'User-Agent': 'TelePulse-Directory/2.4 (https://telepulse.app)' },
          signal: AbortSignal.timeout(9000),
        });
        requests.push({ ok: poiRes.ok });
        if (poiRes.ok) {
          const items: any = await poiRes.json().catch(() => []);
          if (Array.isArray(items)) {
            for (const item of items) {
              if (results.length >= limit) break;
              const et = item?.extratags || {};
              const rawPhoneTag = safeString(et.phone || et['contact:phone'] || et['contact:mobile'] || '', 120);
              const name = safeString(item?.namedetails?.name || item?.name || String(item?.display_name || '').split(',')[0] || '', 160);
              if (!name) continue;
              if (!rawPhoneTag) continue;
              const { primary, secondary } = extractFirstPhone(rawPhoneTag);
              if (!primary) continue;
              const osmId = `osm_${item.osm_type || 'node'}_${item.osm_id || item.place_id}`;
              if (seenIds.has(osmId)) continue;
              seenIds.add(osmId);
              const normalized = normalizePhoneE164(primary, country.dialCode) || primary;
              const resolvedCountry = detectCountryFromE164(normalized, country.iso2);
              const validation = validatePhoneStructure(normalized, resolvedCountry.iso2);
              const websiteRaw = safeString(et.website || et['contact:website'] || '', 260);
              results.push({
                directoryType: 'business',
                name,
                phoneRaw: primary,
                phoneE164: normalized,
                secondaryPhone: secondary ? normalizePhoneE164(secondary, country.dialCode) || secondary : undefined,
                email: safeString(et.email || et['contact:email'] || '', 140) || undefined,
                website: isSafeHttpUrl(websiteRaw) ? websiteRaw : undefined,
                category: normalizeCategoryName(item?.type || category),
                countryIso: resolvedCountry.iso2,
                countryName: resolvedCountry.name,
                city: safeString(item?.address?.city || item?.address?.town || city || 'Unknown', 80),
                address: safeString(item?.display_name || searchPlace, 240),
                lat: Number.isFinite(Number(item?.lat)) ? Number(item.lat) : undefined,
                lng: Number.isFinite(Number(item?.lon)) ? Number(item.lon) : undefined,
                sourceId: 'osm_open_directory',
                sourceLabel: 'OpenStreetMap Directory',
                sourceRecordId: osmId,
                verificationStatus: validation.status,
                verificationNote: validation.note,
                consentConfirmed: true,
                consentSource: 'Public business listing (OpenStreetMap ODbL)',
                collectedAt: new Date().toISOString(),
              });
            }
          }
        }
      } catch (err: any) {
        requests.push({ ok: false });
        if (!lastError) lastError = err?.message || 'Nominatim lookup timeout';
      }
    }

    return { records: results, error: results.length === 0 ? lastError || undefined : undefined, requests };
  }

  // --- Live Google Places API (New) Collector (Server-Side Proxy, ToS 30-day TTL) ---
  async function collectFromGooglePlaces(params: {
    country: IsoCountryInfo;
    city: string;
    category: string;
    limit: number;
    apiKey: string;
  }): Promise<{
    records: Omit<DirectoryRecord, 'id' | 'isDuplicate' | 'duplicateOfId'>[];
    error?: string;
    requests: Array<{ ok: boolean }>;
    quotaExceeded?: boolean;
  }> {
    const { country, city, category, limit, apiKey } = params;
    const requests: Array<{ ok: boolean }> = [];
    const results: Omit<DirectoryRecord, 'id' | 'isDuplicate' | 'duplicateOfId'>[] = [];
    const seenIds = new Set<string>();
    const searchQuery = `${category && category !== 'All Categories' ? category : 'businesses'} in ${city ? `${city}, ` : ''}${country.name}`;
    const fieldMask =
      'places.id,places.displayName,places.formattedAddress,places.nationalPhoneNumber,places.internationalPhoneNumber,places.websiteUri,places.googleMapsUri,places.primaryTypeDisplayName,places.location,nextPageToken';
    const ttlDays = Math.min(30, Math.max(1, Number(store.settings.googleCacheTtlDays) || 30));
    const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000).toISOString();

    let pageToken: string | undefined;
    let pages = 0;

    while (results.length < limit && pages < 3) {
      const bodyPayload: Record<string, any> = {
        textQuery: searchQuery,
        regionCode: country.iso2,
        pageSize: Math.min(20, limit - results.length),
      };
      if (pageToken) bodyPayload.pageToken = pageToken;

      let res: globalThis.Response;
      try {
        res = await fetch('https://places.googleapis.com/v1/places:searchText', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
            'X-Goog-FieldMask': fieldMask,
          },
          body: JSON.stringify(bodyPayload),
          signal: AbortSignal.timeout(14000),
        });
      } catch (err: any) {
        requests.push({ ok: false });
        return { records: results, error: err?.message || 'Google Places API timeout', requests };
      }

      const data: any = await res.json().catch(() => ({}));
      requests.push({ ok: res.ok });

      if (!res.ok) {
        const quotaExceeded =
          res.status === 429 ||
          String(data?.error?.status || '').toUpperCase().includes('RESOURCE_EXHAUSTED');
        return {
          records: results,
          error: data?.error?.message || `Google Places API HTTP ${res.status}`,
          quotaExceeded,
          requests,
        };
      }

      const places = Array.isArray(data?.places) ? data.places : [];
      for (const p of places) {
        const placeId = safeString(p?.id || '', 160);
        if (placeId && seenIds.has(placeId)) continue;
        if (placeId) seenIds.add(placeId);

        const rawPhone = safeString(p?.internationalPhoneNumber || p?.nationalPhoneNumber || '', 80);
        if (store.settings.requirePhoneNumber && !rawPhone) continue;
        const normalized = rawPhone ? normalizePhoneE164(rawPhone, country.dialCode) || rawPhone : '';
        const resolvedCountry = normalized ? detectCountryFromE164(normalized, country.iso2) : country;
        const validation = normalized
          ? validatePhoneStructure(normalized, resolvedCountry.iso2)
          : { status: 'unverified' as const, note: 'No phone number listed' };

        results.push({
          directoryType: 'business',
          name: safeString(p?.displayName?.text || 'Business Listing', 160),
          phoneRaw: rawPhone,
          phoneE164: normalized,
          website: isSafeHttpUrl(p?.websiteUri) ? safeString(p.websiteUri, 260) : undefined,
          googleMapsUri: isSafeHttpUrl(p?.googleMapsUri) ? safeString(p.googleMapsUri, 300) : undefined,
          category: normalizeCategoryName(p?.primaryTypeDisplayName?.text || category),
          countryIso: resolvedCountry.iso2,
          countryName: resolvedCountry.name,
          city: city || resolvedCountry.sampleCities[0] || resolvedCountry.name,
          address: safeString(p?.formattedAddress || searchQuery, 240),
          lat: Number.isFinite(Number(p?.location?.latitude)) ? Number(p.location.latitude) : undefined,
          lng: Number.isFinite(Number(p?.location?.longitude)) ? Number(p.location.longitude) : undefined,
          sourceId: 'google_places_new',
          sourceLabel: 'Google Places API (New)',
          sourceRecordId: placeId || undefined,
          verificationStatus: validation.status,
          verificationNote: validation.note,
          consentConfirmed: true,
          consentSource: 'Google Places API (New) business listing',
          collectedAt: new Date().toISOString(),
          cacheExpiresAt: expiresAt,
        });
      }
      pages += 1;
      if (!data?.nextPageToken || places.length === 0) break;
      pageToken = String(data.nextPageToken);
    }

    return { records: results, requests };
  }

  // ==================== API ROUTES ====================

  router.get('/overview', requireOperationsToken, (_req: Request, res: Response) => {
    res.json({ success: true, ...buildOverviewPayload() });
  });

  router.get('/records', requireOperationsToken, (req: Request, res: Response) => {
    const directoryType = String(req.query.directoryType || 'all');
    const countryIso = String(req.query.countryIso || 'all').toUpperCase();
    const city = String(req.query.city || '').trim().toLowerCase();
    const category = String(req.query.category || 'all').trim().toLowerCase();
    const sourceId = String(req.query.sourceId || 'all').trim();
    const verificationStatus = String(req.query.verificationStatus || 'all').trim();
    const duplicateOnly = String(req.query.duplicateOnly || '') === 'true';
    const hasPhoneOnly = String(req.query.hasPhoneOnly || '') === 'true';
    const q = String(req.query.q || '').trim().toLowerCase();
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));

    let list = store.records.slice();
    if (directoryType === 'business' || directoryType === 'personal') {
      list = list.filter((r) => r.directoryType === directoryType);
    }
    if (countryIso && countryIso !== 'ALL') {
      list = list.filter((r) => r.countryIso.toUpperCase() === countryIso);
    }
    if (city) {
      list = list.filter(
        (r) =>
          (r.city || '').toLowerCase().includes(city) ||
          (r.address || '').toLowerCase().includes(city)
      );
    }
    if (category && category !== 'all') {
      list = list.filter((r) => (r.category || '').toLowerCase() === category);
    }
    if (sourceId && sourceId !== 'all') {
      list = list.filter((r) => r.sourceId === sourceId);
    }
    if (verificationStatus && verificationStatus !== 'all') {
      list = list.filter((r) => r.verificationStatus === verificationStatus);
    }
    if (duplicateOnly) {
      list = list.filter((r) => r.isDuplicate);
    }
    if (hasPhoneOnly) {
      list = list.filter((r) => Boolean(r.phoneE164 || r.phoneRaw));
    }
    if (q) {
      list = list.filter((r) =>
        [r.name, r.phoneE164, r.phoneRaw, r.email, r.city, r.address, r.countryName, r.category, r.sourceLabel]
          .filter(Boolean)
          .some((field) => String(field).toLowerCase().includes(q))
      );
    }

    const total = list.length;
    const start = (page - 1) * limit;
    const items = list.slice(start, start + limit);

    res.json({
      success: true,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      items,
    });
  });

  router.post('/collect', requireOperationsToken, async (req: Request, res: Response) => {
    const startedAt = new Date().toISOString();
    const t0 = Date.now();
    const countryIso = safeString(req.body?.countryIso || store.settings.defaultCountryIso || 'US', 4).toUpperCase();
    const country = COUNTRY_BY_ISO.get(countryIso) || ISO_34_COUNTRIES[0];
    const city = safeString(req.body?.city || req.body?.location || '', 120);
    const category = safeString(req.body?.category || 'Restaurants', 80);
    const limit = Math.min(100, Math.max(5, Number(req.body?.limit) || 30));
    const sourceMode = safeString(req.body?.sourceMode || 'auto', 40);

    if (!city && sourceMode === 'osm_open_directory') {
      return res.status(400).json({
        success: false,
        error: 'Please enter a city or area (e.g., Dhaka, New York, London, Dubai) for OpenStreetMap directory search.',
      });
    }

    const effectiveCity = city || country.sampleCities[0] || '';
    const googleKey = resolveEffectiveMapsApiKey();
    const useGoogle =
      (sourceMode === 'google_places_new' || sourceMode === 'both' || sourceMode === 'auto') && Boolean(googleKey);
    const useOsm =
      sourceMode === 'osm_open_directory' ||
      sourceMode === 'both' ||
      (sourceMode === 'auto' && !useGoogle);

    if (sourceMode === 'google_places_new' && !googleKey) {
      return res.status(400).json({
        success: false,
        needsApiKey: true,
        error: 'Google Places API key is not configured. Select "OpenStreetMap Live (Free)" or add GOOGLE_MAPS_API_KEY in .env / Integrations.',
      });
    }

    const fetched: Omit<DirectoryRecord, 'id' | 'isDuplicate' | 'duplicateOfId'>[] = [];
    const warnings: string[] = [];
    let failedReqCount = 0;
    let quotaExceeded = false;
    const sourcesUsed: string[] = [];

    if (useGoogle) {
      sourcesUsed.push('google_places_new');
      const gRes = await collectFromGooglePlaces({
        country,
        city: effectiveCity,
        category,
        limit,
        apiKey: googleKey,
      });
      for (const rq of gRes.requests) {
        recordSourceTelemetry('google_places_new', rq.ok);
        if (!rq.ok) failedReqCount += 1;
      }
      if (gRes.quotaExceeded) quotaExceeded = true;
      if (gRes.error) warnings.push(`Google Places: ${gRes.error}`);
      fetched.push(...gRes.records);
    }

    if (useOsm && fetched.length < limit) {
      sourcesUsed.push('osm_open_directory');
      const oRes = await collectFromOpenStreetMap({
        country,
        city: effectiveCity,
        category,
        limit: limit - fetched.length,
      });
      for (const rq of oRes.requests) {
        recordSourceTelemetry('osm_open_directory', rq.ok);
        if (!rq.ok) failedReqCount += 1;
      }
      if (oRes.error) warnings.push(`OpenStreetMap: ${oRes.error}`);
      fetched.push(...oRes.records);
    }

    // Deduplicate against existing records & within batch
    const existingPhones = new Set<string>(
      store.records.map((r) => (r.phoneE164 || r.phoneRaw || '').replace(/\D/g, '')).filter((d) => d.length >= 7)
    );
    const existingSourceIds = new Set<string>(
      store.records.map((r) => r.sourceRecordId || '').filter(Boolean)
    );

    let addedCount = 0;
    let duplicateCount = 0;
    const addedRecords: DirectoryRecord[] = [];

    for (const item of fetched) {
      const digits = (item.phoneE164 || item.phoneRaw || '').replace(/\D/g, '');
      const isSourceDup = Boolean(item.sourceRecordId && existingSourceIds.has(item.sourceRecordId));
      const isPhoneDup = digits.length >= 7 && existingPhones.has(digits);
      if (isSourceDup || (store.settings.deduplicateOnCollect && isPhoneDup)) {
        duplicateCount += 1;
        continue;
      }
      const newRec: DirectoryRecord = {
        ...item,
        id: `dir_${crypto.randomUUID().slice(0, 12)}`,
        isDuplicate: isPhoneDup,
      };
      store.records.unshift(newRec);
      addedRecords.push(newRec);
      addedCount += 1;
      if (digits.length >= 7) existingPhones.add(digits);
      if (item.sourceRecordId) existingSourceIds.add(item.sourceRecordId);
    }

    recomputeDuplicates();
    recordDailyDelta(addedCount, duplicateCount, failedReqCount);

    const run: DirectoryCollectionRun = {
      id: `run_${crypto.randomUUID().slice(0, 10)}`,
      sourceId: sourcesUsed.join('+') || sourceMode,
      sourceLabel: sourcesUsed
        .map((id) => store.sources.find((s) => s.id === id)?.name || id)
        .join(' + '),
      countryIso: country.iso2,
      location: effectiveCity || country.name,
      category: normalizeCategoryName(category),
      requestedLimit: limit,
      fetchedCount: fetched.length,
      addedCount,
      duplicateCount,
      failedCount: failedReqCount,
      status: addedCount > 0 ? (warnings.length > 0 ? 'partial' : 'completed') : fetched.length > 0 ? 'completed' : 'failed',
      durationMs: Date.now() - t0,
      errorMessage: warnings.length > 0 ? warnings.join(' | ') : undefined,
      startedAt,
      completedAt: new Date().toISOString(),
    };
    store.history.unshift(run);
    store.history = store.history.slice(0, 200);

    // Update matching saved location target if present
    const locMatch = store.locations.find(
      (l) =>
        l.countryIso === country.iso2 &&
        l.city.toLowerCase() === effectiveCity.toLowerCase() &&
        l.category.toLowerCase() === normalizeCategoryName(category).toLowerCase()
    );
    if (locMatch) {
      locMatch.lastCollectedAt = run.completedAt;
      locMatch.lastRecordCount = addedCount;
    }

    saveStore();

    res.json({
      success: addedCount > 0 || (fetched.length > 0 && duplicateCount > 0) || warnings.length === 0,
      run,
      addedCount,
      duplicateCount,
      fetchedCount: fetched.length,
      quotaExceeded,
      sourcesUsed,
      warnings: warnings.length > 0 ? warnings : undefined,
      records: addedRecords,
      overview: buildOverviewPayload(),
    });
  });

  router.post('/records', requireOperationsToken, (req: Request, res: Response) => {
    const directoryType = req.body?.directoryType === 'personal' ? 'personal' : 'business';
    const consentConfirmed = Boolean(req.body?.consentConfirmed);
    const consentSource = safeString(req.body?.consentSource || '', 160);

    if (directoryType === 'personal' && store.settings.requireConsentForPersonal && !consentConfirmed) {
      return res.status(400).json({
        success: false,
        error: 'Personal directory records require explicit opt-in consent confirmation.',
      });
    }

    const countryIso = safeString(req.body?.countryIso || store.settings.defaultCountryIso || 'US', 4).toUpperCase();
    const country = COUNTRY_BY_ISO.get(countryIso) || ISO_34_COUNTRIES[0];
    const name = safeString(req.body?.name || '', 160);
    const phoneRaw = safeString(req.body?.phone || req.body?.phoneRaw || '', 80);
    if (!name || !phoneRaw) {
      return res.status(400).json({ success: false, error: 'Name and phone number are required.' });
    }
    const phoneE164 = normalizePhoneE164(phoneRaw, country.dialCode) || phoneRaw;
    const resolvedCountry = detectCountryFromE164(phoneE164, country.iso2);
    const validation = validatePhoneStructure(phoneE164, resolvedCountry.iso2);

    const rec: DirectoryRecord = {
      id: `dir_${crypto.randomUUID().slice(0, 12)}`,
      directoryType,
      name,
      phoneRaw,
      phoneE164,
      email: safeString(req.body?.email || '', 140) || undefined,
      website: isSafeHttpUrl(req.body?.website) ? safeString(req.body?.website, 260) : undefined,
      category: normalizeCategoryName(safeString(req.body?.category || (directoryType === 'personal' ? 'Personal Consent' : 'General Business'), 80)),
      countryIso: resolvedCountry.iso2,
      countryName: resolvedCountry.name,
      city: safeString(req.body?.city || '', 80) || 'Unknown',
      address: safeString(req.body?.address || '', 240) || `${resolvedCountry.name}`,
      sourceId: 'manual_file_import',
      sourceLabel: directoryType === 'personal' ? 'Consent Entry' : 'Manual Entry',
      verificationStatus: validation.status,
      verificationNote: validation.note,
      isDuplicate: false,
      consentConfirmed: directoryType === 'business' ? true : consentConfirmed,
      consentSource: consentSource || (directoryType === 'personal' ? 'Manual Consent Verification' : 'Business Directory Entry'),
      consentUpdatedAt: new Date().toISOString(),
      collectedAt: new Date().toISOString(),
    };

    store.records.unshift(rec);
    recomputeDuplicates();
    recordDailyDelta(1, rec.isDuplicate ? 1 : 0, 0);
    saveStore();
    res.status(201).json({ success: true, record: rec, overview: buildOverviewPayload() });
  });

  router.patch('/records/:id', requireOperationsToken, (req: Request, res: Response) => {
    const rec = store.records.find((r) => r.id === req.params.id);
    if (!rec) return res.status(404).json({ success: false, error: 'Record not found.' });

    if (typeof req.body?.name === 'string') rec.name = safeString(req.body.name, 160);
    if (typeof req.body?.city === 'string') rec.city = safeString(req.body.city, 80);
    if (typeof req.body?.address === 'string') rec.address = safeString(req.body.address, 240);
    if (typeof req.body?.category === 'string') rec.category = normalizeCategoryName(req.body.category);
    if (typeof req.body?.email === 'string') rec.email = safeString(req.body.email, 140) || undefined;
    if (typeof req.body?.verificationStatus === 'string') {
      const allowed = ['verified', 'format_valid', 'unverified', 'invalid'];
      if (allowed.includes(req.body.verificationStatus)) {
        rec.verificationStatus = req.body.verificationStatus as DirectoryRecord['verificationStatus'];
      }
    }
    if (typeof req.body?.consentConfirmed === 'boolean') {
      rec.consentConfirmed = req.body.consentConfirmed;
      rec.consentUpdatedAt = new Date().toISOString();
    }
    if (typeof req.body?.phoneRaw === 'string' && req.body.phoneRaw.trim()) {
      rec.phoneRaw = safeString(req.body.phoneRaw, 80);
      const fallback = COUNTRY_BY_ISO.get(rec.countryIso)?.dialCode || '+1';
      rec.phoneE164 = normalizePhoneE164(rec.phoneRaw, fallback) || rec.phoneRaw;
      const v = validatePhoneStructure(rec.phoneE164, rec.countryIso);
      rec.verificationStatus = v.status;
      rec.verificationNote = v.note;
    }

    recomputeDuplicates();
    saveStore();
    res.json({ success: true, record: rec, overview: buildOverviewPayload() });
  });

  router.delete('/records/:id', requireOperationsToken, (req: Request, res: Response) => {
    const idx = store.records.findIndex((r) => r.id === req.params.id);
    if (idx === -1) return res.status(404).json({ success: false, error: 'Record not found.' });
    store.records.splice(idx, 1);
    recomputeDuplicates();
    saveStore();
    res.json({ success: true, overview: buildOverviewPayload() });
  });

  router.post('/import', requireOperationsToken, (req: Request, res: Response) => {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 2000) : [];
    const defaultDirType = req.body?.directoryType === 'personal' ? 'personal' : 'business';
    const defaultCountryIso = safeString(req.body?.countryIso || store.settings.defaultCountryIso || 'US', 4).toUpperCase();
    const consentConfirmedBatch = Boolean(req.body?.consentConfirmed);
    const consentSourceBatch = safeString(req.body?.consentSource || 'Imported file consent attestation', 160);

    if (rows.length === 0) {
      return res.status(400).json({ success: false, error: 'No rows provided for import.' });
    }
    if (defaultDirType === 'personal' && store.settings.requireConsentForPersonal && !consentConfirmedBatch) {
      return res.status(400).json({
        success: false,
        error: 'Confirm opt-in consent before importing personal phone records.',
      });
    }

    const existingPhones = new Set<string>(
      store.records.map((r) => (r.phoneE164 || r.phoneRaw || '').replace(/\D/g, '')).filter((d) => d.length >= 7)
    );
    let added = 0;
    let duplicates = 0;
    let skipped = 0;

    for (const row of rows) {
      if (!row || typeof row !== 'object') {
        skipped += 1;
        continue;
      }
      const name = safeString(row.name || row.businessName || row.company || row.Name || '', 160);
      const rawPhone = safeString(row.phone || row.phoneRaw || row.phoneE164 || row.Phone || row.mobile || '', 80);
      if (!name || !rawPhone) {
        skipped += 1;
        continue;
      }
      const rowCountryIso = safeString(row.countryIso || row.country || defaultCountryIso, 4).toUpperCase();
      const country = COUNTRY_BY_ISO.get(rowCountryIso) || COUNTRY_BY_ISO.get(defaultCountryIso) || ISO_34_COUNTRIES[0];
      const e164 = normalizePhoneE164(rawPhone, country.dialCode) || rawPhone;
      const digits = e164.replace(/\D/g, '');
      if (store.settings.deduplicateOnCollect && digits.length >= 7 && existingPhones.has(digits)) {
        duplicates += 1;
        continue;
      }
      const resolvedCountry = detectCountryFromE164(e164, country.iso2);
      const v = validatePhoneStructure(e164, resolvedCountry.iso2);
      store.records.unshift({
        id: `dir_${crypto.randomUUID().slice(0, 12)}`,
        directoryType: defaultDirType,
        name,
        phoneRaw: rawPhone,
        phoneE164: e164,
        email: safeString(row.email || row.Email || '', 140) || undefined,
        website: isSafeHttpUrl(row.website || row.Website) ? safeString(row.website || row.Website, 260) : undefined,
        category: normalizeCategoryName(safeString(row.category || row.Category || (defaultDirType === 'personal' ? 'Personal Consent' : 'Imported Business'), 80)),
        countryIso: resolvedCountry.iso2,
        countryName: resolvedCountry.name,
        city: safeString(row.city || row.City || row.location || 'Unknown', 80),
        address: safeString(row.address || row.Address || resolvedCountry.name, 240),
        sourceId: 'manual_file_import',
        sourceLabel: 'File Import',
        verificationStatus: v.status,
        verificationNote: v.note,
        isDuplicate: false,
        consentConfirmed: defaultDirType === 'business' ? true : consentConfirmedBatch,
        consentSource: defaultDirType === 'personal' ? consentSourceBatch : 'Uploaded business sheet',
        consentUpdatedAt: new Date().toISOString(),
        collectedAt: new Date().toISOString(),
      });
      if (digits.length >= 7) existingPhones.add(digits);
      added += 1;
    }

    recomputeDuplicates();
    recordSourceTelemetry('manual_file_import', true);
    recordDailyDelta(added, duplicates, 0);
    saveStore();

    res.json({ success: true, added, duplicates, skipped, overview: buildOverviewPayload() });
  });

  router.post('/sync-crm', requireOperationsToken, (_req: Request, res: Response) => {
    const crmList = typeof getCrmContacts === 'function' ? getCrmContacts() : [];
    const existingPhones = new Set<string>(
      store.records.map((r) => (r.phoneE164 || r.phoneRaw || '').replace(/\D/g, '')).filter((d) => d.length >= 7)
    );
    let added = 0;
    let duplicates = 0;
    let skipped = 0;

    for (const c of crmList) {
      const rawPhone = safeString(c?.phone || '', 80);
      if (!rawPhone || rawPhone.replace(/\D/g, '').length < 7) {
        skipped += 1;
        continue;
      }
      const country = COUNTRY_BY_ISO.get(store.settings.defaultCountryIso) || ISO_34_COUNTRIES[0];
      const e164 = normalizePhoneE164(rawPhone, country.dialCode) || rawPhone;
      const digits = e164.replace(/\D/g, '');
      if (existingPhones.has(digits)) {
        duplicates += 1;
        continue;
      }
      const hasOptIn = Boolean(
        c?.optInStatus === 'explicit_opt_in' ||
        c?.optInStatus === 'implicit_opt_in' ||
        c?.optInStatus === 'opted_in' ||
        c?.optedIn
      );
      const isBusiness = Array.isArray(c?.tags) && c.tags.some((t: string) => /business|maps|store|hotel|restaurant|company/i.test(t));
      const dirType: 'business' | 'personal' = isBusiness || !hasOptIn ? 'business' : 'personal';
      const resolvedCountry = detectCountryFromE164(e164, country.iso2);
      const v = validatePhoneStructure(e164, resolvedCountry.iso2);

      store.records.unshift({
        id: `dir_${crypto.randomUUID().slice(0, 12)}`,
        directoryType: dirType,
        name: safeString(c?.name || 'CRM Contact', 160),
        phoneRaw: rawPhone,
        phoneE164: e164,
        email: safeString(c?.email || '', 140) || undefined,
        category: dirType === 'personal' ? 'Personal Consent' : normalizeCategoryName(safeString(c?.tags?.[0] || 'CRM Business', 80)),
        countryIso: resolvedCountry.iso2,
        countryName: resolvedCountry.name,
        city: safeString(c?.city || c?.customFields?.city || 'CRM Sync', 80),
        address: safeString(c?.notes || resolvedCountry.name, 200),
        sourceId: 'telepulse_crm_sync',
        sourceLabel: 'TelePulse CRM Sync',
        sourceRecordId: c?.id ? `crm_${c.id}` : undefined,
        verificationStatus: v.status,
        verificationNote: v.note,
        isDuplicate: false,
        consentConfirmed: hasOptIn || dirType === 'business',
        consentSource: safeString(c?.optInSource || 'CRM Database', 120),
        collectedAt: new Date().toISOString(),
      });
      existingPhones.add(digits);
      added += 1;
    }

    recomputeDuplicates();
    recordSourceTelemetry('telepulse_crm_sync', true);
    recordDailyDelta(added, duplicates, 0);
    saveStore();

    res.json({ success: true, added, duplicates, skipped, totalCrm: crmList.length, overview: buildOverviewPayload() });
  });

  router.post('/verify-batch', requireOperationsToken, (_req: Request, res: Response) => {
    let valid = 0;
    let unverified = 0;
    let invalid = 0;

    for (const r of store.records) {
      if (r.verificationStatus === 'verified') {
        valid += 1;
        continue;
      }
      const country = COUNTRY_BY_ISO.get(r.countryIso) || ISO_34_COUNTRIES[0];
      r.phoneE164 = normalizePhoneE164(r.phoneRaw || r.phoneE164, country.dialCode) || r.phoneE164 || r.phoneRaw;
      const v = validatePhoneStructure(r.phoneE164, r.countryIso);
      r.verificationStatus = v.status;
      r.verificationNote = v.note;
      if (v.status === 'format_valid') valid += 1;
      else if (v.status === 'unverified') unverified += 1;
      else invalid += 1;
    }

    recomputeDuplicates();
    saveStore();
    res.json({ success: true, valid, unverified, invalid, overview: buildOverviewPayload() });
  });

  router.post('/deduplicate', requireOperationsToken, (req: Request, res: Response) => {
    const removeDuplicates = Boolean(req.body?.removeDuplicates);
    const flaggedBefore = recomputeDuplicates();
    let removedCount = 0;
    if (removeDuplicates) {
      const before = store.records.length;
      store.records = store.records.filter((r) => !r.isDuplicate);
      removedCount = before - store.records.length;
      recomputeDuplicates();
    }
    saveStore();
    res.json({
      success: true,
      flaggedBefore,
      removedCount,
      remainingDuplicates: store.records.filter((r) => r.isDuplicate).length,
      overview: buildOverviewPayload(),
    });
  });

  router.post('/purge-expired', requireMapsOperatorToken, (_req: Request, res: Response) => {
    const now = Date.now();
    const before = store.records.length;
    store.records = store.records.filter((r) => {
      if (r.sourceId !== 'google_places_new' || !r.cacheExpiresAt) return true;
      return Date.parse(r.cacheExpiresAt) > now;
    });
    const purged = before - store.records.length;
    recomputeDuplicates();
    saveStore();
    res.json({ success: true, purged, overview: buildOverviewPayload() });
  });

  router.get('/locations', requireOperationsToken, (_req: Request, res: Response) => {
    res.json({ success: true, locations: store.locations, countries: ISO_34_COUNTRIES });
  });

  router.post('/locations', requireOperationsToken, (req: Request, res: Response) => {
    const countryIso = safeString(req.body?.countryIso || 'US', 4).toUpperCase();
    const country = COUNTRY_BY_ISO.get(countryIso) || ISO_34_COUNTRIES[0];
    const city = safeString(req.body?.city || '', 100);
    if (!city) {
      return res.status(400).json({ success: false, error: 'City / Area name is required.' });
    }
    const target: DirectoryLocationTarget = {
      id: `loc_${crypto.randomUUID().slice(0, 10)}`,
      countryIso: country.iso2,
      countryName: country.name,
      city,
      district: safeString(req.body?.district || '', 80) || undefined,
      category: normalizeCategoryName(safeString(req.body?.category || 'Restaurants', 80)),
      radiusMeters: Math.min(50000, Math.max(500, Number(req.body?.radiusMeters) || 5000)),
      enabled: true,
      lastRecordCount: 0,
      createdAt: new Date().toISOString(),
    };
    store.locations.unshift(target);
    saveStore();
    res.status(201).json({ success: true, location: target });
  });

  router.delete('/locations/:id', requireOperationsToken, (req: Request, res: Response) => {
    const idx = store.locations.findIndex((l) => l.id === req.params.id);
    if (idx === -1) return res.status(404).json({ success: false, error: 'Location target not found.' });
    store.locations.splice(idx, 1);
    saveStore();
    res.json({ success: true });
  });

  router.get('/history', requireOperationsToken, (_req: Request, res: Response) => {
    res.json({ success: true, history: store.history });
  });

  router.get('/sources', requireOperationsToken, (_req: Request, res: Response) => {
    syncLiveGoogleSourceStatus();
    res.json({ success: true, sources: store.sources });
  });

  router.patch('/sources/:id', requireMapsOperatorToken, (req: Request, res: Response) => {
    const src = store.sources.find((s) => s.id === req.params.id);
    if (!src) return res.status(404).json({ success: false, error: 'Data source not found.' });
    if (typeof req.body?.enabled === 'boolean') {
      if (src.id === 'google_places_new' && req.body.enabled && !resolveEffectiveMapsApiKey()) {
        return res.status(400).json({ success: false, error: 'Configure GOOGLE_MAPS_API_KEY first.' });
      }
      src.enabled = req.body.enabled;
    }
    saveStore();
    res.json({ success: true, source: src, overview: buildOverviewPayload() });
  });

  router.get('/settings', requireOperationsToken, (_req: Request, res: Response) => {
    res.json({ success: true, settings: store.settings });
  });

  router.patch('/settings', requireMapsOperatorToken, (req: Request, res: Response) => {
    const s = store.settings;
    if (typeof req.body?.defaultCountryIso === 'string' && COUNTRY_BY_ISO.has(req.body.defaultCountryIso.toUpperCase())) {
      s.defaultCountryIso = req.body.defaultCountryIso.toUpperCase();
    }
    if (typeof req.body?.autoCollectionEnabled === 'boolean') s.autoCollectionEnabled = req.body.autoCollectionEnabled;
    if (req.body?.autoCollectionIntervalHours !== undefined) {
      s.autoCollectionIntervalHours = Math.min(168, Math.max(1, Number(req.body.autoCollectionIntervalHours) || 24));
    }
    if (req.body?.googleCacheTtlDays !== undefined) {
      s.googleCacheTtlDays = Math.min(30, Math.max(1, Number(req.body.googleCacheTtlDays) || 30));
    }
    if (typeof req.body?.deduplicateOnCollect === 'boolean') s.deduplicateOnCollect = req.body.deduplicateOnCollect;
    if (typeof req.body?.requirePhoneNumber === 'boolean') s.requirePhoneNumber = req.body.requirePhoneNumber;
    if (typeof req.body?.requireConsentForPersonal === 'boolean') {
      s.requireConsentForPersonal = req.body.requireConsentForPersonal;
    }
    s.updatedAt = new Date().toISOString();
    saveStore();
    res.json({ success: true, settings: s, overview: buildOverviewPayload() });
  });

  return router;
}
