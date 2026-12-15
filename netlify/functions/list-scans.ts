import { listScans } from './_blobs.js';
import { corsHeaders, ok, siteAuthOk, unauthorized } from './_shared.js';

export default async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders() });
  if (!siteAuthOk(req)) return unauthorized();
  const scans = await listScans(25);
  return ok({ scans });
};
