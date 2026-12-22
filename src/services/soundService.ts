export type LiveChatRingtoneId =
  | 'soft_breeze'
  | 'calm_droplet'
  | 'velvet_chime'
  | 'whisper_bell'
  | 'custom'
  | 'silent';

export type SystemRingtoneId =
  | 'crystal_ping'
  | 'soft_double_tap'
  | 'calm_beacon'
  | 'executive_tone'
  | 'custom'
  | 'silent';

export interface AudioRingtonePreferences {
  liveChatRingtone: LiveChatRingtoneId;
  liveChatVolume: number; // 0 to 1
  customLiveChatToneDataUrl?: string;
  customLiveChatToneName?: string;
  systemRingtone: SystemRingtoneId;
  systemVolume: number; // 0 to 1
  customSystemToneDataUrl?: string;
  customSystemToneName?: string;
}

export const LIVE_CHAT_RINGTONE_OPTIONS: Array<{
  id: LiveChatRingtoneId;
  label: string;
  description: string;
}> = [
  {
    id: 'soft_breeze',
    label: 'Soft Breeze (Default)',
    description: 'Gentle, warm harmonic swell — soft and non-intrusive for active chats',
  },
  {
    id: 'calm_droplet',
    label: 'Calm Droplet',
    description: 'Soft mellow water-drop bell tone',
  },
  {
    id: 'velvet_chime',
    label: 'Velvet Marimba',
    description: 'Warm low-frequency marimba chord',
  },
  {
    id: 'whisper_bell',
    label: 'Whisper Bell',
    description: 'Airy, ultra-soft single chime',
  },
  {
    id: 'custom',
    label: 'Custom Uploaded Tone',
    description: 'Play your own uploaded MP3, WAV, or OGG notification sound',
  },
  {
    id: 'silent',
    label: 'Silent (Muted)',
    description: 'Mute live chat incoming ringtones',
  },
];

export const SYSTEM_RINGTONE_OPTIONS: Array<{
  id: SystemRingtoneId;
  label: string;
  description: string;
}> = [
  {
    id: 'crystal_ping',
    label: 'Crystal Ping (Default)',
    description: 'Clean two-note system notification chime',
  },
  {
    id: 'soft_double_tap',
    label: 'Soft Double Tap',
    description: 'Gentle double pulse for alerts & webhooks',
  },
  {
    id: 'calm_beacon',
    label: 'Calm Beacon',
    description: 'Warm ascending three-note system alert',
  },
  {
    id: 'executive_tone',
    label: 'Executive Tone',
    description: 'Subtle crisp alert for approvals & system events',
  },
  {
    id: 'custom',
    label: 'Custom Uploaded Tone',
    description: 'Play your own uploaded MP3, WAV, or OGG alert sound',
  },
  {
    id: 'silent',
    label: 'Silent (Muted)',
    description: 'Mute system notification ringtones',
  },
];

const AUDIO_PREFS_STORAGE_KEY = 'telepulse_audio_prefs_v1';

const DEFAULT_AUDIO_PREFS: AudioRingtonePreferences = {
  liveChatRingtone: 'soft_breeze',
  liveChatVolume: 0.45,
  systemRingtone: 'crystal_ping',
  systemVolume: 0.5,
};

export function getAudioRingtonePreferences(): AudioRingtonePreferences {
  try {
    const raw = localStorage.getItem(AUDIO_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_AUDIO_PREFS };
    const parsed = JSON.parse(raw);
    return {
      liveChatRingtone: parsed?.liveChatRingtone || DEFAULT_AUDIO_PREFS.liveChatRingtone,
      liveChatVolume:
        typeof parsed?.liveChatVolume === 'number'
          ? Math.max(0, Math.min(1, parsed.liveChatVolume))
          : DEFAULT_AUDIO_PREFS.liveChatVolume,
      customLiveChatToneDataUrl:
        typeof parsed?.customLiveChatToneDataUrl === 'string' && parsed.customLiveChatToneDataUrl.startsWith('data:audio/')
          ? parsed.customLiveChatToneDataUrl
          : undefined,
      customLiveChatToneName:
        typeof parsed?.customLiveChatToneName === 'string' ? parsed.customLiveChatToneName : undefined,
      systemRingtone: parsed?.systemRingtone || DEFAULT_AUDIO_PREFS.systemRingtone,
      systemVolume:
        typeof parsed?.systemVolume === 'number'
          ? Math.max(0, Math.min(1, parsed.systemVolume))
          : DEFAULT_AUDIO_PREFS.systemVolume,
      customSystemToneDataUrl:
        typeof parsed?.customSystemToneDataUrl === 'string' && parsed.customSystemToneDataUrl.startsWith('data:audio/')
          ? parsed.customSystemToneDataUrl
          : undefined,
      customSystemToneName:
        typeof parsed?.customSystemToneName === 'string' ? parsed.customSystemToneName : undefined,
    };
  } catch {
    return { ...DEFAULT_AUDIO_PREFS };
  }
}

export function saveAudioRingtonePreferences(
  updates: Partial<AudioRingtonePreferences>
): AudioRingtonePreferences {
  const next = { ...getAudioRingtonePreferences(), ...updates };
  try {
    localStorage.setItem(AUDIO_PREFS_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent('telepulse:audio-prefs-updated', { detail: next }));
  } catch {}
  return next;
}

