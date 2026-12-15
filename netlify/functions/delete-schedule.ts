import { deleteScheduledScanSchema } from '../../shared/schemas.js';
import { deleteSchedule } from './_schedule.js';
import { badRequest, corsHeaders, ok, siteAuthOk, unauthorized } from './_shared.js';

export default async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders() });
  if (!siteAuthOk(req)) return unauthorized();
  if (req.method !== 'POST') return badRequest('POST required');

  const body = await req.json().catch(() => ({}));
  const parsed = deleteScheduledScanSchema.safeParse(body);
  if (!parsed.success) return badRequest(parsed.error.message);

  await deleteSchedule(parsed.data.id);
  return ok({ ok: true });
};
