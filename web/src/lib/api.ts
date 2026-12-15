import type { CommentSource, Scan, ScanBlob, ScanCounts, ScanFilters, ScheduledScan } from '../../../shared/types.js';

// Legacy V2/V3 scan records had a different filters + counts shape
// (`filters.youtube.enabled`, `counts.videos`, etc). They still live in
// Netlify Blobs alongside V4+ records. The launcher's "Recent scans" list
// renders every one, so we coerce legacy records into the current shape
// here — once — instead of sprinkling optional chaining through the UI.
function normalizeScan(s: Scan | null | undefined): Scan | null {
  if (!s) return null;
  const f: any = s.filters ?? {};
  const platforms: CommentSource[] = Array.isArray(f.platforms)
    ? f.platforms
    : [
        ...(f.youtube?.enabled ? ['youtube' as const] : []),
        ...(f.linkedin?.enabled ? ['linkedin' as const] : []),
      ];
  const filters: ScanFilters = {
    platforms,
    maxPostsPerPlatform: f.maxPostsPerPlatform ?? f.youtube?.maxVideos ?? 20,
    maxCommentsPerPost: f.maxCommentsPerPost ?? f.youtube?.maxCommentsPerVideo ?? f.linkedin?.maxCommentsPerPost ?? 100,
    includeReplies: f.includeReplies ?? f.youtube?.includeReplies ?? false,
    skipSeen: f.skipSeen,
  };
  const c: any = s.counts ?? {};
  const counts: ScanCounts = {
    youtube: c.youtube ?? c.videos ?? 0,
    linkedin: c.linkedin ?? c.linkedinPosts ?? 0,
    instagram: c.instagram ?? 0,
    tiktok: c.tiktok ?? 0,
    twitter: c.twitter ?? 0,
    facebook: c.facebook ?? 0,
    rawComments: c.rawComments ?? 0,
    newComments: c.newComments ?? 0,
    strongMatches: c.strongMatches ?? 0,
    ambiguous: c.ambiguous ?? 0,
    classified: c.classified ?? 0,
    flagged: c.flagged ?? 0,
  };
  return { ...s, filters, counts };
}

function normalizeBlob(b: ScanBlob | null | undefined): ScanBlob {
  const scan = normalizeScan(b?.scan ?? null);
  return { scan: scan as Scan, comments: b?.comments ?? [] };
}

function normalizeSchedule(s: ScheduledScan): ScheduledScan {
  // Schedules use the same filters shape as scans, so reuse normalizeScan's logic.
  const norm = normalizeScan({ filters: s.filters } as Scan);
  return { ...s, filters: norm?.filters ?? s.filters };
}

const BASE = '/.netlify/functions';
const PW_KEY = 'tra-comment-scout:site-password';

export function getStoredPassword(): string {
  if (typeof sessionStorage === 'undefined') return '';
  return sessionStorage.getItem(PW_KEY) ?? '';
}

export function setStoredPassword(pw: string) {
  if (typeof sessionStorage === 'undefined') return;
  if (pw) sessionStorage.setItem(PW_KEY, pw);
  else sessionStorage.removeItem(PW_KEY);
}

function authHeaders(): Record<string, string> {
  const pw = getStoredPassword();
  return pw ? { 'x-site-password': pw } : {};
}

async function authedFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = { ...(init.headers as Record<string, string> | undefined), ...authHeaders() };
  return fetch(input, { ...init, headers });
}

export class UnauthorizedError extends Error {
  constructor() { super('unauthorized'); this.name = 'UnauthorizedError'; }
}

async function jsonOrThrow<T>(res: Response, label: string): Promise<T> {
  if (res.status === 401) throw new UnauthorizedError();
  if (!res.ok) throw new Error(`${label} ${res.status} ${await res.text().catch(() => '')}`);
  return res.json();
}

export async function checkAuth(password?: string): Promise<{ authRequired: boolean; ok: boolean }> {
  const headers: Record<string, string> = {};
  if (password !== undefined) headers['x-site-password'] = password;
  else Object.assign(headers, authHeaders());
  const res = await fetch(`${BASE}/verify-password`, { headers });
  if (!res.ok) return { authRequired: true, ok: false };
  return res.json();
}

export async function enqueueScan(filters: ScanFilters): Promise<{ scanId: string }> {
  const res = await authedFetch(`${BASE}/enqueue-scan`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ filters }),
  });
  return jsonOrThrow(res, 'enqueue-scan');
}

export async function getScan(id: string): Promise<ScanBlob> {
  const res = await authedFetch(`${BASE}/get-scan?id=${encodeURIComponent(id)}`);
  const blob = await jsonOrThrow<ScanBlob>(res, 'get-scan');
  return normalizeBlob(blob);
}

export async function listScans(): Promise<{ scans: Scan[] }> {
  const res = await authedFetch(`${BASE}/list-scans`);
  const data = await jsonOrThrow<{ scans: Scan[] }>(res, 'list-scans');
  return { scans: (data.scans ?? []).map((s) => normalizeScan(s)).filter((s): s is Scan => Boolean(s)) };
}

export async function getDefaultChannel(): Promise<string> {
  try {
    const res = await authedFetch(`${BASE}/default-channel`);
    if (!res.ok) return '';
    const data = await res.json() as { channel?: string };
    return data.channel ?? '';
  } catch {
    return '';
  }
}

// Local dev preview — loads the JSON the localRunner CLI dropped into
// web/public/. Useful for iterating on the table UI without burning YouTube
// quota or Anthropic credits.
export async function getLocalPreviewScan(): Promise<ScanBlob | null> {
  try {
    const res = await fetch('/latest-scan.json');
    if (!res.ok) return null;
    const blob = await res.json();
    return normalizeBlob(blob);
  } catch {
    return null;
  }
}

export async function listSchedules(): Promise<{ schedules: ScheduledScan[] }> {
  const res = await authedFetch(`${BASE}/list-schedules`);
  const data = await jsonOrThrow<{ schedules: ScheduledScan[] }>(res, 'list-schedules');
  return { schedules: (data.schedules ?? []).map(normalizeSchedule) };
}

export async function upsertSchedule(body: {
  id?: string;
  label: string;
  filters: ScanFilters;
  enabled: boolean;
  notifyEmails?: string[];
  notifyThreshold?: number;
}): Promise<{ schedule: ScheduledScan }> {
  const res = await authedFetch(`${BASE}/upsert-schedule`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      ...body,
      notifyEmails: body.notifyEmails ?? [],
      notifyThreshold: body.notifyThreshold ?? 80,
    }),
  });
  return jsonOrThrow(res, 'upsert-schedule');
}

export async function deleteScan(id: string): Promise<void> {
  const res = await authedFetch(`${BASE}/delete-scan`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  });
  await jsonOrThrow(res, 'delete-scan');
}

export async function deleteSchedule(id: string): Promise<void> {
  const res = await authedFetch(`${BASE}/delete-schedule`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  });
  await jsonOrThrow(res, 'delete-schedule');
}
