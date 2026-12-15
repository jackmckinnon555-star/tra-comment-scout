import { getScan, putScan } from './_blobs.js';
import { corsHeaders, ok, siteAuthOk, unauthorized } from './_shared.js';

// If a scan hasn't moved off `queued` or shown progress in 3 minutes, we
// assume the background function was never dispatched (legacy stuck scans
// from before the BG_TOKEN fix all sit in this state) and mark it as error.
// Lets the SPA stop polling instead of spinning forever on a dead scan.
const STALE_MS = 3 * 60 * 1000;

export default async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders() });
  if (!siteAuthOk(req)) return unauthorized();
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return ok({ scan: null, comments: [] });

  const blob = await getScan(id);
  if (!blob) return ok({ scan: null, comments: [] });

  const scan = blob.scan;
  const terminal = scan.status === 'complete' || scan.status === 'error';
  if (!terminal) {
    const updatedAtMs = Date.parse(scan.updatedAt);
    const age = Date.now() - (Number.isNaN(updatedAtMs) ? Date.parse(scan.createdAt) : updatedAtMs);
    if (age > STALE_MS) {
      scan.status = 'error';
      scan.errorMessage = `scan stalled — no progress in ${Math.round(age / 60_000)} minute(s). The background dispatch likely failed; this can happen on scans queued before BG_TOKEN was set. Run a new scan.`;
      scan.updatedAt = new Date().toISOString();
      await putScan(blob);
    }
  }

  return ok({ scan: blob.scan, comments: blob.comments ?? [] });
};
