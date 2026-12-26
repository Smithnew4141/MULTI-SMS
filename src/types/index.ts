export type UserRole = 'super_admin' | 'admin' | 'editor' | 'moderator' | 'member';

export type UserAccountStatus = 'approved' | 'suspended';

export interface UserPermissions {
  chatHistory?: boolean;
}

export interface UserAccount {
  id: string;
  username: string;
  name: string;
  email: string;
  role: UserRole;
  status?: UserAccountStatus;
  isOnline?: boolean;
  lastActiveAt?: string;
  googleLinked?: boolean;
  googleEmail?: string;
  avatar: string;
  department: string;
  assignedPort: number;
  permissions?: UserPermissions;
  assignedPlatforms?: MessagingPlatform[];
  createdAt?: string;
  approvedAt?: string;
  approvedBy?: string;
}

export type SignupPlatform =
  | 'telegram'
  | 'whatsapp'
  | 'viber'
  | 'facebook'
  | 'tiktok'
  | 'gmail'
  | 'snapchat'
  | 'instagram';

export interface AdminTelegramContactConfig {
  handle: string;
  url: string;
  label: string;
  updatedAt?: string;
}

export interface PublicAuthConfig {
  adminPasswordConfigured: boolean;
  googleAdminConfigured: boolean;
  telegramBotUsername?: string | null;
  adminTelegramContact: AdminTelegramContactConfig;
}

