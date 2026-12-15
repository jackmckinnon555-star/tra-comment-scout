import { getTraIdentities } from '../../shared/tra.js';
import type { CommentSource, RawComment, Scan, ScanCounts, ScanFilters, ScoredComment } from '../../shared/types.js';
import { classifyKeywords } from './scoring/keywordFilter.js';
import { classifyComments } from './scoring/llmClassifier.js';
import { fetchTiktokComments } from './sources/tiktokComments.js';
import { fetchTwitterComments } from './sources/twitterComments.js';
import { fetchAllChannelComments } from './sources/youtubeComments.js';

// PipelineEnv carries every env var the pipeline or its sources read. Index
// signature included so callers can pass `process.env` directly.
export interface PipelineEnv {
  YOUTUBE_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  GEMINI_API_KEY?: string;
  GROQ_API_KEY?: string;
  TRA_YOUTUBE_HANDLE?: string;
  TRA_TIKTOK_HANDLE?: string;
  TRA_TWITTER_HANDLE?: string;
  NITTER_INSTANCES?: string;       // comma-separated override
  [k: string]: string | undefined;
}

export const FLAGGED_THRESHOLD = 60;

function hasLlmProvider(env: PipelineEnv): boolean {
  return Boolean(env.ANTHROPIC_API_KEY || env.GEMINI_API_KEY || env.GROQ_API_KEY);
}

export interface PipelineCallbacks {
  onStatus?: (status: Scan['status']) => Promise<void> | void;
  onProgress?: (msg: string) => void;
  onCounts?: (counts: Partial<ScanCounts>) => Promise<void> | void;
  onChannelResolved?: (id: string, title: string) => Promise<void> | void;
  onSourceError?: (source: CommentSource, message: string) => Promise<void> | void;
  onSeenIdsByContainer?: (map: Record<string, string[]>) => Promise<void> | void;
  seenIdsByContainer?: Record<string, Set<string>>;
}

export interface PipelineResult {
  channelId: string | null;
  channelTitle: string | null;
  comments: ScoredComment[];
  counts: ScanCounts;
  sourceErrors: Partial<Record<CommentSource, string>>;
  newSeenIdsByContainer: Record<string, string[]>;
}

interface SourceFetchResult {
  comments: RawComment[];
  channelId?: string;
  channelTitle?: string;
}

type SourceFetcher = (filters: ScanFilters, env: PipelineEnv, log: (s: string) => void) => Promise<SourceFetchResult>;

// Free-tier only. Paid-only platforms (linkedin, instagram, facebook) are
// rejected by the schema before reaching this map.
const FETCHERS: Partial<Record<CommentSource, SourceFetcher>> = {
  youtube: async (filters, env, log) => {
    if (!env.YOUTUBE_API_KEY) throw new Error('YOUTUBE_API_KEY not set');
    const identities = getTraIdentities(env);
    const res = await fetchAllChannelComments({
      channel: identities.youtube.handle,
      maxVideos: filters.maxPostsPerPlatform === -1 ? 50 : Math.min(filters.maxPostsPerPlatform, 50),
      maxCommentsPerVideo: filters.maxCommentsPerPost,
      includeReplies: filters.includeReplies,
      apiKey: env.YOUTUBE_API_KEY,
      onProgress: log,
    });
    return { comments: res.comments, channelId: res.channelId, channelTitle: res.channelTitle };
  },
  tiktok: async (filters, env, log) => {
    const identities = getTraIdentities(env);
    const res = await fetchTiktokComments({
      handle: identities.tiktok.handle,
      maxPosts: filters.maxPostsPerPlatform,
      maxCommentsPerPost: filters.maxCommentsPerPost,
      onProgress: log,
    });
    return { comments: res.comments };
  },
  twitter: async (filters, env, log) => {
    const identities = getTraIdentities(env);
    const res = await fetchTwitterComments({
      handle: identities.twitter.handle,
      maxPosts: filters.maxPostsPerPlatform,
      maxCommentsPerPost: filters.maxCommentsPerPost,
      instances: env.NITTER_INSTANCES?.split(',').map((s) => s.trim()).filter(Boolean),
      onProgress: log,
    });
    return { comments: res.comments };
  },
};

