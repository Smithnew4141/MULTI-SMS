import React, { useRef, useState } from 'react';
import {
  X,
  Palette,
  Volume2,
  SlidersHorizontal,
  Trash2,
  Upload,
  Check,
  RotateCcw,
  Sparkles,
  ToggleRight,
  Maximize2,
  Link2,
  Unlink2,
} from 'lucide-react';
import {
  AppearancePreferences,
  AutoCachePreferences,
  MarginPresetId,
  THEME_PRESETS,
  ToggleStyleId,
  UiSizePresetId,
  DEFAULT_APPEARANCE_PREFS,
  saveAppearancePreferences,
  saveAutoCachePreferences,
} from '../services/preferencesService';
import {
  LIVE_CHAT_RINGTONE_OPTIONS,
  SYSTEM_RINGTONE_OPTIONS,
  getAudioRingtonePreferences,
  saveAudioRingtonePreferences,
  playLiveChatRingtone,
  playSystemNotificationRingtone,
  LiveChatRingtoneId,
  SystemRingtoneId,
} from '../services/soundService';

interface AppearanceSettingsModalProps {
  open: boolean;
  onClose: () => void;
  appearance: AppearancePreferences;
  onAppearanceChange: (next: AppearancePreferences) => void;
  autoCache: AutoCachePreferences;
  onAutoCacheChange: (next: AutoCachePreferences) => void;
  onClearCacheNow: () => Promise<void> | void;
  onApplyThemeMode: (mode: 'dark' | 'light') => void;
}

const SIZE_PRESETS: Array<{ id: UiSizePresetId; label: string; scale: number }> = [
  { id: 'compact', label: 'Compact', scale: 90 },
  { id: 'standard', label: 'Standard', scale: 100 },
  { id: 'comfortable', label: 'Comfortable', scale: 110 },
  { id: 'spacious', label: 'Spacious', scale: 120 },
];

const MARGIN_PRESETS: Array<{
  id: MarginPresetId;
  label: string;
  side: number;
  workspace: number;
  gap: number;
}> = [
  { id: 'tight', label: 'Default (0px)', side: 0, workspace: 0, gap: 0 },
  { id: 'compact', label: 'Compact (4px)', side: 4, workspace: 8, gap: 8 },
  { id: 'standard', label: 'Balanced (8px)', side: 8, workspace: 16, gap: 14 },
  { id: 'airy', label: 'Airy (14px)', side: 14, workspace: 24, gap: 20 },
  { id: 'spacious', label: 'Spacious (22px)', side: 22, workspace: 36, gap: 28 },
];

const TOGGLE_STYLES: Array<{ id: ToggleStyleId; label: string; desc: string }> = [
  { id: 'pill', label: 'Modern Pill', desc: 'Smooth rounded switch' },
  { id: 'sharp', label: 'Enterprise Sharp', desc: 'Clean square toggle' },
  { id: 'minimal', label: 'Minimal Line', desc: 'Slim track & elevated knob' },
];

const ACCENT_SWATCHES = [
  '#0ea5e9',
  '#14b8a6',
  '#10b981',
  '#6366f1',
  '#8b5cf6',
  '#ec4899',
  '#f43f5e',
  '#f59e0b',
];

export const CustomToggleSwitch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  styleVariant?: ToggleStyleId;
  label?: string;
  decorative?: boolean;
}> = ({ checked, onChange, styleVariant, label, decorative = false }) => {
  const trackClassName = `tp-toggle-track relative inline-flex h-6 w-11 shrink-0 items-center border transition-colors ${
    decorative ? '' : 'cursor-pointer focus:outline-none focus:ring-2 focus:ring-sky-500/40'
  } ${
    checked
      ? 'border-transparent bg-[var(--tp-accent,#0ea5e9)]'
      : 'border-neutral-300 dark:border-neutral-700 bg-neutral-200 dark:bg-neutral-800'
  }`;
  const thumb = (
    <span
      className={`tp-toggle-thumb inline-block h-4 w-4 transform bg-white shadow transition-transform ${
        checked ? 'translate-x-5.5' : 'translate-x-1'
      }`}
    />
  );

  if (decorative) {
    return (
      <span
        aria-hidden="true"
        data-tp-toggle={styleVariant || undefined}
        className={trackClassName}
      >
        {thumb}
      </span>
    );
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label || 'Toggle switch'}
      onClick={() => onChange(!checked)}
      data-tp-toggle={styleVariant || undefined}
      className={trackClassName}
    >
      {thumb}
    </button>
  );
};

