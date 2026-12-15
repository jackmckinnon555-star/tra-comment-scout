// Background Function — `-background` suffix grants up to 15 minutes runtime.
// Pulls comments across all enabled platforms, runs keyword + LLM scoring,
// persists results to Blobs. Per-source errors are recorded in scan.sourceErrors
// so one platform failure doesn't nuke the whole scan.
import { runPipeline } from '../../worker/src/pipeline.js';
import { getScan, putScan } from './_blobs.js';
import { sendDigestEmail } from './_email.js';
import { getSchedule, putSchedule } from './_schedule.js';
import { getSeen, putSeen } from './_seen.js';
import { backgroundAuthOk } from './_shared.js';

export default async (req: Request): Promise<Response> => {
  if (!backgroundAuthOk(req)) return new Response('unauthorized', { status: 401 });

  const { scanId, scheduleId } = (await req.json().catch(() => ({}))) as { scanId?: string; scheduleId?: string };
  if (!scanId) return new Response('scanId required', { status: 400 });

  const blob = await getScan(scanId);
  if (!blob) return new Response('not found', { status: 404 });

  try {
    blob.scan.status = 'fetching';
    blob.scan.updatedAt = new Date().toISOString();
    blob.scan.sourceErrors = {};
    await putScan(blob);

    const env = process.env as Record<string, string | undefined>;

    // Pre-load seen-sets per container. Containers are video URLs (YouTube,
    // TikTok) or root tweet URLs (X) — we can't predict them until fetch
    // runs, so the seen-set for a new container starts empty. That's fine:
    // delta detection still works on the *next* run of the same container.
    // YouTube channelId is resolved lazily via onChannelResolved below.
    const seenIdsByContainer: Record<string, Set<string>> = {};

    const result = await runPipeline(blob.scan.filters, env, {
      onStatus: async (s) => {
        blob.scan.status = s;
        blob.scan.updatedAt = new Date().toISOString();
        await putScan(blob);
      },
      onProgress: (msg) => console.log(`[scan ${scanId}]`, msg),
      onCounts: async (patch) => {
        blob.scan.counts = { ...blob.scan.counts, ...patch };
        blob.scan.updatedAt = new Date().toISOString();
        await putScan(blob);
      },
      onChannelResolved: async (id, title) => {
        blob.scan.resolvedChannelId = id;
        blob.scan.resolvedChannelTitle = title;
        seenIdsByContainer[id] = await getSeen(id);
        await putScan(blob);
      },
      onSourceError: async (source, msg) => {
        blob.scan.sourceErrors = { ...(blob.scan.sourceErrors ?? {}), [source]: msg.slice(0, 300) };
        blob.scan.updatedAt = new Date().toISOString();
        await putScan(blob);
      },
      onSeenIdsByContainer: async (map) => {
        await Promise.all(Object.entries(map).map(([k, ids]) => putSeen(k, ids)));
      },
      seenIdsByContainer,
    });

    blob.comments = result.comments;
    blob.scan.counts = result.counts;
    blob.scan.sourceErrors = result.sourceErrors;
    blob.scan.status = 'complete';
    blob.scan.updatedAt = new Date().toISOString();
    await putScan(blob);

    if (scheduleId) {
      await maybeNotify({
        scheduleId,
        scanId,
        comments: result.comments,
        channelLabel: blob.scan.resolvedChannelTitle ?? labelFromFilters(blob.scan.filters),
        origin: new URL(req.url).origin,
      });
    }

    return new Response('ok', { status: 200 });
  } catch (err) {
    blob.scan.status = 'error';
    blob.scan.errorMessage = (err as Error).message.slice(0, 500);
    blob.scan.updatedAt = new Date().toISOString();
    await putScan(blob);
    console.error(`[scan ${scanId}] FAILED:`, err);
    return new Response('error', { status: 500 });
  }
};

async function maybeNotify(p: {
  scheduleId: string;
  scanId: string;
  comments: import('../../shared/types.js').ScoredComment[];
  channelLabel: string;
  origin: string;
}) {
  const schedule = await getSchedule(p.scheduleId);
  if (!schedule) return;
  const recipients = schedule.notifyEmails ?? [];
  if (recipients.length === 0) return;
  const threshold = schedule.notifyThreshold ?? 80;
  const matches = p.comments.filter((c) => c.score >= threshold);
  if (matches.length === 0) return;

  const res = await sendDigestEmail({
    to: recipients,
    channelLabel: p.channelLabel,
    scanId: p.scanId,
    appOrigin: p.origin,
    comments: matches,
    threshold,
  });
  if (res.ok) {
    console.log(`[scan ${p.scanId}] sent digest to ${recipients.length} recipient(s); resend id=${res.id}`);
    await putSchedule({ ...schedule, lastNotifiedAt: new Date().toISOString() });
  } else {
    console.error(`[scan ${p.scanId}] email send failed: ${res.status} ${res.error}`);
  }
}

function labelFromFilters(f: import('../../shared/types.js').ScanFilters): string {
  return f.platforms.join(' + ') || 'Scan';
}
