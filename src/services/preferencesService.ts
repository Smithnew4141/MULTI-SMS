export type ThemePresetId =
  | 'midnight_sky'
  | 'ocean_slate'
  | 'emerald_pro'
  | 'royal_indigo'
  | 'crimson_carbon'
  | 'daylight_clean';

export type ToggleStyleId = 'pill' | 'sharp' | 'minimal';

export type UiSizePresetId = 'compact' | 'standard' | 'comfortable' | 'spacious' | 'custom';

export type MarginPresetId = 'tight' | 'compact' | 'standard' | 'airy' | 'spacious' | 'custom';

export interface ThemePresetDefinition {
  id: ThemePresetId;
  name: string;
  mode: 'dark' | 'light';
  accent: string;
  accentHover: string;
  surface: string;
  swatch: string;
}

export const THEME_PRESETS: ThemePresetDefinition[] = [
  {
    id: 'midnight_sky',
    name: 'Midnight Sky',
    mode: 'dark',
    accent: '#0ea5e9',
    accentHover: '#38bdf8',
    surface: '#0a0f1c',
    swatch: 'linear-gradient(135deg, #0a0f1c 0%, #0ea5e9 100%)',
  },
  {
    id: 'ocean_slate',
    name: 'Ocean Slate',
    mode: 'dark',
    accent: '#14b8a6',
    accentHover: '#2dd4bf',
    surface: '#0b141a',
    swatch: 'linear-gradient(135deg, #0b141a 0%, #14b8a6 100%)',
  },
  {
    id: 'emerald_pro',
    name: 'Emerald Pro',
    mode: 'dark',
    accent: '#10b981',
    accentHover: '#34d399',
    surface: '#071712',
    swatch: 'linear-gradient(135deg, #071712 0%, #10b981 100%)',
  },
  {
    id: 'royal_indigo',
    name: 'Royal Indigo',
    mode: 'dark',
    accent: '#6366f1',
    accentHover: '#818cf8',
    surface: '#0c0d1f',
    swatch: 'linear-gradient(135deg, #0c0d1f 0%, #6366f1 100%)',
  },
  {
    id: 'crimson_carbon',
    name: 'Crimson Carbon',
    mode: 'dark',
    accent: '#f43f5e',
    accentHover: '#fb7185',
    surface: '#140c10',
    swatch: 'linear-gradient(135deg, #140c10 0%, #f43f5e 100%)',
  },
  {
    id: 'daylight_clean',
    name: 'Daylight Clean',
    mode: 'light',
    accent: '#0284c7',
    accentHover: '#0369a1',
    surface: '#f8fafc',
    swatch: 'linear-gradient(135deg, #f8fafc 0%, #0284c7 100%)',
  },
];

export interface AppearancePreferences {
  themePreset: ThemePresetId;
  accentColor: string;
  toggleStyle: ToggleStyleId;
  uiSizePreset: UiSizePresetId;
  uiScalePercent: number; // 80 to 130
  componentRadius: 'sharp' | 'rounded' | 'soft';
  marginPreset: MarginPresetId;
  marginsLinked: boolean;
  componentMarginTop: number; // 0 to 64 px
  componentMarginRight: number; // 0 to 64 px
  componentMarginBottom: number; // 0 to 64 px
  componentMarginLeft: number; // 0 to 64 px
  workspaceMarginPx: number; // 0 to 64 px
  componentGapPx: number; // 0 to 48 px
}

export interface AutoCachePreferences {
  enabled: boolean;
  intervalMinutes: number; // 15 | 30 | 60 | 360 | 1440
  clearOnLoad: boolean;
  lastClearedAt: string | null;
}

const APPEARANCE_KEY = 'telepulse_appearance_prefs_v1';
const AUTO_CACHE_KEY = 'telepulse_auto_cache_prefs_v1';

export const DEFAULT_APPEARANCE_PREFS: AppearancePreferences = {
  themePreset: 'midnight_sky',
  accentColor: '#0ea5e9',
  toggleStyle: 'pill',
  uiSizePreset: 'standard',
  uiScalePercent: 100,
  componentRadius: 'rounded',
  marginPreset: 'tight',
  marginsLinked: true,
  componentMarginTop: 0,
  componentMarginRight: 0,
  componentMarginBottom: 0,
  componentMarginLeft: 0,
  workspaceMarginPx: 0,
  componentGapPx: 0,
};