export interface OptInLead {
  id: string;
  platform: SignupPlatform | 'web' | 'manual';
  name: string;
  email?: string;
  phoneNumber?: string;
  handle?: string;
  telegramChatId?: string;
  telegramUsername?: string;
  telegramVerified?: boolean;
  optInStatus: 'explicit_opt_in' | 'pending_verification' | 'opted_out';
  approvalStatus: 'pending' | 'approved' | 'rejected';
  signupRequestId?: string;
  contactId?: string;
  source: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatHistoryRecord {
  id: string;
  contactId: string;
  contactName: string;
  contactPhone: string;
  contactEmail?: string;
  platform: MessagingPlatform;
  sender: 'contact' | 'agent' | 'bot';
  senderName: string;
  text: string;
  timestamp: string;
  status: string;
  sessionLabel?: string;
  connectionLabel?: string;
  assignedModeratorId?: string;
  assignedModeratorName?: string;
}

export interface SignupRequest {
  id: string;
  username: string;
  name: string;
  email: string;
  requestedRole: 'editor' | 'moderator' | 'member';
  department: string;
  reason?: string;
  signupPlatform?: SignupPlatform;
  phoneNumber?: string;
  platformHandle?: string;
  optInConsent?: boolean;
  telegramStartToken?: string;
  telegramStartVerified?: boolean;
  telegramChatId?: string;
  telegramUsername?: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  reviewNote?: string;
}

export type ModeratorRoutingMode = 'specific_moderator' | 'round_robin' | 'manual';

export interface ModeratorRoutingConfig {
  enabled: boolean;
  mode: ModeratorRoutingMode;
  defaultModeratorId: string;
  autoRouteNewContacts: boolean;
  autoRouteInboundMessages: boolean;
  lastRoundRobinIndex: number;
  targetRoles?: UserRole[];
  contactsExplicitlyCleared?: boolean;
}

export type OptInStatus = 'explicit_opt_in' | 'implicit_opt_in' | 'opted_out' | 'dnc_suppressed';
export type OptInMethod =
  | 'explicit_csv_consent'
  | 'double_opt_in_confirmed'
  | 'telegram_bot_start'
  | 'web_form'
  | 'auto_assigned';

export type LeadStage = 'lead' | 'qualified' | 'contacted' | 'opportunity' | 'customer' | 'churned';

export interface ContactGroup {
  id: string;
  name: string;
  description?: string;
  color: string;
  createdAt: string;
}

export interface AudienceList {
  id: string;
  name: string;
  description?: string;
  contactIds: string[];
  source: string;
  createdAt: string;
}

export type OmnichannelPlatform =
  | 'whatsapp'
  | 'viber'
  | 'textnow'
  | 'google_voice'
  | 'instagram'
  | 'sms'
  | 'messenger'
  | 'tiktok'
  | 'snapchat';

export type MessagingPlatform = OmnichannelPlatform | 'telegram';

export type ChannelActiveStatus = 'active' | 'inactive';

export type PlatformConnectionState =
  | 'connected'
  | 'sandbox'
  | 'unverified'
  | 'rate_limited'
  | 'disconnected'
  | 'error'
  | 'inactive';

export interface StatusReportItem {
  uid: string;
  platform: MessagingPlatform;
  sourceKind: 'omnichannel' | 'telegram_userbot' | 'telegram_bot' | 'telethon';
  label: string;
  state: PlatformConnectionState;
  ok: boolean;
  verifiedLive: boolean;
  latencyMs?: number;
  httpStatus?: number;
  detail: string;
  checkedAt: string;
}

export interface StatusVerificationSummary {
  total: number;
  connected: number;
  sandbox: number;
  unverified: number;
  rateLimited: number;
  disconnected: number;
  error: number;
  inactive: number;
  checkedAt: string;
}

export interface StatusVerificationReport {
  summary: StatusVerificationSummary;
  items: StatusReportItem[];
}

export interface OmnichannelConnection {
  id: string;
  platform: OmnichannelPlatform;
  label: string;
  status: ChannelActiveStatus;
  deliveryMode: 'live_api' | 'custom_webhook' | 'sandbox_test' | 'direct_login';
  credentials: Record<string, string>;
  hasSecrets?: boolean;
  dailyLimit: number;
  sentToday: number;
  sentTotal: number;
  failedTotal: number;
  lastTestedAt?: string;
  lastTestOk?: boolean;
  lastState?: PlatformConnectionState;
  lastLatencyMs?: number;
  lastHttpStatus?: number;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OmnichannelDispatchResultItem {
  contactId: string;
  name: string;
  phoneNumber: string;
  status: 'sent' | 'failed' | 'simulated';
  simulated?: boolean;
  deliveredLive?: boolean;
  connectionId?: string;
  connectionLabel?: string;
  error?: string;
}

export interface OmnichannelDispatchRecord {
  id: string;
  platform: OmnichannelPlatform;
  messageText: string;
  recipientCount: number;
  sentCount: number;
  simulatedCount?: number;
  failedCount: number;
  deliveredLive?: boolean;
  connectionIds: string[];
  createdBy: string;
  createdAt: string;
  results?: OmnichannelDispatchResultItem[];
}

export interface Contact {
  id: string;
  name: string;
  phoneNumber: string; // E.164 formatted
  platform?: MessagingPlatform;
  channelStatus?: ChannelActiveStatus;
  platformConnectionId?: string;
  platformConnectionLabel?: string;
  telegramUsername?: string;
  telegramUid?: string;
  avatarUrl?: string;
  avatarUpdatedAt?: string;
  hasTelegram: boolean;
  telegramStatus: 'active' | 'inactive' | 'unknown';
  lastSeen?: string;
  company?: string;
  email?: string;
  stage: LeadStage;
  tags: string[];
  group?: string;
  optInStatus: OptInStatus;
  optInMethod?: OptInMethod;
  optInDate: string;
  optInSource: string;
  optOutTimestamp?: string;
  optOutReason?: string;
  googleContactSynced: boolean;
  assignedToAgentId: string;
  assignedModeratorId?: string;
  initialSessionId?: string; // Preserves Userbot session thread continuity
  customFields?: Record<string, string>; // Dynamic CSV/Excel columns (Order_Number, Customer_Tier, etc.)
  notes?: string;
  ipAddress?: string;
  country?: string;
  countryCode?: string;
  countryFlag?: string;
  city?: string;
  region?: string;
  isp?: string;
  realName?: string;
  locationSource?: 'ip' | 'phone' | 'ip+phone' | 'manual';
  isArchived?: boolean;
  archivedAt?: string;
  createdAt: string;
}

export interface ProxyConfig {
  enabled: boolean;
  type: 'socks5' | 'mtproto';
  host: string;
  port: number;
  username?: string;
  password?: string;
  secret?: string;
}

export type UserbotHealthStatus =
  | 'active'
  | 'flood_wait'
  | 'flagged_spambot'
  | 'user_deactivated'
  | 'auth_key_unregistered'
  | 'disconnected';

export interface MTProtoAccount {
  id: string;
  firstName: string;
  lastName?: string;
  username?: string;
  phone: string;
  dcId?: number;
  isPremium?: boolean;
}

export interface MtprotoServerConfig {
  mode: 'production' | 'test';
  dcId: number;
  serverAddress: string;
  port: number;
  publicKey?: string;
}

export interface UserbotSession {
  id: string;
  label: string;
  phone: string;
  apiId: string;
  apiHash: string;
  sessionString: string;
  proxy: ProxyConfig;
  mtprotoServer?: MtprotoServerConfig;
  healthStatus: UserbotHealthStatus;
  spambotStatus: 'clean' | 'limited' | 'banned' | 'unchecked';
  spambotMessage?: string;
  lastSpambotCheckAt?: string;
  floodWaitSeconds?: number;
  floodWaitUntil?: string;
  dailyLimit: number;
  messagesSentToday: number;
  messagesSentTotal: number;
  messagesSentBeforeFlag?: number;
  isConnected: boolean;
  isLiveTelegramClient?: boolean;
  hasApiHash?: boolean;
  hasSession?: boolean;
  account?: MTProtoAccount;
  createdAt: string;
}

export type CampaignStatus = 'draft' | 'queued' | 'scheduled' | 'running' | 'completed' | 'paused' | 'stopped' | 'failed';
export type CampaignSendingEngine = 'bot_api' | 'mtproto';

export type FailureReason =
  | 'FloodWaitError'
  | 'UserDeactivated'
  | 'AuthKeyUnregistered'
  | 'PeerFlood'
  | 'OptedOut'
  | 'NoTelegramAccount'
  | 'BotRequiresOptIn'
  | 'BotApiError'
  | 'NetworkError';

export interface CampaignRecipientCheckpoint {
  contactId: string;
  name: string;
  phoneNumber: string;
  status: 'pending' | 'sent' | 'failed' | 'replied' | 'opted_out';
  assignedSessionId?: string;
  assignedSessionLabel?: string;
  failureReason?: FailureReason;
  failureDetail?: string;
  sentAt?: string;
  repliedAt?: string;
}

export interface CampaignBackupSnapshot {
  id: string;
  campaignId: string;
  campaignName: string;
  tag: string; // e.g., "Backup_Data: Campaign 2 - Pending Customers"
  triggeredBySessionId: string;
  triggeredBySessionLabel: string;
  triggeredReason: string;
  pendingCount: number;
  pendingRecipients: CampaignRecipientCheckpoint[];
  createdAt: string;
  restoredAt?: string;
  restoredWithSessionId?: string;
}

export interface Campaign {
  id: string;
  name: string;
  messageText: string;
  mediaUrl?: string;
  mediaType?: 'photo' | 'video' | 'audio' | 'voice' | 'gif' | 'sticker' | 'document' | 'none';
  targetSegment: string; // 'all' | 'tag:xxx' | 'stage:xxx' | 'telegram_verified' | 'audience:xxx'
  recipientCount: number;
  sentCount: number;
  deliveredCount: number;
  readCount: number;
  clickedCount: number;
  failedCount: number;
  repliedCount?: number;
  unsubscribedCount: number;
  status: CampaignStatus;
  scheduledTime?: string;
  createdAt: string;
  sendRatePerSecond: number;
  buttonText?: string;
  buttonUrl?: string;
  tags: string[];
  sendingEngine?: CampaignSendingEngine;
  antiBanDelaySeconds?: number;
  minDelaySeconds?: number;
  maxDelaySeconds?: number;
  assignedSessionIds?: string[];
  recipientContactIds?: string[];
  explicitRecipients?: Contact[];
  autoAppendOptOutFooter?: boolean;
  spambotPreFlightCheck?: boolean;
  pausedReason?: string;
  flaggedSessionId?: string;
  checkpoints?: CampaignRecipientCheckpoint[];
  failureBreakdown?: Record<string, number>;
}

export interface ChatMessage {
  id: string;
  contactId: string;
  sender: 'contact' | 'agent' | 'bot';
  senderName: string;
  text: string;
  timestamp: string;
  createdAtMs?: number;
  externalMessageId?: string;
  status: 'sent' | 'delivered' | 'read';
  deliveryFailed?: boolean;
  deliveryError?: string;
  sessionId?: string;
  sessionLabel?: string;
  platform?: MessagingPlatform;
  connectionId?: string;
  connectionLabel?: string;
  mediaUrl?: string;
  originalText?: string;
  translatedText?: string;
  translatedLang?: string;
  replyTo?: {
    id: string;
    senderName: string;
    text: string;
  };
  reactions?: Record<string, number>;
  attachment?: {
    type: 'photo' | 'video' | 'audio' | 'voice' | 'gif' | 'sticker' | 'document';
    name: string;
    size?: string;
    url?: string;
    durationSec?: number;
    mimeType?: string;
  };
  isPinned?: boolean;
}

export interface AutoResponseRule {
  id: string;
  triggerKeyword: string;
  matchType: 'exact' | 'contains' | 'starts_with';
  replyText: string;
  isActive: boolean;
  priority: number;
  action?: 'assign_agent' | 'tag_contact' | 'opt_out';
}

export interface WebhookEndpoint {
  id: string;
  name: string;
  endpointUrl: string;
  secretToken: string;
  eventSubscriptions: string[];
  isActive: boolean;
  totalCalls: number;
  successRate: number;
  lastTriggered?: string;
}

export interface WebhookLog {
  id: string;
  webhookId: string;
  event: string;
  payload: string;
  responseStatus: number;
  responseBody: string;
  timestamp: string;
  executionTimeMs: number;
}

export interface WordPressConfig {
  siteUrl: string;
  consumerKey: string;
  consumerSecret: string;
  connected: boolean;
  syncWooCommerceOrders: boolean;
  syncContactForm7: boolean;
  autoBroadcastNewPosts: boolean;
  selectedPostCategories: string[];
  lastSyncTimestamp?: string;
}

export interface GoogleContactsSync {
  connected: boolean;
  accountEmail: string;
  lastSyncedAt?: string;
  autoSyncEnabled: boolean;
  syncIntervalMinutes: number;
  syncedContactsCount: number;
  conflictResolution: 'telepulse_wins' | 'google_wins';
}

export interface TelegramBotConfig {
  botToken: string;
  botUsername: string;
  botName: string;
  webhookUrl: string;
  gatewayPort: number;
  sslMode: 'custom_cert' | 'letsencrypt' | 'strict_ca';
  adminChatId: string;
  notifyOnBroadcastFinish: boolean;
  notifyOnFailedDeliveries: boolean;
  notifyOnLeadOptOut: boolean;
  isConnected: boolean;
}

export interface AuditLog {
  id: string;
  userId: string;
  userName: string;
  action: string;
  entity: string;
  details: string;
  timestamp: string;
  ipAddress: string;
}

export interface CloudFile {
  id: string;
  name: string;
  size: number;
  type: string;
  uploadedAt: string;
  url: string;
  encrypted: boolean;
}

export interface TelegramLookupResult {
  phoneNumber: string;
  formattedNumber: string;
  isValid: boolean;
  countryCode: string;
  hasTelegram: boolean;
  telegramUid?: string;
  telegramUsername?: string;
  profileName?: string;
  status: 'active' | 'inactive' | 'unregistered' | 'invalid_format' | 'unverified';
  verificationSource: 'Live Bot Query' | 'Direct Gateway API' | 'MTProto Core Protocol' | 'Format Check Only';
  connected?: boolean;
  error?: string;
}

export interface TelegramDialogSummary {
  id: string;
  title: string;
  type: 'channel' | 'supergroup' | 'group';
  username?: string;
  participantsCount?: number;
  unreadCount?: number;
  isPublic: boolean;
  isBroadcast: boolean;
  isCreatorOrAdmin: boolean;
}

export interface ScrapedTelegramMember {
  telegramUid: string;
  telegramUsername?: string;
  firstName: string;
  lastName: string;
  fullName: string;
  phoneNumber: string;
  hasPhone: boolean;
  isBot: boolean;
  isDeleted: boolean;
  isPremium: boolean;
  isVerified: boolean;
  isScam: boolean;
  activityStatus: 'online' | 'recently' | 'last_week' | 'last_month' | 'offline' | 'hidden';
  memberRole: 'creator' | 'admin' | 'member' | 'sender';
  sourceChannel: string;
}

export interface ChannelScrapeResponse {
  success: boolean;
  connected: boolean;
  error?: string;
  sessionId?: string;
  sessionLabel?: string;
  usedMethod?: 'participants' | 'deep_search' | 'linked_discussion' | 'recent_senders';
  linkedGroupTitle?: string;
  extractionNote?: string;
  channelInfo?: {
    id: string;
    title: string;
    username?: string;
    type: 'channel' | 'supergroup' | 'group';
    participantsCount?: number;
  };
  stats?: {
    totalRaw: number;
    totalExtracted: number;
    withPhoneCount: number;
    withUsernameCount: number;
    recentlyActiveCount: number;
    botsFilteredCount: number;
    deletedFilteredCount: number;
  };
  members: ScrapedTelegramMember[];
}

export interface MTProtoConfig {
  apiId: string;
  apiHash: string;
  phoneNumber: string;
  sessionString: string;
  isConnected: boolean;
  account?: MTProtoAccount;
  antiBanDelaySeconds: number;
  dailyMessageLimit: number;
  messagesSentToday: number;
  lastConnectedAt?: string;
}

export interface ModeratorMetric {
  moderatorId: string;
  name: string;
  assignedConversations: number;
  totalRepliesSent: number;
  avgResponseTimeSeconds: number;
}

export type ApiProviderType =
  | 'bot_api'
  | 'mtproto'
  | 'custom_http'
  | 'sms_twilio'
  | 'sms_http';
export type UnlimitedRoutingStrategy = 'round_robin' | 'failover' | 'least_used';

export interface TelegramApiSlot {
  id: string;
  label: string;
  type: ApiProviderType;
  enabled: boolean;
  status: 'active' | 'rate_limited' | 'error' | 'disabled';
  // Bot API credentials
  botToken?: string;
  botUsername?: string;
  // MTProto credentials
  apiId?: string;
  apiHash?: string;
  phone?: string;
  sessionId?: string;
  sessionString?: string;
  isLiveTelegramClient?: boolean;
  // Custom HTTP / Webhook / SMS HTTP Gateway API
  endpointUrl?: string;
  authHeader?: string;
  httpMethod?: 'GET' | 'POST';
  smsApiKey?: string;
  smsSenderId?: string;
  smsPayloadMode?: 'query_template' | 'json' | 'form';
  // Twilio SMS API
  twilioSid?: string;
  twilioAuthToken?: string;
  twilioFrom?: string;
  // Metrics & Quotas
  dailyLimit: number;
  sentCount: number;
  failedCount: number;
  cooldownUntil?: string;
  lastError?: string;
  lastVerifiedAt?: string;
  createdAt: string;
}

export interface UnlimitedTargetItem {
  id: string;
  target: string; // Numeric ID (e.g. 782910412 / -100123456), @username, or +phone
  targetType: 'numeric_id' | 'channel_id' | 'username' | 'phone';
  preferredProviderTypes?: ApiProviderType[];
  channelLabel?: string;
  name?: string;
  customFields?: Record<string, string>;
  status?: 'pending' | 'sent' | 'failed' | 'skipped_opt_out';
  usedApiId?: string;
  usedApiLabel?: string;
  error?: string;
  sentAt?: string;
}

export interface UnlimitedDispatchJob {
  jobId: string;
  name: string;
  messageText: string;
  routingStrategy: UnlimitedRoutingStrategy;
  apiIds: string[];
  status: 'running' | 'paused' | 'completed' | 'aborted';
  totalTargets: number;
  processedCount: number;
  sentCount: number;
  failedCount: number;
  skippedOptOutCount: number;
  minDelayMs: number;
  maxDelayMs: number;
  apiUsage: Record<string, number>;
  recentLogs: Array<{
    target: string;
    status: 'sent' | 'failed' | 'skipped_opt_out';
    apiLabel: string;
    detail?: string;
    ts: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export type NotificationCategory =
  | 'approval'
  | 'chat'
  | 'campaign'
  | 'session'
  | 'compliance'
  | 'webhook'
  | 'system';

export interface TelethonQueuedTarget {
  id: string;
  phone: string;
  firstName: string;
  username?: string;
  userId?: string;
  source?: string;
}

export interface AppNotification {
  id: string;
  category: NotificationCategory;
  severity: 'info' | 'success' | 'warning' | 'critical';
  title: string;
  message: string;
  timestamp: string;
  targetTab?:
    | 'dashboard'
    | 'campaigns'
    | 'integrations'
    | 'phone_filter'
    | 'contacts'
    | 'live_chat'
    | 'wordpress'
    | 'cloud_storage'
    | 'team_rbac'
    | 'audit_logs';
  targetContactId?: string;
}

export interface BotSubscriberRecord {
  key: string;
  chatId: string;
  botSlotId?: string;
  botUsername?: string;
  phoneNumber?: string;
  telegramUsername?: string;
  firstName?: string;
  lastName?: string;
  displayName: string;
  source: 'bot_start' | 'deep_link_optin' | 'web_optin_start' | 'contact_share' | 'bot_message';
  contactId?: string;
  optInStatus: 'explicit_opt_in' | 'opted_out';
  unsubscribeReason?: string;
  optedInAt: string;
  lastInteractionAt: string;
}

export interface PendingWebSubscriber {
  subscriberId: string;
  name: string;
  phone: string;
  consentGiven: boolean;
  consentDate: string;
  status: 'pending' | 'verified' | 'unsubscribed';
  unsubscribeReason?: string;
  chatId?: string;
  telegramUsername?: string;
  contactId?: string;
  source: string;
  verifiedAt?: string;
}

export interface VerifiedBroadcastFailedEntry {
  id: string;
  name?: string;
  chatId: string;
  error: string;
}

export interface VerifiedBroadcastLog {
  id: string;
  message: string;
  parseMode: 'HTML' | 'plain';
  delayMs: number;
  totalTargets: number;
  sent: number;
  failed: number;
  autoUnsubscribed: number;
  failedLog: VerifiedBroadcastFailedEntry[];
  botLabel?: string;
  botUsername?: string;
  runAt: string;
}

export interface VerifiedBroadcastJobState {
  jobId: string;
  status: 'running' | 'completed';
  total: number;
  processed: number;
  sent: number;
  failed: number;
  autoUnsubscribed: number;
  failedLog: VerifiedBroadcastFailedEntry[];
  message: string;
  parseMode: 'HTML' | 'plain';
  delayMs: number;
  startedAt: string;
  completedAt?: string;
}

export interface ConsentRecoveryItem {
  id: string;
  campaignId: string;
  campaignName: string;
  contactId: string;
  name: string;
  phoneNumber?: string;
  telegramUsername?: string;
  telegramUid?: string;
  messageText: string;
  buttonText?: string;
  buttonUrl?: string;
  botUsername?: string;
  botSlotId?: string;
  optInLink: string;
  status: 'awaiting_consent' | 'auto_delivered' | 'opted_out' | 'failed';
  failureReason?: string;
  createdAt: string;
  deliveredAt?: string;
  deliveredViaBot?: string;
  error?: string;
}

export interface BotConsentSettings {
  pollerEnabled: boolean;
  autoRequestPhone: boolean;
  autoDeliverOnOptIn: boolean;
  welcomeMessage: string;
  webhookActive?: boolean;
  webhookUrl?: string;
}

export interface BotConsentStatusResponse {
  success: boolean;
  pollerRunning: boolean;
  pollIntervalMs: number;
  settings: BotConsentSettings;
  activeBots: Array<{
    id: string;
    label: string;
    botUsername?: string;
    enabled: boolean;
    status: string;
    sentCount: number;
    dailyLimit: number;
  }>;
  subscribersCount: number;
  verifiedCount?: number;
  pendingRecoveryCount: number;
  deliveredRecoveryCount: number;
  pendingWebCount?: number;
  lastPollAt?: string | null;
  lastError?: string | null;
  subscribers: BotSubscriberRecord[];
  recoveryQueue: ConsentRecoveryItem[];
  pendingWebSubscribers?: PendingWebSubscriber[];
  campaignLogs?: VerifiedBroadcastLog[];
}

export interface BotBulkDispatchResultItem {
  contactId: string;
  name: string;
  target: string;
  phoneNumber?: string;
  telegramUsername?: string;
  telegramUid?: string;
  resolvedChatId?: string;
  status: 'sent' | 'awaiting_consent' | 'failed' | 'opted_out';
  botLabel?: string;
  optInLink?: string;
  detail?: string;
  sentAt?: string;
}

export interface BotBulkDispatchSummary {
  jobId: string;
  status: 'running' | 'completed';
  total: number;
  processed: number;
  sentCount: number;
  awaitingConsentCount: number;
  failedCount: number;
  optedOutCount: number;
  results: BotBulkDispatchResultItem[];
  createdAt: string;
  updatedAt: string;
}

export type ExtractorPlatformCategory =
  | 'telegram'
  | 'whatsapp'
  | 'viber'
  | 'instagram'
  | 'facebook'
  | 'tiktok'
  | 'snapchat'
  | 'email';

export interface ExtractedPlatformContact {
  id: string;
  platform: MessagingPlatform | 'email';
  categoryPlatform?: ExtractorPlatformCategory;
  detectedPlatforms?: ExtractorPlatformCategory[];
  name: string;
  phoneNumber: string;
  email: string;
  username: string;
  platformId: string;
  status: 'active' | 'inactive' | 'unverified';
  source: string;
  countryCode?: string;
  address?: string;
  websiteUri?: string;
  googleMapsUri?: string;
  notes?: string;
}

export interface BroadcastImportPayload {
  nonce: number;
  sourceLabel: string;
  preferredPlatform?: MessagingPlatform | 'all';
  contactIds: string[];
  rowCount?: number;
  targetMode?: 'broadcast' | 'campaign';
  audienceId?: string;
}

export interface TextNowProxyNode {
  id: string;
  label: string;
  region: 'US' | 'CA';
  countryName: string;
  city: string;
  areaCodes: string[];
  protocol: 'socks5' | 'socks4' | 'http' | 'https';
  host: string;
  port: number;
  exitIp?: string;
  latencyMs?: number;
  verified?: boolean;
  textnowStatus?: 'open' | 'cf_challenge' | 'redirect' | 'unreachable';
  source?: 'auto_pool' | 'custom' | 'env';
  lastCheckedAt?: string;
  configuredFromEnv: boolean;
}

export interface GlobalProxyNode {
  id: string;
  label: string;
  region: string;
  countryCode: string;
  countryName: string;
  city: string;
  protocol: 'socks5' | 'socks4' | 'http' | 'https';
  host: string;
  port: number;
  username?: string;
  hasPassword?: boolean;
  proxyPreview?: string;
  exitIp?: string;
  latencyMs?: number;
  status: 'online' | 'offline' | 'unchecked';
  verified: boolean;
  source: 'auto_pool' | 'manual' | 'env';
  notes?: string;
  lastCheckedAt?: string;
  createdAt: string;
}

export interface ModuleProxyOverride {
  mode: 'inherit' | 'direct' | 'selected_node' | 'manual';
  proxyId?: string;
  hasManualProxyUrl?: boolean;
  manualProxyPreview?: string;
}

export interface ProxyRoutingConfig {
  globalMode: 'direct' | 'pool_auto' | 'selected_node' | 'manual';
  globalProxyId?: string;
  hasGlobalManualProxyUrl?: boolean;
  globalManualProxyPreview?: string;
  moduleOverrides: Record<string, ModuleProxyOverride>;
}

export interface ModuleWebhookLogEntry {
  id: string;
  timestamp: string;
  method: string;
  statusCode: number;
  verified: boolean;
  sourceIp?: string;
  eventSummary: string;
  payloadPreview?: string;
}

export interface ModuleWebhookEntry {
  slug: string;
  name: string;
  category: 'channel' | 'module';
  routePath: string;
  webhookPath: string;
  fullCallbackUrl: string;
  authenticatedCallbackUrl?: string;
  fullModuleUrl: string;
  internalToken: string;
  verifyToken: string;
  hmacSecret: string;
  settings: {
    enabled: boolean;
    requireToken: boolean;
    verifyHmacSignature: boolean;
    autoRouteToInbox: boolean;
    autoCreateContact: boolean;
    autoRespondChallenge: boolean;
    useModuleProxy: boolean;
    customForwardUrl: string;
    rateLimitPerMinute: number;
  };
  totalReceived: number;
  lastReceivedAt?: string;
  lastStatus?: number;
  logs: ModuleWebhookLogEntry[];
}

export type IntegrationsSection =
  | 'platforms'
  | 'proxy_pool'
  | 'webhooks'
  | 'automation_vault';

