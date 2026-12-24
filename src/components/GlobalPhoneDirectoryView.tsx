import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { copyTextToClipboard } from '../utils/clipboard';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  Globe,
  History,
  KeyRound,
  LayoutDashboard,
  Lock,
  MapPin,
  MessageSquare,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import * as XLSX from 'xlsx';
import { Contact, MessagingPlatform, UserAccount } from '../types';
import { exportToCSV } from '../services/telegramService';
import { getOperationalAccess } from '../utils/rbac';
import { BatchSizeSelector } from './BatchSizeSelector';

type DirectorySubView =
  | 'dashboard'
  | 'search'
  | 'business'
  | 'personal'
  | 'countries'
  | 'locations'
  | 'sources'
  | 'integrations'
  | 'automation'
  | 'history'
  | 'verification'
  | 'duplicates'
  | 'import'
  | 'excel_export'
  | 'csv_export'
  | 'quality_reports'
  | 'consent'
  | 'api_access'
  | 'roles'
  | 'settings';

interface IsoCountry {
  iso2: string;
  name: string;
  dialCode: string;
  region: string;
  minDigits: number;
  maxDigits: number;
  sampleCities: string[];
}

interface DirectoryRecord {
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

interface DirectorySource {
  id: string;
  name: string;
  providerType: string;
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

interface DirectoryLocationTarget {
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

interface DirectoryCollectionRun {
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

interface DirectorySettings {
  defaultCountryIso: string;
  autoCollectionEnabled: boolean;
  autoCollectionIntervalHours: number;
  googleCacheTtlDays: number;
  deduplicateOnCollect: boolean;
  requirePhoneNumber: boolean;
  requireConsentForPersonal: boolean;
  updatedAt: string;
}

interface DirectoryOverview {
  kpis: {
    businessRecords: number;
    businessPhones: number;
    personalRecords: number;
    verifiedValid: number;
    unverified: number;
    invalid: number;
    countriesCovered: number;
    citiesCovered: number;
    isoCountriesCatalog: number;
    connectedSources: number;
    totalSources: number;
    apiRequestsTotal: number;
    apiRequestsOk: number;
    apiRequestsFailed: number;
    flaggedDuplicates: number;
    newRecordsToday: number;
    expiredGoogleCache: number;
    updatedDate: string;
  };
  activity14d: Array<{ date: string; collected: number; duplicates: number; failed: number }>;
  topCategories: Array<{ name: string; count: number }>;
  topCountries: Array<{ iso2: string; name: string; count: number; withPhone: number }>;
  sources: DirectorySource[];
  countries: IsoCountry[];
  categoryPresets: string[];
  settings: DirectorySettings;
  locationsCount: number;
  historyCount: number;
  hasGoogleMapsKey: boolean;
}

export interface GlobalPhoneDirectoryViewProps {
  currentUser: UserAccount;
  authToken?: string | null;
  onAddContactsToCrm: (newContacts: Partial<Contact>[]) => string[] | void;
  onSendContactsToBroadcast?: (payload: {
    contacts: Partial<Contact>[];
    preferredPlatform?: MessagingPlatform | 'all';
    sourceLabel: string;
  }) => void;
  onStartChatAndNavigate?: (payload: {
    target: string;
    name?: string;
    defaultCountryCode?: string;
    platform?: MessagingPlatform;
  }) => Promise<{ ok: boolean; contact?: Contact; error?: string }>;
}

const NAV_GROUPS: Array<{
  title: string;
  items: Array<{ id: DirectorySubView; label: string; icon: React.ComponentType<{ className?: string }> }>;
}> = [
  {
    title: 'Overview & Search',
    items: [
      { id: 'dashboard', label: 'Global Dashboard', icon: LayoutDashboard },
      { id: 'search', label: 'Global Search', icon: Search },
    ],
  },
  {
    title: 'Directories',
    items: [
      { id: 'business', label: 'Business Directory', icon: Building2 },
      { id: 'personal', label: 'Personal Directory', icon: UserCheck },
    ],
  },
  {
    title: 'Geography',
    items: [
      { id: 'countries', label: 'Country Management', icon: Globe },
      { id: 'locations', label: 'Location Management', icon: MapPin },
    ],
  },
  {
    title: 'Sources & Collection',
    items: [
      { id: 'sources', label: 'Data Source Management', icon: Database },
      { id: 'integrations', label: 'API Integrations', icon: KeyRound },
      { id: 'automation', label: 'Automated Data Collection', icon: RefreshCw },
      { id: 'history', label: 'Collection History', icon: History },
    ],
  },
  {
    title: 'Quality & Transfer',
    items: [
      { id: 'verification', label: 'Phone Number Verification', icon: ShieldCheck },
      { id: 'duplicates', label: 'Duplicate Number Detection', icon: Copy },
      { id: 'import', label: 'Data Import', icon: Upload },
      { id: 'excel_export', label: 'Excel Export', icon: FileSpreadsheet },
      { id: 'csv_export', label: 'CSV Export', icon: FileText },
      { id: 'quality_reports', label: 'Data Quality Reports', icon: BarChart3 },
    ],
  },
  {
    title: 'Governance & System',
    items: [
      { id: 'consent', label: 'Consent & Privacy Management', icon: Lock },
      { id: 'api_access', label: 'API Access Management', icon: SlidersHorizontal },
      { id: 'roles', label: 'User & Role Management', icon: Users },
      { id: 'settings', label: 'System Settings', icon: Settings },
    ],
  },
];

const QUICK_CATEGORIES = [
  'Restaurants',
  'Retail Stores',
  'Hotels',
  'Hospitals',
  'Shopping Centers',
  'Pharmacies',
  'Banks & Finance',
  'Real Estate',
  'Clinics',
  'Salons & Wellness',
  'Offices & IT',
  'Schools & Training',
];

function formatShortDate(isoDate: string): string {
  if (!isoDate || isoDate.length < 10) return isoDate;
  return isoDate.slice(5, 10);
}

export const GlobalPhoneDirectoryView: React.FC<GlobalPhoneDirectoryViewProps> = ({
  currentUser,
  authToken,
  onAddContactsToCrm,
  onSendContactsToBroadcast,
  onStartChatAndNavigate,
}) => {
  const operationalAccess = getOperationalAccess(currentUser);
  const canManageAdmin = operationalAccess === 'full' || operationalAccess === 'control';

  const [activeView, setActiveView] = useState<DirectorySubView>('dashboard');
  const [overview, setOverview] = useState<DirectoryOverview | null>(null);
  const [records, setRecords] = useState<DirectoryRecord[]>([]);
  const [recordsTotal, setRecordsTotal] = useState(0);
  const [recordsPage, setRecordsPage] = useState(1);
  const [batchSize, setBatchSize] = useState(50);
  const [locations, setLocations] = useState<DirectoryLocationTarget[]>([]);
  const [history, setHistory] = useState<DirectoryCollectionRun[]>([]);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [loadingRecords, setLoadingRecords] = useState(false);
  const [isCollecting, setIsCollecting] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Filters
  const [filterQ, setFilterQ] = useState('');
  const [filterCountry, setFilterCountry] = useState('all');
  const [filterCity, setFilterCity] = useState('');
  const [filterCategory, setFilterCategory] = useState('all');
  const [filterSource, setFilterSource] = useState('all');
  const [filterVerification, setFilterVerification] = useState('all');
  const [filterHasPhone, setFilterHasPhone] = useState(true);
  const [countrySearch, setCountrySearch] = useState('');

  // Run Collection Modal
  const [showCollectModal, setShowCollectModal] = useState(false);
  const [collectCountry, setCollectCountry] = useState('US');
  const [collectCity, setCollectCity] = useState('');
  const [collectCategory, setCollectCategory] = useState('Restaurants');
  const [collectLimit, setCollectLimit] = useState(30);
  const [collectSourceMode, setCollectSourceMode] = useState<'auto' | 'osm_open_directory' | 'google_places_new' | 'both'>('auto');

  // Add Record Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [addType, setAddType] = useState<'business' | 'personal'>('business');
  const [addName, setAddName] = useState('');
  const [addPhone, setAddPhone] = useState('');
  const [addCountry, setAddCountry] = useState('US');
  const [addCity, setAddCity] = useState('');
  const [addCategory, setAddCategory] = useState('General Business');
  const [addAddress, setAddAddress] = useState('');
  const [addEmail, setAddEmail] = useState('');
  const [addConsent, setAddConsent] = useState(false);
  const [addConsentSource, setAddConsentSource] = useState('');

  // Add Saved Location form
  const [locCountry, setLocCountry] = useState('US');
  const [locCity, setLocCity] = useState('');
  const [locDistrict, setLocDistrict] = useState('');
  const [locCategory, setLocCategory] = useState('Restaurants');
  const [locRadius, setLocRadius] = useState(5000);

  // Import state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importRows, setImportRows] = useState<Record<string, any>[]>([]);
  const [importFileName, setImportFileName] = useState('');
  const [importType, setImportType] = useState<'business' | 'personal'>('business');
  const [importCountry, setImportCountry] = useState('US');
  const [importConsent, setImportConsent] = useState(false);
  const [importConsentSource, setImportConsentSource] = useState('');
  const [isImporting, setIsImporting] = useState(false);

  // Export state
  const [exportScope, setExportScope] = useState<'all' | 'business' | 'personal' | 'verified'>('all');
  const [exportCountry, setExportCountry] = useState('all');

  // Settings draft
  const [settingsDraft, setSettingsDraft] = useState<DirectorySettings | null>(null);

  const authHeaders = useMemo<Record<string, string>>(
    () => ({
      'Content-Type': 'application/json',
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    }),
    [authToken]
  );

  const apiFetch = useCallback(
    async (url: string, init?: RequestInit) => {
      const res = await fetch(url, {
        ...init,
        headers: {
          ...authHeaders,
          ...(init?.headers || {}),
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok && !data.error) {
        throw new Error(`HTTP ${res.status}`);
      }
      return { ok: res.ok, status: res.status, data };
    },
    [authHeaders]
  );

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const { ok, data } = await apiFetch('/api/directory/overview');
      if (ok && data?.success) {
        setOverview(data);
        setSettingsDraft(data.settings);
      } else {
        setStatusBanner({ type: 'error', text: data?.error || 'Failed to load directory overview.' });
      }
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Unable to reach directory service.' });
    } finally {
      setLoadingOverview(false);
    }
  }, [apiFetch]);

