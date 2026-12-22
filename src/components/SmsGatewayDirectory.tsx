import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Globe,
  Search,
  Sparkles,
  CheckCircle2,
  BookOpen,
} from 'lucide-react';
import {
  INTERNATIONAL_SMS_GATEWAYS,
  type InternationalSmsGateway,
  type SmsGatewayTier,
} from '../data/integrationLinksAndSmsGateways';

interface SmsGatewayDirectoryProps {
  onSelectGateway: (gateway: InternationalSmsGateway) => void;
}

const TIER_FILTERS: Array<{ id: 'all' | SmsGatewayTier; label: string }> = [
  { id: 'all', label: 'All Gateways' },
  { id: 'free', label: 'Free / Open-Source' },
  { id: 'trial', label: 'Free Trial Credit' },
  { id: 'paid', label: 'Paid / Enterprise' },
];

export const SmsGatewayDirectory: React.FC<SmsGatewayDirectoryProps> = ({ onSelectGateway }) => {
  const [tierFilter, setTierFilter] = useState<'all' | SmsGatewayTier>('all');
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>('textbelt');
  const [appliedId, setAppliedId] = useState<string | null>(null);

  const counts = useMemo(
    () => ({
      all: INTERNATIONAL_SMS_GATEWAYS.length,
      free: INTERNATIONAL_SMS_GATEWAYS.filter((g) => g.tier === 'free').length,
      trial: INTERNATIONAL_SMS_GATEWAYS.filter((g) => g.tier === 'trial').length,
      paid: INTERNATIONAL_SMS_GATEWAYS.filter((g) => g.tier === 'paid').length,
    }),
    []
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return INTERNATIONAL_SMS_GATEWAYS.filter((g) => {
      if (tierFilter !== 'all' && g.tier !== tierFilter) return false;
      if (!q) return true;
      return (
        g.name.toLowerCase().includes(q) ||
        g.region.toLowerCase().includes(q) ||
        g.bestFor.toLowerCase().includes(q) ||
        g.tierLabel.toLowerCase().includes(q)
      );
    });
  }, [tierFilter, search]);

  const badgeStyle = (tier: SmsGatewayTier) => {
    if (tier === 'free') {
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
    }
    if (tier === 'trial') {
      return 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30';
    }
    return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
  };

  return (
    <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 p-5 space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 pb-3">
        <div>
          <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
            <Globe className="w-4 h-4 text-sky-500" />
            <span>International SMS Gateway Directory &amp; Setup Guides ({counts.all})</span>
          </h3>
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
            Browse Free / Open-Source, Free Trial Credit, and Paid global SMS gateways. Click &quot;Use This Gateway&quot; to auto-fill the SMS form below.
          </p>
        </div>

        <div className="relative w-full lg:w-64">
          <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search gateway or region..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
          />
        </div>
      </div>

      {/* Tier Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5">
        {TIER_FILTERS.map((f) => {
          const active = tierFilter === f.id;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => setTierFilter(f.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                active
                  ? 'bg-sky-600 text-white border-sky-600'
                  : 'bg-neutral-50 dark:bg-neutral-950 text-neutral-700 dark:text-neutral-300 border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              <span>{f.label}</span>
              <span className="text-[10px] opacity-80 tabular-nums">({counts[f.id]})</span>
            </button>
          );
        })}
      </div>

      {/* Gateways Grid */}
      {filtered.length === 0 ? (
        <div className="py-8 text-center text-xs text-neutral-500 dark:text-neutral-400 border border-dashed border-neutral-300 dark:border-neutral-700 rounded-xl">
          No SMS gateways match your search filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {filtered.map((gw) => {
            const expanded = expandedId === gw.id;
            const applied = appliedId === gw.id;
            return (
              <div
                key={gw.id}
                className={`rounded-xl border p-3.5 flex flex-col gap-2.5 transition-colors ${
                  applied
                    ? 'border-emerald-500/60 bg-emerald-500/5'
                    : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-neutral-900 dark:text-white leading-snug">
                      {gw.name}
                    </div>
                    <div className="text-[10px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                      {gw.region}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 px-2 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${badgeStyle(
                      gw.tier
                    )}`}
                  >
                    {gw.tierLabel}
                  </span>
                </div>

                <p className="text-[11px] text-neutral-600 dark:text-neutral-300 leading-relaxed">
                  {gw.bestFor}. <span className="text-neutral-500 dark:text-neutral-400">{gw.pricingNote}</span>
                </p>

                <div className="text-[10px] text-neutral-500 dark:text-neutral-400">
                  <span className="font-semibold text-neutral-700 dark:text-neutral-300">Required:</span>{' '}
                  {gw.credentialsNeeded.join(' · ')}
                </div>

                {/* Official Links */}
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <a
                    href={gw.consoleUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 text-[10px] font-semibold"
                  >
                    <span>Open Portal</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                  <a
                    href={gw.docsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-200/70 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300 text-[10px] font-semibold"
                  >
                    <BookOpen className="w-2.5 h-2.5" />
                    <span>API Docs</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setExpandedId(expanded ? null : gw.id)}
                    className="ml-auto inline-flex items-center gap-1 text-[10px] font-semibold text-neutral-600 dark:text-neutral-300 hover:text-sky-500"
                  >
                    <span>{expanded ? 'Hide Steps' : 'Setup Steps'}</span>
                    {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                  </button>
                </div>

                {expanded && (
                  <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-2.5 space-y-1.5 text-[11px]">
                    <div className="font-semibold text-neutral-800 dark:text-neutral-200">
                      Integration Process:
                    </div>
                    <ol className="list-decimal pl-4 space-y-1 text-neutral-600 dark:text-neutral-300">
                      {gw.steps.map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </ol>
                    <div className="pt-1 text-[10px] font-mono text-neutral-500 break-all">
                      Endpoint: {gw.endpointTemplate}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setAppliedId(gw.id);
                    onSelectGateway(gw);
                  }}
                  className={`mt-auto w-full py-1.5 px-3 rounded-lg text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    applied
                      ? 'bg-emerald-600 text-white'
                      : 'bg-sky-600 hover:bg-sky-500 text-white'
                  }`}
                >
                  {applied ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Applied to SMS Form Below</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Use This Gateway</span>
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
