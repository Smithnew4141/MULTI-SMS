import type { MessagingPlatform, UserAccount, UserPermissions, UserRole } from '../types';

export const USER_ROLES: readonly UserRole[] = [
  'super_admin',
  'admin',
  'editor',
  'moderator',
  'member',
] as const;

export const ALL_ASSIGNABLE_PLATFORMS: readonly MessagingPlatform[] = [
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
] as const;

export const DEFAULT_EDITOR_ASSIGNED_PLATFORMS: MessagingPlatform[] = [
  'telegram',
  'whatsapp',
  'messenger',
];

export type RoleActorLike = Pick<UserAccount, 'role' | 'permissions'> & {
  id?: string;
  username?: string;
  assignedPlatforms?: readonly string[];
};

export function normalizeUserRole(rawRole: unknown): UserRole {
  const s = String(rawRole || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (s === 'super_admin' || s === 'superadmin') return 'super_admin';
  if (s === 'admin') return 'admin';
  if (s === 'editor') return 'editor';
  if (s === 'moderator' || s === 'mod') return 'moderator';
  if (s === 'member' || s === 'viewer' || s === 'agent') return 'member';
  return 'member';
}

export const ROLE_LABELS: Record<UserRole, string> = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  editor: 'Editor',
  moderator: 'Moderator',
  member: 'Member',
};

export type MatrixAccessLevel =
  | 'Full'
  | 'Limited'
  | 'Rules'
  | 'Control'
  | 'Assigned'
  | 'Permission'
  | 'Yes'
  | 'No';

export interface RoleMatrixRow {
  key: string;
  feature: string;
  description: string;
  values: Record<UserRole, MatrixAccessLevel>;
}

export const ROLE_PERMISSION_MATRIX: RoleMatrixRow[] = [
  {
    key: 'website_settings',
    feature: 'Website Settings',
    description: 'Overview dashboard, WordPress plugin settings, cloud storage, audit logs, and root portal credentials.',
    values: {
      super_admin: 'Full',
      admin: 'Limited',
      editor: 'No',
      moderator: 'No',
      member: 'No',
    },
  },
  {
    key: 'create_admin',
    feature: 'Create Admin',
    description: 'Create, edit, suspend, or approve accounts with the Admin role.',
    values: {
      super_admin: 'Yes',
      admin: 'No',
      editor: 'No',
      moderator: 'No',
      member: 'No',
    },
  },
  {
    key: 'create_editor',
    feature: 'Create Editor',
    description: 'Create, edit, approve, and manage Editor accounts and their assigned platforms or Chat History permission.',
    values: {
      super_admin: 'Yes',
      admin: 'Yes',
      editor: 'No',
      moderator: 'No',
      member: 'No',
    },
  },
  {
    key: 'create_moderator',
    feature: 'Create Moderator',
    description: 'Create, edit, and approve Moderator and Member team accounts.',
    values: {
      super_admin: 'Yes',
      admin: 'Yes',
      editor: 'No',
      moderator: 'No',
      member: 'No',
    },
  },
  {
    key: 'platform_integration',
    feature: 'Platform Integration',
    description: 'Connect and manage Telegram, WhatsApp, Viber, TextNow, Google Voice, Messenger, Instagram, TikTok, Snapchat, proxies, and webhooks.',
    values: {
      super_admin: 'Full',
      admin: 'Rules',
      editor: 'Assigned',
      moderator: 'No',
      member: 'No',
    },
  },
  {
    key: 'campaign',
    feature: 'Campaign',
    description: 'Build, launch, pause, resume, and monitor bulk messaging campaigns.',
    values: {
      super_admin: 'Full',
      admin: 'Control',
      editor: 'Assigned',
      moderator: 'Yes',
      member: 'No',
    },
  },
  {
    key: 'contact_management',
    feature: 'Contact Management',
    description: 'Manage CRM contacts, groups, CSV imports, opt-in status, and contact routing.',
    values: {
      super_admin: 'Full',
      admin: 'Control',
      editor: 'Assigned',
      moderator: 'Yes',
      member: 'No',
    },
  },
  {
    key: 'filtering',
    feature: 'Filtering',
    description: 'Phone/Telegram validation, username identification, channel extraction, and Google Maps lead scraping.',
    values: {
      super_admin: 'Full',
      admin: 'Control',
      editor: 'Assigned',
      moderator: 'Yes',
      member: 'No',
    },
  },
  {
    key: 'broadcast',
    feature: 'Broadcast',
    description: 'Telepluse and Bot Hub bulk dispatch to opted-in audiences.',
    values: {
      super_admin: 'Full',
      admin: 'Control',
      editor: 'Assigned',
      moderator: 'Yes',
      member: 'No',
    },
  },
  {
    key: 'live_chat',
    feature: 'Live Chat',
    description: 'Real-time inbox conversations, inbound customer sync, and live replies across channels.',
    values: {
      super_admin: 'Yes',
      admin: 'Yes',
      editor: 'Yes',
      moderator: 'Yes',
      member: 'Yes',
    },
  },
  {
    key: 'chat_history',
    feature: 'Chat History',
    description: 'Searchable archive & export of historical conversations (Editor requires explicit Chat History permission).',
    values: {
      super_admin: 'Yes',
      admin: 'Yes',
      editor: 'Permission',
      moderator: 'Yes',
      member: 'No',
    },
  },
  {
    key: 'fullscreen_chat',
    feature: 'Fullscreen Chat',
    description: 'Dedicated distraction-free Fullscreen Live Chat workspace toggle.',
    values: {
      super_admin: 'Yes',
      admin: 'Yes',
      editor: 'Yes',
      moderator: 'Yes',
      member: 'Yes',
    },
  },
];