  const loadRecords = useCallback(
    async (opts?: { page?: number; overrideView?: DirectorySubView }) => {
      setLoadingRecords(true);
      try {
        const view = opts?.overrideView || activeView;
        const page = opts?.page ?? recordsPage;
        const params = new URLSearchParams();
        params.set('page', String(page));
        params.set('limit', String(batchSize));
        if (view === 'business') params.set('directoryType', 'business');
        if (view === 'personal' || view === 'consent') params.set('directoryType', 'personal');
        if (view === 'duplicates') params.set('duplicateOnly', 'true');
        if (filterCountry !== 'all') params.set('countryIso', filterCountry);
        if (filterCity.trim()) params.set('city', filterCity.trim());
        if (filterCategory !== 'all') params.set('category', filterCategory);
        if (filterSource !== 'all') params.set('sourceId', filterSource);
        if (filterVerification !== 'all') params.set('verificationStatus', filterVerification);
        if (filterHasPhone && view !== 'duplicates' && view !== 'consent') params.set('hasPhoneOnly', 'true');
        if (filterQ.trim()) params.set('q', filterQ.trim());

        const { ok, data } = await apiFetch(`/api/directory/records?${params.toString()}`);
        if (ok && data?.success) {
          setRecords(Array.isArray(data.items) ? data.items : []);
          setRecordsTotal(Number(data.total) || 0);
        }
      } catch (err: any) {
        setStatusBanner({ type: 'error', text: err?.message || 'Failed loading records.' });
      } finally {
        setLoadingRecords(false);
      }
    },
    [activeView, apiFetch, batchSize, filterCategory, filterCity, filterCountry, filterHasPhone, filterQ, filterSource, filterVerification, recordsPage]
  );

  const loadLocations = useCallback(async () => {
    try {
      const { ok, data } = await apiFetch('/api/directory/locations');
      if (ok && data?.success) setLocations(Array.isArray(data.locations) ? data.locations : []);
    } catch {}
  }, [apiFetch]);

  const loadHistory = useCallback(async () => {
    try {
      const { ok, data } = await apiFetch('/api/directory/history');
      if (ok && data?.success) setHistory(Array.isArray(data.history) ? data.history : []);
    } catch {}
  }, [apiFetch]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (
      activeView === 'search' ||
      activeView === 'business' ||
      activeView === 'personal' ||
      activeView === 'verification' ||
      activeView === 'duplicates' ||
      activeView === 'consent'
    ) {
      void loadRecords({ page: 1 });
      setRecordsPage(1);
      setSelectedIds([]);
    } else if (activeView === 'locations') {
      void loadLocations();
    } else if (activeView === 'history') {
      void loadHistory();
    }
  }, [activeView, loadHistory, loadLocations, loadRecords]);

  const countries = overview?.countries || [];
  const sources = overview?.sources || [];
  const kpis = overview?.kpis;

  const handleRunCollection = async (override?: {
    countryIso?: string;
    city?: string;
    category?: string;
    limit?: number;
    sourceMode?: 'auto' | 'osm_open_directory' | 'google_places_new' | 'both';
  }) => {
    const payload = {
      countryIso: override?.countryIso || collectCountry,
      city: (override?.city ?? collectCity).trim(),
      category: (override?.category || collectCategory).trim() || 'Restaurants',
      limit: override?.limit || collectLimit,
      sourceMode: override?.sourceMode || collectSourceMode,
    };
    setIsCollecting(true);
    setStatusBanner({
      type: 'info',
      text: `Searching live phone directory for ${payload.category} in ${payload.city || payload.countryIso}...`,
    });
    try {
      const { data } = await apiFetch('/api/directory/collect', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (data?.overview) setOverview(data.overview);
      const warnText = Array.isArray(data?.warnings) && data.warnings.length > 0 ? ` (${data.warnings[0]})` : '';
      if (data?.addedCount > 0) {
        setStatusBanner({
          type: 'success',
          text: `Collected ${data.addedCount} new location-based phone record(s) (${data.duplicateCount || 0} duplicates skipped)${warnText}.`,
        });
        setShowCollectModal(false);
        setActiveView('search');
        setFilterCountry(payload.countryIso);
        setFilterCity(payload.city);
        setFilterCategory('all');
        void loadRecords({ page: 1, overrideView: 'search' });
        void loadHistory();
        void loadLocations();
      } else if (data?.fetchedCount > 0 && data?.duplicateCount > 0) {
        setStatusBanner({
          type: 'info',
          text: `Found ${data.fetchedCount} listing(s), all already exist in your directory (${data.duplicateCount} duplicates skipped).`,
        });
        setShowCollectModal(false);
      } else {
        setStatusBanner({
          type: 'error',
          text: data?.error || `No phone-tagged listings returned for ${payload.city || payload.countryIso}${warnText}. Try a major city or broader category.`,
        });
      }
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Collection request failed.' });
    } finally {
      setIsCollecting(false);
    }
  };

  const handleAddRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const { ok, data } = await apiFetch('/api/directory/records', {
        method: 'POST',
        body: JSON.stringify({
          directoryType: addType,
          name: addName,
          phone: addPhone,
          countryIso: addCountry,
          city: addCity,
          category: addCategory,
          address: addAddress,
          email: addEmail,
          consentConfirmed: addType === 'business' ? true : addConsent,
          consentSource: addConsentSource,
        }),
      });
      if (!ok || !data?.success) {
        setStatusBanner({ type: 'error', text: data?.error || 'Could not add record.' });
        return;
      }
      if (data.overview) setOverview(data.overview);
      setShowAddModal(false);
      setAddName('');
      setAddPhone('');
      setAddEmail('');
      setAddAddress('');
      setAddConsent(false);
      setAddConsentSource('');
      setStatusBanner({ type: 'success', text: `Added ${addType} record to directory.` });
      void loadRecords({ page: 1 });
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Failed adding record.' });
    }
  };

  const handleDeleteRecord = async (id: string) => {
    try {
      const { ok, data } = await apiFetch(`/api/directory/records/${id}`, { method: 'DELETE' });
      if (ok && data?.success) {
        if (data.overview) setOverview(data.overview);
        setRecords((prev) => prev.filter((r) => r.id !== id));
        setRecordsTotal((t) => Math.max(0, t - 1));
      }
    } catch {}
  };

