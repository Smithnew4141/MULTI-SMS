import {
  Contact,
  Campaign,
  ChatMessage,
  AutoResponseRule,
  WebhookEndpoint,
  WebhookLog,
  WordPressConfig,
  GoogleContactsSync,
  TelegramBotConfig,
  AuditLog,
  CloudFile,
  UserAccount,
  MTProtoConfig,
  UserbotSession,
  AudienceList,
  CampaignBackupSnapshot,
} from '../types';

export const initialUsers: UserAccount[] = [];

export const initialContacts: Contact[] = [];

export const initialCampaigns: Campaign[] = [];

export const initialChatMessages: Record<string, ChatMessage[]> = {};

export const initialAutoResponses: AutoResponseRule[] = [];

export const initialWebhooks: WebhookEndpoint[] = [];

export const initialWebhookLogs: WebhookLog[] = [];

export const initialWordPressConfig: WordPressConfig = {
  siteUrl: '',
  consumerKey: '',
  consumerSecret: '',
  connected: false,
  syncWooCommerceOrders: false,
  syncContactForm7: false,
  autoBroadcastNewPosts: false,
  selectedPostCategories: [],
  lastSyncTimestamp: '',
};

export const initialGoogleSync: GoogleContactsSync = {
  connected: false,
  accountEmail: '',
  lastSyncedAt: '',
  autoSyncEnabled: false,
  syncIntervalMinutes: 15,
  syncedContactsCount: 0,
  conflictResolution: 'telepulse_wins',
};

export const initialBotConfig: TelegramBotConfig = {
  botToken: '',
  botUsername: '',
  botName: '',
  webhookUrl: '',
  gatewayPort: 200,
  sslMode: 'strict_ca',
  adminChatId: '',
  notifyOnBroadcastFinish: true,
  notifyOnFailedDeliveries: true,
  notifyOnLeadOptOut: true,
  isConnected: false,
};

export const initialCloudFiles: CloudFile[] = [];

export const initialAuditLogs: AuditLog[] = [];

export const initialMTProtoConfig: MTProtoConfig = {
  apiId: '',
  apiHash: '',
  phoneNumber: '',
  sessionString: '',
  isConnected: false,
  antiBanDelaySeconds: 7,
  dailyMessageLimit: 50,
  messagesSentToday: 0,
};

export const initialUserbotSessions: UserbotSession[] = [];

export const initialAudienceLists: AudienceList[] = [];

export const initialCampaignBackups: CampaignBackupSnapshot[] = [];
