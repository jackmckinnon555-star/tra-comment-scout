import { corsHeaders, ok, siteAuthOk, unauthorized } from './_shared.js';

// Lets the SPA pre-fill the channel input from the Netlify env without
// shipping the value into the static bundle.
export default async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders() });
  if (!siteAuthOk(req)) return unauthorized();
  return ok({ channel: process.env.DEFAULT_CHANNEL ?? '' });
};