export const DEFAULT_AUTO_CACHE_PREFS: AutoCachePreferences = {
  enabled: false,
  intervalMinutes: 60,
  clearOnLoad: false,
  lastClearedAt: null,
};

function clampPx(val: unknown, fallback: number, max: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(max, Math.round(num)));
}

export function getAppearancePreferences(): AppearancePreferences {
  try {
    const raw = localStorage.getItem(APPEARANCE_KEY);
    if (!raw) return { ...DEFAULT_APPEARANCE_PREFS };
    const parsed = JSON.parse(raw);
    const scale = Number(parsed?.uiScalePercent);
    const validMarginPreset: MarginPresetId =
      parsed?.marginPreset === 'tight' ||
      parsed?.marginPreset === 'compact' ||
      parsed?.marginPreset === 'standard' ||
      parsed?.marginPreset === 'airy' ||
      parsed?.marginPreset === 'spacious' ||
      parsed?.marginPreset === 'custom'
        ? parsed.marginPreset
        : 'tight';
    return {
      themePreset: THEME_PRESETS.some((p) => p.id === parsed?.themePreset)
        ? parsed.themePreset
        : DEFAULT_APPEARANCE_PREFS.themePreset,
      accentColor: /^#[0-9a-f]{6}$/i.test(String(parsed?.accentColor || ''))
        ? parsed.accentColor
        : DEFAULT_APPEARANCE_PREFS.accentColor,
      toggleStyle:
        parsed?.toggleStyle === 'sharp' || parsed?.toggleStyle === 'minimal' || parsed?.toggleStyle === 'pill'
          ? parsed.toggleStyle
          : 'pill',
      uiSizePreset:
        parsed?.uiSizePreset === 'compact' ||
        parsed?.uiSizePreset === 'standard' ||
        parsed?.uiSizePreset === 'comfortable' ||
        parsed?.uiSizePreset === 'spacious' ||
        parsed?.uiSizePreset === 'custom'
          ? parsed.uiSizePreset
          : 'standard',
      uiScalePercent: Number.isFinite(scale) ? Math.max(80, Math.min(130, Math.round(scale))) : 100,
      componentRadius:
        parsed?.componentRadius === 'sharp' ||
        parsed?.componentRadius === 'rounded' ||
        parsed?.componentRadius === 'soft'
          ? parsed.componentRadius
          : 'rounded',
      marginPreset: validMarginPreset,
      marginsLinked: typeof parsed?.marginsLinked === 'boolean' ? parsed.marginsLinked : true,
      componentMarginTop: clampPx(parsed?.componentMarginTop, 0, 64),
      componentMarginRight: clampPx(parsed?.componentMarginRight, 0, 64),
      componentMarginBottom: clampPx(parsed?.componentMarginBottom, 0, 64),
      componentMarginLeft: clampPx(parsed?.componentMarginLeft, 0, 64),
      workspaceMarginPx: clampPx(parsed?.workspaceMarginPx, 0, 64),
      componentGapPx: clampPx(parsed?.componentGapPx, 0, 48),
    };
  } catch {
    return { ...DEFAULT_APPEARANCE_PREFS };
  }
}

export function saveAppearancePreferences(
  updates: Partial<AppearancePreferences>
): AppearancePreferences {
  const next = { ...getAppearancePreferences(), ...updates };
  try {
    localStorage.setItem(APPEARANCE_KEY, JSON.stringify(next));
    applyAppearancePreferences(next);
    window.dispatchEvent(new CustomEvent('telepluse:appearance-updated', { detail: next }));
  } catch {}
  return next;
}