export async function runPipeline(
  filters: ScanFilters,
  env: PipelineEnv,
  cb: PipelineCallbacks = {},
): Promise<PipelineResult> {
  const log = cb.onProgress ?? (() => {});

  await cb.onStatus?.('fetching');

  const fetchedByContainer: Record<string, RawComment[]> = {};
  const sourceErrors: Partial<Record<CommentSource, string>> = {};
  const perSourceCount: Record<CommentSource, number> = {
    youtube: 0, linkedin: 0, instagram: 0, tiktok: 0, twitter: 0, facebook: 0,
  };
  let channelId: string | null = null;
  let channelTitle: string | null = null;

  for (const platform of filters.platforms) {
    const fetcher = FETCHERS[platform];
    if (!fetcher) {
      sourceErrors[platform] = 'platform not available in free build';
      continue;
    }
    log(`=== ${platform} ===`);
    try {
      const res = await fetcher(filters, env, log);
      perSourceCount[platform] = res.comments.length;
      if (platform === 'youtube' && res.channelId) {
        channelId = res.channelId;
        channelTitle = res.channelTitle ?? null;
        await cb.onChannelResolved?.(res.channelId, channelTitle ?? '');
      }
      for (const c of res.comments) (fetchedByContainer[c.containerId] ??= []).push(c);
    } catch (err) {
      const msg = (err as Error).message ?? String(err);
      sourceErrors[platform] = msg.slice(0, 300);
      log(`  ${platform} failed: ${msg.slice(0, 200)}`);
      await cb.onSourceError?.(platform, msg);
    }
  }

  const allFetched = Object.values(fetchedByContainer).flat();
  log(`fetched ${allFetched.length} comments across ${Object.keys(fetchedByContainer).length} container(s)`);

  // Delta filter
  const seen = cb.seenIdsByContainer ?? {};
  const filteredByContainer: Record<string, RawComment[]> = {};
  let newComments = 0;
  for (const [containerKey, rows] of Object.entries(fetchedByContainer)) {
    const seenSet = seen[containerKey] ?? new Set<string>();
    const kept = filters.skipSeen ? rows.filter((r) => !seenSet.has(r.commentId)) : rows;
    filteredByContainer[containerKey] = kept;
    newComments += kept.length;
  }
  if (filters.skipSeen) log(`delta filter: ${newComments} new / ${allFetched.length} fetched`);
  const toScore = Object.values(filteredByContainer).flat();

  await cb.onCounts?.({
    ...perSourceCount,
    rawComments: allFetched.length,
    newComments,
  });

  await cb.onStatus?.('filtering');
  log(`keyword filter over ${toScore.length} comments`);

  const buckets: { strong: RawComment[]; ambiguous: RawComment[]; reject: RawComment[] } = {
    strong: [], ambiguous: [], reject: [],
  };
  const keywordBundles = new Map<string, ReturnType<typeof classifyKeywords>>();
  for (const c of toScore) {
    const kw = classifyKeywords(c);
    keywordBundles.set(c.commentId, kw);
    buckets[kw.bucket].push(c);
  }
  log(`  strong=${buckets.strong.length}  ambiguous=${buckets.ambiguous.length}  reject=${buckets.reject.length}`);
  await cb.onCounts?.({ strongMatches: buckets.strong.length, ambiguous: buckets.ambiguous.length });

  const scored: ScoredComment[] = [];

  for (const c of buckets.strong) {
    const kw = keywordBundles.get(c.commentId)!;
    scored.push({
      ...c,
      bucket: 'strong',
      score: kw.baseScore,
      intentTags: kw.intentTags,
      reason: kw.reason,
      matchedKeywords: kw.matchedKeywords,
      classifiedBy: 'keyword',
    });
  }

  if (buckets.ambiguous.length > 0) {
    await cb.onStatus?.('classifying');
    if (hasLlmProvider(env)) {
      const cls = await classifyComments(buckets.ambiguous, { env, onProgress: log });
      for (const c of buckets.ambiguous) {
        const kw = keywordBundles.get(c.commentId)!;
        const r = cls.get(c.commentId);
        scored.push({
          ...c,
          bucket: 'ambiguous',
          score: r?.score ?? 40,
          intentTags: r?.intentTags ?? ['general_curiosity'],
          reason: r?.reason ?? 'no classification returned; ambiguous keyword match',
          matchedKeywords: kw.matchedKeywords,
          classifiedBy: 'llm',
        });
      }
      await cb.onCounts?.({ classified: buckets.ambiguous.length });
    } else {
      log('  no LLM provider configured — ambiguous comments scored at flat baseline 40');
      for (const c of buckets.ambiguous) {
        const kw = keywordBundles.get(c.commentId)!;
        scored.push({
          ...c,
          bucket: 'ambiguous',
          score: 40,
          intentTags: ['general_curiosity'],
          reason: 'ambiguous keyword match; no LLM classifier configured',
          matchedKeywords: kw.matchedKeywords,
          classifiedBy: 'keyword',
        });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const flagged = scored.filter((s) => s.score >= FLAGGED_THRESHOLD).length;
  await cb.onCounts?.({ flagged });

  const newSeenIdsByContainer: Record<string, string[]> = {};
  for (const [containerKey, rows] of Object.entries(fetchedByContainer)) {
    const merged = new Set<string>(seen[containerKey] ?? new Set<string>());
    for (const r of rows) merged.add(r.commentId);
    newSeenIdsByContainer[containerKey] = Array.from(merged);
  }
  await cb.onSeenIdsByContainer?.(newSeenIdsByContainer);

  log(`scored ${scored.length}; flagged ≥${FLAGGED_THRESHOLD}: ${flagged}`);

  const counts: ScanCounts = {
    ...perSourceCount,
    rawComments: allFetched.length,
    newComments,
    strongMatches: buckets.strong.length,
    ambiguous: buckets.ambiguous.length,
    classified: hasLlmProvider(env) ? buckets.ambiguous.length : 0,
    flagged,
  };

  return {
    channelId,
    channelTitle,
    comments: scored,
    counts,
    sourceErrors,
    newSeenIdsByContainer,
  };
}
