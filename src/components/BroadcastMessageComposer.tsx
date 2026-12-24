import React, { useMemo, useState } from 'react';
import {
  Bookmark,
  BookmarkPlus,
  Eye,
  Plus,
  Repeat,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { Contact, MessagingPlatform } from '../types';
import { getPlatformMeta } from './PlatformBadge';

export interface SavedBroadcastTemplate {
  id: string;
  name: string;
  platform: 'all' | MessagingPlatform;
  mode: 'single' | 'rotation';
  variants: string[];
  createdAt: string;
}

const TEMPLATES_STORAGE_KEY = 'telepulse_broadcast_templates_v1';

export function loadSavedBroadcastTemplates(): SavedBroadcastTemplate[] {
  try {
    const raw = localStorage.getItem(TEMPLATES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveBroadcastTemplatesList(items: SavedBroadcastTemplate[]): void {
  try {
    localStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(items.slice(0, 50)));
  } catch {
    // ignore storage quota errors
  }
}

const PLATFORM_GUIDELINES: Record<MessagingPlatform, { maxChars: number; tip: string }> = {
  telegram: { maxChars: 4096, tip: 'Rotate 3+ unique greetings and keep an opt-out line ("Reply STOP") to reduce PeerFlood risk.' },
  whatsapp: { maxChars: 4096, tip: 'Keep messages conversational, avoid repeated identical blasts, and honor STOP opt-outs.' },
  viber: { maxChars: 1000, tip: 'Max ~1,000 chars per message. Vary openings sequentially to protect sender quality.' },
  sms: { maxChars: 160, tip: 'Standard SMS segment is 160 chars. Longer texts split into multi-part SMS.' },
  instagram: { maxChars: 1000, tip: 'Keep DMs short (under 1,000 chars) and personalize with {{name}} for Meta compliance.' },
  messenger: { maxChars: 2000, tip: 'Use concise, helpful messaging within Messenger policy limits (2,000 chars).' },
  tiktok: { maxChars: 1000, tip: 'Avoid spammy repeated links; rotate copy across variants.' },
  snapchat: { maxChars: 1000, tip: 'Keep outreach concise and personalized for recipient trust.' },
  textnow: { maxChars: 160, tip: 'Short SMS-length messages (≤160 chars) deliver fastest and reduce carrier filtering.' },
  google_voice: { maxChars: 160, tip: 'Keep Google Voice SMS short and vary wording to avoid carrier spam blocks.' },
};

function renderPreviewText(tpl: string, contact: Contact | null): string {
  const sampleName = contact?.name || 'Valued Customer';
  const samplePhone = contact?.phoneNumber || '+1 555 0100';
  const sampleCompany = contact?.company || 'Your Company';
  return tpl
    .replace(/\{\{\s*name\s*\}\}/gi, sampleName)
    .replace(/\{\{\s*phone\s*\}\}/gi, samplePhone)
    .replace(/\{\{\s*company\s*\}\}/gi, sampleCompany);
}

interface BroadcastMessageComposerProps {
  sendPlatform: MessagingPlatform;
  messageText: string;
  onChangeMessageText: (val: string) => void;
  rotationEnabled: boolean;
  onChangeRotationEnabled: (enabled: boolean) => void;
  messageVariants: string[];
  onChangeMessageVariants: (variants: string[]) => void;
  previewContacts: Contact[];
}

export const BroadcastMessageComposer: React.FC<BroadcastMessageComposerProps> = ({
  sendPlatform,
  messageText,
  onChangeMessageText,
  rotationEnabled,
  onChangeRotationEnabled,
  messageVariants,
  onChangeMessageVariants,
  previewContacts,
}) => {
  const [templates, setTemplates] = useState<SavedBroadcastTemplate[]>(() =>
    loadSavedBroadcastTemplates()
  );
  const [showSaveTemplate, setShowSaveTemplate] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [templateScope, setTemplateScope] = useState<'platform' | 'all'>('platform');
  const [activeVariantIdx, setActiveVariantIdx] = useState(0);

  const guideline = PLATFORM_GUIDELINES[sendPlatform] || PLATFORM_GUIDELINES.telegram;
  const platformName = getPlatformMeta(sendPlatform).name;

  const visibleTemplates = useMemo(
    () => templates.filter((t) => t.platform === 'all' || t.platform === sendPlatform),
    [templates, sendPlatform]
  );

  const effectiveVariants = useMemo(() => {
    if (!rotationEnabled) {
      return messageText.trim() ? [messageText] : [];
    }
    return messageVariants.map((v) => v.trim()).filter(Boolean);
  }, [rotationEnabled, messageText, messageVariants]);

  const insertTag = (tag: string) => {
    if (!rotationEnabled) {
      onChangeMessageText(`${messageText}${messageText && !messageText.endsWith(' ') ? ' ' : ''}${tag}`);
      return;
    }
    const idx = Math.min(activeVariantIdx, Math.max(0, messageVariants.length - 1));
    const next = [...messageVariants];
    const current = next[idx] || '';
    next[idx] = `${current}${current && !current.endsWith(' ') ? ' ' : ''}${tag}`;
    onChangeMessageVariants(next);
  };

  const handleSaveTemplate = () => {
    const cleanName = templateName.trim();
    if (!cleanName || effectiveVariants.length === 0) return;
    const item: SavedBroadcastTemplate = {
      id: `tpl_${Date.now()}`,
      name: cleanName.slice(0, 80),
      platform: templateScope === 'all' ? 'all' : sendPlatform,
      mode: rotationEnabled ? 'rotation' : 'single',
      variants: effectiveVariants,
      createdAt: new Date().toISOString(),
    };
    const next = [item, ...templates].slice(0, 50);
    setTemplates(next);
    saveBroadcastTemplatesList(next);
    setTemplateName('');
    setShowSaveTemplate(false);
  };

  const handleApplyTemplate = (tpl: SavedBroadcastTemplate) => {
    if (tpl.mode === 'rotation' && tpl.variants.length > 1) {
      onChangeRotationEnabled(true);
      onChangeMessageVariants(tpl.variants);
      onChangeMessageText(tpl.variants[0] || '');
      setActiveVariantIdx(0);
    } else {
      onChangeRotationEnabled(false);
      onChangeMessageText(tpl.variants[0] || '');
    }
  };

  const handleDeleteTemplate = (id: string) => {
    const next = templates.filter((t) => t.id !== id);
    setTemplates(next);
    saveBroadcastTemplatesList(next);
  };

  const sampleContact1 = previewContacts[0] || null;
  const sampleContact2 = previewContacts[1] || previewContacts[0] || null;

  return (
    <div className="space-y-2.5">
      {/* Mode Toggle: Single vs Sequential Multi-Message Rotation */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center p-0.5 rounded-lg bg-neutral-100 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700 text-[11px]">
          <button
            type="button"
            onClick={() => onChangeRotationEnabled(false)}
            className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
              !rotationEnabled
                ? 'bg-white dark:bg-neutral-900 text-sky-600 dark:text-sky-400 shadow-xs'
                : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
            }`}
          >
            Single Message
          </button>
          <button
            type="button"
            onClick={() => {
              onChangeRotationEnabled(true);
              if (messageVariants.length < 2) {
                onChangeMessageVariants([
                  messageText || 'Hello {{name}}, we have a fresh update for you!',
                  'Hi {{name}}, reaching out from {{company}} with an exclusive offer for you.',
                ]);
              }
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold transition-colors ${
              rotationEnabled
                ? 'bg-sky-600 text-white shadow-xs'
                : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
            }`}
          >
            <Repeat className="w-3 h-3" />
            <span>Multi-Message Rotation</span>
          </button>
        </div>

        <div className="flex items-center gap-1">
          {['{{name}}', '{{phone}}', '{{company}}'].map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => insertTag(tag)}
              className="text-[10px] px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 font-mono hover:bg-sky-500/20"
            >
              {tag}
            </button>
          ))}
        </div>
      </div>

      {/* Platform Terms & Anti-Ban Compliance Tip */}
      <div className="flex items-start gap-2 px-2.5 py-1.5 rounded-lg border border-sky-500/25 bg-sky-500/5 text-[11px] text-sky-900 dark:text-sky-200">
        <ShieldCheck className="w-3.5 h-3.5 text-sky-500 shrink-0 mt-0.5" />
        <div className="min-w-0">
          <span className="font-semibold">{platformName} guideline:</span>{' '}
          <span className="text-neutral-700 dark:text-neutral-300">{guideline.tip}</span>
        </div>
      </div>

      {/* Saved Templates Bar */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-neutral-500">
            <Bookmark className="w-3 h-3 text-amber-500" />
            <span>Saved Templates ({visibleTemplates.length})</span>
          </span>
          <button
            type="button"
            disabled={effectiveVariants.length === 0}
            onClick={() => setShowSaveTemplate((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline disabled:opacity-40"
          >
            <BookmarkPlus className="w-3 h-3" />
            <span>Save as Template</span>
          </button>
        </div>

        {showSaveTemplate && (
          <div className="p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
              placeholder="Template name (e.g. Promo Follow-up)"
              className="flex-1 min-w-[160px] px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
            />
            <select
              value={templateScope}
              onChange={(e) => setTemplateScope(e.target.value as 'platform' | 'all')}
              className="px-2 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-[11px]"
            >
              <option value="platform">{platformName} only</option>
              <option value="all">All Platforms</option>
            </select>
            <button
              type="button"
              disabled={!templateName.trim()}
              onClick={handleSaveTemplate}
              className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-[11px] font-bold"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setShowSaveTemplate(false)}
              className="p-1 text-neutral-400 hover:text-neutral-600 dark:hover:text-white"
              aria-label="Cancel saving template"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {visibleTemplates.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {visibleTemplates.map((tpl) => (
              <div
                key={tpl.id}
                className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 pl-2 pr-1 py-1 text-[11px]"
              >
                <button
                  type="button"
                  onClick={() => handleApplyTemplate(tpl)}
                  className="font-semibold text-neutral-700 dark:text-neutral-200 hover:text-sky-600 dark:hover:text-sky-400 flex items-center gap-1"
                >
                  <span>{tpl.name}</span>
                  {tpl.mode === 'rotation' && (
                    <span className="text-[10px] text-sky-500 font-mono">
                      ({tpl.variants.length}x)
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteTemplate(tpl.id)}
                  aria-label={`Delete template ${tpl.name}`}
                  className="p-0.5 rounded hover:bg-rose-500/15 text-neutral-400 hover:text-rose-500"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Composer Area */}
      {!rotationEnabled ? (
        <div>
          <textarea
            rows={4}
            value={messageText}
            onChange={(e) => onChangeMessageText(e.target.value)}
            placeholder={`Write bulk message for ${platformName}...`}
            className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
          />
          {messageText.trim() && (
            <div className="mt-2 p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-neutral-950/70 text-[11px]">
              <div className="flex items-center justify-between text-neutral-500 mb-1">
                <span className="inline-flex items-center gap-1 font-semibold">
                  <Eye className="w-3 h-3 text-sky-500" />
                  <span>Live Preview ({sampleContact1 ? sampleContact1.name : 'Sample Recipient'})</span>
                </span>
                <span
                  className={`tabular-nums ${
                    messageText.length > guideline.maxChars ? 'text-amber-500 font-bold' : ''
                  }`}
                >
                  {messageText.length}/{guideline.maxChars} chars
                </span>
              </div>
              <p className="text-neutral-800 dark:text-neutral-200 whitespace-pre-wrap break-words leading-relaxed">
                {renderPreviewText(messageText, sampleContact1)}
              </p>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {messageVariants.map((variant, idx) => {
            const overLimit = variant.length > guideline.maxChars;
            return (
              <div
                key={idx}
                className={`rounded-xl border p-2 space-y-1.5 transition-colors ${
                  activeVariantIdx === idx
                    ? 'border-sky-500/60 bg-sky-500/5'
                    : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-950/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold text-sky-700 dark:text-sky-300">
                    Message #{idx + 1}
                    <span className="ml-1.5 font-normal text-neutral-500">
                      (sent sequentially: #{idx + 1}, #{idx + 1 + messageVariants.length}, ...)
                    </span>
                  </span>
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-[10px] tabular-nums ${
                        overLimit ? 'text-amber-500 font-bold' : 'text-neutral-400'
                      }`}
                    >
                      {variant.length}/{guideline.maxChars}
                    </span>
                    {messageVariants.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const next = messageVariants.filter((_, i) => i !== idx);
                          onChangeMessageVariants(next);
                          setActiveVariantIdx((prev) => Math.max(0, Math.min(prev, next.length - 1)));
                        }}
                        aria-label={`Remove message variant ${idx + 1}`}
                        className="p-0.5 rounded hover:bg-rose-500/15 text-neutral-400 hover:text-rose-500"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
                <textarea
                  rows={2}
                  value={variant}
                  onFocus={() => setActiveVariantIdx(idx)}
                  onChange={(e) => {
                    const next = [...messageVariants];
                    next[idx] = e.target.value;
                    onChangeMessageVariants(next);
                  }}
                  placeholder={`Write unique ${platformName} message variant #${idx + 1}...`}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
                />
              </div>
            );
          })}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={messageVariants.length >= 15}
              onClick={() => {
                const next = [...messageVariants, ''];
                onChangeMessageVariants(next);
                setActiveVariantIdx(next.length - 1);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-dashed border-sky-500/50 text-sky-600 dark:text-sky-400 hover:bg-sky-500/10 text-[11px] font-semibold disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Message Variant ({messageVariants.length}/15)</span>
            </button>
            <span className="text-[10px] text-neutral-500">
              Active variants: <strong>{effectiveVariants.length}</strong> (rotates in order)
            </span>
          </div>

          {effectiveVariants.length > 0 && (
            <div className="p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-neutral-950/70 text-[11px] space-y-1.5">
              <div className="flex items-center gap-1 font-semibold text-neutral-500">
                <Eye className="w-3 h-3 text-sky-500" />
                <span>Sequential Rotation Preview</span>
              </div>
              <div className="text-neutral-800 dark:text-neutral-200">
                <span className="font-mono text-[10px] text-sky-500 mr-1.5">
                  #1 → {sampleContact1?.name || 'Recipient 1'}:
                </span>
                <span className="whitespace-pre-wrap break-words">
                  {renderPreviewText(effectiveVariants[0], sampleContact1)}
                </span>
              </div>
              {effectiveVariants.length > 1 && (
                <div className="text-neutral-700 dark:text-neutral-300 border-t border-neutral-200 dark:border-neutral-800 pt-1">
                  <span className="font-mono text-[10px] text-emerald-500 mr-1.5">
                    #2 → {sampleContact2?.name || 'Recipient 2'}:
                  </span>
                  <span className="whitespace-pre-wrap break-words">
                    {renderPreviewText(effectiveVariants[1], sampleContact2)}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
