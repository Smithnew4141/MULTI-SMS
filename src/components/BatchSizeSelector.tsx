import React, { useState } from 'react';
import { Layers } from 'lucide-react';

export const UNIVERSAL_BATCH_SIZES = [
  10, 20, 50, 100, 200, 500, 1000, 5000, 10000, 20000,
] as const;

interface BatchSizeSelectorProps {
  value: number;
  onChange: (nextSize: number) => void;
  label?: string;
  compact?: boolean;
  className?: string;
}

export const BatchSizeSelector: React.FC<BatchSizeSelectorProps> = ({
  value,
  onChange,
  label = 'Batch Size',
  compact = false,
  className = '',
}) => {
  const isPreset = (UNIVERSAL_BATCH_SIZES as readonly number[]).includes(value);
  const [customMode, setCustomMode] = useState(!isPreset);
  const [customDraft, setCustomDraft] = useState(String(value));

  const handleSelectChange = (raw: string) => {
    if (raw === 'custom') {
      setCustomMode(true);
      setCustomDraft(String(value));
      return;
    }
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      setCustomMode(false);
      onChange(parsed);
    }
  };

  const applyCustom = () => {
    const parsed = Math.floor(Number(customDraft));
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 100000) {
      onChange(parsed);
    } else {
      setCustomDraft(String(value));
    }
  };

  return (
    <div className={`inline-flex items-center gap-1.5 flex-wrap ${className}`}>
      <span
        className={`inline-flex items-center gap-1 font-medium text-neutral-600 dark:text-neutral-300 ${
          compact ? 'text-[11px]' : 'text-xs'
        }`}
      >
        <Layers className="w-3.5 h-3.5 text-sky-500" />
        <span>{label}:</span>
      </span>
      <select
        value={customMode ? 'custom' : String(value)}
        onChange={(e) => handleSelectChange(e.target.value)}
        aria-label={label}
        className={`rounded-md border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-800 dark:text-neutral-200 font-medium focus:outline-none focus:ring-2 focus:ring-sky-500/40 ${
          compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
        }`}
      >
        {UNIVERSAL_BATCH_SIZES.map((sz) => (
          <option key={sz} value={String(sz)}>
            {sz.toLocaleString()}
          </option>
        ))}
        <option value="custom">Custom...</option>
      </select>
      {customMode && (
        <div className="inline-flex items-center gap-1">
          <input
            type="number"
            min={1}
            max={100000}
            value={customDraft}
            onChange={(e) => setCustomDraft(e.target.value)}
            onBlur={applyCustom}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applyCustom();
            }}
            placeholder="e.g. 250"
            className={`w-20 rounded-md border border-sky-400 dark:border-sky-600 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-sky-500/40 ${
              compact ? 'px-2 py-1 text-[11px]' : 'px-2 py-1.5 text-xs'
            }`}
          />
          <button
            type="button"
            onClick={applyCustom}
            className={`rounded-md bg-sky-600 hover:bg-sky-500 text-white font-semibold transition-colors ${
              compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
            }`}
          >
            Set
          </button>
        </div>
      )}
    </div>
  );
};