export function getRole(actor?: RoleActorLike | UserRole | null): UserRole {
  if (!actor) return 'member';
  if (typeof actor === 'string') return normalizeUserRole(actor);
  return normalizeUserRole(actor.role);
}

export function getEffectiveAssignedPlatforms(actor?: RoleActorLike | null): MessagingPlatform[] {
  const role = getRole(actor);
  if (role === 'super_admin' || role === 'admin' || role === 'moderator') {
    return [...ALL_ASSIGNABLE_PLATFORMS];
  }
  if (role === 'editor') {
    const raw = Array.isArray(actor?.assignedPlatforms)
      ? actor!.assignedPlatforms.filter((p): p is MessagingPlatform =>
          (ALL_ASSIGNABLE_PLATFORMS as readonly string[]).includes(String(p))
        )
      : [];
    return raw.length > 0 ? Array.from(new Set(raw)) : [...DEFAULT_EDITOR_ASSIGNED_PLATFORMS];
  }
  return [];
}

export function canAccessWebsiteSettings(actor?: RoleActorLike | UserRole | null): 'full' | 'limited' | 'none' {
  const role = getRole(actor);
  if (role === 'super_admin') return 'full';
  if (role === 'admin') return 'limited';
  return 'none';
}

export function canEditSuperAdminCredentials(actor?: RoleActorLike | UserRole | null): boolean {
  return getRole(actor) === 'super_admin';
}

export function canDeleteAuditLogs(actor?: RoleActorLike | UserRole | null): boolean {
  return getRole(actor) === 'super_admin';
}

export function canManageTeam(actor?: RoleActorLike | UserRole | null): boolean {
  const role = getRole(actor);
  return role === 'super_admin' || role === 'admin';
}

export function canCreateRole(actor: RoleActorLike | UserRole | null | undefined, targetRole: UserRole): boolean {
  const actorRole = getRole(actor);
  const normalizedTarget = normalizeUserRole(targetRole);
  if (actorRole === 'super_admin') {
    return normalizedTarget !== 'super_admin';
  }
  if (actorRole === 'admin') {
    return normalizedTarget === 'editor' || normalizedTarget === 'moderator' || normalizedTarget === 'member';
  }
  return false;
}

export function canModifyUser(
  actor: RoleActorLike | UserRole | null | undefined,
  targetRole: UserRole
): boolean {
  const actorRole = getRole(actor);
  const normalizedTarget = normalizeUserRole(targetRole);
  if (actorRole === 'super_admin') return normalizedTarget !== 'super_admin';
  if (actorRole === 'admin') {
    return normalizedTarget === 'editor' || normalizedTarget === 'moderator' || normalizedTarget === 'member';
  }
  return false;
}

export function getPlatformIntegrationAccess(
  actor?: RoleActorLike | UserRole | null
): 'full' | 'rules' | 'assigned' | 'none' {
  const role = getRole(actor);
  if (role === 'super_admin') return 'full';
  if (role === 'admin') return 'rules';
  if (role === 'editor') return 'assigned';
  return 'none';
}

export function canUseIntegrationPlatform(
  actor: RoleActorLike | null | undefined,
  platform: string
): boolean {
  const access = getPlatformIntegrationAccess(actor);
  if (access === 'full' || access === 'rules') return true;
  if (access === 'none') return false;
  const normalizedPlat = String(platform || '').toLowerCase() === 'facebook'
    ? 'messenger'
    : String(platform || '').toLowerCase();
  const assigned = getEffectiveAssignedPlatforms(actor);
  return assigned.includes(normalizedPlat as MessagingPlatform);
}

export function getOperationalAccess(
  actor?: RoleActorLike | UserRole | null
): 'full' | 'control' | 'assigned' | 'yes' | 'none' {
  const role = getRole(actor);
  if (role === 'super_admin') return 'full';
  if (role === 'admin') return 'control';
  if (role === 'editor') return 'assigned';
  if (role === 'moderator') return 'yes';
  return 'none';
}

export function canAccessCampaigns(actor?: RoleActorLike | UserRole | null): boolean {
  return getOperationalAccess(actor) !== 'none';
}

export function canAccessContacts(actor?: RoleActorLike | UserRole | null): boolean {
  return getOperationalAccess(actor) !== 'none';
}

export function canAccessFiltering(actor?: RoleActorLike | UserRole | null): boolean {
  return getOperationalAccess(actor) !== 'none';
}

export function canAccessBroadcast(actor?: RoleActorLike | UserRole | null): boolean {
  return getOperationalAccess(actor) !== 'none';
}

export function canAccessLiveChat(_actor?: RoleActorLike | UserRole | null): boolean {
  return true;
}

export function canAccessChatHistory(actor?: RoleActorLike | null): boolean {
  const role = getRole(actor);
  if (role === 'super_admin' || role === 'admin' || role === 'moderator') return true;
  if (role === 'editor') {
    const perms = (typeof actor === 'object' && actor ? actor.permissions : undefined) as UserPermissions | undefined;
    return Boolean(perms?.chatHistory);
  }
  return false;
}

export function canDeleteChatHistory(actor?: RoleActorLike | UserRole | null): boolean {
  const role = getRole(actor);
  return role === 'super_admin' || role === 'admin';
}

export function canAccessFullscreenChat(_actor?: RoleActorLike | UserRole | null): boolean {
  return true;
}

export function canAssignContactsToTeam(actor?: RoleActorLike | UserRole | null): boolean {
  const role = getRole(actor);
  return role === 'super_admin' || role === 'admin';
}

export function canManageGlobalIntegrationRules(actor?: RoleActorLike | UserRole | null): boolean {
  const access = getPlatformIntegrationAccess(actor);
  return access === 'full' || access === 'rules';
}

export function isWebsiteSettingsFull(actor?: RoleActorLike | UserRole | null): boolean {
  return canAccessWebsiteSettings(actor) === 'full';
}

export function canDeleteAllContacts(actor?: RoleActorLike | UserRole | null): boolean {
  const role = getRole(actor);
  return role === 'super_admin' || role === 'admin';
}

export function canDeleteCampaignBackups(actor?: RoleActorLike | UserRole | null): boolean {
  const role = getRole(actor);
  return role === 'super_admin' || role === 'admin';
}

export function canAccessWorkspaceTab(
  actor: RoleActorLike | null | undefined,
  tabId: string
): boolean {
  switch (tabId) {
    case 'dashboard':
    case 'wordpress':
    case 'cloud_storage':
    case 'audit_logs':
      return canAccessWebsiteSettings(actor) !== 'none';
    case 'team_rbac':
      return canManageTeam(actor);
    case 'integrations':
      return getPlatformIntegrationAccess(actor) !== 'none';
    case 'campaigns':
    case 'bot_messaging':
      return canAccessBroadcast(actor);
    case 'contacts':
      return canAccessContacts(actor);
    case 'phone_filter':
      return canAccessFiltering(actor);
    case 'live_chat':
      return canAccessLiveChat(actor);
    default:
      return canAccessWebsiteSettings(actor) === 'full';
  }
}

export function getDefaultTabForRole(actor?: RoleActorLike | UserRole | null): string {
  const role = getRole(actor);
  if (role === 'super_admin' || role === 'admin') return 'dashboard';
  if (role === 'editor' || role === 'moderator') return 'campaigns';
  return 'live_chat';
}

export function getRoleBadgeStyle(role: UserRole): string {
  switch (role) {
    case 'super_admin':
    case 'admin':
      return 'text-amber-500 dark:text-amber-400 font-semibold';
    case 'moderator':
      return 'text-purple-500 dark:text-purple-400 font-semibold';
    case 'editor':
      return 'text-cyan-500 dark:text-cyan-400 font-semibold';
    case 'member':
      return 'text-emerald-500 dark:text-emerald-400 font-semibold';
  }
}

