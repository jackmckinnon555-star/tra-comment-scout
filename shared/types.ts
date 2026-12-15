export type ScanStatus = 'queued' | 'fetching' | 'filtering' | 'classifying' | 'complete' | 'error';

export type FilterBucket = 'strong' | 'ambiguous' | 'reject';

export type CommentSource = 'youtube' | 'linkedin' | 'instagram' | 'twitter' | 'tiktok' | 'facebook';

// Coarse buckets the classifier (and keyword pass) tag a comment with. The UI
// uses these to filter the results table; new tags must be added here AND in
// the LLM prompt's allowed-list to round-trip safely.
export type IntentTag =
  | 'asking_minimum'
  | 'asking_returns'
  | 'accredited_self_id'
  | 'wants_call'
  | 'wants_deal_flow'
  | 'general_curiosity'
  | 'eligibility_question'
  | 'compares_alternatives'
  | 'other_interest';

export interface ScanFilters {
  // Platforms to scan. Server resolves TRA handles from shared/tra.ts — the
  // client never supplies channel handles or URLs. Empty array = no work.
  platforms: CommentSource[];
  // Per-platform caps. -1 = no cap (scan every post / every comment).
  maxPostsPerPlatform: number;
  maxCommentsPerPost: number;
  // YouTube-specific: include replies to top-level comments.
  includeReplies: boolean;
  // When true, the pipeline skips comments already in the per-container
  // seen-set (delta detection). Scheduled scans set this automatically.
  skipSeen?: boolean;
}

export type ScanCounts = {
  // Per-platform raw-comment counts (after fetch, before filter).
  youtube: number;
  linkedin: number;
  instagram: number;
  tiktok: number;
  twitter: number;
  facebook: number;
  rawComments: number;
  newComments: number;
  strongMatches: number;
  ambiguous: number;
  classified: number;
  flagged: number;
};

export interface Scan {
  id: string;
  createdAt: string;
  updatedAt: string;
  status: ScanStatus;
  filters: ScanFilters;
  resolvedChannelId?: string | null;
  resolvedChannelTitle?: string | null;
  counts: ScanCounts;
  // Per-source error map. Lets one platform fail without nuking the scan.
  sourceErrors?: Partial<Record<CommentSource, string>>;
  scheduled?: boolean;
  errorMessage?: string | null;
}

export interface RawComment {
  source: CommentSource;
  commentId: string;
  parentCommentId?: string | null;
  // Container ID: videoId for YouTube, postUrl for LinkedIn/IG/TikTok/X/FB.
  containerId: string;
  containerTitle: string;
  containerPublishedAt: string;
  author: string;
  authorHandle?: string | null;
  text: string;
  publishedAt: string;
  likeCount: number;
  permalink: string;
}

export interface ScoredComment extends RawComment {
  bucket: FilterBucket;
  score: number;
  intentTags: IntentTag[];
  reason: string;
  matchedKeywords: string[];
  classifiedBy: 'keyword' | 'llm';
}

export interface ScanBlob {
  scan: Scan;
  comments: ScoredComment[];
}

export interface ScheduledScan {
  id: string;
  label: string;
  filters: ScanFilters;
  createdAt: string;
  lastRunAt?: string | null;
  lastScanId?: string | null;
  enabled: boolean;
  notifyEmails?: string[];
  notifyThreshold?: number;
  lastNotifiedAt?: string | null;
}
