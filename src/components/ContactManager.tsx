import React, { useState, useEffect, useMemo } from 'react';
import {
  Users,
  Search,
  Download,
  Upload,
  Plus,
  Trash2,
  Edit2,
  CheckCircle2,
  XCircle,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  Tag,
  Phone,
  Mail,
  Building,
  UserCheck,
  AlertTriangle,
  ArrowUpDown,
  MessageSquare,
  Send,
  Bot,
  User,
  Sparkles,
  PhoneCall,
  FolderPlus,
  Layers,
  Zap,
  Check,
  Copy,
  ExternalLink,
  ShieldAlert,
  AtSign,
  Loader2,
  X,
} from 'lucide-react';
import { ContactAvatar } from './ContactAvatar';
import {
  Contact,
  LeadStage,
  OptInStatus,
  UserAccount,
  GoogleContactsSync,
  ChatMessage,
  ContactGroup,
  TelegramLookupResult,
  TelethonQueuedTarget,
  AudienceList,
  ModeratorRoutingConfig,
  UserRole,
  MessagingPlatform,
  ChannelActiveStatus,
} from '../types';
import {
  COUNTRY_DIAL_CODES,
  batchFilterWithMTProto,
  exportToCSV,
  exportToExcel,
  getSavedDefaultCountryCode,
  normalizePhoneNumber,
  parseUploadedSpreadsheet,
  saveDefaultCountryCode,
} from '../services/telegramService';
import { translations, SupportedLanguage } from '../translations';
import { OMNICHANNEL_PLATFORMS, ContactPlatformStatus, getPlatformMeta } from './PlatformBadge';
import {
  canAssignContactsToTeam,
  canDeleteAllContacts,
  canUseIntegrationPlatform,
  getEffectiveAssignedPlatforms,
  getOperationalAccess,
} from '../utils/rbac';
import {
  DuplicateContactGroup,
  findDuplicateContactGroups,
  isContactChannelActive,
} from '../utils/customerIdentity';
import { DuplicateContactsModal } from './contacts/DuplicateContactsModal';

interface ContactManagerProps {
  contacts: Contact[];
  chats: Record<string, ChatMessage[]>;
  currentUser: UserAccount;
  allUsers: UserAccount[];
  googleSync: GoogleContactsSync;
  lang: SupportedLanguage;
  audienceLists?: AudienceList[];
  onSaveAudienceList?: (audience: AudienceList) => void;
  onAddContact: (contact: Omit<Contact, 'id' | 'createdAt'>) => void;
  onUpdateContact: (id: string, updates: Partial<Contact>) => void;
  onDeleteContact: (id: string) => void;
  onDeleteSelectedContacts?: (ids: string[]) => void;
  onDeleteAllContacts?: () => void;
  onDeduplicateContacts?: (
    groups: Array<{ keepId: string; removeIds: string[] }>
  ) => Promise<{ ok: boolean; removedCount: number; error?: string }>;
  onBulkOptContacts?: (optInStatus: 'explicit_opt_in' | 'opted_out', contactIds?: string[]) => void;
  onBulkAddContacts: (newContacts: Partial<Contact>[]) => void;
  onTriggerGoogleSync: () => void;
  onSendMessage: (contactId: string, text: string) => void;
  onSimulateCustomerReply: (contactId: string, text: string) => void;
  onNavigateToLiveChat?: (contactId?: string) => void;
  onCreateCampaign?: (campaignData: any) => void;
  moderatorRouting?: ModeratorRoutingConfig;
  onAssignModerator?: (contactId: string, moderatorId: string) => void;
  onRouteContactsToModerator?: (moderatorId: string, scope: 'all' | 'unassigned' | string[]) => number | void;
  onDistributeRoundRobin?: (scope: 'all' | 'unassigned', targetRoles?: UserRole[]) => number | void;
  onSendToTelethonEngine?: (targets: TelethonQueuedTarget[]) => void;
  onSendToBroadcast?: (selectedContacts: Contact[]) => void;
  onSendToCampaign?: (selectedContacts: Contact[]) => void;
  onScheduleUndo?: (item: {
    label: string;
    detail?: string;
    onUndo: () => void;
    onCommit: () => void;
  }) => void;
}

const DEFAULT_CONTACT_GROUPS: ContactGroup[] = [
  { id: 'grp_01', name: 'VIP Enterprise Clients', description: 'Priority accounts with high volume Telegram broadcasts', color: '#10b981', createdAt: '2026-03-01' },
  { id: 'grp_02', name: 'Bangladesh E-Commerce', description: 'Dhaka & Chittagong online stores for SMS tracking', color: '#3b82f6', createdAt: '2026-03-05' },
  { id: 'grp_03', name: 'Telegram Verified Active', description: 'Filter-verified numbers with active Telegram profiles', color: '#06b6d4', createdAt: '2026-03-10' },
  { id: 'grp_04', name: 'Wholesale B2B Buyers', description: 'Direct distributors and bulk shipment clients', color: '#8b5cf6', createdAt: '2026-03-12' },
];

const CONTACT_GROUPS_STORAGE_KEY = 'telepulse_contact_groups_v1';

