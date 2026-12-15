import type { RawComment } from '../../../shared/types.js';
import { fetchJson, safeString, uniqBy } from '../util.js';

// Free TikTok comments via tikwm.com — unofficial public API that mirrors
// TikTok's mobile endpoints. No auth, free, but expect occasional outages or
// schema drift (it's a community service, not a contract).
//
// Endpoints:
//   GET /api/user/posts?unique_id=<handle>&count=20&cursor=0
//   GET /api/comment/list?aweme_id=<video_id>&count=50&cursor=0
//
// Rate limit: roughly 1 request/sec (per their docs). We wait 600ms between
// per-video comment calls so we stay safely under it for a 50-video scan.

const BASE = 'https://www.tikwm.com/api';
const PER_REQUEST_DELAY_MS = 600;

interface TtPost {
  video_id?: string;
  title?: string;
  create_time?: number;
  comment_count?: number;
  digg_count?: number;
  play_count?: number;
}

interface TtPostsResponse {
  code?: number;
  msg?: string;
  data?: {
    videos?: TtPost[];
    cursor?: string;
    hasMore?: boolean;
  };
}

interface TtComment {
  id?: string;
  text?: string;
  create_time?: number;
  digg_count?: number;
  user?: {
    unique_id?: string;
    nickname?: string;
  };
}

interface TtCommentsResponse {
  code?: number;
  msg?: string;
  data?: {
    comments?: TtComment[];
    cursor?: string;
    hasMore?: boolean;
  };
}

export interface FetchTiktokOptions {
  handle: string;                // 'trackrecordassets' (no @ prefix)
  maxPosts: number;              // -1 = no cap
  maxCommentsPerPost: number;
  onProgress?: (msg: string) => void;
}

export interface FetchTiktokResult {
  postsCrawled: number;
  comments: RawComment[];
}

export async function fetchTiktokComments(opts: FetchTiktokOptions): Promise<FetchTiktokResult> {
  const log = opts.onProgress ?? (() => {});
  const handle = opts.handle.replace(/^@/, '');
  const cap = opts.maxPosts === -1 ? 200 : Math.min(opts.maxPosts, 200);

  log(`tiktok (tikwm.com): scraping @${handle} for up to ${cap} video(s)`);
  const posts = await listUserPosts(handle, cap, log);
  log(`  found ${posts.length} video(s)`);
  if (posts.length === 0) return { postsCrawled: 0, comments: [] };

  const all: RawComment[] = [];
  let crawled = 0;
  for (const post of posts) {
    if (!post.video_id) continue;
    await sleep(PER_REQUEST_DELAY_MS);
    try {
      const comments = await listVideoComments(post.video_id, opts.maxCommentsPerPost, log);
      const normalized = comments
        .map((c) => normalize(c, post, handle))
        .filter((c): c is RawComment => Boolean(c));
      log(`  [${post.video_id}] ${normalized.length} comments`);
      all.push(...normalized);
      crawled++;
    } catch (err) {
      log(`  [${post.video_id}] error: ${(err as Error).message.slice(0, 120)}`);
    }
  }

  return { postsCrawled: crawled, comments: uniqBy(all, (c) => c.commentId) };
}

async function listUserPosts(handle: string, max: number, log: (s: string) => void): Promise<TtPost[]> {
  const out: TtPost[] = [];
  let cursor = '0';
  while (out.length < max) {
    const remaining = Math.min(35, max - out.length);
    const url = `${BASE}/user/posts?unique_id=${encodeURIComponent(handle)}&count=${remaining}&cursor=${encodeURIComponent(cursor)}`;
    let res: TtPostsResponse;
    try {
      res = await fetchJson<TtPostsResponse>(url);
    } catch (err) {
      log(`  tikwm posts request failed: ${(err as Error).message.slice(0, 120)}`);
      break;
    }
    if (res.code !== 0) {
      // tikwm returns code !== 0 with a human-readable msg for "user not found", "rate limit", etc.
      throw new Error(`tikwm: ${res.msg ?? `code=${res.code}`}`);
    }
    const videos = res.data?.videos ?? [];
    out.push(...videos);
    if (!res.data?.hasMore || !res.data.cursor || res.data.cursor === cursor) break;
    cursor = res.data.cursor;
    await sleep(PER_REQUEST_DELAY_MS);
  }
  return out.slice(0, max);
}

async function listVideoComments(videoId: string, max: number, log: (s: string) => void): Promise<TtComment[]> {
  const out: TtComment[] = [];
  let cursor = '0';
  while (out.length < max) {
    const remaining = Math.min(50, max - out.length);
    const url = `${BASE}/comment/list?aweme_id=${encodeURIComponent(videoId)}&count=${remaining}&cursor=${encodeURIComponent(cursor)}`;
    let res: TtCommentsResponse;
    try {
      res = await fetchJson<TtCommentsResponse>(url);
    } catch (err) {
      log(`  tikwm comments request failed: ${(err as Error).message.slice(0, 120)}`);
      break;
    }
    if (res.code !== 0) {
      // Comments disabled on a single video → keep going to the next one.
      if ((res.msg ?? '').toLowerCase().includes('not exist') || (res.msg ?? '').toLowerCase().includes('disable')) break;
      throw new Error(`tikwm: ${res.msg ?? `code=${res.code}`}`);
    }
    const comments = res.data?.comments ?? [];
    out.push(...comments);
    if (!res.data?.hasMore || !res.data.cursor || res.data.cursor === cursor) break;
    cursor = res.data.cursor;
    await sleep(PER_REQUEST_DELAY_MS);
  }
  return out.slice(0, max);
}

function normalize(c: TtComment, post: TtPost, handle: string): RawComment | null {
  const text = safeString(c.text ?? '', 2000);
  if (!text) return null;
  const videoUrl = post.video_id ? `https://www.tiktok.com/@${handle}/video/${post.video_id}` : `https://www.tiktok.com/@${handle}`;
  const author = safeString(c.user?.nickname ?? c.user?.unique_id ?? 'unknown', 100);
  const commentId = c.id ?? `${post.video_id ?? handle}#${author}#${c.create_time ?? Math.random().toString(36).slice(2)}`;
  return {
    source: 'tiktok',
    commentId,
    parentCommentId: null,
    containerId: videoUrl,
    containerTitle: safeString(post.title ?? videoUrl, 300),
    containerPublishedAt: post.create_time ? new Date(post.create_time * 1000).toISOString() : new Date().toISOString(),
    author,
    authorHandle: c.user?.unique_id ?? null,
    text,
    publishedAt: c.create_time ? new Date(c.create_time * 1000).toISOString() : new Date().toISOString(),
    likeCount: Number(c.digg_count ?? 0),
    permalink: videoUrl,
  };
}

function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }
