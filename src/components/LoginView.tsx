import React, { useEffect, useState } from 'react';
import {
  Send,
  Lock,
  User,
  Eye,
  EyeOff,
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ShieldCheck,
  ShieldAlert,
  Mail,
  Phone,
  AtSign,
  X,
  Clock,
  ExternalLink,
  ArrowLeft,
  KeyRound,
  RefreshCw,
} from 'lucide-react';
import { SupportedLanguage } from '../translations';
import { PublicAuthConfig, SignupPlatform, SignupRequest, UserAccount } from '../types';

export interface AdminBackendLoginPayload {
  email: string;
  username: string;
  password: string;
}

export interface SignupApplicationPayload {
  name: string;
  email: string;
  username: string;
  password: string;
  requestedRole: 'moderator' | 'editor' | 'member';
  department: string;
  reason?: string;
  signupPlatform: SignupPlatform;
  phoneNumber?: string;
  platformHandle?: string;
  optInConsent: boolean;
}

export interface BootstrapAdminPayload {
  username: string;
  password: string;
  name?: string;
}

export interface OneClickPlatformLoginResult {
  ok: boolean;
  error?: string;
  requiresCredentials?: boolean;
  needsSignup?: boolean;
  hasActivePlatformSession?: boolean;
  activeSessionPreview?: string | null;
  message?: string;
  prefill?: { email?: string; name?: string; username?: string };
}

export interface AdminResetCheckEmailResult {
  ok: boolean;
  role?: 'super_admin' | 'admin';
  roleLabel?: string;
  maskedUsername?: string;
  maskedEmail?: string;
  googleVerificationAvailable?: boolean;
  emailCodeAvailable?: boolean;
  forbiddenRole?: boolean;
  error?: string;
}

export interface AdminResetVerifyResult {
  ok: boolean;
  resetToken?: string;
  account?: {
    username: string;
    name: string;
    email: string;
    role: 'super_admin' | 'admin';
  };
  forbiddenRole?: boolean;
  error?: string;
}

export interface AdminResetRequestCodeResult {
  ok: boolean;
  channel?: 'email' | 'webhook' | 'telegram';
  expiresInSeconds?: number;
  maskedDestination?: string;
  deliveryUnavailable?: boolean;
  error?: string;
}

export interface AdminResetConfirmResult {
  ok: boolean;
  token?: string;
  user?: UserAccount;
  adminPasswordConfigured?: boolean;
  error?: string;
}

interface LoginViewProps {
  isAdminRoute: boolean;
  onNavigateLoginRoute: (adminRoute: boolean) => void;
  onCredentialLogin: (username: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  onAdminBackendLogin: (payload: AdminBackendLoginPayload) => Promise<{ ok: boolean; error?: string }>;
  onGoogleAdminSignIn: () => Promise<{ ok: boolean; error?: string }>;
  onOneClickPlatformLogin?: (payload: {
    platform: SignupPlatform;
    identifier?: string;
    email?: string;
    phoneNumber?: string;
    password?: string;
    reuseActivePlatformSession?: boolean;
  }) => Promise<OneClickPlatformLoginResult>;
  onSignupRequest: (payload: SignupApplicationPayload) => Promise<{
    ok: boolean;
    message?: string;
    request?: SignupRequest;
    telegramDeepLink?: string;
    error?: string;
  }>;
  onBootstrapAdmin: (payload: BootstrapAdminPayload) => Promise<{ ok: boolean; error?: string }>;
  onAdminResetCheckEmail?: (email: string) => Promise<AdminResetCheckEmailResult>;
  onAdminResetVerifyGoogle?: (email?: string) => Promise<AdminResetVerifyResult>;
  onAdminResetRequestCode?: (email: string) => Promise<AdminResetRequestCodeResult>;
  onAdminResetVerifyCode?: (email: string, code: string) => Promise<AdminResetVerifyResult>;
  onAdminResetConfirm?: (resetToken: string, newPassword: string) => Promise<AdminResetConfirmResult>;
  onCompletePasswordResetSession?: (
    user: UserAccount,
    token: string,
    adminPasswordConfigured?: boolean
  ) => void;
  publicAuthConfig: PublicAuthConfig;
  adminPasswordConfigured: boolean;
  firebaseAuthLoading?: boolean;
  firebaseAuthError?: string | null;
  lang?: SupportedLanguage;
  onLanguageChange?: (lang: SupportedLanguage) => void;
  siteLang?: string;
  onSiteLanguageChange?: (code: string) => void;
  isTranslatingSite?: boolean;
}

const SIGNUP_PLATFORM_OPTIONS: Array<{
  id: SignupPlatform;
  label: string;
  handleLabel: string;
  handlePlaceholder: string;
  bg: string;
}> = [
  {
    id: 'telegram',
    label: 'Telegram',
    handleLabel: 'Telegram @Username',
    handlePlaceholder: '@your_telegram',
    bg: '#26A5E4',
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    handleLabel: 'WhatsApp Number',
    handlePlaceholder: '+15550101234',
    bg: '#25D366',
  },
  {
    id: 'viber',
    label: 'Viber',
    handleLabel: 'Viber Phone / Handle',
    handlePlaceholder: '+15550101234',
    bg: '#7360F2',
  },
  {
    id: 'facebook',
    label: 'Facebook',
    handleLabel: 'Facebook Profile / Handle',
    handlePlaceholder: 'fb.com/your.profile',
    bg: '#1877F2',
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    handleLabel: 'TikTok @Handle',
    handlePlaceholder: '@your_tiktok',
    bg: '#111827',
  },
  {
    id: 'gmail',
    label: 'Gmail',
    handleLabel: 'Gmail Address',
    handlePlaceholder: 'you@gmail.com',
    bg: '#FFFFFF',
  },
  {
    id: 'snapchat',
    label: 'Snapchat',
    handleLabel: 'Snapchat Username',
    handlePlaceholder: 'your_snap',
    bg: '#FFFC00',
  },
  {
    id: 'instagram',
    label: 'Instagram',
    handleLabel: 'Instagram @Handle',
    handlePlaceholder: '@your_instagram',
    bg: 'linear-gradient(135deg, #F58529 0%, #DD2A7B 55%, #8134AF 100%)',
  },
];

const SignupPlatformIcon: React.FC<{ platform: SignupPlatform; size?: number }> = ({
  platform,
  size = 20,
}) => {
  switch (platform) {
    case 'telegram':
      return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true">
          <path
            d="m20.4 4.9-2.8 14.2c-.2.9-.8 1.1-1.6.7l-4.4-3.3-2.1 2c-.23.23-.43.43-.88.43l.31-4.5 8.17-7.38c.35-.31-.08-.49-.55-.18L6.45 13.2 2.1 11.84c-.94-.3-.96-.94.2-1.4L19.1 3.96c.78-.29 1.46.18 1.3.94Z"
            fill="#FFFFFF"
          />
        </svg>
      );
    case 'whatsapp':
      return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true">
          <path
            d="M12 2.5C6.75 2.5 2.5 6.6 2.5 11.66c0 1.98.65 3.82 1.76 5.31L3.1 21.5l4.74-1.22a9.6 9.6 0 0 0 4.16.95c5.25 0 9.5-4.1 9.5-9.17S17.25 2.5 12 2.5Z"
            stroke="#FFFFFF"
            strokeWidth="1.9"
            strokeLinejoin="round"
          />
          <path
            d="M9.4 8.7c-.2-.45-.4-.46-.6-.47h-.5c-.18 0-.46.07-.7.34-.24.27-.92.9-.92 2.2s.94 2.55 1.07 2.72c.13.18 1.82 2.9 4.5 3.95 2.22.87 2.67.7 3.15.65.48-.05 1.56-.63 1.78-1.24.22-.61.22-1.13.15-1.24-.07-.1-.24-.17-.5-.3-.27-.13-1.56-.77-1.8-.86-.24-.09-.42-.13-.6.13-.17.27-.68.86-.83 1.04-.15.17-.31.2-.57.07-.27-.13-1.12-.41-2.14-1.32-.79-.7-1.32-1.57-1.48-1.83-.15-.27-.02-.41.11-.54.12-.12.27-.31.4-.47.14-.16.18-.27.27-.45.09-.18.04-.34-.02-.47-.07-.14-.6-1.45-.83-1.97Z"
            fill="#FFFFFF"
          />
        </svg>
      );
    case 'viber':
      return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true">
          <path
            d="M12.2 3.2c4.9 0 8.5 3.1 8.5 7.7 0 4.6-3.6 7.7-8.5 7.7-.85 0-1.66-.1-2.42-.3l-3.1 2.55v-3.78C4.6 15.72 3.5 13.47 3.5 10.9c0-4.6 3.8-7.7 8.7-7.7Z"
            stroke="#FFFFFF"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path
            d="M9.6 8.3c.35 0 .68.23.85.56l.5 1c.15.3.08.66-.16.88l-.52.47a5.3 5.3 0 0 0 2.52 2.48l.46-.51c.22-.24.58-.31.88-.16l1 .49c.34.16.56.5.56.87v.82c0 .54-.45.97-.99.94-3.78-.2-6.77-3.19-6.97-6.97-.03-.54.4-.99.94-.99h.93Z"
            fill="#FFFFFF"
          />
        </svg>
      );
    case 'facebook':
      return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true">
          <path
            d="M14 8.5V6.8c0-.8.5-1.3 1.4-1.3H17V2.5h-2.4C11.8 2.5 10.5 4 10.5 6.4v2.1H8v3h2.5V21h3.5v-9.5h2.6l.4-3H14Z"
            fill="#FFFFFF"
          />
        </svg>
      );
    case 'tiktok':
      return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true">
          <path
            d="M14.5 4v9.6a3.4 3.4 0 1 1-2.5-3.28"
            stroke="#25F4EE"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M15.2 4.2c.6 2.3 2.3 3.8 4.6 4.1" stroke="#FE2C55" strokeWidth="2.1" strokeLinecap="round" />
          <path
            d="M14.8 4v9.6a3.4 3.4 0 1 1-2.6-3.3M14.8 4c.5 2.4 2.2 4 4.7 4.3"
            stroke="#FFFFFF"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'gmail':
      return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true">
          <path d="M3 7.5V18a1.5 1.5 0 0 0 1.5 1.5H7V11l5 3.7L17 11v8.5h2.5A1.5 1.5 0 0 0 21 18V7.5L12 14 3 7.5Z" fill="#EA4335" />
          <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h.4L12 11.3 19.1 6h.4A1.5 1.5 0 0 1 21 7.5L12 14 3 7.5Z" fill="#C5221F" />
          <path d="M3 7.5V18a1.5 1.5 0 0 0 1.5 1.5H7V11L3 7.5Z" fill="#4285F4" />
          <path d="M21 7.5V18a1.5 1.5 0 0 1-1.5 1.5H17V11l4-3.5Z" fill="#34A853" />
        </svg>
      );
    case 'snapchat':
      return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true">
          <path
            d="M12 4.2c-2.6 0-4.3 1.85-4.3 4.55v1.55c-.6.2-1.2.12-1.5-.12-.35.55.15 1.15.95 1.4.25.08.35.42.18.75-.72 1.38-2.05 2.18-3.03 2.52.28.45 1.35.75 2.3.95.22.52.45 1.1.85 1.25.62.22 1.38-.28 2.45-.28s1.83.5 2.45.28c.4-.15.63-.73.85-1.25.95-.2 2.02-.5 2.3-.95-.98-.34-2.31-1.14-3.03-2.52-.17-.33-.07-.67.18-.75.8-.25 1.3-.85.95-1.4-.3.24-.9.32-1.5.12V8.75c0-2.7-1.7-4.55-4.3-4.55Z"
            fill="#FFFFFF"
            stroke="#111827"
            strokeWidth="1.45"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'instagram':
      return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true">
          <rect x="3.5" y="3.5" width="17" height="17" rx="5" stroke="#FFFFFF" strokeWidth="2" />
          <circle cx="12" cy="12" r="3.8" stroke="#FFFFFF" strokeWidth="2" />
          <circle cx="17.2" cy="6.8" r="1.2" fill="#FFFFFF" />
        </svg>
      );
  }
};

