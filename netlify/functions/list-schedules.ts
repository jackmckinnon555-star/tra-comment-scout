import { listSchedules } from './_schedule.js';
import { corsHeaders, ok, siteAuthOk, unauthorized } from './_shared.js';

export default async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders() });
  if (!siteAuthOk(req)) return unauthorized();
  return ok({ schedules: await listSchedules() });
};
