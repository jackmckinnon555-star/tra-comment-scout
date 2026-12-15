import type { RawComment } from '../../../shared/types.js';
import { fetchJson, safeString, uniqBy } from '../util.js';

// YouTube Data API v3 — public docs:
//   commentThreads.list quotas at 1 unit/call (max 100 results/page).
//   search.list (used to list recent videos for a channel) costs 100 units/call.
// Conservative scan: 1 search + N commentThreads pages. With maxVideos=10 and
// maxCommentsPerVideo=100 we burn ~100 + 10 = 110 quota units — daily cap 10k.

const API = 'https://www.googleapis.com/youtube/v3';

interface YtSearchItem {
  id: { videoId?: string };
  snippet: { title: string; channelId: string; publishedAt: string; channelTitle: string };
}

interface YtCommentSnippet {
  authorDisplayName: string;
  authorChannelId?: { value: string };
  textOriginal: string;
  publishedAt: string;
  likeCount: number;
  videoId?: string;
  parentId?: string;
}

interface YtCommentThread {
  id: string;
  snippet: {
    videoId: string;
    topLevelComment: { id: string; snippet: YtCommentSnippet };
    totalReplyCount?: number;
  };
  replies?: {
    comments: Array<{ id: string; snippet: YtCommentSnippet }>;
  };
}

interface YtChannelsResponse {
  items?: Array<{ id: string; snippet: { title: string } }>;
}

export interface ResolvedChannel {
  channelId: string;
  channelTitle: string;
}

/**
 * Accept either a channel handle (@track-record), a channel ID (UCxxx), or a
 * raw channel URL. Returns canonical {channelId, channelTitle} so the UI can
 * confirm the right channel before crawling.
 *
 * Uses channels.list with forHandle (preferred when handle is given) or id.
 * Falls back to a search.list if neither path returns a match — handles the
 * legacy "/c/customname" URLs the API does not natively resolve.
 */
export async function resolveChannel(input: string, apiKey: string): Promise<ResolvedChannel> {
  let handle = input.trim();
  // Strip a full URL down to the relevant piece.
  const urlMatch = handle.match(/youtube\.com\/(?:@([\w.\-]+)|channel\/(UC[\w-]+)|c\/([\w.\-]+))/i);
  if (urlMatch) {
    handle = urlMatch[1] ? '@' + urlMatch[1] : (urlMatch[2] ?? urlMatch[3] ?? handle);
  }

  if (/^UC[\w-]{20,}$/.test(handle)) {
    const data = await fetchJson<YtChannelsResponse>(`${API}/channels?part=snippet&id=${handle}&key=${apiKey}`);
    const item = data.items?.[0];
    if (item) return { channelId: item.id, channelTitle: item.snippet.title };
  }

  const handleQ = handle.startsWith('@') ? handle : '@' + handle;
  try {
    const data = await fetchJson<YtChannelsResponse>(
      `${API}/channels?part=snippet&forHandle=${encodeURIComponent(handleQ)}&key=${apiKey}`,
    );
    const item = data.items?.[0];
    if (item) return { channelId: item.id, channelTitle: item.snippet.title };
  } catch {
    // fall through to search
  }

  // Last-ditch: search by name. Costs 100 quota units but works for legacy
  // /c/customname channels.
  const search = await fetchJson<{ items?: Array<{ id: { channelId?: string }; snippet: { title: string } }> }>(
    `${API}/search?part=snippet&type=channel&q=${encodeURIComponent(handle.replace(/^@/, ''))}&maxResults=1&key=${apiKey}`,
  );
  const hit = search.items?.[0];
  if (hit?.id.channelId) return { channelId: hit.id.channelId, channelTitle: hit.snippet.title };

  throw new Error(`could not resolve channel "${input}"`);
}

/**
 * Returns the N most-recent uploaded videos for a channel. Uses search.list
 * (order=date, type=video) — costs 100 quota units regardless of page size.
 */
export async function listRecentVideos(channelId: string, max: number, apiKey: string): Promise<Array<{ videoId: string; title: string; publishedAt: string }>> {
  const cap = Math.min(Math.max(max, 1), 50);
  const data = await fetchJson<{ items?: YtSearchItem[] }>(
    `${API}/search?part=snippet&channelId=${channelId}&order=date&type=video&maxResults=${cap}&key=${apiKey}`,
  );
  return (data.items ?? [])
    .filter((i) => i.id.videoId)
    .map((i) => ({
      videoId: i.id.videoId!,
      title: safeString(i.snippet.title, 300),
      publishedAt: i.snippet.publishedAt,
    }));
}

