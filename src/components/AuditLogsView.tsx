import React, { useMemo, useState } from 'react';
import { Trash2, CheckCircle2, AlertTriangle, Search } from 'lucide-react';
import { AuditLog, UserAccount } from '../types';

interface AuditLogsViewProps {
  logs: AuditLog[];
  currentUser?: UserAccount;
  onDeleteSelectedLogs?: (ids: string[]) => Promise<void> | void;
  onClearAllLogs?: () => Promise<void> | void;
}

export const AuditLogsView: React.FC<AuditLogsViewProps> = ({
  logs,
  currentUser,
  onDeleteSelectedLogs,
  onClearAllLogs,
}) => {
  const isAdmin = currentUser?.role === 'super_admin';
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (l) =>
        l.userName.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.entity.toLowerCase().includes(q) ||
        l.details.toLowerCase().includes(q)
    );
  }, [logs, searchQuery]);

  const allFilteredSelected =
    filteredLogs.length > 0 && filteredLogs.every((l) => selectedIds.includes(l.id));

  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      const visibleSet = new Set(filteredLogs.map((l) => l.id));
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...filteredLogs.map((l) => l.id)])));
    }
  };

  const toggleRow = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleDeleteSelected = async () => {
    if (!isAdmin || selectedIds.length === 0 || !onDeleteSelectedLogs) return;
    setBusy(true);
    try {
      const count = selectedIds.length;
      await onDeleteSelectedLogs(selectedIds);
      setSelectedIds([]);
      setBanner(`Deleted ${count} selected activity record(s).`);
      setTimeout(() => setBanner(null), 4000);
    } finally {
      setBusy(false);
    }
  };

  const handleClearAll = async () => {
    if (!isAdmin || !onClearAllLogs) return;
    setBusy(true);
    try {
      await onClearAllLogs();
      setSelectedIds([]);
      setConfirmClearAll(false);
      setBanner('Cleared entire activity & audit history.');
      setTimeout(() => setBanner(null), 4000);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight text-neutral-900 dark:text-white">
              Enterprise Audit &amp; Activity Log
            </h1>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400">
              {logs.length} Records
            </span>
          </div>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            Chronological activity records of broadcast dispatches, contact updates, webhook calls, and user permissions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter activity logs..."
              className="pl-8 pr-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs"
            />
          </div>

          {isAdmin && selectedIds.length > 0 && onDeleteSelectedLogs && (
            <button
              type="button"
              onClick={() => void handleDeleteSelected()}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold disabled:opacity-50 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Selected ({selectedIds.length})</span>
            </button>
          )}

          {isAdmin && logs.length > 0 && onClearAllLogs && (
            confirmClearAll ? (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-rose-500/40 bg-rose-500/10">
                <AlertTriangle className="w-3.5 h-3.5 text-rose-500" />
                <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-300">
                  Clear all?
                </span>
                <button
                  type="button"
                  onClick={() => void handleClearAll()}
                  disabled={busy}
                  className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-bold hover:bg-rose-500"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(false)}
                  className="px-2 py-0.5 rounded text-[11px] text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/40 text-xs font-semibold transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete All History</span>
              </button>
            )
          )}
        </div>
      </div>

      {banner && (
        <div className="flex items-center justify-between px-3.5 py-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-medium">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{banner}</span>
          </div>
          <button type="button" onClick={() => setBanner(null)} className="text-[11px] opacity-80 hover:opacity-100">
            Dismiss
          </button>
        </div>
      )}

      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-neutral-50 dark:bg-neutral-950 border-b border-neutral-200 dark:border-neutral-800 text-neutral-400 uppercase tracking-wider font-semibold">
              <tr>
                {isAdmin && (
                  <th className="py-2.5 px-4 w-9">
                    <input
                      type="checkbox"
                      aria-label="Select all activity records"
                      checked={allFilteredSelected}
                      onChange={toggleSelectAll}
                      className="rounded border-neutral-400 text-sky-600 focus:ring-sky-500"
                    />
                  </th>
                )}
                <th className="py-2.5 px-4">Timestamp</th>
                <th className="py-2.5 px-4">Operator</th>
                <th className="py-2.5 px-4">Action</th>
                <th className="py-2.5 px-4">Entity</th>
                <th className="py-2.5 px-4">Audit Details</th>
                <th className="py-2.5 px-4">IP Address</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/60 font-normal">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 7 : 6} className="py-8 text-center text-neutral-500 text-xs">
                    No activity or audit records found.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => {
                  const checked = selectedIds.includes(log.id);
                  return (
                    <tr
                      key={log.id}
                      className={`hover:bg-neutral-50/50 dark:hover:bg-neutral-800/40 ${
                        checked ? 'bg-sky-50/60 dark:bg-sky-950/25' : ''
                      }`}
                    >
                      {isAdmin && (
                        <td className="py-2.5 px-4">
                          <input
                            type="checkbox"
                            aria-label={`Select log ${log.action}`}
                            checked={checked}
                            onChange={() => toggleRow(log.id)}
                            className="rounded border-neutral-400 text-sky-600 focus:ring-sky-500"
                          />
                        </td>
                      )}
                      <td className="py-2.5 px-4 font-mono text-[11px] text-neutral-500 whitespace-nowrap">
                        {log.timestamp}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-neutral-900 dark:text-white whitespace-nowrap">
                        {log.userName}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 font-semibold">
                          {log.action}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-neutral-700 dark:text-neutral-300 whitespace-nowrap">
                        {log.entity}
                      </td>
                      <td className="py-2.5 px-4 text-neutral-600 dark:text-neutral-400 text-[11px]">
                        {log.details}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-neutral-400 whitespace-nowrap">
                        {log.ipAddress}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