export function applyAppearancePreferences(prefs: AppearancePreferences): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const preset = THEME_PRESETS.find((p) => p.id === prefs.themePreset) || THEME_PRESETS[0];

  root.style.setProperty('--tp-accent', prefs.accentColor || preset.accent);
  root.style.setProperty('--tp-accent-hover', preset.accentHover);
  root.style.setProperty('--tp-surface', preset.surface);
  root.style.setProperty('--tp-ui-scale', `${Math.max(80, Math.min(130, prefs.uiScalePercent)) / 100}`);

  const radiusPx = prefs.componentRadius === 'sharp' ? '4px' : prefs.componentRadius === 'soft' ? '18px' : '10px';
  root.style.setProperty('--tp-radius', radiusPx);

  const mTop = clampPx(prefs.componentMarginTop, 0, 64);
  const mRight = clampPx(prefs.componentMarginRight, 0, 64);
  const mBottom = clampPx(prefs.componentMarginBottom, 0, 64);
  const mLeft = clampPx(prefs.componentMarginLeft, 0, 64);
  const wsMargin = clampPx(prefs.workspaceMarginPx, 0, 64);
  const gapPx = clampPx(prefs.componentGapPx, 0, 48);

  root.style.setProperty('--tp-margin-top', `${mTop}px`);
  root.style.setProperty('--tp-margin-right', `${mRight}px`);
  root.style.setProperty('--tp-margin-bottom', `${mBottom}px`);
  root.style.setProperty('--tp-margin-left', `${mLeft}px`);
  root.style.setProperty('--tp-margin-workspace', `${wsMargin}px`);
  root.style.setProperty('--tp-component-gap', `${gapPx}px`);

  const hasCustomMargins = mTop > 0 || mRight > 0 || mBottom > 0 || mLeft > 0;
  const hasWorkspaceMargin = wsMargin > 0;
  const hasCustomGap = gapPx > 0;

  root.setAttribute('data-custom-margins', hasCustomMargins ? 'true' : 'false');
  root.setAttribute('data-custom-ws-margin', hasWorkspaceMargin ? 'true' : 'false');
  root.setAttribute('data-custom-gap', hasCustomGap ? 'true' : 'false');

  // Apply root font size gently for proportional sizing across all components
  const basePx = (16 * Math.max(80, Math.min(130, prefs.uiScalePercent))) / 100;
  root.style.fontSize = `${basePx.toFixed(2)}px`;

  root.setAttribute('data-theme-preset', prefs.themePreset);
  root.setAttribute('data-toggle-style', prefs.toggleStyle);
  root.setAttribute('data-ui-radius', prefs.componentRadius);
}

export function getAutoCachePreferences(): AutoCachePreferences {
  try {
    const raw = localStorage.getItem(AUTO_CACHE_KEY);
    if (!raw) return { ...DEFAULT_AUTO_CACHE_PREFS };
    const parsed = JSON.parse(raw);
    const interval = Number(parsed?.intervalMinutes);
    return {
      enabled: Boolean(parsed?.enabled),
      intervalMinutes: Number.isFinite(interval) && interval >= 5 ? Math.min(1440 * 7, Math.round(interval)) : 60,
      clearOnLoad: Boolean(parsed?.clearOnLoad),
      lastClearedAt: typeof parsed?.lastClearedAt === 'string' ? parsed.lastClearedAt : null,
    };
  } catch {
    return { ...DEFAULT_AUTO_CACHE_PREFS };
  }
}

export function saveAutoCachePreferences(
  updates: Partial<AutoCachePreferences>
): AutoCachePreferences {
  const next = { ...getAutoCachePreferences(), ...updates };
  try {
    localStorage.setItem(AUTO_CACHE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent('telepluse:autocache-updated', { detail: next }));
  } catch {}
  return next;
}

export interface AutoChatSyncPreferences {
  enabled: boolean;
  intervalSeconds: number; // 15 | 30 | 60 | 120 | 300
  lastSyncedAt: string | null;
}

const AUTO_CHAT_SYNC_KEY = 'telepulse_auto_chat_sync_prefs_v1';

export const DEFAULT_AUTO_CHAT_SYNC_PREFS: AutoChatSyncPreferences = {
  enabled: true,
  intervalSeconds: 30,
  lastSyncedAt: null,
};

export function getAutoChatSyncPreferences(): AutoChatSyncPreferences {
  try {
    const raw = localStorage.getItem(AUTO_CHAT_SYNC_KEY);
    if (!raw) return { ...DEFAULT_AUTO_CHAT_SYNC_PREFS };
    const parsed = JSON.parse(raw);
    const interval = Number(parsed?.intervalSeconds);
    return {
      enabled: typeof parsed?.enabled === 'boolean' ? parsed.enabled : true,
      intervalSeconds: Number.isFinite(interval) && interval >= 15 ? Math.min(600, Math.round(interval)) : 30,
      lastSyncedAt: typeof parsed?.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
    };
  } catch {
    return { ...DEFAULT_AUTO_CHAT_SYNC_PREFS };
  }
}

export function saveAutoChatSyncPreferences(
  updates: Partial<AutoChatSyncPreferences>
): AutoChatSyncPreferences {
  const next = { ...getAutoChatSyncPreferences(), ...updates };
  try {
    localStorage.setItem(AUTO_CHAT_SYNC_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent('telepluse:autosync-updated', { detail: next }));
  } catch {}
  return next;
}

