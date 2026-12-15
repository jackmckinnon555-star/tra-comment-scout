import { upsertScheduledScanSchema } from '../../shared/schemas.js';
import type { ScheduledScan } from '../../shared/types.js';
import { getSchedule, putSchedule } from './_schedule.js';
import { badRequest, corsHeaders, ok, siteAuthOk, unauthorized } from './_shared.js';

export default async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders() });
  if (!siteAuthOk(req)) return unauthorized();
  if (req.method !== 'POST') return badRequest('POST required');

  const body = await req.json().catch(() => ({}));
  const parsed = upsertScheduledScanSchema.safeParse(body);
  if (!parsed.success) return badRequest(parsed.error.message);

  const existing = parsed.data.id ? await getSchedule(parsed.data.id) : null;
  const now = new Date().toISOString();
  const next: ScheduledScan = {
    id: parsed.data.id ?? crypto.randomUUID(),
    label: parsed.data.label,
    filters: parsed.data.filters,
    enabled: parsed.data.enabled,
    notifyEmails: parsed.data.notifyEmails,
    notifyThreshold: parsed.data.notifyThreshold,
    createdAt: existing?.createdAt ?? now,
    lastRunAt: existing?.lastRunAt ?? null,
    lastScanId: existing?.lastScanId ?? null,
    lastNotifiedAt: existing?.lastNotifiedAt ?? null,
  };
  await putSchedule(next);
  return ok({ schedule: next });
};
