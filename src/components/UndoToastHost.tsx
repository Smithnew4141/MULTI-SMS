import React, { useEffect, useState } from 'react';
import { RotateCcw, Trash2, X } from 'lucide-react';

export interface UndoToastItem {
  id: string;
  label: string;
  detail?: string;
  createdAt: number;
  durationMs: number;
  onUndo: () => void;
  onCommit: () => void;
}

interface UndoToastHostProps {
  items: UndoToastItem[];
  onDismiss: (id: string) => void;
  onUndo: (id: string) => void;
}

const UndoToastRow: React.FC<{
  item: UndoToastItem;
  onUndo: () => void;
  onDismiss: () => void;
}> = ({ item, onUndo, onDismiss }) => {
  const [remainingPct, setRemainingPct] = useState(100);

  useEffect(() => {
    const tick = () => {
      const elapsed = Date.now() - item.createdAt;
      const pct = Math.max(0, 100 - (elapsed / item.durationMs) * 100);
      setRemainingPct(pct);
    };
    tick();
    const timer = window.setInterval(tick, 60);
    return () => window.clearInterval(timer);
  }, [item.createdAt, item.durationMs]);

  const secondsLeft = Math.max(1, Math.ceil(((remainingPct / 100) * item.durationMs) / 1000));

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-auto relative overflow-hidden rounded-xl border border-neutral-700/80 bg-neutral-900/95 text-white shadow-2xl backdrop-blur-md"
    >
      <div className="px-3.5 py-2.5 flex items-center gap-3">
        <Trash2 className="w-4 h-4 text-amber-400 shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="text-xs font-semibold truncate">{item.label}</div>
          {item.detail && (
            <div className="text-[11px] text-neutral-300 truncate">{item.detail}</div>
          )}
        </div>
        <button
          type="button"
          onClick={onUndo}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold shrink-0 transition-colors"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Undo ({secondsLeft}s)</span>
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Delete immediately and dismiss"
          className="p-1 rounded hover:bg-neutral-800 text-neutral-400 hover:text-white shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="h-0.5 w-full bg-neutral-800">
        <div
          className="h-full bg-sky-500 transition-[width] duration-75 ease-linear"
          style={{ width: `${remainingPct}%` }}
        />
      </div>
    </div>
  );
};

export const UndoToastHost: React.FC<UndoToastHostProps> = ({ items, onDismiss, onUndo }) => {
  if (items.length === 0) return null;
  return (
    <div className="fixed bottom-16 md:bottom-5 left-1/2 -translate-x-1/2 z-[115] w-[calc(100vw-1.5rem)] max-w-md space-y-2 pointer-events-none">
      {items.map((item) => (
        <UndoToastRow
          key={item.id}
          item={item}
          onUndo={() => onUndo(item.id)}
          onDismiss={() => onDismiss(item.id)}
        />
      ))}
    </div>
  );
};
