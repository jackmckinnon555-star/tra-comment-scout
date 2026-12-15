import { getStore } from '@netlify/blobs';
import { readIndex } from './_blobs.js';
import { badRequest, corsHeaders, ok, siteAuthOk, unauthorized } from './_shared.js';

// Hard-delete a single scan from the index + the scan blob. Used by the
// SPA's "Dismiss" button on stuck or unwanted scan records.

export default async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders() });
  if (!siteAuthOk(req)) return unauthorized();
  if (req.method !== 'POST') return badRequest('POST required');

  const body = await req.json().catch(() => ({})) as { id?: string };
  if (!body.id) return badRequest('id required');

  const store = getStore('comment-scout-scans');
  await store.delete(`scan-${body.id}`).catch(() => {});

  const ids = await readIndex();
  const next = ids.filter((x) => x !== body.id);
  await store.setJSON('_index', next);

  return ok({ ok: true });
};
