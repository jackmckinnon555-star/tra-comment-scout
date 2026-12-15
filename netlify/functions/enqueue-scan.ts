import { enqueueScanSchema } from '../../shared/schemas.js';
import type { Scan } from '../../shared/types.js';
import { addScanToIndex, putScan } from './_blobs.js';
import { badRequest, bgAuthHeaders, corsHeaders, ok, siteAuthOk, unauthorized } from './_shared.js';

export default async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders() });
  if (!siteAuthOk(req)) return unauthorized();
  if (req.method !== 'POST') return badRequest('POST required');

  const body = await req.json().catch(() => ({}));
  const parsed = enqueueScanSchema.safeParse(body);
  if (!parsed.success) return badRequest(parsed.error.message);

  const now = new Date().toISOString();
  const scan: Scan = {
    id: crypto.randomUUID(),
    createdAt: now,
    updatedAt: now,
    status: 'queued',
    filters: parsed.data.filters,
    resolvedChannelId: null,
    resolvedChannelTitle: null,
    counts: emptyCounts(),
    sourceErrors: {},
    errorMessage: null,
  };
  await putScan({ scan, comments: [] });
  await addScanToIndex(scan.id);

  // Dispatch must be awaited — Netlify freezes the function container after
  // the Response is returned, killing any in-flight fetch. The fetch itself
  // returns within ~ms since background functions ack with 202 immediately
  // (the actual pipeline runs after on Netlify's side, up to 15 min).
  const origin = new URL(req.url).origin;
  const bgUrl = `${origin}/.netlify/functions/scan-background`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8_000);
  try {
    const res = await fetch(bgUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...bgAuthHeaders() },
      body: JSON.stringify({ scanId: scan.id }),
      signal: ctrl.signal,
    });
    if (!res.ok && res.status !== 202) {
      const body = await res.text().catch(() => '');
      throw new Error(`bg dispatch ${res.status}: ${body.slice(0, 200)}`);
    }
  } catch (err) {
    const message = (err as Error).message ?? 'unknown';
    await putScan({
      scan: { ...scan, status: 'error', errorMessage: `dispatch failed: ${message}`.slice(0, 500), updatedAt: new Date().toISOString() },
      comments: [],
    });
    return badRequest(`background dispatch failed: ${message}`);
  } finally {
    clearTimeout(timer);
  }

  return ok({ scanId: scan.id });
};

function emptyCounts() {
  return {
    youtube: 0, linkedin: 0, instagram: 0, tiktok: 0, twitter: 0, facebook: 0,
    rawComments: 0, newComments: 0, strongMatches: 0, ambiguous: 0, classified: 0, flagged: 0,
  };
}