export const ContactManager: React.FC<ContactManagerProps> = ({
  contacts,
  chats,
  currentUser,
  allUsers,
  googleSync,
  lang,
  audienceLists = [],
  onSaveAudienceList,
  onAddContact,
  onUpdateContact,
  onDeleteContact,
  onDeleteSelectedContacts,
  onDeleteAllContacts,
  onDeduplicateContacts,
  onBulkOptContacts,
  onBulkAddContacts,
  onTriggerGoogleSync,
  onNavigateToLiveChat,
  onCreateCampaign,
  moderatorRouting,
  onAssignModerator,
  onRouteContactsToModerator,
  onDistributeRoundRobin,
  onSendToTelethonEngine,
  onSendToBroadcast,
  onSendToCampaign,
  onScheduleUndo,
}) => {
  const t = translations.en;
  const canAssignContacts = canAssignContactsToTeam(currentUser);
  const canDeleteAll = canDeleteAllContacts(currentUser);
  const operationalAccess = getOperationalAccess(currentUser);
  const allowedPlatforms = useMemo(() => getEffectiveAssignedPlatforms(currentUser), [currentUser]);
  const canUseTelegram = currentUser.role !== 'editor' || canUseIntegrationPlatform(currentUser, 'telegram');
  const assignableUsers = allUsers.filter((u) => u.status !== 'suspended');
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>([]);
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);
  const [bulkGroupTarget, setBulkGroupTarget] = useState<string>('');
  const [bulkUserActionId, setBulkUserActionId] = useState<string>('');
  const [bulkTargetModId, setBulkTargetModId] = useState<string>(
    moderatorRouting?.defaultModeratorId || assignableUsers[0]?.id || ''
  );
  const [distributionRoles, setDistributionRoles] = useState<UserRole[]>(
    moderatorRouting?.targetRoles && moderatorRouting.targetRoles.length > 0
      ? moderatorRouting.targetRoles
      : ['member', 'moderator', 'editor', 'admin']
  );
  const [isDeleteAllModalOpen, setIsDeleteAllModalOpen] = useState(false);
  const [isDuplicatesModalOpen, setIsDuplicatesModalOpen] = useState(false);
  const [dupKeepOverrides, setDupKeepOverrides] = useState<Record<string, string>>({});
  const [selectedDuplicateIds, setSelectedDuplicateIds] = useState<string[]>([]);
  const [isDeduplicating, setIsDeduplicating] = useState(false);
  const [confirmDupDeleteMode, setConfirmDupDeleteMode] = useState<'all' | 'selected' | null>(null);
  const [dupErrorMsg, setDupErrorMsg] = useState<string | null>(null);

  const duplicateGroups: DuplicateContactGroup[] = useMemo(
    () => findDuplicateContactGroups(contacts, chats),
    [contacts, chats]
  );

  const resolvedDuplicateGroups = useMemo(() => {
    return duplicateGroups.map((grp) => {
      const overrideKeep = dupKeepOverrides[grp.groupId];
      const keepId = grp.contacts.some((c) => c.id === overrideKeep) ? overrideKeep : grp.keepContactId;
      const duplicateIds = grp.contacts.filter((c) => c.id !== keepId).map((c) => c.id);
      return { ...grp, keepContactId: keepId, duplicateIds };
    });
  }, [duplicateGroups, dupKeepOverrides]);

  const totalDuplicateContactCount = useMemo(
    () => resolvedDuplicateGroups.reduce((sum, g) => sum + g.duplicateIds.length, 0),
    [resolvedDuplicateGroups]
  );

  useEffect(() => {
    const validDupIds = new Set(resolvedDuplicateGroups.flatMap((g) => g.duplicateIds));
    setSelectedDuplicateIds((prev) => {
      const filtered = prev.filter((id) => validDupIds.has(id));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [resolvedDuplicateGroups]);

  useEffect(() => {
    const validContactIds = new Set(contacts.map((c) => c.id));
    setSelectedContactIds((prev) => {
      const filtered = prev.filter((id) => validContactIds.has(id));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [contacts]);

  const openDuplicatesModal = () => {
    setDupErrorMsg(null);
    setConfirmDupDeleteMode(null);
    // Pre-select all detected duplicates so user can either uncheck individually or delete all in one click
    setSelectedDuplicateIds(resolvedDuplicateGroups.flatMap((g) => g.duplicateIds));
    setIsDuplicatesModalOpen(true);
  };

  const handleToggleSelectDup = (id: string) => {
    setSelectedDuplicateIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleToggleGroupDups = (grp: DuplicateContactGroup) => {
    const allSelected = grp.duplicateIds.every((id) => selectedDuplicateIds.includes(id));
    if (allSelected) {
      const drop = new Set(grp.duplicateIds);
      setSelectedDuplicateIds((prev) => prev.filter((id) => !drop.has(id)));
    } else {
      setSelectedDuplicateIds((prev) => Array.from(new Set([...prev, ...grp.duplicateIds])));
    }
  };

  const handleExecuteDeduplicate = async (mode: 'all' | 'selected') => {
    if (!onDeduplicateContacts) return;
    setDupErrorMsg(null);
    const selSet = new Set(selectedDuplicateIds);
    const payloadGroups = resolvedDuplicateGroups
      .map((grp) => ({
        keepId: grp.keepContactId,
        removeIds: mode === 'all' ? grp.duplicateIds : grp.duplicateIds.filter((id) => selSet.has(id)),
      }))
      .filter((g) => g.removeIds.length > 0);
    if (payloadGroups.length === 0) {
      setDupErrorMsg('Select at least one duplicate contact to delete.');
      return;
    }
    setIsDeduplicating(true);
    try {
      const result = await onDeduplicateContacts(payloadGroups);
      if (result.ok) {
        setConfirmDupDeleteMode(null);
        setSelectedDuplicateIds([]);
        setAudienceSavedToast(
          `Removed ${result.removedCount} duplicate contact(s). One original contact per person was preserved across all platforms.`
        );
        setTimeout(() => setAudienceSavedToast(null), 5000);
        if (mode === 'all') {
          setIsDuplicatesModalOpen(false);
        }
      } else {
        setDupErrorMsg(result.error || 'Failed to delete duplicate contacts.');
      }
    } finally {
      setIsDeduplicating(false);
    }
  };

  const resolvedBulkTargetId =
    assignableUsers.find((u) => u.id === bulkTargetModId)?.id || assignableUsers[0]?.id || '';

  // Sub-tabs in Contact Management module:
  // 1. 'directory': Contact List & Table
  // 2. 'groups': Contact Groups (Create & Manage)
  const [activeSubTab, setActiveSubTab] = useState<'directory' | 'groups'>('directory');

  // Groups state (persisted to localStorage)
  const [groups, setGroups] = useState<ContactGroup[]>(() => {
    try {
      const saved = localStorage.getItem(CONTACT_GROUPS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return DEFAULT_CONTACT_GROUPS;
  });
  const [confirmDeleteGroupId, setConfirmDeleteGroupId] = useState<string | null>(null);
  const [isNewGroupModalOpen, setIsNewGroupModalOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');
  const [newGroupColor, setNewGroupColor] = useState('#3b82f6');
  const [selectedGroupFilter, setSelectedGroupFilter] = useState<string>('all');

  useEffect(() => {
    try {
      localStorage.setItem(CONTACT_GROUPS_STORAGE_KEY, JSON.stringify(groups));
    } catch {}
  }, [groups]);

  useEffect(() => {
    const validIds = new Set(contacts.map((c) => c.id));
    setSelectedContactIds((prev) => {
      const filtered = prev.filter((id) => validIds.has(id));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [contacts]);

  // Search & Filter State
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStage, setSelectedStage] = useState<string>('all');
  const [selectedOptIn, setSelectedOptIn] = useState<string>('all');
  const [selectedTelegramFilter, setSelectedTelegramFilter] = useState<'all' | 'verified' | 'unverified'>('all');
  const [selectedPlatformFilter, setSelectedPlatformFilter] = useState<'all' | MessagingPlatform>('all');
  const [selectedChannelStatusFilter, setSelectedChannelStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [selectedAssigneeFilter, setSelectedAssigneeFilter] = useState<string>('all');
  const [customSelectCount, setCustomSelectCount] = useState<string>('50');

  // Modal States
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isEditingContact, setIsEditingContact] = useState<Contact | null>(null);

  const [defaultCountryCode, setDefaultCountryCode] = useState<string>(() =>
    getSavedDefaultCountryCode()
  );
  const [formPhoneError, setFormPhoneError] = useState<string | null>(null);

  const handleCountryCodeChange = (code: string) => {
    setDefaultCountryCode(code);
    saveDefaultCountryCode(code);
  };

  // Form States for Add/Edit
  const [formName, setFormName] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formCompany, setFormCompany] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formTelegram, setFormTelegram] = useState('');
  const [formPlatform, setFormPlatform] = useState<MessagingPlatform>(() => allowedPlatforms[0] || 'telegram');
  const [formChannelStatus, setFormChannelStatus] = useState<ChannelActiveStatus>('active');
  const [formStage, setFormStage] = useState<LeadStage>('lead');
  const [formOptIn, setFormOptIn] = useState<OptInStatus>('explicit_opt_in');
  const [formTags, setFormTags] = useState('New Lead');
  const [formGroup, setFormGroup] = useState<string>('VIP Enterprise Clients');
  const [formAgent, setFormAgent] = useState<string>(currentUser.id);

  useEffect(() => {
    if (!allowedPlatforms.includes(formPlatform) && allowedPlatforms.length > 0) {
      setFormPlatform(allowedPlatforms[0]);
    }
  }, [allowedPlatforms, formPlatform]);

  // CSV/Excel Import & Opt-In/Opt-Out Automation State
  const [importFileName, setImportFileName] = useState('');
  const [csvPreviewRows, setCsvPreviewRows] = useState<any[]>([]);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importDefaultOptIn, setImportDefaultOptIn] = useState<OptInStatus>('explicit_opt_in');
  const [importRunMtprotoCheck, setImportRunMtprotoCheck] = useState(true);
  const [importAudienceName, setImportAudienceName] = useState('');
  const [importSummary, setImportSummary] = useState<{
    totalRows: number;
    validNew: number;
    mergedExisting: number;
    duplicatesSkipped: number;
    optOutPreserved: number;
    detectedVariables: string[];
  } | null>(null);
  const [audienceNameInput, setAudienceNameInput] = useState('');
  const [audienceSavedToast, setAudienceSavedToast] = useState<string | null>(null);

  // Filtered Contacts (memoized for snappy typing & selection)
  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    return contacts.filter((c) => {
      const phoneDigits = String(c.phoneNumber || '').replace(/\D/g, '');
      const matchesSearch =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.phoneNumber.toLowerCase().includes(q) ||
        (qDigits.length >= 2 && phoneDigits.includes(qDigits)) ||
        (c.company && c.company.toLowerCase().includes(q)) ||
        (c.group && c.group.toLowerCase().includes(q)) ||
        (c.tags && c.tags.some((t) => t.toLowerCase().includes(q))) ||
        (c.telegramUsername && c.telegramUsername.toLowerCase().includes(q));

      const matchesStage = selectedStage === 'all' || c.stage === selectedStage;
      const matchesOptIn = selectedOptIn === 'all' || c.optInStatus === selectedOptIn;
      const matchesTelegram =
        selectedTelegramFilter === 'all' ||
        (selectedTelegramFilter === 'verified' && c.hasTelegram) ||
        (selectedTelegramFilter === 'unverified' && !c.hasTelegram);
      const contactPlatform: MessagingPlatform = c.platform || 'telegram';
      if (operationalAccess === 'assigned' && !canUseIntegrationPlatform(currentUser, contactPlatform)) {
        return false;
      }
      const matchesPlatform =
        selectedPlatformFilter === 'all' || contactPlatform === selectedPlatformFilter;
      const activeCh = isContactChannelActive(c);
      const matchesChannelStatus =
        selectedChannelStatusFilter === 'all' ||
        (selectedChannelStatusFilter === 'active' && activeCh) ||
        (selectedChannelStatusFilter === 'inactive' && !activeCh);
      const matchesAssignee =
        selectedAssigneeFilter === 'all' ||
        (selectedAssigneeFilter === 'unassigned' && !c.assignedModeratorId) ||
        (selectedAssigneeFilter !== 'unassigned' && c.assignedModeratorId === selectedAssigneeFilter);
      const matchesGroup =
        selectedGroupFilter === 'all' ||
        c.group === selectedGroupFilter ||
        (c.tags && c.tags.includes(selectedGroupFilter));

      return (
        matchesSearch &&
        matchesStage &&
        matchesOptIn &&
        matchesTelegram &&
        matchesPlatform &&
        matchesChannelStatus &&
        matchesAssignee &&
        matchesGroup
      );
    });
  }, [
    contacts,
    searchQuery,
    selectedStage,
    selectedOptIn,
    selectedTelegramFilter,
    operationalAccess,
    currentUser,
    selectedPlatformFilter,
    selectedChannelStatusFilter,
    selectedAssigneeFilter,
    selectedGroupFilter,
  ]);

  // Export handlers
  const handleExportExcel = () => {
    const exportRows = filteredContacts.map((c) => {
      const plat = getPlatformMeta(c.platform || 'telegram').name;
      const liveStatus = isContactChannelActive(c) ? 'Active' : 'Inactive';
      return {
        ID: c.id,
        Name: c.name,
        'Phone Number': c.phoneNumber,
        Platform: plat,
        'Live Status': liveStatus,
        Group: c.group || 'Unassigned',
        Handle: c.telegramUsername ? `@${c.telegramUsername}` : '',
        Company: c.company || '',
        Email: c.email || '',
        'Lead Stage': c.stage,
        Tags: c.tags.join(', '),
        'Opt-In Status': c.optInStatus,
      };
    });
    exportToExcel(exportRows, `TelePulse_Contacts_${Date.now()}.xlsx`, 'Contacts');
  };

  const handleExportCSV = () => {
    const exportRows = filteredContacts.map((c) => ({
      name: c.name,
      phone: c.phoneNumber,
      platform: getPlatformMeta(c.platform || 'telegram').name,
      liveStatus: isContactChannelActive(c) ? 'Active' : 'Inactive',
      group: c.group || '',
      handle: c.telegramUsername || '',
      company: c.company || '',
      email: c.email || '',
      stage: c.stage,
      tags: c.tags.join(';'),
    }));
    exportToCSV(exportRows, `TelePulse_Contacts_${Date.now()}.csv`);
  };

  // Add Contact Form Submit
  const handleCreateContactSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormPhoneError(null);
    const { formatted, isValid } = normalizePhoneNumber(
      formPhone,
      defaultCountryCode || undefined
    );
    if (!isValid || !formatted) {
      setFormPhoneError(
        'Enter a valid local number (with country dial code selected) or international +number.'
      );
      return;
    }

    onAddContact({
      name: formName,
      phoneNumber: formatted,
      platform: formPlatform,
      channelStatus: formChannelStatus,
      company: formCompany,
      email: formEmail,
      telegramUsername: formTelegram ? formTelegram.replace('@', '') : undefined,
      telegramUid: undefined,
      hasTelegram: formPlatform === 'telegram',
      telegramStatus: formChannelStatus === 'active' ? 'active' : 'inactive',
      stage: formStage,
      tags: formTags.split(',').map((t) => t.trim()).filter(Boolean),
      group: formGroup,
      optInStatus: formOptIn,
      optInDate: new Date().toISOString().slice(0, 10),
      optInSource: 'Contact Module',
      googleContactSynced: true,
      assignedToAgentId: formAgent,
      notes: 'Added via Contact Management Module.',
    });

    setIsAddModalOpen(false);
    setFormName('');
    setFormPhone('');
    setFormCompany('');
    setFormEmail('');
    setFormTelegram('');
  };

  // Create Group Submit
  const handleCreateGroup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    const newG: ContactGroup = {
      id: `grp_${Date.now()}`,
      name: newGroupName.trim(),
      description: newGroupDesc.trim() || 'Custom Contact Group',
      color: newGroupColor,
      createdAt: new Date().toISOString().slice(0, 10),
    };
    setGroups((prev) => [...prev, newG]);
    setNewGroupName('');
    setNewGroupDesc('');
    setIsNewGroupModalOpen(false);
  };

  const handleDeleteGroup = (grp: ContactGroup) => {
    const prevGroupsSnapshot = groups;
    const prevFilterSnapshot = selectedGroupFilter;
    const affectedContactsSnapshot = contacts
      .filter(
        (c) =>
          c.group === grp.name ||
          (Array.isArray(c.tags) && c.tags.includes(grp.name))
      )
      .map((c) => ({
        id: c.id,
        group: c.group,
        tags: Array.isArray(c.tags) ? [...c.tags] : [],
      }));

    setGroups((prev) => prev.filter((g) => g.id !== grp.id));
    setConfirmDeleteGroupId(null);
    if (selectedGroupFilter === grp.name) {
      setSelectedGroupFilter('all');
    }

    const commitGroupStrip = () => {
      for (const snap of affectedContactsSnapshot) {
        const hasGroupField = snap.group === grp.name;
        const hasGroupTag = snap.tags.includes(grp.name);
        if (hasGroupField || hasGroupTag) {
          onUpdateContact(snap.id, {
            ...(hasGroupField ? { group: undefined } : {}),
            ...(hasGroupTag ? { tags: snap.tags.filter((tItem) => tItem !== grp.name) } : {}),
          });
        }
      }
    };

    if (onScheduleUndo) {
      onScheduleUndo({
        label: `Group "${grp.name}" deleted`,
        detail:
          affectedContactsSnapshot.length > 0
            ? `${affectedContactsSnapshot.length} contact(s) will lose this group label`
            : 'Click Undo within 5s to restore',
        onUndo: () => {
          setGroups(prevGroupsSnapshot);
          if (prevFilterSnapshot === grp.name) {
            setSelectedGroupFilter(grp.name);
          }
          setAudienceSavedToast(`Restored contact group "${grp.name}".`);
          setTimeout(() => setAudienceSavedToast(null), 3000);
        },
        onCommit: () => {
          commitGroupStrip();
        },
      });
    } else {
      commitGroupStrip();
      setAudienceSavedToast(`Contact group "${grp.name}" deleted.`);
      setTimeout(() => setAudienceSavedToast(null), 4000);
    }
  };

  // Parse CSV/Excel File with E.164 normalization, merge into existing CRM contacts, Opt-In/Opt-Out compliance & dynamic variable detection
  const handleSpreadsheetUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportFileName(file.name);
    setImportError(null);
    setImporting(true);
    try {
      const rows = await parseUploadedSpreadsheet(file);
      if (!rows || rows.length === 0) {
        setCsvPreviewRows([]);
        setImportSummary(null);
        setImportError('The uploaded CSV/Excel file has no data rows. Please check the file and try again.');
        return;
      }

      const existingByPhone = new Map<string, Contact>();
      for (const c of contacts) {
        const key = c.phoneNumber.replace(/\D/g, '');
        if (key) existingByPhone.set(key, c);
      }
      const seenInBatch = new Set<string>();
      const detectedVars = new Set<string>();
      let validNew = 0;
      let mergedExisting = 0;
      let duplicatesSkipped = 0;
      let optOutPreserved = 0;
      const normalizedRows: any[] = [];

      const parseCsvConsentValue = (rawVal: string): OptInStatus | null => {
        const v = rawVal.trim().toLowerCase();
        if (!v) return null;
        if (/(dnc|do_not_contact|do not contact|suppress)/i.test(v)) return 'dnc_suppressed';
        if (
          v === 'false' ||
          v === 'no' ||
          v === '0' ||
          /(opt.?out|unsub|stop|reject|blocked|declined)/i.test(v)
        ) {
          return 'opted_out';
        }
        if (/(implicit|pending|soft)/i.test(v)) return 'implicit_opt_in';
        if (
          v === 'true' ||
          v === 'yes' ||
          v === '1' ||
          /(opt.?in|explicit|subscrib|active|consented|verified)/i.test(v)
        ) {
          return 'explicit_opt_in';
        }
        return null;
      };

      for (const row of rows) {
        const keys = Object.keys(row);
        const phoneKey = keys.find((k) => /phone|mobile|tel|contact|number/i.test(k)) || keys[0];
        const nameKey = keys.find((k) => /name|first_name|customer|full_name/i.test(k));
        const companyKey = keys.find((k) => /company|org|business/i.test(k));
        const emailKey = keys.find((k) => /email|mail/i.test(k));
        const groupKey = keys.find((k) => /^(group|segment|list|category)$/i.test(k.trim()));
        const tagsKey = keys.find((k) => /^(tags?|labels?)$/i.test(k.trim()));
        const telegramKey = keys.find((k) => /telegram|tg_user|handle/i.test(k));
        const optKey = keys.find((k) => /opt|consent|subscribe|unsub|dnc|status/i.test(k));

        const rawPhone = String(row[phoneKey] ?? '').trim();
        const { formatted, isValid, countryCode } = normalizePhoneNumber(
          rawPhone,
          defaultCountryCode || undefined
        );
        if (!isValid || !formatted) continue;

        const digits = formatted.replace(/\D/g, '');
        if (seenInBatch.has(digits)) {
          duplicatesSkipped++;
          continue;
        }
        seenInBatch.add(digits);

        const existing = existingByPhone.get(digits);

        // Dynamic custom variables from all other columns (Order_Number, Customer_Tier, etc.)
        const customFields: Record<string, string> = {};
        for (const k of keys) {
          if (
            k !== phoneKey &&
            k !== emailKey &&
            k !== companyKey &&
            k !== groupKey &&
            k !== tagsKey &&
            k !== optKey
          ) {
            const cleanKey = k.trim().replace(/\s+/g, '_');
            const val = String(row[k] ?? '').trim();
            if (val) {
              customFields[cleanKey] = val;
              detectedVars.add(cleanKey);
            }
          }
        }

        const rawOpt = optKey ? String(row[optKey] ?? '') : '';
        const parsedRowOpt = parseCsvConsentValue(rawOpt);
        const csvOptStatus: OptInStatus = parsedRowOpt ?? importDefaultOptIn;

        let effectiveOptStatus: OptInStatus = csvOptStatus;
        let complianceAction: 'new_opt_in' | 'new_opt_out' | 'merged' | 'opt_out_preserved' | 'opt_out_applied' =
          csvOptStatus === 'opted_out' || csvOptStatus === 'dnc_suppressed' ? 'new_opt_out' : 'new_opt_in';

        if (existing) {
          const existingSuppressed =
            existing.optInStatus === 'opted_out' || existing.optInStatus === 'dnc_suppressed';
          const incomingSuppressed =
            csvOptStatus === 'opted_out' || csvOptStatus === 'dnc_suppressed';

          if (existingSuppressed) {
            // Strict compliance: never override existing Opt-Out / DNC status via CSV import
            effectiveOptStatus = existing.optInStatus;
            optOutPreserved++;
            complianceAction = 'opt_out_preserved';
          } else if (incomingSuppressed) {
            // Incoming CSV explicitly flags Opt-Out / Unsubscribe / DNC
            effectiveOptStatus = csvOptStatus;
            optOutPreserved++;
            complianceAction = 'opt_out_applied';
          } else {
            effectiveOptStatus =
              csvOptStatus === 'explicit_opt_in'
                ? 'explicit_opt_in'
                : existing.optInStatus;
            complianceAction = 'merged';
          }
          mergedExisting++;
        } else {
          if (csvOptStatus === 'opted_out' || csvOptStatus === 'dnc_suppressed') {
            optOutPreserved++;
          }
          validNew++;
        }

        const parsedTags = tagsKey
          ? String(row[tagsKey] ?? '')
              .split(/[;,]/)
              .map((s) => s.trim())
              .filter(Boolean)
          : [];
        const rawTgHandle = telegramKey ? String(row[telegramKey] ?? '').trim().replace(/^@/, '') : '';
        const platformKey = keys.find((k) => /^(platform|channel|network)$/i.test(k.trim()));
        const rawPlatformVal = platformKey ? String(row[platformKey] ?? '').trim().toLowerCase() : '';
        const normalizedPlatform =
          rawPlatformVal === 'facebook messenger' || rawPlatformVal === 'facebook' || rawPlatformVal === 'fb'
            ? 'messenger'
            : rawPlatformVal === 'ig'
            ? 'instagram'
            : rawPlatformVal === 'gv' || rawPlatformVal === 'google voice'
            ? 'google_voice'
            : ['telegram', 'whatsapp', 'viber', 'textnow', 'google_voice', 'instagram', 'sms', 'messenger', 'tiktok', 'snapchat'].includes(rawPlatformVal)
            ? (rawPlatformVal as Contact['platform'])
            : undefined;
        const idNumberKey = keys.find((k) => /^(id.?number|platform.?id|place.?id|uid)$/i.test(k.trim()));
        const rawIdNumber = idNumberKey ? String(row[idNumberKey] ?? '').trim() : '';
        if (rawIdNumber) customFields.platformId = rawIdNumber;
        if (rawTgHandle && !customFields.username) customFields.username = rawTgHandle;

        normalizedRows.push({
          existingId: existing?.id,
          isExistingMerge: Boolean(existing),
          complianceAction,
          name:
            (nameKey ? String(row[nameKey] ?? '').trim() : '') ||
            existing?.name ||
            `Lead ${formatted.slice(-4)}`,
          phoneNumber: formatted,
          countryCode,
          company: companyKey ? String(row[companyKey] ?? '').trim() : '',
          email: emailKey ? String(row[emailKey] ?? '').trim() : '',
          group: groupKey ? String(row[groupKey] ?? '').trim() : '',
          tags: parsedTags,
          telegramUsername: rawTgHandle || undefined,
          optInStatus: effectiveOptStatus,
          customFields: {
            ...customFields,
            ...(normalizedPlatform ? { importedPlatform: normalizedPlatform } : {}),
            ...(rawIdNumber ? { platformId: rawIdNumber } : {}),
          },
        });
      }

      if (normalizedRows.length === 0) {
        setCsvPreviewRows([]);
        setImportSummary(null);
        setImportError(
          'No valid international phone numbers were detected. Ensure your CSV includes a Phone/Mobile column with valid numbers.'
        );
        return;
      }

      setCsvPreviewRows(normalizedRows);
      setImportAudienceName(file.name.replace(/\.(xlsx|xls|csv)$/i, ''));
      setImportSummary({
        totalRows: rows.length,
        validNew,
        mergedExisting,
        duplicatesSkipped,
        optOutPreserved,
        detectedVariables: Array.from(detectedVars),
      });
    } catch (err: any) {
      setCsvPreviewRows([]);
      setImportSummary(null);
      setImportError(err?.message || 'Failed to parse uploaded CSV/Excel file.');
    } finally {
      setImporting(false);
    }
  };

  const handleConfirmImport = async () => {
    if (csvPreviewRows.length === 0) return;
    setImporting(true);
    try {
      let tgLookupMap = new Map<string, TelegramLookupResult>();
      if (importRunMtprotoCheck) {
        const checked = await batchFilterWithMTProto(
          csvPreviewRows.map((r) => r.phoneNumber),
          defaultCountryCode || undefined
        );
        for (const res of checked) {
          tgLookupMap.set(res.formattedNumber, res);
        }
      }

      const batchSeed = Date.now();
      const prepared: Partial<Contact>[] = csvPreviewRows.map((row, idx) => {
        const tg = tgLookupMap.get(row.phoneNumber);
        const resolvedId = row.existingId || `c_${batchSeed}_${idx}`;
        const isSuppressed =
          row.optInStatus === 'opted_out' || row.optInStatus === 'dnc_suppressed';
        const importedPlat = row.customFields?.importedPlatform as Contact['platform'] | undefined;
        return {
          id: resolvedId,
          name: row.name,
          phoneNumber: row.phoneNumber,
          platform: importedPlat || (tg?.hasTelegram ? 'telegram' : undefined),
          channelStatus: 'active',
          company: row.company,
          email: row.email,
          hasTelegram: tg ? (tg.status === 'unverified' ? true : tg.hasTelegram) : importedPlat === 'telegram' || !importedPlat,
          telegramUid: tg?.telegramUid || row.customFields?.platformId,
          telegramUsername: row.telegramUsername || tg?.telegramUsername,
          telegramStatus: tg ? (tg.hasTelegram ? 'active' : 'unknown') : 'active',
          stage: 'lead',
          group: row.group || importAudienceName || 'CSV Import Audience',
          tags: Array.from(
            new Set([
              'CSV/Excel Import',
              ...(importAudienceName ? [importAudienceName] : []),
              ...(row.tags || []),
            ])
          ),
          optInStatus: row.optInStatus || importDefaultOptIn,
          optInMethod:
            importDefaultOptIn === 'explicit_opt_in' ? 'explicit_csv_consent' : 'auto_assigned',
          optInDate: new Date().toISOString().slice(0, 10),
          optInSource: `File: ${importFileName} (CSV Compliance Gate)`,
          optOutTimestamp: isSuppressed ? new Date().toISOString() : undefined,
          optOutReason: isSuppressed ? 'Opt-Out / DNC enforced during CSV import' : undefined,
          customFields: row.customFields,
          assignedToAgentId: currentUser.id,
        };
      });

      onBulkAddContacts(prepared);

      if (onSaveAudienceList && importAudienceName.trim()) {
        const eligibleIds = prepared
          .filter((c) => c.optInStatus !== 'opted_out' && c.optInStatus !== 'dnc_suppressed')
          .map((c) => c.id!)
          .filter(Boolean);
        onSaveAudienceList({
          id: `aud_${batchSeed}`,
          name: importAudienceName.trim(),
          description: `Imported from ${importFileName} (${importSummary?.validNew ?? 0} new, ${importSummary?.mergedExisting ?? 0} merged, ${importSummary?.optOutPreserved ?? 0} opt-out enforced/preserved).`,
          contactIds: eligibleIds,
          source: importFileName,
          createdAt: new Date().toISOString().slice(0, 10),
        });
      }

      const newCount = importSummary?.validNew ?? prepared.length;
      const mergedCount = importSummary?.mergedExisting ?? 0;
      const suppressedCount = importSummary?.optOutPreserved ?? 0;

      setIsImportModalOpen(false);
      setCsvPreviewRows([]);
      setImportSummary(null);
      setImportError(null);
      setAudienceSavedToast(
        `CSV processed: ${newCount} new added, ${mergedCount} existing merged, ${suppressedCount} opt-out compliance preserved/enforced.`
      );
      setTimeout(() => setAudienceSavedToast(null), 6000);
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadSampleExcel = () => {
    exportToExcel(
      [
        { First_Name: 'Ariful Islam', Phone: '+8801712345678', Company: 'Dhaka Mart', Order_Number: 'ORD-5501', Customer_Tier: 'VIP', Opt_In_Consent: 'opt_in' },
        { First_Name: 'Sumaiya Akter', Phone: '+8801819876543', Company: 'StyleBD', Order_Number: 'ORD-5502', Customer_Tier: 'Gold', Opt_In_Consent: 'opt_in' },
        { First_Name: 'Tariq Hassan', Phone: '+966509876543', Company: 'Red Sea Commerce', Order_Number: 'ORD-5503', Customer_Tier: 'Standard', Opt_In_Consent: 'opt_out' },
      ],
      'TelePulse_Sample_Contacts.xlsx',
      'Contacts'
    );
  };

  const handleDownloadSampleCSV = () => {
    exportToCSV(
      [
        { First_Name: 'Ariful Islam', Phone: '+8801712345678', Company: 'Dhaka Mart', Email: 'ariful@dhakamart.com', Order_Number: 'ORD-5501', Customer_Tier: 'VIP', Opt_In_Consent: 'opt_in' },
        { First_Name: 'Sumaiya Akter', Phone: '+8801819876543', Company: 'StyleBD', Email: 'sumaiya@stylebd.com', Order_Number: 'ORD-5502', Customer_Tier: 'Gold', Opt_In_Consent: 'opt_in' },
        { First_Name: 'Tariq Hassan', Phone: '+966509876543', Company: 'Red Sea Commerce', Email: 'tariq@redsea.sa', Order_Number: 'ORD-5503', Customer_Tier: 'Standard', Opt_In_Consent: 'opt_out' },
      ],
      'TelePulse_Sample_Contacts.csv'
    );
  };

  const handleSaveCurrentFilterAsAudience = () => {
    if (!audienceNameInput.trim() || !onSaveAudienceList) return;
    const eligible = filteredContacts.filter((c) => c.optInStatus !== 'opted_out' && c.optInStatus !== 'dnc_suppressed');
    onSaveAudienceList({
      id: `aud_${Date.now()}`,
      name: audienceNameInput.trim(),
      description: `Saved segment (${eligible.length} opted-in contacts)`,
      contactIds: eligible.map((c) => c.id),
      source: 'Filtered CRM Directory',
      createdAt: new Date().toISOString().slice(0, 10),
    });
    setAudienceNameInput('');
    setAudienceSavedToast(`Audience list saved (${eligible.length} opted-in contacts).`);
    setTimeout(() => setAudienceSavedToast(null), 4000);
  };

  return (
    <div className="space-y-3.5">
      {/* Module Title Header */}
      <div className="@container">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 bg-white dark:bg-neutral-900 px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 shadow-sm">
          <div className="order-1 shrink-0 min-w-0">
            <h1 className="text-base sm:text-lg font-bold tracking-tight text-neutral-900 dark:text-white flex items-center gap-2 whitespace-nowrap leading-tight">
              <Users className="w-4 h-4 text-sky-500 shrink-0" />
              <span>Contact Management Module</span>
            </h1>
            <div className="mt-1 flex items-center gap-1.5 flex-wrap">
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 whitespace-nowrap leading-none">
                Directory &amp; Groups
              </span>
              <span className={`text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded whitespace-nowrap leading-none ${
                currentUser.role === 'super_admin' || currentUser.role === 'admin'
                  ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400'
                  : currentUser.role === 'editor'
                  ? 'bg-cyan-100 dark:bg-cyan-950/60 text-cyan-700 dark:text-cyan-400'
                  : currentUser.role === 'moderator'
                  ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                  : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
              }`}>
                {currentUser.role === 'super_admin'
                  ? 'Super Admin Mode · Full'
                  : currentUser.role === 'admin'
                  ? 'Admin Mode · Control'
                  : currentUser.role === 'editor'
                  ? 'Editor Mode · Assigned'
                  : currentUser.role === 'moderator'
                  ? 'Moderator Mode'
                  : 'Member Mode'}
              </span>
            </div>
            <p className="mt-1 text-[11px] leading-tight text-neutral-500 dark:text-neutral-400 sm:whitespace-nowrap">
              Manage directory, groups, and lead routing.
            </p>
          </div>

          {/* Bulk Contact Assignment & Multi-Role Distribution Bar (Admin & Editor ONLY) */}
          {activeSubTab === 'directory' && canAssignContacts && assignableUsers.length > 0 && onRouteContactsToModerator && (
            <div className="order-3 w-full @[1450px]:order-2 @[1450px]:w-auto @[1450px]:flex-1 min-w-0 px-2.5 py-1.5 rounded-xl border border-purple-200 dark:border-purple-900/50 bg-purple-50/40 dark:bg-purple-950/20">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
                <div className="flex items-center gap-1.5 text-xs min-w-0 shrink-0">
                  <UserCheck className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400 shrink-0" />
                  <span className="font-semibold text-neutral-800 dark:text-neutral-100 whitespace-nowrap text-[11px]">
                    Assign &amp; Distribute:
                  </span>
                  <select
                    value={resolvedBulkTargetId}
                    onChange={(e) => setBulkTargetModId(e.target.value)}
                    className="px-2 py-1 text-[11px] rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 font-medium max-w-[160px] sm:max-w-[180px] truncate"
                  >
                  {assignableUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} (@{u.username} · {u.role.toUpperCase()})
                    </option>
                  ))}
                </select>
              </div>

              {onDistributeRoundRobin && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs min-w-0 @[1450px]:border-l @[1450px]:border-purple-200/70 dark:@[1450px]:border-purple-800/50 @[1450px]:pl-2">
                  <span
                    className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 whitespace-nowrap"
                    title="Distribute Across Roles"
                  >
                    Roles:
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {(['member', 'moderator', 'editor', 'admin'] as UserRole[]).map((roleKey) => {
                      const activeCount = assignableUsers.filter((u) => u.role === roleKey).length;
                      const checked = distributionRoles.includes(roleKey);
                      return (
                        <label
                          key={roleKey}
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[11px] cursor-pointer transition-colors whitespace-nowrap ${
                            checked
                              ? 'border-purple-400 dark:border-purple-600 bg-white dark:bg-neutral-900 text-purple-700 dark:text-purple-300 font-semibold'
                              : 'border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-400'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setDistributionRoles((prev) =>
                                e.target.checked
                                  ? Array.from(new Set([...prev, roleKey]))
                                  : prev.filter((r) => r !== roleKey)
                              );
                            }}
                            className="accent-purple-600"
                          />
                          <span className="capitalize">{roleKey}</span>
                          <span className="text-[10px] opacity-70 tabular-nums">({activeCount})</span>
                        </label>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    disabled={
                      contacts.length === 0 ||
                      distributionRoles.length === 0 ||
                      assignableUsers.filter((u) => distributionRoles.includes(u.role)).length === 0
                    }
                    onClick={() => {
                      const poolCount = assignableUsers.filter((u) =>
                        distributionRoles.includes(u.role)
                      ).length;
                      onDistributeRoundRobin('unassigned', distributionRoles);
                      setAudienceSavedToast(
                        `Distributed unassigned contacts evenly across ${poolCount} user(s) in ${distributionRoles.join(', ')}.`
                      );
                      setTimeout(() => setAudienceSavedToast(null), 4000);
                    }}
                    className="px-2 py-1 text-[11px] font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 transition-colors whitespace-nowrap"
                  >
                    Distribute Unassigned
                  </button>

                  <button
                    type="button"
                    disabled={
                      contacts.length === 0 ||
                      distributionRoles.length === 0 ||
                      assignableUsers.filter((u) => distributionRoles.includes(u.role)).length === 0
                    }
                    onClick={() => {
                      const poolCount = assignableUsers.filter((u) =>
                        distributionRoles.includes(u.role)
                      ).length;
                      onDistributeRoundRobin('all', distributionRoles);
                      setAudienceSavedToast(
                        `Distributed all ${contacts.length} contacts evenly across ${poolCount} user(s) in ${distributionRoles.join(', ')}.`
                      );
                      setTimeout(() => setAudienceSavedToast(null), 4000);
                    }}
                    className="px-2 py-1 text-[11px] font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-40 transition-colors whitespace-nowrap"
                  >
                    Distribute All Evenly
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5 min-w-0 @[1450px]:border-l @[1450px]:border-purple-200/70 dark:@[1450px]:border-purple-800/50 @[1450px]:pl-2">
                {selectedContactIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!resolvedBulkTargetId) return;
                      const targetUser = assignableUsers.find((u) => u.id === resolvedBulkTargetId);
                      onRouteContactsToModerator(resolvedBulkTargetId, selectedContactIds);
                      setAudienceSavedToast(
                        `Assigned ${selectedContactIds.length} selected contact(s) to ${targetUser?.name || 'User'} (${targetUser?.role || ''}).`
                      );
                      setSelectedContactIds([]);
                      setTimeout(() => setAudienceSavedToast(null), 4000);
                    }}
                    className="px-2 py-1 text-[11px] font-semibold rounded-lg bg-purple-600 hover:bg-purple-500 text-white transition-colors whitespace-nowrap"
                  >
                    Assign Selected ({selectedContactIds.length})
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    if (!resolvedBulkTargetId) return;
                    const targetUser = assignableUsers.find((u) => u.id === resolvedBulkTargetId);
                    onRouteContactsToModerator(resolvedBulkTargetId, 'unassigned');
                    setAudienceSavedToast(
                      `All unassigned contacts assigned to ${targetUser?.name || 'User'} (${targetUser?.role || ''}).`
                    );
                    setTimeout(() => setAudienceSavedToast(null), 4000);
                  }}
                  className="px-2 py-1 text-[11px] font-semibold rounded-lg border border-purple-200 dark:border-purple-800 bg-white dark:bg-neutral-900 text-purple-700 dark:text-purple-300 hover:bg-purple-50 dark:hover:bg-purple-950/40 transition-colors whitespace-nowrap"
                >
                  Assign Unassigned
                </button>

                <button
                  type="button"
                  disabled={contacts.length === 0}
                  onClick={() => {
                    if (!resolvedBulkTargetId) return;
                    const targetUser = assignableUsers.find((u) => u.id === resolvedBulkTargetId);
                    onRouteContactsToModerator(resolvedBulkTargetId, 'all');
                    setAudienceSavedToast(
                      `All ${contacts.length} contacts assigned to ${targetUser?.name || 'User'} (${targetUser?.role || ''}).`
                    );
                    setTimeout(() => setAudienceSavedToast(null), 4000);
                  }}
                  className="px-2 py-1 text-[11px] font-semibold rounded-lg bg-neutral-900 dark:bg-purple-600 text-white hover:opacity-90 disabled:opacity-40 transition-colors whitespace-nowrap"
                >
                  Assign All ({contacts.length})
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Live Chat Direct Navigation Icon Button */}
        {onNavigateToLiveChat && currentUser.role !== 'member' && (
          <button
            type="button"
            onClick={() => onNavigateToLiveChat()}
            title="Open Live Chat Menu"
            aria-label="Open Live Chat Menu"
            className="order-2 @[1450px]:order-3 flex items-center justify-center p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900 transition-colors shadow-sm shrink-0"
          >
            <MessageSquare className="w-4 h-4 text-emerald-500" />
          </button>
        )}
        </div>
      </div>

      {/* Sub-Tab Navigation Bar + Opt-In / Opt-Out Compliance Strip */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 border-b border-neutral-200 dark:border-neutral-800 pb-2.5">
        <div className="flex items-center gap-2 shrink-0 overflow-x-auto">
          <button
            onClick={() => setActiveSubTab('directory')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
              activeSubTab === 'directory'
                ? 'bg-sky-600 text-white shadow-sm'
                : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>1. Contact List</span>
            <span className="text-[11px] px-1.5 py-0.5 leading-none rounded-full bg-sky-700/50 text-sky-100">
              {contacts.length}
            </span>
          </button>

          <button
            onClick={() => setActiveSubTab('groups')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
              activeSubTab === 'groups'
                ? 'bg-sky-600 text-white shadow-sm'
                : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>2. Contact Groups</span>
            <span className="text-[11px] px-1.5 py-0.5 leading-none rounded-full bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
              {groups.length}
            </span>
          </button>
        </div>

        {activeSubTab === 'directory' && (
          <div className="flex-1 min-w-0 sm:min-w-[320px] px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[11px] flex-wrap">
              <span className="font-semibold text-neutral-800 dark:text-neutral-200 whitespace-nowrap">
                Opt-In / Opt-Out Compliance:
              </span>
              <span className="tabular-nums text-emerald-600 dark:text-emerald-400 font-medium whitespace-nowrap">
                {contacts.filter((c) => c.optInStatus === 'explicit_opt_in' || c.optInStatus === 'implicit_opt_in').length} Opted-In
              </span>
              <span className="text-neutral-300 dark:text-neutral-700">·</span>
              <span className="tabular-nums text-rose-600 dark:text-rose-400 font-medium whitespace-nowrap">
                {contacts.filter((c) => c.optInStatus === 'opted_out' || c.optInStatus === 'dnc_suppressed').length} Opted-Out (Auto-Suppressed)
              </span>
              {audienceLists.length > 0 && (
                <>
                  <span className="text-neutral-300 dark:text-neutral-700">·</span>
                  <span className="tabular-nums text-sky-600 dark:text-sky-400 font-medium whitespace-nowrap">
                    {audienceLists.length} Saved Audiences
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {currentUser.role !== 'member' && onBulkOptContacts && (
                <>
                  <button
                    type="button"
                    disabled={contacts.length === 0}
                    onClick={() => {
                      const targetIds = selectedContactIds.length > 0 ? selectedContactIds : undefined;
                      onBulkOptContacts('explicit_opt_in', targetIds);
                      setAudienceSavedToast(
                        targetIds
                          ? `Opted-In ${targetIds.length} selected contact(s) in one click.`
                          : `Opted-In all ${contacts.length} contacts in one click.`
                      );
                      setTimeout(() => setAudienceSavedToast(null), 4000);
                    }}
                    className="px-2 py-1 text-[11px] font-semibold rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 disabled:opacity-40 whitespace-nowrap flex items-center gap-1"
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    <span>{selectedContactIds.length > 0 ? `Opt-In Selected (${selectedContactIds.length})` : 'Opt-In All'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={contacts.length === 0}
                    onClick={() => {
                      const targetIds = selectedContactIds.length > 0 ? selectedContactIds : undefined;
                      onBulkOptContacts('opted_out', targetIds);
                      setAudienceSavedToast(
                        targetIds
                          ? `Opted-Out ${targetIds.length} selected contact(s) in one click.`
                          : `Opted-Out all ${contacts.length} contacts in one click.`
                      );
                      setTimeout(() => setAudienceSavedToast(null), 4000);
                    }}
                    className="px-2 py-1 text-[11px] font-semibold rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 disabled:opacity-40 whitespace-nowrap flex items-center gap-1"
                  >
                    <XCircle className="w-3 h-3" />
                    <span>{selectedContactIds.length > 0 ? `Opt-Out Selected (${selectedContactIds.length})` : 'Opt-Out All'}</span>
                  </button>
                </>
              )}

              {currentUser.role !== 'member' && onDeduplicateContacts && (
                <button
                  type="button"
                  disabled={contacts.length < 2}
                  onClick={openDuplicatesModal}
                  className={`px-2 py-1 text-[11px] font-semibold rounded-lg border whitespace-nowrap flex items-center gap-1 transition-colors disabled:opacity-40 ${
                    totalDuplicateContactCount > 0
                      ? 'border-amber-400 dark:border-amber-700 bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 hover:bg-amber-200/80 dark:hover:bg-amber-900/60'
                      : 'border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                  }`}
                >
                  <Copy className="w-3 h-3" />
                  <span>
                    {totalDuplicateContactCount > 0
                      ? `Duplicates (${totalDuplicateContactCount})`
                      : 'Find Duplicates'}
                  </span>
                </button>
              )}

              {canDeleteAll && onDeleteAllContacts && (
                <button
                  type="button"
                  disabled={contacts.length === 0}
                  onClick={() => setIsDeleteAllModalOpen(true)}
                  className="px-2 py-1 text-[11px] font-semibold rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50 disabled:opacity-40 whitespace-nowrap flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Delete All</span>
                </button>
              )}

              {onSaveAudienceList && currentUser.role !== 'member' && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    placeholder="Save filtered as Audience..."
                    value={audienceNameInput}
                    onChange={(e) => setAudienceNameInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && audienceNameInput.trim()) {
                        e.preventDefault();
                        handleSaveCurrentFilterAsAudience();
                      }
                    }}
                    className="h-7 px-2 text-[11px] rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 w-36 sm:w-44 focus:outline-none focus:ring-1 focus:ring-sky-500"
                  />
                  <button
                    type="button"
                    onClick={handleSaveCurrentFilterAsAudience}
                    disabled={!audienceNameInput.trim()}
                    className="h-7 px-2.5 text-[11px] font-semibold rounded-lg bg-neutral-900 dark:bg-sky-600 text-white hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
                  >
                    Save Audience
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ==================== SUB-TAB 1: CONTACTS DIRECTORY ==================== */}
      {activeSubTab === 'directory' && (
        <div className="space-y-3">
          {/* Action Toolbar */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 flex-wrap flex-1 min-w-0">
              {/* Search */}
              <div className="relative w-full sm:w-56 md:w-64 shrink-0">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-400 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Search contacts, phone, group..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-8 w-full pl-8 pr-3 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-sky-500"
                />
              </div>

              {/* Group Filter */}
              <select
                value={selectedGroupFilter}
                onChange={(e) => setSelectedGroupFilter(e.target.value)}
                className="h-8 px-2.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 focus:outline-none focus:ring-1 focus:ring-sky-500"
              >
                <option value="all">All Groups</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.name}>{g.name}</option>
                ))}
              </select>

              {/* Stage Filter */}
              <select
                value={selectedStage}
                onChange={(e) => setSelectedStage(e.target.value)}
                className="h-8 px-2.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 focus:outline-none focus:ring-1 focus:ring-sky-500"
              >
                <option value="all">All Stages</option>
                <option value="lead">Lead</option>
                <option value="qualified">Qualified</option>
                <option value="opportunity">Opportunity</option>
                <option value="customer">Customer</option>
              </select>

              {/* Platform Filter */}
              <select
                value={selectedPlatformFilter}
                onChange={(e) => setSelectedPlatformFilter(e.target.value as 'all' | MessagingPlatform)}
                className="h-8 px-2.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 focus:outline-none focus:ring-1 focus:ring-sky-500"
              >
                <option value="all">
                  {operationalAccess === 'assigned' ? 'All Assigned Platforms' : 'All Platforms'}
                </option>
                {allowedPlatforms.map((platId) => (
                  <option key={platId} value={platId}>
                    {getPlatformMeta(platId).name}
                  </option>
                ))}
              </select>

              {/* Channel Status Filter */}
              <select
                value={selectedChannelStatusFilter}
                onChange={(e) => setSelectedChannelStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
                className="h-8 px-2.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 focus:outline-none focus:ring-1 focus:ring-sky-500"
              >
                <option value="all">All Status</option>
                <option value="active">Active (Green)</option>
                <option value="inactive">Inactive (Red)</option>
              </select>

              {/* Assigned User Filter */}
              <select
                value={selectedAssigneeFilter}
                onChange={(e) => setSelectedAssigneeFilter(e.target.value)}
                className="h-8 px-2.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 focus:outline-none focus:ring-1 focus:ring-sky-500"
              >
                <option value="all">All Users</option>
                <option value="unassigned">Unassigned Only</option>
                {assignableUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Buttons: Add Contact, Import, Export */}
            <div className="flex items-center gap-2 flex-wrap shrink-0">
              {currentUser.role !== 'member' && (
                <>
                  <button
                    onClick={() => setIsAddModalOpen(true)}
                    className="h-8 flex items-center gap-1.5 px-3 rounded-lg text-xs font-semibold bg-sky-600 text-white hover:bg-sky-500 shadow-sm whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Contact</span>
                  </button>

                  <button
                    onClick={() => {
                      setImportError(null);
                      setIsImportModalOpen(true);
                    }}
                    className="h-8 flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300 whitespace-nowrap shrink-0"
                  >
                    <Upload className="w-3.5 h-3.5 text-sky-500" />
                    <span>Import CSV</span>
                  </button>
                </>
              )}

              <button
                onClick={handleExportCSV}
                className="h-8 flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300 whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5 text-sky-500" />
                <span>Export CSV</span>
              </button>

              <button
                onClick={handleExportExcel}
                className="h-8 flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-emerald-500" />
                <span>Export Excel</span>
              </button>
            </div>
          </div>

          {/* Opt-In / Opt-Out & Audience Save Toast */}
          {audienceSavedToast && (
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
              <span>{audienceSavedToast}</span>
            </div>
          )}

          {/* Live Duplicate Contacts Banner */}
          {currentUser.role !== 'member' && onDeduplicateContacts && totalDuplicateContactCount > 0 && (
            <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/40 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 text-xs text-amber-900 dark:text-amber-100">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  Found <strong>{totalDuplicateContactCount} duplicate contact(s)</strong> across{' '}
                  <strong>{resolvedDuplicateGroups.length} group(s)</strong>. Review individually or delete all duplicates while preserving one original per person.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={openDuplicatesModal}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-amber-400 dark:border-amber-700 bg-white dark:bg-neutral-900 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40"
                >
                  Review &amp; Select
                </button>
                <button
                  type="button"
                  disabled={isDeduplicating}
                  onClick={() => {
                    setSelectedDuplicateIds(resolvedDuplicateGroups.flatMap((g) => g.duplicateIds));
                    setConfirmDupDeleteMode('all');
                    setIsDuplicatesModalOpen(true);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-50 flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete All Duplicates ({totalDuplicateContactCount})</span>
                </button>
              </div>
            </div>
          )}

          {/* Sticky Selected Contacts Action Bar */}
          {selectedContactIds.length > 0 && (
            <div className="sticky top-2 z-20 p-3 rounded-xl border border-sky-300 dark:border-sky-800 bg-sky-50/95 dark:bg-sky-950/95 backdrop-blur-sm shadow-lg flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2.5 py-1 rounded-full bg-sky-600 text-white text-xs font-bold tabular-nums">
                  {selectedContactIds.length} Selected
                </span>

                {currentUser.role !== 'member' && (
                  confirmDeleteSelected ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const count = selectedContactIds.length;
                          if (onDeleteSelectedContacts) {
                            onDeleteSelectedContacts(selectedContactIds);
                          } else {
                            selectedContactIds.forEach((id) => onDeleteContact(id));
                          }
                          setSelectedContactIds([]);
                          setConfirmDeleteSelected(false);
                          setAudienceSavedToast(`Deleted ${count} selected contact(s).`);
                          setTimeout(() => setAudienceSavedToast(null), 4000);
                        }}
                        className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-rose-600 hover:bg-rose-500 text-white"
                      >
                        Confirm Delete ({selectedContactIds.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSelected(false)}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteSelected(true)}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-rose-600 hover:bg-rose-500 text-white inline-flex items-center gap-1.5 shadow-sm"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete Selected ({selectedContactIds.length})</span>
                    </button>
                  )
                )}

                {currentUser.role !== 'member' && onBulkOptContacts && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        onBulkOptContacts('explicit_opt_in', selectedContactIds);
                        setAudienceSavedToast(`Opted-In ${selectedContactIds.length} selected contact(s).`);
                        setTimeout(() => setAudienceSavedToast(null), 3500);
                      }}
                      className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white inline-flex items-center gap-1"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Opt-In</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onBulkOptContacts('opted_out', selectedContactIds);
                        setAudienceSavedToast(`Opted-Out ${selectedContactIds.length} selected contact(s).`);
                        setTimeout(() => setAudienceSavedToast(null), 3500);
                      }}
                      className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-amber-600 hover:bg-amber-500 text-white inline-flex items-center gap-1"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Opt-Out</span>
                    </button>
                  </>
                )}

                {currentUser.role !== 'member' && groups.length > 0 && (
                  <div className="flex items-center gap-1">
                    <select
                      value={bulkGroupTarget || groups[0]?.name || ''}
                      onChange={(e) => setBulkGroupTarget(e.target.value)}
                      className="px-2 py-1.5 text-xs rounded-lg border border-sky-200 dark:border-sky-800 bg-white dark:bg-neutral-900 text-neutral-800 dark:text-neutral-200"
                    >
                      {groups.map((g) => (
                        <option key={g.id} value={g.name}>{g.name}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        const targetGrp = bulkGroupTarget || groups[0]?.name;
                        if (!targetGrp) return;
                        selectedContactIds.forEach((id) => {
                          const c = contacts.find((item) => item.id === id);
                          const nextTags = Array.from(new Set([...(c?.tags || []), targetGrp]));
                          onUpdateContact(id, { group: targetGrp, tags: nextTags });
                        });
                        setAudienceSavedToast(`Assigned ${selectedContactIds.length} contact(s) to group "${targetGrp}".`);
                        setTimeout(() => setAudienceSavedToast(null), 3500);
                      }}
                      className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-sky-300 dark:border-sky-700 bg-white dark:bg-neutral-900 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/40"
                    >
                      Add to Group
                    </button>
                  </div>
                )}

                {canAssignContacts && onRouteContactsToModerator && assignableUsers.length > 0 && (
                  <div className="flex items-center gap-1">
                    <select
                      value={bulkUserActionId || resolvedBulkTargetId}
                      onChange={(e) => setBulkUserActionId(e.target.value)}
                      className="px-2 py-1.5 text-xs rounded-lg border border-purple-200 dark:border-purple-800 bg-white dark:bg-neutral-900 text-neutral-800 dark:text-neutral-200"
                    >
                      {assignableUsers.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} ({u.role})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        const targetUid = bulkUserActionId || resolvedBulkTargetId;
                        if (!targetUid) return;
                        const uObj = assignableUsers.find((u) => u.id === targetUid);
                        onRouteContactsToModerator(targetUid, selectedContactIds);
                        setAudienceSavedToast(
                          `Assigned ${selectedContactIds.length} selected contact(s) to ${uObj?.name || 'User'}.`
                        );
                        setTimeout(() => setAudienceSavedToast(null), 3500);
                      }}
                      className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-purple-600 hover:bg-purple-500 text-white"
                    >
                      Assign User
                    </button>
                  </div>
                )}

                {onSendToBroadcast && (
                  <button
                    type="button"
                    onClick={() => {
                      const chosen = contacts.filter((c) => selectedContactIds.includes(c.id));
                      const eligible = chosen.filter(
                        (c) => c.optInStatus !== 'opted_out' && c.optInStatus !== 'dnc_suppressed'
                      );
                      if (eligible.length === 0) {
                        setAudienceSavedToast('All selected contacts have opted out and cannot receive broadcasts.');
                        setTimeout(() => setAudienceSavedToast(null), 4000);
                        return;
                      }
                      onSendToBroadcast(eligible);
                    }}
                    className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 text-white inline-flex items-center gap-1 shadow-sm"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Send to Broadcast ({selectedContactIds.length})</span>
                  </button>
                )}

                {onSendToCampaign && (
                  <button
                    type="button"
                    onClick={() => {
                      const chosen = contacts.filter((c) => selectedContactIds.includes(c.id));
                      const eligible = chosen.filter(
                        (c) => c.optInStatus !== 'opted_out' && c.optInStatus !== 'dnc_suppressed'
                      );
                      if (eligible.length === 0) {
                        setAudienceSavedToast('All selected contacts have opted out and cannot be added to campaigns.');
                        setTimeout(() => setAudienceSavedToast(null), 4000);
                        return;
                      }
                      onSendToCampaign(eligible);
                    }}
                    className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white inline-flex items-center gap-1 shadow-sm"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    <span>Send to Campaign ({selectedContactIds.length})</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  setSelectedContactIds([]);
                  setConfirmDeleteSelected(false);
                }}
                className="px-2.5 py-1 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white"
              >
                Clear Selection
              </button>
            </div>
          )}

          {/* Quick Batch Selection Bar (50, 100, 200, 300, 400, 500 or Custom N) */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 mr-1">
                Quick Select:
              </span>
              {[50, 100, 200, 300, 400, 500].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    const picked = filteredContacts.slice(0, preset).map((c) => c.id);
                    setSelectedContactIds(picked);
                  }}
                  className={`px-2 py-1 rounded-md font-bold transition-colors ${
                    selectedContactIds.length > 0 && selectedContactIds.length === Math.min(preset, filteredContacts.length)
                      ? 'bg-sky-600 text-white'
                      : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-sky-500/20 hover:text-sky-600'
                  }`}
                >
                  {preset}
                </button>
              ))}
              <div className="inline-flex items-center gap-1 ml-1">
                <input
                  type="number"
                  min={1}
                  max={5000}
                  value={customSelectCount}
                  onChange={(e) => setCustomSelectCount(e.target.value)}
                  className="w-16 px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    const n = Math.max(0, Math.floor(Number(customSelectCount) || 0));
                    setSelectedContactIds(filteredContacts.slice(0, n).map((c) => c.id));
                  }}
                  className="px-2.5 py-1 rounded-md bg-neutral-900 dark:bg-neutral-800 hover:bg-neutral-800 dark:hover:bg-neutral-700 text-white font-semibold"
                >
                  Select N
                </button>
              </div>
              <button
                type="button"
                onClick={() => setSelectedContactIds(filteredContacts.map((c) => c.id))}
                className="px-2 py-1 rounded-md text-sky-600 dark:text-sky-400 font-semibold hover:underline"
              >
                Select All ({filteredContacts.length})
              </button>
              <button
                type="button"
                onClick={() => setSelectedContactIds([])}
                className="px-2 py-1 rounded-md text-neutral-500 hover:underline"
              >
                Clear
              </button>
            </div>
            <div className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 tabular-nums">
              {selectedContactIds.length} selected of {filteredContacts.length} shown
            </div>
          </div>

          {/* Contacts Table */}
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-neutral-50 dark:bg-neutral-950/50 border-b border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-400">
                  <tr>
                    <th className="py-3 pl-4 pr-2 w-8">
                      <input
                        type="checkbox"
                        checked={filteredContacts.length > 0 && filteredContacts.every((c) => selectedContactIds.includes(c.id))}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedContactIds(filteredContacts.map((c) => c.id));
                          } else {
                            setSelectedContactIds([]);
                          }
                        }}
                        aria-label="Select all filtered contacts"
                        className="rounded border-neutral-300 dark:border-neutral-700"
                      />
                    </th>
                    <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Name &amp; Custom Fields</th>
                    <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Phone Number</th>
                    <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Platform &amp; Live Status</th>
                    <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Assigned User</th>
                    <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Opt-In / Opt-Out</th>
                    <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Stage</th>
                    <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/60">
                  {filteredContacts.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 px-4 text-center">
                        <div className="max-w-sm mx-auto space-y-2.5">
                          <Users className="w-7 h-7 text-neutral-400 mx-auto" />
                          <p className="text-xs font-bold text-neutral-700 dark:text-neutral-200">
                            {contacts.length === 0
                              ? 'No contacts saved yet'
                              : 'No contacts match your active filters'}
                          </p>
                          <p className="text-[11px] text-neutral-500">
                            {contacts.length === 0
                              ? 'Add your first contact manually or import a CSV/Excel list to start messaging.'
                              : 'Try adjusting your search query, platform, stage, or group filter.'}
                          </p>
                          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                            {contacts.length === 0 ? (
                              <button
                                type="button"
                                onClick={() => setIsAddModalOpen(true)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Add Contact</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setSearchQuery('');
                                  setSelectedStage('all');
                                  setSelectedOptIn('all');
                                  setSelectedTelegramFilter('all');
                                  setSelectedPlatformFilter('all');
                                  setSelectedChannelStatusFilter('all');
                                  setSelectedAssigneeFilter('all');
                                  setSelectedGroupFilter('all');
                                }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-xs font-semibold text-neutral-700 dark:text-neutral-200"
                              >
                                <span>Clear Filters</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredContacts.map((contact) => {
                      const isOptedOut = contact.optInStatus === 'opted_out' || contact.optInStatus === 'dnc_suppressed';
                      const isChecked = selectedContactIds.includes(contact.id);
                      return (
                        <tr key={contact.id} className="hover:bg-neutral-50/80 dark:hover:bg-neutral-800/30 transition-colors">
                          <td className="py-3 pl-4 pr-2">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedContactIds((prev) =>
                                    prev.includes(contact.id) ? prev : [...prev, contact.id]
                                  );
                                } else {
                                  setSelectedContactIds((prev) => prev.filter((id) => id !== contact.id));
                                }
                              }}
                              aria-label={`Select ${contact.name}`}
                              className="rounded border-neutral-300 dark:border-neutral-700"
                            />
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2.5">
                              <ContactAvatar
                                id={contact.id}
                                name={contact.name}
                                avatarUrl={contact.avatarUrl}
                                size="sm"
                              />
                              <ContactPlatformStatus
                                platform={contact.platform || 'telegram'}
                                isActive={isContactChannelActive(contact)}
                              />
                              <div className="min-w-0">
                                <div className="font-semibold text-neutral-900 dark:text-white flex items-center gap-1.5">
                                  <span>{contact.name}</span>
                                </div>
                                {contact.company && (
                                  <div className="text-[11px] text-neutral-400">{contact.company}</div>
                                )}
                                {contact.customFields && Object.keys(contact.customFields).length > 0 && (
                                  <div className="text-[10px] font-mono text-sky-600 dark:text-sky-400 mt-0.5 truncate max-w-xs">
                                    {Object.entries(contact.customFields)
                                      .slice(0, 3)
                                      .map(([k, v]) => `${k}: ${v}`)
                                      .join(' · ')}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-neutral-600 dark:text-neutral-300">
                            {contact.phoneNumber}
                          </td>
                          <td className="py-3 px-4">
                            {(() => {
                              const contactPlatform: MessagingPlatform = contact.platform || 'telegram';
                              const platMeta = getPlatformMeta(contactPlatform);
                              const isLiveActive = isContactChannelActive(contact);
                              const subtitle =
                                contactPlatform === 'telegram' && contact.telegramUsername
                                  ? `@${contact.telegramUsername}`
                                  : contact.platformConnectionLabel || contact.lastSeen || '';
                              return (
                                <div className="flex flex-col items-start gap-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <ContactPlatformStatus
                                      platform={contactPlatform}
                                      isActive={isLiveActive}
                                      size="sm"
                                    />
                                    <span className="text-[11px] font-semibold text-neutral-800 dark:text-neutral-200">
                                      {platMeta.name}
                                    </span>
                                    {currentUser.role !== 'member' ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onUpdateContact(contact.id, {
                                            channelStatus: isLiveActive ? 'inactive' : 'active',
                                            telegramStatus: isLiveActive ? 'inactive' : 'active',
                                          })
                                        }
                                        title={`Click to set ${isLiveActive ? 'Inactive (Red)' : 'Active (Green)'}`}
                                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-semibold transition-colors ${
                                          isLiveActive
                                            ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25'
                                            : 'border-red-500/30 bg-red-500/15 text-red-700 dark:text-red-300 hover:bg-red-500/25'
                                        }`}
                                      >
                                        <span
                                          className={`w-1.5 h-1.5 rounded-full ${
                                            isLiveActive ? 'bg-emerald-500' : 'bg-red-500'
                                          }`}
                                        />
                                        <span>{isLiveActive ? 'Active' : 'Inactive'}</span>
                                      </button>
                                    ) : (
                                      <span
                                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-semibold ${
                                          isLiveActive
                                            ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                            : 'border-red-500/30 bg-red-500/15 text-red-700 dark:text-red-300'
                                        }`}
                                      >
                                        <span
                                          className={`w-1.5 h-1.5 rounded-full ${
                                            isLiveActive ? 'bg-emerald-500' : 'bg-red-500'
                                          }`}
                                        />
                                        <span>{isLiveActive ? 'Active' : 'Inactive'}</span>
                                      </span>
                                    )}
                                  </div>
                                  {subtitle && (
                                    <span className="text-[10px] text-neutral-500 dark:text-neutral-400 truncate max-w-[180px]">
                                      {subtitle}
                                    </span>
                                  )}
                                </div>
                              );
                            })()}
                          </td>
                          <td className="py-3 px-4">
                            {canAssignContacts ? (
                              <select
                                value={contact.assignedModeratorId || ''}
                                onChange={(e) => {
                                  if (onAssignModerator) {
                                    onAssignModerator(contact.id, e.target.value);
                                  } else {
                                    onUpdateContact(contact.id, { assignedModeratorId: e.target.value || undefined });
                                  }
                                }}
                                className="px-2 py-1 text-[11px] rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-800 dark:text-neutral-200"
                              >
                                <option value="">Unassigned</option>
                                {assignableUsers.map((u) => (
                                  <option key={u.id} value={u.id}>
                                    {u.name} ({u.role})
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className="text-[11px] text-neutral-500">
                                {(() => {
                                  const assigned = allUsers.find((u) => u.id === contact.assignedModeratorId);
                                  return assigned ? `${assigned.name} (${assigned.role})` : 'Unassigned';
                                })()}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2">
                              <span
                                className={`text-[11px] font-medium px-2 py-0.5 rounded ${
                                  isOptedOut
                                    ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                                    : contact.optInStatus === 'explicit_opt_in'
                                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                {isOptedOut
                                  ? 'Opted-Out'
                                  : contact.optInStatus === 'explicit_opt_in'
                                  ? 'Opted-In'
                                  : 'Implicit'}
                              </span>
                              {currentUser.role !== 'member' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUpdateContact(contact.id, {
                                      optInStatus: isOptedOut ? 'explicit_opt_in' : 'opted_out',
                                      optOutTimestamp: isOptedOut ? undefined : new Date().toISOString(),
                                      optOutReason: isOptedOut ? undefined : 'Manual Opt-Out Toggle',
                                    })
                                  }
                                  className="text-[10px] text-neutral-400 hover:text-sky-500 underline"
                                >
                                  {isOptedOut ? 'Re-Opt' : 'Opt-Out'}
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
                              {contact.stage}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {onNavigateToLiveChat && (
                                <button
                                  onClick={() => onNavigateToLiveChat(contact.id)}
                                  title="Open Live Chat with this contact"
                                  className="p-1.5 rounded-md text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950 transition-colors"
                                >
                                  <MessageSquare className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {currentUser.role !== 'member' && (
                                <button
                                  onClick={() => onDeleteContact(contact.id)}
                                  className="p-1.5 rounded-md text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950 transition-colors"
                                  title="Delete Contact"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== SUB-TAB 2: CONTACT GROUPS ==================== */}
      {activeSubTab === 'groups' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-neutral-900 dark:text-white">
                Contact Groups Management
              </h2>
              <p className="text-xs text-neutral-500">
                Organize leads into dedicated groups and launch targeted broadcasts with one click.
              </p>
            </div>

            {currentUser.role !== 'member' && (
              <button
                onClick={() => setIsNewGroupModalOpen(true)}
                className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 text-white hover:bg-sky-500 shadow-sm shrink-0 self-start sm:self-auto whitespace-nowrap"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>Create New Group</span>
              </button>
            )}
          </div>

          {/* Group Cards Grid */}
          {groups.length === 0 ? (
            <div className="p-8 rounded-xl border border-dashed border-neutral-300 dark:border-neutral-700 text-center text-xs text-neutral-500 dark:text-neutral-400">
              No contact groups yet. Click &quot;Create New Group&quot; above to add one.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {groups.map((grp) => {
                const memberCount = contacts.filter(
                  (c) => c.group === grp.name || (c.tags && c.tags.includes(grp.name))
                ).length;

                return (
                  <div
                    key={grp.id}
                    className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 shadow-sm space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-3.5 h-3.5 rounded-full shrink-0"
                          style={{ backgroundColor: grp.color }}
                        />
                        <h3 className="text-sm font-bold text-neutral-900 dark:text-white truncate">
                          {grp.name}
                        </h3>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
                          {memberCount} members
                        </span>

                        {currentUser.role !== 'member' && (
                          confirmDeleteGroupId === grp.id ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleDeleteGroup(grp)}
                                className="px-2 py-0.5 text-[10px] font-semibold rounded bg-rose-600 hover:bg-rose-500 text-white"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteGroupId(null)}
                                className="px-1.5 py-0.5 text-[10px] rounded border border-neutral-300 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteGroupId(grp.id)}
                              title={`Delete group "${grp.name}"`}
                              className="p-1 rounded-md text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-neutral-500 dark:text-neutral-400 line-clamp-2">
                      {grp.description}
                    </p>

                    <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between text-xs">
                      <button
                        onClick={() => {
                          setSelectedGroupFilter(grp.name);
                          setActiveSubTab('directory');
                        }}
                        className="text-sky-600 dark:text-sky-400 font-medium hover:underline"
                      >
                        View Contacts
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== ADD CONTACT MODAL ==================== */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-neutral-900 dark:text-white">
              Add New Contact
            </h3>

            <form onSubmit={handleCreateContactSubmit} className="space-y-3">
              <div>
                <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  Full Name:
                </label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="w-full mt-1 px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950"
                />
              </div>

              <div>
                <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  Phone Number (Local or International):
                </label>
                <div className="flex gap-1.5 mt-1">
                  <select
                    value={defaultCountryCode}
                    onChange={(e) => handleCountryCodeChange(e.target.value)}
                    className="w-24 px-2 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 font-mono"
                  >
                    <option value="">Intl</option>
                    {COUNTRY_DIAL_CODES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    value={formPhone}
                    onChange={(e) => {
                      setFormPhone(e.target.value);
                      setFormPhoneError(null);
                    }}
                    placeholder="01712345678 or +8801712345678"
                    className="flex-1 min-w-0 px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 font-mono"
                  />
                </div>
                {formPhoneError && (
                  <p className="text-[11px] text-rose-500 mt-1">{formPhoneError}</p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                    Messaging Platform:
                  </label>
                  <select
                    value={formPlatform}
                    onChange={(e) => setFormPlatform(e.target.value as MessagingPlatform)}
                    className="w-full mt-1 px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950"
                  >
                    {allowedPlatforms.map((platId) => (
                      <option key={platId} value={platId}>
                        {getPlatformMeta(platId).name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                    Channel Status:
                  </label>
                  <select
                    value={formChannelStatus}
                    onChange={(e) => setFormChannelStatus(e.target.value as ChannelActiveStatus)}
                    className="w-full mt-1 px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950"
                  >
                    <option value="active">Active (Green)</option>
                    <option value="inactive">Inactive (Red)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  Group:
                </label>
                <select
                  value={formGroup}
                  onChange={(e) => setFormGroup(e.target.value)}
                  className="w-full mt-1 px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950"
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.name}>{g.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  Telegram Handle:
                </label>
                <input
                  type="text"
                  value={formTelegram}
                  onChange={(e) => setFormTelegram(e.target.value)}
                  placeholder="@username"
                  className="w-full mt-1 px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 font-mono"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-neutral-100 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-neutral-600 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 text-white hover:bg-sky-500"
                >
                  Save Contact
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== CREATE GROUP MODAL ==================== */}
      {isNewGroupModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-neutral-900 dark:text-white">
              Create Contact Group
            </h3>

            <form onSubmit={handleCreateGroup} className="space-y-3">
              <div>
                <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  Group Name:
                </label>
                <input
                  type="text"
                  required
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  placeholder="e.g. Wholesale Enterprise Clients"
                  className="w-full mt-1 px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950"
                />
              </div>

              <div>
                <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  Description:
                </label>
                <input
                  type="text"
                  value={newGroupDesc}
                  onChange={(e) => setNewGroupDesc(e.target.value)}
                  placeholder="e.g. Regular buyers for bulk updates"
                  className="w-full mt-1 px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950"
                />
              </div>

              <div>
                <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  Color:
                </label>
                <div className="flex items-center gap-3 mt-1">
                  {['#3b82f6', '#10b981', '#8b5cf6', '#f59e0b', '#ec4899', '#06b6d4'].map((col) => (
                    <button
                      key={col}
                      type="button"
                      onClick={() => setNewGroupColor(col)}
                      className={`w-6 h-6 rounded-full border-2 ${newGroupColor === col ? 'border-black dark:border-white scale-110' : 'border-transparent'}`}
                      style={{ backgroundColor: col }}
                    />
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-neutral-100 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => setIsNewGroupModalOpen(false)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-neutral-600 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 text-white hover:bg-sky-500"
                >
                  Create Group
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== SMART CSV / EXCEL INGESTION & OPT-IN COMPLIANCE MODAL ==================== */}
      {isImportModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-2xl p-6 max-w-2xl w-full shadow-2xl space-y-4 my-8">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <div>
                <h3 className="text-base font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-500" />
                  <span>CSV / Excel Import &amp; Compliance Merge</span>
                </h3>
                <p className="text-xs text-neutral-500 mt-0.5">
                  E.164 normalization, merge into existing CRM contacts, and strict Opt-In / Opt-Out enforcement.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsImportModalOpen(false)}
                className="text-neutral-400 hover:text-neutral-200 text-sm"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Default Consent Policy (when CSV omits consent column):
                </label>
                <select
                  value={importDefaultOptIn}
                  onChange={(e) => setImportDefaultOptIn(e.target.value as OptInStatus)}
                  className="w-full text-xs px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
                >
                  <option value="explicit_opt_in">Explicit Opt-In (Verified Consent Lead)</option>
                  <option value="implicit_opt_in">Implicit Opt-In (Send Opt-Out Notice)</option>
                  <option value="opted_out">Opted-Out (Suppress Broadcasts)</option>
                </select>
              </div>

              <div className="flex flex-col justify-end">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadSampleCSV}
                    className="flex-1 px-3 py-2 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 text-sky-500" />
                    <span>Sample .csv</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadSampleExcel}
                    className="flex-1 px-3 py-2 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Sample .xlsx</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Default Country Dial Code (for local CSV numbers):
                </label>
                <select
                  value={defaultCountryCode}
                  onChange={(e) => handleCountryCodeChange(e.target.value)}
                  className="w-full text-xs px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 font-mono"
                >
                  <option value="">International Only (+ / 00)</option>
                  {COUNTRY_DIAL_CODES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col justify-end">
                <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300 p-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950">
                  <input
                    type="checkbox"
                    checked={importRunMtprotoCheck}
                    onChange={(e) => setImportRunMtprotoCheck(e.target.checked)}
                    className="accent-sky-600"
                  />
                  <span>
                    Verify Telegram registration via MTProto on import
                  </span>
                </label>
              </div>
            </div>

            <div>
              <input
                type="file"
                accept=".csv,.xlsx,.xls"
                onChange={handleSpreadsheetUpload}
                className="w-full text-xs p-3 rounded-lg border border-dashed border-sky-400 bg-sky-50/40 dark:bg-sky-950/20 cursor-pointer"
              />
              <p className="text-[11px] text-neutral-400 mt-1">
                Supports <span className="font-mono">.csv</span>, <span className="font-mono">.xlsx</span>, and <span className="font-mono">.xls</span>. Existing opted-out/DNC contacts are never re-opted-in by CSV re-imports.
              </p>
            </div>

            {importError && (
              <div className="p-3 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{importError}</span>
              </div>
            )}

            {importSummary && (
              <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 space-y-3 text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
                  <div className="p-2 rounded bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
                    <div className="text-[10px] text-neutral-400">Total Rows</div>
                    <div className="font-bold tabular-nums">{importSummary.totalRows}</div>
                  </div>
                  <div className="p-2 rounded bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
                    <div className="text-[10px] text-neutral-400">Valid New</div>
                    <div className="font-bold tabular-nums text-emerald-600">{importSummary.validNew}</div>
                  </div>
                  <div className="p-2 rounded bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
                    <div className="text-[10px] text-neutral-400">Existing Merge</div>
                    <div className="font-bold tabular-nums text-sky-600">{importSummary.mergedExisting}</div>
                  </div>
                  <div className="p-2 rounded bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
                    <div className="text-[10px] text-neutral-400">Opt-Out Enforced</div>
                    <div className="font-bold tabular-nums text-rose-600">{importSummary.optOutPreserved}</div>
                  </div>
                  <div className="p-2 rounded bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
                    <div className="text-[10px] text-neutral-400">CSV Duplicates</div>
                    <div className="font-bold tabular-nums text-amber-600">{importSummary.duplicatesSkipped}</div>
                  </div>
                </div>

                {csvPreviewRows.length > 0 && (
                  <div className="max-h-36 overflow-y-auto border border-neutral-200 dark:border-neutral-800 rounded-lg bg-white dark:bg-neutral-900">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-neutral-100 dark:bg-neutral-800/80 text-neutral-500">
                        <tr>
                          <th className="py-1.5 px-2.5">Name</th>
                          <th className="py-1.5 px-2.5">Phone (E.164)</th>
                          <th className="py-1.5 px-2.5">Action</th>
                          <th className="py-1.5 px-2.5">Compliance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/60">
                        {csvPreviewRows.slice(0, 6).map((r, idx) => (
                          <tr key={idx}>
                            <td className="py-1.5 px-2.5 font-medium truncate max-w-[130px]">{r.name}</td>
                            <td className="py-1.5 px-2.5 font-mono tabular-nums">{r.phoneNumber}</td>
                            <td className="py-1.5 px-2.5">
                              <span className={r.isExistingMerge ? 'text-sky-600 font-semibold' : 'text-emerald-600 font-semibold'}>
                                {r.isExistingMerge ? 'Merge Existing' : 'New Contact'}
                              </span>
                            </td>
                            <td className="py-1.5 px-2.5">
                              <span
                                className={
                                  r.optInStatus === 'opted_out' || r.optInStatus === 'dnc_suppressed'
                                    ? 'text-rose-600 font-semibold'
                                    : r.optInStatus === 'implicit_opt_in'
                                    ? 'text-amber-600'
                                    : 'text-emerald-600'
                                }
                              >
                                {r.complianceAction === 'opt_out_preserved'
                                  ? 'Opt-Out Preserved'
                                  : r.complianceAction === 'opt_out_applied'
                                  ? 'Opt-Out Applied'
                                  : r.optInStatus === 'opted_out'
                                  ? 'Opted-Out'
                                  : r.optInStatus === 'dnc_suppressed'
                                  ? 'DNC Suppressed'
                                  : r.optInStatus === 'implicit_opt_in'
                                  ? 'Implicit Opt-In'
                                  : 'Explicit Opt-In'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {importSummary.detectedVariables.length > 0 && (
                  <div className="text-[11px] text-neutral-600 dark:text-neutral-300">
                    Detected Campaign Variables:{' '}
                    <span className="font-mono text-sky-600 dark:text-sky-400">
                      {importSummary.detectedVariables.map((v) => `{{${v}}}`).join(', ')}
                    </span>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                    Save as Reusable Audience List Name:
                  </label>
                  <input
                    type="text"
                    value={importAudienceName}
                    onChange={(e) => setImportAudienceName(e.target.value)}
                    className="w-full text-xs px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-neutral-100 dark:border-neutral-800">
              <button
                type="button"
                onClick={() => setIsImportModalOpen(false)}
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-neutral-600 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={importing || csvPreviewRows.length === 0}
                onClick={handleConfirmImport}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-40 whitespace-nowrap"
              >
                {importing ? 'Processing...' : `Import & Merge ${csvPreviewRows.length} Contacts`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== DELETE ALL CONTACTS CONFIRMATION MODAL ==================== */}
      {isDeleteAllModalOpen && onDeleteAllContacts && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
                  Delete All Contacts ({contacts.length})?
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                  This clears all processed contacts and synced conversation threads from the shared workspace. You can import new contacts anytime.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
              <button
                type="button"
                onClick={() => setIsDeleteAllModalOpen(false)}
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteAllContacts();
                  setSelectedContactIds([]);
                  setIsDeleteAllModalOpen(false);
                  setAudienceSavedToast('All contacts deleted after processing.');
                  setTimeout(() => setAudienceSavedToast(null), 4000);
                }}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white"
              >
                Confirm Delete All
              </button>
            </div>
          </div>
        </div>
      )}
      {onDeduplicateContacts && (
        <DuplicateContactsModal
          isOpen={isDuplicatesModalOpen}
          resolvedDuplicateGroups={resolvedDuplicateGroups}
          totalDuplicateContactCount={totalDuplicateContactCount}
          selectedDuplicateIds={selectedDuplicateIds}
          dupErrorMsg={dupErrorMsg}
          confirmDupDeleteMode={confirmDupDeleteMode}
          isDeduplicating={isDeduplicating}
          chats={chats}
          onClose={() => {
            setConfirmDupDeleteMode(null);
            setIsDuplicatesModalOpen(false);
          }}
          onSetConfirmMode={setConfirmDupDeleteMode}
          onToggleSelectAll={() => {
            const allIds = resolvedDuplicateGroups.flatMap((g) => g.duplicateIds);
            setSelectedDuplicateIds((prev) => (prev.length === allIds.length ? [] : allIds));
          }}
          onToggleGroupDups={handleToggleGroupDups}
          onToggleSelectDup={handleToggleSelectDup}
          onKeepAsOriginal={(groupId, newKeepId, prevKeepId) => {
            setDupKeepOverrides((prev) => ({ ...prev, [groupId]: newKeepId }));
            setSelectedDuplicateIds((prev) => [...prev.filter((id) => id !== newKeepId), prevKeepId]);
          }}
          onExecuteDeduplicate={(mode) => void handleExecuteDeduplicate(mode)}
        />
      )}
    </div>
  );
};
