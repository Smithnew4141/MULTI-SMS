import React from 'react';
import { AlertTriangle, CheckCircle2, Clock, Repeat, Send, ShieldCheck, Users, X } from 'lucide-react';
import { MessagingPlatform } from '../types';
import { getPlatformMeta } from './PlatformBadge';

interface BroadcastPreflightModalProps {
  open: boolean;
  onClose: () => void;
  onConfirmSend: () => void;
  dispatching: boolean;
  platform: MessagingPlatform;
  totalSelected: number;
  activeCount: number;
  inactiveCount: number;
  optedOutCount: number;
  senderAccountCount: number;
  variantCount: number;
  estimatedSeconds: number;
}

function formatDuration(totalSec: number): string {
  if (totalSec < 60) return `~${Math.max(1, Math.round(totalSec))} sec`;
  const mins = Math.floor(totalSec / 60);
  const secs = Math.round(totalSec % 60);
  return secs > 0 ? `~${mins}m ${secs}s` : `~${mins} min`;
}

export const BroadcastPreflightModal: React.FC<BroadcastPreflightModalProps> = ({
  open,
  onClose,
  onConfirmSend,
  dispatching,
  platform,
  totalSelected,
  activeCount,
  inactiveCount,
  optedOutCount,
  senderAccountCount,
  variantCount,
  estimatedSeconds,
}) => {
  if (!open) return null;

  const platformName = getPlatformMeta(platform).name;
  const deliverableCount = Math.max(0, totalSelected - optedOutCount);

  return (
    <div
      className="fixed inset-0 z-[115] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !dispatching) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Broadcast Pre-Flight Check"
        className="w-full max-w-md rounded-2xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 shadow-2xl overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-sky-500" />
            <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
              Broadcast Pre-Flight Check
            </h3>
          </div>
          <button
            type="button"
            disabled={dispatching}
            onClick={onClose}
            aria-label="Close pre-flight check"
            className="p-1 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-neutral-500">
                <Users className="w-3.5 h-3.5 text-sky-500" />
                <span>Total Selected</span>
              </div>
              <div className="text-lg font-bold text-neutral-900 dark:text-white tabular-nums mt-0.5">
                {totalSelected}
              </div>
              <div className="text-[10px] text-neutral-500 mt-0.5">
                {activeCount} active · {inactiveCount} inactive
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-neutral-500">
                <Clock className="w-3.5 h-3.5 text-emerald-500" />
                <span>Est. Delivery Time</span>
              </div>
              <div className="text-lg font-bold text-neutral-900 dark:text-white tabular-nums mt-0.5">
                {formatDuration(estimatedSeconds)}
              </div>
              <div className="text-[10px] text-neutral-500 mt-0.5">
                Across {Math.max(1, senderAccountCount)} {platformName} account(s)
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5 flex items-start gap-2 text-emerald-900 dark:text-emerald-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
            <div>
              <strong>{deliverableCount}</strong> eligible recipient(s) will receive messages.{' '}
              Once finished, sent contacts clear automatically from Broadcast while remaining stored in Contact Management.
            </div>
          </div>

          {optedOutCount > 0 && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 flex items-start gap-2 text-amber-900 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <strong>{optedOutCount} opted-out / DNC contact(s)</strong> will be skipped automatically for compliance protection.
              </div>
            </div>
          )}

          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 p-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-neutral-700 dark:text-neutral-200">
              <Repeat className="w-3.5 h-3.5 text-sky-500 shrink-0" />
              <span>Message Rotation</span>
            </div>
            <span className="font-semibold text-neutral-900 dark:text-white">
              {variantCount > 1
                ? `${variantCount} unique messages (sequential)`
                : '1 single message'}
            </span>
          </div>

          {variantCount === 1 && deliverableCount >= 20 && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300">
              Tip: Consider switching to <strong>Multi-Message Rotation</strong> with 2–3+ unique messages to lower platform restriction risk.
            </p>
          )}
        </div>

        <div className="px-4 py-3 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={dispatching}
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-xs font-semibold text-neutral-700 dark:text-neutral-200"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={dispatching || deliverableCount === 0}
            onClick={onConfirmSend}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold shadow-sm"
          >
            <Send className="w-3.5 h-3.5" />
            <span>
              {dispatching ? 'Launching...' : `Confirm & Send (${deliverableCount})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
