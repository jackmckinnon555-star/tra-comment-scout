import { timingSafeEqual } from 'node:crypto';

export function corsHeaders() {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type, x-bg-token, x-site-password',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'content-type': 'application/json',
  };
}

export function badRequest(message: string) {
  return new Response(JSON.stringify({ error: message }), { status: 400, headers: corsHeaders() });
}

export function unauthorized() {
  return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: corsHeaders() });
}

export function ok(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: corsHeaders() });
}

// Constant-time site-password check. Disabled (always pass) when SITE_PASSWORD
// is unset so local dev without env vars still works — production deploys
// should always set it.
export function siteAuthOk(req: Request): boolean {
  const expected = process.env.SITE_PASSWORD ?? '';
  if (!expected) return true;
  const got = req.headers.get('x-site-password') ?? '';
  if (!got) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(got);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function siteAuthRequired(): boolean {
  return Boolean(process.env.SITE_PASSWORD);
}

// Background dispatch protected by a shared token so third parties can't
// directly call the expensive YouTube + LLM pipeline. Prefers BG_TOKEN (user-
// set, persistent across deploys), falls back to NETLIFY_DEPLOY_ID which IS
// available at function runtime. NETLIFY_BUILD_ID is build-time only and
// resolves to '' at runtime — that bug silently 401'd every dispatch in v1-v3.
function bgToken(): string {
  return process.env.BG_TOKEN ?? process.env.NETLIFY_DEPLOY_ID ?? '';
}

export function backgroundAuthOk(req: Request): boolean {
  const expected = bgToken();
  const got = req.headers.get('x-bg-token') ?? '';
  if (!expected || !got) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(got);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function bgAuthHeaders(): HeadersInit {
  return { 'x-bg-token': bgToken() };
}
