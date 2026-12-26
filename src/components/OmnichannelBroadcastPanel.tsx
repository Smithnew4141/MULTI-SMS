import React, { useState, useEffect, useMemo } from 'react';
import { openAuthenticatedEventSource } from '../utils/sseClient';
import {
  Send,
  Search,
  Users,
  UserCheck,
  CheckCircle2,
  AlertCircle,
  MessageSquare,
  PlugZap,
  Sparkles,
  RefreshCw,
  Eye,
  FileSpreadsheet,
  GripVertical,
  UserPlus,
  Trash2,
  X,
} from 'lucide-react';
import { BroadcastMessageComposer } from './BroadcastMessageComposer';
import { BroadcastPreflightModal } from './BroadcastPreflightModal';
import { BridgePoolPolicyPanel } from './BridgePoolPolicyPanel';
import { ResizableSection } from './ResizableSection';
import { getSplitRatio, saveSplitRatio } from '../services/layoutService';
import {
  Contact,
  UserAccount,
  UserbotSession,
  OmnichannelConnection,
  OmnichannelDispatchRecord,
  MessagingPlatform,
  OmnichannelPlatform,
  BotConsentStatusResponse,
  OptInLead,
  BroadcastImportPayload,
} from '../types';
import {
  OMNICHANNEL_PLATFORMS,
  PlatformLogo,
  ContactPlatformStatus,
  getPlatformMeta,
} from './PlatformBadge';
import { parseUploadedSpreadsheet } from '../services/telegramService';
import {
  canAssignContactsToTeam,
  canUseIntegrationPlatform,
  getOperationalAccess,
} from '../utils/rbac';
import { isContactChannelActive } from '../utils/customerIdentity';

interface OmnichannelBroadcastPanelProps {
  contacts: Contact[];
  currentUser: UserAccount;
  allUsers: UserAccount[];
  authToken: string | null;
  userbotSessions: UserbotSession[];
  botStatus: BotConsentStatusResponse | null;
  optInLeads?: OptInLead[];
  onRefreshOptInLeads?: () => void;
  onCreateTelegramCampaign: (campaignData: any) => Promise<void> | void;
  onRouteContactsToModerator?: (moderatorId: string, scope: 'all' | 'unassigned' | string[]) => number | void;
  onUpdateContact?: (id: string, updates: Partial<Contact>) => void;
  onAddContactsToCrm?: (contacts: Partial<Contact>[]) => string[] | void;
  pendingBroadcastImport?: BroadcastImportPayload | null;
  onConsumePendingBroadcastImport?: () => void;
  broadcastQueueContactIds?: string[];
  onAddToBroadcastQueue?: (ids: string[]) => void;
  onRemoveFromBroadcastQueue?: (ids: string[]) => void;
  onClearBroadcastQueue?: () => void;
  broadcastCompletionNotice?: string | null;
  onDismissBroadcastCompletionNotice?: () => void;
  onCrmSyncedFromServer?: (payload: { contacts?: Contact[]; chats?: Record<string, any[]> }) => void;
  onNavigateToIntegrations?: () => void;
  onNavigateToLiveChat?: (contactId?: string) => void;
}

const SELECTION_PRESETS = [50, 100, 200, 300, 400, 500] as const;

const ALL_BROADCAST_PLATFORMS: Array<{ id: MessagingPlatform; name: string }> = [
  { id: 'telegram', name: 'Telegram' },
  ...OMNICHANNEL_PLATFORMS.map((p) => ({ id: p.id, name: p.name })),
];

export const OmnichannelBroadcastPanel: React.FC<OmnichannelBroadcastPanelProps> = ({
  contacts,
  currentUser,
  allUsers,
  authToken,
  userbotSessions,
  botStatus,
  optInLeads = [],
  onRefreshOptInLeads,
  onCreateTelegramCampaign,
  onRouteContactsToModerator,
  onUpdateContact,
  onAddContactsToCrm,
  pendingBroadcastImport,
  onConsumePendingBroadcastImport,
  broadcastQueueContactIds = [],
  onAddToBroadcastQueue,
  onRemoveFromBroadcastQueue,
  onClearBroadcastQueue,
  broadcastCompletionNotice = null,
  onDismissBroadcastCompletionNotice,
  onCrmSyncedFromServer,
  onNavigateToIntegrations,
  onNavigateToLiveChat,
}) => {
  const canAssignContacts = canAssignContactsToTeam(currentUser);
  const canOpenLiveChatFromBroadcast = getOperationalAccess(currentUser) !== 'none';

  const visibleBroadcastPlatforms = useMemo(
    () =>
      ALL_BROADCAST_PLATFORMS.filter((p) =>
        currentUser.role === 'editor' ? canUseIntegrationPlatform(currentUser, p.id) : true
      ),
    [currentUser]
  );

  const [connections, setConnections] = useState<OmnichannelConnection[]>([]);
  const [dispatches, setDispatches] = useState<OmnichannelDispatchRecord[]>([]);
  const [loadingConnections, setLoadingConnections] = useState(false);

  // Target Platform & Message State
  const [sendPlatform, setSendPlatform] = useState<MessagingPlatform>(
    () => visibleBroadcastPlatforms[0]?.id || 'whatsapp'
  );
  const [telegramEngine, setTelegramEngine] = useState<'mtproto' | 'bot_api'>('mtproto');
  const [selectedConnectionIds, setSelectedConnectionIds] = useState<string[]>([]);
  const [selectedTelegramSessionIds, setSelectedTelegramSessionIds] = useState<string[]>([]);
  const [messageText, setMessageText] = useState(
    'Hello {{name}}, we have an exclusive update for you. Reply anytime to chat directly with our team!'
  );
  const [rotationEnabled, setRotationEnabled] = useState(false);
  const [messageVariants, setMessageVariants] = useState<string[]>([
    'Hello {{name}}, we have an exclusive update for you. Reply anytime to chat directly with our team!',
    'Hi {{name}}, reaching out from {{company}} — reply anytime if you would like more details!',
  ]);
  const [showPreflightModal, setShowPreflightModal] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [lastDispatch, setLastDispatch] = useState<OmnichannelDispatchRecord | null>(null);
  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (visibleBroadcastPlatforms.length > 0 && !visibleBroadcastPlatforms.some((p) => p.id === sendPlatform)) {
      setSendPlatform(visibleBroadcastPlatforms[0].id);
    }
  }, [visibleBroadcastPlatforms, sendPlatform]);

  // Contact Picker State (from Contact Management)
  const [searchQuery, setSearchQuery] = useState('');
  const [platformFilter, setPlatformFilter] = useState<'all' | MessagingPlatform | 'has_email'>('all');
  const [channelStateFilter, setChannelStateFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>([]);
  const [customSelectCount, setCustomSelectCount] = useState<string>('50');
  const [contactPageSize, setContactPageSize] = useState<number>(100);
  const [isImportingSpreadsheet, setIsImportingSpreadsheet] = useState(false);
  const excelInputRef = React.useRef<HTMLInputElement | null>(null);

  // Import from Contact Management Modal state
  const [showImportModal, setShowImportModal] = useState(false);
  const [importSearchQuery, setImportSearchQuery] = useState('');
  const [importPlatformFilter, setImportPlatformFilter] = useState<'all' | MessagingPlatform | 'has_email'>('all');
  const [importChannelStateFilter, setImportChannelStateFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [importAssigneeFilter, setImportAssigneeFilter] = useState<string>('all');
  const [importSelectedIds, setImportSelectedIds] = useState<string[]>([]);
  const [importCustomCount, setImportCustomCount] = useState<string>('50');
  const [importPageSize, setImportPageSize] = useState<number>(100);

  const broadcastQueueSet = useMemo(
    () => new Set(broadcastQueueContactIds),
    [broadcastQueueContactIds]
  );

  // Keep selectedContactIds aligned when items are cleared from the Broadcast queue
  useEffect(() => {
    setSelectedContactIds((prev) => {
      const next = prev.filter((id) => broadcastQueueSet.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [broadcastQueueSet]);

  useEffect(() => {
    if (!pendingBroadcastImport) return;
    const ids = Array.isArray(pendingBroadcastImport.contactIds) ? pendingBroadcastImport.contactIds : [];
    setSearchQuery('');
    setPlatformFilter('all');
    setChannelStateFilter('all');
    setAssigneeFilter('all');
    if (ids.length > 0) {
      onAddToBroadcastQueue?.(ids);
      setSelectedContactIds((prev) => Array.from(new Set([...prev, ...ids])));
      setContactPageSize((prev) => Math.max(prev, ids.length + 50));
    }
    if (pendingBroadcastImport.preferredPlatform && pendingBroadcastImport.preferredPlatform !== 'all') {
      if (currentUser.role !== 'editor' || canUseIntegrationPlatform(currentUser, pendingBroadcastImport.preferredPlatform)) {
        setSendPlatform(pendingBroadcastImport.preferredPlatform);
      }
    }
    setStatusBanner({
      type: 'success',
      text: `Imported ${ids.length} contact(s) from "${pendingBroadcastImport.sourceLabel}" into Broadcast. They will be cleared from this list once the broadcast completes (kept safely in Contact Management).`,
    });
    onConsumePendingBroadcastImport?.();
  }, [pendingBroadcastImport, onConsumePendingBroadcastImport, onAddToBroadcastQueue]);

  // Assign Selected Contacts to Designated User
  const assignableUsers = useMemo(
    () => allUsers.filter((u) => u.status !== 'suspended'),
    [allUsers]
  );
  const [targetAssignUserId, setTargetAssignUserId] = useState<string>(
    assignableUsers.find((u) => u.role === 'moderator')?.id || assignableUsers[0]?.id || ''
  );

  useEffect(() => {
    if (!targetAssignUserId && assignableUsers.length > 0) {
      setTargetAssignUserId(assignableUsers[0].id);
    }
  }, [assignableUsers, targetAssignUserId]);

  // Draggable split ratio between Contact List (left) and Bulk Dispatch (right)
  const splitContainerRef = React.useRef<HTMLDivElement>(null);
  const [leftSplitPct, setLeftSplitPct] = useState<number>(() => getSplitRatio('broadcast_main_split', 58));
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);

  const startSplitDrag = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const initialPct = leftSplitPct;
    const width = splitContainerRef.current?.clientWidth || 1100;
    setIsDraggingSplit(true);
    let latest = initialPct;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      latest = Math.max(25, Math.min(78, Math.round(initialPct + (dx / Math.max(400, width)) * 100)));
      setLeftSplitPct(latest);
    };
    const onUp = () => {
      setIsDraggingSplit(false);
      saveSplitRatio('broadcast_main_split', latest);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const fetchOmnichannelState = async () => {
    if (!authToken) return;
    setLoadingConnections(true);
    try {
      const res = await fetch('/api/omnichannel/state', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setConnections(Array.isArray(data.connections) ? data.connections : []);
        setDispatches(Array.isArray(data.dispatches) ? data.dispatches : []);
      }
    } catch {
    } finally {
      setLoadingConnections(false);
    }
  };

  useEffect(() => {
    void fetchOmnichannelState();
  }, [authToken]);

  useEffect(() => {
    return openAuthenticatedEventSource(authToken, (evt) => {
      const refresh = () => {
        void fetchOmnichannelState();
      };
      evt.addEventListener('omnichannel:sync', refresh);
    });
  }, [authToken]);

  const healthyUserbots = useMemo(
    () =>
      userbotSessions.filter(
        (s) =>
          (s.isConnected || Boolean(s.isLiveTelegramClient)) &&
          s.healthStatus === 'active' &&
          s.spambotStatus !== 'banned' &&
          s.spambotStatus !== 'limited'
      ),
    [userbotSessions]
  );

  const activeTelegramBots = useMemo(
    () => (botStatus?.activeBots || []).filter((b) => b.enabled && b.status === 'active'),
    [botStatus]
  );

  const activeConnectionsForSendPlatform = useMemo(
    () =>
      sendPlatform === 'telegram'
        ? []
        : connections.filter((c) => c.platform === sendPlatform && c.status === 'active'),
    [connections, sendPlatform]
  );

  useEffect(() => {
    if (sendPlatform === 'telegram') {
      const ids = healthyUserbots.map((s) => s.id);
      setSelectedTelegramSessionIds((prev) => {
        const kept = prev.filter((id) => ids.includes(id));
        return kept.length > 0 ? kept : ids;
      });
    } else {
      const ids = activeConnectionsForSendPlatform.map((c) => c.id);
      setSelectedConnectionIds((prev) => {
        const kept = prev.filter((id) => ids.includes(id));
        return kept.length > 0 ? kept : ids;
      });
    }
  }, [sendPlatform, activeConnectionsForSendPlatform, healthyUserbots]);

  const queuedContacts = useMemo(
    () => contacts.filter((c) => !c.isArchived && broadcastQueueSet.has(c.id)),
    [contacts, broadcastQueueSet]
  );

  const totalCrmContactsCount = useMemo(
    () => contacts.filter((c) => !c.isArchived).length,
    [contacts]
  );

  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return queuedContacts.filter((c) => {
      const p: MessagingPlatform = c.platform || 'telegram';
      if (platformFilter === 'has_email') {
        if (!c.email && c.customFields?.categoryPlatform !== 'email') return false;
      } else if (platformFilter !== 'all' && p !== platformFilter) {
        return false;
      }
      const active = isContactChannelActive(c);
      if (channelStateFilter === 'active' && !active) return false;
      if (channelStateFilter === 'inactive' && active) return false;
      if (assigneeFilter === 'unassigned' && c.assignedModeratorId) return false;
      if (assigneeFilter !== 'all' && assigneeFilter !== 'unassigned' && c.assignedModeratorId !== assigneeFilter) {
        return false;
      }
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.phoneNumber.toLowerCase().includes(q) ||
        (c.company || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q)
      );
    });
  }, [queuedContacts, searchQuery, platformFilter, channelStateFilter, assigneeFilter]);

  const importModalContacts = useMemo(() => {
    const q = importSearchQuery.trim().toLowerCase();
    return contacts.filter((c) => {
      if (c.isArchived) return false;
      const p: MessagingPlatform = c.platform || 'telegram';
      if (importPlatformFilter === 'has_email') {
        if (!c.email && c.customFields?.categoryPlatform !== 'email') return false;
      } else if (importPlatformFilter !== 'all' && p !== importPlatformFilter) {
        return false;
      }
      const active = isContactChannelActive(c);
      if (importChannelStateFilter === 'active' && !active) return false;
      if (importChannelStateFilter === 'inactive' && active) return false;
      if (importAssigneeFilter === 'unassigned' && c.assignedModeratorId) return false;
      if (importAssigneeFilter !== 'all' && importAssigneeFilter !== 'unassigned' && c.assignedModeratorId !== importAssigneeFilter) {
        return false;
      }
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.phoneNumber.toLowerCase().includes(q) ||
        (c.company || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q)
      );
    });
  }, [contacts, importSearchQuery, importPlatformFilter, importChannelStateFilter, importAssigneeFilter]);

  const importSelectedSet = useMemo(() => new Set(importSelectedIds), [importSelectedIds]);

  const openImportModal = () => {
    setImportSearchQuery('');
    setImportPlatformFilter('all');
    setImportChannelStateFilter('all');
    setImportAssigneeFilter('all');
    setImportSelectedIds([]);
    setImportPageSize(100);
    setShowImportModal(true);
  };

  const handleConfirmImportFromCrm = () => {
    if (importSelectedIds.length === 0) return;
    onAddToBroadcastQueue?.(importSelectedIds);
    setSelectedContactIds((prev) => Array.from(new Set([...prev, ...importSelectedIds])));
    setContactPageSize((prev) => Math.max(prev, queuedContacts.length + importSelectedIds.length + 20));
    setSearchQuery('');
    setPlatformFilter('all');
    setChannelStateFilter('all');
    setAssigneeFilter('all');
    setStatusBanner({
      type: 'success',
      text: `Imported ${importSelectedIds.length} contact(s) from Contact Management into Broadcast. They will automatically clear from this list once the broadcast completes (never deleted from Contact Management).`,
    });
    setShowImportModal(false);
    setImportSelectedIds([]);
  };

  const selectedSet = useMemo(() => new Set(selectedContactIds), [selectedContactIds]);

  const handleToggleContact = (id: string) => {
    setSelectedContactIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSelectCount = (count: number) => {
    const safeCount = Math.max(0, Math.floor(count));
    if (safeCount === 0) {
      setSelectedContactIds([]);
      return;
    }
    const picked = filteredContacts.slice(0, safeCount).map((c) => c.id);
    setSelectedContactIds(picked);
    setStatusBanner({
      type: 'success',
      text: `Selected ${picked.length} contact(s) from the Broadcast queue (${filteredContacts.length} matching).`,
    });
  };

  const handleAssignContacts = (overrideCount?: number) => {
    if (!canAssignContacts || !onRouteContactsToModerator) return;
    if (!targetAssignUserId) {
      setStatusBanner({ type: 'error', text: 'Select a target team user first.' });
      return;
    }
    const idsToAssign =
      overrideCount !== undefined
        ? filteredContacts.slice(0, overrideCount).map((c) => c.id)
        : selectedContactIds;
    if (idsToAssign.length === 0) {
      setStatusBanner({ type: 'error', text: 'Select contacts from the Contact List first.' });
      return;
    }
    if (overrideCount !== undefined) {
      setSelectedContactIds(idsToAssign);
    }
    const assignedCount = onRouteContactsToModerator(targetAssignUserId, idsToAssign);
    const userObj = assignableUsers.find((u) => u.id === targetAssignUserId);
    setStatusBanner({
      type: 'success',
      text: `Assigned ${assignedCount ?? idsToAssign.length} contact(s) to ${userObj?.name || 'User'} (@${userObj?.username || ''}). They can chat directly with these customers in Customer Live Chat.`,
    });
  };

  const activeOptInLeads = useMemo(
    () => optInLeads.filter((l) => l.optInStatus !== 'opted_out' && Boolean(l.phoneNumber || l.handle || l.email)),
    [optInLeads]
  );

  const platformReadinessCounts = useMemo(() => {
    const map: Record<MessagingPlatform, number> = {
      telegram:
        userbotSessions.filter((s) => s.isConnected && s.healthStatus === 'active').length +
        (botStatus?.activeBots || []).filter((b) => b.enabled && b.status === 'active').length,
      whatsapp: 0,
      viber: 0,
      textnow: 0,
      google_voice: 0,
      instagram: 0,
      sms: 0,
      messenger: 0,
      tiktok: 0,
      snapchat: 0,
    };
    for (const c of connections) {
      if (c.status === 'active') {
        map[c.platform] = (map[c.platform] || 0) + 1;
      }
    }
    return map;
  }, [connections, userbotSessions, botStatus]);

  const previewContact = useMemo(() => {
    const firstSelected = queuedContacts.find((c) => selectedContactIds.includes(c.id));
    return firstSelected || queuedContacts[0] || contacts[0] || null;
  }, [queuedContacts, contacts, selectedContactIds]);

  const effectiveVariants = useMemo(() => {
    if (!rotationEnabled) {
      return messageText.trim() ? [messageText.trim()] : [];
    }
    return messageVariants.map((v) => v.trim()).filter(Boolean);
  }, [rotationEnabled, messageText, messageVariants]);

  const preflightStats = useMemo(() => {
    const selectedContacts = contacts.filter((c) => selectedSet.has(c.id));
    let activeCount = 0;
    let inactiveCount = 0;
    let optedOutCount = 0;
    for (const c of selectedContacts) {
      if (c.optInStatus === 'opted_out' || c.optInStatus === 'dnc_suppressed') {
        optedOutCount += 1;
      }
      if (isContactChannelActive(c)) activeCount += 1;
      else inactiveCount += 1;
    }
    const deliverable = Math.max(0, selectedContacts.length - optedOutCount);
    const senderAccountCount =
      sendPlatform === 'telegram'
        ? telegramEngine === 'bot_api'
          ? Math.max(1, activeTelegramBots.length)
          : Math.max(1, selectedTelegramSessionIds.length || healthyUserbots.length)
        : Math.max(1, selectedConnectionIds.length || activeConnectionsForSendPlatform.length);
    // Estimate: Telegram uses ~3s avg delay per message across pool; omnichannel sends batches of 4 (~0.7s/batch)
    const estimatedSeconds =
      sendPlatform === 'telegram'
        ? Math.ceil((deliverable * 3) / senderAccountCount)
        : Math.ceil(deliverable / 4) * 1.2;
    return {
      totalSelected: selectedContacts.length,
      activeCount,
      inactiveCount,
      optedOutCount,
      senderAccountCount,
      estimatedSeconds,
    };
  }, [
    contacts,
    selectedSet,
    sendPlatform,
    telegramEngine,
    activeTelegramBots.length,
    selectedTelegramSessionIds.length,
    healthyUserbots.length,
    selectedConnectionIds.length,
    activeConnectionsForSendPlatform.length,
  ]);

  const previewContactsList = useMemo(() => {
    const selected = queuedContacts.filter((c) => selectedSet.has(c.id));
    if (selected.length > 0) return selected.slice(0, 3);
    if (queuedContacts.length > 0) return queuedContacts.slice(0, 3);
    return contacts.slice(0, 3);
  }, [queuedContacts, selectedSet, contacts]);

  const handleSyncAndSelectOptInLeads = () => {
    if (activeOptInLeads.length === 0) {
      setStatusBanner({
        type: 'warning',
        text: 'No opted-in promotional user leads found yet. Users who apply or opt in via platform sign-up appear here automatically.',
      });
      return;
    }

    const normDigits = (val?: string) => (val ? val.replace(/\D/g, '') : '');
    const matchedIds: string[] = [];
    const missingForCrm: Partial<Contact>[] = [];

    for (const lead of activeOptInLeads) {
      const leadDigits = normDigits(lead.phoneNumber);
      const leadEmail = (lead.email || '').trim().toLowerCase();
      const leadHandle = (lead.handle || '').replace(/^@+/, '').trim().toLowerCase();

      const existing = contacts.find((c) => {
        const cDigits = normDigits(c.phoneNumber);
        if (leadDigits && cDigits && (cDigits === leadDigits || (leadDigits.length >= 8 && cDigits.endsWith(leadDigits.slice(-8))))) {
          return true;
        }
        if (leadEmail && c.email && c.email.toLowerCase() === leadEmail) return true;
        if (leadHandle && c.telegramUsername && c.telegramUsername.replace(/^@+/, '').toLowerCase() === leadHandle) {
          return true;
        }
        return false;
      });

      if (existing) {
        matchedIds.push(existing.id);
      } else {
        const mappedPlatform: MessagingPlatform =
          lead.platform === 'facebook'
            ? 'messenger'
            : lead.platform === 'gmail'
            ? 'telegram'
            : lead.platform === 'instagram'
            ? 'instagram'
            : (lead.platform as MessagingPlatform);
        missingForCrm.push({
          name: lead.name || lead.handle || lead.phoneNumber || lead.email || 'Opt-In Lead',
          phoneNumber: lead.phoneNumber || (lead.handle ? `@${lead.handle.replace(/^@+/, '')}` : lead.email || ''),
          email: lead.email,
          telegramUsername: lead.platform === 'telegram' && lead.handle ? lead.handle.replace(/^@+/, '') : undefined,
          platform: mappedPlatform,
          hasTelegram: lead.platform === 'telegram',
          channelStatus: 'active',
          telegramStatus: 'active',
          optInStatus: 'explicit_opt_in',
          stage: 'lead',
          group: 'Opt-In Promotional Leads',
          tags: ['Opt-In Lead', lead.platform],
        });
      }
    }

    if (missingForCrm.length > 0 && onAddContactsToCrm) {
      const createdOrMergedIds = onAddContactsToCrm(missingForCrm);
      const combinedIds = Array.from(
        new Set([...matchedIds, ...(Array.isArray(createdOrMergedIds) ? createdOrMergedIds : [])])
      );
      if (combinedIds.length > 0) {
        onAddToBroadcastQueue?.(combinedIds);
        setSelectedContactIds(combinedIds);
      }
      setStatusBanner({
        type: 'success',
        text: `Synced ${missingForCrm.length} new Opt-In Lead(s) into CRM and imported ${combinedIds.length || matchedIds.length} contact(s) into Broadcast.`,
      });
    } else if (matchedIds.length > 0) {
      const uniqueMatched = Array.from(new Set(matchedIds));
      onAddToBroadcastQueue?.(uniqueMatched);
      setSelectedContactIds(uniqueMatched);
      setStatusBanner({
        type: 'success',
        text: `Imported ${uniqueMatched.length} Opt-In / Promotional user lead(s) into Broadcast and selected them.`,
      });
    } else {
      setStatusBanner({
        type: 'warning',
        text: `${activeOptInLeads.length} Opt-In Lead(s) exist, but could not be added without CRM write permission.`,
      });
    }
  };

  const handleImportBroadcastExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsImportingSpreadsheet(true);
    try {
      const rows = await parseUploadedSpreadsheet(file);
      if (!Array.isArray(rows) || rows.length === 0) {
        setStatusBanner({
          type: 'error',
          text: 'The uploaded Excel/CSV file appears to be empty.',
        });
        return;
      }

      const pickField = (row: Record<string, any>, candidates: string[]): string => {
        for (const cand of candidates) {
          if (row[cand] !== undefined && row[cand] !== null && String(row[cand]).trim() !== '') {
            return String(row[cand]).trim();
          }
        }
        const entries = Object.entries(row);
        for (const cand of candidates) {
          const lower = cand.toLowerCase();
          const hit = entries.find(([k]) => k.toLowerCase() === lower);
          if (hit && hit[1] !== undefined && hit[1] !== null && String(hit[1]).trim() !== '') {
            return String(hit[1]).trim();
          }
        }
        return '';
      };

      const stamp = Date.now();
      const parsedContacts: Partial<Contact>[] = [];
      const detectedCrmPlatforms = new Set<MessagingPlatform>();

      rows.forEach((rawRow: Record<string, any>, idx: number) => {
        const rawPlatform = pickField(rawRow, ['Platform', 'Channel', 'Category', 'platform']).toLowerCase();
        const name = pickField(rawRow, ['Name', 'Business Name', 'Full Name', 'Contact Name', 'Title', 'name']) || `Imported Lead ${idx + 1}`;
        const phone = pickField(rawRow, ['Phone Number', 'Phone', 'Mobile', 'WhatsApp', 'Telegram Phone', 'phoneNumber', 'phone']);
        const email = pickField(rawRow, ['Email Address', 'Email', 'E-mail', 'email']);
        const username = pickField(rawRow, ['Username', 'Handle', 'Telegram Username', 'username']).replace(/^@+/, '');
        const platformId = pickField(rawRow, ['ID Number', 'ID', 'Place ID', 'Platform ID', 'UID', 'platformId']);
        const address = pickField(rawRow, ['Address', 'Location', 'address']);
        const website = pickField(rawRow, ['Website', 'URL', 'website']);
        const source = pickField(rawRow, ['Source', 'source']) || `Excel Import (${file.name})`;
        const statusRaw = pickField(rawRow, ['Status', 'status']).toLowerCase();

        if (!phone && !email && !username && !platformId) return;

        let crmPlatform: MessagingPlatform = 'whatsapp';
        let categoryTag = 'WhatsApp';
        let categoryKey = 'whatsapp';
        if (rawPlatform.includes('telegram') || rawPlatform === 'tg') {
          crmPlatform = 'telegram';
          categoryTag = 'Telegram';
          categoryKey = 'telegram';
        } else if (rawPlatform.includes('viber')) {
          crmPlatform = 'viber';
          categoryTag = 'Viber';
          categoryKey = 'viber';
        } else if (rawPlatform.includes('instagram') || rawPlatform === 'ig') {
          crmPlatform = 'instagram';
          categoryTag = 'Instagram';
          categoryKey = 'instagram';
        } else if (rawPlatform.includes('facebook') || rawPlatform.includes('messenger') || rawPlatform === 'fb') {
          crmPlatform = 'messenger';
          categoryTag = 'Facebook / Messenger';
          categoryKey = 'facebook';
        } else if (rawPlatform.includes('tiktok')) {
          crmPlatform = 'tiktok';
          categoryTag = 'TikTok';
          categoryKey = 'tiktok';
        } else if (rawPlatform.includes('snapchat')) {
          crmPlatform = 'snapchat';
          categoryTag = 'Snapchat';
          categoryKey = 'snapchat';
        } else if (rawPlatform.includes('textnow')) {
          crmPlatform = 'textnow';
          categoryTag = 'TextNow';
          categoryKey = 'textnow';
        } else if (rawPlatform.includes('google') && rawPlatform.includes('voice')) {
          crmPlatform = 'google_voice';
          categoryTag = 'Google Voice';
          categoryKey = 'google_voice';
        } else if (rawPlatform === 'sms') {
          crmPlatform = 'sms';
          categoryTag = 'SMS';
          categoryKey = 'sms';
        } else if (rawPlatform.includes('email') || rawPlatform.includes('mail')) {
          crmPlatform = 'whatsapp';
          categoryTag = 'Email';
          categoryKey = 'email';
        } else if (rawPlatform.includes('whatsapp') || rawPlatform === 'wa') {
          crmPlatform = 'whatsapp';
          categoryTag = 'WhatsApp';
          categoryKey = 'whatsapp';
        } else if (username && !phone) {
          crmPlatform = 'telegram';
          categoryTag = 'Telegram';
          categoryKey = 'telegram';
        }

        detectedCrmPlatforms.add(crmPlatform);
        const safePhone = (
          phone ||
          (username ? `${categoryKey}:${username}` : email || `${categoryKey}:${platformId}`)
        ).slice(0, 40);

        parsedContacts.push({
          id: `c_xls_${stamp}_${idx}`.slice(0, 60),
          name: name.slice(0, 150),
          phoneNumber: safePhone,
          platform: crmPlatform,
          channelStatus: statusRaw === 'inactive' ? 'inactive' : 'active',
          email: email ? email.slice(0, 250) : undefined,
          telegramUsername: crmPlatform === 'telegram' && username ? username.slice(0, 75) : undefined,
          hasTelegram: crmPlatform === 'telegram',
          telegramStatus: crmPlatform === 'telegram' ? 'active' : 'unknown',
          stage: 'lead',
          group: `Excel: ${file.name.slice(0, 40)}`,
          tags: ['Broadcast Excel Import', categoryTag],
          optInStatus: 'implicit_opt_in',
          optInDate: new Date().toISOString().slice(0, 10),
          optInSource: source.slice(0, 150),
          customFields: {
            categoryPlatform: categoryKey,
            ...(username ? { username: username.slice(0, 120) } : {}),
            ...(platformId ? { platformId: platformId.slice(0, 120) } : {}),
            ...(address ? { address: address.slice(0, 200) } : {}),
            ...(website ? { website: website.slice(0, 200) } : {}),
          },
          notes: `Imported from ${file.name} (${categoryTag})`.slice(0, 1900),
        });
      });

      if (parsedContacts.length === 0) {
        setStatusBanner({
          type: 'error',
          text: 'No valid contact rows (Phone, Email, Username, or ID) found in that file.',
        });
        return;
      }

      if (!onAddContactsToCrm) {
        setStatusBanner({
          type: 'error',
          text: 'CRM import handler is unavailable for your user role.',
        });
        return;
      }

      const importedIds = onAddContactsToCrm(parsedContacts);
      setSearchQuery('');
      setPlatformFilter('all');
      setChannelStateFilter('all');
      setAssigneeFilter('all');
      if (Array.isArray(importedIds) && importedIds.length > 0) {
        onAddToBroadcastQueue?.(importedIds);
        setSelectedContactIds(importedIds);
        setContactPageSize((prev) => Math.max(prev, importedIds.length + 50));
      }
      if (detectedCrmPlatforms.size === 1) {
        const onlyPlatform = Array.from(detectedCrmPlatforms)[0];
        if (currentUser.role !== 'editor' || canUseIntegrationPlatform(currentUser, onlyPlatform)) {
          setSendPlatform(onlyPlatform);
        }
      }
      setStatusBanner({
        type: 'success',
        text: `Imported ${parsedContacts.length} contact(s) from "${file.name}" into Contact Management and queued ${Array.isArray(importedIds) ? importedIds.length : parsedContacts.length} contact(s) for Broadcast.`,
      });
    } catch (err: any) {
      setStatusBanner({
        type: 'error',
        text: err?.message || 'Could not parse uploaded Excel/CSV file.',
      });
    } finally {
      setIsImportingSpreadsheet(false);
    }
  };

  const handleBulkDispatch = async () => {
    if (effectiveVariants.length === 0) {
      setStatusBanner({
        type: 'error',
        text: rotationEnabled
          ? 'Add at least one non-empty message variant to send.'
          : 'Enter a bulk message to send.',
      });
      return;
    }
    if (selectedContactIds.length === 0) {
      setStatusBanner({ type: 'error', text: 'Select contacts from Contact Management first (manual or 50–500 preset).' });
      return;
    }

    setShowPreflightModal(false);
    setDispatching(true);
    setStatusBanner(null);

    try {
      if (sendPlatform === 'telegram') {
        const chosenRecipients = contacts.filter((c) => selectedSet.has(c.id));
        if (telegramEngine === 'mtproto' && selectedTelegramSessionIds.length === 0) {
          setStatusBanner({
            type: 'error',
            text: 'No active Telegram Userbot connected. Add/reconnect an account in Integrations or switch to Telegram Bot API.',
          });
          setDispatching(false);
          return;
        }
        if (telegramEngine === 'bot_api' && activeTelegramBots.length === 0) {
          setStatusBanner({
            type: 'error',
            text: 'No active Telegram Bot token connected. Add one in Integrations first.',
          });
          setDispatching(false);
          return;
        }
        await onCreateTelegramCampaign({
          name: `Telegram Broadcast (${chosenRecipients.length})`,
          messageText: effectiveVariants[0],
          messageVariants: effectiveVariants,
          targetSegment: 'selected_contacts',
          recipientContactIds: chosenRecipients.map((c) => c.id),
          explicitRecipients: chosenRecipients,
          recipientCount: chosenRecipients.length,
          status: 'running',
          sendRatePerSecond: 5,
          tags: ['Broadcast', 'Telegram'],
          sendingEngine: telegramEngine,
          minDelaySeconds: 2,
          maxDelaySeconds: 4,
          assignedSessionIds: telegramEngine === 'mtproto' ? selectedTelegramSessionIds : undefined,
          autoAppendOptOutFooter: true,
          clearFromBroadcastOnComplete: true,
        });
        setStatusBanner({
          type: 'success',
          text: `Telegram broadcast launched for ${chosenRecipients.length} selected contact(s) via ${telegramEngine === 'bot_api' ? 'Bot API' : 'MTProto Userbots'}${effectiveVariants.length > 1 ? ` with ${effectiveVariants.length} rotating messages` : ''}. Once completed, they will automatically clear from Broadcast while staying saved in Contact Management.`,
        });
        return;
      }

      if (!authToken) {
        setStatusBanner({ type: 'error', text: 'Authentication session required.' });
        return;
      }
      if (activeConnectionsForSendPlatform.length === 0) {
        setStatusBanner({
          type: 'error',
          text: `No active ${getPlatformMeta(sendPlatform).name} account connected. Add one under Integrations first.`,
        });
        return;
      }

      const res = await fetch('/api/omnichannel/dispatch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          platform: sendPlatform as OmnichannelPlatform,
          contactIds: selectedContactIds,
          connectionIds:
            selectedConnectionIds.length > 0
              ? selectedConnectionIds
              : activeConnectionsForSendPlatform.map((c) => c.id),
          messageText: effectiveVariants[0],
          messageVariants: effectiveVariants,
          markActiveOnSuccess: true,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setStatusBanner({ type: 'error', text: data?.error || 'Bulk broadcast failed.' });
        return;
      }
      if (Array.isArray(data.connections)) setConnections(data.connections);
      if (data.dispatch) {
        setLastDispatch(data.dispatch);
        setDispatches((prev) => [data.dispatch, ...prev].slice(0, 30));
      }
      if (data.contacts || data.chats) {
        onCrmSyncedFromServer?.({ contacts: data.contacts, chats: data.chats });
      }
      const sentCount = Number(data.dispatch?.sentCount || 0);
      const simulatedCount = Number(data.dispatch?.simulatedCount || 0);
      const failedCount = Number(data.dispatch?.failedCount || 0);
      const firstError = data.dispatch?.results?.find((r: any) => r?.error)?.error;
      const platformLabel = getPlatformMeta(sendPlatform).name;
      const acctCount = data.dispatch?.connectionIds?.length || 1;

      const dispatchResults: any[] = Array.isArray(data.dispatch?.results) ? data.dispatch.results : [];
      const clearedContactIds =
        dispatchResults.length > 0
          ? dispatchResults
              .filter((r) => r && (r.status === 'sent' || r.status === 'simulated') && r.contactId)
              .map((r) => String(r.contactId))
          : sentCount + simulatedCount > 0
          ? [...selectedContactIds]
          : [];
      const uniqueClearedIds = Array.from(new Set(clearedContactIds));
      if (uniqueClearedIds.length > 0) {
        const clearedSet = new Set(uniqueClearedIds);
        onRemoveFromBroadcastQueue?.(uniqueClearedIds);
        setSelectedContactIds((prev) => prev.filter((id) => !clearedSet.has(id)));
      }
      const clearedSuffix =
        uniqueClearedIds.length > 0
          ? ` Cleared ${uniqueClearedIds.length} contact(s) from Broadcast (kept safely in Contact Management).`
          : '';
      const keptFailedSuffix =
        failedCount > 0 && uniqueClearedIds.length > 0
          ? ` ${failedCount} failed contact(s) stayed in the list for retry.`
          : '';

      if (sentCount > 0 && failedCount === 0 && simulatedCount === 0) {
        setStatusBanner({
          type: 'success',
          text: `${platformLabel} Live Broadcast: ${sentCount} message(s) delivered across ${acctCount} account(s).${clearedSuffix}`,
        });
      } else if (sentCount > 0) {
        setStatusBanner({
          type: 'warning',
          text: `${platformLabel} Broadcast: ${sentCount} live sent, ${simulatedCount} sandbox simulated, ${failedCount} failed${firstError ? ` (${firstError})` : ''}.${clearedSuffix}${keptFailedSuffix}`,
        });
      } else if (simulatedCount > 0) {
        const setupHint =
          sendPlatform === 'textnow'
            ? 'Connect a live connect.sid session cookie or Custom Bridge URL in Integrations'
            : sendPlatform === 'whatsapp'
            ? 'Add Meta Phone Number ID + Access Token (or Custom Bridge URL) in Integrations'
            : sendPlatform === 'viber'
            ? 'Add your Viber Auth Token (or Custom Bridge URL) in Integrations'
            : sendPlatform === 'instagram' || sendPlatform === 'messenger'
            ? 'Add a Meta Page/IG Access Token + Webhook (or Custom Bridge URL) in Integrations'
            : sendPlatform === 'google_voice'
            ? 'Configure GOOGLE_VOICE_RELAY_URL or a Custom Bridge URL in Integrations'
            : sendPlatform === 'sms'
            ? 'Configure Twilio credentials or an HTTP SMS Gateway URL in Integrations'
            : 'Attach a Custom Bridge / Webhook URL in Integrations';
        setStatusBanner({
          type: 'warning',
          text: `${platformLabel} Sandbox Only (0 real messages delivered): ${simulatedCount} message(s) logged locally because the selected account(s) are in Sandbox/Login-only mode. ${setupHint} to send live messages.${clearedSuffix}`,
        });
      } else {
        setStatusBanner({
          type: 'error',
          text: `${platformLabel} Broadcast Failed: 0 sent, ${failedCount} failed${firstError ? ` — ${firstError}` : '.'}`,
        });
      }
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Broadcast dispatch failed.' });
    } finally {
      setDispatching(false);
    }
  };

  return (
    <div className="space-y-4">
      {broadcastCompletionNotice && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-medium">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{broadcastCompletionNotice}</span>
          </div>
          {onDismissBroadcastCompletionNotice && (
            <button
              type="button"
              onClick={onDismissBroadcastCompletionNotice}
              className="text-[11px] opacity-75 hover:opacity-100"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {statusBanner && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border text-xs font-medium ${
            statusBanner.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : statusBanner.type === 'warning'
              ? 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-200'
              : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {statusBanner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{statusBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-[11px] opacity-75 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      <div
        ref={splitContainerRef}
        style={{ ['--bc-left' as string]: `${leftSplitPct}%` }}
        className="flex flex-col xl:flex-row items-stretch gap-3 xl:gap-0 relative"
      >
        {/* LEFT COLUMN: Contact List + Bridge & Pool Policy (draggable width + 4-edge margins/height) */}
        <div className="w-full xl:w-[var(--bc-left)] shrink-0 min-w-0 space-y-4">
        <ResizableSection
          layoutId="broadcast_contact_list"
          label="Contact List"
        >
        <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <Users className="w-4 h-4 text-sky-500 shrink-0" />
                <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
                  Contact List ({filteredContacts.length})
                </h2>
                {selectedContactIds.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-sky-500 text-white">
                    {selectedContactIds.length} Selected
                  </span>
                )}
              </div>
              <p className="text-[11px] text-neutral-500 mt-0.5">
                Imported contacts auto-clear here after broadcast completes — all contacts stay saved in Contact Management ({totalCrmContactsCount}).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={openImportModal}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-sky-500/40 bg-sky-500/10 text-[11px] font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-500/20"
                title="Import contacts from Contact Management into this Broadcast queue"
              >
                <UserPlus className="w-3 h-3" />
                <span>Import Contacts</span>
              </button>
              <input
                ref={excelInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleImportBroadcastExcel}
                className="hidden"
              />
              {onAddContactsToCrm && (
                <button
                  type="button"
                  onClick={() => excelInputRef.current?.click()}
                  disabled={isImportingSpreadsheet}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20"
                  title="Import organized Excel (.xlsx) or CSV contact list generated by Extractor"
                >
                  <FileSpreadsheet className="w-3 h-3" />
                  <span>{isImportingSpreadsheet ? 'Importing...' : 'Import Excel / CSV'}</span>
                </button>
              )}
              {queuedContacts.length > 0 && onClearBroadcastQueue && (
                <button
                  type="button"
                  onClick={() => {
                    onClearBroadcastQueue();
                    setSelectedContactIds([]);
                    setStatusBanner({
                      type: 'success',
                      text: 'Broadcast list cleared. All contacts remain safely saved in Contact Management.',
                    });
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-500/30 bg-rose-500/10 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20"
                  title="Clear Broadcast list only (does not delete contacts from Contact Management)"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Clear List</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void fetchOmnichannelState()}
                disabled={loadingConnections}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800"
              >
                <RefreshCw className={`w-3 h-3 ${loadingConnections ? 'animate-spin' : ''}`} />
                <span>Sync Accounts</span>
              </button>
            </div>
          </div>

          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, phone, company..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
              />
            </div>

            <select
              value={platformFilter}
              onChange={(e) => setPlatformFilter(e.target.value as 'all' | MessagingPlatform | 'has_email')}
              className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
            >
              <option value="all">
                {currentUser.role === 'editor' ? 'All Assigned Platforms' : 'All Platforms'}
              </option>
              {visibleBroadcastPlatforms.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id === 'messenger' ? 'Facebook / Messenger' : p.name}
                </option>
              ))}
              <option value="has_email">Email Contacts</option>
            </select>

            <select
              value={channelStateFilter}
              onChange={(e) => setChannelStateFilter(e.target.value as 'all' | 'active' | 'inactive')}
              className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
            >
              <option value="all">All Status</option>
              <option value="active">Active (Green)</option>
              <option value="inactive">Inactive (Red)</option>
            </select>

            <select
              value={assigneeFilter}
              onChange={(e) => setAssigneeFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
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

          {/* Quick Selection Bar (50, 100, 200, 300, 400, 500 + custom) */}
          <div className="flex flex-wrap items-center gap-1.5 p-2 rounded-xl bg-neutral-50 dark:bg-neutral-950/70 border border-neutral-200 dark:border-neutral-800 text-xs">
            <span className="text-[11px] font-semibold text-neutral-500 mr-1">Quick Select:</span>
            {SELECTION_PRESETS.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => handleSelectCount(n)}
                className={`px-2 py-1 rounded-md font-semibold transition-colors ${
                  selectedContactIds.length === Math.min(n, filteredContacts.length) && selectedContactIds.length > 0
                    ? 'bg-sky-600 text-white'
                    : 'bg-neutral-200/70 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:bg-sky-500/20 hover:text-sky-600'
                }`}
              >
                {n}
              </button>
            ))}

            <div className="flex items-center gap-1 ml-1">
              <input
                type="number"
                min={1}
                max={5000}
                value={customSelectCount}
                onChange={(e) => setCustomSelectCount(e.target.value)}
                className="w-16 px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
              />
              <button
                type="button"
                onClick={() => handleSelectCount(Number(customSelectCount) || 0)}
                className="px-2 py-1 rounded-md bg-neutral-800 text-white font-semibold hover:bg-neutral-700"
              >
                Select N
              </button>
            </div>

            <button
              type="button"
              onClick={() => handleSelectCount(filteredContacts.length)}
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

          {/* Opt-In / Promotional User List Sync Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border border-emerald-500/25 bg-emerald-500/5 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              <span className="font-semibold text-neutral-800 dark:text-neutral-200 truncate">
                Opt-In / Promotional User List: <span className="text-emerald-600 dark:text-emerald-400 tabular-nums">{activeOptInLeads.length} leads</span>
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {onRefreshOptInLeads && (
                <button
                  type="button"
                  onClick={onRefreshOptInLeads}
                  className="px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 text-[11px] font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  Refresh Leads
                </button>
              )}
              <button
                type="button"
                onClick={handleSyncAndSelectOptInLeads}
                className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold transition-colors"
              >
                Select Opt-In Leads ({activeOptInLeads.length})
              </button>
            </div>
          </div>

          {/* Contact Rows */}
          <div className="max-h-[460px] overflow-y-auto divide-y divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-xl">
            {queuedContacts.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <div className="w-10 h-10 rounded-xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center mx-auto">
                  <UserPlus className="w-5 h-5 text-sky-500" />
                </div>
                <div className="space-y-1 max-w-sm mx-auto">
                  <p className="text-xs font-bold text-neutral-800 dark:text-neutral-200">
                    No contacts imported for broadcast yet
                  </p>
                  <p className="text-[11px] text-neutral-500 leading-relaxed">
                    Import selected contacts from Contact Management (or upload Excel/CSV). They will clear from this list automatically once the broadcast completes, while remaining safely stored in your database.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={openImportModal}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold shadow-sm"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Import from Contact Management ({totalCrmContactsCount})</span>
                  </button>
                  {onAddContactsToCrm && (
                    <button
                      type="button"
                      onClick={() => excelInputRef.current?.click()}
                      disabled={isImportingSpreadsheet}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 text-xs font-semibold"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Import Excel / CSV</span>
                    </button>
                  )}
                </div>
              </div>
            ) : filteredContacts.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  No imported broadcast contacts match your filters.
                </p>
                <p className="text-[11px] text-neutral-500">
                  Reset search or filter dropdowns to view all queued recipients.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setPlatformFilter('all');
                    setChannelStateFilter('all');
                    setAssigneeFilter('all');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-xs font-semibold text-neutral-700 dark:text-neutral-200"
                >
                  <span>Clear Filters</span>
                </button>
              </div>
            ) : (
              filteredContacts.slice(0, contactPageSize).map((contact) => {
                const isSelected = selectedSet.has(contact.id);
                const contactActive = isContactChannelActive(contact);
                const contactPlatform: MessagingPlatform = contact.platform || 'telegram';
                const assignedUser = allUsers.find((u) => u.id === contact.assignedModeratorId);

                return (
                  <div
                    key={contact.id}
                    className={`flex items-center justify-between gap-2 px-3 py-2 text-xs transition-colors ${
                      isSelected
                        ? 'bg-sky-50/70 dark:bg-sky-950/30'
                        : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/40'
                    }`}
                  >
                    <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => handleToggleContact(contact.id)}
                        className="w-4 h-4 rounded border-neutral-400 text-sky-600 focus:ring-sky-500 shrink-0"
                      />
                      <ContactPlatformStatus
                        platform={contactPlatform}
                        isActive={contactActive}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-neutral-900 dark:text-white truncate">
                            {contact.name}
                          </span>
                          <span className="text-[10px] text-neutral-400">
                            ({contact.customFields?.categoryPlatform === 'email'
                              ? 'Email'
                              : contact.customFields?.categoryPlatform === 'facebook'
                              ? 'Facebook'
                              : getPlatformMeta(contactPlatform).name})
                          </span>
                        </div>
                        <div className="text-[11px] text-neutral-500 font-mono truncate">
                          {contact.phoneNumber}{contact.email && contact.email !== contact.phoneNumber ? ` • ${contact.email}` : ''}
                        </div>
                      </div>
                    </label>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                          assignedUser
                            ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                            : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-500'
                        }`}
                      >
                        {assignedUser ? assignedUser.name : 'Unassigned'}
                      </span>

                      {onUpdateContact && (
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateContact(contact.id, {
                              channelStatus: contactActive ? 'inactive' : 'active',
                              telegramStatus: contactActive ? 'inactive' : 'active',
                            })
                          }
                          title={`Click to set ${contactActive ? 'Inactive (Red)' : 'Active (Green)'}`}
                          className={`p-1 rounded-md border text-[10px] font-semibold ${
                            contactActive
                              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
                          }`}
                        >
                          <span
                            className={`inline-block w-2 h-2 rounded-full ${
                              contactActive ? 'bg-emerald-500' : 'bg-red-500'
                            }`}
                          />
                        </button>
                      )}

                      {canOpenLiveChatFromBroadcast && onNavigateToLiveChat && (
                        <button
                          type="button"
                          onClick={() => onNavigateToLiveChat(contact.id)}
                          title="Open in Customer Live Chat"
                          className="p-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 text-sky-600 dark:text-sky-400 hover:bg-sky-500/10"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {onRemoveFromBroadcastQueue && (
                        <button
                          type="button"
                          onClick={() => {
                            onRemoveFromBroadcastQueue([contact.id]);
                            setSelectedContactIds((prev) => prev.filter((id) => id !== contact.id));
                          }}
                          title="Remove from Broadcast list (keeps contact in Contact Management)"
                          className="p-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 text-neutral-400 hover:text-rose-500 hover:border-rose-500/40 hover:bg-rose-500/10"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {filteredContacts.length > contactPageSize && (
            <div className="flex items-center justify-between text-xs pt-1">
              <span className="text-neutral-500">
                Showing {contactPageSize} of {filteredContacts.length} contacts
              </span>
              <button
                type="button"
                onClick={() => setContactPageSize((s) => s + 200)}
                className="px-3 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 text-sky-600 dark:text-sky-400 font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800"
              >
                Show More (+200)
              </button>
            </div>
          )}
        </div>
        </ResizableSection>

        <ResizableSection
          layoutId="broadcast_bridge_pool"
          label="Bridge & Pool Policy"
        >
          <BridgePoolPolicyPanel
            isAdmin={currentUser.role === 'super_admin' || currentUser.role === 'admin'}
            authToken={authToken}
            activeChannel={sendPlatform}
            compact
          />
        </ResizableSection>
        </div>

        {/* Center Draggable Vertical Split Divider (horizontal arrow ←→) */}
        <div
          role="separator"
          aria-orientation="vertical"
          onPointerDown={startSplitDrag}
          onDoubleClick={() => {
            setLeftSplitPct(58);
            saveSplitRatio('broadcast_main_split', 58);
          }}
          title="Drag left/right to resize Contact List vs Bulk Dispatch · Double-click to reset"
          className={`hidden xl:flex w-4 shrink-0 cursor-col-resize items-center justify-center group select-none ${
            isDraggingSplit ? 'bg-sky-500/15 rounded-md' : 'hover:bg-sky-500/10 rounded-md'
          }`}
        >
          <div
            className={`w-1.5 h-16 rounded-full flex items-center justify-center border transition-colors ${
              isDraggingSplit
                ? 'bg-sky-500 border-sky-400 text-white'
                : 'bg-neutral-200 dark:bg-neutral-800 border-neutral-300 dark:border-neutral-700 text-neutral-500 group-hover:border-sky-500 group-hover:text-sky-400'
            }`}
          >
            <GripVertical className="w-2.5 h-4" />
          </div>
        </div>

        {/* RIGHT COLUMN: Platform Selection + Bulk Dispatch + Assign Contacts to User */}
        <div className="flex-1 min-w-0 space-y-4">
          {/* Bulk Message Dispatch Card */}
          <ResizableSection layoutId="broadcast_dispatch_card" label="Bulk Message Dispatch">
          <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                <Send className="w-4 h-4 text-sky-500" />
                <span>Bulk Message Dispatch</span>
              </h2>
              <PlatformLogo platform={sendPlatform} size={16} />
            </div>

            {/* Select Platform with Live Channel Readiness Counts */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[11px] font-semibold text-neutral-500">
                  Select Target Platform &amp; Readiness
                </label>
                <span className="text-[10px] text-neutral-400">
                  {Object.values(platformReadinessCounts).reduce((a, b) => a + b, 0)} ready channels
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {visibleBroadcastPlatforms.map((p) => {
                  const readyCount = platformReadinessCounts[p.id] || 0;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setSendPlatform(p.id)}
                      className={`flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-semibold transition-all ${
                        sendPlatform === p.id
                          ? 'border-sky-500 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                          : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <PlatformLogo platform={p.id} size={15} />
                        <span className="truncate">{p.name}</span>
                      </span>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 leading-none rounded-full font-bold tabular-nums shrink-0 ${
                          readyCount > 0
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-neutral-200/80 dark:bg-neutral-800 text-neutral-500'
                        }`}
                      >
                        {readyCount}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Connected Accounts Selector for Selected Platform */}
            {sendPlatform === 'telegram' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[11px] font-semibold text-neutral-500">
                    Telegram Sending Engine
                  </span>
                  {onNavigateToIntegrations && (
                    <button
                      type="button"
                      onClick={onNavigateToIntegrations}
                      className="text-[11px] font-semibold text-sky-500 hover:underline inline-flex items-center gap-1"
                    >
                      <PlugZap className="w-3 h-3" />
                      <span>Manage Accounts</span>
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setTelegramEngine('mtproto')}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${
                      telegramEngine === 'mtproto'
                        ? 'border-sky-500 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                        : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300'
                    }`}
                  >
                    Userbot Pool ({healthyUserbots.length} Active)
                  </button>
                  <button
                    type="button"
                    onClick={() => setTelegramEngine('bot_api')}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${
                      telegramEngine === 'bot_api'
                        ? 'border-sky-500 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                        : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300'
                    }`}
                  >
                    Telegram Bot API ({activeTelegramBots.length} Active)
                  </button>
                </div>

                {telegramEngine === 'mtproto' && (
                  healthyUserbots.length === 0 ? (
                    <div className="p-2.5 rounded-xl border border-dashed border-amber-500/40 bg-amber-500/5 text-xs text-amber-700 dark:text-amber-300">
                      No active Telegram Userbot connected.{' '}
                      {onNavigateToIntegrations && (
                        <button
                          type="button"
                          onClick={onNavigateToIntegrations}
                          className="underline font-bold"
                        >
                          Connect in Integrations
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1 max-h-28 overflow-y-auto">
                      {healthyUserbots.map((ub) => {
                        const checked = selectedTelegramSessionIds.includes(ub.id);
                        return (
                          <label
                            key={ub.id}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60 text-xs cursor-pointer"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setSelectedTelegramSessionIds((prev) =>
                                    prev.includes(ub.id) ? prev.filter((x) => x !== ub.id) : [...prev, ub.id]
                                  )
                                }
                              />
                              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                              <span className="font-semibold truncate">{ub.label}</span>
                            </div>
                            <span className="text-[10px] text-neutral-500 font-mono">
                              {ub.messagesSentToday}/{ub.dailyLimit}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )
                )}
              </div>
            ) : (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-semibold text-neutral-500">
                    Active {getPlatformMeta(sendPlatform).name} Accounts ({activeConnectionsForSendPlatform.length})
                  </label>
                  {onNavigateToIntegrations && (
                    <button
                      type="button"
                      onClick={onNavigateToIntegrations}
                      className="text-[11px] font-semibold text-sky-500 hover:underline inline-flex items-center gap-1"
                    >
                      <PlugZap className="w-3 h-3" />
                      <span>Add / Manage Accounts</span>
                    </button>
                  )}
                </div>

                {activeConnectionsForSendPlatform.length === 0 ? (
                  <div className="p-2.5 rounded-xl border border-dashed border-amber-500/40 bg-amber-500/5 text-xs text-amber-700 dark:text-amber-300">
                    No active {getPlatformMeta(sendPlatform).name} accounts configured yet.{' '}
                    {onNavigateToIntegrations && (
                      <button
                        type="button"
                        onClick={onNavigateToIntegrations}
                        className="underline font-bold"
                      >
                        Add credentials in Integrations
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="space-y-1 max-h-32 overflow-y-auto">
                      {activeConnectionsForSendPlatform.map((conn) => {
                        const checked = selectedConnectionIds.includes(conn.id);
                        const isSandbox = conn.deliveryMode === 'sandbox_test';
                        const isBridge = conn.deliveryMode === 'custom_webhook';
                        const isDirectLogin = conn.deliveryMode === 'direct_login';
                        return (
                          <label
                            key={conn.id}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60 text-xs cursor-pointer"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setSelectedConnectionIds((prev) =>
                                    prev.includes(conn.id) ? prev.filter((x) => x !== conn.id) : [...prev, conn.id]
                                  )
                                }
                              />
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${
                                  isSandbox ? 'bg-amber-500' : 'bg-emerald-500'
                                }`}
                              />
                              <span className="font-semibold truncate">{conn.label}</span>
                              <span
                                className={`text-[10px] px-1.5 py-0.5 leading-none rounded font-bold uppercase shrink-0 ${
                                  isSandbox
                                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30'
                                    : isBridge
                                    ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30'
                                    : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                                }`}
                              >
                                {isSandbox ? 'Sandbox' : isBridge ? 'Bridge' : isDirectLogin ? 'Email Login' : 'Live'}
                              </span>
                            </div>
                            <span className="text-[10px] text-neutral-500 font-mono">
                              {conn.sentToday}/{conn.dailyLimit}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    {activeConnectionsForSendPlatform.some(
                      (c) => selectedConnectionIds.includes(c.id) && c.deliveryMode === 'sandbox_test'
                    ) && (
                      <div className="px-2.5 py-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-[11px] text-amber-800 dark:text-amber-200 flex items-start gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>
                          Selected account(s) use <strong>Sandbox Mode</strong> (local test only — does not send real texts to phones). Switch to <strong>Live Official API</strong> with a valid session or <strong>Custom Bridge</strong> in Integrations for real delivery.
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Message Composer with Templates & Multi-Message Rotation */}
            <BroadcastMessageComposer
              sendPlatform={sendPlatform}
              messageText={messageText}
              onChangeMessageText={setMessageText}
              rotationEnabled={rotationEnabled}
              onChangeRotationEnabled={setRotationEnabled}
              messageVariants={messageVariants}
              onChangeMessageVariants={setMessageVariants}
              previewContacts={previewContactsList}
            />

            <button
              type="button"
              disabled={dispatching || selectedContactIds.length === 0 || effectiveVariants.length === 0}
              onClick={() => setShowPreflightModal(true)}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold shadow-sm"
            >
              <Send className="w-4 h-4" />
              <span>
                {dispatching
                  ? `Sending via ${getPlatformMeta(sendPlatform).name}...`
                  : `Review & Send ${getPlatformMeta(sendPlatform).name} (${selectedContactIds.length} Selected${effectiveVariants.length > 1 ? ` · ${effectiveVariants.length}x` : ''})`}
              </span>
            </button>
          </div>
          </ResizableSection>

          {/* Assign Contacts to Designated Team User (Super Admin & Admin ONLY) */}
          {canAssignContacts && onRouteContactsToModerator && (
            <ResizableSection layoutId="broadcast_assign_card" label="Assign Contacts">
            <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 p-4 space-y-3">
              <div>
                <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-emerald-500" />
                  <span>Assign Contacts to Designated Team User</span>
                </h3>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Select a batch (50–500 or manual checkboxes) from Contact Management and assign them so that user can chat directly with customers in Customer Live Chat.
                </p>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-neutral-500 mb-1">
                  Target Team User
                </label>
                <select
                  value={targetAssignUserId}
                  onChange={(e) => setTargetAssignUserId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
                >
                  {assignableUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} (@{u.username} · {u.role.toUpperCase()} {u.isOnline ? '· Online' : '· Offline'})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={selectedContactIds.length === 0 || !targetAssignUserId}
                  onClick={() => handleAssignContacts()}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>Assign Selected ({selectedContactIds.length}) to User</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-neutral-200 dark:border-neutral-800">
                <span className="text-[11px] text-neutral-500">One-click Assign:</span>
                {SELECTION_PRESETS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    disabled={!targetAssignUserId || filteredContacts.length === 0}
                    onClick={() => handleAssignContacts(n)}
                    className="px-2 py-0.5 rounded bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold disabled:opacity-40"
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
            </ResizableSection>
          )}

          {/* Latest Dispatch Log */}
          {(lastDispatch || dispatches.length > 0) && (
            <ResizableSection layoutId="broadcast_recent_log" label="Recent Broadcasts">
            <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                  <span>Recent Telepluse Broadcasts</span>
                </span>
                <span className="text-[10px] text-neutral-400">
                  {dispatches.length} run(s)
                </span>
              </div>
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {dispatches.slice(0, 6).map((d) => {
                  const simCount = Number(d.simulatedCount || 0);
                  return (
                    <div
                      key={d.id}
                      className="flex items-center justify-between gap-2 p-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60 text-[11px]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <PlatformLogo platform={d.platform} size={16} />
                        <div className="min-w-0">
                          <div className="font-semibold text-neutral-800 dark:text-neutral-200 truncate">
                            {getPlatformMeta(d.platform).name} · {d.recipientCount} contacts
                          </div>
                          <div className="text-[10px] text-neutral-500 truncate">{d.messageText}</div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        {d.sentCount > 0 && (
                          <div className="font-bold text-emerald-600 dark:text-emerald-400">
                            {d.sentCount} live sent
                          </div>
                        )}
                        {simCount > 0 && (
                          <div className="font-bold text-amber-600 dark:text-amber-400">
                            {simCount} simulated
                          </div>
                        )}
                        {d.sentCount === 0 && simCount === 0 && (
                          <div className="font-bold text-neutral-500">0 sent</div>
                        )}
                        {d.failedCount > 0 && (
                          <div className="text-[10px] text-red-500">{d.failedCount} failed</div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            </ResizableSection>
          )}
        </div>
      </div>

      {/* Import from Contact Management Modal */}
      {showImportModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          onClick={() => setShowImportModal(false)}
        >
          <div
            className="w-full max-w-3xl max-h-[85vh] flex flex-col rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-neutral-200 dark:border-neutral-800">
              <div>
                <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-sky-500" />
                  <span>Import Contacts from Contact Management</span>
                </h3>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Select contacts to copy into Broadcast. Once the broadcast finishes, they are cleared from Broadcast while staying saved in Contact Management.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-3 space-y-2.5 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/40">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={importSearchQuery}
                    onChange={(e) => setImportSearchQuery(e.target.value)}
                    placeholder="Search Contact Management..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
                  />
                </div>
                <select
                  value={importPlatformFilter}
                  onChange={(e) => setImportPlatformFilter(e.target.value as 'all' | MessagingPlatform | 'has_email')}
                  className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
                >
                  <option value="all">All Platforms</option>
                  {visibleBroadcastPlatforms.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.id === 'messenger' ? 'Facebook / Messenger' : p.name}
                    </option>
                  ))}
                  <option value="has_email">Email Contacts</option>
                </select>
                <select
                  value={importChannelStateFilter}
                  onChange={(e) => setImportChannelStateFilter(e.target.value as 'all' | 'active' | 'inactive')}
                  className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
                >
                  <option value="all">All Status</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
                <select
                  value={importAssigneeFilter}
                  onChange={(e) => setImportAssigneeFilter(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
                >
                  <option value="all">All Users</option>
                  <option value="unassigned">Unassigned</option>
                  {assignableUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-[11px] font-semibold text-neutral-500 mr-1">Quick Select:</span>
                {SELECTION_PRESETS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setImportSelectedIds(importModalContacts.slice(0, n).map((c) => c.id))}
                    className="px-2 py-0.5 rounded-md bg-neutral-200/70 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:bg-sky-500/20 hover:text-sky-600 font-semibold"
                  >
                    {n}
                  </button>
                ))}
                <input
                  type="number"
                  min={1}
                  max={5000}
                  value={importCustomCount}
                  onChange={(e) => setImportCustomCount(e.target.value)}
                  className="w-16 px-2 py-0.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    const n = Math.max(0, Math.floor(Number(importCustomCount) || 0));
                    setImportSelectedIds(importModalContacts.slice(0, n).map((c) => c.id));
                  }}
                  className="px-2 py-0.5 rounded-md bg-neutral-800 text-white font-semibold hover:bg-neutral-700"
                >
                  Select N
                </button>
                <button
                  type="button"
                  onClick={() => setImportSelectedIds(importModalContacts.map((c) => c.id))}
                  className="px-2 py-0.5 rounded-md text-sky-600 dark:text-sky-400 font-semibold hover:underline"
                >
                  Select All ({importModalContacts.length})
                </button>
                <button
                  type="button"
                  onClick={() => setImportSelectedIds([])}
                  className="px-2 py-0.5 rounded-md text-neutral-500 hover:underline"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-neutral-200 dark:divide-neutral-800">
              {importModalContacts.length === 0 ? (
                <div className="p-10 text-center text-xs text-neutral-500">
                  No contacts in Contact Management match your filters.
                </div>
              ) : (
                importModalContacts.slice(0, importPageSize).map((contact) => {
                  const checked = importSelectedSet.has(contact.id);
                  const alreadyQueued = broadcastQueueSet.has(contact.id);
                  const contactPlatform: MessagingPlatform = contact.platform || 'telegram';
                  return (
                    <label
                      key={contact.id}
                      className={`flex items-center justify-between gap-3 px-5 py-2.5 text-xs cursor-pointer transition-colors ${
                        checked
                          ? 'bg-sky-50/70 dark:bg-sky-950/30'
                          : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/40'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setImportSelectedIds((prev) =>
                              prev.includes(contact.id)
                                ? prev.filter((id) => id !== contact.id)
                                : [...prev, contact.id]
                            )
                          }
                          className="w-4 h-4 rounded border-neutral-400 text-sky-600 focus:ring-sky-500 shrink-0"
                        />
                        <ContactPlatformStatus
                          platform={contactPlatform}
                          isActive={isContactChannelActive(contact)}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-neutral-900 dark:text-white truncate">
                              {contact.name}
                            </span>
                            <span className="text-[10px] text-neutral-400">
                              ({getPlatformMeta(contactPlatform).name})
                            </span>
                          </div>
                          <div className="text-[11px] text-neutral-500 font-mono truncate">
                            {contact.phoneNumber}
                            {contact.email && contact.email !== contact.phoneNumber ? ` • ${contact.email}` : ''}
                          </div>
                        </div>
                      </div>
                      {alreadyQueued && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold shrink-0">
                          Already in Broadcast
                        </span>
                      )}
                    </label>
                  );
                })
              )}
              {importModalContacts.length > importPageSize && (
                <div className="px-5 py-3 flex items-center justify-between text-xs bg-neutral-50/50 dark:bg-neutral-950/40">
                  <span className="text-neutral-500">
                    Showing {importPageSize} of {importModalContacts.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => setImportPageSize((s) => s + 200)}
                    className="px-3 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 text-sky-600 dark:text-sky-400 font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    Show More (+200)
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/50">
              <span className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                {importSelectedIds.length} contact(s) selected
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowImportModal(false)}
                  className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={importSelectedIds.length === 0}
                  onClick={handleConfirmImportFromCrm}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold shadow-sm"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Import {importSelectedIds.length} to Broadcast</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <BroadcastPreflightModal
        open={showPreflightModal}
        onClose={() => setShowPreflightModal(false)}
        onConfirmSend={() => void handleBulkDispatch()}
        dispatching={dispatching}
        platform={sendPlatform}
        totalSelected={preflightStats.totalSelected}
        activeCount={preflightStats.activeCount}
        inactiveCount={preflightStats.inactiveCount}
        optedOutCount={preflightStats.optedOutCount}
        senderAccountCount={preflightStats.senderAccountCount}
        variantCount={effectiveVariants.length}
        estimatedSeconds={preflightStats.estimatedSeconds}
      />
    </div>
  );
};
