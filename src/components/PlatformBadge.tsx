import React from 'react';
import { MessagingPlatform, OmnichannelPlatform } from '../types';

export interface PlatformCredentialField {
  key: string;
  label: string;
  placeholder: string;
  secret?: boolean;
  required?: boolean;
  type?: 'text' | 'password' | 'url' | 'select';
  options?: { value: string; label: string }[];
  helper?: string;
}

export interface PlatformDefinition {
  id: OmnichannelPlatform;
  name: string;
  shortName: string;
  brandColor: string;
  badgeClass: string;
  ringClass: string;
  description: string;
  credentialFields: PlatformCredentialField[];
}

const RAW_OMNICHANNEL_PLATFORMS: PlatformDefinition[] = [
  {
    id: 'whatsapp',
    name: 'WhatsApp',
    shortName: 'WA',
    brandColor: '#25D366',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    ringClass: 'ring-emerald-500/40',
    description: 'Meta WhatsApp Cloud API (Personal & Business) or custom WhatsApp gateway.',
    credentialFields: [
      {
        key: 'phoneNumberId',
        label: 'Phone Number ID',
        placeholder: 'e.g. 284910294810234',
        required: true,
      },
      {
        key: 'wabaId',
        label: 'Business Account ID (WABA)',
        placeholder: 'e.g. 109482716253412',
      },
      {
        key: 'accessToken',
        label: 'Cloud API Access Token',
        placeholder: 'EAAGm0PX4ZCps...',
        secret: true,
        required: true,
        type: 'password',
      },
      {
        key: 'webhookUrl',
        label: 'Custom Bridge / Webhook URL (Optional)',
        placeholder: 'https://your-whatsapp-gateway.example/send',
        type: 'url',
      },
    ],
  },
  {
    id: 'viber',
    name: 'Viber',
    shortName: 'VB',
    brandColor: '#7360F2',
    badgeClass: 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30',
    ringClass: 'ring-violet-500/40',
    description: 'Viber Personal & Business Messaging API with multiple sender tokens.',
    credentialFields: [
      {
        key: 'senderName',
        label: 'Viber Sender / Bot Name',
        placeholder: 'e.g. Telepluse Support',
        required: true,
      },
      {
        key: 'authToken',
        label: 'Viber App Key / Auth Token',
        placeholder: '51908ab23f...',
        secret: true,
        required: true,
        type: 'password',
      },
      {
        key: 'senderAvatar',
        label: 'Sender Avatar URL (Optional)',
        placeholder: 'https://cdn.example.com/logo.png',
        type: 'url',
      },
      {
        key: 'webhookUrl',
        label: 'Custom Webhook / Bridge URL (Optional)',
        placeholder: 'https://your-viber-bridge.example/send',
        type: 'url',
      },
    ],
  },
  {
    id: 'textnow',
    name: 'TextNow',
    shortName: 'TN',
    brandColor: '#5B4BFF',
    badgeClass: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
    ringClass: 'ring-indigo-500/40',
    description: 'TextNow virtual number sessions via live connect.sid cookie or Custom Bridge / Relay URL.',
    credentialFields: [
      {
        key: 'username',
        label: 'TextNow Username / Email',
        placeholder: 'e.g. outreach_line_1',
        required: true,
      },
      {
        key: 'fromNumber',
        label: 'TextNow Virtual Number',
        placeholder: '+14155550199',
        required: true,
      },
      {
        key: 'apiKey',
        label: 'connect.sid Session Cookie / Copy-as-cURL',
        placeholder: 's%3A..., connect.sid=..., or full Copy-as-cURL output',
        secret: true,
        required: true,
        type: 'password',
      },
      {
        key: 'csrfToken',
        label: 'XSRF / _csrf Cookie (Optional)',
        placeholder: 'Paste _csrf or XSRF-TOKEN cookie if required by TextNow',
        secret: true,
        type: 'password',
      },
      {
        key: 'proxyRawUrl',
        label: 'Custom US/CA Residential Proxy (Optional)',
        placeholder: 'socks5://user:pass@us-proxy:1080 or http://...',
        secret: true,
        type: 'password',
      },
      {
        key: 'webhookUrl',
        label: 'TextNow Bridge / Relay URL (Optional)',
        placeholder: 'https://your-textnow-relay.example/send',
        type: 'url',
      },
    ],
  },
  {
    id: 'google_voice',
    name: 'Google Voice',
    shortName: 'GV',
    brandColor: '#0F9D58',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    ringClass: 'ring-emerald-500/40',
    description: '1-Click Google Voice setup with Email credentials and automatic US/Canada proxy routing.',
    credentialFields: [
      {
        key: 'email',
        label: 'Google / Gmail Email Address',
        placeholder: 'name@gmail.com',
        required: true,
        type: 'text',
      },
      {
        key: 'password',
        label: 'Account Password / App Password',
        placeholder: 'Enter password',
        secret: true,
        type: 'password',
      },
      {
        key: 'fromNumber',
        label: 'Google Voice Number (US/CA)',
        placeholder: '+14155550199',
      },
      {
        key: 'proxyRegion',
        label: 'Auto Proxy Region',
        placeholder: 'US',
        type: 'select',
        options: [
          { value: 'US', label: 'United States (US Proxy)' },
          { value: 'CA', label: 'Canada (CA Proxy)' },
        ],
      },
      {
        key: 'webhookUrl',
        label: 'Custom Google Voice Relay URL (Optional)',
        placeholder: 'https://your-gvoice-relay.example/send',
        type: 'url',
      },
    ],
  },
  {
    id: 'instagram',
    name: 'Instagram',
    shortName: 'IG',
    brandColor: '#E1306C',
    badgeClass: 'bg-pink-500/15 text-pink-700 dark:text-pink-300 border-pink-500/30',
    ringClass: 'ring-pink-500/40',
    description: 'Log in with Instagram credentials or Graph API for bulk Direct Messaging.',
    credentialFields: [
      {
        key: 'username',
        label: 'Instagram Username / Handle',
        placeholder: 'your_brand_account',
        required: true,
        type: 'text',
      },
      {
        key: 'email',
        label: 'Instagram Email (Optional)',
        placeholder: 'name@example.com',
        type: 'text',
      },
      {
        key: 'password',
        label: 'Password',
        placeholder: 'Enter account password',
        secret: true,
        required: true,
        type: 'password',
      },
      {
        key: 'igUserId',
        label: 'Instagram Business Account ID (Optional Graph API)',
        placeholder: 'e.g. 17841400000000000',
      },
      {
        key: 'accessToken',
        label: 'Instagram Graph Access Token (Optional)',
        placeholder: 'EAAGm0PX4ZCps...',
        secret: true,
        type: 'password',
      },
      {
        key: 'webhookUrl',
        label: 'Custom Instagram DM Bridge URL (Optional)',
        placeholder: 'https://your-ig-bridge.example/send',
        type: 'url',
      },
      {
        key: 'verifyToken',
        label: 'Webhook Verify Token (Optional)',
        placeholder: 'Meta webhook verify token',
        type: 'text',
      },
      {
        key: 'appSecret',
        label: 'Meta App Secret (Optional Signature)',
        placeholder: 'App secret for X-Hub-Signature-256',
        secret: true,
        type: 'password',
      },
    ],
  },
  {
    id: 'sms',
    name: 'SMS',
    shortName: 'SMS',
    brandColor: '#0EA5E9',
    badgeClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
    ringClass: 'ring-sky-500/40',
    description: 'Twilio SMS or HTTP/SMPP bulk SMS gateway connections.',
    credentialFields: [
      {
        key: 'provider',
        label: 'Gateway Type',
        placeholder: 'twilio',
        type: 'select',
        options: [
          { value: 'twilio', label: 'Twilio Programmable SMS' },
          { value: 'http_gateway', label: 'Custom HTTP / Bulk SMS Gateway' },
        ],
      },
      {
        key: 'twilioSid',
        label: 'Twilio Account SID / Gateway API Key',
        placeholder: 'ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
        required: true,
      },
      {
        key: 'authToken',
        label: 'Auth Token / API Secret',
        placeholder: 'Secret token',
        secret: true,
        required: true,
        type: 'password',
      },
      {
        key: 'senderId',
        label: 'From Number / Sender ID',
        placeholder: '+15551234567 or BRANDID',
        required: true,
      },
      {
        key: 'endpointUrl',
        label: 'HTTP SMS Endpoint URL (for HTTP Gateway)',
        placeholder: 'https://bulksms.example/api/smsapi',
        type: 'url',
      },
    ],
  },
  {
    id: 'messenger',
    name: 'Facebook Messenger',
    shortName: 'FB',
    brandColor: '#0084FF',
    badgeClass: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30',
    ringClass: 'ring-blue-500/40',
    description: 'Personal Messenger & Facebook Pages — email/password login or Meta Page Token / Bridge URL.',
    credentialFields: [
      {
        key: 'email',
        label: 'Facebook / Messenger Email Address',
        placeholder: 'name@example.com',
        required: true,
        type: 'text',
      },
      {
        key: 'password',
        label: 'Password',
        placeholder: 'Enter account password',
        secret: true,
        required: true,
        type: 'password',
      },
      {
        key: 'pageId',
        label: 'Facebook Page ID (Optional Live API)',
        placeholder: 'e.g. 104928172635412',
        type: 'text',
      },
      {
        key: 'accessToken',
        label: 'Messenger Page Access Token (Optional Live API)',
        placeholder: 'EAAGm0PX4ZCps...',
        secret: true,
        type: 'password',
      },
      {
        key: 'webhookUrl',
        label: 'Custom Bridge / Webhook URL (Optional)',
        placeholder: 'https://your-messenger-bridge.example/send',
        type: 'url',
      },
      {
        key: 'verifyToken',
        label: 'Webhook Verify Token (Optional)',
        placeholder: 'Meta webhook verify token',
        type: 'text',
      },
      {
        key: 'appSecret',
        label: 'Meta App Secret (Optional Signature)',
        placeholder: 'App secret for X-Hub-Signature-256',
        secret: true,
        type: 'password',
      },
    ],
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    shortName: 'TT',
    brandColor: '#FF0050',
    badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
    ringClass: 'ring-rose-500/40',
    description: 'TikTok Personal & Business — direct login or Custom Bridge / Webhook URL for DM relay.',
    credentialFields: [
      {
        key: 'email',
        label: 'TikTok Email Address',
        placeholder: 'name@example.com',
        required: true,
        type: 'text',
      },
      {
        key: 'password',
        label: 'Password',
        placeholder: 'Enter account password',
        secret: true,
        required: true,
        type: 'password',
      },
      {
        key: 'webhookUrl',
        label: 'Custom Bridge / Webhook URL (Optional)',
        placeholder: 'https://your-tiktok-bridge.example/send',
        type: 'url',
      },
    ],
  },
  {
    id: 'snapchat',
    name: 'Snapchat',
    shortName: 'SC',
    brandColor: '#EAB308',
    badgeClass: 'bg-amber-400/20 text-amber-800 dark:text-amber-300 border-amber-400/40',
    ringClass: 'ring-amber-400/50',
    description: 'Log in directly to Snapchat with email/password or attach a Custom Bridge / Webhook URL for live relay.',
    credentialFields: [
      {
        key: 'email',
        label: 'Snapchat Email Address',
        placeholder: 'name@example.com',
        required: true,
        type: 'text',
      },
      {
        key: 'password',
        label: 'Password',
        placeholder: 'Enter account password',
        secret: true,
        required: true,
        type: 'password',
      },
      {
        key: 'webhookUrl',
        label: 'Custom Bridge / Webhook URL (Optional)',
        placeholder: 'https://your-snapchat-bridge.example/send',
        type: 'url',
      },
    ],
  },
];

