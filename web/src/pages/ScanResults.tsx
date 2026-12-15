import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { useEffect, useMemo, useState } from 'react';
import { FREE_PLATFORMS, PLATFORM_LABEL, type FreePlatform } from '../../../shared/tra.js';
import type { CommentSource, IntentTag, ScanBlob, ScoredComment } from '../../../shared/types.js';
import { ScanProgress } from '../components/ScanProgress.js';
import { getLocalPreviewScan, getScan, UnauthorizedError } from '../lib/api.js';
import { commentsToCsv, downloadCsv } from '../lib/csv.js';

const ALL_TAGS: IntentTag[] = [
  'asking_minimum', 'asking_returns', 'accredited_self_id', 'wants_call',
  'wants_deal_flow', 'general_curiosity', 'eligibility_question',
  'compares_alternatives', 'other_interest',
];

const TAG_LABEL: Record<IntentTag, string> = {
  asking_minimum: 'asking minimum',
  asking_returns: 'asking returns',
  accredited_self_id: 'accredited',
  wants_call: 'wants call',
  wants_deal_flow: 'wants deal flow',
  general_curiosity: 'curious',
  eligibility_question: 'eligibility?',
  compares_alternatives: 'comparing',
  other_interest: 'other interest',
};

export function ScanResults({ scanId, preview, onBack, onUnauthorized }: {
  scanId?: string;
  preview?: boolean;
  onBack: () => void;
  onUnauthorized?: () => void;
}) {
  const query = useQuery<ScanBlob | null>({
    queryKey: preview ? ['preview-scan'] : ['scan', scanId],
    queryFn: async () => {
      if (preview) return getLocalPreviewScan();
      return getScan(scanId!);
    },
    refetchInterval: (q) => {
      if (preview) return false;
      const data = q.state.data;
      if (!data?.scan) return 3_000;
      const isTerminal = data.scan.status === 'complete' || data.scan.status === 'error';
      return isTerminal ? false : 3_000;
    },
    retry: false,
  });

  useEffect(() => {
    if (query.error instanceof UnauthorizedError && onUnauthorized) onUnauthorized();
  }, [query.error, onUnauthorized]);

  const data = query.data;
  const scan = data?.scan;
  const comments = data?.comments ?? [];

  const [minScore, setMinScore] = useState(60);
  const [tagFilter, setTagFilter] = useState<IntentTag | 'all'>('all');
  const [sourceFilter, setSourceFilter] = useState<CommentSource | 'all'>('all');
  const [search, setSearch] = useState('');

  const visible = useMemo(() => {
    return comments.filter((c) => {
      if (c.score < minScore) return false;
      if (tagFilter !== 'all' && !c.intentTags.includes(tagFilter)) return false;
      if (sourceFilter !== 'all' && c.source !== sourceFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        if (!c.text.toLowerCase().includes(q) && !c.author.toLowerCase().includes(q) && !c.containerTitle.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [comments, minScore, tagFilter, sourceFilter, search]);

  const exportCsv = () => {
    if (!visible.length) return;
    downloadCsv(`comment-scout-${scan?.id ?? 'preview'}.csv`, commentsToCsv(visible));
  };

  return (
    <div className="grid gap-6">
      <div className="flex items-center justify-between">
        <button onClick={onBack} className="text-sm text-accent hover:underline">← Back</button>
        <button
          onClick={exportCsv}
          disabled={!visible.length}
          className="rounded border border-accent px-3 py-1 text-sm font-semibold text-accent hover:bg-accent hover:text-white disabled:opacity-50"
        >
          Export {visible.length} as CSV
        </button>
      </div>

      <section className="rounded-lg border border-border bg-white p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">
            {scan?.resolvedChannelTitle ?? (scan ? scan.filters.platforms.map((p) => PLATFORM_LABEL[p]).join(' + ') : (preview ? 'Local preview scan' : 'Loading…'))}
          </h1>
          {scan && (
            <div className="flex items-center gap-2">
              {scan.scheduled && <span className="rounded-full bg-accent/10 px-2 py-0.5 text-xs font-semibold text-accent">scheduled</span>}
              <span className={clsx(
                'rounded-full px-2 py-0.5 text-xs font-semibold',
                scan.status === 'complete' && 'bg-good/15 text-good',
                scan.status === 'error'    && 'bg-red-100 text-red-700',
                scan.status !== 'complete' && scan.status !== 'error' && 'bg-warn/15 text-warn',
              )}>{scan.status}</span>
            </div>
          )}
        </div>

        {scan && scan.status !== 'complete' && <div className="mt-4"><ScanProgress scan={scan} /></div>}

        {scan?.errorMessage && <p className="mt-2 text-sm text-red-700">Error: {scan.errorMessage}</p>}
        {scan?.sourceErrors && Object.keys(scan.sourceErrors).length > 0 && (
          <div className="mt-2 rounded bg-red-50 px-3 py-2 text-xs text-red-700">
            <div className="font-semibold">Source errors (other platforms in this scan may still have succeeded):</div>
            <ul className="mt-1 list-disc pl-5">
              {Object.entries(scan.sourceErrors).map(([k, v]) => <li key={k}><strong>{k}</strong>: {v}</li>)}
            </ul>
          </div>
        )}

        <dl className="mt-4 grid grid-cols-3 gap-3 sm:grid-cols-6">
          {FREE_PLATFORMS.map((p) => (
            <Stat key={p} label={PLATFORM_LABEL[p]} value={(scan?.counts as Record<string, number> | undefined)?.[p] ?? 0} />
          ))}
          <Stat label="Total" value={scan?.counts.rawComments ?? 0} />
          <Stat label="New" value={scan?.counts.newComments ?? 0} />
          <Stat label="Flagged ≥60" value={scan?.counts.flagged ?? 0} accent />
        </dl>
      </section>

      <section className="rounded-lg border border-border bg-white p-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            <span>Min score: {minScore}</span>
            <input type="range" min={0} max={100} value={minScore} onChange={(e) => setMinScore(Number(e.target.value))} />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <span>Source:</span>
            <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value as CommentSource | 'all')} className="rounded border border-border bg-bg px-2 py-1">
              <option value="all">all</option>
              {FREE_PLATFORMS.map((p: FreePlatform) => <option key={p} value={p}>{PLATFORM_LABEL[p]}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <span>Tag:</span>
            <select value={tagFilter} onChange={(e) => setTagFilter(e.target.value as IntentTag | 'all')} className="rounded border border-border bg-bg px-2 py-1">
              <option value="all">all</option>
              {ALL_TAGS.map((t) => <option key={t} value={t}>{TAG_LABEL[t]}</option>)}
            </select>
          </label>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search text / author / post…"
            className="ml-auto w-64 rounded border border-border bg-bg px-3 py-1 text-sm"
          />
        </div>
      </section>

      <section>
        {query.isLoading && <p className="text-sm text-ink2">Loading…</p>}
        {!query.isLoading && !visible.length && (
          <p className="rounded-lg border border-dashed border-border bg-white p-6 text-center text-sm text-ink2">
            {comments.length === 0
              ? (scan?.status === 'complete' ? 'No comments fetched.' : 'Waiting for results…')
              : 'No comments match the current filters.'}
          </p>
        )}
        <ul className="grid gap-3">
          {visible.map((c) => <CommentCard key={c.commentId} c={c} />)}
        </ul>
      </section>
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: number | string; accent?: boolean }) {
  return (
    <div>
      <div className={clsx('text-2xl font-semibold', accent && 'text-accent')}>{value}</div>
      <div className="text-xs uppercase tracking-wider text-ink2">{label}</div>
    </div>
  );
}

function CommentCard({ c }: { c: ScoredComment }) {
  return (
    <li className="rounded-lg border border-border bg-white p-4 shadow-sm">
      <div className="flex items-baseline gap-3">
        <span className={clsx(
          'inline-block rounded-md px-2 py-0.5 text-sm font-semibold',
          c.score >= 80 ? 'bg-accent text-white'
          : c.score >= 60 ? 'bg-gold/30 text-ink'
          : 'bg-bg text-ink2',
        )}>{c.score}</span>
        <span className="font-semibold">@{c.author}</span>
        <span className="text-xs text-ink2">{new Date(c.publishedAt).toLocaleDateString()}</span>
        <span className="ml-auto text-xs text-ink2">{c.source} · {c.bucket} · {c.classifiedBy}</span>
      </div>
      <p className="mt-2 whitespace-pre-wrap">{c.text}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        {c.intentTags.map((t) => (
          <span key={t} className="rounded-full bg-accent/10 px-2 py-0.5 text-accent">{TAG_LABEL[t] ?? t}</span>
        ))}
        {c.matchedKeywords.map((k) => (
          <span key={k} className="rounded-full bg-bg px-2 py-0.5 text-ink2">kw: {k}</span>
        ))}
      </div>
      <div className="mt-2 text-xs text-ink2">
        <span className="italic">{c.reason}</span>
        {' · '}
        <a className="text-accent hover:underline" href={c.permalink} target="_blank" rel="noopener noreferrer">
          on "{c.containerTitle.slice(0, 60)}"
        </a>
      </div>
    </li>
  );
}
