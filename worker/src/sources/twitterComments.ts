import type { RawComment } from '../../../shared/types.js';
import { fetchText, safeString, uniqBy } from '../util.js';

// Free Twitter/X comments via Nitter — community-run twitter-mirror service.
// Reality check (late 2024 / 2025+): most public Nitter instances have been
// blocked or shut down. We try a rotating list and fall back through each.
// Expect this source to fail often. The pipeline records the error and the
// scan still succeeds for YouTube + TikTok.
//
// Flow per handle:
//   1. Fetch nitter.<host>/<handle> → recent tweet URLs (HTML scrape)
//   2. Fetch nitter.<host>/<handle>/status/<id> for each tweet → reply HTML
//
// Output: tweets BY the handle + replies TO each tweet are all surfaced as
// "comments" so the IR team sees both the conversation root and the audience.

const DEFAULT_INSTANCES = [
  'nitter.privacydev.net',
  'nitter.poast.org',
  'nitter.tiekoetter.com',
  'nitter.kavin.rocks',
  'nitter.net',
];

const PER_REQUEST_DELAY_MS = 1200;
const REQUEST_TIMEOUT_MS = 15_000;

export interface FetchTwitterOptions {
  handle: string;                 // 'TRAinvesting' (no @ prefix)
  maxPosts: number;               // -1 = no cap on tweets to crawl
  maxCommentsPerPost: number;     // cap on replies per tweet
  instances?: string[];
  onProgress?: (msg: string) => void;
}

export interface FetchTwitterResult {
  postsCrawled: number;
  comments: RawComment[];
}

export async function fetchTwitterComments(opts: FetchTwitterOptions): Promise<FetchTwitterResult> {
  const log = opts.onProgress ?? (() => {});
  const instances = opts.instances ?? DEFAULT_INSTANCES;
  const handle = opts.handle.replace(/^@/, '');
  const cap = opts.maxPosts === -1 ? 50 : Math.min(opts.maxPosts, 50);

  log(`twitter (nitter): scraping @${handle}, trying ${instances.length} instance(s)`);
  let liveHost: string | null = null;
  let timelineHtml = '';
  for (const host of instances) {
    try {
      timelineHtml = await fetchText(`https://${host}/${encodeURIComponent(handle)}`, {}, REQUEST_TIMEOUT_MS);
      if (timelineHtml.length > 1000 && !timelineHtml.includes('Instance has been rate limited')) {
        liveHost = host;
        log(`  using ${host}`);
        break;
      }
      log(`  ${host} rejected or too short`);
    } catch (err) {
      log(`  ${host} failed: ${(err as Error).message.slice(0, 80)}`);
    }
  }
  if (!liveHost) throw new Error('all Nitter instances unreachable / rate-limited — Twitter source skipped');

  const tweetIds = extractTweetIds(timelineHtml, handle).slice(0, cap);
  log(`  found ${tweetIds.length} tweet(s) on timeline`);
  if (tweetIds.length === 0) return { postsCrawled: 0, comments: [] };

  const all: RawComment[] = [];
  for (const tweetId of tweetIds) {
    await sleep(PER_REQUEST_DELAY_MS);
    try {
      const html = await fetchText(`https://${liveHost}/${encodeURIComponent(handle)}/status/${tweetId}`, {}, REQUEST_TIMEOUT_MS);
      const items = extractThreadItems(html, handle, tweetId, opts.maxCommentsPerPost);
      log(`  [${tweetId}] root + ${items.length - 1} reply candidate(s)`);
      all.push(...items);
    } catch (err) {
      log(`  [${tweetId}] thread fetch failed: ${(err as Error).message.slice(0, 80)}`);
    }
  }

  return { postsCrawled: tweetIds.length, comments: uniqBy(all, (c) => c.commentId) };
}

