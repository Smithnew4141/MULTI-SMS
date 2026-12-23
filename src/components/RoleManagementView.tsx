import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  CheckCircle2,
  XCircle,
  UserPlus,
  Shuffle,
  Trash2,
  Eye,
  EyeOff,
  MessageSquare,
  Send,
  Zap,
  ArrowRight,
  Lock,
  KeyRound,
  UserCheck,
  UserX,
  Clock,
  ShieldAlert,
  Ban,
  RefreshCw,
  FileSpreadsheet,
} from 'lucide-react';
import { exportToExcel } from '../services/telegramService';
import {
  AdminTelegramContactConfig,
  Contact,
  MessagingPlatform,
  ModeratorRoutingConfig,
  ModeratorRoutingMode,
  OptInLead,
  PublicAuthConfig,
  SignupRequest,
  UserAccount,
  UserAccountStatus,
  UserRole,
} from '../types';
import {
  ALL_ASSIGNABLE_PLATFORMS,
  DEFAULT_EDITOR_ASSIGNED_PLATFORMS,
  MatrixAccessLevel,
  ROLE_LABELS,
  ROLE_PERMISSION_MATRIX,
  USER_ROLES,
  canManageTeam,
  canModifyUser,
  getEffectiveAssignedPlatforms,
} from '../utils/rbac';

export interface CreateTeamUserPayload {
  name: string;
  username: string;
  password: string;
  email: string;
  role: 'admin' | 'moderator' | 'editor' | 'member';
  department: string;
  permissions?: { chatHistory?: boolean };
  assignedPlatforms?: MessagingPlatform[];
}

export interface UpdateTeamUserPayload {
  role?: 'admin' | 'moderator' | 'editor' | 'member';
  status?: UserAccountStatus;
  password?: string;
  permissions?: { chatHistory?: boolean };
  assignedPlatforms?: MessagingPlatform[];
}

export interface UpdateAdminCredentialsPayload {
  username?: string;
  name?: string;
  password?: string;
}