function getAudioContext(): AudioContext | null {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    return new Ctx();
  } catch {
    return null;
  }
}

function playCustomAudioDataUrl(dataUrl: string, volume: number): boolean {
  try {
    if (!dataUrl || !dataUrl.startsWith('data:audio/')) return false;
    const audio = new Audio(dataUrl);
    audio.volume = Math.max(0, Math.min(1, volume));
    void audio.play().catch(() => {});
    return true;
  } catch {
    return false;
  }
}

function scheduleSoftNote(
  ctx: AudioContext,
  masterGain: GainNode,
  freq: number,
  startOffset: number,
  duration: number,
  peakGain: number,
  wave: OscillatorType = 'sine',
  useWarmFilter = true
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = wave;
  osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);

  const t0 = ctx.currentTime + startOffset;
  const attack = Math.min(0.045, duration * 0.25);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(Math.max(0.0005, peakGain), t0 + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

  if (useWarmFilter) {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1600, t0);
    osc.connect(filter);
    filter.connect(gain);
  } else {
    osc.connect(gain);
  }

  gain.connect(masterGain);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

export function playLiveChatRingtone(overrideId?: LiveChatRingtoneId, overrideVolume?: number): void {
  const prefs = getAudioRingtonePreferences();
  const toneId = overrideId ?? prefs.liveChatRingtone;
  const vol = overrideVolume ?? prefs.liveChatVolume;
  if (toneId === 'silent' || vol <= 0.01) return;

  if (toneId === 'custom' && prefs.customLiveChatToneDataUrl) {
    if (playCustomAudioDataUrl(prefs.customLiveChatToneDataUrl, vol)) return;
  }

  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const master = ctx.createGain();
    master.gain.setValueAtTime(Math.max(0.02, Math.min(1, vol)) * 0.28, ctx.currentTime);
    master.connect(ctx.destination);

    if (toneId === 'soft_breeze' || toneId === 'custom') {
      scheduleSoftNote(ctx, master, 523.25, 0.0, 0.34, 0.55, 'sine', true);
      scheduleSoftNote(ctx, master, 659.25, 0.11, 0.38, 0.48, 'sine', true);
      scheduleSoftNote(ctx, master, 783.99, 0.22, 0.48, 0.36, 'triangle', true);
    } else if (toneId === 'calm_droplet') {
      scheduleSoftNote(ctx, master, 587.33, 0.0, 0.28, 0.55, 'sine', true);
      scheduleSoftNote(ctx, master, 880.0, 0.13, 0.38, 0.34, 'sine', true);
    } else if (toneId === 'velvet_chime') {
      scheduleSoftNote(ctx, master, 392.0, 0.0, 0.36, 0.6, 'triangle', true);
      scheduleSoftNote(ctx, master, 493.88, 0.09, 0.42, 0.5, 'sine', true);
      scheduleSoftNote(ctx, master, 587.33, 0.18, 0.48, 0.4, 'sine', true);
    } else if (toneId === 'whisper_bell') {
      scheduleSoftNote(ctx, master, 698.46, 0.0, 0.45, 0.42, 'sine', true);
      scheduleSoftNote(ctx, master, 1046.5, 0.06, 0.42, 0.22, 'sine', true);
    }

    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 900);
  } catch {
    void ctx.close().catch(() => {});
  }
}

export function playSystemNotificationRingtone(overrideId?: SystemRingtoneId, overrideVolume?: number): void {
  const prefs = getAudioRingtonePreferences();
  const toneId = overrideId ?? prefs.systemRingtone;
  const vol = overrideVolume ?? prefs.systemVolume;
  if (toneId === 'silent' || vol <= 0.01) return;

  if (toneId === 'custom' && prefs.customSystemToneDataUrl) {
    if (playCustomAudioDataUrl(prefs.customSystemToneDataUrl, vol)) return;
  }

  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const master = ctx.createGain();
    master.gain.setValueAtTime(Math.max(0.02, Math.min(1, vol)) * 0.32, ctx.currentTime);
    master.connect(ctx.destination);

    if (toneId === 'crystal_ping' || toneId === 'custom') {
      scheduleSoftNote(ctx, master, 659.25, 0.0, 0.16, 0.6, 'sine', false);
      scheduleSoftNote(ctx, master, 987.77, 0.1, 0.24, 0.5, 'sine', false);
    } else if (toneId === 'soft_double_tap') {
      scheduleSoftNote(ctx, master, 740.0, 0.0, 0.12, 0.55, 'triangle', true);
      scheduleSoftNote(ctx, master, 740.0, 0.15, 0.18, 0.5, 'triangle', true);
    } else if (toneId === 'calm_beacon') {
      scheduleSoftNote(ctx, master, 440.0, 0.0, 0.16, 0.5, 'sine', true);
      scheduleSoftNote(ctx, master, 554.37, 0.1, 0.18, 0.5, 'sine', true);
      scheduleSoftNote(ctx, master, 659.25, 0.2, 0.28, 0.45, 'sine', true);
    } else if (toneId === 'executive_tone') {
      scheduleSoftNote(ctx, master, 523.25, 0.0, 0.14, 0.55, 'triangle', false);
      scheduleSoftNote(ctx, master, 783.99, 0.11, 0.22, 0.48, 'sine', false);
    }

    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 750);
  } catch {
    void ctx.close().catch(() => {});
  }
}
