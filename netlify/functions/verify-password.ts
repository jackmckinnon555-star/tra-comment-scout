import { corsHeaders, ok, siteAuthOk, siteAuthRequired } from './_shared.js';

// Lightweight endpoint the SPA calls after the user enters the password.
// Returns { authRequired, ok } so the SPA can:
//   - skip the login screen entirely if no password is configured
//   - validate the password before enabling the rest of the UI
//
// Constant-time compare lives in siteAuthOk; this just wires it.
export default async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders() });
  const required = siteAuthRequired();
  const passed = siteAuthOk(req);
  return ok({ authRequired: required, ok: !required || passed });
};
