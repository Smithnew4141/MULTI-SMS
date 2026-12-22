import React from 'react';
import { CheckCircle2, Copy, Loader2, Trash2, X } from 'lucide-react';
import { ChatMessage } from '../../types';
import { DuplicateContactGroup } from '../../utils/customerIdentity';
import { getPlatformMeta } from '../PlatformBadge';

interface DuplicateContactsModalProps {
  isOpen: boolean;
  resolvedDuplicateGroups: DuplicateContactGroup[];
  totalDuplicateContactCount: number;
  selectedDuplicateIds: string[];
  dupErrorMsg: string | null;
  confirmDupDeleteMode: 'all' | 'selected' | null;
  isDeduplicating: boolean;
  chats: Record<string, ChatMessage[]>;
  onClose: () => void;
  onSetConfirmMode: (mode: 'all' | 'selected' | null) => void;
  onToggleSelectAll: () => void;
  onToggleGroupDups: (grp: DuplicateContactGroup) => void;
  onToggleSelectDup: (id: string) => void;
  onKeepAsOriginal: (groupId: string, newKeepId: string, prevKeepId: string) => void;
  onExecuteDeduplicate: (mode: 'all' | 'selected') => void;
}

export const DuplicateContactsModal: React.FC<DuplicateContactsModalProps> = ({
  isOpen,
  resolvedDuplicateGroups,
  totalDuplicateContactCount,
  selectedDuplicateIds,
  dupErrorMsg,
  confirmDupDeleteMode,
  isDeduplicating,
  chats,
  onClose,
  onSetConfirmMode,
  onToggleSelectAll,
  onToggleGroupDups,
  onToggleSelectDup,
  onKeepAsOriginal,
  onExecuteDeduplicate,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-2xl max-w-4xl w-full max-h-[88vh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Copy className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
                Duplicate Contacts Cleanup ({totalDuplicateContactCount} duplicate{totalDuplicateContactCount === 1 ? '' : 's'} in {resolvedDuplicateGroups.length} group{resolvedDuplicateGroups.length === 1 ? '' : 's'})
              </h3>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                One original contact is preserved per person across all platforms. Chat history, metadata, and opt-out status are merged automatically into the kept contact.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {dupErrorMsg && (
          <div className="mx-5 mt-3 px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
            {dupErrorMsg}
          </div>
        )}

        <div className="px-5 py-2.5 border-b border-neutral-100 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              disabled={totalDuplicateContactCount === 0}
              onClick={onToggleSelectAll}
              className="px-2.5 py-1 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
            >
              {selectedDuplicateIds.length === totalDuplicateContactCount && totalDuplicateContactCount > 0
                ? 'Deselect All'
                : `Select All Duplicates (${totalDuplicateContactCount})`}
            </button>
            <span className="text-neutral-500 dark:text-neutral-400 tabular-nums">
              {selectedDuplicateIds.length} selected for deletion
            </span>
          </div>
          <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
            Click &ldquo;Keep as Original&rdquo; on any row to change which entry stays
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {resolvedDuplicateGroups.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
              <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100">
                No duplicate contacts found
              </p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Every person has a single unique entry across your contacts directory.
              </p>
            </div>
          ) : (
            resolvedDuplicateGroups.map((grp, grpIdx) => {
              const allGroupDupsSelected =
                grp.duplicateIds.length > 0 && grp.duplicateIds.every((id) => selectedDuplicateIds.includes(id));
              return (
                <div
                  key={grp.groupId}
                  className="rounded-xl border border-neutral-200 dark:border-neutral-800 overflow-hidden"
                >
                  <div className="px-3.5 py-2 bg-neutral-100/80 dark:bg-neutral-800/70 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <input
                        type="checkbox"
                        checked={allGroupDupsSelected}
                        onChange={() => onToggleGroupDups(grp)}
                        className="w-3.5 h-3.5 rounded accent-rose-600 cursor-pointer"
                        title="Select all duplicates in this group"
                      />
                      <span className="text-xs font-bold text-neutral-800 dark:text-neutral-100">
                        Group #{grpIdx + 1} · {grp.contacts.length} entries
                      </span>
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-amber-200/70 dark:bg-amber-900/50 text-amber-900 dark:text-amber-200">
                        Matched by: {grp.matchedReasons.join(', ')}
                      </span>
                    </div>
                  </div>
                  <div className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
                    {grp.contacts.map((c) => {
                      const isKeep = c.id === grp.keepContactId;
                      const isSelected = selectedDuplicateIds.includes(c.id);
                      const msgCount = (chats[c.id] || []).length;
                      const platMeta = getPlatformMeta(c.platform || (c.hasTelegram ? 'telegram' : 'sms'));
                      return (
                        <div
                          key={c.id}
                          className={`px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs ${
                            isKeep
                              ? 'bg-emerald-50/70 dark:bg-emerald-950/25'
                              : isSelected
                              ? 'bg-rose-50/60 dark:bg-rose-950/20'
                              : 'bg-white dark:bg-neutral-900'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <input
                              type="checkbox"
                              disabled={isKeep}
                              checked={!isKeep && isSelected}
                              onChange={() => onToggleSelectDup(c.id)}
                              className="w-3.5 h-3.5 rounded accent-rose-600 cursor-pointer disabled:opacity-30 shrink-0"
                              title={isKeep ? 'Original contact preserved' : 'Select duplicate to delete'}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-semibold text-neutral-900 dark:text-white truncate">
                                  {c.realName || c.name}
                                </span>
                                <span className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${platMeta.badgeClass}`}>
                                  {platMeta.name}
                                </span>
                                {isKeep ? (
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-600 text-white">
                                    Original · Keep
                                  </span>
                                ) : (
                                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-300">
                                    Duplicate
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-neutral-500 dark:text-neutral-400 flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5">
                                <span className="font-mono">{c.phoneNumber || '—'}</span>
                                {c.telegramUsername && <span>@{c.telegramUsername.replace(/^@+/, '')}</span>}
                                {c.email && <span>{c.email}</span>}
                                <span>{msgCount} msg{msgCount === 1 ? '' : 's'}</span>
                                {c.platformConnectionLabel && (
                                  <span className="text-sky-600 dark:text-sky-400">
                                    Line: {c.platformConnectionLabel}
                                  </span>
                                )}
                                <span>{String(c.createdAt || '').slice(0, 10) || '—'}</span>
                              </div>
                            </div>
                          </div>
                          {!isKeep && (
                            <button
                              type="button"
                              onClick={() => onKeepAsOriginal(grp.groupId, c.id, grp.keepContactId)}
                              className="px-2.5 py-1 text-[11px] font-medium rounded-lg border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 shrink-0"
                            >
                              Keep as Original
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60 flex flex-wrap items-center justify-between gap-2.5">
          {confirmDupDeleteMode ? (
            <div className="flex flex-wrap items-center justify-between gap-3 w-full">
              <span className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                Confirm deleting{' '}
                {confirmDupDeleteMode === 'all' ? totalDuplicateContactCount : selectedDuplicateIds.length}{' '}
                duplicate contact(s)? Original contacts &amp; chat history will be preserved.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isDeduplicating}
                  onClick={() => onSetConfirmMode(null)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isDeduplicating}
                  onClick={() => onExecuteDeduplicate(confirmDupDeleteMode)}
                  className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-50 flex items-center gap-1.5"
                >
                  {isDeduplicating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    Confirm Delete (
                    {confirmDupDeleteMode === 'all' ? totalDuplicateContactCount : selectedDuplicateIds.length})
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-800"
              >
                Close
              </button>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={selectedDuplicateIds.length === 0 || isDeduplicating}
                  onClick={() => onSetConfirmMode('selected')}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-semibold border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-900/50 disabled:opacity-40 flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Selected ({selectedDuplicateIds.length})</span>
                </button>
                <button
                  type="button"
                  disabled={totalDuplicateContactCount === 0 || isDeduplicating}
                  onClick={() => onSetConfirmMode('all')}
                  className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-40 flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete All Duplicates ({totalDuplicateContactCount})</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