/**
 * Fetch top-level comments (and optionally replies) for one video. Pages until
 * `max` comments collected or no more pages.
 */
export async function fetchCommentsForVideo(
  videoId: string,
  videoTitle: string,
  videoPublishedAt: string,
  max: number,
  includeReplies: boolean,
  apiKey: string,
): Promise<RawComment[]> {
  const out: RawComment[] = [];
  let pageToken: string | undefined;

  while (out.length < max) {
    const pageSize = Math.min(100, max - out.length);
    const url = new URL(`${API}/commentThreads`);
    url.searchParams.set('part', includeReplies ? 'snippet,replies' : 'snippet');
    url.searchParams.set('videoId', videoId);
    url.searchParams.set('maxResults', String(pageSize));
    url.searchParams.set('order', 'time');
    url.searchParams.set('textFormat', 'plainText');
    url.searchParams.set('key', apiKey);
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    let data: { items?: YtCommentThread[]; nextPageToken?: string };
    try {
      data = await fetchJson<typeof data>(url.toString());
    } catch (err) {
      const msg = (err as Error).message ?? '';
      // Channels can disable comments — skip the video instead of failing the
      // scan. Re-throw the message via a sentinel so the caller can log it.
      if (msg.includes('commentsDisabled') || msg.includes('403')) {
        throw new Error(`__skip:commentsDisabled:${videoId}`);
      }
      throw err;
    }

    for (const thread of data.items ?? []) {
      const top = thread.snippet.topLevelComment;
      out.push(toRaw(top.id, null, top.snippet, videoId, videoTitle, videoPublishedAt));
      if (includeReplies && thread.replies?.comments) {
        for (const reply of thread.replies.comments) {
          out.push(toRaw(reply.id, top.id, reply.snippet, videoId, videoTitle, videoPublishedAt));
        }
      }
      if (out.length >= max) break;
    }

    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }

  return out;
}

function toRaw(
  commentId: string,
  parentCommentId: string | null,
  s: YtCommentSnippet,
  videoId: string,
  videoTitle: string,
  videoPublishedAt: string,
): RawComment {
  return {
    source: 'youtube',
    commentId,
    parentCommentId,
    containerId: videoId,
    containerTitle: videoTitle,
    containerPublishedAt: videoPublishedAt,
    author: safeString(s.authorDisplayName, 100),
    authorHandle: s.authorChannelId?.value ?? null,
    text: safeString(s.textOriginal, 2000),
    publishedAt: s.publishedAt,
    likeCount: s.likeCount ?? 0,
    permalink: `https://www.youtube.com/watch?v=${videoId}&lc=${commentId}`,
  };
}

export interface FetchAllOptions {
  channel: string;
  maxVideos: number;
  maxCommentsPerVideo: number;
  includeReplies: boolean;
  apiKey: string;
  onProgress?: (msg: string) => void;
}

export interface FetchAllResult {
  channelId: string;
  channelTitle: string;
  videosCrawled: number;
  comments: RawComment[];
}

export async function fetchAllChannelComments(opts: FetchAllOptions): Promise<FetchAllResult> {
  const log = opts.onProgress ?? (() => {});
  const resolved = await resolveChannel(opts.channel, opts.apiKey);
  log(`resolved channel "${resolved.channelTitle}" (${resolved.channelId})`);

  const videos = await listRecentVideos(resolved.channelId, opts.maxVideos, opts.apiKey);
  log(`found ${videos.length} recent video(s)`);

  const all: RawComment[] = [];
  for (const v of videos) {
    try {
      const rows = await fetchCommentsForVideo(
        v.videoId,
        v.title,
        v.publishedAt,
        opts.maxCommentsPerVideo,
        opts.includeReplies,
        opts.apiKey,
      );
      log(`  [${v.videoId}] ${rows.length} comments — ${v.title.slice(0, 60)}`);
      all.push(...rows);
    } catch (err) {
      const msg = (err as Error).message ?? '';
      if (msg.startsWith('__skip:commentsDisabled')) {
        log(`  [${v.videoId}] comments disabled, skipped — ${v.title.slice(0, 60)}`);
      } else {
        log(`  [${v.videoId}] error: ${msg.slice(0, 120)}`);
      }
    }
  }

  // Same commenter can show up across videos; dedupe by commentId only since
  // (commentId, videoId) is already unique upstream.
  return {
    channelId: resolved.channelId,
    channelTitle: resolved.channelTitle,
    videosCrawled: videos.length,
    comments: uniqBy(all, (c) => c.commentId),
  };
}
