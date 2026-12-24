import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Send,
  Search,
  Bot,
  Volume2,
  VolumeX,
  Languages,
  Check,
  CheckCheck,
  RefreshCw,
  UserCheck,
  ShieldAlert,
  Smile,
  Paperclip,
  Mic,
  Reply,
  Pin,
  Copy,
  MoreVertical,
  PanelRight,
  Image as ImageIcon,
  FileText,
  X,
  Bold,
  Italic,
  Code,
  Play,
  Pause,
  Slash,
  Globe2,
  Package,
  Trash2,
  ZoomIn,
  ZoomOut,
  Download,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Archive,
  ArchiveRestore,
  Mail,
  ArrowUpDown,
  GripHorizontal,
  GripVertical,
  ChevronDown,
  LogOut,
  PhoneCall,
  Plus,
  History,
  Clock,
  Inbox,
  ArrowRight,
  AlertCircle,
  Maximize2,
  Minimize2,
  Film,
  Music,
  Sparkles,
  Sticker,
  MapPin,
  Eraser,
  Loader2,
  UserPlus,
  Users,
  Shuffle,
} from 'lucide-react';
import { ContactAvatar } from './ContactAvatar';
import {
  AutoCachePreferences,
  AutoChatSyncPreferences,
} from '../services/preferencesService';
import {
  deduplicateMessageList,
  deriveRealNameFromContact,
  isContactChannelActive,
  resolveCountryFromPhone,
} from '../utils/customerIdentity';
import { DeleteThreadModal } from './livechat/DeleteThreadModal';
import { UserInfoIdentityCard } from './livechat/UserInfoIdentityCard';
import {
  canAccessChatHistory,
  canAccessFullscreenChat,
  canAssignContactsToTeam,
  canDeleteChatHistory,
  canUseIntegrationPlatform,
} from '../utils/rbac';
import {
  Contact,
  ChatMessage,
  UserAccount,
  UserbotSession,
  ModeratorRoutingConfig,
  ModeratorRoutingMode,
  UserRole,
  MessagingPlatform,
  ChatHistoryRecord,
} from '../types';
import { SupportedLanguage } from '../translations';
import { translateWithGoogle, detectLanguage } from '../services/translationService';
import {
  LIVE_CHAT_RINGTONE_OPTIONS,
  LiveChatRingtoneId,
  getAudioRingtonePreferences,
  saveAudioRingtonePreferences,
  playLiveChatRingtone,
} from '../services/soundService';
import {
  COUNTRY_DIAL_CODES,
  getSavedDefaultCountryCode,
  saveDefaultCountryCode,
  exportToCSV,
} from '../services/telegramService';
import { getLanguageByCode } from '../data/languages';
import { ChatLanguagePicker } from './ChatLanguagePicker';
import {
  ContactPlatformStatus,
  OMNICHANNEL_PLATFORMS,
  PlatformLogo,
  getPlatformMeta,
} from './PlatformBadge';

interface ChannelStatusEntry {
  platform: string;
  connectedCount: number;
  verifiedCount?: number;
  unverifiedCount?: number;
  sandboxCount?: number;
  errorCount?: number;
  inactiveCount?: number;
  statusState?: 'connected' | 'sandbox' | 'unverified' | 'rate_limited' | 'disconnected' | 'error' | 'inactive';
  activeLabels: string[];
  webhookUrl?: string;
  pollerRunning?: boolean;
  hasError?: string;
}

interface LiveChatViewProps {
  contacts: Contact[];
  chats: Record<string, ChatMessage[]>;
  currentUser: UserAccount;
  allUsers: UserAccount[];
  userbotSessions: UserbotSession[];
  authToken?: string | null;
  lang: SupportedLanguage;
  isFullScreen?: boolean;
  isFullScreenLocked?: boolean;
  onToggleFullScreen?: () => void;
  onSendMessage: (
    contactId: string,
    text: string,
    options?: {
      replyTo?: ChatMessage['replyTo'];
      attachment?: ChatMessage['attachment'];
      originalText?: string;
      translatedLang?: string;
      platformOverride?: MessagingPlatform;
      connectionIdOverride?: string;
    }
  ) => Promise<{ ok: boolean; simulated?: boolean; warning?: string; error?: string; message?: ChatMessage }> | void;
  onRetryFailedMessage?: (
    contactId: string,
    failedMsg: ChatMessage
  ) => Promise<{ ok: boolean; error?: string; warning?: string }> | void;
  onSyncLiveMessages?: () => Promise<{
    ok: boolean;
    syncedCount?: number;
    errors?: string[];
    notices?: string[];
    error?: string;
  }> | void;
  onSimulateCustomerReply: (contactId: string, text: string) => void;
  onAssignModerator: (contactId: string, moderatorId: string) => void;
  moderatorRouting?: ModeratorRoutingConfig;
  onUpdateModeratorRouting?: (updates: Partial<ModeratorRoutingConfig>) => void;
  onRouteContactsToModerator?: (moderatorId: string, scope: 'all' | 'unassigned' | string[]) => number | void;
  onDistributeRoundRobin?: (scope: 'all' | 'unassigned', targetRoles?: UserRole[]) => number | void;
  onReactMessage?: (contactId: string, messageId: string, emoji: string) => void;
  onTogglePinMessage?: (contactId: string, messageId: string) => void;
  onUpdateMessageStatus?: (contactId: string, messageId: string, status: ChatMessage['status']) => void;
  onMarkThreadRead?: (contactId: string) => void;
  onMarkIncomingRead?: (contactId: string) => void;
  onMarkIncomingUnread?: (contactId: string) => void;
  onToggleArchiveThread?: (contactId: string, archive: boolean) => void;
  onArchiveInactiveThreads?: (contactIds: string[]) => void;
  selectedContactId?: string;
  onSelectContact?: (id: string) => void;
  onStartPhoneChat?: (payload: {
    target: string;
    name?: string;
    defaultCountryCode?: string;
    sessionId?: string;
    platform?: MessagingPlatform;
  }) => Promise<{ ok: boolean; contact?: Contact; error?: string }>;
  onUpdateContact?: (id: string, updates: Partial<Contact>) => void;
  onDeleteChatHistoryIds?: (ids: string[], entries?: { id: string; contactId: string }[]) => Promise<void> | void;
  onClearAllChatHistory?: () => Promise<void> | void;
  onDeleteChatThread?: (contactId: string, deleteContact?: boolean) => Promise<{ ok: boolean; error?: string }> | void;
  autoChatSync?: AutoChatSyncPreferences;
  onUpdateAutoChatSync?: (updates: Partial<AutoChatSyncPreferences>) => void;
  autoCache?: AutoCachePreferences;
  onClearCache?: () => Promise<void> | void;
  onLogout?: () => void;
}

const EMOJI_CATEGORIES = [
  {
    id: 'recent',
    label: 'Recent',
    emojis: ['👍', '❤️', '🙏', '😊', '🔥', '🎉', '✅', '🚀', '💬', '📦', '✨', '🤝'],
  },
  {
    id: 'smileys',
    label: 'Smileys',
    emojis: [
      '😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '😉', '😊', '😇',
      '🥰', '😍', '🤩', '😘', '😋', '😛', '😜', '🤪', '🤨', '🧐', '🤓', '😎',
      '🥳', '😏', '😌', '😔', '😪', '😴', '🤔', '🫡', '🤗', '🤭', '🤫', '😬',
    ],
  },
  {
    id: 'gestures',
    label: 'Gestures & Hearts',
    emojis: [
      '👍', '👎', '👌', '🤌', '✌️', '🤞', '🤟', '🤘', '🤙', '👋', '🤚', '🖐️',
      '👏', '🙌', '🫶', '🤝', '🙏', '💪', '❤️', '🧡', '💛', '💚', '💙', '💜',
      '🖤', '🤍', '🤎', '💔', '❣️', '💕', '💞', '💓', '💗', '💖', '💘', '💝',
    ],
  },
  {
    id: 'commerce',
    label: 'Business & CRM',
    emojis: [
      '📦', '🚚', '🛒', '🛍️', '💳', '💵', '💰', '🧾', '📊', '📈', '📉', '💼',
      '📱', '💻', '☎️', '📧', '📩', '📨', '🔔', '🔕', '🔒', '🔓', '🔑', '🏷️',
      '⚡', '🔥', '🚀', '✅', '☑️', '❌', '⚠️', 'ℹ️', '🕒', '📅', '📌', '🔗',
    ],
  },
];

const QUICK_REACTIONS = ['👍', '❤️', '🔥', '🎉', '🙏'];

const EMOJI_KEYWORDS: Record<string, string> = {
  '👍': 'thumbs up ok good yes like',
  '👎': 'thumbs down bad no',
  '❤️': 'heart love red',
  '🔥': 'fire hot lit',
  '🎉': 'party celebrate congrats',
  '🙏': 'pray thanks please',
  '😊': 'smile happy',
  '😀': 'grin smile happy',
  '😂': 'laugh funny lol',
  '😍': 'love heart eyes',
  '✅': 'check done verified yes',
  '❌': 'cross no cancel stop',
  '🚀': 'rocket launch fast',
  '📦': 'box order package delivery',
  '🚚': 'truck shipping delivery',
  '💳': 'card pay payment',
  '💰': 'money cash dollar',
  '📌': 'pin',
  '⚡': 'flash fast lightning',
};

const AVATAR_TONES = [
  'bg-sky-600 text-white',
  'bg-emerald-600 text-white',
  'bg-amber-600 text-white',
  'bg-indigo-600 text-white',
  'bg-rose-600 text-white',
  'bg-teal-600 text-white',
];

function getAvatarTone(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = id.charCodeAt(i) + ((hash << 5) - hash);
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
}

function playChime() {
  playLiveChatRingtone();
}

function TypingDots({ dotClass = 'bg-current' }: { dotClass?: string }) {
  return (
    <span className="inline-flex items-center gap-1" aria-hidden="true">
      <span
        className={`w-1.5 h-1.5 rounded-full telegram-typing-dot ${dotClass}`}
        style={{ animationDelay: '0ms' }}
      />
      <span
        className={`w-1.5 h-1.5 rounded-full telegram-typing-dot ${dotClass}`}
        style={{ animationDelay: '160ms' }}
      />
      <span
        className={`w-1.5 h-1.5 rounded-full telegram-typing-dot ${dotClass}`}
        style={{ animationDelay: '320ms' }}
      />
    </span>
  );
}

function ReadReceiptIndicator({
  status,
  compact = false,
  isSelectedRow = false,
}: {
  status: ChatMessage['status'];
  isBn?: boolean;
  compact?: boolean;
  isSelectedRow?: boolean;
}) {
  const isRead = status === 'read';
  const isDelivered = status === 'delivered';
  const sizeClass = compact ? 'w-3 h-3' : 'w-3.5 h-3.5';
  const colorClass = isRead
    ? isSelectedRow
      ? 'text-white'
      : 'text-[#3390EC] dark:text-sky-300'
    : isSelectedRow
      ? 'text-white/80'
      : 'text-neutral-500 dark:text-sky-100/75';
  const label = isRead ? 'Read' : isDelivered ? 'Delivered' : 'Sent';

  return (
    <span
      data-status={status}
      aria-label={label}
      title={label}
      className={`inline-flex items-center transition-colors duration-200 ${colorClass}`}
    >
      {isRead ? <CheckCheck className={sizeClass} /> : <Check className={sizeClass} />}
    </span>
  );
}

function renderHighlightedMatch(text: string, query: string, isSelectedRow = false) {
  const safeText = typeof text === 'string' ? text : String(text ?? '');
  const q = query.trim();
  if (!q) return safeText;
  const idx = safeText.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return safeText;
  return (
    <>
      {safeText.slice(0, idx)}
      <mark
        className={`rounded-sm px-0.5 font-semibold ${
          isSelectedRow
            ? 'bg-white/25 text-white'
            : 'bg-[#3390EC]/15 text-[#1b6ec2] dark:bg-sky-400/25 dark:text-sky-200'
        }`}
      >
        {safeText.slice(idx, idx + q.length)}
      </mark>
      {safeText.slice(idx + q.length)}
    </>
  );
}

function formatMessageTime(ts: string): string {
  const trimmed = (ts || '').trim();
  if (!trimmed) return '';
  const match = trimmed.match(/\b(\d{1,2}:\d{2})(?::\d{2})?\b/);
  if (match) return match[1];
  return trimmed.slice(0, 5);
}

function renderFormattedText(text: string) {
  // Parse **bold**, __italic__, `code`, and URLs safely without dangerouslySetInnerHTML
  const safeText = typeof text === 'string' ? text : String(text ?? '');
  const tokens = safeText.split(/(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|https?:\/\/[^\s]+)/g);
  return tokens.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('__') && part.endsWith('__') && part.length > 4) {
      return (
        <em key={idx} className="italic">
          {part.slice(2, -2)}
        </em>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1 py-0.5 rounded bg-black/10 dark:bg-white/10 font-mono text-[11px]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (/^https?:\/\//.test(part)) {
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className="underline decoration-sky-400/70 hover:opacity-80 break-all"
        >
          {part}
        </a>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const LiveChatView: React.FC<LiveChatViewProps> = ({
  contacts,
  chats,
  currentUser,
  allUsers,
  userbotSessions,
  authToken = null,
  onSendMessage,
  onRetryFailedMessage,
  onSyncLiveMessages,
  onSimulateCustomerReply,
  onAssignModerator,
  moderatorRouting,
  onUpdateModeratorRouting,
  onRouteContactsToModerator,
  onDistributeRoundRobin,
  onReactMessage,
  onTogglePinMessage,
  onUpdateMessageStatus,
  onMarkThreadRead,
  onMarkIncomingRead,
  onMarkIncomingUnread,
  onToggleArchiveThread,
  onArchiveInactiveThreads,
  selectedContactId: initialContactId,
  onSelectContact,
  onStartPhoneChat,
  onUpdateContact,
  onDeleteChatHistoryIds,
  onClearAllChatHistory,
  onDeleteChatThread,
  autoChatSync,
  onUpdateAutoChatSync,
  autoCache,
  onClearCache,
  isFullScreen = false,
  isFullScreenLocked = false,
  onToggleFullScreen,
  onLogout,
}) => {
  const isAdmin = currentUser.role === 'super_admin' || currentUser.role === 'admin';
  const isModerator = currentUser.role === 'moderator';
  const isViewer = currentUser.role === 'member';
  const canAssignContacts = canAssignContactsToTeam(currentUser);
  const canUseHistory = canAccessChatHistory(currentUser);
  const canDeleteHistory = canDeleteChatHistory(currentUser);
  const canFullscreenChat = canAccessFullscreenChat(currentUser);
  const [selectedHistoryIds, setSelectedHistoryIds] = useState<string[]>([]);
  const [confirmClearAllHistory, setConfirmClearAllHistory] = useState(false);
  const [deletingHistory, setDeletingHistory] = useState(false);
  const assignableUsers = allUsers.filter((u) => u.status !== 'suspended');
  const [routingTargetModId, setRoutingTargetModId] = useState<string>(
    moderatorRouting?.defaultModeratorId || assignableUsers[0]?.id || ''
  );
  const [routingBannerToast, setRoutingBannerToast] = useState<string | null>(null);
  const [routingBarScale, setRoutingBarScale] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('telepulse_routing_bar_scale'));
      return saved >= 75 && saved <= 130 ? saved : 100;
    } catch {
      return 100;
    }
  });
  const [routingBarExtraPad, setRoutingBarExtraPad] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('telepulse_routing_bar_pad'));
      return saved >= 4 && saved <= 40 ? saved : 8;
    } catch {
      return 8;
    }
  });
  const [inboxPaneWidth, setInboxPaneWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('telepulse_inbox_pane_width'));
      return saved >= 260 && saved <= 560 ? saved : 360;
    } catch {
      return 360;
    }
  });
  const [isDraggingSplit, setIsDraggingSplit] = useState<'routing' | 'inbox' | null>(null);
  const [mobileShowChat, setMobileShowChat] = useState<boolean>(false);
  const chatShellRef = useRef<HTMLDivElement>(null);

  // Contacts are pre-scoped securely by /api/crm/state for all 5 roles
  const roleScopedContacts = contacts;

  // Top mode switcher: Live Inbox vs Chat History monitor
  const [viewMode, setViewMode] = useState<'inbox' | 'chat_history'>('inbox');
  const [historyRecords, setHistoryRecords] = useState<ChatHistoryRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historySearch, setHistorySearch] = useState('');
  const [historyPlatformFilter, setHistoryPlatformFilter] = useState<'all' | MessagingPlatform>('all');
  const [historySenderFilter, setHistorySenderFilter] = useState<'all' | 'contact' | 'agent' | 'bot'>('all');
  const [historyAgentFilter, setHistoryAgentFilter] = useState<string>('all');

  const fetchChatHistory = async () => {
    const localRows: ChatHistoryRecord[] = [];
    for (const c of roleScopedContacts) {
      const msgs = chats[c.id] || [];
      const modUser = allUsers.find((u) => u.id === (c.assignedModeratorId || c.assignedToAgentId));
      for (const m of msgs) {
        const effPlatform = (m.platform || c.platform || 'telegram') as MessagingPlatform;
        if (historyPlatformFilter !== 'all' && effPlatform !== historyPlatformFilter) continue;
        if (historySenderFilter !== 'all' && m.sender !== historySenderFilter) continue;
        if (
          historyAgentFilter !== 'all' &&
          c.assignedModeratorId !== historyAgentFilter &&
          c.assignedToAgentId !== historyAgentFilter
        ) {
          continue;
        }
        const hay = `${c.name} ${c.phoneNumber} ${c.email || ''} ${m.text || ''} ${m.senderName || ''}`.toLowerCase();
        if (historySearch.trim() && !hay.includes(historySearch.trim().toLowerCase())) continue;
        localRows.push({
          id: m.id,
          contactId: c.id,
          contactName: c.name,
          contactPhone: c.phoneNumber,
          contactEmail: c.email,
          platform: effPlatform,
          sender: m.sender,
          senderName: m.senderName || (m.sender === 'agent' ? 'Agent' : c.name),
          text: m.text || (m.attachment ? `[Attachment: ${m.attachment.name}]` : ''),
          timestamp: m.timestamp,
          status: m.status,
          sessionLabel: m.sessionLabel,
          connectionLabel: m.connectionLabel,
          assignedModeratorId: c.assignedModeratorId || c.assignedToAgentId,
          assignedModeratorName: modUser?.name,
        });
      }
    }

    if (!authToken) {
      setHistoryRecords(localRows.reverse());
      return;
    }

    setLoadingHistory(true);
    setHistoryError(null);
    try {
      const params = new URLSearchParams();
      if (historyPlatformFilter !== 'all') params.set('platform', historyPlatformFilter);
      if (historySenderFilter !== 'all') params.set('sender', historySenderFilter);
      if (historyAgentFilter !== 'all') params.set('agentId', historyAgentFilter);
      if (historySearch.trim()) params.set('q', historySearch.trim());
      const res = await fetch(`/api/crm/chat-history?${params.toString()}`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && Array.isArray(data.history)) {
        const seenIds = new Set<string>();
        const merged: ChatHistoryRecord[] = [];
        for (const rec of data.history as ChatHistoryRecord[]) {
          if (!seenIds.has(rec.id)) {
            seenIds.add(rec.id);
            merged.push(rec);
          }
        }
        for (const loc of localRows.reverse()) {
          if (!seenIds.has(loc.id)) {
            seenIds.add(loc.id);
            merged.push(loc);
          }
        }
        setHistoryRecords(merged);
      } else {
        setHistoryRecords(localRows.reverse());
        if (!res.ok) setHistoryError(data?.error || 'Could not refresh server chat history.');
      }
    } catch {
      setHistoryRecords(localRows.reverse());
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    if (!canUseHistory && viewMode === 'chat_history') {
      setViewMode('inbox');
      return;
    }
    if (viewMode === 'chat_history' && canUseHistory) {
      void fetchChatHistory();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewMode, canUseHistory, historyPlatformFilter, historySenderFilter, historyAgentFilter, historySearch, authToken]);

  const [inboxFilter, setInboxFilter] = useState<'all' | 'active_chats' | 'unread' | 'unassigned' | 'assigned' | 'opted_out'>('all');
  const [platformFilter, setPlatformFilter] = useState<'all' | MessagingPlatform>('all');
  const [showArchived, setShowArchived] = useState(false);
  const [unreadFirst, setUnreadFirst] = useState(false);
  const [localArchivedMap, setLocalArchivedMap] = useState<Record<string, boolean>>({});
  const [manualUnreadMap, setManualUnreadMap] = useState<Record<string, boolean>>({});
  const [channelsStatus, setChannelsStatus] = useState<{
    channels: Record<string, ChannelStatusEntry>;
    totalConnectedChannels: number;
    totalConnectedAccounts: number;
    totalVerifiedAccounts?: number;
    totalUnverifiedAccounts?: number;
    totalErrorAccounts?: number;
  } | null>(null);
  const [syncingLive, setSyncingLive] = useState(false);
  const [syncLiveNotice, setSyncLiveNotice] = useState<string | null>(null);
  const [retryingMsgId, setRetryingMsgId] = useState<string | null>(null);
  const [clearingCacheLocal, setClearingCacheLocal] = useState(false);
  const [deleteThreadModal, setDeleteThreadModal] = useState<{
    contact: Contact;
    deleteContact: boolean;
  } | null>(null);
  const [deletingThread, setDeletingThread] = useState(false);
  const [ipLookupInput, setIpLookupInput] = useState('');
  const [lookingUpIdentity, setLookingUpIdentity] = useState(false);
  const [identityLookupNote, setIdentityLookupNote] = useState<string | null>(null);
  const userManuallyPickedContactRef = useRef<boolean>(Boolean(initialContactId));

  const fetchChannelsStatus = async () => {
    if (!authToken) return;
    try {
      const res = await fetch('/api/inbox/channels-status', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && data.channels) {
        setChannelsStatus({
          channels: data.channels,
          totalConnectedChannels: Number(data.totalConnectedChannels || 0),
          totalConnectedAccounts: Number(data.totalConnectedAccounts || 0),
          totalVerifiedAccounts: typeof data.totalVerifiedAccounts === 'number' ? data.totalVerifiedAccounts : undefined,
          totalUnverifiedAccounts: typeof data.totalUnverifiedAccounts === 'number' ? data.totalUnverifiedAccounts : undefined,
          totalErrorAccounts: typeof data.totalErrorAccounts === 'number' ? data.totalErrorAccounts : undefined,
        });
      }
    } catch {}
  };

  useEffect(() => {
    void fetchChannelsStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken, userbotSessions.length]);

  const handleManualLiveSync = async () => {
    if (syncingLive) return;
    setSyncingLive(true);
    try {
      const res = await onSyncLiveMessages?.();
      await fetchChannelsStatus();
      if (res && res.ok === false) {
        setSyncLiveNotice(res.error || 'Could not sync live channels.');
      } else {
        const count = Number(res?.syncedCount || 0);
        const errHint = res?.errors?.length
          ? ` (${res.errors[0]})`
          : res?.notices?.length
          ? ` (${res.notices[0]})`
          : '';
        setSyncLiveNotice(
          count > 0
            ? `Synced ${count} new message(s) across live accounts.${errHint}`
            : `Channels checked — inbox is up to date.${errHint}`
        );
      }
      setTimeout(() => setSyncLiveNotice(null), 6500);
    } finally {
      setSyncingLive(false);
    }
  };

  const [activeContactId, setActiveContactId] = useState<string>(() => {
    if (initialContactId && roleScopedContacts.some((c) => c.id === initialContactId)) {
      return initialContactId;
    }
    const withMessages = roleScopedContacts.find((c) => (chats[c.id]?.length || 0) > 0);
    return withMessages?.id || roleScopedContacts[0]?.id || '';
  });
  const [chatSearch, setChatSearch] = useState('');
  const [inChatSearchOpen, setInChatSearchOpen] = useState(false);
  const [inChatQuery, setInChatQuery] = useState('');
  const [chatInputText, setChatInputText] = useState('');
  const [isCustomerTyping, setIsCustomerTyping] = useState(false);
  const [isUserbotTyping, setIsUserbotTyping] = useState(false);
  const [autoReplyEnabled, setAutoReplyEnabled] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);

  // Telegram Popovers & Drawers
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [emojiCategory, setEmojiCategory] = useState('recent');
  const [emojiSearch, setEmojiSearch] = useState('');
  const [emojiPanelTab, setEmojiPanelTab] = useState<'emoji' | 'templates'>('emoji');
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [formatBarOpen, setFormatBarOpen] = useState(false);
  const [slashMenuOpen, setSlashMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  // Quick-dial "Chat Any Phone Number" modal state
  const [isNewPhoneChatOpen, setIsNewPhoneChatOpen] = useState(false);
  const [newPhoneTarget, setNewPhoneTarget] = useState('');
  const [newPhoneName, setNewPhoneName] = useState('');
  const [newPhoneDialCode, setNewPhoneDialCode] = useState<string>(() =>
    getSavedDefaultCountryCode()
  );
  const [newPhoneSessionId, setNewPhoneSessionId] = useState<string>('');
  const [newPhonePlatform, setNewPhonePlatform] = useState<MessagingPlatform>('telegram');
  const [startingPhoneChat, setStartingPhoneChat] = useState(false);
  const [newPhoneError, setNewPhoneError] = useState<string | null>(null);

  // Reply, Attachment, Voice Recording & Copy feedback
  const [replyingTo, setReplyingTo] = useState<ChatMessage['replyTo'] | null>(null);
  const [pendingAttachment, setPendingAttachment] = useState<ChatMessage['attachment'] | null>(null);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [sendFeedbackBanner, setSendFeedbackBanner] = useState<{
    type: 'warning' | 'error';
    text: string;
  } | null>(null);
  const [previewImage, setPreviewImage] = useState<{
    url: string;
    name: string;
    size?: string;
    senderName?: string;
    timestamp?: string;
    caption?: string;
    messageId?: string;
  } | null>(null);
  const [previewZoom, setPreviewZoom] = useState(1);
  const [previewLoadError, setPreviewLoadError] = useState(false);

  // Google Translate state (supports Bengali, English, and all 249 languages)
  const [messageTranslations, setMessageTranslations] = useState<
    Record<string, { text: string; targetLang: string; loading?: boolean }>
  >({});
  const [preferredChatTranslateLang, setPreferredChatTranslateLang] = useState<string>(() => {
    try {
      return localStorage.getItem('telepulse_chat_translate_lang') || 'bn';
    } catch {
      return 'bn';
    }
  });
  const [chatBodyTranslateLang, setChatBodyTranslateLang] = useState<string | null>(null);
  const [headerTranslatePickerOpen, setHeaderTranslatePickerOpen] = useState(false);
  const [openBubbleLangPickerId, setOpenBubbleLangPickerId] = useState<string | null>(null);
  const [composerLangPickerOpen, setComposerLangPickerOpen] = useState(false);
  const [sendLangPickerOpen, setSendLangPickerOpen] = useState(false);
  const [isSendingTranslated, setIsSendingTranslated] = useState(false);
  const [perChatSendLang, setPerChatSendLang] = useState<Record<string, string>>(() => {
    try {
      const saved = localStorage.getItem('telepulse_per_chat_send_lang');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [replyTranslating, setReplyTranslating] = useState(false);
  const [translatedReplyPreview, setTranslatedReplyPreview] = useState<{
    text: string;
    targetLang: string;
  } | null>(null);

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const gifInputRef = useRef<HTMLInputElement>(null);
  const stickerInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const userbotTypingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const customerTypingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);

  const isContactArchived = (c: Contact) =>
    onToggleArchiveThread ? Boolean(c.isArchived) : localArchivedMap[c.id] ?? Boolean(c.isArchived);

  const getUnreadCount = (contactId: string) => {
    const msgs = chats[contactId] || [];
    const incomingUnread = msgs.filter((m) => m.sender === 'contact' && m.status !== 'read').length;
    if (incomingUnread > 0) return incomingUnread;
    return manualUnreadMap[contactId] ? 1 : 0;
  };

  const isThreadInactive = (c: Contact) =>
    !isContactArchived(c) &&
    (!isContactChannelActive(c) ||
      c.stage === 'churned' ||
      c.optInStatus === 'opted_out' ||
      c.optInStatus === 'dnc_suppressed');

  const {
    archivedContacts,
    activeWorkspaceContacts,
    inactiveActiveIds,
    totalUnreadThreadsCount,
    activeChatsCount,
  } = useMemo(() => {
    const archived: Contact[] = [];
    const active: Contact[] = [];
    const inactiveIds: string[] = [];
    let unreadCount = 0;
    let activeChats = 0;
    for (const c of roleScopedContacts) {
      if (isContactArchived(c)) {
        archived.push(c);
      } else {
        active.push(c);
        if (isThreadInactive(c)) inactiveIds.push(c.id);
        if (getUnreadCount(c.id) > 0) unreadCount += 1;
        if ((chats[c.id]?.length || 0) > 0) activeChats += 1;
      }
    }
    return {
      archivedContacts: archived,
      activeWorkspaceContacts: active,
      inactiveActiveIds: inactiveIds,
      totalUnreadThreadsCount: unreadCount,
      activeChatsCount: activeChats,
    };
  }, [roleScopedContacts, chats, manualUnreadMap, localArchivedMap, onToggleArchiveThread]);

  const getLatestMessageTsMs = (contactId: string): number => {
    const msgs = chats[contactId] || [];
    let best = 0;
    for (const m of msgs) {
      let ts = 0;
      if (typeof m.createdAtMs === 'number' && m.createdAtMs > 0) {
        ts = m.createdAtMs;
      } else {
        const idMatch = String(m.id || '').match(/(\d{13})/);
        if (idMatch) {
          ts = Number(idMatch[1]);
        } else if (m.timestamp) {
          const parsed = Date.parse(m.timestamp);
          if (Number.isFinite(parsed) && parsed > 0) ts = parsed;
        }
      }
      if (ts > best) best = ts;
    }
    if (best > 0) return best;
    const contact = contacts.find((c) => c.id === contactId);
    if (contact?.createdAt) {
      const parsedCreated = Date.parse(contact.createdAt);
      if (Number.isFinite(parsedCreated) && parsedCreated > 0) return parsedCreated;
    }
    return msgs.length;
  };

  useEffect(() => {
    if (initialContactId && roleScopedContacts.some((c) => c.id === initialContactId)) {
      userManuallyPickedContactRef.current = true;
      setActiveContactId(initialContactId);
      const target = roleScopedContacts.find((c) => c.id === initialContactId);
      if (target && isContactArchived(target)) {
        setShowArchived(true);
      }
    } else if (!roleScopedContacts.some((c) => c.id === activeContactId)) {
      const firstActive =
        activeWorkspaceContacts.find((c) => getUnreadCount(c.id) > 0) ||
        activeWorkspaceContacts.find((c) => (chats[c.id]?.length || 0) > 0) ||
        activeWorkspaceContacts[0] ||
        roleScopedContacts[0];
      setActiveContactId(firstActive?.id || '');
    } else if (
      !userManuallyPickedContactRef.current &&
      (chats[activeContactId]?.length || 0) === 0
    ) {
      const betterThread =
        activeWorkspaceContacts.find((c) => getUnreadCount(c.id) > 0) ||
        activeWorkspaceContacts.find((c) => (chats[c.id]?.length || 0) > 0);
      if (betterThread && betterThread.id !== activeContactId) {
        setActiveContactId(betterThread.id);
      }
    }
  }, [initialContactId, currentUser.id, currentUser.role, contacts, chats]);

  const handleToggleArchive = (contactId: string, archive: boolean) => {
    if (onToggleArchiveThread) {
      onToggleArchiveThread(contactId, archive);
    } else {
      setLocalArchivedMap((prev) => ({ ...prev, [contactId]: archive }));
    }
    if (activeContactId === contactId) {
      const remaining = (showArchived ? archivedContacts : activeWorkspaceContacts).filter(
        (c) => c.id !== contactId
      );
      const nextId = remaining[0]?.id || '';
      setActiveContactId(nextId);
      if (nextId) onSelectContact?.(nextId);
    }
  };

  const handleBatchArchiveInactive = () => {
    if (inactiveActiveIds.length === 0) return;
    if (onArchiveInactiveThreads) {
      onArchiveInactiveThreads(inactiveActiveIds);
    } else {
      setLocalArchivedMap((prev) => {
        const next = { ...prev };
        inactiveActiveIds.forEach((id) => {
          next[id] = true;
        });
        return next;
      });
    }
    if (inactiveActiveIds.includes(activeContactId)) {
      const remaining = activeWorkspaceContacts.filter((c) => !inactiveActiveIds.includes(c.id));
      const nextId = remaining[0]?.id || '';
      setActiveContactId(nextId);
      if (nextId) onSelectContact?.(nextId);
    }
  };

  const handleMarkContactRead = (contactId: string) => {
    setManualUnreadMap((prev) => {
      if (!prev[contactId]) return prev;
      const next = { ...prev };
      delete next[contactId];
      return next;
    });
    onMarkIncomingRead?.(contactId);
  };

  const handleMarkContactUnread = (contactId: string) => {
    const msgs = chats[contactId] || [];
    if (msgs.some((m) => m.sender === 'contact')) {
      onMarkIncomingUnread?.(contactId);
    } else {
      setManualUnreadMap((prev) => ({ ...prev, [contactId]: true }));
    }
  };

  const scopedViewContacts = showArchived ? archivedContacts : activeWorkspaceContacts;
  const activeContact =
    scopedViewContacts.find((c) => c.id === activeContactId) || scopedViewContacts[0];
  const activeSendLang = activeContact ? perChatSendLang[activeContact.id] || '' : '';
  const currentMessages = activeContact
    ? deduplicateMessageList(chats[activeContact.id] || [])
    : [];

  useEffect(() => {
    setIpLookupInput(activeContact?.ipAddress || activeContact?.customFields?.ipAddress || activeContact?.customFields?.ip || '');
    setIdentityLookupNote(null);
  }, [activeContact?.id, activeContact?.ipAddress]);

  const handleLookupIdentity = async (overrideIp?: string) => {
    if (!activeContact || !authToken) return;
    const ipToUse = String(overrideIp ?? ipLookupInput).trim();
    setLookingUpIdentity(true);
    setIdentityLookupNote(null);
    try {
      const res = await fetch('/api/contacts/lookup-identity', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          contactId: activeContact.id,
          ipAddress: ipToUse || undefined,
          phoneNumber: activeContact.phoneNumber,
          name: activeContact.name,
          telegramUsername: activeContact.telegramUsername,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        onUpdateContact?.(activeContact.id, {
          ...(data.ipAddress ? { ipAddress: data.ipAddress } : {}),
          ...(data.country ? { country: data.country } : {}),
          ...(data.countryCode ? { countryCode: data.countryCode } : {}),
          ...(data.countryFlag ? { countryFlag: data.countryFlag } : {}),
          ...(data.city ? { city: data.city } : {}),
          ...(data.region ? { region: data.region } : {}),
          ...(data.isp ? { isp: data.isp } : {}),
          ...(data.realName ? { realName: data.realName } : {}),
          ...(data.locationSource ? { locationSource: data.locationSource } : {}),
        });
        if (data.warning) {
          setIdentityLookupNote(data.warning);
        } else if (data.country) {
          setIdentityLookupNote(`Verified via ${data.locationSource === 'ip+phone' ? 'IP + Phone' : data.locationSource === 'ip' ? 'IP address' : 'Phone code'}`);
        } else {
          setIdentityLookupNote('No country matched yet. Add a public IP or E.164 phone number.');
        }
      } else {
        setIdentityLookupNote(data?.error || 'Could not resolve customer identity.');
      }
    } catch {
      setIdentityLookupNote('Network error during identity lookup.');
    } finally {
      setLookingUpIdentity(false);
    }
  };

  const handleConfirmDeleteThread = async () => {
    if (!deleteThreadModal || !onDeleteChatThread) return;
    setDeletingThread(true);
    try {
      const res = await onDeleteChatThread(
        deleteThreadModal.contact.id,
        deleteThreadModal.deleteContact
      );
      if (res && res.ok === false) {
        setSendFeedbackBanner({
          type: 'error',
          text: res.error || 'Could not delete chat conversation.',
        });
      } else {
        setSyncLiveNotice(
          deleteThreadModal.deleteContact
            ? `Deleted chat and contact "${deleteThreadModal.contact.name}".`
            : `Deleted conversation history for "${deleteThreadModal.contact.name}".`
        );
        if (deleteThreadModal.deleteContact && activeContactId === deleteThreadModal.contact.id) {
          const remaining = roleScopedContacts.filter((c) => c.id !== deleteThreadModal.contact.id);
          setActiveContactId(remaining[0]?.id || '');
        }
      }
    } finally {
      setDeletingThread(false);
      setDeleteThreadModal(null);
    }
  };
  const pinnedMessage = currentMessages.find((m) => m.isPinned);

  const handleSetChatSendLang = (contactId: string, langCode: string | null) => {
    setPerChatSendLang((prev) => {
      const next = { ...prev };
      if (!langCode) {
        delete next[contactId];
      } else {
        next[contactId] = langCode;
      }
      try {
        localStorage.setItem('telepulse_per_chat_send_lang', JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const inferMediaKindFromUrl = (
    rawUrl?: string,
    mimeType?: string
  ): 'photo' | 'video' | 'audio' | 'gif' | 'document' => {
    const m = String(mimeType || '').toLowerCase();
    const u = String(rawUrl || '').toLowerCase();
    if (m === 'image/gif' || /^data:image\/gif\b/.test(u) || /\.gif(\?|#|$)/.test(u)) return 'gif';
    if (m.startsWith('image/') || /^data:image\//.test(u) || /\.(jpe?g|png|webp|avif|bmp|heic|heif)(\?|#|$)/.test(u)) return 'photo';
    if (m.startsWith('video/') || /^data:video\//.test(u) || /\.(mp4|webm|mov|m4v|3gp|ogv)(\?|#|$)/.test(u)) return 'video';
    if (m.startsWith('audio/') || /^data:audio\//.test(u) || /\.(mp3|ogg|oga|opus|wav|m4a|aac|flac|weba)(\?|#|$)/.test(u)) return 'audio';
    return 'document';
  };

  const isVideoMedia = (url?: string, mimeType?: string): boolean => {
    const m = String(mimeType || '').toLowerCase();
    const u = String(url || '').toLowerCase();
    if (m.startsWith('audio/') || /^data:audio\//.test(u) || /\.(weba|ogg|oga|opus|mp3|wav|m4a|aac|flac)(\?|#|$)/.test(u)) {
      return false;
    }
    return m.startsWith('video/') || /^data:video\//.test(u) || /\.(mp4|webm|mov|m4v|3gp|ogv)(\?|#|$)/.test(u);
  };

  const uploadMediaToServer = async (
    dataUrl: string,
    meta: {
      name: string;
      type: 'photo' | 'video' | 'audio' | 'voice' | 'gif' | 'sticker' | 'document';
      mimeType?: string;
      durationSec?: number;
      fallbackSize?: string;
    }
  ): Promise<{ url: string; mimeType?: string; size?: string; error?: string }> => {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) {
        headers['Authorization'] = `Bearer ${authToken}`;
      }
      const res = await fetch('/api/media/upload', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify({
          dataUrl,
          name: meta.name,
          type: meta.type,
          mimeType: meta.mimeType,
          durationSec: meta.durationSec,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && typeof data?.url === 'string') {
        return {
          url: data.url,
          mimeType: data.mimeType || meta.mimeType,
          size: data.size || meta.fallbackSize,
        };
      }
      return {
        url: dataUrl,
        mimeType: meta.mimeType,
        size: meta.fallbackSize,
        error: data?.error || `Media upload failed (HTTP ${res.status}).`,
      };
    } catch (err: any) {
      return {
        url: dataUrl,
        mimeType: meta.mimeType,
        size: meta.fallbackSize,
        error: err?.message || 'Network error uploading media.',
      };
    }
  };

  const threadPhotos = currentMessages
    .filter((m) => {
      const url = m.attachment?.url || m.mediaUrl;
      if (!url) return false;
      if (m.attachment) {
        return (
          (m.attachment.type === 'photo' || m.attachment.type === 'gif' || m.attachment.type === 'sticker') &&
          !isVideoMedia(url, m.attachment.mimeType)
        );
      }
      const kind = inferMediaKindFromUrl(m.mediaUrl);
      return kind === 'photo' || kind === 'gif';
    })
    .map((m) => ({
      messageId: m.id,
      url: m.attachment?.url || m.mediaUrl || '',
      name: m.attachment?.name || 'Media Image',
      size: m.attachment?.size,
      senderName: m.sender === 'agent' ? m.senderName : activeContact?.name || m.senderName,
      timestamp: m.timestamp,
      caption: m.text,
    }));

  const currentPreviewIndex = previewImage?.messageId
    ? threadPhotos.findIndex((p) => p.messageId === previewImage.messageId)
    : -1;

  const openImagePreview = (item: {
    url: string;
    name: string;
    size?: string;
    senderName?: string;
    timestamp?: string;
    caption?: string;
    messageId?: string;
  }) => {
    setPreviewImage(item);
    setPreviewZoom(1);
    setPreviewLoadError(false);
  };

  const navigatePreviewPhoto = (direction: -1 | 1) => {
    if (threadPhotos.length <= 1 || currentPreviewIndex < 0) return;
    const nextIndex = (currentPreviewIndex + direction + threadPhotos.length) % threadPhotos.length;
    openImagePreview(threadPhotos[nextIndex]);
  };

  const isOptedOut =
    activeContact?.optInStatus === 'opted_out' || activeContact?.optInStatus === 'dnc_suppressed';

  const initiatingSession = activeContact?.initialSessionId
    ? userbotSessions.find((u) => u.id === activeContact.initialSessionId)
    : userbotSessions[0];

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) return;
    container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
  }, [currentMessages.length, isCustomerTyping, isUserbotTyping, activeContact?.id]);

  useEffect(() => {
    setPreviewImage(null);
    setChatBodyTranslateLang(null);
    setOpenBubbleLangPickerId(null);
    setHeaderTranslatePickerOpen(false);
    setComposerLangPickerOpen(false);
    setSendLangPickerOpen(false);
    setTranslatedReplyPreview(null);
    setIsRecordingVoice(false);
    setVoiceSeconds(0);
    setReplyingTo(null);
    setPendingAttachment(null);
    setInChatSearchOpen(false);
    setInChatQuery('');
    setEmojiOpen(false);
    setAttachMenuOpen(false);
    setMoreMenuOpen(false);
    setSendFeedbackBanner(null);
  }, [activeContact?.id]);

  useEffect(() => {
    const onEscapePopovers = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setEmojiOpen(false);
      setAttachMenuOpen(false);
      setMoreMenuOpen(false);
      setHeaderTranslatePickerOpen(false);
      setComposerLangPickerOpen(false);
      setSendLangPickerOpen(false);
      setOpenBubbleLangPickerId(null);
    };
    document.addEventListener('keydown', onEscapePopovers);
    return () => document.removeEventListener('keydown', onEscapePopovers);
  }, []);

  useEffect(() => {
    if (!previewImage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreviewImage(null);
      } else if (e.key === 'ArrowLeft') {
        if (threadPhotos.length > 1 && currentPreviewIndex >= 0) {
          const prevIdx = (currentPreviewIndex - 1 + threadPhotos.length) % threadPhotos.length;
          openImagePreview(threadPhotos[prevIdx]);
        }
      } else if (e.key === 'ArrowRight') {
        if (threadPhotos.length > 1 && currentPreviewIndex >= 0) {
          const nextIdx = (currentPreviewIndex + 1) % threadPhotos.length;
          openImagePreview(threadPhotos[nextIdx]);
        }
      } else if (e.key === '+' || e.key === '=') {
        setPreviewZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))));
      } else if (e.key === '-') {
        setPreviewZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previewImage, currentPreviewIndex, threadPhotos.length]);

  useEffect(() => {
    try {
      localStorage.setItem('telepulse_routing_bar_scale', String(routingBarScale));
    } catch {}
  }, [routingBarScale]);

  useEffect(() => {
    try {
      localStorage.setItem('telepulse_routing_bar_pad', String(routingBarExtraPad));
    } catch {}
  }, [routingBarExtraPad]);

  useEffect(() => {
    try {
      localStorage.setItem('telepulse_inbox_pane_width', String(inboxPaneWidth));
    } catch {}
  }, [inboxPaneWidth]);

  const startRoutingBarResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const initialPad = routingBarExtraPad;
    const initialScale = routingBarScale;
    setIsDraggingSplit('routing');

    const onMove = (ev: PointerEvent) => {
      const dy = ev.clientY - startY;
      const nextPad = Math.max(4, Math.min(36, Math.round(initialPad + dy * 0.35)));
      const nextScale = Math.max(85, Math.min(120, Math.round(initialScale + dy * 0.25)));
      setRoutingBarExtraPad(nextPad);
      setRoutingBarScale(nextScale);
    };

    const onUp = () => {
      setIsDraggingSplit(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startInboxWidthResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const initialWidth = inboxPaneWidth;
    setIsDraggingSplit('inbox');

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const maxAllowed = chatShellRef.current
        ? Math.min(580, Math.round(chatShellRef.current.clientWidth * 0.55))
        : 540;
      const nextWidth = Math.max(260, Math.min(maxAllowed, Math.round(initialWidth + dx)));
      setInboxPaneWidth(nextWidth);
    };

    const onUp = () => {
      setIsDraggingSplit(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  useEffect(() => {
    return () => {
      if (userbotTypingTimerRef.current) clearTimeout(userbotTypingTimerRef.current);
      if (customerTypingTimerRef.current) clearTimeout(customerTypingTimerRef.current);
      try {
        mediaRecorderRef.current?.stop();
      } catch {}
      try {
        mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
      } catch {}
    };
  }, []);

  // Voice recording timer
  useEffect(() => {
    if (!isRecordingVoice) return;
    const timer = setInterval(() => setVoiceSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [isRecordingVoice]);

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 130)}px`;
  }, [chatInputText]);

  const insertAtCursor = (snippet: string) => {
    const el = textareaRef.current;
    if (!el) {
      setChatInputText((prev) => prev + snippet);
      return;
    }
    const start = el.selectionStart ?? chatInputText.length;
    const end = el.selectionEnd ?? chatInputText.length;
    const next = chatInputText.slice(0, start) + snippet + chatInputText.slice(end);
    setChatInputText(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const applyFormat = (wrapper: '**' | '__' | '`') => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    const selected = chatInputText.slice(start, end) || 'text';
    const next = chatInputText.slice(0, start) + wrapper + selected + wrapper + chatInputText.slice(end);
    setChatInputText(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + wrapper.length, start + wrapper.length + selected.length);
    });
  };

  const stopVoiceTracks = () => {
    try {
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    } catch {}
    mediaStreamRef.current = null;
    mediaRecorderRef.current = null;
  };

  const startVoiceRecording = async () => {
    if (!activeContact || isOptedOut) return;
    setVoiceSeconds(0);
    voiceChunksRef.current = [];
    setSendFeedbackBanner(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setSendFeedbackBanner({
        type: 'warning',
        text: 'Microphone recording is not supported in this browser. You can attach an audio file instead.',
      });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')
        ? 'audio/ogg;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) voiceChunksRef.current.push(ev.data);
      };
      recorder.start(250);
      mediaRecorderRef.current = recorder;
      setIsRecordingVoice(true);
    } catch (err: any) {
      stopVoiceTracks();
      const errName = String(err?.name || '');
      const isDenied = errName === 'NotAllowedError' || errName === 'PermissionDeniedError';
      const isNotFound = errName === 'NotFoundError' || errName === 'DevicesNotFoundError';
      const isBusy = errName === 'NotReadableError' || errName === 'TrackStartError';
      const msg = isNotFound
        ? 'No microphone detected. You can attach an audio file instead.'
        : isBusy
        ? 'Microphone is currently in use by another app. Close it or attach an audio file.'
        : isDenied
        ? 'Microphone access is blocked by your browser or preview frame. Allow mic permission in site settings or upload an audio file.'
        : 'Could not start microphone recording. You can upload an audio file instead.';
      setSendFeedbackBanner({
        type: 'warning',
        text: msg,
      });
    }
  };

  const cancelVoiceRecording = () => {
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.onstop = null;
        mediaRecorderRef.current.stop();
      }
    } catch {}
    voiceChunksRef.current = [];
    stopVoiceTracks();
    setIsRecordingVoice(false);
    setVoiceSeconds(0);
  };

  const handleFileChosen = (
    e: React.ChangeEvent<HTMLInputElement>,
    type: 'photo' | 'video' | 'audio' | 'gif' | 'sticker' | 'document'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const maxBytes = 8 * 1024 * 1024;
    if (file.size > maxBytes) {
      setSendFeedbackBanner({
        type: 'error',
        text: 'File is too large. Maximum allowed attachment size is 8 MB.',
      });
      setAttachMenuOpen(false);
      e.target.value = '';
      return;
    }
    if (/\.(html?|svg|xhtml|xml|js|mjs|cjs|ts|php|phtml|exe|bat|cmd|sh|ps1|scr|jar)$/i.test(file.name)) {
      setSendFeedbackBanner({
        type: 'error',
        text: 'Unsafe file type blocked for security.',
      });
      setAttachMenuOpen(false);
      e.target.value = '';
      return;
    }
    const sizeStr =
      file.size > 1024 * 1024
        ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
        : `${Math.max(1, Math.round(file.size / 1024))} KB`;
    const mime = String(file.type || '').toLowerCase();

    if (type === 'photo') {
      const allowedImageTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/heic', 'image/heif'];
      if (mime && !allowedImageTypes.includes(mime)) {
        setSendFeedbackBanner({
          type: 'error',
          text: 'Only JPG, PNG, WebP, GIF, AVIF, and HEIC images are allowed (SVG/HTML blocked).',
        });
        setAttachMenuOpen(false);
        e.target.value = '';
        return;
      }
    } else if (type === 'video') {
      const allowedVideoTypes = ['video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp', 'video/x-m4v', 'video/ogg'];
      if (mime && !allowedVideoTypes.includes(mime)) {
        setSendFeedbackBanner({
          type: 'error',
          text: 'Allowed video formats: MP4, WebM, MOV, 3GP, M4V, OGV (max 8 MB).',
        });
        setAttachMenuOpen(false);
        e.target.value = '';
        return;
      }
    } else if (type === 'audio') {
      const allowedAudioTypes = ['audio/mpeg', 'audio/mp3', 'audio/ogg', 'audio/opus', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/aac', 'audio/flac', 'audio/webm'];
      if (mime && !allowedAudioTypes.includes(mime)) {
        setSendFeedbackBanner({
          type: 'error',
          text: 'Allowed audio formats: MP3, OGG, WAV, M4A, AAC, FLAC, WebM (max 8 MB).',
        });
        setAttachMenuOpen(false);
        e.target.value = '';
        return;
      }
    } else if (type === 'gif') {
      const allowedGifTypes = ['image/gif', 'video/mp4', 'video/webm'];
      if (mime && !allowedGifTypes.includes(mime)) {
        setSendFeedbackBanner({
          type: 'error',
          text: 'GIF animations must be .gif, .mp4, or .webm (max 8 MB).',
        });
        setAttachMenuOpen(false);
        e.target.value = '';
        return;
      }
    } else if (type === 'sticker') {
      const allowedStickerTypes = ['image/webp', 'image/png', 'image/gif', 'video/webm'];
      if (mime && !allowedStickerTypes.includes(mime)) {
        setSendFeedbackBanner({
          type: 'error',
          text: 'Stickers must be WebP, PNG, GIF, or WebM (max 8 MB).',
        });
        setAttachMenuOpen(false);
        e.target.value = '';
        return;
      }
    }

    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : undefined;
      if (!dataUrl) return;
      // Show immediate preview, then swap to durable /api/media/... URL so it persists across reloads & real-time SSE
      const tempMime = mime || undefined;
      setPendingAttachment({
        type,
        name: file.name,
        size: sizeStr,
        url: dataUrl,
        ...(tempMime ? { mimeType: tempMime } : {}),
      });
      const uploaded = await uploadMediaToServer(dataUrl, {
        name: file.name,
        type,
        mimeType: tempMime,
        fallbackSize: sizeStr,
      });
      if (uploaded.error) {
        setSendFeedbackBanner({
          type: 'error',
          text: `Upload warning: ${uploaded.error}`,
        });
      }
      setPendingAttachment((cur) =>
        cur && cur.name === file.name && cur.url === dataUrl
          ? {
              ...cur,
              url: uploaded.url,
              size: uploaded.size || cur.size,
              ...(uploaded.mimeType ? { mimeType: uploaded.mimeType } : {}),
            }
          : cur
      );
    };
    reader.readAsDataURL(file);
    setAttachMenuOpen(false);
    e.target.value = '';
  };

  const handleSendVoiceNote = () => {
    if (!activeContact || isOptedOut) return;
    const duration = Math.max(1, voiceSeconds);
    const targetContactId = activeContact.id;
    const replySnapshot = replyingTo || undefined;
    const recorder = mediaRecorderRef.current;

    const finalizeSend = async (audioDataUrl?: string, mimeLabel = 'weba', voiceMime = 'audio/webm') => {
      stopVoiceTracks();
      setIsRecordingVoice(false);
      setVoiceSeconds(0);
      setReplyingTo(null);
      if (!audioDataUrl) {
        setSendFeedbackBanner({
          type: 'error',
          text: 'Voice recording was empty. Please try holding the mic a little longer.',
        });
        return;
      }
      const cleanMime = voiceMime.split(';')[0].trim().toLowerCase() || 'audio/webm';
      const voiceName = `voice-${Date.now()}.${mimeLabel}`;
      const uploaded = await uploadMediaToServer(audioDataUrl, {
        name: voiceName,
        type: 'voice',
        mimeType: cleanMime,
        durationSec: duration,
      });
      if (uploaded.error) {
        setSendFeedbackBanner({
          type: 'error',
          text: `Voice upload warning: ${uploaded.error}`,
        });
      }
      void onSendMessage(targetContactId, '', {
        replyTo: replySnapshot,
        attachment: {
          type: 'voice',
          name: voiceName,
          durationSec: duration,
          url: uploaded.url,
          size: uploaded.size,
          mimeType: uploaded.mimeType || cleanMime,
        },
      });
    };

    if (!recorder || recorder.state === 'inactive') {
      void finalizeSend(undefined);
      return;
    }

    recorder.onstop = () => {
      const mime = recorder.mimeType || 'audio/webm';
      const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'weba';
      const blob = new Blob(voiceChunksRef.current, { type: mime });
      voiceChunksRef.current = [];
      if (blob.size === 0) {
        void finalizeSend(undefined, ext, mime);
        return;
      }
      if (blob.size > 8 * 1024 * 1024) {
        stopVoiceTracks();
        setIsRecordingVoice(false);
        setVoiceSeconds(0);
        setSendFeedbackBanner({ type: 'error', text: 'Voice note exceeds 8 MB limit.' });
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        void finalizeSend(typeof reader.result === 'string' ? reader.result : undefined, ext, mime);
      };
      reader.readAsDataURL(blob);
    };
    try {
      recorder.stop();
    } catch {
      void finalizeSend(undefined);
    }
  };

  const handleTranslateMessage = async (
    msgId: string,
    text: string,
    explicitTargetLang?: string
  ) => {
    const existing = messageTranslations[msgId];
    let targetLang = explicitTargetLang;

    if (!targetLang) {
      if (existing && !existing.loading) {
        targetLang = existing.targetLang === 'en' ? 'bn' : 'en';
      } else {
        const detected = detectLanguage(text);
        if (preferredChatTranslateLang && preferredChatTranslateLang !== detected) {
          targetLang = preferredChatTranslateLang;
        } else {
          targetLang = detected === 'bn' ? 'en' : 'bn';
        }
      }
    }

    if (explicitTargetLang) {
      setPreferredChatTranslateLang(explicitTargetLang);
      try {
        localStorage.setItem('telepulse_chat_translate_lang', explicitTargetLang);
      } catch {}
    }

    setMessageTranslations((prev) => ({
      ...prev,
      [msgId]: { text: '', targetLang, loading: true },
    }));
    const res = await translateWithGoogle(text, targetLang);
    setMessageTranslations((prev) => ({
      ...prev,
      [msgId]: { text: res.translatedText, targetLang: res.targetLang || targetLang, loading: false },
    }));
  };

  const handleHideMessageTranslation = (msgId: string) => {
    setMessageTranslations((prev) => {
      const next = { ...prev };
      delete next[msgId];
      return next;
    });
  };

  const handleTranslateAllChatMessages = async (targetLang: string) => {
    setChatBodyTranslateLang(targetLang);
    setPreferredChatTranslateLang(targetLang);
    try {
      localStorage.setItem('telepulse_chat_translate_lang', targetLang);
    } catch {}

    const textMsgs = currentMessages.filter((m) => Boolean(String(m.text ?? '').trim()));
    if (textMsgs.length === 0) return;

    setMessageTranslations((prev) => {
      const next = { ...prev };
      for (const m of textMsgs) {
        next[m.id] = { text: '', targetLang, loading: true };
      }
      return next;
    });

    await Promise.all(
      textMsgs.map(async (m) => {
        const res = await translateWithGoogle(String(m.text ?? ''), targetLang);
        setMessageTranslations((prev) => ({
          ...prev,
          [m.id]: { text: res.translatedText, targetLang, loading: false },
        }));
      })
    );
  };

  const handleClearAllChatTranslations = () => {
    setChatBodyTranslateLang(null);
    setMessageTranslations((prev) => {
      const next = { ...prev };
      for (const m of currentMessages) {
        delete next[m.id];
      }
      return next;
    });
  };

  const handleTranslateReplyBeforeSend = async (targetLang: string) => {
    if (!chatInputText.trim()) return;
    setReplyTranslating(true);
    try {
      const res = await translateWithGoogle(chatInputText, targetLang);
      setTranslatedReplyPreview({ text: res.translatedText, targetLang });
    } finally {
      setReplyTranslating(false);
    }
  };

  const triggerSend = async () => {
    if (!activeContact || isOptedOut || isSendingTranslated) return;
    if (!chatInputText.trim() && !pendingAttachment) return;

    if (userbotTypingTimerRef.current) clearTimeout(userbotTypingTimerRef.current);
    setIsUserbotTyping(false);

    const typedText = chatInputText.trim();
    const targetContactId = activeContact.id;
    const sendLangForChat = perChatSendLang[targetContactId] || '';
    const replySnapshot = replyingTo || undefined;
    const attachmentSnapshot = pendingAttachment || undefined;

    let finalTextToSend = typedText;
    let originalTextMeta: string | undefined;
    let translatedLangMeta: string | undefined;

    if (typedText && sendLangForChat) {
      setIsSendingTranslated(true);
      try {
        const res = await translateWithGoogle(typedText, sendLangForChat);
        if (res.translatedText && res.translatedText.trim()) {
          finalTextToSend = res.translatedText.trim();
          translatedLangMeta = sendLangForChat;
          if (finalTextToSend !== typedText) {
            originalTextMeta = typedText;
          }
        }
      } finally {
        setIsSendingTranslated(false);
      }
    }

    // Optimistically clear composer immediately for zero perceived send latency
    setSendFeedbackBanner(null);
    setChatInputText('');
    setReplyingTo(null);
    setPendingAttachment(null);
    setTranslatedReplyPreview(null);
    setEmojiOpen(false);
    setSlashMenuOpen(false);
    setSendLangPickerOpen(false);

    const sendResult = await Promise.resolve(
      onSendMessage(targetContactId, finalTextToSend, {
        replyTo: replySnapshot,
        attachment: attachmentSnapshot,
        originalText: originalTextMeta,
        translatedLang: translatedLangMeta,
      })
    );
    if (sendResult && sendResult.ok === false) {
      setSendFeedbackBanner({
        type: 'error',
        text: sendResult.error || 'Message could not be delivered.',
      });
      if (!chatInputText && typedText) {
        setChatInputText(typedText);
      }
      if (attachmentSnapshot) {
        setPendingAttachment(attachmentSnapshot);
      }
    } else if (sendResult && (sendResult.simulated || sendResult.warning)) {
      setSendFeedbackBanner({
        type: 'warning',
        text:
          sendResult.warning ||
          (isViewer
            ? 'Saved locally only — channel delivery is currently offline.'
            : 'Saved locally only — attach a live API token or Bridge Webhook URL in Integrations for external delivery.'),
      });
    }

    if (autoReplyEnabled) {
      setTimeout(() => {
        setIsCustomerTyping(true);
        setTimeout(() => {
          setIsCustomerTyping(false);
          const reply = `Thanks ${currentUser.name}, received your message via ${initiatingSession?.label || 'Userbot'}!`;
          onSimulateCustomerReply(targetContactId, reply);
          if (soundEnabled) playChime();
        }, 1400);
      }, 450);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      triggerSend();
    } else if (e.key === 'Escape') {
      setEmojiOpen(false);
      setAttachMenuOpen(false);
      setSlashMenuOpen(false);
      setReplyingTo(null);
    }
  };

  const handleInputChange = (val: string) => {
    setChatInputText(val);
    if (userbotTypingTimerRef.current) clearTimeout(userbotTypingTimerRef.current);
    if (val.trim().length > 0) {
      setIsUserbotTyping(true);
      userbotTypingTimerRef.current = setTimeout(() => {
        setIsUserbotTyping(false);
      }, 1800);
    } else {
      setIsUserbotTyping(false);
    }

    if (val === '/') {
      setSlashMenuOpen(true);
    } else if (!val.startsWith('/')) {
      setSlashMenuOpen(false);
    }
  };

  const normalizedSearch = chatSearch.trim().toLowerCase();

  const filteredChatContacts = useMemo(() => {
    const matching = scopedViewContacts.filter((c) => {
      const contactPlat: MessagingPlatform = c.platform || 'telegram';
      if (platformFilter !== 'all' && contactPlat !== platformFilter) return false;
      if (!showArchived) {
        if (inboxFilter === 'active_chats' && (chats[c.id]?.length || 0) === 0) return false;
        if (inboxFilter === 'unread' && getUnreadCount(c.id) === 0) return false;
        if (!isModerator && !isViewer) {
          if (inboxFilter === 'unassigned' && c.assignedModeratorId) return false;
          if (inboxFilter === 'assigned' && !c.assignedModeratorId) return false;
          if (inboxFilter === 'opted_out' && c.optInStatus !== 'opted_out' && c.optInStatus !== 'dnc_suppressed')
            return false;
        }
      }
      if (!normalizedSearch) return true;

      const contactMatches =
        c.name.toLowerCase().includes(normalizedSearch) ||
        c.phoneNumber.toLowerCase().includes(normalizedSearch) ||
        (c.company && c.company.toLowerCase().includes(normalizedSearch)) ||
        (c.telegramUsername && c.telegramUsername.toLowerCase().includes(normalizedSearch));

      if (contactMatches) return true;

      const recentMessages = chats[c.id] || [];
      return recentMessages.some(
        (m) =>
          String(m.text ?? '').toLowerCase().includes(normalizedSearch) ||
          (m.attachment?.name && m.attachment.name.toLowerCase().includes(normalizedSearch))
      );
    });

    // Precompute unread count and latest timestamp once per contact (avoids O(N log N * M) sorting work)
    const meta = new Map<string, { unread: number; ts: number }>();
    for (const c of matching) {
      meta.set(c.id, {
        unread: unreadFirst ? getUnreadCount(c.id) : 0,
        ts: getLatestMessageTsMs(c.id),
      });
    }

    return [...matching].sort((a, b) => {
      const ma = meta.get(a.id)!;
      const mb = meta.get(b.id)!;
      if (unreadFirst) {
        if (ma.unread > 0 && mb.unread === 0) return -1;
        if (mb.unread > 0 && ma.unread === 0) return 1;
        if (ma.unread !== mb.unread) return mb.unread - ma.unread;
      }
      if (ma.ts > 0 && mb.ts === 0) return -1;
      if (mb.ts > 0 && ma.ts === 0) return 1;
      if (ma.ts !== mb.ts) return mb.ts - ma.ts;
      return 0;
    });
  }, [
    scopedViewContacts,
    platformFilter,
    showArchived,
    inboxFilter,
    chats,
    manualUnreadMap,
    isModerator,
    isViewer,
    normalizedSearch,
    unreadFirst,
  ]);

  const visibleMessages = inChatQuery.trim()
    ? currentMessages.filter((m) => String(m.text ?? '').toLowerCase().includes(inChatQuery.toLowerCase()))
    : currentMessages;

  const cannedReplies = [
    {
      cmd: '/welcome',
      label: 'Greeting & Support',
      text: 'Hello! Thanks for reaching out. Let me check your order status right away.',
    },
    {
      cmd: '/confirmed',
      label: 'Order Confirmed',
      text: 'Your order has been confirmed and is now queued for priority dispatch.',
    },
    {
      cmd: '/tracking',
      label: 'Tracking Link',
      text: `Order ${activeContact?.customFields?.Order_Number || '#ORD-101'} has been handed over to our courier partner.`,
    },
    {
      cmd: '/optout',
      label: 'Opt-Out Notice',
      text: 'Reply STOP or /unsubscribe anytime if you prefer not to receive updates.',
    },
  ];

  const activeEmojiList = useMemo(() => {
    if (!emojiSearch.trim()) {
      return EMOJI_CATEGORIES.find((c) => c.id === emojiCategory)?.emojis || EMOJI_CATEGORIES[0].emojis;
    }
    const q = emojiSearch.toLowerCase();
    const seen = new Set<string>();
    const out: string[] = [];
    for (const cat of EMOJI_CATEGORIES) {
      for (const em of cat.emojis) {
        if (seen.has(em)) continue;
        const kw = EMOJI_KEYWORDS[em] || '';
        if (kw.includes(q) || em.includes(q)) {
          seen.add(em);
          out.push(em);
        }
      }
    }
    return out;
  }, [emojiSearch, emojiCategory]);

  const activeRoutingTargetId =
    assignableUsers.find((u) => u.id === routingTargetModId)?.id ||
    assignableUsers[0]?.id ||
    '';
  const unassignedTotalCount = contacts.filter((c) => !c.assignedModeratorId).length;

  const allHistorySelected =
    historyRecords.length > 0 && historyRecords.every((r) => selectedHistoryIds.includes(r.id));

  const handleDeleteSelectedHistory = async () => {
    if (!canDeleteHistory || selectedHistoryIds.length === 0 || !onDeleteChatHistoryIds) return;
    setDeletingHistory(true);
    try {
      const idSet = new Set(selectedHistoryIds);
      const entries = historyRecords
        .filter((r) => idSet.has(r.id))
        .map((r) => ({ id: r.id, contactId: r.contactId }));
      await onDeleteChatHistoryIds(selectedHistoryIds, entries);
      setHistoryRecords((prev) => prev.filter((r) => !idSet.has(r.id)));
      setSelectedHistoryIds([]);
    } finally {
      setDeletingHistory(false);
    }
  };

  const handleDeleteAllHistory = async () => {
    if (!canDeleteHistory || !onClearAllChatHistory) return;
    setDeletingHistory(true);
    try {
      await onClearAllChatHistory();
      setHistoryRecords([]);
      setSelectedHistoryIds([]);
      setConfirmClearAllHistory(false);
    } finally {
      setDeletingHistory(false);
    }
  };

  return (
    <div className="h-full flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Hidden native file inputs for omnichannel media uploads */}
      <input
        ref={photoInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif,image/avif,image/heic,image/heif"
        className="hidden"
        onChange={(e) => handleFileChosen(e, 'photo')}
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,video/3gpp,video/x-m4v,video/ogg"
        className="hidden"
        onChange={(e) => handleFileChosen(e, 'video')}
      />
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/*"
        className="hidden"
        onChange={(e) => handleFileChosen(e, 'audio')}
      />
      <input
        ref={gifInputRef}
        type="file"
        accept="image/gif,video/mp4,video/webm"
        className="hidden"
        onChange={(e) => handleFileChosen(e, 'gif')}
      />
      <input
        ref={stickerInputRef}
        type="file"
        accept="image/webp,image/png,image/gif,video/webm"
        className="hidden"
        onChange={(e) => handleFileChosen(e, 'sticker')}
      />
      <input
        ref={docInputRef}
        type="file"
        className="hidden"
        onChange={(e) => handleFileChosen(e, 'document')}
      />

      {viewMode === 'chat_history' ? (
        <div className="flex-1 min-h-0 flex flex-col bg-neutral-50 dark:bg-[#0E1621] overflow-hidden">
          {/* Top Bar for Chat History Mode */}
          <div className="shrink-0 h-11 px-3 border-b border-neutral-200 dark:border-[#0E1621] bg-white dark:bg-[#17212B] flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
            <div className="inline-flex items-center gap-1 p-0.5 rounded-xl bg-neutral-100 dark:bg-[#0E1621] shrink-0">
              <button
                type="button"
                onClick={() => setViewMode('inbox')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-[#242F3D] transition-colors whitespace-nowrap"
              >
                <Inbox className="w-3.5 h-3.5" />
                <span>Live Inbox ({roleScopedContacts.length})</span>
                {totalUnreadThreadsCount > 0 && (
                  <span className="px-1.5 py-0.5 leading-none rounded-full text-[11px] font-bold tabular-nums bg-[#3390EC] text-white">
                    {totalUnreadThreadsCount}
                  </span>
                )}
              </button>
              {canUseHistory && (
                <button
                  type="button"
                  onClick={() => setViewMode('chat_history')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#3390EC] text-white shadow-sm transition-colors whitespace-nowrap"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Chat History</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 text-[11px] shrink-0">
              <button
                type="button"
                onClick={() => void fetchChatHistory()}
                disabled={loadingHistory}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-[#242F3D] text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-[#242F3D] font-semibold whitespace-nowrap"
              >
                <RefreshCw className={`w-3 h-3 ${loadingHistory ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
              <button
                type="button"
                disabled={historyRecords.length === 0}
                onClick={() =>
                  exportToCSV(
                    historyRecords.map((r) => ({
                      Timestamp: r.timestamp,
                      Direction:
                        r.sender === 'contact' ? 'Incoming' : r.sender === 'bot' ? 'Bot' : 'Outgoing',
                      Platform: getPlatformMeta(r.platform).name,
                      Contact_Name: r.contactName,
                      Contact_Phone: r.contactPhone,
                      Contact_Email: r.contactEmail || '',
                      Assigned_User: r.assignedModeratorName || 'Unassigned',
                      Sender_Name: r.senderName,
                      Message: r.text,
                      Status: r.status || '',
                    })),
                    `telepulse_chat_history_${new Date().toISOString().slice(0, 10)}`
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-semibold whitespace-nowrap"
              >
                <Download className="w-3 h-3" />
                <span>Export CSV ({historyRecords.length})</span>
              </button>
              {canDeleteHistory && onDeleteChatHistoryIds && selectedHistoryIds.length > 0 && (
                <button
                  type="button"
                  disabled={deletingHistory}
                  onClick={() => void handleDeleteSelectedHistory()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-semibold whitespace-nowrap"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Delete Selected ({selectedHistoryIds.length})</span>
                </button>
              )}
              {canDeleteHistory && onClearAllChatHistory && historyRecords.length > 0 && (
                confirmClearAllHistory ? (
                  <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-rose-500/15 border border-rose-500/40 whitespace-nowrap">
                    <span className="text-[11px] font-semibold text-rose-500">Confirm?</span>
                    <button
                      type="button"
                      disabled={deletingHistory}
                      onClick={() => void handleDeleteAllHistory()}
                      className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-bold"
                    >
                      Yes, Delete All
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAllHistory(false)}
                      className="px-2 py-0.5 rounded border border-neutral-300 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={deletingHistory}
                    onClick={() => setConfirmClearAllHistory(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 font-semibold whitespace-nowrap"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Delete All History</span>
                  </button>
                )
              )}
              {isViewer && onLogout && (
                <button
                  type="button"
                  onClick={onLogout}
                  title="Sign Out"
                  aria-label="Sign Out"
                  className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/60 hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              )}
              {canFullscreenChat &&
                (onToggleFullScreen && !isFullScreenLocked ? (
                  <button
                    type="button"
                    onClick={onToggleFullScreen}
                    aria-pressed={isFullScreen}
                    aria-label={isFullScreen ? 'Exit Full Screen Mode' : 'Enter Full Screen Mode'}
                    title={isFullScreen ? 'Exit Full Screen Mode (Esc)' : 'Enter Full Screen Mode (hide Sidebar & Header)'}
                    className={`inline-flex items-center justify-center w-7 h-7 rounded-lg border transition-colors ${
                      isFullScreen
                        ? 'bg-[#3390EC] text-white border-[#3390EC] hover:bg-[#2481dc]'
                        : 'border-neutral-200 dark:border-[#242F3D] bg-neutral-50 dark:bg-[#242F3D] text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-[#2B394A]'
                    }`}
                  >
                    {isFullScreen ? (
                      <Minimize2 className="w-3.5 h-3.5" />
                    ) : (
                      <Maximize2 className="w-3.5 h-3.5 text-[#3390EC]" />
                    )}
                  </button>
                ) : (
                  <span
                    title="Full Screen"
                    className="inline-flex items-center justify-center w-7 h-7 rounded-lg border border-[#3390EC] bg-[#3390EC] text-white shadow-xs"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </span>
                ))}
            </div>
          </div>
          {/* Chat History Filters */}
          <div className="shrink-0 p-3 sm:p-4 border-b border-neutral-200 dark:border-[#1F2C3D] bg-white dark:bg-[#17212B] flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search customer name, phone, email, or message text..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-neutral-200 dark:border-[#242F3D] bg-neutral-50 dark:bg-[#0E1621] text-xs text-neutral-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[#3390EC]"
              />
            </div>

            <select
              aria-label="Filter chat history by platform"
              value={historyPlatformFilter}
              onChange={(e) => setHistoryPlatformFilter(e.target.value as 'all' | MessagingPlatform)}
              className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-[#242F3D] bg-neutral-50 dark:bg-[#0E1621] text-xs text-neutral-800 dark:text-neutral-200"
            >
              <option value="all">All Platforms</option>
              <option value="telegram">Telegram</option>
              {OMNICHANNEL_PLATFORMS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter chat history by direction"
              value={historySenderFilter}
              onChange={(e) =>
                setHistorySenderFilter(e.target.value as 'all' | 'contact' | 'agent' | 'bot')
              }
              className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-[#242F3D] bg-neutral-50 dark:bg-[#0E1621] text-xs text-neutral-800 dark:text-neutral-200"
            >
              <option value="all">All Directions</option>
              <option value="contact">Incoming (Customer)</option>
              <option value="agent">Outgoing (Agent / User)</option>
              <option value="bot">Auto / Bot</option>
            </select>

            {canAssignContacts && (
              <select
                aria-label="Filter chat history by team user"
                value={historyAgentFilter}
                onChange={(e) => setHistoryAgentFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-[#242F3D] bg-neutral-50 dark:bg-[#0E1621] text-xs text-neutral-800 dark:text-neutral-200"
              >
                <option value="all">All Team Users</option>
                {allUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.role})
                  </option>
                ))}
              </select>
            )}
          </div>

          {historyError && (
            <div className="mx-4 mt-3 px-3 py-2 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300">
              {historyError}
            </div>
          )}

          {/* Chat History Table */}
          <div className="flex-1 overflow-auto p-3 sm:p-4">
            <div className="rounded-xl border border-neutral-200 dark:border-[#242F3D] bg-white dark:bg-[#17212B] overflow-hidden">
              {loadingHistory && historyRecords.length === 0 ? (
                <div className="p-10 text-center text-xs text-neutral-500">
                  Loading live chat history...
                </div>
              ) : historyRecords.length === 0 ? (
                <div className="p-10 text-center text-xs text-neutral-500 space-y-1">
                  <Clock className="w-7 h-7 mx-auto text-neutral-400 opacity-70" />
                  <p className="font-semibold text-neutral-700 dark:text-neutral-200">
                    No chat history records match your current filters.
                  </p>
                  <p>
                    Incoming and outgoing messages from Messenger, TikTok, Snapchat, Viber, WhatsApp, TextNow, SMS, and Telegram appear here automatically.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-neutral-50 dark:bg-[#0E1621] text-neutral-500 dark:text-neutral-400 text-[11px] uppercase border-b border-neutral-200 dark:border-[#242F3D]">
                      <tr>
                        {canDeleteHistory && (
                          <th className="px-3 py-2.5 w-8">
                            <input
                              type="checkbox"
                              checked={allHistorySelected}
                              onChange={() => {
                                const visibleIds = historyRecords.map((r) => r.id);
                                if (allHistorySelected) {
                                  const s = new Set(visibleIds);
                                  setSelectedHistoryIds((prev) => prev.filter((id) => !s.has(id)));
                                } else {
                                  setSelectedHistoryIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
                                }
                              }}
                              aria-label="Select all chat history rows"
                              className="rounded border-neutral-400 text-sky-600 cursor-pointer"
                            />
                          </th>
                        )}
                        <th className="px-3 py-2.5">Time</th>
                        <th className="px-3 py-2.5">Direction</th>
                        <th className="px-3 py-2.5">Platform</th>
                        <th className="px-3 py-2.5">Customer</th>
                        <th className="px-3 py-2.5">User / Agent</th>
                        <th className="px-3 py-2.5">Message</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100 dark:divide-[#242F3D]">
                      {historyRecords.map((rec) => {
                        const meta = getPlatformMeta(rec.platform);
                        const directionLabel =
                          rec.sender === 'contact'
                            ? 'Incoming'
                            : rec.sender === 'bot'
                            ? 'Bot'
                            : 'Outgoing';
                        const isChecked = selectedHistoryIds.includes(rec.id);
                        return (
                          <tr
                            key={rec.id}
                            className={`hover:bg-neutral-50 dark:hover:bg-[#1E2B3A]/70 transition-colors ${
                              isChecked ? 'bg-rose-500/5' : ''
                            }`}
                          >
                            {canDeleteHistory && (
                              <td className="px-3 py-2.5">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() =>
                                    setSelectedHistoryIds((prev) =>
                                      prev.includes(rec.id)
                                        ? prev.filter((id) => id !== rec.id)
                                        : [...prev, rec.id]
                                    )
                                  }
                                  aria-label={`Select message ${rec.id}`}
                                  className="rounded border-neutral-400 text-sky-600 cursor-pointer"
                                />
                              </td>
                            )}
                            <td className="px-3 py-2.5 whitespace-nowrap font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                              {formatMessageTime(rec.timestamp) || rec.timestamp}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  rec.sender === 'contact'
                                    ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                    : rec.sender === 'bot'
                                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                    : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                }`}
                              >
                                {directionLabel}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-neutral-800 dark:text-neutral-200">
                                <PlatformLogo platform={rec.platform} size={14} />
                                <span>{meta.name}</span>
                              </span>
                            </td>
                            <td className="px-3 py-2.5">
                              {(() => {
                                const histContact = contacts.find((c) => c.id === rec.contactId);
                                return (
                                  <div className="flex items-center gap-2 min-w-0">
                                    <ContactAvatar
                                      id={rec.contactId || rec.contactName}
                                      name={rec.contactName}
                                      avatarUrl={histContact?.avatarUrl}
                                      size="sm"
                                    />
                                    <div className="min-w-0">
                                      <div className="font-semibold text-neutral-900 dark:text-white truncate max-w-[160px]">
                                        {rec.contactName}
                                      </div>
                                      <div className="text-[10px] font-mono text-neutral-500 truncate max-w-[160px]">
                                        {rec.contactPhone || rec.contactEmail || ''}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })()}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap text-[11px] text-neutral-600 dark:text-neutral-300">
                              <div>{rec.sender === 'agent' ? rec.senderName : rec.assignedModeratorName || 'Unassigned'}</div>
                              {(rec.sessionLabel || rec.connectionLabel) && (
                                <div className="text-[10px] text-neutral-400 truncate max-w-[140px]">
                                  {rec.connectionLabel || rec.sessionLabel}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2.5 max-w-[320px]">
                              <p className="text-neutral-800 dark:text-neutral-100 line-clamp-2 break-words">
                                {rec.text}
                              </p>
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-[#0E1621] text-neutral-600 dark:text-neutral-300">
                                {rec.status || 'logged'}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveContactId(rec.contactId);
                                  onSelectContact?.(rec.contactId);
                                  setViewMode('inbox');
                                  setMobileShowChat(true);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#3390EC] hover:bg-[#2481dc] text-white text-[11px] font-semibold"
                              >
                                <span>Open Thread</span>
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
      /* Telegram Shell */
      <div
        ref={chatShellRef}
        className="flex flex-col lg:flex-row flex-1 min-h-0 bg-white dark:bg-[#17212B] overflow-hidden"
      >
        {/* LEFT COLUMN: Telegram Chats List */}
        <div
          style={{ ['--inbox-width' as string]: `${inboxPaneWidth}px` }}
          className={`${
            mobileShowChat ? 'hidden lg:flex' : 'flex'
          } w-full lg:w-[var(--inbox-width)] lg:flex-shrink-0 border-b lg:border-b-0 lg:border-r border-neutral-200 dark:border-[#0E1621] flex-col flex-1 lg:flex-none min-h-0 lg:h-full bg-white dark:bg-[#17212B]`}
        >
          {/* Minimal Contact Bar Header: Live Inbox / Chat History + Search + Filter Tabs ONLY */}
          <div className="px-2.5 pt-2 pb-2 border-b border-neutral-100 dark:border-[#0E1621] space-y-2 shrink-0">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-neutral-100 dark:bg-[#0E1621]">
              <button
                type="button"
                onClick={() => {
                  setViewMode('inbox');
                  if (showArchived) setShowArchived(false);
                }}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  viewMode === 'inbox'
                    ? 'bg-[#3390EC] text-white shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-[#242F3D]'
                }`}
              >
                <Inbox className="w-3.5 h-3.5 shrink-0" />
                <span>Live Inbox ({roleScopedContacts.length})</span>
                {totalUnreadThreadsCount > 0 && (
                  <span
                    className={`px-1.5 py-0.5 leading-none rounded-full text-[11px] font-bold tabular-nums ${
                      viewMode === 'inbox' ? 'bg-white/25 text-white' : 'bg-[#3390EC] text-white'
                    }`}
                  >
                    {totalUnreadThreadsCount}
                  </span>
                )}
              </button>
              {canUseHistory && (
                <button
                  type="button"
                  onClick={() => setViewMode('chat_history')}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-[#242F3D] transition-colors whitespace-nowrap"
                >
                  <History className="w-3.5 h-3.5 shrink-0" />
                  <span>Chat History</span>
                </button>
              )}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400 pointer-events-none" />
              <input
                type="text"
                aria-label="Search contacts or recent messages"
                placeholder="Search name or recent messages..."
                value={chatSearch}
                onChange={(e) => setChatSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && chatSearch) {
                    setChatSearch('');
                  }
                }}
                className="w-full pl-9 pr-8 py-1.5 text-xs rounded-full bg-neutral-100 dark:bg-[#242F3D] text-neutral-900 dark:text-neutral-100 placeholder-neutral-400 focus:outline-none focus:ring-1 focus:ring-[#3390EC]"
              />
              {chatSearch && (
                <button
                  type="button"
                  onClick={() => setChatSearch('')}
                  aria-label="Clear search"
                  title="Clear search (Esc)"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 p-0.5 rounded-full"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {!showArchived && (
              <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-neutral-100 dark:bg-[#0E1621] text-[10px] font-semibold overflow-x-auto no-scrollbar">
                {(isModerator || isViewer
                  ? [
                      { id: 'all', label: 'All' },
                      { id: 'active_chats', label: `Chat (${activeChatsCount})` },
                      {
                        id: 'unread',
                        label: `Unread (${totalUnreadThreadsCount})`,
                      },
                    ]
                  : [
                      { id: 'all', label: 'All' },
                      { id: 'active_chats', label: `Chat (${activeChatsCount})` },
                      {
                        id: 'unread',
                        label: `Unread${totalUnreadThreadsCount > 0 ? ` (${totalUnreadThreadsCount})` : ''}`,
                      },
                      { id: 'unassigned', label: 'Unassigned' },
                      { id: 'assigned', label: 'Assigned' },
                      { id: 'opted_out', label: 'Opt-Out' },
                    ]
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setInboxFilter(tab.id as typeof inboxFilter)}
                    className={`flex-1 py-1 px-1.5 rounded-md transition-colors whitespace-nowrap ${
                      inboxFilter === tab.id
                        ? 'bg-white dark:bg-[#242F3D] text-neutral-900 dark:text-white shadow-sm'
                        : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Conversation Rows */}
          <div className="flex-1 overflow-y-auto divide-y divide-neutral-100/80 dark:divide-[#0E1621]/70">
            {filteredChatContacts.length === 0 ? (
              <div className="p-8 text-center text-xs text-neutral-400 space-y-2">
                <div>
                  {normalizedSearch
                    ? `No contacts or recent messages matching "${chatSearch.trim()}".`
                    : showArchived
                    ? 'No archived conversations.'
                    : inboxFilter === 'unread'
                    ? 'All caught up! No unread conversations.'
                    : isModerator || isViewer
                    ? 'No conversations assigned to you yet.'
                    : 'No matching Telepluse conversations.'}
                </div>
                {normalizedSearch && (
                  <button
                    type="button"
                    onClick={() => setChatSearch('')}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-md text-[11px] font-medium text-[#3390EC] hover:bg-sky-50 dark:hover:bg-sky-950/40 transition-colors"
                  >
                    <X className="w-3 h-3" />
                    <span>Clear search</span>
                  </button>
                )}
              </div>
            ) : (
              filteredChatContacts.map((contact) => {
                const msgs = chats[contact.id] || [];
                const lastMsg = msgs[msgs.length - 1];
                const unreadCount = getUnreadCount(contact.id);
                const inactive = isThreadInactive(contact);
                const archived = isContactArchived(contact);
                const matchedMsg = normalizedSearch
                  ? [...msgs]
                      .reverse()
                      .find(
                        (m) =>
                          String(m.text ?? '').toLowerCase().includes(normalizedSearch) ||
                          (m.attachment?.name && m.attachment.name.toLowerCase().includes(normalizedSearch))
                      )
                  : undefined;
                const previewMsg = matchedMsg || lastMsg;
                const isSelected = contact.id === activeContact?.id;
                const assignedMod = allUsers.find((u) => u.id === contact.assignedModeratorId);
                const optedOut =
                  contact.optInStatus === 'opted_out' || contact.optInStatus === 'dnc_suppressed';

                return (
                  <div
                    key={contact.id}
                    className={`group relative flex items-center transition-colors ${
                      isSelected
                        ? 'bg-[#3390EC] text-white dark:bg-[#2B5278]'
                        : 'hover:bg-neutral-50 dark:hover:bg-[#202B36]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        userManuallyPickedContactRef.current = true;
                        setActiveContactId(contact.id);
                        onSelectContact?.(contact.id);
                        handleMarkContactRead(contact.id);
                        setReplyingTo(null);
                        setPendingAttachment(null);
                        setMobileShowChat(true);
                        setTimeout(() => textareaRef.current?.focus(), 30);
                      }}
                      className="flex-1 min-w-0 text-left pl-3 pr-2 py-2.5 flex items-center gap-3"
                    >
                      <ContactAvatar
                        id={contact.id}
                        name={contact.name}
                        avatarUrl={contact.avatarUrl}
                        size="lg"
                        isSelected={isSelected}
                      />

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <ContactPlatformStatus
                              platform={contact.platform || 'telegram'}
                              isActive={isContactChannelActive(contact)}
                              size="sm"
                              isSelectedRow={isSelected}
                            />
                            <span
                              className={`text-[13px] truncate ${
                                unreadCount > 0 ? 'font-bold' : 'font-semibold'
                              } ${isSelected ? 'text-white' : 'text-neutral-900 dark:text-neutral-100'}`}
                            >
                              {renderHighlightedMatch(contact.name, chatSearch, isSelected)}
                            </span>
                          </div>
                          <span
                            className={`text-[10px] tabular-nums flex items-center gap-0.5 flex-shrink-0 ${
                              isSelected ? 'text-white/85' : 'text-neutral-400'
                            }`}
                          >
                            {previewMsg?.sender === 'agent' && (
                              <ReadReceiptIndicator
                                status={previewMsg.status}
                                compact
                                isSelectedRow={isSelected}
                              />
                            )}
                            {previewMsg ? formatMessageTime(previewMsg.timestamp) : ''}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <div
                            className={`text-xs truncate min-w-0 ${
                              unreadCount > 0 && !isSelected
                                ? 'font-semibold text-neutral-800 dark:text-neutral-200'
                                : isSelected
                                ? 'text-white/90'
                                : 'text-neutral-500 dark:text-neutral-400'
                            }`}
                          >
                            {contact.id === activeContact?.id && isCustomerTyping ? (
                              <span
                                className={`inline-flex items-center gap-1.5 font-medium ${
                                  isSelected ? 'text-white' : 'text-[#3390EC]'
                                }`}
                              >
                                <TypingDots dotClass="bg-current" />
                                <span>typing...</span>
                              </span>
                            ) : contact.id === activeContact?.id && (isUserbotTyping || replyTranslating) ? (
                              <span
                                className={`inline-flex items-center gap-1.5 font-medium ${
                                  isSelected ? 'text-white' : 'text-emerald-600 dark:text-emerald-400'
                                }`}
                              >
                                <TypingDots dotClass="bg-current" />
                                <span>
                                  {isViewer
                                    ? 'Replying...'
                                    : `${getPlatformMeta(contact.platform || 'telegram').name} typing...`}
                                </span>
                              </span>
                            ) : previewMsg ? (
                              <span data-no-translate="true">
                                {previewMsg.sender === 'agent' ? 'You: ' : ''}
                                {previewMsg.attachment
                                  ? renderHighlightedMatch(`📎 ${previewMsg.attachment.name}`, chatSearch, isSelected)
                                  : renderHighlightedMatch(
                                      String(previewMsg.text || '').trim() || '[Media attachment]',
                                      chatSearch,
                                      isSelected
                                    )}
                              </span>
                            ) : (
                              contact.phoneNumber
                            )}
                          </div>

                          {unreadCount > 0 && (
                            <span
                              aria-label={`${unreadCount} unread messages`}
                              className={`min-w-[18px] h-[18px] px-1.5 rounded-full text-[10px] font-bold tabular-nums inline-flex items-center justify-center flex-shrink-0 ${
                                isSelected
                                  ? 'bg-white text-[#3390EC]'
                                  : 'bg-[#3390EC] text-white'
                              }`}
                            >
                              {unreadCount}
                            </span>
                          )}
                        </div>

                        <div
                          className={`text-[10px] mt-0.5 truncate flex items-center gap-1.5 ${
                            isSelected
                              ? 'text-white/80'
                              : optedOut
                              ? 'text-red-500'
                              : 'text-neutral-400'
                          }`}
                        >
                          <span className="truncate">
                            {optedOut
                              ? 'Opted Out (Blocked)'
                              : assignedMod
                              ? `${assignedMod.name.split(' ')[0]} (${assignedMod.role})`
                              : 'Unassigned'}
                            {contact.telegramUsername ? ` · @${contact.telegramUsername}` : ''}
                          </span>
                          {perChatSendLang[contact.id] && (
                            <span
                              data-no-translate="true"
                              title={`Outgoing send language: ${getLanguageByCode(perChatSendLang[contact.id]).name}`}
                              className={`px-1.5 py-0.5 leading-none rounded text-[10px] font-semibold uppercase tracking-wide flex-shrink-0 ${
                                isSelected
                                  ? 'bg-white/20 text-white'
                                  : 'bg-[#3390EC]/15 text-[#3390EC] dark:text-sky-300'
                              }`}
                            >
                              → {perChatSendLang[contact.id].toUpperCase()}
                            </span>
                          )}
                          {inactive && !archived && (
                            <span
                              className={`px-1.5 py-0.5 leading-none rounded text-[10px] font-semibold uppercase tracking-wide flex-shrink-0 ${
                                isSelected
                                  ? 'bg-white/20 text-white'
                                  : 'bg-neutral-200/80 dark:bg-[#242F3D] text-neutral-600 dark:text-neutral-400'
                              }`}
                            >
                              Inactive
                            </span>
                          )}
                        </div>
                      </div>
                    </button>

                    <div className="mr-1.5 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex-shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleArchive(contact.id, !archived);
                        }}
                        title={archived ? 'Restore from archive' : 'Archive thread'}
                        aria-label={archived ? `Unarchive ${contact.name}` : `Archive ${contact.name}`}
                        className={`p-1.5 rounded-lg ${
                          isSelected
                            ? 'text-white/85 hover:text-white hover:bg-white/15'
                            : 'text-neutral-400 hover:text-[#3390EC] hover:bg-neutral-200/70 dark:hover:bg-[#2B394A]'
                        }`}
                      >
                        {archived ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                      </button>
                      {onDeleteChatThread && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteThreadModal({ contact, deleteContact: false });
                          }}
                          title="Delete chat"
                          aria-label={`Delete chat with ${contact.name}`}
                          className={`p-1.5 rounded-lg ${
                            isSelected
                              ? 'text-white/85 hover:text-red-200 hover:bg-white/15'
                              : 'text-neutral-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/35'
                          }`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Drag Resizer Divider between Inbox List and Chat Canvas */}
        <div
          role="separator"
          aria-orientation="vertical"
          onPointerDown={startInboxWidthResize}
          onDoubleClick={() => setInboxPaneWidth(360)}
          title="Drag horizontally to resize Inbox panel width · Double-click to reset"
          className={`hidden lg:flex w-1.5 flex-shrink-0 cursor-col-resize items-center justify-center border-r border-neutral-200 dark:border-[#0E1621] transition-colors group ${
            isDraggingSplit === 'inbox'
              ? 'bg-sky-500/25'
              : 'bg-neutral-50 dark:bg-[#131C26] hover:bg-sky-500/15'
          }`}
        >
          <GripVertical className="w-3 h-4 text-neutral-400 group-hover:text-sky-500 transition-colors" />
        </div>

        {/* RIGHT COLUMN: Single Unified Top Bar + Telegram Chat Canvas + Optional Contact Info Drawer */}
        <div
          className={`${
            mobileShowChat ? 'flex' : 'hidden lg:flex'
          } flex-1 flex-col min-h-0 lg:h-full min-w-0 overflow-hidden`}
        >
          {/* Single Compact Top Bar holding all platform, routing, sync, archive, and utility controls */}
          <div className="shrink-0 h-11 px-2.5 border-b border-neutral-200 dark:border-[#0E1621] bg-white dark:bg-[#17212B] flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-1.5 shrink-0">
              {/* Platform Filter Dropdown + Icon-Only Platform Filter Buttons */}
              {!showArchived && (
                <>
                  <select
                    aria-label="Filter conversations by platform"
                    title="Filter conversations by platform"
                    value={platformFilter}
                    onChange={(e) => setPlatformFilter(e.target.value as 'all' | MessagingPlatform)}
                    className="h-7 px-2 rounded-lg border border-neutral-200 dark:border-[#242F3D] bg-neutral-50 dark:bg-[#0E1621] text-[11px] font-medium text-neutral-700 dark:text-neutral-200 shrink-0 max-w-[120px]"
                  >
                    <option value="all">All ({scopedViewContacts.length})</option>
                    {OMNICHANNEL_PLATFORMS.map((p) => {
                      const cnt = scopedViewContacts.filter((c) => (c.platform || 'telegram') === p.id).length;
                      return (
                        <option key={p.id} value={p.id}>
                          {p.name} ({cnt})
                        </option>
                      );
                    })}
                    <option value="telegram">
                      Telegram ({scopedViewContacts.filter((c) => (c.platform || 'telegram') === 'telegram').length})
                    </option>
                  </select>

                  <div className="flex items-center gap-0.5 shrink-0">
                    {(
                      [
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
                      ] as MessagingPlatform[]
                    ).map((plat) => {
                      const info = channelsStatus?.channels?.[plat];
                      const st = info?.statusState || (info && info.connectedCount > 0 ? 'connected' : 'inactive');
                      const isVerifiedLive = st === 'connected' && Boolean(info && (info.verifiedCount ?? info.connectedCount) > 0);
                      const isWarnState = st === 'unverified' || st === 'sandbox' || st === 'rate_limited';
                      const isErrState =
                        st === 'disconnected' ||
                        st === 'error' ||
                        Boolean(info && info.connectedCount === 0 && (info.errorCount || 0) > 0);
                      const isFiltered = platformFilter === plat;
                      const meta = getPlatformMeta(plat);
                      const pillTitle = isVerifiedLive
                        ? `${meta.name}: ${info?.verifiedCount ?? info?.connectedCount} verified live (${info?.activeLabels?.join(', ') || ''})`
                        : isWarnState
                        ? `${meta.name}: ${st.replace('_', ' ')} — ${info?.activeLabels?.join(', ') || info?.hasError || 'not live-verified'}`
                        : isErrState
                        ? `${meta.name}: disconnected/error (${info?.hasError || 'check Integrations'})`
                        : `${meta.name}: Not connected yet (click to filter)`;
                      return (
                        <button
                          key={plat}
                          type="button"
                          onClick={() => setPlatformFilter((prev) => (prev === plat ? 'all' : plat))}
                          title={pillTitle}
                          aria-label={`Filter by ${meta.name}`}
                          aria-pressed={isFiltered}
                          className={`relative w-6 h-6 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                            isFiltered
                              ? 'border-[#3390EC] bg-[#3390EC]/20 ring-1 ring-[#3390EC]/40'
                              : isVerifiedLive
                              ? 'border-emerald-300/60 dark:border-emerald-900/70 bg-emerald-50/60 dark:bg-emerald-950/30 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/60'
                              : isWarnState
                              ? 'border-amber-300/60 dark:border-amber-900/70 bg-amber-50/60 dark:bg-amber-950/30 hover:bg-amber-100/70 dark:hover:bg-amber-950/60'
                              : isErrState
                              ? 'border-red-300/60 dark:border-red-900/70 bg-red-50/60 dark:bg-red-950/30 hover:bg-red-100/70 dark:hover:bg-red-950/60'
                              : 'border-neutral-200 dark:border-[#242F3D] bg-neutral-50 dark:bg-[#0E1621] hover:bg-neutral-100 dark:hover:bg-[#242F3D]'
                          }`}
                        >
                          <PlatformLogo platform={plat} size={13} />
                          {channelsStatus && (isVerifiedLive || isWarnState || isErrState) && (
                            <span
                              className={`absolute -bottom-0.5 -right-0.5 w-1.5 h-1.5 rounded-full border border-white dark:border-[#17212B] ${
                                isVerifiedLive ? 'bg-emerald-500' : isWarnState ? 'bg-amber-500' : 'bg-red-500'
                              }`}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {/* Live status summary badge (compact, full info in tooltip) */}
              <div
                title={
                  isViewer
                    ? 'Customer Support Chat'
                    : showArchived
                    ? `Archived (${archivedContacts.length})`
                    : channelsStatus
                    ? `${channelsStatus.totalConnectedChannels}/10 Platforms · ${channelsStatus.totalVerifiedAccounts ?? channelsStatus.totalConnectedAccounts} Live${
                        (channelsStatus.totalUnverifiedAccounts || 0) > 0 ? ` · ${channelsStatus.totalUnverifiedAccounts} Unverified` : ''
                      }${(channelsStatus.totalErrorAccounts || 0) > 0 ? ` · ${channelsStatus.totalErrorAccounts} Error` : ''}`
                    : `${userbotSessions.filter((u) => (u.isConnected || u.isLiveTelegramClient) && u.healthStatus === 'active').length} Userbots Live`
                }
                className="hidden xl:inline-flex items-center gap-1 h-7 px-2 rounded-md border border-neutral-200 dark:border-[#242F3D] bg-neutral-50 dark:bg-[#0E1621] text-[10px] font-semibold text-neutral-600 dark:text-neutral-300 tabular-nums whitespace-nowrap shrink-0"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    channelsStatus && (channelsStatus.totalVerifiedAccounts ?? channelsStatus.totalConnectedAccounts) > 0
                      ? 'bg-emerald-500'
                      : userbotSessions.some((u) => (u.isConnected || u.isLiveTelegramClient) && u.healthStatus === 'active')
                      ? 'bg-emerald-500'
                      : 'bg-neutral-400'
                  }`}
                />
                <span>
                  {showArchived
                    ? `Arch ${archivedContacts.length}`
                    : isViewer
                    ? `${activeWorkspaceContacts.length}`
                    : channelsStatus
                    ? `${channelsStatus.totalConnectedChannels}/10 · ${channelsStatus.totalVerifiedAccounts ?? channelsStatus.totalConnectedAccounts} Live`
                    : `${userbotSessions.filter((u) => (u.isConnected || u.isLiveTelegramClient) && u.healthStatus === 'active').length} Live`}
                </span>
              </div>

              <div className="h-5 w-px bg-neutral-200 dark:bg-neutral-800 shrink-0 mx-0.5" />

              {/* Moderator Badge OR Admin Routing Controls (compact/icon-first) */}
              {isModerator ? (
                <div
                  title={`Assigned to ${currentUser.name} (${activeWorkspaceContacts.length} active · ${totalUnreadThreadsCount} unread)`}
                  className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800/60 text-[10px] font-semibold text-purple-700 dark:text-purple-300 whitespace-nowrap shrink-0"
                >
                  <UserCheck className="w-3 h-3" />
                  <span className="max-w-[90px] truncate">{currentUser.name}</span>
                  <span className="tabular-nums opacity-80">({activeWorkspaceContacts.length})</span>
                </div>
              ) : !isViewer && canAssignContacts && onRouteContactsToModerator ? (
                <>
                  <select
                    aria-label="Target user for contact assignment"
                    title="Assign contacts to user"
                    value={activeRoutingTargetId}
                    onChange={(e) => {
                      setRoutingTargetModId(e.target.value);
                      onUpdateModeratorRouting?.({ defaultModeratorId: e.target.value });
                    }}
                    className="h-7 px-1.5 text-[10px] rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#242F3D] text-neutral-900 dark:text-neutral-100 font-medium max-w-[118px] shrink-0"
                  >
                    {assignableUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.role})
                      </option>
                    ))}
                  </select>

                  {moderatorRouting && onUpdateModeratorRouting && (
                    <>
                      <select
                        aria-label="Auto-assign routing mode"
                        title="Auto-assign routing mode"
                        value={moderatorRouting.mode}
                        onChange={(e) => onUpdateModeratorRouting({ mode: e.target.value as ModeratorRoutingMode })}
                        className="h-7 px-1.5 text-[10px] rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#242F3D] text-neutral-700 dark:text-neutral-200 max-w-[92px] shrink-0"
                      >
                        <option value="specific_moderator">Specific</option>
                        <option value="round_robin">Round-Robin</option>
                        <option value="manual">Manual</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => onUpdateModeratorRouting({ enabled: !moderatorRouting.enabled })}
                        title={moderatorRouting.enabled ? 'Auto-Route ON — click to turn OFF' : 'Auto-Route OFF — click to turn ON'}
                        aria-pressed={moderatorRouting.enabled}
                        className={`h-7 px-1.5 rounded-md text-[10px] font-semibold border transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                          moderatorRouting.enabled
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                            : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500 border-neutral-300 dark:border-neutral-700'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            moderatorRouting.enabled ? 'bg-emerald-500' : 'bg-neutral-400'
                          }`}
                        />
                        <span>{moderatorRouting.enabled ? 'ON' : 'OFF'}</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    disabled={!activeRoutingTargetId || unassignedTotalCount === 0}
                    onClick={() => {
                      const targetUser = assignableUsers.find((u) => u.id === activeRoutingTargetId);
                      onRouteContactsToModerator(activeRoutingTargetId, 'unassigned');
                      setRoutingBannerToast(
                        `Assigned ${unassignedTotalCount} to ${targetUser?.name || 'User'}`
                      );
                      setTimeout(() => setRoutingBannerToast(null), 3000);
                    }}
                    title={`Assign Unassigned (${unassignedTotalCount}) to selected user`}
                    aria-label={`Assign Unassigned (${unassignedTotalCount})`}
                    className="relative h-7 px-1.5 rounded-md border border-purple-200 dark:border-purple-800 bg-purple-50 dark:bg-purple-950/30 text-purple-700 dark:text-purple-300 hover:bg-purple-100 disabled:opacity-40 transition-colors inline-flex items-center gap-1 shrink-0"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span className="text-[10px] font-bold tabular-nums">{unassignedTotalCount}</span>
                  </button>

                  <button
                    type="button"
                    disabled={!activeRoutingTargetId || contacts.length === 0}
                    onClick={() => {
                      const targetUser = assignableUsers.find((u) => u.id === activeRoutingTargetId);
                      onRouteContactsToModerator(activeRoutingTargetId, 'all');
                      setRoutingBannerToast(
                        `Assigned all ${contacts.length} to ${targetUser?.name || 'User'}`
                      );
                      setTimeout(() => setRoutingBannerToast(null), 3000);
                    }}
                    title={`Assign All (${contacts.length}) to selected user`}
                    aria-label={`Assign All (${contacts.length})`}
                    className="h-7 px-1.5 rounded-md bg-purple-600 hover:bg-purple-500 text-white disabled:opacity-40 transition-colors inline-flex items-center gap-1 shrink-0"
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span className="text-[10px] font-bold tabular-nums">{contacts.length}</span>
                  </button>

                  {onDistributeRoundRobin && (
                    <button
                      type="button"
                      disabled={assignableUsers.length === 0 || contacts.length === 0}
                      onClick={() => {
                        const rolesToSplit: UserRole[] =
                          moderatorRouting?.targetRoles && moderatorRouting.targetRoles.length > 0
                            ? moderatorRouting.targetRoles
                            : ['member', 'moderator', 'editor', 'admin', 'super_admin'];
                        onDistributeRoundRobin('all', rolesToSplit);
                        setRoutingBannerToast(`Distributed across ${rolesToSplit.length} roles`);
                        setTimeout(() => setRoutingBannerToast(null), 3000);
                      }}
                      title="Distribute all contacts evenly across active roles"
                      aria-label="Distribute all contacts across roles"
                      className="w-7 h-7 rounded-md border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-[#242F3D] disabled:opacity-40 transition-colors inline-flex items-center justify-center shrink-0"
                    >
                      <Shuffle className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {routingBannerToast && (
                    <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 whitespace-nowrap px-1">
                      {routingBannerToast}
                    </span>
                  )}
                </>
              ) : null}

              <div className="h-5 w-px bg-neutral-200 dark:bg-neutral-800 shrink-0 mx-0.5" />

              {/* Action Icons: Sync, New Chat, Archived, Sort, Auto-Sync, Clear Cache, Archive Inactive */}
              {onSyncLiveMessages && (
                <button
                  type="button"
                  onClick={() => void handleManualLiveSync()}
                  disabled={syncingLive}
                  title="Sync latest inbound and outbound messages"
                  aria-label="Sync live messages"
                  className="w-7 h-7 rounded-md bg-neutral-100 dark:bg-[#242F3D] text-neutral-700 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-[#2B394A] transition-colors inline-flex items-center justify-center shrink-0 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingLive ? 'animate-spin text-[#3390EC]' : ''}`} />
                </button>
              )}

              {!isViewer && onStartPhoneChat && (
                <button
                  type="button"
                  onClick={() => {
                    setNewPhoneError(null);
                    setIsNewPhoneChatOpen(true);
                  }}
                  title="Start real-time live chat with any local or international phone number"
                  aria-label="New phone chat"
                  className="h-7 px-2 rounded-md bg-[#3390EC] text-white hover:bg-[#2481dc] shadow-xs transition-colors inline-flex items-center gap-1 shrink-0"
                >
                  <Plus className="w-3 h-3" />
                  <PhoneCall className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowArchived((v) => !v)}
                aria-pressed={showArchived}
                title={showArchived ? 'Back to Live Inbox' : `Archived chats (${archivedContacts.length})`}
                aria-label={showArchived ? 'Back to Live Inbox' : `Archived chats (${archivedContacts.length})`}
                className={`h-7 px-2 rounded-md text-[10px] font-bold transition-colors inline-flex items-center gap-1 shrink-0 ${
                  showArchived
                    ? 'bg-[#3390EC] text-white shadow-xs'
                    : 'bg-neutral-100 dark:bg-[#242F3D] text-neutral-700 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-[#2B394A]'
                }`}
              >
                {showArchived ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                <span className="tabular-nums">{archivedContacts.length}</span>
              </button>

              <button
                type="button"
                onClick={() => setUnreadFirst((v) => !v)}
                aria-pressed={unreadFirst}
                title={
                  unreadFirst
                    ? 'Order: Unread First — click for Newest First'
                    : 'Order: Newest First — click for Unread First'
                }
                aria-label={unreadFirst ? 'Sort newest first' : 'Sort unread first'}
                className={`h-7 px-1.5 rounded-md border text-[10px] font-bold transition-colors inline-flex items-center gap-1 shrink-0 ${
                  unreadFirst
                    ? 'bg-[#3390EC]/12 border-[#3390EC]/35 text-[#1b6ec2] dark:text-sky-300'
                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                <ArrowUpDown className="w-3.5 h-3.5" />
                {totalUnreadThreadsCount > 0 && !showArchived && (
                  <span className="tabular-nums">{totalUnreadThreadsCount}</span>
                )}
              </button>

              {onUpdateAutoChatSync && autoChatSync && (
                <div className="inline-flex items-center h-7 rounded-md border border-neutral-200 dark:border-[#242F3D] bg-neutral-50 dark:bg-[#0E1621] overflow-hidden shrink-0">
                  <button
                    type="button"
                    onClick={() => onUpdateAutoChatSync({ enabled: !autoChatSync.enabled })}
                    title={autoChatSync.enabled ? 'Auto-sync ON — click to pause' : 'Auto-sync paused — click to enable'}
                    aria-label="Toggle auto sync"
                    className={`h-full px-1.5 text-[10px] font-semibold inline-flex items-center gap-1 transition-colors ${
                      autoChatSync.enabled
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-neutral-500 dark:text-neutral-400'
                    }`}
                  >
                    <Clock className="w-3 h-3" />
                  </button>
                  {autoChatSync.enabled && (
                    <select
                      aria-label="Auto sync interval"
                      title="Auto sync interval"
                      value={String(autoChatSync.intervalSeconds)}
                      onChange={(e) =>
                        onUpdateAutoChatSync({ intervalSeconds: Number(e.target.value) || 30 })
                      }
                      className="bg-transparent border-l border-neutral-200 dark:border-[#242F3D] px-1 h-full text-[10px] font-mono text-neutral-600 dark:text-neutral-300 focus:outline-none"
                    >
                      <option value="15" className="bg-white dark:bg-[#17212B]">15s</option>
                      <option value="30" className="bg-white dark:bg-[#17212B]">30s</option>
                      <option value="60" className="bg-white dark:bg-[#17212B]">1m</option>
                      <option value="120" className="bg-white dark:bg-[#17212B]">2m</option>
                    </select>
                  )}
                </div>
              )}

              {onClearCache && (
                <button
                  type="button"
                  disabled={clearingCacheLocal}
                  onClick={async () => {
                    setClearingCacheLocal(true);
                    try {
                      await onClearCache();
                      setSyncLiveNotice('Cache cleared & duplicate messages cleaned.');
                    } finally {
                      setClearingCacheLocal(false);
                    }
                  }}
                  title={
                    autoCache?.lastClearedAt
                      ? `Clear cache & deduplicate chats (Last: ${new Date(autoCache.lastClearedAt).toLocaleTimeString()})`
                      : 'Clear temporary cache & deduplicate chats'
                  }
                  aria-label="Clear cache"
                  className="w-7 h-7 rounded-md border border-neutral-200 dark:border-[#242F3D] bg-neutral-50 dark:bg-[#0E1621] text-neutral-500 hover:text-amber-600 dark:hover:text-amber-300 transition-colors inline-flex items-center justify-center shrink-0 disabled:opacity-50"
                >
                  <Eraser className={`w-3.5 h-3.5 ${clearingCacheLocal ? 'animate-spin' : ''}`} />
                </button>
              )}

              {!isViewer && !showArchived && inactiveActiveIds.length > 0 && (
                <button
                  type="button"
                  onClick={handleBatchArchiveInactive}
                  title={`Archive all ${inactiveActiveIds.length} inactive chat threads`}
                  aria-label={`Archive ${inactiveActiveIds.length} inactive chats`}
                  className="h-7 px-1.5 rounded-md text-[10px] font-bold border border-amber-300/60 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors inline-flex items-center gap-1 shrink-0"
                >
                  <Archive className="w-3 h-3" />
                  <span className="tabular-nums">{inactiveActiveIds.length}</span>
                </button>
              )}

              {isModerator && activeContact && (
                <button
                  type="button"
                  onClick={() => textareaRef.current?.focus()}
                  title="Reply to active chat"
                  className="h-7 px-2 rounded-md bg-purple-600 hover:bg-purple-500 text-white text-[10px] font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  Reply
                </button>
              )}
            </div>

            {/* Far Right: Logout (Viewer) & Full Screen */}
            <div className="flex items-center gap-1 shrink-0 ml-auto">
              {isViewer && onLogout && (
                <button
                  type="button"
                  onClick={onLogout}
                  title="Sign Out"
                  aria-label="Sign Out"
                  className="w-7 h-7 rounded-md bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/60 hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors inline-flex items-center justify-center shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              )}
              {canFullscreenChat &&
                (onToggleFullScreen && !isFullScreenLocked ? (
                  <button
                    type="button"
                    onClick={onToggleFullScreen}
                    aria-pressed={isFullScreen}
                    aria-label={isFullScreen ? 'Exit Full Screen Mode' : 'Enter Full Screen Mode'}
                    title={isFullScreen ? 'Exit Full Screen Mode (Esc)' : 'Enter Full Screen Mode (hide Sidebar & Header)'}
                    className={`w-7 h-7 rounded-md border transition-colors inline-flex items-center justify-center shrink-0 ${
                      isFullScreen
                        ? 'bg-[#3390EC] text-white border-[#3390EC] hover:bg-[#2481dc]'
                        : 'border-neutral-200 dark:border-[#242F3D] bg-neutral-50 dark:bg-[#242F3D] text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-[#2B394A]'
                    }`}
                  >
                    {isFullScreen ? (
                      <Minimize2 className="w-3.5 h-3.5" />
                    ) : (
                      <Maximize2 className="w-3.5 h-3.5 text-[#3390EC]" />
                    )}
                  </button>
                ) : (
                  <span
                    title="Full Screen"
                    className="w-7 h-7 rounded-md border border-[#3390EC] bg-[#3390EC] text-white shadow-xs inline-flex items-center justify-center shrink-0"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </span>
                ))}
            </div>
          </div>

          <div className="flex-1 flex min-h-0 min-w-0 overflow-hidden">
          <div className="flex-1 flex flex-col h-full min-w-0 min-h-0 bg-[#E6EBEE] dark:bg-[#0E1621] relative">
            {activeContact ? (
              <>
                {/* Telegram Chat Header */}
                <div className="px-3 sm:px-4 py-2.5 bg-white dark:bg-[#17212B] border-b border-neutral-200 dark:border-[#0E1621] flex items-center justify-between gap-2 shrink-0 z-20">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => setMobileShowChat(false)}
                      aria-label="Back to conversations"
                      className="lg:hidden p-1.5 -ml-1 rounded-lg hover:bg-neutral-100 dark:hover:bg-[#242F3D] text-neutral-600 dark:text-neutral-300 shrink-0"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                  <button
                    type="button"
                    onClick={() => setProfileOpen((v) => !v)}
                    className="flex items-center gap-3 min-w-0 text-left hover:opacity-90"
                  >
                    <ContactAvatar
                      id={activeContact.id}
                      name={activeContact.name}
                      avatarUrl={activeContact.avatarUrl}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <ContactPlatformStatus
                          platform={activeContact.platform || 'telegram'}
                          isActive={isContactChannelActive(activeContact)}
                          size="sm"
                        />
                        <div className="text-[13px] font-bold text-neutral-900 dark:text-white truncate">
                          {activeContact.name}
                        </div>
                      </div>
                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                        {isCustomerTyping ? (
                          <span className="inline-flex items-center gap-1.5 text-[#3390EC] font-medium">
                            <TypingDots dotClass="bg-[#3390EC]" />
                            <span>typing...</span>
                          </span>
                        ) : isUserbotTyping || replyTranslating ? (
                          <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium">
                            <TypingDots dotClass="bg-emerald-500" />
                            <span>
                              {activeContact.platform && activeContact.platform !== 'telegram'
                                ? `${getPlatformMeta(activeContact.platform).name}`
                                : isViewer
                                ? 'Customer Support'
                                : initiatingSession?.label || 'Userbot'}{' '}
                              is typing...
                            </span>
                          </span>
                        ) : (
                          <span>
                            {activeContact.platform && activeContact.platform !== 'telegram'
                              ? `${getPlatformMeta(activeContact.platform).name}${
                                  activeContact.platformConnectionLabel
                                    ? ` (${activeContact.platformConnectionLabel})`
                                    : ''
                                }`
                              : isViewer
                              ? 'Telegram'
                              : initiatingSession?.label || 'Userbot #1'}{' '}
                            · <span className="font-mono">{activeContact.phoneNumber}</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                  </div>

                  {/* Right Header Toolbar */}
                  <div className="flex items-center gap-1.5 relative">
                    {!isViewer && onUpdateContact && (
                      <select
                        aria-label="Target delivery platform"
                        title="Switch messaging platform for this conversation"
                        value={activeContact.platform || 'telegram'}
                        onChange={(e) =>
                          onUpdateContact(activeContact.id, {
                            platform: e.target.value as MessagingPlatform,
                          })
                        }
                        className="text-xs px-2 py-1 rounded-lg border border-neutral-200 dark:border-[#242F3D] bg-neutral-50 dark:bg-[#242F3D] text-neutral-800 dark:text-neutral-100"
                      >
                        {(currentUser.role !== 'editor' || canUseIntegrationPlatform(currentUser, 'telegram')) && (
                          <option value="telegram">Telegram</option>
                        )}
                        {OMNICHANNEL_PLATFORMS.filter(
                          (p) => currentUser.role !== 'editor' || canUseIntegrationPlatform(currentUser, p.id)
                        ).map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    )}

                    {canAssignContacts && (
                      <div className="flex items-center gap-1">
                        <UserCheck className="w-3.5 h-3.5 text-neutral-400 hidden sm:block" />
                        <select
                          value={activeContact.assignedModeratorId || ''}
                          onChange={(e) => onAssignModerator(activeContact.id, e.target.value)}
                          title="Assign this contact to a team user"
                          className="text-xs px-2 py-1 rounded-lg border border-neutral-200 dark:border-[#242F3D] bg-neutral-50 dark:bg-[#242F3D] text-neutral-800 dark:text-neutral-100"
                        >
                          <option value="">Unassigned</option>
                          {assignableUsers.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.name} ({u.role})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setHeaderTranslatePickerOpen((v) => !v)}
                        className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium transition-colors ${
                          chatBodyTranslateLang || headerTranslatePickerOpen
                            ? 'bg-sky-500/15 text-[#3390EC]'
                            : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-[#242F3D]'
                        }`}
                        title="Translate entire chat conversation into any language"
                      >
                        <Languages className="w-4 h-4" />
                        <span className="hidden md:inline">
                          {chatBodyTranslateLang
                            ? getLanguageByCode(chatBodyTranslateLang).name
                            : 'Translate Chat'}
                        </span>
                        <ChevronDown className="w-3 h-3 opacity-75" />
                      </button>

                      {headerTranslatePickerOpen && (
                        <ChatLanguagePicker
                          activeCode={chatBodyTranslateLang || undefined}
                          align="right"
                          title="Translate Chat Messages To"
                          showOriginalOption={Boolean(chatBodyTranslateLang)}
                          onSelectOriginal={handleClearAllChatTranslations}
                          onSelect={(code) => handleTranslateAllChatMessages(code)}
                          onClose={() => setHeaderTranslatePickerOpen(false)}
                        />
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setInChatSearchOpen((v) => !v);
                        setInChatQuery('');
                      }}
                      className={`p-2 rounded-lg transition-colors ${
                        inChatSearchOpen
                          ? 'bg-sky-500/15 text-[#3390EC]'
                          : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-[#242F3D]'
                      }`}
                      title="Search in conversation"
                    >
                      <Search className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        handleToggleArchive(activeContact.id, !isContactArchived(activeContact))
                      }
                      className={`p-2 rounded-lg transition-colors ${
                        isContactArchived(activeContact)
                          ? 'bg-[#3390EC]/15 text-[#3390EC]'
                          : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-[#242F3D]'
                      }`}
                      title={
                        isContactArchived(activeContact) ? 'Restore from archive' : 'Archive chat'
                      }
                    >
                      {isContactArchived(activeContact) ? (
                        <ArchiveRestore className="w-4 h-4" />
                      ) : (
                        <Archive className="w-4 h-4" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setProfileOpen((v) => !v)}
                      className={`p-2 rounded-lg transition-colors ${
                        profileOpen
                          ? 'bg-sky-500/15 text-[#3390EC]'
                          : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-[#242F3D]'
                      }`}
                      title="Contact Info & CRM Details"
                    >
                      <PanelRight className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setMoreMenuOpen((v) => !v)}
                      className="p-2 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-[#242F3D]"
                      title="Chat options"
                    >
                      <MoreVertical className="w-4 h-4" />
                    </button>

                    {/* Telegram More Options Dropdown */}
                    {moreMenuOpen && (
                      <div className="absolute right-0 top-11 w-64 bg-white dark:bg-[#17212B] border border-neutral-200 dark:border-[#0E1621] rounded-xl shadow-xl py-1.5 z-30 text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            setSoundEnabled((v) => !v);
                            setMoreMenuOpen(false);
                          }}
                          className="w-full px-3 py-2 text-left flex items-center justify-between hover:bg-neutral-100 dark:hover:bg-[#242F3D] text-neutral-800 dark:text-neutral-100"
                        >
                          <span className="flex items-center gap-2">
                            {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                            Live Chat Sound
                          </span>
                          <span className="text-[10px] text-neutral-400">{soundEnabled ? 'ON' : 'OFF'}</span>
                        </button>

                        <div className="px-3 py-1.5 border-y border-neutral-100 dark:border-neutral-800 space-y-1">
                          <div className="flex items-center justify-between text-[10px] text-neutral-500">
                            <span>Chat Ringtone (Soft)</span>
                            <button
                              type="button"
                              onClick={() => playLiveChatRingtone()}
                              className="text-[#3390EC] hover:underline font-medium"
                            >
                              Preview
                            </button>
                          </div>
                          <select
                            defaultValue={getAudioRingtonePreferences().liveChatRingtone}
                            onChange={(e) => {
                              const id = e.target.value as LiveChatRingtoneId;
                              const updated = saveAudioRingtonePreferences({ liveChatRingtone: id });
                              playLiveChatRingtone(id, updated.liveChatVolume);
                            }}
                            className="w-full px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0E1621] text-[11px] text-neutral-800 dark:text-neutral-100"
                          >
                            {LIVE_CHAT_RINGTONE_OPTIONS.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        {!isViewer && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setAutoReplyEnabled((v) => !v);
                                setMoreMenuOpen(false);
                              }}
                              className="w-full px-3 py-2 text-left flex items-center justify-between hover:bg-neutral-100 dark:hover:bg-[#242F3D] text-neutral-800 dark:text-neutral-100"
                            >
                              <span className="flex items-center gap-2">
                                <Bot className="w-3.5 h-3.5" />
                                Auto-Reply Test Mode
                              </span>
                              <span className="text-[10px] text-neutral-400">{autoReplyEnabled ? 'ON' : 'OFF'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                if (customerTypingTimerRef.current) clearTimeout(customerTypingTimerRef.current);
                                setIsCustomerTyping((prev) => {
                                  const next = !prev;
                                  if (next) {
                                    customerTypingTimerRef.current = setTimeout(() => setIsCustomerTyping(false), 3500);
                                  }
                                  return next;
                                });
                                setMoreMenuOpen(false);
                              }}
                              className="w-full px-3 py-2 text-left flex items-center justify-between hover:bg-neutral-100 dark:hover:bg-[#242F3D] text-neutral-800 dark:text-neutral-100"
                            >
                              <span>Customer Typing Preview</span>
                              <span className="text-[10px] text-[#3390EC]">{isCustomerTyping ? 'Active' : 'Trigger'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                if (userbotTypingTimerRef.current) clearTimeout(userbotTypingTimerRef.current);
                                setIsUserbotTyping((prev) => {
                                  const next = !prev;
                                  if (next) {
                                    userbotTypingTimerRef.current = setTimeout(() => setIsUserbotTyping(false), 3500);
                                  }
                                  return next;
                                });
                                setMoreMenuOpen(false);
                              }}
                              className="w-full px-3 py-2 text-left flex items-center justify-between hover:bg-neutral-100 dark:hover:bg-[#242F3D] text-neutral-800 dark:text-neutral-100"
                            >
                              <span>Userbot Typing Preview</span>
                              <span className="text-[10px] text-emerald-500">{isUserbotTyping ? 'Active' : 'Trigger'}</span>
                            </button>
                          </>
                        )}

                        {onMarkThreadRead &&
                          currentMessages.some((m) => m.sender === 'agent' && m.status !== 'read') && (
                            <button
                              type="button"
                              onClick={() => {
                                onMarkThreadRead(activeContact.id);
                                setMoreMenuOpen(false);
                              }}
                              className="w-full px-3 py-2 text-left flex items-center justify-between hover:bg-neutral-100 dark:hover:bg-[#242F3D] text-[#3390EC] dark:text-sky-300"
                            >
                              <span>Mark Messages as Read</span>
                              <CheckCheck className="w-3.5 h-3.5" />
                            </button>
                          )}

                        <button
                          type="button"
                          onClick={() => {
                            if (getUnreadCount(activeContact.id) > 0) {
                              handleMarkContactRead(activeContact.id);
                            } else {
                              handleMarkContactUnread(activeContact.id);
                            }
                            setMoreMenuOpen(false);
                          }}
                          className="w-full px-3 py-2 text-left flex items-center justify-between hover:bg-neutral-100 dark:hover:bg-[#242F3D] text-neutral-800 dark:text-neutral-100"
                        >
                          <span className="flex items-center gap-2">
                            <Mail className="w-3.5 h-3.5 text-[#3390EC]" />
                            {getUnreadCount(activeContact.id) > 0
                              ? 'Mark Conversation Read'
                              : 'Mark as Unread'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            handleToggleArchive(activeContact.id, !isContactArchived(activeContact));
                            setMoreMenuOpen(false);
                          }}
                          className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-neutral-100 dark:hover:bg-[#242F3D] text-neutral-800 dark:text-neutral-100"
                        >
                          {isContactArchived(activeContact) ? (
                            <>
                              <ArchiveRestore className="w-3.5 h-3.5 text-[#3390EC]" />
                              <span>Restore from Archive</span>
                            </>
                          ) : (
                            <>
                              <Archive className="w-3.5 h-3.5 text-amber-500" />
                              <span>Archive Conversation</span>
                            </>
                          )}
                        </button>

                        {onDeleteChatThread && (
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteThreadModal({ contact: activeContact, deleteContact: false });
                              setMoreMenuOpen(false);
                            }}
                            className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-red-50 dark:hover:bg-red-950/30 text-red-600 dark:text-red-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete Chat</span>
                          </button>
                        )}

                        {!isViewer && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                onSimulateCustomerReply(
                                  activeContact.id,
                                  'Hello, could you please share an update on my request?'
                                );
                                if (soundEnabled) playChime();
                                setMoreMenuOpen(false);
                              }}
                              className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-neutral-100 dark:hover:bg-[#242F3D] text-[#3390EC]"
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>Simulate Inbound Customer Message</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                onSimulateCustomerReply(activeContact.id, 'STOP');
                                setMoreMenuOpen(false);
                              }}
                              className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-red-50 dark:hover:bg-red-950/30 text-red-600 dark:text-red-400"
                            >
                              <ShieldAlert className="w-3.5 h-3.5" />
                              <span>Test Customer &quot;STOP&quot; Opt-Out</span>
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {syncLiveNotice && (
                  <div className="px-4 py-1.5 bg-sky-50 dark:bg-sky-950/40 border-b border-sky-200/80 dark:border-sky-900/50 flex items-center justify-between gap-2 text-xs text-sky-900 dark:text-sky-200 z-10">
                    <span>{syncLiveNotice}</span>
                    <button
                      type="button"
                      onClick={() => setSyncLiveNotice(null)}
                      className="text-sky-500 hover:text-sky-700"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {channelsStatus &&
                  (() => {
                    const activePlat = (activeContact.platform || 'telegram') as MessagingPlatform;
                    const platInfo = channelsStatus.channels[activePlat];
                    if (platInfo && platInfo.connectedCount === 0) {
                      return (
                        <div className="px-4 py-1.5 bg-amber-50/90 dark:bg-amber-950/35 border-b border-amber-200/80 dark:border-amber-900/50 flex items-center justify-between gap-2 text-[11px] text-amber-900 dark:text-amber-200 z-10">
                          <span className="flex items-center gap-1.5">
                            <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 text-amber-600 dark:text-amber-400" />
                            <span>
                              {isViewer ? (
                                <>
                                  No active <strong>{getPlatformMeta(activePlat).name}</strong> account is connected yet — ask an Administrator to connect it.
                                </>
                              ) : (
                                <>
                                  No active <strong>{getPlatformMeta(activePlat).name}</strong> account is connected yet — connect it under Integrations to send &amp; receive live messages.
                                </>
                              )}
                            </span>
                          </span>
                        </div>
                      );
                    }
                    return null;
                  })()}

                {/* Archived Thread Banner */}
                {isContactArchived(activeContact) && (
                  <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200/80 dark:border-amber-900/50 flex items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200 z-10">
                    <div className="flex items-center gap-2">
                      <Archive className="w-3.5 h-3.5 flex-shrink-0" />
                      <span>This conversation is archived.</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleArchive(activeContact.id, false)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-200/70 dark:bg-amber-900/60 hover:bg-amber-300/70 text-[11px] font-semibold transition-colors"
                    >
                      <ArchiveRestore className="w-3 h-3" />
                      <span>Unarchive</span>
                    </button>
                  </div>
                )}

                {/* In-Chat Search Strip */}
                {inChatSearchOpen && (
                  <div className="px-4 py-2 bg-white dark:bg-[#17212B] border-b border-neutral-200 dark:border-[#0E1621] flex items-center gap-2 z-10">
                    <Search className="w-3.5 h-3.5 text-neutral-400" />
                    <input
                      type="text"
                      autoFocus
                      value={inChatQuery}
                      onChange={(e) => setInChatQuery(e.target.value)}
                      placeholder="Search messages in this chat..."
                      className="flex-1 text-xs bg-transparent text-neutral-900 dark:text-white focus:outline-none"
                    />
                    {inChatQuery && (
                      <span className="text-[11px] text-neutral-400 tabular-nums">
                        {visibleMessages.length} matches
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setInChatSearchOpen(false);
                        setInChatQuery('');
                      }}
                      className="text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                {/* Telegram Pinned Message Strip */}
                {pinnedMessage && (
                  <div className="px-4 py-1.5 bg-white/95 dark:bg-[#17212B]/95 border-b border-neutral-200 dark:border-[#0E1621] flex items-center justify-between gap-2 text-xs z-10">
                    <div className="flex items-center gap-2 min-w-0">
                      <Pin className="w-3.5 h-3.5 text-[#3390EC] flex-shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[10px] font-semibold text-[#3390EC]">Pinned Message</div>
                        <div className="text-[11px] text-neutral-600 dark:text-neutral-300 truncate">
                          {pinnedMessage.text || pinnedMessage.attachment?.name}
                        </div>
                      </div>
                    </div>
                    {onTogglePinMessage && (
                      <button
                        type="button"
                        onClick={() => onTogglePinMessage(activeContact.id, pinnedMessage.id)}
                        className="text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200"
                        title="Unpin"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}

                {/* Opted-Out Compliance Banner */}
                {isOptedOut && (
                  <div className="bg-red-50 dark:bg-red-950/60 border-b border-red-200 dark:border-red-900/60 px-4 py-2 text-xs text-red-700 dark:text-red-300 flex items-center gap-2 z-10">
                    <ShieldAlert className="w-4 h-4 flex-shrink-0" />
                    <span>
                      {`Contact opted out (${activeContact.optOutReason || 'STOP'}). Outbound replies are blocked.`}
                    </span>
                  </div>
                )}

                {/* Telegram Wallpaper Messages Stream */}
                <div
                  ref={messagesContainerRef}
                  className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4 space-y-2.5"
                  style={{
                    backgroundImage:
                      'radial-gradient(rgba(51, 144, 236, 0.08) 1px, transparent 1px), radial-gradient(rgba(51, 144, 236, 0.05) 1px, transparent 1px)',
                    backgroundSize: '28px 28px',
                    backgroundPosition: '0 0, 14px 14px',
                  }}
                >
                  {/* Date Divider Pill */}
                  <div className="flex justify-center pb-2">
                    <span className="px-3 py-0.5 rounded-full text-[11px] font-medium bg-black/20 dark:bg-white/10 text-white backdrop-blur-sm">
                      Today
                    </span>
                  </div>

                  {visibleMessages.length === 0 ? (
                    <div className="h-64 flex flex-col items-center justify-center text-neutral-500 dark:text-neutral-400 text-xs">
                      <div className="px-4 py-2 rounded-xl bg-white/80 dark:bg-[#17212B]/80 backdrop-blur-sm">
                        {inChatQuery
                          ? 'No messages match your search.'
                          : 'No messages here yet. Send a message or sticker below.'}
                      </div>
                    </div>
                  ) : (
                    visibleMessages.map((msg, msgIdx) => {
                      const isAgent = msg.sender === 'agent';
                      const isBot = msg.sender === 'bot';
                      const trans = messageTranslations[msg.id];
                      const reactions = msg.reactions ? Object.entries(msg.reactions) : [];

                      return (
                        <div
                          key={msg.id}
                          className={`group flex flex-col ${isAgent ? 'items-end' : 'items-start'}`}
                        >
                          {/* Quick Hover Action Bar (Telegram style) */}
                          <div
                            className={`opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1 mb-1 px-1.5 py-0.5 rounded-full bg-white/95 dark:bg-[#17212B] border border-neutral-200 dark:border-[#242F3D] shadow-sm text-[11px] ${
                              isAgent ? 'flex-row-reverse' : 'flex-row'
                            }`}
                          >
                            {QUICK_REACTIONS.map((emoji) => (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() => onReactMessage?.(activeContact.id, msg.id, emoji)}
                                className="hover:scale-125 transition-transform px-1"
                                title={`React ${emoji}`}
                              >
                                {emoji}
                              </button>
                            ))}
                            <span className="w-px h-3 bg-neutral-200 dark:bg-neutral-700 mx-0.5" />
                            <button
                              type="button"
                              onClick={() =>
                                setReplyingTo({
                                  id: msg.id,
                                  senderName: isAgent ? msg.senderName : activeContact.name,
                                  text: msg.text || msg.attachment?.name || 'Attachment',
                                })
                              }
                              className="p-1 text-neutral-500 hover:text-[#3390EC]"
                              title="Reply"
                            >
                              <Reply className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onTogglePinMessage?.(activeContact.id, msg.id)}
                              className={`p-1 ${
                                msg.isPinned ? 'text-[#3390EC]' : 'text-neutral-500 hover:text-[#3390EC]'
                              }`}
                              title={msg.isPinned ? 'Unpin' : 'Pin message'}
                            >
                              <Pin className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(msg.text || '');
                                setCopiedMsgId(msg.id);
                                setTimeout(() => setCopiedMsgId(null), 1200);
                              }}
                              className="p-1 text-neutral-500 hover:text-[#3390EC]"
                              title="Copy text"
                            >
                              {copiedMsgId === msg.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                            {msg.text && (
                              <button
                                type="button"
                                onClick={() => setOpenBubbleLangPickerId(msg.id)}
                                className="p-1 text-neutral-500 hover:text-[#3390EC]"
                                title="Translate to any language"
                              >
                                <Languages className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>

                          {/* Telegram Message Bubble */}
                          <div
                            className={`relative max-w-[85%] sm:max-w-[72%] rounded-2xl px-3.5 py-2 shadow-sm ${
                              isAgent
                                ? 'bg-[#EEFFDE] dark:bg-[#2B5278] text-neutral-900 dark:text-white rounded-br-sm'
                                : isBot
                                ? 'bg-amber-50 dark:bg-amber-950/70 text-amber-950 dark:text-amber-100 border border-amber-200 dark:border-amber-800'
                                : 'bg-white dark:bg-[#182533] text-neutral-900 dark:text-neutral-100 rounded-bl-sm'
                            }`}
                          >
                            {/* Platform & Sender transparency badge for omnichannel Live Chat */}
                            {(msg.platform || activeContact.platform || isBot) && (
                              <div className="flex items-center justify-between gap-2 mb-1 text-[10px]">
                                <span
                                  className={`inline-flex items-center gap-1 font-semibold ${
                                    isBot
                                      ? 'text-amber-700 dark:text-amber-300'
                                      : isAgent
                                      ? 'text-emerald-700 dark:text-sky-200'
                                      : 'text-sky-700 dark:text-sky-300'
                                  }`}
                                >
                                  <PlatformLogo
                                    platform={msg.platform || activeContact.platform || 'telegram'}
                                    size={12}
                                  />
                                  <span>
                                    {isBot
                                      ? 'TelePulse Compliance Bot'
                                      : `${getPlatformMeta(msg.platform || activeContact.platform || 'telegram').name}${
                                          msg.connectionLabel ? ` · ${msg.connectionLabel}` : ''
                                        }`}
                                  </span>
                                </span>
                              </div>
                            )}

                            {/* Quoted Reply Preview */}
                            {msg.replyTo && (
                              <div className="mb-1.5 pl-2.5 py-1 pr-2 rounded bg-black/5 dark:bg-white/10 border-l-2 border-[#3390EC] text-[11px]">
                                <div className="font-semibold text-[#3390EC] dark:text-sky-300 truncate">
                                  {msg.replyTo.senderName}
                                </div>
                                <div className="text-neutral-600 dark:text-neutral-300 truncate">
                                  {msg.replyTo.text}
                                </div>
                              </div>
                            )}

                            {/* Attachment Preview (Photo / Video / Audio / Voice / GIF / Sticker / Document) */}
                            {msg.attachment && (() => {
                              const attUrl = msg.attachment.url || msg.mediaUrl;
                              const attVideo = isVideoMedia(attUrl, msg.attachment.mimeType);
                              return (
                                <div className="mb-1.5">
                                  {msg.attachment.type === 'photo' && (
                                    <div className="rounded-xl overflow-hidden bg-black/5 dark:bg-black/20">
                                      {attUrl ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            openImagePreview({
                                              url: attUrl,
                                              name: msg.attachment!.name,
                                              size: msg.attachment!.size,
                                              senderName: isAgent ? msg.senderName : activeContact.name,
                                              timestamp: msg.timestamp,
                                              caption: msg.text,
                                              messageId: msg.id,
                                            })
                                          }
                                          aria-label={`View ${msg.attachment.name} in full size`}
                                          title="Click to view full image"
                                          className="group relative block w-full overflow-hidden rounded-xl cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3390EC]"
                                        >
                                          <img
                                            src={attUrl}
                                            alt={msg.attachment.name}
                                            referrerPolicy="no-referrer"
                                            className="max-h-60 w-full object-cover rounded-xl transition-transform duration-200 group-hover:scale-[1.02]"
                                          />
                                          <span className="pointer-events-none absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors flex items-center justify-center">
                                            <span className="opacity-0 group-hover:opacity-100 transition-opacity w-9 h-9 rounded-full bg-black/65 text-white flex items-center justify-center shadow-md">
                                              <ZoomIn className="w-4 h-4" />
                                            </span>
                                          </span>
                                        </button>
                                      ) : (
                                        <div className="p-4 flex items-center gap-2 text-xs">
                                          <ImageIcon className="w-4 h-4 text-[#3390EC]" />
                                          <span>{msg.attachment.name}</span>
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  {msg.attachment.type === 'gif' && (
                                    <div className="relative rounded-xl overflow-hidden bg-black/5 dark:bg-black/20 inline-block max-w-full">
                                      {attUrl ? (
                                        attVideo ? (
                                          <video
                                            src={attUrl}
                                            autoPlay
                                            loop
                                            muted
                                            playsInline
                                            controls
                                            preload="metadata"
                                            className="max-h-60 rounded-xl bg-black"
                                          />
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              openImagePreview({
                                                url: attUrl,
                                                name: msg.attachment!.name,
                                                size: msg.attachment!.size,
                                                senderName: isAgent ? msg.senderName : activeContact.name,
                                                timestamp: msg.timestamp,
                                                caption: msg.text,
                                                messageId: msg.id,
                                              })
                                            }
                                            className="block overflow-hidden rounded-xl cursor-zoom-in"
                                          >
                                            <img
                                              src={attUrl}
                                              alt={msg.attachment.name}
                                              referrerPolicy="no-referrer"
                                              className="max-h-60 w-auto object-contain rounded-xl"
                                            />
                                          </button>
                                        )
                                      ) : (
                                        <div className="p-3 flex items-center gap-2 text-xs">
                                          <Sparkles className="w-4 h-4 text-fuchsia-500" />
                                          <span>{msg.attachment.name}</span>
                                        </div>
                                      )}
                                      <span className="pointer-events-none absolute top-2 left-2 px-1.5 py-0.5 leading-none rounded bg-black/65 text-white text-[10px] font-bold tracking-wider">
                                        GIF
                                      </span>
                                    </div>
                                  )}

                                  {msg.attachment.type === 'sticker' && (
                                    <div className="inline-block">
                                      {attUrl ? (
                                        attVideo ? (
                                          <video
                                            src={attUrl}
                                            autoPlay
                                            loop
                                            muted
                                            playsInline
                                            controls
                                            preload="metadata"
                                            className="w-36 h-36 object-contain rounded-lg"
                                          />
                                        ) : (
                                          <img
                                            src={attUrl}
                                            alt={msg.attachment.name}
                                            referrerPolicy="no-referrer"
                                            className="w-32 h-32 object-contain select-none"
                                          />
                                        )
                                      ) : (
                                        <div className="p-2 flex items-center gap-1.5 text-xs opacity-80">
                                          <Sticker className="w-4 h-4 text-amber-500" />
                                          <span>{msg.attachment.name || 'Sticker'}</span>
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  {msg.attachment.type === 'video' && (
                                    <div className="rounded-xl overflow-hidden bg-black/5 dark:bg-black/25 space-y-1">
                                      {attUrl ? (
                                        <>
                                          <video
                                            controls
                                            playsInline
                                            preload="metadata"
                                            className="max-h-64 w-full rounded-xl bg-black"
                                          >
                                            <source
                                              src={attUrl}
                                              type={msg.attachment.mimeType || undefined}
                                            />
                                            <a href={attUrl} download={msg.attachment.name}>
                                              Download video
                                            </a>
                                          </video>
                                          <div className="flex items-center justify-between gap-2 px-2 pb-1 text-[10px] opacity-80">
                                            <span className="truncate flex items-center gap-1">
                                              <Film className="w-3 h-3 text-[#3390EC] shrink-0" />
                                              <span className="truncate">{msg.attachment.name}</span>
                                              {msg.attachment.size ? ` · ${msg.attachment.size}` : ''}
                                            </span>
                                            <a
                                              href={attUrl}
                                              download={msg.attachment.name}
                                              className="text-[#3390EC] font-semibold hover:underline shrink-0"
                                            >
                                              Download
                                            </a>
                                          </div>
                                        </>
                                      ) : (
                                        <div className="p-3 flex items-center gap-2 text-xs">
                                          <Film className="w-4 h-4 text-[#3390EC]" />
                                          <span>{msg.attachment.name}</span>
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  {msg.attachment.type === 'audio' && (
                                    <div className="p-2 rounded-xl bg-black/5 dark:bg-white/10 min-w-[230px] space-y-1.5">
                                      <div className="flex items-center gap-2">
                                        <div className="w-8 h-8 rounded-lg bg-indigo-500 text-white flex items-center justify-center flex-shrink-0">
                                          <Music className="w-4 h-4" />
                                        </div>
                                        <div className="min-w-0 flex-1">
                                          <div className="text-xs font-semibold truncate">{msg.attachment.name}</div>
                                          <div className="text-[10px] opacity-75 tabular-nums">
                                            Audio
                                            {msg.attachment.durationSec
                                              ? ` · ${Math.floor(msg.attachment.durationSec / 60)}:${String(msg.attachment.durationSec % 60).padStart(2, '0')}`
                                              : ''}
                                            {msg.attachment.size ? ` · ${msg.attachment.size}` : ''}
                                          </div>
                                        </div>
                                        {attUrl && (
                                          <a
                                            href={attUrl}
                                            download={msg.attachment.name}
                                            className="px-2 py-1 rounded-md bg-indigo-500 hover:bg-indigo-600 text-white text-[10px] font-semibold flex-shrink-0"
                                          >
                                            Save
                                          </a>
                                        )}
                                      </div>
                                      {attUrl && (
                                        <audio controls preload="metadata" className="h-9 w-full max-w-[270px]">
                                          <source src={attUrl} type={msg.attachment.mimeType || undefined} />
                                          <a href={attUrl} download={msg.attachment.name}>Download audio</a>
                                        </audio>
                                      )}
                                    </div>
                                  )}

                                  {msg.attachment.type === 'document' && (
                                    <div className="flex items-center gap-2.5 p-2 rounded-xl bg-black/5 dark:bg-white/10">
                                      <div className="w-9 h-9 rounded-lg bg-[#3390EC] text-white flex items-center justify-center flex-shrink-0">
                                        <FileText className="w-4 h-4" />
                                      </div>
                                      <div className="min-w-0 flex-1">
                                        <div className="text-xs font-semibold truncate">{msg.attachment.name}</div>
                                        <div className="text-[10px] opacity-70">{msg.attachment.size || 'Document'}</div>
                                      </div>
                                      {attUrl && (
                                        <a
                                          href={attUrl}
                                          download={msg.attachment.name}
                                          className="px-2 py-1 rounded-md bg-[#3390EC] hover:bg-sky-500 text-white text-[10px] font-semibold flex-shrink-0"
                                        >
                                          Download
                                        </a>
                                      )}
                                    </div>
                                  )}

                                  {msg.attachment.type === 'voice' && (
                                    attUrl ? (
                                      <div className="py-1 min-w-[220px] space-y-1">
                                        <audio
                                          controls
                                          preload="metadata"
                                          className="h-9 w-full max-w-[260px]"
                                        >
                                          <source src={attUrl} type={msg.attachment.mimeType || undefined} />
                                          <a href={attUrl} download={msg.attachment.name}>Download voice note</a>
                                        </audio>
                                        <div className="text-[10px] opacity-75 tabular-nums">
                                          {Math.floor((msg.attachment.durationSec || 1) / 60)}:
                                          {String((msg.attachment.durationSec || 1) % 60).padStart(2, '0')} · Voice Note
                                        </div>
                                      </div>
                                    ) : (
                                      <div className="flex items-center gap-2.5 py-1 min-w-[200px]">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setPlayingVoiceId((cur) => (cur === msg.id ? null : msg.id))
                                          }
                                          className="w-8 h-8 rounded-full bg-[#3390EC] text-white flex items-center justify-center flex-shrink-0"
                                        >
                                          {playingVoiceId === msg.id ? (
                                            <Pause className="w-3.5 h-3.5" />
                                          ) : (
                                            <Play className="w-3.5 h-3.5 ml-0.5" />
                                          )}
                                        </button>
                                        <div className="flex-1">
                                          <div className="flex items-end gap-0.5 h-4">
                                            {[35, 70, 50, 90, 60, 80, 40, 85, 55, 75, 45, 65, 95, 50, 70, 40].map(
                                              (h, idx) => (
                                                <span
                                                  key={idx}
                                                  className={`w-1 rounded-full ${
                                                    playingVoiceId === msg.id
                                                      ? 'bg-[#3390EC]'
                                                      : 'bg-neutral-400/70 dark:bg-white/40'
                                                  }`}
                                                  style={{ height: `${Math.round((h / 100) * 16)}px` }}
                                                />
                                              )
                                            )}
                                          </div>
                                          <div className="text-[10px] opacity-75 mt-0.5 tabular-nums">
                                            0:{String(msg.attachment.durationSec || 4).padStart(2, '0')} · Voice Note
                                          </div>
                                        </div>
                                      </div>
                                    )
                                  )}
                                </div>
                              );
                            })()}

                            {!msg.attachment && msg.mediaUrl && (() => {
                              const fallbackKind = inferMediaKindFromUrl(msg.mediaUrl);
                              if (fallbackKind === 'video') {
                                return (
                                  <div className="mb-1.5 rounded-xl overflow-hidden bg-black/5 dark:bg-black/25">
                                    <video controls playsInline preload="metadata" src={msg.mediaUrl} className="max-h-64 w-full rounded-xl bg-black" />
                                  </div>
                                );
                              }
                              if (fallbackKind === 'audio') {
                                return (
                                  <div className="mb-1.5 p-2 rounded-xl bg-black/5 dark:bg-white/10 min-w-[220px]">
                                    <audio controls preload="metadata" src={msg.mediaUrl} className="h-9 w-full max-w-[260px]" />
                                  </div>
                                );
                              }
                              if (fallbackKind === 'document') {
                                return (
                                  <div className="mb-1.5 flex items-center gap-2.5 p-2 rounded-xl bg-black/5 dark:bg-white/10">
                                    <FileText className="w-4 h-4 text-[#3390EC] shrink-0" />
                                    <a
                                      href={msg.mediaUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-xs font-semibold text-[#3390EC] hover:underline truncate"
                                    >
                                      Open / Download Attachment
                                    </a>
                                  </div>
                                );
                              }
                              return (
                                <div className="mb-1.5 rounded-xl overflow-hidden bg-black/5 dark:bg-black/20">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openImagePreview({
                                        url: msg.mediaUrl!,
                                        name: fallbackKind === 'gif' ? 'GIF Animation' : 'Media Image',
                                        senderName: isAgent ? msg.senderName : activeContact.name,
                                        timestamp: msg.timestamp,
                                        caption: msg.text,
                                        messageId: msg.id,
                                      })
                                    }
                                    aria-label="View image in full size"
                                    title="Click to view full image"
                                    className="group relative block w-full overflow-hidden rounded-xl cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3390EC]"
                                  >
                                    <img
                                      src={msg.mediaUrl}
                                      alt="Chat attachment"
                                      referrerPolicy="no-referrer"
                                      className="max-h-60 w-full object-cover rounded-xl transition-transform duration-200 group-hover:scale-[1.02]"
                                    />
                                    <span className="pointer-events-none absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors flex items-center justify-center">
                                      <span className="opacity-0 group-hover:opacity-100 transition-opacity w-9 h-9 rounded-full bg-black/65 text-white flex items-center justify-center shadow-md">
                                        <ZoomIn className="w-4 h-4" />
                                      </span>
                                    </span>
                                  </button>
                                </div>
                              );
                            })()}

                            {/* Message Text + Inline Telegram Timestamp & Read Receipts */}
                            {(() => {
                              const rawBubbleText =
                                typeof msg.text === 'string' ? msg.text : String(msg.text ?? '');
                              return (
                                <div
                                  data-no-translate="true"
                                  dir={
                                    msg.translatedLang && getLanguageByCode(msg.translatedLang).rtl
                                      ? 'rtl'
                                      : undefined
                                  }
                                  className="text-[13px] leading-relaxed whitespace-pre-wrap break-words flow-root"
                                >
                                  {rawBubbleText.trim() &&
                                  !(
                                    (msg.attachment?.url || msg.mediaUrl) &&
                                    /^\[(Attachment|Photo|Video|Audio|Voice|GIF|Sticker|Document|Media Attachment)\b[^\]]*\]$/i.test(
                                      rawBubbleText.trim()
                                    )
                                  ) ? (
                                    renderFormattedText(rawBubbleText)
                                  ) : !msg.attachment && !msg.mediaUrl ? (
                                    <span className="italic opacity-75">[Message received]</span>
                                  ) : null}
                                  <span className="inline-flex items-center gap-1 float-right ml-3 mt-1.5 text-[10px] tabular-nums select-none">
                                    {msg.isPinned && <Pin className="w-2.5 h-2.5 opacity-65" />}
                                    <span className="opacity-65">{formatMessageTime(msg.timestamp)}</span>
                                    {isAgent &&
                                      (onUpdateMessageStatus ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            onUpdateMessageStatus(
                                              activeContact.id,
                                              msg.id,
                                              msg.status === 'read' ? 'sent' : 'read'
                                            )
                                          }
                                          title={
                                            msg.status === 'read'
                                              ? 'Read — click to mark as sent'
                                              : 'Sent — click to mark as read'
                                          }
                                          className="inline-flex items-center rounded hover:bg-black/10 dark:hover:bg-white/10 p-0.5 -mr-0.5 transition-colors"
                                        >
                                          <ReadReceiptIndicator status={msg.status} />
                                        </button>
                                      ) : (
                                        <ReadReceiptIndicator status={msg.status} />
                                      ))}
                                  </span>
                                </div>
                              );
                            })()}

                            {isAgent && msg.deliveryFailed && (
                              <div className="mt-1.5 pt-1.5 border-t border-rose-300/60 dark:border-rose-400/30 flex items-center justify-between gap-2 text-[11px] text-rose-700 dark:text-rose-200">
                                <span className="inline-flex items-center gap-1 min-w-0">
                                  <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                                  <span className="truncate">
                                    {msg.deliveryError || 'Delivery failed'}
                                  </span>
                                </span>
                                {onRetryFailedMessage && (
                                  <button
                                    type="button"
                                    disabled={retryingMsgId === msg.id}
                                    onClick={async () => {
                                      setRetryingMsgId(msg.id);
                                      try {
                                        await onRetryFailedMessage(activeContact.id, msg);
                                      } finally {
                                        setRetryingMsgId(null);
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-semibold flex-shrink-0 disabled:opacity-50"
                                  >
                                    <RotateCcw
                                      className={`w-3 h-3 ${retryingMsgId === msg.id ? 'animate-spin' : ''}`}
                                    />
                                    <span>{retryingMsgId === msg.id ? 'Retrying' : 'Retry'}</span>
                                  </button>
                                )}
                              </div>
                            )}

                            {msg.originalText && msg.translatedLang && (
                              <div
                                data-no-translate="true"
                                className="mt-1 pt-1 border-t border-black/10 dark:border-white/10 text-[10px] opacity-80 leading-snug"
                              >
                                <span className="font-semibold">
                                  Sent in {getLanguageByCode(msg.translatedLang).name}
                                </span>
                                <span className="mx-1">·</span>
                                <span className="opacity-85">Original: {msg.originalText}</span>
                              </div>
                            )}

                            {/* Google Translation Overlay (Bengali, English & all 249 languages) */}
                            {trans?.loading && (
                              <div
                                data-no-translate="true"
                                className="mt-2 pt-1.5 border-t border-black/10 dark:border-white/10 flex items-center gap-1.5 text-[11px] opacity-80"
                              >
                                <RefreshCw className="w-3 h-3 animate-spin" />
                                <span>
                                  Translating to {getLanguageByCode(trans.targetLang).name}...
                                </span>
                              </div>
                            )}

                            {trans && !trans.loading && trans.text && (
                              <div
                                data-no-translate="true"
                                dir={getLanguageByCode(trans.targetLang).rtl ? 'rtl' : 'ltr'}
                                className="mt-2 pt-1.5 border-t border-black/10 dark:border-white/10 text-[12px]"
                              >
                                <div className="flex items-center justify-between gap-2 text-[10px] opacity-80 mb-0.5">
                                  <span className="font-semibold">
                                    {getLanguageByCode(trans.targetLang).name} Translation
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleHideMessageTranslation(msg.id)}
                                    className="hover:underline text-[10px] opacity-85"
                                  >
                                    Hide
                                  </button>
                                </div>
                                <p className="leading-relaxed whitespace-pre-wrap break-words">
                                  {trans.text}
                                </p>
                              </div>
                            )}

                            {/* Direct Chat-Body Message Translator Bar (Inside Bubble) */}
                            {String(msg.text ?? '').trim() && (
                              <div
                                data-no-translate="true"
                                className={`mt-1.5 pt-1 border-t flex items-center justify-between gap-2 text-[10px] ${
                                  isAgent
                                    ? 'border-black/10 dark:border-white/15 text-neutral-700 dark:text-sky-100/85'
                                    : isBot
                                    ? 'border-amber-200/80 dark:border-amber-800/60 text-amber-800 dark:text-amber-200'
                                    : 'border-neutral-200/70 dark:border-white/10 text-neutral-500 dark:text-neutral-300'
                                }`}
                              >
                                <div className="flex items-center gap-1 flex-wrap">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleTranslateMessage(
                                        msg.id,
                                        String(msg.text ?? ''),
                                        trans && !trans.loading
                                          ? trans.targetLang === 'en'
                                            ? 'bn'
                                            : 'en'
                                          : preferredChatTranslateLang
                                      )
                                    }
                                    title="Quick translate message"
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 font-medium transition-colors"
                                  >
                                    <Languages className="w-3 h-3 text-[#3390EC] dark:text-sky-300" />
                                    <span>
                                      {trans && !trans.loading
                                        ? trans.targetLang === 'en'
                                          ? 'To Bengali'
                                          : 'To English'
                                        : `Translate (${getLanguageByCode(preferredChatTranslateLang).name})`}
                                    </span>
                                  </button>
                                </div>

                                <div className="relative">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setOpenBubbleLangPickerId((cur) =>
                                        cur === msg.id ? null : msg.id
                                      )
                                    }
                                    title="Choose any language (Bengali, English & 249 languages)"
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 font-medium transition-colors"
                                  >
                                    <span>
                                      {trans && !trans.loading
                                        ? getLanguageByCode(trans.targetLang).name
                                        : 'Language'}
                                    </span>
                                    <ChevronDown className="w-3 h-3" />
                                  </button>

                                  {openBubbleLangPickerId === msg.id && (
                                    <ChatLanguagePicker
                                      activeCode={trans?.targetLang}
                                      align={isAgent ? 'right' : 'left'}
                                      openUpward={msgIdx >= Math.max(1, visibleMessages.length - 2)}
                                      title="Translate Message To"
                                      showOriginalOption={Boolean(trans)}
                                      onSelectOriginal={() => handleHideMessageTranslation(msg.id)}
                                      onSelect={(code) =>
                                        handleTranslateMessage(msg.id, msg.text, code)
                                      }
                                      onClose={() => setOpenBubbleLangPickerId(null)}
                                    />
                                  )}
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Selected Emoji Reactions Row */}
                          {reactions.length > 0 && (
                            <div className="flex items-center gap-1 mt-1 px-1">
                              {reactions.map(([emoji, count]) => (
                                <button
                                  key={emoji}
                                  type="button"
                                  onClick={() => onReactMessage?.(activeContact.id, msg.id, emoji)}
                                  className="px-2 py-0.5 rounded-full text-[11px] bg-white/90 dark:bg-[#17212B] border border-neutral-200 dark:border-[#242F3D] shadow-sm flex items-center gap-1"
                                >
                                  <span>{emoji}</span>
                                  <span className="text-[10px] font-semibold tabular-nums text-[#3390EC]">
                                    {count}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}

                  {isCustomerTyping && (
                    <div className="flex items-start" role="status" aria-live="polite">
                      <div className="px-3.5 py-2.5 rounded-2xl rounded-bl-sm bg-white dark:bg-[#182533] text-xs text-neutral-600 dark:text-neutral-300 shadow-sm inline-flex items-center gap-2">
                        <TypingDots dotClass="bg-[#3390EC]" />
                        <span className="text-[11px] font-medium">{activeContact.name} is typing</span>
                      </div>
                    </div>
                  )}

                  {(isUserbotTyping || replyTranslating) && (
                    <div className="flex items-end justify-end" role="status" aria-live="polite">
                      <div className="px-3.5 py-2.5 rounded-2xl rounded-br-sm bg-[#EEFFDE]/95 dark:bg-[#2B5278]/95 text-xs text-neutral-700 dark:text-sky-100 shadow-sm inline-flex items-center gap-2">
                        <span className="text-[11px] font-medium">
                          {isViewer
                            ? 'Sending reply'
                            : `${
                                (activeContact?.platform || 'telegram') === 'telegram'
                                  ? initiatingSession?.label || 'Telegram'
                                  : activeContact?.platformConnectionLabel ||
                                    getPlatformMeta(activeContact?.platform || 'telegram').name
                              } typing`}
                        </span>
                        <TypingDots dotClass="bg-emerald-600 dark:bg-sky-300" />
                      </div>
                    </div>
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* COMPOSER DOCK (Real Telegram Style) */}
                <div className="shrink-0 bg-white dark:bg-[#17212B] border-t border-neutral-200 dark:border-[#0E1621] relative z-20">
                  {/* Per-Chat Outgoing Send Language Selector Bar */}
                  <div
                    data-no-translate="true"
                    className="px-3 py-1.5 border-b border-neutral-100 dark:border-[#0E1621] bg-neutral-50/80 dark:bg-[#141E27] flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  >
                    <div className="flex items-center gap-2 relative min-w-0">
                      <span className="inline-flex items-center gap-1 text-neutral-500 dark:text-neutral-400 font-medium shrink-0">
                        <Globe2 className="w-3.5 h-3.5 text-[#3390EC]" />
                        <span className="hidden sm:inline">Send Language:</span>
                      </span>

                      <button
                        type="button"
                        disabled={isOptedOut}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={() => setSendLangPickerOpen((v) => !v)}
                        title={`Select outgoing send language for ${activeContact.name}`}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md font-semibold border transition-colors disabled:opacity-40 ${
                          activeSendLang
                            ? 'bg-[#3390EC]/15 border-[#3390EC]/40 text-[#1b6ec2] dark:text-sky-300'
                            : 'bg-white dark:bg-[#1E2C3A] border-neutral-200 dark:border-[#2B394A] text-neutral-700 dark:text-neutral-200 hover:border-[#3390EC]/50'
                        }`}
                      >
                        <span className="truncate max-w-[160px]">
                          {activeSendLang
                            ? `${getLanguageByCode(activeSendLang).name} (Auto-Translate)`
                            : 'Original (As Typed)'}
                        </span>
                        <ChevronDown className="w-3 h-3 shrink-0 opacity-75" />
                      </button>

                      {activeSendLang && (
                        <button
                          type="button"
                          onClick={() => handleSetChatSendLang(activeContact.id, null)}
                          title="Reset this chat back to Original (As Typed)"
                          className="p-0.5 rounded text-neutral-400 hover:text-neutral-700 dark:hover:text-white"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {sendLangPickerOpen && (
                        <ChatLanguagePicker
                          activeCode={activeSendLang || undefined}
                          align="left"
                          openUpward={true}
                          title={`Send Language for ${activeContact.name}`}
                          showOriginalOption={true}
                          onSelectOriginal={() => handleSetChatSendLang(activeContact.id, null)}
                          onSelect={(code) => handleSetChatSendLang(activeContact.id, code)}
                          onClose={() => setSendLangPickerOpen(false)}
                        />
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={isOptedOut}
                        onClick={() => handleSetChatSendLang(activeContact.id, null)}
                        className={`px-2 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                          !activeSendLang
                            ? 'border-[#3390EC] bg-[#3390EC]/15 text-[#3390EC] font-semibold'
                            : 'border-neutral-200 dark:border-[#2B394A] bg-white dark:bg-[#1E2C3A] text-neutral-600 dark:text-neutral-300 hover:border-[#3390EC]/40'
                        }`}
                      >
                        Original
                      </button>
                      <button
                        type="button"
                        disabled={isOptedOut}
                        onClick={() => handleSetChatSendLang(activeContact.id, 'bn')}
                        className={`px-2 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                          activeSendLang === 'bn'
                            ? 'border-[#3390EC] bg-[#3390EC]/15 text-[#3390EC] font-semibold'
                            : 'border-neutral-200 dark:border-[#2B394A] bg-white dark:bg-[#1E2C3A] text-neutral-600 dark:text-neutral-300 hover:border-[#3390EC]/40'
                        }`}
                      >
                        Bengali
                      </button>
                      <button
                        type="button"
                        disabled={isOptedOut}
                        onClick={() => handleSetChatSendLang(activeContact.id, 'en')}
                        className={`px-2 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                          activeSendLang === 'en'
                            ? 'border-[#3390EC] bg-[#3390EC]/15 text-[#3390EC] font-semibold'
                            : 'border-neutral-200 dark:border-[#2B394A] bg-white dark:bg-[#1E2C3A] text-neutral-600 dark:text-neutral-300 hover:border-[#3390EC]/40'
                        }`}
                      >
                        English
                      </button>
                      <button
                        type="button"
                        disabled={isOptedOut}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={() => setSendLangPickerOpen((v) => !v)}
                        className="px-2 py-0.5 rounded text-[10px] font-medium border border-neutral-200 dark:border-[#2B394A] bg-white dark:bg-[#1E2C3A] text-neutral-600 dark:text-neutral-300 hover:border-[#3390EC]/40"
                      >
                        +249
                      </button>
                    </div>
                  </div>

                  {/* Reply Preview Strip */}
                  {replyingTo && (
                    <div className="px-4 py-2 border-b border-neutral-100 dark:border-[#0E1621] flex items-center justify-between gap-3 bg-neutral-50/70 dark:bg-[#1E2C3A]">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Reply className="w-4 h-4 text-[#3390EC] flex-shrink-0" />
                        <div className="min-w-0 pl-2 border-l-2 border-[#3390EC]">
                          <div className="text-[11px] font-semibold text-[#3390EC] truncate">
                            Reply to {replyingTo.senderName}
                          </div>
                          <div className="text-xs text-neutral-600 dark:text-neutral-300 truncate">
                            {replyingTo.text}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setReplyingTo(null)}
                        className="text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  {/* Attachment Preview Strip */}
                  {pendingAttachment && (
                    <div className="px-4 py-2 border-b border-neutral-100 dark:border-[#0E1621] flex items-center justify-between gap-3 bg-sky-50/60 dark:bg-[#1E2C3A]">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {(pendingAttachment.type === 'photo' ||
                          pendingAttachment.type === 'gif' ||
                          pendingAttachment.type === 'sticker') &&
                        pendingAttachment.url &&
                        !isVideoMedia(pendingAttachment.url, pendingAttachment.mimeType) ? (
                          <button
                            type="button"
                            onClick={() =>
                              openImagePreview({
                                url: pendingAttachment.url!,
                                name: pendingAttachment.name,
                                size: pendingAttachment.size,
                                senderName: currentUser.name,
                                caption: chatInputText || undefined,
                              })
                            }
                            title="Preview media"
                            className="relative group rounded-lg overflow-hidden cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3390EC]"
                          >
                            <img
                              src={pendingAttachment.url}
                              alt={pendingAttachment.name}
                              referrerPolicy="no-referrer"
                              className={`w-10 h-10 rounded-lg ${pendingAttachment.type === 'sticker' ? 'object-contain bg-transparent' : 'object-cover'}`}
                            />
                            <span className="absolute inset-0 bg-black/0 group-hover:bg-black/35 transition-colors flex items-center justify-center">
                              <ZoomIn className="w-3.5 h-3.5 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                            </span>
                          </button>
                        ) : pendingAttachment.type === 'video' ||
                          isVideoMedia(pendingAttachment.url, pendingAttachment.mimeType) ? (
                          <div className="w-10 h-10 rounded-lg bg-purple-600 text-white flex items-center justify-center">
                            <Film className="w-4 h-4" />
                          </div>
                        ) : pendingAttachment.type === 'audio' || pendingAttachment.type === 'voice' ? (
                          <div className="w-10 h-10 rounded-lg bg-indigo-500 text-white flex items-center justify-center">
                            <Music className="w-4 h-4" />
                          </div>
                        ) : (
                          <div className="w-9 h-9 rounded-lg bg-[#3390EC] text-white flex items-center justify-center">
                            <FileText className="w-4 h-4" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-neutral-900 dark:text-white truncate">
                            {pendingAttachment.name}
                          </div>
                          <div className="text-[10px] text-neutral-500 uppercase">
                            {pendingAttachment.type}
                            {pendingAttachment.size ? ` · ${pendingAttachment.size}` : ''}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPendingAttachment(null)}
                        className="text-neutral-400 hover:text-red-500"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  {sendFeedbackBanner && (
                    <div
                      className={`px-4 py-1.5 border-b flex items-center justify-between gap-2 text-[11px] ${
                        sendFeedbackBanner.type === 'error'
                          ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900/50 text-rose-800 dark:text-rose-200'
                          : 'bg-amber-50 dark:bg-amber-950/35 border-amber-200 dark:border-amber-900/50 text-amber-800 dark:text-amber-200'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{sendFeedbackBanner.text}</span>
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {/microphone|mic\b/i.test(sendFeedbackBanner.text) && (
                          <button
                            type="button"
                            onClick={() => {
                              setSendFeedbackBanner(null);
                              audioInputRef.current?.click();
                            }}
                            className="px-2 py-0.5 rounded bg-amber-600/20 hover:bg-amber-600/30 text-[10px] font-semibold whitespace-nowrap"
                          >
                            Upload Audio
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSendFeedbackBanner(null)}
                          className="opacity-70 hover:opacity-100 shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Translated Reply Preview Strip */}
                  {translatedReplyPreview && (
                    <div
                      data-no-translate="true"
                      className="px-4 py-2 border-b border-neutral-100 dark:border-[#0E1621] flex items-center justify-between gap-3 bg-emerald-50/70 dark:bg-[#1B2B2B]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                          <Languages className="w-3 h-3" />
                          <span>
                            {getLanguageByCode(translatedReplyPreview.targetLang).name} Draft Preview
                          </span>
                        </div>
                        <div
                          dir={
                            getLanguageByCode(translatedReplyPreview.targetLang).rtl ? 'rtl' : 'ltr'
                          }
                          className="text-xs text-neutral-800 dark:text-neutral-100 mt-0.5 whitespace-pre-wrap break-words"
                        >
                          {translatedReplyPreview.text}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setChatInputText(translatedReplyPreview.text);
                            setTranslatedReplyPreview(null);
                            textareaRef.current?.focus();
                          }}
                          className="text-[11px] px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                        >
                          Apply
                        </button>
                        <button
                          type="button"
                          onClick={() => setTranslatedReplyPreview(null)}
                          className="text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 p-1"
                          title="Dismiss preview"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Formatting & Google Translate Mini Bar */}
                  {formatBarOpen && (
                    <div className="px-4 py-1.5 border-b border-neutral-100 dark:border-[#0E1621] flex flex-wrap items-center justify-between gap-2 bg-neutral-50 dark:bg-[#1E2C3A] text-xs">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => applyFormat('**')}
                          className="p-1.5 rounded hover:bg-neutral-200 dark:hover:bg-[#242F3D] text-neutral-700 dark:text-neutral-200"
                          title="Bold (**text**)"
                        >
                          <Bold className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => applyFormat('__')}
                          className="p-1.5 rounded hover:bg-neutral-200 dark:hover:bg-[#242F3D] text-neutral-700 dark:text-neutral-200"
                          title="Italic (__text__)"
                        >
                          <Italic className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => applyFormat('`')}
                          className="p-1.5 rounded hover:bg-neutral-200 dark:hover:bg-[#242F3D] text-neutral-700 dark:text-neutral-200"
                          title="Monospace (`code`)"
                        >
                          <Code className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5 relative">
                        <Languages className="w-3.5 h-3.5 text-[#3390EC]" />
                        <button
                          type="button"
                          onClick={() => handleTranslateReplyBeforeSend('en')}
                          disabled={!chatInputText.trim() || replyTranslating || isOptedOut}
                          className="text-[11px] font-medium px-2 py-0.5 rounded bg-white dark:bg-[#242F3D] border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 disabled:opacity-40"
                        >
                          {replyTranslating ? '...' : '→ EN'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTranslateReplyBeforeSend('bn')}
                          disabled={!chatInputText.trim() || replyTranslating || isOptedOut}
                          className="text-[11px] font-medium px-2 py-0.5 rounded bg-white dark:bg-[#242F3D] border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 disabled:opacity-40"
                        >
                          {replyTranslating ? '...' : '→ BN'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setComposerLangPickerOpen((v) => !v)}
                          disabled={!chatInputText.trim() || replyTranslating || isOptedOut}
                          className="inline-flex items-center gap-0.5 text-[11px] font-medium px-2 py-0.5 rounded bg-white dark:bg-[#242F3D] border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 disabled:opacity-40"
                        >
                          <span>Any</span>
                          <ChevronDown className="w-3 h-3" />
                        </button>
                        {composerLangPickerOpen && (
                          <div className="absolute bottom-full right-0 mb-2 z-40">
                            <ChatLanguagePicker
                              activeCode={translatedReplyPreview?.targetLang}
                              align="right"
                              title="Translate Reply To"
                              onSelect={(code) => handleTranslateReplyBeforeSend(code)}
                              onClose={() => setComposerLangPickerOpen(false)}
                            />
                          </div>
                        )}
                        {translatedReplyPreview && (
                          <button
                            type="button"
                            onClick={() => {
                              setChatInputText(translatedReplyPreview.text);
                              setTranslatedReplyPreview(null);
                            }}
                            className="text-[11px] px-2 py-0.5 rounded bg-emerald-600 text-white font-semibold"
                          >
                            Apply
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Telegram Emoji & Stickers Popover */}
                  {emojiOpen && (
                    <div className="absolute bottom-16 left-3 w-80 max-w-[calc(100vw-2rem)] bg-white dark:bg-[#17212B] border border-neutral-200 dark:border-[#0E1621] rounded-2xl shadow-2xl overflow-hidden z-30">
                      <div className="p-2 border-b border-neutral-100 dark:border-[#0E1621] flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1 text-xs font-semibold">
                          <button
                            type="button"
                            onClick={() => setEmojiPanelTab('emoji')}
                            className={`px-2.5 py-1 rounded-lg ${
                              emojiPanelTab === 'emoji'
                                ? 'bg-[#3390EC] text-white'
                                : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-[#242F3D]'
                            }`}
                          >
                            Emoji
                          </button>
                          <button
                            type="button"
                            onClick={() => setEmojiPanelTab('templates')}
                            className={`px-2.5 py-1 rounded-lg ${
                              emojiPanelTab === 'templates'
                                ? 'bg-[#3390EC] text-white'
                                : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-[#242F3D]'
                            }`}
                          >
                            Quick Replies
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => setEmojiOpen(false)}
                          className="text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 p-1"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      {emojiPanelTab === 'emoji' ? (
                        <>
                          <div className="px-2.5 pt-2">
                            <input
                              type="text"
                              value={emojiSearch}
                              onChange={(e) => setEmojiSearch(e.target.value)}
                              placeholder="Filter emojis..."
                              className="w-full px-2.5 py-1 text-xs rounded-lg bg-neutral-100 dark:bg-[#242F3D] text-neutral-900 dark:text-white focus:outline-none"
                            />
                          </div>
                          {!emojiSearch && (
                            <div className="flex items-center gap-1 px-2.5 pt-2 overflow-x-auto text-[11px]">
                              {EMOJI_CATEGORIES.map((cat) => (
                                <button
                                  key={cat.id}
                                  type="button"
                                  onClick={() => setEmojiCategory(cat.id)}
                                  className={`px-2 py-0.5 rounded whitespace-nowrap ${
                                    emojiCategory === cat.id
                                      ? 'bg-sky-500/15 text-[#3390EC] font-semibold'
                                      : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                                  }`}
                                >
                                  {cat.label}
                                </button>
                              ))}
                            </div>
                          )}
                          <div className="p-2.5 grid grid-cols-8 gap-1 max-h-52 overflow-y-auto">
                            {activeEmojiList.map((emoji, idx) => (
                              <button
                                key={`${emoji}-${idx}`}
                                type="button"
                                onClick={() => insertAtCursor(emoji)}
                                className="h-8 w-8 rounded-lg hover:bg-neutral-100 dark:hover:bg-[#242F3D] flex items-center justify-center text-lg transition-transform hover:scale-110"
                              >
                                {emoji}
                              </button>
                            ))}
                          </div>
                        </>
                      ) : (
                        <div className="p-2 max-h-60 overflow-y-auto divide-y divide-neutral-100 dark:divide-[#0E1621]">
                          {cannedReplies.map((item) => (
                            <button
                              key={item.cmd}
                              type="button"
                              onClick={() => {
                                setChatInputText(item.text);
                                setEmojiOpen(false);
                                textareaRef.current?.focus();
                              }}
                              className="w-full text-left p-2 hover:bg-neutral-50 dark:hover:bg-[#242F3D] rounded-lg"
                            >
                              <div className="text-[11px] font-semibold text-[#3390EC]">
                                {item.cmd} · {item.label}
                              </div>
                              <div className="text-[11px] text-neutral-600 dark:text-neutral-300 line-clamp-2 mt-0.5">
                                {item.text}
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Telegram / Omnichannel Attachment Popover */}
                  {attachMenuOpen && (
                    <div className="absolute bottom-16 right-12 w-56 bg-white dark:bg-[#17212B] border border-neutral-200 dark:border-[#0E1621] rounded-xl shadow-xl py-1.5 z-30 text-xs">
                      <button
                        type="button"
                        onClick={() => photoInputRef.current?.click()}
                        className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-neutral-100 dark:hover:bg-[#242F3D] text-neutral-800 dark:text-neutral-100"
                      >
                        <ImageIcon className="w-4 h-4 text-sky-500" />
                        <span>Photo / Picture</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => videoInputRef.current?.click()}
                        className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-neutral-100 dark:hover:bg-[#242F3D] text-neutral-800 dark:text-neutral-100"
                      >
                        <Film className="w-4 h-4 text-purple-500" />
                        <span>Video Clip (MP4 / WebM)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => audioInputRef.current?.click()}
                        className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-neutral-100 dark:hover:bg-[#242F3D] text-neutral-800 dark:text-neutral-100"
                      >
                        <Music className="w-4 h-4 text-indigo-500" />
                        <span>Audio File (MP3 / OGG)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => gifInputRef.current?.click()}
                        className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-neutral-100 dark:hover:bg-[#242F3D] text-neutral-800 dark:text-neutral-100"
                      >
                        <Sparkles className="w-4 h-4 text-fuchsia-500" />
                        <span>GIF Animation</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => stickerInputRef.current?.click()}
                        className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-neutral-100 dark:hover:bg-[#242F3D] text-neutral-800 dark:text-neutral-100"
                      >
                        <Sticker className="w-4 h-4 text-pink-500" />
                        <span>Sticker (WebP / PNG)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => docInputRef.current?.click()}
                        className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-neutral-100 dark:hover:bg-[#242F3D] text-neutral-800 dark:text-neutral-100"
                      >
                        <FileText className="w-4 h-4 text-emerald-500" />
                        <span>Document / File</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const order = activeContact.customFields?.Order_Number || 'ORD-9042';
                          const tier = activeContact.customFields?.Customer_Tier || 'Priority';
                          setChatInputText(
                            `📦 **Order Summary**\nCustomer: ${activeContact.name}\nOrder ID: \`${order}\`\nTier: ${tier}`
                          );
                          setAttachMenuOpen(false);
                          textareaRef.current?.focus();
                        }}
                        className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-neutral-100 dark:hover:bg-[#242F3D] text-neutral-800 dark:text-neutral-100"
                      >
                        <Package className="w-4 h-4 text-amber-500" />
                        <span>Insert Order Card</span>
                      </button>
                    </div>
                  )}

                  {/* Slash Commands Popover */}
                  {slashMenuOpen && (
                    <div className="absolute bottom-16 left-4 right-4 max-w-md bg-white dark:bg-[#17212B] border border-neutral-200 dark:border-[#0E1621] rounded-xl shadow-xl py-1.5 z-30 text-xs">
                      <div className="px-3 py-1 text-[10px] font-semibold uppercase text-neutral-400">
                        Telegram Quick Commands
                      </div>
                      {cannedReplies.map((item) => (
                        <button
                          key={item.cmd}
                          type="button"
                          onClick={() => {
                            setChatInputText(item.text);
                            setSlashMenuOpen(false);
                            textareaRef.current?.focus();
                          }}
                          className="w-full px-3 py-2 text-left hover:bg-neutral-100 dark:hover:bg-[#242F3D] flex items-center justify-between gap-2"
                        >
                          <span className="font-mono text-[#3390EC] font-semibold">{item.cmd}</span>
                          <span className="text-neutral-500 dark:text-neutral-300 truncate">{item.text}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Input Row */}
                  {isRecordingVoice ? (
                    <div className="px-4 py-3 flex items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={cancelVoiceRecording}
                        className="p-2 rounded-full text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                        title="Discard recording"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                      <div className="flex items-center gap-2 text-xs font-medium text-neutral-800 dark:text-neutral-100 tabular-nums">
                        <span className="w-2.5 h-2.5 rounded-full bg-red-500" />
                        <span>
                          Recording voice note... {Math.floor(voiceSeconds / 60)}:
                          {String(voiceSeconds % 60).padStart(2, '0')}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={handleSendVoiceNote}
                        className="w-9 h-9 rounded-full bg-[#3390EC] hover:bg-sky-500 text-white flex items-center justify-center shadow-sm"
                        title="Send voice note"
                      >
                        <Send className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="px-2.5 py-2 flex items-end gap-1.5">
                      <button
                        type="button"
                        disabled={isOptedOut}
                        onClick={() => {
                          setEmojiOpen((v) => !v);
                          setAttachMenuOpen(false);
                        }}
                        className={`p-2 rounded-full transition-colors disabled:opacity-40 ${
                          emojiOpen
                            ? 'text-[#3390EC] bg-sky-500/10'
                            : 'text-neutral-500 hover:text-[#3390EC] hover:bg-neutral-100 dark:hover:bg-[#242F3D]'
                        }`}
                        title="Emoji & Quick Replies"
                      >
                        <Smile className="w-5 h-5" />
                      </button>

                      <button
                        type="button"
                        disabled={isOptedOut}
                        onClick={() => setSlashMenuOpen((v) => !v)}
                        className={`p-2 rounded-full transition-colors disabled:opacity-40 ${
                          slashMenuOpen
                            ? 'text-[#3390EC] bg-sky-500/10'
                            : 'text-neutral-500 hover:text-[#3390EC] hover:bg-neutral-100 dark:hover:bg-[#242F3D]'
                        }`}
                        title="Slash Quick Commands (/)"
                      >
                        <Slash className="w-4 h-4" />
                      </button>

                      <textarea
                        ref={textareaRef}
                        rows={1}
                        disabled={isOptedOut}
                        value={chatInputText}
                        onChange={(e) => handleInputChange(e.target.value)}
                        onKeyDown={handleKeyDown}
                        placeholder={
                          isOptedOut
                            ? 'Outbound replies disabled (Contact Opted Out)'
                            : activeSendLang
                            ? `Write reply for ${activeContact.name} (auto-sends in ${getLanguageByCode(activeSendLang).name})...`
                            : 'Write an immediate reply... (Enter = Send, Shift+Enter = New Line)'
                        }
                        className="flex-1 max-h-32 py-2 px-2 text-[13px] bg-transparent text-neutral-900 dark:text-white placeholder-neutral-400 resize-none focus:outline-none disabled:opacity-50"
                      />

                      <button
                        type="button"
                        disabled={isOptedOut}
                        onClick={() => setFormatBarOpen((v) => !v)}
                        className={`px-2 py-1.5 rounded-lg text-xs font-bold transition-colors disabled:opacity-40 ${
                          formatBarOpen
                            ? 'text-[#3390EC] bg-sky-500/10'
                            : 'text-neutral-500 hover:text-[#3390EC] hover:bg-neutral-100 dark:hover:bg-[#242F3D]'
                        }`}
                        title="Formatting & Google Translate"
                      >
                        Aa
                      </button>

                      <button
                        type="button"
                        disabled={isOptedOut}
                        onClick={() => {
                          setAttachMenuOpen((v) => !v);
                          setEmojiOpen(false);
                        }}
                        className={`p-2 rounded-full transition-colors disabled:opacity-40 ${
                          attachMenuOpen
                            ? 'text-[#3390EC] bg-sky-500/10'
                            : 'text-neutral-500 hover:text-[#3390EC] hover:bg-neutral-100 dark:hover:bg-[#242F3D]'
                        }`}
                        title="Attach Photo, File or Order Card"
                      >
                        <Paperclip className="w-5 h-5" />
                      </button>

                      {chatInputText.trim() || pendingAttachment ? (
                        <button
                          type="button"
                          disabled={isOptedOut || isSendingTranslated}
                          onClick={triggerSend}
                          className="w-9 h-9 rounded-full bg-[#3390EC] hover:bg-sky-500 text-white flex items-center justify-center flex-shrink-0 transition-transform active:scale-95 disabled:opacity-60"
                          title={
                            activeSendLang
                              ? `Translate to ${getLanguageByCode(activeSendLang).name} & Send (Enter)`
                              : 'Send (Enter)'
                          }
                        >
                          {isSendingTranslated ? (
                            <RefreshCw className="w-4 h-4 animate-spin" />
                          ) : (
                            <Send className="w-4 h-4" />
                          )}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isOptedOut}
                          onClick={() => void startVoiceRecording()}
                          className="w-9 h-9 rounded-full text-neutral-500 hover:text-[#3390EC] hover:bg-neutral-100 dark:hover:bg-[#242F3D] flex items-center justify-center flex-shrink-0 disabled:opacity-40"
                          title="Record Voice Note"
                        >
                          <Mic className="w-5 h-5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-neutral-500 dark:text-neutral-400 text-xs p-6 text-center gap-2">
                {showArchived ? (
                  <>
                    <Archive className="w-8 h-8 mb-1 stroke-1 text-neutral-400" />
                    <p>
                      No archived conversations yet. Archive inactive threads to keep your inbox organized.
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowArchived(false)}
                      className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#3390EC] text-white text-xs font-medium hover:bg-sky-500 transition-colors"
                    >
                      <ArchiveRestore className="w-3.5 h-3.5" />
                      <span>Return to Active Inbox</span>
                    </button>
                  </>
                ) : (
                  <>
                    <Globe2 className="w-8 h-8 mb-1 stroke-1" />
                    <p>
                      {isModerator || isViewer
                        ? 'Select a conversation or start a new Live Chat to begin replying.'
                        : 'Select a Telepluse conversation to start chatting.'}
                    </p>
                  </>
                )}
              </div>
            )}
          </div>

          {/* TELEGRAM RIGHT CONTACT PROFILE DRAWER */}
          {profileOpen && activeContact && (
            <div className="hidden md:flex w-72 border-l border-neutral-200 dark:border-[#0E1621] bg-white dark:bg-[#17212B] flex-col h-full min-h-0 overflow-y-auto">
              <div className="p-4 border-b border-neutral-100 dark:border-[#0E1621] flex items-center justify-between">
                <span className="text-xs font-bold text-neutral-900 dark:text-white">User Info</span>
                <button
                  type="button"
                  onClick={() => setProfileOpen(false)}
                  className="text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 flex flex-col items-center text-center border-b border-neutral-100 dark:border-[#0E1621]">
                <ContactAvatar
                  id={activeContact.id}
                  name={activeContact.name}
                  avatarUrl={activeContact.avatarUrl}
                  size="xl"
                  className="mb-3"
                />
                <div className="text-sm font-bold text-neutral-900 dark:text-white">
                  {activeContact.name}
                </div>
                <div className="mt-1.5">
                  <ContactPlatformStatus
                    platform={activeContact.platform || 'telegram'}
                    isActive={isContactChannelActive(activeContact)}
                    size="md"
                    showLabel
                  />
                </div>
                <div className="text-xs text-neutral-500 font-mono mt-1">{activeContact.phoneNumber}</div>
                {activeContact.telegramUsername && (
                  <div className="text-xs text-[#3390EC] font-mono mt-0.5">
                    @{activeContact.telegramUsername}
                  </div>
                )}
              </div>

              <div className="p-4 space-y-3 text-xs">
                <UserInfoIdentityCard
                  contact={activeContact}
                  ipLookupInput={ipLookupInput}
                  lookingUpIdentity={lookingUpIdentity}
                  identityLookupNote={identityLookupNote}
                  onIpLookupInputChange={setIpLookupInput}
                  onLookupIdentity={() => void handleLookupIdentity()}
                />

                <div>
                  <div className="text-[10px] text-neutral-400 uppercase">Channel / Thread</div>
                  <div className="font-medium text-neutral-900 dark:text-neutral-100 mt-0.5 flex items-center justify-between gap-2">
                    <span>
                      {activeContact.platform && activeContact.platform !== 'telegram'
                        ? `${getPlatformMeta(activeContact.platform).name}${
                            activeContact.platformConnectionLabel
                              ? ` · ${activeContact.platformConnectionLabel}`
                              : ''
                          }`
                        : isViewer
                        ? 'Telegram'
                        : initiatingSession?.label || 'Userbot #1'}
                    </span>
                    {canAssignContacts && onUpdateContact && (
                      <button
                        type="button"
                        onClick={() => {
                          const next = isContactChannelActive(activeContact) ? 'inactive' : 'active';
                          onUpdateContact(activeContact.id, {
                            channelStatus: next,
                            telegramStatus: next,
                          });
                        }}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          isContactChannelActive(activeContact)
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-red-500/15 text-red-600 dark:text-red-400'
                        }`}
                      >
                        {isContactChannelActive(activeContact) ? 'Active' : 'Inactive'}
                      </button>
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-neutral-400 uppercase">Consent Status</div>
                  <div
                    className={`font-semibold mt-0.5 ${
                      isOptedOut ? 'text-red-500' : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {activeContact.optInStatus}
                  </div>
                </div>
                {activeContact.company && (
                  <div>
                    <div className="text-[10px] text-neutral-400 uppercase">Company</div>
                    <div className="text-neutral-800 dark:text-neutral-200 mt-0.5">
                      {activeContact.company}
                    </div>
                  </div>
                )}
                {activeContact.customFields && Object.keys(activeContact.customFields).length > 0 && (
                  <div className="pt-2 border-t border-neutral-100 dark:border-[#0E1621] space-y-2">
                    <div className="text-[10px] text-neutral-400 uppercase">Custom CSV Fields</div>
                    {Object.entries(activeContact.customFields).map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-2">
                        <span className="text-neutral-500">{k}</span>
                        <span className="font-mono text-neutral-900 dark:text-neutral-100">{v}</span>
                      </div>
                    ))}
                  </div>
                )}
                {onDeleteChatThread && (
                  <div className="pt-3 border-t border-neutral-100 dark:border-[#0E1621]">
                    <button
                      type="button"
                      onClick={() => setDeleteThreadModal({ contact: activeContact, deleteContact: false })}
                      className="w-full py-2 px-3 rounded-lg text-[11px] font-semibold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 hover:bg-red-100 dark:hover:bg-red-950/50 border border-red-200/70 dark:border-red-900/40 inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete This Chat</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
          </div>
        </div>
      </div>
      )}

      {/* TELEGRAM FULL-SIZE IMAGE PREVIEW MODAL */}
      {previewImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={previewImage.name || 'Image Preview'}
          onClick={() => setPreviewImage(null)}
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex flex-col justify-between select-none"
        >
          {/* Top Modal Bar */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex items-center justify-between gap-4 px-4 sm:px-6 py-3 bg-gradient-to-b from-black/80 to-transparent text-white"
          >
            <div className="min-w-0">
              <div className="text-sm font-semibold truncate">
                {previewImage.senderName || previewImage.name}
              </div>
              <div className="flex items-center gap-2 text-xs text-white/70 truncate">
                <span className="truncate max-w-[220px] sm:max-w-xs">{previewImage.name}</span>
                {previewImage.size && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{previewImage.size}</span>
                  </>
                )}
                {previewImage.timestamp && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{previewImage.timestamp.slice(0, 5)}</span>
                  </>
                )}
                {currentPreviewIndex >= 0 && threadPhotos.length > 1 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums text-sky-300">
                      {currentPreviewIndex + 1} / {threadPhotos.length}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-shrink-0">
              <button
                type="button"
                onClick={() => setPreviewZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                disabled={previewZoom <= 0.5}
                className="p-2 rounded-lg text-white/85 hover:text-white hover:bg-white/10 disabled:opacity-35 transition-colors"
                title="Zoom out (-)"
                aria-label="Zoom out"
              >
                <ZoomOut className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => setPreviewZoom(1)}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium tabular-nums text-white/85 hover:text-white hover:bg-white/10 transition-colors"
                title="Reset zoom (100%)"
              >
                {Math.round(previewZoom * 100)}%
              </button>

              <button
                type="button"
                onClick={() => setPreviewZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                disabled={previewZoom >= 3}
                className="p-2 rounded-lg text-white/85 hover:text-white hover:bg-white/10 disabled:opacity-35 transition-colors"
                title="Zoom in (+)"
                aria-label="Zoom in"
              >
                <ZoomIn className="w-4 h-4" />
              </button>

              {previewZoom !== 1 && (
                <button
                  type="button"
                  onClick={() => setPreviewZoom(1)}
                  className="p-2 rounded-lg text-white/85 hover:text-white hover:bg-white/10 transition-colors"
                  title="Reset zoom"
                  aria-label="Reset zoom"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              )}

              <a
                href={previewImage.url}
                download={previewImage.name || 'telegram-image'}
                className="p-2 rounded-lg text-white/85 hover:text-white hover:bg-white/10 transition-colors"
                title="Download image"
                aria-label="Download"
              >
                <Download className="w-4 h-4" />
              </a>

              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="p-2 rounded-lg text-white/85 hover:text-white hover:bg-white/15 transition-colors ml-1"
                title="Close (Esc)"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Center Image Stage */}
          <div className="relative flex-1 flex items-center justify-center px-4 sm:px-14 py-2 overflow-auto">
            {currentPreviewIndex >= 0 && threadPhotos.length > 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  navigatePreviewPhoto(-1);
                }}
                className="absolute left-3 sm:left-5 z-10 w-10 h-10 rounded-full bg-black/55 hover:bg-black/80 text-white flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3390EC]"
                title="Previous image (←)"
                aria-label="Previous image"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            <div
              onClick={(e) => e.stopPropagation()}
              className="flex items-center justify-center max-w-full max-h-full"
            >
              {previewLoadError ? (
                <div className="flex flex-col items-center justify-center gap-3 px-8 py-10 rounded-2xl bg-neutral-900 border border-white/10 text-white/80">
                  <ImageIcon className="w-10 h-10 text-[#3390EC]" />
                  <div className="text-sm font-medium">{previewImage.name}</div>
                  <div className="text-xs text-white/55">
                    Unable to load full-size image.
                  </div>
                </div>
              ) : (
                <img
                  src={previewImage.url}
                  alt={previewImage.name}
                  referrerPolicy="no-referrer"
                  onError={() => setPreviewLoadError(true)}
                  onClick={() => setPreviewZoom((z) => (z === 1 ? 1.75 : 1))}
                  style={{ transform: `scale(${previewZoom})` }}
                  className={`max-w-[90vw] max-h-[76vh] object-contain rounded-lg shadow-2xl transition-transform duration-200 ${
                    previewZoom > 1 ? 'cursor-zoom-out' : 'cursor-zoom-in'
                  }`}
                />
              )}
            </div>

            {currentPreviewIndex >= 0 && threadPhotos.length > 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  navigatePreviewPhoto(1);
                }}
                className="absolute right-3 sm:right-5 z-10 w-10 h-10 rounded-full bg-black/55 hover:bg-black/80 text-white flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3390EC]"
                title="Next image (→)"
                aria-label="Next image"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>

          {/* Bottom Caption & Thread Photo Strip */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="px-4 sm:px-6 py-3 bg-gradient-to-t from-black/85 via-black/50 to-transparent flex flex-col items-center gap-2.5"
          >
            {previewImage.caption && (
              <p className="max-w-2xl text-center text-[13px] leading-relaxed text-white/95 line-clamp-3">
                {previewImage.caption}
              </p>
            )}

            {currentPreviewIndex >= 0 && threadPhotos.length > 1 && (
              <div className="flex items-center gap-2 overflow-x-auto max-w-full py-1">
                {threadPhotos.map((photo, idx) => (
                  <button
                    key={photo.messageId}
                    type="button"
                    onClick={() => openImagePreview(photo)}
                    className={`w-11 h-11 rounded-lg overflow-hidden flex-shrink-0 transition-transform ${
                      idx === currentPreviewIndex
                        ? 'ring-2 ring-[#3390EC] scale-105 opacity-100'
                        : 'opacity-55 hover:opacity-90'
                    }`}
                    title={photo.name}
                  >
                    <img
                      src={photo.url}
                      alt={photo.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      {/* ==================== QUICK DIAL: CHAT ANY PHONE NUMBER MODAL ==================== */}
      {isNewPhoneChatOpen && onStartPhoneChat && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !startingPhoneChat && setIsNewPhoneChatOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-neutral-200 dark:border-[#242F3D] bg-white dark:bg-[#17212B] p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                  <PhoneCall className="w-4 h-4 text-[#3390EC]" />
                  <span>Start Real-Time Chat with Any Number</span>
                </h3>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                  Enter any phone number, E.164 number, @username, or platform ID (Messenger / Instagram / TikTok / Snapchat / WhatsApp) to open a live two-way thread.
                </p>
              </div>
              <button
                type="button"
                disabled={startingPhoneChat}
                onClick={() => setIsNewPhoneChatOpen(false)}
                className="p-1 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {newPhoneError && (
              <div className="p-2.5 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
                {newPhoneError}
              </div>
            )}

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setNewPhoneError(null);
                const cleanTarget = newPhoneTarget.trim();
                if (!cleanTarget) {
                  setNewPhoneError('Enter a phone number or @username.');
                  return;
                }
                setStartingPhoneChat(true);
                try {
                  const res = await onStartPhoneChat({
                    target: cleanTarget,
                    name: newPhoneName.trim() || undefined,
                    defaultCountryCode: newPhoneDialCode || undefined,
                    sessionId: newPhoneSessionId || undefined,
                    platform: newPhonePlatform,
                  });
                  if (res.ok && res.contact) {
                    setShowArchived(false);
                    setActiveContactId(res.contact.id);
                    onSelectContact?.(res.contact.id);
                    setIsNewPhoneChatOpen(false);
                    setNewPhoneTarget('');
                    setNewPhoneName('');
                    setTimeout(() => textareaRef.current?.focus(), 60);
                  } else {
                    setNewPhoneError(res.error || 'Could not start chat for this number.');
                  }
                } finally {
                  setStartingPhoneChat(false);
                }
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Default Country Dial Code (for local numbers without +)
                </label>
                <select
                  value={newPhoneDialCode}
                  onChange={(e) => {
                    setNewPhoneDialCode(e.target.value);
                    saveDefaultCountryCode(e.target.value);
                  }}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-[#242F3D] bg-neutral-50 dark:bg-[#0E1621] text-neutral-900 dark:text-white font-mono"
                >
                  <option value="">International (+ / 00)</option>
                  {COUNTRY_DIAL_CODES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Phone Number or @Username
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={newPhoneTarget}
                  onChange={(e) => setNewPhoneTarget(e.target.value)}
                  placeholder="01712345678, +8801712345678, or @username"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-neutral-200 dark:border-[#242F3D] bg-neutral-50 dark:bg-[#0E1621] text-neutral-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[#3390EC]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Display Name (Optional)
                </label>
                <input
                  type="text"
                  value={newPhoneName}
                  onChange={(e) => setNewPhoneName(e.target.value)}
                  placeholder="Customer name"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-[#242F3D] bg-neutral-50 dark:bg-[#0E1621] text-neutral-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[#3390EC]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Messaging Platform
                </label>
                <select
                  value={newPhonePlatform}
                  onChange={(e) => setNewPhonePlatform(e.target.value as MessagingPlatform)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-[#242F3D] bg-neutral-50 dark:bg-[#0E1621] text-neutral-900 dark:text-white font-medium"
                >
                  <option value="telegram">Telegram</option>
                  {OMNICHANNEL_PLATFORMS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {newPhonePlatform === 'telegram' && (
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                    Sending Telegram Account (Optional)
                  </label>
                  <select
                    value={newPhoneSessionId}
                    onChange={(e) => setNewPhoneSessionId(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-[#242F3D] bg-neutral-50 dark:bg-[#0E1621] text-neutral-900 dark:text-white"
                  >
                    <option value="">Auto-select healthy active Telegram account</option>
                    {userbotSessions
                      .filter((s) => s.isConnected && s.healthStatus === 'active')
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.label} ({s.phone})
                        </option>
                      ))}
                  </select>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-[#242F3D]">
                <button
                  type="button"
                  disabled={startingPhoneChat}
                  onClick={() => setIsNewPhoneChatOpen(false)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-[#242F3D]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={startingPhoneChat || !newPhoneTarget.trim()}
                  className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#3390EC] hover:bg-[#2481dc] disabled:opacity-50 text-white inline-flex items-center gap-1.5 shadow-sm"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{startingPhoneChat ? 'Opening Thread...' : 'Open Live Chat'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DELETE CHAT CONFIRMATION MODAL */}
      {deleteThreadModal && (
        <DeleteThreadModal
          contact={deleteThreadModal.contact}
          deleteContact={deleteThreadModal.deleteContact}
          deleting={deletingThread}
          onToggleDeleteContact={(checked) =>
            setDeleteThreadModal((prev) =>
              prev ? { ...prev, deleteContact: checked } : prev
            )
          }
          onCancel={() => setDeleteThreadModal(null)}
          onConfirm={() => void handleConfirmDeleteThread()}
        />
      )}
    </div>
  );
};