export const AppearanceSettingsModal: React.FC<AppearanceSettingsModalProps> = ({
  open,
  onClose,
  appearance,
  onAppearanceChange,
  autoCache,
  onAutoCacheChange,
  onClearCacheNow,
  onApplyThemeMode,
}) => {
  const [audioPrefs, setAudioPrefs] = useState(() => getAudioRingtonePreferences());
  const [clearing, setClearing] = useState(false);
  const [toneError, setToneError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'theme' | 'sizing' | 'margins' | 'tones' | 'cache'>('theme');
  const chatToneInputRef = useRef<HTMLInputElement>(null);
  const sysToneInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const updateAppearance = (updates: Partial<AppearancePreferences>) => {
    const next = saveAppearancePreferences(updates);
    onAppearanceChange(next);
  };

  const updateAutoCache = (updates: Partial<AutoCachePreferences>) => {
    const next = saveAutoCachePreferences(updates);
    onAutoCacheChange(next);
  };

  const handleToneUpload = (
    e: React.ChangeEvent<HTMLInputElement>,
    target: 'chat' | 'system'
  ) => {
    setToneError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 350 * 1024) {
      setToneError('Custom notification tone must be 350 KB or smaller (MP3, WAV, OGG).');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl.startsWith('data:audio/')) {
        setToneError('Please upload a valid audio file (MP3, WAV, OGG, M4A).');
        return;
      }
      const next =
        target === 'chat'
          ? saveAudioRingtonePreferences({
              liveChatRingtone: 'custom',
              customLiveChatToneDataUrl: dataUrl,
              customLiveChatToneName: file.name,
            })
          : saveAudioRingtonePreferences({
              systemRingtone: 'custom',
              customSystemToneDataUrl: dataUrl,
              customSystemToneName: file.name,
            });
      setAudioPrefs(next);
      if (target === 'chat') playLiveChatRingtone('custom', next.liveChatVolume);
      else playSystemNotificationRingtone('custom', next.systemVolume);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-start justify-center bg-black/50 backdrop-blur-xs pt-6 px-4 overflow-y-auto">
      <div className="w-full max-w-2xl rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 shadow-2xl overflow-hidden animate-in fade-in slide-in-from-top-4 duration-200">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/60">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg flex items-center justify-center text-white" style={{ backgroundColor: appearance.accentColor }}>
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
                Telepluse CRM Studio Settings
              </h2>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                Custom themes, toggles, notification tones, component sizing &amp; auto cache clear
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-200/70 dark:hover:bg-neutral-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sub-nav */}
        <div className="flex items-center gap-1 px-4 pt-3 border-b border-neutral-200 dark:border-neutral-800 overflow-x-auto">
          {[
            { id: 'theme' as const, label: 'Themes & Toggles', icon: Palette },
            { id: 'sizing' as const, label: 'Component Sizing', icon: SlidersHorizontal },
            { id: 'margins' as const, label: 'Margins', icon: Maximize2 },
            { id: 'tones' as const, label: 'Notification Tones', icon: Volume2 },
            { id: 'cache' as const, label: 'Auto Cache Clear', icon: Trash2 },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-[var(--tp-accent,#0ea5e9)] text-neutral-900 dark:text-white'
                    : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Content */}
        <div className="p-5 space-y-5 max-h-[70vh] overflow-y-auto">
          {activeTab === 'theme' && (
            <>
              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-200 mb-2">
                  Custom Theme Preset
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {THEME_PRESETS.map((preset) => {
                    const selected = appearance.themePreset === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          updateAppearance({ themePreset: preset.id, accentColor: preset.accent });
                          onApplyThemeMode(preset.mode);
                        }}
                        className={`flex items-center gap-2.5 p-2.5 rounded-xl border text-left transition-all ${
                          selected
                            ? 'border-[var(--tp-accent,#0ea5e9)] bg-sky-50/50 dark:bg-sky-950/30 ring-1 ring-[var(--tp-accent,#0ea5e9)]'
                            : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-300 dark:hover:border-neutral-700'
                        }`}
                      >
                        <span
                          className="w-7 h-7 rounded-lg shrink-0 border border-white/20"
                          style={{ background: preset.swatch }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-neutral-900 dark:text-white truncate">
                            {preset.name}
                          </div>
                          <div className="text-[10px] text-neutral-500 capitalize">{preset.mode} mode</div>
                        </div>
                        {selected && <Check className="w-3.5 h-3.5 text-sky-500 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-200 mb-2">
                  Custom Accent Color
                </label>
                <div className="flex items-center gap-2 flex-wrap">
                  {ACCENT_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => updateAppearance({ accentColor: hex })}
                      aria-label={`Accent ${hex}`}
                      className={`w-7 h-7 rounded-full border-2 transition-transform hover:scale-110 ${
                        appearance.accentColor.toLowerCase() === hex.toLowerCase()
                          ? 'border-neutral-900 dark:border-white scale-110'
                          : 'border-transparent'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                  <input
                    type="color"
                    value={appearance.accentColor}
                    onChange={(e) => updateAppearance({ accentColor: e.target.value })}
                    className="w-8 h-7 rounded cursor-pointer border border-neutral-300 dark:border-neutral-700 bg-transparent"
                    title="Pick any custom accent color"
                  />
                </div>
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-neutral-700 dark:text-neutral-200 mb-2">
                  <ToggleRight className="w-3.5 h-3.5 text-sky-500" />
                  <span>Custom Toggle Switch Style</span>
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {TOGGLE_STYLES.map((ts) => {
                    const selected = appearance.toggleStyle === ts.id;
                    return (
                      <button
                        key={ts.id}
                        type="button"
                        onClick={() => updateAppearance({ toggleStyle: ts.id })}
                        className={`p-3 rounded-xl border text-left transition-all ${
                          selected
                            ? 'border-[var(--tp-accent,#0ea5e9)] bg-sky-50/50 dark:bg-sky-950/30'
                            : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-300 dark:hover:border-neutral-700'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-xs font-semibold text-neutral-900 dark:text-white">
                            {ts.label}
                          </span>
                          <CustomToggleSwitch
                            checked={true}
                            onChange={() => {}}
                            styleVariant={ts.id}
                            decorative
                          />
                        </div>
                        <div className="text-[10px] text-neutral-500">{ts.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {activeTab === 'sizing' && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-200 mb-2">
                  Global Component Size Preset
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {SIZE_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => updateAppearance({ uiSizePreset: p.id, uiScalePercent: p.scale })}
                      className={`px-3 py-2 rounded-xl border text-xs font-semibold transition-all ${
                        appearance.uiSizePreset === p.id
                          ? 'border-[var(--tp-accent,#0ea5e9)] bg-sky-50/60 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300'
                          : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300'
                      }`}
                    >
                      {p.label} ({p.scale}%)
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                    Custom Component Scale
                  </label>
                  <span className="text-xs font-mono font-semibold text-sky-500">
                    {appearance.uiScalePercent}%
                  </span>
                </div>
                <input
                  type="range"
                  min={80}
                  max={130}
                  step={1}
                  value={appearance.uiScalePercent}
                  onChange={(e) =>
                    updateAppearance({
                      uiSizePreset: 'custom',
                      uiScalePercent: Number(e.target.value),
                    })
                  }
                  className="w-full accent-[var(--tp-accent,#0ea5e9)]"
                />
                <div className="flex justify-between text-[10px] text-neutral-400 mt-1">
                  <span>80% (Dense)</span>
                  <span>100% (Default)</span>
                  <span>130% (Large)</span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-200 mb-2">
                  Component Corner Radius
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'sharp', label: 'Sharp (4px)' },
                      { id: 'rounded', label: 'Standard (10px)' },
                      { id: 'soft', label: 'Soft (18px)' },
                    ] as const
                  ).map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => updateAppearance({ componentRadius: r.id })}
                      className={`px-3 py-2 rounded-lg border text-xs font-semibold transition-all ${
                        appearance.componentRadius === r.id
                          ? 'border-[var(--tp-accent,#0ea5e9)] bg-sky-50/60 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300'
                          : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300'
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'margins' && (
            <div className="space-y-4">
              {/* Margin Presets */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                    Global Margin Preset
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      updateAppearance({
                        marginPreset: 'tight',
                        marginsLinked: true,
                        componentMarginTop: 0,
                        componentMarginRight: 0,
                        componentMarginBottom: 0,
                        componentMarginLeft: 0,
                        workspaceMarginPx: 0,
                        componentGapPx: 0,
                      })
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset Margins</span>
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {MARGIN_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        updateAppearance({
                          marginPreset: p.id,
                          componentMarginTop: p.side,
                          componentMarginRight: p.side,
                          componentMarginBottom: p.side,
                          componentMarginLeft: p.side,
                          workspaceMarginPx: p.workspace,
                          componentGapPx: p.gap,
                        })
                      }
                      className={`px-2.5 py-2 rounded-xl border text-[11px] font-semibold transition-all ${
                        appearance.marginPreset === p.id
                          ? 'border-[var(--tp-accent,#0ea5e9)] bg-sky-50/60 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300'
                          : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-neutral-300 dark:hover:border-neutral-700'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Link All Sides Toggle */}
              <div className="flex items-center justify-between p-3 rounded-xl border border-neutral-200 dark:border-neutral-800">
                <div className="flex items-center gap-2">
                  {appearance.marginsLinked ? (
                    <Link2 className="w-4 h-4 text-sky-500 shrink-0" />
                  ) : (
                    <Unlink2 className="w-4 h-4 text-amber-500 shrink-0" />
                  )}
                  <div>
                    <div className="text-xs font-semibold text-neutral-900 dark:text-white">
                      Link All 4 Component Sides
                    </div>
                    <div className="text-[10px] text-neutral-500 dark:text-neutral-400">
                      Turn off to set independent Top, Right, Bottom &amp; Left margins
                    </div>
                  </div>
                </div>
                <CustomToggleSwitch
                  checked={appearance.marginsLinked}
                  onChange={(linked) => {
                    if (linked) {
                      const uniform = appearance.componentMarginTop;
                      updateAppearance({
                        marginsLinked: true,
                        componentMarginTop: uniform,
                        componentMarginRight: uniform,
                        componentMarginBottom: uniform,
                        componentMarginLeft: uniform,
                      });
                    } else {
                      updateAppearance({ marginsLinked: false });
                    }
                  }}
                  styleVariant={appearance.toggleStyle}
                  label="Link all 4 margin sides"
                />
              </div>

              {/* Per-Side Sliders */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(
                  [
                    { key: 'componentMarginTop', label: 'Top Margin' },
                    { key: 'componentMarginRight', label: 'Right Margin' },
                    { key: 'componentMarginBottom', label: 'Bottom Margin' },
                    { key: 'componentMarginLeft', label: 'Left Margin' },
                  ] as const
                ).map(({ key, label }) => {
                  const val = appearance[key];
                  const handleChange = (raw: number) => {
                    const clamped = Math.max(0, Math.min(64, Math.round(Number.isFinite(raw) ? raw : 0)));
                    if (appearance.marginsLinked) {
                      updateAppearance({
                        marginPreset: 'custom',
                        componentMarginTop: clamped,
                        componentMarginRight: clamped,
                        componentMarginBottom: clamped,
                        componentMarginLeft: clamped,
                      });
                    } else {
                      updateAppearance({
                        marginPreset: 'custom',
                        [key]: clamped,
                      });
                    }
                  };
                  return (
                    <div
                      key={key}
                      className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                          {label}
                        </label>
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            max={64}
                            value={val}
                            onChange={(e) => handleChange(Number(e.target.value))}
                            className="w-14 px-1.5 py-0.5 text-right font-mono text-xs rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                          />
                          <span className="text-[10px] font-mono text-neutral-400">px</span>
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={64}
                        step={1}
                        value={val}
                        onChange={(e) => handleChange(Number(e.target.value))}
                        className="w-full accent-[var(--tp-accent,#0ea5e9)]"
                      />
                    </div>
                  );
                })}
              </div>

              {/* Workspace Outer Margin & Section Gap */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                      Workspace Outer Margin
                    </label>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        max={64}
                        value={appearance.workspaceMarginPx}
                        onChange={(e) =>
                          updateAppearance({
                            marginPreset: 'custom',
                            workspaceMarginPx: Math.max(0, Math.min(64, Math.round(Number(e.target.value) || 0))),
                          })
                        }
                        className="w-14 px-1.5 py-0.5 text-right font-mono text-xs rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                      />
                      <span className="text-[10px] font-mono text-neutral-400">px</span>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={64}
                    step={1}
                    value={appearance.workspaceMarginPx}
                    onChange={(e) =>
                      updateAppearance({
                        marginPreset: 'custom',
                        workspaceMarginPx: Number(e.target.value),
                      })
                    }
                    className="w-full accent-[var(--tp-accent,#0ea5e9)]"
                  />
                  <div className="text-[10px] text-neutral-400">
                    Outer space around every portal module &amp; Live Chat view
                  </div>
                </div>

                <div className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                      Card &amp; Section Gap
                    </label>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        max={48}
                        value={appearance.componentGapPx}
                        onChange={(e) =>
                          updateAppearance({
                            marginPreset: 'custom',
                            componentGapPx: Math.max(0, Math.min(48, Math.round(Number(e.target.value) || 0))),
                          })
                        }
                        className="w-14 px-1.5 py-0.5 text-right font-mono text-xs rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                      />
                      <span className="text-[10px] font-mono text-neutral-400">px</span>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={48}
                    step={1}
                    value={appearance.componentGapPx}
                    onChange={(e) =>
                      updateAppearance({
                        marginPreset: 'custom',
                        componentGapPx: Number(e.target.value),
                      })
                    }
                    className="w-full accent-[var(--tp-accent,#0ea5e9)]"
                  />
                  <div className="text-[10px] text-neutral-400">
                    Spacing between grid cards &amp; stacked component sections
                  </div>
                </div>
              </div>

              {/* Live Box-Model Margin Preview */}
              <div className="tp-no-margin p-3 rounded-xl border border-dashed border-sky-500/40 bg-sky-500/5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-600 dark:text-sky-400 mb-2">
                  Live Margin Preview (Component Box)
                </div>
                <div className="bg-amber-500/15 border border-dashed border-amber-500/40 rounded-lg overflow-hidden">
                  <div
                    className="bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-lg px-3 py-2 text-center text-xs font-semibold text-neutral-800 dark:text-neutral-200 transition-all"
                    style={{
                      marginTop: `${Math.min(40, appearance.componentMarginTop)}px`,
                      marginRight: `${Math.min(40, appearance.componentMarginRight)}px`,
                      marginBottom: `${Math.min(40, appearance.componentMarginBottom)}px`,
                      marginLeft: `${Math.min(40, appearance.componentMarginLeft)}px`,
                    }}
                  >
                    T: {appearance.componentMarginTop}px · R: {appearance.componentMarginRight}px · B:{' '}
                    {appearance.componentMarginBottom}px · L: {appearance.componentMarginLeft}px
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'tones' && (
            <div className="space-y-4">
              {toneError && (
                <div className="px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
                  {toneError}
                </div>
              )}

              {/* Live Chat Tone */}
              <div className="p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-neutral-900 dark:text-white">
                    Live Chat Incoming Tone
                  </div>
                  <button
                    type="button"
                    onClick={() => playLiveChatRingtone(audioPrefs.liveChatRingtone, audioPrefs.liveChatVolume)}
                    className="px-2.5 py-1 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold"
                  >
                    Preview
                  </button>
                </div>
                <select
                  value={audioPrefs.liveChatRingtone}
                  onChange={(e) => {
                    const id = e.target.value as LiveChatRingtoneId;
                    const next = saveAudioRingtonePreferences({ liveChatRingtone: id });
                    setAudioPrefs(next);
                    playLiveChatRingtone(id, next.liveChatVolume);
                  }}
                  className="w-full px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs text-neutral-900 dark:text-white"
                >
                  {LIVE_CHAT_RINGTONE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                      {opt.id === 'custom' && audioPrefs.customLiveChatToneName
                        ? ` (${audioPrefs.customLiveChatToneName})`
                        : ''}
                    </option>
                  ))}
                </select>
                <div className="flex items-center justify-between gap-3">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={audioPrefs.liveChatVolume}
                    onChange={(e) => {
                      const next = saveAudioRingtonePreferences({ liveChatVolume: Number(e.target.value) });
                      setAudioPrefs(next);
                    }}
                    className="flex-1 accent-sky-500"
                  />
                  <button
                    type="button"
                    onClick={() => chatToneInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-neutral-300 dark:border-neutral-700 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900"
                  >
                    <Upload className="w-3 h-3" />
                    <span>Upload Tone</span>
                  </button>
                  <input
                    ref={chatToneInputRef}
                    type="file"
                    accept="audio/*"
                    onChange={(e) => handleToneUpload(e, 'chat')}
                    className="hidden"
                  />
                </div>
              </div>

              {/* System Alert Tone */}
              <div className="p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-neutral-900 dark:text-white">
                    System &amp; Broadcast Alert Tone
                  </div>
                  <button
                    type="button"
                    onClick={() => playSystemNotificationRingtone(audioPrefs.systemRingtone, audioPrefs.systemVolume)}
                    className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold"
                  >
                    Preview
                  </button>
                </div>
                <select
                  value={audioPrefs.systemRingtone}
                  onChange={(e) => {
                    const id = e.target.value as SystemRingtoneId;
                    const next = saveAudioRingtonePreferences({ systemRingtone: id });
                    setAudioPrefs(next);
                    playSystemNotificationRingtone(id, next.systemVolume);
                  }}
                  className="w-full px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs text-neutral-900 dark:text-white"
                >
                  {SYSTEM_RINGTONE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                      {opt.id === 'custom' && audioPrefs.customSystemToneName
                        ? ` (${audioPrefs.customSystemToneName})`
                        : ''}
                    </option>
                  ))}
                </select>
                <div className="flex items-center justify-between gap-3">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={audioPrefs.systemVolume}
                    onChange={(e) => {
                      const next = saveAudioRingtonePreferences({ systemVolume: Number(e.target.value) });
                      setAudioPrefs(next);
                    }}
                    className="flex-1 accent-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={() => sysToneInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-neutral-300 dark:border-neutral-700 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900"
                  >
                    <Upload className="w-3 h-3" />
                    <span>Upload Tone</span>
                  </button>
                  <input
                    ref={sysToneInputRef}
                    type="file"
                    accept="audio/*"
                    onChange={(e) => handleToneUpload(e, 'system')}
                    className="hidden"
                  />
                </div>
              </div>
            </div>
          )}

          {activeTab === 'cache' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800">
                <div>
                  <div className="text-xs font-bold text-neutral-900 dark:text-white">
                    Enable Automatic Cache Clear
                  </div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    Automatically purges stale browser &amp; temp server cache without logging you out
                  </div>
                </div>
                <CustomToggleSwitch
                  checked={autoCache.enabled}
                  onChange={(enabled) => updateAutoCache({ enabled })}
                  styleVariant={appearance.toggleStyle}
                  label="Enable automatic cache clear"
                />
              </div>

              <div className="flex items-center justify-between p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800">
                <div>
                  <div className="text-xs font-bold text-neutral-900 dark:text-white">
                    Clear Stale Cache on Page Load
                  </div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    Runs a safe background cleanup whenever Telepluse CRM opens (keeps session active)
                  </div>
                </div>
                <CustomToggleSwitch
                  checked={autoCache.clearOnLoad}
                  onChange={(clearOnLoad) => updateAutoCache({ clearOnLoad })}
                  styleVariant={appearance.toggleStyle}
                  label="Clear stale cache on load"
                />
              </div>

              <div className="p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 space-y-2">
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                  Auto Clear Interval
                </label>
                <select
                  value={String(autoCache.intervalMinutes)}
                  onChange={(e) => updateAutoCache({ intervalMinutes: Number(e.target.value) || 60 })}
                  className="w-full px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs text-neutral-900 dark:text-white"
                >
                  <option value="15">Every 15 minutes</option>
                  <option value="30">Every 30 minutes</option>
                  <option value="60">Every 1 hour</option>
                  <option value="360">Every 6 hours</option>
                  <option value="1440">Daily (24 hours)</option>
                </select>
                {autoCache.lastClearedAt && (
                  <div className="text-[10px] text-neutral-500">
                    Last cleared: {new Date(autoCache.lastClearedAt).toLocaleString()}
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={clearing}
                onClick={async () => {
                  setClearing(true);
                  try {
                    await onClearCacheNow();
                  } finally {
                    setClearing(false);
                  }
                }}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold disabled:opacity-60 transition-colors"
              >
                <Trash2 className="w-4 h-4" />
                <span>{clearing ? 'Clearing Cache...' : 'Clear Cache Now (Keep Login Session)'}</span>
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-5 py-3 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/60">
          <button
            type="button"
            onClick={() => {
              const reset = saveAppearancePreferences(DEFAULT_APPEARANCE_PREFS);
              onAppearanceChange(reset);
              onApplyThemeMode('dark');
            }}
            className="inline-flex items-center gap-1.5 text-xs text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Appearance</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg text-xs font-semibold text-white"
            style={{ backgroundColor: appearance.accentColor }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