  const handleToggleConsent = async (rec: DirectoryRecord) => {
    try {
      const { ok, data } = await apiFetch(`/api/directory/records/${rec.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ consentConfirmed: !rec.consentConfirmed }),
      });
      if (ok && data?.success) {
        if (data.overview) setOverview(data.overview);
        setRecords((prev) => prev.map((r) => (r.id === rec.id ? data.record : r)));
      }
    } catch {}
  };

  const handleVerifyBatch = async () => {
    try {
      const { ok, data } = await apiFetch('/api/directory/verify-batch', { method: 'POST' });
      if (ok && data?.success) {
        if (data.overview) setOverview(data.overview);
        setStatusBanner({
          type: 'success',
          text: `Format verification complete: ${data.valid} valid, ${data.unverified} unverified, ${data.invalid} invalid.`,
        });
        void loadRecords({ page: 1 });
      }
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Batch verification failed.' });
    }
  };

  const handleDeduplicate = async (remove: boolean) => {
    try {
      const { ok, data } = await apiFetch('/api/directory/deduplicate', {
        method: 'POST',
        body: JSON.stringify({ removeDuplicates: remove }),
      });
      if (ok && data?.success) {
        if (data.overview) setOverview(data.overview);
        setStatusBanner({
          type: 'success',
          text: remove
            ? `Removed ${data.removedCount} duplicate phone record(s).`
            : `Scan finished: ${data.flaggedBefore} duplicate phone record(s) flagged.`,
        });
        void loadRecords({ page: 1 });
      }
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Deduplication failed.' });
    }
  };

  const handleSyncCrm = async () => {
    try {
      const { ok, data } = await apiFetch('/api/directory/sync-crm', { method: 'POST' });
      if (ok && data?.success) {
        if (data.overview) setOverview(data.overview);
        setStatusBanner({
          type: 'success',
          text: `CRM sync complete: ${data.added} added, ${data.duplicates} duplicates skipped, ${data.skipped} without phone.`,
        });
      }
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'CRM sync failed.' });
    }
  };

  const handlePurgeExpired = async () => {
    try {
      const { ok, data } = await apiFetch('/api/directory/purge-expired', { method: 'POST' });
      if (ok && data?.success) {
        if (data.overview) setOverview(data.overview);
        setStatusBanner({ type: 'success', text: `Purged ${data.purged} expired cached Google Places record(s).` });
      } else {
        setStatusBanner({ type: 'error', text: data?.error || 'Purge requires operator permissions.' });
      }
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Purge failed.' });
    }
  };

  const handleAddLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const { ok, data } = await apiFetch('/api/directory/locations', {
        method: 'POST',
        body: JSON.stringify({
          countryIso: locCountry,
          city: locCity,
          district: locDistrict,
          category: locCategory,
          radiusMeters: locRadius,
        }),
      });
      if (ok && data?.success) {
        setLocCity('');
        setLocDistrict('');
        void loadLocations();
        void loadOverview();
        setStatusBanner({ type: 'success', text: `Saved target location: ${data.location.city}, ${data.location.countryName}.` });
      } else {
        setStatusBanner({ type: 'error', text: data?.error || 'Failed saving location.' });
      }
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Failed saving location.' });
    }
  };

  const handleDeleteLocation = async (id: string) => {
    try {
      const { ok } = await apiFetch(`/api/directory/locations/${id}`, { method: 'DELETE' });
      if (ok) {
        setLocations((prev) => prev.filter((l) => l.id !== id));
        void loadOverview();
      }
    } catch {}
  };

  const handleToggleSource = async (src: DirectorySource) => {
    try {
      const { ok, data } = await apiFetch(`/api/directory/sources/${src.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !src.enabled }),
      });
      if (ok && data?.success && data.overview) {
        setOverview(data.overview);
      } else {
        setStatusBanner({ type: 'error', text: data?.error || 'Could not update source.' });
      }
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Source update failed.' });
    }
  };

  const handleSaveSettings = async () => {
    if (!settingsDraft) return;
    try {
      const { ok, data } = await apiFetch('/api/directory/settings', {
        method: 'PATCH',
        body: JSON.stringify(settingsDraft),
      });
      if (ok && data?.success) {
        setOverview(data.overview);
        setSettingsDraft(data.settings);
        setStatusBanner({ type: 'success', text: 'Directory settings saved.' });
      } else {
        setStatusBanner({ type: 'error', text: data?.error || 'Save requires operator permissions.' });
      }
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Failed saving settings.' });
    }
  };

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        if (file.name.toLowerCase().endsWith('.json')) {
          const parsed = JSON.parse(String(reader.result || '[]'));
          setImportRows(Array.isArray(parsed) ? parsed.slice(0, 2000) : []);
        } else {
          const wb = XLSX.read(reader.result, { type: 'array' });
          const ws = wb.Sheets[wb.SheetNames[0]];
          const rows = XLSX.utils.sheet_to_json<Record<string, any>>(ws);
          setImportRows(rows.slice(0, 2000));
        }
      } catch {
        setStatusBanner({ type: 'error', text: 'Unable to parse uploaded file. Use valid .csv, .xlsx, or .json.' });
        setImportRows([]);
      }
    };
    if (file.name.toLowerCase().endsWith('.json')) reader.readAsText(file);
    else reader.readAsArrayBuffer(file);
  };

  const handleSubmitImport = async () => {
    if (importRows.length === 0) return;
    setIsImporting(true);
    try {
      const { ok, data } = await apiFetch('/api/directory/import', {
        method: 'POST',
        body: JSON.stringify({
          rows: importRows,
          directoryType: importType,
          countryIso: importCountry,
          consentConfirmed: importType === 'business' ? true : importConsent,
          consentSource: importConsentSource || `Uploaded file (${importFileName})`,
        }),
      });
      if (ok && data?.success) {
        if (data.overview) setOverview(data.overview);
        setStatusBanner({
          type: 'success',
          text: `Import finished: ${data.added} added, ${data.duplicates} duplicates skipped, ${data.skipped} invalid rows.`,
        });
        setImportRows([]);
        setImportFileName('');
      } else {
        setStatusBanner({ type: 'error', text: data?.error || 'Import failed.' });
      }
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Import error.' });
    } finally {
      setIsImporting(false);
    }
  };

  const fetchRecordsForExport = async (): Promise<DirectoryRecord[]> => {
    const params = new URLSearchParams({ page: '1', limit: '200' });
    if (exportScope === 'business') params.set('directoryType', 'business');
    if (exportScope === 'personal') params.set('directoryType', 'personal');
    if (exportScope === 'verified') params.set('verificationStatus', 'format_valid');
    if (exportCountry !== 'all') params.set('countryIso', exportCountry);
    const { ok, data } = await apiFetch(`/api/directory/records?${params.toString()}`);
    if (!ok || !data?.success) throw new Error(data?.error || 'Export fetch failed');
    return Array.isArray(data.items) ? data.items : [];
  };

  const handleExport = async (format: 'xlsx' | 'csv') => {
    try {
      const items = await fetchRecordsForExport();
      if (items.length === 0) {
        setStatusBanner({ type: 'info', text: 'No directory records match the selected export filter.' });
        return;
      }
      const rows = items.map((r) => ({
        Name: r.name,
        Type: r.directoryType,
        Phone_E164: r.phoneE164,
        Phone_Raw: r.phoneRaw,
        Country: r.countryName,
        ISO: r.countryIso,
        City: r.city,
        Category: r.category,
        Address: r.address,
        Email: r.email || '',
        Website: r.website || '',
        Verification: r.verificationStatus,
        Source: r.sourceLabel,
        Collected_At: r.collectedAt,
      }));
      const stamp = new Date().toISOString().slice(0, 10);
      if (format === 'xlsx') {
        const ws = XLSX.utils.json_to_sheet(rows);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Phone Directory');
        XLSX.writeFile(wb, `telepulse-phone-directory-${stamp}.xlsx`);
      } else {
        exportToCSV(rows, `telepulse-phone-directory-${stamp}.csv`);
      }
      setStatusBanner({ type: 'success', text: `Exported ${items.length} record(s) as ${format.toUpperCase()}.` });
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Export failed.' });
    }
  };

  const pushToCrm = (items: DirectoryRecord[]) => {
    const payload: Partial<Contact>[] = items.map((r) => ({
      name: r.name,
      phone: r.phoneE164 || r.phoneRaw,
      email: r.email || '',
      platform: 'whatsapp' as MessagingPlatform,
      tags: ['Global Phone Directory', r.countryIso, r.city, r.category].filter(Boolean),
      notes: `${r.address} · Source: ${r.sourceLabel}`,
      optInStatus: r.consentConfirmed ? 'explicit_opt_in' : 'implicit_opt_in',
      optInSource: r.consentSource || r.sourceLabel,
    }));
    onAddContactsToCrm(payload);
    setStatusBanner({ type: 'success', text: `Sent ${payload.length} directory contact(s) to CRM.` });
  };

  const pushToBroadcast = (items: DirectoryRecord[]) => {
    if (!onSendContactsToBroadcast) return;
    const contactsPayload: Partial<Contact>[] = items.map((r) => ({
      name: r.name,
      phone: r.phoneE164 || r.phoneRaw,
      email: r.email || '',
      platform: 'whatsapp' as MessagingPlatform,
      tags: ['Directory', r.city, r.category].filter(Boolean),
      notes: `${r.address}`,
    }));
    onSendContactsToBroadcast({
      contacts: contactsPayload,
      preferredPlatform: 'all',
      sourceLabel: 'Global Phone Directory',
    });
  };

  const copyPhone = (id: string, phone: string) => {
    void copyTextToClipboard(phone);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const selectedRecords = useMemo(
    () => records.filter((r) => selectedIds.includes(r.id)),
    [records, selectedIds]
  );

  const filteredCountries = useMemo(() => {
    const q = countrySearch.trim().toLowerCase();
    if (!q) return countries;
    return countries.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.iso2.toLowerCase().includes(q) ||
        c.dialCode.includes(q) ||
        c.region.toLowerCase().includes(q)
    );
  }, [countries, countrySearch]);

  const categoryChartData = useMemo(() => {
    if (!overview) return [];
    return overview.topCategories.length > 0
      ? overview.topCategories
      : [
          { name: 'Restaurants', count: 0 },
          { name: 'Retail Stores', count: 0 },
          { name: 'Hotels', count: 0 },
          { name: 'Hospitals', count: 0 },
          { name: 'Shopping Centers', count: 0 },
        ];
  }, [overview]);

  const countryCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of overview?.topCountries || []) map.set(c.iso2, c.count);
    return map;
  }, [overview]);

  const renderVerificationBadge = (status: DirectoryRecord['verificationStatus']) => {
    if (status === 'verified' || status === 'format_valid') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
          <CheckCircle2 className="w-3 h-3" />
          {status === 'verified' ? 'Verified' : 'Format Valid'}
        </span>
      );
    }
    if (status === 'invalid') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-500/15 text-rose-400 border border-rose-500/30">
          <XCircle className="w-3 h-3" />
          Invalid
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 text-amber-400 border border-amber-500/30">
        <AlertTriangle className="w-3 h-3" />
        Unverified
      </span>
    );
  };

  const renderRecordsTable = (mode: 'search' | 'business' | 'personal' | 'verification' | 'duplicates' | 'consent') => (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-neutral-900 dark:text-white">
            {mode === 'business'
              ? 'Business Directory'
              : mode === 'personal'
              ? 'Personal Directory (Consent)'
              : mode === 'verification'
              ? 'Phone Number Verification'
              : mode === 'duplicates'
              ? 'Duplicate Number Detection'
              : mode === 'consent'
              ? 'Consent & Privacy Management'
              : 'Global Location-Based Search'}
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            {mode === 'personal' || mode === 'consent'
              ? 'Logically separated personal records requiring explicit opt-in consent.'
              : 'Filter verified location-based phone numbers by country, city, category, and source.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {mode === 'verification' && (
            <button
              type="button"
              onClick={() => void handleVerifyBatch()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Run Batch Verify
            </button>
          )}
          {mode === 'duplicates' && (
            <>
              <button
                type="button"
                onClick={() => void handleDeduplicate(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <Search className="w-3.5 h-3.5" />
                Scan Duplicates
              </button>
              <button
                type="button"
                onClick={() => void handleDeduplicate(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove Duplicates
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              setAddType(mode === 'personal' || mode === 'consent' ? 'personal' : 'business');
              setShowAddModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Record
          </button>
          {mode !== 'personal' && mode !== 'consent' && (
            <button
              type="button"
              onClick={() => setShowCollectModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Find Live Numbers
            </button>
          )}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/70">
        <div className="lg:col-span-2 relative">
          <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-2.5" />
          <input
            type="text"
            value={filterQ}
            onChange={(e) => setFilterQ(e.target.value)}
            placeholder="Search name, phone, address, category..."
            className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
          />
        </div>
        <select
          value={filterCountry}
          onChange={(e) => setFilterCountry(e.target.value)}
          className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
        >
          <option value="all">All Countries (34 ISO)</option>
          {countries.map((c) => (
            <option key={c.iso2} value={c.iso2}>
              {c.name} ({c.dialCode})
            </option>
          ))}
        </select>
        <input
          type="text"
          value={filterCity}
          onChange={(e) => setFilterCity(e.target.value)}
          placeholder="City / Area (e.g. Dhaka)"
          className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
        />
        <select
          value={filterCategory}
          onChange={(e) => setFilterCategory(e.target.value)}
          className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
        >
          <option value="all">All Categories</option>
          {QUICK_CATEGORIES.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void loadRecords({ page: 1 })}
            className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
          >
            <Search className="w-3.5 h-3.5" />
            Filter
          </button>
          {mode === 'search' && (filterCity.trim() || filterCountry !== 'all') && (
            <button
              type="button"
              disabled={isCollecting}
              onClick={() =>
                void handleRunCollection({
                  countryIso: filterCountry !== 'all' ? filterCountry : 'US',
                  city: filterCity.trim(),
                  category: filterCategory !== 'all' ? filterCategory : 'Restaurants',
                })
              }
              title="Fetch live phone numbers for this location right now"
              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-60"
            >
              Live
            </button>
          )}
        </div>
      </div>

      {/* Extra Sub-Filters & Bulk Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={filterSource}
            onChange={(e) => setFilterSource(e.target.value)}
            className="px-2 py-1 rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-800 dark:text-neutral-200 text-[11px]"
          >
            <option value="all">All Sources</option>
            {sources.filter((s) => s.connected).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            value={filterVerification}
            onChange={(e) => setFilterVerification(e.target.value)}
            className="px-2 py-1 rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-800 dark:text-neutral-200 text-[11px]"
          >
            <option value="all">All Verification</option>
            <option value="format_valid">Format Valid</option>
            <option value="verified">Verified</option>
            <option value="unverified">Unverified</option>
            <option value="invalid">Invalid</option>
          </select>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-neutral-600 dark:text-neutral-400 cursor-pointer">
            <input
              type="checkbox"
              checked={filterHasPhone}
              onChange={(e) => setFilterHasPhone(e.target.checked)}
              className="accent-sky-500"
            />
            Phone numbers only
          </label>
          <BatchSizeSelector
            value={batchSize}
            onChange={(next) => {
              setBatchSize(next);
              setRecordsPage(1);
            }}
            label="Batch"
            compact
          />
          <span className="text-[11px] text-neutral-500 font-mono">{recordsTotal} record(s)</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedRecords.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => pushToCrm(selectedRecords)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold"
              >
                <UserPlus className="w-3 h-3" />
                Add {selectedRecords.length} to CRM
              </button>
              {onSendContactsToBroadcast && (
                <button
                  type="button"
                  onClick={() => pushToBroadcast(selectedRecords)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold"
                >
                  <Send className="w-3 h-3" />
                  Broadcast ({selectedRecords.length})
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 overflow-x-auto bg-white dark:bg-neutral-950/60">
        <table className="w-full text-left border-collapse min-w-[820px]">
          <thead>
            <tr className="border-b border-neutral-200 dark:border-neutral-800 text-[11px] uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
              <th className="py-2.5 px-3 w-8">
                <input
                  type="checkbox"
                  checked={records.length > 0 && selectedIds.length === records.length}
                  onChange={(e) => setSelectedIds(e.target.checked ? records.map((r) => r.id) : [])}
                  className="accent-sky-500"
                />
              </th>
              <th className="py-2.5 px-3">Business / Name</th>
              <th className="py-2.5 px-3">Phone Number</th>
              <th className="py-2.5 px-3">Location</th>
              <th className="py-2.5 px-3">Category</th>
              <th className="py-2.5 px-3">Status</th>
              <th className="py-2.5 px-3">Source</th>
              <th className="py-2.5 px-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800/80 text-xs">
            {loadingRecords ? (
              <tr>
                <td colSpan={8} className="py-10 text-center text-neutral-500">
                  Loading directory records...
                </td>
              </tr>
            ) : records.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-10 text-center space-y-2">
                  <div className="text-neutral-500 dark:text-neutral-400">
                    No directory records found for this filter yet.
                  </div>
                  {mode !== 'personal' && mode !== 'consent' && (
                    <button
                      type="button"
                      onClick={() => setShowCollectModal(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Run Live Location Collection
                    </button>
                  )}
                </td>
              </tr>
            ) : (
              records.map((r) => (
                <tr key={r.id} className="hover:bg-neutral-50 dark:hover:bg-neutral-900/60">
                  <td className="py-2.5 px-3">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(r.id)}
                      onChange={(e) =>
                        setSelectedIds((prev) =>
                          e.target.checked ? [...prev, r.id] : prev.filter((id) => id !== r.id)
                        )
                      }
                      className="accent-sky-500"
                    />
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-semibold text-neutral-900 dark:text-white">{r.name}</div>
                    <div className="text-[11px] text-neutral-500 truncate max-w-[210px]">{r.address}</div>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="flex items-center gap-1.5 font-mono text-sky-600 dark:text-sky-400 font-semibold">
                      <span>{r.phoneE164 || r.phoneRaw}</span>
                      <button
                        type="button"
                        onClick={() => copyPhone(r.id, r.phoneE164 || r.phoneRaw)}
                        className="text-neutral-400 hover:text-white"
                        title="Copy phone"
                      >
                        {copiedId === r.id ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      </button>
                    </div>
                    {r.isDuplicate && (
                      <span className="text-[10px] text-amber-400 font-semibold">Duplicate phone</span>
                    )}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="text-neutral-800 dark:text-neutral-200">{r.city}</div>
                    <div className="text-[11px] text-neutral-500">
                      {r.countryName} ({r.countryIso})
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-neutral-700 dark:text-neutral-300">{r.category}</td>
                  <td className="py-2.5 px-3">
                    <div className="space-y-1">
                      {renderVerificationBadge(r.verificationStatus)}
                      {(mode === 'personal' || mode === 'consent') && (
                        <button
                          type="button"
                          onClick={() => void handleToggleConsent(r)}
                          className={`block text-[10px] font-semibold underline ${
                            r.consentConfirmed ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {r.consentConfirmed ? 'Consent Active (Revoke)' : 'Consent Revoked (Restore)'}
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="text-[11px] text-neutral-700 dark:text-neutral-300">{r.sourceLabel}</div>
                    {r.cacheExpiresAt && (
                      <div className="text-[10px] text-neutral-500">TTL: {r.cacheExpiresAt.slice(0, 10)}</div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => pushToCrm([r])}
                        title="Add to CRM"
                        className="p-1.5 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800 text-emerald-500"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                      </button>
                      {onStartChatAndNavigate && (
                        <button
                          type="button"
                          onClick={() =>
                            void onStartChatAndNavigate({
                              target: r.phoneE164 || r.phoneRaw,
                              name: r.name,
                              platform: 'whatsapp',
                            })
                          }
                          title="Start Chat"
                          className="p-1.5 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800 text-sky-400"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDeleteRecord(r.id)}
                        title="Delete"
                        className="p-1.5 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800 text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Top Module Banner (Matches screenshot) */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950/90 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-full bg-sky-600/20 border border-sky-500/40 flex items-center justify-center shrink-0">
            <Globe className="w-5 h-5 text-sky-400" />
          </div>
          <div>
            <h1 className="text-sm sm:text-base font-bold text-neutral-900 dark:text-white leading-tight">
              Global Phone Directory &amp; Data Aggregation Platform
            </h1>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
              {kpis ? kpis.businessRecords : 0} business records · {kpis ? kpis.isoCountriesCatalog : 34} ISO 3166 countries ·{' '}
              {kpis ? kpis.connectedSources : 3} connected sources
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-xs font-semibold text-neutral-800 dark:text-neutral-200"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingOverview ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setShowCollectModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            Run Collection
          </button>
        </div>
      </div>

      {statusBanner && (
        <div
          className={`px-3.5 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            statusBanner.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : statusBanner.type === 'error'
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
              : 'bg-sky-500/10 border-sky-500/30 text-sky-700 dark:text-sky-300'
          }`}
        >
          <span>{statusBanner.text}</span>
          <button type="button" onClick={() => setStatusBanner(null)} className="underline font-semibold shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* Main Split Layout: Sub-Navigation + Active Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-[230px_1fr] gap-4 items-start">
        {/* Sub-Sidebar */}
        <aside className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950/90 p-2.5 space-y-3.5 max-h-[760px] overflow-y-auto">
          {NAV_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1">
              <div className="px-2.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                {group.title}
              </div>
              {group.items.map((item) => {
                const isActive = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveView(item.id)}
                    className={`w-full text-left flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                      isActive
                        ? 'bg-sky-600/20 text-sky-600 dark:text-sky-300 border border-sky-500/30 font-semibold'
                        : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-900 dark:hover:text-white border border-transparent'
                    }`}
                  >
                    <item.icon className="w-3.5 h-3.5 shrink-0 opacity-80" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </aside>

        {/* Active Panel Content */}
        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950/90 p-4 sm:p-5 min-w-0">
          {activeView === 'dashboard' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg sm:text-xl font-bold text-neutral-900 dark:text-white">
                    Global Directory Dashboard
                  </h2>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                    Live coverage, authorized provider telemetry, verification breakdown, and geographical distribution.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveView('search')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <Search className="w-3.5 h-3.5" />
                    Find by Location
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCollectModal(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Run Collection
                  </button>
                </div>
              </div>

              {/* 4×2 KPI Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                {[
                  {
                    label: 'Business Records',
                    value: kpis?.businessRecords ?? 0,
                    sub: `${kpis?.businessPhones ?? 0} phone numbers`,
                    onClick: () => setActiveView('business'),
                  },
                  {
                    label: 'Personal Records (Consent)',
                    value: kpis?.personalRecords ?? 0,
                    sub: 'Logically separated',
                    onClick: () => setActiveView('personal'),
                  },
                  {
                    label: 'Verified / Format Valid',
                    value: kpis?.verifiedValid ?? 0,
                    sub: `${kpis?.unverified ?? 0} unverified`,
                    onClick: () => setActiveView('verification'),
                  },
                  {
                    label: 'Countries Covered',
                    value: kpis?.countriesCovered ?? 0,
                    sub: `${kpis?.citiesCovered ?? 0} cities · ${kpis?.isoCountriesCatalog ?? 34} ISO`,
                    onClick: () => setActiveView('countries'),
                  },
                  {
                    label: 'Connected Sources',
                    value: `${kpis?.connectedSources ?? 0}/${kpis?.totalSources ?? 13}`,
                    sub: 'Authorized providers',
                    onClick: () => setActiveView('sources'),
                  },
                  {
                    label: 'API Requests',
                    value: kpis?.apiRequestsTotal ?? 0,
                    sub: `${kpis?.apiRequestsOk ?? 0} ok · ${kpis?.apiRequestsFailed ?? 0} failed`,
                    onClick: () => setActiveView('history'),
                  },
                  {
                    label: 'Flagged Duplicates',
                    value: kpis?.flaggedDuplicates ?? 0,
                    sub: 'Pending manual review',
                    onClick: () => setActiveView('duplicates'),
                  },
                  {
                    label: 'New Records Today',
                    value: kpis?.newRecordsToday ?? 0,
                    sub: `Updated ${kpis?.updatedDate ?? new Date().toISOString().slice(0, 10)}`,
                    onClick: () => setActiveView('search'),
                  },
                ].map((card) => (
                  <button
                    key={card.label}
                    type="button"
                    onClick={card.onClick}
                    className="text-left p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/50 hover:border-sky-500/40 transition-colors"
                  >
                    <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">{card.label}</div>
                    <div className="text-2xl font-bold text-neutral-900 dark:text-white mt-1.5 font-mono">
                      {card.value}
                    </div>
                    <div className="text-[11px] text-neutral-500 mt-1">{card.sub}</div>
                  </button>
                ))}
              </div>

              {/* 2 Charts */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-900/40">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-bold text-neutral-900 dark:text-white">14-Day Collection Activity</h3>
                    <span className="text-[11px] text-neutral-500">Collected · Duplicates · Failed</span>
                  </div>
                  <div className="h-[230px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={overview?.activity14d || []}>
                        <defs>
                          <linearGradient id="dirCollectedGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#0284c7" stopOpacity={0.45} />
                            <stop offset="95%" stopColor="#0284c7" stopOpacity={0.02} />
                          </linearGradient>
                          <linearGradient id="dirDupGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#f97316" stopOpacity={0.35} />
                            <stop offset="95%" stopColor="#f97316" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" />
                        <XAxis
                          dataKey="date"
                          tickFormatter={formatShortDate}
                          stroke="#737373"
                          tick={{ fontSize: 10 }}
                        />
                        <YAxis stroke="#737373" tick={{ fontSize: 10 }} allowDecimals={false} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0a0a0a',
                            border: '1px solid #262626',
                            borderRadius: '8px',
                            fontSize: '12px',
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey="collected"
                          name="Collected"
                          stroke="#0ea5e9"
                          strokeWidth={2}
                          fill="url(#dirCollectedGrad)"
                        />
                        <Area
                          type="monotone"
                          dataKey="duplicates"
                          name="Duplicates"
                          stroke="#f97316"
                          strokeWidth={2}
                          fill="url(#dirDupGrad)"
                        />
                        <Area
                          type="monotone"
                          dataKey="failed"
                          name="Failed"
                          stroke="#ef4444"
                          strokeWidth={1.5}
                          fillOpacity={0}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-900/40">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-bold text-neutral-900 dark:text-white">Top Countries &amp; Categories</h3>
                    <span className="text-[11px] text-neutral-500">
                      {kpis?.countriesCovered ?? 0} countries active
                    </span>
                  </div>
                  <div className="h-[230px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={categoryChartData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" />
                        <XAxis dataKey="name" stroke="#737373" tick={{ fontSize: 10 }} />
                        <YAxis stroke="#737373" tick={{ fontSize: 10 }} allowDecimals={false} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0a0a0a',
                            border: '1px solid #262626',
                            borderRadius: '8px',
                            fontSize: '12px',
                          }}
                        />
                        <Bar dataKey="count" name="Records" fill="#0284c7" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Quick Location Finder Callout */}
              <div className="p-4 rounded-xl border border-sky-500/30 bg-sky-500/5 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-sky-400" />
                    Quick Location-Based Phone Lookup
                  </div>
                  <p className="text-xs text-neutral-600 dark:text-neutral-400">
                    Live OpenStreetMap directory works immediately (no key required).{' '}
                    {overview?.hasGoogleMapsKey
                      ? 'Google Places API (New) is also active with 30-day caching.'
                      : 'Add GOOGLE_MAPS_API_KEY in .env or Integrations to also enable Google Places API (New).'}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSyncCrm()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <Database className="w-3.5 h-3.5" />
                    Sync CRM
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCollectModal(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Collect by City &amp; Country
                  </button>
                </div>
              </div>
            </div>
          )}

          {(activeView === 'search' ||
            activeView === 'business' ||
            activeView === 'personal' ||
            activeView === 'verification' ||
            activeView === 'duplicates' ||
            activeView === 'consent') && (
            <div className="space-y-4">
              {activeView === 'consent' && (
                <div className="p-3.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Personal records are logically separated and require explicit opt-in consent. Google Places business records expire after{' '}
                    <strong>{overview?.settings.googleCacheTtlDays ?? 30} days</strong> per{' '}
                    <a
                      href="https://cloud.google.com/maps-platform/terms?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline font-semibold"
                    >
                      Google Maps Platform Terms
                    </a>
                    .
                  </span>
                  {canManageAdmin && (
                    <button
                      type="button"
                      onClick={() => void handlePurgeExpired()}
                      className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white font-semibold"
                    >
                      Purge Expired ({kpis?.expiredGoogleCache ?? 0})
                    </button>
                  )}
                </div>
              )}
              {renderRecordsTable(activeView)}
            </div>
          )}

          {activeView === 'countries' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-neutral-900 dark:text-white">
                    Country Management (34 ISO 3166)
                  </h2>
                  <p className="text-xs text-neutral-500">
                    Click any city chip to collect live location-based phone numbers directly for that country.
                  </p>
                </div>
                <input
                  type="text"
                  value={countrySearch}
                  onChange={(e) => setCountrySearch(e.target.value)}
                  placeholder="Filter countries or dial code..."
                  className="px-3 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {filteredCountries.map((c) => (
                  <div
                    key={c.iso2}
                    className="p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 space-y-2.5"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-bold text-sm text-neutral-900 dark:text-white">
                          {c.name}{' '}
                          <span className="text-[11px] font-mono text-sky-500 ml-1">{c.iso2}</span>
                        </div>
                        <div className="text-[11px] text-neutral-500">
                          {c.region} · Dial {c.dialCode}
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-400 text-[11px] font-mono font-semibold">
                        {countryCountMap.get(c.iso2) || 0}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {c.sampleCities.slice(0, 4).map((city) => (
                        <button
                          key={city}
                          type="button"
                          onClick={() => {
                            setCollectCountry(c.iso2);
                            setCollectCity(city);
                            setShowCollectModal(true);
                          }}
                          className="px-2 py-0.5 rounded text-[10px] border border-neutral-300 dark:border-neutral-700 hover:border-sky-500 text-neutral-700 dark:text-neutral-300 hover:text-sky-400"
                        >
                          + {city}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeView === 'locations' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-bold text-neutral-900 dark:text-white">Location Management</h2>
                <p className="text-xs text-neutral-500">
                  Save target cities, districts, and business categories for 1-click phone directory collection.
                </p>
              </div>
              <form
                onSubmit={(e) => void handleAddLocation(e)}
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60"
              >
                <select
                  value={locCountry}
                  onChange={(e) => setLocCountry(e.target.value)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                >
                  {countries.map((c) => (
                    <option key={c.iso2} value={c.iso2}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <input
                  required
                  type="text"
                  value={locCity}
                  onChange={(e) => setLocCity(e.target.value)}
                  placeholder="City (e.g. Dhaka, Dubai)"
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
                <input
                  type="text"
                  value={locDistrict}
                  onChange={(e) => setLocDistrict(e.target.value)}
                  placeholder="Area / District (optional)"
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
                <select
                  value={locCategory}
                  onChange={(e) => setLocCategory(e.target.value)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                >
                  {QUICK_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={500}
                  max={50000}
                  value={locRadius}
                  onChange={(e) => setLocRadius(Number(e.target.value))}
                  placeholder="Radius (m)"
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                >
                  Save Location
                </button>
              </form>

              <div className="space-y-2">
                {locations.length === 0 ? (
                  <div className="py-8 text-center text-xs text-neutral-500 border border-dashed border-neutral-700 rounded-xl">
                    No saved target locations yet. Add a city &amp; category above to start.
                  </div>
                ) : (
                  locations.map((loc) => (
                    <div
                      key={loc.id}
                      className="p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div>
                        <div className="font-semibold text-sm text-neutral-900 dark:text-white">
                          {loc.city}
                          {loc.district ? `, ${loc.district}` : ''} · {loc.countryName} ({loc.countryIso})
                        </div>
                        <div className="text-[11px] text-neutral-500">
                          Category: {loc.category} · Radius: {loc.radiusMeters}m · Last collected: {loc.lastRecordCount} record(s)
                          {loc.lastCollectedAt ? ` (${loc.lastCollectedAt.slice(0, 10)})` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isCollecting}
                          onClick={() =>
                            void handleRunCollection({
                              countryIso: loc.countryIso,
                              city: loc.district ? `${loc.district} ${loc.city}` : loc.city,
                              category: loc.category,
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold disabled:opacity-60"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          Collect Now
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteLocation(loc.id)}
                          className="p-1.5 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800 text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {(activeView === 'sources' || activeView === 'integrations') && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-bold text-neutral-900 dark:text-white">
                  {activeView === 'integrations' ? 'API Integrations' : 'Data Source Management'}
                </h2>
                <p className="text-xs text-neutral-500">
                  Authorized data sources and live provider telemetry. OpenStreetMap runs live with zero key required; Google Places API (New) uses your server-side GOOGLE_MAPS_API_KEY.
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {sources.map((src) => (
                  <div
                    key={src.id}
                    className="p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-sm text-neutral-900 dark:text-white">{src.name}</div>
                        <div className="text-[11px] text-neutral-500 mt-0.5">{src.description}</div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                          src.connected
                            ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                            : 'bg-neutral-500/15 text-neutral-400 border border-neutral-500/30'
                        }`}
                      >
                        {src.connected ? 'Connected' : src.requiresKey ? 'Key Required' : 'Standby'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-neutral-500">
                      <span>{src.statusNote}</span>
                      <span className="font-mono">
                        {src.requestsOk} ok / {src.requestsFailed} failed
                      </span>
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      {src.docsUrl ? (
                        <a
                          href={src.docsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] text-sky-400 hover:underline"
                        >
                          Provider docs
                        </a>
                      ) : (
                        <span />
                      )}
                      {src.connected && canManageAdmin && (
                        <button
                          type="button"
                          onClick={() => void handleToggleSource(src)}
                          className="text-[11px] font-semibold text-neutral-300 hover:text-white underline"
                        >
                          {src.enabled ? 'Disable' : 'Enable'}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeView === 'automation' && (
            <div className="space-y-4">
              <h2 className="text-lg font-bold text-neutral-900 dark:text-white">Automated Data Collection</h2>
              <p className="text-xs text-neutral-500">
                Configure collection defaults, trigger instant CRM contact sync, or enforce cache TTL hygiene.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 space-y-3">
                  <div className="font-semibold text-sm text-neutral-900 dark:text-white">Instant Sync &amp; Cleanup</div>
                  <button
                    type="button"
                    onClick={() => void handleSyncCrm()}
                    className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                  >
                    <Database className="w-4 h-4" />
                    Sync TelePulse CRM Contacts
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleVerifyBatch()}
                    className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    Validate All Phone Formats (E.164)
                  </button>
                  {canManageAdmin && (
                    <button
                      type="button"
                      onClick={() => void handlePurgeExpired()}
                      className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-amber-500/40 text-amber-400 hover:bg-amber-500/10 text-xs font-semibold"
                    >
                      <Clock className="w-4 h-4" />
                      Purge Expired Google Places Cache ({kpis?.expiredGoogleCache ?? 0})
                    </button>
                  )}
                </div>

                {settingsDraft && (
                  <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 space-y-3 text-xs">
                    <div className="font-semibold text-sm text-neutral-900 dark:text-white">Policy Defaults</div>
                    <label className="flex items-center justify-between gap-2">
                      <span>Deduplicate on collect</span>
                      <input
                        type="checkbox"
                        checked={settingsDraft.deduplicateOnCollect}
                        onChange={(e) =>
                          setSettingsDraft({ ...settingsDraft, deduplicateOnCollect: e.target.checked })
                        }
                        className="accent-sky-500"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2">
                      <span>Require phone number on listings</span>
                      <input
                        type="checkbox"
                        checked={settingsDraft.requirePhoneNumber}
                        onChange={(e) =>
                          setSettingsDraft({ ...settingsDraft, requirePhoneNumber: e.target.checked })
                        }
                        className="accent-sky-500"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2">
                      <span>Require consent for personal records</span>
                      <input
                        type="checkbox"
                        checked={settingsDraft.requireConsentForPersonal}
                        onChange={(e) =>
                          setSettingsDraft({ ...settingsDraft, requireConsentForPersonal: e.target.checked })
                        }
                        className="accent-sky-500"
                      />
                    </label>
                    {canManageAdmin && (
                      <button
                        type="button"
                        onClick={() => void handleSaveSettings()}
                        className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold"
                      >
                        Save Preferences
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeView === 'history' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-bold text-neutral-900 dark:text-white">Collection History</h2>
                  <p className="text-xs text-neutral-500">Audit log of all live directory extraction runs.</p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadHistory()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-800 dark:text-neutral-200"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh
                </button>
              </div>
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse min-w-[720px]">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-neutral-800 text-[11px] uppercase text-neutral-500">
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Location</th>
                      <th className="py-2.5 px-3">Category</th>
                      <th className="py-2.5 px-3">Source</th>
                      <th className="py-2.5 px-3">Added / Dup / Fail</th>
                      <th className="py-2.5 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800/80">
                    {history.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-neutral-500">
                          No collection runs yet.
                        </td>
                      </tr>
                    ) : (
                      history.map((run) => (
                        <tr key={run.id}>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-neutral-400">
                            {run.startedAt.replace('T', ' ').slice(0, 19)}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-neutral-900 dark:text-white">
                            {run.location} ({run.countryIso})
                          </td>
                          <td className="py-2.5 px-3">{run.category}</td>
                          <td className="py-2.5 px-3 text-[11px] text-neutral-400">{run.sourceLabel || run.sourceId}</td>
                          <td className="py-2.5 px-3 font-mono">
                            <span className="text-emerald-400">{run.addedCount}</span> /{' '}
                            <span className="text-amber-400">{run.duplicateCount}</span> /{' '}
                            <span className="text-rose-400">{run.failedCount}</span>
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                                run.status === 'completed'
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : run.status === 'partial'
                                  ? 'bg-amber-500/15 text-amber-400'
                                  : 'bg-rose-500/15 text-rose-400'
                              }`}
                            >
                              {run.status}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeView === 'import' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-bold text-neutral-900 dark:text-white">Data Import (.csv, .xlsx, .json)</h2>
                <p className="text-xs text-neutral-500">
                  Columns detected automatically: Name/Company, Phone/Mobile, City, Country, Category, Address, Email, Website.
                </p>
              </div>
              <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <select
                    value={importType}
                    onChange={(e) => setImportType(e.target.value as 'business' | 'personal')}
                    className="px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                  >
                    <option value="business">Business Directory</option>
                    <option value="personal">Personal Directory (Consent Required)</option>
                  </select>
                  <select
                    value={importCountry}
                    onChange={(e) => setImportCountry(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                  >
                    {countries.map((c) => (
                      <option key={c.iso2} value={c.iso2}>
                        Default: {c.name} ({c.dialCode})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-500/40 text-sky-400 hover:bg-sky-500/10 font-semibold"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {importFileName || 'Choose File'}
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.xlsx,.xls,.json"
                    onChange={handleFileSelected}
                    className="hidden"
                  />
                </div>
                {importType === 'personal' && (
                  <div className="space-y-2 text-xs">
                    <label className="flex items-center gap-2 text-amber-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={importConsent}
                        onChange={(e) => setImportConsent(e.target.checked)}
                        className="accent-sky-500"
                      />
                      I confirm every personal phone number in this file has documented opt-in consent.
                    </label>
                    <input
                      type="text"
                      value={importConsentSource}
                      onChange={(e) => setImportConsentSource(e.target.value)}
                      placeholder="Consent source (e.g., Web Opt-In Form Export)"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                    />
                  </div>
                )}
                {importRows.length > 0 && (
                  <div className="flex items-center justify-between pt-2">
                    <span className="text-xs text-emerald-400 font-semibold">
                      Ready to import {importRows.length} row(s) from {importFileName}
                    </span>
                    <button
                      type="button"
                      disabled={isImporting}
                      onClick={() => void handleSubmitImport()}
                      className="px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold disabled:opacity-60"
                    >
                      {isImporting ? 'Importing...' : 'Import Into Directory'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {(activeView === 'excel_export' || activeView === 'csv_export') && (
            <div className="space-y-4">
              <h2 className="text-lg font-bold text-neutral-900 dark:text-white">
                {activeView === 'excel_export' ? 'Excel Export (.xlsx)' : 'CSV Export (.csv)'}
              </h2>
              <p className="text-xs text-neutral-500">
                Download filtered directory records with E.164 phone numbers, location metadata, and source tracking. CSV output includes formula-injection protection.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 text-xs">
                <select
                  value={exportScope}
                  onChange={(e) => setExportScope(e.target.value as any)}
                  className="px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                >
                  <option value="all">All Records</option>
                  <option value="business">Business Directory Only</option>
                  <option value="personal">Personal Directory (Consent)</option>
                  <option value="verified">Format Valid / Verified Only</option>
                </select>
                <select
                  value={exportCountry}
                  onChange={(e) => setExportCountry(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                >
                  <option value="all">All Countries</option>
                  {countries.map((c) => (
                    <option key={c.iso2} value={c.iso2}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void handleExport(activeView === 'excel_export' ? 'xlsx' : 'csv')}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold"
                >
                  <Download className="w-4 h-4" />
                  Download {activeView === 'excel_export' ? 'Excel' : 'CSV'}
                </button>
              </div>
            </div>
          )}

          {activeView === 'quality_reports' && (
            <div className="space-y-4">
              <h2 className="text-lg font-bold text-neutral-900 dark:text-white">Data Quality Reports</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  {
                    label: 'Total Directory Records',
                    value: (kpis?.businessRecords ?? 0) + (kpis?.personalRecords ?? 0),
                  },
                  {
                    label: 'Format Valid Rate',
                    value:
                      (kpis?.businessRecords ?? 0) + (kpis?.personalRecords ?? 0) > 0
                        ? `${Math.round(
                            ((kpis?.verifiedValid ?? 0) /
                              ((kpis?.businessRecords ?? 0) + (kpis?.personalRecords ?? 0))) *
                              100
                          )}%`
                        : '0%',
                  },
                  { label: 'Duplicate Rate', value: `${kpis?.flaggedDuplicates ?? 0} flagged` },
                  { label: 'Invalid Phone Format', value: kpis?.invalid ?? 0 },
                ].map((m) => (
                  <div
                    key={m.label}
                    className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40"
                  >
                    <div className="text-[11px] text-neutral-500">{m.label}</div>
                    <div className="text-xl font-bold font-mono text-neutral-900 dark:text-white mt-1">{m.value}</div>
                  </div>
                ))}
              </div>
              <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 text-xs space-y-2">
                <div className="font-semibold text-neutral-900 dark:text-white">Top Countries Breakdown</div>
                {(overview?.topCountries || []).length === 0 ? (
                  <div className="text-neutral-500">No country data yet. Run a collection first.</div>
                ) : (
                  (overview?.topCountries || []).map((c) => (
                    <div key={c.iso2} className="flex items-center justify-between py-1 border-b border-neutral-800/40 last:border-0">
                      <span>
                        {c.name} ({c.iso2})
                      </span>
                      <span className="font-mono text-sky-400">
                        {c.count} records · {c.withPhone} phones
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {activeView === 'api_access' && (
            <div className="space-y-4">
              <h2 className="text-lg font-bold text-neutral-900 dark:text-white">API Access Management</h2>
              <p className="text-xs text-neutral-500">
                All Global Phone Directory endpoints enforce server-side authentication and atomic persistence.
              </p>
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-neutral-800 text-[11px] uppercase text-neutral-500">
                      <th className="py-2 px-3">Method</th>
                      <th className="py-2 px-3">Endpoint</th>
                      <th className="py-2 px-3">Auth</th>
                      <th className="py-2 px-3">Purpose</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-800/60 font-mono text-[11px]">
                    {[
                      ['GET', '/api/directory/overview', 'Operations', 'KPI dashboard, 14-day metrics, sources, 34 ISO countries'],
                      ['GET', '/api/directory/records', 'Operations', 'Filter records by country, city, category, source, status'],
                      ['POST', '/api/directory/collect', 'Operations', 'Live OSM Overpass/Nominatim & Google Places (New) search'],
                      ['POST', '/api/directory/records', 'Operations', 'Create business or consented personal record'],
                      ['POST', '/api/directory/import', 'Operations', 'Bulk CSV/Excel/JSON import with dedupe'],
                      ['POST', '/api/directory/sync-crm', 'Operations', 'Import phone contacts from TelePulse CRM'],
                      ['POST', '/api/directory/verify-batch', 'Operations', 'E.164 country dial code format verification'],
                      ['POST', '/api/directory/deduplicate', 'Operations', 'Flag or remove duplicate normalized phone numbers'],
                      ['POST', '/api/directory/purge-expired', 'Operator', 'Purge Google Places records past 30-day cache TTL'],
                    ].map(([m, ep, auth, desc]) => (
                      <tr key={ep}>
                        <td className="py-2 px-3 text-sky-400 font-bold">{m}</td>
                        <td className="py-2 px-3 text-neutral-200">{ep}</td>
                        <td className="py-2 px-3 text-emerald-400">{auth}</td>
                        <td className="py-2 px-3 font-sans text-neutral-400">{desc}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeView === 'roles' && (
            <div className="space-y-4">
              <h2 className="text-lg font-bold text-neutral-900 dark:text-white">User &amp; Role Management</h2>
              <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 text-xs space-y-2">
                <div>
                  Signed in as: <strong className="text-white">{currentUser.email || currentUser.name}</strong>
                </div>
                <div>
                  Role: <strong className="text-sky-400 uppercase">{currentUser.role}</strong> · Operational Scope:{' '}
                  <strong className="text-emerald-400">{operationalAccess}</strong>
                </div>
                <div className="pt-2 text-neutral-400">
                  Operators &amp; Admins can search, collect, verify, deduplicate, import, and export records. System settings, source toggles, and expired Google cache purging require Operator / Admin access.
                </div>
              </div>
            </div>
          )}

          {activeView === 'settings' && settingsDraft && (
            <div className="space-y-4">
              <h2 className="text-lg font-bold text-neutral-900 dark:text-white">System Settings</h2>
              <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 space-y-3 max-w-xl text-xs">
                <label className="block space-y-1">
                  <span className="text-neutral-400">Default Country</span>
                  <select
                    value={settingsDraft.defaultCountryIso}
                    onChange={(e) => setSettingsDraft({ ...settingsDraft, defaultCountryIso: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                  >
                    {countries.map((c) => (
                      <option key={c.iso2} value={c.iso2}>
                        {c.name} ({c.dialCode})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-neutral-400">Google Places Cache TTL (1–30 days max)</span>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={settingsDraft.googleCacheTtlDays}
                    onChange={(e) =>
                      setSettingsDraft({
                        ...settingsDraft,
                        googleCacheTtlDays: Math.min(30, Math.max(1, Number(e.target.value) || 30)),
                      })
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                  />
                </label>
                <label className="flex items-center justify-between">
                  <span>Deduplicate automatically during collection</span>
                  <input
                    type="checkbox"
                    checked={settingsDraft.deduplicateOnCollect}
                    onChange={(e) =>
                      setSettingsDraft({ ...settingsDraft, deduplicateOnCollect: e.target.checked })
                    }
                    className="accent-sky-500"
                  />
                </label>
                <label className="flex items-center justify-between">
                  <span>Require phone number on collected records</span>
                  <input
                    type="checkbox"
                    checked={settingsDraft.requirePhoneNumber}
                    onChange={(e) =>
                      setSettingsDraft({ ...settingsDraft, requirePhoneNumber: e.target.checked })
                    }
                    className="accent-sky-500"
                  />
                </label>
                <label className="flex items-center justify-between">
                  <span>Require consent for personal directory records</span>
                  <input
                    type="checkbox"
                    checked={settingsDraft.requireConsentForPersonal}
                    onChange={(e) =>
                      setSettingsDraft({ ...settingsDraft, requireConsentForPersonal: e.target.checked })
                    }
                    className="accent-sky-500"
                  />
                </label>
                <button
                  type="button"
                  disabled={!canManageAdmin}
                  onClick={() => void handleSaveSettings()}
                  className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold disabled:opacity-50"
                >
                  Save Settings
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Run Collection Modal */}
      {showCollectModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl border border-neutral-700 bg-neutral-950 p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BookOpen className="w-5 h-5 text-sky-400" />
                <h3 className="text-base font-bold text-white">Find Location-Based Phone Numbers</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowCollectModal(false)}
                className="p-1 text-neutral-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-neutral-400">Country (34 ISO)</span>
                <select
                  value={collectCountry}
                  onChange={(e) => setCollectCountry(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-neutral-700 bg-neutral-900 text-white"
                >
                  {countries.map((c) => (
                    <option key={c.iso2} value={c.iso2}>
                      {c.name} ({c.dialCode})
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-neutral-400">City / Area / District</span>
                <input
                  type="text"
                  value={collectCity}
                  onChange={(e) => setCollectCity(e.target.value)}
                  placeholder="e.g. Dhaka, New York, London"
                  className="w-full px-2.5 py-2 rounded-lg border border-neutral-700 bg-neutral-900 text-white"
                />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="text-neutral-400">Business Category / Keyword</span>
                <input
                  type="text"
                  value={collectCategory}
                  onChange={(e) => setCollectCategory(e.target.value)}
                  placeholder="e.g. Restaurants, Hotels, Hospitals, Real Estate"
                  className="w-full px-2.5 py-2 rounded-lg border border-neutral-700 bg-neutral-900 text-white"
                />
                <div className="flex flex-wrap gap-1 pt-1">
                  {QUICK_CATEGORIES.slice(0, 7).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCollectCategory(cat)}
                      className={`px-2 py-0.5 rounded text-[10px] border ${
                        collectCategory === cat
                          ? 'bg-sky-600/30 border-sky-500 text-sky-300'
                          : 'border-neutral-700 text-neutral-400 hover:text-white'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </label>
              <label className="space-y-1">
                <span className="text-neutral-400">Data Source</span>
                <select
                  value={collectSourceMode}
                  onChange={(e) => setCollectSourceMode(e.target.value as any)}
                  className="w-full px-2.5 py-2 rounded-lg border border-neutral-700 bg-neutral-900 text-white"
                >
                  <option value="auto">Auto (Best Available Live Source)</option>
                  <option value="osm_open_directory">OpenStreetMap Live (Free, No Key)</option>
                  <option value="google_places_new" disabled={!overview?.hasGoogleMapsKey}>
                    Google Places API (New){overview?.hasGoogleMapsKey ? '' : ' — Key Required'}
                  </option>
                  <option value="both" disabled={!overview?.hasGoogleMapsKey}>
                    Both Sources Combined
                  </option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-neutral-400">Max Records</span>
                <input
                  type="number"
                  min={5}
                  max={100}
                  value={collectLimit}
                  onChange={(e) => setCollectLimit(Math.min(100, Math.max(5, Number(e.target.value) || 30)))}
                  className="w-full px-2.5 py-2 rounded-lg border border-neutral-700 bg-neutral-900 text-white"
                />
              </label>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCollectModal(false)}
                className="px-3.5 py-2 rounded-lg border border-neutral-700 text-xs font-semibold text-neutral-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isCollecting}
                onClick={() => void handleRunCollection()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold disabled:opacity-60"
              >
                <Activity className={`w-3.5 h-3.5 ${isCollecting ? 'animate-pulse' : ''}`} />
                {isCollecting ? 'Searching Live Directory...' : 'Start Live Collection'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Manual Record Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleAddRecord(e)}
            className="w-full max-w-md rounded-2xl border border-neutral-700 bg-neutral-950 p-5 space-y-3 shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Phone className="w-4 h-4 text-sky-400" />
                Add {addType === 'personal' ? 'Personal (Consent)' : 'Business'} Record
              </h3>
              <button type="button" onClick={() => setShowAddModal(false)} className="text-neutral-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              required
              type="text"
              value={addName}
              onChange={(e) => setAddName(e.target.value)}
              placeholder="Business or Contact Name"
              className="w-full px-3 py-2 rounded-lg border border-neutral-700 bg-neutral-900 text-white"
            />
            <input
              required
              type="text"
              value={addPhone}
              onChange={(e) => setAddPhone(e.target.value)}
              placeholder="Phone Number (e.g. +8801711000000)"
              className="w-full px-3 py-2 rounded-lg border border-neutral-700 bg-neutral-900 text-white"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={addCountry}
                onChange={(e) => setAddCountry(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-neutral-700 bg-neutral-900 text-white"
              >
                {countries.map((c) => (
                  <option key={c.iso2} value={c.iso2}>
                    {c.name} ({c.dialCode})
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={addCity}
                onChange={(e) => setAddCity(e.target.value)}
                placeholder="City"
                className="px-2.5 py-2 rounded-lg border border-neutral-700 bg-neutral-900 text-white"
              />
            </div>
            <input
              type="text"
              value={addCategory}
              onChange={(e) => setAddCategory(e.target.value)}
              placeholder="Category"
              className="w-full px-3 py-2 rounded-lg border border-neutral-700 bg-neutral-900 text-white"
            />
            <input
              type="text"
              value={addAddress}
              onChange={(e) => setAddAddress(e.target.value)}
              placeholder="Street Address"
              className="w-full px-3 py-2 rounded-lg border border-neutral-700 bg-neutral-900 text-white"
            />
            <input
              type="email"
              value={addEmail}
              onChange={(e) => setAddEmail(e.target.value)}
              placeholder="Email (optional)"
              className="w-full px-3 py-2 rounded-lg border border-neutral-700 bg-neutral-900 text-white"
            />
            {addType === 'personal' && (
              <>
                <label className="flex items-center gap-2 text-amber-300 cursor-pointer">
                  <input
                    required
                    type="checkbox"
                    checked={addConsent}
                    onChange={(e) => setAddConsent(e.target.checked)}
                    className="accent-sky-500"
                  />
                  Explicit opt-in consent confirmed
                </label>
                <input
                  type="text"
                  value={addConsentSource}
                  onChange={(e) => setAddConsentSource(e.target.value)}
                  placeholder="Consent source (e.g. Web Opt-In Form)"
                  className="w-full px-3 py-2 rounded-lg border border-neutral-700 bg-neutral-900 text-white"
                />
              </>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="px-3.5 py-2 rounded-lg border border-neutral-700 text-neutral-300"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold">
                Save Record
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
