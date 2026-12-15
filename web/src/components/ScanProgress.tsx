import clsx from 'clsx';
import type { Scan, ScanStatus } from '../../../shared/types.js';

// Maps each scan status to a base completion percentage. The fill animates
// smoothly between these and uses sub-progress (counts.classified vs
// counts.ambiguous, etc.) to interpolate within the current phase.
const PHASE_PCT: Record<ScanStatus, number> = {
  queued:      0,
  fetching:    10,
  filtering:   60,
  classifying: 75,
  complete:    100,
  error:       100,   // bar fills, color shifts red
};

const PHASES: { key: ScanStatus; label: string }[] = [
  { key: 'queued',      label: 'Queued' },
  { key: 'fetching',    label: 'Fetching' },
  { key: 'filtering',   label: 'Filtering' },
  { key: 'classifying', label: 'Classifying' },
  { key: 'complete',    label: 'Done' },
];

function computePct(scan: Scan): number {
  const status = scan.status;
  const base = PHASE_PCT[status] ?? 0;
  if (status === 'complete' || status === 'error') return 100;

  // Interpolate within phases using counts when we can.
  if (status === 'fetching') {
    // Each fetched platform = (100/num) of the "fetching slice" (50% wide).
    const platforms = scan.filters.platforms.length || 1;
    const fetched = (['youtube','linkedin','instagram','tiktok','twitter','facebook'] as const)
      .filter((p) => (scan.counts as Record<string, number>)[p] > 0).length;
    return base + Math.min(50, (fetched / platforms) * 50);
  }
  if (status === 'classifying' && scan.counts.ambiguous > 0) {
    const ratio = Math.min(1, scan.counts.classified / scan.counts.ambiguous);
    return base + ratio * 20;
  }
  return base;
}

export function ScanProgress({ scan }: { scan: Scan }) {
  const pct = computePct(scan);
  const isError = scan.status === 'error';
  const isDone = scan.status === 'complete';
  const currentPhaseIdx = isError
    ? PHASES.findIndex((p) => p.key === (scan.status === 'error' ? 'complete' : scan.status))
    : PHASES.findIndex((p) => p.key === scan.status);

  return (
    <div className="rounded-lg border border-border bg-white p-4">
      <div className="flex items-baseline justify-between">
        <div className="text-sm font-semibold">{labelFor(scan.status)}</div>
        <div className="text-xs text-ink2">{Math.round(pct)}%</div>
      </div>
      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-bg">
        <div
          className={clsx(
            'h-full transition-all duration-500 ease-out',
            isError ? 'bg-red-500' : isDone ? 'bg-good' : 'bg-accent',
          )}
          style={{ width: `${Math.min(100, Math.max(2, pct))}%` }}
        />
      </div>
      <ol className="mt-3 flex flex-wrap gap-3 text-[11px] uppercase tracking-wider text-ink2">
        {PHASES.map((p, i) => {
          const active = !isError && i === currentPhaseIdx;
          const past = i < currentPhaseIdx || isDone;
          return (
            <li key={p.key} className={clsx(
              'flex items-center gap-1.5',
              active && 'font-semibold text-accent',
              past && !active && 'text-good',
            )}>
              <span className={clsx(
                'inline-block h-1.5 w-1.5 rounded-full',
                active ? 'bg-accent' : past ? 'bg-good' : 'bg-border',
              )} />
              {p.label}
            </li>
          );
        })}
      </ol>
      {scan.status === 'fetching' && scan.counts.rawComments > 0 && (
        <p className="mt-2 text-xs text-ink2">{scan.counts.rawComments} comments fetched so far…</p>
      )}
      {scan.status === 'classifying' && scan.counts.ambiguous > 0 && (
        <p className="mt-2 text-xs text-ink2">
          Classifier: {scan.counts.classified} / {scan.counts.ambiguous} ambiguous comments scored
        </p>
      )}
    </div>
  );
}

function labelFor(s: ScanStatus): string {
  switch (s) {
    case 'queued':      return 'Queued — waiting for the background worker to pick up.';
    case 'fetching':    return 'Fetching comments from each platform…';
    case 'filtering':   return 'Filtering with keyword rules…';
    case 'classifying': return 'Classifying ambiguous comments with the LLM…';
    case 'complete':    return 'Scan complete.';
    case 'error':       return 'Scan failed.';
  }
}