export const LoginView: React.FC<LoginViewProps> = ({
  isAdminRoute,
  onNavigateLoginRoute,
  onCredentialLogin,
  onAdminBackendLogin,
  onGoogleAdminSignIn,
  onOneClickPlatformLogin,
  onSignupRequest,
  onBootstrapAdmin,
  onAdminResetCheckEmail,
  onAdminResetVerifyGoogle,
  onAdminResetRequestCode,
  onAdminResetVerifyCode,
  onAdminResetConfirm,
  onCompletePasswordResetSession,
  publicAuthConfig,
  adminPasswordConfigured,
  firebaseAuthLoading = false,
  firebaseAuthError = null,
}) => {
  // User Login State
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Backend Admin Login State (/admin)
  const [adminEmail, setAdminEmail] = useState('');
  const [adminUsername, setAdminUsername] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const [showAdminSetup, setShowAdminSetup] = useState(false);
  const [setupUsername, setSetupUsername] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [showSetupPassword, setShowSetupPassword] = useState(false);

  // 8-Platform Signup Application Modal State
  const [activeSignupPlatform, setActiveSignupPlatform] = useState<SignupPlatform | null>(null);
  const [signupName, setSignupName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPhone, setSignupPhone] = useState('');
  const [signupHandle, setSignupHandle] = useState('');
  const [signupUsername, setSignupUsername] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [showSignupPassword, setShowSignupPassword] = useState(false);
  const [signupRole, setSignupRole] = useState<'member' | 'editor' | 'moderator'>('member');
  const [signupReason, setSignupReason] = useState('');
  const [signupOptInConsent, setSignupOptInConsent] = useState(true);
  const [signupError, setSignupError] = useState<string | null>(null);
  const [signupSubmitted, setSignupSubmitted] = useState<{
    request: SignupRequest;
    message: string;
    telegramDeepLink?: string;
    telegramStartVerified: boolean;
  } | null>(null);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Super Admin & Admin Password Recovery Modal State
  const [showRecoveryModal, setShowRecoveryModal] = useState(false);
  const [recoveryStep, setRecoveryStep] = useState<'email' | 'verify' | 'new_password' | 'success'>('email');
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [recoveryCheckData, setRecoveryCheckData] = useState<AdminResetCheckEmailResult | null>(null);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [recoveryCodeDelivery, setRecoveryCodeDelivery] = useState<{
    channel?: string;
    maskedDestination?: string;
    expiresInSeconds?: number;
  } | null>(null);
  const [recoveryResendCooldown, setRecoveryResendCooldown] = useState(0);
  const [recoveryResetToken, setRecoveryResetToken] = useState<string | null>(null);
  const [recoveryAccount, setRecoveryAccount] = useState<{
    username: string;
    name: string;
    email: string;
    role: 'super_admin' | 'admin';
  } | null>(null);
  const [recoveryNewPassword, setRecoveryNewPassword] = useState('');
  const [recoveryConfirmPassword, setRecoveryConfirmPassword] = useState('');
  const [showRecoveryNewPwd, setShowRecoveryNewPwd] = useState(false);
  const [showRecoveryConfirmPwd, setShowRecoveryConfirmPwd] = useState(false);
  const [recoveryLoading, setRecoveryLoading] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoveryDeliveryNotice, setRecoveryDeliveryNotice] = useState<string | null>(null);
  const [recoverySuccessSession, setRecoverySuccessSession] = useState<{
    user: UserAccount;
    token: string;
    adminPasswordConfigured?: boolean;
  } | null>(null);

  // 1-Click Platform Login Modal State
  const [oneClickPlatform, setOneClickPlatform] = useState<SignupPlatform | null>(null);
  const [oneClickIdentifier, setOneClickIdentifier] = useState('');
  const [oneClickPassword, setOneClickPassword] = useState('');
  const [showOneClickPwd, setShowOneClickPwd] = useState(false);
  const [oneClickBanner, setOneClickBanner] = useState<string | null>(null);
  const [oneClickError, setOneClickError] = useState<string | null>(null);
  const [oneClickLoading, setOneClickLoading] = useState(false);

  // Resend verification code countdown timer
  useEffect(() => {
    if (recoveryResendCooldown <= 0) return;
    const timer = window.setTimeout(() => {
      setRecoveryResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [recoveryResendCooldown]);

  // Poll Telegram /start verification when user applies via Telegram
  useEffect(() => {
    if (!signupSubmitted || signupSubmitted.request.signupPlatform !== 'telegram') return;
    if (signupSubmitted.telegramStartVerified) return;

    const reqId = signupSubmitted.request.id;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(`/api/auth/signup-status/${encodeURIComponent(reqId)}`);
        const data = await res.json().catch(() => null);
        if (data?.success && data.telegramStartVerified) {
          setSignupSubmitted((prev) =>
            prev
              ? {
                  ...prev,
                  telegramStartVerified: true,
                  request: {
                    ...prev.request,
                    telegramStartVerified: true,
                    telegramUsername: data.telegramUsername || prev.request.telegramUsername,
                    status: data.status || prev.request.status,
                  },
                }
              : null
          );
        }
      } catch {}
    }, 3000);

    return () => window.clearInterval(timer);
  }, [signupSubmitted]);

  const handleUserLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    const cleanUser = username.trim();
    if (!cleanUser) {
      setErrorMessage('Please enter your Username or ID.');
      return;
    }
    if (password.length < 4 || password.length > 60) {
      setErrorMessage('Password must be 4–60 characters.');
      return;
    }
    setLoading(true);
    const res = await onCredentialLogin(cleanUser, password);
    setLoading(false);
    if (!res.ok) {
      setErrorMessage(res.error || 'Invalid Username/ID or Password.');
    }
  };

  const handleAdminLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    const cleanEmail = adminEmail.trim().toLowerCase();
    const cleanUsername = adminUsername.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMessage('Valid Administrator email address is required.');
      return;
    }
    if (!cleanUsername) {
      setErrorMessage('Administrator username or ID is required.');
      return;
    }
    if (adminPassword.length < 4 || adminPassword.length > 60) {
      setErrorMessage('Administrator password must be 4–60 characters.');
      return;
    }
    setLoading(true);
    const res = await onAdminBackendLogin({
      email: cleanEmail,
      username: cleanUsername,
      password: adminPassword,
    });
    setLoading(false);
    if (!res.ok) {
      setErrorMessage(res.error || 'Administrator sign-in failed.');
    }
  };

  const handleBootstrapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    const cleanAdminId = setupUsername.trim().toLowerCase().replace(/^@+/, '');
    if (!/^[a-z0-9_.-]{3,32}$/.test(cleanAdminId)) {
      setErrorMessage('Admin ID/Username must be 3–32 characters (letters, numbers, _, ., -).');
      return;
    }
    if (setupPassword.length < 4 || setupPassword.length > 60) {
      setErrorMessage('Administrator password must be 4–60 characters.');
      return;
    }
    setLoading(true);
    const res = await onBootstrapAdmin({
      username: cleanAdminId,
      password: setupPassword,
    });
    setLoading(false);
    if (!res.ok) {
      setErrorMessage(res.error || 'Failed to configure Administrator credentials.');
    }
  };

  const openPlatformSignupModal = (
    platform: SignupPlatform,
    prefill?: { email?: string; name?: string; username?: string }
  ) => {
    setOneClickPlatform(null);
    setActiveSignupPlatform(platform);
    setSignupError(null);
    setSignupSubmitted(null);
    setSignupName(prefill?.name || '');
    setSignupEmail(prefill?.email || '');
    setSignupPhone('');
    setSignupHandle(prefill?.email || '');
    setSignupUsername(prefill?.username || '');
    setSignupPassword('');
    setSignupReason('');
    setSignupOptInConsent(true);
  };

  const handlePlatformOneClickTrigger = async (platform: SignupPlatform) => {
    setErrorMessage(null);
    if (!onOneClickPlatformLogin) {
      openPlatformSignupModal(platform);
      return;
    }

    let rememberedIdentifier = '';
    try {
      rememberedIdentifier = window.localStorage.getItem(`telepulse_oneclick_${platform}`) || '';
    } catch {}

    setOneClickLoading(true);
    const res = await onOneClickPlatformLogin({
      platform,
      identifier: rememberedIdentifier || undefined,
      reuseActivePlatformSession: true,
    });
    setOneClickLoading(false);

    if (res.ok) return;

    if (res.needsSignup) {
      openPlatformSignupModal(platform, res.prefill);
      return;
    }

    // Open sleek 1-click platform login dialog with pre-populated session status / identifier
    setOneClickPlatform(platform);
    setOneClickIdentifier(rememberedIdentifier);
    setOneClickPassword('');
    setOneClickError(res.error && !res.requiresCredentials ? res.error : null);
    setOneClickBanner(
      res.message ||
        (res.hasActivePlatformSession && res.activeSessionPreview
          ? `Active ${platform.toUpperCase()} session detected (${res.activeSessionPreview}). Confirm credentials to log in.`
          : `Log in with your ${platform.toUpperCase()} account credentials or apply for team access.`)
    );
  };

  const handleOneClickCredentialSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!oneClickPlatform || !onOneClickPlatformLogin) return;
    setOneClickError(null);
    const cleanId = oneClickIdentifier.trim();
    if (!cleanId) {
      setOneClickError('Enter your Email, Username, or Phone Number.');
      return;
    }
    setOneClickLoading(true);
    const res = await onOneClickPlatformLogin({
      platform: oneClickPlatform,
      identifier: cleanId,
      email: cleanId.includes('@') ? cleanId : undefined,
      password: oneClickPassword,
      reuseActivePlatformSession: !oneClickPassword,
    });
    setOneClickLoading(false);
    if (res.ok) {
      try {
        window.localStorage.setItem(`telepulse_oneclick_${oneClickPlatform}`, cleanId);
      } catch {}
      setOneClickPlatform(null);
      return;
    }
    setOneClickError(res.error || 'Could not log in. Check credentials or submit a signup application.');
  };

  const handlePlatformSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSignupPlatform) return;
    setSignupError(null);

    const cleanName = signupName.trim();
    const cleanEmail = signupEmail.trim().toLowerCase();
    const cleanUsername = signupUsername.trim().toLowerCase().replace(/^@+/, '');

    if (cleanName.length < 2) {
      setSignupError('Full name must be at least 2 characters.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setSignupError('Please enter a valid email address.');
      return;
    }
    if (!/^[a-z0-9_.-]{3,32}$/.test(cleanUsername)) {
      setSignupError('Username must be 3–32 characters (letters, numbers, _, ., -).');
      return;
    }
    if (signupPassword.length < 4 || signupPassword.length > 60) {
      setSignupError('Password must be 4–60 characters.');
      return;
    }

    setLoading(true);
    const res = await onSignupRequest({
      name: cleanName,
      email: cleanEmail,
      username: cleanUsername,
      password: signupPassword,
      requestedRole: signupRole,
      department: `${activeSignupPlatform.toUpperCase()} Channel Team`,
      reason: signupReason.trim() || undefined,
      signupPlatform: activeSignupPlatform,
      phoneNumber: signupPhone.trim() || undefined,
      platformHandle: signupHandle.trim() || undefined,
      optInConsent: signupOptInConsent,
    });
    setLoading(false);

    if (!res.ok || !res.request) {
      setSignupError(res.error || 'Failed to submit registration request.');
      return;
    }

    const fallbackDeepLink =
      activeSignupPlatform === 'telegram' &&
      publicAuthConfig.telegramBotUsername &&
      res.request.telegramStartToken
        ? `https://t.me/${publicAuthConfig.telegramBotUsername}?start=${res.request.telegramStartToken}`
        : undefined;

    setSignupSubmitted({
      request: res.request,
      message:
        res.message ||
        'Application submitted. Your account remains inactive until approved by an Administrator.',
      telegramDeepLink: res.telegramDeepLink || fallbackDeepLink,
      telegramStartVerified: Boolean(res.request.telegramStartVerified),
    });
  };

  const activePlatformMeta = SIGNUP_PLATFORM_OPTIONS.find((p) => p.id === activeSignupPlatform);
  const telegramContact = publicAuthConfig.adminTelegramContact;
  const activeError = errorMessage || firebaseAuthError;

  const openRecoveryModal = (prefillEmail?: string) => {
    setErrorMessage(null);
    setRecoveryStep('email');
    setRecoveryEmail(prefillEmail?.trim() || '');
    setRecoveryCheckData(null);
    setRecoveryCode('');
    setRecoveryCodeDelivery(null);
    setRecoveryResendCooldown(0);
    setRecoveryResetToken(null);
    setRecoveryAccount(null);
    setRecoveryNewPassword('');
    setRecoveryConfirmPassword('');
    setShowRecoveryNewPwd(false);
    setShowRecoveryConfirmPwd(false);
    setRecoveryLoading(false);
    setRecoveryError(null);
    setRecoveryDeliveryNotice(null);
    setRecoverySuccessSession(null);
    setShowRecoveryModal(true);
  };

  const closeRecoveryModal = () => {
    if (recoveryLoading) return;
    setShowRecoveryModal(false);
  };

  const handleRecoveryCheckEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryError(null);
    setRecoveryDeliveryNotice(null);
    const cleanEmail = recoveryEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setRecoveryError('Please enter a valid registered Super Admin or Admin email address.');
      return;
    }
    if (!onAdminResetCheckEmail) {
      setRecoveryError('Password recovery service is unavailable.');
      return;
    }
    setRecoveryLoading(true);
    const res = await onAdminResetCheckEmail(cleanEmail);
    setRecoveryLoading(false);
    if (!res.ok) {
      setRecoveryError(
        res.error ||
          'Could not find an eligible Super Admin or Admin account for that email address.'
      );
      return;
    }
    setRecoveryEmail(cleanEmail);
    setRecoveryCheckData(res);
    setRecoveryCode('');
    setRecoveryCodeDelivery(null);
    setRecoveryStep('verify');
  };

  const handleRecoveryVerifyGoogleClick = async (overrideEmail?: string) => {
    setRecoveryError(null);
    setRecoveryDeliveryNotice(null);
    if (!onAdminResetVerifyGoogle) {
      setRecoveryError('Google verification is unavailable.');
      return;
    }
    setRecoveryLoading(true);
    const res = await onAdminResetVerifyGoogle(overrideEmail?.trim().toLowerCase() || undefined);
    setRecoveryLoading(false);
    if (!res.ok || !res.resetToken || !res.account) {
      setRecoveryError(
        res.error ||
          'Google account did not match an active Super Admin or Admin email.'
      );
      return;
    }
    setRecoveryAccount(res.account);
    setRecoveryResetToken(res.resetToken);
    setRecoveryEmail(res.account.email);
    setRecoveryStep('new_password');
  };

  const handleRecoveryRequestCodeClick = async () => {
    setRecoveryError(null);
    setRecoveryDeliveryNotice(null);
    if (!onAdminResetRequestCode) {
      setRecoveryError('Verification code delivery is unavailable.');
      return;
    }
    const cleanEmail = recoveryEmail.trim().toLowerCase();
    if (!cleanEmail) {
      setRecoveryError('Registered email address is required.');
      return;
    }
    setRecoveryLoading(true);
    const res = await onAdminResetRequestCode(cleanEmail);
    setRecoveryLoading(false);
    if (!res.ok) {
      if (res.deliveryUnavailable) {
        setRecoveryDeliveryNotice(
          res.error ||
            'Out-of-band email/bot code relay is not configured on this server. Please verify your email using Google Sign-In above.'
        );
      } else {
        setRecoveryError(res.error || 'Could not send verification code.');
      }
      return;
    }
    setRecoveryCodeDelivery({
      channel: res.channel,
      maskedDestination: res.maskedDestination,
      expiresInSeconds: res.expiresInSeconds,
    });
    setRecoveryResendCooldown(30);
  };

  const handleRecoveryVerifyCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryError(null);
    if (!onAdminResetVerifyCode) {
      setRecoveryError('Verification service is unavailable.');
      return;
    }
    const cleanCode = recoveryCode.replace(/\s+/g, '').trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      setRecoveryError('Enter the 6-digit verification code sent to your registered destination.');
      return;
    }
    setRecoveryLoading(true);
    const res = await onAdminResetVerifyCode(recoveryEmail.trim().toLowerCase(), cleanCode);
    setRecoveryLoading(false);
    if (!res.ok || !res.resetToken || !res.account) {
      setRecoveryError(res.error || 'Invalid or expired verification code.');
      return;
    }
    setRecoveryAccount(res.account);
    setRecoveryResetToken(res.resetToken);
    setRecoveryStep('new_password');
  };

  const handleRecoveryConfirmSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryError(null);
    if (!onAdminResetConfirm || !recoveryResetToken) {
      setRecoveryError('Reset verification session expired. Please verify your email again.');
      return;
    }
    if (recoveryNewPassword.length < 4 || recoveryNewPassword.length > 60) {
      setRecoveryError('New password must be 4–60 characters.');
      return;
    }
    if (recoveryNewPassword !== recoveryConfirmPassword) {
      setRecoveryError('Passwords do not match.');
      return;
    }
    setRecoveryLoading(true);
    const res = await onAdminResetConfirm(recoveryResetToken, recoveryNewPassword);
    setRecoveryLoading(false);
    if (!res.ok || !res.user || !res.token) {
      setRecoveryError(res.error || 'Failed to update Administrator password.');
      return;
    }
    setRecoverySuccessSession({
      user: res.user,
      token: res.token,
      adminPasswordConfigured: res.adminPasswordConfigured,
    });
    setRecoveryStep('success');
  };

  const handleRecoveryEnterDashboard = () => {
    if (recoverySuccessSession && onCompletePasswordResetSession) {
      const { user, token, adminPasswordConfigured: configured } = recoverySuccessSession;
      setShowRecoveryModal(false);
      onCompletePasswordResetSession(user, token, configured);
      return;
    }
    setShowRecoveryModal(false);
  };

  const handleRecoveryReturnToSignIn = () => {
    const recoveredAccount = recoveryAccount || (recoverySuccessSession?.user
      ? {
          username: recoverySuccessSession.user.username,
          email: recoverySuccessSession.user.email,
        }
      : null);
    if (recoveredAccount) {
      setUsername(recoveredAccount.username);
      setPassword('');
      setAdminEmail(recoveredAccount.email);
      setAdminUsername(recoveredAccount.username);
      setAdminPassword('');
    }
    setShowRecoveryModal(false);
  };

  const passwordRecoveryModal = showRecoveryModal ? (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-recovery-modal-title"
    >
      <div className="w-full max-w-md bg-neutral-900 border border-neutral-800 rounded-2xl shadow-2xl shadow-black/90 p-6 space-y-4">
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-neutral-800">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
              <KeyRound className="w-4.5 h-4.5" />
            </div>
            <div>
              <h2 id="admin-recovery-modal-title" className="text-sm font-bold text-white">
                Super Admin &amp; Admin Password Recovery
              </h2>
              <p className="text-[11px] text-neutral-400">
                Registered email verification · Restricted to Super Admin &amp; Admin
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeRecoveryModal}
            disabled={recoveryLoading}
            className="p-1 text-neutral-400 hover:text-white rounded-lg disabled:opacity-40"
            aria-label="Close password recovery modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Step Indicator */}
        <div className="grid grid-cols-4 gap-1.5 text-[10px] font-semibold">
          {[
            { key: 'email', label: '1. Email' },
            { key: 'verify', label: '2. Verify' },
            { key: 'new_password', label: '3. Reset' },
            { key: 'success', label: '4. Done' },
          ].map((item, idx) => {
            const stepOrder = { email: 0, verify: 1, new_password: 2, success: 3 };
            const currentIdx = stepOrder[recoveryStep];
            const isActive = idx === currentIdx;
            const isCompleted = idx < currentIdx;
            return (
              <div
                key={item.key}
                className={`py-1.5 px-2 rounded-lg text-center border transition-colors ${
                  isActive
                    ? 'bg-sky-500/15 border-sky-500/50 text-sky-300'
                    : isCompleted
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-neutral-950/60 border-neutral-800 text-neutral-500'
                }`}
              >
                {item.label}
              </div>
            );
          })}
        </div>

        {recoveryError && (
          <div className="p-3 rounded-lg bg-red-950/60 border border-red-800/80 text-red-200 text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{recoveryError}</span>
          </div>
        )}

        {/* Step 1: Registered Email Check */}
        {recoveryStep === 'email' && (
          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-amber-950/25 border border-amber-500/25 text-[11px] text-amber-200/90 leading-relaxed">
              Password self-recovery is strictly reserved for{' '}
              <strong className="text-amber-300">Super Admin</strong> and{' '}
              <strong className="text-amber-300">Admin</strong> accounts. Editors, Moderators, and Members must contact an Administrator.
            </div>

            <form onSubmit={handleRecoveryCheckEmailSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-300 mb-1">
                  Registered Admin Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-neutral-500 absolute left-3 top-2.5" />
                  <input
                    type="email"
                    required
                    autoFocus
                    autoComplete="email"
                    placeholder="admin@domain.com"
                    value={recoveryEmail}
                    onChange={(e) => setRecoveryEmail(e.target.value)}
                    className="w-full text-xs pl-9 pr-3 py-2.5 rounded-lg border border-neutral-800 bg-neutral-950 text-white placeholder-neutral-600 focus:outline-none focus:border-sky-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={recoveryLoading}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition-colors disabled:opacity-50"
              >
                <span>{recoveryLoading ? 'Checking Account...' : 'Verify Registered Email'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </form>

            <div className="relative flex items-center py-0.5">
              <div className="flex-grow border-t border-neutral-800" />
              <span className="px-2.5 text-[10px] uppercase tracking-wider text-neutral-500">
                Super Admin Recovery
              </span>
              <div className="flex-grow border-t border-neutral-800" />
            </div>

            <div className="space-y-2">
              <button
                type="button"
                disabled={recoveryLoading || firebaseAuthLoading}
                onClick={async () => {
                  setRecoveryError(null);
                  setShowRecoveryModal(false);
                  const res = await onGoogleAdminSignIn();
                  if (!res.ok && res.error) {
                    setErrorMessage(res.error);
                  }
                }}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border border-amber-500/40 bg-neutral-950 hover:bg-neutral-800 text-white text-xs font-semibold transition-colors disabled:opacity-50"
              >
                <ShieldCheck className="w-4 h-4 text-amber-400" />
                <span>
                  {firebaseAuthLoading
                    ? 'Verifying Google Account...'
                    : 'Forgot Username & Password? Sign In with Google (Super Admin)'}
                </span>
              </button>

              {onAdminResetVerifyGoogle && (
                <button
                  type="button"
                  disabled={recoveryLoading || firebaseAuthLoading}
                  onClick={() => void handleRecoveryVerifyGoogleClick()}
                  className="w-full py-2 px-3 rounded-lg border border-neutral-800 bg-neutral-950/70 hover:bg-neutral-800/80 text-[11px] font-medium text-neutral-300 hover:text-white transition-colors disabled:opacity-50"
                >
                  Or verify registered Google email to reset password &amp; view username
                </button>
              )}
            </div>
          </div>
        )}

        {/* Step 2: Ownership Verification (Google Email or 6-Digit Code) */}
        {recoveryStep === 'verify' && recoveryCheckData && (
          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-neutral-950 border border-neutral-800 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-neutral-400">Matched Account</span>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide ${
                    recoveryCheckData.role === 'super_admin'
                      ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                      : 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                  }`}
                >
                  {recoveryCheckData.roleLabel ||
                    (recoveryCheckData.role === 'super_admin' ? 'Super Admin' : 'Admin')}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-neutral-500">Email</span>
                <span className="font-mono text-neutral-200">
                  {recoveryCheckData.maskedEmail || recoveryEmail}
                </span>
              </div>
              {recoveryCheckData.maskedUsername && (
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-neutral-500">Username Hint</span>
                  <span className="font-mono text-sky-300">@{recoveryCheckData.maskedUsername}</span>
                </div>
              )}
            </div>

            {recoveryDeliveryNotice && (
              <div className="p-2.5 rounded-lg bg-amber-950/50 border border-amber-700/60 text-amber-200 text-[11px] leading-relaxed">
                {recoveryDeliveryNotice}
              </div>
            )}

            {/* Method A: Google Account Email Verification */}
            {recoveryCheckData.googleVerificationAvailable !== false && onAdminResetVerifyGoogle && (
              <div className="p-3.5 rounded-xl bg-neutral-950/80 border border-neutral-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white">
                    Option 1: Verify via Google Account
                  </span>
                  <span className="text-[10px] text-emerald-400 font-semibold">Instant</span>
                </div>
                <p className="text-[11px] text-neutral-400 leading-relaxed">
                  Confirm ownership of <span className="text-neutral-200">{recoveryCheckData.maskedEmail || recoveryEmail}</span> via Google Sign-In to immediately recover your username and set a new password.
                </p>
                <button
                  type="button"
                  disabled={recoveryLoading || firebaseAuthLoading}
                  onClick={() => void handleRecoveryVerifyGoogleClick(recoveryEmail)}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {recoveryLoading || firebaseAuthLoading
                      ? 'Verifying Google Email...'
                      : 'Verify Registered Email with Google'}
                  </span>
                </button>
              </div>
            )}

            {/* Method B: Out-of-band 6-digit Verification Code */}
            <div className="p-3.5 rounded-xl bg-neutral-950/80 border border-neutral-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">
                  Option 2: 6-Digit Email / Alert Code
                </span>
                {recoveryCheckData.emailCodeAvailable === false && (
                  <span className="text-[10px] text-neutral-500">Relay unconfigured</span>
                )}
              </div>

              {!recoveryCodeDelivery ? (
                <button
                  type="button"
                  disabled={recoveryLoading}
                  onClick={() => void handleRecoveryRequestCodeClick()}
                  className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg border border-neutral-700 bg-neutral-900 hover:bg-neutral-800 text-xs font-semibold text-neutral-200 transition-colors disabled:opacity-50"
                >
                  <Mail className="w-3.5 h-3.5 text-sky-400" />
                  <span>
                    {recoveryLoading ? 'Sending Verification Code...' : 'Send 6-Digit Verification Code'}
                  </span>
                </button>
              ) : (
                <form onSubmit={handleRecoveryVerifyCodeSubmit} className="space-y-2.5">
                  <div className="p-2 rounded-lg bg-sky-950/40 border border-sky-800/60 text-[11px] text-sky-200">
                    Code sent via <strong className="uppercase">{recoveryCodeDelivery.channel}</strong> to{' '}
                    <span className="font-mono">{recoveryCodeDelivery.maskedDestination || recoveryEmail}</span>.
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="\d{6}"
                      maxLength={6}
                      required
                      placeholder="6-digit code"
                      value={recoveryCode}
                      onChange={(e) => setRecoveryCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className="flex-1 text-center tracking-[0.35em] font-mono text-sm px-3 py-2 rounded-lg border border-neutral-800 bg-neutral-900 text-white focus:outline-none focus:border-sky-500"
                    />
                    <button
                      type="submit"
                      disabled={recoveryLoading || recoveryCode.length !== 6}
                      className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold disabled:opacity-50"
                    >
                      Verify
                    </button>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-neutral-400">
                    <span>Expires in ~10 minutes</span>
                    <button
                      type="button"
                      disabled={recoveryLoading || recoveryResendCooldown > 0}
                      onClick={() => void handleRecoveryRequestCodeClick()}
                      className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 disabled:text-neutral-500"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>
                        {recoveryResendCooldown > 0
                          ? `Resend in ${recoveryResendCooldown}s`
                          : 'Resend Code'}
                      </span>
                    </button>
                  </div>
                </form>
              )}
            </div>

            <button
              type="button"
              disabled={recoveryLoading}
              onClick={() => {
                setRecoveryError(null);
                setRecoveryDeliveryNotice(null);
                setRecoveryStep('email');
              }}
              className="inline-flex items-center gap-1.5 text-xs text-neutral-400 hover:text-white"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Use a different email</span>
            </button>
          </div>
        )}

        {/* Step 3: Recovered Username Display + Set New Password */}
        {recoveryStep === 'new_password' && recoveryAccount && (
          <form onSubmit={handleRecoveryConfirmSubmit} className="space-y-3.5">
            <div className="p-3 rounded-xl bg-emerald-950/35 border border-emerald-700/50 space-y-1 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-emerald-300 font-semibold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  Email Ownership Verified
                </span>
                <span className="text-[10px] uppercase font-bold text-amber-300">
                  {recoveryAccount.role === 'super_admin' ? 'Super Admin' : 'Admin'}
                </span>
              </div>
              <div className="text-[11px] text-neutral-300 pt-1">
                Recovered Username:{' '}
                <code className="px-1.5 py-0.5 rounded bg-neutral-900 border border-neutral-700 text-sky-300 font-mono">
                  @{recoveryAccount.username}
                </code>
              </div>
              <div className="text-[11px] text-neutral-400">
                Email: <span className="font-mono text-neutral-200">{recoveryAccount.email}</span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-300 mb-1">
                New Password (4–60 characters)
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-neutral-500 absolute left-3 top-2.5" />
                <input
                  type={showRecoveryNewPwd ? 'text' : 'password'}
                  required
                  autoFocus
                  minLength={4}
                  maxLength={60}
                  autoComplete="new-password"
                  placeholder="Enter new password"
                  value={recoveryNewPassword}
                  onChange={(e) => setRecoveryNewPassword(e.target.value)}
                  className="w-full text-xs font-mono pl-9 pr-10 py-2.5 rounded-lg border border-neutral-800 bg-neutral-950 text-white focus:outline-none focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={() => setShowRecoveryNewPwd((p) => !p)}
                  className="absolute right-3 top-2.5 text-neutral-500 hover:text-neutral-300"
                  aria-label={showRecoveryNewPwd ? 'Hide new password' : 'Show new password'}
                >
                  {showRecoveryNewPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-300 mb-1">
                Confirm New Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-neutral-500 absolute left-3 top-2.5" />
                <input
                  type={showRecoveryConfirmPwd ? 'text' : 'password'}
                  required
                  minLength={4}
                  maxLength={60}
                  autoComplete="new-password"
                  placeholder="Re-enter new password"
                  value={recoveryConfirmPassword}
                  onChange={(e) => setRecoveryConfirmPassword(e.target.value)}
                  className="w-full text-xs font-mono pl-9 pr-10 py-2.5 rounded-lg border border-neutral-800 bg-neutral-950 text-white focus:outline-none focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={() => setShowRecoveryConfirmPwd((p) => !p)}
                  className="absolute right-3 top-2.5 text-neutral-500 hover:text-neutral-300"
                  aria-label={showRecoveryConfirmPwd ? 'Hide confirm password' : 'Show confirm password'}
                >
                  {showRecoveryConfirmPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={recoveryLoading}
              className="w-full py-2.5 px-4 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition-colors disabled:opacity-50"
            >
              {recoveryLoading ? 'Updating Password...' : 'Save New Password'}
            </button>
          </form>
        )}

        {/* Step 4: Success */}
        {recoveryStep === 'success' && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-emerald-950/40 border border-emerald-700/60 text-xs space-y-2">
              <div className="flex items-center gap-2 text-emerald-300 font-bold text-sm">
                <CheckCircle2 className="w-5 h-5" />
                <span>Password Updated Successfully</span>
              </div>
              <p className="text-neutral-300 leading-relaxed">
                Your new password is active and prior active sessions have been rotated. You can enter the dashboard immediately or sign in with your updated credentials.
              </p>
              {recoveryAccount && (
                <div className="pt-1 text-[11px] font-mono text-emerald-200">
                  @{recoveryAccount.username} · {recoveryAccount.email}
                </div>
              )}
            </div>

            <div className="space-y-2">
              {recoverySuccessSession && onCompletePasswordResetSession && (
                <button
                  type="button"
                  onClick={handleRecoveryEnterDashboard}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>Enter Dashboard Now</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleRecoveryReturnToSignIn}
                className="w-full py-2.5 px-4 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-100 text-xs font-semibold transition-colors"
              >
                Return to Sign In
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  ) : null;

  // ============================================================================
  // BACKEND ADMINISTRATOR LOGIN VIEW (/admin or /admin/login)
  // ============================================================================
  if (isAdminRoute) {
    return (
      <div className="min-h-screen bg-neutral-950 text-neutral-100 flex items-center justify-center p-4 selection:bg-sky-500 selection:text-white">
        <div className="w-full max-w-md space-y-6">
          <div className="flex flex-col items-center text-center gap-2.5">
            <div className="w-12 h-12 rounded-2xl bg-sky-500 text-white flex items-center justify-center shadow-lg shadow-sky-500/25">
              <Send className="w-6 h-6 -rotate-12 translate-x-0.5" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-white">Telepluse CRM Admin</h1>
              <p className="text-xs text-neutral-400 mt-0.5">
                Backend Administrator Authentication (Email, Username &amp; Password)
              </p>
            </div>
          </div>

          <div className="bg-neutral-900/95 border border-neutral-800 rounded-2xl p-6 shadow-2xl shadow-black/80 space-y-4">
            {activeError && (
              <div className="p-3 rounded-lg bg-red-950/60 border border-red-800/80 text-red-200 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{activeError}</span>
              </div>
            )}

            {!showAdminSetup ? (
              <>
                <form onSubmit={handleAdminLoginSubmit} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-neutral-300 mb-1">
                      Administrator Email Address
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-neutral-500 absolute left-3 top-2.5" />
                      <input
                        type="email"
                        required
                        autoFocus
                        autoComplete="email"
                        placeholder="admin@domain.com"
                        value={adminEmail}
                        onChange={(e) => setAdminEmail(e.target.value)}
                        className="w-full text-xs pl-9 pr-3 py-2.5 rounded-lg border border-neutral-800 bg-neutral-950 text-white placeholder-neutral-600 focus:outline-none focus:border-sky-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-neutral-300 mb-1">
                      Administrator Username / ID
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-neutral-500 absolute left-3 top-2.5" />
                      <input
                        type="text"
                        required
                        autoComplete="username"
                        placeholder="Enter admin username"
                        value={adminUsername}
                        onChange={(e) => setAdminUsername(e.target.value)}
                        className="w-full text-xs font-mono pl-9 pr-3 py-2.5 rounded-lg border border-neutral-800 bg-neutral-950 text-white placeholder-neutral-600 focus:outline-none focus:border-sky-500"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-neutral-300">
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => openRecoveryModal(adminEmail)}
                        className="text-[11px] font-semibold text-sky-400 hover:text-sky-300 transition-colors"
                      >
                        Forgot Password?
                      </button>
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-neutral-500 absolute left-3 top-2.5" />
                      <input
                        type={showAdminPassword ? 'text' : 'password'}
                        required
                        minLength={4}
                        maxLength={60}
                        autoComplete="current-password"
                        placeholder="Enter admin password"
                        value={adminPassword}
                        onChange={(e) => setAdminPassword(e.target.value)}
                        className="w-full text-xs font-mono pl-9 pr-10 py-2.5 rounded-lg border border-neutral-800 bg-neutral-950 text-white placeholder-neutral-600 focus:outline-none focus:border-sky-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAdminPassword((p) => !p)}
                        className="absolute right-3 top-2.5 text-neutral-500 hover:text-neutral-300"
                        aria-label={showAdminPassword ? 'Hide password' : 'Show password'}
                      >
                        {showAdminPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold shadow-lg shadow-sky-600/25 transition-all disabled:opacity-50"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>{loading ? 'Authenticating Admin...' : 'Sign In to Admin Backend'}</span>
                  </button>
                </form>

                <div className="relative flex items-center py-1">
                  <div className="flex-grow border-t border-neutral-800" />
                  <span className="px-2.5 text-[10px] uppercase tracking-wider text-neutral-500">or</span>
                  <div className="flex-grow border-t border-neutral-800" />
                </div>

                <div className="space-y-1.5">
                  <button
                    type="button"
                    disabled={firebaseAuthLoading}
                    onClick={async () => {
                      setErrorMessage(null);
                      const res = await onGoogleAdminSignIn();
                      if (!res.ok && res.error) setErrorMessage(res.error);
                    }}
                    className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border border-amber-500/40 bg-neutral-950 hover:bg-neutral-800 text-white text-xs font-semibold transition-all disabled:opacity-50"
                  >
                    <ShieldCheck className="w-4 h-4 text-amber-400" />
                    <span>
                      {firebaseAuthLoading
                        ? 'Verifying Google Account...'
                        : 'Sign In with Google Account (Super Admin)'}
                    </span>
                  </button>
                  <p className="text-[11px] text-center text-neutral-500">
                    Forgot Super Admin username &amp; password? Use your authorized Google account.
                  </p>
                </div>

                {!adminPasswordConfigured && (
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMessage(null);
                      setShowAdminSetup(true);
                    }}
                    className="w-full py-2 text-xs font-semibold text-amber-400 hover:text-amber-300 border border-amber-500/30 rounded-lg bg-amber-950/20"
                  >
                    First-Time Admin Password Setup
                  </button>
                )}
              </>
            ) : (
              <form onSubmit={handleBootstrapSubmit} className="space-y-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-amber-400 flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4" />
                    First-Time Admin Setup
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAdminSetup(false)}
                    className="text-xs text-neutral-400 hover:text-white"
                  >
                    Cancel
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-300 mb-1">
                    New Admin Username / ID
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={32}
                    placeholder="e.g. admin"
                    value={setupUsername}
                    onChange={(e) => setSetupUsername(e.target.value)}
                    className="w-full text-xs font-mono px-3 py-2.5 rounded-lg border border-neutral-800 bg-neutral-950 text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-300 mb-1">
                    New Admin Password (4–60 chars)
                  </label>
                  <div className="relative">
                    <input
                      type={showSetupPassword ? 'text' : 'password'}
                      required
                      minLength={4}
                      maxLength={60}
                      value={setupPassword}
                      onChange={(e) => setSetupPassword(e.target.value)}
                      className="w-full text-xs font-mono px-3 pr-10 py-2.5 rounded-lg border border-neutral-800 bg-neutral-950 text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSetupPassword((p) => !p)}
                      className="absolute right-3 top-2.5 text-neutral-500 hover:text-neutral-300"
                    >
                      {showSetupPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading || firebaseAuthLoading}
                  className="w-full py-2.5 px-4 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {loading || firebaseAuthLoading
                    ? 'Verifying Google Account...'
                    : 'Verify Google & Save Admin'}
                </button>
              </form>
            )}
          </div>

          <div className="text-center">
            <button
              type="button"
              onClick={() => onNavigateLoginRoute(false)}
              className="inline-flex items-center gap-1.5 text-xs text-neutral-400 hover:text-white transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to User Login</span>
            </button>
          </div>
        </div>
        {passwordRecoveryModal}
      </div>
    );
  }

  // ============================================================================
  // NORMAL USER LOGIN PAGE (Minimalist: Logo + Username/ID & Password + 8 Platform Icons + Telegram Contact)
  // ============================================================================
  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex items-center justify-center p-4 selection:bg-sky-500 selection:text-white">
      <div className="w-full max-w-sm flex flex-col items-center gap-6">
        {/* Centered Company Logo */}
        <div className="flex flex-col items-center gap-2.5">
          <div className="flex items-center justify-center w-14 h-14 rounded-2xl bg-sky-500 text-white shadow-xl shadow-sky-500/25">
            <Send className="w-7 h-7 -rotate-12 translate-x-0.5" />
          </div>
          <span className="font-bold text-2xl tracking-tight text-white">Telepluse CRM</span>
        </div>

        {/* Credentials Card (Only Username/ID & Password) */}
        <div className="w-full bg-neutral-900/90 border border-neutral-800 rounded-2xl p-6 shadow-2xl shadow-black/80">
          {activeError && (
            <div className="mb-4 p-3 rounded-lg bg-red-950/60 border border-red-800/80 text-red-200 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 flex-shrink-0 mt-0.5" />
              <span>{activeError}</span>
            </div>
          )}

          <form onSubmit={handleUserLoginSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-neutral-300 mb-1.5">
                Username / ID
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-neutral-500">
                  <User className="w-4 h-4" />
                </div>
                <input
                  type="text"
                  required
                  autoFocus
                  autoComplete="username"
                  placeholder="Enter your username or ID"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full text-xs font-mono pl-9 pr-3 py-2.5 rounded-lg border border-neutral-800 bg-neutral-950 text-white placeholder-neutral-600 focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500 transition-all"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-semibold text-neutral-300">
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => openRecoveryModal()}
                  className="text-[11px] font-semibold text-sky-400 hover:text-sky-300 transition-colors"
                >
                  Forgot Password? (Admin)
                </button>
              </div>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-neutral-500">
                  <Lock className="w-4 h-4" />
                </div>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={4}
                  maxLength={60}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full text-xs font-mono pl-9 pr-10 py-2.5 rounded-lg border border-neutral-800 bg-neutral-950 text-white placeholder-neutral-600 focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500 transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 pr-3 flex items-center text-neutral-500 hover:text-neutral-300 transition-colors"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold shadow-lg shadow-sky-600/25 transition-all disabled:opacity-50"
            >
              {loading ? (
                <span>Signing In...</span>
              ) : (
                <>
                  <span>Log In</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          <div className="mt-4 pt-3.5 border-t border-neutral-800 space-y-2">
            <button
              type="button"
              disabled={firebaseAuthLoading}
              onClick={async () => {
                setErrorMessage(null);
                const res = await onGoogleAdminSignIn();
                if (!res.ok && res.error) setErrorMessage(res.error);
              }}
              className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg border border-amber-500/35 bg-neutral-950 hover:bg-neutral-800 text-[11px] font-semibold text-amber-200 transition-colors disabled:opacity-50"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>
                {firebaseAuthLoading
                  ? 'Verifying Google Account...'
                  : 'Super Admin Google Sign-In (Forgot Username/Password)'}
              </span>
            </button>
            <div className="flex items-center justify-between text-[11px]">
              <button
                type="button"
                onClick={() => openRecoveryModal()}
                className="text-neutral-400 hover:text-sky-300 transition-colors"
              >
                Admin Password Recovery
              </button>
              <button
                type="button"
                onClick={() => onNavigateLoginRoute(true)}
                className="text-neutral-400 hover:text-white transition-colors"
              >
                Admin Backend Portal →
              </button>
            </div>
          </div>
        </div>

        {/* 1-Click 8-Platform Login & Signup Icons */}
        <div className="space-y-2 text-center">
          <div className="text-[11px] font-medium text-neutral-400">
            1-Click Login &amp; Access via Platform
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5" aria-label="1-click login with platform">
            {SIGNUP_PLATFORM_OPTIONS.map((plat) => (
              <button
                key={plat.id}
                type="button"
                disabled={oneClickLoading}
                title={`1-Click Login with ${plat.label}`}
                aria-label={`1-Click Login with ${plat.label}`}
                onClick={() => void handlePlatformOneClickTrigger(plat.id)}
                style={{ background: plat.bg }}
                className="w-9 h-9 rounded-xl flex items-center justify-center shadow-md ring-1 ring-white/15 hover:scale-110 active:scale-95 transition-transform disabled:opacity-60"
              >
                <SignupPlatformIcon platform={plat.id} size={19} />
              </button>
            ))}
          </div>
        </div>

        {/* Admin-Configured Telegram Contact Button */}
        {telegramContact?.url && (
          <a
            href={telegramContact.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-neutral-900 border border-neutral-800 hover:border-sky-500/60 text-xs font-semibold text-sky-400 hover:text-sky-300 transition-colors shadow-md"
          >
            <span className="w-5 h-5 rounded-full bg-[#26A5E4] flex items-center justify-center">
              <SignupPlatformIcon platform="telegram" size={12} />
            </span>
            <span>{telegramContact.label || 'Contact'}</span>
          </a>
        )}
      </div>

      {/* 1-Click Platform Login Modal */}
      {oneClickPlatform && (() => {
        const meta = SIGNUP_PLATFORM_OPTIONS.find((p) => p.id === oneClickPlatform);
        if (!meta) return null;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
            <div className="w-full max-w-md bg-neutral-900 border border-neutral-800 rounded-2xl shadow-2xl p-6 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-neutral-800">
                <div className="flex items-center gap-2.5">
                  <span
                    style={{ background: meta.bg }}
                    className="w-8 h-8 rounded-lg flex items-center justify-center ring-1 ring-white/15"
                  >
                    <SignupPlatformIcon platform={oneClickPlatform} size={18} />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-white">
                      1-Click {meta.label} Login
                    </h2>
                    <p className="text-[11px] text-neutral-400">
                      Uses active session credentials or requests Admin approval
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setOneClickPlatform(null)}
                  className="p-1 text-neutral-400 hover:text-white rounded-lg"
                  aria-label="Close platform login dialog"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {oneClickBanner && (
                <div className="p-2.5 rounded-lg bg-sky-950/50 border border-sky-800/70 text-[11px] text-sky-200">
                  {oneClickBanner}
                </div>
              )}

              {oneClickError && (
                <div className="p-2.5 rounded-lg bg-red-950/60 border border-red-800 text-red-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>{oneClickError}</span>
                </div>
              )}

              <form onSubmit={handleOneClickCredentialSubmit} className="space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-300 mb-1">
                    {meta.label} Username, Email, or ID
                  </label>
                  <input
                    type="text"
                    required
                    placeholder={meta.handlePlaceholder}
                    value={oneClickIdentifier}
                    onChange={(e) => setOneClickIdentifier(e.target.value)}
                    className="w-full text-xs px-3 py-2 rounded-lg border border-neutral-800 bg-neutral-950 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-300 mb-1">
                    Password (Leave blank if reusing active session)
                  </label>
                  <div className="relative">
                    <input
                      type={showOneClickPwd ? 'text' : 'password'}
                      placeholder="4–60 chars"
                      value={oneClickPassword}
                      onChange={(e) => setOneClickPassword(e.target.value)}
                      className="w-full text-xs font-mono px-3 pr-8 py-2 rounded-lg border border-neutral-800 bg-neutral-950 text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowOneClickPwd((p) => !p)}
                      className="absolute right-2.5 top-2 text-neutral-500 hover:text-neutral-300"
                    >
                      {showOneClickPwd ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={oneClickLoading}
                  className="w-full py-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {oneClickLoading ? 'Signing In...' : `Continue with ${meta.label}`}
                </button>
              </form>

              <div className="pt-2 border-t border-neutral-800 flex items-center justify-between text-[11px]">
                <span className="text-neutral-400">New user on {meta.label}?</span>
                <button
                  type="button"
                  onClick={() => openPlatformSignupModal(oneClickPlatform)}
                  className="font-semibold text-sky-400 hover:underline"
                >
                  Apply for {meta.label} Access →
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Platform Sign-Up Application Modal */}
      {activeSignupPlatform && activePlatformMeta && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-neutral-900 border border-neutral-800 rounded-2xl shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-800">
              <div className="flex items-center gap-2.5">
                <span
                  style={{ background: activePlatformMeta.bg }}
                  className="w-8 h-8 rounded-lg flex items-center justify-center ring-1 ring-white/15"
                >
                  <SignupPlatformIcon platform={activeSignupPlatform} size={18} />
                </span>
                <div>
                  <h2 className="text-sm font-bold text-white">
                    {activePlatformMeta.label} Sign-Up Application
                  </h2>
                  <p className="text-[11px] text-neutral-400">
                    Requires Administrator approval before activation
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveSignupPlatform(null)}
                className="p-1 text-neutral-400 hover:text-white rounded-lg"
                aria-label="Close sign-up dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {signupSubmitted ? (
              <div className="space-y-4">
                <div className="p-3.5 rounded-xl bg-emerald-950/50 border border-emerald-800/70 text-xs text-emerald-200 space-y-1.5">
                  <div className="font-bold text-emerald-300 flex items-center gap-1.5">
                    <Clock className="w-4 h-4" />
                    <span>Application Pending Admin Approval</span>
                  </div>
                  <p className="text-emerald-200/90 leading-relaxed">{signupSubmitted.message}</p>
                  <div className="text-[11px] font-mono text-emerald-300/90 pt-1">
                    ID: @{signupSubmitted.request.username} · Platform:{' '}
                    {signupSubmitted.request.signupPlatform?.toUpperCase()}
                  </div>
                </div>

                {signupSubmitted.request.signupPlatform === 'telegram' && (
                  <div className="p-3.5 rounded-xl bg-sky-950/40 border border-sky-800/70 space-y-2.5 text-xs">
                    <div className="font-semibold text-sky-300 flex items-center justify-between">
                      <span>Step 2: Telegram Bot /start Verification</span>
                      {signupSubmitted.telegramStartVerified ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400 font-bold">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Verified
                        </span>
                      ) : (
                        <span className="text-amber-300 font-medium">Awaiting /start...</span>
                      )}
                    </div>

                    {signupSubmitted.telegramDeepLink ? (
                      <a
                        href={signupSubmitted.telegramDeepLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-[#26A5E4] hover:bg-[#1e96d1] text-white font-semibold"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Open Telegram Bot &amp; Send /start</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    ) : (
                      <p className="text-[11px] text-neutral-300">
                        Open the configured Telegram Bot and send{' '}
                        <code className="px-1.5 py-0.5 rounded bg-neutral-800 text-sky-300">
                          /start {signupSubmitted.request.telegramStartToken}
                        </code>
                        . Your account will stay inactive until the Administrator approves it.
                      </p>
                    )}

                    {signupSubmitted.telegramStartVerified && (
                      <p className="text-[11px] text-emerald-300">
                        Bot /start received! An Administrator will review and activate your account shortly.
                      </p>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setActiveSignupPlatform(null)}
                  className="w-full py-2.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-white text-xs font-semibold"
                >
                  Done
                </button>
              </div>
            ) : (
              <form onSubmit={handlePlatformSignupSubmit} className="space-y-3">
                {signupError && (
                  <div className="p-2.5 rounded-lg bg-red-950/60 border border-red-800 text-red-200 text-xs flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <span>{signupError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-300 mb-1">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={80}
                      placeholder="Your name"
                      value={signupName}
                      onChange={(e) => setSignupName(e.target.value)}
                      className="w-full text-xs px-3 py-2 rounded-lg border border-neutral-800 bg-neutral-950 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-300 mb-1">
                      {activeSignupPlatform === 'gmail' ? 'Gmail Address' : 'Email Address'}
                    </label>
                    <input
                      type="email"
                      required
                      placeholder={activeSignupPlatform === 'gmail' ? 'you@gmail.com' : 'name@example.com'}
                      value={signupEmail}
                      onChange={(e) => setSignupEmail(e.target.value)}
                      className="w-full text-xs px-3 py-2 rounded-lg border border-neutral-800 bg-neutral-950 text-white"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-300 mb-1">
                      Phone Number
                    </label>
                    <div className="relative">
                      <Phone className="w-3.5 h-3.5 text-neutral-500 absolute left-2.5 top-2.5" />
                      <input
                        type="tel"
                        placeholder="+15551234567"
                        value={signupPhone}
                        onChange={(e) => setSignupPhone(e.target.value)}
                        className="w-full text-xs pl-8 pr-3 py-2 rounded-lg border border-neutral-800 bg-neutral-950 text-white"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-300 mb-1">
                      {activePlatformMeta.handleLabel}
                    </label>
                    <div className="relative">
                      <AtSign className="w-3.5 h-3.5 text-neutral-500 absolute left-2.5 top-2.5" />
                      <input
                        type="text"
                        placeholder={activePlatformMeta.handlePlaceholder}
                        value={signupHandle}
                        onChange={(e) => setSignupHandle(e.target.value)}
                        className="w-full text-xs pl-8 pr-3 py-2 rounded-lg border border-neutral-800 bg-neutral-950 text-white"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-300 mb-1">
                      Desired Username / ID
                    </label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={32}
                      placeholder="3–32 chars"
                      value={signupUsername}
                      onChange={(e) => setSignupUsername(e.target.value)}
                      className="w-full text-xs font-mono px-3 py-2 rounded-lg border border-neutral-800 bg-neutral-950 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-300 mb-1">
                      Password (4–60 chars)
                    </label>
                    <div className="relative">
                      <input
                        type={showSignupPassword ? 'text' : 'password'}
                        required
                        minLength={4}
                        maxLength={60}
                        autoComplete="new-password"
                        placeholder="4–60 chars"
                        value={signupPassword}
                        onChange={(e) => setSignupPassword(e.target.value)}
                        className="w-full text-xs font-mono px-3 pr-8 py-2 rounded-lg border border-neutral-800 bg-neutral-950 text-white"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSignupPassword((p) => !p)}
                        className="absolute right-2.5 top-2 text-neutral-500 hover:text-neutral-300"
                      >
                        {showSignupPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-neutral-300 mb-1">
                    Requested Access Role
                  </label>
                  <select
                    value={signupRole}
                    onChange={(e) => setSignupRole(e.target.value as 'member' | 'editor' | 'moderator')}
                    className="w-full text-xs px-3 py-2 rounded-lg border border-neutral-800 bg-neutral-950 text-white"
                  >
                    <option value="member">Member — Live Chat</option>
                    <option value="moderator">Moderator — Live Chat, Campaigns &amp; Filtering</option>
                    <option value="editor">Editor — Operations &amp; Team Management</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-neutral-300 mb-1">
                    Note (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={300}
                    placeholder="Optional message for the Administrator"
                    value={signupReason}
                    onChange={(e) => setSignupReason(e.target.value)}
                    className="w-full text-xs px-3 py-2 rounded-lg border border-neutral-800 bg-neutral-950 text-white"
                  />
                </div>

                <label className="flex items-start gap-2 text-[11px] text-neutral-300 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={signupOptInConsent}
                    onChange={(e) => setSignupOptInConsent(e.target.checked)}
                    className="mt-0.5 accent-sky-500"
                  />
                  <span>
                    I consent to receive account activation updates and promotional opt-in notifications via{' '}
                    <strong className="capitalize text-white">{activePlatformMeta.label}</strong>. Account remains
                    inactive until approved by an Administrator.
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {loading
                    ? 'Submitting Application...'
                    : activeSignupPlatform === 'telegram'
                    ? 'Continue to Telegram Bot (/start)'
                    : 'Submit Application for Admin Approval'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
      {passwordRecoveryModal}
    </div>
  );
};
