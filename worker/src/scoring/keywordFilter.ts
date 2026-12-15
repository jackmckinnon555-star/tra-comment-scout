import type { FilterBucket, IntentTag, RawComment } from '../../../shared/types.js';

/*
 * Cheap regex pre-pass. Three buckets:
 *   - strong:    almost certainly investment-interested. Score 70-95 baseline,
 *                skip the LLM, surface immediately.
 *   - ambiguous: contains finance-y vocabulary but ambiguous intent. Send to
 *                the LLM for nuanced scoring.
 *   - reject:    nothing investment-y at all. Drop.
 *
 * The strong list is intentionally narrow — false positives here mean the IR
 * team wastes time reading. The ambiguous list is broader; the LLM resolves
 * the noise.
 */

interface KeywordRule {
  pattern: RegExp;             // matched against lowercased text
  tag: IntentTag;
  baseScore: number;           // floor we promise for a strong hit
  label: string;               // surfaced in matchedKeywords
}

// Phrases that ~always indicate the commenter wants to invest. Boundary-aware
// where it matters (\bdm\b) to avoid matching inside other words.
const STRONG_RULES: KeywordRule[] = [
  { pattern: /\baccredited (investor|investors)\b/i, tag: 'accredited_self_id',    baseScore: 92, label: 'accredited investor' },
  { pattern: /\bi(?:'| a)?m accredited\b/i,           tag: 'accredited_self_id',    baseScore: 90, label: "i'm accredited" },
  { pattern: /\bhow (?:do|can) i invest\b/i,         tag: 'wants_call',            baseScore: 90, label: 'how do i invest' },
  { pattern: /\bhow (?:do|can) i get (?:in|started)\b/i, tag: 'wants_call',        baseScore: 85, label: 'how do i get in' },
  { pattern: /\bminimum (?:investment|buy[- ]?in|check)\b/i, tag: 'asking_minimum', baseScore: 88, label: 'minimum investment' },
  { pattern: /\bdeal flow\b/i,                       tag: 'wants_deal_flow',       baseScore: 88, label: 'deal flow' },
  { pattern: /\b(?:dm|pm) me\b/i,                    tag: 'wants_call',            baseScore: 78, label: 'dm me' },
  { pattern: /\bemail me\b/i,                        tag: 'wants_call',            baseScore: 78, label: 'email me' },
  { pattern: /\binvestor relations\b/i,              tag: 'wants_call',            baseScore: 85, label: 'investor relations' },
  { pattern: /\bbook a (?:strategy )?call\b/i,       tag: 'wants_call',            baseScore: 85, label: 'book a call' },
  { pattern: /\bstrategy call\b/i,                   tag: 'wants_call',            baseScore: 82, label: 'strategy call' },
  { pattern: /\bhow to (?:invest|become an? (?:lp|investor))\b/i, tag: 'wants_call', baseScore: 86, label: 'how to invest' },
  { pattern: /\bcan i invest\b/i,                    tag: 'wants_call',            baseScore: 85, label: 'can i invest' },
  { pattern: /\bsign me up\b/i,                      tag: 'wants_deal_flow',       baseScore: 80, label: 'sign me up' },
  { pattern: /\bjoin (?:your )?(?:newsletter|deal flow|fund)\b/i, tag: 'wants_deal_flow', baseScore: 82, label: 'join newsletter' },
  { pattern: /\bsend me (?:info|details|the )?deck\b/i, tag: 'wants_call',         baseScore: 80, label: 'send me info' },
];

// Finance-y vocabulary that's interesting but ambiguous. A comment matching
// only these (no strong rule) gets routed to the LLM. The tag is a hint to the
// classifier but not authoritative.
const AMBIGUOUS_RULES: KeywordRule[] = [
  { pattern: /\binterested\b/i,                      tag: 'general_curiosity',     baseScore: 0, label: 'interested' },
  { pattern: /\b(?:passive )?invest(?:ing|or|ment)?s?\b/i, tag: 'general_curiosity', baseScore: 0, label: 'invest*' },
  { pattern: /\bsyndicat(?:ion|or|ed?)\b/i,          tag: 'general_curiosity',     baseScore: 0, label: 'syndication' },
  { pattern: /\bmultifamily\b/i,                     tag: 'general_curiosity',     baseScore: 0, label: 'multifamily' },
  { pattern: /\b(?:returns?|irr|cash[- ]on[- ]cash|cap rates?|cash flow)\b/i, tag: 'asking_returns', baseScore: 0, label: 'returns/IRR' },
  { pattern: /\b(?:limited partner|\blp\b|general partner|\bgp\b)\b/i, tag: 'general_curiosity', baseScore: 0, label: 'LP/GP' },
  { pattern: /\bk-?1\b/i,                            tag: 'general_curiosity',     baseScore: 0, label: 'K-1' },
  { pattern: /\b(?:fund|funds)\b/i,                  tag: 'general_curiosity',     baseScore: 0, label: 'fund' },
  { pattern: /\bopportunity\b/i,                     tag: 'general_curiosity',     baseScore: 0, label: 'opportunity' },
  { pattern: /\bdo i (?:need to|have to) be accredited\b/i, tag: 'eligibility_question', baseScore: 0, label: 'eligibility' },
  { pattern: /\bnon[- ]?accredited\b/i,              tag: 'eligibility_question',  baseScore: 0, label: 'non-accredited' },
  { pattern: /\b(?:reit|reits|crowdstreet|fundrise|yieldstreet)\b/i, tag: 'compares_alternatives', baseScore: 0, label: 'alternatives' },
];

export interface KeywordFilterResult {
  bucket: FilterBucket;
  matchedKeywords: string[];   // labels of every matched rule (strong + ambiguous)
  intentTags: IntentTag[];     // dedupe'd tags from matched strong rules
  baseScore: number;           // max baseScore among matched strong rules; 0 if none
  reason: string;              // for strong matches only; LLM writes its own for ambiguous
}

export function classifyKeywords(comment: RawComment | string): KeywordFilterResult {
  const text = typeof comment === 'string' ? comment : comment.text;

  const strongHits: KeywordRule[] = [];
  const ambiguousHits: KeywordRule[] = [];

  for (const rule of STRONG_RULES) if (rule.pattern.test(text)) strongHits.push(rule);
  for (const rule of AMBIGUOUS_RULES) if (rule.pattern.test(text)) ambiguousHits.push(rule);

  const allLabels = [...strongHits.map((r) => r.label), ...ambiguousHits.map((r) => r.label)];

  if (strongHits.length > 0) {
    const tags = Array.from(new Set(strongHits.map((r) => r.tag)));
    const baseScore = Math.max(...strongHits.map((r) => r.baseScore));
    return {
      bucket: 'strong',
      matchedKeywords: allLabels,
      intentTags: tags,
      baseScore,
      reason: `matched: ${strongHits.map((r) => r.label).join(', ')}`,
    };
  }

  if (ambiguousHits.length > 0) {
    return {
      bucket: 'ambiguous',
      matchedKeywords: allLabels,
      intentTags: [],
      baseScore: 0,
      reason: '',
    };
  }

  return { bucket: 'reject', matchedKeywords: [], intentTags: [], baseScore: 0, reason: '' };
}