// Canonical platform order requested:
// Telegram > WhatsApp > Viber > Instagram > Messenger > TikTok > Snapchat > TextNow > Google Voice > SMS
export const CANONICAL_OMNICHANNEL_ORDER: readonly OmnichannelPlatform[] = [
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

export const CANONICAL_ALL_PLATFORMS_ORDER: readonly MessagingPlatform[] = [
  'telegram',
  ...CANONICAL_OMNICHANNEL_ORDER,
] as const;

export const OMNICHANNEL_PLATFORMS: PlatformDefinition[] = CANONICAL_OMNICHANNEL_ORDER
  .map((id) => RAW_OMNICHANNEL_PLATFORMS.find((p) => p.id === id))
  .filter((p): p is PlatformDefinition => Boolean(p));

export function getPlatformMeta(platform?: MessagingPlatform | 'email' | 'facebook'): {
  id: MessagingPlatform | 'email';
  name: string;
  shortName: string;
  brandColor: string;
  badgeClass: string;
} {
  if (platform === 'email') {
    return {
      id: 'email',
      name: 'Email',
      shortName: 'EM',
      brandColor: '#EA4335',
      badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
    };
  }
  const normalized = platform === 'facebook' ? 'messenger' : platform;
  if (!normalized || normalized === 'telegram') {
    return {
      id: 'telegram',
      name: 'Telegram',
      shortName: 'TG',
      brandColor: '#26A5E4',
      badgeClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
    };
  }
  return (
    OMNICHANNEL_PLATFORMS.find((p) => p.id === normalized) || {
      id: 'telegram',
      name: 'Telegram',
      shortName: 'TG',
      brandColor: '#26A5E4',
      badgeClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
    }
  );
}

export const PlatformLogo: React.FC<{
  platform?: MessagingPlatform | 'email' | 'facebook';
  size?: number;
  className?: string;
}> = ({ platform = 'telegram', size = 18, className = '' }) => {
  const s = size;
  const resolvedPlatform = platform === 'facebook' ? 'messenger' : platform;

  switch (resolvedPlatform) {
    case 'whatsapp':
      return (
        <span
          title="WhatsApp"
          className={`inline-flex items-center justify-center rounded-md flex-shrink-0 ${className}`}
          style={{ width: s, height: s, backgroundColor: '#25D366' }}
        >
          <svg viewBox="0 0 24 24" width={s * 0.72} height={s * 0.72} fill="none">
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
        </span>
      );

    case 'viber':
      return (
        <span
          title="Viber"
          className={`inline-flex items-center justify-center rounded-md flex-shrink-0 ${className}`}
          style={{ width: s, height: s, backgroundColor: '#7360F2' }}
        >
          <svg viewBox="0 0 24 24" width={s * 0.72} height={s * 0.72} fill="none">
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
        </span>
      );

    case 'textnow':
      return (
        <span
          title="TextNow"
          className={`inline-flex items-center justify-center rounded-md flex-shrink-0 ${className}`}
          style={{ width: s, height: s, backgroundColor: '#5B4BFF' }}
        >
          <svg viewBox="0 0 24 24" width={s * 0.74} height={s * 0.74} fill="none">
            <path
              d="M4.5 5.5A2.5 2.5 0 0 1 7 3h10a2.5 2.5 0 0 1 2.5 2.5v9A2.5 2.5 0 0 1 17 17H9.5L5 20.5V17H7A2.5 2.5 0 0 1 4.5 14.5v-9Z"
              stroke="#FFFFFF"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <path d="M8.2 7.8h7.6M12 7.8v6.2" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" />
          </svg>
        </span>
      );

    case 'sms':
      return (
        <span
          title="SMS"
          className={`inline-flex items-center justify-center rounded-md flex-shrink-0 ${className}`}
          style={{ width: s, height: s, backgroundColor: '#0284C7' }}
        >
          <svg viewBox="0 0 24 24" width={s * 0.72} height={s * 0.72} fill="none">
            <path
              d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8A2.5 2.5 0 0 1 17.5 17H9l-4.5 3.5V17A2.5 2.5 0 0 1 4 14.5v-8Z"
              stroke="#FFFFFF"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <circle cx="8.5" cy="10.5" r="1.1" fill="#FFFFFF" />
            <circle cx="12" cy="10.5" r="1.1" fill="#FFFFFF" />
            <circle cx="15.5" cy="10.5" r="1.1" fill="#FFFFFF" />
          </svg>
        </span>
      );

    case 'messenger':
      return (
        <span
          title="Facebook Messenger"
          className={`inline-flex items-center justify-center rounded-md flex-shrink-0 ${className}`}
          style={{
            width: s,
            height: s,
            background: 'linear-gradient(135deg, #00B2FF 0%, #006AFF 55%, #A033FF 100%)',
          }}
        >
          <svg viewBox="0 0 24 24" width={s * 0.74} height={s * 0.74} fill="none">
            <path
              d="M12 3C6.9 3 3 6.7 3 11.4c0 2.66 1.32 5.03 3.4 6.57V21l3.08-1.7c.8.22 1.65.34 2.52.34 5.1 0 9-3.7 9-8.24C21 6.7 17.1 3 12 3Z"
              fill="#FFFFFF"
            />
            <path
              d="m7.6 13.7 3.2-3.4 2.2 2.2 3.4-3.4-3.2 3.4-2.2-2.2-3.4 3.4Z"
              stroke="#006AFF"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      );

    case 'tiktok':
      return (
        <span
          title="TikTok"
          className={`inline-flex items-center justify-center rounded-md flex-shrink-0 ${className}`}
          style={{ width: s, height: s, backgroundColor: '#111827' }}
        >
          <svg viewBox="0 0 24 24" width={s * 0.74} height={s * 0.74} fill="none">
            <path
              d="M14.5 4v9.6a3.4 3.4 0 1 1-2.5-3.28"
              stroke="#25F4EE"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M15.2 4.2c.6 2.3 2.3 3.8 4.6 4.1"
              stroke="#FE2C55"
              strokeWidth="2.1"
              strokeLinecap="round"
            />
            <path
              d="M14.8 4v9.6a3.4 3.4 0 1 1-2.6-3.3M14.8 4c.5 2.4 2.2 4 4.7 4.3"
              stroke="#FFFFFF"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      );

    case 'snapchat':
      return (
        <span
          title="Snapchat"
          className={`inline-flex items-center justify-center rounded-md flex-shrink-0 ${className}`}
          style={{ width: s, height: s, backgroundColor: '#FFFC00' }}
        >
          <svg viewBox="0 0 24 24" width={s * 0.74} height={s * 0.74} fill="none">
            <path
              d="M12 4.2c-2.6 0-4.3 1.85-4.3 4.55v1.55c-.6.2-1.2.12-1.5-.12-.35.55.15 1.15.95 1.4.25.08.35.42.18.75-.72 1.38-2.05 2.18-3.03 2.52.28.45 1.35.75 2.3.95.22.52.45 1.1.85 1.25.62.22 1.38-.28 2.45-.28s1.83.5 2.45.28c.4-.15.63-.73.85-1.25.95-.2 2.02-.5 2.3-.95-.98-.34-2.31-1.14-3.03-2.52-.17-.33-.07-.67.18-.75.8-.25 1.3-.85.95-1.4-.3.24-.9.32-1.5.12V8.75c0-2.7-1.7-4.55-4.3-4.55Z"
              fill="#FFFFFF"
              stroke="#111827"
              strokeWidth="1.45"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      );

    case 'google_voice':
      return (
        <span
          title="Google Voice"
          className={`inline-flex items-center justify-center rounded-md flex-shrink-0 ${className}`}
          style={{ width: s, height: s, backgroundColor: '#0F9D58' }}
        >
          <svg viewBox="0 0 24 24" width={s * 0.72} height={s * 0.72} fill="none">
            <rect x="9" y="3.5" width="6" height="10" rx="3" stroke="#FFFFFF" strokeWidth="1.9" />
            <path
              d="M6.2 10.5a5.8 5.8 0 0 0 11.6 0M12 16.3v3.7M9.2 20h5.6"
              stroke="#FFFFFF"
              strokeWidth="1.9"
              strokeLinecap="round"
            />
          </svg>
        </span>
      );

    case 'instagram':
      return (
        <span
          title="Instagram"
          className={`inline-flex items-center justify-center rounded-md flex-shrink-0 ${className}`}
          style={{
            width: s,
            height: s,
            background: 'linear-gradient(135deg, #F58529 0%, #DD2A7B 50%, #8134AF 100%)',
          }}
        >
          <svg viewBox="0 0 24 24" width={s * 0.72} height={s * 0.72} fill="none">
            <rect x="4" y="4" width="16" height="16" rx="4.5" stroke="#FFFFFF" strokeWidth="1.9" />
            <circle cx="12" cy="12" r="3.6" stroke="#FFFFFF" strokeWidth="1.9" />
            <circle cx="17" cy="7" r="1.1" fill="#FFFFFF" />
          </svg>
        </span>
      );

    case 'email':
      return (
        <span
          title="Email"
          className={`inline-flex items-center justify-center rounded-md flex-shrink-0 ${className}`}
          style={{ width: s, height: s, backgroundColor: '#EA4335' }}
        >
          <svg viewBox="0 0 24 24" width={s * 0.72} height={s * 0.72} fill="none">
            <rect x="3.5" y="5.5" width="17" height="13" rx="2.2" stroke="#FFFFFF" strokeWidth="1.9" />
            <path d="m4.5 7 7.5 5.5L19.5 7" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      );

    case 'telegram':
    default:
      return (
        <span
          title="Telegram"
          className={`inline-flex items-center justify-center rounded-md flex-shrink-0 ${className}`}
          style={{ width: s, height: s, backgroundColor: '#26A5E4' }}
        >
          <svg viewBox="0 0 24 24" width={s * 0.72} height={s * 0.72} fill="none">
            <path
              d="m20.4 4.9-2.8 14.2c-.2.9-.8 1.1-1.6.7l-4.4-3.3-2.1 2c-.23.23-.43.43-.88.43l.31-4.5 8.17-7.38c.35-.31-.08-.49-.55-.18L6.45 13.2 2.1 11.84c-.94-.3-.96-.94.2-1.4L19.1 3.96c.78-.29 1.46.18 1.3.94Z"
              fill="#FFFFFF"
            />
          </svg>
        </span>
      );
  }
};

export const ContactPlatformStatus: React.FC<{
  platform?: MessagingPlatform;
  isActive: boolean;
  size?: 'sm' | 'md';
  showLabel?: boolean;
  isSelectedRow?: boolean;
}> = ({ platform = 'telegram', isActive, size = 'sm', showLabel = false, isSelectedRow = false }) => {
  const meta = getPlatformMeta(platform);
  const statusText = isActive ? 'Active' : 'Inactive';
  const logoSize = size === 'md' ? 20 : 16;

  return (
    <span
      className="inline-flex items-center gap-1 flex-shrink-0"
      title={`${meta.name} · ${statusText}`}
      aria-label={`${meta.name} ${statusText}`}
    >
      <PlatformLogo platform={platform} size={logoSize} />
      <span
        data-channel-status={isActive ? 'active' : 'inactive'}
        className={`inline-block rounded-full flex-shrink-0 ${
          size === 'md' ? 'w-2.5 h-2.5' : 'w-2 h-2'
        } ${isActive ? 'bg-emerald-500' : 'bg-red-500'} ${
          isSelectedRow ? 'ring-1 ring-white/90' : 'ring-1 ring-white dark:ring-[#17212B]'
        }`}
      />
      {showLabel && (
        <span
          className={`text-[10px] font-semibold ${
            isSelectedRow
              ? 'text-white/90'
              : isActive
              ? 'text-emerald-700 dark:text-emerald-300'
              : 'text-red-600 dark:text-red-400'
          }`}
        >
          {meta.name} · {statusText}
        </span>
      )}
    </span>
  );
};