// Pulls tweet IDs from a Nitter user-timeline page. Nitter renders each tweet
// inside `<div class="tweet-link"><a href="/<handle>/status/<id>...">`.
function extractTweetIds(html: string, handle: string): string[] {
  const re = new RegExp(`/${escapeRegex(handle)}/status/(\\d+)`, 'gi');
  const ids = new Set<string>();
  for (const m of html.matchAll(re)) ids.add(m[1]);
  return Array.from(ids);
}

// Parses Nitter's status page. Each tweet block is roughly:
//   <div class="timeline-item">
//     <a class="username" href="/<author>">@<author></a>
//     <a class="tweet-date" href="/<author>/status/<id>" title="<datetime>">
//     <div class="tweet-content">...text...</div>
//     <span class="tweet-stat icon-heart">...n</span>
//   </div>
//
// We're lenient on whitespace and order. If Nitter changes its HTML, this
// regex pass returns 0 items rather than crashing.
function extractThreadItems(html: string, channelHandle: string, rootTweetId: string, max: number): RawComment[] {
  const out: RawComment[] = [];
  // Split by <div class="timeline-item — works for Nitter's main + reply layout.
  const blocks = html.split(/<div class="timeline-item[^"]*"/);
  for (const block of blocks) {
    if (out.length >= max + 1) break;          // +1 for the root tweet
    const author = matchOne(block, /<a class="username"[^>]*>@?([^<]+)<\/a>/);
    const dateAttr = matchOne(block, /<a class="tweet-date"[^>]*href="[^"]*\/status\/(\d+)[^"]*"[^>]*title="([^"]*)"/);
    const tweetIdMatch = matchOne(block, /href="\/[^"]+\/status\/(\d+)/);
    const tweetId = (dateAttr ? dateAttr[1] : null) ?? tweetIdMatch?.[1] ?? null;
    const dateTitle = dateAttr ? dateAttr[2] : matchOne(block, /title="([^"]+)"\s*>[^<]*<\/a>/)?.[1] ?? '';
    const contentHtml = matchOne(block, /<div class="tweet-content[^"]*">([\s\S]*?)<\/div>/)?.[1] ?? '';
    const text = stripHtml(contentHtml);
    const likes = Number(matchOne(block, /icon-heart[^"]*">[^<]*<\/span>\s*([\d,]+)/)?.[1]?.replace(/,/g, '') ?? '0');

    if (!tweetId || !text) continue;
    const isRoot = tweetId === rootTweetId;
    const authorName = author ? author[1].trim() : 'unknown';
    out.push({
      source: 'twitter',
      commentId: tweetId,
      parentCommentId: isRoot ? null : rootTweetId,
      containerId: `https://x.com/${channelHandle}/status/${rootTweetId}`,
      containerTitle: isRoot ? safeString(text, 300) : '',
      containerPublishedAt: dateTitle ? parseNitterDate(dateTitle) : new Date().toISOString(),
      author: safeString(authorName, 100),
      authorHandle: authorName,
      text: safeString(text, 2000),
      publishedAt: dateTitle ? parseNitterDate(dateTitle) : new Date().toISOString(),
      likeCount: likes,
      permalink: `https://x.com/${authorName}/status/${tweetId}`,
    });
  }
  // Set the containerTitle on every item to the root tweet's text once we know it.
  const root = out.find((c) => c.commentId === rootTweetId);
  if (root) for (const c of out) if (!c.containerTitle) c.containerTitle = root.text.slice(0, 300);
  return out;
}

function matchOne(s: string, re: RegExp): RegExpMatchArray | null {
  return s.match(re);
}

function stripHtml(s: string): string {
  return s
    .replace(/<a [^>]*>([^<]*)<\/a>/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

// Nitter date title looks like "Apr 17, 2025 · 3:14 PM UTC". Best-effort
// parse — fall back to "now" on any failure since we never persist a wrong
// date as something more authoritative than "fetched-on".
function parseNitterDate(s: string): string {
  const d = new Date(s.replace('·', ''));
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }
