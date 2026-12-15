import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useEffect, useMemo, useState } from 'react';
import { FREE_PLATFORMS, isFreePlatform, PAID_ONLY_PLATFORMS, PAID_ONLY_REASON, PLATFORM_LABEL, type Platform } from '../../../shared/tra.js';
import type { ScanFilters, ScheduledScan } from '../../../shared/types.js';
import {
  deleteScan, deleteSchedule, enqueueScan, getLocalPreviewScan,
  listSchedules, listScans, UnauthorizedError, upsertSchedule,
} from '../lib/api.js';

interface Props {
  onOpenScan: (scanId: string) => void;
  onOpenPreview: () => void;
  onUnauthorized: () => void;
}

// Only YouTube is enabled by default — the other two are experimental and
// often get blocked by upstream anti-bot infrastructure. The user can opt in
// if they want to give them a try.
const DEFAULT_FILTERS: ScanFilters = {
  platforms: ['youtube'],
  maxPostsPerPlatform: 20,
  maxCommentsPerPost: 100,
  includeReplies: false,
};

export function ScanLauncher({ onOpenScan, onOpenPreview, onUnauthorized }: Props) {
  const qc = useQueryClient();
  const [filters, setFilters] = useState<ScanFilters>(DEFAULT_FILTERS);
  const [scheduleLabel, setScheduleLabel] = useState('');
  const [notifyEmailsInput, setNotifyEmailsInput] = useState('');
  const [notifyThreshold, setNotifyThreshold] = useState(80);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);

  const previewQuery = useQuery({
    queryKey: ['preview'],
    queryFn: getLocalPreviewScan,
    staleTime: 60_000,
  });

  const scansQuery = useQuery({
    queryKey: ['scans'],
    queryFn: () => listScans().then((r) => r.scans),
    staleTime: 10_000,
    retry: false,
  });

  const schedulesQuery = useQuery({
    queryKey: ['schedules'],
    queryFn: () => listSchedules().then((r) => r.schedules),
    staleTime: 30_000,
    retry: false,
  });

  useEffect(() => {
    const e = scansQuery.error ?? schedulesQuery.error;
    if (e instanceof UnauthorizedError) onUnauthorized();
  }, [scansQuery.error, schedulesQuery.error, onUnauthorized]);

  const scanMut = useMutation({
    mutationFn: (f: ScanFilters) => enqueueScan(f),
    onSuccess: ({ scanId }) => { qc.invalidateQueries({ queryKey: ['scans'] }); onOpenScan(scanId); },
    onError: (err) => {
      if (err instanceof UnauthorizedError) return onUnauthorized();
      setErrorMsg((err as Error).message);
    },
  });

  const upsertMut = useMutation({
    mutationFn: (body: { id?: string; label: string; filters: ScanFilters; enabled: boolean; notifyEmails: string[]; notifyThreshold: number }) =>
      upsertSchedule(body),
    onSuccess: () => {
      setScheduleLabel('');
      setNotifyEmailsInput('');
      setNotifyThreshold(80);
      setEditingScheduleId(null);
      qc.invalidateQueries({ queryKey: ['schedules'] });
    },
    onError: (err) => {
      if (err instanceof UnauthorizedError) return onUnauthorized();
      setErrorMsg((err as Error).message);
    },
  });

  const toggleScheduleMut = useMutation({
    mutationFn: (s: ScheduledScan) =>
      upsertSchedule({
        id: s.id, label: s.label, filters: s.filters, enabled: !s.enabled,
        notifyEmails: s.notifyEmails ?? [],
        notifyThreshold: s.notifyThreshold ?? 80,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['schedules'] }),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => deleteSchedule(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['schedules'] }),
  });

  const deleteScanMut = useMutation({
    mutationFn: (id: string) => deleteScan(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['scans'] }),
  });

  const validationError = useMemo(() => {
    if (filters.platforms.length === 0) return 'Select at least one platform.';
    return null;
  }, [filters]);

  const togglePlatform = (p: Platform) => {
    if (!isFreePlatform(p)) return;          // paid-only toggles are disabled in the free build
    setFilters((f) => ({
      ...f,
      platforms: f.platforms.includes(p) ? f.platforms.filter((x) => x !== p) : [...f.platforms, p],
    }));
  };

  const submit = () => {
    setErrorMsg(null);
    if (validationError) return setErrorMsg(validationError);
    scanMut.mutate(filters);
  };

  const parseEmails = (input: string): string[] =>
    input.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);

  const saveSchedule = () => {
    setErrorMsg(null);
    if (validationError) return setErrorMsg(validationError);
    if (!scheduleLabel.trim()) return setErrorMsg('Give the schedule a name.');
    const emails = parseEmails(notifyEmailsInput);
    for (const e of emails) {
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return setErrorMsg(`Invalid email: ${e}`);
    }
    upsertMut.mutate({
      id: editingScheduleId ?? undefined,
      label: scheduleLabel.trim(),
      filters,
      enabled: true,
      notifyEmails: emails,
      notifyThreshold,
    });
  };

  const beginEditSchedule = (s: ScheduledScan) => {
    setEditingScheduleId(s.id);
    setScheduleLabel(s.label);
    setFilters(s.filters);
    setNotifyEmailsInput((s.notifyEmails ?? []).join(', '));
    setNotifyThreshold(s.notifyThreshold ?? 80);
    setErrorMsg(null);
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const cancelEdit = () => {
    setEditingScheduleId(null);
    setScheduleLabel('');
    setNotifyEmailsInput('');
    setNotifyThreshold(80);
  };

  return (
    <div className="grid gap-8">
      <section>
        <h1 className="text-3xl font-semibold tracking-tight">Find viewers who want to invest.</h1>
        <p className="mt-2 max-w-prose text-ink2">
          Scans Track Record Assets' YouTube, LinkedIn, Instagram, TikTok, X, and Facebook for comments showing investment interest —
          asking about minimums, accreditation, deal flow, or how to get in. Locked to TRA's channels; no other targets accepted.
        </p>
      </section>

      <section className="rounded-lg border border-border bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold">New scan</h2>

        <div className="mt-4">
          <div className="flex items-baseline justify-between">
            <div className="text-sm font-semibold">Platforms</div>
            <div className="text-xs text-ink2">Free build — three platforms supported</div>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {FREE_PLATFORMS.map((p) => (
              <label
                key={p}
                className={clsx(
                  'flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm',
                  filters.platforms.includes(p)
                    ? 'border-accent/40 bg-accent/[0.05] text-ink'
                    : 'border-border bg-bg/30 text-ink2',
                )}
              >
                <input
                  type="checkbox"
                  checked={filters.platforms.includes(p)}
                  onChange={() => togglePlatform(p)}
                />
                <span className="font-semibold">{PLATFORM_LABEL[p]}</span>
                {p === 'youtube' && <span className="text-[10px] text-good">reliable</span>}
                {p === 'twitter' && <span className="text-[10px] text-warn">experimental — mostly blocked</span>}
                {p === 'tiktok' && <span className="text-[10px] text-warn">experimental — often blocked</span>}
              </label>
            ))}
          </div>
          <div className="mt-3">
            <div className="text-xs uppercase tracking-wider text-ink2">Not available in free build</div>
            <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {PAID_ONLY_PLATFORMS.map((p) => (
                <div
                  key={p}
                  title={PAID_ONLY_REASON[p]}
                  className="flex cursor-not-allowed items-center gap-2 rounded-md border border-dashed border-border bg-bg/20 px-3 py-2 text-sm opacity-60"
                >
                  <input type="checkbox" checked={false} disabled />
                  <span className="font-semibold">{PLATFORM_LABEL[p]}</span>
                  <span className="ml-auto text-[10px] text-ink2">no free option</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Max posts per platform: {filters.maxPostsPerPlatform === -1 ? 'unlimited' : filters.maxPostsPerPlatform}</span>
            <input
              type="range"
              min={1}
              max={100}
              value={filters.maxPostsPerPlatform === -1 ? 100 : filters.maxPostsPerPlatform}
              onChange={(e) => setFilters((f) => ({ ...f, maxPostsPerPlatform: Number(e.target.value) }))}
            />
            <button
              type="button"
              onClick={() => setFilters((f) => ({ ...f, maxPostsPerPlatform: f.maxPostsPerPlatform === -1 ? 20 : -1 }))}
              className="self-start text-xs text-accent hover:underline"
            >
              {filters.maxPostsPerPlatform === -1 ? 'Use slider' : 'Scan every post (expensive)'}
            </button>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Max comments per post: {filters.maxCommentsPerPost}</span>
            <input
              type="range"
              min={10}
              max={500}
              step={10}
              value={filters.maxCommentsPerPost}
              onChange={(e) => setFilters((f) => ({ ...f, maxCommentsPerPost: Number(e.target.value) }))}
            />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={filters.includeReplies}
              onChange={(e) => setFilters((f) => ({ ...f, includeReplies: e.target.checked }))}
            />
            <span>Include YouTube replies (not just top-level comments)</span>
          </label>
        </div>

        {errorMsg && <p className="mt-4 text-sm text-red-700">{errorMsg}</p>}

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            onClick={submit}
            disabled={scanMut.isPending || !!validationError}
            className="rounded bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accentHover disabled:opacity-60"
          >
            {scanMut.isPending ? 'Starting…' : 'Scan now'}
          </button>
          {previewQuery.data && (
            <button
              onClick={onOpenPreview}
              className="rounded border border-accent px-4 py-2 text-sm font-semibold text-accent hover:bg-accent hover:text-white"
            >
              Preview local scan →
            </button>
          )}
        </div>

        <div className="mt-6 rounded-md border border-dashed border-border bg-bg/30 p-4">
          <div className="flex items-baseline justify-between">
            <h3 className="text-sm font-semibold">{editingScheduleId ? 'Edit daily schedule' : 'Save as daily schedule'}</h3>
            <span className="text-xs text-ink2">Runs once a day at 13:00 UTC · only NEW comments are classified</span>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-semibold">Schedule name</span>
              <input
                value={scheduleLabel}
                onChange={(e) => setScheduleLabel(e.target.value)}
                placeholder="e.g. TRA all platforms — daily"
                className="rounded border border-border bg-white px-3 py-2"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-semibold">Notify threshold: score ≥ {notifyThreshold}</span>
              <input
                type="range"
                min={50}
                max={100}
                value={notifyThreshold}
                onChange={(e) => setNotifyThreshold(Number(e.target.value))}
              />
              <span className="text-xs text-ink2">Email fires only if at least one comment scores at or above this.</span>
            </label>
            <label className="flex flex-col gap-1 text-sm sm:col-span-2">
              <span className="font-semibold">Email recipients</span>
              <input
                value={notifyEmailsInput}
                onChange={(e) => setNotifyEmailsInput(e.target.value)}
                placeholder="contact2@example.com, contact3@example.com"
                className="rounded border border-border bg-white px-3 py-2"
              />
              <span className="text-xs text-ink2">Comma- or space-separated. Leave blank to disable email for this schedule.</span>
            </label>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              onClick={saveSchedule}
              disabled={upsertMut.isPending || !!validationError || !scheduleLabel.trim()}
              className="rounded bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accentHover disabled:opacity-50"
            >
              {upsertMut.isPending ? 'Saving…' : editingScheduleId ? 'Save changes' : 'Save schedule'}
            </button>
            {editingScheduleId && (
              <button
                onClick={cancelEdit}
                className="rounded border border-border px-4 py-2 text-sm font-semibold text-ink2 hover:bg-bg"
              >
                Cancel edit
              </button>
            )}
          </div>
        </div>
      </section>

      {schedulesQuery.data && schedulesQuery.data.length > 0 && (
        <section>
          <h2 className="text-lg font-semibold">Daily schedules</h2>
          <p className="mt-1 text-sm text-ink2">Fires once daily at 13:00 UTC; only classifies new comments since the last run.</p>
          <div className="mt-2 divide-y divide-border rounded border border-border bg-white">
            {schedulesQuery.data.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold">
                    {s.label}
                    {!s.enabled && <span className="ml-2 rounded-full bg-bg px-2 py-0.5 text-xs font-normal text-ink2">paused</span>}
                    {(s.notifyEmails?.length ?? 0) > 0 && (
                      <span className="ml-2 rounded-full bg-accent/10 px-2 py-0.5 text-xs font-normal text-accent">
                        emails {s.notifyEmails!.length} · ≥{s.notifyThreshold ?? 80}
                      </span>
                    )}
                  </div>
                  <div className="truncate text-xs text-ink2">
                    {s.lastRunAt ? `last ran ${new Date(s.lastRunAt).toLocaleString()}` : 'has not run yet'}
                    {s.lastNotifiedAt && ` · last emailed ${new Date(s.lastNotifiedAt).toLocaleString()}`}
                  </div>
                </div>
                <div className="flex shrink-0 gap-2">
                  {s.lastScanId && (
                    <button onClick={() => onOpenScan(s.lastScanId!)} className="text-xs text-accent hover:underline">last run →</button>
                  )}
                  <button onClick={() => beginEditSchedule(s)} className="text-xs text-ink2 hover:text-accent">Edit</button>
                  <button
                    onClick={() => toggleScheduleMut.mutate(s)}
                    className="text-xs text-ink2 hover:text-accent"
                  >{s.enabled ? 'Pause' : 'Resume'}</button>
                  <button
                    onClick={() => { if (confirm(`Delete schedule "${s.label}"?`)) deleteMut.mutate(s.id); }}
                    className="text-xs text-ink2 hover:text-red-700"
                  >Delete</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2 className="text-lg font-semibold">Recent scans</h2>
        {scansQuery.isLoading && <p className="mt-2 text-sm text-ink2">Loading…</p>}
        {scansQuery.data && scansQuery.data.length === 0 && (
          <p className="mt-2 text-sm text-ink2">No scans yet — run one to see it here.</p>
        )}
        <div className="mt-2 divide-y divide-border rounded border border-border bg-white">
          {scansQuery.data?.map((s) => {
            const ageMin = (Date.now() - new Date(s.updatedAt).getTime()) / 60_000;
            const isStuck = (s.status === 'queued' || s.status === 'fetching') && ageMin > 5;
            return (
              <div key={s.id} className="flex w-full items-center justify-between gap-3 px-4 py-3 hover:bg-bg">
                <button onClick={() => onOpenScan(s.id)} className="flex-1 text-left">
                  <div className="text-sm font-semibold">
                    {s.resolvedChannelTitle ?? (s.filters.platforms.length > 0 ? s.filters.platforms.map((p) => PLATFORM_LABEL[p]).join(' + ') : 'scan')}
                    <span className={clsx(
                      'ml-2 inline-block rounded-full px-2 py-0.5 text-xs font-normal',
                      s.status === 'error' ? 'bg-red-100 text-red-700' :
                      s.status === 'complete' ? 'bg-good/15 text-good' :
                      isStuck ? 'bg-red-100 text-red-700' : 'bg-bg text-ink2',
                    )}>{isStuck ? 'stuck' : s.status}</span>
                    {s.scheduled && <span className="ml-2 inline-block rounded-full bg-accent/10 px-2 py-0.5 text-xs font-normal text-accent">scheduled</span>}
                  </div>
                  <div className="text-xs text-ink2">
                    {new Date(s.createdAt).toLocaleString()} — {s.counts.flagged} flagged / {s.counts.rawComments} fetched
                  </div>
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    if (confirm('Dismiss this scan from the list?')) deleteScanMut.mutate(s.id);
                  }}
                  title="Dismiss this scan"
                  className="text-xs text-ink2 hover:text-red-700"
                >
                  Dismiss
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