interface RoleManagementViewProps {
  allUsers: UserAccount[];
  signupRequests: SignupRequest[];
  currentUser: UserAccount;
  authorizedAdminEmail: string;
  adminPasswordConfigured: boolean;
  contacts: Contact[];
  moderatorRouting: ModeratorRoutingConfig;
  onUpdateModeratorRouting: (updates: Partial<ModeratorRoutingConfig>) => void;
  onRouteContactsToModerator: (moderatorId: string, scope: 'all' | 'unassigned' | string[]) => number | void;
  onDistributeRoundRobin: (scope: 'all' | 'unassigned', targetRoles?: UserRole[]) => number | void;
  onOpenModeratorInbox: (moderatorId: string) => void;
  onCreateUser: (newUser: CreateTeamUserPayload) => Promise<{ ok: boolean; error?: string }>;
  onUpdateUser: (userId: string, updates: UpdateTeamUserPayload) => Promise<{ ok: boolean; error?: string }>;
  onDeleteUser: (userId: string) => Promise<{ ok: boolean; error?: string }>;
  onApproveSignup: (
    requestId: string,
    role: 'admin' | 'moderator' | 'editor' | 'member',
    options?: {
      permissions?: { chatHistory?: boolean };
      assignedPlatforms?: MessagingPlatform[];
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  onRejectSignup: (requestId: string) => Promise<{ ok: boolean; error?: string }>;
  onUpdateAdminCredentials: (payload: UpdateAdminCredentialsPayload) => Promise<{ ok: boolean; error?: string }>;
  onRefreshUsers?: () => Promise<void>;
  publicAuthConfig?: PublicAuthConfig;
  optInLeads?: OptInLead[];
  onUpdateAdminTelegramContact?: (payload: AdminTelegramContactConfig) => Promise<{ ok: boolean; error?: string }>;
  onRefreshOptInLeads?: () => void;
  onCreateOptInLead?: (payload: Partial<OptInLead>) => Promise<{ ok: boolean; error?: string }>;
  onApproveOptInLead?: (leadId: string, action: 'approve' | 'reject') => Promise<{ ok: boolean; error?: string }>;
  onDeleteOptInLead?: (leadId: string) => Promise<{ ok: boolean; error?: string }>;
  onUseOptInLeadsAsContacts?: (leadIds?: string[]) => Promise<{ ok: boolean; count?: number; error?: string }>;
  onStartChatWithLead?: (payload: {
    target: string;
    name?: string;
    platform?: MessagingPlatform;
  }) => Promise<{ ok: boolean; contact?: Contact; error?: string }>;
}

export const RoleManagementView: React.FC<RoleManagementViewProps> = ({
  allUsers,
  signupRequests,
  currentUser,
  authorizedAdminEmail,
  adminPasswordConfigured,
  contacts,
  moderatorRouting,
  onUpdateModeratorRouting,
  onRouteContactsToModerator,
  onDistributeRoundRobin,
  onOpenModeratorInbox,
  onCreateUser,
  onUpdateUser,
  onDeleteUser,
  onApproveSignup,
  onRejectSignup,
  onUpdateAdminCredentials,
  onRefreshUsers,
  publicAuthConfig,
  optInLeads = [],
  onUpdateAdminTelegramContact,
  onRefreshOptInLeads,
  onCreateOptInLead,
  onApproveOptInLead,
  onDeleteOptInLead,
  onUseOptInLeadsAsContacts,
  onStartChatWithLead,
}) => {
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [resetPasswordUser, setResetPasswordUser] = useState<UserAccount | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [resetPasswordError, setResetPasswordError] = useState<string | null>(null);

  const [requestFilter, setRequestFilter] = useState<'pending' | 'all'>('pending');
  const [approvalRoles, setApprovalRoles] = useState<
    Record<string, 'admin' | 'moderator' | 'editor' | 'member'>
  >({});
  const [approvalChatHistory, setApprovalChatHistory] = useState<Record<string, boolean>>({});
  const [approvalPlatforms, setApprovalPlatforms] = useState<Record<string, MessagingPlatform[]>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  // Admin credential update state
  const [adminUsernameInput, setAdminUsernameInput] = useState(currentUser.username);
  const [adminNameInput, setAdminNameInput] = useState(currentUser.name);
  const [adminPasswordInput, setAdminPasswordInput] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const [adminSaving, setAdminSaving] = useState(false);
  const [adminFeedback, setAdminFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Admin Telegram Contact Button config state
  const [tgContactHandle, setTgContactHandle] = useState(
    publicAuthConfig?.adminTelegramContact?.handle || '@Admin4141'
  );
  const [tgContactUrl, setTgContactUrl] = useState(
    publicAuthConfig?.adminTelegramContact?.url || 'https://t.me/Admin4141'
  );
  const [tgContactLabel, setTgContactLabel] = useState(
    publicAuthConfig?.adminTelegramContact?.label || 'Contact Admin'
  );
  const [tgContactSaving, setTgContactSaving] = useState(false);
  const [tgContactFeedback, setTgContactFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Opt-In Leads directory filter & create state
  const [optInPlatformFilter, setOptInPlatformFilter] = useState<string>('all');
  const [optInSearch, setOptInSearch] = useState('');
  const [showAddLeadForm, setShowAddLeadForm] = useState(false);
  const [leadName, setLeadName] = useState('');
  const [leadPlatform, setLeadPlatform] = useState<'telegram' | 'whatsapp' | 'viber' | 'facebook' | 'tiktok' | 'gmail' | 'snapchat' | 'instagram' | 'manual'>('telegram');
  const [leadEmail, setLeadEmail] = useState('');
  const [leadPhone, setLeadPhone] = useState('');
  const [leadHandle, setLeadHandle] = useState('');
  const [leadSaving, setLeadSaving] = useState(false);
  const [selectedOptInIds, setSelectedOptInIds] = useState<string[]>([]);
  const [promotingOptIn, setPromotingOptIn] = useState(false);
  const [approvingLeadId, setApprovingLeadId] = useState<string | null>(null);

  useEffect(() => {
    setAdminUsernameInput(currentUser.username);
    setAdminNameInput(currentUser.name);
  }, [currentUser.username, currentUser.name]);

  useEffect(() => {
    if (publicAuthConfig?.adminTelegramContact) {
      setTgContactHandle(publicAuthConfig.adminTelegramContact.handle || '');
      setTgContactUrl(publicAuthConfig.adminTelegramContact.url || '');
      setTgContactLabel(publicAuthConfig.adminTelegramContact.label || 'Contact Admin');
    }
  }, [publicAuthConfig?.adminTelegramContact]);

  const assignableTeam = allUsers.filter((u) => u.status !== 'suspended');
  const [selectedTargetModId, setSelectedTargetModId] = useState<string>(
    moderatorRouting.defaultModeratorId || assignableTeam[0]?.id || ''
  );
  const [selectedDistRoles, setSelectedDistRoles] = useState<UserRole[]>(
    moderatorRouting.targetRoles && moderatorRouting.targetRoles.length > 0
      ? moderatorRouting.targetRoles
      : ['member', 'moderator', 'editor', 'admin']
  );
  const [routingFeedback, setRoutingFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Create user form state
  const [newFullName, setNewFullName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<'admin' | 'moderator' | 'editor' | 'member'>('moderator');
  const [newEmail, setNewEmail] = useState('');
  const [newDepartment, setNewDepartment] = useState('Customer Support & Inbox');
  const [newChatHistoryAllowed, setNewChatHistoryAllowed] = useState(false);
  const [newAssignedPlatforms, setNewAssignedPlatforms] = useState<MessagingPlatform[]>([
    ...DEFAULT_EDITOR_ASSIGNED_PLATFORMS,
  ]);
  const [showPassword, setShowPassword] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const isSuperAdmin = currentUser.role === 'super_admin';
  const isAdmin = isSuperAdmin || currentUser.role === 'admin';
  const isTeamManager = canManageTeam(currentUser);

  // Strict Super Admin & Admin access guard (Create Admin/Editor/Moderator = No for Editor, Moderator, Member)
  if (!isTeamManager) {
    return (
      <div className="max-w-xl mx-auto mt-12 p-6 rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-white dark:bg-neutral-900 text-center space-y-3 shadow-sm">
        <ShieldAlert className="w-10 h-10 text-rose-500 mx-auto" />
        <h2 className="text-base font-bold text-neutral-900 dark:text-white">
          Authorization Required
        </h2>
        <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
          User Role Management, account approvals, and user provisioning are restricted strictly to Super Admin and Admin accounts.
        </p>
      </div>
    );
  }

  const showToast = (msg: string) => {
    setActionError(null);
    setRoutingFeedback(msg);
    setTimeout(() => setRoutingFeedback(null), 4000);
  };

  const handleAdminCredentialsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminFeedback(null);

    const cleanUsername = adminUsernameInput.trim().toLowerCase().replace(/^@+/, '');
    if (!/^[a-z0-9_.-]{3,32}$/.test(cleanUsername)) {
      setAdminFeedback({
        type: 'err',
        text: 'Admin ID/Username must be 3–32 characters (letters, numbers, _, ., -).',
      });
      return;
    }

    if (adminPasswordInput !== '' && (adminPasswordInput.length < 4 || adminPasswordInput.length > 60)) {
      setAdminFeedback({
        type: 'err',
        text: 'Administrator password must be strictly between 4 and 60 characters.',
      });
      return;
    }

    setAdminSaving(true);
    const res = await onUpdateAdminCredentials({
      username: cleanUsername,
      name: adminNameInput.trim() || 'Admin4141',
      password: adminPasswordInput || undefined,
    });
    setAdminSaving(false);

    if (res.ok) {
      setAdminPasswordInput('');
      setAdminFeedback({
        type: 'ok',
        text: 'Administrator ID and security credentials updated.',
      });
    } else {
      setAdminFeedback({
        type: 'err',
        text: res.error || 'Failed to update Administrator credentials.',
      });
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    const cleanFullName = newFullName.trim();
    const cleanUsername = newUsername.trim().toLowerCase().replace(/^@+/, '');

    if (cleanFullName.length < 2) {
      setCreateError('Full name must be at least 2 characters.');
      return;
    }
    if (!/^[a-z0-9_.-]{3,32}$/.test(cleanUsername)) {
      setCreateError('Username must be 3–32 characters (letters, numbers, _, ., -).');
      return;
    }
    if (newPassword.length < 4 || newPassword.length > 60) {
      setCreateError('Password must be strictly between 4 and 60 characters.');
      return;
    }

    setCreating(true);
    const res = await onCreateUser({
      name: cleanFullName,
      username: cleanUsername,
      password: newPassword,
      email: newEmail.trim() || `${cleanUsername}@telepulse.enterprise`,
      role: newRole,
      department: newDepartment.trim() || 'Customer Support & Inbox',
      ...(newRole === 'editor'
        ? {
            permissions: { chatHistory: newChatHistoryAllowed },
            assignedPlatforms:
              newAssignedPlatforms.length > 0
                ? newAssignedPlatforms
                : [...DEFAULT_EDITOR_ASSIGNED_PLATFORMS],
          }
        : {}),
    });
    setCreating(false);

    if (!res.ok) {
      setCreateError(res.error || 'Failed to create team account.');
      return;
    }

    setIsCreateModalOpen(false);
    setCreateError(null);
    setNewFullName('');
    setNewUsername('');
    setNewPassword('');
    setNewEmail('');
    setNewChatHistoryAllowed(false);
    setNewAssignedPlatforms([...DEFAULT_EDITOR_ASSIGNED_PLATFORMS]);
    showToast(`Created approved team account @${cleanUsername} (${ROLE_LABELS[newRole]}).`);
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetPasswordUser) return;
    setResetPasswordError(null);

    if (resetPasswordValue.length < 4 || resetPasswordValue.length > 60) {
      setResetPasswordError('Password must be strictly between 4 and 60 characters.');
      return;
    }

    setBusyId(resetPasswordUser.id);
    const res = await onUpdateUser(resetPasswordUser.id, { password: resetPasswordValue });
    setBusyId(null);

    if (!res.ok) {
      setResetPasswordError(res.error || 'Failed to reset user password.');
      return;
    }
    const targetName = resetPasswordUser.username;
    setResetPasswordUser(null);
    setResetPasswordValue('');
    showToast(`Password updated for @${targetName}. Active sessions for that user were invalidated.`);
  };

  const pendingRequests = signupRequests.filter((r) => r.status === 'pending');
  const displayedRequests = requestFilter === 'pending' ? pendingRequests : signupRequests;

  const unassignedCount = contacts.filter((c) => !c.assignedModeratorId).length;
  const activeTargetModId =
    assignableTeam.find((u) => u.id === selectedTargetModId)?.id ||
    assignableTeam.find((u) => u.id === moderatorRouting.defaultModeratorId)?.id ||
    assignableTeam[0]?.id ||
    '';

  const renderMatrixBadge = (val: MatrixAccessLevel) => {
    switch (val) {
      case 'Full':
        return (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">
            Full
          </span>
        );
      case 'Yes':
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
            Yes
          </span>
        );
      case 'Limited':
      case 'Rules':
      case 'Control':
      case 'Assigned':
      case 'Permission':
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100/80 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300">
            {val}
          </span>
        );
      case 'No':
      default:
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium text-neutral-400 dark:text-neutral-500">
            No
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight text-neutral-900 dark:text-white">
              User Role Management, Approvals &amp; Access Security
            </h1>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
              {isSuperAdmin ? 'Super Admin Full Control' : 'Admin Team & Operations Control'}
            </span>
            {pendingRequests.length > 0 && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300">
                {pendingRequests.length} Pending Approval
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            Review signup applications, enforce 4–60 character credentials, manage team permissions, and configure moderator routing.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onRefreshUsers && (
            <button
              type="button"
              onClick={() => void onRefreshUsers()}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          )}
          <button
            onClick={() => setIsCreateModalOpen(true)}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 text-white shadow-md shadow-sky-600/20 transition-all"
          >
            <UserPlus className="w-4 h-4" />
            <span>Create Approved User</span>
          </button>
        </div>
      </div>

      {routingFeedback && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
          <span>{routingFeedback}</span>
        </div>
      )}

      {actionError && (
        <div className="px-4 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-medium text-rose-700 dark:text-rose-300 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-rose-500 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {/* Super Admin Google AI Studio Link & ID/Password Panel (Super Admin Only) */}
      {isSuperAdmin && (
      <div className="rounded-xl border border-amber-200 dark:border-amber-900/50 bg-white dark:bg-neutral-900 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-neutral-200 dark:border-neutral-800 bg-amber-50/50 dark:bg-amber-950/20 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
                Administrator Identity &amp; Google AI Studio Link
              </h2>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Authorized Google AI Studio account:{' '}
              <span className="font-mono font-semibold text-neutral-800 dark:text-neutral-200">
                {authorizedAdminEmail || currentUser.email}
              </span>
            </p>
          </div>

          <span
            className={`text-[11px] font-semibold px-2.5 py-1 rounded-md border ${
              adminPasswordConfigured
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                : 'bg-amber-100 dark:bg-amber-950/50 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300'
            }`}
          >
            {adminPasswordConfigured ? 'ID + Password Configured' : 'Set Admin Password (4–60 chars)'}
          </span>
        </div>

        <form onSubmit={handleAdminCredentialsSubmit} className="p-4 space-y-3">
          {adminFeedback && (
            <div
              className={`px-3 py-2 rounded-lg text-xs border ${
                adminFeedback.type === 'ok'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                  : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
              }`}
            >
              {adminFeedback.text}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-1">
                Admin ID / Username
              </label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={32}
                value={adminUsernameInput}
                onChange={(e) => setAdminUsernameInput(e.target.value)}
                className="w-full text-xs font-mono px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-1">
                Display Name
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={adminNameInput}
                onChange={(e) => setAdminNameInput(e.target.value)}
                className="w-full text-xs px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-1">
                New Admin Password (4–60 chars)
              </label>
              <div className="relative">
                <input
                  type={showAdminPassword ? 'text' : 'password'}
                  minLength={4}
                  maxLength={60}
                  autoComplete="new-password"
                  placeholder="Leave blank to keep existing"
                  value={adminPasswordInput}
                  onChange={(e) => setAdminPasswordInput(e.target.value)}
                  className="w-full text-xs font-mono px-3 pr-9 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
                />
                <button
                  type="button"
                  onClick={() => setShowAdminPassword(!showAdminPassword)}
                  className="absolute right-2.5 top-2 text-neutral-400 hover:text-neutral-200"
                >
                  {showAdminPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
              Admin can sign in via linked Google AI Studio account or Admin ID + password (4–60 chars).
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={adminSaving}
                className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-amber-600 hover:bg-amber-500 text-white disabled:opacity-50 transition-colors"
              >
                {adminSaving ? 'Saving...' : 'Update Admin Credentials'}
              </button>
            </div>
          </div>
        </form>

        {/* Login Page Telegram Contact Icon Config */}
        {onUpdateAdminTelegramContact && (
          <div className="p-4 border-t border-neutral-200 dark:border-neutral-800 bg-sky-50/30 dark:bg-sky-950/10 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Send className="w-4 h-4 text-[#26A5E4]" />
                <div>
                  <h3 className="text-xs font-bold text-neutral-900 dark:text-white">
                    Login Page Telegram Contact Button
                  </h3>
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    Controls the Telegram Contact button shown to users beneath the login &amp; signup icons.
                  </p>
                </div>
              </div>
            </div>

            {tgContactFeedback && (
              <div
                className={`px-3 py-2 rounded-lg text-xs border ${
                  tgContactFeedback.type === 'ok'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                }`}
              >
                {tgContactFeedback.text}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-1">
                  Button Label
                </label>
                <input
                  type="text"
                  value={tgContactLabel}
                  onChange={(e) => setTgContactLabel(e.target.value)}
                  placeholder="Contact Admin"
                  className="w-full text-xs px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-1">
                  Telegram @Username
                </label>
                <input
                  type="text"
                  value={tgContactHandle}
                  onChange={(e) => setTgContactHandle(e.target.value)}
                  placeholder="@Admin4141"
                  className="w-full text-xs font-mono px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-1">
                  Telegram URL (https://t.me/...)
                </label>
                <input
                  type="url"
                  value={tgContactUrl}
                  onChange={(e) => setTgContactUrl(e.target.value)}
                  placeholder="https://t.me/Admin4141"
                  className="w-full text-xs font-mono px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={tgContactSaving}
                onClick={async () => {
                  setTgContactFeedback(null);
                  setTgContactSaving(true);
                  const res = await onUpdateAdminTelegramContact({
                    handle: tgContactHandle.trim(),
                    url: tgContactUrl.trim(),
                    label: tgContactLabel.trim() || 'Contact Admin',
                  });
                  setTgContactSaving(false);
                  if (res.ok) {
                    setTgContactFeedback({
                      type: 'ok',
                      text: 'Login page Telegram Contact link saved.',
                    });
                  } else {
                    setTgContactFeedback({
                      type: 'err',
                      text: res.error || 'Failed to update Telegram Contact link.',
                    });
                  }
                }}
                className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-[#26A5E4] hover:bg-[#1e96d1] text-white disabled:opacity-50"
              >
                {tgContactSaving ? 'Saving...' : 'Save Telegram Contact Button'}
              </button>
            </div>
          </div>
        )}
      </div>
      )}

      {/* Pending Signup Approval Queue */}
      <div className="rounded-xl border border-sky-200 dark:border-sky-900/50 bg-white dark:bg-neutral-900 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-sky-50/40 dark:bg-sky-950/20">
          <div>
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
                Signup Approval Queue ({pendingRequests.length} Pending)
              </h2>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Applicants remain completely blocked from accessing the website until approved here.
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setRequestFilter('pending')}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${
                requestFilter === 'pending'
                  ? 'bg-sky-600 text-white border-sky-600'
                  : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300'
              }`}
            >
              Pending ({pendingRequests.length})
            </button>
            <button
              type="button"
              onClick={() => setRequestFilter('all')}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${
                requestFilter === 'all'
                  ? 'bg-sky-600 text-white border-sky-600'
                  : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300'
              }`}
            >
              All History ({signupRequests.length})
            </button>
          </div>
        </div>

        <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
          {displayedRequests.length === 0 ? (
            <div className="p-6 text-center text-xs text-neutral-500 dark:text-neutral-400">
              No {requestFilter === 'pending' ? 'pending signup applications' : 'signup applications'} right now.
            </div>
          ) : (
            displayedRequests.map((reqItem) => {
              const selectedRole = approvalRoles[reqItem.id] || reqItem.requestedRole;
              return (
                <div
                  key={reqItem.id}
                  className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-neutral-900 dark:text-white">
                        {reqItem.name}
                      </span>
                      <span className="text-[11px] font-mono text-sky-600 dark:text-sky-400 bg-sky-50 dark:bg-sky-950 px-1.5 py-0.5 leading-none rounded">
                        @{reqItem.username}
                      </span>
                      <span
                        className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded ${
                          reqItem.status === 'pending'
                            ? 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300'
                            : reqItem.status === 'approved'
                            ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                            : 'bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {reqItem.status}
                      </span>
                      {reqItem.signupPlatform && (
                        <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300">
                          {reqItem.signupPlatform}
                        </span>
                      )}
                      {reqItem.optInConsent && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">
                          Opt-In Consent
                        </span>
                      )}
                      {reqItem.signupPlatform === 'telegram' && (
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                            reqItem.telegramStartVerified
                              ? 'bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300'
                              : 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {reqItem.telegramStartVerified
                            ? `Bot /start Verified${reqItem.telegramUsername ? ` (@${reqItem.telegramUsername})` : ''}`
                            : 'Awaiting Bot /start'}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      {reqItem.email}
                      {reqItem.phoneNumber ? ` · ${reqItem.phoneNumber}` : ''}
                      {reqItem.platformHandle ? ` · ${reqItem.platformHandle}` : ''}
                      {' · '}
                      {reqItem.department} · Submitted {new Date(reqItem.createdAt).toLocaleString()}
                    </div>
                    {reqItem.reason && (
                      <div className="text-[11px] text-neutral-600 dark:text-neutral-300 italic">
                        “{reqItem.reason}”
                      </div>
                    )}
                  </div>

                  {reqItem.status === 'pending' ? (
                    <div className="flex flex-col items-end gap-2 shrink-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={selectedRole}
                          onChange={(e) =>
                            setApprovalRoles((prev) => ({
                              ...prev,
                              [reqItem.id]: e.target.value as 'admin' | 'moderator' | 'editor' | 'member',
                            }))
                          }
                          className="text-xs px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 font-medium"
                        >
                          <option value="member">Approve as Member</option>
                          <option value="moderator">Approve as Moderator</option>
                          <option value="editor">Approve as Editor</option>
                          {isSuperAdmin && <option value="admin">Approve as Admin</option>}
                        </select>

                        <button
                          type="button"
                          disabled={busyId === reqItem.id}
                          onClick={async () => {
                            setBusyId(reqItem.id);
                            const editorPlats =
                              approvalPlatforms[reqItem.id] || [...DEFAULT_EDITOR_ASSIGNED_PLATFORMS];
                            const res = await onApproveSignup(
                              reqItem.id,
                              selectedRole,
                              selectedRole === 'editor'
                                ? {
                                    permissions: { chatHistory: Boolean(approvalChatHistory[reqItem.id]) },
                                    assignedPlatforms: editorPlats,
                                  }
                                : undefined
                            );
                            setBusyId(null);
                            if (res.ok) {
                              showToast(`Approved @${reqItem.username} as ${ROLE_LABELS[selectedRole]}.`);
                            } else {
                              setActionError(res.error || 'Failed to approve application.');
                            }
                          }}
                          className="flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>Approve</span>
                        </button>

                        <button
                          type="button"
                          disabled={busyId === reqItem.id}
                          onClick={async () => {
                            setBusyId(reqItem.id);
                            const res = await onRejectSignup(reqItem.id);
                            setBusyId(null);
                            if (res.ok) {
                              showToast(`Declined signup request for @${reqItem.username}.`);
                            } else {
                              setActionError(res.error || 'Failed to decline application.');
                            }
                          }}
                          className="flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50"
                        >
                          <UserX className="w-3.5 h-3.5" />
                          <span>Decline</span>
                        </button>
                      </div>

                      {selectedRole === 'editor' && (
                        <div className="p-2.5 rounded-lg border border-cyan-200 dark:border-cyan-900/50 bg-cyan-50/50 dark:bg-cyan-950/20 text-[11px] space-y-1.5 max-w-md">
                          <label className="flex items-center gap-1.5 font-semibold text-neutral-800 dark:text-neutral-200 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(approvalChatHistory[reqItem.id])}
                              onChange={(e) =>
                                setApprovalChatHistory((prev) => ({
                                  ...prev,
                                  [reqItem.id]: e.target.checked,
                                }))
                              }
                              className="accent-cyan-600"
                            />
                            <span>Grant Chat History Access (Permission)</span>
                          </label>
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="text-[10px] text-neutral-500 mr-1">Assigned Platforms:</span>
                            {ALL_ASSIGNABLE_PLATFORMS.map((plat) => {
                              const currentPlats =
                                approvalPlatforms[reqItem.id] || DEFAULT_EDITOR_ASSIGNED_PLATFORMS;
                              const checked = currentPlats.includes(plat);
                              return (
                                <button
                                  key={plat}
                                  type="button"
                                  onClick={() => {
                                    const next = checked
                                      ? currentPlats.filter((p) => p !== plat)
                                      : [...currentPlats, plat];
                                    setApprovalPlatforms((prev) => ({ ...prev, [reqItem.id]: next }));
                                  }}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border transition-colors ${
                                    checked
                                      ? 'bg-cyan-600 text-white border-cyan-600'
                                      : 'bg-white dark:bg-neutral-900 text-neutral-500 border-neutral-300 dark:border-neutral-700'
                                  }`}
                                >
                                  {plat.replace('_', ' ')}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-[11px] text-neutral-400 font-mono">
                      {reqItem.reviewNote || reqItem.status}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Opt-In & Promotional Leads Directory (from 8-Platform Sign-Ups & Manual Entries) */}
      <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-white dark:bg-neutral-900 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-emerald-50/40 dark:bg-emerald-950/20">
          <div>
            <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
              Opt-In &amp; Promotional User List ({optInLeads.length})
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Users captured from the 8-platform login signup applications and promotional opt-ins.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {optInLeads.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const pool =
                    selectedOptInIds.length > 0
                      ? optInLeads.filter((l) => selectedOptInIds.includes(l.id))
                      : optInLeads;
                  exportToExcel(
                    pool.map((l) => ({
                      Name: l.name,
                      Platform: l.platform,
                      Email: l.email || '',
                      Phone_Number: l.phoneNumber || '',
                      Handle: l.handle || '',
                      Opt_In_Status: l.optInStatus,
                      Approval_Status: l.approvalStatus,
                      Source: l.source || '',
                      Captured_At: l.createdAt,
                    })),
                    `telepulse_optin_promotional_list_${new Date().toISOString().slice(0, 10)}`
                  );
                  showToast(`Exported ${pool.length} Opt-In & Promotional lead(s) to Excel (.xlsx).`);
                }}
                className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 text-white"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Download Excel (.xlsx)</span>
              </button>
            )}
            {onUseOptInLeadsAsContacts && optInLeads.length > 0 && (
              <button
                type="button"
                disabled={promotingOptIn}
                onClick={async () => {
                  setPromotingOptIn(true);
                  const res = await onUseOptInLeadsAsContacts(
                    selectedOptInIds.length > 0 ? selectedOptInIds : undefined
                  );
                  setPromotingOptIn(false);
                  if (res.ok) {
                    setSelectedOptInIds([]);
                    showToast(`Synced ${res.count ?? optInLeads.length} lead(s) to Contact Management for promotional messaging.`);
                  } else {
                    setActionError(res.error || 'Could not add opt-in leads to Contacts.');
                  }
                }}
                className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {promotingOptIn
                    ? 'Syncing...'
                    : selectedOptInIds.length > 0
                    ? `Use Selected (${selectedOptInIds.length}) as Promotional Contacts`
                    : 'Use All as Promotional Contacts'}
                </span>
              </button>
            )}
            {onRefreshOptInLeads && (
              <button
                type="button"
                onClick={() => onRefreshOptInLeads()}
                className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Refresh</span>
              </button>
            )}
            {onCreateOptInLead && (
              <button
                type="button"
                onClick={() => setShowAddLeadForm((p) => !p)}
                className="flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>{showAddLeadForm ? 'Close' : 'Add Opt-In Lead'}</span>
              </button>
            )}
          </div>
        </div>

        {showAddLeadForm && onCreateOptInLead && (
          <div className="p-4 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
              <input
                type="text"
                placeholder="Full Name *"
                value={leadName}
                onChange={(e) => setLeadName(e.target.value)}
                className="text-xs px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
              />
              <select
                value={leadPlatform}
                onChange={(e) => setLeadPlatform(e.target.value as any)}
                className="text-xs px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
              >
                <option value="telegram">Telegram</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="viber">Viber</option>
                <option value="facebook">Facebook</option>
                <option value="tiktok">TikTok</option>
                <option value="gmail">Gmail</option>
                <option value="snapchat">Snapchat</option>
                <option value="instagram">Instagram</option>
                <option value="manual">Manual</option>
              </select>
              <input
                type="email"
                placeholder="Email"
                value={leadEmail}
                onChange={(e) => setLeadEmail(e.target.value)}
                className="text-xs px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
              />
              <input
                type="text"
                placeholder="Phone (+1...)"
                value={leadPhone}
                onChange={(e) => setLeadPhone(e.target.value)}
                className="text-xs px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
              />
              <input
                type="text"
                placeholder="@Handle"
                value={leadHandle}
                onChange={(e) => setLeadHandle(e.target.value)}
                className="text-xs px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={leadSaving || !leadName.trim()}
                onClick={async () => {
                  setLeadSaving(true);
                  const res = await onCreateOptInLead({
                    name: leadName.trim(),
                    platform: leadPlatform,
                    email: leadEmail.trim() || undefined,
                    phoneNumber: leadPhone.trim() || undefined,
                    handle: leadHandle.trim() || undefined,
                    source: 'Admin Opt-In Entry',
                  });
                  setLeadSaving(false);
                  if (res.ok) {
                    setLeadName('');
                    setLeadEmail('');
                    setLeadPhone('');
                    setLeadHandle('');
                    setShowAddLeadForm(false);
                    showToast('Opt-in lead added to promotional list.');
                  } else {
                    setActionError(res.error || 'Failed to add opt-in lead.');
                  }
                }}
                className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50"
              >
                {leadSaving ? 'Saving...' : 'Save Opt-In Lead'}
              </button>
            </div>
          </div>
        )}

        <div className="p-3 border-b border-neutral-100 dark:border-neutral-800 flex flex-wrap items-center gap-2">
          <input
            type="text"
            placeholder="Search opt-in leads by name, email, phone, handle..."
            value={optInSearch}
            onChange={(e) => setOptInSearch(e.target.value)}
            className="flex-1 min-w-[200px] text-xs px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
          />
          <select
            value={optInPlatformFilter}
            onChange={(e) => setOptInPlatformFilter(e.target.value)}
            className="text-xs px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
          >
            <option value="all">All Platforms</option>
            <option value="telegram">Telegram</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="viber">Viber</option>
            <option value="facebook">Facebook</option>
            <option value="tiktok">TikTok</option>
            <option value="gmail">Gmail</option>
            <option value="snapchat">Snapchat</option>
            <option value="instagram">Instagram</option>
            <option value="manual">Manual</option>
          </select>
        </div>

        <div className="divide-y divide-neutral-100 dark:divide-neutral-800 max-h-80 overflow-y-auto">
          {(() => {
            const q = optInSearch.trim().toLowerCase();
            const filteredLeads = optInLeads.filter((l) => {
              if (optInPlatformFilter !== 'all' && l.platform !== optInPlatformFilter) return false;
              if (!q) return true;
              return (
                l.name.toLowerCase().includes(q) ||
                (l.email || '').toLowerCase().includes(q) ||
                (l.phoneNumber || '').toLowerCase().includes(q) ||
                (l.handle || '').toLowerCase().includes(q)
              );
            });
            if (filteredLeads.length === 0) {
              return (
                <div className="p-6 text-center text-xs text-neutral-500 dark:text-neutral-400">
                  No opt-in leads match the current filter.
                </div>
              );
            }
            return filteredLeads.map((lead) => {
              const chatTarget = lead.phoneNumber || lead.handle || lead.email || lead.name;
              const chatPlat: MessagingPlatform =
                lead.platform === 'whatsapp' ||
                lead.platform === 'viber' ||
                lead.platform === 'tiktok' ||
                lead.platform === 'snapchat'
                  ? lead.platform
                  : lead.platform === 'facebook'
                  ? 'messenger'
                  : 'telegram';
              return (
                <div
                  key={lead.id}
                  className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-neutral-50/50 dark:hover:bg-neutral-800/30"
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={selectedOptInIds.includes(lead.id)}
                      onChange={(e) =>
                        setSelectedOptInIds((prev) =>
                          e.target.checked ? [...prev, lead.id] : prev.filter((id) => id !== lead.id)
                        )
                      }
                      aria-label={`Select ${lead.name}`}
                      className="mt-1 rounded border-neutral-400 text-emerald-600 cursor-pointer"
                    />
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-neutral-900 dark:text-white">{lead.name}</span>
                        <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300">
                          {lead.platform}
                        </span>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                            lead.optInStatus === 'explicit_opt_in'
                              ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                              : 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {lead.optInStatus.replace(/_/g, ' ')}
                        </span>
                        <span
                          className={`text-[10px] uppercase font-semibold px-2 py-0.5 rounded ${
                            lead.approvalStatus === 'approved'
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                              : lead.approvalStatus === 'rejected'
                              ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                              : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                          }`}
                        >
                          {lead.approvalStatus}
                        </span>
                      </div>
                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                        {[lead.email, lead.phoneNumber, lead.handle, lead.source].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {onApproveOptInLead && lead.approvalStatus !== 'approved' && (
                      <button
                        type="button"
                        disabled={approvingLeadId === lead.id}
                        onClick={async () => {
                          setApprovingLeadId(lead.id);
                          const res = await onApproveOptInLead(lead.id, 'approve');
                          setApprovingLeadId(null);
                          if (res.ok) showToast(`Approved "${lead.name}" (${lead.platform}).`);
                          else setActionError(res.error || 'Failed to approve opt-in lead.');
                        }}
                        className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        <span>{approvingLeadId === lead.id ? 'Approving...' : 'Approve'}</span>
                      </button>
                    )}
                    {isTeamManager && onStartChatWithLead && chatTarget && (
                      <button
                        type="button"
                        onClick={() =>
                          void onStartChatWithLead({
                            target: chatTarget,
                            name: lead.name,
                            platform: chatPlat,
                          })
                        }
                        className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-sky-200 dark:border-sky-800 text-sky-600 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/30"
                      >
                        <MessageSquare className="w-3 h-3" />
                        <span>Live Chat</span>
                      </button>
                    )}
                    {onDeleteOptInLead && (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await onDeleteOptInLead(lead.id);
                          if (res.ok) {
                            setSelectedOptInIds((prev) => prev.filter((id) => id !== lead.id));
                            showToast(`Removed "${lead.name}" from Opt-In list.`);
                          } else {
                            setActionError(res.error || 'Failed to delete opt-in lead.');
                          }
                        }}
                        className="p-1.5 text-neutral-400 hover:text-rose-500 rounded-lg"
                        title="Delete Application / Remove Opt-In Lead"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            });
          })()}
        </div>
      </div>

      {/* Registered Team Accounts (No Plaintext Passwords Exposed) */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-400">
              Approved &amp; Managed Accounts ({allUsers.length})
            </h2>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 tabular-nums">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              <span>{allUsers.filter((u) => u.isOnline || u.id === currentUser.id).length} Online</span>
              <span className="text-neutral-400">·</span>
              <span className="w-2 h-2 rounded-full bg-rose-500" />
              <span className="text-rose-700 dark:text-rose-300">
                {allUsers.filter((u) => !(u.isOnline || u.id === currentUser.id)).length} Offline
              </span>
            </span>
          </div>
          <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-mono flex items-center gap-1">
            <Lock className="w-3 h-3" />
            <span>Scrypt Hashed · 4–60 Char Policy</span>
          </span>
        </div>

        <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
          {allUsers.map((user) => {
            const isRootAdmin = user.id === 'usr_admin' || user.role === 'super_admin';
            const isSelf = user.id === currentUser.id;
            const lockAccountControls = isRootAdmin || isSelf || !canModifyUser(currentUser, user.role);
            const isSuspended = user.status === 'suspended';
            const isUserOnline = Boolean(user.isOnline || isSelf);
            const editorAssignedPlats = user.role === 'editor' ? getEffectiveAssignedPlatforms(user) : [];
            return (
              <div
                key={user.id}
                className="p-4 flex flex-col gap-3 hover:bg-neutral-50/50 dark:hover:bg-neutral-800/40 transition-colors"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="relative shrink-0">
                    <img
                      src={user.avatar}
                      alt={user.name}
                      className="w-10 h-10 rounded-full object-cover ring-1 ring-neutral-300 dark:ring-neutral-700"
                    />
                    <span
                      title={isUserOnline ? 'Online' : 'Offline'}
                      className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full ring-2 ring-white dark:ring-neutral-900 ${
                        isUserOnline ? 'bg-emerald-500' : 'bg-rose-500'
                      }`}
                    />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-neutral-900 dark:text-white">
                        {user.name}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          isUserOnline
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                            : 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            isUserOnline ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'
                          }`}
                        />
                        <span>{isUserOnline ? 'Online' : 'Offline'}</span>
                      </span>
                      <span className="text-[11px] font-mono text-sky-600 dark:text-sky-400 bg-sky-50 dark:bg-sky-950 px-1.5 py-0.5 leading-none rounded font-semibold">
                        @{user.username}
                      </span>
                      {user.googleLinked && (
                        <span className="text-[11px] px-1.5 py-0.5 leading-none rounded bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 font-semibold">
                          Google AI Studio Linked
                        </span>
                      )}
                      {isSuspended ? (
                        <span className="text-[11px] px-1.5 py-0.5 leading-none rounded bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 font-semibold">
                          Suspended
                        </span>
                      ) : (
                        <span className="text-[11px] px-1.5 py-0.5 leading-none rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 font-semibold">
                          Approved
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-neutral-400 mt-0.5">
                      {user.email} · {user.department} · ID: <span className="font-mono">{user.id}</span>
                      {!isUserOnline && user.lastActiveAt && (
                        <> · Last seen {new Date(user.lastActiveAt).toLocaleString()}</>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {lockAccountControls ? (
                    <span className="text-[10px] uppercase font-bold tracking-wider px-2.5 py-1 rounded bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-400">
                      {ROLE_LABELS[user.role] || user.role}{isRootAdmin ? ' (root)' : isSelf ? ' (you)' : ''}
                    </span>
                  ) : (
                    <>
                      <select
                        value={user.role}
                        disabled={busyId === user.id}
                        onChange={async (e) => {
                          const nextRole = e.target.value as 'admin' | 'moderator' | 'editor' | 'member';
                          setBusyId(user.id);
                          const res = await onUpdateUser(user.id, { role: nextRole });
                          setBusyId(null);
                          if (res.ok) showToast(`Updated @${user.username} role to ${ROLE_LABELS[nextRole]}.`);
                          else setActionError(res.error || 'Failed to update role.');
                        }}
                        className="text-xs px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-800 dark:text-neutral-200 font-semibold"
                      >
                        {isSuperAdmin && <option value="admin">Admin</option>}
                        <option value="editor">Editor</option>
                        <option value="moderator">Moderator</option>
                        <option value="member">Member</option>
                      </select>

                      <button
                        type="button"
                        disabled={busyId === user.id}
                        onClick={() => {
                          setResetPasswordUser(user);
                          setResetPasswordValue('');
                          setResetPasswordError(null);
                        }}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300"
                      >
                        Reset Password
                      </button>

                      <button
                        type="button"
                        disabled={busyId === user.id}
                        onClick={async () => {
                          const nextStatus: UserAccountStatus = isSuspended ? 'approved' : 'suspended';
                          setBusyId(user.id);
                          const res = await onUpdateUser(user.id, { status: nextStatus });
                          setBusyId(null);
                          if (res.ok) {
                            showToast(
                              nextStatus === 'suspended'
                                ? `Suspended @${user.username} and revoked active sessions.`
                                : `Reactivated @${user.username}.`
                            );
                          } else {
                            setActionError(res.error || 'Failed to update status.');
                          }
                        }}
                        className={`flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                          isSuspended
                            ? 'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                            : 'border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30'
                        }`}
                      >
                        <Ban className="w-3.5 h-3.5" />
                        <span>{isSuspended ? 'Reactivate' : 'Suspend'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={busyId === user.id}
                        onClick={async () => {
                          setBusyId(user.id);
                          const res = await onDeleteUser(user.id);
                          setBusyId(null);
                          if (res.ok) showToast(`Deleted account @${user.username}.`);
                          else setActionError(res.error || 'Failed to delete user.');
                        }}
                        className="p-1.5 text-neutral-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 rounded transition-colors"
                        title="Delete User"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
                </div>

                {user.role === 'editor' && !lockAccountControls && (
                  <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800/70 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <label className="inline-flex items-center gap-1.5 font-semibold text-neutral-700 dark:text-neutral-200 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={busyId === user.id}
                        checked={Boolean(user.permissions?.chatHistory)}
                        onChange={async (e) => {
                          const enabled = e.target.checked;
                          setBusyId(user.id);
                          const res = await onUpdateUser(user.id, {
                            permissions: { chatHistory: enabled },
                          });
                          setBusyId(null);
                          if (res.ok) {
                            showToast(
                              `${enabled ? 'Granted' : 'Revoked'} Chat History permission for @${user.username}.`
                            );
                          } else {
                            setActionError(res.error || 'Failed to update Editor Chat History permission.');
                          }
                        }}
                        className="accent-cyan-600"
                      />
                      <span>Chat History Permission ({user.permissions?.chatHistory ? 'Enabled' : 'Disabled'})</span>
                    </label>

                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-[10px] text-neutral-500 mr-1">Assigned Platforms:</span>
                      {ALL_ASSIGNABLE_PLATFORMS.map((plat) => {
                        const active = editorAssignedPlats.includes(plat);
                        return (
                          <button
                            key={plat}
                            type="button"
                            disabled={busyId === user.id}
                            onClick={async () => {
                              const next = active
                                ? editorAssignedPlats.filter((p) => p !== plat)
                                : [...editorAssignedPlats, plat];
                              if (next.length === 0) {
                                setActionError('Editor must retain at least 1 assigned platform.');
                                return;
                              }
                              setBusyId(user.id);
                              const res = await onUpdateUser(user.id, { assignedPlatforms: next });
                              setBusyId(null);
                              if (res.ok) {
                                showToast(`Updated assigned platforms for @${user.username}.`);
                              } else {
                                setActionError(res.error || 'Failed to update assigned platforms.');
                              }
                            }}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border transition-colors ${
                              active
                                ? 'bg-cyan-600 text-white border-cyan-600'
                                : 'bg-white dark:bg-neutral-950 text-neutral-500 border-neutral-300 dark:border-neutral-700 hover:border-cyan-400'
                            }`}
                          >
                            {plat.replace('_', ' ')}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Multi-Role Contact Assignment & Instant Reply Routing Engine */}
      <div className="rounded-xl border border-purple-200 dark:border-purple-900/50 bg-white dark:bg-neutral-900 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-purple-50/50 dark:bg-purple-950/20">
          <div>
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-purple-600 dark:text-purple-400" />
              <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
                Contact Assignment &amp; Multi-Role Distribution Engine
              </h2>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Super Admins &amp; Admins can assign or distribute contacts across Member, Moderator, Editor, and Admin accounts for Shared Inbox Live Chat responses.
            </p>
          </div>

          <button
            type="button"
            onClick={() => onUpdateModeratorRouting({ enabled: !moderatorRouting.enabled })}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors shrink-0 ${
              moderatorRouting.enabled
                ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-500'
                : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700'
            }`}
          >
            {moderatorRouting.enabled ? 'System Enabled' : 'Enable Routing System'}
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-1.5">
                Routing Strategy
              </label>
              <select
                value={moderatorRouting.mode}
                onChange={(e) => onUpdateModeratorRouting({ mode: e.target.value as ModeratorRoutingMode })}
                className="w-full text-xs px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 font-medium"
              >
                <option value="specific_moderator">Route All to Specific User</option>
                <option value="round_robin">Even Round-Robin Across Selected Roles</option>
                <option value="manual">Manual Assignment Only</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-1.5">
                Target User (Any Role)
              </label>
              <select
                value={activeTargetModId}
                onChange={(e) => {
                  setSelectedTargetModId(e.target.value);
                  onUpdateModeratorRouting({ defaultModeratorId: e.target.value });
                }}
                className="w-full text-xs px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 font-medium"
              >
                {assignableTeam.length === 0 ? (
                  <option value="">No active team users yet</option>
                ) : (
                  assignableTeam.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} (@{u.username} · {u.role.toUpperCase()})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="flex flex-col justify-center gap-2 pt-1">
              <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={moderatorRouting.autoRouteNewContacts}
                  onChange={(e) => onUpdateModeratorRouting({ autoRouteNewContacts: e.target.checked })}
                  className="rounded border-neutral-300 dark:border-neutral-700 text-purple-600"
                />
                <span>Auto-route new CRM leads &amp; imports</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={moderatorRouting.autoRouteInboundMessages}
                  onChange={(e) => onUpdateModeratorRouting({ autoRouteInboundMessages: e.target.checked })}
                  className="rounded border-neutral-300 dark:border-neutral-700 text-purple-600"
                />
                <span>Auto-route incoming Telegram messages</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
            <span className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mr-1">
              Distribution Role Pool:
            </span>
            {(['member', 'moderator', 'editor', 'admin'] as UserRole[]).map((roleKey) => {
              const count = assignableTeam.filter((u) => u.role === roleKey).length;
              const checked = selectedDistRoles.includes(roleKey);
              return (
                <label
                  key={roleKey}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] cursor-pointer transition-colors ${
                    checked
                      ? 'border-purple-400 dark:border-purple-600 bg-purple-50 dark:bg-purple-950/30 text-purple-700 dark:text-purple-300 font-semibold'
                      : 'border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-400'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? Array.from(new Set([...selectedDistRoles, roleKey]))
                        : selectedDistRoles.filter((r) => r !== roleKey);
                      setSelectedDistRoles(next);
                      onUpdateModeratorRouting({ targetRoles: next });
                    }}
                    className="accent-purple-600"
                  />
                  <span className="capitalize">{roleKey}</span>
                  <span className="text-[10px] opacity-70 tabular-nums">({count})</span>
                </label>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
            <button
              type="button"
              disabled={!activeTargetModId || contacts.length === 0}
              onClick={() => {
                const targetUser = assignableTeam.find((u) => u.id === activeTargetModId);
                onRouteContactsToModerator(activeTargetModId, 'all');
                showToast(`All ${contacts.length} contacts assigned to ${targetUser?.name || 'User'} (${targetUser?.role || ''}).`);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Assign All Contacts ({contacts.length})</span>
            </button>

            <button
              type="button"
              disabled={!activeTargetModId || unassignedCount === 0}
              onClick={() => {
                const targetUser = assignableTeam.find((u) => u.id === activeTargetModId);
                onRouteContactsToModerator(activeTargetModId, 'unassigned');
                showToast(`Assigned ${unassignedCount} unassigned thread(s) to ${targetUser?.name || 'User'} (${targetUser?.role || ''}).`);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-purple-200 dark:border-purple-800 bg-purple-50 dark:bg-purple-950/30 text-purple-700 dark:text-purple-300 hover:bg-purple-100 dark:hover:bg-purple-900/50 disabled:opacity-50 transition-colors"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>Assign Unassigned Only ({unassignedCount})</span>
            </button>

            <button
              type="button"
              disabled={
                contacts.length === 0 ||
                selectedDistRoles.length === 0 ||
                assignableTeam.filter((u) => selectedDistRoles.includes(u.role)).length === 0
              }
              onClick={() => {
                const poolCount = assignableTeam.filter((u) => selectedDistRoles.includes(u.role)).length;
                onDistributeRoundRobin('all', selectedDistRoles);
                showToast(
                  `Distributed all ${contacts.length} threads evenly across ${poolCount} user(s) (${selectedDistRoles.join(', ')}).`
                );
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50 transition-colors"
            >
              <Shuffle className="w-3.5 h-3.5 text-sky-500" />
              <span>Distribute Evenly Across Selected Roles</span>
            </button>
          </div>

          {assignableTeam.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
              {assignableTeam.map((member) => {
                const assignedThreads = contacts.filter((c) => c.assignedModeratorId === member.id);
                const isDefault = moderatorRouting.defaultModeratorId === member.id;
                const isMemberOnline = Boolean(member.isOnline || member.id === currentUser.id);
                return (
                  <div
                    key={member.id}
                    className="p-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="relative shrink-0">
                        <img
                          src={member.avatar}
                          alt={member.name}
                          className="w-8 h-8 rounded-full object-cover ring-1 ring-purple-300 dark:ring-purple-700"
                        />
                        <span
                          title={isMemberOnline ? 'Online' : 'Offline'}
                          className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-white dark:ring-neutral-950 ${
                            isMemberOnline ? 'bg-emerald-500' : 'bg-rose-500'
                          }`}
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                            {member.name}
                          </span>
                          <span className="text-[11px] font-semibold uppercase px-1.5 py-0.5 leading-none rounded bg-neutral-200 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 shrink-0">
                            {member.role}
                          </span>
                          {isDefault && (
                            <span className="text-[11px] font-semibold px-1.5 py-0.5 leading-none rounded bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300 shrink-0">
                              Primary
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums">
                          <span className={isMemberOnline ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-rose-500'}>
                            {isMemberOnline ? 'Online' : 'Offline'}
                          </span>{' '}
                          · @{member.username} ·{' '}
                          <strong className="text-neutral-800 dark:text-neutral-200">
                            {assignedThreads.length}
                          </strong>{' '}
                          assigned threads
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenModeratorInbox(member.id)}
                      className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-purple-600 dark:text-purple-400 hover:border-purple-400 transition-colors shrink-0"
                    >
                      <MessageSquare className="w-3 h-3" />
                      <span>Open Chat</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 2. Role Permission Matrix (Matches Exact 5-Role Policy) */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            Role Permission Matrix
          </h2>
          <span className="text-[11px] text-neutral-400">
            Active Enforcement across Website Settings, Integrations, Campaigns, Contacts, Filtering, Broadcast &amp; Live Chat
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-neutral-50 dark:bg-neutral-950 border-b border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-400">
              <tr>
                <th className="py-2.5 px-4 font-semibold">Features</th>
                {USER_ROLES.map((roleKey) => (
                  <th
                    key={roleKey}
                    className={`py-2.5 px-3 text-center font-bold whitespace-nowrap ${
                      roleKey === 'super_admin'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : roleKey === 'admin'
                        ? 'text-amber-600 dark:text-amber-400'
                        : roleKey === 'editor'
                        ? 'text-cyan-600 dark:text-cyan-400'
                        : roleKey === 'moderator'
                        ? 'text-purple-600 dark:text-purple-400'
                        : 'text-sky-600 dark:text-sky-400'
                    }`}
                  >
                    {ROLE_LABELS[roleKey]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/60 font-normal">
              {ROLE_PERMISSION_MATRIX.map((row) => (
                <tr key={row.key} className="hover:bg-neutral-50/50 dark:hover:bg-neutral-800/40">
                  <td className="py-3 px-4 text-neutral-800 dark:text-neutral-200">
                    <div className="font-semibold">{row.feature}</div>
                    <div className="text-[10px] text-neutral-400 mt-0.5">{row.description}</div>
                  </td>
                  {USER_ROLES.map((roleKey) => (
                    <td key={roleKey} className="py-3 px-3 text-center whitespace-nowrap">
                      {renderMatrixBadge(row.values[roleKey])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* CREATE NEW USER MODAL (ADMIN ONLY) */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-sky-500" />
                <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
                  Create Approved Team User
                </h3>
              </div>
              <button
                onClick={() => setIsCreateModalOpen(false)}
                className="text-neutral-400 hover:text-neutral-200"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Directly provision an approved account with a username, 4–60 character password, and role.
            </p>

            <form onSubmit={handleCreateSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  placeholder="Full name"
                  value={newFullName}
                  onChange={(e) => setNewFullName(e.target.value)}
                  className="w-full text-xs px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                    Username
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={32}
                    placeholder="3-32 chars"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    className="w-full text-xs font-mono px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                    Password (4–60 chars)
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={4}
                      maxLength={60}
                      autoComplete="new-password"
                      placeholder="4–60 characters"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full text-xs font-mono px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 pr-8"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-2 top-2 text-neutral-400 hover:text-neutral-200"
                    >
                      {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Role Assignment
                </label>
                <select
                  value={newRole}
                  onChange={(e) =>
                    setNewRole(e.target.value as 'admin' | 'moderator' | 'editor' | 'member')
                  }
                  className="w-full text-xs px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 font-semibold"
                >
                  {isSuperAdmin && (
                    <option value="admin">
                      Admin — Limited website settings, integration rules, team (Editor/Moderator) &amp; control ops
                    </option>
                  )}
                  <option value="editor">
                    Editor — Assigned platform integrations, campaigns, contacts, filtering, broadcast &amp; live chat
                  </option>
                  <option value="moderator">
                    Moderator — Campaigns, contacts, filtering, broadcast, live chat, chat history &amp; fullscreen chat
                  </option>
                  <option value="member">
                    Member — Live chat &amp; fullscreen chat only
                  </option>
                </select>
              </div>

              {newRole === 'editor' && (
                <div className="p-3 rounded-xl border border-cyan-200 dark:border-cyan-900/50 bg-cyan-50/50 dark:bg-cyan-950/20 space-y-2">
                  <label className="flex items-center gap-2 text-xs font-semibold text-neutral-800 dark:text-neutral-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newChatHistoryAllowed}
                      onChange={(e) => setNewChatHistoryAllowed(e.target.checked)}
                      className="accent-cyan-600"
                    />
                    <span>Grant Chat History Access (Permission)</span>
                  </label>
                  <div>
                    <div className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                      Assigned Platforms (Editor Scope)
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {ALL_ASSIGNABLE_PLATFORMS.map((plat) => {
                        const checked = newAssignedPlatforms.includes(plat);
                        return (
                          <button
                            key={plat}
                            type="button"
                            onClick={() => {
                              setNewAssignedPlatforms((prev) =>
                                checked ? prev.filter((p) => p !== plat) : [...prev, plat]
                              );
                            }}
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold border transition-colors ${
                              checked
                                ? 'bg-cyan-600 text-white border-cyan-600'
                                : 'bg-white dark:bg-neutral-900 text-neutral-500 border-neutral-300 dark:border-neutral-700'
                            }`}
                          >
                            {plat.replace('_', ' ')}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    placeholder="user@company.com"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    className="w-full text-xs px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                    Department
                  </label>
                  <input
                    type="text"
                    value={newDepartment}
                    onChange={(e) => setNewDepartment(e.target.value)}
                    className="w-full text-xs px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
                  />
                </div>
              </div>

              {createError && (
                <div className="p-2.5 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300">
                  {createError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-neutral-100 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => {
                    setIsCreateModalOpen(false);
                    setCreateError(null);
                  }}
                  className="px-3 py-1.5 text-xs text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-1.5 text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white rounded-lg shadow-sm disabled:opacity-50"
                >
                  {creating ? 'Creating...' : 'Save Approved User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RESET USER PASSWORD MODAL (ADMIN ONLY) */}
      {resetPasswordUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-amber-500" />
                <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
                  Reset Password (@{resetPasswordUser.username})
                </h3>
              </div>
              <button
                onClick={() => setResetPasswordUser(null)}
                className="text-neutral-400 hover:text-neutral-200"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleResetPasswordSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  New Password (4–60 characters)
                </label>
                <div className="relative">
                  <input
                    type={showResetPassword ? 'text' : 'password'}
                    required
                    minLength={4}
                    maxLength={60}
                    autoComplete="new-password"
                    placeholder="4–60 characters"
                    value={resetPasswordValue}
                    onChange={(e) => setResetPasswordValue(e.target.value)}
                    className="w-full text-xs font-mono px-3 py-2 pr-9 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowResetPassword(!showResetPassword)}
                    className="absolute right-2.5 top-2 text-neutral-400 hover:text-neutral-200"
                  >
                    {showResetPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {resetPasswordError && (
                <div className="p-2.5 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300">
                  {resetPasswordError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setResetPasswordUser(null)}
                  className="px-3 py-1.5 text-xs text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === resetPasswordUser.id}
                  className="px-4 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white rounded-lg disabled:opacity-50"
                >
                  Save New Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
